"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { formatDateIST, parseServerDate } from "@selfx/types";
import { confirmAction, DatePicker, notify, StatusBadge } from "@selfx/ui";
import {
  Check,
  Clock,
  Copy,
  DollarSign,
  Gift,
  Percent,
  Plus,
  RefreshCw,
  Search,
  Tag,
  Trash2,
  TrendingUp,
  Wand2,
  X,
  ToggleLeft,
  ToggleRight,
} from "lucide-react";

type CouponEffectiveStatus = "active" | "paused" | "expired" | "cap_reached";

interface Coupon {
  id: string;
  code: string;
  kind: "percent" | "fixed" | "bogo" | "buy_x_get_y" | string;
  value: number;
  description?: string;
  min_order_rupees?: number;
  max_discount_rupees?: number;
  per_customer_limit?: number | null;
  buy_qty?: number | null;
  get_qty?: number | null;
  rule_json?: Record<string, unknown> | null;
  status: string;
  effective_status?: CouponEffectiveStatus | string;
  max_redemptions: number | null;
  redeemed_count: number;
  expires_at: string | null;
  created_at?: string;
}

interface CouponSummary {
  total_coupons: number;
  active_coupons: number;
  expired_coupons?: number;
  cap_reached_coupons?: number;
  paused_coupons?: number;
  total_redemptions: number;
  total_discount_granted_paise: number;
}

function resolveCouponEffectiveStatus(c: Coupon): CouponEffectiveStatus {
  const eff = (c.effective_status || "").toLowerCase();
  if (eff === "active" || eff === "paused" || eff === "expired" || eff === "cap_reached") {
    return eff;
  }
  const raw = (c.status || "").toLowerCase();
  if (raw === "paused") return "paused";
  if (raw === "expired") return "expired";
  if (c.expires_at) {
    const dt = parseServerDate(c.expires_at);
    if (dt && dt.getTime() < Date.now()) return "expired";
  }
  if (c.max_redemptions !== null && c.max_redemptions > 0 && c.redeemed_count >= c.max_redemptions) {
    return "cap_reached";
  }
  return "active";
}

function getCsrfToken(): string {
  if (typeof document === "undefined") return "";
  const match = document.cookie
    .split("; ")
    .find((row) => row.startsWith("XSRF-TOKEN="));
  return match ? decodeURIComponent(match.split("=")[1] || "") : "";
}

function formatInr(paise: number): string {
  const rupees = Math.round(paise / 100);
  return `₹${rupees.toLocaleString("en-IN")}`;
}

