"use client";

import { todayDateIST } from "@selfx/types";
import { DatePicker, notify } from "@selfx/ui";

import {
  FileText,
  Package,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState, type FormEvent } from "react";

type PoOption = {
  id: string;
  number: string;
  status?: string;
  workflow_stage?: string;
  supplier_id: string;
  supplier_name?: string;
  store_id: string;
  store_name?: string;
  lines: Array<{
    store_item_id: string;
    item_name?: string;
    sku?: string;
    qty: number;
    cost_paise: number;
    discount_paise?: number;
    tax_bps?: number;
  }>;
};

type QuoteLine = {
  key: string;
  store_item_id?: string | null;
  item_name: string;
  sku?: string;
  unit_price: number; // rupees
  qty: number;
  discount: number; // rupees
  tax_percent: number;
};

const inr = (rupees: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(rupees || 0);

function getCsrf(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((r) => r.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function CreateQuotationInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialPoId = searchParams.get("po_id") ?? "";

  const [orders, setOrders] = useState<PoOption[]>([]);
  const [selectedPoId, setSelectedPoId] = useState(initialPoId);
  const [date, setDate] = useState(() => todayDateIST());
  const [expectedDelivery, setExpectedDelivery] = useState("");
  const [orderTaxPercent, setOrderTaxPercent] = useState(0);
  const [orderDiscount, setOrderDiscount] = useState(0);
  const [shipping, setShipping] = useState(0);
  const [status, setStatus] = useState<"sent" | "pending">("sent");
  const [note, setNote] = useState("");
  const [customItemName, setCustomItemName] = useState("");
  const [lines, setLines] = useState<QuoteLine[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch("/api/v1/supplier-workspace/orders", {
      credentials: "include",
      headers: { Accept: "application/json" },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        const rawList: PoOption[] = json?.data?.orders ?? [];
        const closedStatuses = new Set(["received", "delivered", "cancelled", "voided", "closed", "completed", "grn_verified"]);
        const eligible = rawList.filter((po) => {
          if (initialPoId && po.id === initialPoId) return true;
          const st = String(po.workflow_stage || po.status || "").toLowerCase();
          return !closedStatuses.has(st);
        });
        setOrders(eligible);
        if (initialPoId) {
          const matched = eligible.find((o) => o.id === initialPoId);
          if (matched) populateFromPo(matched);
        }
      })
      .catch(() => {});
  }, [initialPoId]);

  function populateFromPo(po: PoOption) {
    setSelectedPoId(po.id);
    setLines(
      (po.lines || []).map((l, idx) => ({
        key: `${l.store_item_id || idx}-${Date.now()}`,
        store_item_id: l.store_item_id,
        item_name: l.item_name || l.sku || "Product",
        sku: l.sku,
        unit_price: Number(((l.cost_paise || 0) / 100).toFixed(2)),
        qty: Number(l.qty || 1),
        discount: Number(((l.discount_paise || 0) / 100).toFixed(2)),
        tax_percent: Number(((l.tax_bps || 0) / 100).toFixed(2)),
      })),
    );
  }

  function addManualItem() {
    if (!customItemName.trim()) return;
    setLines((prev) => [
      ...prev,
      {
        key: `custom-${Date.now()}`,
        store_item_id: null,
        item_name: customItemName.trim(),
        unit_price: 0,
        qty: 1,
        discount: 0,
        tax_percent: 0,
      },
    ]);
    setCustomItemName("");
  }

  function updateLine(key: string, patch: Partial<QuoteLine>) {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }

  function removeLine(key: string) {
    setLines((prev) => prev.filter((l) => l.key !== key));
  }

  const selectedPo = useMemo(() => orders.find((o) => o.id === selectedPoId) ?? null, [orders, selectedPoId]);

  const totals = useMemo(() => {
    const subtotal = lines.reduce((sum, l) => {
      const gross = Math.max(0, l.qty * l.unit_price - l.discount);
      const tax = gross * (l.tax_percent / 100);
      return sum + gross + tax;
    }, 0);
    const orderTaxAmount = subtotal * (orderTaxPercent / 100);
    const grandTotal = Math.max(0, subtotal + orderTaxAmount - orderDiscount + shipping);
    return { subtotal, orderTaxAmount, grandTotal };
  }, [lines, orderTaxPercent, orderDiscount, shipping]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!lines.length) {
      notify.error("Add at least one product line to submit a quotation.");
      return;
    }
    setSaving(true);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const payload = {
        purchase_order_id: selectedPo?.id || null,
        supplier_id: selectedPo?.supplier_id || null,
        date,
        expected_delivery_date: expectedDelivery || null,
        order_tax_rate: orderTaxPercent,
        discount_paise: Math.round(orderDiscount * 100),
        shipping_paise: Math.round(shipping * 100),
        status,
        notes: note.trim() || null,
        lines: lines.map((l) => ({
          store_item_id: l.store_item_id || null,
          item_name: l.item_name,
          qty: l.qty,
          unit_cost_paise: Math.round(l.unit_price * 100),
          discount_paise: Math.round(l.discount * 100),
          tax_bps: Math.round(l.tax_percent * 100),
        })),
      };

      const res = await fetch("/api/v1/supplier-workspace/quotations", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrf(),
        },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        notify.error(json?.error?.message || json?.message || "Failed to create quotation.");
        setSaving(false);
        return;
      }
      notify.success("Quotation submitted.");
      router.push("/suppliers/quotations");
      router.refresh();
    } catch {
      notify.error("Network error while creating quotation.");
      setSaving(false);
    }
  }

  const inputCls =
    "mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-purple-500";

  return (
    <form onSubmit={onSubmit} className="space-y-5 pb-12">
      <div>
        <p className="text-[12px] font-medium text-muted">Suppliers / Quotations / Create Quotation</p>
        <h1 className="text-[22px] font-bold tracking-tight text-ink">Create Quotation</h1>
      </div>

      {/* Top Row Card (Reference Image 5) */}
      <div className="grid gap-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs sm:grid-cols-3">
        <div className="block text-[12px] font-semibold text-ink">
          <span className="text-rose-500">*</span> Date
          <div className="mt-1">
            <DatePicker value={date} onChange={(v) => setDate(v)} placeholder="Select Date" />
          </div>
        </div>

        <label className="block text-[12px] font-semibold text-ink">
          <span className="text-rose-500">*</span> Purchase Order (PO)
          <select
            required
            value={selectedPoId}
            onChange={(e) => {
              const po = orders.find((o) => o.id === e.target.value);
              if (po) populateFromPo(po);
              else setSelectedPoId("");
            }}
            className={inputCls}
          >
            <option value="">Choose Purchase Order</option>
            {orders.map((o) => (
              <option key={o.id} value={o.id}>
                {o.number} — {o.store_name || "Warehouse"} ({o.supplier_name || "Supplier"})
              </option>
            ))}
          </select>
        </label>

        <div className="block text-[12px] font-semibold text-ink">
          Expected Delivery Date
          <div className="mt-1">
            <DatePicker
              value={expectedDelivery}
              onChange={(v) => setExpectedDelivery(v)}
              placeholder="Select Expected Delivery"
            />
          </div>
        </div>
      </div>

      {/* Product Search & Table Card */}
      <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              value={customItemName}
              onChange={(e) => setCustomItemName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addManualItem();
                }
              }}
              placeholder="Add product item by name or select a Purchase Order above to auto-load items..."
              className="h-10 w-full rounded-xl border border-line bg-slate-50/70 pl-9 pr-3 text-[13px] text-ink outline-none focus:border-purple-500 focus:bg-white"
            />
          </div>
          <button
            type="button"
            onClick={addManualItem}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-line bg-surface px-4 text-[12.5px] font-semibold text-ink hover:bg-surface-2 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            Add Line
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="border-b border-line bg-slate-50/70 text-[12px] font-semibold text-ink">
                <th className="px-3 py-2.5">Product Name</th>
                <th className="px-3 py-2.5 w-32">Net Unit Price</th>
                <th className="px-3 py-2.5 w-24">Quantity</th>
                <th className="px-3 py-2.5 w-28">Discount</th>
                <th className="px-3 py-2.5 w-24">Tax %</th>
                <th className="px-3 py-2.5 w-32 text-right">Subtotal</th>
                <th className="px-3 py-2.5 w-16 text-center">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {!lines.length ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-muted">
                    <Package className="mx-auto mb-2 h-8 w-8 text-slate-300" />
                    No data Available — select a Purchase Order above to populate requested items.
                  </td>
                </tr>
              ) : (
                lines.map((l) => {
                  const gross = Math.max(0, l.qty * l.unit_price - l.discount);
                  const sub = gross + gross * (l.tax_percent / 100);
                  return (
                    <tr key={l.key}>
                      <td className="px-3 py-2.5 font-medium text-ink">
                        {l.item_name}
                        {l.sku ? <div className="text-[11px] text-muted">{l.sku}</div> : null}
                      </td>
                      <td className="px-3 py-2.5">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={l.unit_price}
                          onChange={(e) => updateLine(l.key, { unit_price: Number(e.target.value) || 0 })}
                          className="h-9 w-full rounded-lg border border-line px-2 text-[13px]"
                        />
                      </td>
                      <td className="px-3 py-2.5">
                        <input
                          type="number"
                          min="1"
                          step="1"
                          value={l.qty}
                          onChange={(e) => updateLine(l.key, { qty: Math.max(1, Number(e.target.value) || 1) })}
                          className="h-9 w-full rounded-lg border border-line px-2 text-[13px]"
                        />
                      </td>
                      <td className="px-3 py-2.5">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={l.discount}
                          onChange={(e) => updateLine(l.key, { discount: Number(e.target.value) || 0 })}
                          className="h-9 w-full rounded-lg border border-line px-2 text-[13px]"
                        />
                      </td>
                      <td className="px-3 py-2.5">
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="0.01"
                          value={l.tax_percent}
                          onChange={(e) => updateLine(l.key, { tax_percent: Number(e.target.value) || 0 })}
                          className="h-9 w-full rounded-lg border border-line px-2 text-[13px]"
                        />
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold text-ink">{inr(sub)}</td>
                      <td className="px-3 py-2.5 text-center">
                        <button
                          type="button"
                          onClick={() => removeLine(l.key)}
                          className="rounded-lg p-1.5 text-rose-500 hover:bg-rose-50 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Bottom Split: Left Form + Right Totals & Submit (Reference Image 5) */}
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs lg:col-span-2">
          <div className="grid gap-4 sm:grid-cols-3">
            <label className="block text-[12px] font-semibold text-ink">
              Order Tax (%)
              <input
                type="number"
                min="0"
                max="100"
                step="0.01"
                value={orderTaxPercent}
                onChange={(e) => setOrderTaxPercent(Number(e.target.value) || 0)}
                className={inputCls}
              />
            </label>
            <label className="block text-[12px] font-semibold text-ink">
              Discount (₹)
              <input
                type="number"
                min="0"
                step="0.01"
                value={orderDiscount}
                onChange={(e) => setOrderDiscount(Number(e.target.value) || 0)}
                className={inputCls}
              />
            </label>
            <label className="block text-[12px] font-semibold text-ink">
              Shipping (₹)
              <input
                type="number"
                min="0"
                step="0.01"
                value={shipping}
                onChange={(e) => setShipping(Number(e.target.value) || 0)}
                className={inputCls}
              />
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-[12px] font-semibold text-ink">
              Status
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as "sent" | "pending")}
                className={inputCls}
              >
                <option value="sent">Sent to Retailer</option>
                <option value="pending">Pending / Draft</option>
              </select>
            </label>
          </div>

          <label className="block text-[12px] font-semibold text-ink">
            Note
            <textarea
              rows={3}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="A few words about validity, delivery terms, or pricing..."
              className="mt-1 w-full rounded-xl border border-line bg-surface p-3 text-[13px] text-ink outline-none focus:border-purple-500"
            />
          </label>
        </div>

        <div className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div className="space-y-3 text-[13px]">
            <div className="flex items-center justify-between text-muted">
              <span>Subtotal</span>
              <span className="font-medium text-ink">{inr(totals.subtotal)}</span>
            </div>
            <div className="flex items-center justify-between text-muted">
              <span>Order Tax</span>
              <span className="font-medium text-ink">
                {inr(totals.orderTaxAmount)} ({orderTaxPercent}%)
              </span>
            </div>
            <div className="flex items-center justify-between text-muted">
              <span>Discount</span>
              <span className="font-medium text-rose-600">- {inr(orderDiscount)}</span>
            </div>
            <div className="flex items-center justify-between text-muted">
              <span>Shipping</span>
              <span className="font-medium text-ink">{inr(shipping)}</span>
            </div>
            <div className="border-t border-line pt-3 flex items-center justify-between text-[15px] font-bold text-ink">
              <span>Total</span>
              <span>{inr(totals.grandTotal)}</span>
            </div>
          </div>

          <div className="mt-6 space-y-2">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-purple-600 text-[13.5px] font-semibold text-white hover:bg-purple-700 disabled:opacity-50 cursor-pointer"
            >
              <FileText className="h-4 w-4" />
              {saving ? "Submitting..." : "Submit Quotation"}
            </button>
            <Link
              href="/suppliers/quotations"
              className="inline-flex h-10 w-full items-center justify-center rounded-xl border border-line bg-surface text-[13px] font-semibold text-ink hover:bg-surface-2"
            >
              Cancel
            </Link>
          </div>
        </div>
      </div>
    </form>
  );
}

export default function CreateSupplierQuotationPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-muted">Loading quotation composer...</div>}>
      <CreateQuotationInner />
    </Suspense>
  );
}
