"use client";

import {
  Button,
  ErrorStateBanner,
  InfoTooltip,
  StatusBadge,
  notify,
} from "@selfx/ui";
import {
  ArrowRight,
  Award,
  Clock,
  Crown,
  Eye,
  Mail,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  Repeat,
  ShoppingBag,
  Smartphone,
  Trash2,
  TrendingUp,
  UserPlus,
  Users,
  Wallet,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  MarketingApiError,
  marketingFetch,
  type MarketingSegment,
  type SegmentCriteriaKey,
  type SegmentPreviewResponse,
  type SegmentRules,
} from "../marketing-api";
import { MarketingNav } from "../marketing-nav";
import { ConfirmDialog } from "../recipients-drawer";

interface CriteriaOption {
  key: SegmentCriteriaKey;
  label: string;
  helper: string;
  icon: typeof Users;
}

const CRITERIA_OPTIONS: CriteriaOption[] = [
  {
    key: "all_customers",
    label: "All Store Customers",
    helper: "Every active customer from POS billing and online store orders.",
    icon: Users,
  },
  {
    key: "online_buyers",
    label: "Online Store Buyers",
    helper: "Shoppers who have placed at least one online delivery or pickup order.",
    icon: ShoppingBag,
  },
  {
    key: "vip",
    label: "VIP & High Spenders",
    helper: "Shoppers meeting your minimum lifetime spend (₹) or loyalty points threshold.",
    icon: Crown,
  },
  {
    key: "frequent",
    label: "Frequent Shoppers",
    helper: "Repeat customers with at least N completed POS or online orders.",
    icon: Repeat,
  },
  {
    key: "inactive",
    label: "Inactive / Dormant Customers",
    helper: "Past buyers with no store order or POS bill in the last N days.",
    icon: Clock,
  },
  {
    key: "new_customers",
    label: "New Customers",
    helper: "Customers registered or added at checkout within the last N days.",
    icon: UserPlus,
  },
  {
    key: "khata",
    label: "Active Khata / Store Credit",
    helper: "Customers currently carrying an open Khata / store credit balance.",
    icon: Wallet,
  },
  {
    key: "loyalty_tier",
    label: "Loyalty Program Tier",
    helper: "Customers currently in a specific loyalty tier (Bronze, Silver, Gold, Platinum).",
    icon: Award,
  },
];

function inferSegmentRuleState(seg: MarketingSegment): {
  criteria: SegmentCriteriaKey;
  minSpendRupees: number;
  minLoyaltyPoints: number;
  minOrders: number;
  inactiveDays: number;
  newDays: number;
  tier: string;
} {
  const rules: SegmentRules = seg.rules || {};
  const raw = String(rules.criteria ?? rules.type ?? "").toLowerCase().trim();
  const nameLower = seg.name.toLowerCase();

  let criteria: SegmentCriteriaKey = "all_customers";
  if (raw === "online_buyers" || raw === "online" || rules.purchased_online) {
    criteria = "online_buyers";
  } else if (raw === "vip" || raw === "high_spend" || raw === "high_value" || rules.min_spend_paise || rules.min_spend_rupees) {
    criteria = "vip";
  } else if (raw === "inactive" || raw === "dormant" || raw === "winback" || rules.inactive_days || rules.days_since_last_order) {
    criteria = "inactive";
  } else if (raw === "frequent" || raw === "repeat" || (rules.min_orders && !rules.purchased_online)) {
    criteria = "frequent";
  } else if (raw === "new_customers" || raw === "new" || rules.new_days) {
    criteria = "new_customers";
  } else if (raw === "khata" || raw === "credit") {
    criteria = "khata";
  } else if (raw === "loyalty_tier" || raw === "tier" || rules.tier) {
    criteria = "loyalty_tier";
  } else if (raw === "all_customers" || raw === "all") {
    criteria = "all_customers";
  } else if (nameLower.includes("inactive") || nameLower.includes("dormant")) {
    criteria = "inactive";
  } else if (nameLower.includes("vip") || nameLower.includes("high spend")) {
    criteria = "vip";
  } else if (nameLower.includes("frequent") || nameLower.includes("repeat")) {
    criteria = "frequent";
  } else if (nameLower.includes("online")) {
    criteria = "online_buyers";
  } else if (nameLower.includes("khata")) {
    criteria = "khata";
  } else if (nameLower.includes("new")) {
    criteria = "new_customers";
  }

  const minSpendRupees =
    typeof rules.min_spend_paise === "number"
      ? Math.round(rules.min_spend_paise / 100)
      : typeof rules.min_spend_rupees === "number"
        ? rules.min_spend_rupees
        : 2000;

  return {
    criteria,
    minSpendRupees,
    minLoyaltyPoints: typeof rules.min_loyalty_points === "number" ? rules.min_loyalty_points : 250,
    minOrders: typeof rules.min_orders === "number" ? rules.min_orders : 3,
    inactiveDays:
      typeof rules.inactive_days === "number"
        ? rules.inactive_days
        : typeof rules.days_since_last_order === "number"
          ? rules.days_since_last_order
          : typeof rules.days === "number"
            ? rules.days
            : 30,
    newDays:
      typeof rules.new_days === "number"
        ? rules.new_days
        : typeof rules.days === "number"
          ? rules.days
          : 30,
    tier: typeof rules.tier === "string" && rules.tier ? rules.tier.toLowerCase() : "gold",
  };
}

