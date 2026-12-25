"use client";

import {
  ArrowUpRight,
  Bot,
  CreditCard,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Smartphone,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { FormEvent, KeyboardEvent, useEffect, useRef, useState } from "react";
import { extractApiError, readXsrfCookie, safeParseJson } from "@/lib/ai-helpers";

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

const POPULAR_QUESTIONS = [
  {
    q: "How were sales today?",
    sub: "Today's orders & revenue",
  },
  {
    q: "What is low on stock?",
    sub: "Reorder alerts & quantities",
  },
  {
    q: "Check store availability",
    sub: "Hours & storefront status",
  },
  {
    q: "How do I manage POS & printers?",
    sub: "Terminals & departments",
  },
];

// Verified valid Console routes: /settings/gateways is handled by settings/[section]/page.tsx -> PaymentGatewaysSection
const JUMP_PAGES = [
  { label: "Settings", href: "/settings", icon: SlidersHorizontal },
  { label: "POS Terminals", href: "/pos-terminals", icon: Smartphone },
  { label: "Payment Gateways", href: "/settings/gateways", icon: CreditCard },
];

const PWA_ROUTES = new Set(["/pos", "/store-display", "/store", "/driver-app"]);

function hasStickyBottomBar(pathname: string | null): boolean {
  if (!pathname) return false;
  return (
    pathname === "/settings" ||
    pathname.startsWith("/settings/") ||
    pathname === "/online-store" ||
    pathname.startsWith("/online-store/") ||
    pathname === "/products/create" ||
    pathname.startsWith("/products/create/") ||
    pathname.startsWith("/products/categories/") ||
    pathname.startsWith("/products/subcategories/") ||
    pathname.startsWith("/products/brands/") ||
    pathname === "/printer-setup" ||
    pathname.startsWith("/printer-setup/") ||
    pathname === "/marketing/settings" ||
    pathname === "/reports/settings" ||
    /^\/inventory\/warehouses\/(?:new|[^/]+\/edit)(?:\/|$)/.test(pathname)
  );
}

export function TenantAiAssistantWidget() {
  const pathname = usePathname();
  const [isOpen, setIsOpen] = useState(false);
  const [storeName, setStoreName] = useState<string>("your store");
  const [aiReady, setAiReady] = useState(false);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const chatBottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const liftFab = hasStickyBottomBar(pathname);

  useEffect(() => {
    let alive = true;
    fetch("/api/v1/ai/status", { credentials: "include", headers: { Accept: "application/json" } })
      .then(async (res) => {
        if (!alive) return;
        if (!res.ok) {
          setAiReady(false);
          return;
        }
        const data = await safeParseJson<{
          data?: { ready?: boolean; ai_ready?: boolean; store_name?: string };
        }>(res);
        if (!alive) return;
        const ready = data?.data?.ready ?? data?.data?.ai_ready;
        setAiReady(ready === true);
        if (data?.data?.store_name) setStoreName(data.data.store_name);
      })
      .catch(() => {
        if (alive) setAiReady(false);
      });

    fetch("/api/v1/auth/staff/me", { credentials: "include", headers: { Accept: "application/json" } })
      .then((res) => (res.ok ? safeParseJson<{ data?: { store?: { name?: string }; tenant?: { name?: string } } }>(res) : null))
      .then((data) => {
        if (!alive) return;
        const name = data?.data?.store?.name || data?.data?.tenant?.name;
        if (name) setStoreName(name);
      })
      .catch(() => {});

    return () => {
      alive = false;
    };
  }, []);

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
    if (!preset) setInput("");

    // Capture prior conversation history BEFORE appending current user message to avoid duplication
    const priorHistory = messages.slice(-8).map((m) => ({
      role: m.sender === "user" ? "user" : "assistant",
      content: m.text,
    }));

    const userMsg: Message = {
      id: Date.now().toString(),
      sender: "user",
      text,
      time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };

    setMessages((prev) => [...prev, userMsg]);
    setIsLoading(true);

    try {
      const xsrf = readXsrfCookie();
      const res = await fetch("/api/v1/ai/assistant", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          ...(xsrf ? { "X-XSRF-TOKEN": xsrf } : {}),
        },
        body: JSON.stringify({
          message: text,
          history: priorHistory,
        }),
      });
      const json = await safeParseJson<{
        data?: { reply?: string; quick_links?: QuickLink[]; stats_badges?: StatBadge[] };
        error?: { message?: string };
        message?: string;
      }>(res);

      const replyText = res.ok
        ? json?.data?.reply || "I checked your store records and finished preparing your summary."
        : extractApiError(json, res.status, "Unable to reach AI Assistant right now.");

      setMessages((prev) => [
        ...prev,
        {
          id: (Date.now() + 1).toString(),
          sender: "assistant",
          text: replyText,
          time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          quickLinks: json?.data?.quick_links,
          statsBadges: json?.data?.stats_badges,
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: (Date.now() + 1).toString(),
          sender: "assistant",
          text: "Network error while contacting the AI Assistant. Please try again.",
          time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  function handleComposerKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void sendMessage();
    }
  }

  if (!aiReady) return null;

  const fabBottomClass = liftFab ? "bottom-24" : "bottom-5";
  const panelPositionClass = liftFab
    ? "bottom-[152px] max-h-[calc(100vh-180px)]"
    : "bottom-[76px] max-h-[calc(100vh-110px)]";

  return (
    <>
      {/* Theme-reactive Launcher Pill / Close Circle */}
      {isOpen ? (
        <button
          type="button"
          onClick={() => setIsOpen(false)}
          aria-label="Close AI Assistant"
          className={`fixed ${fabBottomClass} right-5 z-50 flex size-11 cursor-pointer items-center justify-center rounded-full bg-accent text-accent-ink shadow-xl transition hover:opacity-95`}
        >
          <X className="h-5 w-5" />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          aria-label="Ask AI"
          className={`fixed ${fabBottomClass} right-5 z-50 inline-flex cursor-pointer items-center gap-2 rounded-full bg-accent px-4 py-2.5 text-[14px] font-semibold text-accent-ink shadow-xl transition hover:opacity-95 active:scale-[0.98]`}
        >
          <Bot className="h-4 w-4" />
          <span>Ask AI</span>
        </button>
      )}

      {/* Clean Surface AI Chat Panel */}
      {isOpen && (
        <div
          className={`fixed ${panelPositionClass} right-5 z-50 flex h-[590px] w-[390px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl`}
        >
          {/* Header */}
          <div className="flex items-center justify-between border-b border-line bg-surface px-4 py-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-ink shadow-2xs">
                <Bot className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-[13.5px] font-semibold text-ink">AI Assistant</span>
                  <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300">
                    Online
                  </span>
                </div>
                <p className="truncate text-xs text-muted">Help for {storeName}</p>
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
            {messages.length === 0 ? (
              <div className="space-y-4">
                {/* Welcome Card */}
                <div className="rounded-2xl border border-line bg-bg/70 p-4 space-y-2.5">
                  <div className="flex items-center gap-2.5">
                    <div className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-ink">
                      <Bot className="h-4 w-4" />
                    </div>
                    <div>
                      <h3 className="text-[13.5px] font-semibold text-ink leading-tight">How can I help?</h3>
                      <p className="text-xs text-muted">Your AI assistant for sales &amp; ops</p>
                    </div>
                  </div>
                  <p className="text-xs leading-relaxed text-muted">
                    I can answer questions about live sales, stock, orders, and departments — and walk you through store setup like POS, kiosk, hours, payments, and settings.
                  </p>
                </div>

                {/* Jump to a page */}
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-muted">Jump to a page</p>
                  <div className="space-y-1.5">
                    {JUMP_PAGES.map((item) => {
                      const Icon = item.icon;
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          onClick={() => setIsOpen(false)}
                          className="flex items-center justify-between rounded-xl border border-line bg-surface px-3 py-2.5 transition hover:border-accent/50 hover:bg-bg/50"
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
                          <div className="whitespace-pre-line">{renderFormattedText(m.text)}</div>
                          <div
                            className={`mt-1 text-right text-[10.5px] ${
                              isUser ? "opacity-75" : "text-muted"
                            }`}
                          >
                            {m.time}
                          </div>
                        </div>
                      </div>

                      {!isUser && m.statsBadges && m.statsBadges.length > 0 && (
                        <div className="mt-2 ml-9 flex flex-wrap gap-1.5">
                          {m.statsBadges.map((b, i) => (
                            <span
                              key={i}
                              className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2 py-1 text-xs font-medium text-ink"
                            >
                              <span className="text-muted">{b.label}:</span>
                              <span className="font-semibold text-accent">{b.value}</span>
                            </span>
                          ))}
                        </div>
                      )}

                      {!isUser && m.quickLinks && m.quickLinks.length > 0 && (
                        <div className="mt-2 ml-9 flex flex-wrap gap-1.5">
                          {m.quickLinks.map((ql) => {
                            const isPwa = PWA_ROUTES.has(ql.href);
                            const isExternal = /^https?:\/\//i.test(ql.href);
                            if (isPwa || isExternal) {
                              return (
                                <a
                                  key={ql.href + ql.label}
                                  href={ql.href}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-semibold text-accent transition hover:border-accent hover:bg-accent-soft"
                                >
                                  <span>{ql.label}</span>
                                  <ArrowUpRight className="h-3 w-3" />
                                </a>
                              );
                            }
                            return (
                              <Link
                                key={ql.href + ql.label}
                                href={ql.href}
                                onClick={() => setIsOpen(false)}
                                className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-semibold text-accent transition hover:border-accent hover:bg-accent-soft"
                              >
                                <span>{ql.label}</span>
                                <ArrowUpRight className="h-3 w-3" />
                              </Link>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}

                {isLoading && (
                  <div className="flex gap-2 justify-start">
                    <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-ink">
                      <Bot className="h-3.5 w-3.5" />
                    </div>
                    <div className="flex items-center gap-1.5 rounded-2xl rounded-tl-xs border border-line bg-bg/65 px-3.5 py-3">
                      <span className="h-1.5 w-1.5 rounded-full bg-accent animate-bounce [animation-delay:-0.3s]" />
                      <span className="h-1.5 w-1.5 rounded-full bg-accent animate-bounce [animation-delay:-0.15s]" />
                      <span className="h-1.5 w-1.5 rounded-full bg-accent animate-bounce" />
                    </div>
                  </div>
                )}
                <div ref={chatBottomRef} />
              </div>
            )}
          </div>

          {/* Popular Questions Strip (shown cleanly above composer in empty state) */}
          {messages.length === 0 && (
            <div className="border-t border-line/70 bg-surface px-4 pt-2.5 pb-1.5">
              <p className="mb-1.5 text-xs font-semibold text-muted">Popular questions</p>
              <div className="flex gap-2 overflow-x-auto pb-1">
                {POPULAR_QUESTIONS.map((item) => (
                  <button
                    key={item.q}
                    type="button"
                    onClick={() => void sendMessage(item.q)}
                    className="shrink-0 cursor-pointer rounded-xl border border-line bg-bg/50 px-3 py-2 text-left transition hover:border-accent/60 hover:bg-accent-soft"
                  >
                    <p className="text-xs font-semibold text-ink whitespace-nowrap">{item.q}</p>
                    <p className="text-[11px] text-muted whitespace-nowrap">{item.sub}</p>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Bordered Auto-Sizing Composer */}
          <form
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              void sendMessage();
            }}
            className="border-t border-line bg-surface px-3.5 pt-2.5 pb-2.5"
          >
            <div className="flex items-end gap-2 rounded-xl border-2 border-accent/65 bg-surface px-3 py-1.5 focus-within:border-accent transition">
              <textarea
                ref={textareaRef}
                rows={1}
                placeholder="Ask a question..."
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleComposerKeyDown}
                disabled={isLoading}
                className="max-h-28 w-full resize-none overflow-y-auto bg-transparent py-1 text-[13px] leading-snug text-ink placeholder:text-muted outline-none"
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

function renderFormattedText(text: string) {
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
          <span>{replaceBold(content)}</span>
        </div>
      );
    }
    return (
      <p key={idx} className="my-0.5">
        {replaceBold(trimmed)}
      </p>
    );
  });
}

function replaceBold(str: string) {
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
