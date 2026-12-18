"use client";

import { Button, DatePicker, StatusBadge, confirmAction, notify } from "@selfx/ui";
import { formatInr } from "@selfx/types";
import {
  ArrowLeft,
  Building2,
  Calendar,
  Check,
  Copy,
  CreditCard,
  Crown,
  ExternalLink,
  Gift,
  KeyRound,
  Link2,
  Mail,
  MapPin,
  MoreHorizontal,
  Pencil,
  Plus,
  Power,
  Receipt,
  RefreshCw,
  Search,
  Store,
  Trash2,
  Unlink,
  User,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, extractApiError, resolveConsolePath, resolveStorefrontPath, warmCsrf } from "../../../lib/api";

type MemberTenant = {
  id: string;
  name: string;
  legal_name?: string;
  slug: string;
  email: string;
  status: string;
  plan?: string | null;
  location_label?: string;
  domain: string;
  stores_count: number;
  items_count?: number;
  orders_count: number;
};

type PlanOption = {
  id: string;
  code: string;
  name: string;
  target_kind?: string;
  prices?: { cycle: string; amount_paise: number }[];
};

type OrgDetail = {
  id: string;
  name: string;
  legal_name?: string | null;
  org_type?: string;
  slug: string;
  email: string;
  phone?: string | null;
  gstin?: string | null;
  status: string;
  kind?: string;
  billing_mode: "organization_pays" | "vendor_pays" | "hybrid";
  access_method?: string;
  subdomain?: string | null;
  domain: string;
  active_storefront_url?: string;
  custom_domain?: string | null;
  settings?: {
    org_type?: string;
    storefront?: { address?: string; city?: string };
  };
  owner?: { id?: string; name?: string; email?: string; phone?: string | null };
  subscription: {
    status: string | null;
    plan_name: string | null;
    plan_code: string | null;
    amount: number;
    cycle: string | null;
    lifetime_free?: boolean;
    trial_ends_at?: string | null;
    current_period_end?: string | null;
    renews_at: string | null;
  };
  billing?: {
    invoiced_paise: number;
    collected_paise: number;
    outstanding_paise: number;
    invoices: { id: string; number: string; status: string; total_paise: number; created_at?: string }[];
  };
  usage_limits: {
    stores: { current: number; limit: number | string | null };
    products?: { current: number; limit: number | string | null };
    users: { current: number; limit: number | string | null };
    orders_per_month?: { current: number; limit: number | string | null };
  };
  locations_count?: number;
  hq_members_count?: number;
  member_tenants: MemberTenant[];
};

