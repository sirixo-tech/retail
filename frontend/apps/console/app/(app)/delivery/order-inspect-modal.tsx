"use client";

import { formatInr } from "@selfx/types";
import { Check, MapPin, MessageSquare, Send, X } from "lucide-react";
import { useEffect, useState } from "react";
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

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Order ${order.number} details`}
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Order</p>
            <h2 className="text-lg font-bold text-slate-900">{order.number}</h2>
            <p className="mt-1 text-[12px] capitalize text-slate-500">{order.status.replaceAll("_", " ")} · {order.fulfillment}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close order details"
            title="Close order details"
            className="cursor-pointer rounded-full p-2 text-slate-400 hover:bg-slate-100"
          >
            <X size={16} />
          </button>
        </div>
        <div className="flex gap-2 border-b border-slate-100 px-5 py-2">
          <button type="button" onClick={() => onTab("details")} className={`h-8 cursor-pointer rounded-full px-3 text-[12px] font-semibold ${tab === "details" ? "bg-slate-900 text-white" : "text-slate-500"}`}>Details</button>
          <button type="button" onClick={() => onTab("chat")} className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[12px] font-semibold ${tab === "chat" ? "bg-slate-900 text-white" : "text-slate-500"}`}><MessageSquare size={13} /> Chat</button>
          {pin ? <button type="button" onClick={() => { onTab("details"); setShowMap((v) => !v); }} className="ml-auto h-8 cursor-pointer rounded-full px-3 text-[12px] font-semibold text-indigo-600">{showMap ? "Hide map" : "Show map"}</button> : null}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {tab === "chat" ? (
            <div className="flex h-[420px] flex-col">
              <div className="flex-1 space-y-2 overflow-y-auto rounded-2xl bg-slate-50 p-3">
                {messages.length === 0 ? <p className="py-8 text-center text-[12px] text-slate-400">No messages with this customer yet.</p> : messages.map((message) => (
                  <div key={message.id} className={`max-w-[80%] rounded-2xl px-3 py-2 text-[13px] ${message.sender === "partner" ? "ml-auto bg-indigo-600 text-white" : "bg-white text-slate-800 shadow-sm"}`}>
                    {message.body}
                  </div>
                ))}
              </div>
              <form className="mt-3 flex gap-2" onSubmit={(event) => { event.preventDefault(); void send(); }}>
                <input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Message the customer" className="h-11 flex-1 rounded-full border border-slate-200 px-4 text-[13px] outline-none" />
                <button
                  type="submit"
                  disabled={sending}
                  aria-label="Send message"
                  title="Send message"
                  className="inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-full bg-indigo-600 text-white"
                >
                  <Send size={15} />
                </button>
              </form>
            </div>
          ) : (
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_220px]">
              <div className="space-y-4">
                <div>
                  <p className="text-[15px] font-semibold text-slate-900">{order.customer_name}</p>
                  <p className="text-[12px] text-slate-500">{order.customer_phone || "No phone"} · {order.store_name}</p>
                </div>
                <div className="flex items-start gap-2 text-[13px] text-slate-700">
                  <MapPin size={14} className="mt-0.5 text-indigo-500" />
                  <span>{[order.address, order.landmark, order.city, order.pincode].filter(Boolean).join(", ") || "Pickup at store"}</span>
                </div>
                <ol className="space-y-2">
                  {FLOW.map((step) => {
                    const done = FLOW.indexOf(step) <= FLOW.indexOf(current as typeof FLOW[number]);
                    return (
                      <li key={step} className="flex items-center gap-2 text-[13px]">
                        <span className={`flex h-5 w-5 items-center justify-center rounded-full ${done ? "bg-emerald-500 text-white" : "bg-slate-100 text-slate-300"}`}>{done ? <Check size={12} /> : null}</span>
                        <span className={done ? "font-medium text-slate-800" : "text-slate-400"}>{step.replaceAll("_", " ")}</span>
                      </li>
                    );
                  })}
                </ol>
                <div className="rounded-2xl border border-slate-100">
                  {order.lines.map((line, index) => (
                    <div key={`${line.name}-${index}`} className="flex items-center justify-between border-b border-slate-50 px-3 py-2 text-[13px] last:border-0">
                      <span>{line.qty} × {line.name}</span>
                      <span className="text-slate-500">{formatInr(line.total_paise)}</span>
                    </div>
                  ))}
                  <div className="flex items-center justify-between bg-slate-50 px-3 py-2 text-[13px]">
                    <span>Subtotal</span><span>{formatInr(order.subtotal_paise || 0)}</span>
                  </div>
                  <div className="flex items-center justify-between px-3 py-1.5 text-[12px] text-slate-500">
                    <span>Delivery</span><span>{formatInr(order.delivery_fee_paise || 0)}</span>
                  </div>
                  <div className="flex items-center justify-between px-3 py-2 text-[14px] font-semibold">
                    <span>Total · {order.payment_method.replaceAll("_", " ")}</span><span>{formatInr(order.total_paise)}</span>
                  </div>
                </div>
                {order.order_notes ? <p className="rounded-xl bg-amber-50 px-3 py-2 text-[12px] text-amber-900">Note: {order.order_notes}</p> : null}
                <p className="text-[12px] text-slate-500">Partner: {order.delivery_staff_name || "Not assigned"}{order.delivery_staff_phone ? ` · ${order.delivery_staff_phone}` : ""}</p>
              </div>
              {showMap && pin ? (
                <div className="overflow-hidden rounded-2xl border border-slate-200">
                  <PinMap lat={pin.lat} lng={pin.lng} className="h-56 w-full" />
                </div>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
