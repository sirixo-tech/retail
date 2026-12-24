"use client";

import { StatusBadge, StatusStrip } from "@selfx/ui";
import {
  ArrowLeft,
  Building2,
  CheckCircle2,
  Download,
  History,
  Printer,
  ShoppingBag,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

type QuotationDetail = {
  id: string;
  quote_number: string;
  purchase_order_id?: string | null;
  po_number?: string | null;
  supplier_name?: string | null;
  store_name?: string | null;
  status: string;
  tax_bps?: number;
  tax_paise?: number;
  discount_paise?: number;
  shipping_paise?: number;
  total_paise: number;
  expected_delivery_date?: string | null;
  notes?: string | null;
  created_at: string;
  lines?: Array<{
    id: string;
    item_name: string;
    qty: number;
    unit_cost_paise: number;
    tax_paise: number;
    discount_paise: number;
    line_total_paise: number;
  }>;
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

export default function DetailQuotationPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id ?? "";

  const [quote, setQuote] = useState<QuotationDetail | null>(null);
  const [isLockedSupplier, setIsLockedSupplier] = useState(false);
  const [tenantName, setTenantName] = useState("Retail Store");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const [qRes, meRes] = await Promise.all([
        fetch(`/api/v1/supplier-workspace/quotations/${encodeURIComponent(id)}`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        }),
        fetch("/api/v1/auth/staff/me", { credentials: "include", headers: { Accept: "application/json" } }),
      ]);
      if (qRes.ok) {
        const j = await qRes.json();
        setIsLockedSupplier(Boolean(j?.data?.is_locked_supplier));
        setQuote((j?.data?.quotation ?? null) as QuotationDetail | null);
      } else {
        setQuote(null);
      }
      if (meRes.ok) {
        const m = await meRes.json();
        if (m?.data?.tenant_name) setTenantName(m.data.tenant_name);
      }
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function decide(action: "accept" | "reject") {
    if (!quote) return;
    setBusy(true);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(`/api/v1/supplier-workspace/quotations/${quote.id}/${action}`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrf(),
        },
        body: JSON.stringify({}),
      });
      if (res.ok) await load();
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return <div className="mx-auto max-w-5xl p-6 text-sm text-muted">Loading quotation detail...</div>;
  }

  if (!quote) {
    return (
      <div className="mx-auto max-w-5xl space-y-4 p-6">
        <Link href="/suppliers/quotations" className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-muted hover:text-ink">
          <ArrowLeft className="h-4 w-4" /> Back to All Quotations
        </Link>
        <div className="rounded-2xl border border-line bg-surface p-10 text-center text-muted">
          Quotation not found.
        </div>
      </div>
    );
  }

  const lines = quote.lines ?? [];
  const subtotalPaise = lines.reduce((s, l) => s + (l.line_total_paise || 0), 0);

  return (
    <div className="mx-auto max-w-6xl space-y-5 pb-12">
      {/* Header Toolbar (Reference Image 2) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[12px] font-medium text-muted">All Quotations / Detail Quotation</p>
          <h1 className="text-[22px] font-bold tracking-tight text-ink">Detail Quotation</h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/suppliers/quotations"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[12.5px] font-semibold text-ink hover:bg-surface-2"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back
          </Link>
          {quote.purchase_order_id ? (
            <Link
              href={`/purchases/${quote.purchase_order_id}`}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[12.5px] font-semibold text-ink hover:bg-surface-2"
            >
              <ShoppingBag className="h-3.5 w-3.5 text-accent" />
              Linked PO ({quote.po_number})
            </Link>
          ) : null}
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[12.5px] font-semibold text-ink hover:bg-surface-2 cursor-pointer"
          >
            <Printer className="h-3.5 w-3.5" />
            Print
          </button>
          <a
            href={`/api/v1/supplier-workspace/quotations/${encodeURIComponent(quote.id)}/pdf`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[12.5px] font-semibold text-ink hover:bg-surface-2 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            Download PDF
          </a>
          {!isLockedSupplier &&
          quote.status !== "accepted" &&
          quote.status !== "selected" &&
          quote.status !== "rejected" ? (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => void decide("accept")}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-[12.5px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Accept Quotation
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void decide("reject")}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 text-[12.5px] font-semibold text-rose-600 hover:bg-rose-100 disabled:opacity-50 cursor-pointer"
              >
                <XCircle className="h-3.5 w-3.5" />
                Reject
              </button>
            </>
          ) : null}
        </div>
      </div>

      {/* Main Card (Reference Image 2) */}
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        <StatusStrip status={quote.status} />
        <div className="p-6 space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-accent text-[20px] font-bold text-accent-ink shadow-sm">
                {tenantName.slice(0, 1).toUpperCase()}
              </span>
              <div>
                <p className="text-[15px] font-bold text-ink">{tenantName}</p>
                <p className="text-[12px] text-muted">Destination: {quote.store_name || "Default Warehouse"}</p>
              </div>
            </div>

            <div className="space-y-2 text-right">
              <span className="inline-flex rounded-lg bg-accent px-3.5 py-1 text-[13px] font-bold text-accent-ink">
                {quote.quote_number}
              </span>
              <div className="grid grid-cols-[auto_auto] gap-x-4 gap-y-1.5 text-[12.5px] justify-end items-center">
                <span className="text-muted text-left">Date</span>
                <span className="font-medium text-ink">
                  {new Date(quote.created_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
                </span>
                <span className="text-muted text-left">Status</span>
                <span>
                  <StatusBadge status={quote.status} />
                </span>
              </div>
            </div>
          </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded-xl border border-line p-4 space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Supplier</p>
            <p className="text-[15px] font-bold text-ink">{quote.supplier_name || "Supplier"}</p>
            {quote.expected_delivery_date ? (
              <p className="text-[12.5px] text-muted">Expected Delivery: {quote.expected_delivery_date}</p>
            ) : null}
          </div>
          <div className="rounded-xl border border-line p-4 space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Company &amp; Warehouse</p>
            <p className="text-[15px] font-bold text-ink flex items-center gap-1.5">
              <Building2 className="h-4 w-4 text-accent" />
              {tenantName} — {quote.store_name || "Warehouse"}
            </p>
            {quote.po_number ? (
              <p className="text-[12.5px] text-muted flex items-center gap-1">
                <History className="h-3.5 w-3.5" /> Linked PO: {quote.po_number}
              </p>
            ) : null}
          </div>
        </div>

        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="border-b border-line bg-surface-2/60 text-[12px] font-semibold text-ink">
                <th className="px-4 py-3">Product Name</th>
                <th className="px-4 py-3 text-right">Price</th>
                <th className="px-4 py-3 text-right">Quantity</th>
                <th className="px-4 py-3 text-right">Discount</th>
                <th className="px-4 py-3 text-right">Tax</th>
                <th className="px-4 py-3 text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {lines.map((l) => (
                <tr key={l.id} className="hover:bg-surface-2/40">
                  <td className="px-4 py-3 font-semibold text-ink">{l.item_name}</td>
                  <td className="px-4 py-3 text-right text-ink">{inr(l.unit_cost_paise)}</td>
                  <td className="px-4 py-3 text-right text-ink">{l.qty} pc</td>
                  <td className="px-4 py-3 text-right text-muted">{inr(l.discount_paise || 0)}</td>
                  <td className="px-4 py-3 text-right text-muted">{inr(l.tax_paise || 0)}</td>
                  <td className="px-4 py-3 text-right font-semibold text-ink">{inr(l.line_total_paise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-6">
          <div className="max-w-md text-[12.5px] text-muted">
            {quote.notes ? (
              <div className="rounded-xl border border-line bg-surface-2/40 p-3.5">
                <p className="font-semibold text-ink mb-1">Note</p>
                <p>{quote.notes}</p>
              </div>
            ) : null}
          </div>

          <div className="w-full max-w-xs space-y-2 text-[13px]">
            <div className="flex items-center justify-between text-muted">
              <span>Subtotal:</span>
              <span className="font-medium text-ink">{inr(subtotalPaise)}</span>
            </div>
            <div className="flex items-center justify-between text-muted">
              <span>Order Tax:</span>
              <span className="font-medium text-ink">{inr(quote.tax_paise || 0)}</span>
            </div>
            <div className="flex items-center justify-between text-muted">
              <span>Discount:</span>
              <span className="font-medium text-rose-600">- {inr(quote.discount_paise || 0)}</span>
            </div>
            <div className="flex items-center justify-between text-muted">
              <span>Shipping:</span>
              <span className="font-medium text-ink">{inr(quote.shipping_paise || 0)}</span>
            </div>
            <div className="border-t border-line pt-2 flex items-center justify-between text-[15px] font-bold text-ink">
              <span>Total:</span>
              <span>{inr(quote.total_paise)}</span>
            </div>
          </div>
        </div>
        </div>
      </div>
    </div>
  );
}
