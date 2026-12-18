"use client";

import { Check, Layers, Pencil, Plus, RefreshCw, ShieldCheck, Trash2, X } from "lucide-react";
import { useState, type FormEvent } from "react";
import { confirmAction } from "@selfx/ui";
import { formatInrFromPaise, getXsrfToken, type FranchisePlan } from "./franchise-types";

export function FranchisePlansModal({
  open,
  plans,
  onClose,
  onChanged,
}: {
  open: boolean;
  plans: FranchisePlan[];
  onClose: () => void;
  onChanged: () => Promise<void> | void;
}) {
  const [editing, setEditing] = useState<FranchisePlan | null>(null);
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [billingCycle, setBillingCycle] = useState<"monthly" | "yearly" | "quarterly">("monthly");
  const [priceRupees, setPriceRupees] = useState("25000");
  const [setupFeeRupees, setSetupFeeRupees] = useState("150000");
  const [depositRupees, setDepositRupees] = useState("200000");
  const [royaltyPercent, setRoyaltyPercent] = useState("5");
  const [marketingPercent, setMarketingPercent] = useState("1");
  const [territoryKm, setTerritoryKm] = useState("5");
  const [description, setDescription] = useState("");
  const [featuresText, setFeaturesText] = useState("Brand License & Signage\nPOS & Catalog Sync\nDedicated Franchise Portal");

  if (!open) return null;

  function openNewForm() {
    setEditing(null);
    setCreating(true);
    setError(null);
    setName("");
    setBillingCycle("monthly");
    setPriceRupees("25000");
    setSetupFeeRupees("150000");
    setDepositRupees("200000");
    setRoyaltyPercent("5");
    setMarketingPercent("1");
    setTerritoryKm("5");
    setDescription("");
    setFeaturesText("Brand License & Signage\nPOS & Catalog Sync\nDedicated Franchise Portal");
  }

  function openEditForm(plan: FranchisePlan) {
    setCreating(false);
    setEditing(plan);
    setError(null);
    setName(plan.name);
    setBillingCycle(plan.billing_cycle);
    setPriceRupees(String((plan.price_paise || 0) / 100));
    setSetupFeeRupees(String((plan.setup_fee_paise || 0) / 100));
    setDepositRupees(String((plan.security_deposit_paise || 0) / 100));
    setRoyaltyPercent(String((plan.royalty_bps || 0) / 100));
    setMarketingPercent(String((plan.marketing_fee_bps || 0) / 100));
    setTerritoryKm(String(plan.territory_radius_km ?? 5));
    setDescription(plan.description || "");
    setFeaturesText((plan.features || []).join("\n"));
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const features = featuresText
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
      const url = editing ? `/api/v1/franchises/plans/${editing.id}` : "/api/v1/franchises/plans";
      const res = await fetch(url, {
        method: editing ? "PUT" : "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getXsrfToken(),
        },
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim() || null,
          billing_cycle: billingCycle,
          price_rupees: Number(priceRupees) || 0,
          setup_fee_rupees: Number(setupFeeRupees) || 0,
          security_deposit_rupees: Number(depositRupees) || 0,
          royalty_percent: Number(royaltyPercent) || 0,
          marketing_fee_percent: Number(marketingPercent) || 0,
          territory_radius_km: Number(territoryKm) || 5,
          features,
          is_active: true,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body?.error?.message ?? "Could not save franchise plan.");
        return;
      }
      setCreating(false);
      setEditing(null);
      await onChanged();
    } catch {
      setError("Network error while saving franchise plan.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(plan: FranchisePlan) {
    const confirmed = await confirmAction({
      title: "Delete franchise plan?",
      message: `Delete or deactivate franchise plan "${plan.name}"?`,
      confirmLabel: "Delete",
      tone: "danger",
    });
    if (!confirmed) return;
    const res = await fetch(`/api/v1/franchises/plans/${plan.id}`, {
      method: "DELETE",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "X-XSRF-TOKEN": getXsrfToken(),
      },
    });
    if (res.ok) {
      await onChanged();
    }
  }

  const formActive = creating || editing !== null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-xs">
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl">
        <div className="flex items-center justify-between border-b border-line px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-xl bg-orange-50 text-[#ea580c] border border-orange-200 dark:bg-orange-950/40 dark:border-orange-900/50">
              <Layers size={18} />
            </div>
            <div>
              <h2 className="text-[16px] font-semibold text-ink">Franchise Commercial Plans</h2>
              <p className="text-[12.5px] text-muted">
                Create monthly, quarterly, and annual franchise tiers with setup fees, deposits, and gross royalty rates.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {!formActive ? (
              <button
                type="button"
                onClick={openNewForm}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#ea580c] px-3.5 text-[12.5px] font-semibold text-white shadow-2xs transition hover:bg-[#c2410c] cursor-pointer"
              >
                <Plus size={14} />
                Create plan
              </button>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close franchise plans"
              title="Close franchise plans"
              className="rounded-xl p-1.5 text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {error ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-[12.5px] font-medium text-rose-700">
              {error}
            </div>
          ) : null}

          {formActive ? (
            <form onSubmit={handleSave} className="rounded-2xl border border-line bg-surface-muted/30 p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-line pb-3">
                <h3 className="text-[14.5px] font-semibold text-ink">
                  {editing ? `Edit "${editing.name}"` : "New franchise plan"}
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setCreating(false);
                    setEditing(null);
                  }}
                  className="text-[12.5px] font-medium text-muted hover:text-ink cursor-pointer"
                >
                  Back to plans
                </button>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="mb-1.5 block text-[12.5px] font-medium text-ink">Plan name *</label>
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Signature Flagship Monthly"
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-[12.5px] font-medium text-ink">Billing cycle *</label>
                  <select
                    value={billingCycle}
                    onChange={(e) => setBillingCycle(e.target.value as "monthly" | "yearly" | "quarterly")}
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
                  >
                    <option value="monthly">Monthly</option>
                    <option value="quarterly">Quarterly</option>
                    <option value="yearly">Yearly</option>
                  </select>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <label className="mb-1.5 block text-[12.5px] font-medium text-ink">
                    Recurring fee (₹ / {billingCycle})
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={priceRupees}
                    onChange={(e) => setPriceRupees(e.target.value)}
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-[13px] text-ink outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-[12.5px] font-medium text-ink">Onboarding / setup fee (₹)</label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={setupFeeRupees}
                    onChange={(e) => setSetupFeeRupees(e.target.value)}
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-[13px] text-ink outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-[12.5px] font-medium text-ink">Security deposit (₹)</label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={depositRupees}
                    onChange={(e) => setDepositRupees(e.target.value)}
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-[13px] text-ink outline-none focus:border-accent"
                  />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <label className="mb-1.5 block text-[12.5px] font-medium text-ink">Sales royalty (%)</label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.25"
                    value={royaltyPercent}
                    onChange={(e) => setRoyaltyPercent(e.target.value)}
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-[13px] text-ink outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-[12.5px] font-medium text-ink">Brand marketing fund (%)</label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.25"
                    value={marketingPercent}
                    onChange={(e) => setMarketingPercent(e.target.value)}
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-[13px] text-ink outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-[12.5px] font-medium text-ink">Protected radius (km)</label>
                  <input
                    type="number"
                    min="0.5"
                    max="500"
                    step="0.5"
                    value={territoryKm}
                    onChange={(e) => setTerritoryKm(e.target.value)}
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-[13px] text-ink outline-none focus:border-accent"
                  />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-[12.5px] font-medium text-ink">Description</label>
                  <textarea
                    rows={3}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Summary shown to franchise partners..."
                    className="w-full rounded-xl border border-line bg-surface p-3 text-[13px] text-ink outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-[12.5px] font-medium text-ink">Included benefits (one per line)</label>
                  <textarea
                    rows={3}
                    value={featuresText}
                    onChange={(e) => setFeaturesText(e.target.value)}
                    className="w-full rounded-xl border border-line bg-surface p-3 text-[13px] text-ink outline-none focus:border-accent"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setCreating(false);
                    setEditing(null);
                  }}
                  className="inline-flex h-9 items-center rounded-xl border border-line bg-surface px-4 text-[12.5px] font-medium text-ink hover:bg-surface-muted cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#ea580c] px-4 text-[12.5px] font-semibold text-white hover:bg-[#c2410c] disabled:opacity-60 cursor-pointer"
                >
                  {saving ? <RefreshCw size={13} className="animate-spin" /> : <Check size={13} />}
                  {editing ? "Save plan changes" : "Create plan"}
                </button>
              </div>
            </form>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {plans.map((plan) => (
                <div
                  key={plan.id}
                  className={`flex flex-col justify-between rounded-2xl border p-4 shadow-2xs ${
                    plan.is_active ? "border-line bg-surface" : "border-line/60 bg-surface-muted/40 opacity-75"
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="inline-flex items-center rounded-md bg-orange-50 px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide text-[#ea580c] border border-orange-200 dark:bg-orange-950/40 dark:border-orange-900/50">
                          {plan.billing_cycle}
                        </span>
                        <h3 className="mt-1.5 text-[15px] font-semibold text-ink">{plan.name}</h3>
                        <p className="text-[11px] font-mono text-muted">{plan.code}</p>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditForm(plan)}
                          className="rounded-lg p-1.5 text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
                          title="Edit plan"
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(plan)}
                          className="rounded-lg p-1.5 text-rose-500 hover:bg-rose-50 cursor-pointer"
                          title="Delete plan"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>

                    <div className="rounded-xl border border-line bg-surface-muted/40 p-3">
                      <div className="text-[20px] font-bold text-ink">
                        {formatInrFromPaise(plan.price_paise)}
                        <span className="text-[12px] font-normal text-muted"> / {plan.billing_cycle}</span>
                      </div>
                      <div className="mt-1.5 grid grid-cols-2 gap-1 text-[11.5px] text-muted">
                        <span>Setup: {formatInrFromPaise(plan.setup_fee_paise)}</span>
                        <span>Deposit: {formatInrFromPaise(plan.security_deposit_paise)}</span>
                        <span>Royalty: {(plan.royalty_bps / 100).toFixed(1)}%</span>
                        <span>Radius: {plan.territory_radius_km} km</span>
                      </div>
                    </div>

                    {plan.description ? <p className="text-[12px] text-muted">{plan.description}</p> : null}

                    <ul className="space-y-1.5 pt-1">
                      {(plan.features || []).map((feat) => (
                        <li key={feat} className="flex items-start gap-2 text-[12px] text-ink">
                          <ShieldCheck size={13} className="mt-0.5 shrink-0 text-emerald-600" />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
