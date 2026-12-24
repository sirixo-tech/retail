"use client";

import { formatInr } from "@selfx/types";
import { Modal, StatusBadge, getStatusStyle } from "@selfx/ui";
import { Check, MapPin, MessageSquare, Package, Send } from "lucide-react";
import { useState } from "react";
import { PinMap, readPin } from "../../../components/pin-map";

type Line = { name: string; qty: number; total_paise: number };
type InspectOrder = {
  id: string;
  number: string;
  status: string;
  fulfillment: string;
  customer_name: string;
  customer_phone?: string | null;
  total_paise: number;
  subtotal_paise?: number;
  delivery_fee_paise?: number;
  discount_paise?: number;
  payment_method: string;
  payment_status?: string;
  delivery_status: string;
  delivery_staff_name?: string | null;
  delivery_staff_phone?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  live_location_url?: string | null;
  address?: string;
  city?: string;
  pincode?: string;
  landmark?: string | null;
  order_notes?: string | null;
  store_name?: string;
  created_at?: string;
  lines: Line[];
};

type ChatMessage = { id: string; sender: string; body: string; created_at?: string };

import { useSmartPoll } from "../../lib/use-smart-poll";

function csrf() {
  return decodeURIComponent(document.cookie.split("; ").find((row) => row.startsWith("XSRF-TOKEN="))?.slice("XSRF-TOKEN=".length) ?? "");
}

const FLOW = ["accepted", "packing", "partner_assigned", "arrived", "delivered"] as const;

