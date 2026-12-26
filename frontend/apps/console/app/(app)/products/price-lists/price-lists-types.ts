"use client";

export type PriceListChannel = "all" | "pos" | "online" | "wholesale" | "b2b";

export type ScheduleStatus = "active" | "scheduled" | "expired" | "paused";

export type PriceListRow = {
  id: string;
  name: string;
  channel: PriceListChannel | string;
  priority: number;
  is_default: boolean;
  is_active: boolean;
  description?: string | null;
  items_count?: number;
  store_items_count?: number;
  all_stores_items_count?: number;
  customers_count?: number;
  starts_at?: string | null;
  ends_at?: string | null;
  schedule_status?: ScheduleStatus | string | null;
};

export type PriceListItemRow = {
  id: string;
  store_item_id: string;
  store_id: string;
  store_name?: string | null;
  sku: string;
  item_name: string;
  category_name?: string | null;
  brand_name?: string | null;
  unit_short?: string | null;
  min_qty: number;
  mrp_paise: number;
  selling_price_paise: number;
  base_selling_price_paise?: number | null;
  base_mrp_paise?: number | null;
  cost_paise?: number | null;
  delta_pct?: number | null;
  margin_pct?: number | null;
  below_cost?: boolean;
  starts_at?: string | null;
  ends_at?: string | null;
};

export type StoreItemOpt = {
  id: string;
  sku: string;
  name: string;
  selling_price_paise: number | null;
  mrp_paise?: number | null;
  cost_paise?: number | null;
  category?: string | null;
  category_id?: string | null;
  brand?: string | null;
  brand_id?: string | null;
  unit_short?: string | null;
  barcode?: string | null;
  plu_code?: string | null;
  details?: { barcode?: string | null } | null;
};

export type CustomerOpt = {
  id: string;
  name: string;
  phone_e164: string;
  email?: string | null;
  gstin?: string | null;
  price_list_id?: string | null;
};

export type StoreOpt = {
  id: string;
  name: string;
};

export type CategoryOpt = {
  id: string;
  name: string;
  parent_id?: string | null;
  products_count?: number;
};

export type BrandOpt = {
  id: string;
  name: string;
  products_count?: number;
};

export type DraftEditRow = {
  min_qty: string;
  selling: string;
  mrp: string;
};

export type BulkGenerateScope = "all" | "category" | "brand";

export type BulkGenerateRuleType =
  | "discount_pct"
  | "markup_pct"
  | "cost_markup_pct"
  | "clone_base";

export type BulkGenerateRounding = "exact" | "nearest_1" | "nearest_50p" | "ending_99";

export type BulkGenerateSampleRow = {
  store_item_id: string;
  sku: string;
  item_name: string;
  base_selling_paise: number;
  cost_paise: number;
  generated_selling_paise: number;
  generated_mrp_paise: number;
  delta_pct: number | null;
  margin_pct: number | null;
  below_cost: boolean;
};

export type BulkGeneratePreviewResult = {
  total_matched: number;
  skipped_count: number;
  below_cost_count: number;
  sample: BulkGenerateSampleRow[];
};

export type BulkGenerateApplyResult = {
  applied: number;
  skipped_count: number;
  below_cost_count: number;
};

export type SimulateResult = {
  resolved_price_list_id: string | null;
  resolved_price_list_name: string | null;
  resolved_price_list_channel: string | null;
  matched_on: string;
  selling_price_paise: number;
  mrp_paise: number;
  min_qty: number;
  line_total_paise: number;
  base_selling_price_paise: number;
  base_mrp_paise: number;
  cost_paise: number;
  savings_paise: number;
  delta_pct: number | null;
  margin_pct: number | null;
  below_cost: boolean;
};

export const PRECEDENCE_DISMISS_KEY = "selfx_price_lists_precedence_dismissed_v1";

export const CHANNEL_OPTIONS: Array<{
  value: PriceListChannel;
  label: string;
  shortLabel: string;
  hint: string;
  badgeClass: string;
}> = [
  {
    value: "online",
    label: "Online Store",
    shortLabel: "Online",
    hint: "Web & mobile storefront catalog rates",
    badgeClass:
      "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300",
  },
  {
    value: "pos",
    label: "Counter POS",
    shortLabel: "POS",
    hint: "Walk-in retail counter billing rates",
    badgeClass:
      "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-800/70 dark:bg-violet-950/50 dark:text-violet-300",
  },
  {
    value: "wholesale",
    label: "Wholesale / Bulk",
    shortLabel: "Wholesale",
    hint: "Case, carton & volume quantity tiers",
    badgeClass:
      "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300",
  },
  {
    value: "b2b",
    label: "B2B / Custom Rate Card",
    shortLabel: "B2B",
    hint: "Negotiated corporate, HoReCa & distributor rates",
    badgeClass:
      "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300",
  },
  {
    value: "all",
    label: "All Channels",
    shortLabel: "All Channels",
    hint: "Applies across Counter POS & Online Store",
    badgeClass:
      "border-line bg-surface-muted text-ink-2",
  },
];

export type QuickPreset = {
  id: string;
  title: string;
  subtitle: string;
  name: string;
  channel: PriceListChannel;
  priority: number;
  description: string;
};

