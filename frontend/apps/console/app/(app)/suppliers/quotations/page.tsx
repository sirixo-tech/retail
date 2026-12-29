"use client";

import { parseServerDate, todayDateIST } from "@selfx/types";
import { DateRangePicker, notify } from "@selfx/ui";
import {
  ArrowRight,
  Award,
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
  Scale,
  Search,
  Send,
  ShoppingBag,
  Users,
  X,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRealtimeTopic } from "@/app/lib/use-realtime-sse";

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
  rfq_id?: string | null;
  purchase_order_id?: string | null;
  converted_purchase_order_id?: string | null;
  po_number?: string | null;
  supplier_id?: string;
  supplier_name?: string | null;
  po_store_id?: string | null;
  store_name?: string | null;
  status: string;
  total_paise: number;
  lead_time_days?: number | null;
  valid_until?: string | null;
  expected_delivery_date?: string | null;
  submitted_by_source?: string | null;
  created_at: string;
  lines?: QuotationLine[];
};

type RfqSupplierRow = {
  id: string;
  rfq_id: string;
  supplier_id: string;
  supplier_name?: string | null;
  status: string;
  sent_at?: string | null;
};

type RfqRow = {
  id: string;
  rfq_number: string;
  title?: string | null;
  status: string;
  store_id?: string | null;
  store_name?: string | null;
  expected_delivery_date?: string | null;
  response_deadline?: string | null;
  notes?: string | null;
  created_at: string;
  lines?: Array<{
    store_item_id?: string | null;
    item_name?: string | null;
    qty?: number;
    estimated_unit_cost_paise?: number;
  }>;
  suppliers?: RfqSupplierRow[];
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
  const router = useRouter();
  const [data, setData] = useState<QuotationsPayload | null>(null);
  const [rfqs, setRfqs] = useState<RfqRow[]>([]);
  const [defaultStoreId, setDefaultStoreId] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [isSupplierUser, setIsSupplierUser] = useState(false);
  const [roleLoaded, setRoleLoaded] = useState(false);
  const [activeView, setActiveView] = useState<"quotations" | "rfqs">("quotations");
  const [focusedRfqId, setFocusedRfqId] = useState<string>("");
  const [convertingId, setConvertingId] = useState<string | null>(null);
  const [sendingRfqId, setSendingRfqId] = useState<string | null>(null);

  // Hydrate ?tab=rfqs&rfq_id=... deep links
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("tab") === "rfqs") setActiveView("rfqs");
    if (params.get("rfq_id")) setFocusedRfqId(params.get("rfq_id") || "");
  }, []);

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
        setRoleLoaded(true);
      })
      .catch(() => {
        if (active) {
          setIsSupplierUser(false);
          setRoleLoaded(true);
        }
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

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const qs = new URLSearchParams();
        if (statusFilter) qs.set("status", statusFilter);
        if (search.trim()) qs.set("search", search.trim());
        if (typeof window !== "undefined") {
          const poParam = new URLSearchParams(window.location.search).get("po_id");
          if (poParam) qs.set("po_id", poParam);
        }
        const [res, rfqRes, locRes] = await Promise.all([
          fetch(`/api/v1/supplier-workspace/quotations?${qs.toString()}`, {
            credentials: "include",
            headers: { Accept: "application/json" },
          }),
          !isSupplierUser
            ? fetch("/api/v1/procurement/rfqs", {
                credentials: "include",
                headers: { Accept: "application/json" },
              }).catch(() => null)
            : Promise.resolve(null),
          !isSupplierUser && !defaultStoreId
            ? fetch("/api/v1/procurement/delivery-locations", {
                credentials: "include",
                headers: { Accept: "application/json" },
              }).catch(() => null)
            : Promise.resolve(null),
        ]);
        if (res.ok) {
          const json = await res.json();
          setData(json?.data ?? null);
        } else if (!silent) {
          const err = await res.json().catch(() => null);
          notify.error(err?.error?.message || "Could not load quotations.");
        }
        if (rfqRes && rfqRes.ok) {
          const rj = await rfqRes.json().catch(() => null);
          const list: RfqRow[] = Array.isArray(rj?.data)
            ? rj.data
            : Array.isArray(rj?.data?.rfqs)
              ? rj.data.rfqs
              : [];
          setRfqs(list);
        }
        if (locRes && locRes.ok) {
          const lj = await locRes.json().catch(() => null);
          const locs = Array.isArray(lj?.data?.locations)
            ? lj.data.locations
            : Array.isArray(lj?.data)
              ? lj.data
              : [];
          if (locs[0]?.id) setDefaultStoreId(String(locs[0].id));
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [statusFilter, search, isSupplierUser, defaultStoreId],
  );

  useEffect(() => {
    if (!roleLoaded) return;
    void load(false);
  }, [load, roleLoaded]);

  useRealtimeTopic(
    ["po.updated", "quotation.updated", "damage.updated"],
    () => {
      void load(true);
    },
    { debounceMs: 250 },
  );

  async function convertQuoteToPo(q: QuotationRow, storeIdOverride?: string | null) {
    setOpenMenuId(null);
    setConvertingId(q.id);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const bodyPayload: Record<string, unknown> = {};
      const resolvedStoreId = storeIdOverride || q.po_store_id || defaultStoreId || null;
      if (resolvedStoreId) bodyPayload.store_id = resolvedStoreId;

      const res = await fetch(`/api/v1/procurement/quotations/${encodeURIComponent(q.id)}/convert-to-po`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrf(),
        },
        body: JSON.stringify(bodyPayload),
      });
      const body = await res.json().catch(() => null);
      if (res.ok) {
        const createdPo = body?.data;
        const poNum = createdPo?.number ? ` (${createdPo.number})` : "";
        notify.success(`Quotation ${q.quote_number} converted to Purchase Order${poNum}.`);
        await load(true);
        if (createdPo?.id) {
          router.push(`/purchases/${createdPo.id}`);
        }
      } else {
        notify.error(body?.error?.message || body?.message || "Could not convert quotation to PO.");
      }
    } catch {
      notify.error("Network error while converting quotation to PO.");
    } finally {
      setConvertingId(null);
    }
  }

  async function sendRfqReminder(rfq: RfqRow) {
    setSendingRfqId(rfq.id);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(`/api/v1/procurement/rfqs/${encodeURIComponent(rfq.id)}/send`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrf(),
        },
        body: JSON.stringify({}),
      });
      const body = await res.json().catch(() => null);
      if (res.ok) {
        notify.success(`RFQ ${rfq.rfq_number} notification sent to invited suppliers.`);
        await load(true);
      } else {
        notify.error(body?.error?.message || body?.message || "Could not send RFQ notification.");
      }
    } finally {
      setSendingRfqId(null);
    }
  }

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
  const isRetailerView = !isSupplierUser && data?.is_locked_supplier !== true;

  const visibleRfqs = useMemo(() => {
    if (!focusedRfqId) return rfqs;
    const matched = rfqs.filter((r) => r.id === focusedRfqId);
    return matched.length > 0 ? matched : rfqs;
  }, [rfqs, focusedRfqId]);

  const quotesByRfqId = useMemo(() => {
    const map = new Map<string, QuotationRow[]>();
    for (const q of allQuotations) {
      if (!q.rfq_id) continue;
      const list = map.get(q.rfq_id) ?? [];
      list.push(q);
      map.set(q.rfq_id, list);
    }
    for (const [key, list] of map.entries()) {
      map.set(
        key,
        [...list].sort((a, b) => (a.total_paise || 0) - (b.total_paise || 0)),
      );
    }
    return map;
  }, [allQuotations]);

  function canConvertQuoteToPo(q: QuotationRow): boolean {
    if (!isRetailerView) return false;
    if (q.purchase_order_id || q.converted_purchase_order_id) return false;
    const st = (q.status || "").toLowerCase();
    return st === "sent" || st === "submitted" || st === "received" || st === "pending" || st === "accepted";
  }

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
          ) : (
            <Link
              href="/purchases/create?mode=rfq"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95"
            >
              <Plus size={15} />
              New Multi-Supplier RFQ
            </Link>
          )}
        </div>
      </div>

      {/* Retailer View Switcher: All Quotations | Open RFQs & Quote Comparison */}
      {isRetailerView ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-2 shadow-2xs">
          <div role="tablist" aria-label="Quotation views" className="inline-flex items-center gap-1">
            <button
              type="button"
              role="tab"
              aria-selected={activeView === "quotations"}
              onClick={() => setActiveView("quotations")}
              className={`inline-flex h-9 cursor-pointer items-center gap-2 rounded-xl px-3.5 text-[13px] font-semibold transition ${
                activeView === "quotations"
                  ? "bg-accent text-accent-ink shadow-2xs"
                  : "text-muted hover:bg-surface-muted hover:text-ink"
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              <span>All Quotations</span>
              <span
                className={`rounded-md px-1.5 py-0.5 text-[11px] tabular-nums ${
                  activeView === "quotations" ? "bg-white/20 text-accent-ink" : "bg-surface-muted text-muted"
                }`}
              >
                {allQuotations.length}
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeView === "rfqs"}
              onClick={() => setActiveView("rfqs")}
              className={`inline-flex h-9 cursor-pointer items-center gap-2 rounded-xl px-3.5 text-[13px] font-semibold transition ${
                activeView === "rfqs"
                  ? "bg-accent text-accent-ink shadow-2xs"
                  : "text-muted hover:bg-surface-muted hover:text-ink"
              }`}
            >
              <Scale className="h-3.5 w-3.5" />
              <span>Open RFQs &amp; Quote Comparison</span>
              <span
                className={`rounded-md px-1.5 py-0.5 text-[11px] tabular-nums ${
                  activeView === "rfqs" ? "bg-white/20 text-accent-ink" : "bg-surface-muted text-muted"
                }`}
              >
                {rfqs.length}
              </span>
            </button>
          </div>
          {focusedRfqId && activeView === "rfqs" ? (
            <button
              type="button"
              onClick={() => setFocusedRfqId("")}
              className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-line bg-bg px-2.5 text-[12px] font-semibold text-muted hover:text-ink"
            >
              <X className="h-3.5 w-3.5" />
              Show All RFQs ({rfqs.length})
            </button>
          ) : null}
        </div>
      ) : null}

      {isRetailerView && activeView === "rfqs" ? (
        <div className="space-y-4">
          {visibleRfqs.length === 0 ? (
            <div className="rounded-2xl border border-line bg-surface p-12 text-center shadow-2xs">
              <Users className="mx-auto mb-3 h-9 w-9 text-muted/60" />
              <h2 className="text-[15px] font-semibold text-ink">No multi-supplier RFQs yet</h2>
              <p className="mt-1 text-[13px] text-muted">
                Invite 2 or more suppliers to quote the same basket of items and convert the best quote to a PO in one click.
              </p>
              <Link
                href="/purchases/create?mode=rfq"
                className="mt-4 inline-flex h-10 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink hover:opacity-95"
              >
                <Plus className="h-4 w-4" />
                Create Multi-Supplier RFQ
              </Link>
            </div>
          ) : (
            visibleRfqs.map((rfq) => {
              const invited = rfq.suppliers ?? [];
              const rfqQuotes = quotesByRfqId.get(rfq.id) ?? [];
              const lowestPaise = rfqQuotes.length > 0 ? Math.min(...rfqQuotes.map((q) => q.total_paise || 0)) : null;
              const isAwarded = (rfq.status || "").toLowerCase() === "awarded";

              return (
                <div
                  key={rfq.id}
                  className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line bg-surface-muted/40 px-5 py-4">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-lg bg-accent-soft px-2.5 py-0.5 text-[12px] font-bold text-accent">
                          {rfq.rfq_number}
                        </span>
                        <h2 className="text-[15px] font-bold text-ink">
                          {rfq.title || `Request for Quotation ${rfq.rfq_number}`}
                        </h2>
                        <span
                          className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-semibold capitalize ${quoteStatusPill(
                            isAwarded ? "accepted" : rfq.status,
                          )}`}
                        >
                          {rfq.status}
                        </span>
                      </div>
                      <p className="text-[12px] text-muted">
                        Delivery to <strong className="text-ink">{rfq.store_name || "Warehouse"}</strong>
                        {" · "}
                        {rfq.lines?.length ?? 0} item{(rfq.lines?.length ?? 0) === 1 ? "" : "s"}
                        {rfq.expected_delivery_date ? ` · Required by ${rfq.expected_delivery_date.slice(0, 10)}` : ""}
                        {rfq.response_deadline ? ` · Deadline ${rfq.response_deadline.slice(0, 10)}` : ""}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {!isAwarded ? (
                        <button
                          type="button"
                          disabled={sendingRfqId === rfq.id}
                          onClick={() => void sendRfqReminder(rfq)}
                          className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 text-[12px] font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300"
                        >
                          <Send className="h-3.5 w-3.5" />
                          {sendingRfqId === rfq.id ? "Sending..." : "Send / Remind Suppliers"}
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {/* Invited Suppliers Chips */}
                  <div className="flex flex-wrap items-center gap-2 border-b border-line/70 px-5 py-3 text-[12px]">
                    <span className="font-semibold text-muted">Invited ({invited.length}):</span>
                    {invited.map((sup) => (
                      <span
                        key={sup.id}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg px-2.5 py-1 text-[11.5px] font-medium text-ink"
                      >
                        <span>{sup.supplier_name || "Supplier"}</span>
                        <span className="rounded bg-surface-muted px-1.5 py-0.5 text-[10px] font-semibold capitalize text-muted">
                          {sup.status}
                        </span>
                      </span>
                    ))}
                  </div>

                  {/* Submitted Quotations Side-by-Side Comparison */}
                  <div className="p-5">
                    {rfqQuotes.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-line bg-bg px-4 py-6 text-center text-[12.5px] text-muted">
                        No supplier quotations submitted for {rfq.rfq_number} yet. Quotes appear here automatically as suppliers respond.
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-[13px]">
                          <thead>
                            <tr className="border-b border-line text-[11px] font-semibold uppercase tracking-wider text-muted">
                              <th className="pb-2.5 pr-3">Quote #</th>
                              <th className="pb-2.5 px-3">Supplier</th>
                              <th className="pb-2.5 px-3">Lead Time</th>
                              <th className="pb-2.5 px-3">Valid Until</th>
                              <th className="pb-2.5 px-3">Status</th>
                              <th className="pb-2.5 px-3 text-right">Landed Cost</th>
                              <th className="pb-2.5 pl-3 text-right">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-line">
                            {rfqQuotes.map((q) => {
                              const isLowest = lowestPaise !== null && q.total_paise === lowestPaise;
                              const convertible = canConvertQuoteToPo(q);
                              const poLink = q.converted_purchase_order_id || q.purchase_order_id;
                              return (
                                <tr
                                  key={q.id}
                                  className={
                                    isLowest ? "bg-emerald-50/45 dark:bg-emerald-950/20" : "hover:bg-surface-muted/35"
                                  }
                                >
                                  <td className="py-3 pr-3 whitespace-nowrap">
                                    <Link
                                      href={`/suppliers/quotations/${q.id}`}
                                      className="font-semibold text-accent hover:underline"
                                    >
                                      {q.quote_number}
                                    </Link>
                                    {isLowest ? (
                                      <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white">
                                        <Award className="h-2.5 w-2.5" />
                                        Lowest Landed Cost
                                      </span>
                                    ) : null}
                                  </td>
                                  <td className="py-3 px-3 font-semibold text-ink">{q.supplier_name || "—"}</td>
                                  <td className="py-3 px-3 text-muted">
                                    {q.lead_time_days !== null && q.lead_time_days !== undefined
                                      ? `${q.lead_time_days} days`
                                      : "—"}
                                  </td>
                                  <td className="py-3 px-3 text-muted">
                                    {q.valid_until ? q.valid_until.slice(0, 10) : "—"}
                                  </td>
                                  <td className="py-3 px-3 whitespace-nowrap">
                                    <span
                                      className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-semibold capitalize ${quoteStatusPill(q.status)}`}
                                    >
                                      {q.status}
                                    </span>
                                  </td>
                                  <td className="py-3 px-3 text-right font-bold tabular-nums text-ink whitespace-nowrap">
                                    {inr(q.total_paise)}
                                  </td>
                                  <td className="py-3 pl-3 text-right whitespace-nowrap">
                                    {convertible ? (
                                      <button
                                        type="button"
                                        disabled={convertingId === q.id}
                                        onClick={() => void convertQuoteToPo(q, rfq.store_id)}
                                        className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-accent px-3 text-[12px] font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-50"
                                      >
                                        <ShoppingBag className="h-3.5 w-3.5" />
                                        {convertingId === q.id ? "Converting..." : "Convert to PO"}
                                      </button>
                                    ) : poLink ? (
                                      <Link
                                        href={`/purchases/${poLink}`}
                                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-ok/30 bg-ok-soft px-3 text-[12px] font-semibold text-ok hover:opacity-90"
                                      >
                                        View PO
                                        <ArrowRight className="h-3.5 w-3.5" />
                                      </Link>
                                    ) : (
                                      <Link
                                        href={`/suppliers/quotations/${q.id}`}
                                        className="text-[12px] font-semibold text-accent hover:underline"
                                      >
                                        View
                                      </Link>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : (
        /* Unified Table & Filter Card (matching Staff page) */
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
                          {q.purchase_order_id || q.converted_purchase_order_id ? (
                            <Link
                              href={`/purchases/${q.purchase_order_id || q.converted_purchase_order_id}`}
                              onClick={() => setOpenMenuId(null)}
                              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[12.5px] font-medium text-ink hover:bg-surface-muted"
                            >
                              <ShoppingBag className="h-4 w-4 text-accent" />
                              View Purchase Order {q.po_number ? `(${q.po_number})` : ""}
                            </Link>
                          ) : null}
                          {canConvertQuoteToPo(q) ? (
                            <button
                              type="button"
                              disabled={convertingId === q.id}
                              onClick={() => void convertQuoteToPo(q)}
                              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[12.5px] font-semibold text-accent hover:bg-accent-soft cursor-pointer"
                            >
                              <ShoppingBag className="h-4 w-4" />
                              {convertingId === q.id ? "Converting..." : "Convert to PO"}
                            </button>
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
                      <div className="flex items-center justify-end gap-2">
                        <span>{inr(q.total_paise)}</span>
                        {canConvertQuoteToPo(q) ? (
                          <button
                            type="button"
                            disabled={convertingId === q.id}
                            onClick={() => void convertQuoteToPo(q)}
                            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg bg-accent px-2.5 text-[11.5px] font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-50"
                          >
                            <ShoppingBag className="h-3 w-3" />
                            {convertingId === q.id ? "Converting..." : "Convert to PO"}
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      )}
    </div>
  );
}
