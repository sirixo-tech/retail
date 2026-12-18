"use client";

import { formatInr } from "@selfx/types";
import {
  CalendarDateRangePicker,
  ErrorStateBanner,
  HeaderKpiChips,
  PaginationBar,
  StatusBadge,
} from "@selfx/ui";
import {
  Clock,
  CreditCard,
  Download,
  Eye,
  Globe,
  Package,
  RefreshCw,
  Search,
  Store,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api, extractApiError } from "../../lib/api";
import { AdminPageHeader } from "../admin-ui";

interface OrderRow {
  id: string;
  record_type: "order" | "sale";
  number: string;
  tenant_id: string;
  tenant_name: string;
  store_id: string;
  store_name: string;
  source: string;
  status: string;
  payment_status: string;
  customer_name: string;
  customer_phone: string | null;
  total_paise: number;
  created_at: string;
}

interface OrderDetail extends OrderRow {
  subtotal_paise: number;
  delivery_fee_paise?: number;
  discount_paise?: number;
  tax_paise?: number;
  address_snapshot?: Record<string, any> | null;
  pii_masked: boolean;
  lines: { name: string; qty: number | string; unit_price_paise: number; line_total_paise?: number }[];
  payments: { method: string; amount_paise: number; reference?: string | null; created_at?: string }[];
  events: { from_status?: string | null; to_status: string; note?: string | null; created_at: string }[];
}

interface TenantOpt {
  id: string;
  name: string;
  slug: string;
}

const PAYMENT_TABS = [
  { id: "all", label: "All payments" },
  { id: "pending", label: "Pending" },
  { id: "paid", label: "Paid" },
  { id: "partial", label: "Partial" },
  { id: "refunded", label: "Refunded" },
  { id: "failed", label: "Failed" },
] as const;

