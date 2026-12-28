"use client";

import { parseServerDate, todayDateIST } from "@selfx/types";
import { DateRangePicker, notify } from "@selfx/ui";
import {
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  IndianRupee,
  MoreVertical,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShoppingBag,
  X,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

type QuotationLine = {
  id?: string;
  store_item_id?: string | null;
  item_name: string;
  qty: number;
  unit_cost_paise: number;
  tax_paise?: number;
  discount_paise?: number;
  line_total_paise: number;
};

type QuotationRow = {
  id: string;
  quote_number: string;
  purchase_order_id?: string | null;
  po_number?: string | null;
  supplier_id?: string;
  supplier_name?: string | null;
  po_store_id?: string | null;
  store_name?: string | null;
  status: string;
  total_paise: number;
  expected_delivery_date?: string | null;
  submitted_by_source?: string | null;
  created_at: string;
  lines?: QuotationLine[];
};

type QuotationsPayload = {
  is_locked_supplier: boolean;
  summary: {
    count: number;
    total_paise: number;
    sent_count: number;
    pending_count: number;
    accepted_count: number;
  };
  quotations: QuotationRow[];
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

function quoteStatusPill(status: string) {
  const s = (status || "pending").toLowerCase();
  if (s === "accepted" || s === "selected") {
    return "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/70";
  }
  if (s === "rejected") {
    return "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800/70";
  }
  if (s === "sent" || s === "submitted") {
    return "bg-lime-50 text-lime-700 border-lime-200 dark:bg-lime-950/50 dark:text-lime-300 dark:border-lime-800/70";
  }
  return "bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800/70";
}

export default function AllSupplierQuotationsPage() {
  const [data, setData] = useState<QuotationsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [isSupplierUser, setIsSupplierUser] = useState(false);

  // Detect signed-in user's role/kind so retailers never see the supplier-only "Create Quotation" CTA
  useEffect(() => {
    let active = true;
    fetch("/api/v1/auth/staff/me", {
      credentials: "include",
      headers: { Accept: "application/json" },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (!active) return;
        const me = json?.data;
        const role = String(me?.role ?? "").toLowerCase();
        const kind = String(me?.kind ?? me?.user?.kind ?? "").toLowerCase();
        const roles: string[] = Array.isArray(me?.roles)
          ? me.roles.map((r: unknown) => String(r).toLowerCase())
          : [];
        const isSupplier =
          me?.is_supplier === true ||
          Boolean(me?.supplier_id) ||
          kind === "supplier" ||
          role === "supplier" ||
          role.startsWith("supplier_") ||
          (roles.length > 0 && roles.every((r) => r === "supplier" || r.startsWith("supplier_")));
        setIsSupplierUser(isSupplier);
      })
      .catch(() => {
        if (active) setIsSupplierUser(false);
      });
    return () => {
      active = false;
    };
  }, []);

  // Filters matching platform UI
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [supplierFilter, setSupplierFilter] = useState("");
  const [warehouseFilter, setWarehouseFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [search, setSearch] = useState("");

  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (statusFilter) qs.set("status", statusFilter);
      if (search.trim()) qs.set("search", search.trim());
      if (typeof window !== "undefined") {
        const poParam = new URLSearchParams(window.location.search).get("po_id");
        if (poParam) qs.set("po_id", poParam);
      }
      const res = await fetch(`/api/v1/supplier-workspace/quotations?${qs.toString()}`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (res.ok) {
        const json = await res.json();
        setData(json?.data ?? null);
      } else {
        const err = await res.json().catch(() => null);
        notify.error(err?.error?.message || "Could not load quotations.");
      }
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search]);

  useEffect(() => {
    void load();
  }, [load]);

  async function decideQuotation(id: string, action: "accept" | "reject") {
    setOpenMenuId(null);
    setBusyId(id);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(`/api/v1/supplier-workspace/quotations/${id}/${action}`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrf(),
        },
        body: JSON.stringify({}),
      });
      if (res.ok) {
        notify.success(action === "accept" ? "Quotation accepted and Purchase Order updated." : "Quotation rejected.");
        await load();
      } else {
        const body = await res.json().catch(() => null);
        notify.error(body?.error?.message || `Could not ${action} quotation.`);
      }
    } finally {
      setBusyId(null);
    }
  }

  const allQuotations = useMemo(() => data?.quotations ?? [], [data]);

  const supplierOptions = useMemo(() => {
    const names = new Set<string>();
    allQuotations.forEach((q) => {
      if (q.supplier_name) names.add(q.supplier_name);
    });
    return Array.from(names).sort();
  }, [allQuotations]);

  const warehouseOptions = useMemo(() => {
    const names = new Set<string>();
    allQuotations.forEach((q) => {
      if (q.store_name) names.add(q.store_name);
    });
    return Array.from(names).sort();
  }, [allQuotations]);

  const filteredRows = useMemo(() => {
    return allQuotations.filter((q) => {
      const day = q.created_at.slice(0, 10);
      if (dateFrom && day < dateFrom) return false;
      if (dateTo && day > dateTo) return false;
      if (supplierFilter && (q.supplier_name || "") !== supplierFilter) return false;
      if (warehouseFilter && (q.store_name || "") !== warehouseFilter) return false;
      if (sourceFilter && (q.submitted_by_source || "supplier_user") !== sourceFilter) return false;
      return true;
    });
  }, [allQuotations, dateFrom, dateTo, supplierFilter, warehouseFilter, sourceFilter]);

  function exportCsv() {
    const header = "Date,Reference,Linked PO,Supplier,Warehouse,Source,Status,Total\n";
    const body = filteredRows
      .map((q) => {
        const dt = parseServerDate(q.created_at);
        return [
          dt ? todayDateIST(dt) : todayDateIST(),
          q.quote_number,
          q.po_number || "",
          `"${(q.supplier_name || "").replace(/"/g, '""')}"`,
          `"${(q.store_name || "").replace(/"/g, '""')}"`,
          q.submitted_by_source || "supplier",
          q.status,
          ((q.total_paise || 0) / 100).toFixed(2),
        ].join(",");
      })
      .join("\n");
    const blob = new Blob([header + body], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `quotations-${todayDateIST()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const s = data?.summary;

  return (
    <div className="space-y-5 pb-12" onClick={() => openMenuId && setOpenMenuId(null)}>
      {/* Header matching Staff page aesthetic */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3.5">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-accent text-accent-ink shadow-sm">
            <FileText size={21} />
          </div>
          <div>
            <h1 className="text-[22px] font-semibold tracking-tight text-ink">All Quotations</h1>
            <p className="mt-0.5 text-[13px] text-muted">
              Review, compare, and accept supplier RFQs and quotations linked to purchase orders.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-[12px] font-medium text-ink shadow-2xs">
                <FileText size={12} className="text-muted" />
                {s?.count ?? 0} {(s?.count ?? 0) === 1 ? "quotation" : "quotations"}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-[12px] font-medium text-ink shadow-2xs">
                <IndianRupee size={12} className="text-muted" />
                {inr(s?.total_paise ?? 0)} total value
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[12px] font-medium text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-300">
                <Send size={12} />
                {s?.sent_count ?? 0} sent / {s?.accepted_count ?? 0} accepted
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-[12px] font-medium text-amber-700 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-300">
                <Clock size={12} />
                {s?.pending_count ?? 0} pending
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted cursor-pointer"
          >
            <FileText size={14} className="text-muted" />
            PDF
          </button>
          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted cursor-pointer"
          >
            <FileSpreadsheet size={14} className="text-muted" />
            EXCEL
          </button>
          {isSupplierUser || data?.is_locked_supplier === true ? (
            <Link
              href="/suppliers/quotations/new"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95"
            >
              <Plus size={15} />
              Create Quotation
            </Link>
          ) : null}
        </div>
      </div>

      {/* Unified Table & Filter Card (matching Staff page) */}
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        <div className="space-y-3 border-b border-line p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full sm:w-80">
              <Search size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search quote reference, PO, or supplier..."
                className="h-10 w-full rounded-xl border border-line bg-surface pl-9 pr-3.5 text-[13px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
              />
            </div>

            <div className="flex items-center gap-2">
              {(dateFrom || dateTo || supplierFilter || warehouseFilter || statusFilter || sourceFilter || search) ? (
                <button
                  type="button"
                  onClick={() => {
                    setDateFrom("");
                    setDateTo("");
                    setSupplierFilter("");
                    setWarehouseFilter("");
                    setStatusFilter("");
                    setSourceFilter("");
                    setSearch("");
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[12.5px] font-medium text-muted transition hover:bg-surface-muted hover:text-ink cursor-pointer"
                >
                  <X size={13} />
                  Reset filters
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => void load()}
                className="inline-flex size-9 items-center justify-center rounded-xl border border-line bg-surface text-muted transition hover:bg-surface-muted hover:text-ink cursor-pointer"
                title="Refresh"
              >
                <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
              </button>
            </div>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
            <div className="block text-[11px] font-medium text-muted">
              Date Range
              <DateRangePicker
                from={dateFrom}
                to={dateTo}
                onChange={({ from, to }) => {
                  setDateFrom(from);
                  setDateTo(to);
                }}
                placeholder="Select date range"
                className="mt-1"
              />
            </div>
            <label className="block text-[11px] font-medium text-muted">
              Supplier
              <select
                value={supplierFilter}
                onChange={(e) => setSupplierFilter(e.target.value)}
                className="mt-1 h-9 w-full rounded-xl border border-line bg-surface px-2.5 text-[12.5px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
              >
                <option value="">Choose Supplier</option>
                {supplierOptions.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-[11px] font-medium text-muted">
              Warehouse
              <select
                value={warehouseFilter}
                onChange={(e) => setWarehouseFilter(e.target.value)}
                className="mt-1 h-9 w-full rounded-xl border border-line bg-surface px-2.5 text-[12.5px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
              >
                <option value="">Choose Warehouse</option>
                {warehouseOptions.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-[11px] font-medium text-muted">
              Status
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="mt-1 h-9 w-full rounded-xl border border-line bg-surface px-2.5 text-[12.5px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
              >
                <option value="">Choose Status</option>
                <option value="sent">Sent</option>
                <option value="pending">Pending</option>
                <option value="accepted">Accepted</option>
                <option value="rejected">Rejected</option>
              </select>
            </label>
            <label className="block text-[11px] font-medium text-muted">
              Source
              <select
                value={sourceFilter}
                onChange={(e) => setSourceFilter(e.target.value)}
                className="mt-1 h-9 w-full rounded-xl border border-line bg-surface px-2.5 text-[12.5px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
              >
                <option value="">Choose Source</option>
                <option value="supplier_user">Supplier Login</option>
                <option value="retailer_console">Retailer Console</option>
              </select>
            </label>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-line bg-surface-muted/40 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <th className="px-4 py-3 w-14">Action</th>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Reference</th>
                <th className="px-4 py-3">Supplier</th>
                <th className="px-4 py-3">Warehouse</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line text-[13px]">
              {!filteredRows.length ? (
                <tr>
                  <td colSpan={7} className="px-5 py-12 text-center text-muted">
                    {loading ? "Loading quotations..." : "No quotations found."}
                  </td>
                </tr>
              ) : (
                filteredRows.map((q) => (
                  <tr key={q.id} className="transition-colors hover:bg-surface-muted/35">
                    <td className="relative px-4 py-3.5">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (openMenuId === q.id) {
                            setOpenMenuId(null);
                          } else {
                            const rect = e.currentTarget.getBoundingClientRect();
                            const top = rect.bottom + 6 + 320 > window.innerHeight ? Math.max(12, rect.top - 320) : rect.bottom + 6;
                            setMenuPos({ top, left: Math.max(12, rect.left) });
                            setOpenMenuId(q.id);
                          }
                        }}
                        className="inline-flex size-8 items-center justify-center rounded-lg border border-line bg-surface text-muted transition hover:bg-surface-muted hover:text-ink cursor-pointer"
                      >
                        <MoreVertical className="h-4 w-4" />
                      </button>

                      {/* Action Dropdown */}
                      {openMenuId === q.id ? (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          style={{ top: menuPos.top, left: menuPos.left }}
                          className="fixed z-50 w-56 rounded-2xl border border-line bg-surface p-1.5 shadow-xl"
                        >
                          <Link
                            href={`/suppliers/quotations/${q.id}`}
                            onClick={() => setOpenMenuId(null)}
                            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[12.5px] font-medium text-ink hover:bg-surface-muted"
                          >
                            <Eye className="h-4 w-4 text-muted" />
                            Detail Quotation
                          </Link>
                          {q.purchase_order_id ? (
                            <Link
                              href={`/purchases/${q.purchase_order_id}`}
                              onClick={() => setOpenMenuId(null)}
                              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[12.5px] font-medium text-ink hover:bg-surface-muted"
                            >
                              <ShoppingBag className="h-4 w-4 text-accent" />
                              View Purchase Order ({q.po_number})
                            </Link>
                          ) : null}
                          {!data?.is_locked_supplier &&
                          q.status !== "accepted" &&
                          q.status !== "selected" &&
                          q.status !== "rejected" ? (
                            <>
                              <button
                                type="button"
                                disabled={busyId === q.id}
                                onClick={() => void decideQuotation(q.id, "accept")}
                                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[12.5px] font-medium text-ok hover:bg-ok-soft cursor-pointer"
                              >
                                <CheckCircle2 className="h-4 w-4" />
                                Accept Quotation
                              </button>
                              <button
                                type="button"
                                disabled={busyId === q.id}
                                onClick={() => void decideQuotation(q.id, "reject")}
                                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[12.5px] font-medium text-danger hover:bg-danger-soft cursor-pointer"
                              >
                                <XCircle className="h-4 w-4" />
                                Reject Quotation
                              </button>
                            </>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenuId(null);
                              window.open(`/api/v1/supplier-workspace/quotations/${q.id}/pdf`, "_blank", "noopener,noreferrer");
                            }}
                            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[12.5px] font-medium text-ink hover:bg-surface-muted cursor-pointer"
                          >
                            <Download className="h-4 w-4 text-muted" />
                            Download Quotation PDF
                          </button>
                        </div>
                      ) : null}
                    </td>
                    <td className="px-4 py-3.5 text-muted whitespace-nowrap">
                      {new Date(q.created_at).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" })}
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <Link
                          href={`/suppliers/quotations/${q.id}`}
                          className="font-semibold text-accent hover:underline"
                        >
                          {q.quote_number}
                        </Link>
                        {q.po_number ? (
                          <span className="rounded-md bg-accent/10 px-2 py-0.5 text-[11px] font-semibold text-accent">
                            {q.po_number}
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="px-4 py-3.5 font-medium text-ink">{q.supplier_name || "—"}</td>
                    <td className="px-4 py-3.5 text-ink">{q.store_name || "Default Warehouse"}</td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <span
                        className={`inline-flex rounded-md border px-2.5 py-0.5 text-[11.5px] font-semibold capitalize ${quoteStatusPill(q.status)}`}
                      >
                        {q.status}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-right font-semibold text-ink whitespace-nowrap">
                      {inr(q.total_paise)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
