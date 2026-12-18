"use client";

import { formatCount, formatInr } from "@selfx/types";
import {
  Button,
  Chart,
  DateRangePicker,
  DateTimeRangePicker,
  ErrorStateBanner,
  InfoTooltip,
  PageHeader,
  PaginationBar,
  StatusBadge,
  notify,
  resolveDateTimePreset,
  useUnsavedChanges,
  type DateTimeRangeValue,
} from "@selfx/ui";
import type { EChartsCoreOption } from "echarts";
import {
  ArrowDownRight,
  ArrowUpRight,
  Award,
  BarChart3,
  Calculator,
  Check,
  Coins,
  Download,
  FileSpreadsheet,
  FileText,
  Flame,
  Gift,
  Globe,
  History,
  Layers,
  Lock,
  Minus,
  Percent,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Star,
  Store,
  TrendingUp,
  UserCheck,
  Users,
  Wallet,
  X,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { KpiTile, ReportDataTable } from "../reports/components/report-shell";
import {
  DEFAULT_REPORT_PREFERENCES,
  exportReportToCsv,
  exportReportToExcel,
  printFormattedReport,
  type ReportExportPayload,
  type ReportPrintPreferences,
} from "../reports/report-export";

/* -------------------------------------------------------------------------- */
/* Types (100% aligned with LoyaltyController & LoyaltyProgramService)        */
/* -------------------------------------------------------------------------- */

type LoyaltyProgram = {
  enabled: boolean;
  posEnabled: boolean;
  onlineEnabled: boolean;
  programName: string;
  earnRupeesPerPoint: number;
  minOrderToEarnRupees: number;
  redeemPaisePerPoint: number;
  minRedeemPoints: number;
  maxRedeemPercent: number;
  maxRedeemRupeesCap: number;
  excludeDiscountedItems: boolean;
  welcomeBonusPoints: number;
  firstOrderBonusPoints: number;
  expiryMonths: number;
};

type OverviewKpis = {
  total_customers: number;
  enrolled_members: number;
  outstanding_points: number;
  liability_paise: number;
  total_points_earned: number;
  total_points_redeemed: number;
  total_points_expired: number;
  total_points_voided: number;
  total_points_refunded: number;
  redemption_rate_pct: number;
  redeem_paise_per_point: number;
};

type OverviewPayload = {
  entitled: boolean;
  program: LoyaltyProgram;
  kpis: OverviewKpis;
};

type ReportSummary = {
  points_issued: number;
  bonus_points_issued: number;
  points_redeemed: number;
  discount_given_paise: number;
  points_expired: number;
  points_voided: number;
  outstanding_points: number;
  outstanding_liability_paise: number;
  redemption_rate_pct: number;
  member_orders_count: number;
  member_revenue_paise: number;
  member_aov_paise: number;
  non_member_aov_paise: number;
  aov_lift_pct: number;
};

type TrendPoint = {
  period: string;
  issued: number;
  redeemed: number;
  expired: number;
  net_change: number;
};

type ChannelSplitRow = {
  channel: string;
  key: string;
  issued: number;
  redeemed: number;
};

type TopMemberRow = {
  id: string;
  name: string;
  phone: string | null;
  balance: number;
  cash_value_paise: number;
  lifetime_earned: number;
  lifetime_redeemed: number;
};

type ReportsPayload = {
  range: { from: string; to: string };
  summary: ReportSummary;
  trend: TrendPoint[];
  channel_split: ChannelSplitRow[];
  top_members: TopMemberRow[];
};

type PaginationMeta = {
  total: number;
  page: number;
  per_page: number;
  last_page: number;
};

type MemberItem = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  loyalty_points: number;
  cash_value_paise: number;
  lifetime_earned: number;
  lifetime_redeemed: number;
  transactions_count: number;
  last_activity_at: string | null;
  joined_at: string;
};

type MembersPayload = {
  items: MemberItem[];
  meta: PaginationMeta;
};

type LedgerItem = {
  id: string;
  customer_id: string;
  customer_name: string;
  customer_phone: string | null;
  sale_id: string | null;
  direction: string;
  points: number;
  note: string | null;
  channel: string | null;
  expires_at: string | null;
  created_at: string;
};

type LedgerPayload = {
  items: LedgerItem[];
  meta: PaginationMeta;
};

type AdjustTarget = {
  id: string;
  name: string;
  phone: string | null;
  balance: number;
};

export type WorkspaceTab = "reports" | "members" | "ledger" | "rules";
type MemberSort = "points_desc" | "lifetime_desc" | "redeemed_desc" | "recent" | "name_asc";
type LedgerDirection = "all" | "earn" | "redeem" | "bonus" | "adjust" | "void" | "refund" | "expire";
type AdjustAction = "credit" | "bonus" | "deduct";

/* -------------------------------------------------------------------------- */
/* Helpers & Utilities                                                        */
/* -------------------------------------------------------------------------- */

class ApiError extends Error {
  code?: string;
  requestId?: string;
  status?: number;
  constructor(message: string, opts?: { code?: string; requestId?: string; status?: number }) {
    super(message);
    this.name = "ApiError";
    this.code = opts?.code;
    this.requestId = opts?.requestId;
    this.status = opts?.status;
  }
}

function xsrfToken(): string {
  if (typeof document === "undefined") return "";
  const match = document.cookie.match(/(?:^|;\s*)XSRF-TOKEN=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : "";
}

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? "GET").toUpperCase();
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(init?.headers as Record<string, string> | undefined),
  };
  if (method !== "GET" && method !== "HEAD") {
    headers["Content-Type"] = headers["Content-Type"] ?? "application/json";
    headers["X-XSRF-TOKEN"] = xsrfToken();
  }
  const res = await fetch(url, {
    credentials: "include",
    ...init,
    headers,
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    let message =
      json?.error?.message ||
      json?.message ||
      `Request failed (${res.status})`;
    if (json?.errors && typeof json.errors === "object") {
      const firstKey = Object.keys(json.errors)[0];
      const firstVal = firstKey ? json.errors[firstKey] : null;
      if (Array.isArray(firstVal) && typeof firstVal[0] === "string") {
        message = firstVal[0];
      }
    }
    throw new ApiError(message, {
      code: json?.error?.code,
      requestId: json?.error?.request_id ?? json?.meta?.request_id,
      status: res.status,
    });
  }
  return (json?.data ?? json) as T;
}

function formatInrSmart(paise: number): string {
  const safe = Number.isFinite(paise) ? paise : 0;
  const whole = Math.abs(safe) % 100 === 0;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(safe / 100);
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatDateShort(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function formatRelativeDate(iso: string | null | undefined): string {
  if (!iso) return "No activity yet";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const diffMs = Date.now() - d.getTime();
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return formatDateShort(iso);
}

function getInitials(name: string | null | undefined): string {
  const parts = (name || "C").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "C";
  return parts
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

const customerHintCache = new Map<string, { name: string; phone: string | null }>();

function resolveTabParam(raw: string | null): WorkspaceTab {
  const val = (raw ?? "").trim().toLowerCase();
  if (val === "members") return "members";
  if (val === "ledger") return "ledger";
  if (val === "rules" || val === "settings" || val === "tiers") return "rules";
  return "reports";
}

function routeForTab(tab: WorkspaceTab): string {
  return tab === "reports" ? "/loyalty" : `/loyalty/${tab}`;
}

function getPageHeaderMeta(lockedTab?: WorkspaceTab): {
  icon: ReactNode;
  title: string;
  description: string;
} {
  switch (lockedTab) {
    case "reports":
      return {
        icon: <Award className="size-5" />,
        title: "Loyalty Overview & Reports",
        description:
          "Real-time member growth, point issuance vs redemption, AOV lift, and liability analytics.",
      };
    case "members":
      return {
        icon: <Users className="size-5" />,
        title: "Members & Balances",
        description:
          "Search enrolled loyalty members, inspect point balances, and apply manual adjustments.",
      };
    case "ledger":
      return {
        icon: <History className="size-5" />,
        title: "Points Ledger",
        description:
          "Immutable audit trail of every point earn, redemption, bonus, refund, and expiration.",
      };
    case "rules":
      return {
        icon: <SlidersHorizontal className="size-5" />,
        title: "Program Rules",
        description:
          "Configure earn rates, redemption caps, welcome & first-order bonuses, and points expiry.",
      };
    default:
      return {
        icon: <Award className="size-5" />,
        title: "Loyalty & Rewards",
        description:
          "Configure earn/redeem rules, bonuses, manual adjustments, and measure repeat-shopper ROI across POS and Online Store.",
      };
  }
}

function downloadCsv(filename: string, rows: (string | number | null | undefined)[][]) {
  const esc = (v: string | number | null | undefined) =>
    `"${String(v ?? "").replace(/"/g, '""')}"`;
  const content = rows.map((r) => r.map(esc).join(",")).join("\n");
  const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function signedLedgerDelta(direction: string, points: number): number {
  const d = direction.toLowerCase();
  if (d === "adjust") return points;
  if (d === "earn" || d === "bonus" || d === "refund") return Math.abs(points);
  return -Math.abs(points);
}

function useIsDarkTheme(): boolean {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    if (typeof document === "undefined") return;
    const read = () => {
      const el = document.documentElement;
      return el.getAttribute("data-theme") === "dark" || el.classList.contains("dark");
    };
    setDark(read());
    const observer = new MutationObserver(() => setDark(read()));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "class"],
    });
    return () => observer.disconnect();
  }, []);
  return dark;
}

/* -------------------------------------------------------------------------- */
/* Semantic Styling Maps (Light + Dark Mode, Zero Hard-Coded Hex Classes)     */
/* -------------------------------------------------------------------------- */

function getDirectionStyle(direction: string, delta: number): {
  label: string;
  badgeClass: string;
  dotClass: string;
} {
  const d = direction.toLowerCase();
  if (d === "earn") {
    return {
      label: "Earned",
      badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300",
      dotClass: "bg-emerald-500",
    };
  }
  if (d === "redeem") {
    return {
      label: "Redeemed",
      badgeClass: "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300",
      dotClass: "bg-rose-500",
    };
  }
  if (d === "bonus") {
    return {
      label: "Bonus",
      badgeClass: "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-800/70 dark:bg-violet-950/50 dark:text-violet-300",
      dotClass: "bg-violet-500",
    };
  }
  if (d === "adjust") {
    return delta >= 0
      ? {
          label: "Manual Credit",
          badgeClass: "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300",
          dotClass: "bg-sky-500",
        }
      : {
          label: "Manual Deduct",
          badgeClass: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300",
          dotClass: "bg-amber-500",
        };
  }
  if (d === "refund") {
    return {
      label: "Refunded",
      badgeClass: "border-teal-200 bg-teal-50 text-teal-700 dark:border-teal-800/70 dark:bg-teal-950/50 dark:text-teal-300",
      dotClass: "bg-teal-500",
    };
  }
  if (d === "void") {
    return {
      label: "Voided",
      badgeClass: "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300",
      dotClass: "bg-rose-500",
    };
  }
  if (d === "expire") {
    return {
      label: "Expired",
      badgeClass: "border-slate-200 bg-slate-100 text-slate-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300",
      dotClass: "bg-slate-400",
    };
  }
  return {
    label: direction,
    badgeClass: "border-line bg-surface-muted text-muted",
    dotClass: "bg-slate-400",
  };
}

function getChannelMeta(channel: string | null | undefined): {
  label: string;
  className: string;
  icon: typeof Store;
} {
  const c = (channel ?? "pos").toLowerCase();
  if (c === "online") {
    return {
      label: "Online",
      className: "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300",
      icon: Globe,
    };
  }
  if (c === "manual") {
    return {
      label: "Manual",
      className: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300",
      icon: SlidersHorizontal,
    };
  }
  if (c === "system") {
    return {
      label: "System",
      className: "border-slate-200 bg-slate-100 text-slate-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300",
      icon: Zap,
    };
  }
  return {
    label: "POS",
    className: "border-accent/25 bg-accent-soft text-accent",
    icon: Store,
  };
}

const DEFAULT_PROGRAM: LoyaltyProgram = {
  enabled: true,
  posEnabled: true,
  onlineEnabled: true,
  programName: "Store Rewards",
  earnRupeesPerPoint: 100,
  minOrderToEarnRupees: 0,
  redeemPaisePerPoint: 100,
  minRedeemPoints: 10,
  maxRedeemPercent: 50,
  maxRedeemRupeesCap: 0,
  excludeDiscountedItems: false,
  welcomeBonusPoints: 0,
  firstOrderBonusPoints: 0,
  expiryMonths: 0,
};

function cloneProgram(p: LoyaltyProgram): LoyaltyProgram {
  return { ...p };
}

function serializeProgram(p: LoyaltyProgram | null): string {
  if (!p) return "";
  return JSON.stringify({
    enabled: Boolean(p.enabled),
    posEnabled: Boolean(p.posEnabled),
    onlineEnabled: Boolean(p.onlineEnabled),
    programName: (p.programName ?? "").trim(),
    earnRupeesPerPoint: Number(p.earnRupeesPerPoint) || 0,
    minOrderToEarnRupees: Number(p.minOrderToEarnRupees) || 0,
    redeemPaisePerPoint: Number(p.redeemPaisePerPoint) || 0,
    minRedeemPoints: Number(p.minRedeemPoints) || 0,
    maxRedeemPercent: Number(p.maxRedeemPercent) || 0,
    maxRedeemRupeesCap: Number(p.maxRedeemRupeesCap) || 0,
    excludeDiscountedItems: Boolean(p.excludeDiscountedItems),
    welcomeBonusPoints: Number(p.welcomeBonusPoints) || 0,
    firstOrderBonusPoints: Number(p.firstOrderBonusPoints) || 0,
    expiryMonths: Number(p.expiryMonths) || 0,
  });
}

/* -------------------------------------------------------------------------- */
/* Reusable Local UI Primitives                                               */
/* -------------------------------------------------------------------------- */