export default function SuperAdminOrdersPage() {
  const [items, setItems] = useState<OrderRow[]>([]);
  const [tenants, setTenants] = useState<TenantOpt[]>([]);
  const [summary, setSummary] = useState({ matching: 0, paid: 0, pending_payment: 0, online: 0 });
  const [meta, setMeta] = useState({ page: 1, per_page: 25, total: 0, total_pages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; code?: string; requestId?: string } | null>(null);

  const [q, setQ] = useState("");
  const [paymentStatus, setPaymentStatus] = useState<string>("all");
  const [tenantId, setTenantId] = useState<string>("");
  const [status, setStatus] = useState<string>("all");
  const [source, setSource] = useState<string>("all");
  const [fromDate, setFromDate] = useState<string>("");
  const [toDate, setToDate] = useState<string>("");
  const [page, setPage] = useState(1);

  const [detail, setDetail] = useState<OrderDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [revealingPii, setRevealingPii] = useState(false);
  const [piiError, setPiiError] = useState<string | null>(null);

  const buildParams = useCallback(() => {
    const sp = new URLSearchParams();
    sp.set("page", String(page));
    sp.set("per_page", "25");
    if (q.trim()) sp.set("q", q.trim());
    if (paymentStatus !== "all") sp.set("payment_status", paymentStatus);
    if (tenantId) sp.set("tenant_id", tenantId);
    if (status !== "all") sp.set("status", status);
    if (source !== "all") sp.set("source", source);
    if (fromDate) sp.set("from", fromDate);
    if (toDate) sp.set("to", toDate);
    return sp;
  }, [page, q, paymentStatus, tenantId, status, source, fromDate, toDate]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const sp = buildParams();
      const res = await api<{
        data?: {
          items: OrderRow[];
          meta: typeof meta;
          summary: typeof summary;
          tenants: TenantOpt[];
        };
      }>(`/api/v1/platform/orders?${sp.toString()}`);
      const payload = res?.data;
      setItems(payload?.items ?? []);
      if (payload?.meta) setMeta(payload.meta);
      if (payload?.summary) setSummary(payload.summary);
      if (payload?.tenants) setTenants(payload.tenants);
    } catch (e: unknown) {
      setError(extractApiError(e, "Failed to load platform orders."));
    } finally {
      setLoading(false);
    }
  }, [buildParams]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void load();
    }, 150);
    return () => clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    setPage(1);
  }, [q, paymentStatus, tenantId, status, source, fromDate, toDate]);

  async function openDetail(row: OrderRow) {
    setDetailLoading(true);
    setPiiError(null);
    setDetail({
      ...row,
      subtotal_paise: row.total_paise,
      pii_masked: row.record_type === "order",
      lines: [],
      payments: [],
      events: [],
    });
    try {
      const res = await api<{ data?: OrderDetail }>(
        `/api/v1/platform/orders/${row.record_type}/${row.id}`,
      );
      if (res?.data) setDetail(res.data);
    } catch (e: unknown) {
      setPiiError(extractApiError(e, "Could not load full order details.").message);
    } finally {
      setDetailLoading(false);
    }
  }

  async function handleRevealPii() {
    if (!detail) return;
    setRevealingPii(true);
    setPiiError(null);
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
      }
    } catch (e: unknown) {
      setPiiError(extractApiError(e, "You do not have permission to reveal customer PII.").message);
    } finally {
      setRevealingPii(false);
    }
  }

  function handleExportCsv() {
    const sp = buildParams();
    window.open(`/api/v1/platform/orders/export?${sp.toString()}`, "_blank", "noopener,noreferrer");
  }

  return (
    <div className="space-y-5 pb-12">
      <AdminPageHeader
        icon={Package}
        iconClass="bg-accent text-accent-ink"
        title="Orders"
        subtitle="Read-only cross-tenant registry of retail orders and POS counter sales across the platform. All access is audit-logged."
        pills={
          <HeaderKpiChips
            chips={[
              { label: "matching", value: summary.matching.toLocaleString("en-IN"), icon: <Package size={12} /> },
              { label: "paid", value: summary.paid.toLocaleString("en-IN"), tone: "ok", icon: <CreditCard size={12} /> },
              { label: "pending payment", value: summary.pending_payment.toLocaleString("en-IN"), tone: "warn", icon: <Clock size={12} /> },
              { label: "online & kiosk", value: summary.online.toLocaleString("en-IN"), tone: "accent", icon: <Globe size={12} /> },
            ]}
          />
        }
        actions={
          <>
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
              Refresh
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 cursor-pointer"
            >
              <Download size={14} />
              Export CSV
            </button>
          </>
        }
      />

      {error && (
        <ErrorStateBanner
          title="Could not load platform orders"
          message={error.message}
          code={error.code}
          requestId={error.requestId}
          onRetry={() => void load()}
          retrying={loading}
        />
      )}

      {/* Main Card matching Image 9 */}
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        {/* Top Filter Row: Search + Payment Status Segmented Tabs */}
        <div className="space-y-3 border-b border-line p-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="relative w-full lg:w-80">
              <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <input
                type="text"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Order number, customer, or tenant"
                className="h-9.5 w-full rounded-xl border border-line bg-surface pl-9 pr-3 text-[13px] text-ink placeholder:text-faint outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
              />
            </div>

            <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-line bg-surface-muted/60 p-1">
              {PAYMENT_TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setPaymentStatus(t.id)}
                  className={`h-7.5 rounded-lg px-2.5 text-[12.5px] font-medium transition cursor-pointer ${
                    paymentStatus === t.id
                      ? "bg-surface font-semibold text-ink shadow-2xs"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          {/* Second Filter Row: Tenant, Status, Source, From/To Date */}
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
            <select
              value={tenantId}
              onChange={(e) => setTenantId(e.target.value)}
              aria-label="Filter by store"
              className="h-9.5 rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
            >
              <option value="">All stores</option>
              {tenants.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>

            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              aria-label="Filter by order status"
              className="h-9.5 rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
            >
              <option value="all">All statuses</option>
              <option value="placed">Placed</option>
              <option value="confirmed">Confirmed</option>
              <option value="packing">Packing</option>
              <option value="ready">Ready</option>
              <option value="delivered">Delivered</option>
              <option value="completed">Completed</option>
              <option value="cancelled">Cancelled</option>
              <option value="voided">Voided</option>
            </select>

            <select
              value={source}
              onChange={(e) => setSource(e.target.value)}
              aria-label="Filter by source"
              className="h-9.5 rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
            >
              <option value="all">All sources</option>
              <option value="pos">POS</option>
              <option value="online">Online</option>
              <option value="kiosk">Kiosk</option>
            </select>

            <div className="sm:col-span-2">
              <CalendarDateRangePicker
                value={{ from: fromDate, to: toDate }}
                onChange={(range) => {
                  setFromDate(range.from);
                  setToDate(range.to);
                }}
                placeholder="Select date range"
              />
            </div>
          </div>
        </div>

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-line bg-surface-muted/40 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <th className="px-5 py-3">Order</th>
                <th className="px-4 py-3">Store</th>
                <th className="px-4 py-3">Source</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Payment</th>
                <th className="px-4 py-3 text-right">Total</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line text-[13px]">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-5 py-12 text-center text-muted">
                    Loading platform orders...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-12 text-center text-muted">
                    No orders match your current filters.
                  </td>
                </tr>
              ) : (
                items.map((row) => (
                  <tr key={`${row.record_type}-${row.id}`} className="transition-colors hover:bg-surface-muted/35">
                    <td className="px-5 py-3.5">
                      <div className="font-mono text-[13px] font-semibold text-ink">{row.number}</div>
                      <div className="text-[11.5px] text-muted">
                        {new Date(row.created_at).toLocaleString("en-IN", {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                      </div>
                    </td>

                    <td className="px-4 py-3.5">
                      <div className="flex items-center gap-1.5 font-semibold text-ink">
                        <Store size={13} className="shrink-0 text-muted" />
                        <span className="truncate max-w-[200px]">{row.tenant_name}</span>
                      </div>
                      <div className="text-[11.5px] text-muted">{row.store_name}</div>
                    </td>

                    <td className="px-4 py-3.5">
                      <span className="inline-flex items-center rounded-md border border-line bg-surface-muted/60 px-2 py-0.5 text-[11.5px] font-medium text-ink">
                        {row.source}
                      </span>
                    </td>

                    <td className="px-4 py-3.5">
                      <StatusBadge status={row.status} />
                    </td>

                    <td className="px-4 py-3.5">
                      <StatusBadge status={row.payment_status} />
                    </td>

                    <td className="px-4 py-3.5 text-right font-semibold tabular-nums text-ink">
                      {formatInr(row.total_paise)}
                    </td>

                    <td className="px-5 py-3.5 text-right">
                      <Link
                        href={`/orders/${row.id}?type=${row.record_type}&back=${encodeURIComponent(buildParams().toString())}`}
                        title="Open read-only order view"
                        aria-label={`View order ${row.number}`}
                        className="inline-flex size-8 items-center justify-center rounded-lg border border-line bg-surface text-muted transition hover:border-accent/50 hover:text-ink"
                      >
                        <Eye size={14} />
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="px-5 pb-4">
          <PaginationBar
            page={meta.page}
            perPage={meta.per_page}
            total={meta.total}
            onPageChange={setPage}
          />
        </div>
      </div>

          </div>
  );
}