export const QUICK_PRESETS: QuickPreset[] = [
  {
    id: "online",
    title: "Online Store Pricing",
    subtitle: "Web & mobile storefront prices",
    name: "Online Store Pricing",
    channel: "online",
    priority: 5,
    description: "Dedicated catalog prices for web and mobile storefront orders.",
  },
  {
    id: "wholesale",
    title: "Wholesale / Bulk Tiers",
    subtitle: "Case, carton & volume breaks",
    name: "Wholesale & Bulk Tiers",
    channel: "wholesale",
    priority: 5,
    description: "Quantity-based case and carton breaks for bulk buyers.",
  },
  {
    id: "b2b",
    title: "B2B / Hotel Rate Card",
    subtitle: "Dedicated contract rates",
    name: "B2B / Hotel Rate Card",
    channel: "b2b",
    priority: 1,
    description: "Negotiated contract rates applied automatically to assigned B2B accounts.",
  },
  {
    id: "pos",
    title: "Counter POS Special",
    subtitle: "In-store walk-in rates",
    name: "Counter POS Special",
    channel: "pos",
    priority: 5,
    description: "Special walk-in rates for counter POS billing.",
  },
];

export const PRIORITY_PRESETS: Array<{ value: number; label: string; hint: string }> = [
  { value: 1, label: "Top Priority (1)", hint: "Evaluated first" },
  { value: 5, label: "High (5)", hint: "Above standard" },
  { value: 10, label: "Standard (10)", hint: "Default order" },
];

export const SAMPLE_RATE_CSV = [
  "sku,min_qty,selling_price_rupees,mrp_rupees",
  "AMUL-MLK-1L,1,72.00,74.00",
  "AMUL-MLK-1L,12,68.50,74.00",
  "TATA-SLT-1KG,25,24.00,28.00",
].join("\n");

export function readXsrf(): string {
  if (typeof document === "undefined") return "";
  const match = document.cookie
    .split("; ")
    .find((row) => row.startsWith("XSRF-TOKEN="));
  return match ? decodeURIComponent(match.slice("XSRF-TOKEN=".length)) : "";
}

export function getChannelMeta(ch: string) {
  return (
    CHANNEL_OPTIONS.find((c) => c.value === ch) ?? {
      value: "all" as PriceListChannel,
      label: ch ? ch.toUpperCase() : "All Channels",
      shortLabel: ch ? ch.toUpperCase() : "All",
      hint: "",
      badgeClass: "border-line bg-surface-muted text-ink-2",
    }
  );
}

export function resolveScheduleStatus(pl: PriceListRow): ScheduleStatus {
  const raw = String(pl.schedule_status ?? "").toLowerCase();
  if (raw === "active" || raw === "scheduled" || raw === "expired" || raw === "paused") {
    return raw;
  }
  if (pl.is_active === false) return "paused";
  const now = Date.now();
  if (pl.starts_at) {
    const startMs = Date.parse(pl.starts_at);
    if (Number.isFinite(startMs) && startMs > now) return "scheduled";
  }
  if (pl.ends_at) {
    const endMs = Date.parse(pl.ends_at);
    if (Number.isFinite(endMs) && endMs < now) return "expired";
  }
  return "active";
}

export function getScheduleBadgeStyle(status: ScheduleStatus): {
  label: string;
  pillClass: string;
  dotClass: string;
} {
  switch (status) {
    case "scheduled":
      return {
        label: "Scheduled",
        pillClass:
          "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/60 dark:text-sky-300",
        dotClass: "bg-sky-500",
      };
    case "expired":
      return {
        label: "Expired",
        pillClass:
          "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-300",
        dotClass: "bg-rose-500",
      };
    case "paused":
      return {
        label: "Paused",
        pillClass: "border-line bg-surface-muted text-ink-2",
        dotClass: "bg-ink-3",
      };
    default:
      return {
        label: "Active",
        pillClass:
          "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300",
        dotClass: "bg-emerald-500",
      };
  }
}

export function priorityLabel(priority: number): string {
  if (priority <= 1) return "Top Priority";
  if (priority <= 5) return "High Priority";
  return "Standard Priority";
}

export function computePriceMetrics(
  sellingPaise: number,
  baseSellingPaise?: number | null,
  costPaise?: number | null,
): {
  deltaPct: number | null;
  marginPct: number | null;
  belowCost: boolean;
} {
  const base = Number(baseSellingPaise ?? 0);
  const cost = Number(costPaise ?? 0);
  const deltaPct =
    base > 0 && Number.isFinite(sellingPaise)
      ? Math.round(((sellingPaise - base) / base) * 1000) / 10
      : null;
  const marginPct =
    cost > 0 && sellingPaise > 0
      ? Math.round(((sellingPaise - cost) / sellingPaise) * 1000) / 10
      : null;
  const belowCost = cost > 0 && sellingPaise > 0 && sellingPaise < cost;
  return { deltaPct, marginPct, belowCost };
}

export function formatSignedPct(pct: number | null | undefined): string {
  if (pct == null || !Number.isFinite(pct)) return "—";
  if (Math.abs(pct) < 0.05) return "0%";
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct.toFixed(1)}%`;
}

export function isoToPickerValue(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function pickerValueToIso(val: string): string | null {
  const trimmed = val.trim();
  if (!trimmed) return null;
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return trimmed;
  return d.toISOString();
}

export function formatDateTimeShort(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

export function getDisplayTierCount(pl: PriceListRow, activeStoreId: string): number {
  if (activeStoreId === "all") {
    return pl.all_stores_items_count ?? pl.items_count ?? 0;
  }
  return pl.store_items_count ?? pl.items_count ?? 0;
}
