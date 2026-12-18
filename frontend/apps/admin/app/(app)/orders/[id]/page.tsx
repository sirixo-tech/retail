"use client";

import { formatInr } from "@selfx/types";
import { ErrorStateBanner, StatusBadge, notify } from "@selfx/ui";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  Lock,
  MapPin,
  Package,
  ShieldAlert,
  Store,
  User,
} from "lucide-react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api, extractApiError } from "../../../lib/api";

interface OrderDetail {
  id: string;
  record_type: "order" | "sale";
  number: string;
  tenant_id: string;
  tenant_name: string;
  store_name: string;
  source: string;
  status: string;
  payment_status: string;
  subtotal_paise: number;
  delivery_fee_paise?: number;
  discount_paise?: number;
  tax_paise?: number;
  total_paise: number;
  customer_name: string;
  customer_phone: string | null;
  address_snapshot?: Record<string, any> | null;
  pii_masked: boolean;
  lines: { name: string; qty: number | string; unit_price_paise: number; line_total_paise?: number }[];
  payments: { method: string; amount_paise: number; reference?: string | null; created_at?: string }[];
  events: { from_status?: string | null; to_status: string; note?: string | null; created_at: string }[];
  created_at: string;
}

const STEPS = ["placed", "confirmed", "packing", "ready", "completed"] as const;

function stepIndex(status: string): number {
  const s = (status || "").toLowerCase();
  if (["completed", "delivered", "picked_up"].includes(s)) return 4;
  if (["ready", "ready_for_pickup", "out_for_delivery"].includes(s)) return 3;
  if (["packing", "preparing"].includes(s)) return 2;
  if (["confirmed", "accepted"].includes(s)) return 1;
  return 0;
}

export default function SuperAdminOrderDetailPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const id = String(params?.id ?? "");
  const recordType = (searchParams.get("type") === "sale" ? "sale" : "order") as "order" | "sale";
  const backQuery = searchParams.get("back") || "";
  const backHref = backQuery ? `/orders?${backQuery}` : "/orders";

  const [detail, setDetail] = useState<OrderDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; code?: string; requestId?: string } | null>(null);
  const [revealing, setRevealing] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api<{ data?: OrderDetail }>(`/api/v1/platform/orders/${recordType}/${id}`);
      if (res?.data) setDetail(res.data);
    } catch (e: unknown) {
      setError(extractApiError(e, "Failed to load order details."));
    } finally {
      setLoading(false);
    }
  }, [id, recordType]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleRevealPii() {
    if (!detail) return;
    setRevealing(true);
    try {
      const res = await api<{
        data?: {
          customer_name: string;
          customer_phone: string | null;
          address_snapshot?: Record<string, any> | null;
          pii_masked: boolean;
        };
      }>(`/api/v1/platform/orders/${detail.record_type}/${detail.id}/reveal-pii`, {
        method: "POST",
      });
      if (res?.data) {
        setDetail((prev) =>
          prev
            ? {
                ...prev,
                customer_name: res.data!.customer_name,
                customer_phone: res.data!.customer_phone,
                address_snapshot: res.data!.address_snapshot,
                pii_masked: false,
              }
            : null,
        );
        notify.info("Customer PII revealed and recorded in the platform audit log.");
      }
    } catch (e: unknown) {
      notify.error(extractApiError(e, "You do not have permission to reveal customer PII.").message);
    } finally {
      setRevealing(false);
    }
  }

  const activeIdx = detail ? stepIndex(detail.status) : 0;

  return (
    <div className="space-y-5 pb-14">
      <div className="flex items-center justify-between gap-3">
        <Link
          href={backHref}
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-muted transition hover:text-ink"
        >
          <ArrowLeft size={14} />
          <span>Back to orders</span>
        </Link>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-[11.5px] font-medium text-muted">
          <Lock size={11.5} />
          Read-only Super Admin view (audited)
        </span>
      </div>

      {error && (
        <ErrorStateBanner
          title="Could not load order"
          message={error.message}
          code={error.code}
          requestId={error.requestId}
          onRetry={() => void load()}
          retrying={loading}
        />
      )}

      {loading && !detail ? (
        <div className="rounded-2xl border border-line bg-surface p-12 text-center text-sm text-muted">
          Loading order details...
        </div>
      ) : detail ? (
        <>
          {/* Hero Card modeled on Image 7 */}
          <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
            <div className="h-1.5 w-full bg-emerald-500" />
            <div className="p-5 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-start gap-4">
                  <div className="flex size-14 shrink-0 flex-col items-center justify-center rounded-2xl bg-accent text-accent-ink shadow-xs">
                    <span className="text-[9.5px] font-semibold uppercase tracking-wider opacity-85">
                      {detail.source}
                    </span>
                    <Package size={20} className="mt-0.5" />
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h1 className="font-mono text-[20px] font-semibold tracking-tight text-ink">
                        {detail.number}
                      </h1>
                      <StatusBadge status={detail.status} />
                      <StatusBadge status={detail.payment_status} />
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-3 text-[12.5px] text-muted">
                      <span className="inline-flex items-center gap-1">
                        <Clock size={13} />
                        {new Date(detail.created_at).toLocaleString("en-IN")}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Store size={13} />
                        {detail.tenant_name}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <MapPin size={13} />
                        {detail.store_name}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* 4-Column Summary Strip */}
              <div className="grid grid-cols-2 gap-4 border-y border-line py-4 lg:grid-cols-4 lg:divide-x lg:divide-line">
                <div className="lg:pr-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Total</p>
                  <p className="mt-1 text-lg font-semibold tabular-nums text-ink">
                    {formatInr(detail.total_paise)}
                  </p>
                  <p className="text-[11.5px] capitalize text-muted">
                    {detail.payment_status}
                    {detail.payments[0]?.method ? ` · ${detail.payments[0].method.toUpperCase()}` : ""}
                  </p>
                </div>
                <div className="lg:px-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Items</p>
                  <p className="mt-1 text-lg font-semibold tabular-nums text-ink">{detail.lines.length}</p>
                  <p className="text-[11.5px] text-muted">line items</p>
                </div>
                <div className="lg:px-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Customer</p>
                  <p className="mt-1 truncate text-sm font-semibold text-ink">{detail.customer_name}</p>
                  <p className="font-mono text-[11.5px] text-muted">{detail.customer_phone || "—"}</p>
                </div>
                <div className="lg:pl-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Store</p>
                  <Link
                    href={`/tenants/${detail.tenant_id}`}
                    className="mt-1 block truncate text-sm font-semibold text-accent-strong hover:underline"
                  >
                    {detail.tenant_name}
                  </Link>
                  <p className="text-[11.5px] text-muted">{detail.store_name}</p>
                </div>
              </div>

              {/* 5-Step Status Stepper */}
              <div className="grid grid-cols-5 gap-2 pt-1">
                {STEPS.map((st, idx) => {
                  const done = idx <= activeIdx;
                  return (
                    <div key={st} className="flex flex-col items-center text-center">
                      <div
                        className={`flex size-8 items-center justify-center rounded-full border-2 text-xs font-semibold transition ${
                          done
                            ? "border-accent bg-accent text-accent-ink"
                            : "border-line bg-surface text-muted"
                        }`}
                      >
                        {done ? <Check size={14} /> : idx + 1}
                      </div>
                      <span
                        className={`mt-1.5 text-[11.5px] capitalize ${
                          done ? "font-semibold text-ink" : "text-muted"
                        }`}
                      >
                        {st}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* 2-Column Body: Items + Totals | Progress + Customer + Timeline */}
          <div className="grid gap-5 lg:grid-cols-3">
            <div className="space-y-5 lg:col-span-2">
              <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-[15px] font-semibold text-ink">Order items</h2>
                  <span className="rounded-md bg-surface-muted px-2 py-0.5 text-xs font-semibold text-muted">
                    {detail.lines.length}
                  </span>
                </div>

                {detail.lines.length === 0 ? (
                  <p className="text-xs text-muted">No line items recorded.</p>
                ) : (
                  <div className="divide-y divide-line">
                    {detail.lines.map((line, i) => (
                      <div key={i} className="flex items-center justify-between gap-3 py-3 text-[13px]">
                        <div>
                          <p className="font-semibold text-ink">{line.name}</p>
                          <p className="text-xs text-muted">
                            {Number(line.qty)} × {formatInr(line.unit_price_paise)} ·{" "}
                            <span className="rounded bg-accent-soft px-1.5 py-0.5 text-[11px] font-medium text-accent-strong">
                              {detail.store_name}
                            </span>
                          </p>
                        </div>
                        <span className="font-semibold tabular-nums text-ink">
                          {formatInr(
                            line.line_total_paise ?? Math.round(Number(line.qty) * line.unit_price_paise),
                          )}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="space-y-1.5 border-t border-line pt-3.5 text-[13px]">
                  <div className="flex justify-between text-muted">
                    <span>Subtotal</span>
                    <span className="tabular-nums">{formatInr(detail.subtotal_paise)}</span>
                  </div>
                  {detail.discount_paise ? (
                    <div className="flex justify-between text-emerald-700 dark:text-emerald-300">
                      <span>Discount</span>
                      <span className="tabular-nums">−{formatInr(detail.discount_paise)}</span>
                    </div>
                  ) : null}
                  {detail.tax_paise ? (
                    <div className="flex justify-between text-muted">
                      <span>Tax (GST)</span>
                      <span className="tabular-nums">{formatInr(detail.tax_paise)}</span>
                    </div>
                  ) : null}
                  {detail.delivery_fee_paise ? (
                    <div className="flex justify-between text-muted">
                      <span>Delivery fee</span>
                      <span className="tabular-nums">{formatInr(detail.delivery_fee_paise)}</span>
                    </div>
                  ) : null}
                  <div className="flex justify-between border-t border-line pt-2 text-[15px] font-semibold text-ink">
                    <span>TOTAL</span>
                    <span className="tabular-nums">{formatInr(detail.total_paise)}</span>
                  </div>
                </div>
              </section>

              {detail.payments.length > 0 && (
                <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-3">
                  <div className="flex items-center gap-2">
                    <CreditCard size={15} className="text-muted" />
                    <h2 className="text-[15px] font-semibold text-ink">Payments</h2>
                  </div>
                  <div className="divide-y divide-line text-[13px]">
                    {detail.payments.map((pm, idx) => (
                      <div key={idx} className="flex items-center justify-between py-2.5">
                        <div>
                          <span className="font-semibold uppercase text-ink">{pm.method}</span>
                          {pm.reference && (
                            <span className="ml-2 font-mono text-xs text-muted">{pm.reference}</span>
                          )}
                        </div>
                        <span className="font-semibold tabular-nums text-ink">
                          {formatInr(pm.amount_paise)}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>

            <div className="space-y-5">
              <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-[14.5px] font-semibold text-ink">Order progress</h2>
                  <StatusBadge status={detail.status} />
                </div>
                <div className="flex items-center gap-2 rounded-xl border border-emerald-200/80 bg-emerald-50/70 px-3.5 py-2.5 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-200">
                  <CheckCircle2 size={14} className="shrink-0" />
                  <span>Current status: {detail.status}</span>
                </div>
              </section>

              <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <User size={14} className="text-muted" />
                    <h2 className="text-[14.5px] font-semibold text-ink">Customer</h2>
                  </div>
                  {detail.pii_masked && (
                    <span className="rounded-md bg-amber-50 px-2 py-0.5 text-[10.5px] font-semibold text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
                      PII Masked
                    </span>
                  )}
                </div>

                <div className="space-y-1.5 text-xs">
                  <p className="font-semibold text-ink">{detail.customer_name}</p>
                  <p className="font-mono text-muted">{detail.customer_phone || "No phone recorded"}</p>
                  {detail.address_snapshot && !detail.pii_masked && (
                    <p className="text-muted">
                      {typeof detail.address_snapshot === "string"
                        ? detail.address_snapshot
                        : JSON.stringify(detail.address_snapshot)}
                    </p>
                  )}
                </div>

                {detail.pii_masked && (
                  <button
                    type="button"
                    disabled={revealing}
                    onClick={() => void handleRevealPii()}
                    className="inline-flex h-8.5 w-full items-center justify-center gap-1.5 rounded-xl border border-line bg-surface-muted/70 text-xs font-semibold text-ink hover:border-accent/50 disabled:opacity-50 cursor-pointer"
                  >
                    <ShieldAlert size={13.5} className="text-accent" />
                    {revealing ? "Revealing..." : "Reveal customer PII (audited)"}
                  </button>
                )}
              </section>

              {detail.events.length > 0 && (
                <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-3">
                  <h2 className="text-[14.5px] font-semibold text-ink">Timeline</h2>
                  <div className="space-y-2.5 text-xs">
                    {detail.events.map((ev, idx) => (
                      <div key={idx} className="flex items-start justify-between gap-2 border-l-2 border-accent/40 pl-3">
                        <div>
                          <p className="font-semibold text-ink capitalize">
                            {ev.from_status ? `${ev.from_status} → ` : ""}
                            {ev.to_status}
                          </p>
                          {ev.note && <p className="text-muted">{ev.note}</p>}
                        </div>
                        <span className="shrink-0 text-[11px] text-faint">
                          {new Date(ev.created_at).toLocaleTimeString("en-IN", {
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
