"use client";

import {
  Award,
  Check,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  FileCheck2,
  KeyRound,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Store,
  UserCheck,
  Wrench,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { DatePicker, promptAction } from "@selfx/ui";
import { PinMap } from "../../../components/pin-map";
import {
  formatInrFromPaise,
  getXsrfToken,
  type FranchiseMaintenanceRow,
  type FranchisePaymentRow,
  type FranchiseProof,
  type FranchiseSummary,
} from "./franchise-types";

type FranchiseDetailResponse = {
  access_policy: {
    portal_mandatory: boolean;
    store_console_enabled: boolean;
    pos_enabled: boolean;
    online_store_enabled: boolean;
  };
  parent_brand: {
    name: string;
    active_gateways: { provider: string; mode: string; upi_vpa?: string | null }[];
  };
  store: {
    id: string;
    name: string;
    code: string;
    address_line?: string | null;
    city?: string | null;
    state_code?: string | null;
    pincode?: string | null;
    gstin?: string | null;
    storefront_path: string;
  } | null;
  franchise: FranchiseSummary & {
    plan?: {
      name: string;
      billing_cycle: string;
      price_paise: number;
      royalty_bps: number;
      features: string[];
    } | null;
  };
  kpis: {
    today_sales_paise: number;
    month_sales_paise: number;
    total_orders: number;
    items_count: number;
    low_stock_count: number;
    stock_value_paise: number;
    estimated_royalty_paise: number;
    pending_due_paise: number;
    paid_total_paise: number;
    open_maintenance_count: number;
  };
  payments: FranchisePaymentRow[];
  maintenance_logs: FranchiseMaintenanceRow[];
};

export function Franchise360Modal({
  franchiseId,
  onClose,
  onEditRequested,
  onRefreshParent,
}: {
  franchiseId: string | null;
  onClose: () => void;
  onEditRequested: (storeId: string) => void;
  onRefreshParent: () => Promise<void> | void;
}) {
  const [tab, setTab] = useState<"overview" | "map" | "payments" | "maintenance" | "proofs">("overview");
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<FranchiseDetailResponse | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Payment Creation Form
  const [showNewPayment, setShowNewPayment] = useState(false);
  const [payType, setPayType] = useState("royalty");
  const [payTitle, setPayTitle] = useState("Monthly Sales Royalty");
  const [payAmountRupees, setPayAmountRupees] = useState("5000");
  const [payDueDate, setPayDueDate] = useState(() => new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10));
  const [savingPayment, setSavingPayment] = useState(false);

  // Maintenance Creation Form
  const [showNewTicket, setShowNewTicket] = useState(false);
  const [mntCategory, setMntCategory] = useState("store_audit");
  const [mntPriority, setMntPriority] = useState("medium");
  const [mntTitle, setMntTitle] = useState("");
  const [mntDesc, setMntDesc] = useState("");
  const [mntScheduled, setMntScheduled] = useState("");
  const [savingMnt, setSavingMnt] = useState(false);

  const loadDetail = useCallback(async (id: string) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/v1/franchises/${id}`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (res.ok) {
        const body = (await res.json()) as { data?: FranchiseDetailResponse };
        if (body.data) setDetail(body.data);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (franchiseId) {
      setTab("overview");
      void loadDetail(franchiseId);
    } else {
      setDetail(null);
    }
  }, [franchiseId, loadDetail]);

  if (!franchiseId) return null;

  function flash(msg: string) {
    setNotice(msg);
    setTimeout(() => setNotice(null), 3500);
  }

  async function handleCreatePayment(e: FormEvent) {
    e.preventDefault();
    if (!franchiseId) return;
    setSavingPayment(true);
    try {
      const res = await fetch(`/api/v1/franchises/${franchiseId}/payments`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getXsrfToken(),
        },
        body: JSON.stringify({
          type: payType,
          title: payTitle.trim(),
          amount_rupees: Number(payAmountRupees) || 0,
          due_date: payDueDate || null,
        }),
      });
      if (res.ok) {
        setShowNewPayment(false);
        flash("Invoice raised to franchise partner.");
        await loadDetail(franchiseId);
        await onRefreshParent();
      }
    } finally {
      setSavingPayment(false);
    }
  }

  async function handleMarkPaid(paymentId: string) {
    if (!franchiseId) return;
    const ref = await promptAction({
      title: "Mark Invoice Paid",
      message: "Optional payment gateway transaction ID or UTR reference:",
      placeholder: "e.g., UTR123456789 (optional)",
      confirmLabel: "Mark Paid",
    });
    if (ref === null) return;
    const res = await fetch(`/api/v1/franchises/${franchiseId}/payments/${paymentId}/mark-paid`, {
      method: "POST",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-XSRF-TOKEN": getXsrfToken(),
      },
      body: JSON.stringify({ gateway_reference: ref.trim() || null }),
    });
    if (res.ok) {
      flash("Invoice marked as paid.");
      await loadDetail(franchiseId);
      await onRefreshParent();
    }
  }

  async function handleCreateTicket(e: FormEvent) {
    e.preventDefault();
    if (!franchiseId) return;
    setSavingMnt(true);
    try {
      const res = await fetch(`/api/v1/franchises/${franchiseId}/maintenance`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getXsrfToken(),
        },
        body: JSON.stringify({
          category: mntCategory,
          priority: mntPriority,
          title: mntTitle.trim(),
          description: mntDesc.trim() || null,
          scheduled_date: mntScheduled || null,
        }),
      });
      if (res.ok) {
        setShowNewTicket(false);
        setMntTitle("");
        setMntDesc("");
        flash("Maintenance & audit ticket created.");
        await loadDetail(franchiseId);
        await onRefreshParent();
      }
    } finally {
      setSavingMnt(false);
    }
  }

  async function handleUpdateTicketStatus(ticketId: string, status: string) {
    if (!franchiseId) return;
    let notes: string | undefined = undefined;
    if (status === "resolved") {
      const entered = await promptAction({
        title: "Resolve Ticket",
        message: "Resolution summary notes (optional):",
        placeholder: "Summary of actions taken...",
        confirmLabel: "Mark Resolved",
      });
      if (entered === null) return;
      notes = entered;
    }
    const res = await fetch(`/api/v1/franchises/${franchiseId}/maintenance/${ticketId}`, {
      method: "PUT",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-XSRF-TOKEN": getXsrfToken(),
      },
      body: JSON.stringify({ status, resolution_notes: notes }),
    });
    if (res.ok) {
      flash(`Ticket updated to ${status.replace("_", " ")}.`);
      await loadDetail(franchiseId);
      await onRefreshParent();
    }
  }

  async function handleToggleProofVerification(key: string) {
    if (!franchiseId || !detail) return;
    const current = detail.franchise.proofs ?? [];
    const updated: FranchiseProof[] = current.map((p) => (p.key === key ? { ...p, verified: !p.verified } : p));
    const res = await fetch(`/api/v1/franchises/${franchiseId}`, {
      method: "PUT",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-XSRF-TOKEN": getXsrfToken(),
      },
      body: JSON.stringify({ proofs: updated }),
    });
    if (res.ok) {
      flash("Document verification updated.");
      await loadDetail(franchiseId);
      await onRefreshParent();
    }
  }

  const fr = detail?.franchise;
  const st = detail?.store;
  const hasFrCoords =
    typeof fr?.latitude === "number" &&
    Number.isFinite(fr.latitude) &&
    typeof fr?.longitude === "number" &&
    Number.isFinite(fr.longitude);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-xs">
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl">
        {/* Top Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line px-6 py-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-[#ea580c] text-white shadow-xs">
              <Award size={20} />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate text-[17px] font-semibold text-ink">
                  {st?.name || "Franchise Outlet"}
                </h2>
                {fr ? (
                  <span className="inline-flex items-center rounded-md bg-orange-50 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-[#ea580c] border border-orange-200 dark:bg-orange-950/40 dark:border-orange-900/50">
                    FRANCHISE · {fr.franchise_code}
                  </span>
                ) : null}
                {fr ? (
                  <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold capitalize text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300">
                    {fr.status.replace("_", " ")}
                  </span>
                ) : null}
              </div>
              <p className="mt-0.5 text-[12.5px] text-muted truncate">
                {fr ? `Partner: ${fr.owner_name} (${fr.owner_email}) · ${fr.territory_name || st?.city || "Assigned Territory"}` : "Loading franchise profile..."}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {st ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onEditRequested(st.id);
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[12.5px] font-medium text-ink hover:bg-surface-muted cursor-pointer"
              >
                <Pencil size={13} />
                Edit
              </button>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close franchise overview"
              title="Close franchise overview"
              className="rounded-xl p-1.5 text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Navigation Sub-tabs */}
        <div className="flex items-center gap-1 border-b border-line bg-surface-muted/35 px-6 overflow-x-auto">
          {[
            { id: "overview" as const, label: "Overview & Performance", icon: Store },
            { id: "map" as const, label: "Location & Territory Map", icon: MapPin },
            { id: "payments" as const, label: `Payments & Royalties (${detail?.payments.length ?? 0})`, icon: CreditCard },
            { id: "maintenance" as const, label: `Maintenance (${detail?.kpis.open_maintenance_count ?? 0})`, icon: Wrench },
            { id: "proofs" as const, label: `KYC & Proofs (${fr?.proofs?.length ?? 0})`, icon: FileCheck2 },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex shrink-0 items-center gap-2 border-b-2 px-3.5 py-3 text-[13px] font-medium transition cursor-pointer ${
                  active
                    ? "border-[#ea580c] text-[#ea580c]"
                    : "border-transparent text-muted hover:text-ink"
                }`}
              >
                <Icon size={14} />
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {notice ? (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-[12.5px] font-medium text-emerald-800">
              {notice}
            </div>
          ) : null}

          {loading || !detail || !fr ? (
            <div className="py-12 text-center text-[13px] text-muted">
              <RefreshCw size={18} className="mx-auto mb-2 animate-spin text-[#ea580c]" />
              Loading Franchise 360 workspace...
            </div>
          ) : null}

          {detail && fr && tab === "overview" ? (
            <div className="space-y-5">
              {/* Top Metrics Grid */}
              <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-2xl border border-line bg-surface-muted/35 p-4">
                  <div className="text-[11.5px] font-medium text-muted">This Month Sales</div>
                  <div className="mt-1 text-[20px] font-bold text-ink">{formatInrFromPaise(detail.kpis.month_sales_paise)}</div>
                  <div className="mt-0.5 text-[11.5px] text-muted">Today: {formatInrFromPaise(detail.kpis.today_sales_paise)}</div>
                </div>
                <div className="rounded-2xl border border-line bg-surface-muted/35 p-4">
                  <div className="text-[11.5px] font-medium text-muted">Accrued Royalty ({(fr.royalty_bps / 100).toFixed(1)}%)</div>
                  <div className="mt-1 text-[20px] font-bold text-[#ea580c]">{formatInrFromPaise(detail.kpis.estimated_royalty_paise)}</div>
                  <div className="mt-0.5 text-[11.5px] text-muted">{detail.kpis.total_orders} total orders</div>
                </div>
                <div className="rounded-2xl border border-line bg-surface-muted/35 p-4">
                  <div className="text-[11.5px] font-medium text-muted">Pending Dues from Partner</div>
                  <div className="mt-1 text-[20px] font-bold text-ink">{formatInrFromPaise(detail.kpis.pending_due_paise)}</div>
                  <div className="mt-0.5 text-[11.5px] text-emerald-700">Collected: {formatInrFromPaise(detail.kpis.paid_total_paise)}</div>
                </div>
                <div className="rounded-2xl border border-line bg-surface-muted/35 p-4">
                  <div className="text-[11.5px] font-medium text-muted">Branch Inventory Value</div>
                  <div className="mt-1 text-[20px] font-bold text-ink">{formatInrFromPaise(detail.kpis.stock_value_paise)}</div>
                  <div className="mt-0.5 text-[11.5px] text-muted">
                    {detail.kpis.items_count} SKUs ({detail.kpis.low_stock_count} low stock)
                  </div>
                </div>
              </div>

              <div className="grid gap-5 lg:grid-cols-2">
                <div className="rounded-2xl border border-line bg-surface p-5 space-y-3">
                  <h3 className="text-[14.5px] font-semibold text-ink">Franchise Partner &amp; Portal Credentials</h3>
                  <div className="divide-y divide-line text-[13px]">
                    <div className="flex justify-between py-2">
                      <span className="text-muted">Franchisee Name</span>
                      <span className="font-semibold text-ink">{fr.owner_name}</span>
                    </div>
                    <div className="flex justify-between py-2">
                      <span className="text-muted">Legal Entity</span>
                      <span className="font-medium text-ink">{fr.legal_entity_name || fr.owner_name}</span>
                    </div>
                    <div className="flex justify-between py-2">
                      <span className="text-muted">Portal Login Email</span>
                      <span className="font-mono text-ink">{fr.owner_email}</span>
                    </div>
                    <div className="flex justify-between py-2">
                      <span className="text-muted">Phone</span>
                      <span className="text-ink">{fr.owner_phone || "—"}</span>
                    </div>
                    <div className="flex justify-between py-2">
                      <span className="text-muted">GSTIN / PAN</span>
                      <span className="font-mono text-ink">
                        {fr.gstin || st?.gstin || "—"} {fr.pan_number ? `· ${fr.pan_number}` : ""}
                      </span>
                    </div>
                    <div className="flex justify-between py-2">
                      <span className="text-muted">Agreement Window</span>
                      <span className="text-ink">
                        {fr.agreement_start_date || "—"} to {fr.agreement_end_date || "—"}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="rounded-2xl border border-line bg-surface p-5 space-y-3">
                  <h3 className="text-[14.5px] font-semibold text-ink">Commercial Plan &amp; Access Policy</h3>
                  <div className="divide-y divide-line text-[13px]">
                    <div className="flex justify-between py-2">
                      <span className="text-muted">Assigned Plan</span>
                      <span className="font-semibold text-[#ea580c]">
                        {fr.plan?.name || fr.plan_name || "Custom Plan"} ({fr.billing_cycle})
                      </span>
                    </div>
                    <div className="flex justify-between py-2">
                      <span className="text-muted">Recurring Plan Fee</span>
                      <span className="font-semibold text-ink">{formatInrFromPaise(fr.plan_fee_paise)}</span>
                    </div>
                    <div className="flex justify-between py-2">
                      <span className="text-muted">Setup Fee / Deposit</span>
                      <span className="text-ink">
                        {formatInrFromPaise(fr.setup_fee_paise)} / {formatInrFromPaise(fr.security_deposit_paise)}
                      </span>
                    </div>
                    <div className="flex justify-between py-2">
                      <span className="text-muted">Parent Store Gateways Active</span>
                      <span className="text-ink">
                        {detail.parent_brand.active_gateways.length > 0
                          ? detail.parent_brand.active_gateways.map((g) => g.provider.toUpperCase()).join(", ")
                          : "Direct / Manual"}
                      </span>
                    </div>
                  </div>

                  <div className="rounded-xl border border-line bg-surface-muted/40 p-3 space-y-2">
                    <div className="flex items-center gap-1.5 text-[12px] font-semibold text-ink">
                      <KeyRound size={13} className="text-[#ea580c]" />
                      Portal &amp; Super Admin Access Rules
                    </div>
                    <div className="flex flex-wrap gap-2 text-[11.5px]">
                      <span className="rounded-md bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700 border border-emerald-200">
                        Franchise Portal: Mandatory ON
                      </span>
                      <span className={`rounded-md px-2 py-0.5 font-medium border ${detail.access_policy.store_console_enabled ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-slate-100 text-slate-500 border-slate-200"}`}>
                        Store Console: {detail.access_policy.store_console_enabled ? "Enabled" : "Locked by Admin"}
                      </span>
                      <span className={`rounded-md px-2 py-0.5 font-medium border ${detail.access_policy.pos_enabled ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-slate-100 text-slate-500 border-slate-200"}`}>
                        POS: {detail.access_policy.pos_enabled ? "Enabled" : "Locked by Admin"}
                      </span>
                      <span className={`rounded-md px-2 py-0.5 font-medium border ${detail.access_policy.online_store_enabled ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-slate-100 text-slate-500 border-slate-200"}`}>
                        Storefront: {detail.access_policy.online_store_enabled ? "Enabled" : "Locked by Admin"}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {detail && fr && tab === "map" ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface-muted/35 p-4">
                <div>
                  <div className="text-[14px] font-semibold text-ink">
                    {fr.territory_name || st?.city || "Assigned Territory"} · {fr.territory_radius_km ?? 5} km exclusivity
                  </div>
                  <div className="mt-0.5 text-[12.5px] text-muted">
                    {[st?.address_line, st?.city, st?.state_code, st?.pincode].filter(Boolean).join(", ") || "Address pending"}
                  </div>
                  <div className="mt-1 font-mono text-[11.5px] text-muted">
                    Coordinates: {fr.latitude ?? "—"}, {fr.longitude ?? "—"}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {fr.latitude != null && fr.longitude != null ? (
                    <a
                      href={`https://www.google.com/maps?q=${fr.latitude},${fr.longitude}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[12.5px] font-medium text-ink hover:bg-surface-muted"
                    >
                      Open Google Maps
                      <ExternalLink size={12} />
                    </a>
                  ) : null}
                  {st ? (
                    <a
                      href={st.storefront_path}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#ea580c] px-3.5 text-[12.5px] font-semibold text-white hover:bg-[#c2410c]"
                    >
                      Open Storefront
                      <ExternalLink size={12} />
                    </a>
                  ) : null}
                </div>
              </div>

              {hasFrCoords && fr?.latitude != null && fr?.longitude != null ? (
                <div className="overflow-hidden rounded-2xl border border-line bg-surface">
                  <PinMap
                    lat={fr.latitude}
                    lng={fr.longitude}
                    className="h-[380px] w-full"
                  />
                </div>
              ) : (
                <div className="rounded-2xl border border-dashed border-line p-10 text-center text-[13px] text-muted">
                  No latitude / longitude saved yet. Click Edit to pin the franchise on the map.
                </div>
              )}
            </div>
          ) : null}

          {detail && fr && tab === "payments" ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-[15px] font-semibold text-ink">Franchise Billing, Royalties &amp; Gateway Settlements</h3>
                  <p className="text-[12.5px] text-muted">
                    Invoices raised here appear immediately in the Franchise Partner Portal and settle through your configured POS/Online Store payment gateway.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPayType("royalty");
                      setPayTitle(`Sales Royalty — ${new Date().toLocaleString("en-US", { month: "short", year: "numeric" })}`);
                      setPayAmountRupees(String(Math.max(100, Math.round(detail.kpis.estimated_royalty_paise / 100))));
                      setShowNewPayment(true);
                    }}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#ea580c] px-3.5 text-[12.5px] font-semibold text-white hover:bg-[#c2410c] cursor-pointer"
                  >
                    <Plus size={14} />
                    Raise invoice / royalty
                  </button>
                </div>
              </div>

              {showNewPayment ? (
                <form onSubmit={handleCreatePayment} className="rounded-2xl border border-line bg-surface-muted/35 p-4 space-y-3">
                  <div className="grid gap-3 sm:grid-cols-4">
                    <div>
                      <label className="mb-1 block text-[12px] font-medium text-ink">Fee Type</label>
                      <select
                        value={payType}
                        onChange={(e) => setPayType(e.target.value)}
                        className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-[12.5px] text-ink"
                      >
                        <option value="royalty">Monthly Sales Royalty</option>
                        <option value="plan_subscription">Plan Renewal Fee</option>
                        <option value="maintenance">Maintenance Charge</option>
                        <option value="stock_supply">Central Stock Supply</option>
                        <option value="setup_fee">Onboarding / Setup Fee</option>
                        <option value="security_deposit">Security Deposit</option>
                        <option value="custom">Custom Charge</option>
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-[12px] font-medium text-ink">Invoice Title *</label>
                      <input
                        required
                        value={payTitle}
                        onChange={(e) => setPayTitle(e.target.value)}
                        className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-[12.5px] text-ink"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[12px] font-medium text-ink">Amount (₹) *</label>
                      <input
                        type="number"
                        min="1"
                        step="1"
                        required
                        value={payAmountRupees}
                        onChange={(e) => setPayAmountRupees(e.target.value)}
                        className="h-9 w-full rounded-xl border border-line bg-surface px-3 font-mono text-[12.5px] text-ink"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <label className="text-[12px] font-medium text-ink shrink-0">Due Date:</label>
                      <DatePicker
                        value={payDueDate}
                        onChange={setPayDueDate}
                        placeholder="Select due date"
                        className="w-48"
                        triggerClassName="h-9 text-[12.5px]"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowNewPayment(false)}
                        className="h-9 rounded-xl border border-line bg-surface px-3.5 text-[12.5px] font-medium text-ink cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={savingPayment}
                        className="h-9 rounded-xl bg-[#ea580c] px-4 text-[12.5px] font-semibold text-white cursor-pointer"
                      >
                        {savingPayment ? "Creating..." : "Create invoice"}
                      </button>
                    </div>
                  </div>
                </form>
              ) : null}

              <div className="overflow-x-auto rounded-2xl border border-line">
                <table className="w-full min-w-[640px] text-left text-[13px]">
                  <thead className="border-b border-line bg-surface-muted/40 text-[11px] font-semibold uppercase tracking-wider text-muted">
                    <tr>
                      <th className="px-4 py-3">Invoice #</th>
                      <th className="px-4 py-3">Description</th>
                      <th className="px-4 py-3">Amount</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Gateway Ref</th>
                      <th className="px-4 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {detail.payments.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-muted">
                          No franchise invoices raised yet.
                        </td>
                      </tr>
                    ) : (
                      detail.payments.map((p) => (
                        <tr key={p.id}>
                          <td className="px-4 py-3 font-mono font-semibold text-ink">{p.invoice_number}</td>
                          <td className="px-4 py-3">
                            <div className="font-medium text-ink">{p.title}</div>
                            <div className="text-[11.5px] text-muted capitalize">
                              {p.type.replace("_", " ")} {p.due_date ? `· Due ${p.due_date}` : ""}
                            </div>
                          </td>
                          <td className="px-4 py-3 font-mono font-semibold text-ink">{formatInrFromPaise(p.total_paise)}</td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize ${
                                p.status === "paid"
                                  ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                  : "bg-amber-50 text-amber-800 border border-amber-200"
                              }`}
                            >
                              {p.status}
                            </span>
                          </td>
                          <td className="px-4 py-3 font-mono text-[12px] text-muted">
                            {p.gateway_reference ? `${p.gateway_provider || "GW"} · ${p.gateway_reference}` : "—"}
                          </td>
                          <td className="px-4 py-3 text-right">
                            {p.status !== "paid" ? (
                              <button
                                type="button"
                                onClick={() => void handleMarkPaid(p.id)}
                                className="inline-flex h-8 items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-[12px] font-semibold text-emerald-700 hover:bg-emerald-100 cursor-pointer"
                              >
                                <Check size={12} />
                                Mark paid
                              </button>
                            ) : (
                              <span className="text-[12px] text-emerald-700 font-medium">Settled</span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          {detail && fr && tab === "maintenance" ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-[15px] font-semibold text-ink">Franchise Maintenance, Hardware &amp; Compliance Audits</h3>
                  <p className="text-[12.5px] text-muted">Track requests raised by the franchise partner or schedule brand inspections.</p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowNewTicket(true)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#ea580c] px-3.5 text-[12.5px] font-semibold text-white hover:bg-[#c2410c] cursor-pointer"
                >
                  <Plus size={14} />
                  Schedule inspection / ticket
                </button>
              </div>

              {showNewTicket ? (
                <form onSubmit={handleCreateTicket} className="rounded-2xl border border-line bg-surface-muted/35 p-4 space-y-3">
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-[12px] font-medium text-ink">Category</label>
                      <select
                        value={mntCategory}
                        onChange={(e) => setMntCategory(e.target.value)}
                        className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-[12.5px] text-ink"
                      >
                        <option value="store_audit">Store Audit / QA</option>
                        <option value="pos_hardware">POS Hardware / Printer</option>
                        <option value="equipment">Store Equipment</option>
                        <option value="branding">Signage &amp; Branding</option>
                        <option value="hvac_electrical">HVAC &amp; Electrical</option>
                        <option value="software">Software / Network</option>
                        <option value="compliance">Licensing &amp; Compliance</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[12px] font-medium text-ink">Priority</label>
                      <select
                        value={mntPriority}
                        onChange={(e) => setMntPriority(e.target.value)}
                        className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-[12.5px] text-ink"
                      >
                        <option value="low">Low</option>
                        <option value="medium">Medium</option>
                        <option value="high">High</option>
                        <option value="critical">Critical</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[12px] font-medium text-ink">Scheduled Date</label>
                      <DatePicker
                        value={mntScheduled}
                        onChange={setMntScheduled}
                        placeholder="Select scheduled date"
                        triggerClassName="h-9 text-[12.5px]"
                      />
                    </div>
                  </div>
                  <input
                    required
                    value={mntTitle}
                    onChange={(e) => setMntTitle(e.target.value)}
                    placeholder="Ticket summary title..."
                    className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-[12.5px] text-ink"
                  />
                  <textarea
                    rows={2}
                    value={mntDesc}
                    onChange={(e) => setMntDesc(e.target.value)}
                    placeholder="Detailed inspection or repair checklist..."
                    className="w-full rounded-xl border border-line bg-surface p-3 text-[12.5px] text-ink"
                  />
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => setShowNewTicket(false)} className="h-9 rounded-xl border border-line bg-surface px-3.5 text-[12.5px]">
                      Cancel
                    </button>
                    <button type="submit" disabled={savingMnt} className="h-9 rounded-xl bg-[#ea580c] px-4 text-[12.5px] font-semibold text-white">
                      {savingMnt ? "Saving..." : "Submit ticket"}
                    </button>
                  </div>
                </form>
              ) : null}

              <div className="space-y-3">
                {detail.maintenance_logs.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-line p-8 text-center text-[13px] text-muted">
                    No maintenance logs or inspections recorded yet.
                  </div>
                ) : (
                  detail.maintenance_logs.map((t) => (
                    <div key={t.id} className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-line bg-surface p-4">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[11.5px] font-semibold text-[#ea580c]">{t.ticket_number}</span>
                          <span className="text-[14px] font-semibold text-ink">{t.title}</span>
                          <span className="rounded-md bg-surface-muted px-2 py-0.5 text-[10.5px] font-semibold uppercase text-muted">
                            {t.category.replace("_", " ")}
                          </span>
                          <span className="rounded-md bg-amber-50 px-2 py-0.5 text-[10.5px] font-semibold uppercase text-amber-800 border border-amber-200">
                            {t.priority}
                          </span>
                        </div>
                        {t.description ? <p className="text-[12.5px] text-muted">{t.description}</p> : null}
                        <p className="text-[11.5px] text-muted">
                          Reported by {t.reported_by} {t.scheduled_date ? `· Scheduled ${t.scheduled_date}` : ""}
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <select
                          value={t.status}
                          onChange={(e) => void handleUpdateTicketStatus(t.id, e.target.value)}
                          className="h-8 rounded-lg border border-line bg-surface px-2.5 text-[12px] font-medium text-ink"
                        >
                          <option value="open">Open</option>
                          <option value="in_progress">In Progress</option>
                          <option value="scheduled">Scheduled</option>
                          <option value="resolved">Resolved</option>
                          <option value="closed">Closed</option>
                        </select>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          ) : null}

          {detail && fr && tab === "proofs" ? (
            <div className="space-y-4">
              <div>
                <h3 className="text-[15px] font-semibold text-ink">KYC &amp; Agreement Compliance Proofs</h3>
                <p className="text-[12.5px] text-muted">Verify official business, tax, and identity documents uploaded during enrollment or from the Franchise Portal.</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {(fr.proofs ?? []).map((p) => (
                  <div key={p.key} className="flex flex-col justify-between gap-3 rounded-2xl border border-line bg-surface p-4">
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13.5px] font-semibold text-ink">{p.label}</span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                            p.verified
                              ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                              : "bg-amber-50 text-amber-800 border border-amber-200"
                          }`}
                        >
                          {p.verified ? <CheckCircle2 size={11} /> : null}
                          {p.verified ? "Verified" : "Pending Review"}
                        </span>
                      </div>
                      <p className="mt-1 font-mono text-[12px] text-muted">
                        Ref #: {p.document_number || "Not provided"}
                      </p>
                      {p.file_data ? (
                        <a
                          href={p.file_data}
                          download={p.file_name || `${p.key}-proof`}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-2 inline-flex items-center gap-1 text-[12px] font-semibold text-[#ea580c] hover:underline"
                        >
                          View / Download Attachment ({p.file_name || "Document"})
                          <ExternalLink size={11} />
                        </a>
                      ) : null}
                    </div>
                    <div className="flex justify-end border-t border-line pt-2.5">
                      <button
                        type="button"
                        onClick={() => void handleToggleProofVerification(p.key)}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-[12px] font-medium text-ink hover:bg-surface-muted cursor-pointer"
                      >
                        <ShieldCheck size={13} className="text-[#ea580c]" />
                        {p.verified ? "Mark Unverified" : "Verify Proof"}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
