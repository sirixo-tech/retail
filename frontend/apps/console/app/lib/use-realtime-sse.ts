"use client";

import { useEffect, useRef, useState } from "react";

export type RealtimeTopic =
  | "notification.created"
  | "order.created"
  | "order.updated"
  | "delivery.updated"
  | "po.updated"
  | "quotation.updated"
  | "transfer.updated"
  | "damage.updated"
  | "fleet.alert"
  | "chat.message"
  | "print.updated"
  | "catalog.updated"
  | string;

export interface RealtimeEventMessage {
  topic: RealtimeTopic;
  seq?: number | string | null;
  id?: string | null;
  data: Record<string, unknown>;
  receivedAt: number;
}

export type RealtimeConnectionMode = "idle" | "connecting" | "sse" | "poll" | "follower";

export interface RealtimeStatusSnapshot {
  mode: RealtimeConnectionMode;
  leaderMode: RealtimeConnectionMode;
  connected: boolean;
  isFallback: boolean;
  isLeader: boolean;
  lastEventAt: number | null;
}

type RealtimeListener = (event: RealtimeEventMessage) => void;
type StatusListener = (snapshot: RealtimeStatusSnapshot) => void;

type BroadcastPayload =
  | { type: "event"; tabId: string; event: RealtimeEventMessage }
  | { type: "status"; tabId: string; leaderMode: RealtimeConnectionMode; cursor: string | null }
  | { type: "hello"; tabId: string }
  | { type: "resign"; tabId: string };

const CHANNEL_NAME = "selfx_realtime_v1";
const LOCK_NAME = "selfx_realtime_sse_leader_v1";
const LEASE_STORAGE_KEY = "selfx_realtime_leader_lease_v1";
const LEASE_TTL_MS = 12_000;
const LEASE_RENEW_MS = 4_500;
const FALLBACK_POLL_COOLDOWN_MS = 60_000;
const MAX_SEEN_EVENT_KEYS = 250;

const KNOWN_SSE_TOPICS: readonly string[] = [
  "notification.created",
  "order.created",
  "order.updated",
  "delivery.updated",
  "po.updated",
  "quotation.updated",
  "transfer.updated",
  "damage.updated",
  "fleet.alert",
  "chat.message",
  "print.updated",
  "catalog.updated",
];

function createTabId(): string {
  return `tab_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`;
}

function safeJsonParse(raw: string): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return { value: parsed };
  } catch {
    return { raw };
  }
}

class RealtimeSseBus {
  private readonly tabId = createTabId();
  private refCount = 0;
  private isLeader = false;
  private mode: RealtimeConnectionMode = "idle";
  private leaderMode: RealtimeConnectionMode = "idle";
  private lastEventAt: number | null = null;
  private cursor: string | null = null;
  private consecutiveErrors = 0;

  private eventSource: EventSource | null = null;
  private channel: BroadcastChannel | null = null;
  private reconnectTimer: number | null = null;
  private fallbackTimer: number | null = null;
  private leaseTimer: number | null = null;
  private lockRelease: (() => void) | null = null;
  private lockRequestInFlight = false;
  private onlineListenerBound = false;
  private unloadListenerBound = false;

  private readonly seenKeys = new Set<string>();
  private readonly topicListeners = new Map<string, Set<RealtimeListener>>();
  private readonly statusListeners = new Set<StatusListener>();

  getSnapshot(): RealtimeStatusSnapshot {
    const effectiveMode = this.isLeader ? this.mode : this.leaderMode;
    const isFallback = effectiveMode === "poll";
    const connected =
      (this.isLeader && this.mode === "sse") ||
      (!this.isLeader && this.mode === "follower" && this.leaderMode === "sse");

    return {
      mode: this.mode,
      leaderMode: this.leaderMode,
      connected,
      isFallback,
      isLeader: this.isLeader,
      lastEventAt: this.lastEventAt,
    };
  }