export default function OnlineStoreCouponsPage() {
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [summary, setSummary] = useState<CouponSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");

  // Modal / Creator State
  const [modalOpen, setModalOpen] = useState(false);
  const [code, setCode] = useState("");
  const [kind, setKind] = useState<"percent" | "fixed">("percent");
  const [value, setValue] = useState("");
  const [description, setDescription] = useState("");
  const [minOrderRupees, setMinOrderRupees] = useState("");
  const [maxDiscountRupees, setMaxDiscountRupees] = useState("");
  const [perCustomerLimit, setPerCustomerLimit] = useState("");
  const [maxRedemptions, setMaxRedemptions] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [saving, setSaving] = useState(false);

  // Copy Feedback
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const fetchCoupons = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch("/api/v1/coupons?with_summary=1", {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (res.status === 401) {
        window.location.href = "/login";
        return;
      }
      if (res.status === 403) {
        const errBody = (await res.json().catch(() => null)) as {
          error?: { message?: string };
          message?: string;
        } | null;
        setLoadError(
          errBody?.error?.message ??
            errBody?.message ??
            "You don't have permission to view coupons and discounts. Contact your store owner if you need access.",
        );
        return;
      }
      if (res.ok) {
        const json = await res.json();
        const data = json.data;
        if (data && typeof data === "object" && "items" in data) {
          setCoupons(data.items || []);
          setSummary(data.summary || null);
        } else if (Array.isArray(data)) {
          setCoupons(data);
        }
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchCoupons();
  }, [fetchCoupons]);

  const handleCopy = (couponCode: string) => {
    navigator.clipboard.writeText(couponCode);
    setCopiedCode(couponCode);
    setTimeout(() => setCopiedCode(null), 2000);
  };

  const generateRandomCode = () => {
    const prefixes = ["SAVE", "FESTIVE", "SPECIAL", "WELCOME", "DEAL", "SUPER"];
    const prefix = prefixes[Math.floor(Math.random() * prefixes.length)];
    const number = kind === "percent" ? [10, 15, 20, 25, 30, 50][Math.floor(Math.random() * 6)] : [50, 100, 150, 200, 500][Math.floor(Math.random() * 5)];
    setCode(`${prefix}${number}`);
    if (!value) {
      setValue(String(number));
    }
  };

  const handleCreateCoupon = async (e: React.FormEvent) => {
    e.preventDefault();

    const valNum = parseInt(value, 10);
    if (isNaN(valNum) || valNum <= 0) {
      notify.error("Discount value must be a positive number.");
      return;
    }
    if (kind === "percent" && valNum > 100) {
      notify.error("Percentage discount cannot exceed 100%.");
      return;
    }
    if (!code.trim()) {
      notify.error("Coupon code is required.");
      return;
    }

    setSaving(true);
    try {
      const body: Record<string, unknown> = {
        code: code.trim().toUpperCase(),
        kind,
        value: valNum,
      };
      if (description.trim()) {
        body.description = description.trim();
      }
      if (minOrderRupees.trim()) {
        const minNum = parseInt(minOrderRupees, 10);
        if (!isNaN(minNum) && minNum > 0) body.min_order_rupees = minNum;
      }
      if (kind === "percent" && maxDiscountRupees.trim()) {
        const capNum = parseInt(maxDiscountRupees, 10);
        if (!isNaN(capNum) && capNum > 0) body.max_discount_rupees = capNum;
      }
      if (perCustomerLimit.trim()) {
        const perCust = parseInt(perCustomerLimit, 10);
        if (!isNaN(perCust) && perCust > 0) body.per_customer_limit = perCust;
      }
      if (maxRedemptions.trim()) {
        const maxNum = parseInt(maxRedemptions, 10);
        if (maxNum > 0) body.max_redemptions = maxNum;
      }
      if (expiresAt.trim()) {
        body.expires_at = expiresAt;
      }

      const res = await fetch("/api/v1/coupons", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify(body),
      });

      const resData = await res.json();
      if (!res.ok) {
        const msg = resData?.error?.message || "Failed to create coupon code.";
        notify.error(msg);
        return;
      }

      notify.success(`Coupon ${code.trim().toUpperCase()} created and live in Cart.`);
      // Reset and refresh
      setCode("");
      setValue("");
      setDescription("");
      setMinOrderRupees("");
      setMaxDiscountRupees("");
      setPerCustomerLimit("");
      setMaxRedemptions("");
      setExpiresAt("");
      setModalOpen(false);
      await fetchCoupons();
    } catch {
      notify.error("Network error occurred while creating coupon.");
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (id: string) => {
    try {
      const res = await fetch(`/api/v1/coupons/${id}/toggle`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
      });
      if (res.ok) {
        const json = await res.json();
        const nextStatus = json.data?.status;
        const nextEff = json.data?.effective_status;
        setCoupons((prev) =>
          prev.map((c) =>
            c.id === id
              ? {
                  ...c,
                  status: nextStatus || (c.status === "active" ? "paused" : "active"),
                  effective_status: nextEff ?? undefined,
                }
              : c,
          ),
        );
        notify.success(`Coupon ${nextStatus === "active" ? "activated" : "paused"}.`);
        void fetchCoupons();
      } else {
        notify.error("Failed to update coupon status.");
      }
    } catch {
      notify.error("Failed to update coupon status.");
    }
  };

  const handleDelete = async (id: string, couponCode: string) => {
    const confirmed = await confirmAction({
      title: "Delete coupon code?",
      message: `Are you sure you want to delete coupon code "${couponCode}"?`,
      confirmLabel: "Delete",
      tone: "danger",
    });
    if (!confirmed) return;
    try {
      const res = await fetch(`/api/v1/coupons/${id}`, {
        method: "DELETE",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
      });
      if (res.ok) {
        setCoupons((prev) => prev.filter((c) => c.id !== id));
        if (summary) {
          setSummary({ ...summary, total_coupons: Math.max(0, summary.total_coupons - 1) });
        }
        notify.success(`Coupon ${couponCode} deleted.`);
      } else {
        notify.error("Failed to delete coupon.");
      }
    } catch {
      notify.error("Failed to delete coupon.");
    }
  };

  const filteredCoupons = useMemo(() => {
    return coupons.filter((c) => {
      const eff = resolveCouponEffectiveStatus(c);
      if (statusFilter !== "all" && eff !== statusFilter) return false;
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase().trim();
      return (
        c.code.toLowerCase().includes(q) ||
        (c.description || "").toLowerCase().includes(q)
      );
    });
  }, [coupons, statusFilter, searchQuery]);

  const statusCounts = useMemo(() => {
    let active = 0;
    let paused = 0;
    let expired = 0;
    let cap_reached = 0;
    for (const c of coupons) {
      const eff = resolveCouponEffectiveStatus(c);
      if (eff === "active") active += 1;
      else if (eff === "paused") paused += 1;
      else if (eff === "expired") expired += 1;
      else if (eff === "cap_reached") cap_reached += 1;
    }
    return { active, paused, expired, cap_reached };
  }, [coupons]);

  const activeCount = statusCounts.active;

  return (
    <div className="space-y-5">
      {/* Header matching /branches and /staff */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex items-start gap-3.5">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-accent text-accent-ink shadow-sm">
            <Tag size={21} />
          </div>
          <div>
            <h1 className="text-[22px] font-semibold tracking-tight text-ink">
              Coupons &amp; discounts
            </h1>
            <p className="mt-0.5 max-w-2xl text-[13px] text-muted">
              Create promotional coupon codes for online checkout. Configure percentage or flat discounts, usage caps, and validity periods.
            </p>

            {/* Inline Summary Pill Badges */}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-[12px] font-medium text-ink shadow-2xs">
                <Tag size={12} className="text-muted" />
                {summary?.total_coupons ?? coupons.length} total
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[12px] font-medium text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-300">
                <Gift size={12} />
                {summary?.active_coupons ?? activeCount} active
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-[12px] font-medium text-sky-700 dark:border-sky-900/60 dark:bg-sky-950/35 dark:text-sky-300">
                <TrendingUp size={12} />
                {summary?.total_redemptions ?? coupons.reduce((sum, c) => sum + (c.redeemed_count || 0), 0)} redemptions
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-purple-200 bg-purple-50 px-2.5 py-1 text-[12px] font-medium text-purple-700 dark:border-purple-900/60 dark:bg-purple-950/35 dark:text-purple-300">
                <DollarSign size={12} />
                {formatInr(summary?.total_discount_granted_paise ?? 0)} savings granted
              </span>
            </div>
          </div>
        </div>

        {/* Top-Right Action Buttons */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void fetchCoupons()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted cursor-pointer"
          >
            <RefreshCw className={`size-3.5 text-muted ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => {
              setModalOpen(true);
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 cursor-pointer"
          >
            <Plus size={15} />
            Create coupon
          </button>
        </div>
      </div>

      {loadError ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] font-medium text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/35 dark:text-rose-200">
          {loadError}
        </div>
      ) : null}

      {/* Unified Card Container */}
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        {/* Search + Segmented Status Filter Pills */}
        <div className="flex flex-col gap-3 border-b border-line p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative w-full lg:w-80">
            <Search size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
            <input
              type="text"
              placeholder="Search coupon code..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="h-10 w-full rounded-xl border border-line bg-surface pl-9 pr-8 text-[13px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-ink cursor-pointer"
              >
                <X className="size-3.5" />
              </button>
            ) : null}
          </div>

          <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-line bg-surface-muted/60 p-1">
            {[
              { id: "all", label: "All", count: coupons.length },
              { id: "active", label: "Active", count: statusCounts.active },
              { id: "paused", label: "Paused", count: statusCounts.paused },
              { id: "expired", label: "Expired", count: statusCounts.expired },
              { id: "cap_reached", label: "Cap Reached", count: statusCounts.cap_reached },
            ].map((tab) => {
              const active = statusFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[12.5px] font-medium transition cursor-pointer ${
                    active ? "bg-surface text-ink shadow-2xs" : "text-muted hover:text-ink"
                  }`}
                >
                  {tab.label}
                  <span className="rounded-md bg-surface-muted px-1.5 py-0.2 text-[11px] font-semibold text-muted">
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Coupons Table */}
        {filteredCoupons.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-5 py-14 text-center">
            <div className="flex size-11 items-center justify-center rounded-2xl bg-surface-muted text-muted">
              <Tag className="size-5" />
            </div>
            <p className="mt-3 text-[14px] font-semibold text-ink">No coupons found</p>
            <p className="mt-1 max-w-sm text-[12.5px] text-muted">
              {searchQuery || statusFilter !== "all"
                ? "No promo codes match your current search or filter."
                : "Create your first discount coupon code to boost customer conversions on your online store."}
            </p>
            <button
              type="button"
              onClick={() => {
                setModalOpen(true);
              }}
              className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 cursor-pointer"
            >
              <Plus size={15} />
              Create coupon
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-line bg-surface-muted/40 text-[11px] font-semibold uppercase tracking-wider text-muted">
                  <th className="px-5 py-3">Coupon Code</th>
                  <th className="px-4 py-3">Discount Type</th>
                  <th className="px-4 py-3">Redemption Usage</th>
                  <th className="px-4 py-3">Validity &amp; Expiry</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-[13px]">
                {filteredCoupons.map((coupon) => {
                  const effectiveStatus = resolveCouponEffectiveStatus(coupon);
                  const kindKey = (coupon.kind || "").toLowerCase();
                  const buyQty = coupon.buy_qty ?? Number(coupon.rule_json?.buy_qty ?? 1) ?? 1;
                  const getQty = coupon.get_qty ?? Number(coupon.rule_json?.get_qty ?? 1) ?? 1;
                  const percentUsed =
                    coupon.max_redemptions !== null && coupon.max_redemptions > 0
                      ? Math.min(100, Math.round((coupon.redeemed_count / coupon.max_redemptions) * 100))
                      : null;

                  return (
                    <tr key={coupon.id} className="transition-colors hover:bg-surface-muted/35">
                      {/* Code with Copy Chip */}
                      <td className="px-5 py-4">
                        <div className="flex items-center gap-2">
                          <span className="inline-flex items-center rounded-lg border border-line bg-accent-soft px-2.5 py-1 font-mono text-[12px] font-semibold tracking-wider text-accent">
                            {coupon.code}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopy(coupon.code)}
                            title="Copy Code"
                            className="inline-flex size-8 items-center justify-center rounded-lg border border-line bg-surface text-muted transition hover:bg-surface-muted hover:text-ink cursor-pointer"
                          >
                            {copiedCode === coupon.code ? (
                              <Check className="size-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="size-3.5" />
                            )}
                          </button>
                        </div>
                      </td>

                      {/* Discount Kind & Value */}
                      <td className="px-4 py-4">
                        <div className="space-y-1">
                          {kindKey === "percent" ? (
                            <span className="inline-flex items-center gap-1 rounded-lg border border-line bg-accent-soft px-2.5 py-0.5 text-[12px] font-semibold text-accent">
                              <Percent className="size-3" />
                              {coupon.value}% OFF
                            </span>
                          ) : kindKey === "bogo" ? (
                            <span className="inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-0.5 text-[12px] font-semibold text-violet-700 dark:border-violet-900/60 dark:bg-violet-950/35 dark:text-violet-300">
                              <Gift className="size-3" />
                              BOGO · Buy {buyQty} Get {getQty} Free
                            </span>
                          ) : kindKey === "buy_x_get_y" ? (
                            <span className="inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-0.5 text-[12px] font-semibold text-violet-700 dark:border-violet-900/60 dark:bg-violet-950/35 dark:text-violet-300">
                              <Gift className="size-3" />
                              Buy {buyQty} Get {getQty}
                              {coupon.value > 0 && coupon.value < 100
                                ? ` @ ${coupon.value}% OFF`
                                : " Free"}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[12px] font-semibold text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-300">
                              ₹{coupon.value} FLAT OFF
                            </span>
                          )}
                          {coupon.description ? (
                            <p className="max-w-[240px] truncate text-[11px] text-muted" title={coupon.description}>
                              {coupon.description}
                            </p>
                          ) : null}
                        </div>
                      </td>

                      {/* Usage / Redemptions */}
                      <td className="px-4 py-4 min-w-[180px]">
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-[12px]">
                            <span className="font-semibold text-ink tabular-nums">
                              {coupon.redeemed_count}{" "}
                              <span className="font-normal text-muted">
                                / {coupon.max_redemptions !== null ? coupon.max_redemptions : "∞"} uses
                              </span>
                            </span>
                            {percentUsed !== null && (
                              <span className="text-[11px] font-medium text-muted tabular-nums">{percentUsed}%</span>
                            )}
                          </div>
                          {percentUsed !== null && (
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
                              <div
                                className={`h-full rounded-full transition-all ${
                                  percentUsed >= 100 ? "bg-rose-500" : percentUsed > 75 ? "bg-amber-500" : "bg-accent"
                                }`}
                                style={{ width: `${percentUsed}%` }}
                              />
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Expiry */}
                      <td className="px-4 py-4">
                        {coupon.expires_at ? (
                          <div className="flex items-center gap-1.5 text-[12px] text-ink">
                            <Clock className="size-3.5 text-muted" />
                            <span>Expires {formatDateIST(coupon.expires_at)}</span>
                          </div>
                        ) : (
                          <span className="text-[12px] text-muted">Never expires</span>
                        )}
                      </td>

                      {/* Status */}
                      <td className="px-4 py-4">
                        <StatusBadge status={effectiveStatus} />
                      </td>

                      {/* Actions */}
                      <td className="px-5 py-4 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleToggleStatus(coupon.id)}
                            title={coupon.status === "active" ? "Pause coupon" : "Activate coupon"}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-[12px] font-medium text-ink transition hover:bg-surface-muted cursor-pointer"
                          >
                            {coupon.status === "active" ? (
                              <>
                                <ToggleRight className="size-4 text-emerald-600" />
                                Pause
                              </>
                            ) : (
                              <>
                                <ToggleLeft className="size-4 text-muted" />
                                Resume
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(coupon.id, coupon.code)}
                            title="Delete coupon"
                            className="inline-flex size-8 items-center justify-center rounded-lg bg-rose-50 text-rose-500 transition hover:bg-rose-100 hover:text-rose-700 cursor-pointer dark:bg-rose-950/40 dark:text-rose-400 dark:hover:bg-rose-950/70"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create Coupon Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="relative w-full max-w-md rounded-2xl border border-line bg-surface p-6 shadow-2xl">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="absolute right-4 top-4 inline-flex size-8 items-center justify-center rounded-lg text-muted transition hover:bg-surface-muted hover:text-ink cursor-pointer"
            >
              <X className="size-4" />
            </button>

            <div className="mb-5 flex items-start gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                <Tag className="size-5" />
              </div>
              <div>
                <h2 className="text-[16px] font-semibold text-ink">Create promotional coupon</h2>
                <p className="mt-0.5 text-[12.5px] text-muted">
                  Configure discount parameters for customer checkout on your online store.
                </p>
              </div>
            </div>

            <form onSubmit={handleCreateCoupon} className="space-y-4">
              {/* Code with Generator */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-[12.5px] font-semibold text-ink">Coupon Code</label>
                  <button
                    type="button"
                    onClick={generateRandomCode}
                    className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-accent hover:opacity-85 cursor-pointer"
                  >
                    <Wand2 className="size-3" />
                    Generate Random
                  </button>
                </div>
                <input
                  type="text"
                  required
                  placeholder="e.g. FESTIVE20, SAVE100"
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] font-mono font-semibold uppercase tracking-wider text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                />
              </div>

              {/* Discount Kind (Tabs) */}
              <div>
                <label className="mb-1.5 block text-[12.5px] font-semibold text-ink">Discount Kind</label>
                <div className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-surface-muted/60 p-1">
                  <button
                    type="button"
                    onClick={() => setKind("percent")}
                    className={`flex h-9 items-center justify-center gap-1.5 rounded-lg text-[12.5px] font-semibold transition cursor-pointer ${
                      kind === "percent" ? "bg-surface text-ink shadow-2xs" : "text-muted hover:text-ink"
                    }`}
                  >
                    <Percent className="size-3.5 text-accent" />
                    Percentage (%)
                  </button>
                  <button
                    type="button"
                    onClick={() => setKind("fixed")}
                    className={`flex h-9 items-center justify-center gap-1.5 rounded-lg text-[12.5px] font-semibold transition cursor-pointer ${
                      kind === "fixed" ? "bg-surface text-ink shadow-2xs" : "text-muted hover:text-ink"
                    }`}
                  >
                    <DollarSign className="size-3.5 text-emerald-600" />
                    Fixed Amount (₹)
                  </button>
                </div>
              </div>

              {/* Discount Value */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-[12.5px] font-semibold text-ink">
                    {kind === "percent" ? "Percentage Off (%)" : "Flat Discount Amount (₹)"}
                  </label>
                  <input
                    type="number"
                    min="1"
                    max={kind === "percent" ? "100" : undefined}
                    required
                    placeholder={kind === "percent" ? "e.g. 20" : "e.g. 150"}
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-[12.5px] font-semibold text-ink">
                    Min. Cart Value (₹) <span className="font-normal text-muted">(Optional)</span>
                  </label>
                  <input
                    type="number"
                    min="0"
                    placeholder="e.g. 299"
                    value={minOrderRupees}
                    onChange={(e) => setMinOrderRupees(e.target.value)}
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                  />
                </div>
              </div>

              {kind === "percent" && (
                <div>
                  <label className="mb-1.5 block text-[12.5px] font-semibold text-ink">
                    Max Discount Cap (₹) <span className="font-normal text-muted">(Optional)</span>
                  </label>
                  <input
                    type="number"
                    min="1"
                    placeholder="e.g. 150"
                    value={maxDiscountRupees}
                    onChange={(e) => setMaxDiscountRupees(e.target.value)}
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                  />
                </div>
              )}

              <div>
                <label className="mb-1.5 block text-[12.5px] font-semibold text-ink">
                  Offer Description <span className="font-normal text-muted">(Shown in Cart Savings Corner)</span>
                </label>
                <input
                  type="text"
                  maxLength={240}
                  placeholder="e.g. Flat ₹150 off on grocery orders above ₹499"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                />
              </div>

              {/* Redemption Limits */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-[12.5px] font-semibold text-ink">
                    Total Uses <span className="font-normal text-muted">(Optional)</span>
                  </label>
                  <input
                    type="number"
                    min="1"
                    placeholder="Unlimited"
                    value={maxRedemptions}
                    onChange={(e) => setMaxRedemptions(e.target.value)}
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-[12.5px] font-semibold text-ink">
                    Uses Per Customer <span className="font-normal text-muted">(Optional)</span>
                  </label>
                  <input
                    type="number"
                    min="1"
                    placeholder="Unlimited"
                    value={perCustomerLimit}
                    onChange={(e) => setPerCustomerLimit(e.target.value)}
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                  />
                </div>
              </div>

              {/* Expiry Date (Shared Calendar DatePicker) */}
              <div>
                <label className="mb-1.5 block text-[12.5px] font-semibold text-ink">
                  Expiry Date <span className="font-normal text-muted">(Optional)</span>
                </label>
                <DatePicker
                  value={expiresAt}
                  onChange={setExpiresAt}
                  placeholder="Select expiry date"
                />
              </div>

              {/* Form Buttons */}
              <div className="mt-6 flex items-center justify-end gap-2 border-t border-line pt-4">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="inline-flex h-9 items-center rounded-xl border border-line bg-surface px-4 text-[13px] font-medium text-ink transition hover:bg-surface-muted cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:opacity-50 cursor-pointer"
                >
                  {saving ? "Saving..." : "Save Coupon"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
