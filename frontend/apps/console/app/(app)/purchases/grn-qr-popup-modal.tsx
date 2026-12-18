"use client";

import { CheckCircle2, PackageCheck, Printer, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export interface GrnQrPayload {
  purchase_order: {
    id: string;
    number: string;
    status?: string;
    lifecycle_stage?: string;
    total_paise?: number;
    supplier_delivery_date?: string | null;
  };
  supplier?: { name?: string; phone?: string } | null;
  store?: { name?: string } | null;
  lines: {
    id: string;
    store_item_id: string;
    product_name: string;
    sku?: string;
    qty: number;
    received_qty?: number;
    remaining_qty?: number;
    cost_paise: number;
    subtotal_paise: number;
  }[];
  grn_pdf_url: string;
}

const inr = (paise: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format((paise || 0) / 100);

function xsrf(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((r) => r.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

export function GrnQrPopupModal({
  payload,
  onClose,
  onAccepted,
}: {
  payload: GrnQrPayload | null;
  onClose: () => void;
  onAccepted: () => void;
}) {
  const [qtys, setQtys] = useState<Record<string, number>>({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clientUuidRef = useRef<string>(
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`,
  );

  const poId = payload?.purchase_order?.id ?? "";
  useEffect(() => {
    if (!poId) return;
    clientUuidRef.current =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    setQtys({});
    setError(null);
  }, [poId]);

  if (!payload) return null;

  const po = payload.purchase_order;
  const isGrnClosed =
    po.lifecycle_stage === "payment_clearance" ||
    ["fully_received", "received", "closed", "cancelled"].includes(String(po.status ?? "").toLowerCase());

  const defaultLineQty = (l: GrnQrPayload["lines"][number]) =>
    l.remaining_qty != null
      ? Math.max(0, Number(l.remaining_qty))
      : Math.max(0, Number(l.qty) - Number(l.received_qty ?? 0));

  async function acceptGrn() {
    if (isGrnClosed || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/purchases/${po.id}/goods-receipts`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": xsrf(),
        },
        body: JSON.stringify({
          client_uuid: clientUuidRef.current,
          lines: payload!.lines.map((l) => ({
            store_item_id: l.store_item_id,
            line_id: l.id,
            received_qty: qtys[l.id] ?? defaultLineQty(l),
          })),
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError(body?.error?.message ?? body?.message ?? "Could not post GRN.");
        return;
      }
      onAccepted();
      onClose();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
      <div className="w-full max-w-2xl rounded-2xl border border-line bg-white p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-line pb-4">
          <div className="flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-xl bg-emerald-50 text-emerald-600">
              <PackageCheck size={20} />
            </span>
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Goods Received Note (GRN) — {po.number}
              </h3>
              <p className="text-xs text-slate-500">
                Supplier: <strong>{payload.supplier?.name ?? "Supplier"}</strong> &bull; Location:{" "}
                <strong>{payload.store?.name ?? "Store"}</strong>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close GRN dialog"
            title="Close GRN dialog"
            className="cursor-pointer rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X size={16} />
          </button>
        </div>

        {error && (
          <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-medium text-rose-700">
            {error}
          </div>
        )}

        <div className="mt-4 max-h-72 overflow-y-auto rounded-xl border border-line">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-line bg-slate-50 text-[11px] font-semibold uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2.5">Product</th>
                <th className="px-3 py-2.5 text-right">Ordered</th>
                <th className="w-28 px-3 py-2.5 text-right">Received Qty</th>
                <th className="px-3 py-2.5 text-right">Unit Cost</th>
                <th className="px-3 py-2.5 text-right">Subtotal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {payload.lines.map((l) => (
                <tr key={l.id}>
                  <td className="px-3 py-2.5 font-medium text-slate-900">
                    {l.product_name}
                    {l.sku ? <div className="text-[11px] text-slate-400">{l.sku}</div> : null}
                  </td>
                  <td className="px-3 py-2.5 text-right text-slate-600">{l.qty}</td>
                  <td className="px-3 py-2.5 text-right">
                    <input
                      type="number"
                      min={0}
                      max={defaultLineQty(l)}
                      step="1"
                      disabled={isGrnClosed}
                      value={qtys[l.id] ?? defaultLineQty(l)}
                      onChange={(e) => setQtys((prev) => ({ ...prev, [l.id]: Math.max(0, Number(e.target.value) || 0) }))}
                      className="h-8 w-20 rounded-lg border border-slate-200 px-2 text-right text-xs disabled:opacity-50"
                    />
                  </td>
                  <td className="px-3 py-2.5 text-right text-slate-600">{inr(l.cost_paise)}</td>
                  <td className="px-3 py-2.5 text-right font-semibold text-slate-900">{inr(l.subtotal_paise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <a
            href={payload.grn_pdf_url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-line bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-50"
          >
            <Printer size={14} />
            Print / Download GRN PDF
          </a>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-10 rounded-xl border border-line bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Close
            </button>
            <button
              type="button"
              disabled={submitting || isGrnClosed}
              onClick={() => void acceptGrn()}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-emerald-600 px-5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              <CheckCircle2 size={14} />
              {isGrnClosed
                ? "GRN Already Accepted"
                : submitting
                  ? "Posting GRN..."
                  : "Accept GRN & Move to Payment Clearance"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
