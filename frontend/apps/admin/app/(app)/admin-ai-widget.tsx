"use client";

import {
  Activity,
  AlertCircle,
  ArrowUpRight,
  Bot,
  Building2,
  CreditCard,
  RotateCcw,
  Send,
  Settings,
  SlidersHorizontal,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { FormEvent, KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/api";

type QuickLink = { label: string; href: string };
type StatBadge = { label: string; value: string };

type Message = {
  id: string;
  sender: "user" | "assistant";
  text: string;
  time: string;
  quickLinks?: QuickLink[];
  statsBadges?: StatBadge[];
};

interface AiWidgetStatus {
  loaded: boolean;
  aiEnabled: boolean;
  adminAiEnabled: boolean;
  isReady: boolean;
  activeProvider: string;
  fallbackToLocalRag: boolean;
}

interface AiSettingsPayload {
  ai_enabled?: boolean;
  admin_ai_enabled?: boolean;
  is_ready?: boolean;
  ready?: boolean;
  active_provider?: string;
  provider?: string | null;
  fallback_to_local_rag?: boolean;
}

const STICKY_SAVE_BAR_PREFIXES = [
  "/ai-settings",
  "/general-settings",
  "/push-notifications",
  "/google-login",
  "/legal",
  "/mail",
  "/sms",
  "/whatsapp",
  "/currencies",
  "/languages",
  "/license",
  "/modules",
  "/gateways",
  "/landing-cms",
  "/email-templates",
  "/templates",
];

const PROVIDER_LABELS: Record<string, string> = {
  gemini: "Google Gemini",
  openai: "OpenAI",
  anthropic: "Anthropic Claude",
  groq: "Groq",
  local_rag: "Local RAG",
};

const POPULAR_ADMIN_QUESTIONS = [
  { q: "How many active stores?", sub: "Signups & trial overview" },
  { q: "Check platform health", sub: "API, database & queue" },
  { q: "How is AI configured?", sub: "Cloud key & guest chat" },
  { q: "Payments & billing summary", sub: "Subscriptions & revenue" },
];

const JUMP_ADMIN_PAGES = [
  { label: "Stores", href: "/tenants", icon: Building2 },
  { label: "Subscriptions & Plans", href: "/subscriptions", icon: CreditCard },
  { label: "Platform Settings", href: "/general-settings", icon: SlidersHorizontal },
];

function normalizeAdminHref(rawHref: string): string {
  const trimmed = (rawHref || "/").trim();
  if (!trimmed) return "/";
  const withSlash = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  const stripped = withSlash.replace(/^\/superadmin(?=\/|$)/, "");
  return stripped || "/";
}

function readXsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

export function AdminAiWidget() {
  const pathname = usePathname();
  const [isOpen, setIsOpen] = useState(false);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [status, setStatus] = useState<AiWidgetStatus>({
    loaded: false,
    aiEnabled: true,
    adminAiEnabled: true,
    isReady: false,
    activeProvider: "",
    fallbackToLocalRag: false,
  });

  const chatBottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const normalizedPath = (pathname || "/").replace(/^\/superadmin(?=\/|$)/, "") || "/";
  const hasStickySaveBar = STICKY_SAVE_BAR_PREFIXES.some(
    (prefix) =>
      normalizedPath === prefix ||
      normalizedPath.startsWith(`${prefix}/`) ||
      normalizedPath.startsWith(`${prefix}-`),
  );

  const applySettingsPayload = useCallback((d?: AiSettingsPayload | null) => {
    if (!d) return;
    const aiEnabled = d.ai_enabled ?? true;
    const adminAiEnabled = d.admin_ai_enabled ?? true;
    const isReady = Boolean(d.is_ready ?? d.ready ?? false);
    const activeProvider = String(d.active_provider ?? d.provider ?? "");
    const fallbackToLocalRag = Boolean(d.fallback_to_local_rag ?? false);

    setStatus({
      loaded: true,
      aiEnabled,
      adminAiEnabled,
      isReady,
      activeProvider,
      fallbackToLocalRag,
    });

    if (!aiEnabled || !adminAiEnabled) {
      setIsOpen(false);
    }
  }, []);

  const fetchStatus = useCallback(async () => {
    try {
      const res = await api<{ data?: AiSettingsPayload }>("/api/v1/platform/ai/settings");
      applySettingsPayload(res?.data);
      return;
    } catch {
      // Fallback for restricted admin staff who lack settings.view
    }

    try {
      const res = await api<{ data?: AiSettingsPayload }>("/api/v1/public/ai/status");
      applySettingsPayload(res?.data);
    } catch {
      setStatus((prev) => ({ ...prev, loaded: true }));
    }
  }, [applySettingsPayload]);

  useEffect(() => {
    void fetchStatus();
  }, [fetchStatus]);

  useEffect(() => {
    function handleSettingsUpdated(event: Event) {
      const custom = event as CustomEvent<AiSettingsPayload | undefined>;
      if (custom.detail && typeof custom.detail === "object") {
        applySettingsPayload(custom.detail);
      }
      void fetchStatus();
    }

    window.addEventListener("selfx:ai-settings-updated", handleSettingsUpdated);
    return () => {
      window.removeEventListener("selfx:ai-settings-updated", handleSettingsUpdated);
    };
  }, [applySettingsPayload, fetchStatus]);

  useEffect(() => {
    if (isOpen) {
      chatBottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, isLoading, isOpen]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
  }, [input, isOpen]);

  const sendMessage = async (preset?: string) => {
    const text = (preset ?? input).trim();
    if (!text || isLoading) return;
    if (!preset) {
      setInput("");
      if (textareaRef.current) {
        textareaRef.current.style.height = "auto";
      }
    }

    const userMsg: Message = {
      id: Date.now().toString(),
      sender: "user",
      text,
      time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };

    setMessages((prev) => [...prev, userMsg]);
    setIsLoading(true);

    try {
      const res = await fetch("/api/v1/platform/ai/chat", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": readXsrfToken(),
        },
        body: JSON.stringify({
          message: text,
          history: messages.slice(-6).map((m) => ({
            role: m.sender === "user" ? "user" : "assistant",
            content: m.text,
          })),
        }),
      });
      const json = (await res.json()) as {
        data?: {
          reply?: string;
          stats_badges?: StatBadge[];
          quick_links?: QuickLink[];
        };
        error?: { message?: string };
      };
      if (!res.ok) {
        throw new Error(json?.error?.message || "Platform AI assistant is unavailable right now.");
      }

      setMessages((prev) => [
        ...prev,
        {
          id: (Date.now() + 1).toString(),
          sender: "assistant",
          text: json.data?.reply || "No reply generated.",
          time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          quickLinks: json.data?.quick_links ?? [],
          statsBadges: json.data?.stats_badges ?? [],
        },
      ]);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : null;
      setMessages((prev) => [
        ...prev,
        {
          id: (Date.now() + 1).toString(),
          sender: "assistant",
          text: msg || "Unable to load live platform telemetry right now. Please check your session and try again.",
          time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void sendMessage();
    }
  };

  // Respect ai_enabled & admin_ai_enabled switches cleanly
  if (!status.loaded || !status.aiEnabled || !status.adminAiEnabled) {
    return null;
  }

  const fabPositionClass = hasStickySaveBar ? "bottom-24 right-5" : "bottom-5 right-5";
  const drawerPositionClass = hasStickySaveBar
    ? "bottom-[152px] right-5 max-h-[calc(100vh-176px)]"
    : "bottom-[76px] right-5 max-h-[calc(100vh-110px)]";

  const providerLabel = PROVIDER_LABELS[status.activeProvider] || "";
  const statusBadge = status.isReady
    ? status.activeProvider === "local_rag"
      ? {
          label: "Local RAG",
          dotClass: "bg-sky-500",
          pillClass:
            "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-300",
        }
      : {
          label: "Connected",
          dotClass: "bg-emerald-500",
          pillClass:
            "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300",
        }
    : status.fallbackToLocalRag
      ? {
          label: "Local fallback",
          dotClass: "bg-sky-500",
          pillClass:
            "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-300",
        }
      : {
          label: "Key needed",
          dotClass: "bg-amber-500",
          pillClass:
            "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200",
        };

  return (
    <>
      {isOpen ? (
        <button
          type="button"
          onClick={() => setIsOpen(false)}
          aria-label="Close AI Assistant"
          className={`fixed ${fabPositionClass} z-50 flex size-11 cursor-pointer items-center justify-center rounded-full bg-accent text-accent-ink shadow-xl transition hover:opacity-95`}
        >
          <X className="h-5 w-5" />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          aria-label="Ask AI"
          className={`fixed ${fabPositionClass} z-50 inline-flex cursor-pointer items-center gap-2 rounded-full bg-accent px-4 py-2.5 text-[13px] font-semibold text-accent-ink shadow-xl transition hover:opacity-95 active:scale-[0.98]`}
        >
          <Bot className="h-4 w-4" />
          <span>Ask AI</span>
        </button>
      )}

      {isOpen && (
        <div
          className={`fixed ${drawerPositionClass} z-50 flex h-[560px] w-[390px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl`}
        >
          {/* Header */}
          <div className="flex items-center justify-between border-b border-line bg-surface px-4 py-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-ink shadow-2xs">
                <Bot className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-[13.5px] font-semibold text-ink">AI Assistant</span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${statusBadge.pillClass}`}
                  >
                    <span className={`size-1.5 rounded-full ${statusBadge.dotClass}`} />
                    <span>{statusBadge.label}</span>
                  </span>
                </div>
                <p className="truncate text-xs text-muted">
                  Super Admin Operations{providerLabel ? ` · ${providerLabel}` : ""}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setMessages([])}
                title="Reset conversation"
                className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg text-muted transition hover:bg-bg hover:text-ink"
              >
                <RotateCcw className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                title="Close"
                className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg text-muted transition hover:bg-bg hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto bg-surface px-4 py-3.5">
            {!status.isReady && !status.fallbackToLocalRag && (
              <div className="mb-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-200">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="leading-snug">
                    No active cloud API key is configured yet. Add a provider key to enable full platform AI answers.
                  </p>
                  <Link
                    href="/ai-settings"
                    onClick={() => setIsOpen(false)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-900 underline underline-offset-2 hover:opacity-80 dark:text-amber-200"
                  >
                    <Settings className="h-3 w-3" />
                    <span>Open AI Settings</span>
                  </Link>
                </div>
              </div>
            )}

            {messages.length === 0 ? (
              <div className="space-y-4">
                <div className="space-y-2 rounded-2xl border border-line bg-bg/70 p-3.5">
                  <div className="flex items-center gap-2.5">
                    <div className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-ink">
                      <Activity className="h-4 w-4" />
                    </div>
                    <div>
                      <h3 className="text-[13px] font-semibold leading-tight text-ink">How can I help?</h3>
                      <p className="text-xs text-muted">Live platform telemetry &amp; admin shortcuts</p>
                    </div>
                  </div>
                  <p className="text-xs leading-relaxed text-muted">
                    Query live store counts, API &amp; database health, AI provider keys, and SaaS subscription metrics across the entire platform.
                  </p>
                </div>

                <div className="space-y-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                    Jump to a page
                  </p>
                  <div className="space-y-1.5">
                    {JUMP_ADMIN_PAGES.map((item) => {
                      const Icon = item.icon;
                      return (
                        <Link
                          key={item.href}
                          href={normalizeAdminHref(item.href)}
                          onClick={() => setIsOpen(false)}
                          className="flex items-center justify-between rounded-xl border border-line bg-surface px-3 py-2 transition hover:border-accent/50 hover:bg-bg/50"
                        >
                          <div className="flex items-center gap-2.5">
                            <span className="flex size-7 items-center justify-center rounded-lg bg-accent text-accent-ink">
                              <Icon className="h-3.5 w-3.5" />
                            </span>
                            <span className="text-[13px] font-semibold text-ink">{item.label}</span>
                          </div>
                          <ArrowUpRight className="h-3.5 w-3.5 text-muted" />
                        </Link>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-3.5">
                {messages.map((m) => {
                  const isUser = m.sender === "user";
                  return (
                    <div key={m.id} className={`flex flex-col ${isUser ? "items-end" : "items-start"}`}>
                      <div className={`flex max-w-[90%] gap-2 ${isUser ? "flex-row-reverse" : "flex-row"}`}>
                        {!isUser && (
                          <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-ink shadow-2xs">
                            <Bot className="h-3.5 w-3.5" />
                          </div>
                        )}
                        <div
                          className={`rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed ${
                            isUser
                              ? "rounded-tr-xs bg-accent text-accent-ink shadow-xs"
                              : "rounded-tl-xs border border-line bg-bg/65 text-ink"
                          }`}
                        >
                          <div className="whitespace-pre-line">{renderAdminFormattedText(m.text)}</div>
                          <div
                            className={`mt-1 text-right text-[11px] ${
                              isUser ? "opacity-75" : "text-muted"
                            }`}
                          >
                            {m.time}
                          </div>
                        </div>
                      </div>

                      {!isUser && m.statsBadges && m.statsBadges.length > 0 && (
                        <div className="mt-2 ml-9 flex flex-wrap gap-1.5">
                          {m.statsBadges.map((sb) => (
                            <span
                              key={sb.label}
                              className="inline-flex items-center gap-1 rounded-lg border border-line bg-bg px-2 py-0.5 text-[11px] font-semibold text-ink"
                            >
                              <span className="text-muted">{sb.label}:</span>
                              <span>{sb.value}</span>
                            </span>
                          ))}
                        </div>
                      )}

                      {!isUser && m.quickLinks && m.quickLinks.length > 0 && (
                        <div className="mt-2 ml-9 flex flex-wrap gap-1.5">
                          {m.quickLinks.map((ql) => (
                            <Link
                              key={ql.href + ql.label}
                              href={normalizeAdminHref(ql.href)}
                              onClick={() => setIsOpen(false)}
                              className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-semibold text-accent transition hover:border-accent hover:bg-accent-soft"
                            >
                              <span>{ql.label}</span>
                              <ArrowUpRight className="h-3 w-3" />
                            </Link>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}

                {isLoading && (
                  <div className="flex justify-start gap-2">
                    <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-ink">
                      <Bot className="h-3.5 w-3.5" />
                    </div>
                    <div className="flex items-center gap-1.5 rounded-2xl rounded-tl-xs border border-line bg-bg/65 px-3.5 py-3">
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-accent [animation-delay:-0.3s]" />
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-accent [animation-delay:-0.15s]" />
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-accent" />
                    </div>
                  </div>
                )}
                <div ref={chatBottomRef} />
              </div>
            )}
          </div>

          {messages.length === 0 && (
            <div className="border-t border-line/70 bg-surface px-4 pt-2.5 pb-1.5">
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
                Popular questions
              </p>
              <div className="flex gap-2 overflow-x-auto pb-1">
                {POPULAR_ADMIN_QUESTIONS.map((item) => (
                  <button
                    key={item.q}
                    type="button"
                    onClick={() => void sendMessage(item.q)}
                    className="shrink-0 cursor-pointer rounded-xl border border-line bg-bg/50 px-3 py-2 text-left transition hover:border-accent/60 hover:bg-accent-soft"
                  >
                    <p className="whitespace-nowrap text-xs font-semibold text-ink">{item.q}</p>
                    <p className="whitespace-nowrap text-[11px] text-muted">{item.sub}</p>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Bordered Composer with auto-sizing textarea */}
          <form
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              void sendMessage();
            }}
            className="border-t border-line bg-surface px-3.5 pt-2.5 pb-2.5"
          >
            <div className="flex items-end gap-2 rounded-xl border-2 border-accent/65 bg-surface px-3 py-1.5 transition focus-within:border-accent">
              <textarea
                ref={textareaRef}
                rows={1}
                placeholder="Ask about stores, health, or billing..."
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                disabled={isLoading}
                className="max-h-28 w-full resize-none bg-transparent py-1 text-[13px] leading-snug text-ink placeholder:text-muted outline-none"
              />
              <button
                type="submit"
                disabled={!input.trim() || isLoading}
                aria-label="Send message"
                className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-accent text-accent-ink transition hover:opacity-90 disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </div>
            <p className="mt-1.5 text-center text-[11px] text-muted">
              Enter to send · Shift+Enter for a new line
            </p>
          </form>
        </div>
      )}
    </>
  );
}

function renderAdminFormattedText(text: string) {
  return text.split("\n").map((line, idx) => {
    const trimmed = line.trim();
    if (trimmed.startsWith("### ")) {
      return (
        <h4 key={idx} className="mt-1 mb-0.5 text-[13px] font-semibold text-ink">
          {trimmed.replace("### ", "")}
        </h4>
      );
    }
    if (trimmed.startsWith("- ")) {
      const content = trimmed.substring(2);
      return (
        <div key={idx} className="my-0.5 ml-1 flex items-start gap-1.5">
          <span className="font-semibold text-accent">•</span>
          <span>{replaceAdminBold(content)}</span>
        </div>
      );
    }
    return (
      <p key={idx} className="my-0.5">
        {replaceAdminBold(trimmed)}
      </p>
    );
  });
}

function replaceAdminBold(str: string) {
  const parts = str.split(/(\*\*.*?\*\*)/g);
  return parts.map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return (
        <strong key={index} className="font-semibold text-ink">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return part;
  });
}
