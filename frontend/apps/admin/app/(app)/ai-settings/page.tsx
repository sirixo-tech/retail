"use client";

import { ErrorStateBanner, SettingsToggleRow, StickySettingsSaveBar, notify } from "@selfx/ui";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, extractApiError } from "../../lib/api";
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Image as ImageIcon,
  KeyRound,
  Pencil,
  RefreshCw,
  RotateCcw,
  ScanText,
  Sliders,
  Trash2,
  Wand2,
  X,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { AnthropicLogo, GeminiLogo, GroqLogo, OpenAiLogo } from "../../lib/brand-logos";

type ProviderId = "gemini" | "openai" | "anthropic" | "groq";
type CapabilitySlot = "chat" | "vision" | "image";

interface ModelOpt {
  id: string;
  label: string;
  recommended?: boolean;
  deprecated?: boolean;
  replacement?: string | null;
}

interface ProviderModelCatalog {
  chat: ModelOpt[];
  vision: ModelOpt[];
  image: ModelOpt[];
}

type ModelCatalogMap = Record<ProviderId, ProviderModelCatalog>;

interface DeprecatedWarning {
  slot: string;
  provider: string;
  model: string;
  replacement: string;
  message: string;
}

interface AiSettingsResponse {
  ai_enabled?: boolean;
  guest_chat_enabled?: boolean;
  storefront_ai_enabled?: boolean;
  voice_agent_enabled?: boolean;
  support_ai_enabled?: boolean;
  admin_ai_enabled?: boolean;
  fallback_to_local_rag?: boolean;
  active_provider: string;
  is_ready?: boolean;
  image_ai_ready?: boolean;
  gemini_api_key: string;
  openai_api_key: string;
  anthropic_api_key: string;
  groq_api_key: string;
  has_gemini_api_key?: boolean;
  has_openai_api_key?: boolean;
  has_anthropic_api_key?: boolean;
  has_groq_api_key?: boolean;
  gemini_model: string;
  openai_model: string;
  anthropic_model: string;
  groq_model: string;
  vision_model?: string;
  image_model?: string;
  credits_per_store?: number;
  credits_unlimited?: boolean;
  monthly_token_budget?: number;
  tokens_used_this_month?: number;
  system_prompt_prefix?: string;
  deprecated_warnings?: DeprecatedWarning[];
  model_catalog?: Partial<Record<ProviderId, Partial<ProviderModelCatalog>>>;
  providers?: Array<{
    id: string;
    configured?: boolean;
    masked_key?: string;
  }>;
}

interface LiveModelsResponse {
  provider: ProviderId;
  source: "live" | "curated";
  fetched_at?: string | null;
  models: Partial<ProviderModelCatalog>;
  recommended?: {
    chat?: string;
    vision?: string;
    image?: string | null;
  };
  error?: string | null;
}

interface TestConnectionResponse {
  ok?: boolean;
  success?: boolean;
  provider: string;
  model?: string;
  capability?: CapabilitySlot;
  latency_ms?: number;
  message?: string;
  available_models_count?: number;
}

interface AiUsageFeatureRow {
  feature: string;
  requests: number;
  tokens: number;
  credits: number;
  cost_usd: number;
  avg_latency_ms?: number | null;
}

interface AiUsageProviderRow {
  provider: string;
  requests: number;
  errors: number;
  cost_usd: number;
}

interface AiUsageTenantRow {
  tenant_id: string;
  tenant_name: string;
  requests: number;
  credits: number;
  cost_usd: number;
}

interface AiUsageResponse {
  period_days: number;
  total_requests: number;
  total_tokens: number;
  total_credits: number;
  estimated_cost_usd: number;
  by_feature: AiUsageFeatureRow[];
  by_provider: AiUsageProviderRow[];
  by_tenant: AiUsageTenantRow[];
}

interface SavedKeyInfo {
  configured: boolean;
  masked: string;
}

interface LiveDiscoveryMeta {
  source: "live" | "curated";
  fetchedAt?: string | null;
  totalCount: number;
  error?: string | null;
}

interface CapabilityTestResult {
  ok: boolean;
  provider: string;
  model: string;
  capability: CapabilitySlot;
  latencyMs: number | null;
  message: string;
  availableModelsCount?: number;
}

const PROVIDER_IDS: ProviderId[] = ["gemini", "openai", "anthropic", "groq"];

const DEFAULT_CHAT_MODELS: Record<ProviderId, string> = {
  gemini: "gemini-3.8-flash",
  openai: "gpt-4o-mini",
  anthropic: "claude-sonnet-4-5",
  groq: "llama-3.3-70b-versatile",
};

const DEFAULT_VISION_MODEL = "gemini-3.8-flash";
const DEFAULT_IMAGE_MODEL = "gemini-3.1-flash-image";

