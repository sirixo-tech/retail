"use client";

import {
  confirmAction,
  ErrorStateBanner,
  notify,
  PageHeader,
  StatusBadge,
  StatusStrip,
} from "@selfx/ui";
import {
  BadgePercent,
  Clock,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Tag,
  ToggleLeft,
  ToggleRight,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  apiJson,
  buildCategoryOptions,
  formatChannelLabel,
  formatIsoDatePretty,
  formatRupeesNumber,
  mapRawItemToOption,
  PROMO_TYPE_META,
  resolveEffectivePromoStatus,
  resolveLocationSummary,
  resolveScopeTargetsSummary,
  summarizePromoRule,
  type EffectivePromoStatus,
  type PromoChannel,
  type PromoStatus,
  type PromotionRecord,
  type PromoType,
  type RawBrand,
  type RawCategory,
  type RawStoreItem,
  type StoreLocation,
  type TargetOption,
} from "./promo-shared";

export default function OnlineStorePromotionsPage() {
  const [promotions, setPromotions] = useState<PromotionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<"all" | PromoType>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | EffectivePromoStatus>("all");

  // Catalog & location lookups for human-readable table summaries
  const [categories, setCategories] = useState<TargetOption[]>([]);
  const [brands, setBrands] = useState<TargetOption[]>([]);
  const [products, setProducts] = useState<TargetOption[]>([]);
  const [locations, setLocations] = useState<StoreLocation[]>([]);

  const fetchPromotions = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const rows = await apiJson<PromotionRecord[]>("/api/v1/promotions");
      setPromotions(Array.isArray(rows) ? rows : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load promotions.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    void fetchPromotions();
    void Promise.all([
      apiJson<RawCategory[]>("/api/v1/catalog/own/categories").catch(() => []),
      apiJson<RawBrand[]>("/api/v1/catalog/own/brands").catch(() => []),
      apiJson<{
        active_store_id?: string | null;
        store?: { id?: string } | null;
        stores?: Array<{ id: string }>;
      } | null>("/api/v1/auth/me").catch(() => null),
      apiJson<{ stores?: StoreLocation[] } | StoreLocation[]>("/api/v1/stores").catch(() => []),
    ]).then(async ([cats, brs, meRes, stRes]) => {
      if (!mounted) return;
      setCategories(buildCategoryOptions(Array.isArray(cats) ? cats : []));
      setBrands(
        (Array.isArray(brs) ? brs : []).map((b) => ({
          id: b.id,
          label: b.name,
          fullLabel: b.name,
          count: Number(b.products_count ?? 0),
          imageUrl: b.image || null,
        })),
      );
      const storesArr: StoreLocation[] = Array.isArray(stRes)
        ? stRes
        : Array.isArray(stRes?.stores)
          ? stRes.stores
          : [];
      setLocations(storesArr);

      const activeStoreId =
        meRes?.active_store_id ||
        meRes?.store?.id ||
        meRes?.stores?.[0]?.id ||
        storesArr[0]?.id ||
        "";
      if (activeStoreId) {
        try {
          const itemsRes = await apiJson<RawStoreItem[] | { items?: RawStoreItem[] }>(
            `/api/v1/stores/${encodeURIComponent(activeStoreId)}/items?per_page=100`,
          );
          const list = Array.isArray(itemsRes)
            ? itemsRes
            : Array.isArray(itemsRes?.items)
              ? itemsRes.items
              : [];
          if (mounted) {
            setProducts(list.map(mapRawItemToOption));
          }
        } catch {
          // non-fatal
        }
      }
    });
    return () => {
      mounted = false;
    };
  }, [fetchPromotions]);

  const targetLookups = useMemo(() => {
    const categoriesById = new Map<string, TargetOption>();
    for (const c of categories) categoriesById.set(c.id, c);
    const brandsById = new Map<string, TargetOption>();
    for (const b of brands) brandsById.set(b.id, b);
    const productsById = new Map<string, TargetOption>();
    for (const p of products) productsById.set(p.id, p);
    return { categoriesById, brandsById, productsById };
  }, [categories, brands, products]);

  const locationsById = useMemo(() => {
    const map = new Map<string, StoreLocation>();
    for (const loc of locations) map.set(loc.id, loc);
    return map;
  }, [locations]);

  async function handleToggle(p: PromotionRecord) {
    try {
      const res = await apiJson<{
        id: string;
        is_active: boolean;
        status?: PromoStatus;
        effective_status?: EffectivePromoStatus;
      }>(
        `/api/v1/promotions/${encodeURIComponent(p.id)}/toggle`,
        { method: "POST", body: {} },
      );
      const nextStatus: PromoStatus =
        res.status ?? (res.is_active ? "active" : "paused");
      setPromotions((prev) =>
        prev.map((row) =>
          row.id === p.id
            ? {
                ...row,
                is_active: res.is_active,
                status: nextStatus,
                effective_status: res.effective_status ?? undefined,
              }
            : row,
        ),
      );
      notify.success(`Promotion ${res.is_active ? "activated" : "paused"}.`);
      void fetchPromotions();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to toggle promotion.");
    }
  }

  async function handleDelete(p: PromotionRecord) {
    const ok = await confirmAction({
      title: `Delete "${p.name}"?`,
      message:
        "This promotion will immediately stop applying at POS, Online Store, and Kiosk checkouts.",
      confirmLabel: "Delete Promotion",
      tone: "danger",
    });
    if (!ok) return;
    try {
      await apiJson(`/api/v1/promotions/${encodeURIComponent(p.id)}`, { method: "DELETE" });
      setPromotions((prev) => prev.filter((row) => row.id !== p.id));
      notify.success(`Deleted "${p.name}".`);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to delete promotion.");
    }
  }

  const counts = useMemo(() => {
    let active = 0;
    let scheduled = 0;
    let draft = 0;
    let paused = 0;
    let expired = 0;
    let capReached = 0;
    let autoApplied = 0;
    let redemptions = 0;
    for (const p of promotions) {
      const st = resolveEffectivePromoStatus(p);
      if (st === "active") {
        active += 1;
        if (!p.code) autoApplied += 1;
      } else if (st === "scheduled") {
        scheduled += 1;
      } else if (st === "draft") {
        draft += 1;
      } else if (st === "expired") {
        expired += 1;
      } else if (st === "cap_reached") {
        capReached += 1;
      } else {
        paused += 1;
      }
      redemptions += p.redemption_count || 0;
    }
    return { active, scheduled, draft, paused, expired, capReached, autoApplied, redemptions };
  }, [promotions]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return promotions.filter((p) => {
      if (typeFilter !== "all" && p.promo_type !== typeFilter) return false;
      const st = resolveEffectivePromoStatus(p);
      if (statusFilter !== "all" && st !== statusFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.code ?? "").toLowerCase().includes(q) ||
        (p.description ?? "").toLowerCase().includes(q) ||
        p.promo_type.toLowerCase().includes(q)
      );
    });
  }, [promotions, typeFilter, statusFilter, search]);

  return (
    <div className="space-y-5">
      <PageHeader
        icon={<BadgePercent className="size-5" />}
        title="Promotions Engine"
        description="Run % / ₹ discounts, BOGO, Buy X Get Y, quantity slabs, happy hour windows, and threshold freebies across POS, Online Store, and Kiosk."
        chips={[
          { label: `${promotions.length} total`, tone: "neutral" },
          { label: `${counts.active} active`, tone: "success" },
          ...(counts.draft > 0 ? [{ label: `${counts.draft} draft`, tone: "warn" as const }] : []),
          { label: `${counts.autoApplied} auto-applied`, tone: "info" },
          { label: `${counts.redemptions.toLocaleString("en-IN")} redemptions`, tone: "accent" },
        ]}
        actions={
          <>
            <button
              type="button"
              onClick={() => void fetchPromotions()}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink transition hover:bg-surface-muted"
            >
              <RefreshCw className={`size-3.5 text-muted ${loading ? "animate-spin" : ""}`} />
              Refresh
            </button>
            <Link
              href="/online-store/promotions/create"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink shadow-xs transition hover:opacity-95"
            >
              <Plus className="size-4" />
              Create Promotion
            </Link>
          </>
        }
      />

      {error ? (
        <ErrorStateBanner
          title="Could not load promotions"
          message={error}
          onRetry={() => void fetchPromotions()}
          retrying={loading}
        />
      ) : null}

      {/* Main Card: Search, Filters & Promotions Table */}
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        <StatusStrip status={counts.active > 0 ? "active" : "draft"} />

        <div className="flex flex-col gap-3 border-b border-line p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative w-full lg:w-80">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search promotion name, code, or note..."
              className="h-9.5 w-full rounded-xl border border-line bg-surface pl-9 pr-8 text-xs text-ink outline-none focus:border-accent"
            />
            {search ? (
              <button
                type="button"
                onClick={() => setSearch("")}
                aria-label="Clear search"
                className="absolute top-1/2 right-2.5 -translate-y-1/2 text-muted hover:text-ink"
              >
                <X className="size-3.5" />
              </button>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as "all" | PromoType)}
              className="h-9 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink outline-none focus:border-accent"
            >
              <option value="all">All Rule Types</option>
              {(Object.keys(PROMO_TYPE_META) as PromoType[]).map((k) => (
                <option key={k} value={k}>
                  {PROMO_TYPE_META[k].label}
                </option>
              ))}
            </select>

            <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-line bg-surface-muted/60 p-1">
              {(
                [
                  ["all", `All (${promotions.length})`],
                  ["active", `Active (${counts.active})`],
                  ["scheduled", `Scheduled (${counts.scheduled})`],
                  ["draft", `Draft (${counts.draft})`],
                  ["paused", `Paused (${counts.paused})`],
                  ["expired", `Expired (${counts.expired})`],
                  ...(counts.capReached > 0
                    ? ([["cap_reached", `Cap Reached (${counts.capReached})`]] as const)
                    : []),
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStatusFilter(key)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                    statusFilter === key
                      ? "bg-surface text-ink shadow-2xs"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {loading && promotions.length === 0 ? (
          <div className="space-y-2 p-4">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-16 animate-pulse rounded-xl bg-surface-muted" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-5 py-14 text-center">
            <div className="flex size-12 items-center justify-center rounded-2xl bg-surface-muted text-muted">
              <BadgePercent className="size-5" />
            </div>
            <p className="mt-3 text-sm font-semibold text-ink">No promotions found</p>
            <p className="mt-1 max-w-md text-xs text-muted">
              Create your first % / ₹ discount, BOGO, Buy X Get Y, quantity slab, or happy hour
              offer to automatically apply savings at POS and Online Checkout.
            </p>
            <Link
              href="/online-store/promotions/create"
              className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink shadow-xs transition hover:opacity-95"
            >
              <Plus className="size-4" />
              Create Promotion
            </Link>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] border-collapse text-left">
              <thead>
                <tr className="border-b border-line bg-surface-muted/40 text-[11px] font-semibold uppercase tracking-wider text-muted">
                  <th className="px-5 py-3">Promotion &amp; Trigger</th>
                  <th className="px-4 py-3">Rule &amp; Scope</th>
                  <th className="px-4 py-3">Channels &amp; Locations</th>
                  <th className="px-4 py-3">Schedule &amp; Limits</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-xs">
                {filtered.map((p) => {
                  const typeMeta = PROMO_TYPE_META[p.promo_type];
                  const promoStatus = resolveEffectivePromoStatus(p);
                  const chs =
                    Array.isArray(p.channels) && p.channels.length > 0
                      ? p.channels
                      : (["all"] as PromoChannel[]);
                  const buySummary = resolveScopeTargetsSummary(
                    p.buy_scope || "any",
                    p.buy_target_ids,
                    targetLookups,
                  );
                  const getSummary = resolveScopeTargetsSummary(
                    p.get_scope || "same",
                    p.get_target_ids,
                    targetLookups,
                  );
                  const locSummary = resolveLocationSummary(p.store_ids, locationsById);
                  const isThresholdFreebie = p.promo_type === "cart_threshold_freebie";
                  const isCrossBuyGet =
                    p.promo_type === "buy_x_get_y" && p.get_scope && p.get_scope !== "same";

                  const extraRuleMeta: string[] = [];
                  if (p.min_cart_paise > 0 && p.promo_type !== "cart_threshold_freebie") {
                    extraRuleMeta.push(`Min ₹${formatRupeesNumber(p.min_cart_paise / 100)}`);
                  }
                  if (p.min_item_count && p.min_item_count > 0) {
                    extraRuleMeta.push(`Min ${p.min_item_count} items`);
                  }
                  if (p.max_discount_paise && p.max_discount_paise > 0) {
                    extraRuleMeta.push(`Cap ₹${formatRupeesNumber(p.max_discount_paise / 100)}`);
                  }

                  const hasLimit = Boolean(p.max_redemptions && p.max_redemptions > 0);
                  const limitReached =
                    hasLimit && p.redemption_count >= (p.max_redemptions ?? 0);

                  return (
                    <tr key={p.id} className="transition hover:bg-surface-muted/35">
                      {/* Promotion & Trigger */}
                      <td className="px-5 py-3.5">
                        <div className="flex flex-col gap-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Link
                              href={`/online-store/promotions/${p.id}/edit`}
                              className="font-semibold text-ink transition hover:text-accent"
                            >
                              {p.name}
                            </Link>
                            <span
                              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${
                                typeMeta?.badge ?? "border-line bg-surface-muted text-muted"
                              }`}
                            >
                              {typeMeta?.short ?? p.promo_type}
                            </span>
                          </div>
                          {p.description ? (
                            <p
                              className="max-w-[280px] truncate text-[11px] text-muted"
                              title={p.description}
                            >
                              {p.description}
                            </p>
                          ) : null}
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            {p.code ? (
                              <span className="inline-flex items-center gap-1 rounded-md border border-line bg-accent-soft px-2 py-0.5 font-mono font-semibold text-accent-strong">
                                <Tag className="size-3" />
                                {p.code}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                                <Zap className="size-3" />
                                Auto-Applied
                              </span>
                            )}
                            {p.stackable ? (
                              <span className="rounded-md bg-surface-muted px-1.5 py-0.5 text-[10.5px] font-medium text-muted">
                                Stackable
                              </span>
                            ) : null}
                            <span className="text-faint">Priority #{p.priority}</span>
                          </div>
                        </div>
                      </td>

                      {/* Rule & Scope */}
                      <td className="max-w-[280px] px-4 py-3.5">
                        <p className="font-semibold text-ink">{summarizePromoRule(p)}</p>
                        <p
                          className="mt-0.5 truncate text-[11px] text-muted"
                          title={
                            isThresholdFreebie
                              ? `Gift: ${getSummary.tooltip}`
                              : isCrossBuyGet
                                ? `Buy: ${buySummary.tooltip} → Get: ${getSummary.tooltip}`
                                : buySummary.tooltip
                          }
                        >
                          {isThresholdFreebie ? (
                            <>
                              Gift:{" "}
                              <span className="font-medium text-ink">{getSummary.text}</span>
                            </>
                          ) : isCrossBuyGet ? (
                            <>
                              Buy: <span className="font-medium text-ink">{buySummary.text}</span>
                              {" → "}Get:{" "}
                              <span className="font-medium text-ink">{getSummary.text}</span>
                            </>
                          ) : (
                            <>
                              Applies to:{" "}
                              <span className="font-medium text-ink">{buySummary.text}</span>
                            </>
                          )}
                        </p>
                        {extraRuleMeta.length > 0 ? (
                          <p className="mt-0.5 truncate text-[10.5px] text-faint">
                            {extraRuleMeta.join(" · ")}
                          </p>
                        ) : null}
                      </td>

                      {/* Channels & Locations */}
                      <td className="px-4 py-3.5">
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap gap-1">
                            {chs.map((ch) => (
                              <span
                                key={ch}
                                className="inline-flex items-center rounded-lg border border-line bg-surface-muted/70 px-2 py-0.5 text-[10.5px] font-semibold text-ink"
                              >
                                {formatChannelLabel(ch)}
                              </span>
                            ))}
                          </div>
                          <div
                            className="inline-flex items-center gap-1 text-[11px] text-muted"
                            title={locSummary.tooltip}
                          >
                            <MapPin className="size-3 shrink-0 text-accent" />
                            <span
                              className={`max-w-[160px] truncate ${
                                locSummary.isAll ? "text-muted" : "font-medium text-ink"
                              }`}
                            >
                              {locSummary.short}
                            </span>
                          </div>
                        </div>
                      </td>

                      {/* Schedule & Limits */}
                      <td className="px-4 py-3.5">
                        <p
                          className={`font-semibold tabular-nums ${
                            limitReached ? "text-rose-600 dark:text-rose-400" : "text-ink"
                          }`}
                        >
                          {hasLimit
                            ? `${p.redemption_count.toLocaleString("en-IN")} / ${(p.max_redemptions ?? 0).toLocaleString("en-IN")} uses`
                            : `${p.redemption_count.toLocaleString("en-IN")} redemptions`}
                          {p.per_customer_limit && p.per_customer_limit > 0 ? (
                            <span className="ml-1.5 font-normal text-muted">
                              · {p.per_customer_limit}/cust
                            </span>
                          ) : null}
                        </p>
                        <p className="mt-0.5 text-[11px] text-muted">
                          {p.starts_at || p.ends_at
                            ? `${p.starts_at ? formatIsoDatePretty(p.starts_at) : "Now"} → ${p.ends_at ? formatIsoDatePretty(p.ends_at) : "No expiry"}`
                            : "Always valid"}
                        </p>
                        {p.start_time && p.end_time && p.promo_type !== "happy_hour" ? (
                          <p className="mt-0.5 inline-flex items-center gap-1 text-[10.5px] text-faint tabular-nums">
                            <Clock className="size-3" />
                            {p.start_time.slice(0, 5)}–{p.end_time.slice(0, 5)}
                          </p>
                        ) : null}
                      </td>

                      {/* Status */}
                      <td className="px-4 py-3.5">
                        <StatusBadge
                          status={promoStatus === "expired" && limitReached ? "cap_reached" : promoStatus}
                        />
                      </td>

                      {/* Actions */}
                      <td className="px-5 py-3.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleToggle(p)}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-[11.5px] font-semibold text-ink transition hover:bg-surface-muted"
                          >
                            {p.is_active ? (
                              <>
                                <ToggleRight className="size-4 text-emerald-600" />
                                Pause
                              </>
                            ) : (
                              <>
                                <ToggleLeft className="size-4 text-muted" />
                                Activate
                              </>
                            )}
                          </button>
                          <Link
                            href={`/online-store/promotions/${p.id}/edit`}
                            title="Edit promotion"
                            className="inline-flex size-8 items-center justify-center rounded-lg border border-line bg-surface text-muted transition hover:border-accent/40 hover:text-accent"
                          >
                            <Pencil className="size-3.5" />
                          </Link>
                          <button
                            type="button"
                            onClick={() => void handleDelete(p)}
                            title="Delete promotion"
                            className="inline-flex size-8 items-center justify-center rounded-lg bg-rose-50 text-rose-600 transition hover:bg-rose-100 dark:bg-rose-950/40 dark:text-rose-400"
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
    </div>
  );
}
