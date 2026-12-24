"use client";

import { formatInr } from "@selfx/types";
import { StatusBadge } from "@selfx/ui";
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  Boxes,
  Clock,
  DollarSign,
  FileText,
  History,
  Package,
  Pencil,
  Printer,
  RotateCcw,
  ShoppingBag,
  Tag,
  Warehouse,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { renderCode128Svg } from "../../../lib/barcode-utils";

type ProductDetailPayload = {
  product: {
    id: string;
    store_id: string;
    sku: string;
    barcode: string;
    barcode_symbology: string;
    name: string;
    image: string | null;
    type: string;
    brand: string | null;
    category: string | null;
    sub_category: string | null;
    unit: string;
    cost_paise: number;
    selling_price_paise: number;
    mrp_paise: number;
    wholesale_price_paise: number;
    min_selling_price_paise: number;
    gst_bps: number;
    hsn_code: string | null;
    tax_mode: string;
    reorder_point: number;
    track_stock: boolean;
    enable_batch_tracking: boolean;
    online_visible: boolean;
    is_returnable?: boolean | null;
    return_window_days?: number | null;
    status: string;
    description: string | null;
    details?: Record<string, unknown> | null;
  };
  total_stock: number;
  warehouse_stock: Array<{
    store_id: string;
    store_item_id: string;
    store_name: string;
    store_code: string;
    location_role: string;
    on_hand: number;
    reserved: number;
    available: number;
    bins: Array<{ bin_code: string; qty: number }>;
  }>;
  suppliers: Array<{
    id: string;
    supplier_id: string;
    supplier_name: string;
    supplier_sku: string | null;
    purchase_price_paise: number | null;
    lead_time_days: number | null;
    moq: number | null;
    is_preferred: boolean;
  }>;
  batches: Array<{
    id: string;
    batch_number: string;
    expiry_date: string | null;
    qty_remaining: number;
    cost_paise: number;
  }>;
  history: Array<{
    id: string;
    store_name: string | null;
    reason: string;
    qty_delta: number;
    unit_cost_paise: number;
    created_at: string;
  }>;
};

/** Scannable ISO/IEC 15417 Code 128B vector barcode (INV-15) */
function BarcodeSvg({ value }: { value: string }) {
  const code = (value || "00000000").trim();
  return (
    <div className="mx-auto flex flex-col items-center justify-center" role="img" aria-label={`Code128 Barcode ${code}`}>
      {renderCode128Svg(code, 240, 56)}
      <span className="mt-1 font-mono text-[11px] font-medium tracking-wider text-current">{code}</span>
    </div>
  );
}