const FALLBACK_MODEL_CATALOG: ModelCatalogMap = {
  gemini: {
    chat: [
      { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash", recommended: true },
      { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash" },
      { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro" },
      { id: "gemini-2.5-flash-lite", label: "Gemini 2.5 Flash Lite" },
    ],
    vision: [
      { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash (Vision & OCR)", recommended: true },
      { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash (Vision & OCR)" },
      { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro (High-Accuracy OCR)" },
    ],
    image: [
      { id: "gemini-3.1-flash-image", label: "Gemini 3.1 Flash Image", recommended: true },
      { id: "gemini-3-pro-image", label: "Gemini 3 Pro Image" },
      { id: "imagen-4.0-generate-001", label: "Google Imagen 4" },
      { id: "imagen-4.0-fast-generate-001", label: "Google Imagen 4 Fast" },
    ],
  },
  openai: {
    chat: [
      { id: "gpt-4o-mini", label: "GPT-4o mini", recommended: true },
      { id: "gpt-4.1-mini", label: "GPT-4.1 mini" },
      { id: "gpt-4.1", label: "GPT-4.1" },
      { id: "gpt-4o", label: "GPT-4o" },
    ],
    vision: [
      { id: "gpt-4o-mini", label: "GPT-4o mini (Vision)", recommended: true },
      { id: "gpt-4.1-mini", label: "GPT-4.1 mini (Vision)" },
      { id: "gpt-4.1", label: "GPT-4.1 (Vision)" },
      { id: "gpt-4o", label: "GPT-4o (Vision)" },
    ],
    image: [
      { id: "gpt-image-1", label: "OpenAI GPT Image 1", recommended: true },
      { id: "dall-e-3", label: "OpenAI DALL-E 3" },
    ],
  },
  anthropic: {
    chat: [
      { id: "claude-sonnet-4-5", label: "Claude Sonnet 4.5", recommended: true },
      { id: "claude-haiku-4-5", label: "Claude Haiku 4.5" },
      { id: "claude-opus-4-1", label: "Claude Opus 4.1" },
    ],
    vision: [
      { id: "claude-sonnet-4-5", label: "Claude Sonnet 4.5 (Vision & OCR)", recommended: true },
      { id: "claude-haiku-4-5", label: "Claude Haiku 4.5 (Vision & OCR)" },
    ],
    image: [],
  },
  groq: {
    chat: [
      { id: "llama-3.3-70b-versatile", label: "Llama 3.3 70B Versatile", recommended: true },
      { id: "llama-3.1-8b-instant", label: "Llama 3.1 8B Instant" },
      { id: "meta-llama/llama-4-scout-17b-16e-instruct", label: "Llama 4 Scout 17B" },
    ],
    vision: [],
    image: [],
  },
};

const PROVIDER_META: Record<
  ProviderId,
  {
    name: string;
    shortName: string;
    sub: string;
    desc: string;
    placeholder: string;
    keyUrl: string;
    features: string[];
  }
> = {
  gemini: {
    name: "Google Gemini",
    shortName: "Gemini",
    sub: "Recommended for most stores",
    desc: "Customer chat, catalog copy, invoice photo reading, and studio images.",
    placeholder: "AIzaSy...",
    keyUrl: "https://aistudio.google.com/app/apikey",
    features: ["Chat & copy", "Photo reading", "Image generation"],
  },
  openai: {
    name: "OpenAI",
    shortName: "OpenAI",
    sub: "Popular worldwide",
    desc: "ChatGPT for catalog text, Vision OCR, and GPT Image / DALL-E for product photography.",
    placeholder: "sk-...",
    keyUrl: "https://platform.openai.com/api-keys",
    features: ["Chat & copy", "Photo reading", "Image generation"],
  },
  anthropic: {
    name: "Anthropic (Claude)",
    shortName: "Claude",
    sub: "Strong writing & OCR quality",
    desc: "Claude 4.5 models for nuanced product descriptions, document OCR, and attribute extraction.",
    placeholder: "sk-ant-...",
    keyUrl: "https://console.anthropic.com/settings/keys",
    features: ["Chat & copy", "Photo reading", "Structured JSON"],
  },
  groq: {
    name: "Groq",
    shortName: "Groq",
    sub: "Ultra-fast inference",
    desc: "Low-latency Llama models for rapid bulk product processing and instant Q&A.",
    placeholder: "gsk_...",
    keyUrl: "https://console.groq.com/keys",
    features: ["High throughput", "Catalog tagging", "Instant chat"],
  },
};

const SECTION_LINKS = [
  { id: "ai-enable", label: "Enable" },
  { id: "ai-provider", label: "Provider" },
  { id: "ai-key", label: "API key" },
  { id: "ai-models", label: "Models" },
  { id: "ai-credits", label: "Credits" },
  { id: "ai-usage", label: "Usage & spend" },
  { id: "ai-other", label: "Other keys" },
];

const FEATURE_LABELS: Record<string, string> = {
  tenant_chat: "Store Copilot",
  storefront_chat: "Shopper Assistant",
  storefront_voice: "Voice Agent",
  storefront_support: "Shopper Support AI",
  tenant_support: "Store Support Copilot",
  platform_support: "Admin Support Copilot",
  admin_chat: "Admin Copilot",
  image_generation: "Image Studio",
  ai_upload_vision: "Invoice & Catalog OCR",
  product_description: "Product Copywriter",
  product_translation: "Catalog Translation",
  bulk_enrichment: "Bulk Catalog AI",
  ai_reports: "AI Reports",
};

function isProviderId(val: string): val is ProviderId {
  return val === "gemini" || val === "openai" || val === "anthropic" || val === "groq";
}

function dedupeModels(list: ModelOpt[]): ModelOpt[] {
  const seen = new Set<string>();
  const out: ModelOpt[] = [];
  for (const item of list) {
    const id = (item?.id || "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      label: (item.label || id).trim(),
      recommended: Boolean(item.recommended),
      deprecated: Boolean(item.deprecated),
      replacement: item.replacement ?? null,
    });
  }
  return out;
}

function mergeServerCatalog(
  incoming?: Partial<Record<ProviderId, Partial<ProviderModelCatalog>>> | null,
): ModelCatalogMap {
  const next: ModelCatalogMap = {
    gemini: { ...FALLBACK_MODEL_CATALOG.gemini },
    openai: { ...FALLBACK_MODEL_CATALOG.openai },
    anthropic: { ...FALLBACK_MODEL_CATALOG.anthropic },
    groq: { ...FALLBACK_MODEL_CATALOG.groq },
  };
  if (!incoming) return next;

  for (const pid of PROVIDER_IDS) {
    const serverProv = incoming[pid];
    if (!serverProv) continue;
    next[pid] = {
      chat:
        Array.isArray(serverProv.chat) && serverProv.chat.length > 0
          ? dedupeModels(serverProv.chat)
          : FALLBACK_MODEL_CATALOG[pid].chat,
      vision:
        Array.isArray(serverProv.vision)
          ? serverProv.vision.length > 0
            ? dedupeModels(serverProv.vision)
            : FALLBACK_MODEL_CATALOG[pid].vision
          : FALLBACK_MODEL_CATALOG[pid].vision,
      image:
        Array.isArray(serverProv.image)
          ? serverProv.image.length > 0
            ? dedupeModels(serverProv.image)
            : FALLBACK_MODEL_CATALOG[pid].image
          : FALLBACK_MODEL_CATALOG[pid].image,
    };
  }
  return next;
}

function inferModelProvider(modelId: string, catalog: ModelCatalogMap): ProviderId | null {
  const trimmed = modelId.trim();
  if (!trimmed) return null;

  for (const pid of PROVIDER_IDS) {
    const c = catalog[pid];
    if (
      c.chat.some((m) => m.id === trimmed) ||
      c.vision.some((m) => m.id === trimmed) ||
      c.image.some((m) => m.id === trimmed)
    ) {
      return pid;
    }
  }

  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith("gemini") ||
    lower.startsWith("imagen") ||
    lower.startsWith("models/gemini") ||
    lower.startsWith("models/imagen")
  ) {
    return "gemini";
  }
  if (
    lower.startsWith("gpt-") ||
    lower.startsWith("dall-e") ||
    lower.startsWith("chatgpt-") ||
    /^o[134](?:-|$)/.test(lower)
  ) {
    return "openai";
  }
  if (lower.startsWith("claude")) {
    return "anthropic";
  }
  if (
    lower.startsWith("llama") ||
    lower.startsWith("meta-llama/") ||
    lower.startsWith("qwen") ||
    lower.startsWith("deepseek") ||
    lower.startsWith("groq/") ||
    lower.startsWith("compound-")
  ) {
    return "groq";
  }
  return null;
}

function detectClientRetiredWarning(
  slot: "chat" | "vision" | "image",
  modelId: string,
  catalog: ModelCatalogMap,
): DeprecatedWarning | null {
  const trimmed = modelId.trim();
  if (!trimmed) return null;

  // Check catalog-flagged deprecation first
  for (const pid of PROVIDER_IDS) {
    const slotList = catalog[pid][slot];
    const match = slotList.find((m) => m.id === trimmed && m.deprecated);
    if (match) {
      const replacement =
        match.replacement ||
        slotList.find((m) => m.recommended && !m.deprecated)?.id ||
        (slot === "image" ? DEFAULT_IMAGE_MODEL : slot === "vision" ? DEFAULT_VISION_MODEL : DEFAULT_CHAT_MODELS[pid]);
      return {
        slot,
        provider: pid,
        model: trimmed,
        replacement,
        message: `${trimmed} is deprecated. Upgrade to ${replacement}.`,
      };
    }
  }

  const lower = trimmed.toLowerCase();
  if (slot === "image" && /^imagen-[1-3](?:\.|-|$)/.test(lower)) {
    return {
      slot,
      provider: "gemini",
      model: trimmed,
      replacement: DEFAULT_IMAGE_MODEL,
      message: `${trimmed} is a retired image generation model. Upgrade to ${DEFAULT_IMAGE_MODEL}.`,
    };
  }
  if (slot === "image" && /^dall-e-2$/.test(lower)) {
    return {
      slot,
      provider: "openai",
      model: trimmed,
      replacement: "gpt-image-1",
      message: `${trimmed} is deprecated. Upgrade to gpt-image-1.`,
    };
  }
  if (/^gemini-(?:1\.[0-9]|2\.0)(?:-|$)/.test(lower)) {
    const rep = slot === "vision" ? DEFAULT_VISION_MODEL : DEFAULT_CHAT_MODELS.gemini;
    return {
      slot,
      provider: "gemini",
      model: trimmed,
      replacement: rep,
      message: `${trimmed} is a retired Gemini model. Upgrade to ${rep}.`,
    };
  }
  if (/^claude-(?:2(?:\.|$)|3-(?:0|5|7)-|3-(?:opus|sonnet|haiku)-)/.test(lower)) {
    return {
      slot,
      provider: "anthropic",
      model: trimmed,
      replacement: DEFAULT_CHAT_MODELS.anthropic,
      message: `${trimmed} is a retired Claude generation. Upgrade to ${DEFAULT_CHAT_MODELS.anthropic}.`,
    };
  }
  if (/^(?:mixtral-|llama3-|gemma-)/.test(lower)) {
    return {
      slot,
      provider: "groq",
      model: trimmed,
      replacement: DEFAULT_CHAT_MODELS.groq,
      message: `${trimmed} is decommissioned on Groq. Upgrade to ${DEFAULT_CHAT_MODELS.groq}.`,
    };
  }
  if (/^gpt-3\.5-/.test(lower)) {
    return {
      slot,
      provider: "openai",
      model: trimmed,
      replacement: DEFAULT_CHAT_MODELS.openai,
      message: `${trimmed} is legacy. Upgrade to ${DEFAULT_CHAT_MODELS.openai}.`,
    };
  }
  return null;
}

function formatTestMessage(data: TestConnectionResponse): { text: string; latencyMs: number | null } {
  const rawMsg = (data.message || "Connection verified.").trim();
  const msVal =
    typeof data.latency_ms === "number" && Number.isFinite(data.latency_ms) && data.latency_ms > 0
      ? Math.round(data.latency_ms)
      : null;
  const alreadyHasMs = /\b\d+\s*ms\b/i.test(rawMsg);
  const text = !alreadyHasMs && msVal !== null ? `${rawMsg} (${msVal}ms)` : rawMsg;
  return { text, latencyMs: msVal };
}

function formatUsd(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return "$0.00";
  if (amount < 0.01) return `$${amount.toFixed(4)}`;
  return `$${amount.toFixed(2)}`;
}

function formatCompactNumber(n: number): string {
  if (!Number.isFinite(n)) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  return n.toLocaleString("en-US");
}

function humanizeFeature(key: string): string {
  if (FEATURE_LABELS[key]) return FEATURE_LABELS[key];
  return key
    .replace(/_/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function renderProviderLogo(id: ProviderId, className = "h-5 w-5") {
  if (id === "gemini") return <GeminiLogo className={className} />;
  if (id === "openai") return <OpenAiLogo className={className} />;
  if (id === "anthropic") return <AnthropicLogo className={className} />;
  return <GroqLogo className={className} />;
}

interface ModelGroupOption {
  groupLabel: string;
  provider: ProviderId;
  options: ModelOpt[];
}

function ModelSlotCard({
  title,
  subtitle,
  icon,
  value,
  onChange,
  flatOptions,
  groupedOptions,
  customMode,
  onToggleCustom,
  placeholder,
  testLabel,
  testing,
  canTest,
  onTest,
  testResult,
  missingKeyHint,
  onFixMissingKey,
}: {
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  value: string;
  onChange: (next: string) => void;
  flatOptions?: ModelOpt[];
  groupedOptions?: ModelGroupOption[];
  customMode: boolean;
  onToggleCustom: () => void;
  placeholder: string;
  testLabel: string;
  testing: boolean;
  canTest: boolean;
  onTest: () => void;
  testResult?: CapabilityTestResult | null;
  missingKeyHint?: string | null;
  onFixMissingKey?: () => void;
}) {
  const allOptionIds = useMemo(() => {
    const ids = new Set<string>();
    if (flatOptions) {
      flatOptions.forEach((o) => ids.add(o.id));
    }
    if (groupedOptions) {
      groupedOptions.forEach((g) => g.options.forEach((o) => ids.add(o.id)));
    }
    return ids;
  }, [flatOptions, groupedOptions]);

  const trimmedVal = value.trim();
  const isUnlistedValue = Boolean(trimmedVal && !allOptionIds.has(trimmedVal));

  return (
    <div className="flex flex-col justify-between rounded-xl border border-line bg-bg/45 p-4 space-y-3">
      <div className="space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
              <span className="text-muted">{icon}</span>
              <span className="truncate">{title}</span>
            </div>
            <p className="mt-0.5 text-[11.5px] text-muted">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onToggleCustom}
            className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition ${
              customMode
                ? "border-accent/40 bg-accent-soft text-accent"
                : "border-line bg-surface text-muted hover:text-ink"
            }`}
            title={customMode ? "Switch back to preset model list" : "Type any custom or private model ID"}
          >
            <Pencil size={10} />
            <span>{customMode ? "Preset list" : "Custom ID"}</span>
          </button>
        </div>

        {customMode ? (
          <div className="space-y-1">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <input
                type="text"
                value={value}
                onChange={(e) => onChange(e.target.value)}
                placeholder={placeholder}
                spellCheck={false}
                className="h-10 min-w-0 flex-1 rounded-xl border border-line bg-surface px-3 font-mono text-[12.5px] text-ink outline-none focus:border-accent"
              />
              <button
                type="button"
                onClick={onTest}
                disabled={testing || !canTest || !trimmedVal}
                className="inline-flex h-10 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[12px] font-semibold text-ink transition hover:bg-bg disabled:opacity-45"
              >
                {testing ? <RefreshCw size={13} className="animate-spin" /> : <Zap size={13} className="text-amber-500" />}
                <span>{testLabel}</span>
              </button>
            </div>
            <p className="text-[11px] text-muted">
              Enter any provider model ID directly — preserved verbatim on save.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <select
              value={value}
              onChange={(e) => onChange(e.target.value)}
              className="h-10 min-w-0 flex-1 truncate rounded-xl border border-line bg-surface px-3 text-[13px] font-medium text-ink outline-none focus:border-accent"
            >
              {isUnlistedValue && (
                <option value={value}>{`${value} (Saved / custom)`}</option>
              )}
              {flatOptions?.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label === opt.id
                    ? `${opt.id}${opt.recommended ? " — Recommended" : ""}`
                    : `${opt.label} (${opt.id})${opt.recommended ? " ★" : ""}`}
                </option>
              ))}
              {groupedOptions?.map((group) =>
                group.options.length > 0 ? (
                  <optgroup key={group.provider} label={group.groupLabel}>
                    {group.options.map((opt) => (
                      <option key={`${group.provider}:${opt.id}`} value={opt.id}>
                        {opt.label === opt.id
                          ? `${opt.id}${opt.recommended ? " — Recommended" : ""}`
                          : `${opt.label} (${opt.id})${opt.recommended ? " ★" : ""}`}
                      </option>
                    ))}
                  </optgroup>
                ) : null,
              )}
            </select>
            <button
              type="button"
              onClick={onTest}
              disabled={testing || !canTest || !trimmedVal}
              className="inline-flex h-10 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[12px] font-semibold text-ink transition hover:bg-bg disabled:opacity-45"
            >
              {testing ? <RefreshCw size={13} className="animate-spin" /> : <Zap size={13} className="text-amber-500" />}
              <span>{testLabel}</span>
            </button>
          </div>
        )}

        {missingKeyHint && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-[11.5px] leading-snug text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-200">
            <AlertTriangle size={13} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2">
              <span>{missingKeyHint}</span>
              {onFixMissingKey && (
                <button
                  type="button"
                  onClick={onFixMissingKey}
                  className="shrink-0 cursor-pointer font-semibold text-amber-800 underline underline-offset-2 hover:text-amber-950 dark:text-amber-300"
                >
                  Add missing key
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {testResult && (
        <div
          className={`flex items-start gap-1.5 rounded-lg border px-3 py-2 text-[11.5px] leading-snug ${
            testResult.ok
              ? "border-emerald-200 bg-emerald-50/75 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-200"
              : "border-rose-200 bg-rose-50/75 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/35 dark:text-rose-200"
          }`}
        >
          {testResult.ok ? (
            <CheckCircle2 size={13} className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
          ) : (
            <AlertCircle size={13} className="mt-0.5 shrink-0 text-rose-600 dark:text-rose-400" />
          )}
          <span className="min-w-0 flex-1 break-words">{testResult.message}</span>
        </div>
      )}
    </div>
  );
}

export default function AiSettingsPage() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<{ message: string; code?: string; requestId?: string } | null>(null);

  // Feature toggles
  const [aiEnabled, setAiEnabled] = useState(true);
  const [guestChatEnabled, setGuestChatEnabled] = useState(true);
  const [storefrontAiEnabled, setStorefrontAiEnabled] = useState(true);
  const [voiceAgentEnabled, setVoiceAgentEnabled] = useState(true);
  const [supportAiEnabled, setSupportAiEnabled] = useState(true);
  const [adminAiEnabled, setAdminAiEnabled] = useState(true);
  const [fallbackToLocalRag, setFallbackToLocalRag] = useState(true);

  const [activeProvider, setActiveProvider] = useState<ProviderId>("gemini");

  // Accurate key lifecycle: server-saved state vs unsaved drafts vs queued removals
  const [savedKeyMap, setSavedKeyMap] = useState<Record<ProviderId, SavedKeyInfo>>({
    gemini: { configured: false, masked: "" },
    openai: { configured: false, masked: "" },
    anthropic: { configured: false, masked: "" },
    groq: { configured: false, masked: "" },
  });
  const [draftKeyMap, setDraftKeyMap] = useState<Record<ProviderId, string>>({
    gemini: "",
    openai: "",
    anthropic: "",
    groq: "",
  });
  const [clearKeys, setClearKeys] = useState<ProviderId[]>([]);

  // Models (2026 live defaults)
  const [geminiModel, setGeminiModel] = useState(DEFAULT_CHAT_MODELS.gemini);
  const [openaiModel, setOpenaiModel] = useState(DEFAULT_CHAT_MODELS.openai);
  const [anthropicModel, setAnthropicModel] = useState(DEFAULT_CHAT_MODELS.anthropic);
  const [groqModel, setGroqModel] = useState(DEFAULT_CHAT_MODELS.groq);
  const [visionModel, setVisionModel] = useState(DEFAULT_VISION_MODEL);
  const [imageModel, setImageModel] = useState(DEFAULT_IMAGE_MODEL);

  // Catalog & live discovery
  const [modelCatalog, setModelCatalog] = useState<ModelCatalogMap>(FALLBACK_MODEL_CATALOG);
  const [liveMeta, setLiveMeta] = useState<Partial<Record<ProviderId, LiveDiscoveryMeta>>>({});
  const [fetchingModelsFor, setFetchingModelsFor] = useState<ProviderId | null>(null);

  // Custom model ID toggles per slot
  const [customModelMode, setCustomModelMode] = useState<{
    chat: boolean;
    vision: boolean;
    image: boolean;
  }>({ chat: false, vision: false, image: false });

  // Server warnings & guardrails
  const [serverDeprecatedWarnings, setServerDeprecatedWarnings] = useState<DeprecatedWarning[]>([]);
  const [systemPromptPrefix, setSystemPromptPrefix] = useState("");
  const [creditsInput, setCreditsInput] = useState("200");
  const [monthlyTokenBudget, setMonthlyTokenBudget] = useState(10_000_000);
  const [tokensUsedThisMonth, setTokensUsedThisMonth] = useState(0);

  // Status & UI state
  const [isReady, setIsReady] = useState(false);
  const [imageAiReady, setImageAiReady] = useState(false);
  const [showKey, setShowKey] = useState<Record<string, boolean>>({});
  const [showOtherKeys, setShowOtherKeys] = useState(false);
  const [testingSlot, setTestingSlot] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, CapabilityTestResult>>({});
  const [activeNav, setActiveNav] = useState("ai-enable");
  const [savedSnapshot, setSavedSnapshot] = useState("");

  // Usage analytics
  const [usageDays, setUsageDays] = useState<7 | 30 | 90>(30);
  const [usageLoading, setUsageLoading] = useState(true);
  const [usageData, setUsageData] = useState<AiUsageResponse | null>(null);
  const [usageError, setUsageError] = useState<string | null>(null);

  const parsedCredits = useMemo(() => {
    const trimmed = creditsInput.trim();
    if (trimmed === "") return 0;
    const n = parseInt(trimmed, 10);
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.min(100_000, n);
  }, [creditsInput]);

  function serializeFormState(state: {
    aiEnabled: boolean;
    guestChatEnabled: boolean;
    storefrontAiEnabled: boolean;
    voiceAgentEnabled: boolean;
    supportAiEnabled: boolean;
    adminAiEnabled: boolean;
    fallbackToLocalRag: boolean;
    activeProvider: ProviderId;
    draftKeyMap: Record<ProviderId, string>;
    clearKeys: ProviderId[];
    geminiModel: string;
    openaiModel: string;
    anthropicModel: string;
    groqModel: string;
    visionModel: string;
    imageModel: string;
    creditsPerStore: number;
    systemPromptPrefix: string;
  }) {
    return JSON.stringify({
      ...state,
      draftKeyMap: {
        gemini: state.draftKeyMap.gemini.trim(),
        openai: state.draftKeyMap.openai.trim(),
        anthropic: state.draftKeyMap.anthropic.trim(),
        groq: state.draftKeyMap.groq.trim(),
      },
      clearKeys: [...state.clearKeys].sort(),
    });
  }

  const loadUsage = useCallback(async (days: 7 | 30 | 90) => {
    setUsageLoading(true);
    setUsageError(null);
    try {
      const res = await api<{ data: AiUsageResponse }>(`/api/v1/platform/ai/usage?days=${days}`);
      setUsageData(res.data ?? null);
    } catch (err: unknown) {
      setUsageError(extractApiError(err, "Could not load AI usage analytics.").message);
    } finally {
      setUsageLoading(false);
    }
  }, []);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api<{ data: AiSettingsResponse }>("/api/v1/platform/ai/settings");
      const d = res.data;

      const resolvedProvider: ProviderId = isProviderId(d.active_provider) ? d.active_provider : "gemini";
      const providerConfigMap = new Map((d.providers ?? []).map((p) => [p.id, p]));

      const nextSavedKeys: Record<ProviderId, SavedKeyInfo> = {
        gemini: {
          configured: Boolean(
            d.has_gemini_api_key ?? providerConfigMap.get("gemini")?.configured ?? d.gemini_api_key?.trim(),
          ),
          masked: d.gemini_api_key || providerConfigMap.get("gemini")?.masked_key || "",
        },
        openai: {
          configured: Boolean(
            d.has_openai_api_key ?? providerConfigMap.get("openai")?.configured ?? d.openai_api_key?.trim(),
          ),
          masked: d.openai_api_key || providerConfigMap.get("openai")?.masked_key || "",
        },
        anthropic: {
          configured: Boolean(
            d.has_anthropic_api_key ?? providerConfigMap.get("anthropic")?.configured ?? d.anthropic_api_key?.trim(),
          ),
          masked: d.anthropic_api_key || providerConfigMap.get("anthropic")?.masked_key || "",
        },
        groq: {
          configured: Boolean(
            d.has_groq_api_key ?? providerConfigMap.get("groq")?.configured ?? d.groq_api_key?.trim(),
          ),
          masked: d.groq_api_key || providerConfigMap.get("groq")?.masked_key || "",
        },
      };

      const emptyDrafts: Record<ProviderId, string> = {
        gemini: "",
        openai: "",
        anthropic: "",
        groq: "",
      };

      const nextCatalog = mergeServerCatalog(d.model_catalog);
      const creditsVal = d.credits_unlimited
        ? 0
        : Math.max(0, typeof d.credits_per_store === "number" ? d.credits_per_store : 200);

      const nextState = {
        aiEnabled: d.ai_enabled ?? true,
        guestChatEnabled: d.guest_chat_enabled ?? true,
        storefrontAiEnabled: d.storefront_ai_enabled ?? true,
        voiceAgentEnabled: d.voice_agent_enabled ?? true,
        supportAiEnabled: d.support_ai_enabled ?? true,
        adminAiEnabled: d.admin_ai_enabled ?? true,
        fallbackToLocalRag: d.fallback_to_local_rag ?? true,
        activeProvider: resolvedProvider,
        draftKeyMap: emptyDrafts,
        clearKeys: [] as ProviderId[],
        geminiModel: d.gemini_model?.trim() || DEFAULT_CHAT_MODELS.gemini,
        openaiModel: d.openai_model?.trim() || DEFAULT_CHAT_MODELS.openai,
        anthropicModel: d.anthropic_model?.trim() || DEFAULT_CHAT_MODELS.anthropic,
        groqModel: d.groq_model?.trim() || DEFAULT_CHAT_MODELS.groq,
        visionModel: d.vision_model?.trim() || DEFAULT_VISION_MODEL,
        imageModel: d.image_model?.trim() || DEFAULT_IMAGE_MODEL,
        creditsPerStore: creditsVal,
        systemPromptPrefix: d.system_prompt_prefix ?? "",
      };

      setAiEnabled(nextState.aiEnabled);
      setGuestChatEnabled(nextState.guestChatEnabled);
      setStorefrontAiEnabled(nextState.storefrontAiEnabled);
      setVoiceAgentEnabled(nextState.voiceAgentEnabled);
      setSupportAiEnabled(nextState.supportAiEnabled);
      setAdminAiEnabled(nextState.adminAiEnabled);
      setFallbackToLocalRag(nextState.fallbackToLocalRag);
      setActiveProvider(nextState.activeProvider);
      setSavedKeyMap(nextSavedKeys);
      setDraftKeyMap(emptyDrafts);
      setClearKeys([]);
      setGeminiModel(nextState.geminiModel);
      setOpenaiModel(nextState.openaiModel);
      setAnthropicModel(nextState.anthropicModel);
      setGroqModel(nextState.groqModel);
      setVisionModel(nextState.visionModel);
      setImageModel(nextState.imageModel);
      setCreditsInput(String(creditsVal));
      setSystemPromptPrefix(nextState.systemPromptPrefix);
      setMonthlyTokenBudget(d.monthly_token_budget ?? 10_000_000);
      setTokensUsedThisMonth(d.tokens_used_this_month ?? 0);
      setIsReady(Boolean(d.is_ready));
      setImageAiReady(Boolean(d.image_ai_ready));
      setServerDeprecatedWarnings(Array.isArray(d.deprecated_warnings) ? d.deprecated_warnings : []);
      setModelCatalog(nextCatalog);
      setSavedSnapshot(serializeFormState(nextState));
    } catch (err: unknown) {
      setLoadError(extractApiError(err, "Failed to load AI platform settings."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  useEffect(() => {
    void loadUsage(usageDays);
  }, [loadUsage, usageDays]);

  const currentSnapshot = serializeFormState({
    aiEnabled,
    guestChatEnabled,
    storefrontAiEnabled,
    voiceAgentEnabled,
    supportAiEnabled,
    adminAiEnabled,
    fallbackToLocalRag,
    activeProvider,
    draftKeyMap,
    clearKeys,
    geminiModel,
    openaiModel,
    anthropicModel,
    groqModel,
    visionModel,
    imageModel,
    creditsPerStore: parsedCredits,
    systemPromptPrefix,
  });
  const isDirty = Boolean(savedSnapshot && currentSnapshot !== savedSnapshot);

  function getModelForProvider(pid: ProviderId): string {
    if (pid === "gemini") return geminiModel;
    if (pid === "openai") return openaiModel;
    if (pid === "anthropic") return anthropicModel;
    return groqModel;
  }

  function setModelForProvider(pid: ProviderId, val: string) {
    if (pid === "gemini") setGeminiModel(val);
    else if (pid === "openai") setOpenaiModel(val);
    else if (pid === "anthropic") setAnthropicModel(val);
    else setGroqModel(val);
  }

  function getKeyState(pid: ProviderId) {
    const removing = clearKeys.includes(pid);
    const draft = draftKeyMap[pid].trim();
    const hasDraft = draft.length > 0;
    const hasSaved = savedKeyMap[pid].configured;
    const masked = savedKeyMap[pid].masked;
    const usable = !removing && (hasDraft || hasSaved);
    const status: "removing" | "unsaved" | "saved" | "missing" = removing
      ? "removing"
      : hasDraft
        ? "unsaved"
        : hasSaved
          ? "saved"
          : "missing";
    return { removing, draft, hasDraft, hasSaved, masked, usable, status };
  }

  function updateDraftKey(pid: ProviderId, value: string) {
    setDraftKeyMap((prev) => ({ ...prev, [pid]: value }));
    if (value.trim().length > 0 && clearKeys.includes(pid)) {
      setClearKeys((prev) => prev.filter((id) => id !== pid));
    }
  }

  function queueKeyRemoval(pid: ProviderId) {
    setDraftKeyMap((prev) => ({ ...prev, [pid]: "" }));
    setClearKeys((prev) => (prev.includes(pid) ? prev : [...prev, pid]));
  }

  function undoKeyRemoval(pid: ProviderId) {
    setClearKeys((prev) => prev.filter((id) => id !== pid));
  }

  const activeKeyState = getKeyState(activeProvider);
  const activeModelVal = getModelForProvider(activeProvider);
  const providerDisplayName = PROVIDER_META[activeProvider].name;

  // Compute live deprecated warnings (combining backend warnings still applicable + client fallback)
  const effectiveDeprecatedWarnings = useMemo<DeprecatedWarning[]>(() => {
    const map = new Map<string, DeprecatedWarning>();

    const currentValueForSlot = (slot: string, provider?: string): string => {
      const s = slot.toLowerCase();
      if (s === "vision" || s === "vision_model") return visionModel;
      if (s === "image" || s === "image_model") return imageModel;
      if (s === "gemini" || s === "gemini_model" || (s === "chat" && provider === "gemini")) return geminiModel;
      if (s === "openai" || s === "openai_model" || (s === "chat" && provider === "openai")) return openaiModel;
      if (s === "anthropic" || s === "anthropic_model" || (s === "chat" && provider === "anthropic")) return anthropicModel;
      if (s === "groq" || s === "groq_model" || (s === "chat" && provider === "groq")) return groqModel;
      return activeModelVal;
    };

    for (const w of serverDeprecatedWarnings) {
      const currentVal = currentValueForSlot(w.slot, w.provider).trim();
      if (currentVal.toLowerCase() === (w.model || "").trim().toLowerCase()) {
        map.set(`${w.slot}:${w.model}`, w);
      }
    }

    const activeChatWarn = detectClientRetiredWarning("chat", activeModelVal, modelCatalog);
    if (activeChatWarn) {
      const key = `${activeProvider}_model:${activeChatWarn.model}`;
      if (!Array.from(map.values()).some((w) => w.model.toLowerCase() === activeChatWarn.model.toLowerCase() && (w.slot === "chat" || w.slot === `${activeProvider}_model`))) {
        map.set(key, { ...activeChatWarn, slot: `${activeProvider}_model`, provider: activeProvider });
      }
    }

    const visionWarn = detectClientRetiredWarning("vision", visionModel, modelCatalog);
    if (visionWarn && !Array.from(map.values()).some((w) => w.model.toLowerCase() === visionWarn.model.toLowerCase() && (w.slot === "vision" || w.slot === "vision_model"))) {
      map.set(`vision:${visionWarn.model}`, { ...visionWarn, slot: "vision_model" });
    }

    const imageWarn = detectClientRetiredWarning("image", imageModel, modelCatalog);
    if (imageWarn && !Array.from(map.values()).some((w) => w.model.toLowerCase() === imageWarn.model.toLowerCase() && (w.slot === "image" || w.slot === "image_model"))) {
      map.set(`image:${imageWarn.model}`, { ...imageWarn, slot: "image_model" });
    }

    return Array.from(map.values());
  }, [
    serverDeprecatedWarnings,
    activeProvider,
    activeModelVal,
    geminiModel,
    openaiModel,
    anthropicModel,
    groqModel,
    visionModel,
    imageModel,
    modelCatalog,
  ]);

  function applyDeprecatedUpgrade(warnings: DeprecatedWarning[]) {
    if (warnings.length === 0) return;
    for (const w of warnings) {
      const slot = (w.slot || "").toLowerCase();
      const rep = (w.replacement || "").trim();
      if (!rep) continue;

      if (slot === "vision" || slot === "vision_model") {
        setVisionModel(rep);
      } else if (slot === "image" || slot === "image_model") {
        setImageModel(rep);
      } else if (slot === "gemini" || slot === "gemini_model" || (slot === "chat" && w.provider === "gemini")) {
        setGeminiModel(rep);
      } else if (slot === "openai" || slot === "openai_model" || (slot === "chat" && w.provider === "openai")) {
        setOpenaiModel(rep);
      } else if (slot === "anthropic" || slot === "anthropic_model" || (slot === "chat" && w.provider === "anthropic")) {
        setAnthropicModel(rep);
      } else if (slot === "groq" || slot === "groq_model" || (slot === "chat" && w.provider === "groq")) {
        setGroqModel(rep);
      } else {
        setModelForProvider(activeProvider, rep);
      }
    }
    notify.success(
      warnings.length === 1
        ? `Upgraded to ${warnings[0].replacement}. Click Save changes to apply.`
        : `Upgraded ${warnings.length} retired models to recommended defaults. Click Save changes to apply.`,
    );
  }

  // Vision & Image provider resolution + missing-key warnings
  const visionProvider = useMemo(
    () => inferModelProvider(visionModel, modelCatalog),
    [visionModel, modelCatalog],
  );
  const imageProvider = useMemo(
    () => inferModelProvider(imageModel, modelCatalog),
    [imageModel, modelCatalog],
  );

  const visionKeyState = visionProvider ? getKeyState(visionProvider) : activeKeyState;
  const imageKeyState = imageProvider
    ? getKeyState(imageProvider)
    : getKeyState(activeProvider === "openai" ? "openai" : "gemini");

  const visionMissingKeyHint =
    visionProvider && !visionKeyState.usable
      ? `Selected Vision model uses ${PROVIDER_META[visionProvider].name}, but no ${PROVIDER_META[visionProvider].shortName} API key is connected.`
      : null;

  const imageMissingKeyHint =
    imageProvider && !imageKeyState.usable
      ? `Selected Image model uses ${PROVIDER_META[imageProvider].name}, but no ${PROVIDER_META[imageProvider].shortName} API key is connected.`
      : null;

  // Grouped model lists for Vision (Gemini + OpenAI + Anthropic + any Groq vision models) and Image (Gemini + OpenAI)
  const visionGroups = useMemo<ModelGroupOption[]>(
    () => [
      { groupLabel: "Google Gemini", provider: "gemini", options: modelCatalog.gemini.vision },
      { groupLabel: "OpenAI", provider: "openai", options: modelCatalog.openai.vision },
      { groupLabel: "Anthropic (Claude)", provider: "anthropic", options: modelCatalog.anthropic.vision },
      ...(modelCatalog.groq.vision.length > 0
        ? [{ groupLabel: "Groq Vision", provider: "groq" as ProviderId, options: modelCatalog.groq.vision }]
        : []),
    ],
    [modelCatalog],
  );

  const imageGroups = useMemo<ModelGroupOption[]>(
    () => [
      { groupLabel: "Google Gemini / Imagen", provider: "gemini", options: modelCatalog.gemini.image },
      { groupLabel: "OpenAI Image", provider: "openai", options: modelCatalog.openai.image },
    ],
    [modelCatalog],
  );

  async function fetchLiveModels(providerId: ProviderId) {
    const ks = getKeyState(providerId);
    if (!ks.usable) {
      notify.error(`Add a ${PROVIDER_META[providerId].name} API key first to discover live models.`);
      return;
    }

    setFetchingModelsFor(providerId);
    try {
      const res = await api<{ data: LiveModelsResponse }>("/api/v1/platform/ai/models", {
        method: "POST",
        body: JSON.stringify({
          provider: providerId,
          ...(ks.hasDraft ? { api_key: ks.draft } : {}),
          force_refresh: true,
        }),
      });
      const payload = res.data;
      const chatList =
        Array.isArray(payload.models?.chat) && payload.models.chat.length > 0
          ? dedupeModels(payload.models.chat)
          : modelCatalog[providerId].chat;
      const visionList = Array.isArray(payload.models?.vision)
        ? dedupeModels(payload.models.vision)
        : modelCatalog[providerId].vision;
      const imageList = Array.isArray(payload.models?.image)
        ? dedupeModels(payload.models.image)
        : modelCatalog[providerId].image;

      const uniqueIds = new Set<string>([
        ...chatList.map((m) => m.id),
        ...visionList.map((m) => m.id),
        ...imageList.map((m) => m.id),
      ]);

      setModelCatalog((prev) => ({
        ...prev,
        [providerId]: {
          chat: chatList,
          vision: visionList.length > 0 ? visionList : prev[providerId].vision,
          image: imageList.length > 0 ? imageList : prev[providerId].image,
        },
      }));

      setLiveMeta((prev) => ({
        ...prev,
        [providerId]: {
          source: payload.source === "live" ? "live" : "curated",
          fetchedAt: payload.fetched_at ?? new Date().toISOString(),
          totalCount: uniqueIds.size,
          error: payload.error ?? null,
        },
      }));

      if (payload.source === "live") {
        notify.success(
          `Loaded ${uniqueIds.size} live ${PROVIDER_META[providerId].name} model${uniqueIds.size === 1 ? "" : "s"}.`,
        );
      } else {
        notify.error(
          payload.error ||
            `Could not reach ${PROVIDER_META[providerId].name} model directory — showing curated models.`,
        );
      }
    } catch (err: unknown) {
      notify.error(extractApiError(err, `Failed to discover ${PROVIDER_META[providerId].name} models.`).message);
    } finally {
      setFetchingModelsFor(null);
    }
  }

  async function runCapabilityTest(options: {
    slotKey: string;
    provider: ProviderId;
    model: string;
    capability: CapabilitySlot;
  }) {
    const { slotKey, provider, model, capability } = options;
    const ks = getKeyState(provider);
    if (!ks.usable) {
      notify.error(`Connect a ${PROVIDER_META[provider].name} API key before running this test.`);
      return;
    }

    setTestingSlot(slotKey);
    try {
      const res = await api<{ data: TestConnectionResponse }>("/api/v1/platform/ai/test", {
        method: "POST",
        body: JSON.stringify({
          provider,
          ...(ks.hasDraft ? { api_key: ks.draft } : {}),
          model: model.trim() || undefined,
          capability,
        }),
      });
      const data = res.data;
      const isOk = data.ok ?? data.success ?? true;
      const { text, latencyMs } = formatTestMessage(data);

      setTestResults((prev) => ({
        ...prev,
        [slotKey]: {
          ok: isOk,
          provider: data.provider || provider,
          model: data.model || model,
          capability: data.capability || capability,
          latencyMs,
          message: text,
          availableModelsCount: data.available_models_count,
        },
      }));

      if (isOk) {
        notify.success(text);
      } else {
        notify.error(text);
      }
    } catch (err: unknown) {
      const msg = extractApiError(err, "Connection handshake failed.").message;
      setTestResults((prev) => ({
        ...prev,
        [slotKey]: {
          ok: false,
          provider,
          model,
          capability,
          latencyMs: null,
          message: msg,
        },
      }));
      notify.error(msg);
    } finally {
      setTestingSlot(null);
    }
  }

  async function handleSave() {
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        ai_enabled: aiEnabled,
        guest_chat_enabled: guestChatEnabled,
        storefront_ai_enabled: storefrontAiEnabled,
        voice_agent_enabled: voiceAgentEnabled,
        support_ai_enabled: supportAiEnabled,
        admin_ai_enabled: adminAiEnabled,
        fallback_to_local_rag: fallbackToLocalRag,
        active_provider: activeProvider,
        gemini_model: geminiModel.trim() || DEFAULT_CHAT_MODELS.gemini,
        openai_model: openaiModel.trim() || DEFAULT_CHAT_MODELS.openai,
        anthropic_model: anthropicModel.trim() || DEFAULT_CHAT_MODELS.anthropic,
        groq_model: groqModel.trim() || DEFAULT_CHAT_MODELS.groq,
        vision_model: visionModel.trim() || DEFAULT_VISION_MODEL,
        image_model: imageModel.trim() || DEFAULT_IMAGE_MODEL,
        credits_per_store: parsedCredits,
        system_prompt_prefix: systemPromptPrefix,
      };

      if (draftKeyMap.gemini.trim()) payload.gemini_api_key = draftKeyMap.gemini.trim();
      if (draftKeyMap.openai.trim()) payload.openai_api_key = draftKeyMap.openai.trim();
      if (draftKeyMap.anthropic.trim()) payload.anthropic_api_key = draftKeyMap.anthropic.trim();
      if (draftKeyMap.groq.trim()) payload.groq_api_key = draftKeyMap.groq.trim();
      if (clearKeys.length > 0) payload.clear_keys = clearKeys;

      const res = await api<{ data?: AiSettingsResponse }>("/api/v1/platform/ai/settings", {
        method: "PUT",
        body: JSON.stringify(payload),
      });

      notify.success("AI setup and model routing saved.");
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("selfx:ai-settings-updated", {
            detail: {
              ai_enabled: res?.data?.ai_enabled ?? aiEnabled,
              admin_ai_enabled: res?.data?.admin_ai_enabled ?? adminAiEnabled,
              is_ready: res?.data?.is_ready ?? isReady,
              active_provider: res?.data?.active_provider ?? activeProvider,
              fallback_to_local_rag: res?.data?.fallback_to_local_rag ?? fallbackToLocalRag,
            },
          }),
        );
      }
      await loadSettings();
    } catch (err: unknown) {
      notify.error(extractApiError(err, "Failed to save AI settings.").message);
    } finally {
      setSaving(false);
    }
  }

  const jumpTo = (id: string) => {
    setActiveNav(id);
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const openKeySectionForProvider = (pid: ProviderId) => {
    if (pid === activeProvider) {
      jumpTo("ai-key");
    } else {
      setShowOtherKeys(true);
      setTimeout(() => jumpTo("ai-other"), 60);
    }
  };

  const readyStepsCount = [
    aiEnabled,
    Boolean(activeProvider),
    activeKeyState.status === "saved",
  ].filter(Boolean).length;

  const activeLiveMeta = liveMeta[activeProvider];
  const tokenBudgetPct =
    monthlyTokenBudget > 0
      ? Math.min(100, Math.round((tokensUsedThisMonth / monthlyTokenBudget) * 100))
      : 0;

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-28">
      {/* Page Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-4">
          <div className="grid size-12 shrink-0 place-items-center rounded-2xl bg-accent text-accent-ink shadow-sm">
            <Bot size={22} />
          </div>
          <div className="space-y-2">
            <div>
              <h1 className="text-[22px] sm:text-[24px] font-semibold tracking-tight text-ink">AI setup</h1>
              <p className="mt-0.5 text-[14px] text-muted">
                Configure live AI providers, multimodal OCR, studio image models, and usage guardrails for every store.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-0.5 text-[12px] font-semibold ${
                  aiEnabled && isReady
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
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
              {activeKeyState.status === "saved" && (
                <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-3 py-0.5 text-[12px] font-semibold text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                  API key saved
                </span>
              )}
              {activeKeyState.status === "unsaved" && (
                <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-3 py-0.5 text-[12px] font-semibold text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                  Unsaved key
                </span>
              )}
              {activeKeyState.status === "removing" && (
                <span className="inline-flex items-center rounded-full border border-rose-200 bg-rose-50 px-3 py-0.5 text-[12px] font-semibold text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
                  Key queued for removal
                </span>
              )}
              {activeKeyState.status === "missing" && (
                <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-3 py-0.5 text-[12px] font-semibold text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                  Needs API key
                </span>
              )}
              {imageAiReady && (
                <span className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-3 py-0.5 text-[12px] font-medium text-muted">
                  <ImageIcon size={12} className="text-emerald-600 dark:text-emerald-400" />
                  <span>Image AI ready</span>
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              void loadSettings();
              void loadUsage(usageDays);
            }}
            disabled={loading}
            className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink hover:bg-bg disabled:opacity-50"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() =>
              void runCapabilityTest({
                slotKey: "chat",
                provider: activeProvider,
                model: activeModelVal,
                capability: "chat",
              })
            }
            disabled={testingSlot === "chat" || !activeKeyState.usable}
            className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-line bg-surface px-4 text-[13px] font-semibold text-ink hover:bg-bg disabled:opacity-50"
          >
            {testingSlot === "chat" ? (
              <RefreshCw size={14} className="animate-spin text-accent" />
            ) : (
              <Zap size={14} className="text-amber-500" />
            )}
            <span>Test Chat</span>
          </button>
        </div>
      </div>

      {/* Missing key banner */}
      {!activeKeyState.usable && (
        <div className="flex items-center gap-2.5 rounded-2xl border border-amber-200 bg-amber-50/75 px-4 py-3 text-[13.5px] font-medium text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-200">
          <AlertCircle size={17} className="shrink-0 text-amber-600 dark:text-amber-400" />
          <span>
            Choose a provider and add your API key below to enable cloud AI across all stores.
          </span>
        </div>
      )}

      {/* Deprecated model warning banner with 1-click upgrade */}
      {effectiveDeprecatedWarnings.length > 0 && (
        <div className="flex flex-col gap-3 rounded-2xl border border-amber-300 bg-amber-50/85 p-4 text-amber-950 sm:flex-row sm:items-center sm:justify-between dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-100">
          <div className="flex items-start gap-3">
            <AlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <div className="space-y-1">
              <p className="text-[13.5px] font-semibold">
                {effectiveDeprecatedWarnings.length === 1
                  ? "Retired AI model selected"
                  : `${effectiveDeprecatedWarnings.length} retired AI models selected`}
              </p>
              <ul className="space-y-0.5 text-[12.5px] text-amber-900/90 dark:text-amber-200/90">
                {effectiveDeprecatedWarnings.map((w) => (
                  <li key={`${w.slot}:${w.model}`}>
                    <span className="font-mono font-semibold">{w.model}</span>
                    {" → "}
                    <span className="font-mono font-semibold">{w.replacement}</span>
                    {w.message ? ` · ${w.message}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <button
            type="button"
            onClick={() => applyDeprecatedUpgrade(effectiveDeprecatedWarnings)}
            className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-3.5 text-[12.5px] font-semibold text-accent-ink shadow-xs transition hover:bg-accent-hover"
          >
            <Wand2 size={14} />
            <span>Upgrade to recommended</span>
          </button>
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

      {/* Finish AI setup 3-step checklist */}
      <div className="rounded-2xl border border-amber-200/80 bg-amber-50/35 p-4 space-y-3 dark:border-amber-900/50 dark:bg-amber-950/20">
        <div className="flex items-center justify-between text-[13px]">
          <span className="font-semibold text-ink">Finish AI setup</span>
          <span className="font-medium text-muted">{readyStepsCount} of 3 ready</span>
        </div>
        <div className="grid gap-2.5 sm:grid-cols-3">
          {[
            { num: 1, label: "Turn AI on", done: aiEnabled, pending: false },
            { num: 2, label: "Choose a provider", done: Boolean(activeProvider), pending: false },
            {
              num: 3,
              label: activeKeyState.status === "unsaved" ? "Save your API key" : "Add an API key",
              done: activeKeyState.status === "saved",
              pending: activeKeyState.status === "unsaved",
            },
          ].map((step) => (
            <div
              key={step.num}
              className="flex items-center gap-2.5 rounded-xl border border-line bg-surface px-3.5 py-2.5"
            >
              {step.done ? (
                <span className="grid size-6 shrink-0 place-items-center rounded-full bg-emerald-600 text-white">
                  <Check size={13} />
                </span>
              ) : step.pending ? (
                <span className="grid size-6 shrink-0 place-items-center rounded-full border border-amber-300 bg-amber-50 text-[12px] font-semibold text-amber-700 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                  {step.num}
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

      {/* Main Content + Right Sticky "ON THIS PAGE" Nav */}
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

            <div className="space-y-2.5 pt-1">
              <SettingsToggleRow
                title="Enable AI for all retail stores"
                description="Allows stores to generate copy, translate catalogs, and extract invoices with AI."
                checked={aiEnabled}
                onChange={setAiEnabled}
                badge={
                  <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent">
                    Master switch
                  </span>
                }
              />
              <SettingsToggleRow
                title="Enable guest AI chat (master switch)"
                description="Allows shoppers to ask product questions on public storefronts when enabled by the store."
                checked={guestChatEnabled}
                onChange={setGuestChatEnabled}
                disabled={!aiEnabled}
              />
              <SettingsToggleRow
                title="Storefront Shopping Assistant"
                description="Floating shopper concierge with product recommendations and cart actions."
                checked={storefrontAiEnabled}
                onChange={setStorefrontAiEnabled}
                disabled={!aiEnabled}
              />
              <SettingsToggleRow
                title="Storefront Top Voice AI Agent"
                description="Hands-free frosted voice bar on public online stores & search mic."
                checked={voiceAgentEnabled}
                onChange={setVoiceAgentEnabled}
                disabled={!aiEnabled}
              />
              <SettingsToggleRow
                title="3-Tier Support AI Copilot"
                description="Instant shopper AI support plus Reply/Summarize/Triage copilots for Store & Super Admin."
                checked={supportAiEnabled}
                onChange={setSupportAiEnabled}
                disabled={!aiEnabled}
              />
              <SettingsToggleRow
                title="Super Admin Platform AI Copilot"
                description="Floating telemetry & operations assistant in the Super Admin console."
                checked={adminAiEnabled}
                onChange={setAdminAiEnabled}
                disabled={!aiEnabled}
              />
              <SettingsToggleRow
                title="Fallback to built-in local RAG engine"
                description="Gracefully answer store & platform telemetry questions locally if cloud providers time out or lack a key."
                checked={fallbackToLocalRag}
                onChange={setFallbackToLocalRag}
                disabled={!aiEnabled}
              />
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
                  Pick your primary cloud LLM provider. Standby keys in other providers also power cross-provider Vision, Image Studio, and automatic failover.
                </p>
              </div>
            </div>

            <div className="grid gap-3.5 sm:grid-cols-2">
              {PROVIDER_IDS.map((pid) => {
                const prov = PROVIDER_META[pid];
                const selected = activeProvider === pid;
                const ks = getKeyState(pid);
                const provLive = liveMeta[pid];
                return (
                  <button
                    key={pid}
                    type="button"
                    onClick={() => setActiveProvider(pid)}
                    className={`flex cursor-pointer flex-col justify-between rounded-2xl border p-4 text-left transition ${
                      selected
                        ? "border-accent bg-accent-soft/45 ring-1 ring-accent/25"
                        : "border-line bg-surface hover:border-line-strong"
                    }`}
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <span
                            className={`flex size-4 shrink-0 items-center justify-center rounded-full border-2 ${
                              selected ? "border-accent" : "border-line-strong"
                            }`}
                          >
                            {selected ? <span className="size-2 rounded-full bg-accent" /> : null}
                          </span>
                          <span className="shrink-0">{renderProviderLogo(pid, "h-5 w-5")}</span>
                          <div>
                            <p className="text-[14px] font-semibold leading-tight text-ink">{prov.name}</p>
                            <p className="mt-0.5 text-[11.5px] font-medium text-accent">{prov.sub}</p>
                          </div>
                        </div>
                        {provLive?.source === "live" && (
                          <span className="shrink-0 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                            {provLive.totalCount} live
                          </span>
                        )}
                      </div>
                      <p className="text-[13px] leading-relaxed text-muted">{prov.desc}</p>
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {prov.features.map((feat) => (
                          <span
                            key={feat}
                            className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                          >
                            <Check size={10} />
                            {feat}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="mt-3.5 flex items-center justify-between border-t border-line/70 pt-2.5 text-[12px] font-semibold">
                      {ks.status === "saved" && (
                        <span className="text-emerald-700 dark:text-emerald-400">✓ API key saved</span>
                      )}
                      {ks.status === "unsaved" && (
                        <span className="text-amber-700 dark:text-amber-400">● Unsaved key</span>
                      )}
                      {ks.status === "removing" && (
                        <span className="text-rose-700 dark:text-rose-400">× Will remove on save</span>
                      )}
                      {ks.status === "missing" && (
                        <span className="text-amber-700 dark:text-amber-400">○ Needs API key</span>
                      )}
                      {ks.status === "saved" && ks.masked && (
                        <span className="font-mono text-[11px] font-normal text-muted">{ks.masked}</span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 3. Connect your account (Active provider API key) */}
          <section id="ai-key" className="rounded-2xl border border-line bg-surface p-6 shadow-2xs space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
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

              <div className="flex items-center gap-2">
                {activeKeyState.status === "saved" && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11.5px] font-semibold text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                    <Check size={12} />
                    <span>Saved ({activeKeyState.masked})</span>
                  </span>
                )}
                {activeKeyState.status === "unsaved" && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11.5px] font-semibold text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                    <span>Unsaved key</span>
                  </span>
                )}
                {activeKeyState.status === "removing" && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11.5px] font-semibold text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
                    <span>Will remove on save</span>
                    <button
                      type="button"
                      onClick={() => undoKeyRemoval(activeProvider)}
                      className="inline-flex cursor-pointer items-center gap-0.5 underline hover:opacity-80"
                    >
                      <RotateCcw size={11} />
                      <span>Undo</span>
                    </button>
                  </span>
                )}
              </div>
            </div>

            <div className="space-y-3 pt-1">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="active-provider-api-key" className="text-[13.5px] font-semibold text-ink">
                    API key
                  </label>
                  <div className="flex items-center gap-2">
                    {activeKeyState.hasDraft && (
                      <button
                        type="button"
                        onClick={() => updateDraftKey(activeProvider, "")}
                        className="inline-flex cursor-pointer items-center gap-1 text-[12px] font-medium text-muted hover:text-ink"
                      >
                        <X size={12} />
                        <span>Clear draft</span>
                      </button>
                    )}
                    {activeKeyState.hasSaved && !activeKeyState.removing && (
                      <button
                        type="button"
                        onClick={() => queueKeyRemoval(activeProvider)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-rose-200 bg-rose-50/70 px-2.5 py-1 text-[11.5px] font-semibold text-rose-700 transition hover:bg-rose-100/80 dark:border-rose-900/60 dark:bg-rose-950/35 dark:text-rose-300"
                      >
                        <Trash2 size={12} />
                        <span>Remove key</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="relative flex items-center">
                  <input
                    id="active-provider-api-key"
                    type={showKey[activeProvider] ? "text" : "password"}
                    value={draftKeyMap[activeProvider]}
                    onChange={(e) => updateDraftKey(activeProvider, e.target.value)}
                    autoComplete="off"
                    placeholder={
                      activeKeyState.removing
                        ? "Saved key will be removed on save — paste a new key to replace instead"
                        : activeKeyState.hasSaved
                          ? `Saved (${activeKeyState.masked}) — paste a new key to replace`
                          : `Paste your secret key from ${providerDisplayName} (${PROVIDER_META[activeProvider].placeholder})`
                    }
                    className="h-11 w-full rounded-xl border border-line bg-surface pl-3.5 pr-11 font-mono text-[13.5px] text-ink outline-none focus:border-accent"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((prev) => ({ ...prev, [activeProvider]: !prev[activeProvider] }))}
                    aria-label={showKey[activeProvider] ? "Hide API key" : "Show API key"}
                    className="absolute right-3 cursor-pointer text-muted hover:text-ink"
                  >
                    {showKey[activeProvider] ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-bg/50 px-4 py-3">
                <p className="text-[12.5px] text-muted">
                  Verify permissions on your saved or newly pasted key before saving changes.
                </p>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      void runCapabilityTest({
                        slotKey: "chat",
                        provider: activeProvider,
                        model: activeModelVal,
                        capability: "chat",
                      })
                    }
                    disabled={testingSlot === "chat" || !activeKeyState.usable}
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[12.5px] font-semibold text-ink hover:bg-bg disabled:opacity-50"
                  >
                    {testingSlot === "chat" ? (
                      <RefreshCw size={13} className="animate-spin" />
                    ) : (
                      <Zap size={13} className="text-amber-500" />
                    )}
                    <span>Test Chat</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void fetchLiveModels(activeProvider)}
                    disabled={fetchingModelsFor === activeProvider || !activeKeyState.usable}
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[12.5px] font-semibold text-ink hover:bg-bg disabled:opacity-50"
                  >
                    <RefreshCw
                      size={13}
                      className={fetchingModelsFor === activeProvider ? "animate-spin text-accent" : "text-accent"}
                    />
                    <span>Fetch live models</span>
                  </button>
                  <a
                    href={PROVIDER_META[activeProvider].keyUrl}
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

          {/* 4. Models — Live Model Discovery + Custom Model ID Studio */}
          <section id="ai-models" className="rounded-2xl border border-line bg-surface p-6 shadow-2xs space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex items-start gap-3">
                <div className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-bg text-muted">
                  <ScanText size={16} />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[16px] font-semibold text-ink">Models</h2>
                    {activeLiveMeta?.source === "live" && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                        <span className="size-1.5 rounded-full bg-emerald-500" />
                        <span>{activeLiveMeta.totalCount} live models</span>
                      </span>
                    )}
                    {activeLiveMeta?.source === "curated" && (
                      <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                        Curated catalog
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[13px] text-muted">
                    Pick live-discovered or custom model IDs for writing, multimodal OCR, and Studio image generation.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => void fetchLiveModels(activeProvider)}
                disabled={fetchingModelsFor === activeProvider || !activeKeyState.usable}
                className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-bg px-3.5 text-[12.5px] font-semibold text-ink transition hover:border-accent/50 hover:bg-surface disabled:opacity-50"
              >
                <RefreshCw
                  size={13}
                  className={fetchingModelsFor === activeProvider ? "animate-spin text-accent" : "text-accent"}
                />
                <span>
                  {fetchingModelsFor === activeProvider
                    ? `Fetching ${PROVIDER_META[activeProvider].shortName}...`
                    : `Fetch live models`}
                </span>
              </button>
            </div>

            {activeLiveMeta?.error && (
              <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50/75 px-3.5 py-2.5 text-[12px] text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-200">
                <AlertCircle size={14} className="shrink-0 text-amber-600 dark:text-amber-400" />
                <span>{activeLiveMeta.error}</span>
              </div>
            )}

            {/* 3 Capability Slots — Full-width stacked cards so long model names never truncate */}
            <div className="space-y-3.5 pt-1">
              <ModelSlotCard
                title="Chat & writing"
                subtitle={`${providerDisplayName} text & JSON`}
                icon={<FileText size={13} />}
                value={activeModelVal}
                onChange={(val) => setModelForProvider(activeProvider, val)}
                flatOptions={modelCatalog[activeProvider].chat}
                customMode={customModelMode.chat}
                onToggleCustom={() => setCustomModelMode((prev) => ({ ...prev, chat: !prev.chat }))}
                placeholder={DEFAULT_CHAT_MODELS[activeProvider]}
                testLabel="Test Chat"
                testing={testingSlot === "chat"}
                canTest={activeKeyState.usable}
                onTest={() =>
                  void runCapabilityTest({
                    slotKey: "chat",
                    provider: activeProvider,
                    model: activeModelVal,
                    capability: "chat",
                  })
                }
                testResult={testResults["chat"]}
                missingKeyHint={
                  !activeKeyState.usable
                    ? `Add your ${providerDisplayName} API key above to run live chat & writing.`
                    : null
                }
                onFixMissingKey={() => openKeySectionForProvider(activeProvider)}
              />

              <ModelSlotCard
                title="Vision & OCR"
                subtitle="Invoices, bills & catalog photos"
                icon={<ScanText size={13} />}
                value={visionModel}
                onChange={setVisionModel}
                groupedOptions={visionGroups}
                customMode={customModelMode.vision}
                onToggleCustom={() => setCustomModelMode((prev) => ({ ...prev, vision: !prev.vision }))}
                placeholder={DEFAULT_VISION_MODEL}
                testLabel="Test Vision"
                testing={testingSlot === "vision"}
                canTest={visionKeyState.usable}
                onTest={() =>
                  void runCapabilityTest({
                    slotKey: "vision",
                    provider: visionProvider ?? activeProvider,
                    model: visionModel,
                    capability: "vision",
                  })
                }
                testResult={testResults["vision"]}
                missingKeyHint={visionMissingKeyHint}
                onFixMissingKey={visionProvider ? () => openKeySectionForProvider(visionProvider) : undefined}
              />

              <ModelSlotCard
                title="Studio image generation"
                subtitle="Product photography & banners"
                icon={<ImageIcon size={13} />}
                value={imageModel}
                onChange={setImageModel}
                groupedOptions={imageGroups}
                customMode={customModelMode.image}
                onToggleCustom={() => setCustomModelMode((prev) => ({ ...prev, image: !prev.image }))}
                placeholder={DEFAULT_IMAGE_MODEL}
                testLabel="Test Image"
                testing={testingSlot === "image"}
                canTest={imageKeyState.usable}
                onTest={() =>
                  void runCapabilityTest({
                    slotKey: "image",
                    provider: imageProvider ?? (activeProvider === "openai" ? "openai" : "gemini"),
                    model: imageModel,
                    capability: "image",
                  })
                }
                testResult={testResults["image"]}
                missingKeyHint={imageMissingKeyHint}
                onFixMissingKey={imageProvider ? () => openKeySectionForProvider(imageProvider) : undefined}
              />
            </div>

            {/* Optional Platform System Prompt Prefix */}
            <div className="rounded-xl border border-line bg-bg/40 p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="ai-system-prompt-prefix" className="text-[13px] font-semibold text-ink">
                  Platform system prompt prefix <span className="font-normal text-muted">(optional)</span>
                </label>
                <span className="text-[11px] font-mono text-muted">{systemPromptPrefix.length}/1000</span>
              </div>
              <textarea
                id="ai-system-prompt-prefix"
                rows={2}
                maxLength={1000}
                value={systemPromptPrefix}
                onChange={(e) => setSystemPromptPrefix(e.target.value)}
                placeholder="Optional tone, compliance, or localization rules prepended to every cloud AI prompt..."
                className="w-full resize-y rounded-xl border border-line bg-surface px-3 py-2 text-[12.5px] leading-relaxed text-ink placeholder:text-muted outline-none focus:border-accent"
              />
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
                  Monthly credit allowance per store before pausing optional AI actions. Leave blank or set 0 for unlimited.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-line bg-bg/50 px-4 py-3.5">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-[14px] font-semibold text-ink">Monthly allowance per store</p>
                  <span
                    className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      parsedCredits === 0
                        ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                        : "bg-surface-muted text-muted"
                    }`}
                  >
                    {parsedCredits === 0 ? "0 = Unlimited" : `${parsedCredits.toLocaleString("en-IN")} / mo`}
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
                  type="text"
                  inputMode="numeric"
                  aria-label="Monthly credit allowance per store"
                  value={creditsInput}
                  onChange={(e) => {
                    const digitsOnly = e.target.value.replace(/[^\d]/g, "");
                    if (digitsOnly.length <= 6) {
                      setCreditsInput(digitsOnly);
                    }
                  }}
                  onBlur={() => {
                    if (creditsInput.trim() !== "") {
                      setCreditsInput(String(parsedCredits));
                    }
                  }}
                  placeholder="0"
                  className="h-10 w-28 rounded-xl border border-line bg-surface px-3 text-center font-mono text-[14px] font-semibold text-ink outline-none focus:border-accent"
                />
                <span className="text-[13px] text-muted">
                  {parsedCredits === 0 ? "unlimited" : "credits"}
                </span>
              </div>
            </div>
          </section>

          {/* 6. Usage & Monthly Spend */}
          <section id="ai-usage" className="rounded-2xl border border-line bg-surface p-6 shadow-2xs space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-bg text-muted">
                  <BarChart3 size={16} />
                </div>
                <div>
                  <h2 className="text-[16px] font-semibold text-ink">Usage &amp; monthly spend</h2>
                  <p className="mt-0.5 text-[13px] text-muted">
                    Live request volume, monthly token budget progress, and estimated provider spend across all stores.
                  </p>
                </div>
              </div>

              <div className="inline-flex items-center rounded-xl border border-line bg-bg p-0.5">
                {([7, 30, 90] as const).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setUsageDays(d)}
                    className={`cursor-pointer rounded-lg px-2.5 py-1 text-[11.5px] font-semibold transition ${
                      usageDays === d
                        ? "bg-surface text-ink shadow-2xs"
                        : "text-muted hover:text-ink"
                    }`}
                  >
                    {d}d
                  </button>
                ))}
              </div>
            </div>

            {usageError && (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/75 px-3.5 py-2.5 text-[12.5px] text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-200">
                <span>{usageError}</span>
                <button
                  type="button"
                  onClick={() => void loadUsage(usageDays)}
                  className="cursor-pointer font-semibold underline"
                >
                  Retry
                </button>
              </div>
            )}

            {/* 4 KPI Summary Tiles */}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-line bg-bg/45 px-3.5 py-3">
                <p className="text-[11.5px] font-medium text-muted">Requests ({usageDays}d)</p>
                <p className="mt-1 font-mono text-[18px] font-semibold text-ink">
                  {usageLoading ? "—" : formatCompactNumber(usageData?.total_requests ?? 0)}
                </p>
              </div>
              <div className="rounded-xl border border-line bg-bg/45 px-3.5 py-3">
                <p className="text-[11.5px] font-medium text-muted">Tokens (this month)</p>
                <p className="mt-1 font-mono text-[18px] font-semibold text-ink">
                  {formatCompactNumber(tokensUsedThisMonth || usageData?.total_tokens || 0)}
                </p>
              </div>
              <div className="rounded-xl border border-line bg-bg/45 px-3.5 py-3">
                <p className="text-[11.5px] font-medium text-muted">Estimated cost ({usageDays}d)</p>
                <p className="mt-1 font-mono text-[18px] font-semibold text-ink">
                  {usageLoading ? "—" : formatUsd(usageData?.estimated_cost_usd ?? 0)}
                </p>
              </div>
              <div className="rounded-xl border border-line bg-bg/45 px-3.5 py-3">
                <p className="text-[11.5px] font-medium text-muted">Credits charged ({usageDays}d)</p>
                <p className="mt-1 font-mono text-[18px] font-semibold text-ink">
                  {usageLoading ? "—" : formatCompactNumber(usageData?.total_credits ?? 0)}
                </p>
              </div>
            </div>

            {/* Monthly Token Budget Progress Bar */}
            <div className="rounded-xl border border-line bg-bg/40 p-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                <span className="font-semibold text-ink">Monthly platform token budget</span>
                <span className="font-mono text-muted">
                  {formatCompactNumber(tokensUsedThisMonth)} / {formatCompactNumber(monthlyTokenBudget)} ({tokenBudgetPct}%)
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-surface-muted">
                <div
                  className={`h-full rounded-full transition-all ${
                    tokenBudgetPct >= 95
                      ? "bg-rose-500"
                      : tokenBudgetPct >= 75
                        ? "bg-amber-500"
                        : "bg-accent"
                  }`}
                  style={{ width: `${Math.max(tokenBudgetPct, tokensUsedThisMonth > 0 ? 2 : 0)}%` }}
                />
              </div>
            </div>

            {/* Feature & Provider Breakdowns */}
            {usageData && usageData.total_requests > 0 ? (
              <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-line bg-bg/35 p-4 space-y-2.5">
                  <p className="text-[11.5px] font-semibold uppercase tracking-wider text-muted">
                    Top features
                  </p>
                  <div className="space-y-2">
                    {(usageData.by_feature ?? []).slice(0, 5).map((row) => (
                      <div key={row.feature} className="flex items-center justify-between gap-2 text-[12.5px]">
                        <div className="min-w-0">
                          <p className="truncate font-medium text-ink">{humanizeFeature(row.feature)}</p>
                          <p className="text-[11px] text-muted">
                            {formatCompactNumber(row.tokens)} tokens
                            {row.avg_latency_ms ? ` · ${Math.round(Number(row.avg_latency_ms))}ms avg` : ""}
                          </p>
                        </div>
                        <div className="shrink-0 text-right font-mono">
                          <p className="font-semibold text-ink">{Number(row.requests).toLocaleString()} req</p>
                          <p className="text-[11px] text-muted">{formatUsd(Number(row.cost_usd || 0))}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-line bg-bg/35 p-4 space-y-3">
                  <p className="text-[11.5px] font-semibold uppercase tracking-wider text-muted">
                    Providers &amp; active stores
                  </p>
                  <div className="space-y-2">
                    {(usageData.by_provider ?? []).map((row) => (
                      <div key={row.provider} className="flex items-center justify-between gap-2 text-[12.5px]">
                        <div className="flex items-center gap-2 min-w-0">
                          {isProviderId(row.provider) ? renderProviderLogo(row.provider, "h-4 w-4 shrink-0") : null}
                          <span className="truncate font-medium text-ink">
                            {isProviderId(row.provider) ? PROVIDER_META[row.provider].name : row.provider}
                          </span>
                          {Number(row.errors || 0) > 0 && (
                            <span className="rounded-md bg-rose-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
                              {row.errors} err
                            </span>
                          )}
                        </div>
                        <div className="shrink-0 text-right font-mono">
                          <span className="font-semibold text-ink">{Number(row.requests).toLocaleString()}</span>
                          <span className="ml-2 text-[11px] text-muted">{formatUsd(Number(row.cost_usd || 0))}</span>
                        </div>
                      </div>
                    ))}
                  </div>

                  {(usageData.by_tenant ?? []).length > 0 && (
                    <div className="border-t border-line pt-2.5 space-y-1.5">
                      <p className="text-[11px] font-semibold text-muted">Top stores</p>
                      {(usageData.by_tenant ?? []).slice(0, 3).map((t) => (
                        <div key={t.tenant_id} className="flex items-center justify-between gap-2 text-[12px]">
                          <span className="truncate text-ink">{t.tenant_name}</span>
                          <span className="shrink-0 font-mono text-muted">
                            {Number(t.credits).toLocaleString()} cr · {Number(t.requests).toLocaleString()} req
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : !usageLoading ? (
              <div className="rounded-xl border border-dashed border-line bg-bg/30 px-4 py-5 text-center text-[12.5px] text-muted">
                No AI requests recorded in the last {usageDays} days yet. Token consumption, latency, and estimated USD spend will appear here automatically.
              </div>
            ) : null}
          </section>

          {/* 7. Other provider keys */}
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
                    Store standby keys for cross-provider Vision/Image models, instant switching, and automatic failover.
                  </p>
                </div>
              </div>
              <span className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-line bg-bg px-3 text-[12px] font-semibold text-ink">
                {showOtherKeys ? "Hide keys" : "Show keys"}
                {showOtherKeys ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              </span>
            </button>

            {showOtherKeys && (
              <div className="mt-4 space-y-4 border-t border-line pt-4">
                {PROVIDER_IDS.filter((pid) => pid !== activeProvider).map((pid) => {
                  const prov = PROVIDER_META[pid];
                  const ks = getKeyState(pid);
                  const testKey = `other:${pid}`;
                  const otherResult = testResults[testKey];
                  const provLive = liveMeta[pid];

                  return (
                    <div
                      key={pid}
                      className="rounded-xl border border-line bg-bg/40 p-4 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          {renderProviderLogo(pid, "h-4 w-4")}
                          <span className="text-[13.5px] font-semibold text-ink">{prov.name} API key</span>
                          {ks.status === "saved" && (
                            <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                              ✓ API key saved
                            </span>
                          )}
                          {ks.status === "unsaved" && (
                            <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                              Unsaved key
                            </span>
                          )}
                          {ks.status === "removing" && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
                              <span>Will remove on save</span>
                              <button
                                type="button"
                                onClick={() => undoKeyRemoval(pid)}
                                className="cursor-pointer underline hover:opacity-80"
                              >
                                Undo
                              </button>
                            </span>
                          )}
                          {provLive?.source === "live" && (
                            <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                              {provLive.totalCount} live
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void fetchLiveModels(pid)}
                            disabled={fetchingModelsFor === pid || !ks.usable}
                            className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-[11.5px] font-semibold text-ink hover:bg-bg disabled:opacity-45"
                            title={`Fetch live models from ${prov.name}`}
                          >
                            <RefreshCw
                              size={11}
                              className={fetchingModelsFor === pid ? "animate-spin text-accent" : "text-accent"}
                            />
                            <span>Models</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void runCapabilityTest({
                                slotKey: testKey,
                                provider: pid,
                                model: getModelForProvider(pid),
                                capability: "chat",
                              })
                            }
                            disabled={testingSlot === testKey || !ks.usable}
                            className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-[11.5px] font-semibold text-ink hover:bg-bg disabled:opacity-45"
                          >
                            {testingSlot === testKey ? (
                              <RefreshCw size={11} className="animate-spin" />
                            ) : (
                              <Zap size={11} className="text-amber-500" />
                            )}
                            <span>Test</span>
                          </button>
                          {ks.hasSaved && !ks.removing && (
                            <button
                              type="button"
                              onClick={() => queueKeyRemoval(pid)}
                              aria-label={`Remove ${prov.name} API key`}
                              className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-rose-200 bg-rose-50/70 px-2.5 text-[11.5px] font-semibold text-rose-700 hover:bg-rose-100/80 dark:border-rose-900/60 dark:bg-rose-950/35 dark:text-rose-300"
                            >
                              <Trash2 size={11} />
                              <span>Remove</span>
                            </button>
                          )}
                          {ks.hasDraft && (
                            <button
                              type="button"
                              onClick={() => updateDraftKey(pid, "")}
                              aria-label={`Clear unsaved ${prov.name} draft`}
                              className="inline-flex h-8 cursor-pointer items-center justify-center rounded-lg border border-line bg-surface px-2 text-muted hover:text-ink"
                            >
                              <X size={12} />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="relative flex items-center">
                        <input
                          type={showKey[pid] ? "text" : "password"}
                          value={draftKeyMap[pid]}
                          onChange={(e) => updateDraftKey(pid, e.target.value)}
                          autoComplete="off"
                          placeholder={
                            ks.removing
                              ? "Will be removed on save — paste a new key to cancel"
                              : ks.hasSaved
                                ? `Saved (${ks.masked}) — paste a new key to replace`
                                : prov.placeholder
                          }
                          className="h-10 w-full rounded-xl border border-line bg-surface pl-3.5 pr-10 font-mono text-[13px] text-ink outline-none focus:border-accent"
                        />
                        <button
                          type="button"
                          onClick={() => setShowKey((prev) => ({ ...prev, [pid]: !prev[pid] }))}
                          aria-label={showKey[pid] ? `Hide ${prov.name} key` : `Show ${prov.name} key`}
                          className="absolute right-3 cursor-pointer text-muted hover:text-ink"
                        >
                          {showKey[pid] ? <EyeOff size={15} /> : <Eye size={15} />}
                        </button>
                      </div>

                      {otherResult && (
                        <div
                          className={`flex items-start gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11.5px] ${
                            otherResult.ok
                              ? "border-emerald-200 bg-emerald-50/75 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-200"
                              : "border-rose-200 bg-rose-50/75 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/35 dark:text-rose-200"
                          }`}
                        >
                          {otherResult.ok ? (
                            <CheckCircle2 size={13} className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <AlertCircle size={13} className="mt-0.5 shrink-0 text-rose-600 dark:text-rose-400" />
                          )}
                          <span>{otherResult.message}</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Right Sticky "ON THIS PAGE" Card */}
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
