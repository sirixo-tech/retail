"use client";

import { cn } from "@selfx/ui";
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  FileText,
  History,
  PackageCheck,
  User,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { getPaymentStatusMeta, getRetailerStatusMeta, type PoLike } from "./po-status";
import { PoStatusPill } from "./po-status-pill";

export interface PoActivityDrawerTarget extends PoLike {
  id: string;
  number: string;
  supplier_name?: string | null;
  store_name?: string | null;
  total_paise: number;
  paid_paise: number;
  due_paise: number;
  created_at: string;
}

interface StatusLogRow {
  id: string;
  from_stage?: string | null;
  to_stage?: string | null;
  stage?: string | null;
  actor_name?: string | null;
  actor_role?: string | null;
  note?: string | null;
  created_at: string;
}

interface GoodsReceiptRow {
  id: string;
  grn_number?: string | null;
  status?: string | null;
  good_total_paise?: number | null;
  total_received_qty?: number | null;
  received_by_name?: string | null;
  actor_name?: string | null;
  notes?: string | null;
  created_at: string;
}

interface TimelineEvent {
  id: string;
  kind: "stage" | "grn" | "created";
  title: string;
  subtitle?: string | null;
  actor?: string | null;
  badge?: string | null;
  timestamp: string;
}

const inr = (paise: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: (paise || 0) % 100 === 0 ? 0 : 2,
  }).format((paise || 0) / 100);

