"use client";

import { notify } from "@selfx/ui";
import {
  Building2,
  CalendarClock,
  Check,
  Clock,
  Layers,
  Pencil,
  Plus,
  Save,
  Star,
  Store,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { api, warmCsrf } from "../../lib/api";
import { AdminPageHeader, AdminStatTile } from "../admin-ui";

type PlanPrice = { cycle: string; amount_paise: number; trial_days?: number };
type PlanLimit = { key: string; name: string; value: number };
type PlanFeature = { key: string; name: string; category?: string; enabled: boolean };

type Plan = {
  id: string;
  code: string;
  name: string;
  target_kind?: "single_store" | "organization" | string;
  description?: string | null;
  status: string;
  subscribers_count: number;
  prices: PlanPrice[];
  limits: PlanLimit[];
  features: PlanFeature[];
};

const LIMIT_LABELS: Record<string, string> = {
  "limit.stores": "Stores",
  "limit.staff": "Staff accounts",
  "limit.products": "Products",
  "limit.orders_per_month": "Orders / month",
  "limit.counters": "POS counters",
  "limit.storage_mb": "Storage (MB)",
  "limit.sms_per_month": "SMS / month",
  "limit.ai_credits_per_month": "AI credits / month",
};

const FEATURE_LABELS: Record<string, { label: string; group: string }> = {
  "module.pos": { label: "POS billing & hold bills", group: "Core Retail" },
  "module.offline_pos": { label: "Offline POS mode", group: "Core Retail" },
  "module.kiosk": { label: "Self-ordering kiosk", group: "Core Retail" },
  "module.inventory": { label: "Inventory & batch stock", group: "Core Retail" },
  "module.price_lists": { label: "Multi-tier price lists", group: "Core Retail" },
  "module.multi_store": { label: "Multi-store organization hub", group: "Core Retail" },
  "module.storefront": { label: "Online storefront", group: "Online Commerce" },
  "module.delivery": { label: "Local delivery & zones", group: "Online Commerce" },
  "module.custom_domain": { label: "Custom storefront domain", group: "Online Commerce" },
  "module.customers": { label: "Customer CRM & segments", group: "CRM & Finance" },
  "module.loyalty": { label: "Loyalty points & tiers", group: "CRM & Finance" },
  "module.khata": { label: "Customer Khata ledger", group: "CRM & Finance" },
  "module.reports_advanced": { label: "Advanced GST & profit reports", group: "CRM & Finance" },
  "module.accounting_export": { label: "Tally / accounting export", group: "CRM & Finance" },
  "module.whatsapp": { label: "WhatsApp receipts & alerts", group: "Integrations & AI" },
  "module.webhooks": { label: "Real-time webhooks", group: "Integrations & AI" },
  "module.api_keys": { label: "Developer REST API keys", group: "Integrations & AI" },
  "module.ai_reports": { label: "AI report insights", group: "Integrations & AI" },
  "module.ai_product_create": { label: "AI catalog autofill", group: "Integrations & AI" },
  "module.ai_assistant": { label: "AI store assistant", group: "Integrations & AI" },
  "apps.desktop": { label: "Desktop POS app", group: "Platform Apps" },
  "apps.windows": { label: "Windows thermal bridge", group: "Platform Apps" },
  "apps.android": { label: "Android POS app", group: "Platform Apps" },
  "apps.ios": { label: "iOS manager app", group: "Platform Apps" },
};

function getMonthlyPrice(plan: Plan): PlanPrice | undefined {
  return plan.prices.find((p) => p.cycle === "monthly");
}

function getAnnualPrice(plan: Plan): PlanPrice | undefined {
  return (
    plan.prices.find((p) => p.cycle === "annual") ??
    plan.prices.find((p) => p.cycle === "yearly")
  );
}

function isOrganizationPlan(plan: Plan): boolean {
  return (
    plan.target_kind === "organization" ||
    plan.features.some((f) => f.key === "module.multi_store" && f.enabled)
  );
}

export default function PlansPage() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingPlan, setEditingPlan] = useState<Plan | null>(null);
  const [creatingPlan, setCreatingPlan] = useState(false);
  const [saving, setSaving] = useState(false);

  // Audience tab & monthly/yearly billing preview cycle
  const [activeTab, setActiveTab] = useState<"all" | "single_store" | "organization">("all");
  const [billingCycleView, setBillingCycleView] = useState<"monthly" | "annual">("monthly");

  // Platform default trial period (from General Settings -> general.trial_days)
  const [platformTrialDays, setPlatformTrialDays] = useState<number>(14);
  const [savingTrialDays, setSavingTrialDays] = useState(false);

  // Edit modal state
  const [editName, setEditName] = useState("");
  const [editTargetKind, setEditTargetKind] = useState<"single_store" | "organization">("single_store");
  const [editDescription, setEditDescription] = useState("");
  const [editStatus, setEditStatus] = useState("active");
  const [editMonthlyRupees, setEditMonthlyRupees] = useState(0);
  const [editAnnualRupees, setEditAnnualRupees] = useState(0);
  const [editTrialDays, setEditTrialDays] = useState(14);
  const [editLimits, setEditLimits] = useState<Record<string, number>>({});
  const [editFeatures, setEditFeatures] = useState<Record<string, boolean>>({});

  // Create modal state
  const [newCode, setNewCode] = useState("");
  const [newName, setNewName] = useState("");
  const [newTargetKind, setNewTargetKind] = useState<"single_store" | "organization">("single_store");
  const [newDescription, setNewDescription] = useState("");
  const [newMonthlyRupees, setNewMonthlyRupees] = useState(1499);
  const [newAnnualRupees, setNewAnnualRupees] = useState(14990);
  const [newTrialDays, setNewTrialDays] = useState(14);

  async function loadAll() {
    setLoading(true);
    try {
      await warmCsrf();
      const [plansRes, settingsRes] = await Promise.all([
        fetch("/api/v1/platform/plans?include_inactive=1", {
          credentials: "include",
          headers: { Accept: "application/json" },
        }),
        fetch("/api/v1/platform/settings", {
          credentials: "include",
          headers: { Accept: "application/json" },
        }),
      ]);
      if (plansRes.ok) {
        const body = (await plansRes.json()) as { data: Plan[] };
        setPlans(body.data ?? []);
      }
      if (settingsRes.ok) {
        const sBody = (await settingsRes.json()) as {
          data?: { general?: { trial_days?: number }; config?: { general?: { trial_days?: number } } };
        };
        const td =
          sBody.data?.general?.trial_days ??
          sBody.data?.config?.general?.trial_days;
        if (typeof td === "number" && !Number.isNaN(td)) {
          setPlatformTrialDays(td);
          setNewTrialDays(td);
        }
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function handleSavePlatformTrial() {
    setSavingTrialDays(true);
    try {
      const normalized = Math.max(0, Math.min(365, Math.round(Number(platformTrialDays) || 0)));
      setPlatformTrialDays(normalized);
      await api("/api/v1/platform/settings", {
        method: "PUT",
        body: JSON.stringify({
          general: { trial_days: normalized },
        }),
      });
      notify.success(`Platform default trial period updated to ${normalized} ${normalized === 1 ? "day" : "days"}.`);
    } catch {
      notify.error("Could not update platform default trial period.");
    } finally {
      setSavingTrialDays(false);
    }
  }

  function openEditModal(plan: Plan) {
    setEditingPlan(plan);
    setEditName(plan.name);
    setEditTargetKind(isOrganizationPlan(plan) ? "organization" : "single_store");
    setEditDescription(plan.description || "");
    setEditStatus(plan.status || "active");
    const monthly = getMonthlyPrice(plan);
    const annual = getAnnualPrice(plan);
    setEditMonthlyRupees(Math.round((monthly?.amount_paise ?? 0) / 100));
    setEditAnnualRupees(Math.round((annual?.amount_paise ?? 0) / 100));
    setEditTrialDays(monthly?.trial_days ?? annual?.trial_days ?? platformTrialDays);

    const limMap: Record<string, number> = {};
    plan.limits.forEach((l) => {
      limMap[l.key] = l.value;
    });
    setEditLimits(limMap);

    const featMap: Record<string, boolean> = {};
    plan.features.forEach((f) => {
      featMap[f.key] = f.enabled;
    });
    setEditFeatures(featMap);
  }

  async function handleSavePlan(e: FormEvent) {
    e.preventDefault();
    if (!editingPlan) return;
    setSaving(true);
    try {
      const nextFeatures = {
        ...editFeatures,
        "module.multi_store": editTargetKind === "organization",
      };
      await api(`/api/v1/platform/plans/${editingPlan.code}`, {
        method: "PUT",
        body: JSON.stringify({
          name: editName,
          target_kind: editTargetKind,
          description: editDescription || null,
          status: editStatus,
          monthly_paise: Math.round(Number(editMonthlyRupees) * 100),
          annual_paise: Math.round(Number(editAnnualRupees) * 100),
          trial_days: Math.max(0, Math.min(365, Math.round(Number(editTrialDays) || 0))),
          limits: editLimits,
          features: nextFeatures,
        }),
      });
      notify.success(`Updated "${editName}" plan pricing, trial duration, limits, and features.`);
      setEditingPlan(null);
      await loadAll();
    } catch {
      notify.error("Could not update plan. Please verify all values.");
    } finally {
      setSaving(false);
    }
  }

  async function handleCreatePlan(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const template = plans[0];
      const defaultLimits: Record<string, number> = {};
      template?.limits.forEach((l) => {
        defaultLimits[l.key] = l.value;
      });
      const defaultFeatures: Record<string, boolean> = {};
      template?.features.forEach((f) => {
        defaultFeatures[f.key] = f.enabled;
      });
      if (newTargetKind === "organization") {
        defaultFeatures["module.multi_store"] = true;
        if ((defaultLimits["limit.stores"] ?? 1) < 5) {
          defaultLimits["limit.stores"] = 10;
        }
      } else {
        defaultFeatures["module.multi_store"] = false;
        defaultLimits["limit.stores"] = 1;
      }

      await api("/api/v1/platform/plans", {
        method: "POST",
        body: JSON.stringify({
          code: newCode.toLowerCase().replace(/[^a-z0-9_-]/g, ""),
          name: newName,
          target_kind: newTargetKind,
          description: newDescription || null,
          monthly_paise: Math.round(Number(newMonthlyRupees) * 100),
          annual_paise: Math.round(Number(newAnnualRupees) * 100),
          trial_days: Math.max(0, Math.min(365, Math.round(Number(newTrialDays) || 0))),
          limits: defaultLimits,
          features: defaultFeatures,
        }),
      });
      notify.success(`Created new plan "${newName}".`);
      setCreatingPlan(false);
      setNewCode("");
      setNewName("");
      setNewDescription("");
      await loadAll();
    } catch {
      notify.error("Could not create plan. Ensure the plan code is unique.");
    } finally {
      setSaving(false);
    }
  }

  const tenantPlans = plans.filter((p) => !isOrganizationPlan(p));
  const orgPlans = plans.filter((p) => isOrganizationPlan(p));
  const totalSubscribers = plans.reduce((sum, p) => sum + (p.subscribers_count || 0), 0);

  function renderPlanCard(plan: Plan) {
    const isPopular =
      plan.code === "professional" || plan.code === "org-starter" || plan.code === "growth";
    const isOrg = isOrganizationPlan(plan);
    const monthly = getMonthlyPrice(plan);
    const annual = getAnnualPrice(plan);
    const monthlyPaise = monthly?.amount_paise ?? 0;
    const annualPaise = annual?.amount_paise ?? 0;
    const planTrial = monthly?.trial_days ?? annual?.trial_days ?? 0;
    const yearlyFullPaise = monthlyPaise * 12;
    const yearlySavingsPct =
      yearlyFullPaise > 0 && annualPaise < yearlyFullPaise
        ? Math.round(((yearlyFullPaise - annualPaise) / yearlyFullPaise) * 100)
        : 0;
    const headlinePaise = billingCycleView === "annual" ? annualPaise : monthlyPaise;
    const enabledFeatures = (plan.features ?? []).filter((f) => f.enabled);

    return (
      <article
        key={plan.code}
        className={`flex flex-col justify-between rounded-2xl border bg-white p-6 shadow-2xs transition ${
          isPopular
            ? "border-accent ring-1 ring-accent/20"
            : "border-slate-200/90 hover:border-slate-300"
        }`}
      >
        <div>
          {/* Card Header */}
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`grid size-8 shrink-0 place-items-center rounded-xl ${
                    isOrg ? "bg-violet-50 text-violet-600" : "bg-indigo-50 text-indigo-600"
                  }`}
                >
                  {isOrg ? <Building2 className="size-4" /> : <Store className="size-4" />}
                </span>
                <h3 className="text-[16px] font-semibold text-slate-900">{plan.name}</h3>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <span
                  className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium ${
                    isOrg
                      ? "border-violet-200 bg-violet-50 text-violet-700"
                      : "border-indigo-200 bg-indigo-50 text-indigo-700"
                  }`}
                >
                  {isOrg ? "Organization" : "Store"}
                </span>
                {isPopular ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2.5 py-0.5 text-[11.5px] font-semibold text-accent">
                    <Star className="size-3" />
                    Recommended
                  </span>
                ) : null}
                <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11.5px] font-medium text-slate-600">
                  <Clock className="size-3 text-slate-400" />
                  {planTrial > 0 ? `${planTrial}d trial` : `Default (${platformTrialDays}d)`}
                </span>
              </div>
              <p className="mt-2.5 text-[13px] leading-relaxed text-slate-500">
                {plan.description || `Plan code: ${plan.code}`}
              </p>
            </div>

            <span
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium ${
                plan.status === "active"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                  : "border-slate-200 bg-slate-100 text-slate-600"
              }`}
            >
              <span
                className={`size-1.5 rounded-full ${
                  plan.status === "active" ? "bg-emerald-500" : "bg-slate-400"
                }`}
              />
              {plan.status === "active" ? "Active" : "Inactive"}
            </span>
          </div>

          {/* Pricing Block (Monthly & Yearly) */}
          <div className="mt-5 rounded-xl border border-slate-100 bg-slate-50/70 p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="flex items-baseline gap-1">
                <span className="num text-[28px] font-semibold leading-none tracking-tight text-slate-900">
                  ₹{Math.round(headlinePaise / 100).toLocaleString("en-IN")}
                </span>
                <span className="text-[13px] font-medium text-slate-500">
                  / {billingCycleView === "annual" ? "year" : "month"}
                </span>
              </div>
              {yearlySavingsPct > 0 ? (
                <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11.5px] font-semibold text-emerald-700">
                  Save {yearlySavingsPct}% yearly
                </span>
              ) : null}
            </div>
            <p className="num mt-1.5 text-[12.5px] text-slate-500">
              {billingCycleView === "annual"
                ? `Monthly option: ₹${Math.round(monthlyPaise / 100).toLocaleString("en-IN")} / month`
                : `Yearly option: ₹${Math.round(annualPaise / 100).toLocaleString("en-IN")} / year`}
            </p>
          </div>

          {/* Quotas & Limits */}
          <div className="mt-5">
            <div className="text-[11.5px] font-semibold uppercase tracking-wider text-slate-400">
              Resource limits
            </div>
            <ul className="mt-2 divide-y divide-slate-100 border-t border-slate-100">
              {plan.limits.map((limit) => (
                <li
                  key={limit.key}
                  className="flex items-center justify-between py-2 text-[13px]"
                >
                  <span className="text-slate-600">
                    {LIMIT_LABELS[limit.key] ?? limit.name}
                  </span>
                  <span className="num font-semibold text-slate-900">
                    {limit.value < 0 ? "Unlimited" : limit.value.toLocaleString("en-IN")}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          {/* Features */}
          <div className="mt-5">
            <div className="flex items-center justify-between">
              <span className="text-[11.5px] font-semibold uppercase tracking-wider text-slate-400">
                Included capabilities ({enabledFeatures.length})
              </span>
            </div>
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {enabledFeatures.map((feat) => (
                <span
                  key={feat.key}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1 text-[12px] font-medium text-slate-700"
                >
                  <Check className="size-3 text-emerald-600" />
                  {FEATURE_LABELS[feat.key]?.label ?? feat.name}
                </span>
              ))}
              {enabledFeatures.length === 0 ? (
                <span className="text-[12.5px] text-slate-400">No features enabled</span>
              ) : null}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="mt-6 flex items-center justify-between border-t border-slate-100 pt-4">
          <span className="text-[13px] font-medium text-slate-500">
            {plan.subscribers_count ?? 0}{" "}
            {plan.subscribers_count === 1 ? "subscriber" : "subscribers"}
          </span>
          <button
            type="button"
            onClick={() => openEditModal(plan)}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-[13px] font-semibold text-slate-800 shadow-2xs transition hover:border-accent/40 hover:bg-accent-soft/40 hover:text-accent"
          >
            <Pencil className="size-3.5" />
            Edit plan
          </button>
        </div>
      </article>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-12">
      {/* Header */}
      <AdminPageHeader
        icon={Layers}
        iconClass="bg-emerald-600 text-white"
        title="Plans & entitlements"
        subtitle="Manage Store plans (Single Store) and Organization plans (Multi-Store), monthly and yearly pricing, and trial duration."
        pills={
          <>
            <span className="inline-flex items-center rounded-full border border-slate-200 bg-white px-3 py-1 text-[12px] font-medium text-slate-700">
              {tenantPlans.length} tenant plans
            </span>
            <span className="inline-flex items-center rounded-full border border-violet-200 bg-violet-50 px-3 py-1 text-[12px] font-medium text-violet-700">
              {orgPlans.length} organization plans
            </span>
            <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-[12px] font-medium text-emerald-700">
              {platformTrialDays}-day default trial
            </span>
          </>
        }
        actions={
          <button
            type="button"
            onClick={() => {
              setNewTargetKind(activeTab === "organization" ? "organization" : "single_store");
              setCreatingPlan(true);
            }}
            className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-accent px-4 text-[13.5px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95"
          >
            <Plus className="size-4" />
            New plan
          </button>
        }
      />

      {/* Top Stat Tiles */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <AdminStatTile
          icon={Store}
          iconClass="bg-indigo-50 text-indigo-600"
          label="Store plans"
          value={tenantPlans.length}
          hint="Single-store retail tiers"
        />
        <AdminStatTile
          icon={Building2}
          iconClass="bg-violet-50 text-violet-600"
          label="Organization plans"
          value={orgPlans.length}
          hint="Multi-store directory tiers"
        />
        <AdminStatTile
          icon={Users}
          iconClass="bg-emerald-50 text-emerald-600"
          label="Subscribers"
          value={totalSubscribers}
          hint="Across active & trialing workspaces"
          href="/subscriptions"
        />
        <AdminStatTile
          icon={CalendarClock}
          iconClass="bg-amber-50 text-amber-600"
          label="Default trial"
          value={`${platformTrialDays}d`}
          hint="Synced with General Settings"
        />
      </div>

      {/* Platform Trial Duration Bar (synced with /general-settings) */}
      <section className="flex flex-col gap-4 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-2xs sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3.5">
          <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-amber-50 text-amber-600">
            <CalendarClock className="size-5" />
          </div>
          <div>
            <h2 className="text-[15px] font-semibold text-slate-900">
              Platform trial period duration
            </h2>
            <p className="mt-0.5 text-[13px] text-slate-500">
              Set the default free-trial days applied to newly onboarded tenants and organizations (shared with{" "}
              <Link href="/general-settings" className="font-semibold text-accent hover:underline">
                General settings
              </Link>
              ).
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-1.5">
            <input
              type="number"
              min={0}
              max={365}
              value={platformTrialDays}
              onChange={(e) => setPlatformTrialDays(Number(e.target.value))}
              aria-label="Default trial period in days"
              className="num h-8 w-20 rounded-lg border border-slate-200 bg-white px-2.5 text-center text-[13.5px] font-semibold text-slate-900 outline-none focus:border-accent"
            />
            <span className="text-[13px] font-medium text-slate-500">days</span>
          </div>
          <button
            type="button"
            onClick={() => void handleSavePlatformTrial()}
            disabled={savingTrialDays}
            className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:opacity-50"
          >
            <Save className="size-4" />
            <span>{savingTrialDays ? "Saving..." : "Save trial period"}</span>
          </button>
        </div>
      </section>

      {/* Audience Filter & Monthly / Yearly Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1 rounded-2xl border border-slate-200 bg-slate-50/90 p-1">
          {(
            [
              { id: "all", label: `All plans (${plans.length})` },
              { id: "single_store", label: `Store plans (${tenantPlans.length})` },
              { id: "organization", label: `Organization plans (${orgPlans.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`cursor-pointer rounded-xl px-4 py-2 text-[13px] transition ${
                activeTab === tab.id
                  ? "border border-slate-200/80 bg-white font-semibold text-slate-900 shadow-2xs"
                  : "font-medium text-slate-600 hover:text-slate-900"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="inline-flex items-center gap-1 rounded-2xl border border-slate-200 bg-white p-1 shadow-2xs">
          <button
            type="button"
            onClick={() => setBillingCycleView("monthly")}
            className={`cursor-pointer rounded-xl px-3.5 py-1.5 text-[13px] transition ${
              billingCycleView === "monthly"
                ? "bg-accent font-semibold text-accent-ink shadow-2xs"
                : "font-medium text-slate-600 hover:text-slate-900"
            }`}
          >
            Monthly
          </button>
          <button
            type="button"
            onClick={() => setBillingCycleView("annual")}
            className={`cursor-pointer rounded-xl px-3.5 py-1.5 text-[13px] transition ${
              billingCycleView === "annual"
                ? "bg-accent font-semibold text-accent-ink shadow-2xs"
                : "font-medium text-slate-600 hover:text-slate-900"
            }`}
          >
            Yearly
          </button>
        </div>
      </div>

      {/* Plans Content */}
      {loading ? (
        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-[440px] animate-pulse rounded-2xl border border-slate-200 bg-white p-6" />
          ))}
        </div>
      ) : (
        <div className="space-y-8">
          {(activeTab === "all" || activeTab === "single_store") && (
            <section className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <span className="grid size-8 place-items-center rounded-xl bg-indigo-50 text-indigo-600">
                    <Store className="size-4" />
                  </span>
                  <div>
                    <h2 className="text-[16px] font-semibold text-slate-900">
                      Store plans ({tenantPlans.length})
                    </h2>
                    <p className="text-[12.5px] text-slate-500">
                      Plans designed for standalone stores and single-brand outlets.
                    </p>
                  </div>
                </div>
              </div>
              <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
                {tenantPlans.map((plan) => renderPlanCard(plan))}
              </div>
            </section>
          )}

          {(activeTab === "all" || activeTab === "organization") && (
            <section className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <span className="grid size-8 place-items-center rounded-xl bg-violet-50 text-violet-600">
                    <Building2 className="size-4" />
                  </span>
                  <div>
                    <h2 className="text-[16px] font-semibold text-slate-900">
                      Organization plans ({orgPlans.length})
                    </h2>
                    <p className="text-[12.5px] text-slate-500">
                      Multi-store directory, consolidated venue analytics, and centralized billing plans.
                    </p>
                  </div>
                </div>
              </div>
              <div className="grid gap-5 md:grid-cols-2">
                {orgPlans.map((plan) => renderPlanCard(plan))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* Edit Plan Modal */}
      {editingPlan ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
              <div className="flex items-center gap-3">
                <span className="grid size-10 place-items-center rounded-xl bg-accent-soft text-accent">
                  <Layers className="size-5" />
                </span>
                <div>
                  <h2 className="text-[16px] font-semibold text-slate-900">
                    Edit plan — {editingPlan.name}
                  </h2>
                  <p className="text-[12.5px] text-slate-500">
                    Update monthly &amp; yearly prices, trial period, resource quotas, and included modules for{" "}
                    <code className="rounded bg-slate-100 px-1.5 py-0.5 text-[11.5px] font-semibold text-slate-700">
                      {editingPlan.code}
                    </code>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingPlan(null)}
                className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="size-4" />
              </button>
            </div>

            <form onSubmit={handleSavePlan} className="flex-1 space-y-6 overflow-y-auto p-6">
              {/* Identity & Pricing */}
              <div className="grid gap-4 sm:grid-cols-3">
                <label className="block text-[13px] font-medium text-slate-700">
                  Plan name
                  <input
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    required
                    className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 px-3 text-[13.5px] text-slate-900 outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-[13px] font-medium text-slate-700">
                  Plan audience
                  <select
                    value={editTargetKind}
                    onChange={(e) =>
                      setEditTargetKind(e.target.value as "single_store" | "organization")
                    }
                    className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-[13.5px] text-slate-900 outline-none focus:border-accent"
                  >
                    <option value="single_store">Tenant (Single Store)</option>
                    <option value="organization">Organization (Multi-Store)</option>
                  </select>
                </label>
                <label className="block text-[13px] font-medium text-slate-700">
                  Status
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value)}
                    className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-[13.5px] text-slate-900 outline-none focus:border-accent"
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </label>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <label className="block text-[13px] font-medium text-slate-700">
                  Monthly price (₹)
                  <input
                    type="number"
                    min={0}
                    value={editMonthlyRupees}
                    onChange={(e) => setEditMonthlyRupees(Number(e.target.value))}
                    required
                    className="num mt-1.5 h-10 w-full rounded-xl border border-slate-200 px-3 text-[13.5px] font-semibold text-slate-900 outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-[13px] font-medium text-slate-700">
                  Yearly price (₹)
                  <input
                    type="number"
                    min={0}
                    value={editAnnualRupees}
                    onChange={(e) => setEditAnnualRupees(Number(e.target.value))}
                    required
                    className="num mt-1.5 h-10 w-full rounded-xl border border-slate-200 px-3 text-[13.5px] font-semibold text-slate-900 outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-[13px] font-medium text-slate-700">
                  Plan trial period (days)
                  <input
                    type="number"
                    min={0}
                    max={365}
                    value={editTrialDays}
                    onChange={(e) => setEditTrialDays(Number(e.target.value))}
                    className="num mt-1.5 h-10 w-full rounded-xl border border-slate-200 px-3 text-[13.5px] font-semibold text-slate-900 outline-none focus:border-accent"
                  />
                </label>
              </div>

              <label className="block text-[13px] font-medium text-slate-700">
                Description
                <input
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  placeholder="Short description of who this plan is built for..."
                  className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 px-3 text-[13.5px] text-slate-900 outline-none focus:border-accent"
                />
              </label>

              {/* Quotas */}
              <div>
                <h3 className="text-[12px] font-semibold uppercase tracking-wider text-slate-400">
                  Resource limits (use -1 for Unlimited)
                </h3>
                <div className="mt-3 grid gap-3 sm:grid-cols-4">
                  {editingPlan.limits.map((lim) => (
                    <label
                      key={lim.key}
                      className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-[12.5px] font-medium text-slate-700"
                    >
                      <span className="block truncate text-[12px] text-slate-500">
                        {LIMIT_LABELS[lim.key] ?? lim.name}
                      </span>
                      <input
                        type="number"
                        min={-1}
                        value={editLimits[lim.key] ?? lim.value}
                        onChange={(e) =>
                          setEditLimits((prev) => ({
                            ...prev,
                            [lim.key]: Number(e.target.value),
                          }))
                        }
                        className="num mt-1.5 h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-[13px] font-semibold text-slate-900 outline-none focus:border-accent"
                      />
                    </label>
                  ))}
                </div>
              </div>

              {/* Modules */}
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-[12px] font-semibold uppercase tracking-wider text-slate-400">
                      Platform modules &amp; features
                    </h3>
                    <p className="mt-0.5 text-[12.5px] text-slate-500">
                      Toggle capabilities included in the {editName} plan.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 text-[12.5px] font-semibold">
                    <button
                      type="button"
                      onClick={() => {
                        const next: Record<string, boolean> = {};
                        editingPlan.features.forEach((f) => {
                          next[f.key] = true;
                        });
                        setEditFeatures(next);
                      }}
                      className="text-accent hover:underline"
                    >
                      Enable all
                    </button>
                    <span className="text-slate-300">·</span>
                    <button
                      type="button"
                      onClick={() => {
                        const next: Record<string, boolean> = {};
                        editingPlan.features.forEach((f) => {
                          next[f.key] = false;
                        });
                        setEditFeatures(next);
                      }}
                      className="text-slate-500 hover:underline"
                    >
                      Clear all
                    </button>
                  </div>
                </div>

                <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {editingPlan.features.map((feat) => {
                    const checked = Boolean(editFeatures[feat.key]);
                    const info = FEATURE_LABELS[feat.key] ?? {
                      label: feat.name,
                      group: feat.category || "Module",
                    };
                    return (
                      <button
                        key={feat.key}
                        type="button"
                        onClick={() =>
                          setEditFeatures((prev) => ({
                            ...prev,
                            [feat.key]: !prev[feat.key],
                          }))
                        }
                        className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition ${
                          checked
                            ? "border-accent bg-accent-soft/45 text-slate-900"
                            : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
                        }`}
                      >
                        <span
                          className={`mt-0.5 flex size-4 shrink-0 items-center justify-center rounded ${
                            checked
                              ? "bg-accent text-accent-ink"
                              : "border border-slate-300 bg-white"
                          }`}
                        >
                          {checked ? <Check className="size-3" /> : null}
                        </span>
                        <div className="min-w-0">
                          <div className="truncate text-[13px] font-semibold text-slate-900">
                            {info.label}
                          </div>
                          <div className="truncate text-[11px] text-slate-400">{feat.key}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={() => setEditingPlan(null)}
                  className="h-10 rounded-xl border border-slate-200 px-4 text-[13px] font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex h-10 items-center gap-2 rounded-xl bg-accent px-5 text-[13.5px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:opacity-60"
                >
                  <Save className="size-4" />
                  <span>{saving ? "Saving changes..." : "Save plan changes"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* New Plan Modal */}
      {creatingPlan ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div className="flex items-center gap-3">
                <span className="grid size-9 place-items-center rounded-xl bg-accent-soft text-accent">
                  <Plus className="size-4" />
                </span>
                <div>
                  <h2 className="text-[16px] font-semibold text-slate-900">Create new plan</h2>
                  <p className="text-[12.5px] text-slate-500">Add a monthly &amp; yearly tier for stores or organizations.</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCreatingPlan(false)}
                className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="size-4" />
              </button>
            </div>
            <form onSubmit={handleCreatePlan} className="mt-5 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <label className="block text-[13px] font-medium text-slate-700">
                  Plan display name
                  <input
                    required
                    placeholder="e.g. Growth Plus"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 px-3 text-[13.5px] text-slate-900 outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-[13px] font-medium text-slate-700">
                  Plan code (slug)
                  <input
                    required
                    placeholder="e.g. growth-plus"
                    value={newCode}
                    onChange={(e) => setNewCode(e.target.value)}
                    className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 px-3 font-mono text-[13px] text-slate-900 outline-none focus:border-accent"
                  />
                </label>
              </div>
              <label className="block text-[13px] font-medium text-slate-700">
                Plan audience
                <select
                  value={newTargetKind}
                  onChange={(e) =>
                    setNewTargetKind(e.target.value as "single_store" | "organization")
                  }
                  className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-[13.5px] text-slate-900 outline-none focus:border-accent"
                >
                  <option value="single_store">Store plan (Single Store)</option>
                  <option value="organization">Organization plan (Multi-Store)</option>
                </select>
              </label>
              <label className="block text-[13px] font-medium text-slate-700">
                Description
                <input
                  placeholder="Short description of target customers..."
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 px-3 text-[13.5px] text-slate-900 outline-none focus:border-accent"
                />
              </label>
              <div className="grid grid-cols-3 gap-3">
                <label className="block text-[13px] font-medium text-slate-700">
                  Monthly (₹)
                  <input
                    type="number"
                    required
                    min={0}
                    value={newMonthlyRupees}
                    onChange={(e) => setNewMonthlyRupees(Number(e.target.value))}
                    className="num mt-1.5 h-10 w-full rounded-xl border border-slate-200 px-3 text-[13.5px] font-semibold text-slate-900 outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-[13px] font-medium text-slate-700">
                  Yearly (₹)
                  <input
                    type="number"
                    required
                    min={0}
                    value={newAnnualRupees}
                    onChange={(e) => setNewAnnualRupees(Number(e.target.value))}
                    className="num mt-1.5 h-10 w-full rounded-xl border border-slate-200 px-3 text-[13.5px] font-semibold text-slate-900 outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-[13px] font-medium text-slate-700">
                  Trial (days)
                  <input
                    type="number"
                    min={0}
                    max={365}
                    value={newTrialDays}
                    onChange={(e) => setNewTrialDays(Number(e.target.value))}
                    className="num mt-1.5 h-10 w-full rounded-xl border border-slate-200 px-3 text-[13.5px] font-semibold text-slate-900 outline-none focus:border-accent"
                  />
                </label>
              </div>
              <div className="flex justify-end gap-2.5 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={() => setCreatingPlan(false)}
                  className="h-10 rounded-xl border border-slate-200 px-4 text-[13px] font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="h-10 rounded-xl bg-accent px-5 text-[13.5px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:opacity-60"
                >
                  {saving ? "Creating..." : "Create plan"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
