"use client";

import {
  ArrowUp,
  Check,
  ChevronDown,
  Clock,
  Phone,
  Plus,
  RotateCcw,
  ShoppingBag,
  Bot,
} from "lucide-react";
import { CSSProperties, FormEvent, useEffect, useRef, useState } from "react";
import { AiChatAvatar } from "./components/ai-chat-avatar";

type SuggestedProduct = {
  id: string;
  name: string;
  price: string;
};

type StorefrontMessage = {
  id: string;
  sender: "user" | "assistant";
  text: string;
  time: string;
  suggestedProducts?: SuggestedProduct[];
};

const POPULAR_QUESTIONS = [
  {
    q: "What do you recommend?",
    sub: "Popular picks",
    icon: Bot,
  },
  {
    q: "How do I place an order?",
    sub: "Doorstep delivery",
    icon: ShoppingBag,
  },
  {
    q: "What are your store hours?",
    sub: "Timings & availability",
    icon: Clock,
  },
  {
    q: "How can I contact you?",
    sub: "Phone & location",
    icon: Phone,
  },
];

const THEME_ACCENTS: Record<string, string> = {
  emerald: "#16a34a",
  grocer: "#16a34a",
  obsidian: "#0f172a",
  indigo: "#4f46e5",
  orange: "#ea580c",
  sunset: "#ea580c",
  rose: "#e11d48",
};

export type StorefrontAiPublicStatusProp = {
  loaded?: boolean;
  storefrontAiReady: boolean;
  voiceAgentReady?: boolean;
  supportAiEnabled?: boolean;
};