export default function ProductDetailsPage() {
  const params = useParams<{ id: string }>();
  const id = String(params?.id || "");
  const [data, setData] = useState<ProductDetailPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [returnsPolicy, setReturnsPolicy] = useState<{ enabled: boolean; returnWindowDays: number }>({
    enabled: false,
    returnWindowDays: 7,
  });

  useEffect(() => {
    if (!id) return;
    let alive = true;
    fetch(`/api/v1/catalog/own/products/${id}`, {
      credentials: "include",
      headers: { Accept: "application/json" },
    })
      .then((r) => r.json())
      .then((json) => {
        if (!alive) return;
        if (json?.data?.product) {
          setData(json.data);
          const sid = json.data.product.store_id as string | undefined;
          if (sid) {
            void fetch(`/api/v1/stores/${encodeURIComponent(sid)}/receipt`, {
              credentials: "include",
              headers: { Accept: "application/json" },
            })
              .then((res) => (res.ok ? res.json() : null))
              .then((rJson) => {
                if (!alive || !rJson) return;
                const r = rJson?.data?.online_store_settings?.returns;
                const rawWindow = Number(r?.returnWindowDays ?? 7);
                setReturnsPolicy({
                  enabled: r?.enabled === true,
                  returnWindowDays:
                    Number.isFinite(rawWindow) && rawWindow >= 1 ? Math.min(90, Math.round(rawWindow)) : 7,
                });
              })
              .catch(() => {});
          }
        } else {
          setError(json?.error?.message || "Product not found.");
        }
      })
      .catch(() => {
        if (alive) setError("Could not load product details.");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [id]);

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl space-y-5 py-6">
        <div className="h-8 w-56 animate-pulse rounded-xl bg-surface-2" />
        <div className="h-52 animate-pulse rounded-2xl bg-surface-2" />
        <div className="grid gap-5 lg:grid-cols-3">
          <div className="h-64 animate-pulse rounded-2xl bg-surface-2 lg:col-span-2" />
          <div className="h-64 animate-pulse rounded-2xl bg-surface-2" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="mx-auto max-w-3xl rounded-2xl border border-rose-200 bg-rose-50 p-6 text-[13.5px] text-rose-700">
        {error || "Product not found."}
      </div>
    );
  }

  const { product: p, total_stock, warehouse_stock, suppliers, batches, history } = data;
  const gstPct = (p.gst_bps / 100).toFixed(p.gst_bps % 100 === 0 ? 0 : 2);
  const detailsMap = (p.details ?? {}) as Record<string, unknown>;
  const isProductReturnable =
    typeof p.is_returnable === "boolean" ? p.is_returnable : detailsMap.is_returnable !== false;
  const rawCustomWindow =
    p.return_window_days !== undefined
      ? p.return_window_days
      : typeof detailsMap.return_window_days === "number"
        ? detailsMap.return_window_days
        : null;
  const effectiveReturnDays =
    rawCustomWindow != null && Number(rawCustomWindow) > 0
      ? Math.round(Number(rawCustomWindow))
      : returnsPolicy.returnWindowDays;

  return (
    <div className="mx-auto max-w-6xl space-y-5 pb-12">
      {/* Breadcrumb & Top Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-1.5 text-[12px] text-muted">
            <Link href="/products" className="hover:text-ink">Products</Link>
            <span>/</span>
            <span className="font-medium text-ink">Product Details</span>
          </div>
          <h1 className="mt-0.5 text-[22px] font-bold tracking-tight text-ink">Product Details</h1>
        </div>

        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <Link
            href="/products"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[12.5px] font-semibold text-ink hover:bg-surface-2"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back
          </Link>
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3.5 text-[12.5px] font-semibold transition cursor-pointer ${
              showHistory ? "border-accent bg-accent/10 text-accent" : "border-line bg-surface text-ink hover:bg-surface-2"
            }`}
          >
            <History className="h-3.5 w-3.5" /> History ({history.length})
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[12.5px] font-semibold text-ink hover:bg-surface-2 cursor-pointer"
          >
            <Printer className="h-3.5 w-3.5" /> Print
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[12.5px] font-semibold text-ink hover:bg-surface-2 cursor-pointer"
          >
            <FileText className="h-3.5 w-3.5" /> PDF
          </button>
          <Link
            href={`/products?edit=${encodeURIComponent(p.id)}`}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-accent bg-accent/10 px-4 text-[12.5px] font-semibold text-accent hover:bg-accent hover:text-accent-ink transition"
          >
            <Pencil className="h-3.5 w-3.5" /> Edit
          </Link>
        </div>
      </div>

      {/* Hero Product Card */}
      <div className="rounded-2xl border border-line bg-surface p-6 shadow-2xs">
        <div className="flex flex-col gap-6 md:flex-row md:items-center">
          <div className="h-44 w-full shrink-0 overflow-hidden rounded-2xl border border-line bg-surface-2/60 md:w-56 flex items-center justify-center">
            {p.image ? (
              <img src={p.image} alt={p.name} className="h-full w-full object-cover" />
            ) : (
              <div className="flex flex-col items-center gap-2 text-muted">
                <Package className="h-10 w-10 opacity-40" />
                <span className="text-[11.5px]">No image</span>
              </div>
            )}
          </div>

          <div className="flex-1 space-y-4">
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="text-[22px] font-bold tracking-tight text-ink">{p.name}</h2>
                <StatusBadge status={p.status || "active"} />
              </div>
              <div className="mt-0.5 font-mono text-[13px] text-muted">{p.sku}</div>
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <span className="rounded-lg bg-violet-50 px-2.5 py-1 text-[11.5px] font-semibold text-violet-700">
                  {p.type}
                </span>
                {p.category ? (
                  <span className="rounded-lg bg-surface-2 px-2.5 py-1 text-[11.5px] font-medium text-ink">
                    {p.category}
                  </span>
                ) : null}
                {p.brand ? (
                  <span className="rounded-lg bg-surface-2 px-2.5 py-1 text-[11.5px] font-medium text-ink">
                    {p.brand}
                  </span>
                ) : null}
                <span className="rounded-lg bg-surface-2 px-2.5 py-1 text-[11.5px] font-medium text-muted">
                  {p.unit}
                </span>
                {!isProductReturnable ? (
                  <span className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11.5px] font-semibold text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-300">
                    <Ban className="h-3 w-3" />
                    Non-Returnable
                  </span>
                ) : returnsPolicy.enabled ? (
                  <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11.5px] font-semibold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300">
                    <RotateCcw className="h-3 w-3" />
                    Returnable · {effectiveReturnDays} days
                  </span>
                ) : null}
              </div>
            </div>

            {/* 5 KPI Tiles */}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <div className="flex items-center gap-3 rounded-xl border border-line bg-surface p-3">
                <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-emerald-50 text-emerald-600">
                  <DollarSign className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] text-muted">Price</div>
                  <div className="font-mono text-[15px] font-bold text-ink truncate">{formatInr(p.selling_price_paise)}</div>
                </div>
              </div>
              <div className="flex items-center gap-3 rounded-xl border border-line bg-surface p-3">
                <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-blue-50 text-blue-600">
                  <Tag className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] text-muted">Cost</div>
                  <div className="font-mono text-[15px] font-bold text-ink truncate">{formatInr(p.cost_paise)}</div>
                </div>
              </div>
              <div className="flex items-center gap-3 rounded-xl border border-line bg-surface p-3">
                <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-violet-50 text-violet-600">
                  <ShoppingBag className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] text-muted">{p.wholesale_price_paise > 0 ? "Wholesale" : "MRP"}</div>
                  <div className="font-mono text-[15px] font-bold text-ink truncate">
                    {formatInr(p.wholesale_price_paise > 0 ? p.wholesale_price_paise : p.mrp_paise)}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-3 rounded-xl border border-line bg-surface p-3">
                <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-cyan-50 text-cyan-600">
                  <Boxes className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] text-muted">Stock</div>
                  <div className="font-mono text-[15px] font-bold text-ink">{Number(total_stock).toFixed(total_stock % 1 === 0 ? 0 : 2)}</div>
                </div>
              </div>
              <div className="flex items-center gap-3 rounded-xl border border-line bg-surface p-3">
                <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-amber-50 text-amber-600">
                  <AlertTriangle className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] text-muted">Stock Alert</div>
                  <div className="font-mono text-[15px] font-bold text-ink">{p.reorder_point}</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Middle 2-Column Section: Details Table + Barcode Card */}
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs lg:col-span-2">
          <h3 className="mb-4 text-[14.5px] font-semibold text-ink">Details</h3>
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full min-w-[540px] text-left text-[13px]">
              <tbody className="divide-y divide-line">
                <tr>
                  <td className="bg-surface-2/40 px-4 py-2.5 text-muted w-1/4">Code Product</td>
                  <td className="px-4 py-2.5 font-mono font-semibold text-ink w-1/4">{p.sku}</td>
                  <td className="bg-surface-2/40 px-4 py-2.5 text-muted w-1/4">Type</td>
                  <td className="px-4 py-2.5 font-medium text-ink w-1/4">{p.type}</td>
                </tr>
                <tr>
                  <td className="bg-surface-2/40 px-4 py-2.5 text-muted">Brand</td>
                  <td className="px-4 py-2.5 font-medium text-ink">{p.brand || "—"}</td>
                  <td className="bg-surface-2/40 px-4 py-2.5 text-muted">Category</td>
                  <td className="px-4 py-2.5 font-medium text-ink">{p.category || "—"}</td>
                </tr>
                <tr>
                  <td className="bg-surface-2/40 px-4 py-2.5 text-muted">Unit</td>
                  <td className="px-4 py-2.5 font-medium text-ink">{p.unit}</td>
                  <td className="bg-surface-2/40 px-4 py-2.5 text-muted">Cost</td>
                  <td className="px-4 py-2.5 font-mono font-semibold text-ink">{formatInr(p.cost_paise)}</td>
                </tr>
                <tr>
                  <td className="bg-surface-2/40 px-4 py-2.5 text-muted">Price</td>
                  <td className="px-4 py-2.5 font-mono font-semibold text-ink">{formatInr(p.selling_price_paise)}</td>
                  <td className="bg-surface-2/40 px-4 py-2.5 text-muted">MRP / Wholesale</td>
                  <td className="px-4 py-2.5 font-mono font-semibold text-ink">
                    {formatInr(p.mrp_paise)}
                    {p.wholesale_price_paise > 0 ? ` / ${formatInr(p.wholesale_price_paise)}` : ""}
                  </td>
                </tr>
                <tr>
                  <td className="bg-surface-2/40 px-4 py-2.5 text-muted">Min Selling Price</td>
                  <td className="px-4 py-2.5 font-mono text-ink">
                    {p.min_selling_price_paise > 0 ? formatInr(p.min_selling_price_paise) : "—"}
                  </td>
                  <td className="bg-surface-2/40 px-4 py-2.5 text-muted">Tax % / HSN</td>
                  <td className="px-4 py-2.5 font-medium text-ink">
                    {gstPct}% ({p.tax_mode}){p.hsn_code ? ` · HSN ${p.hsn_code}` : ""}
                  </td>
                </tr>
                <tr>
                  <td className="bg-surface-2/40 px-4 py-2.5 text-muted">Stock Alert</td>
                  <td className="px-4 py-2.5 font-mono text-ink">{p.reorder_point}</td>
                  <td className="bg-surface-2/40 px-4 py-2.5 text-muted">Barcode Symbology</td>
                  <td className="px-4 py-2.5 font-mono text-ink">{p.barcode_symbology}</td>
                </tr>
                <tr>
                  <td className="bg-surface-2/40 px-4 py-2.5 text-muted">Return &amp; Refund Policy</td>
                  <td className="px-4 py-2.5 font-medium text-ink" colSpan={3}>
                    {!isProductReturnable ? (
                      <span className="inline-flex items-center gap-1.5 font-semibold text-rose-700 dark:text-rose-300">
                        <Ban className="h-3.5 w-3.5" />
                        Non-Returnable / Non-Refundable{" "}
                        <span className="font-normal text-muted">(exception active)</span>
                      </span>
                    ) : returnsPolicy.enabled ? (
                      <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-300">
                        <RotateCcw className="h-3.5 w-3.5" />
                        Returnable · {effectiveReturnDays} days{" "}
                        <span className="font-normal text-muted">
                          ({rawCustomWindow != null && Number(rawCustomWindow) > 0 ? "custom product window" : "store default"})
                        </span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 font-medium text-muted">
                        <RotateCcw className="h-3.5 w-3.5" />
                        Eligible ({effectiveReturnDays}d{" "}
                        {rawCustomWindow != null && Number(rawCustomWindow) > 0 ? "custom window" : "store default"}
                        {" · "}Online Returns paused)
                      </span>
                    )}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          {p.description ? (
            <p className="mt-3 text-[12.5px] text-muted">{p.description}</p>
          ) : null}
        </div>

        {/* Barcode Card */}
        <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs flex flex-col justify-between">
          <div>
            <h3 className="mb-4 text-[14.5px] font-semibold text-ink">Barcode</h3>
            <div className="rounded-xl border border-line bg-white p-5 text-slate-900">
              <BarcodeSvg value={p.barcode || p.sku} />
            </div>
            <div className="mt-3 flex items-center justify-between">
              <span className="rounded-lg border border-line bg-surface-2 px-2.5 py-1 font-mono text-[11.5px] font-semibold text-muted">
                {p.barcode_symbology}
              </span>
              <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase ${p.online_visible ? "bg-emerald-50 text-emerald-700" : "bg-surface-2 text-muted"}`}>
                {p.online_visible ? "Online Visible" : "POS Only"}
              </span>
            </div>
          </div>

          {suppliers.length > 0 ? (
            <div className="mt-4 border-t border-line pt-3">
              <div className="text-[11.5px] font-semibold uppercase text-muted mb-1.5">Mapped Suppliers</div>
              <div className="space-y-1">
                {suppliers.map((s) => (
                  <Link
                    key={s.id}
                    href={`/suppliers/${s.supplier_id}`}
                    className="flex items-center justify-between rounded-lg bg-surface-2/50 px-2.5 py-1.5 text-[12px] hover:bg-surface-2"
                  >
                    <span className="font-semibold text-ink">{s.supplier_name}</span>
                    <span className="font-mono text-muted">
                      {s.purchase_price_paise != null ? formatInr(s.purchase_price_paise) : "—"}
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {/* Warehouse & Store Stock Breakdown */}
      <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-[14.5px] font-semibold text-ink">
            <Warehouse className="h-4 w-4 text-accent" /> Warehouse &amp; Store Stock
          </h3>
          <span className="font-mono text-[12.5px] font-semibold text-muted">
            Total: {total_stock.toFixed(3)} {p.unit}
          </span>
        </div>
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full text-left text-[13px]">
            <thead className="border-b border-line bg-surface-2/60 text-[11.5px] uppercase text-muted">
              <tr>
                <th className="px-4 py-2.5">Warehouse / Store</th>
                <th className="px-4 py-2.5">Role</th>
                <th className="px-4 py-2.5">Bin Locations</th>
                <th className="px-4 py-2.5 text-right">Reserved</th>
                <th className="px-4 py-2.5 text-right">Quantity</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {warehouse_stock.length === 0 ? (
                <tr><td colSpan={5} className="px-4 py-6 text-center text-muted">No stock balances recorded yet.</td></tr>
              ) : (
                warehouse_stock.map((ws) => (
                  <tr key={ws.store_item_id}>
                    <td className="px-4 py-3 font-semibold text-ink">
                      {ws.store_name} <span className="font-mono text-[11px] text-muted">({ws.store_code})</span>
                    </td>
                    <td className="px-4 py-3 uppercase text-[11.5px] text-muted">{ws.location_role}</td>
                    <td className="px-4 py-3">
                      {ws.bins.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {ws.bins.map((b, i) => (
                            <span key={i} className="rounded bg-blue-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-blue-700">
                              {b.bin_code} ({b.qty})
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-muted">{ws.reserved.toFixed(3)}</td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-ink">{ws.on_hand.toFixed(3)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Stock History & Active Batches (toggleable via History button) */}
      {showHistory ? (
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
            <h3 className="mb-3 flex items-center gap-2 text-[14px] font-semibold text-ink">
              <Clock className="h-4 w-4 text-accent" /> Recent Stock Movements
            </h3>
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full text-left text-[12.5px]">
                <thead className="border-b border-line bg-surface-2/60 text-[11px] uppercase text-muted">
                  <tr>
                    <th className="px-3 py-2">Date</th>
                    <th className="px-3 py-2">Location</th>
                    <th className="px-3 py-2">Reason</th>
                    <th className="px-3 py-2 text-right">Delta</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {history.length === 0 ? (
                    <tr><td colSpan={4} className="px-3 py-5 text-center text-muted">No stock movements yet.</td></tr>
                  ) : (
                    history.map((h) => (
                      <tr key={h.id}>
                        <td className="px-3 py-2 text-muted">{new Date(h.created_at).toLocaleDateString()}</td>
                        <td className="px-3 py-2">{h.store_name || "—"}</td>
                        <td className="px-3 py-2 uppercase text-[11px] font-semibold">{h.reason.replace(/_/g, " ")}</td>
                        <td className={`px-3 py-2 text-right font-mono font-bold ${h.qty_delta >= 0 ? "text-emerald-700" : "text-rose-700"}`}>
                          {h.qty_delta >= 0 ? `+${h.qty_delta}` : h.qty_delta}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
            <h3 className="mb-3 text-[14px] font-semibold text-ink">Active Stock Batches</h3>
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full text-left text-[12.5px]">
                <thead className="border-b border-line bg-surface-2/60 text-[11px] uppercase text-muted">
                  <tr>
                    <th className="px-3 py-2">Batch #</th>
                    <th className="px-3 py-2">Expiry</th>
                    <th className="px-3 py-2 text-right">Remaining</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {batches.length === 0 ? (
                    <tr><td colSpan={3} className="px-3 py-5 text-center text-muted">No active batches tracked.</td></tr>
                  ) : (
                    batches.map((b) => (
                      <tr key={b.id}>
                        <td className="px-3 py-2 font-mono font-semibold">{b.batch_number}</td>
                        <td className="px-3 py-2 text-muted">{b.expiry_date || "—"}</td>
                        <td className="px-3 py-2 text-right font-mono font-bold">{b.qty_remaining}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