export function OrderInspectModal({
  order,
  tab,
  onTab,
  onClose,
}: {
  order: InspectOrder;
  tab: "details" | "chat";
  onTab: (tab: "details" | "chat") => void;
  onClose: () => void;
}) {
  const [showMap, setShowMap] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const pin = readPin(order.latitude, order.longitude, order.live_location_url);
  const current = order.status === "out_for_delivery" ? "arrived" : order.status;

  useSmartPoll(
    async (signal) => {
      const res = await fetch(`/api/v1/delivery/orders/${order.id}/messages`, {
        credentials: "include",
        headers: { Accept: "application/json" },
        signal,
      });
      if (!res.ok) return false;
      const body = (await res.json()) as { data?: { messages?: ChatMessage[] } };
      setMessages(body.data?.messages ?? []);
      return true;
    },
    3000,
    { enabled: tab === "chat" },
  );

  async function send() {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    try {
      const res = await fetch(`/api/v1/delivery/orders/${order.id}/messages`, {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrf() },
        body: JSON.stringify({ body: text }),
      });
      const body = (await res.json().catch(() => null)) as { data?: { messages?: ChatMessage[] } } | null;
      if (res.ok) {
        setDraft("");
        if (body?.data?.messages) setMessages(body.data.messages);
      }
    } finally {
      setSending(false);
    }
  }

  const effectiveStatus = order.delivery_status || order.status;
  const activeStyle = getStatusStyle(effectiveStatus);

  return (
    <Modal
      open
      onClose={onClose}
      title={order.number}
      eyebrow="DELIVERY DISPATCH"
      description={`${activeStyle.label} · ${order.fulfillment}`}
      icon={<Package size={16} />}
      headerBadge={order.fulfillment}
      tone="info"
      size="lg"
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2 border-b border-line pb-3">
          <button
            type="button"
            onClick={() => onTab("details")}
            className={`h-8 cursor-pointer rounded-full px-3 text-[12px] font-semibold transition ${
              tab === "details"
                ? "bg-accent text-accent-ink"
                : "text-muted hover:bg-surface-muted hover:text-ink"
            }`}
          >
            Details
          </button>
          <button
            type="button"
            onClick={() => onTab("chat")}
            className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[12px] font-semibold transition ${
              tab === "chat"
                ? "bg-accent text-accent-ink"
                : "text-muted hover:bg-surface-muted hover:text-ink"
            }`}
          >
            <MessageSquare size={13} /> Chat
          </button>
          <StatusBadge status={effectiveStatus} />
          {pin ? (
            <button
              type="button"
              onClick={() => {
                onTab("details");
                setShowMap((v) => !v);
              }}
              className="ml-auto h-8 cursor-pointer rounded-full px-3 text-[12px] font-semibold text-accent hover:bg-accent-soft"
            >
              {showMap ? "Hide map" : "Show map"}
            </button>
          ) : null}
        </div>

        {tab === "chat" ? (
          <div className="flex h-[400px] flex-col">
            <div className="flex-1 space-y-2 overflow-y-auto rounded-2xl border border-line bg-bg/60 p-3">
              {messages.length === 0 ? (
                <p className="py-8 text-center text-[12px] text-muted">No messages with this customer yet.</p>
              ) : (
                messages.map((message) => (
                  <div
                    key={message.id}
                    className={`max-w-[80%] rounded-2xl px-3 py-2 text-[13px] ${
                      message.sender === "partner"
                        ? "ml-auto bg-accent text-accent-ink"
                        : "border border-line bg-surface text-ink shadow-2xs"
                    }`}
                  >
                    {message.body}
                  </div>
                ))
              )}
            </div>
            <form
              className="mt-3 flex gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                void send();
              }}
            >
              <input
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="Message the customer"
                className="h-11 flex-1 rounded-full border border-line bg-surface px-4 text-[13px] text-ink outline-none focus:border-accent"
              />
              <button
                type="submit"
                disabled={sending}
                aria-label="Send message"
                title="Send message"
                className="inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-full bg-accent text-accent-ink transition hover:opacity-95 disabled:opacity-50"
              >
                <Send size={15} />
              </button>
            </form>
          </div>
        ) : (
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_220px]">
            <div className="space-y-4">
              <div>
                <p className="text-[15px] font-semibold text-ink">{order.customer_name}</p>
                <p className="text-[12px] text-muted">
                  {order.customer_phone || "No phone"} · {order.store_name}
                </p>
              </div>
              <div className="flex items-start gap-2 text-[13px] text-ink-2">
                <MapPin size={14} className="mt-0.5 shrink-0 text-accent" />
                <span>
                  {[order.address, order.landmark, order.city, order.pincode].filter(Boolean).join(", ") ||
                    "Pickup at store"}
                </span>
              </div>
              <ol className="space-y-2">
                {FLOW.map((step) => {
                  const done = FLOW.indexOf(step) <= FLOW.indexOf(current as (typeof FLOW)[number]);
                  const stepStyle = getStatusStyle(step);
                  return (
                    <li key={step} className="flex items-center gap-2 text-[13px]">
                      <span
                        className={`flex h-5 w-5 items-center justify-center rounded-full ${
                          done ? `${stepStyle.strip} text-white` : "bg-surface-muted text-muted"
                        }`}
                      >
                        {done ? <Check size={12} /> : null}
                      </span>
                      <span className={done ? "font-medium text-ink" : "text-muted"}>
                        {stepStyle.label}
                      </span>
                    </li>
                  );
                })}
              </ol>
              <div className="overflow-hidden rounded-2xl border border-line bg-surface">
                {order.lines.map((line, index) => (
                  <div
                    key={`${line.name}-${index}`}
                    className="flex items-center justify-between border-b border-line/70 px-3 py-2 text-[13px] text-ink last:border-0"
                  >
                    <span>
                      {line.qty} × {line.name}
                    </span>
                    <span className="text-muted tabular-nums">{formatInr(line.total_paise)}</span>
                  </div>
                ))}
                <div className="flex items-center justify-between bg-bg/60 px-3 py-2 text-[13px] text-ink">
                  <span>Subtotal</span>
                  <span className="tabular-nums">{formatInr(order.subtotal_paise || 0)}</span>
                </div>
                <div className="flex items-center justify-between px-3 py-1.5 text-[12px] text-muted">
                  <span>Delivery</span>
                  <span className="tabular-nums">{formatInr(order.delivery_fee_paise || 0)}</span>
                </div>
                <div className="flex items-center justify-between border-t border-line px-3 py-2 text-[14px] font-semibold text-ink">
                  <span>Total · {order.payment_method.replaceAll("_", " ")}</span>
                  <span className="tabular-nums">{formatInr(order.total_paise)}</span>
                </div>
              </div>
              {order.order_notes ? (
                <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200">
                  Note: {order.order_notes}
                </p>
              ) : null}
              <p className="text-[12px] text-muted">
                Partner: {order.delivery_staff_name || "Not assigned"}
                {order.delivery_staff_phone ? ` · ${order.delivery_staff_phone}` : ""}
              </p>
            </div>
            {showMap && pin ? (
              <div className="overflow-hidden rounded-2xl border border-line">
                <PinMap lat={pin.lat} lng={pin.lng} className="h-56 w-full" />
              </div>
            ) : null}
          </div>
        )}
      </div>
    </Modal>
  );
}