type AvailableTenant = {
  id: string;
  name: string;
  slug: string;
  email: string;
  status: string;
};

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0]![0]}${parts[1]![0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase() || "OR";
}

function pctBar(current: number, limit: number | string | null | undefined): number {
  if (typeof limit !== "number" || limit <= 0) return 0;
  return Math.min(100, Math.round((current / limit) * 100));
}

export default function OrganizationDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = params?.id as string;

  const [org, setOrg] = useState<OrgDetail | null>(null);
  const [plans, setPlans] = useState<PlanOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Link store modal (Q2: Link & Unlink directly on organization view page)
  const [linkOpen, setLinkOpen] = useState(false);
  const [available, setAvailable] = useState<AvailableTenant[]>([]);
  const [linkSearch, setLinkSearch] = useState("");
  const [linkingId, setLinkingId] = useState<string | null>(null);

  // Owner credentials modal (Image 1)
  const [ownerModalOpen, setOwnerModalOpen] = useState(false);
  const [ownerName, setOwnerName] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [ownerPassword, setOwnerPassword] = useState("");

  // Edit org details modal
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editName, setEditName] = useState("");
  const [editLegal, setEditLegal] = useState("");
  const [editType, setEditType] = useState("Retail Hub");
  const [editBillingMode, setEditBillingMode] = useState<"organization_pays" | "vendor_pays" | "hybrid">("organization_pays");
  const [editAddress, setEditAddress] = useState("");

  // Subscription plan & trial/access state (Image 1)
  const [selectedPlanCode, setSelectedPlanCode] = useState("");
  const [selectedCycle, setSelectedCycle] = useState<"monthly" | "annual">("monthly");
  const [trialEndsAt, setTrialEndsAt] = useState("");
  const [orderCapOverride, setOrderCapOverride] = useState("");

  // Record payment modal (Image 1)
  const [payModalOpen, setPayModalOpen] = useState(false);
  const [utrRef, setUtrRef] = useState("");

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      const [orgRes, plansRes] = await Promise.all([
        api<{ data: OrgDetail }>(`/api/v1/platform/tenants/${id}`),
        api<{ data: PlanOption[] }>("/api/v1/platform/plans").catch(() => ({ data: [] })),
      ]);
      const d = orgRes.data;
      setOrg(d);
      setPlans((plansRes.data ?? []).filter((p) => p.target_kind === "organization" || !p.target_kind));
      setSelectedPlanCode(d.subscription.plan_code || "");
      setSelectedCycle(d.subscription.cycle === "annual" || d.subscription.cycle === "yearly" ? "annual" : "monthly");
      setTrialEndsAt(d.subscription.trial_ends_at || "");
      const ordLimit = d.usage_limits.orders_per_month?.limit;
      setOrderCapOverride(typeof ordLimit === "number" ? String(ordLimit) : "");
      setOwnerName(d.owner?.name || d.name);
      setOwnerEmail(d.owner?.email || d.email);
      setEditName(d.name);
      setEditLegal(d.legal_name || "");
      setEditType(d.org_type || d.settings?.org_type || "Retail Hub");
      setEditBillingMode(d.billing_mode || "organization_pays");
      setEditAddress(d.settings?.storefront?.address || "");
    } catch (err) {
      setError(extractApiError(err, "Failed to load organization details.").message);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function openLinkModal() {
    setLinkOpen(true);
    try {
      const res = await api<{ data: AvailableTenant[] }>(`/api/v1/platform/tenants/${id}/available-tenants`);
      setAvailable(res.data ?? []);
    } catch (err) {
      notify.error(extractApiError(err, "Could not load available stores.").message);
    }
  }

  async function handleLinkStore(storeTenantId: string) {
    setLinkingId(storeTenantId);
    try {
      await warmCsrf();
      await api(`/api/v1/platform/tenants/${id}/link-tenant`, {
        method: "POST",
        body: JSON.stringify({ tenant_id: storeTenantId }),
      });
      notify.success("Member store linked to organization.");
      setLinkOpen(false);
      await load();
    } catch (err) {
      notify.error(extractApiError(err, "Could not link store.").message);
    } finally {
      setLinkingId(null);
    }
  }

  async function handleUnlinkStore(member: MemberTenant) {
    const confirmed = await confirmAction({
      title: "Unlink member store?",
      message: `Unlink "${member.name}" from ${org?.name}? Its governance restrictions will also be cleared.`,
      confirmLabel: "Unlink",
      tone: "warning",
    });
    if (!confirmed) return;
    setBusyAction(`unlink-${member.id}`);
    try {
      await warmCsrf();
      await api(`/api/v1/platform/tenants/${id}/unlink-tenant/${member.id}`, { method: "POST" });
      notify.success(`Unlinked "${member.name}".`);
      await load();
    } catch (err) {
      notify.error(extractApiError(err, "Could not unlink store.").message);
    } finally {
      setBusyAction(null);
    }
  }

  async function handleImpersonate() {
    if (!org) return;
    setBusyAction("impersonate");
    try {
      await warmCsrf();
      const res = await api<{ data: { ticket: string } }>(`/api/v1/platform/tenants/${org.id}/impersonate`, {
        method: "POST",
      });
      window.location.href = resolveConsolePath(`/impersonate?ticket=${encodeURIComponent(res.data.ticket)}`);
    } catch (err) {
      notify.error(extractApiError(err, "Impersonation failed.").message);
      setBusyAction(null);
    }
  }

  async function handleSuspendToggle() {
    if (!org) return;
    const isSusp = org.status === "suspended";
    const confirmed = await confirmAction({
      title: isSusp ? "Reactivate organization?" : "Suspend organization?",
      message: isSusp
        ? `Reactivate ${org.name}?`
        : `Suspend ${org.name}? Its storefront will go offline immediately.`,
      confirmLabel: isSusp ? "Reactivate" : "Suspend",
      tone: isSusp ? "primary" : "danger",
    });
    if (!confirmed) return;
    setBusyAction("status");
    try {
      await warmCsrf();
      await api(`/api/v1/platform/tenants/${org.id}/${isSusp ? "reactivate" : "suspend"}`, { method: "POST" });
      notify.success(isSusp ? "Organization reactivated." : "Organization suspended.");
      setMenuOpen(false);
      await load();
    } catch (err) {
      notify.error(extractApiError(err, "Status update failed.").message);
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDeleteOrg() {
    if (!org) return;
    const confirmed = await confirmAction({
      title: "Archive organization?",
      message: `Archive organization "${org.name}"?`,
      confirmLabel: "Archive",
      tone: "danger",
    });
    if (!confirmed) return;
    setBusyAction("delete");
    try {
      await warmCsrf();
      await api(`/api/v1/platform/tenants/${org.id}`, { method: "DELETE" });
      notify.success("Organization archived.");
      router.push("/organizations");
    } catch (err) {
      notify.error(extractApiError(err, "Delete failed.").message);
      setBusyAction(null);
    }
  }

  async function handleUpdateOwner(e: FormEvent) {
    e.preventDefault();
    setBusyAction("owner");
    try {
      await warmCsrf();
      await api(`/api/v1/platform/tenants/${id}/owner-credentials`, {
        method: "POST",
        body: JSON.stringify({
          name: ownerName.trim() || undefined,
          email: ownerEmail.trim() || undefined,
          password: ownerPassword.trim() || undefined,
        }),
      });
      notify.success("Owner login credentials updated.");
      setOwnerPassword("");
      setOwnerModalOpen(false);
      await load();
    } catch (err) {
      notify.error(extractApiError(err, "Failed to update owner login.").message);
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSaveDetails(e: FormEvent) {
    e.preventDefault();
    setBusyAction("details");
    try {
      await warmCsrf();
      await api(`/api/v1/platform/tenants/${id}`, {
        method: "PUT",
        body: JSON.stringify({
          name: editName.trim(),
          legal_name: editLegal.trim() || null,
          billing_mode: editBillingMode,
          settings: {
            org_type: editType,
            storefront: { address: editAddress.trim() },
          },
        }),
      });
      notify.success("Organization details updated.");
      setEditModalOpen(false);
      await load();
    } catch (err) {
      notify.error(extractApiError(err, "Failed to save organization details.").message);
    } finally {
      setBusyAction(null);
    }
  }

  async function handleUpdatePlanAndAccess() {
    if (!org) return;
    setBusyAction("plan");
    try {
      await warmCsrf();
      if (selectedPlanCode && (selectedPlanCode !== org.subscription.plan_code || selectedCycle !== org.subscription.cycle)) {
        await api(`/api/v1/platform/tenants/${org.id}/change-plan`, {
          method: "POST",
          body: JSON.stringify({ plan_code: selectedPlanCode, cycle: selectedCycle }),
        });
      }
      await api(`/api/v1/platform/tenants/${org.id}/billing-action`, {
        method: "POST",
        body: JSON.stringify({
          action: "update_access",
          trial_ends_at: trialEndsAt || null,
          max_orders_override: orderCapOverride.trim() !== "" ? Number(orderCapOverride) : undefined,
        }),
      });
      notify.success("Subscription plan and access controls updated.");
      await load();
    } catch (err) {
      notify.error(extractApiError(err, "Could not update subscription.").message);
    } finally {
      setBusyAction(null);
    }
  }

  async function handleBillingAction(action: "extend_trial" | "extend_period" | "lifetime_free", extra: Record<string, unknown> = {}) {
    if (!org) return;
    if (action === "lifetime_free") {
      const confirmed = await confirmAction({
        title: "Grant lifetime free access?",
        message: `Grant permanent lifetime free access to ${org.name}?`,
        confirmLabel: "Grant Access",
        tone: "warning",
      });
      if (!confirmed) return;
    }
    setBusyAction(`bill-${action}`);
    try {
      await warmCsrf();
      await api(`/api/v1/platform/tenants/${org.id}/billing-action`, {
        method: "POST",
        body: JSON.stringify({ action, ...extra }),
      });
      notify.success("Billing action applied.");
      await load();
    } catch (err) {
      notify.error(extractApiError(err, "Billing action failed.").message);
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRecordPayment(e: FormEvent) {
    e.preventDefault();
    if (!org) return;
    setBusyAction("payment");
    try {
      await warmCsrf();
      await api(`/api/v1/platform/tenants/${org.id}/record-payment`, {
        method: "POST",
        body: JSON.stringify({ utr: utrRef.trim() || null }),
      });
      notify.success("Offline payment recorded and invoice marked paid.");
      setUtrRef("");
      setPayModalOpen(false);
      await load();
    } catch (err) {
      notify.error(extractApiError(err, "Could not record payment.").message);
    } finally {
      setBusyAction(null);
    }
  }

  if (loading) {
    return (
      <div className="space-y-4 pb-12 animate-pulse">
        <div className="h-28 rounded-2xl border border-line bg-surface" />
        <div className="grid grid-cols-3 gap-4">
          <div className="h-20 rounded-2xl border border-line bg-surface" />
          <div className="h-20 rounded-2xl border border-line bg-surface" />
          <div className="h-20 rounded-2xl border border-line bg-surface" />
        </div>
        <div className="h-64 rounded-2xl border border-line bg-surface" />
      </div>
    );
  }

  if (error || !org) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50/70 p-6 text-center dark:border-rose-900/60 dark:bg-rose-950/30">
        <p className="text-sm font-semibold text-ink">{error || "Organization not found."}</p>
        <Link href="/organizations" className="mt-4 inline-block">
          <Button variant="secondary" className="cursor-pointer">Back to organizations</Button>
        </Link>
      </div>
    );
  }

  const storefrontHref = resolveStorefrontPath(`/org/${encodeURIComponent(org.slug)}`);
  const storesCurrent = org.usage_limits.stores?.current ?? org.member_tenants.length;
  const storesLimit = org.usage_limits.stores?.limit;
  const itemsCurrent = org.usage_limits.products?.current ?? 0;
  const itemsLimit = org.usage_limits.products?.limit;
  const filteredAvailable = available.filter((t) =>
    `${t.name} ${t.slug} ${t.email}`.toLowerCase().includes(linkSearch.trim().toLowerCase()),
  );

  return (
    <div className="space-y-6 pb-14">
      <Link
        href="/organizations"
        className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-muted transition hover:text-ink"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Organizations
      </Link>

      {/* Top Organization Identity Header (Image 1) */}
      <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <span className="grid size-13 shrink-0 place-items-center rounded-2xl bg-sky-600 text-lg font-bold text-white shadow-xs">
              {initials(org.name)}
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-bold tracking-tight text-ink">{org.name}</h1>
                <StatusBadge status={org.status || "active"} />
              </div>
              <p className="mt-0.5 text-xs text-muted">
                <span className="font-mono">/{org.slug}</span> · {org.email}
              </p>
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                  {org.subscription.lifetime_free ? "Lifetime Free" : org.subscription.status === "trialing" ? "Trialing" : "Active (Paid)"}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border border-line bg-bg px-2.5 py-0.5 text-[11px] font-semibold text-ink">
                  <CreditCard className="h-3 w-3 text-muted" />
                  {org.subscription.plan_name || "Organization Plan"}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border border-line bg-bg px-2.5 py-0.5 text-[11px] font-medium text-muted">
                  <Building2 className="h-3 w-3" />
                  {org.org_type || "Retail Hub"}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2.5 py-0.5 text-[11px] font-semibold text-accent">
                  {org.billing_mode.replace(/_/g, " ")}
                </span>
              </div>
            </div>
          </div>

          <div className="relative flex flex-wrap items-center gap-2">
            <Button
              variant="primary"
              size="sm"
              disabled={busyAction === "impersonate" || org.status === "suspended"}
              onClick={() => void handleImpersonate()}
              className="cursor-pointer"
            >
              <User className="h-3.5 w-3.5" />
              {busyAction === "impersonate" ? "Opening..." : "Impersonate owner"}
            </Button>
            <a
              href={storefrontHref}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink transition hover:border-accent/40"
            >
              <ExternalLink className="h-3.5 w-3.5 text-muted" />
              Storefront
            </a>
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              className="grid size-8.5 cursor-pointer place-items-center rounded-xl border border-line bg-surface text-muted hover:text-ink"
              aria-label="More actions"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
            {menuOpen ? (
              <div className="absolute right-0 top-10 z-20 w-48 rounded-xl border border-line bg-surface p-1.5 shadow-lg">
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    setEditModalOpen(true);
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-ink hover:bg-bg"
                >
                  <Pencil className="h-3.5 w-3.5 text-muted" />
                  Edit details
                </button>
                <button
                  type="button"
                  onClick={() => void handleSuspendToggle()}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-amber-700 hover:bg-amber-50 dark:text-amber-300 dark:hover:bg-amber-950/40"
                >
                  <Power className="h-3.5 w-3.5" />
                  {org.status === "suspended" ? "Reactivate" : "Suspend"}
                </button>
                <button
                  type="button"
                  onClick={() => void handleDeleteOrg()}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Archive organization
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </section>

      {/* 3 Compact KPI Chips (Image 1) */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="flex items-center gap-3.5 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
          <span className="grid size-10 place-items-center rounded-xl bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-400">
            <Store className="h-4.5 w-4.5" />
          </span>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Member Stores</p>
            <p className="text-lg font-bold tabular-nums text-ink">
              {storesCurrent}
              {storesLimit ? <span className="text-sm font-medium text-muted"> / {storesLimit}</span> : null}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3.5 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
          <span className="grid size-10 place-items-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400">
            <MapPin className="h-4.5 w-4.5" />
          </span>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Locations</p>
            <p className="text-lg font-bold tabular-nums text-ink">{org.locations_count ?? 0}</p>
          </div>
        </div>
        <div className="flex items-center gap-3.5 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
          <span className="grid size-10 place-items-center rounded-xl bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-400">
            <Users className="h-4.5 w-4.5" />
          </span>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">HQ Members</p>
            <p className="text-lg font-bold tabular-nums text-ink">{org.hq_members_count ?? 1}</p>
          </div>
        </div>
      </div>

      {/* Member Stores Section (Image 1 + Q2: Link & Unlink directly here!) */}
      <section className="space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="grid size-9 place-items-center rounded-xl bg-bg text-ink">
              <Store className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-ink">Member stores</h2>
              <p className="text-xs text-muted">Retail stores operating under this organization.</p>
            </div>
          </div>
          <Button variant="secondary" size="sm" onClick={() => void openLinkModal()} className="cursor-pointer">
            <Plus className="h-3.5 w-3.5" />
            Link store
          </Button>
        </div>

        {org.member_tenants.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line p-8 text-center">
            <p className="text-xs font-semibold text-ink">No member stores linked yet</p>
            <p className="mt-1 text-xs text-muted">Link an existing standalone store or let the organization owner onboard new stores.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {org.member_tenants.map((m) => (
              <div key={m.id} className="rounded-2xl border border-line bg-bg/40 p-4">
                <div className="flex items-start gap-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-surface text-xs font-bold text-ink">
                    {initials(m.name)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h3 className="truncate text-sm font-bold text-ink">{m.name}</h3>
                      <StatusBadge status={m.status || "active"} />
                    </div>
                    <p className="truncate text-[11px] text-muted">{m.location_label || `/${m.slug}`}</p>
                  </div>
                </div>
                <div className="mt-3 grid grid-cols-2 divide-x divide-line rounded-xl border border-line bg-surface py-2 text-center">
                  <div>
                    <p className="text-sm font-bold tabular-nums text-ink">{m.stores_count}</p>
                    <p className="text-[10px] font-semibold uppercase text-muted">Locations</p>
                  </div>
                  <div>
                    <p className="text-sm font-bold tabular-nums text-ink">{m.orders_count.toLocaleString("en-IN")}</p>
                    <p className="text-[10px] font-semibold uppercase text-muted">Orders</p>
                  </div>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <Link
                    href={`/tenants/${m.id}`}
                    className="inline-flex h-8 cursor-pointer items-center justify-center rounded-xl border border-line bg-surface text-xs font-semibold text-ink transition hover:border-accent/40"
                  >
                    View
                  </Link>
                  <button
                    type="button"
                    disabled={busyAction === `unlink-${m.id}`}
                    onClick={() => void handleUnlinkStore(m)}
                    className="inline-flex h-8 cursor-pointer items-center justify-center gap-1 rounded-xl border border-rose-200 bg-rose-50/70 text-xs font-semibold text-rose-600 transition hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
                  >
                    <Unlink className="h-3 w-3" />
                    Unlink
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Organization Details + Owner Account Side-by-Side (Image 1) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <span className="grid size-8 place-items-center rounded-xl bg-bg text-ink">
                <Building2 className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-sm font-bold text-ink">Organization details</h2>
                <p className="text-xs text-muted">Type, storefront link, address, and billing mode.</p>
              </div>
            </div>
            <Button variant="secondary" size="sm" onClick={() => setEditModalOpen(true)} className="cursor-pointer">
              <Pencil className="h-3.5 w-3.5" />
              Edit
            </Button>
          </div>
          <div className="grid grid-cols-2 gap-4 text-xs">
            <div>
              <p className="text-[10.5px] font-bold uppercase text-muted">Organization Type</p>
              <p className="mt-1 font-semibold text-ink">{org.org_type || "Retail Hub"}</p>
            </div>
            <div>
              <p className="text-[10.5px] font-bold uppercase text-muted">Storefront URL</p>
              <div className="mt-1 flex items-center gap-1.5">
                <span className="truncate font-mono text-ink">{org.active_storefront_url || `/org/${org.slug}`}</span>
                <button
                  type="button"
                  onClick={async () => {
                    await navigator.clipboard.writeText(org.active_storefront_url || storefrontHref);
                    notify.success("Storefront URL copied.");
                  }}
                  className="cursor-pointer text-muted hover:text-ink"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <div className="col-span-2 rounded-xl border border-line bg-bg/50 px-3 py-2.5 text-muted">
              <span className="inline-flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5 shrink-0" />
                {org.settings?.storefront?.address || "No street address set yet"}
              </span>
            </div>
            <div>
              <p className="text-[10.5px] font-bold uppercase text-muted">Billing Mode</p>
              <p className="mt-1 font-semibold capitalize text-ink">{org.billing_mode.replace(/_/g, " ")}</p>
            </div>
            <div>
              <p className="text-[10.5px] font-bold uppercase text-muted">Subscription</p>
              <p className="mt-1 font-semibold text-ink">{org.subscription.plan_name || "No plan"}</p>
            </div>
          </div>
        </section>

        <section className="space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div className="flex items-center gap-2.5">
            <span className="grid size-8 place-items-center rounded-xl bg-bg text-ink">
              <User className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-ink">Owner account</h2>
              <p className="text-xs text-muted">Primary organization owner credentials. Used when impersonating.</p>
            </div>
          </div>
          <div className="rounded-xl border border-line bg-bg/50 p-4">
            <p className="text-sm font-bold text-ink">{org.owner?.name || org.name}</p>
            <p className="mt-1 flex items-center gap-1.5 text-xs text-muted">
              <Mail className="h-3.5 w-3.5 text-accent" />
              {org.owner?.email || org.email}
            </p>
          </div>
          <Button variant="secondary" size="sm" onClick={() => setOwnerModalOpen(true)} className="cursor-pointer">
            <KeyRound className="h-3.5 w-3.5" />
            Update owner login
          </Button>
        </section>
      </div>

      {/* Subscription & Trial/Access Card (Image 1) */}
      <section className="space-y-5 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
        <div className="flex items-center gap-2.5">
          <span className="grid size-8 place-items-center rounded-xl bg-bg text-ink">
            <CreditCard className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-sm font-bold text-ink">Subscription</h2>
            <p className="text-xs text-muted">Current organization plan, usage bars, and direct plan/trial adjustments.</p>
          </div>
        </div>

        <div className="rounded-2xl border border-line bg-bg/40 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={org.subscription.status || "active"} />
            <span className="rounded-full border border-line bg-surface px-2.5 py-0.5 text-[11px] font-semibold capitalize text-muted">
              {org.subscription.cycle || "monthly"}
            </span>
            {org.subscription.renews_at ? (
              <span className="text-xs text-muted">Renews: {org.subscription.renews_at}</span>
            ) : null}
          </div>
          <p className="mt-2 text-lg font-bold text-ink">{org.subscription.plan_name || "Organization Plan"}</p>
          <p className="text-xs text-muted">
            {org.subscription.amount > 0 ? `₹${org.subscription.amount.toLocaleString("en-IN")} / ${org.subscription.cycle || "month"}` : "Free / Custom"}
          </p>

          <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="rounded-xl border border-line bg-surface p-3.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold uppercase text-muted">Member Stores</span>
                <span className="font-bold tabular-nums text-ink">
                  {storesCurrent} / {storesLimit ?? "∞"}
                </span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-bg">
                <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${pctBar(storesCurrent, storesLimit)}%` }} />
              </div>
            </div>
            <div className="rounded-xl border border-line bg-surface p-3.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold uppercase text-muted">Active Items</span>
                <span className="font-bold tabular-nums text-ink">
                  {itemsCurrent} / {itemsLimit ?? "∞"}
                </span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-bg">
                <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${pctBar(itemsCurrent, itemsLimit)}%` }} />
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <div className="space-y-3 lg:col-span-2">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold text-ink">Change plan</p>
              <div className="inline-flex rounded-lg border border-line bg-bg p-0.5 text-xs">
                {(["monthly", "annual"] as const).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setSelectedCycle(c)}
                    className={`cursor-pointer rounded-md px-2.5 py-1 font-semibold capitalize ${selectedCycle === c ? "bg-surface text-ink shadow-2xs" : "text-muted"}`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {plans.map((p) => {
                const chosen = selectedPlanCode === p.code;
                const priceRow = p.prices?.find((pr) => pr.cycle === selectedCycle) ?? p.prices?.[0];
                return (
                  <button
                    key={p.code}
                    type="button"
                    onClick={() => setSelectedPlanCode(p.code)}
                    className={`flex cursor-pointer flex-col justify-between rounded-2xl border p-4 text-left transition ${
                      chosen ? "border-accent bg-accent-soft/40 ring-1 ring-accent/30" : "border-line bg-bg/40 hover:border-accent/40"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-bold text-ink">{p.name}</span>
                      {chosen ? (
                        <span className="grid size-5 place-items-center rounded-full bg-accent text-white">
                          <Check className="h-3 w-3" />
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-3 text-base font-bold tabular-nums text-ink">
                      {priceRow ? `${formatInr(priceRow.amount_paise)} / ${priceRow.cycle}` : "Custom pricing"}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-3 rounded-2xl border border-line bg-bg/40 p-4">
            <p className="text-xs font-bold text-ink">Trial & access</p>
            <div>
              <label className="mb-1 block text-[11.5px] font-semibold text-muted">Trial ends on</label>
              <DatePicker value={trialEndsAt} onChange={setTrialEndsAt} placeholder="No trial end date" />
            </div>
            <div>
              <label className="mb-1 block text-[11.5px] font-semibold text-muted">Monthly orders limit override</label>
              <input
                type="number"
                value={orderCapOverride}
                onChange={(e) => setOrderCapOverride(e.target.value)}
                placeholder="Leave blank for plan default"
                className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
              />
            </div>
            <Button
              variant="primary"
              className="w-full cursor-pointer justify-center"
              disabled={busyAction === "plan"}
              onClick={() => void handleUpdatePlanAndAccess()}
            >
              {busyAction === "plan" ? "Updating..." : "Update plan"}
            </Button>
          </div>
        </div>
      </section>

      {/* Billing Tools Card (Image 1) */}
      <section className="space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
        <div className="flex items-center gap-2.5">
          <span className="grid size-8 place-items-center rounded-xl bg-bg text-ink">
            <Receipt className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-sm font-bold text-ink">Billing tools</h2>
            <p className="text-xs text-muted">Record offline payments, extend trials or billing periods, and grant lifetime access.</p>
          </div>
        </div>

        {/* Record Payment Banner */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4 dark:border-emerald-900/60 dark:bg-emerald-950/25">
          <div>
            <p className="text-xs font-bold text-emerald-900 dark:text-emerald-200">Record offline payment</p>
            <p className="mt-0.5 text-xs text-muted">Log a bank transfer, UPI, or cheque payment and generate a paid GST invoice.</p>
          </div>
          <Button variant="primary" size="sm" onClick={() => setPayModalOpen(true)} className="cursor-pointer">
            Record payment
          </Button>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="flex flex-col justify-between rounded-2xl border border-line bg-bg/40 p-4">
            <div>
              <p className="flex items-center gap-1.5 text-xs font-bold text-ink">
                <Calendar className="h-3.5 w-3.5 text-amber-600" />
                Extend trial
              </p>
              <p className="mt-1 text-xs text-muted">Add trial days from today or the current trial end date.</p>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {[7, 14, 30].map((days) => (
                <Button
                  key={days}
                  variant="secondary"
                  size="sm"
                  disabled={busyAction === "bill-extend_trial"}
                  onClick={() => void handleBillingAction("extend_trial", { days })}
                  className="cursor-pointer"
                >
                  +{days} days
                </Button>
              ))}
            </div>
          </div>

          <div className="flex flex-col justify-between rounded-2xl border border-line bg-bg/40 p-4">
            <div>
              <p className="flex items-center gap-1.5 text-xs font-bold text-ink">
                <RefreshCw className="h-3.5 w-3.5 text-sky-600" />
                Extend period
              </p>
              <p className="mt-1 text-xs text-muted">Add one complimentary billing cycle to the active subscription.</p>
            </div>
            <div className="mt-3">
              <Button
                variant="secondary"
                size="sm"
                className="w-full cursor-pointer justify-center"
                disabled={busyAction === "bill-extend_period"}
                onClick={() => void handleBillingAction("extend_period", { months: 1 })}
              >
                +1 month
              </Button>
            </div>
          </div>

          <div className="flex flex-col justify-between rounded-2xl border border-line bg-bg/40 p-4">
            <div>
              <p className="flex items-center gap-1.5 text-xs font-bold text-ink">
                <Gift className="h-3.5 w-3.5 text-accent" />
                Lifetime free
              </p>
              <p className="mt-1 text-xs text-muted">Bypass recurring billing permanently with always-active access.</p>
            </div>
            <div className="mt-3">
              <Button
                variant="primary"
                size="sm"
                className="w-full cursor-pointer justify-center"
                disabled={busyAction === "bill-lifetime_free" || org.subscription.lifetime_free}
                onClick={() => void handleBillingAction("lifetime_free")}
              >
                <Crown className="h-3.5 w-3.5" />
                {org.subscription.lifetime_free ? "Lifetime active" : "Grant lifetime free"}
              </Button>
            </div>
          </div>
        </div>
      </section>

      {/* Payments & Invoices Card (Image 1) */}
      <section className="space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-ink">Payments & invoices</h2>
            <p className="text-xs text-muted">Subscription billing ledger for {org.name}.</p>
          </div>
          <div className="flex items-center gap-5 text-xs">
            <div>
              <span className="text-[10.5px] font-bold uppercase text-muted">Total Paid</span>
              <p className="font-bold tabular-nums text-ink">{formatInr(org.billing?.collected_paise ?? 0)}</p>
            </div>
            <div>
              <span className="text-[10.5px] font-bold uppercase text-muted">Invoices</span>
              <p className="font-bold tabular-nums text-ink">{org.billing?.invoices.length ?? 0}</p>
            </div>
          </div>
        </div>

        {(org.billing?.invoices ?? []).length === 0 ? (
          <div className="rounded-xl border border-dashed border-line p-8 text-center text-xs text-muted">
            No invoices recorded yet. Invoices appear when recorded above or paid via checkout.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line bg-bg text-[10.5px] uppercase text-muted">
                <tr>
                  <th className="px-4 py-2.5">Invoice #</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Amount</th>
                  <th className="px-4 py-2.5 text-right">Issued</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {(org.billing?.invoices ?? []).map((inv) => (
                  <tr key={inv.id}>
                    <td className="px-4 py-2.5 font-mono font-semibold text-ink">{inv.number}</td>
                    <td className="px-4 py-2.5"><StatusBadge status={inv.status} /></td>
                    <td className="px-4 py-2.5 text-right font-bold tabular-nums text-ink">{formatInr(inv.total_paise)}</td>
                    <td className="px-4 py-2.5 text-right text-muted">
                      {inv.created_at ? new Date(inv.created_at).toLocaleDateString("en-IN") : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Link Store Modal */}
      {linkOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-xl">
            <div className="flex items-center justify-between border-b border-line px-6 py-4">
              <h2 className="text-base font-bold text-ink">Link standalone store to {org.name}</h2>
              <button type="button" onClick={() => setLinkOpen(false)} className="grid size-8 cursor-pointer place-items-center rounded-lg text-muted hover:bg-bg">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
                <input
                  value={linkSearch}
                  onChange={(e) => setLinkSearch(e.target.value)}
                  placeholder="Search standalone stores by name or email..."
                  className="h-10 w-full rounded-xl border border-line bg-bg pl-9 pr-3 text-xs text-ink outline-none focus:border-accent"
                />
              </div>
              <div className="mt-4 max-h-80 space-y-2 overflow-y-auto">
                {filteredAvailable.length === 0 ? (
                  <p className="py-8 text-center text-xs text-muted">No unlinked standalone stores available.</p>
                ) : (
                  filteredAvailable.map((st) => (
                    <div key={st.id} className="flex items-center justify-between gap-3 rounded-xl border border-line bg-bg/50 px-3.5 py-2.5">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-bold text-ink">{st.name}</p>
                        <p className="truncate text-[11px] text-muted">/{st.slug} · {st.email}</p>
                      </div>
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={linkingId === st.id}
                        onClick={() => void handleLinkStore(st.id)}
                        className="cursor-pointer"
                      >
                        <Link2 className="h-3.5 w-3.5" />
                        {linkingId === st.id ? "Linking..." : "Link"}
                      </Button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* Owner Credentials Modal */}
      {ownerModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md overflow-hidden rounded-2xl border border-line bg-surface shadow-xl">
            <div className="flex items-center justify-between border-b border-line px-6 py-4">
              <h2 className="text-base font-bold text-ink">Update owner login</h2>
              <button type="button" onClick={() => setOwnerModalOpen(false)} className="grid size-8 cursor-pointer place-items-center rounded-lg text-muted hover:bg-bg">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleUpdateOwner(e)} className="space-y-4 px-6 py-5">
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Owner name</label>
                <input value={ownerName} onChange={(e) => setOwnerName(e.target.value)} className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Owner email</label>
                <input type="email" value={ownerEmail} onChange={(e) => setOwnerEmail(e.target.value)} className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">New password (optional)</label>
                <input type="password" minLength={8} value={ownerPassword} onChange={(e) => setOwnerPassword(e.target.value)} placeholder="Leave blank to keep existing password" className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent" />
              </div>
              <div className="flex justify-end gap-2 border-t border-line pt-4">
                <Button type="button" variant="secondary" onClick={() => setOwnerModalOpen(false)} className="cursor-pointer">Cancel</Button>
                <Button type="submit" variant="primary" disabled={busyAction === "owner"} className="cursor-pointer">
                  {busyAction === "owner" ? "Saving..." : "Save credentials"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Edit Org Details Modal */}
      {editModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md overflow-hidden rounded-2xl border border-line bg-surface shadow-xl">
            <div className="flex items-center justify-between border-b border-line px-6 py-4">
              <h2 className="text-base font-bold text-ink">Edit organization details</h2>
              <button type="button" onClick={() => setEditModalOpen(false)} className="grid size-8 cursor-pointer place-items-center rounded-lg text-muted hover:bg-bg">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSaveDetails(e)} className="space-y-4 px-6 py-5">
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Organization name</label>
                <input required value={editName} onChange={(e) => setEditName(e.target.value)} className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Legal name</label>
                <input value={editLegal} onChange={(e) => setEditLegal(e.target.value)} className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">Organization type</label>
                  <input value={editType} onChange={(e) => setEditType(e.target.value)} className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent" />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">Billing mode</label>
                  <select value={editBillingMode} onChange={(e) => setEditBillingMode(e.target.value as OrgDetail["billing_mode"])} className="h-10 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent">
                    <option value="organization_pays">Organization pays</option>
                    <option value="vendor_pays">Stores pay individually</option>
                    <option value="hybrid">Hybrid coverage</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Street address</label>
                <input value={editAddress} onChange={(e) => setEditAddress(e.target.value)} className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent" />
              </div>
              <div className="flex justify-end gap-2 border-t border-line pt-4">
                <Button type="button" variant="secondary" onClick={() => setEditModalOpen(false)} className="cursor-pointer">Cancel</Button>
                <Button type="submit" variant="primary" disabled={busyAction === "details"} className="cursor-pointer">
                  {busyAction === "details" ? "Saving..." : "Save details"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Record Payment Modal */}
      {payModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm overflow-hidden rounded-2xl border border-line bg-surface shadow-xl">
            <div className="flex items-center justify-between border-b border-line px-6 py-4">
              <h2 className="text-base font-bold text-ink">Record offline payment</h2>
              <button type="button" onClick={() => setPayModalOpen(false)} className="grid size-8 cursor-pointer place-items-center rounded-lg text-muted hover:bg-bg">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleRecordPayment(e)} className="space-y-4 px-6 py-5">
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">UTR / Transaction Reference (optional)</label>
                <input value={utrRef} onChange={(e) => setUtrRef(e.target.value)} placeholder="e.g. UTR4092837123" className="h-10 w-full rounded-xl border border-line bg-bg px-3 font-mono text-sm text-ink outline-none focus:border-accent" />
              </div>
              <div className="flex justify-end gap-2 border-t border-line pt-4">
                <Button type="button" variant="secondary" onClick={() => setPayModalOpen(false)} className="cursor-pointer">Cancel</Button>
                <Button type="submit" variant="primary" disabled={busyAction === "payment"} className="cursor-pointer">
                  {busyAction === "payment" ? "Recording..." : "Mark paid"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