  subscribeStatus(listener: StatusListener): () => void {
    this.statusListeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  subscribe(
    topics: RealtimeTopic | RealtimeTopic[] | "*",
    callback: RealtimeListener,
  ): () => void {
    const list = Array.isArray(topics) ? topics : [topics];
    for (const topic of list) {
      let bucket = this.topicListeners.get(topic);
      if (!bucket) {
        bucket = new Set<RealtimeListener>();
        this.topicListeners.set(topic, bucket);
      }
      bucket.add(callback);
    }
    return () => {
      for (const topic of list) {
        const bucket = this.topicListeners.get(topic);
        if (!bucket) continue;
        bucket.delete(callback);
        if (bucket.size === 0) {
          this.topicListeners.delete(topic);
        }
      }
    };
  }

  retain(): () => void {
    if (typeof window === "undefined") {
      return () => {};
    }
    this.refCount += 1;
    if (this.refCount === 1) {
      this.start();
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.refCount = Math.max(0, this.refCount - 1);
      if (this.refCount === 0) {
        this.stop();
      }
    };
  }

  private emitStatus(): void {
    const snap = this.getSnapshot();
    for (const listener of this.statusListeners) {
      try {
        listener(snap);
      } catch {
        // isolate listener errors
      }
    }
  }

  private broadcast(payload: BroadcastPayload): void {
    if (!this.channel) return;
    try {
      this.channel.postMessage(payload);
    } catch {
      // ignore closed channel errors
    }
  }

  private start(): void {
    if (typeof window === "undefined") return;

    if ("BroadcastChannel" in window && !this.channel) {
      try {
        const bc = new BroadcastChannel(CHANNEL_NAME);
        bc.onmessage = (ev: MessageEvent<BroadcastPayload>) => {
          this.handleBroadcast(ev.data);
        };
        this.channel = bc;
      } catch {
        this.channel = null;
      }
    }

    if (!this.onlineListenerBound) {
      window.addEventListener("online", this.handleWindowOnline);
      this.onlineListenerBound = true;
    }

    if (!this.unloadListenerBound) {
      window.addEventListener("pagehide", this.handleWindowUnload);
      window.addEventListener("beforeunload", this.handleWindowUnload);
      this.unloadListenerBound = true;
    }

    this.mode = "follower";
    this.emitStatus();
    this.broadcast({ type: "hello", tabId: this.tabId });

    this.electLeader();
  }

  private stop(): void {
    this.clearTimers();
    this.closeEventSource();

    if (this.isLeader) {
      this.isLeader = false;
      this.clearLeaseIfOwned();
      this.broadcast({ type: "resign", tabId: this.tabId });
    }

    if (this.lockRelease) {
      const release = this.lockRelease;
      this.lockRelease = null;
      release();
    }

    if (this.channel) {
      try {
        this.channel.close();
      } catch {
        // ignore
      }
      this.channel = null;
    }

    if (typeof window !== "undefined") {
      if (this.onlineListenerBound) {
        window.removeEventListener("online", this.handleWindowOnline);
        this.onlineListenerBound = false;
      }
      if (this.unloadListenerBound) {
        window.removeEventListener("pagehide", this.handleWindowUnload);
        window.removeEventListener("beforeunload", this.handleWindowUnload);
        this.unloadListenerBound = false;
      }
    }

    this.mode = "idle";
    this.leaderMode = "idle";
    this.consecutiveErrors = 0;
    this.emitStatus();
  }

  private readonly handleWindowUnload = () => {
    if (this.isLeader) {
      this.closeEventSource();
      this.clearLeaseIfOwned();
      this.broadcast({ type: "resign", tabId: this.tabId });
      if (this.lockRelease) {
        const release = this.lockRelease;
        this.lockRelease = null;
        release();
      }
    }
  };

  private readonly handleWindowOnline = () => {
    if (this.refCount <= 0 || !this.isLeader) return;
    if (this.mode === "poll" || !this.eventSource) {
      this.consecutiveErrors = 0;
      this.clearTimers();
      this.openEventSource();
    }
  };

  private handleBroadcast(msg: BroadcastPayload | null | undefined): void {
    if (!msg || typeof msg !== "object" || msg.tabId === this.tabId) return;

    if (msg.type === "event") {
      if (msg.event.seq !== undefined && msg.event.seq !== null) {
        this.cursor = String(msg.event.seq);
      }
      this.dispatchLocal(msg.event);
      return;
    }

    if (msg.type === "status") {
      if (!this.isLeader) {
        this.leaderMode = msg.leaderMode;
        if (msg.cursor) this.cursor = msg.cursor;
        if (this.mode !== "follower") {
          this.mode = "follower";
        }
        this.emitStatus();
      }
      return;
    }

    if (msg.type === "hello") {
      if (this.isLeader) {
        this.broadcast({
          type: "status",
          tabId: this.tabId,
          leaderMode: this.mode,
          cursor: this.cursor,
        });
      }
      return;
    }

    if (msg.type === "resign") {
      if (!this.isLeader && this.refCount > 0) {
        this.electLeader();
      }
    }
  }

  private electLeader(): void {
    if (typeof window === "undefined" || this.refCount <= 0 || this.isLeader) return;

    // No BroadcastChannel means cross-tab sharing isn't available; connect directly.
    if (!this.channel) {
      this.becomeLeader();
      return;
    }

    const nav = typeof navigator !== "undefined" ? navigator : null;
    if (nav && "locks" in nav && typeof nav.locks?.request === "function") {
      if (this.lockRequestInFlight) return;
      this.lockRequestInFlight = true;
      void nav.locks
        .request(LOCK_NAME, { mode: "exclusive" }, async () => {
          this.lockRequestInFlight = false;
          if (this.refCount <= 0) return;
          this.becomeLeader();
          await new Promise<void>((resolve) => {
            this.lockRelease = resolve;
          });
        })
        .catch(() => {
          this.lockRequestInFlight = false;
          if (this.refCount > 0 && !this.isLeader) {
            this.tryAcquireStorageLease();
          }
        });
      return;
    }

    this.tryAcquireStorageLease();
  }

  private tryAcquireStorageLease(): void {
    if (typeof window === "undefined" || this.refCount <= 0) return;

    const attempt = () => {
      if (this.refCount <= 0) return;
      const now = Date.now();
      try {
        const raw = window.localStorage.getItem(LEASE_STORAGE_KEY);
        const parsed = raw ? (JSON.parse(raw) as { tabId?: string; expiresAt?: number }) : null;
        if (!parsed || !parsed.tabId || !parsed.expiresAt || parsed.expiresAt < now || parsed.tabId === this.tabId) {
          window.localStorage.setItem(
            LEASE_STORAGE_KEY,
            JSON.stringify({ tabId: this.tabId, expiresAt: now + LEASE_TTL_MS }),
          );
          if (!this.isLeader) {
            this.becomeLeader();
          }
        }
      } catch {
        if (!this.isLeader) {
          this.becomeLeader();
        }
      }
    };

    attempt();
    if (this.leaseTimer === null) {
      this.leaseTimer = window.setInterval(() => {
        if (this.refCount <= 0) return;
        if (this.isLeader) {
          try {
            window.localStorage.setItem(
              LEASE_STORAGE_KEY,
              JSON.stringify({ tabId: this.tabId, expiresAt: Date.now() + LEASE_TTL_MS }),
            );
          } catch {
            // ignore storage errors
          }
        } else {
          attempt();
        }
      }, LEASE_RENEW_MS);
    }
  }

  private clearLeaseIfOwned(): void {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(LEASE_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as { tabId?: string };
      if (parsed.tabId === this.tabId) {
        window.localStorage.removeItem(LEASE_STORAGE_KEY);
      }
    } catch {
      // ignore
    }
  }

  private becomeLeader(): void {
    if (this.isLeader || this.refCount <= 0) return;
    this.isLeader = true;
    this.openEventSource();
  }

  private setLeaderMode(next: RealtimeConnectionMode): void {
    this.mode = next;
    this.leaderMode = next;
    this.emitStatus();
    this.broadcast({
      type: "status",
      tabId: this.tabId,
      leaderMode: next,
      cursor: this.cursor,
    });
  }

  private openEventSource(): void {
    if (typeof window === "undefined" || typeof EventSource === "undefined") {
      this.enterFallbackMode(FALLBACK_POLL_COOLDOWN_MS);
      return;
    }
    if (this.refCount <= 0 || !this.isLeader) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      this.setLeaderMode("poll");
      return;
    }

    this.clearTimers();
    this.closeEventSource();
    this.setLeaderMode("connecting");

    const url = this.cursor
      ? `/api/v1/realtime/stream?cursor=${encodeURIComponent(this.cursor)}`
      : "/api/v1/realtime/stream";

    let es: EventSource;
    try {
      es = new EventSource(url, { withCredentials: true });
    } catch {
      this.enterFallbackMode(FALLBACK_POLL_COOLDOWN_MS);
      return;
    }
    this.eventSource = es;

    es.onopen = () => {
      if (this.eventSource !== es) return;
      this.consecutiveErrors = 0;
      this.setLeaderMode("sse");
    };

    const handleControlConnected = (ev: MessageEvent) => {
      if (this.eventSource !== es) return;
      const data = safeJsonParse(String(ev.data ?? ""));
      const nextCursor = ev.lastEventId || data.cursor || data.seq;
      if (nextCursor !== undefined && nextCursor !== null && String(nextCursor) !== "") {
        this.cursor = String(nextCursor);
      }
      this.consecutiveErrors = 0;
      this.setLeaderMode("sse");
    };

    es.addEventListener("connected", handleControlConnected as EventListener);
    es.addEventListener("heartbeat", handleControlConnected as EventListener);
    es.addEventListener("ping", handleControlConnected as EventListener);
    es.addEventListener("snapshot", ((ev: MessageEvent) => {
      if (this.eventSource !== es) return;
      const data = safeJsonParse(String(ev.data ?? ""));
      const nextCursor = ev.lastEventId || data.cursor || data.seq;
      if (nextCursor !== undefined && nextCursor !== null && String(nextCursor) !== "") {
        this.cursor = String(nextCursor);
      }
      this.consecutiveErrors = 0;
      this.setLeaderMode("sse");
      const snapshotMsg: RealtimeEventMessage = {
        topic: "snapshot",
        seq: this.cursor,
        id: null,
        data,
        receivedAt: Date.now(),
      };
      this.broadcast({ type: "event", tabId: this.tabId, event: snapshotMsg });
      this.dispatchLocal(snapshotMsg);
    }) as EventListener);

    es.addEventListener("reconnect", ((ev: MessageEvent) => {
      if (this.eventSource !== es) return;
      const data = safeJsonParse(String(ev.data ?? ""));
      const nextCursor = ev.lastEventId || data.cursor || data.seq;
      if (nextCursor !== undefined && nextCursor !== null && String(nextCursor) !== "") {
        this.cursor = String(nextCursor);
      }
      const retryMs =
        typeof data.retry_ms === "number" && Number.isFinite(data.retry_ms)
          ? Math.max(200, Math.min(10_000, data.retry_ms))
          : 300 + Math.floor(Math.random() * 500);
      this.closeEventSource();
      this.consecutiveErrors = 0;
      this.scheduleReconnect(retryMs);
    }) as EventListener);

    es.addEventListener("fallback", ((ev: MessageEvent) => {
      if (this.eventSource !== es) return;
      const data = safeJsonParse(String(ev.data ?? ""));
      const nextCursor = ev.lastEventId || data.cursor || data.seq;
      if (nextCursor !== undefined && nextCursor !== null && String(nextCursor) !== "") {
        this.cursor = String(nextCursor);
      }
      const serverMs =
        typeof data.retry_after_seconds === "number" && Number.isFinite(data.retry_after_seconds)
          ? data.retry_after_seconds * 1000
          : typeof data.retry_ms === "number" && Number.isFinite(data.retry_ms)
            ? data.retry_ms
            : FALLBACK_POLL_COOLDOWN_MS;
      // Always honor at least a 60s poll fallback cooldown so PHP-FPM workers are never hammered.
      this.enterFallbackMode(Math.max(FALLBACK_POLL_COOLDOWN_MS, Math.min(300_000, serverMs)));
    }) as EventListener);

    const handleTopicEvent = (topic: string, ev: MessageEvent) => {
      if (this.eventSource !== es) return;
      const parsed = safeJsonParse(String(ev.data ?? ""));
      const seqRaw = ev.lastEventId || parsed.seq || parsed.cursor || null;
      const seq = seqRaw !== null && String(seqRaw) !== "" ? String(seqRaw) : null;
      if (seq) {
        this.cursor = seq;
      }
      const payload =
        parsed.data && typeof parsed.data === "object" && !Array.isArray(parsed.data)
          ? (parsed.data as Record<string, unknown>)
          : parsed.payload && typeof parsed.payload === "object" && !Array.isArray(parsed.payload)
            ? (parsed.payload as Record<string, unknown>)
            : parsed;
      const eventMsg: RealtimeEventMessage = {
        topic,
        seq,
        id: typeof parsed.id === "string" ? parsed.id : ev.lastEventId || null,
        data: payload,
        receivedAt: Date.now(),
      };
      this.consecutiveErrors = 0;
      if (this.mode !== "sse") {
        this.setLeaderMode("sse");
      }
      this.broadcast({ type: "event", tabId: this.tabId, event: eventMsg });
      this.dispatchLocal(eventMsg);
    };

    for (const topic of KNOWN_SSE_TOPICS) {
      es.addEventListener(topic, ((ev: MessageEvent) => handleTopicEvent(topic, ev)) as EventListener);
    }

    es.onmessage = (ev: MessageEvent) => {
      if (this.eventSource !== es) return;
      const parsed = safeJsonParse(String(ev.data ?? ""));
      const topic = String(parsed.topic ?? parsed.event ?? parsed.type ?? "").trim();
      if (!topic || topic === "heartbeat" || topic === "ping" || topic === "connected") {
        if (this.mode !== "sse") this.setLeaderMode("sse");
        return;
      }
      if (topic === "reconnect") {
        const nextCursor = ev.lastEventId || parsed.cursor || parsed.seq;
        if (nextCursor !== undefined && nextCursor !== null && String(nextCursor) !== "") {
          this.cursor = String(nextCursor);
        }
        this.closeEventSource();
        this.scheduleReconnect(400);
        return;
      }
      if (topic === "fallback") {
        this.enterFallbackMode(FALLBACK_POLL_COOLDOWN_MS);
        return;
      }
      handleTopicEvent(topic, ev);
    };

    es.onerror = () => {
      if (this.eventSource !== es) return;
      // Close immediately so the browser never tight-loop retries against PHP-FPM
      this.closeEventSource();
      this.consecutiveErrors += 1;

      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        this.setLeaderMode("poll");
        return;
      }

      if (this.consecutiveErrors >= 3) {
        this.enterFallbackMode(FALLBACK_POLL_COOLDOWN_MS);
        return;
      }

      const delay = this.consecutiveErrors === 1 ? 3_000 : 8_000;
      this.setLeaderMode("connecting");
      this.scheduleReconnect(delay);
    };
  }

  private scheduleReconnect(delayMs: number): void {
    if (typeof window === "undefined" || this.refCount <= 0 || !this.isLeader) return;
    this.clearTimers();
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (this.refCount > 0 && this.isLeader) {
        this.openEventSource();
      }
    }, delayMs);
  }

  private enterFallbackMode(cooldownMs: number): void {
    this.closeEventSource();
    this.clearTimers();
    this.setLeaderMode("poll");
    if (typeof window === "undefined" || this.refCount <= 0 || !this.isLeader) return;
    this.fallbackTimer = window.setTimeout(() => {
      this.fallbackTimer = null;
      this.consecutiveErrors = 0;
      if (this.refCount > 0 && this.isLeader) {
        this.openEventSource();
      }
    }, cooldownMs);
  }

  private closeEventSource(): void {
    if (this.eventSource) {
      try {
        this.eventSource.close();
      } catch {
        // ignore
      }
      this.eventSource = null;
    }
  }

  private clearTimers(): void {
    if (typeof window === "undefined") return;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.fallbackTimer !== null) {
      window.clearTimeout(this.fallbackTimer);
      this.fallbackTimer = null;
    }
    if (this.leaseTimer !== null && this.refCount <= 0) {
      window.clearInterval(this.leaseTimer);
      this.leaseTimer = null;
    }
  }

  private dispatchLocal(event: RealtimeEventMessage): void {
    const dedupeKey =
      event.seq !== undefined && event.seq !== null
        ? `${event.topic}:seq:${event.seq}`
        : event.id
          ? `${event.topic}:id:${event.id}`
          : null;
    if (dedupeKey) {
      if (this.seenKeys.has(dedupeKey)) return;
      this.seenKeys.add(dedupeKey);
      if (this.seenKeys.size > MAX_SEEN_EVENT_KEYS) {
        const first = this.seenKeys.values().next().value;
        if (first) this.seenKeys.delete(first);
      }
    }

    this.lastEventAt = event.receivedAt;

    const exactListeners = this.topicListeners.get(event.topic);
    if (exactListeners) {
      for (const listener of exactListeners) {
        try {
          listener(event);
        } catch {
          // isolate listener errors
        }
      }
    }

    const wildcardListeners = this.topicListeners.get("*");
    if (wildcardListeners) {
      for (const listener of wildcardListeners) {
        try {
          listener(event);
        } catch {
          // isolate listener errors
        }
      }
    }

    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("selfx-realtime-event", { detail: event }));
      if (event.topic === "order.created") {
        window.dispatchEvent(new CustomEvent("selfx-new-order", { detail: event.data }));
      }
    }
  }
}