function formatStageLabel(stage: string): string {
  const map: Record<string, string> = {
    po_created: "PO Created / Quote Requested",
    quotation_requested: "Quotation Requested",
    quotation_sent: "Supplier Quotation Received",
    quotation_accepted: "Quotation Accepted",
    order_confirmed: "Order Confirmed by Supplier",
    delivery_date_set: "Delivery Date Scheduled",
    dispatched: "Order Dispatched",
    order_delivered: "Delivered by Supplier",
    partially_received: "Partially Received (GRN)",
    received: "Received into Stock (GRN)",
    fully_received: "Fully Received into Stock",
    payment_clearance: "GRN Posted & Ready for Payment",
    cancelled: "Purchase Order Cancelled",
  };
  return map[stage] || stage.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function PoActivityDrawer({
  po,
  onClose,
}: {
  po: PoActivityDrawerTarget | null;
  onClose: () => void;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  const [lineCount, setLineCount] = useState<number | null>(null);
  const [detailPo, setDetailPo] = useState<PoActivityDrawerTarget | null>(null);

  useEffect(() => {
    if (!po) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [po, onClose]);

  useEffect(() => {
    if (!po) return;
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    setEvents([]);
    setDetailPo(po);
    setLineCount(null);

    void (async () => {
      try {
        const res = await fetch(`/api/v1/purchases/${encodeURIComponent(po.id)}`, {
          credentials: "include",
          headers: { Accept: "application/json" },
          signal: ctrl.signal,
        });
        if (ctrl.signal.aborted) return;
        if (!res.ok) {
          setError("Could not load activity timeline for this purchase order.");
          return;
        }
        const json = await res.json().catch(() => null);
        const data = json?.data ?? {};
        const purchase = data.purchase ?? po;
        const lines = Array.isArray(data.lines) ? data.lines : [];
        setLineCount(lines.length);
        setDetailPo({
          ...po,
          ...purchase,
        });

        let statusLogs: StatusLogRow[] = Array.isArray(data.status_logs)
          ? data.status_logs
          : Array.isArray(purchase?.status_logs)
            ? purchase.status_logs
            : [];

        const goodsReceipts: GoodsReceiptRow[] = Array.isArray(data.goods_receipts)
          ? data.goods_receipts
          : Array.isArray(purchase?.goods_receipts)
            ? purchase.goods_receipts
            : [];

        // Graceful fallback if status_logs isn't embedded yet on GET /api/v1/purchases/{id}
        if (statusLogs.length === 0) {
          const wsRes = await fetch(`/api/v1/supplier-workspace/orders/${encodeURIComponent(po.id)}`, {
            credentials: "include",
            headers: { Accept: "application/json" },
            signal: ctrl.signal,
          }).catch(() => null);
          if (wsRes?.ok) {
            const wsJson = await wsRes.json().catch(() => null);
            if (Array.isArray(wsJson?.data?.status_logs)) {
              statusLogs = wsJson.data.status_logs;
            }
          }
        }

        if (ctrl.signal.aborted) return;

        const timeline: TimelineEvent[] = [];

        for (const log of statusLogs) {
          const stageKey = String(log.to_stage || log.stage || "updated");
          timeline.push({
            id: `log-${log.id}`,
            kind: "stage",
            title: formatStageLabel(stageKey),
            subtitle: log.note || null,
            actor: log.actor_name || log.actor_role || null,
            badge: log.actor_role && log.actor_name ? log.actor_role : null,
            timestamp: log.created_at,
          });
        }

        for (const grn of goodsReceipts) {
          const grnNo = grn.grn_number || `GRN-${String(grn.id).slice(0, 8).toUpperCase()}`;
          const parts: string[] = [];
          if (grn.total_received_qty != null) parts.push(`${grn.total_received_qty} units received`);
          if (grn.good_total_paise != null && grn.good_total_paise > 0) {
            parts.push(`Good stock ${inr(grn.good_total_paise)}`);
          }
          if (grn.notes) parts.push(grn.notes);
          timeline.push({
            id: `grn-${grn.id}`,
            kind: "grn",
            title: `Goods Receipt Posted (${grnNo})`,
            subtitle: parts.join(" · ") || "Stock verified and added to inventory ledger",
            actor: grn.received_by_name || grn.actor_name || null,
            badge: grn.status ? String(grn.status).replace(/_/g, " ") : "GRN",
            timestamp: grn.created_at,
          });
        }

        // Always guarantee a baseline PO Created entry if not present
        const hasCreated = statusLogs.some(
          (l) => (l.to_stage || l.stage) === "po_created" || (l.to_stage || l.stage) === "quotation_requested",
        );
        if (!hasCreated && purchase?.created_at) {
          timeline.push({
            id: `created-${po.id}`,
            kind: "created",
            title: "Purchase Order Created",
            subtitle: `${purchase.number || po.number} issued to ${purchase.supplier_name || po.supplier_name || "supplier"}`,
            actor: null,
            badge: "PO",
            timestamp: purchase.created_at,
          });
        }

        timeline.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
        setEvents(timeline);
      } catch (err) {
        if (ctrl.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) return;
        setError("Network error while loading PO activity.");
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    })();

    return () => ctrl.abort();
  }, [po]);

  if (!po) return null;

  const active = detailPo ?? po;
  const meta = getRetailerStatusMeta(active);
  const payMeta = getPaymentStatusMeta(active.payment_status);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/50 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Activity timeline for ${active.number}`}
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-md flex-col border-l border-line bg-surface shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="grid size-10 shrink-0 place-items-center rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-800/60 dark:bg-indigo-950/50 dark:text-indigo-300">
              <History className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate text-[16px] font-bold text-ink">{active.number}</h2>
                <PoStatusPill label={meta.label} tone={meta.tone} />
              </div>
              <p className="mt-0.5 truncate text-xs text-muted">
                {active.supplier_name || "Supplier"}
                {active.store_name ? ` · ${active.store_name}` : ""}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close activity drawer"
            className="cursor-pointer rounded-lg p-1.5 text-muted transition hover:bg-surface-muted hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Summary Strip */}
        <div className="grid grid-cols-3 divide-x divide-line border-b border-line bg-bg/70 px-2 py-3 text-center">
          <div className="px-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-muted">Order Total</p>
            <p className="mt-0.5 text-xs font-bold tabular-nums text-ink">{inr(active.total_paise)}</p>
          </div>
          <div className="px-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-muted">Balance Due</p>
            <p
              className={cn(
                "mt-0.5 text-xs font-bold tabular-nums",
                active.due_paise > 0 ? "text-rose-600 dark:text-rose-400" : "text-emerald-600 dark:text-emerald-400",
              )}
            >
              {inr(active.due_paise)}
            </p>
          </div>
          <div className="px-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-muted">Payment</p>
            <div className="mt-0.5 flex justify-center">
              <PoStatusPill label={payMeta.label} tone={payMeta.tone} />
            </div>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-5">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted">
              Activity Timeline
            </h3>
            {lineCount !== null ? (
              <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-muted">
                <Building2 className="h-3 w-3" />
                {lineCount} line{lineCount === 1 ? "" : "s"}
              </span>
            ) : null}
          </div>

          {loading ? (
            <div className="space-y-4">
              {[1, 2, 3].map((idx) => (
                <div key={idx} className="flex gap-3 animate-pulse">
                  <div className="mt-1 size-3.5 rounded-full bg-surface-muted" />
                  <div className="flex-1 space-y-1.5">
                    <div className="h-3.5 w-44 rounded bg-surface-muted" />
                    <div className="h-3 w-64 rounded bg-surface-muted/70" />
                  </div>
                </div>
              ))}
            </div>
          ) : error ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
              {error}
            </div>
          ) : events.length === 0 ? (
            <div className="rounded-xl border border-dashed border-line bg-bg p-6 text-center text-xs text-muted">
              <Clock className="mx-auto mb-2 h-6 w-6 opacity-50" />
              No activity events recorded yet for this purchase order.
            </div>
          ) : (
            <ol className="relative space-y-5 border-l-2 border-line pl-5">
              {events.map((ev, idx) => {
                const isLatest = idx === 0;
                const isGrn = ev.kind === "grn";
                return (
                  <li key={ev.id} className="relative">
                    <span
                      className={cn(
                        "absolute -left-[27px] top-0.5 flex size-4 items-center justify-center rounded-full border-2",
                        isGrn
                          ? "border-emerald-500 bg-emerald-500 text-white"
                          : isLatest
                            ? "border-accent bg-accent text-accent-ink ring-4 ring-accent/15"
                            : "border-accent/50 bg-surface",
                      )}
                    >
                      {isGrn ? (
                        <PackageCheck className="h-2.5 w-2.5" />
                      ) : isLatest ? (
                        <CheckCircle2 className="h-2.5 w-2.5" />
                      ) : (
                        <FileText className="h-2 w-2 text-accent" />
                      )}
                    </span>

                    <div className="rounded-xl border border-line bg-bg/60 p-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <p className="text-[13px] font-semibold text-ink">{ev.title}</p>
                        <time className="text-[11px] font-medium tabular-nums text-muted">
                          {formatDateTime(ev.timestamp)}
                        </time>
                      </div>
                      {ev.subtitle ? (
                        <p className="mt-1 text-[12px] leading-relaxed text-muted">{ev.subtitle}</p>
                      ) : null}
                      {ev.actor || ev.badge ? (
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          {ev.actor ? (
                            <span className="inline-flex items-center gap-1 rounded-md bg-surface-muted px-2 py-0.5 text-[10.5px] font-semibold text-ink-2">
                              <User className="h-2.5 w-2.5 text-muted" />
                              {ev.actor}
                            </span>
                          ) : null}
                          {ev.badge ? (
                            <span className="rounded-md bg-accent-soft px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide text-accent">
                              {ev.badge}
                            </span>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 border-t border-line px-5 py-3.5">
          <Link
            href={`/purchases/${active.id}`}
            onClick={onClose}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent hover:underline"
          >
            Open full PO details
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
          <button
            type="button"
            onClick={onClose}
            className="h-9 cursor-pointer rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