function summarizeRule(seg: MarketingSegment): string {
  const parsed = inferSegmentRuleState(seg);
  switch (parsed.criteria) {
    case "all_customers":
      return "All active shoppers";
    case "online_buyers":
      return "1+ online orders";
    case "vip":
      return `Spend ≥ ₹${parsed.minSpendRupees.toLocaleString("en-IN")}`;
    case "frequent":
      return `${parsed.minOrders}+ completed orders`;
    case "inactive":
      return `Inactive ${parsed.inactiveDays}+ days`;
    case "new_customers":
      return `Joined in last ${parsed.newDays} days`;
    case "khata":
      return "Open Khata balance > ₹0";
    case "loyalty_tier":
      return `Loyalty tier: ${parsed.tier.charAt(0).toUpperCase() + parsed.tier.slice(1)}`;
  }
}

export default function MarketingSegmentsPage() {
  const [segments, setSegments] = useState<MarketingSegment[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<{
    message: string;
    code?: string;
    requestId?: string;
  } | null>(null);

  // Create / Edit Modal
  const [showModal, setShowModal] = useState(false);
  const [editingSeg, setEditingSeg] = useState<MarketingSegment | null>(null);
  const [saving, setSaving] = useState(false);

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [criteria, setCriteria] = useState<SegmentCriteriaKey>("all_customers");
  const [minSpendRupees, setMinSpendRupees] = useState(2000);
  const [minLoyaltyPoints, setMinLoyaltyPoints] = useState(250);
  const [minOrders, setMinOrders] = useState(3);
  const [inactiveDays, setInactiveDays] = useState(30);
  const [newDays, setNewDays] = useState(30);
  const [tier, setTier] = useState("gold");

  // Live Audience Preview Modal
  const [previewSeg, setPreviewSeg] = useState<MarketingSegment | null>(null);
  const [previewChannel, setPreviewChannel] = useState<"any" | "whatsapp" | "sms" | "email">("any");
  const [previewData, setPreviewData] = useState<SegmentPreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  // Delete Confirmation
  const [deleteTarget, setDeleteTarget] = useState<MarketingSegment | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadSegments = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    setLoadError(null);
    try {
      const res = await marketingFetch<MarketingSegment[]>("/api/v1/marketing/segments");
      setSegments(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      setLoadError({
        message:
          err instanceof MarketingApiError
            ? err.message
            : "Could not load customer segments.",
        code: err instanceof MarketingApiError ? err.code : undefined,
        requestId: err instanceof MarketingApiError ? err.requestId : undefined,
      });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadSegments(false);
  }, [loadSegments]);

  const loadPreview = useCallback(
    async (segmentId: string, channel: "any" | "whatsapp" | "sms" | "email") => {
      setPreviewLoading(true);
      setPreviewError(null);
      try {
        const res = await marketingFetch<SegmentPreviewResponse>(
          `/api/v1/marketing/segments/${segmentId}/preview?channel=${channel}`,
        );
        setPreviewData(res.data);
      } catch (err) {
        setPreviewError(
          err instanceof MarketingApiError
            ? err.message
            : "Unable to preview segment audience.",
        );
      } finally {
        setPreviewLoading(false);
      }
    },
    [],
  );

  function openPreview(seg: MarketingSegment) {
    setPreviewSeg(seg);
    setPreviewChannel("any");
    setPreviewData(null);
    void loadPreview(seg.id, "any");
  }

  function handleChangePreviewChannel(ch: "any" | "whatsapp" | "sms" | "email") {
    setPreviewChannel(ch);
    if (previewSeg) {
      void loadPreview(previewSeg.id, ch);
    }
  }

  function openCreateModal() {
    setEditingSeg(null);
    setName("");
    setDescription("");
    setCriteria("all_customers");
    setMinSpendRupees(2000);
    setMinLoyaltyPoints(250);
    setMinOrders(3);
    setInactiveDays(30);
    setNewDays(30);
    setTier("gold");
    setShowModal(true);
  }

  function openEditModal(seg: MarketingSegment) {
    const parsed = inferSegmentRuleState(seg);
    setEditingSeg(seg);
    setName(seg.name);
    setDescription(seg.description || "");
    setCriteria(parsed.criteria);
    setMinSpendRupees(parsed.minSpendRupees);
    setMinLoyaltyPoints(parsed.minLoyaltyPoints);
    setMinOrders(parsed.minOrders);
    setInactiveDays(parsed.inactiveDays);
    setNewDays(parsed.newDays);
    setTier(parsed.tier);
    setShowModal(true);
  }

  function buildRulesPayload(): SegmentRules {
    switch (criteria) {
      case "vip":
        return {
          criteria: "vip",
          min_spend_paise: Math.max(0, Math.round(minSpendRupees)) * 100,
          min_loyalty_points: Math.max(0, Math.round(minLoyaltyPoints)),
        };
      case "frequent":
        return {
          criteria: "frequent",
          min_orders: Math.max(1, Math.round(minOrders)),
        };
      case "inactive":
        return {
          criteria: "inactive",
          inactive_days: Math.max(1, Math.round(inactiveDays)),
        };
      case "new_customers":
        return {
          criteria: "new_customers",
          new_days: Math.max(1, Math.round(newDays)),
        };
      case "loyalty_tier":
        return {
          criteria: "loyalty_tier",
          tier,
        };
      default:
        return { criteria };
    }
  }

  async function handleSaveSegment(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      notify.error("Please enter a segment name.");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        description: description.trim() || null,
        rules: buildRulesPayload(),
      };

      if (editingSeg) {
        const res = await marketingFetch<{ id: string; estimated_count: number }>(
          `/api/v1/marketing/segments/${editingSeg.id}`,
          {
            method: "PUT",
            body: JSON.stringify(payload),
          },
        );
        notify.success(
          `Segment "${payload.name}" updated (${res.data.estimated_count} matching shoppers).`,
        );
      } else {
        const res = await marketingFetch<{ id: string; estimated_count: number }>(
          "/api/v1/marketing/segments",
          {
            method: "POST",
            body: JSON.stringify(payload),
          },
        );
        notify.success(
          `Segment "${payload.name}" created (${res.data.estimated_count} matching shoppers).`,
        );
      }

      setShowModal(false);
      void loadSegments(false);
    } catch (err) {
      notify.error(
        err instanceof MarketingApiError ? err.message : "Failed to save segment.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await marketingFetch<{ deleted: boolean }>(
        `/api/v1/marketing/segments/${deleteTarget.id}`,
        { method: "DELETE" },
      );
      notify.success(`Segment "${deleteTarget.name}" deleted.`);
      setDeleteTarget(null);
      void loadSegments(false);
    } catch (err) {
      notify.error(
        err instanceof MarketingApiError ? err.message : "Failed to delete segment.",
      );
    } finally {
      setDeleting(false);
    }
  }

  const selectedOption = CRITERIA_OPTIONS.find((o) => o.key === criteria) ?? CRITERIA_OPTIONS[0];

  return (
    <div className="space-y-6 pb-12">
      <MarketingNav
        title="Customer Segments"
        subtitle="Build live dynamic audiences from POS billing, online store orders, Khata balances, and loyalty tiers."
        actionButton={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="md"
              onClick={() => void loadSegments(true)}
              disabled={refreshing}
            >
              <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
              <span>Refresh Counts</span>
            </Button>
            <Button variant="primary" size="md" onClick={openCreateModal}>
              <Plus className="h-4 w-4" />
              <span>Create Segment</span>
            </Button>
          </div>
        }
      />

      {loadError ? (
        <ErrorStateBanner
          title="Could not load segments"
          message={loadError.message}
          code={loadError.code}
          requestId={loadError.requestId}
          onRetry={() => void loadSegments(true)}
          retrying={refreshing}
        />
      ) : null}

      {/* Segments Grid */}
      {loading ? (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-56 animate-pulse rounded-2xl border border-line bg-surface"
            />
          ))}
        </div>
      ) : segments.length > 0 ? (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {segments.map((seg) => {
            const parsed = inferSegmentRuleState(seg);
            const meta =
              CRITERIA_OPTIONS.find((o) => o.key === parsed.criteria) ?? CRITERIA_OPTIONS[0];
            const Icon = meta.icon;

            return (
              <div
                key={seg.id}
                className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-6 shadow-2xs transition hover:border-accent/40 hover:shadow-sm"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="rounded-xl bg-accent-soft p-2.5 text-accent">
                      <Icon className="h-5 w-5" />
                    </div>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-bg px-3 py-1 text-xs font-bold text-ink">
                      <TrendingUp className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      {seg.estimated_count.toLocaleString("en-IN")} shoppers
                    </span>
                  </div>

                  <h3 className="mt-4 text-base font-bold text-ink">{seg.name}</h3>
                  <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted">
                    {seg.description || meta.helper}
                  </p>

                  <div className="mt-3.5 inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg px-2.5 py-1 text-[11px] font-semibold text-muted">
                    <span>Rule:</span>
                    <span className="text-ink">{summarizeRule(seg)}</span>
                  </div>
                </div>

                <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => openPreview(seg)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-semibold text-muted transition hover:bg-surface-muted hover:text-ink"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>Preview</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditModal(seg)}
                      title="Edit segment"
                      className="cursor-pointer rounded-lg border border-line bg-surface p-1.5 text-muted transition hover:bg-surface-muted hover:text-ink"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(seg)}
                      title="Delete segment"
                      className="cursor-pointer rounded-lg border border-line bg-surface p-1.5 text-muted transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <Link
                    href={`/marketing/campaigns?segment=${encodeURIComponent(seg.name)}`}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-accent-soft px-3 py-1.5 text-xs font-semibold text-accent transition hover:bg-accent-btn hover:text-accent-ink"
                  >
                    <span>Launch Campaign</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-2xl border border-dashed border-line bg-surface p-12 text-center">
          <Users className="mx-auto h-10 w-10 text-faint" />
          <h3 className="mt-3 text-sm font-bold text-ink">No customer segments yet</h3>
          <p className="mt-1 text-xs text-muted">
            Create dynamic retail audience rules to target VIP buyers, dormant shoppers, or loyalty tiers.
          </p>
          <div className="mt-4">
            <Button variant="primary" size="sm" onClick={openCreateModal}>
              <Plus className="h-4 w-4" />
              <span>Create Segment</span>
            </Button>
          </div>
        </div>
      )}

      {/* Create / Edit Segment Modal */}
      {showModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/55 p-4 backdrop-blur-xs">
          <div className="my-6 w-full max-w-xl rounded-2xl border border-line bg-surface p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-line pb-4">
              <div>
                <h2 className="text-lg font-bold text-ink">
                  {editingSeg ? "Edit Customer Segment" : "Create Audience Segment"}
                </h2>
                <p className="text-xs text-muted">
                  Audience counts recalculate dynamically against live store orders and POS customers.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                aria-label="Close modal"
                className="cursor-pointer rounded-xl p-1.5 text-muted hover:bg-surface-muted hover:text-ink"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveSegment} className="mt-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-muted">
                  Segment Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Festive VIP Shoppers (₹5,000+)"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3.5 text-sm text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-muted">
                  Description
                </label>
                <textarea
                  rows={2}
                  placeholder="Optional note explaining who belongs in this segment..."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-line bg-bg p-3 text-sm text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1.5 flex items-center text-xs font-semibold uppercase tracking-wider text-muted">
                  Audience Rule Criteria
                  <InfoTooltip
                    title="Dynamic Evaluation"
                    content="Evaluated in real time across POS sales, online store orders, Khata balances, and loyalty points."
                  />
                </label>
                <select
                  value={criteria}
                  onChange={(e) => setCriteria(e.target.value as SegmentCriteriaKey)}
                  className="h-10 w-full cursor-pointer rounded-xl border border-line bg-surface px-3.5 text-sm font-medium text-ink focus:border-accent focus:outline-none"
                >
                  {CRITERIA_OPTIONS.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[11.5px] text-muted">{selectedOption.helper}</p>
              </div>

              {/* Dynamic Rule Parameters */}
              {criteria === "vip" ? (
                <div className="grid grid-cols-1 gap-3 rounded-xl border border-line bg-bg p-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-ink">
                      Minimum Lifetime Spend (₹)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={100}
                      value={minSpendRupees}
                      onChange={(e) => setMinSpendRupees(Number(e.target.value) || 0)}
                      className="mt-1.5 h-9 w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink focus:border-accent focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-ink">
                      Or Min Loyalty Points
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={50}
                      value={minLoyaltyPoints}
                      onChange={(e) => setMinLoyaltyPoints(Number(e.target.value) || 0)}
                      className="mt-1.5 h-9 w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink focus:border-accent focus:outline-none"
                    />
                  </div>
                </div>
              ) : null}

              {criteria === "frequent" ? (
                <div className="rounded-xl border border-line bg-bg p-4">
                  <label className="block text-xs font-semibold text-ink">
                    Minimum Completed Orders (POS + Online)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={minOrders}
                    onChange={(e) => setMinOrders(Math.max(1, Number(e.target.value) || 1))}
                    className="mt-1.5 h-9 w-40 rounded-xl border border-line bg-surface px-3 text-sm text-ink focus:border-accent focus:outline-none"
                  />
                </div>
              ) : null}

              {criteria === "inactive" ? (
                <div className="rounded-xl border border-line bg-bg p-4">
                  <label className="block text-xs font-semibold text-ink">
                    Days Since Last Purchase
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={730}
                    value={inactiveDays}
                    onChange={(e) => setInactiveDays(Math.max(1, Number(e.target.value) || 30))}
                    className="mt-1.5 h-9 w-40 rounded-xl border border-line bg-surface px-3 text-sm text-ink focus:border-accent focus:outline-none"
                  />
                </div>
              ) : null}

              {criteria === "new_customers" ? (
                <div className="rounded-xl border border-line bg-bg p-4">
                  <label className="block text-xs font-semibold text-ink">
                    Joined Within Last (Days)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    value={newDays}
                    onChange={(e) => setNewDays(Math.max(1, Number(e.target.value) || 30))}
                    className="mt-1.5 h-9 w-40 rounded-xl border border-line bg-surface px-3 text-sm text-ink focus:border-accent focus:outline-none"
                  />
                </div>
              ) : null}

              {criteria === "loyalty_tier" ? (
                <div className="rounded-xl border border-line bg-bg p-4">
                  <label className="block text-xs font-semibold text-ink">
                    Target Loyalty Tier
                  </label>
                  <select
                    value={tier}
                    onChange={(e) => setTier(e.target.value)}
                    className="mt-1.5 h-9 w-full cursor-pointer rounded-xl border border-line bg-surface px-3 text-sm font-medium text-ink focus:border-accent focus:outline-none"
                  >
                    <option value="bronze">Bronze</option>
                    <option value="silver">Silver</option>
                    <option value="gold">Gold</option>
                    <option value="platinum">Platinum</option>
                  </select>
                </div>
              ) : null}

              <div className="flex items-center justify-end gap-2.5 border-t border-line pt-4">
                <Button
                  variant="secondary"
                  size="md"
                  onClick={() => setShowModal(false)}
                  disabled={saving}
                >
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="md" disabled={saving}>
                  {saving ? <RefreshCw className="h-4 w-4 animate-spin" /> : null}
                  <span>{editingSeg ? "Update Segment" : "Save Segment"}</span>
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Live Audience Preview Modal */}
      {previewSeg ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
          <div className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-line bg-bg px-6 py-4">
              <div>
                <span className="text-[11px] font-semibold uppercase tracking-wider text-accent">
                  Live Audience Preview
                </span>
                <h2 className="mt-0.5 text-lg font-bold text-ink">{previewSeg.name}</h2>
              </div>
              <button
                type="button"
                onClick={() => setPreviewSeg(null)}
                aria-label="Close audience preview"
                className="cursor-pointer rounded-xl p-1.5 text-muted hover:bg-surface-muted hover:text-ink"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Channel Filter Strip */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-6 py-3">
              <div className="inline-flex items-center gap-1 rounded-xl border border-line bg-bg p-1">
                {(
                  [
                    { id: "any", label: "All Reachable", icon: Users },
                    { id: "whatsapp", label: "WhatsApp", icon: Smartphone },
                    { id: "sms", label: "SMS", icon: MessageSquare },
                    { id: "email", label: "Email", icon: Mail },
                  ] as const
                ).map((ch) => {
                  const Icon = ch.icon;
                  const active = previewChannel === ch.id;
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => handleChangePreviewChannel(ch.id)}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                        active
                          ? "bg-accent-btn text-accent-ink shadow-2xs"
                          : "text-muted hover:bg-surface-muted hover:text-ink"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span>{ch.label}</span>
                    </button>
                  );
                })}
              </div>

              <StatusBadge
                status="active"
                label={`${previewData ? previewData.total.toLocaleString("en-IN") : "…"} matched`}
              />
            </div>

            <div className="flex-1 overflow-y-auto p-6">
              {previewError ? (
                <ErrorStateBanner
                  title="Preview failed"
                  message={previewError}
                  onRetry={() => void loadPreview(previewSeg.id, previewChannel)}
                  retrying={previewLoading}
                />
              ) : previewLoading ? (
                <div className="space-y-2.5">
                  {[1, 2, 3, 4].map((i) => (
                    <div
                      key={i}
                      className="h-12 animate-pulse rounded-xl border border-line bg-surface-muted"
                    />
                  ))}
                </div>
              ) : previewData && previewData.sample.length > 0 ? (
                <div className="overflow-hidden rounded-xl border border-line">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-line bg-bg text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                      <tr>
                        <th className="px-4 py-3">Customer</th>
                        <th className="px-4 py-3">Primary Contact</th>
                        <th className="px-4 py-3">Email</th>
                        <th className="px-4 py-3 text-right">Points</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {previewData.sample.map((m, idx) => (
                        <tr key={`${m.contact}-${idx}`} className="hover:bg-surface-muted/40">
                          <td className="px-4 py-3 font-semibold text-ink">{m.name}</td>
                          <td className="px-4 py-3 font-mono text-ink">{m.contact}</td>
                          <td className="px-4 py-3 text-muted">{m.email || "—"}</td>
                          <td className="px-4 py-3 text-right font-semibold text-accent">
                            {m.loyalty_points.toLocaleString("en-IN")}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {previewData.total > previewData.sample.length ? (
                    <div className="border-t border-line bg-bg px-4 py-2 text-center text-[11px] text-muted">
                      Showing first {previewData.sample.length} of{" "}
                      {previewData.total.toLocaleString("en-IN")} matched shoppers.
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="rounded-2xl border border-dashed border-line bg-bg p-10 text-center">
                  <Users className="mx-auto h-8 w-8 text-faint" />
                  <p className="mt-2 text-sm font-semibold text-ink">
                    No eligible shoppers for {previewChannel === "any" ? "this segment" : previewChannel.toUpperCase()}
                  </p>
                  <p className="mt-1 text-xs text-muted">
                    Adjust the segment criteria or make sure customers have valid{" "}
                    {previewChannel === "email" ? "email addresses" : "phone numbers"}.
                  </p>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-line bg-bg px-6 py-3.5">
              <Button variant="secondary" size="sm" onClick={() => setPreviewSeg(null)}>
                Close
              </Button>
              <Link
                href={`/marketing/campaigns?segment=${encodeURIComponent(previewSeg.name)}`}
                className="cursor-pointer"
              >
                <Button variant="primary" size="sm">
                  <span>Launch Campaign to Segment</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </Link>
            </div>
          </div>
        </div>
      ) : null}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Segment?"
        description={
          deleteTarget
            ? `Delete "${deleteTarget.name}"? Existing dispatched campaigns will remain untouched.`
            : ""
        }
        confirmLabel="Delete Segment"
        loading={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