const realtimeBus = new RealtimeSseBus();

/**
 * Imperatively subscribe to one or more realtime SSE topics (or "*" for all events).
 */
export function subscribeRealtime(
  topics: RealtimeTopic | RealtimeTopic[] | "*",
  callback: RealtimeListener,
): () => void {
  return realtimeBus.subscribe(topics, callback);
}

/**
 * Connect and maintain the shared single-connection cross-tab SSE stream.
 * Safe to call in ConsoleShell or standalone pages — multiple tabs automatically
 * elect one leader tab via Web Locks + BroadcastChannel("selfx_realtime_v1").
 */
export function useRealtimeSse(options?: {
  enabled?: boolean;
  onEvent?: RealtimeListener;
}): RealtimeStatusSnapshot {
  const enabled = options?.enabled !== false;
  const onEventRef = useRef<RealtimeListener | undefined>(options?.onEvent);
  onEventRef.current = options?.onEvent;

  const [snapshot, setSnapshot] = useState<RealtimeStatusSnapshot>(() => realtimeBus.getSnapshot());

  useEffect(() => {
    const unsubStatus = realtimeBus.subscribeStatus(setSnapshot);
    return unsubStatus;
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const release = realtimeBus.retain();
    const unsubEvents = realtimeBus.subscribe("*", (event) => {
      onEventRef.current?.(event);
    });
    return () => {
      unsubEvents();
      release();
    };
  }, [enabled]);

  return snapshot;
}

