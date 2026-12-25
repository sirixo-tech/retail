"use client";

import {
  Check,
  Mic,
  MicOff,
  Plus,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";

type VoiceAction =
  | { type: "search"; query?: string }
  | { type: "clear_search" }
  | { type: "filter_category"; category?: string }
  | { type: "add_to_cart"; product_id?: string; store_item_id?: string; qty?: number }
  | { type: "open_cart" }
  | { type: "open_support" }
  | { type: "track_order"; order_number?: string };

type MatchedProduct = {
  id: string;
  name: string;
  price_paise?: number;
  price?: string;
  category?: string | null;
  image?: string | null;
};

export type VoiceAgentAiStatus = {
  loaded?: boolean;
  voiceAgentReady: boolean;
  storefrontAiReady?: boolean;
  supportAiEnabled?: boolean;
};

function formatRupees(paise?: number): string {
  if (typeof paise !== "number") return "";
  return `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: paise % 100 === 0 ? 0 : 2 })}`;
}

export function StorefrontVoiceAgent({
  slug,
  storeName,
  accent = "var(--sf-primary, var(--brand-primary))",
  initialAiStatus,
  voiceEnabled,
  voiceSearchEnabled = true,
  open: controlledOpen,
  onOpenChange,
  hasBottomBar = false,
  hidden = false,
  hideLauncher = false,
  onSearch,
  onFilterCategory,
  onAddToCart,
  onOpenCart,
  onOpenSupport,
  onTrackOrder,
}: {
  slug: string;
  storeName: string;
  accent?: string;
  initialAiStatus?: VoiceAgentAiStatus;
  voiceEnabled?: boolean;
  voiceSearchEnabled?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hasBottomBar?: boolean;
  hidden?: boolean;
  hideLauncher?: boolean;
  onSearch: (q: string) => void;
  onFilterCategory: (category: string) => void;
  onAddToCart: (productId: string, qty?: number) => void;
  onOpenCart: () => void;
  onOpenSupport: () => void;
  onTrackOrder: (orderNumber?: string) => void;
}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const isOpen = controlledOpen !== undefined ? controlledOpen : internalOpen;
  const setOpen = useCallback(
    (next: boolean) => {
      if (controlledOpen === undefined) setInternalOpen(next);
      onOpenChange?.(next);
    },
    [controlledOpen, onOpenChange],
  );

  const hasPreloadedStatus = initialAiStatus !== undefined || voiceEnabled !== undefined;
  const [fetchedEnabled, setFetchedEnabled] = useState(true);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [reply, setReply] = useState<string>("");
  const [matchedProducts, setMatchedProducts] = useState<MatchedProduct[]>([]);
  const [addedIds, setAddedIds] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(false);
  const [ttsEnabled, setTtsEnabled] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const recognitionRef = useRef<any>(null);
  const activeRecognitionRef = useRef(false);
  const latestTranscriptRef = useRef("");
  const submittedForSessionRef = useRef(false);
  const discardOnEndRef = useRef(false);

  const aiVoiceReady =
    voiceEnabled !== undefined
      ? voiceEnabled
      : initialAiStatus !== undefined
        ? initialAiStatus.voiceAgentReady
        : fetchedEnabled;
  const enabled = aiVoiceReady && voiceSearchEnabled !== false;

  useEffect(() => {
    if (typeof window !== "undefined") {
      const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      setSpeechSupported(Boolean(SR));
    }
  }, []);

  useEffect(() => {
    if (hasPreloadedStatus) return;
    fetch("/api/v1/public/ai/status", { headers: { Accept: "application/json" } })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { data?: { ready?: boolean; ai_ready?: boolean; voice_agent_enabled?: boolean } } | null) => {
        if (!body?.data) return;
        const ready = body.data.ready ?? body.data.ai_ready;
        if (ready === false || body.data.voice_agent_enabled === false) {
          setFetchedEnabled(false);
        }
      })
      .catch(() => {});
  }, [hasPreloadedStatus]);

  const speak = useCallback(
    (text: string) => {
      if (!ttsEnabled || typeof window === "undefined" || !("speechSynthesis" in window)) return;
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(text);
        utter.rate = 1.03;
        utter.lang = "en-IN";
        window.speechSynthesis.speak(utter);
      } catch {
        // Ignore TTS blocks
      }
    },
    [ttsEnabled],
  );

  const toggleTts = useCallback(() => {
    const next = !ttsEnabled;
    setTtsEnabled(next);
    if (!next && typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
  }, [ttsEnabled]);

  const dispatchActions = useCallback(
    (actions: VoiceAction[]) => {
      const navTypes = new Set(["open_cart", "open_support", "track_order"]);
      const nonNavActions = actions.filter((a) => !navTypes.has(a.type));
      const navActions = actions.filter((a) => navTypes.has(a.type));

      for (const act of [...nonNavActions, ...navActions]) {
        if (act.type === "search" && act.query) {
          onSearch(act.query);
        } else if (act.type === "clear_search") {
          onSearch("");
          onFilterCategory("All");
        } else if (act.type === "filter_category" && act.category) {
          onFilterCategory(act.category);
        } else if (act.type === "add_to_cart" && (act.product_id || act.store_item_id)) {
          const targetId = (act.product_id || act.store_item_id) as string;
          onAddToCart(targetId, act.qty ?? 1);
          setAddedIds((prev) => ({ ...prev, [targetId]: true }));
        } else if (act.type === "open_cart") {
          onOpenCart();
          setOpen(false);
        } else if (act.type === "open_support") {
          onOpenSupport();
          setOpen(false);
        } else if (act.type === "track_order") {
          onTrackOrder(act.order_number);
        }
      }
    },
    [onAddToCart, onFilterCategory, onOpenCart, onOpenSupport, onSearch, onTrackOrder, setOpen],
  );

  const submitCommand = useCallback(
    async (rawText: string) => {
      const cmd = rawText.trim();
      if (!cmd || !slug) return;
      setLoading(true);
      setError(null);
      setTranscript(cmd);
      try {
        const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/voice-agent`, {
          method: "POST",
          headers: { Accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify({ transcript: cmd }),
        });
        const body = (await res.json().catch(() => ({}))) as {
          data?: {
            reply?: string;
            spoken_reply?: string;
            actions?: VoiceAction[];
            matched_products?: MatchedProduct[];
          };
          error?: { message?: string };
        };
        if (!res.ok) {
          setError(body?.error?.message || "Voice assistant could not process this request.");
          return;
        }
        const replyText = body.data?.reply || body.data?.spoken_reply || "Done.";
        setReply(replyText);
        setMatchedProducts(Array.isArray(body.data?.matched_products) ? body.data.matched_products : []);
        if (Array.isArray(body.data?.actions)) {
          dispatchActions(body.data.actions);
        }
        speak(body.data?.spoken_reply || replyText);
      } catch {
        setError("Network error talking to Voice Assistant.");
      } finally {
        setLoading(false);
      }
    },
    [dispatchActions, slug, speak],
  );

  const submitCommandRef = useRef(submitCommand);
  useEffect(() => {
    submitCommandRef.current = submitCommand;
  }, [submitCommand]);

  const stopListening = useCallback((opts?: { discard?: boolean }) => {
    if (opts?.discard) {
      discardOnEndRef.current = true;
    }
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore
    }
    activeRecognitionRef.current = false;
    setListening(false);
    if (!opts?.discard && !submittedForSessionRef.current) {
      const pending = latestTranscriptRef.current.trim();
      if (pending) {
        submittedForSessionRef.current = true;
        latestTranscriptRef.current = "";
        void submitCommandRef.current(pending);
      }
    }
  }, []);

  const startListening = useCallback(() => {
    if (typeof window === "undefined") return;
    if (activeRecognitionRef.current) return;
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) {
      setError("Speech recognition unavailable in this browser. Please type your command below.");
      return;
    }
    try {
      setError(null);
      latestTranscriptRef.current = "";
      submittedForSessionRef.current = false;
      discardOnEndRef.current = false;
      const rec = new SR();
      recognitionRef.current = rec;
      activeRecognitionRef.current = true;
      rec.lang = "en-IN";
      rec.interimResults = true;
      rec.maxAlternatives = 1;

      let finalTranscript = "";
      rec.onstart = () => setListening(true);
      rec.onresult = (event: any) => {
        let interim = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const piece = event.results[i][0].transcript;
          if (event.results[i].isFinal) {
            finalTranscript += piece;
          } else {
            interim += piece;
          }
        }
        const combined = (finalTranscript + interim).trim();
        latestTranscriptRef.current = combined;
        setTranscript(combined);
      };
      rec.onerror = (event: any) => {
        if (recognitionRef.current === rec) {
          activeRecognitionRef.current = false;
        }
        setListening(false);
        if (event?.error && event.error !== "aborted" && event.error !== "no-speech") {
          setError(`Microphone unavailable (${event.error}). You can type your command below.`);
        }
      };
      rec.onend = () => {
        if (recognitionRef.current === rec) {
          recognitionRef.current = null;
          activeRecognitionRef.current = false;
        }
        setListening(false);
        if (discardOnEndRef.current || submittedForSessionRef.current) return;
        const toSubmit = (finalTranscript.trim() || latestTranscriptRef.current.trim());
        if (toSubmit) {
          submittedForSessionRef.current = true;
          latestTranscriptRef.current = "";
          void submitCommandRef.current(toSubmit);
        }
      };
      rec.start();
    } catch {
      activeRecognitionRef.current = false;
      recognitionRef.current = null;
      setListening(false);
      setError("Could not access microphone. You can type your command below.");
    }
  }, []);

  const prevOpenRef = useRef(false);
  useEffect(() => {
    if (isOpen && !prevOpenRef.current && enabled) {
      prevOpenRef.current = true;
      const hasSR =
        typeof window !== "undefined" &&
        Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
      if (!hasSR) return;
      const timer = setTimeout(() => startListening(), 150);
      return () => clearTimeout(timer);
    }
    if (!isOpen && prevOpenRef.current) {
      stopListening({ discard: true });
      prevOpenRef.current = false;
    }
  }, [isOpen, enabled, startListening, stopListening]);

  useEffect(() => {
    return () => {
      discardOnEndRef.current = true;
      activeRecognitionRef.current = false;
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
    };
  }, []);

  if (!enabled || hidden) return null;

  return (
    <>
      {/* Pinned Full-Bleed Top Voice Bar (Image 4 Aesthetics & Animation, Zero Side Gaps) */}
      <div
        className={`fixed inset-x-0 top-0 z-50 w-full transition-all duration-300 ease-out ${
          isOpen
            ? "translate-y-0 opacity-100 pointer-events-auto"
            : "-translate-y-full opacity-0 pointer-events-none"
        }`}
        aria-hidden={!isOpen}
      >
        <div className="relative overflow-hidden bg-slate-950 text-white shadow-[0_14px_40px_rgba(0,0,0,0.55)]">
          {/* Top-center ambient theme aura glow (Image 4) */}
          <div
            className={`pointer-events-none absolute -top-20 left-1/2 h-44 w-[90%] max-w-2xl -translate-x-1/2 rounded-full blur-3xl transition-opacity duration-500 ${
              listening ? "sf-voice-aura opacity-85" : "opacity-50"
            }`}
            style={{
              background: `radial-gradient(ellipse at center, color-mix(in srgb, ${accent} 70%, var(--sf-primary-cta, ${accent})) 0%, transparent 72%)`,
            }}
          />

          <div className="relative z-10 mx-auto max-w-5xl px-4 sm:px-6 pt-4 pb-4 space-y-3.5">
            {/* Row 1: Greeting */}
            <h2 className="text-[19px] sm:text-[21px] font-medium tracking-tight text-white">
              Hi, How can I help you?
            </h2>

            {/* Row 2: Live Status on Left | Glowing Mic & Close on Right */}
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                {listening ? (
                  <span
                    className="inline-flex items-center gap-2 text-[15px] font-medium animate-pulse"
                    style={{ color: `color-mix(in srgb, ${accent} 65%, white)` }}
                  >
                    <span>Listening...</span>
                  </span>
                ) : loading ? (
                  <span className="text-sm font-medium text-slate-300 animate-pulse">
                    Thinking...
                  </span>
                ) : transcript ? (
                  <span className="block truncate text-sm font-medium text-slate-200">
                    &ldquo;{transcript}&rdquo;
                  </span>
                ) : (
                  <span className="block truncate text-sm font-normal text-slate-400">
                    {speechSupported
                      ? "Tap the mic or type what you're looking for"
                      : "Type what you're looking for below"}
                  </span>
                )}
              </div>

              {/* Action Controls */}
              <div className="flex items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={toggleTts}
                  className="grid size-9 place-items-center rounded-full border border-slate-700 bg-slate-800 text-white hover:bg-slate-700 transition cursor-pointer"
                  title={ttsEnabled ? "Mute speech" : "Enable speech"}
                  aria-label={ttsEnabled ? "Mute speech" : "Enable speech"}
                >
                  {ttsEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
                </button>

                {/* Mic Button with Animated Listening Ring */}
                <button
                  type="button"
                  onClick={() => (listening ? stopListening() : startListening())}
                  className="relative grid size-11 place-items-center rounded-full text-white transition active:scale-95 cursor-pointer"
                  style={{
                    background: `radial-gradient(circle at 35% 30%, ${accent}, color-mix(in srgb, ${accent} 60%, black) 95%)`,
                    boxShadow: listening
                      ? `0 0 0 2px color-mix(in srgb, ${accent} 60%, white), 0 0 24px ${accent}`
                      : `0 0 0 1.5px rgba(255,255,255,0.22), 0 4px 16px rgba(0,0,0,0.4)`,
                  }}
                  title={listening ? "Stop listening" : "Start speaking"}
                  aria-label="Toggle voice"
                >
                  {listening && (
                    <span
                      className="sf-voice-ring pointer-events-none absolute inset-0 rounded-full border-2"
                      style={{ borderColor: `color-mix(in srgb, ${accent} 60%, white)` }}
                    />
                  )}
                  {listening ? <MicOff className="relative z-10 h-4.5 w-4.5" /> : <Mic className="relative z-10 h-4.5 w-4.5" />}
                </button>

                {/* Frosted Glass Close Button (Image 4) */}
                <button
                  type="button"
                  onClick={() => {
                    stopListening({ discard: true });
                    setOpen(false);
                  }}
                  className="grid size-10 place-items-center rounded-full border border-white/16 bg-white/10 text-white/90 hover:bg-white/20 transition cursor-pointer"
                  aria-label="Close voice"
                >
                  <X className="h-4.5 w-4.5" />
                </button>
              </div>
            </div>

            {/* Always-available Command Input + Feedback & Results Row */}
            <div className="pt-2.5 border-t border-white/10 space-y-2">
              <form
                onSubmit={(e: FormEvent) => {
                  e.preventDefault();
                  if (listening) stopListening({ discard: true });
                  void submitCommand(transcript);
                }}
                className="flex items-center gap-2 rounded-xl border border-white/15 bg-white/10 px-3 py-1.5"
              >
                <input
                  type="text"
                  value={transcript}
                  onChange={(e) => setTranscript(e.target.value)}
                  disabled={loading}
                  placeholder={
                    speechSupported
                      ? 'Speak or type a command (e.g. "add milk", "open cart")...'
                      : 'Type what you need (e.g. "add milk", "open cart")...'
                  }
                  aria-label="Type shopping command"
                  className="w-full bg-transparent text-xs sm:text-[13px] text-white placeholder:text-slate-400 outline-none"
                />
                <button
                  type="submit"
                  disabled={loading || !transcript.trim()}
                  className="shrink-0 rounded-lg px-2.5 py-1 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-40 cursor-pointer"
                  style={{ backgroundColor: accent }}
                >
                  Send
                </button>
              </form>

              {error && <p className="text-xs text-rose-300">{error}</p>}

              {reply && (
                <div className="flex items-start justify-between gap-3 text-xs sm:text-[13px] leading-relaxed text-slate-200">
                  <p className="line-clamp-3 break-words">{reply}</p>
                  {matchedProducts.length > 0 && (
                    <span className="shrink-0 pt-0.5 text-[11px] text-slate-300 font-medium">
                      {matchedProducts.length} items
                    </span>
                  )}
                </div>
              )}

              {matchedProducts.length > 0 && (
                <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-none">
                  {matchedProducts.slice(0, 4).map((p) => {
                    const added = Boolean(addedIds[p.id]);
                    return (
                      <div
                        key={p.id}
                        className="flex items-center gap-2 shrink-0 rounded-xl bg-white/10 px-3 py-1.5 text-xs border border-white/12"
                      >
                        <span className="font-medium text-white truncate max-w-[140px]">{p.name}</span>
                        <span className="text-[11px] text-slate-300 font-mono">
                          {p.price || formatRupees(p.price_paise)}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            onAddToCart(p.id, 1);
                            setAddedIds((prev) => ({ ...prev, [p.id]: true }));
                          }}
                          style={!added ? { backgroundColor: accent } : undefined}
                          className={`size-6 grid place-items-center rounded-lg text-white transition cursor-pointer ${
                            added ? "bg-emerald-600" : "hover:opacity-90"
                          }`}
                        >
                          {added ? <Check className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Luminous Bottom Edge Rim (Image 4) */}
          <div
            className="h-[2px] w-full"
            style={{
              background: `linear-gradient(90deg, transparent 0%, ${accent} 50%, transparent 100%)`,
            }}
          />
        </div>
      </div>

      {/* Floating Voice Button (Hidden on Default Theme where Voice sits cleanly in Search Bar) */}
      {!isOpen && !hideLauncher && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          title="Voice Assistant"
          aria-label="Open Voice Assistant"
          style={{ borderColor: accent }}
          className={`fixed right-4 z-40 flex items-center gap-2 rounded-full border bg-slate-900 px-3.5 py-2.5 text-xs font-semibold text-white shadow-xl transition hover:scale-105 active:scale-95 cursor-pointer ${
            hasBottomBar ? "bottom-36 sm:bottom-36" : "bottom-22 sm:bottom-24"
          }`}
        >
          <span
            className="grid size-6 place-items-center rounded-full text-white"
            style={{ backgroundColor: accent }}
          >
            <Mic className="h-3.5 w-3.5" />
          </span>
          <span className="hidden sm:inline">Voice Assistant</span>
        </button>
      )}
    </>
  );
}
