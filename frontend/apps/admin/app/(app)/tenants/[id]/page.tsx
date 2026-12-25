"use client";

import { Badge, Button, ErrorStateBanner, InfoTooltip, StatusBadge, notify, useBrandConfig } from "@selfx/ui";
import {
  ArrowLeft,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Cpu,
  CreditCard,
  Database,
  ExternalLink,
  Globe,
  Layers,
  Lock,
  Mail,
  MapPin,
  Pencil,
  Phone,
  Plus,
  Power,
  RefreshCw,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  Store,
  Trash2,
  User,
  Users,
  X,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { api, extractApiError, resolveConsolePath, warmCsrf, type ApiError } from "../../../lib/api";
import { AdminStatTile } from "../../admin-ui";
import { TenantModulesEditor } from "../../modules/tenant-modules-editor";

type TenantDetail = {
  id: string;
  name: string;
  legal_name?: string;
  slug: string;
  email: string;
  phone?: string;
  gstin?: string;
  pan?: string;
  status: string;
  kind?: string;
  timezone?: string;
  currency?: string;
  domain: string;
  custom_domain?: string | null;
  created_at: string;
  updated_at?: string;
  subscription: {
    status: string | null;
    plan_name: string | null;
    plan_code: string | null;
    amount: number;
    cycle: string | null;
    renews_at: string | null;
  };
  billing?: {
    invoiced_paise: number;
    collected_paise: number;
    outstanding_paise: number;
    invoices: { id: string; number: string; status: string; total_paise: number; created_at: string }[];
  };
  orders_count?: number;
  items_count?: number;
  usage_limits: {
    products: { current: number | null; limit: number | null };
    users: { current: number | null; limit: number | null };
    stores: { current: number | null; limit: number | null };
    customers: { current: number | null; limit: number | null };
    pos_counters: { current: number | null; limit: number | null };
    whatsapp_messages: { current: number | null; limit: number | null };
  };
  feature_access: string[] | null;
  db_config: {
    engine: string;
    host?: string | null;
    port?: number | null;
    name: string;
    username?: string | null;
    status: string;
  };
  organization?: {
    id: string;
    name: string;
    slug: string;
  } | null;
  stores: {
    id: string;
    name: string;
    code: string;
    city: string;
    status: string;
    is_franchise?: boolean;
    franchise_code?: string | null;
    franchise_owner?: string | null;
  }[];
  franchises_count?: number;
  franchise_access?: {
    portal_mandatory: boolean;
    store_console_enabled: boolean;
    pos_enabled: boolean;
    online_store_enabled: boolean;
  };
  users: {
    id: string;
    name: string;
    email: string;
    role: string;
    status: string;
    created_at?: string;
  }[];
};

export default function TenantDetailPage() {
  const brand = useBrandConfig();
  const params = useParams();
  const router = useRouter();
  const id = params?.id as string;

  const [tenant, setTenant] = useState<TenantDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<{ message: string; code?: string; requestId?: string } | null>(null);
  const [copiedId, setCopiedId] = useState(false);
  const [copiedDomain, setCopiedDomain] = useState(false);

  // Modals state
  const [editModal, setEditModal] = useState(false);
  const [deleteModal, setDeleteModal] = useState(false);
  const [deleteConfirmationInput, setDeleteConfirmationInput] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Edit form state
  const [editName, setEditName] = useState("");
  const [editLegalName, setEditLegalName] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editGstin, setEditGstin] = useState("");
  const [editCustomDomain, setEditCustomDomain] = useState("");

  // DB test status
  const [dbTesting, setDbTesting] = useState(false);
  const [plans, setPlans] = useState<{ code: string; name: string }[]>([]);
  const [nextPlan, setNextPlan] = useState("");
  const [nextCycle, setNextCycle] = useState("monthly");
  const [utr, setUtr] = useState("");

  async function loadTenant() {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api<{ data: TenantDetail }>(`/api/v1/platform/tenants/${id}`);
      setTenant(res.data);
      setEditName(res.data.name);
      setEditLegalName(res.data.legal_name || res.data.name);
      setEditEmail(res.data.email);
      setEditPhone(res.data.phone || "");
      setEditGstin(res.data.gstin || "");
      setEditCustomDomain(res.data.custom_domain || "");
      setNextPlan(res.data.subscription.plan_code || "");
      setNextCycle(res.data.subscription.cycle || "monthly");
    } catch (err: unknown) {
      setLoadError(extractApiError(err, "Failed to load tenant details."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (id) {
      void loadTenant();
    }
    void (async () => {
      const response = await fetch("/api/v1/platform/plans", { credentials: "include", headers: { Accept: "application/json" } });
      if (!response.ok) return;
      const body = (await response.json()) as { data?: { code: string; name: string }[] };
      setPlans(body.data ?? []);
    })();
  }, [id]);

  async function handleChangePlan() {
    if (!tenant || !nextPlan) return;
    setIsSubmitting(true);
    try {
      await warmCsrf();
      const res = await api<{ data: TenantDetail }>(`/api/v1/platform/tenants/${tenant.id}/change-plan`, {
        method: "POST",
        body: JSON.stringify({ plan_code: nextPlan, cycle: nextCycle }),
      });
      setTenant(res.data);
      notify.success("Plan updated.");
    } catch (err: any) {
      notify.error(err?.error?.message ?? "Could not change the plan.");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleRecordPayment() {
    if (!tenant) return;
    setIsSubmitting(true);
    try {
      await warmCsrf();
      const res = await api<{ data: TenantDetail }>(`/api/v1/platform/tenants/${tenant.id}/record-payment`, {
        method: "POST",
        body: JSON.stringify({ utr: utr.trim() || null }),
      });
      setTenant(res.data);
      setUtr("");
      notify.success("Payment recorded on the current billing period.");
    } catch (err: any) {
      notify.error(err?.error?.message ?? "Could not record the payment.");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleToggleStatus() {
    if (!tenant) return;
    setIsSubmitting(true);
    try {
      await warmCsrf();
      const endpoint =
        tenant.status === "active"
          ? `/api/v1/platform/tenants/${tenant.id}/suspend`
          : `/api/v1/platform/tenants/${tenant.id}/reactivate`;

      const res = await api<{ data: TenantDetail }>(endpoint, { method: "POST" });
      setTenant(res.data);
      notify.success(
        tenant.status === "active" ? "Store account suspended." : "Store reactivated successfully.",
      );
    } catch (err: any) {
      notify.error(err?.error?.message ?? "Failed to toggle tenant status");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleSaveEdit(e: FormEvent) {
    e.preventDefault();
    if (!tenant) return;
    setIsSubmitting(true);
    try {
      await warmCsrf();
      const res = await api<{ data: TenantDetail }>(`/api/v1/platform/tenants/${tenant.id}`, {
        method: "PUT",
        body: JSON.stringify({
          name: editName,
          legal_name: editLegalName,
          email: editEmail,
          phone_e164: editPhone || null,
          gstin: editGstin || null,
          custom_domain: editCustomDomain.trim() || null,
        }),
      });
      setTenant(res.data);
      setEditModal(false);
      notify.success("Store details updated successfully.");
    } catch (err: any) {
      notify.error(err?.error?.message ?? "Failed to update tenant");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleDelete() {
    if (!tenant) return;
    if (deleteConfirmationInput.trim() !== tenant.slug) {
      notify.error(`Confirmation failed. Please type "${tenant.slug}" exactly to delete.`);
      return;
    }
    setIsSubmitting(true);
    try {
      await warmCsrf();
      await api(`/api/v1/platform/tenants/${tenant.id}`, { method: "DELETE" });
      notify.success("Store deleted.");
      router.push("/tenants");
    } catch (err: any) {
      notify.error(err?.error?.message ?? "Failed to delete tenant");
      setIsSubmitting(false);
    }
  }

  async function handleImpersonate() {
    if (!tenant) return;
    try {
      await warmCsrf();
      const body = await api<{ data: { ticket: string } }>(`/api/v1/platform/tenants/${tenant.id}/impersonate`, {
        method: "POST",
        body: "{}",
      });
      window.location.href = resolveConsolePath(`/impersonate#ticket=${encodeURIComponent(body.data.ticket)}`);
    } catch (err: any) {
      notify.error(err?.error?.message ?? "Could not initiate impersonation session.");
    }
  }

  async function handleTestDb() {
    if (!tenant) return;
    setDbTesting(true);
    try {
      await warmCsrf();
      const res = await api<{ data: { status: string; latency_ms: number; engine: string } }>(
        `/api/v1/platform/tenants/${tenant.id}/test-db`,
        { method: "POST" }
      );
      notify.success(`Database connected (${res.data.latency_ms}ms) • ${res.data.engine}`);
    } catch {
      notify.error("Database connection timeout or unreachable.");
    } finally {
      setDbTesting(false);
    }
  }

  async function handleAdminAction(action: "seed" | "clear_cache" | "sync_catalog") {
    if (!tenant) return;
    try {
      await warmCsrf();
      const res = await api<{ data: { message: string } }>(`/api/v1/platform/tenants/${tenant.id}/admin-action`, {
        method: "POST",
        body: JSON.stringify({ action }),
      });
      notify.success(res.data.message);
    } catch (err: any) {
      notify.error(err?.error?.message ?? "Failed to execute administrative action");
    }
  }

  function copyToClipboard(text: string, type: "id" | "domain") {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(text);
      if (type === "id") {
        setCopiedId(true);
        setTimeout(() => setCopiedId(false), 2000);
      } else {
        setCopiedDomain(true);
        setTimeout(() => setCopiedDomain(false), 2000);
      }
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-[400px] flex-col items-center justify-center gap-3">
        <RefreshCw size={24} className="animate-spin text-slate-500" />
        <span className="text-xs font-semibold text-slate-500">Loading store details...</span>
      </div>
    );
  }

  if (!tenant) {
    return (
      <div className="space-y-4">
        <Link
          href="/tenants"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-900 transition"
        >
          <ArrowLeft size={13} />
          Back to Stores
        </Link>
        {loadError ? (
          <ErrorStateBanner
            title="Could not load store details"
            message={loadError.message}
            code={loadError.code}
            requestId={loadError.requestId}
            onRetry={() => void loadTenant()}
            retrying={loading}
          />
        ) : (
          <div className="rounded-xl border border-line bg-surface p-8 text-center space-y-3">
            <ShieldAlert size={32} className="mx-auto text-amber-500" />
            <h2 className="text-base font-semibold text-slate-900">Store Not Found</h2>
            <p className="text-xs text-slate-500">The requested store workspace could not be located.</p>
          </div>
        )}
      </div>
    );
  }

  const initialLetter = tenant.name.charAt(0).toUpperCase();

  return (
    <div className="space-y-6">
      {/* Back Link */}
      <div className="flex items-center justify-between">
        <Link
          href="/tenants"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-900 transition"
        >
          <ArrowLeft size={13} />
          Back to tenants
        </Link>
        <span className="font-mono text-[11px] text-slate-400">UUID: {tenant.id}</span>
      </div>

      {/* Top Profile Header matching Image 1 */}
      <div className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-2xs">
        <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-4">
            <div className="grid size-14 shrink-0 place-items-center rounded-2xl bg-accent text-[20px] font-semibold text-accent-ink shadow-sm">
              {initialLetter}
            </div>
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-[22px] font-semibold tracking-tight text-slate-900">{tenant.name}</h1>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                    tenant.status === "active"
                      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                      : "border-amber-200 bg-amber-50 text-amber-700"
                  }`}
                >
                  <span
                    className={`size-1.5 rounded-full ${
                      tenant.status === "active" ? "bg-emerald-500" : "bg-amber-500"
                    }`}
                  />
                  {tenant.status === "active" ? "Active" : tenant.status}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700">
                  <Store size={12} />
                  {tenant.kind === "organization" ? "Enterprise Organization" : "Retail Merchant"}
                </span>
              </div>
              <p className="text-[13px] text-slate-500">
                Registered on{" "}
                {new Date(tenant.created_at).toLocaleDateString("en-IN", {
                  day: "numeric",
                  month: "short",
                  year: "numeric",
                })}{" "}
                • Slug: <span className="font-mono font-medium text-slate-700">{tenant.slug}</span>
              </p>
            </div>
          </div>

          {/* Action Buttons Row */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setEditModal(true)}
              className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-[13px] font-medium text-slate-700 shadow-2xs transition hover:bg-slate-50"
            >
              <Pencil size={14} className="text-slate-500" />
              Edit
            </button>

            <button
              type="button"
              onClick={handleToggleStatus}
              disabled={isSubmitting}
              className={`inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border px-3.5 text-[13px] font-medium transition shadow-2xs ${
                tenant.status === "active"
                  ? "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
                  : "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
              }`}
            >
              <Power size={14} />
              {tenant.status === "active" ? "Suspend" : "Reactivate"}
            </button>

            <button
              type="button"
              onClick={handleImpersonate}
              className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-sm transition hover:opacity-95"
            >
              <ShieldCheck size={15} />
              Impersonate
            </button>

            <button
              type="button"
              onClick={() => setDeleteModal(true)}
              className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 text-[13px] font-medium text-rose-700 shadow-2xs transition hover:bg-rose-600 hover:text-white"
            >
              <Trash2 size={14} />
              Delete
            </button>
          </div>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <AdminStatTile
          icon={CreditCard}
          iconClass="bg-violet-50 text-violet-600"
          label="Subscription plan"
          value={tenant.subscription.plan_name || "None"}
        />
        <AdminStatTile
          icon={MapPin}
          iconClass="bg-sky-50 text-sky-600"
          label="Locations"
          value={tenant.usage_limits.stores.current ?? 0}
        />
        <AdminStatTile
          icon={Layers}
          iconClass="bg-orange-50 text-accent"
          label="Catalog items"
          value={tenant.items_count ?? 0}
        />
        <AdminStatTile
          icon={Store}
          iconClass="bg-emerald-50 text-emerald-600"
          label="Total orders"
          value={tenant.orders_count ?? 0}
        />
      </div>

      {/* Main Grid: Details & Plan on Left (8 cols), Domains & Database on Right (4 cols) */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left Column (8 cols) */}
        <div className="space-y-6 lg:col-span-8">
          {/* Section 1: Store details Card */}
          <div className="rounded-xl border border-slate-200/90 bg-white p-5 shadow-2xs space-y-4">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <Store size={16} className="text-slate-600" />
              <h2 className="text-sm font-semibold tracking-tight text-slate-900">Store details</h2>
            </div>

            <div className="divide-y divide-slate-100 text-xs">
              <div className="flex items-center justify-between py-2.5">
                <span className="font-semibold text-slate-500 uppercase tracking-wider text-[10.5px]">
                  Store ID
                </span>
                <button
                  type="button"
                  onClick={() => copyToClipboard(tenant.id, "id")}
                  className="group inline-flex items-center gap-1.5 rounded-md bg-slate-50 px-2 py-1 font-mono text-[11px] text-slate-700 hover:bg-slate-100 border border-slate-200/60"
                >
                  <span>{tenant.id}</span>
                  {copiedId ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} className="text-slate-400 group-hover:text-slate-700" />}
                </button>
              </div>

              <div className="flex items-center justify-between py-2.5">
                <span className="font-semibold text-slate-500 uppercase tracking-wider text-[10.5px]">
                  Status
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 border border-emerald-200/60">
                  <span className="size-1.5 rounded-full bg-emerald-500" />
                  {tenant.status === "active" ? "Active" : "Suspended"}
                </span>
              </div>

              <div className="flex items-center justify-between py-2.5">
                <span className="font-semibold text-slate-500 uppercase tracking-wider text-[10.5px]">
                  Subscription Plan
                </span>
                <div className="text-right">
                  <span className="font-semibold text-slate-900">{tenant.subscription.plan_name || "No plan"}</span>
                  {tenant.subscription.plan_name ? (
                    <span className="text-slate-500 text-[11px] ml-1">
                      — ₹{tenant.subscription.amount.toLocaleString("en-IN")}/{tenant.subscription.cycle || "month"}
                    </span>
                  ) : null}
                </div>
              </div>

              <div className="flex items-center justify-between py-2.5">
                <span className="font-semibold text-slate-500 uppercase tracking-wider text-[10.5px]">
                  Billing Status
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 text-[12px] font-medium text-indigo-700 border border-indigo-200/60">
                  {tenant.subscription.status || "No subscription"}{tenant.subscription.renews_at ? ` · Renews ${tenant.subscription.renews_at}` : ""}
                </span>
              </div>

              <div className="flex items-center justify-between py-3">
                <span className="font-semibold text-slate-500 uppercase tracking-wider text-[11.5px]">
                  Admin owner email
                </span>
                <span className="font-medium text-slate-800">{tenant.email}</span>
              </div>

              <div className="flex items-center justify-between py-3">
                <span className="font-semibold text-slate-500 uppercase tracking-wider text-[11.5px]">
                  Owner contact phone
                </span>
                <span className="font-medium text-slate-800">{tenant.phone || "—"}</span>
              </div>

              <div className="flex items-center justify-between py-3">
                <span className="font-semibold text-slate-500 uppercase tracking-wider text-[11.5px]">
                  Legal entity name
                </span>
                <span className="font-medium text-slate-800">{tenant.legal_name || tenant.name}</span>
              </div>

              <div className="flex items-center justify-between py-3">
                <span className="font-semibold text-slate-500 uppercase tracking-wider text-[11.5px]">
                  GSTIN (Tax ID)
                </span>
                <span className="font-mono text-slate-800">{tenant.gstin || "Unregistered"}</span>
              </div>

              <div className="flex items-center justify-between py-3">
                <span className="font-semibold text-slate-500 uppercase tracking-wider text-[11.5px]">
                  Registered at
                </span>
                <span className="text-slate-600">
                  {new Date(tenant.created_at).toLocaleString("en-IN", {
                    dateStyle: "medium",
                    timeStyle: "short",
                  })}
                </span>
              </div>
            </div>
          </div>

          {/* Section 2: Plan limits & features Card */}
          <div className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-2xs space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3.5">
              <div className="flex items-center gap-2.5">
                <span className="grid size-8 place-items-center rounded-xl bg-indigo-50 text-indigo-600">
                  <Layers size={16} />
                </span>
                <h2 className="text-[15.5px] font-semibold tracking-tight text-slate-900">
                  Plan limits &amp; features
                </h2>
              </div>
              <Link
                href="/plans"
                className="text-[13px] font-semibold text-accent hover:underline flex items-center gap-1"
              >
                <Pencil size={12} />
                Plan catalog
              </Link>
            </div>

            {/* Usage Limits Grid */}
            <div className="space-y-2.5">
              <span className="text-[11.5px] font-semibold text-slate-400 uppercase tracking-wider">
                Usage limits
              </span>
              <div className="grid gap-3 sm:grid-cols-2">
                {[
                  {
                    label: "Products Catalog",
                    cur: tenant.usage_limits.products.current,
                    max: tenant.usage_limits.products.limit,
                  },
                  {
                    label: "Users & Staff",
                    cur: tenant.usage_limits.users.current,
                    max: tenant.usage_limits.users.limit,
                  },
                  {
                    label: "Stores & Warehouses",
                    cur: tenant.usage_limits.stores.current,
                    max: tenant.usage_limits.stores.limit,
                  },
                  {
                    label: "Customer Directory",
                    cur: tenant.usage_limits.customers.current,
                    max: tenant.usage_limits.customers.limit,
                  },
                  {
                    label: "POS Counters / Terminals",
                    cur: tenant.usage_limits.pos_counters.current,
                    max: tenant.usage_limits.pos_counters.limit,
                  },
                  {
                    label: "WhatsApp Notifications / Mo",
                    cur: tenant.usage_limits.whatsapp_messages.current,
                    max: tenant.usage_limits.whatsapp_messages.limit,
                  },
                ].map((item) => {
                  const current = item.cur ?? 0;
                  const max = item.max;
                  const unlimited = max == null || max < 0;
                  const pct = unlimited || !max ? 0 : Math.min(Math.round((current / max) * 100), 100);
                  return (
                    <div
                      key={item.label}
                      className="rounded-xl border border-slate-100 bg-slate-50/70 p-3.5 space-y-2"
                    >
                      <div className="flex items-center justify-between text-[13px]">
                        <span className="font-semibold text-slate-700">{item.label}</span>
                        <span className="font-mono text-emerald-600 font-semibold">
                          {current.toLocaleString()} <span className="text-slate-400 font-normal">/ {unlimited || max == null ? "Unlimited" : max.toLocaleString()}</span>
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-slate-200/80 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-emerald-500"
                          style={{ width: `${unlimited ? 0 : Math.max(pct, current > 0 ? 4 : 0)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Feature Access Chips */}
            <div className="space-y-2.5 pt-3 border-t border-slate-100">
              <span className="text-[11.5px] font-semibold text-slate-400 uppercase tracking-wider">
                Feature access
              </span>
              <div className="flex flex-wrap gap-2">
                {(tenant.feature_access ?? []).map((feat) => (
                  <span
                    key={feat}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200/80 bg-emerald-50/70 px-3 py-1 text-[12.5px] font-medium text-emerald-800"
                  >
                    <CheckCircle2 size={13} className="text-emerald-600 shrink-0" />
                    <span>{feat}</span>
                  </span>
                ))}
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-line bg-surface p-6 shadow-2xs space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
              <div className="flex items-center gap-2.5">
                <span className="grid size-9 place-items-center rounded-xl bg-accent-soft text-accent-strong">
                  <CreditCard size={17} />
                </span>
                <div>
                  <h2 className="text-[15.5px] font-semibold text-ink">Subscription &amp; Billing</h2>
                  <p className="text-[12px] text-muted">
                    Manage active plan entitlements, switch billing cycles, and record manual invoice payments.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-xl border border-accent/30 bg-accent-soft px-3 py-1 text-[12px] font-semibold text-accent-strong">
                  Current: {tenant.subscription?.plan_name || "No plan"} ({tenant.subscription?.cycle || "monthly"})
                </span>
              </div>
            </div>

            {/* 3 Billing Summary Metrics */}
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-line bg-surface-muted/40 p-3.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Total Invoiced</p>
                <p className="num mt-1 text-[16px] font-semibold text-ink">
                  ₹{((tenant.billing?.invoiced_paise ?? 0) / 100).toLocaleString("en-IN")}
                </p>
              </div>
              <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/40 p-3.5 dark:border-emerald-900/50 dark:bg-emerald-950/25">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">Collected</p>
                <p className="num mt-1 text-[16px] font-semibold text-emerald-800 dark:text-emerald-200">
                  ₹{((tenant.billing?.collected_paise ?? 0) / 100).toLocaleString("en-IN")}
                </p>
              </div>
              <div className="rounded-xl border border-amber-200/80 bg-amber-50/40 p-3.5 dark:border-amber-900/50 dark:bg-amber-950/25">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-800 dark:text-amber-300">Outstanding Due</p>
                <p className="num mt-1 text-[16px] font-semibold text-amber-900 dark:text-amber-200">
                  ₹{((tenant.billing?.outstanding_paise ?? 0) / 100).toLocaleString("en-IN")}
                </p>
              </div>
            </div>

            {/* Change Subscription Plan Box */}
            <div className="rounded-xl border border-line bg-surface-muted/25 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center text-[13px] font-semibold text-ink">
                  Change Subscription Plan
                  <InfoTooltip
                    title="Change Store Plan"
                    content="Switching plans immediately updates this store's branch limits, SKU limits, and enabled platform modules without downtime."
                  />
                </span>
                <span className="text-[11.5px] text-muted">
                  Applies immediately
                </span>
              </div>
              <div className="grid gap-3 sm:grid-cols-[1fr_160px_auto] sm:items-end">
                <label className="block text-[12px] font-medium text-muted">
                  Target Plan
                  <select
                    value={nextPlan}
                    onChange={(event) => setNextPlan(event.target.value)}
                    className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] font-medium text-ink outline-none focus:border-accent"
                  >
                    <option value="">Select a plan...</option>
                    {plans.map((plan) => (
                      <option key={plan.code} value={plan.code}>
                        {plan.name} {plan.code === tenant.subscription?.plan_code ? "(Current)" : ""}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-[12px] font-medium text-muted">
                  Billing Cycle
                  <select
                    value={nextCycle}
                    onChange={(event) => setNextCycle(event.target.value)}
                    className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] font-medium text-ink outline-none focus:border-accent"
                  >
                    <option value="monthly">Monthly</option>
                    <option value="annual">Yearly</option>
                  </select>
                </label>
                <button
                  type="button"
                  disabled={isSubmitting || !nextPlan}
                  onClick={() => void handleChangePlan()}
                  className="inline-flex h-10 items-center justify-center rounded-xl bg-accent-btn px-4 text-[13px] font-semibold text-white shadow-xs transition hover:opacity-95 disabled:opacity-50 cursor-pointer"
                >
                  {isSubmitting ? "Updating..." : "Change Plan"}
                </button>
              </div>
            </div>

            {/* Manual Payment Recording */}
            <div className="rounded-xl border border-line bg-surface-muted/25 p-4 space-y-2.5">
              <span className="inline-flex items-center text-[13px] font-semibold text-ink">
                Record Offline / Manual Payment
                <InfoTooltip
                  title="Manual Payment Settlement"
                  content="Use this when the tenant pays via NEFT/IMPS/UPI or cheque outside the online gateway. Enter the UTR or receipt number for audit tracking."
                />
              </span>
              <div className="flex flex-col gap-2.5 sm:flex-row">
                <input
                  value={utr}
                  onChange={(event) => setUtr(event.target.value)}
                  placeholder="Enter UTR, bank reference, or cheque number (optional)"
                  className="h-10 flex-1 rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none focus:border-accent"
                />
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => void handleRecordPayment()}
                  className="inline-flex h-10 items-center justify-center rounded-xl border border-line bg-surface px-4 text-[13px] font-semibold text-ink transition hover:bg-surface-muted disabled:opacity-50 cursor-pointer"
                >
                  Record payment
                </button>
              </div>
            </div>

            {/* Invoices History */}
            <div>
              <p className="mb-2 text-[11.5px] font-semibold uppercase tracking-wider text-muted">
                Recent Invoices ({(tenant.billing?.invoices ?? []).length})
              </p>
              <div className="divide-y divide-line rounded-xl border border-line bg-surface text-[13px]">
                {(tenant.billing?.invoices ?? []).length === 0 ? (
                  <p className="p-4 text-center text-xs text-muted">No subscription invoices issued yet.</p>
                ) : (
                  tenant.billing?.invoices.map((invoice) => (
                    <div key={invoice.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                      <span className="font-mono text-[12.5px] font-semibold text-ink">{invoice.number}</span>
                      <div className="flex items-center gap-3">
                        <StatusBadge status={invoice.status} />
                        <span className="num font-semibold text-ink">
                          ₹{(invoice.total_paise / 100).toLocaleString("en-IN")}
                        </span>
                        <a
                          href={`/api/v1/platform/invoices/${invoice.id}/pdf`}
                          target="_blank"
                          rel="noreferrer"
                          className="rounded-lg border border-line bg-surface-muted/60 px-2 py-0.5 text-[11px] font-semibold text-ink hover:bg-surface-muted"
                        >
                          PDF
                        </a>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-2xs space-y-3.5">
            <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3.5">
              <span className="grid size-8 place-items-center rounded-xl bg-emerald-50 text-emerald-600">
                <Store size={16} />
              </span>
              <h2 className="text-[15.5px] font-semibold text-slate-900">Branches</h2>
            </div>
            {tenant.stores.length === 0 ? <p className="text-[13px] text-slate-500">No stores yet.</p> : tenant.stores.map((store) => (
              <div key={store.id} className="flex items-center justify-between rounded-xl border border-slate-200 px-3.5 py-2.5 text-[13px]">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold text-slate-900">{store.name}</p>
                    {store.is_franchise ? (
                      <span className="inline-flex items-center gap-1 rounded-md border border-orange-200 bg-orange-50 px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide text-[#ea580c]">
                        Franchise{store.franchise_code ? ` · ${store.franchise_code}` : ""}
                      </span>
                    ) : null}
                  </div>
                  <p className="text-slate-500">
                    {store.code}{store.city ? ` · ${store.city}` : ""}
                    {store.is_franchise && store.franchise_owner ? ` · Partner: ${store.franchise_owner}` : ""}
                  </p>
                </div>
                <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[12px] font-medium text-emerald-700 capitalize">{store.status}</span>
              </div>
            ))}
          </div>

          {/* Section 3: Admin Maintenance Actions */}
          <div className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-2xs space-y-3.5">
            <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3.5">
              <span className="grid size-8 place-items-center rounded-xl bg-amber-50 text-amber-600">
                <Zap size={16} />
              </span>
              <h2 className="text-[15.5px] font-semibold tracking-tight text-slate-900">
                Admin maintenance actions
              </h2>
            </div>
            <p className="text-[13px] text-slate-500">
              Trigger administrative provisioning or cache maintenance for this tenant instance.
            </p>
            <div className="grid gap-2.5 sm:grid-cols-3 pt-1">
              <button
                type="button"
                onClick={() => handleAdminAction("seed")}
                className="flex h-10 items-center justify-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50/70 px-3 text-[12.5px] font-semibold text-sky-800 hover:bg-sky-100 transition"
              >
                <RefreshCw size={14} />
                Re-seed Defaults
              </button>
              <button
                type="button"
                onClick={() => handleAdminAction("clear_cache")}
                className="flex h-10 items-center justify-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3 text-[12.5px] font-semibold text-indigo-800 hover:bg-indigo-100 transition"
              >
                <Cpu size={14} />
                Clear Cache
              </button>
              <button
                type="button"
                onClick={() => handleAdminAction("sync_catalog")}
                className="flex h-10 items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 text-[12.5px] font-semibold text-emerald-800 hover:bg-emerald-100 transition"
              >
                <Server size={14} />
                Sync GS1 Catalog
              </button>
            </div>
          </div>

          {/* Section 4: Users / Staff Table */}
          <div className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-2xs space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3.5">
              <div className="flex items-center gap-2.5">
                <span className="grid size-8 place-items-center rounded-xl bg-slate-100 text-slate-600">
                  <Users size={16} />
                </span>
                <h2 className="text-[15.5px] font-semibold tracking-tight text-slate-900">
                  Users &amp; staff accounts
                </h2>
              </div>
              <span className="text-[13px] text-slate-500 font-medium">
                {tenant.users.length} active login account{tenant.users.length === 1 ? "" : "s"}
              </span>
            </div>

            <div className="overflow-hidden rounded-xl border border-slate-200/80">
              <table className="w-full text-left text-[13px]">
                <thead className="bg-slate-50/80 text-[11.5px] font-semibold uppercase tracking-wider text-slate-500 border-b border-slate-100">
                  <tr>
                    <th className="px-4 py-3">User</th>
                    <th className="px-4 py-3">Email</th>
                    <th className="px-4 py-3">Role</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {tenant.users.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-50/60">
                      <td className="px-4 py-3 font-semibold text-slate-900 flex items-center gap-2.5">
                        <div className="flex size-8 items-center justify-center rounded-xl bg-indigo-50 text-indigo-700 font-semibold text-[12px]">
                          {u.name.charAt(0).toUpperCase()}
                        </div>
                        <span>{u.name}</span>
                      </td>
                      <td className="px-4 py-3 text-slate-600">{u.email}</td>
                      <td className="px-4 py-3">
                        <span className="rounded-lg bg-slate-100 px-2.5 py-0.5 text-[11.5px] font-semibold text-slate-700">
                          {u.role}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-emerald-700">
                          <span className="size-1.5 rounded-full bg-emerald-500" />
                          {u.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={handleImpersonate}
                          className="text-[12.5px] font-semibold text-accent hover:underline"
                        >
                          Login as user &rarr;
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Right Column (4 cols) */}
        <div className="space-y-6 lg:col-span-4">
          {/* Section: Domains Card */}
          <div className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-2xs space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3.5">
              <div className="flex items-center gap-2.5">
                <span className="grid size-8 place-items-center rounded-xl bg-sky-50 text-sky-600">
                  <Globe size={16} />
                </span>
                <h2 className="text-[15.5px] font-semibold tracking-tight text-slate-900">Domains</h2>
              </div>
              <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11.5px] font-semibold text-emerald-700 border border-emerald-200/60">
                1 Domain
              </span>
            </div>

            {/* Primary Subdomain */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2">
              <div className="flex items-center justify-between">
                <div className="font-semibold text-[13px] text-slate-900 flex items-center gap-1.5">
                  <ExternalLink size={14} className="text-slate-400" />
                  <span className="font-mono">{tenant.domain}</span>
                </div>
                <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                  Active
                </span>
              </div>
              <div className="flex items-center justify-between text-[12px] text-slate-500">
                <span>System Subdomain (SSL Managed)</span>
                <a
                  href={`/store/${tenant.slug}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-emerald-700 font-semibold hover:underline"
                >
                  Visit store &rarr;
                </a>
              </div>
            </div>

            {/* Custom Domain Section */}
            <div className="pt-3 border-t border-slate-100 space-y-2.5">
              <label className="block text-[11.5px] font-semibold uppercase tracking-wider text-slate-500">
                Custom domain mapping
              </label>
              {tenant.custom_domain ? (
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3.5 flex items-center justify-between text-[13px]">
                  <div>
                    <div className="font-semibold font-mono text-indigo-900">{tenant.custom_domain}</div>
                    <div className="text-[11.5px] text-slate-500">Saved on this account. Point the domain at the storefront host.</div>
                  </div>
                  <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                    Live
                  </span>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="e.g. store.brand.com"
                      value={editCustomDomain}
                      onChange={(e) => setEditCustomDomain(e.target.value)}
                      className="h-10 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 text-[13px] text-slate-900 outline-none focus:border-accent focus:bg-white"
                    />
                    <button
                      type="button"
                      onClick={handleSaveEdit}
                      className="h-10 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95"
                    >
                      Add
                    </button>
                  </div>
                  <p className="text-[12px] text-slate-400">
                    Add CNAME record pointing to{" "}
                    <code className="font-mono text-slate-600">
                      {brand.cname_target || brand.domain || "retail.sirixo.com"}
                    </code>
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Section: Database Configuration Card */}
          <div className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-2xs space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3.5">
              <div className="flex items-center gap-2.5">
                <span className="grid size-8 place-items-center rounded-xl bg-emerald-50 text-emerald-600">
                  <Database size={16} />
                </span>
                <h2 className="text-[15.5px] font-semibold tracking-tight text-slate-900">
                  Database configuration
                </h2>
              </div>
              <button
                type="button"
                onClick={handleTestDb}
                disabled={dbTesting}
                className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-slate-200 px-2.5 text-[12px] font-semibold text-slate-700 hover:bg-slate-50 shadow-2xs"
              >
                <RefreshCw size={12} className={dbTesting ? "animate-spin" : ""} />
                Test
              </button>
            </div>

            <div className="rounded-xl bg-emerald-50/70 border border-emerald-200/60 p-2.5 text-[12.5px] font-semibold text-emerald-800 flex items-center gap-2">
              <CheckCircle2 size={14} className="text-emerald-600" />
              <span>{tenant.db_config.status}</span>
            </div>

            <div className="space-y-2 text-[13px] divide-y divide-slate-100">
              <div className="flex items-center justify-between py-2">
                <span className="font-semibold text-slate-400 text-[11.5px]">ENGINE</span>
                <span className="font-mono font-medium text-slate-800">{tenant.db_config.engine}</span>
              </div>
              <div className="flex items-center justify-between py-2">
                <span className="font-semibold text-slate-400 text-[11.5px]">DB NAME</span>
                <span className="font-mono font-medium text-slate-800">{tenant.db_config.name}</span>
              </div>
              {tenant.db_config.host ? (
                <div className="flex items-center justify-between py-2">
                  <span className="font-semibold text-slate-400 text-[11.5px]">DB HOST</span>
                  <span className="font-mono font-medium text-slate-800">{tenant.db_config.host}{tenant.db_config.port ? `:${tenant.db_config.port}` : ""}</span>
                </div>
              ) : null}
              {tenant.db_config.username ? (
                <div className="flex items-center justify-between py-2">
                  <span className="font-semibold text-slate-400 text-[11.5px]">DB USERNAME</span>
                  <span className="font-mono text-slate-800">{tenant.db_config.username}</span>
                </div>
              ) : null}
            </div>
          </div>

          {/* Section: Linked Organization (if any) */}
          <div className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-2xs space-y-3.5">
            <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3.5">
              <span className="grid size-8 place-items-center rounded-xl bg-violet-50 text-violet-600">
                <Building2 size={16} />
              </span>
              <h2 className="text-[15.5px] font-semibold tracking-tight text-slate-900">
                Parent organization
              </h2>
            </div>
            {tenant.organization ? (
              <div className="rounded-xl border border-violet-200 bg-violet-50/50 p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="font-semibold text-[13.5px] text-violet-950">{tenant.organization.name}</div>
                  <span className="rounded-full bg-violet-100 px-2.5 py-0.5 text-[11px] font-semibold text-violet-800">
                    Linked holding
                  </span>
                </div>
                <div className="text-[12.5px] text-violet-700">
                  Slug: <span className="font-mono font-semibold">{tenant.organization.slug}</span>
                </div>
                <Link
                  href={`/organizations/${tenant.organization.id}`}
                  className="text-[13px] font-semibold text-violet-700 hover:underline block pt-1"
                >
                  View organization hub &rarr;
                </Link>
              </div>
            ) : (
              <div className="text-[13px] text-slate-500 space-y-2">
                <p>This store operates as an independent standalone merchant business.</p>
                <Link
                  href="/organizations"
                  className="inline-flex items-center gap-1 text-[13px] font-semibold text-accent hover:underline"
                >
                  <Plus size={13} /> Link to an Enterprise Organization
                </Link>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Section: Business Modules Per-Store Overrides */}
      <div className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-2xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-3">
            <span className="grid size-9 place-items-center rounded-xl bg-indigo-50 text-indigo-600">
              <Layers size={18} />
            </span>
            <div>
              <h2 className="text-[15.5px] font-semibold tracking-tight text-slate-900">
                Business Modules Overrides
              </h2>
              <p className="text-[12.5px] text-slate-500">
                Override global platform defaults for this tenant only. Changes apply immediately in Store Console and Storefront.
              </p>
            </div>
          </div>
          <Link
            href="/modules"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-[12.5px] font-semibold text-slate-700 hover:bg-slate-50"
          >
            Manage Global Defaults &rarr;
          </Link>
        </div>

        <TenantModulesEditor
          tenantId={tenant.id}
          compact
        />
      </div>

      {/* Edit Store Modal */}
      {editModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="relative w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3.5">
              <h3 className="text-[16px] font-semibold text-slate-900">Edit store details</h3>
              <button
                type="button"
                onClick={() => setEditModal(false)}
                className="text-slate-400 hover:text-slate-700 p-1.5 rounded-xl hover:bg-slate-100"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="space-y-4 text-[13px]">
              <div>
                <label className="block text-[13px] font-medium text-slate-700 mb-1.5">
                  Business name *
                </label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="h-10 w-full rounded-xl border border-slate-200 px-3 text-[13.5px] outline-none focus:border-accent"
                />
              </div>

              <div>
                <label className="block text-[13px] font-medium text-slate-700 mb-1.5">
                  Legal entity name
                </label>
                <input
                  type="text"
                  value={editLegalName}
                  onChange={(e) => setEditLegalName(e.target.value)}
                  className="h-10 w-full rounded-xl border border-slate-200 px-3 text-[13.5px] outline-none focus:border-accent"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-[13px] font-medium text-slate-700 mb-1.5">
                    Owner email *
                  </label>
                  <input
                    type="email"
                    required
                    value={editEmail}
                    onChange={(e) => setEditEmail(e.target.value)}
                    className="h-10 w-full rounded-xl border border-slate-200 px-3 text-[13.5px] outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="block text-[13px] font-medium text-slate-700 mb-1.5">
                    Contact phone
                  </label>
                  <input
                    type="text"
                    value={editPhone}
                    onChange={(e) => setEditPhone(e.target.value)}
                    className="h-10 w-full rounded-xl border border-slate-200 px-3 text-[13.5px] outline-none focus:border-accent"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[13px] font-medium text-slate-700 mb-1.5">
                  GSTIN / Tax ID
                </label>
                <input
                  type="text"
                  value={editGstin}
                  onChange={(e) => setEditGstin(e.target.value.toUpperCase())}
                  className="h-10 w-full font-mono uppercase rounded-xl border border-slate-200 px-3 text-[13.5px] outline-none focus:border-accent"
                />
              </div>

              <div>
                <label className="block text-[13px] font-medium text-slate-700 mb-1.5">
                  Custom domain mapping (optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. store.brand.com"
                  value={editCustomDomain}
                  onChange={(e) => setEditCustomDomain(e.target.value)}
                  className="h-10 w-full rounded-xl border border-slate-200 px-3 text-[13.5px] outline-none focus:border-accent"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100">
                <Button variant="secondary" onClick={() => setEditModal(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={isSubmitting}>
                  {isSubmitting ? "Saving..." : "Save changes"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="relative w-full max-w-md rounded-2xl border border-red-200 bg-white p-6 shadow-2xl space-y-4 animate-in fade-in zoom-in-95">
            <div className="flex items-center gap-3 text-red-600">
              <div className="flex size-10 items-center justify-center rounded-xl bg-red-100 text-red-600">
                <Trash2 size={20} />
              </div>
              <div>
                <h3 className="text-base font-semibold text-slate-900">Delete Store Workspace</h3>
                <p className="text-xs text-slate-500">Irreversible Action</p>
              </div>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Are you sure you want to permanently delete <strong>{tenant.name}</strong>? All store items, sales logs, and terminal pairings will be archived and inaccessible.
            </p>

            <div className="space-y-1.5">
              <label className="block text-[11px] font-semibold text-slate-600">
                Please type <span className="font-mono font-semibold text-red-700">{tenant.slug}</span> to confirm:
              </label>
              <input
                type="text"
                value={deleteConfirmationInput}
                onChange={(e) => setDeleteConfirmationInput(e.target.value)}
                placeholder={tenant.slug}
                className="w-full font-mono rounded-lg border border-red-300 bg-red-50/40 px-3 py-2 text-xs outline-none focus:border-red-600"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <Button variant="secondary" onClick={() => setDeleteModal(false)}>
                Cancel
              </Button>
              <button
                type="button"
                disabled={deleteConfirmationInput.trim() !== tenant.slug || isSubmitting}
                onClick={handleDelete}
                className="inline-flex h-9 items-center justify-center rounded-lg bg-red-600 px-4 text-xs font-semibold text-white transition hover:bg-red-700 disabled:opacity-50"
              >
                {isSubmitting ? "Deleting..." : "Confirm & Delete"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