function ToggleSwitch({
  checked,
  onChange,
  disabled,
  ariaLabel,
  activeTrackClass = "bg-accent",
  focusRingClass = "focus-visible:ring-accent/40",
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  ariaLabel: string;
  activeTrackClass?: string;
  focusRingClass?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors duration-150 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 ${focusRingClass} ${
        checked
          ? `border-transparent ${activeTrackClass}`
          : "border-line bg-surface-muted"
      }`}
    >
      <span
        className={`inline-block size-4.5 rounded-full bg-white shadow-xs transition-transform duration-150 ${
          checked ? "translate-x-5.5" : "translate-x-0.5"
        }`}
      />
    </button>
  );
}

function SectionCard({
  icon,
  iconClass,
  title,
  description,
  headerRight,
  children,
  className = "",
}: {
  icon?: ReactNode;
  iconClass?: string;
  title?: string;
  description?: string;
  headerRight?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`rounded-2xl border border-line bg-surface p-5 shadow-2xs ${className}`}
    >
      {title || description || headerRight ? (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b border-line/70 pb-3.5">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            {icon ? (
              <span
                className={`grid size-9 shrink-0 place-items-center rounded-xl border ${
                  iconClass ||
                  "border-accent/25 bg-accent-soft text-accent"
                }`}
              >
                {icon}
              </span>
            ) : null}
            <div className="min-w-0 flex-1">
              {title ? (
                <h2 className="text-[14.5px] font-semibold text-ink">{title}</h2>
              ) : null}
              {description ? (
                <p className="mt-0.5 text-[12.5px] text-muted">{description}</p>
              ) : null}
            </div>
          </div>
          {headerRight ? <div className="shrink-0">{headerRight}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Adjust Points Slide-Over Drawer                                            */
/* -------------------------------------------------------------------------- */

function AdjustPointsDrawer({
  open,
  initialTarget,
  redeemPaisePerPoint,
  onClose,
  onSuccess,
}: {
  open: boolean;
  initialTarget: AdjustTarget | null;
  redeemPaisePerPoint: number;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const [selected, setSelected] = useState<AdjustTarget | null>(initialTarget);
  const [pickerQuery, setPickerQuery] = useState("");
  const [pickerResults, setPickerResults] = useState<MemberItem[]>([]);
  const [pickerLoading, setPickerLoading] = useState(false);

  const [action, setAction] = useState<AdjustAction>("credit");
  const [pointsStr, setPointsStr] = useState("100");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSelected(initialTarget);
    setPickerQuery("");
    setAction("credit");
    setPointsStr("100");
    setReason("");
  }, [open, initialTarget]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !submitting) onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, submitting, onClose]);

  useEffect(() => {
    if (!open || selected) return;
    let cancelled = false;
    const handle = setTimeout(async () => {
      setPickerLoading(true);
      try {
        const params = new URLSearchParams({
          per_page: "12",
          sort: "points_desc",
        });
        if (pickerQuery.trim()) params.set("q", pickerQuery.trim());
        const data = await apiFetch<MembersPayload>(
          `/api/v1/loyalty/members?${params.toString()}`,
        );
        if (!cancelled) setPickerResults(data.items ?? []);
      } catch {
        if (!cancelled) setPickerResults([]);
      } finally {
        if (!cancelled) setPickerLoading(false);
      }
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [open, selected, pickerQuery]);

  if (!open) return null;

  const parsedPoints = Math.max(0, Math.floor(Number(pointsStr) || 0));
  const currentBalance = selected?.balance ?? 0;
  const delta = action === "deduct" ? -parsedPoints : parsedPoints;
  const projectedBalance = currentBalance + delta;
  const isOverdraft = Boolean(selected && action === "deduct" && parsedPoints > currentBalance);
  const canSubmit =
    Boolean(selected) &&
    parsedPoints >= 1 &&
    parsedPoints <= 1_000_000 &&
    reason.trim().length >= 3 &&
    !isOverdraft &&
    !submitting;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!selected || !canSubmit) return;
    setSubmitting(true);
    try {
      const res = await apiFetch<{
        customer_id: string;
        action: AdjustAction;
        points: number;
        new_balance: number;
      }>("/api/v1/loyalty/adjust", {
        method: "POST",
        body: JSON.stringify({
          customer_id: selected.id,
          action,
          points: parsedPoints,
          reason: reason.trim(),
        }),
      });
      const verb =
        action === "deduct"
          ? `Deducted ${formatCount(res.points)} pts from`
          : action === "bonus"
            ? `Awarded ${formatCount(res.points)} bonus pts to`
            : `Credited ${formatCount(res.points)} pts to`;
      notify.success(
        `${verb} ${selected.name}. New balance: ${formatCount(res.new_balance)} pts.`,
      );
      onSuccess();
      onClose();
    } catch (err) {
      notify.error(
        err instanceof Error ? err.message : "Failed to adjust loyalty points.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="adjust-points-title"
      data-ignore-dirty="true"
      className="fixed inset-0 z-[90] flex justify-end bg-slate-950/50 backdrop-blur-[2px]"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-[490px] flex-col border-l border-line bg-surface shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-line px-6 py-5">
          <div className="flex items-center gap-3">
            <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent border border-accent/25">
              <Coins className="size-5" />
            </div>
            <div>
              <h2
                id="adjust-points-title"
                className="text-[16px] font-semibold text-ink"
              >
                Adjust Loyalty Points
              </h2>
              <p className="mt-0.5 text-[12.5px] text-muted">
                Credit, gift goodwill bonus, or deduct points with full audit logging.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Close adjustment drawer"
            className="grid size-8 place-items-center rounded-lg border border-line bg-surface text-muted transition hover:bg-surface-muted hover:text-ink cursor-pointer"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Form Body */}
        <form
          onSubmit={handleSubmit}
          className="flex flex-1 flex-col overflow-y-auto px-6 py-5 space-y-5"
        >
          {/* Step 1: Customer Selection */}
          <div className="space-y-2">
            <label className="block text-[12px] font-semibold text-ink">
              Customer <span className="text-rose-500">*</span>
            </label>
            {selected ? (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-accent/30 bg-accent-soft/45 p-3.5">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="grid size-9 shrink-0 place-items-center rounded-xl border border-accent/25 bg-surface text-[12px] font-semibold text-accent">
                    {getInitials(selected.name)}
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-[13.5px] font-semibold text-ink">
                        {selected.name}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[12px] text-muted tabular-nums">
                      {selected.phone || "No phone"} · Current:{" "}
                      <span className="font-semibold text-ink">
                        {formatCount(selected.balance)} pts
                      </span>{" "}
                      ({formatInrSmart(selected.balance * redeemPaisePerPoint)})
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  className="shrink-0 rounded-lg border border-line bg-surface px-2.5 py-1 text-[11.5px] font-semibold text-muted transition hover:text-ink cursor-pointer"
                >
                  Change
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-faint" />
                  <input
                    type="text"
                    value={pickerQuery}
                    onChange={(e) => setPickerQuery(e.target.value)}
                    placeholder="Search customer by name, mobile, or email..."
                    className="h-9.5 w-full rounded-xl border border-line bg-surface pl-9 pr-3 text-[13px] text-ink placeholder:text-faint focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
                  />
                </div>
                <div className="max-h-48 overflow-y-auto rounded-xl border border-line bg-surface-muted/40 divide-y divide-line/60">
                  {pickerLoading ? (
                    <div className="flex items-center justify-center gap-2 py-6 text-[12.5px] text-muted">
                      <RefreshCw className="size-3.5 animate-spin text-accent" />
                      Searching customers...
                    </div>
                  ) : pickerResults.length === 0 ? (
                    <div className="py-6 text-center text-[12.5px] text-muted">
                      No matching customers found.
                    </div>
                  ) : (
                    pickerResults.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() =>
                          setSelected({
                            id: m.id,
                            name: m.name,
                            phone: m.phone,
                            balance: m.loyalty_points,
                          })
                        }
                        className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition hover:bg-surface cursor-pointer"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-[13px] font-semibold text-ink">
                            {m.name}
                          </p>
                          <p className="truncate text-[11.5px] text-muted font-mono">
                            {m.phone || m.email || "No contact"}
                          </p>
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="text-[12.5px] font-semibold text-accent tabular-nums">
                            {formatCount(m.loyalty_points)} pts
                          </p>
                          <p className="text-[10.5px] text-muted tabular-nums">
                            {formatInr(m.cash_value_paise)}
                          </p>
                        </div>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Step 2: Action Type */}
          <div className="space-y-2">
            <label className="block text-[12px] font-semibold text-ink">
              Adjustment Action
            </label>
            <div className="grid grid-cols-3 gap-2.5">
              {(
                [
                  {
                    id: "credit" as const,
                    label: "Credit Points",
                    sub: "Manual top-up",
                    icon: Plus,
                    activeClass:
                      "border-emerald-500 bg-emerald-50/80 text-emerald-800 dark:border-emerald-500 dark:bg-emerald-950/50 dark:text-emerald-200",
                    iconClass: "text-emerald-600 dark:text-emerald-400",
                  },
                  {
                    id: "bonus" as const,
                    label: "Bonus Goodwill",
                    sub: "Reward bonus points",
                    icon: Gift,
                    activeClass:
                      "border-violet-500 bg-violet-50/80 text-violet-800 dark:border-violet-500 dark:bg-violet-950/50 dark:text-violet-200",
                    iconClass: "text-violet-600 dark:text-violet-400",
                  },
                  {
                    id: "deduct" as const,
                    label: "Deduct Points",
                    sub: "Correction debit",
                    icon: Minus,
                    activeClass:
                      "border-rose-500 bg-rose-50/80 text-rose-800 dark:border-rose-500 dark:bg-rose-950/50 dark:text-rose-200",
                    iconClass: "text-rose-600 dark:text-rose-400",
                  },
                ] as const
              ).map((opt) => {
                const Icon = opt.icon;
                const active = action === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setAction(opt.id)}
                    className={`flex flex-col items-start rounded-xl border p-3 text-left transition cursor-pointer ${
                      active
                        ? opt.activeClass
                        : "border-line bg-surface hover:bg-surface-muted/60 text-ink"
                    }`}
                  >
                    <Icon className={`size-4 ${active ? opt.iconClass : "text-muted"}`} />
                    <span className="mt-1.5 text-[12px] font-semibold leading-tight">
                      {opt.label}
                    </span>
                    <span className="mt-0.5 text-[10.5px] opacity-75 leading-tight">
                      {opt.sub}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Step 3: Points Quantity */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label htmlFor="adjust-points-qty" className="text-[12px] font-semibold text-ink">
                Points Amount <span className="text-rose-500">*</span>
              </label>
              <span className="text-[11.5px] text-muted tabular-nums">
                Worth {formatInrSmart(parsedPoints * redeemPaisePerPoint)}
              </span>
            </div>
            <input
              id="adjust-points-qty"
              type="number"
              min={1}
              max={1000000}
              step={1}
              value={pointsStr}
              onChange={(e) => setPointsStr(e.target.value)}
              className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] font-semibold text-ink tabular-nums focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
              placeholder="Enter points"
            />
            <div className="flex flex-wrap items-center gap-1.5">
              {[25, 50, 100, 250, 500].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setPointsStr(String(preset))}
                  className="rounded-lg border border-line bg-surface-muted/60 px-2.5 py-1 text-[11px] font-semibold text-muted transition hover:border-accent/40 hover:text-accent cursor-pointer tabular-nums"
                >
                  {action === "deduct" ? `-${preset}` : `+${preset}`} pts
                </button>
              ))}
            </div>
          </div>

          {/* Step 4: Mandatory Audit Reason */}
          <div className="space-y-2">
            <label htmlFor="adjust-reason" className="block text-[12px] font-semibold text-ink">
              Reason / Audit Note <span className="text-rose-500">*</span>
            </label>
            <textarea
              id="adjust-reason"
              rows={3}
              maxLength={240}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Explain why points are being adjusted (min 3 characters, logged to audit trail)..."
              className="w-full resize-none rounded-xl border border-line bg-surface px-3.5 py-2.5 text-[13px] text-ink placeholder:text-faint focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
            />
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                "Goodwill gesture",
                "VIP campaign bonus",
                "Missed bill credit",
                "Balance correction",
              ].map((tpl) => (
                <button
                  key={tpl}
                  type="button"
                  onClick={() => setReason(tpl)}
                  className="rounded-full border border-line bg-surface-muted/60 px-2.5 py-0.5 text-[11px] font-medium text-muted transition hover:border-accent/40 hover:text-ink cursor-pointer"
                >
                  {tpl}
                </button>
              ))}
            </div>
          </div>

          {/* Step 5: Live Projected Balance Preview */}
          {selected ? (
            <div
              className={`rounded-2xl border p-4 ${
                isOverdraft
                  ? "border-rose-300 bg-rose-50/80 dark:border-rose-800 dark:bg-rose-950/40"
                  : "border-line bg-surface-muted/60"
              }`}
            >
              <div className="flex items-center justify-between text-[11.5px] font-semibold uppercase tracking-wider text-muted">
                <span>Live Balance Preview</span>
                <span className="tabular-nums">
                  {formatInrSmart(Math.max(0, projectedBalance) * redeemPaisePerPoint)} value
                </span>
              </div>
              <div className="mt-2.5 flex items-center justify-between gap-2">
                <div>
                  <p className="text-[11px] text-muted">Current</p>
                  <p className="text-[15px] font-semibold text-ink tabular-nums">
                    {formatCount(currentBalance)} pts
                  </p>
                </div>
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-[12px] font-semibold tabular-nums ${
                    delta >= 0
                      ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300"
                      : "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-300"
                  }`}
                >
                  {delta >= 0 ? "+" : ""}
                  {formatCount(delta)} pts
                </span>
                <div className="text-right">
                  <p className="text-[11px] text-muted">New Balance</p>
                  <p
                    className={`text-[16px] font-semibold tabular-nums ${
                      isOverdraft ? "text-rose-600 dark:text-rose-400" : "text-ink"
                    }`}
                  >
                    {formatCount(projectedBalance)} pts
                  </p>
                </div>
              </div>
              {isOverdraft ? (
                <p className="mt-2 text-[12px] font-medium text-rose-700 dark:text-rose-300">
                  Cannot deduct more than {formatCount(currentBalance)} pts currently held by this customer.
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="mt-auto flex items-center justify-end gap-2.5 border-t border-line pt-4">
            <Button
              variant="secondary"
              disabled={submitting}
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant={action === "deduct" ? "danger" : "primary"}
              disabled={!canSubmit}
            >
              {submitting ? (
                <>
                  <RefreshCw className="size-3.5 animate-spin" />
                  Applying...
                </>
              ) : action === "deduct" ? (
                <>
                  <Minus className="size-3.5" />
                  Deduct {parsedPoints > 0 ? formatCount(parsedPoints) : ""} pts
                </>
              ) : action === "bonus" ? (
                <>
                  <Gift className="size-3.5" />
                  Award {parsedPoints > 0 ? formatCount(parsedPoints) : ""} Bonus pts
                </>
              ) : (
                <>
                  <Plus className="size-3.5" />
                  Credit {parsedPoints > 0 ? formatCount(parsedPoints) : ""} pts
                </>
              )}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Main Loyalty Workspace (Concept A — 4 Tabs)                                */
/* -------------------------------------------------------------------------- */

function LoyaltyWorkspaceInner({ lockedTab }: { lockedTab?: WorkspaceTab }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const isDark = useIsDarkTheme();

  // Gracefully redirect legacy /loyalty?tab=members|ledger|rules bookmarks to dedicated sub-pages
  const legacyTabParam = lockedTab === "reports" ? searchParams.get("tab") : null;
  const legacyRedirectTab = useMemo<WorkspaceTab | null>(() => {
    if (!legacyTabParam) return null;
    const resolved = resolveTabParam(legacyTabParam);
    return resolved !== "reports" ? resolved : null;
  }, [legacyTabParam]);

  useEffect(() => {
    if (!legacyRedirectTab) return;
    const params = new URLSearchParams(searchParams.toString());
    params.delete("tab");
    if (legacyRedirectTab === "ledger" && params.has("customer_id") && !params.has("customer")) {
      const cid = params.get("customer_id");
      params.delete("customer_id");
      if (cid) params.set("customer", cid);
    }
    const qs = params.toString();
    router.replace(`${routeForTab(legacyRedirectTab)}${qs ? `?${qs}` : ""}`);
  }, [legacyRedirectTab, searchParams, router]);

  // Active tab (locked when rendered on a dedicated sub-route; honors ?tab=... otherwise)
  const [internalTab, setInternalTab] = useState<WorkspaceTab>(() =>
    lockedTab ?? resolveTabParam(searchParams.get("tab")),
  );
  const activeTab: WorkspaceTab = lockedTab ?? internalTab;

  function switchTab(next: WorkspaceTab) {
    if (lockedTab) {
      if (next !== lockedTab) {
        router.push(routeForTab(next));
      }
      return;
    }
    setInternalTab(next);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", next);
      window.history.replaceState({}, "", url.pathname + url.search);
    }
  }

  // Overview state
  const [overview, setOverview] = useState<OverviewPayload | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [overviewError, setOverviewError] = useState<ApiError | null>(null);

  // Reports state (Tab 1)
  const [reportDateRange, setReportDateRange] = useState<DateTimeRangeValue>(() =>
    resolveDateTimePreset("30d"),
  );
  const reportRange = useMemo(
    () => ({ from: reportDateRange.fromDate, to: reportDateRange.toDate }),
    [reportDateRange.fromDate, reportDateRange.toDate],
  );
  const [reportPrefs, setReportPrefs] = useState<ReportPrintPreferences>({
    ...DEFAULT_REPORT_PREFERENCES,
  });
  const [reportBrand, setReportBrand] = useState<{
    name?: string;
    gstin?: string;
    logoUrl?: string;
  }>({});
  const [reports, setReports] = useState<ReportsPayload | null>(null);
  const [reportsLoading, setReportsLoading] = useState(true);
  const [reportsError, setReportsError] = useState<ApiError | null>(null);

  // Members state (Tab 2)
  const [memberSearch, setMemberSearch] = useState("");
  const [debouncedMemberSearch, setDebouncedMemberSearch] = useState("");
  const [memberSort, setMemberSort] = useState<MemberSort>("points_desc");
  const [membersPage, setMembersPage] = useState(1);
  const [membersData, setMembersData] = useState<MembersPayload | null>(null);
  const [membersLoading, setMembersLoading] = useState(false);
  const [membersError, setMembersError] = useState<ApiError | null>(null);

  // Ledger state (Tab 3)
  const [ledgerDirection, setLedgerDirection] = useState<LedgerDirection>("all");
  const [ledgerRange, setLedgerRange] = useState<{ from: string; to: string }>({
    from: "",
    to: "",
  });
  const [ledgerCustomer, setLedgerCustomer] = useState<{
    id: string;
    name: string;
    phone: string | null;
  } | null>(() => {
    const paramCust = (searchParams.get("customer") ?? searchParams.get("customer_id"))?.trim();
    if (!paramCust) return null;
    const cached = customerHintCache.get(paramCust);
    return {
      id: paramCust,
      name: cached?.name ?? "Selected Customer",
      phone: cached?.phone ?? null,
    };
  });
  const [ledgerPage, setLedgerPage] = useState(1);
  const [ledgerData, setLedgerData] = useState<LedgerPayload | null>(null);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [ledgerError, setLedgerError] = useState<ApiError | null>(null);

  useEffect(() => {
    if (!lockedTab) {
      const paramTab = searchParams.get("tab");
      if (paramTab) {
        setInternalTab(resolveTabParam(paramTab));
      }
    }
    const paramCust = (searchParams.get("customer") ?? searchParams.get("customer_id"))?.trim();
    if (paramCust) {
      const cached = customerHintCache.get(paramCust);
      setLedgerCustomer((prev) =>
        prev && prev.id === paramCust
          ? prev
          : {
              id: paramCust,
              name: cached?.name ?? "Selected Customer",
              phone: cached?.phone ?? null,
            },
      );
      setLedgerPage(1);
    } else if (lockedTab === "ledger") {
      setLedgerCustomer(null);
    }
  }, [searchParams, lockedTab]);

  // Program Rules Studio state (Tab 4)
  const [savedProgram, setSavedProgram] = useState<LoyaltyProgram>(DEFAULT_PROGRAM);
  const [draftProgram, setDraftProgram] = useState<LoyaltyProgram>(DEFAULT_PROGRAM);
  const [programLoaded, setProgramLoaded] = useState(false);
  const [savingProgram, setSavingProgram] = useState(false);
  const savedProgramRef = useRef<LoyaltyProgram>(DEFAULT_PROGRAM);
  const programLoadedRef = useRef(false);

  // Interactive Live Rewards Simulator (Tab 4 right sticky panel)
  const [simBillStr, setSimBillStr] = useState("1500");

  // Adjust Points Slide-Over state
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [adjustTarget, setAdjustTarget] = useState<AdjustTarget | null>(null);

  // Dirty state tracking for Program Rules Studio
  const rulesDirty = useMemo(() => {
    if (!programLoaded) return false;
    return serializeProgram(draftProgram) !== serializeProgram(savedProgram);
  }, [programLoaded, draftProgram, savedProgram]);

  const { markClean } = useUnsavedChanges(rulesDirty, "Loyalty Program Rules");

  // Debounce member search
  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedMemberSearch(memberSearch.trim());
      setMembersPage(1);
    }, 260);
    return () => clearTimeout(t);
  }, [memberSearch]);

  /* ---------------------------- Data Loaders ---------------------------- */

  const loadOverview = useCallback(async (syncDraftIfClean = true) => {
    setOverviewLoading(true);
    setOverviewError(null);
    try {
      const data = await apiFetch<OverviewPayload>("/api/v1/loyalty/overview");
      setOverview(data);
      const prog = data.program ?? DEFAULT_PROGRAM;
      const prevSavedSig = serializeProgram(savedProgramRef.current);
      const cloned = cloneProgram(prog);
      savedProgramRef.current = cloned;
      setSavedProgram(cloned);

      if (!programLoadedRef.current) {
        programLoadedRef.current = true;
        setProgramLoaded(true);
        setDraftProgram(cloneProgram(prog));
      } else if (syncDraftIfClean) {
        setDraftProgram((prev) =>
          serializeProgram(prev) === prevSavedSig ? cloneProgram(prog) : prev,
        );
      }
    } catch (err) {
      setOverviewError(
        err instanceof ApiError
          ? err
          : new ApiError(err instanceof Error ? err.message : "Failed to load loyalty overview."),
      );
    } finally {
      setOverviewLoading(false);
    }
  }, []);

  // Initial overview fetch
  const initialLoadRef = useRef(false);
  useEffect(() => {
    if (legacyRedirectTab) return;
    if (initialLoadRef.current) return;
    initialLoadRef.current = true;
    void loadOverview(true);
  }, [loadOverview, legacyRedirectTab]);

  const loadReports = useCallback(async () => {
    setReportsLoading(true);
    setReportsError(null);
    try {
      const params = new URLSearchParams();
      if (reportRange.from) params.set("from", reportRange.from);
      if (reportRange.to) params.set("to", reportRange.to);
      const data = await apiFetch<ReportsPayload>(
        `/api/v1/loyalty/reports?${params.toString()}`,
      );
      setReports(data);
    } catch (err) {
      setReportsError(
        err instanceof ApiError
          ? err
          : new ApiError(err instanceof Error ? err.message : "Failed to load loyalty reports."),
      );
    } finally {
      setReportsLoading(false);
    }
  }, [reportRange.from, reportRange.to]);

  useEffect(() => {
    if (legacyRedirectTab) return;
    void loadReports();
  }, [loadReports, legacyRedirectTab]);

  // Load report print preferences & store branding for branded Excel/PDF/Print exports
  const brandLoadedRef = useRef(false);
  useEffect(() => {
    if (legacyRedirectTab || activeTab !== "reports" || brandLoadedRef.current) return;
    brandLoadedRef.current = true;

    void fetch("/api/v1/reports/settings", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => {
        if (b?.data) setReportPrefs((p) => ({ ...p, ...b.data }));
      })
      .catch(() => {});

    void fetch("/api/v1/auth/staff/me", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => {
        if (b?.data && typeof b.data === "object") {
          const d = b.data as Record<string, any>;
          const tenant = (d.tenant && typeof d.tenant === "object" ? d.tenant : {}) as Record<string, any>;
          const brand = (d.brand && typeof d.brand === "object" ? d.brand : {}) as Record<string, any>;
          const store = (d.store && typeof d.store === "object" ? d.store : {}) as Record<string, any>;
          setReportBrand({
            name: d.legal_name || d.business_name || d.name || tenant.legal_name || tenant.business_name || tenant.name || store.name,
            gstin: d.gstin || tenant.gstin || store.gstin,
            logoUrl: d.logo_url || d.logo || brand.logo_url || tenant.logo_url || store.logo_url,
          });
        }
      })
      .catch(() => {});
  }, [activeTab, legacyRedirectTab]);

  const loadMembers = useCallback(async () => {
    setMembersLoading(true);
    setMembersError(null);
    try {
      const params = new URLSearchParams({
        page: String(membersPage),
        per_page: "25",
        sort: memberSort,
      });
      if (debouncedMemberSearch) params.set("q", debouncedMemberSearch);
      const data = await apiFetch<MembersPayload>(
        `/api/v1/loyalty/members?${params.toString()}`,
      );
      setMembersData(data);
    } catch (err) {
      setMembersError(
        err instanceof ApiError
          ? err
          : new ApiError(err instanceof Error ? err.message : "Failed to load loyalty members."),
      );
    } finally {
      setMembersLoading(false);
    }
  }, [membersPage, memberSort, debouncedMemberSearch]);

  useEffect(() => {
    if (activeTab === "members") {
      void loadMembers();
    }
  }, [activeTab, loadMembers]);

  const loadLedger = useCallback(async () => {
    setLedgerLoading(true);
    setLedgerError(null);
    try {
      const params = new URLSearchParams({
        page: String(ledgerPage),
        per_page: "30",
      });
      if (ledgerDirection !== "all") params.set("direction", ledgerDirection);
      if (ledgerRange.from) params.set("from", ledgerRange.from);
      if (ledgerRange.to) params.set("to", ledgerRange.to);
      if (ledgerCustomer?.id) params.set("customer_id", ledgerCustomer.id);
      const data = await apiFetch<LedgerPayload>(
        `/api/v1/loyalty/ledger?${params.toString()}`,
      );
      setLedgerData(data);
      if (ledgerCustomer?.id && data.items?.length) {
        const match = data.items.find((it) => it.customer_id === ledgerCustomer.id);
        if (match) {
          customerHintCache.set(match.customer_id, {
            name: match.customer_name,
            phone: match.customer_phone,
          });
          setLedgerCustomer((prev) =>
            prev && prev.id === match.customer_id && prev.name === "Selected Customer"
              ? {
                  id: match.customer_id,
                  name: match.customer_name,
                  phone: match.customer_phone,
                }
              : prev,
          );
        }
      }
    } catch (err) {
      setLedgerError(
        err instanceof ApiError
          ? err
          : new ApiError(err instanceof Error ? err.message : "Failed to load points ledger."),
      );
    } finally {
      setLedgerLoading(false);
    }
  }, [ledgerPage, ledgerDirection, ledgerRange.from, ledgerRange.to, ledgerCustomer?.id]);

  useEffect(() => {
    if (activeTab === "ledger") {
      void loadLedger();
    }
  }, [activeTab, loadLedger]);

  const refreshAll = useCallback(async () => {
    const tasks: Promise<unknown>[] = [loadOverview(false), loadReports()];
    if (activeTab === "members" || membersData !== null) tasks.push(loadMembers());
    if (activeTab === "ledger" || ledgerData !== null) tasks.push(loadLedger());
    await Promise.all(tasks);
  }, [loadOverview, loadReports, loadMembers, loadLedger, activeTab, membersData, ledgerData]);

  /* ---------------------------- User Actions ---------------------------- */

  function openAdjustModal(target: AdjustTarget | null) {
    setAdjustTarget(target);
    setAdjustOpen(true);
  }

  function drillToCustomerLedger(customer: { id: string; name: string; phone: string | null }) {
    customerHintCache.set(customer.id, { name: customer.name, phone: customer.phone });
    if (lockedTab) {
      router.push(`/loyalty/ledger?customer=${encodeURIComponent(customer.id)}`);
      return;
    }
    setLedgerCustomer(customer);
    setLedgerDirection("all");
    setLedgerPage(1);
    switchTab("ledger");
  }

  function buildLoyaltyExportPayload(): ReportExportPayload {
    const prog = overview?.program ?? DEFAULT_PROGRAM;
    const s = reports?.summary;
    const k = overview?.kpis;

    const rangeLabel =
      reportDateRange.fromDate && reportDateRange.toDate
        ? `${formatDateShort(reportDateRange.fromDate)} to ${formatDateShort(reportDateRange.toDate)}`
        : `Preset: ${reportDateRange.preset.toUpperCase()}`;

    const sections: ReportExportPayload["sections"] = [];

    if (reports?.channel_split && reports.channel_split.length > 0) {
      sections.push({
        heading: "Points by Channel",
        headers: ["Channel", "Points Issued", "Points Redeemed", "Net"],
        rows: reports.channel_split.map((ch) => [
          ch.channel,
          formatCount(ch.issued),
          formatCount(ch.redeemed),
          formatCount(ch.issued - ch.redeemed),
        ]),
      });
    }

    if (reports?.trend && reports.trend.length > 0) {
      sections.push({
        heading: "Points Issued vs. Redeemed Trend",
        headers: ["Period", "Issued", "Redeemed", "Expired", "Net Change"],
        rows: reports.trend.map((t) => [
          t.period,
          formatCount(t.issued),
          formatCount(t.redeemed),
          formatCount(t.expired),
          formatCount(t.net_change),
        ]),
      });
    }

    if (reports?.top_members && reports.top_members.length > 0) {
      sections.push({
        heading: "Top 15 Loyalty Shoppers",
        headers: [
          "Rank",
          "Shopper",
          "Mobile",
          "Balance (pts)",
          "Cash Value",
          "Lifetime Earned",
          "Redeemed",
        ],
        rows: reports.top_members.map((m, idx) => [
          `#${idx + 1}`,
          m.name,
          m.phone ?? "—",
          formatCount(m.balance),
          formatInr(m.cash_value_paise),
          formatCount(m.lifetime_earned),
          formatCount(m.lifetime_redeemed),
        ]),
      });
    }

    return {
      title: "Loyalty Reports",
      subtitle: "Loyalty / Overview & Reports",
      slug: "loyalty-report",
      dateRangeLabel: rangeLabel,
      filterSummary: [
        `Program: ${prog.programName || "Store Rewards"} (${prog.enabled ? "Active" : "Paused"})`,
        `Earn: 1 pt / ₹${formatCount(prog.earnRupeesPerPoint)}`,
        `Redeem: 1 pt = ${formatInrSmart(prog.redeemPaisePerPoint)}`,
      ],
      tenantName: reportBrand.name,
      gstin: reportBrand.gstin,
      logoUrl: reportBrand.logoUrl,
      kpis: [
        { label: "Points Issued", value: `${formatCount(s?.points_issued ?? 0)} pts` },
        { label: "Points Redeemed", value: `${formatCount(s?.points_redeemed ?? 0)} pts` },
        {
          label: "Outstanding Liability",
          value: formatInrSmart(s?.outstanding_liability_paise ?? k?.liability_paise ?? 0),
        },
        { label: "Member Revenue", value: formatInrSmart(s?.member_revenue_paise ?? 0) },
        { label: "Member Avg Basket", value: formatInrSmart(s?.member_aov_paise ?? 0) },
      ],
      sections,
      prefs: reportPrefs,
    };
  }

  function handleExportExcel() {
    if (!overview && !reports) {
      notify.warn("Report data is still loading. Try again in a moment.");
      return;
    }
    exportReportToExcel(buildLoyaltyExportPayload());
    notify.success("Loyalty report exported to Excel.");
  }

  function handleExportPdfOrPrint() {
    if (!overview && !reports) {
      notify.warn("Report data is still loading. Try again in a moment.");
      return;
    }
    printFormattedReport(buildLoyaltyExportPayload());
  }

  function handleExportCleanCsv() {
    if (!overview && !reports) {
      notify.warn("Report data is still loading. Try again in a moment.");
      return;
    }
    exportReportToCsv(buildLoyaltyExportPayload());
    notify.success("Loyalty report exported as CSV.");
  }

  function handleExportReportCsv() {
    if (!overview && !reports) {
      notify.warn("Report data is still loading. Try again in a moment.");
      return;
    }
    const rangeLabel = reports?.range
      ? `${reports.range.from}_to_${reports.range.to}`
      : `${reportRange.from}_to_${reportRange.to}`;
    const rows: (string | number | null | undefined)[][] = [];

    rows.push([`${overview?.program.programName ?? "Store"} — Loyalty & Rewards Analytics Report`]);
    rows.push(["Program Name", overview?.program.programName ?? "Store Rewards"]);
    rows.push(["Date Range", `${reportRange.from} to ${reportRange.to}`]);
    rows.push([]);

    if (reports?.summary) {
      const s = reports.summary;
      rows.push(["SUMMARY METRIC", "VALUE"]);
      rows.push(["Points Issued", s.points_issued]);
      rows.push(["Bonus Points Issued", s.bonus_points_issued]);
      rows.push(["Points Redeemed", s.points_redeemed]);
      rows.push(["Discount Given (INR)", (s.discount_given_paise / 100).toFixed(2)]);
      rows.push(["Redemption Rate (%)", s.redemption_rate_pct]);
      rows.push(["Outstanding Points", s.outstanding_points]);
      rows.push(["Outstanding Liability (INR)", (s.outstanding_liability_paise / 100).toFixed(2)]);
      rows.push(["Points Expired", s.points_expired]);
      rows.push(["Points Voided", s.points_voided]);
      rows.push(["Member Orders Count", s.member_orders_count]);
      rows.push(["Member Revenue (INR)", (s.member_revenue_paise / 100).toFixed(2)]);
      rows.push(["Member AOV (INR)", (s.member_aov_paise / 100).toFixed(2)]);
      rows.push(["Non-Member AOV (INR)", (s.non_member_aov_paise / 100).toFixed(2)]);
      rows.push(["Repeat-Shopper AOV Lift (%)", s.aov_lift_pct]);
      rows.push([]);
    }

    if (reports?.trend && reports.trend.length > 0) {
      rows.push(["PERIOD TREND", "ISSUED", "REDEEMED", "EXPIRED", "NET CHANGE"]);
      for (const t of reports.trend) {
        rows.push([t.period, t.issued, t.redeemed, t.expired, t.net_change]);
      }
      rows.push([]);
    }

    if (reports?.channel_split && reports.channel_split.length > 0) {
      rows.push(["CHANNEL", "POINTS ISSUED", "POINTS REDEEMED"]);
      for (const ch of reports.channel_split) {
        rows.push([ch.channel, ch.issued, ch.redeemed]);
      }
      rows.push([]);
    }

    if (reports?.top_members && reports.top_members.length > 0) {
      rows.push([
        "RANK",
        "MEMBER NAME",
        "PHONE",
        "BALANCE (PTS)",
        "CASH VALUE (INR)",
        "LIFETIME EARNED (PTS)",
        "LIFETIME REDEEMED (PTS)",
      ]);
      reports.top_members.forEach((m, idx) => {
        rows.push([
          idx + 1,
          m.name,
          m.phone ?? "",
          m.balance,
          (m.cash_value_paise / 100).toFixed(2),
          m.lifetime_earned,
          m.lifetime_redeemed,
        ]);
      });
    }

    downloadCsv(`loyalty-report-${rangeLabel}.csv`, rows);
    notify.success("Loyalty performance report exported as CSV.");
  }

  /* ------------------------- Program Rules Handlers ------------------------- */

  function updateProgramField<K extends keyof LoyaltyProgram>(
    key: K,
    value: LoyaltyProgram[K],
  ) {
    setDraftProgram((prev) => ({ ...prev, [key]: value }));
  }

  async function handleSaveProgram() {
    if (draftProgram.earnRupeesPerPoint < 1) {
      notify.error("Earn spend per point must be at least ₹1.");
      return;
    }
    if (draftProgram.redeemPaisePerPoint < 1) {
      notify.error("Redemption value per point must be at least 1 paisa.");
      return;
    }
    if (draftProgram.minRedeemPoints < 1) {
      notify.error("Minimum redeemable points must be at least 1.");
      return;
    }
    if (draftProgram.maxRedeemPercent < 1 || draftProgram.maxRedeemPercent > 100) {
      notify.error("Max bill redemption percentage must be between 1% and 100%.");
      return;
    }

    setSavingProgram(true);
    try {
      const cleanProgram: LoyaltyProgram = {
        ...draftProgram,
        programName: draftProgram.programName.trim() || "Store Rewards",
        earnRupeesPerPoint: Math.max(1, Math.floor(draftProgram.earnRupeesPerPoint)),
        minOrderToEarnRupees: Math.max(0, Math.floor(draftProgram.minOrderToEarnRupees)),
        redeemPaisePerPoint: Math.max(1, Math.floor(draftProgram.redeemPaisePerPoint)),
        minRedeemPoints: Math.max(1, Math.floor(draftProgram.minRedeemPoints)),
        maxRedeemPercent: Math.min(100, Math.max(1, Math.floor(draftProgram.maxRedeemPercent))),
        maxRedeemRupeesCap: Math.max(0, Math.floor(draftProgram.maxRedeemRupeesCap)),
        welcomeBonusPoints: Math.max(0, Math.floor(draftProgram.welcomeBonusPoints)),
        firstOrderBonusPoints: Math.max(0, Math.floor(draftProgram.firstOrderBonusPoints)),
        expiryMonths: Math.min(120, Math.max(0, Math.floor(draftProgram.expiryMonths))),
      };
      const payload = {
        ...cleanProgram,
        tiersEnabled: false,
        tiers: [{ key: "member", name: "Member", minLifetimePoints: 0, multiplier: 1 }],
      };

      const res = await apiFetch<{ program: LoyaltyProgram }>("/api/v1/loyalty/program", {
        method: "PUT",
        body: JSON.stringify(payload),
      });
      const updated = res.program ?? cleanProgram;
      const clonedUpdated = cloneProgram(updated);
      savedProgramRef.current = clonedUpdated;
      setSavedProgram(clonedUpdated);
      setDraftProgram(cloneProgram(updated));
      markClean();
      notify.success("Loyalty program rules saved & synced across POS and Online Store.");
      void loadOverview(true);
      void loadReports();
    } catch (err) {
      notify.error(
        err instanceof Error ? err.message : "Failed to save loyalty program rules.",
      );
    } finally {
      setSavingProgram(false);
    }
  }

  /* ---------------------------- ECharts Options ---------------------------- */

  const axisLabelColor = isDark ? "#A1A1AA" : "#64748B";
  const splitLineColor = isDark ? "#27272A" : "#E2E8F0";
  const tooltipBg = isDark ? "#18181B" : "#0F172A";

  // Chart 1: Dual-series Points Issued vs. Redeemed & Net Change Trend
  const trendChartOption = useMemo<EChartsCoreOption>(() => {
    const rows = reports?.trend ?? [];
    return {
      color: ["#10B981", "#F43F5E", "#7C3AED"],
      tooltip: {
        trigger: "axis",
        backgroundColor: tooltipBg,
        borderWidth: 0,
        textStyle: { color: "#F8FAFC", fontSize: 12 },
        axisPointer: { type: "shadow" },
      },
      legend: {
        bottom: 0,
        icon: "circle",
        itemWidth: 9,
        itemHeight: 9,
        textStyle: { color: axisLabelColor, fontSize: 12 },
      },
      grid: { left: 48, right: 44, top: 20, bottom: 42 },
      xAxis: {
        type: "category",
        data: rows.map((r) => r.period),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: axisLabelColor, fontSize: 11 },
      },
      yAxis: [
        {
          type: "value",
          name: "Points",
          nameTextStyle: { color: axisLabelColor, fontSize: 10.5 },
          axisLabel: { color: axisLabelColor, fontSize: 11 },
          splitLine: { lineStyle: { color: splitLineColor, type: "dashed" } },
        },
        {
          type: "value",
          name: "Net",
          nameTextStyle: { color: axisLabelColor, fontSize: 10.5 },
          axisLabel: { color: axisLabelColor, fontSize: 11 },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: "Issued",
          type: "bar",
          barMaxWidth: 16,
          barGap: "18%",
          itemStyle: { borderRadius: [5, 5, 0, 0] },
          data: rows.map((r) => r.issued),
        },
        {
          name: "Redeemed",
          type: "bar",
          barMaxWidth: 16,
          itemStyle: { borderRadius: [5, 5, 0, 0] },
          data: rows.map((r) => r.redeemed),
        },
        {
          name: "Net Change",
          type: "line",
          yAxisIndex: 1,
          smooth: true,
          symbol: "circle",
          symbolSize: 6,
          lineStyle: { width: 2.5 },
          areaStyle: { opacity: 0.08 },
          data: rows.map((r) => r.net_change),
        },
      ],
    };
  }, [reports?.trend, axisLabelColor, splitLineColor, tooltipBg]);

  // Chart 2: POS vs. Online vs. Manual Channel Split (Grouped Bar)
  const channelSplitOption = useMemo<EChartsCoreOption>(() => {
    const rows = reports?.channel_split ?? [
      { channel: "POS Counter", key: "pos", issued: 0, redeemed: 0 },
      { channel: "Online Store", key: "online", issued: 0, redeemed: 0 },
      { channel: "Manual / Bonus", key: "manual", issued: 0, redeemed: 0 },
    ];
    return {
      color: ["#0EA5E9", "#F43F5E"],
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        backgroundColor: tooltipBg,
        borderWidth: 0,
        textStyle: { color: "#F8FAFC", fontSize: 12 },
      },
      legend: {
        bottom: 0,
        icon: "circle",
        itemWidth: 9,
        itemHeight: 9,
        textStyle: { color: axisLabelColor, fontSize: 12 },
      },
      grid: { left: 48, right: 20, top: 18, bottom: 40 },
      xAxis: {
        type: "category",
        data: rows.map((r) => r.channel),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: axisLabelColor, fontSize: 11.5 },
      },
      yAxis: {
        type: "value",
        axisLabel: { color: axisLabelColor, fontSize: 11 },
        splitLine: { lineStyle: { color: splitLineColor, type: "dashed" } },
      },
      series: [
        {
          name: "Points Issued",
          type: "bar",
          barMaxWidth: 28,
          barGap: "24%",
          itemStyle: { borderRadius: [6, 6, 0, 0] },
          data: rows.map((r) => r.issued),
        },
        {
          name: "Points Redeemed",
          type: "bar",
          barMaxWidth: 28,
          itemStyle: { borderRadius: [6, 6, 0, 0] },
          data: rows.map((r) => r.redeemed),
        },
      ],
    };
  }, [reports?.channel_split, axisLabelColor, splitLineColor, tooltipBg]);

  /* ---------------------- Live Rewards Simulator Math ---------------------- */

  const simulator = useMemo(() => {
    const billRupees = Math.max(0, Number(simBillStr) || 0);
    const billPaise = Math.round(billRupees * 100);

    const earnUnit = Math.max(1, Number(draftProgram.earnRupeesPerPoint) || 1);
    const minOrder = Math.max(0, Number(draftProgram.minOrderToEarnRupees) || 0);
    const meetsMinOrder = billRupees >= minOrder;
    const earnedPoints = meetsMinOrder ? Math.floor(billRupees / earnUnit) : 0;

    const paisePerPt = Math.max(1, Number(draftProgram.redeemPaisePerPoint) || 100);
    const earnedValuePaise = earnedPoints * paisePerPt;
    const effectiveCashbackPct =
      billPaise > 0 ? (earnedValuePaise / billPaise) * 100 : 0;

    // Max redeemable on this bill (mirrors LoyaltyProgramService::calculateRedemption)
    const maxPercent = Math.min(100, Math.max(1, Number(draftProgram.maxRedeemPercent) || 100));
    const maxRupeesCap = Math.max(0, Number(draftProgram.maxRedeemRupeesCap) || 0);
    const percentCapPaise = Math.floor(billPaise * (maxPercent / 100));
    const rupeeCapPaise = maxRupeesCap > 0 ? maxRupeesCap * 100 : billPaise;
    const maxDiscountCapPaise = Math.max(0, Math.min(percentCapPaise, rupeeCapPaise, billPaise));
    const maxRedeemablePoints = Math.floor(maxDiscountCapPaise / paisePerPt);
    const maxRedeemableDiscountPaise = maxRedeemablePoints * paisePerPt;

    return {
      billRupees,
      meetsMinOrder,
      minOrder,
      earnedPoints,
      earnedValuePaise,
      effectiveCashbackPct,
      maxRedeemablePoints,
      maxRedeemableDiscountPaise,
    };
  }, [simBillStr, draftProgram]);

  /* ---------------------------- Derived Metrics ---------------------------- */

  const liveProgram = overview?.program ?? DEFAULT_PROGRAM;
  const kpis = overview?.kpis;
  const summary = reports?.summary;

  const headerChips = useMemo(() => {
    if (!overview || !kpis) return [];
    return [
      {
        label: liveProgram.enabled ? "Program Active" : "Program Paused",
        tone: liveProgram.enabled ? ("success" as const) : ("warn" as const),
      },
      {
        label: `${formatCount(kpis.enrolled_members)} Enrolled`,
        tone: "accent" as const,
      },
      {
        label: `${formatInrSmart(kpis.liability_paise)} Liability`,
        tone: "info" as const,
      },
      {
        label: `${kpis.redemption_rate_pct}% Redemption Rate`,
        tone: kpis.redemption_rate_pct >= 20 ? ("ok" as const) : ("neutral" as const),
      },
    ];
  }, [overview, kpis, liveProgram.enabled]);

  const headerMeta = useMemo(() => getPageHeaderMeta(lockedTab), [lockedTab]);
  const isRefreshing = overviewLoading || reportsLoading || membersLoading || ledgerLoading;

  const topMembersRows = useMemo(
    () => (reports?.top_members ?? []).map((m, idx) => ({ ...m, rank: idx + 1 })),
    [reports?.top_members],
  );

  const topMembersTotals = useMemo(() => {
    return topMembersRows.reduce(
      (acc, m) => ({
        balance: acc.balance + m.balance,
        cash_value_paise: acc.cash_value_paise + m.cash_value_paise,
        lifetime_earned: acc.lifetime_earned + m.lifetime_earned,
        lifetime_redeemed: acc.lifetime_redeemed + m.lifetime_redeemed,
      }),
      { balance: 0, cash_value_paise: 0, lifetime_earned: 0, lifetime_redeemed: 0 },
    );
  }, [topMembersRows]);

  if (legacyRedirectTab) {
    return (
      <div className="space-y-4 p-2">
        <div className="h-20 w-full animate-pulse rounded-2xl bg-surface-muted" />
        <div className="h-64 w-full animate-pulse rounded-2xl bg-surface-muted" />
      </div>
    );
  }

  /* -------------------------------- Render -------------------------------- */

  return (
    <div className={activeTab === "reports" ? "space-y-5 pb-16" : "space-y-6 pb-16"}>
      {/* 1. Header — Executive Report Bar on /loyalty Reports; standard PageHeader on sub-pages */}
      {activeTab === "reports" ? (
        <div
          data-print-hide="true"
          className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs print:hidden"
        >
          <div>
            <div className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-muted">
              <span>Loyalty</span>
              <span>/</span>
              <span className="font-semibold text-ink">Overview &amp; Reports</span>
              {overview ? (
                <span
                  className={`ml-1.5 inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                    liveProgram.enabled
                      ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                      : "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300"
                  }`}
                >
                  <span
                    className={`size-1.5 rounded-full ${
                      liveProgram.enabled ? "bg-emerald-500" : "bg-amber-500"
                    }`}
                  />
                  {liveProgram.enabled ? "Active" : "Paused"}
                </span>
              ) : null}
            </div>
            <h1 className="mt-1 text-xl font-bold tracking-tight text-ink">Loyalty Reports</h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openAdjustModal(null)}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-3.5 text-xs font-semibold text-accent-ink shadow-2xs transition hover:opacity-95"
            >
              <Plus className="h-3.5 w-3.5" />
              Adjust Points
            </button>
            <button
              type="button"
              onClick={handleExportExcel}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100/80 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Export Excel
            </button>
            <button
              type="button"
              onClick={handleExportPdfOrPrint}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50/70 px-3 text-xs font-semibold text-rose-600 transition hover:bg-rose-100/80 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300"
            >
              <FileText className="h-3.5 w-3.5" />
              Export PDF
            </button>
            <button
              type="button"
              onClick={handleExportCleanCsv}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink transition hover:bg-bg"
            >
              <Download className="h-3.5 w-3.5 text-muted" />
              CSV
            </button>
            <button
              type="button"
              onClick={handleExportPdfOrPrint}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink transition hover:bg-bg"
            >
              <Printer className="h-3.5 w-3.5 text-muted" />
              Print
            </button>
            <button
              type="button"
              onClick={() => void refreshAll()}
              disabled={isRefreshing}
              title="Refresh"
              className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-line bg-surface text-muted transition hover:bg-bg disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>
      ) : (
        <PageHeader
          icon={headerMeta.icon}
          title={headerMeta.title}
          description={headerMeta.description}
          chips={headerChips}
          actions={
            <>
              <Button
                variant="secondary"
                size="md"
                onClick={() => void refreshAll()}
                disabled={isRefreshing}
              >
                <RefreshCw className={`size-3.5 ${isRefreshing ? "animate-spin" : ""}`} />
                <span>Refresh</span>
              </Button>
              <Button
                variant="secondary"
                size="md"
                onClick={handleExportReportCsv}
              >
                <Download className="size-3.5" />
                <span>Export Report CSV</span>
              </Button>
              <Button
                variant="primary"
                size="md"
                onClick={() => openAdjustModal(null)}
              >
                <Plus className="size-3.5" />
                <span>Adjust Points</span>
              </Button>
            </>
          }
        />
      )}

      {/* Plan Entitlement Notice (when tenant plan doesn't include module.loyalty) */}
      {overview && !overview.entitled ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-3.5 text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200">
          <div className="flex items-start gap-3">
            <Lock className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <div>
              <p className="text-[13px] font-semibold">
                Loyalty &amp; Rewards module is not enabled on your current plan
              </p>
              <p className="text-[12px] opacity-85">
                Upgrade your subscription to activate automatic point earning &amp; redemption on POS and Online Store.
              </p>
            </div>
          </div>
          <Link
            href="/billing"
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-xl bg-amber-600 px-3.5 text-[12px] font-semibold text-white transition hover:bg-amber-700"
          >
            View Plans
          </Link>
        </div>
      ) : null}

      {/* 2. 4-Tab Segmented Workspace Strip (hidden on dedicated sidebar routes) */}
      {!lockedTab ? (
        <div
          role="tablist"
          aria-label="Loyalty workspace sections"
          className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-line bg-surface p-1.5 shadow-2xs"
        >
          {(
            [
              {
                id: "reports" as const,
                label: "Overview & Reports",
                icon: BarChart3,
                badge: null,
              },
              {
                id: "members" as const,
                label: "Members & Balances",
                icon: Users,
                badge: kpis ? formatCount(kpis.enrolled_members) : null,
              },
              {
                id: "ledger" as const,
                label: "Points Ledger",
                icon: History,
                badge: ledgerCustomer ? "Filtered" : null,
              },
              {
                id: "rules" as const,
                label: "Program Rules",
                icon: SlidersHorizontal,
                badge: rulesDirty ? "Unsaved" : null,
              },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => switchTab(tab.id)}
                className={`inline-flex flex-1 sm:flex-none items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-[13px] font-semibold transition cursor-pointer ${
                  active
                    ? "bg-accent text-accent-ink shadow-xs"
                    : "text-muted hover:bg-surface-muted hover:text-ink"
                }`}
              >
                <Icon className="size-4 shrink-0" />
                <span className="whitespace-nowrap">{tab.label}</span>
                {tab.badge ? (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold tabular-nums ${
                      tab.id === "rules" && rulesDirty
                        ? active
                          ? "bg-amber-400 text-slate-950"
                          : "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                        : active
                          ? "bg-white/20 text-accent-ink"
                          : "bg-surface-muted text-muted"
                    }`}
                  >
                    {tab.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}

      {/* ================================================================== */}
      {/* TAB 1 — OVERVIEW & REPORTS (Matches /reports executive layout)     */}
      {/* ================================================================== */}
      {activeTab === "reports" ? (
        <div className="space-y-5">
          {/* Single Crisp Filter Bar (Exact ReportShell cadence) */}
          <div
            data-ignore-dirty="true"
            data-print-hide="true"
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-3.5 shadow-2xs print:hidden"
          >
            <DateTimeRangePicker
              value={reportDateRange}
              onChange={(next) => setReportDateRange(next)}
            />

            <div className="flex flex-wrap items-center gap-2">
              <span className="hidden items-center gap-2 rounded-xl border border-line bg-bg/60 px-3 py-1.5 text-[11.5px] font-medium text-muted tabular-nums xl:inline-flex">
                <span>
                  1 pt / ₹{formatCount(liveProgram.earnRupeesPerPoint)}
                </span>
                <span className="text-line">·</span>
                <span>
                  1 pt = {formatInrSmart(liveProgram.redeemPaisePerPoint)}
                </span>
                <span className="text-line">·</span>
                <span>Max {liveProgram.maxRedeemPercent}%</span>
              </span>
              <button
                type="button"
                onClick={() => switchTab("rules")}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink transition hover:bg-bg"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 text-muted" />
                Edit Rules
              </button>
            </div>
          </div>

          {overviewError ? (
            <ErrorStateBanner
              title="Could not load loyalty program overview"
              message={overviewError.message}
              code={overviewError.code}
              requestId={overviewError.requestId}
              onRetry={() => void loadOverview(false)}
              retrying={overviewLoading}
            />
          ) : null}

          {reportsError ? (
            <ErrorStateBanner
              title="Could not load loyalty analytics reports"
              message={reportsError.message}
              code={reportsError.code}
              requestId={reportsError.requestId}
              onRetry={() => void loadReports()}
              retrying={reportsLoading}
            />
          ) : null}

          {reportsLoading && !reports && !overview ? (
            <div className="rounded-2xl border border-line bg-surface p-12 text-center shadow-2xs">
              <RefreshCw className="mx-auto h-6 w-6 animate-spin text-accent" />
              <p className="mt-2.5 text-xs font-medium text-muted">
                Loading loyalty report data...
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Row 1 — Single Unified 5-Card KpiTile Row (Exact /reports/sales layout) */}
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
                <KpiTile
                  label="Points Issued"
                  value={`${formatCount(summary?.points_issued ?? 0)} pts`}
                  sub={`+${formatCount(summary?.bonus_points_issued ?? 0)} bonus pts`}
                  icon={<ArrowUpRight className="h-5 w-5" />}
                  tone="violet"
                />
                <KpiTile
                  label="Points Redeemed"
                  value={`${formatCount(summary?.points_redeemed ?? 0)} pts`}
                  sub={`${formatInrSmart(summary?.discount_given_paise ?? 0)} · ${summary?.redemption_rate_pct ?? 0}% rate`}
                  icon={<ArrowDownRight className="h-5 w-5" />}
                  tone="rose"
                />
                <KpiTile
                  label="Outstanding Liability"
                  value={formatInrSmart(
                    summary?.outstanding_liability_paise ?? kpis?.liability_paise ?? 0,
                  )}
                  sub={`${formatCount(summary?.outstanding_points ?? kpis?.outstanding_points ?? 0)} unredeemed pts`}
                  icon={<Wallet className="h-5 w-5" />}
                  tone="amber"
                />
                <KpiTile
                  label="Member Revenue"
                  value={formatInrSmart(summary?.member_revenue_paise ?? 0)}
                  sub={`${formatCount(summary?.member_orders_count ?? 0)} orders · ${formatCount(kpis?.enrolled_members ?? 0)} members`}
                  icon={<Coins className="h-5 w-5" />}
                  tone="emerald"
                />
                <KpiTile
                  label="Member Avg Basket"
                  value={formatInrSmart(summary?.member_aov_paise ?? 0)}
                  deltaPct={summary?.aov_lift_pct ?? null}
                  sub={`vs ${formatInrSmart(summary?.non_member_aov_paise ?? 0)} non-member`}
                  icon={<TrendingUp className="h-5 w-5" />}
                  tone="blue"
                />
              </div>

              {/* Row 2 — Balanced 12-Col Charts Row (Exact /reports/sales 7+5 grid) */}
              <div className="grid gap-4 lg:grid-cols-12">
                <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs lg:col-span-7">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-ink">Points Issued vs. Redeemed</h3>
                    <button
                      type="button"
                      onClick={() => switchTab("ledger")}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-bg/60 px-2.5 py-1 text-[11px] font-medium text-muted transition hover:border-accent/40 hover:text-ink tabular-nums"
                    >
                      <History className="h-3 w-3" />
                      <span>
                        Expired &amp; Voided:{" "}
                        <strong className="font-semibold text-ink">
                          {formatCount((summary?.points_expired ?? 0) + (summary?.points_voided ?? 0))} pts
                        </strong>
                      </span>
                    </button>
                  </div>
                  <div className="mt-3">
                    <Chart option={trendChartOption} height={275} />
                  </div>
                </div>

                <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs lg:col-span-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-ink">Points by Channel</h3>
                  </div>
                  <div className="mt-3">
                    <Chart option={channelSplitOption} height={275} />
                  </div>
                </div>
              </div>

              {/* Row 3 — Top 15 Loyalty Shoppers Drill-Down (Exact /reports ReportDataTable) */}
              <ReportDataTable
                title="Top 15 Loyalty Shoppers"
                searchKeys={["name", "phone"]}
                emptyText="No loyalty point holders yet. Points earned on POS or Online Store orders will rank shoppers here."
                columns={[
                  {
                    key: "rank",
                    label: "Rank",
                    render: (m) => {
                      const rankClass =
                        m.rank === 1
                          ? "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300"
                          : m.rank === 2
                            ? "border-slate-300 bg-slate-100 text-slate-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                            : m.rank === 3
                              ? "border-orange-200 bg-orange-50 text-orange-800 dark:border-orange-800 dark:bg-orange-950/60 dark:text-orange-300"
                              : "border-line bg-surface-muted/60 text-muted";
                      return (
                        <span
                          className={`inline-flex size-7 items-center justify-center rounded-lg border text-[11px] font-semibold tabular-nums ${rankClass}`}
                        >
                          #{m.rank}
                        </span>
                      );
                    },
                  },
                  {
                    key: "name",
                    label: "Shopper",
                    render: (m) => (
                      <div className="flex items-center gap-2.5">
                        <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent text-[11px] font-semibold text-accent-ink">
                          {getInitials(m.name)}
                        </div>
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-ink">{m.name}</p>
                          <p className="text-[11px] text-muted">{m.phone || "No mobile"}</p>
                        </div>
                      </div>
                    ),
                  },
                  {
                    key: "balance",
                    label: "Current Balance",
                    align: "right",
                    render: (m) => (
                      <span className="inline-flex items-center gap-1 rounded-lg border border-line bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent">
                        <Star className="h-3 w-3" />
                        {formatCount(m.balance)} pts
                      </span>
                    ),
                  },
                  {
                    key: "cash_value_paise",
                    label: "Cash Value",
                    align: "right",
                    render: (m) => (
                      <span className="font-bold text-ink">{formatInr(m.cash_value_paise)}</span>
                    ),
                  },
                  {
                    key: "lifetime_earned",
                    label: "Lifetime Earned",
                    align: "right",
                    render: (m) => `${formatCount(m.lifetime_earned)} pts`,
                  },
                  {
                    key: "lifetime_redeemed",
                    label: "Redeemed",
                    align: "right",
                    render: (m) => (
                      <span className="text-muted">{formatCount(m.lifetime_redeemed)} pts</span>
                    ),
                  },
                  {
                    key: "actions",
                    label: "Actions",
                    align: "right",
                    render: (m) => (
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            openAdjustModal({
                              id: m.id,
                              name: m.name,
                              phone: m.phone,
                              balance: m.balance,
                            })
                          }
                          className="inline-flex h-7 cursor-pointer items-center rounded-lg border border-line bg-surface px-2.5 text-[11.5px] font-medium text-ink transition hover:bg-surface-muted"
                        >
                          Adjust
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            drillToCustomerLedger({
                              id: m.id,
                              name: m.name,
                              phone: m.phone,
                            })
                          }
                          className="inline-flex h-7 cursor-pointer items-center rounded-lg bg-accent-soft px-2.5 text-[11.5px] font-medium text-accent transition hover:opacity-85"
                        >
                          Ledger
                        </button>
                      </div>
                    ),
                  },
                ]}
                rows={topMembersRows}
                footerRow={
                  topMembersRows.length > 0 ? (
                    <tr>
                      <td colSpan={2} className="px-4 py-3 text-ink">
                        Top {topMembersRows.length} Total
                      </td>
                      <td className="num px-4 py-3 text-right text-ink">
                        {formatCount(topMembersTotals.balance)} pts
                      </td>
                      <td className="num px-4 py-3 text-right text-ink">
                        {formatInr(topMembersTotals.cash_value_paise)}
                      </td>
                      <td className="num px-4 py-3 text-right text-ink">
                        {formatCount(topMembersTotals.lifetime_earned)} pts
                      </td>
                      <td className="num px-4 py-3 text-right text-muted">
                        {formatCount(topMembersTotals.lifetime_redeemed)} pts
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => switchTab("members")}
                          className="cursor-pointer text-[11.5px] font-semibold text-accent hover:underline"
                        >
                          View All →
                        </button>
                      </td>
                    </tr>
                  ) : undefined
                }
              />
            </div>
          )}
        </div>
      ) : null}

      {/* ================================================================== */}
      {/* TAB 2 — MEMBERS & BALANCES (Matches /customers list visuals)       */}
      {/* ================================================================== */}
      {activeTab === "members" ? (
        <div className="space-y-4">
          {membersError ? (
            <ErrorStateBanner
              title="Could not load members directory"
              message={membersError.message}
              code={membersError.code}
              requestId={membersError.requestId}
              onRetry={() => void loadMembers()}
              retrying={membersLoading}
            />
          ) : null}

          {/* Unified Members Card Container (Exact /customers layout & styling) */}
          <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
            {/* Search + Sort (inside card header) */}
            <div
              data-ignore-dirty="true"
              className="flex flex-col gap-3 border-b border-line p-4 lg:flex-row lg:items-center lg:justify-between"
            >
              <div className="relative w-full lg:w-80">
                <Search
                  size={15}
                  className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted"
                />
                <input
                  type="text"
                  value={memberSearch}
                  onChange={(e) => setMemberSearch(e.target.value)}
                  placeholder="Search member name, phone, or email..."
                  className="h-10 w-full rounded-xl border border-line bg-surface pl-9 pr-8 text-[13px] text-ink placeholder:text-faint outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                />
                {memberSearch ? (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setMemberSearch("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer text-faint hover:text-ink"
                  >
                    <X className="size-3.5" />
                  </button>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <select
                  aria-label="Sort members"
                  value={memberSort}
                  onChange={(e) => {
                    setMemberSort(e.target.value as MemberSort);
                    setMembersPage(1);
                  }}
                  className="h-10 cursor-pointer rounded-xl border border-line bg-surface px-3 text-[12.5px] font-medium text-ink outline-none transition focus:border-accent"
                >
                  <option value="points_desc">Highest Balance</option>
                  <option value="lifetime_desc">Lifetime Earned</option>
                  <option value="redeemed_desc">Most Redeemed</option>
                  <option value="recent">Recent Activity</option>
                  <option value="name_asc">Name A–Z</option>
                </select>
              </div>
            </div>

            {/* Members Data Table (Matches /customers table visuals) */}
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-line bg-surface-muted/40 text-[11px] font-semibold uppercase tracking-wider text-muted">
                    <th className="px-5 py-3">Member</th>
                    <th className="px-4 py-3">Loyalty Balance</th>
                    <th className="px-4 py-3">Lifetime Earned</th>
                    <th className="px-4 py-3">Redeemed</th>
                    <th className="px-4 py-3">Last Activity</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line text-[13px]">
                  {membersLoading && !membersData ? (
                    <tr>
                      <td colSpan={6} className="px-5 py-12 text-center text-muted">
                        <RefreshCw className="mx-auto size-5 animate-spin text-muted" />
                        <span className="mt-2 block text-[12.5px]">Loading loyalty members...</span>
                      </td>
                    </tr>
                  ) : (membersData?.items ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-5 py-14 text-center">
                        <div className="mx-auto flex size-11 items-center justify-center rounded-2xl bg-surface-muted text-muted">
                          <Users className="size-5" />
                        </div>
                        <p className="mt-3 text-[14px] font-semibold text-ink">
                          No members match your search
                        </p>
                        <p className="mt-1 text-[12.5px] text-muted">
                          Try clearing your search query or adjusting the sort order.
                        </p>
                      </td>
                    </tr>
                  ) : (
                    (membersData?.items ?? []).map((m) => (
                        <tr
                          key={m.id}
                          className="transition-colors hover:bg-surface-muted/35"
                        >
                          <td className="px-5 py-4">
                            <div className="flex items-center gap-3">
                              <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-accent text-[12.5px] font-semibold text-accent-ink shadow-2xs">
                                {getInitials(m.name)}
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  drillToCustomerLedger({
                                    id: m.id,
                                    name: m.name,
                                    phone: m.phone,
                                  })
                                }
                                className="min-w-0 cursor-pointer text-left group"
                              >
                                <span className="block truncate font-semibold text-[14px] text-ink transition-colors group-hover:text-accent">
                                  {m.name}
                                </span>
                                <span className="mt-0.5 flex items-center gap-1.5 text-[12px] text-muted">
                                  <span>{m.phone || "No phone"}</span>
                                  {m.email ? <span className="truncate">· {m.email}</span> : null}
                                </span>
                              </button>
                            </div>
                          </td>

                          <td className="px-4 py-4">
                            <div className="flex flex-col items-start gap-1">
                              {m.loyalty_points > 0 ? (
                                <span className="inline-flex items-center gap-1 rounded-lg border border-line bg-accent-soft px-2.5 py-0.5 text-[11.5px] font-semibold text-accent tabular-nums">
                                  <Star className="size-3" />
                                  {formatCount(m.loyalty_points)} pts
                                </span>
                              ) : (
                                <span className="text-[12px] text-muted tabular-nums">0 pts</span>
                              )}
                              <span className="text-[11.5px] font-medium text-muted tabular-nums">
                                {formatInr(m.cash_value_paise)}
                              </span>
                            </div>
                          </td>

                          <td className="px-4 py-4">
                            <span className="block font-semibold text-ink tabular-nums">
                              {formatCount(m.lifetime_earned)} pts
                            </span>
                            <span className="text-[11.5px] text-muted tabular-nums">
                              {formatInr(m.lifetime_earned * (liveProgram.redeemPaisePerPoint || 100))} earned
                            </span>
                          </td>

                          <td className="px-4 py-4">
                            <span className="block font-semibold text-ink tabular-nums">
                              {formatCount(m.lifetime_redeemed)} pts
                            </span>
                            <span className="text-[11.5px] text-muted tabular-nums">
                              {formatCount(m.transactions_count)} txns
                            </span>
                          </td>

                          <td className="px-4 py-4">
                            <span className="block font-medium text-ink">
                              {formatRelativeDate(m.last_activity_at)}
                            </span>
                            <span className="text-[11.5px] text-muted">
                              Joined {formatDateShort(m.joined_at)}
                            </span>
                          </td>

                          <td className="px-5 py-4 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  openAdjustModal({
                                    id: m.id,
                                    name: m.name,
                                    phone: m.phone,
                                    balance: m.loyalty_points,
                                  })
                                }
                                className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-[12px] font-medium text-ink transition hover:bg-surface-muted"
                              >
                                Adjust Points
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  drillToCustomerLedger({
                                    id: m.id,
                                    name: m.name,
                                    phone: m.phone,
                                  })
                                }
                                className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg bg-accent-soft px-2.5 text-[12px] font-medium text-accent transition hover:opacity-85"
                              >
                                Ledger
                              </button>
                            </div>
                          </td>
                        </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {membersData?.meta ? (
              <div className="border-t border-line px-5 py-3">
                <PaginationBar
                  page={membersData.meta.page}
                  perPage={membersData.meta.per_page}
                  total={membersData.meta.total}
                  onPageChange={(nextPage) => setMembersPage(nextPage)}
                />
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* ================================================================== */}
      {/* TAB 3 — POINTS LEDGER                                              */}
      {/* ================================================================== */}
      {activeTab === "ledger" ? (
        <div className="space-y-4">
          {ledgerError ? (
            <ErrorStateBanner
              title="Could not load points ledger"
              message={ledgerError.message}
              code={ledgerError.code}
              requestId={ledgerError.requestId}
              onRetry={() => void loadLedger()}
              retrying={ledgerLoading}
            />
          ) : null}

          {/* Ledger Filter Toolbar */}
          <div
            data-ignore-dirty="true"
            className="space-y-3 rounded-2xl border border-line bg-surface p-3.5 shadow-2xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* Direction Chips */}
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: "all" as const, label: "All" },
                    { id: "earn" as const, label: "Earn" },
                    { id: "redeem" as const, label: "Redeem" },
                    { id: "bonus" as const, label: "Bonus" },
                    { id: "adjust" as const, label: "Adjust" },
                    { id: "void" as const, label: "Void" },
                    { id: "refund" as const, label: "Refund" },
                    { id: "expire" as const, label: "Expire" },
                  ] as const
                ).map((chip) => {
                  const active = ledgerDirection === chip.id;
                  return (
                    <button
                      key={chip.id}
                      type="button"
                      onClick={() => {
                        setLedgerDirection(chip.id);
                        setLedgerPage(1);
                      }}
                      className={`rounded-xl px-3 py-1.5 text-[12px] font-semibold transition cursor-pointer ${
                        active
                          ? "bg-accent text-accent-ink shadow-2xs"
                          : "bg-surface-muted/70 text-muted hover:bg-surface-muted hover:text-ink"
                      }`}
                    >
                      {chip.label}
                    </button>
                  );
                })}
              </div>

              <DateRangePicker
                from={ledgerRange.from}
                to={ledgerRange.to}
                onChange={(next) => {
                  setLedgerRange(next);
                  setLedgerPage(1);
                }}
                placeholder="Filter by date range"
                className="w-full sm:w-64"
              />
            </div>

            {/* Active Customer Drilldown Pill */}
            {ledgerCustomer ? (
              <div className="flex flex-wrap items-center gap-2 border-t border-line/70 pt-2.5">
                <span className="text-[11.5px] font-medium text-muted">
                  Active filter:
                </span>
                <span className="inline-flex items-center gap-2 rounded-full border border-accent/30 bg-accent-soft px-3 py-1 text-[12px] font-semibold text-accent">
                  <Users className="size-3.5" />
                  <span>
                    {ledgerCustomer.name}
                    {ledgerCustomer.phone ? ` (${ledgerCustomer.phone})` : ""}
                  </span>
                  <button
                    type="button"
                    aria-label="Clear customer filter"
                    onClick={() => {
                      setLedgerCustomer(null);
                      setLedgerPage(1);
                      if (
                        lockedTab === "ledger" &&
                        (searchParams.get("customer") || searchParams.get("customer_id"))
                      ) {
                        router.replace("/loyalty/ledger");
                      }
                    }}
                    className="rounded-full p-0.5 transition hover:bg-accent/20 cursor-pointer"
                  >
                    <X className="size-3" />
                  </button>
                </span>
              </div>
            ) : null}
          </div>

          {/* Ledger Table Card */}
          <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[12.5px]">
                <thead>
                  <tr className="border-b border-line bg-surface-muted/60 text-[11px] font-semibold uppercase tracking-wider text-faint">
                    <th className="py-3.5 pl-5 pr-4">Timestamp</th>
                    <th className="px-4 py-3.5">Customer</th>
                    <th className="px-4 py-3.5">Type</th>
                    <th className="px-4 py-3.5 text-right">Points Delta</th>
                    <th className="px-4 py-3.5">Channel</th>
                    <th className="px-4 py-3.5">Note / Reason</th>
                    <th className="py-3.5 pl-4 pr-5 text-right">Expires</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/70">
                  {ledgerLoading && !ledgerData ? (
                    Array.from({ length: 7 }).map((_, idx) => (
                      <tr key={idx}>
                        <td colSpan={7} className="px-5 py-3.5">
                          <div className="h-5 w-full animate-pulse rounded-lg bg-surface-muted" />
                        </td>
                      </tr>
                    ))
                  ) : (ledgerData?.items ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-5 py-14 text-center">
                        <History className="mx-auto size-8 text-faint/60" />
                        <p className="mt-2 font-semibold text-ink">
                          No ledger entries found
                        </p>
                        <p className="mt-0.5 text-[12px] text-muted">
                          Every earn, redemption, bonus, expiry, and manual adjustment is recorded here.
                        </p>
                      </td>
                    </tr>
                  ) : (
                    (ledgerData?.items ?? []).map((entry) => {
                      const delta = signedLedgerDelta(entry.direction, entry.points);
                      const dirStyle = getDirectionStyle(entry.direction, delta);
                      const chMeta = getChannelMeta(entry.channel);
                      const ChIcon = chMeta.icon;
                      return (
                        <tr
                          key={entry.id}
                          className="transition hover:bg-surface-muted/40"
                        >
                          <td className="py-3.5 pl-5 pr-4 whitespace-nowrap text-muted tabular-nums">
                            {formatDateTime(entry.created_at)}
                          </td>
                          <td className="px-4 py-3.5">
                            <button
                              type="button"
                              onClick={() => {
                                customerHintCache.set(entry.customer_id, {
                                  name: entry.customer_name,
                                  phone: entry.customer_phone,
                                });
                                setLedgerCustomer({
                                  id: entry.customer_id,
                                  name: entry.customer_name,
                                  phone: entry.customer_phone,
                                });
                                setLedgerPage(1);
                                if (lockedTab === "ledger") {
                                  router.replace(
                                    `/loyalty/ledger?customer=${encodeURIComponent(entry.customer_id)}`,
                                  );
                                }
                              }}
                              className="text-left group cursor-pointer"
                            >
                              <p className="font-semibold text-ink group-hover:text-accent transition-colors">
                                {entry.customer_name}
                              </p>
                              {entry.customer_phone ? (
                                <p className="font-mono text-[11px] text-muted">
                                  {entry.customer_phone}
                                </p>
                              ) : null}
                            </button>
                          </td>
                          <td className="px-4 py-3.5">
                            <span
                              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${dirStyle.badgeClass}`}
                            >
                              <span
                                className={`size-1.5 rounded-full ${dirStyle.dotClass}`}
                              />
                              {dirStyle.label}
                            </span>
                          </td>
                          <td className="px-4 py-3.5 text-right whitespace-nowrap">
                            <span
                              className={`inline-flex items-center rounded-lg px-2 py-0.5 text-[13px] font-semibold tabular-nums ${
                                delta >= 0
                                  ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                                  : "bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300"
                              }`}
                            >
                              {delta >= 0 ? "+" : ""}
                              {formatCount(delta)} pts
                            </span>
                          </td>
                          <td className="px-4 py-3.5">
                            <span
                              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${chMeta.className}`}
                            >
                              <ChIcon className="size-3" />
                              {chMeta.label}
                            </span>
                          </td>
                          <td className="px-4 py-3.5 max-w-xs">
                            <p className="truncate text-ink">
                              {entry.note || "Standard loyalty transaction"}
                            </p>
                            {entry.sale_id ? (
                              <p className="font-mono text-[10.5px] text-faint">
                                Sale #{entry.sale_id.slice(0, 8)}
                              </p>
                            ) : null}
                          </td>
                          <td className="py-3.5 pl-4 pr-5 text-right whitespace-nowrap text-muted tabular-nums">
                            {entry.expires_at ? formatDateShort(entry.expires_at) : "—"}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {ledgerData?.meta ? (
              <div className="px-5 pb-4">
                <PaginationBar
                  page={ledgerData.meta.page}
                  perPage={ledgerData.meta.per_page}
                  total={ledgerData.meta.total}
                  onPageChange={(nextPage) => setLedgerPage(nextPage)}
                />
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* ================================================================== */}
      {/* TAB 4 — PROGRAM RULES (DEDICATED REWARDS STUDIO)                   */}
      {/* ================================================================== */}
      {activeTab === "rules" ? (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
          {/* Left / Main Configuration Column */}
          <div className="xl:col-span-8 space-y-5">
            {/* Card 1: Program Status & Channels */}
            <SectionCard
              icon={<Award className="size-4" />}
              iconClass="border-accent/25 bg-accent-soft text-accent"
              title="Program Status & Channels"
              description="Control global loyalty availability, customer-facing branding, and enabled sales channels."
              headerRight={
                <div className="flex items-center gap-2.5">
                  <StatusBadge
                    status={draftProgram.enabled ? "active" : "inactive"}
                    label={draftProgram.enabled ? "Active" : "Paused"}
                  />
                  <ToggleSwitch
                    checked={draftProgram.enabled}
                    onChange={(v) => updateProgramField("enabled", v)}
                    ariaLabel="Enable loyalty program"
                  />
                </div>
              }
            >
              <div className="space-y-4">
                <div>
                  <label
                    htmlFor="loyalty-program-name"
                    className="block text-[12px] font-semibold text-ink"
                  >
                    Program Display Name
                  </label>
                  <p className="mt-0.5 text-[11.5px] text-muted">
                    Shown on receipts, POS customer banners, and the Online Store rewards drawer.
                  </p>
                  <input
                    id="loyalty-program-name"
                    type="text"
                    maxLength={80}
                    value={draftProgram.programName}
                    onChange={(e) => updateProgramField("programName", e.target.value)}
                    placeholder="e.g. Store Rewards, VIP Club"
                    className="mt-2 h-10 w-full max-w-md rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {/* POS Channel Card */}
                  <div
                    className={`flex items-center justify-between gap-3 rounded-xl border p-4 transition ${
                      draftProgram.posEnabled
                        ? "border-accent/35 bg-accent-soft/35"
                        : "border-line bg-surface-muted/40"
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-accent/25 bg-surface text-accent">
                        <Store className="size-4" />
                      </span>
                      <div>
                        <p className="text-[13px] font-semibold text-ink">
                          POS Counter
                        </p>
                        <p className="text-[11.5px] text-muted">
                          Earn &amp; redeem at in-store billing counters
                        </p>
                      </div>
                    </div>
                    <ToggleSwitch
                      checked={draftProgram.posEnabled}
                      onChange={(v) => updateProgramField("posEnabled", v)}
                      ariaLabel="Enable loyalty on POS Counter"
                    />
                  </div>

                  {/* Online Store Channel Card */}
                  <div
                    className={`flex items-center justify-between gap-3 rounded-xl border p-4 transition ${
                      draftProgram.onlineEnabled
                        ? "border-sky-300/80 bg-sky-50/50 dark:border-sky-800/70 dark:bg-sky-950/35"
                        : "border-line bg-surface-muted/40"
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-sky-200 bg-surface text-sky-600 dark:border-sky-800/70 dark:text-sky-300">
                        <Globe className="size-4" />
                      </span>
                      <div>
                        <p className="text-[13px] font-semibold text-ink">
                          Online Storefront
                        </p>
                        <p className="text-[11.5px] text-muted">
                          Earn &amp; redeem during web checkout
                        </p>
                      </div>
                    </div>
                    <ToggleSwitch
                      checked={draftProgram.onlineEnabled}
                      onChange={(v) => updateProgramField("onlineEnabled", v)}
                      ariaLabel="Enable loyalty on Online Storefront"
                      activeTrackClass="bg-sky-600 dark:bg-sky-500"
                      focusRingClass="focus-visible:ring-sky-500/40"
                    />
                  </div>
                </div>
              </div>
            </SectionCard>

            {/* Card 2: Earning Rules & Automated Bonuses */}
            <SectionCard
              icon={<Coins className="size-4" />}
              iconClass="border-emerald-200 bg-emerald-50 text-emerald-600 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300"
              title="Earning Rules & Automated Bonuses"
              description="Define how quickly customers accumulate points and reward new shoppers automatically."
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="rule-earn-rupees"
                    className="inline-flex items-center text-[12px] font-semibold text-ink"
                  >
                    Spend (₹) to Earn 1 Point
                    <InfoTooltip
                      title="Base Earning Rate"
                      content="For example, setting ₹100 means a ₹1,500 bill earns 15 points."
                    />
                  </label>
                  <div className="relative mt-1.5">
                    <span className="pointer-events-none absolute left-3.5 top-2.5 text-[13px] font-semibold text-muted">
                      ₹
                    </span>
                    <input
                      id="rule-earn-rupees"
                      type="number"
                      min={1}
                      max={100000}
                      value={draftProgram.earnRupeesPerPoint}
                      onChange={(e) =>
                        updateProgramField(
                          "earnRupeesPerPoint",
                          Math.max(1, Math.floor(Number(e.target.value) || 1)),
                        )
                      }
                      className="h-10 w-full rounded-xl border border-line bg-surface pl-8 pr-16 text-[13.5px] font-semibold text-ink tabular-nums focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
                    />
                    <span className="pointer-events-none absolute right-3 top-2.5 text-[11.5px] text-muted">
                      / 1 pt
                    </span>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="rule-min-order"
                    className="inline-flex items-center text-[12px] font-semibold text-ink"
                  >
                    Minimum Order to Earn (₹)
                    <InfoTooltip
                      title="Minimum Qualifying Bill"
                      content="Orders below this amount earn 0 points. Set 0 to award points on every qualifying purchase."
                    />
                  </label>
                  <div className="relative mt-1.5">
                    <span className="pointer-events-none absolute left-3.5 top-2.5 text-[13px] font-semibold text-muted">
                      ₹
                    </span>
                    <input
                      id="rule-min-order"
                      type="number"
                      min={0}
                      max={1000000}
                      value={draftProgram.minOrderToEarnRupees}
                      onChange={(e) =>
                        updateProgramField(
                          "minOrderToEarnRupees",
                          Math.max(0, Math.floor(Number(e.target.value) || 0)),
                        )
                      }
                      className="h-10 w-full rounded-xl border border-line bg-surface pl-8 pr-3 text-[13.5px] font-semibold text-ink tabular-nums focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="rule-welcome-bonus"
                    className="inline-flex items-center text-[12px] font-semibold text-ink"
                  >
                    Welcome Signup Bonus (pts)
                    <InfoTooltip
                      title="Welcome Bonus"
                      content="Credited automatically once when a new customer profile is created."
                    />
                  </label>
                  <div className="relative mt-1.5">
                    <input
                      id="rule-welcome-bonus"
                      type="number"
                      min={0}
                      max={50000}
                      value={draftProgram.welcomeBonusPoints}
                      onChange={(e) =>
                        updateProgramField(
                          "welcomeBonusPoints",
                          Math.max(0, Math.floor(Number(e.target.value) || 0)),
                        )
                      }
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 pr-12 text-[13.5px] font-semibold text-ink tabular-nums focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
                    />
                    <span className="pointer-events-none absolute right-3 top-2.5 text-[11.5px] text-muted">
                      pts
                    </span>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="rule-first-order-bonus"
                    className="inline-flex items-center text-[12px] font-semibold text-ink"
                  >
                    First Order Bonus (pts)
                    <InfoTooltip
                      title="First Purchase Bonus"
                      content="Credited automatically on a customer's very first completed sale across POS or Online Store."
                    />
                  </label>
                  <div className="relative mt-1.5">
                    <input
                      id="rule-first-order-bonus"
                      type="number"
                      min={0}
                      max={50000}
                      value={draftProgram.firstOrderBonusPoints}
                      onChange={(e) =>
                        updateProgramField(
                          "firstOrderBonusPoints",
                          Math.max(0, Math.floor(Number(e.target.value) || 0)),
                        )
                      }
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 pr-12 text-[13.5px] font-semibold text-ink tabular-nums focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
                    />
                    <span className="pointer-events-none absolute right-3 top-2.5 text-[11.5px] text-muted">
                      pts
                    </span>
                  </div>
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between gap-4 rounded-xl border border-line bg-surface-muted/45 px-4 py-3">
                <div>
                  <p className="text-[13px] font-semibold text-ink">
                    Exclude discounted items from earning points
                  </p>
                  <p className="text-[11.5px] text-muted">
                    Prevent double-dipping by excluding items sold below MRP or with coupon/line discounts.
                  </p>
                </div>
                <ToggleSwitch
                  checked={draftProgram.excludeDiscountedItems}
                  onChange={(v) => updateProgramField("excludeDiscountedItems", v)}
                  ariaLabel="Exclude discounted items from earning points"
                />
              </div>
            </SectionCard>

            {/* Card 3: Redemption & Expiry Guardrails */}
            <SectionCard
              icon={<ShieldCheck className="size-4" />}
              iconClass="border-amber-200 bg-amber-50 text-amber-600 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300"
              title="Redemption & Expiry Guardrails"
              description="Protect margins with point-to-rupee conversion rates, redemption caps, and expiry windows."
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {/* Redeem Value per Point (in Paise with live ₹ readout & quick presets) */}
                <div className="sm:col-span-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="rule-redeem-paise"
                      className="inline-flex items-center text-[12px] font-semibold text-ink"
                    >
                      Redemption Value per Point (Paise)
                      <InfoTooltip
                        title="Point Cash Value"
                        content="Stored in paise for exact precision (100 paise = ₹1.00, 50 paise = ₹0.50, 25 paise = ₹0.25)."
                      />
                    </label>
                    <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11.5px] font-semibold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300 tabular-nums">
                      1 pt = {formatInr(draftProgram.redeemPaisePerPoint)}
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2.5">
                    <div className="relative w-44">
                      <input
                        id="rule-redeem-paise"
                        type="number"
                        min={1}
                        max={100000}
                        value={draftProgram.redeemPaisePerPoint}
                        onChange={(e) =>
                          updateProgramField(
                            "redeemPaisePerPoint",
                            Math.max(1, Math.floor(Number(e.target.value) || 1)),
                          )
                        }
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 pr-14 text-[13.5px] font-semibold text-ink tabular-nums focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
                      />
                      <span className="pointer-events-none absolute right-3 top-2.5 text-[11.5px] text-muted">
                        paise
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {[
                        { p: 25, lbl: "₹0.25 (25p)" },
                        { p: 50, lbl: "₹0.50 (50p)" },
                        { p: 100, lbl: "₹1.00 (100p)" },
                        { p: 200, lbl: "₹2.00 (200p)" },
                      ].map((opt) => (
                        <button
                          key={opt.p}
                          type="button"
                          onClick={() => updateProgramField("redeemPaisePerPoint", opt.p)}
                          className={`rounded-lg border px-2.5 py-1.5 text-[11.5px] font-semibold transition cursor-pointer tabular-nums ${
                            draftProgram.redeemPaisePerPoint === opt.p
                              ? "border-accent bg-accent-soft text-accent"
                              : "border-line bg-surface-muted/50 text-muted hover:text-ink"
                          }`}
                        >
                          {opt.lbl}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="rule-min-redeem"
                    className="inline-flex items-center text-[12px] font-semibold text-ink"
                  >
                    Minimum Points to Redeem
                    <InfoTooltip
                      title="Minimum Redemption Threshold"
                      content="Shoppers must redeem at least this many points in a single checkout."
                    />
                  </label>
                  <div className="relative mt-1.5">
                    <input
                      id="rule-min-redeem"
                      type="number"
                      min={1}
                      max={100000}
                      value={draftProgram.minRedeemPoints}
                      onChange={(e) =>
                        updateProgramField(
                          "minRedeemPoints",
                          Math.max(1, Math.floor(Number(e.target.value) || 1)),
                        )
                      }
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 pr-12 text-[13.5px] font-semibold text-ink tabular-nums focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
                    />
                    <span className="pointer-events-none absolute right-3 top-2.5 text-[11.5px] text-muted">
                      pts
                    </span>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="rule-max-pct"
                    className="inline-flex items-center text-[12px] font-semibold text-ink"
                  >
                    Max Bill % Payable with Points
                    <InfoTooltip
                      title="Percentage Cap"
                      content="Limits what share of a bill can be paid using loyalty points (1% to 100%)."
                    />
                  </label>
                  <div className="relative mt-1.5">
                    <input
                      id="rule-max-pct"
                      type="number"
                      min={1}
                      max={100}
                      value={draftProgram.maxRedeemPercent}
                      onChange={(e) =>
                        updateProgramField(
                          "maxRedeemPercent",
                          Math.min(100, Math.max(1, Math.floor(Number(e.target.value) || 1))),
                        )
                      }
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 pr-10 text-[13.5px] font-semibold text-ink tabular-nums focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
                    />
                    <Percent className="pointer-events-none absolute right-3 top-3 size-3.5 text-muted" />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="rule-max-rupees"
                    className="inline-flex items-center text-[12px] font-semibold text-ink"
                  >
                    Max Discount Cap per Order (₹)
                    <InfoTooltip
                      title="Rupee Cap per Order"
                      content="Hard ceiling on point discount per bill. Enter 0 for no rupee ceiling (only % cap applies)."
                    />
                  </label>
                  <div className="relative mt-1.5">
                    <span className="pointer-events-none absolute left-3.5 top-2.5 text-[13px] font-semibold text-muted">
                      ₹
                    </span>
                    <input
                      id="rule-max-rupees"
                      type="number"
                      min={0}
                      max={1000000}
                      value={draftProgram.maxRedeemRupeesCap}
                      onChange={(e) =>
                        updateProgramField(
                          "maxRedeemRupeesCap",
                          Math.max(0, Math.floor(Number(e.target.value) || 0)),
                        )
                      }
                      className="h-10 w-full rounded-xl border border-line bg-surface pl-8 pr-24 text-[13.5px] font-semibold text-ink tabular-nums focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
                    />
                    <span className="pointer-events-none absolute right-3 top-2.5 text-[11px] text-muted">
                      {draftProgram.maxRedeemRupeesCap === 0 ? "Unlimited" : "per order"}
                    </span>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="rule-expiry-months"
                    className="inline-flex items-center text-[12px] font-semibold text-ink"
                  >
                    Points Expiry Window (Months)
                    <InfoTooltip
                      title="Automatic Point Expiry"
                      content="Points older than this duration expire automatically via daily scheduled cleanup. Set 0 so points never expire."
                    />
                  </label>
                  <div className="mt-1.5 flex items-center gap-2">
                    <input
                      id="rule-expiry-months"
                      type="number"
                      min={0}
                      max={120}
                      value={draftProgram.expiryMonths}
                      onChange={(e) =>
                        updateProgramField(
                          "expiryMonths",
                          Math.min(120, Math.max(0, Math.floor(Number(e.target.value) || 0))),
                        )
                      }
                      className="h-10 w-24 rounded-xl border border-line bg-surface px-3 text-[13.5px] font-semibold text-ink tabular-nums focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
                    />
                    <div className="flex flex-wrap items-center gap-1">
                      {[
                        { m: 0, lbl: "Never" },
                        { m: 6, lbl: "6m" },
                        { m: 12, lbl: "12m" },
                        { m: 24, lbl: "24m" },
                      ].map((opt) => (
                        <button
                          key={opt.m}
                          type="button"
                          onClick={() => updateProgramField("expiryMonths", opt.m)}
                          className={`rounded-lg border px-2 py-1.5 text-[11px] font-semibold transition cursor-pointer ${
                            draftProgram.expiryMonths === opt.m
                              ? "border-accent bg-accent-soft text-accent"
                              : "border-line bg-surface-muted/50 text-muted hover:text-ink"
                          }`}
                        >
                          {opt.lbl}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </SectionCard>
          </div>

          {/* Right Sticky Column: Interactive Live Rewards Simulator + Save Bar */}
          <div className="xl:col-span-4 xl:sticky xl:top-6 space-y-5">
            {/* Interactive Live Rewards Simulator */}
            <div
              data-ignore-dirty="true"
              className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs"
            >
              <div className="h-1.5 w-full bg-gradient-to-r from-accent via-violet-500 to-amber-500" />
              <div className="p-5 space-y-4">
                <div className="flex items-start gap-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-accent/25 bg-accent-soft text-accent">
                    <Calculator className="size-4" />
                  </span>
                  <div>
                    <h3 className="text-[14.5px] font-semibold text-ink">
                      Live Rewards Simulator
                    </h3>
                    <p className="mt-0.5 text-[12px] text-muted">
                      Preview exact customer earnings &amp; cashback before saving rules.
                    </p>
                  </div>
                </div>

                {/* Sample Bill Amount */}
                <div className="space-y-2">
                  <label
                    htmlFor="sim-bill-amount"
                    className="block text-[12px] font-semibold text-ink"
                  >
                    Sample Bill Amount (₹)
                  </label>
                  <div className="relative">
                    <span className="pointer-events-none absolute left-3.5 top-2.5 text-[14px] font-semibold text-muted">
                      ₹
                    </span>
                    <input
                      id="sim-bill-amount"
                      type="number"
                      min={0}
                      step={50}
                      value={simBillStr}
                      onChange={(e) => setSimBillStr(e.target.value)}
                      className="h-10 w-full rounded-xl border border-line bg-surface pl-8 pr-3.5 text-[14px] font-semibold text-ink tabular-nums focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {[500, 1500, 3000, 5000].map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => setSimBillStr(String(amt))}
                        className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer tabular-nums ${
                          Number(simBillStr) === amt
                            ? "border-accent bg-accent-soft text-accent"
                            : "border-line bg-surface-muted/60 text-muted hover:text-ink"
                        }`}
                      >
                        ₹{formatCount(amt)}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Simulated Output Metrics */}
                <div className="space-y-2.5 rounded-2xl border border-line bg-surface-muted/50 p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] text-muted">Points Earned</span>
                    <span className="text-[16px] font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                      {simulator.meetsMinOrder
                        ? `+${formatCount(simulator.earnedPoints)} pts`
                        : "0 pts"}
                    </span>
                  </div>
                  {!simulator.meetsMinOrder ? (
                    <p className="text-[11px] text-amber-700 dark:text-amber-300">
                      Bill is below the ₹{formatCount(simulator.minOrder)} minimum order threshold.
                    </p>
                  ) : null}

                  <div className="flex items-center justify-between border-t border-line/60 pt-2.5">
                    <span className="text-[12px] text-muted">Earned Rupee Value</span>
                    <span className="text-[14px] font-semibold text-ink tabular-nums">
                      {formatInr(simulator.earnedValuePaise)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between border-t border-line/60 pt-2.5">
                    <span className="text-[12px] text-muted">Effective Cashback</span>
                    <span className="inline-flex items-center rounded-full border border-accent/25 bg-accent-soft px-2.5 py-0.5 text-[12px] font-semibold text-accent tabular-nums">
                      {simulator.effectiveCashbackPct.toFixed(2)}%
                    </span>
                  </div>

                  <div className="flex items-center justify-between border-t border-line/60 pt-2.5">
                    <span className="text-[12px] text-muted">
                      Max Redeemable on Bill
                    </span>
                    <div className="text-right tabular-nums">
                      <p className="text-[13.5px] font-semibold text-rose-600 dark:text-rose-400">
                        {formatInrSmart(simulator.maxRedeemableDiscountPaise)}
                      </p>
                      <p className="text-[10.5px] text-muted">
                        up to {formatCount(simulator.maxRedeemablePoints)} pts
                      </p>
                    </div>
                  </div>
                </div>

                {draftProgram.welcomeBonusPoints > 0 ||
                draftProgram.firstOrderBonusPoints > 0 ? (
                  <div className="flex items-start gap-2 rounded-xl border border-violet-200 bg-violet-50/70 px-3 py-2.5 text-[11.5px] text-violet-800 dark:border-violet-800/60 dark:bg-violet-950/40 dark:text-violet-200">
                    <Gift className="mt-0.5 size-3.5 shrink-0" />
                    <span>
                      New customers also receive{" "}
                      <strong className="tabular-nums">
                        +
                        {formatCount(
                          draftProgram.welcomeBonusPoints +
                            draftProgram.firstOrderBonusPoints,
                        )}{" "}
                        pts
                      </strong>{" "}
                      ({formatInrSmart(
                        (draftProgram.welcomeBonusPoints +
                          draftProgram.firstOrderBonusPoints) *
                          draftProgram.redeemPaisePerPoint,
                      )}
                      ) across signup &amp; 1st order.
                    </span>
                  </div>
                ) : null}
              </div>
            </div>

            {/* Sticky Save Rules Card */}
            <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[12.5px] font-semibold text-ink">
                  Configuration Status
                </span>
                {rulesDirty ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300">
                    <span className="size-1.5 rounded-full bg-amber-500" />
                    Unsaved Changes
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300">
                    <Check className="size-3" />
                    Synced Live
                  </span>
                )}
              </div>

              <div className="flex flex-col gap-2">
                <Button
                  variant="primary"
                  size="lg"
                  className="w-full"
                  disabled={savingProgram || !rulesDirty}
                  onClick={() => void handleSaveProgram()}
                >
                  {savingProgram ? (
                    <>
                      <RefreshCw className="size-4 animate-spin" />
                      <span>Saving Rules...</span>
                    </>
                  ) : (
                    <>
                      <Save className="size-4" />
                      <span>Save Program Rules</span>
                    </>
                  )}
                </Button>

                {rulesDirty ? (
                  <Button
                    variant="secondary"
                    size="md"
                    className="w-full"
                    disabled={savingProgram}
                    onClick={() => {
                      setDraftProgram(cloneProgram(savedProgram));
                      markClean();
                      notify.info("Reverted unsaved loyalty rule changes.");
                    }}
                  >
                    <RotateCcw className="size-3.5" />
                    <span>Discard Changes</span>
                  </Button>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* Adjust Points Slide-Over Modal */}
      <AdjustPointsDrawer
        open={adjustOpen}
        initialTarget={adjustTarget}
        redeemPaisePerPoint={liveProgram.redeemPaisePerPoint || 100}
        onClose={() => setAdjustOpen(false)}
        onSuccess={() => {
          void refreshAll();
        }}
      />
    </div>
  );
}

export function LoyaltyWorkspace({ lockedTab }: { lockedTab?: WorkspaceTab }) {
  return (
    <Suspense
      fallback={
        <div className="space-y-4 p-2">
          <div className="h-20 w-full animate-pulse rounded-2xl bg-surface-muted" />
          <div className="h-12 w-96 animate-pulse rounded-2xl bg-surface-muted" />
          <div className="h-64 w-full animate-pulse rounded-2xl bg-surface-muted" />
        </div>
      }
    >
      <LoyaltyWorkspaceInner lockedTab={lockedTab} />
    </Suspense>
  );
}

export default function LoyaltyOverviewPage() {
  return <LoyaltyWorkspace lockedTab="reports" />;
}