export function StorefrontAiWidget({
  storeName,
  slug,
  theme = "emerald",
  accent,
  aiPublicStatus,
  voiceSearchEnabled: _voiceSearchEnabled,
  trackerDocked = false,
  hasBottomBar = false,
  hidden = false,
  hideLauncher = false,
  open: controlledOpen,
  onOpenChange,
  onAddToCart,
}: {
  storeName: string;
  slug: string;
  theme?: string;
  accent?: string;
  aiPublicStatus?: StorefrontAiPublicStatusProp;
  voiceSearchEnabled?: boolean;
  trackerDocked?: boolean;
  hasBottomBar?: boolean;
  hidden?: boolean;
  hideLauncher?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onAddToCart?: (productId: string) => void;
}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const isOpen = controlledOpen !== undefined ? controlledOpen : internalOpen;
  const setIsOpen = (next: boolean) => {
    if (controlledOpen === undefined) setInternalOpen(next);
    onOpenChange?.(next);
  };
  const hasPreloadedStatus = aiPublicStatus !== undefined;
  const [fetchedGuestEnabled, setFetchedGuestEnabled] = useState(true);
  const guestEnabled =
    aiPublicStatus !== undefined ? aiPublicStatus.storefrontAiReady : fetchedGuestEnabled;
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [messages, setMessages] = useState<StorefrontMessage[]>([]);
  const [addedItems, setAddedItems] = useState<Record<string, boolean>>({});
  const chatBottomRef = useRef<HTMLDivElement>(null);

  const primaryHex =
    accent && /^#[0-9a-f]{3,8}$/i.test(accent)
      ? accent
      : THEME_ACCENTS[theme] ?? "var(--sf-primary)";

  const themeVars = {
    "--bot-a": primaryHex,
    "--bot-tint": `color-mix(in srgb, ${primaryHex} 13%, var(--sf-tint-base, white))`,
    "--bot-border": `color-mix(in srgb, ${primaryHex} 28%, var(--sf-border, currentColor))`,
  } as CSSProperties;

  useEffect(() => {
    if (hasPreloadedStatus) return;
    fetch("/api/v1/public/ai/status", { headers: { Accept: "application/json" } })
      .then((res) => res.json())
      .then(
        (data: {
          data?: {
            ready?: boolean;
            ai_ready?: boolean;
            guest_chat_enabled?: boolean;
            storefront_ai_enabled?: boolean;
          };
        }) => {
          const ready = data?.data?.ready ?? data?.data?.ai_ready;
          if (
            ready === false ||
            data?.data?.guest_chat_enabled === false ||
            data?.data?.storefront_ai_enabled === false
          ) {
            setFetchedGuestEnabled(false);
          }
        },
      )
      .catch(() => {});
  }, [hasPreloadedStatus]);

  useEffect(() => {
    if (isOpen) {
      chatBottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, isLoading, isOpen]);

  const sendMessage = async (preset?: string) => {
    const text = (preset ?? input).trim();
    if (!text || isLoading) return;
    if (!preset) setInput("");

    const priorHistory = messages.slice(-8).map((m) => ({
      role: m.sender === "user" ? "user" : "assistant",
      content: m.text,
    }));
    const userMsg: StorefrontMessage = {
      id: Date.now().toString(),
      sender: "user",
      text,
      time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };
    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    setIsLoading(true);

    try {
      const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/ai`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          message: text,
          history: priorHistory,
        }),
      });
      const json = (await res.json()) as {
        data?: { reply?: string; suggested_products?: SuggestedProduct[] };
        error?: { message?: string };
      };

      const replyText = res.ok
        ? json.data?.reply || "Here are the store details I found for you."
        : json.error?.message || "Store AI assistant is temporarily unavailable.";

      setMessages((prev) => [
        ...prev,
        {
          id: (Date.now() + 1).toString(),
          sender: "assistant",
          text: replyText,
          time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          suggestedProducts: json.data?.suggested_products,
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: (Date.now() + 1).toString(),
          sender: "assistant",
          text: "Could not connect to the store assistant. Please try again in a moment.",
          time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleItemAdd = (prod: SuggestedProduct) => {
    onAddToCart?.(prod.id);
    setAddedItems((prev) => ({ ...prev, [prod.id]: true }));
    setTimeout(() => {
      setAddedItems((prev) => ({ ...prev, [prod.id]: false }));
    }, 1800);
  };

  if (!guestEnabled || hidden) return null;

  const bottomOffsetClass = hasBottomBar
    ? "bottom-[82px]"
    : trackerDocked
      ? "bottom-[72px]"
      : "bottom-5";

  return (
    <div style={themeVars}>
      {/* Floating AI Avatar Orb Launcher (Hidden when docked in bottom nav bar) */}
      {!isOpen && !hideLauncher && (
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          aria-label={`Ask ${storeName}`}
          className={`fixed right-4 sm:right-6 ${bottomOffsetClass} z-40 cursor-pointer rounded-full transition hover:scale-105 active:scale-95`}
        >
          <AiChatAvatar primaryColor={primaryHex} size="lg" />
        </button>
      )}

      {/* Image 3 Sheet Overlay (Bottom Sheet on Mobile, Floating Sheet Card on Desktop) */}
      {isOpen && (
        <>
          <div
            onClick={() => setIsOpen(false)}
            className="fixed inset-0 z-50 bg-slate-900/50 transition-opacity"
          />
          <div className="fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[88vh] w-full flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:inset-x-auto sm:right-6 sm:bottom-6 sm:w-[410px] sm:max-h-[640px] sm:rounded-3xl sm:border sm:border-slate-200/80">
            {/* Mobile Drag Handle */}
            <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-slate-200 sm:hidden" />

            {/* Header */}
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3.5">
              <div className="flex items-center gap-3 min-w-0">
                <div className="relative shrink-0">
                  <AiChatAvatar primaryColor={primaryHex} size="sm" />
                  <span className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full bg-emerald-500 ring-2 ring-white" />
                </div>
                <div className="min-w-0">
                  <h3 className="truncate text-[15px] font-semibold text-slate-900">Ask {storeName}</h3>
                  <p className="text-[14px] text-slate-500">
                    <span className="font-semibold text-emerald-600">Online</span> · Products &amp; ordering help
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setMessages([])}
                  title="Restart conversation"
                  className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-slate-800"
                >
                  <RotateCcw className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  title="Minimize"
                  className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full bg-slate-100 text-slate-600 transition hover:bg-slate-200"
                >
                  <ChevronDown className="h-4.5 w-4.5" />
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
              {messages.length === 0 ? (
                <>
                  {/* Centered Sparkle Hero Card */}
                  <div
                    style={{
                      background: `radial-gradient(circle at top, var(--bot-tint) 0%, #ffffff 78%)`,
                      borderColor: "var(--bot-border)",
                    }}
                    className="rounded-2xl border p-5 text-center space-y-2.5"
                  >
                    <div className="mx-auto flex justify-center">
                      <AiChatAvatar primaryColor={primaryHex} size="lg" />
                    </div>
                    <h4 className="text-[17px] font-semibold tracking-tight text-slate-900">
                      How can we help?
                    </h4>
                    <p className="text-[13.5px] leading-relaxed text-slate-600">
                      I can help with the catalog, ordering, delivery times, and how to reach the store. Ask anything — or pick a suggestion below.
                    </p>
                  </div>

                  {/* POPULAR QUESTIONS 2x2 Grid */}
                  <div className="space-y-2.5">
                    <p className="text-[13.5px] font-semibold uppercase tracking-wider text-slate-400">
                      Popular Questions
                    </p>
                    <div className="grid grid-cols-2 gap-2.5">
                      {POPULAR_QUESTIONS.map((item) => {
                        const Icon = item.icon;
                        return (
                          <button
                            key={item.q}
                            type="button"
                            onClick={() => void sendMessage(item.q)}
                            className="flex cursor-pointer items-start gap-2.5 rounded-2xl border border-slate-200/85 bg-white p-3 text-left shadow-2xs transition hover:border-slate-300 hover:bg-slate-50/70"
                          >
                            <span
                              style={{ backgroundColor: "var(--bot-tint)", color: "var(--bot-a)" }}
                              className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full"
                            >
                              <Icon className="h-3.5 w-3.5" />
                            </span>
                            <div className="min-w-0">
                              <p className="text-[13.5px] font-semibold leading-snug text-slate-900">{item.q}</p>
                              <p className="mt-0.5 text-[13.5px] text-slate-500">{item.sub}</p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </>
              ) : (
                <div className="space-y-3.5">
                  {messages.map((m) => {
                    const isBot = m.sender === "assistant";
                    return (
                      <div key={m.id} className={`flex flex-col ${isBot ? "items-start" : "items-end"}`}>
                        <div className={`flex max-w-[88%] gap-2 ${isBot ? "flex-row" : "flex-row-reverse"}`}>
                          {isBot && (
                            <div
                              style={{ backgroundColor: "var(--bot-tint)", color: "var(--bot-a)" }}
                              className="flex size-7 shrink-0 items-center justify-center rounded-full"
                            >
                              <Bot className="h-3.5 w-3.5" />
                            </div>
                          )}
                          <div
                            style={!isBot ? { backgroundColor: "var(--bot-a)" } : undefined}
                            className={`space-y-1 rounded-2xl px-3.5 py-2.5 text-[13.5px] leading-relaxed ${
                              isBot
                                ? "rounded-tl-xs border border-slate-200 bg-slate-50/80 text-slate-800"
                                : "rounded-tr-xs text-white shadow-xs"
                            }`}
                          >
                            <div className="whitespace-pre-line">{renderFormattedStoreText(m.text, primaryHex)}</div>
                            <div className={`text-right text-[14px] ${isBot ? "text-slate-400" : "text-white/80"}`}>
                              {m.time}
                            </div>
                          </div>
                        </div>

                        {isBot && m.suggestedProducts && m.suggestedProducts.length > 0 && (
                          <div className="mt-2.5 ml-9 flex w-[85%] flex-col gap-1.5">
                            <span className="text-[14px] font-semibold uppercase tracking-wider text-slate-400">
                              Suggested Items
                            </span>
                            <div className="grid gap-1.5">
                              {m.suggestedProducts.map((prod) => {
                                const isAdded = addedItems[prod.id];
                                return (
                                  <div
                                    key={prod.id}
                                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-2.5 shadow-2xs"
                                  >
                                    <div className="min-w-0">
                                      <span className="block truncate text-[13.5px] font-semibold text-slate-900">
                                        {prod.name}
                                      </span>
                                      <span
                                        style={{ color: "var(--bot-a)" }}
                                        className="text-[13.5px] font-semibold"
                                      >
                                        {prod.price}
                                      </span>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => handleItemAdd(prod)}
                                      style={
                                        isAdded
                                          ? { backgroundColor: "var(--bot-a)", color: "#ffffff" }
                                          : { backgroundColor: "var(--bot-tint)", color: "var(--bot-a)" }
                                      }
                                      className="flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[13.5px] font-semibold transition"
                                    >
                                      {isAdded ? (
                                        <>
                                          <Check className="h-3 w-3" /> Added
                                        </>
                                      ) : (
                                        <>
                                          <Plus className="h-3 w-3" /> Add
                                        </>
                                      )}
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {isLoading && (
                    <div className="flex justify-start gap-2">
                      <div
                        style={{ backgroundColor: "var(--bot-tint)", color: "var(--bot-a)" }}
                        className="flex size-7 shrink-0 items-center justify-center rounded-full"
                      >
                        <Bot className="h-3.5 w-3.5" />
                      </div>
                      <div className="flex items-center gap-1.5 rounded-2xl rounded-tl-xs border border-slate-200 bg-slate-50 px-3.5 py-3">
                        <span style={{ backgroundColor: "var(--bot-a)" }} className="h-1.5 w-1.5 rounded-full animate-bounce [animation-delay:-0.3s]" />
                        <span style={{ backgroundColor: "var(--bot-a)" }} className="h-1.5 w-1.5 rounded-full animate-bounce [animation-delay:-0.15s]" />
                        <span style={{ backgroundColor: "var(--bot-a)" }} className="h-1.5 w-1.5 rounded-full animate-bounce" />
                      </div>
                    </div>
                  )}
                  <div ref={chatBottomRef} />
                </div>
              )}
            </div>

            {/* Pill Composer */}
            <form
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                void sendMessage();
              }}
              className="border-t border-slate-100 bg-white px-4 pt-3 pb-3"
            >
              <div
                style={{ borderColor: "var(--bot-border)" }}
                className="flex items-center gap-2 rounded-full border-2 bg-white px-4 py-1.5 focus-within:ring-2 focus-within:ring-slate-900/5 transition"
              >
                <input
                  type="text"
                  placeholder="Ask about the catalog..."
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  disabled={isLoading}
                  className="w-full bg-transparent text-[14px] text-slate-900 placeholder:text-slate-400 outline-none"
                />
                <button
                  type="submit"
                  disabled={!input.trim() || isLoading}
                  aria-label="Send question"
                  style={{ backgroundColor: "var(--bot-a)" }}
                  className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-white shadow-xs transition hover:opacity-90 disabled:opacity-40"
                >
                  <ArrowUp className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-1.5 text-center text-[13.5px] text-slate-400">
                Enter to send · {storeName || "Store"} AI Assistant
              </p>
            </form>
          </div>
        </>
      )}
    </div>
  );
}

function renderFormattedStoreText(text: string, accentHex: string) {
  return text.split("\n").map((line, idx) => {
    const trimmed = line.trim();
    if (trimmed.startsWith("### ")) {
      return (
        <h4 key={idx} className="mt-1 mb-0.5 text-[13.5px] font-semibold text-slate-900">
          {trimmed.replace("### ", "")}
        </h4>
      );
    }
    if (trimmed.startsWith("- ")) {
      const content = trimmed.substring(2);
      return (
        <div key={idx} className="my-0.5 ml-1 flex items-start gap-1.5">
          <span style={{ color: accentHex }} className="font-semibold">
            •
          </span>
          <span>{replaceStoreBold(content)}</span>
        </div>
      );
    }
    return (
      <p key={idx} className="my-0.5">
        {replaceStoreBold(trimmed)}
      </p>
    );
  });
}

function replaceStoreBold(str: string) {
  const parts = str.split(/(\*\*.*?\*\*)/g);
  return parts.map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return (
        <strong key={index} className="font-semibold text-slate-900">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return part;
  });
}
