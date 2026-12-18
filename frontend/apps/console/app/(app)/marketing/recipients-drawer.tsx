"use client";

import { Button, ErrorStateBanner, StatusBadge } from "@selfx/ui";
import {
  AlertTriangle,
  CheckCircle2,
  MousePointerClick,
  RefreshCw,
  Search,
  ShoppingBag,
  Users,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  formatDateTime,
  formatInrFromPaise,
  mapRecipientStatusBadge,
  MarketingApiError,
  marketingFetch,
  type CampaignRecipient,
} from "./marketing-api";

export function CampaignRecipientsDrawer({
  campaignId,
  campaignName,
  onClose,
}: {
  campaignId: string | null;
  campaignName?: string;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<CampaignRecipient[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");

  const loadRecipients = useCallback(async () => {
    if (!campaignId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await marketingFetch<CampaignRecipient[]>(
        `/api/v1/marketing/campaigns/${campaignId}/recipients`,
      );
      setRows(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      setError(err instanceof MarketingApiError ? err.message : "Failed to load delivery logs.");
    } finally {
      setLoading(false);
    }
  }, [campaignId]);

  useEffect(() => {
    if (campaignId) {
      setSearch("");
      setStatusFilter("all");
      void loadRecipients();
    }
  }, [campaignId, loadRecipients]);

  const summary = useMemo(() => {
    let delivered = 0;
    let clicked = 0;
    let converted = 0;
    let failed = 0;
    let revenuePaise = 0;
    for (const r of rows) {
      if (r.status === "sent" || r.status === "clicked" || r.status === "converted") delivered++;
      if (r.clicked_at || r.status === "clicked") clicked++;
      if (r.status === "converted") {
        converted++;
        revenuePaise += Number(r.revenue_paise || 0);
      }
      if (r.status === "failed") failed++;
    }
    return { total: rows.length, delivered, clicked, converted, failed, revenuePaise };
  }, [rows]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (statusFilter !== "all" && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        (r.recipient_name || "").toLowerCase().includes(q) ||
        r.destination.toLowerCase().includes(q) ||
        (r.error_message || "").toLowerCase().includes(q)
      );
    });
  }, [rows, search, statusFilter]);

  if (!campaignId) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-xs">
      <div className="flex h-full w-full max-w-2xl flex-col border-l border-line bg-surface shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-line px-6 py-4">
          <div className="min-w-0">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-accent">
              Recipient Delivery &amp; Attribution Log
            </span>
            <h2 className="mt-0.5 truncate text-lg font-bold text-ink">
              {campaignName || "Campaign Recipients"}
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void loadRecipients()}
              disabled={loading}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </Button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close delivery logs"
              className="cursor-pointer rounded-xl p-2 text-muted transition hover:bg-surface-muted hover:text-ink"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Summary Strip */}
        <div className="grid grid-cols-2 gap-2.5 border-b border-line bg-bg px-6 py-3.5 sm:grid-cols-5">
          <div className="rounded-xl border border-line bg-surface px-3 py-2">
            <span className="flex items-center gap-1 text-[10.5px] font-semibold uppercase text-faint">
              <Users className="h-3 w-3" /> Logged
            </span>
            <p className="mt-0.5 text-base font-bold text-ink">{summary.total}</p>
          </div>
          <div className="rounded-xl border border-line bg-surface px-3 py-2">
            <span className="flex items-center gap-1 text-[10.5px] font-semibold uppercase text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="h-3 w-3" /> Delivered
            </span>
            <p className="mt-0.5 text-base font-bold text-ink">{summary.delivered}</p>
          </div>
          <div className="rounded-xl border border-line bg-surface px-3 py-2">
            <span className="flex items-center gap-1 text-[10.5px] font-semibold uppercase text-blue-600 dark:text-blue-400">
              <MousePointerClick className="h-3 w-3" /> Clicked
            </span>
            <p className="mt-0.5 text-base font-bold text-ink">{summary.clicked}</p>
          </div>
          <div className="rounded-xl border border-line bg-surface px-3 py-2">
            <span className="flex items-center gap-1 text-[10.5px] font-semibold uppercase text-accent">
              <ShoppingBag className="h-3 w-3" /> Orders
            </span>
            <p className="mt-0.5 text-base font-bold text-ink">
              {summary.converted}
              {summary.revenuePaise > 0 ? (
                <span className="ml-1 text-[11px] font-medium text-muted">
                  ({formatInrFromPaise(summary.revenuePaise)})
                </span>
              ) : null}
            </p>
          </div>
          <div className="rounded-xl border border-line bg-surface px-3 py-2">
            <span className="flex items-center gap-1 text-[10.5px] font-semibold uppercase text-rose-600 dark:text-rose-400">
              <AlertTriangle className="h-3 w-3" /> Failed
            </span>
            <p className="mt-0.5 text-base font-bold text-ink">{summary.failed}</p>
          </div>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-2.5 border-b border-line px-6 py-3">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search shopper, phone, email, or error..."
              className="h-9 w-full rounded-xl border border-line bg-bg pl-9 pr-3 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-9 cursor-pointer rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink focus:border-accent focus:outline-none"
          >
            <option value="all">All Statuses</option>
            <option value="sent">Delivered</option>
            <option value="clicked">Clicked</option>
            <option value="converted">Converted</option>
            <option value="failed">Failed</option>
            <option value="queued">Queued</option>
          </select>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-4">
          {error ? (
            <ErrorStateBanner
              title="Could not load recipient logs"
              message={error}
              onRetry={() => void loadRecipients()}
              retrying={loading}
            />
          ) : loading ? (
            <div className="space-y-3">
              {[1, 2, 3, 4, 5].map((i) => (
                <div
                  key={i}
                  className="h-14 animate-pulse rounded-xl border border-line bg-surface-muted"
                />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line bg-bg p-10 text-center">
              <Users className="mx-auto h-8 w-8 text-faint" />
              <p className="mt-2 text-sm font-semibold text-ink">No delivery logs found</p>
              <p className="mt-1 text-xs text-muted">
                {rows.length === 0
                  ? "Dispatch this campaign to record per-shopper delivery, click, and order conversion events."
                  : "Try adjusting your search or status filter."}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-line rounded-2xl border border-line bg-surface">
              {filtered.map((rec) => {
                const badge = mapRecipientStatusBadge(rec.status);
                return (
                  <div
                    key={rec.id}
                    className="flex flex-col gap-2 px-4 py-3.5 transition hover:bg-surface-muted/50 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-sm font-semibold text-ink">
                          {rec.recipient_name || "Store Customer"}
                        </p>
                        <StatusBadge status={badge.status} label={badge.label} />
                      </div>
                      <p className="font-mono text-xs text-muted">{rec.destination}</p>
                      {rec.error_message ? (
                        <p className="text-xs text-rose-600 dark:text-rose-400">
                          {rec.error_message}
                        </p>
                      ) : null}
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-3 text-right text-[11px] text-muted">
                      {rec.sent_at ? (
                        <div>
                          <span className="block text-[10px] uppercase text-faint">Sent</span>
                          <span className="font-medium text-ink">
                            {formatDateTime(rec.sent_at)}
                          </span>
                        </div>
                      ) : null}
                      {rec.clicked_at ? (
                        <div>
                          <span className="block text-[10px] uppercase text-faint">Clicked</span>
                          <span className="font-medium text-blue-600 dark:text-blue-400">
                            {formatDateTime(rec.clicked_at)}
                          </span>
                        </div>
                      ) : null}
                      {rec.revenue_paise > 0 ? (
                        <div className="rounded-lg bg-emerald-50 px-2.5 py-1 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                          <span className="block text-[10px] uppercase">Order Value</span>
                          <span className="font-bold">
                            {formatInrFromPaise(rec.revenue_paise)}
                          </span>
                        </div>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Delete",
  loading = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-6 shadow-2xl">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-400">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="text-base font-bold text-ink">{title}</h3>
            <p className="mt-1 text-xs leading-relaxed text-muted">{description}</p>
          </div>
        </div>

        <div className="mt-6 flex items-center justify-end gap-2.5">
          <Button variant="secondary" size="sm" onClick={onCancel} disabled={loading}>
            Cancel
          </Button>
          <Button variant="danger" size="sm" onClick={onConfirm} disabled={loading}>
            {loading ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : null}
            <span>{confirmLabel}</span>
          </Button>
        </div>
      </div>
    </div>
  );
}