/**
 * Subscribe any Console page to one or more realtime SSE topics in 3 lines.
 * Automatically participates in the shared cross-tab SSE connection so standalone
 * pages like /pos and /store-display also stay live when opened in their own tab.
 */
export function useRealtimeTopic(
  topics: RealtimeTopic | RealtimeTopic[] | "*",
  callback: RealtimeListener,
  options?: {
    enabled?: boolean;
    debounceMs?: number;
  },
): void {
  const enabled = options?.enabled !== false;
  const debounceMs = options?.debounceMs ?? 0;
  const callbackRef = useRef<RealtimeListener>(callback);
  callbackRef.current = callback;

  const topicKey = Array.isArray(topics) ? topics.join("|") : topics;

  useEffect(() => {
    if (!enabled) return;

    const topicList = topicKey === "*" ? "*" : topicKey.split("|").filter(Boolean);
    const release = realtimeBus.retain();
    let timer: number | null = null;
    let latestEvent: RealtimeEventMessage | null = null;

    const unsubscribe = realtimeBus.subscribe(topicList, (event) => {
      if (debounceMs <= 0) {
        callbackRef.current(event);
        return;
      }
      latestEvent = event;
      if (timer !== null) {
        window.clearTimeout(timer);
      }
      timer = window.setTimeout(() => {
        timer = null;
        if (latestEvent) {
          const ev = latestEvent;
          latestEvent = null;
          callbackRef.current(ev);
        }
      }, debounceMs);
    });

    return () => {
      if (timer !== null) {
        window.clearTimeout(timer);
      }
      unsubscribe();
      release();
    };
  }, [enabled, topicKey, debounceMs]);
}
