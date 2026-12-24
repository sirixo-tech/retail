"use client";

import { confirmAction, DateRangePicker, notify } from "@selfx/ui";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CloudUpload,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";

type OfflineSaleRow = {
  id: string;
  store_id: string;
  store_name?: string | null;
  cashier_name?: string | null;
  customer_name?: string | null;
  provisional_number?: string | null;
  sale_id?: string | null;
  sale_number?: string | null;
  rung_up_at: string;
  synced_at?: string | null;
  total_paise: number;
  status: "synced" | "rejected" | "discarded";
  rejection_code?: string | null;
  rejection_reason?: string | null;
  payload?: {
    lines?: Array<{ store_item_id: string; name?: string; qty: number; unit_price_paise?: number }>;
    payments?: Array<{ method: string; amount_paise: number }>;
    cash_tender_paise?: number;
  };
};

const inr = (paise: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format((paise || 0) / 100);

function getCsrf(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((r) => r.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

export default function OfflineSalesPage() {
  const [summary, setSummary] = useState({ total: 0, synced: 0, rejected: 0, discarded: 0 });
  const [items, setItems] = useState<OfflineSaleRow[]>([]);
  const [stores, setStores] = useState<Array<{ id: string; name: string }>>([]);
  const [cashiers, setCashiers] = useState<Array<{ id: string; name: string }>>([]);
  const [meta, setMeta] = useState({ total: 0, page: 1, per_page: 25, last_page: 1 });
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selected, setSelected] = useState<OfflineSaleRow | null>(null);

  // Filters
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [storeFilter, setStoreFilter] = useState("");
  const [cashierFilter, setCashierFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      qs.set("page", String(page));
      qs.set("per_page", "25");
      if (q.trim()) qs.set("q", q.trim());
      if (statusFilter) qs.set("status", statusFilter);
      if (storeFilter) qs.set("store_id", storeFilter);
      if (cashierFilter) qs.set("cashier_id", cashierFilter);
      if (dateFrom) qs.set("from", dateFrom);
      if (dateTo) qs.set("to", dateTo);

      const res = await fetch(`/api/v1/pos/offline-sales?${qs.toString()}`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (res.ok) {
        const j = await res.json();
        setSummary(j?.data?.summary ?? { total: 0, synced: 0, rejected: 0, discarded: 0 });
        setItems(j?.data?.items ?? []);
        setMeta(j?.data?.meta ?? { total: 0, page: 1, per_page: 25, last_page: 1 });
        setStores(j?.data?.filters?.stores ?? []);
        setCashiers(j?.data?.filters?.cashiers ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [page, q, statusFilter, storeFilter, cashierFilter, dateFrom, dateTo]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setPage(1);
  }, [q, statusFilter, storeFilter, cashierFilter, dateFrom, dateTo]);

  async function retrySale(row: OfflineSaleRow) {
    setBusyId(row.id);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(`/api/v1/pos/offline-sales/${row.id}/retry`, {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "X-XSRF-TOKEN": getCsrf() },
      });
      const body = await res.json().catch(() => null);
      if (res.ok) {
        notify.success(`Synced offline sale as ${body?.data?.sale?.number ?? "invoice"}.`);
        setSelected(null);
        await load();
      } else {
        notify.error(body?.error?.message || "Retry rejected by server.");
        await load();
      }
    } finally {
      setBusyId(null);
    }
  }

  async function discardSale(row: OfflineSaleRow) {
    const confirmed = await confirmAction({
      title: "Discard offline sale?",
      message: "Discard this rejected offline sale? This action is logged in the Activity Log.",
      confirmLabel: "Discard",
      tone: "danger",
    });
    if (!confirmed) return;
    setBusyId(row.id);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(`/api/v1/pos/offline-sales/${row.id}/discard`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrf(),
        },
        body: JSON.stringify({ reason: "Discarded from Offline Sales console" }),
      });
      if (res.ok) {
        notify.success("Offline sale marked as discarded.");
        setSelected(null);
        await load();
      } else {
        const body = await res.json().catch(() => null);
        notify.error(body?.error?.message || "Could not discard offline sale.");
      }
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6 pb-12">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-[12px] font-medium text-muted">POS / Offline Sales</p>
          <h1 className="text-[28px] font-bold tracking-tight text-ink">Offline Sales</h1>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-[12px] border border-line bg-surface px-4 text-[13px] font-semibold text-ink hover:bg-surface-muted"
        >
          <RefreshCw className={`h-4 w-4 text-muted ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {/* 4 Summary Cards (Image 4 functional layout in our purple design system) */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => setStatusFilter("")}
          className={`flex cursor-pointer items-center gap-3.5 rounded-[18px] border bg-surface p-5 text-left transition ${
            statusFilter === "" ? "border-[#6D28D9] ring-2 ring-[#6D28D9]/15" : "border-line hover:border-[#6D28D9]/40"
          }`}
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] bg-[#F1EAFE] text-[#6D28D9] dark:bg-violet-950/60 dark:text-violet-300">
            <CloudUpload className="h-5 w-5" />
          </span>
          <div>
            <div className="text-[12px] font-semibold text-muted">Total</div>
            <div className="num text-[24px] font-bold text-ink">{summary.total}</div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter("synced")}
          className={`flex cursor-pointer items-center gap-3.5 rounded-[18px] border bg-surface p-5 text-left transition ${
            statusFilter === "synced" ? "border-emerald-500 ring-2 ring-emerald-500/15" : "border-line hover:border-emerald-400/50"
          }`}
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] bg-[#D1FAE5] text-[#065F46] dark:bg-emerald-950/60 dark:text-emerald-300">
            <CheckCircle2 className="h-5 w-5" />
          </span>
          <div>
            <div className="text-[12px] font-semibold text-muted">Synced</div>
            <div className="num text-[24px] font-bold text-ink">{summary.synced}</div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter("rejected")}
          className={`flex cursor-pointer items-center gap-3.5 rounded-[18px] border bg-surface p-5 text-left transition ${
            statusFilter === "rejected" ? "border-rose-500 ring-2 ring-rose-500/15" : "border-line hover:border-rose-400/50"
          }`}
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] bg-[#FFE4E6] text-[#9F1239] dark:bg-rose-950/60 dark:text-rose-300">
            <AlertTriangle className="h-5 w-5" />
          </span>
          <div>
            <div className="text-[12px] font-semibold text-muted">Rejected</div>
            <div className="num text-[24px] font-bold text-ink">{summary.rejected}</div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter("discarded")}
          className={`flex cursor-pointer items-center gap-3.5 rounded-[18px] border bg-surface p-5 text-left transition ${
            statusFilter === "discarded" ? "border-slate-500 ring-2 ring-slate-500/15" : "border-line hover:border-slate-400/50"
          }`}
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] bg-surface-muted text-muted">
            <Ban className="h-5 w-5" />
          </span>
          <div>
            <div className="text-[12px] font-semibold text-muted">Discarded</div>
            <div className="num text-[24px] font-bold text-ink">{summary.discarded}</div>
          </div>
        </button>
      </div>

      {/* Filter Bar */}
      <div className="rounded-[18px] border border-line bg-surface p-4 shadow-2xs space-y-2.5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search customer, ref, cashier, reason..."
              aria-label="Search offline sales"
              className="h-10 w-full rounded-[12px] border border-line bg-surface pr-3 pl-10 text-[13px] text-ink outline-none focus:border-[#6D28D9]"
            />
          </div>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-10 rounded-[12px] border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-[#6D28D9]"
          >
            <option value="">All Statuses</option>
            <option value="synced">Synced</option>
            <option value="rejected">Rejected</option>
            <option value="discarded">Discarded</option>
          </select>

          <select
            aria-label="Filter by location"
            value={storeFilter}
            onChange={(e) => setStoreFilter(e.target.value)}
            className="h-10 rounded-[12px] border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-[#6D28D9]"
          >
            <option value="">All Locations</option>
            {stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by cashier"
            value={cashierFilter}
            onChange={(e) => setCashierFilter(e.target.value)}
            className="h-10 rounded-[12px] border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-[#6D28D9]"
          >
            <option value="">All Cashiers</option>
            {cashiers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <DateRangePicker
            from={dateFrom}
            to={dateTo}
            onChange={({ from, to }) => {
              setDateFrom(from);
              setDateTo(to);
            }}
            placeholder="Start date → End date"
          />
        </div>
        <p className="text-[12px] text-muted">
          Sales rung up while a till was offline appear here once that till reconnects and uploads them. Sales still waiting on an offline device show up after reconnect.
        </p>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-[18px] border border-line bg-surface shadow-2xs">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-left text-[13.5px]">
            <thead className="border-b border-line bg-surface-muted/70 text-[11px] font-bold uppercase tracking-[0.06em] text-muted">
              <tr>
                <th className="px-4 py-3.5">Rung up</th>
                <th className="px-4 py-3.5">Cashier</th>
                <th className="px-4 py-3.5">Location</th>
                <th className="px-4 py-3.5">Customer</th>
                <th className="px-4 py-3.5 text-right">Total</th>
                <th className="px-4 py-3.5">Status</th>
                <th className="px-4 py-3.5">Sale / Reason</th>
                <th className="px-4 py-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-14 text-center text-muted">
                    Loading offline sales...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-14 text-center text-muted">
                    No offline sales recorded yet.
                  </td>
                </tr>
              ) : (
                items.map((row) => (
                  <tr key={row.id} className="transition hover:bg-surface-muted/40">
                    <td className="whitespace-nowrap px-4 py-3.5 text-[13px] text-ink">
                      {new Date(row.rung_up_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
                    </td>
                    <td className="px-4 py-3.5 text-ink">{row.cashier_name || "Cashier"}</td>
                    <td className="px-4 py-3.5 text-ink">{row.store_name || "Store"}</td>
                    <td className="px-4 py-3.5 text-muted">{row.customer_name || "Walk-in Customer"}</td>
                    <td className="num whitespace-nowrap px-4 py-3.5 text-right font-bold text-ink">
                      {inr(row.total_paise)}
                    </td>
                    <td className="px-4 py-3.5">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold capitalize ${
                          row.status === "synced"
                            ? "bg-[#D1FAE5] text-[#065F46] dark:bg-emerald-950/60 dark:text-emerald-300"
                            : row.status === "rejected"
                              ? "bg-[#FFE4E6] text-[#9F1239] dark:bg-rose-950/60 dark:text-rose-300"
                              : "bg-surface-muted text-muted"
                        }`}
                      >
                        {row.status}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-[12.5px]">
                      {row.status === "synced" ? (
                        <span className="font-mono font-semibold text-[#6D28D9] dark:text-violet-400">
                          {row.sale_number || row.provisional_number}
                        </span>
                      ) : (
                        <span className="text-[#9F1239] dark:text-rose-300">
                          {row.rejection_reason || row.provisional_number || "Rejected"}
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-right">
                      <div className="inline-flex items-center gap-2">
                        {row.status === "rejected" ? (
                          <>
                            <button
                              type="button"
                              disabled={busyId === row.id}
                              onClick={() => void retrySale(row)}
                              className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-[10px] bg-[#6D28D9] px-3 text-[12px] font-semibold text-white hover:bg-[#5B21B6] disabled:opacity-50"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              Retry
                            </button>
                            <button
                              type="button"
                              disabled={busyId === row.id}
                              onClick={() => void discardSale(row)}
                              className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-[10px] border border-rose-200 px-2.5 text-[12px] font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Discard
                            </button>
                          </>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => setSelected(row)}
                          className="cursor-pointer text-[13px] font-semibold text-[#6D28D9] hover:underline dark:text-violet-400"
                        >
                          Details
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {meta.last_page > 1 ? (
          <div className="flex items-center justify-between border-t border-line px-4 py-3 text-[13px] text-muted">
            <span>
              Page <strong className="text-ink">{meta.page}</strong> of <strong className="text-ink">{meta.last_page}</strong>
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={meta.page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-[10px] border border-line px-3 font-semibold text-ink disabled:opacity-45"
              >
                <ChevronLeft className="h-4 w-4" /> Prev
              </button>
              <button
                type="button"
                disabled={meta.page >= meta.last_page}
                onClick={() => setPage((p) => Math.min(meta.last_page, p + 1))}
                className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-[10px] border border-line px-3 font-semibold text-ink disabled:opacity-45"
              >
                Next <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {/* Detail Modal */}
      {selected ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
          onClick={() => setSelected(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl space-y-4 rounded-[20px] border border-line bg-surface p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between border-b border-line pb-3">
              <div>
                <h2 className="text-[17px] font-bold text-ink">
                  Offline Sale {selected.sale_number || selected.provisional_number}
                </h2>
                <p className="mt-0.5 text-[12.5px] text-muted">
                  Rung up {new Date(selected.rung_up_at).toLocaleString("en-IN")} &middot; {selected.cashier_name}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setSelected(null)}
                className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-line text-muted hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {selected.rejection_reason ? (
              <div className="rounded-[12px] border border-rose-200 bg-[#FFE4E6]/70 px-3.5 py-2.5 text-[13px] font-medium text-[#9F1239] dark:bg-rose-950/50 dark:text-rose-200">
                {selected.rejection_reason}
              </div>
            ) : null}

            <div className="max-h-60 overflow-x-auto overflow-y-auto rounded-[12px] border border-line">
              <table className="w-full min-w-[420px] text-left text-[13px]">
                <thead className="border-b border-line bg-surface-muted/70 text-[11px] font-bold uppercase text-muted">
                  <tr>
                    <th className="px-3.5 py-2">Item</th>
                    <th className="px-3.5 py-2 text-right">Qty</th>
                    <th className="px-3.5 py-2 text-right">Unit Price</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {(selected.payload?.lines ?? []).map((l, idx) => (
                    <tr key={idx}>
                      <td className="px-3.5 py-2 font-medium text-ink">{l.name || l.store_item_id}</td>
                      <td className="num px-3.5 py-2 text-right text-ink">{l.qty}</td>
                      <td className="num px-3.5 py-2 text-right text-muted">
                        {l.unit_price_paise != null ? inr(l.unit_price_paise) : "Catalog"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between pt-2">
              <div className="num text-[16px] font-bold text-ink">Total: {inr(selected.total_paise)}</div>
              <div className="flex items-center gap-2">
                {selected.status === "rejected" ? (
                  <>
                    <button
                      type="button"
                      disabled={busyId === selected.id}
                      onClick={() => void discardSale(selected)}
                      className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-[12px] border border-rose-200 px-4 text-[13px] font-semibold text-rose-700 hover:bg-rose-50"
                    >
                      Discard
                    </button>
                    <button
                      type="button"
                      disabled={busyId === selected.id}
                      onClick={() => void retrySale(selected)}
                      className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-[12px] bg-[#6D28D9] px-4 text-[13px] font-semibold text-white hover:bg-[#5B21B6]"
                    >
                      <RotateCcw className="h-4 w-4" />
                      Retry Sync
                    </button>
                  </>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
