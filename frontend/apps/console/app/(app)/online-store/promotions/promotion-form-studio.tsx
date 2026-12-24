"use client";

import {
  DatePicker,
  ErrorStateBanner,
  formatTime12h,
  notify,
  StatusBadge,
  TimePicker,
} from "@selfx/ui";
import {
  AlertCircle,
  ArrowLeft,
  BadgePercent,
  Calendar,
  Check,
  ChevronRight,
  Clock,
  Filter,
  FolderTree,
  Gift,
  Layers,
  LayoutGrid,
  Loader2,
  MapPin,
  Package,
  Percent,
  Plus,
  Repeat,
  Save,
  Search,
  Store,
  Tag,
  Trash2,
  Warehouse,
  X,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ApiError,
  apiJson,
  buildCategoryOptions,
  DAY_LABELS,
  formatChannelLabel,
  formatIsoDatePretty,
  formatPercentNumber,
  formatRupeesFromPaise,
  formatRupeesNumber,
  isWarehouseLocation,
  mapRawItemToOption,
  PROMO_TYPE_META,
  RETAIL_PROMO_TYPES,
  resolvePromoStatus,
  resolveScopeTargetsSummary,
  scopeNounSingular,
  type DiscountType,
  type PromoChannel,
  type PromoScope,
  type PromoStatus,
  type PromotionRecord,
  type PromoType,
  type RawBrand,
  type RawCategory,
  type RawStoreItem,
  type RetailPromoType,
  type SlabRowDraft,
  type StoreLocation,
  type TargetOption,
} from "./promo-shared";

export interface PromotionFormStudioProps {
  mode: "create" | "edit";
  promotionId?: string;
}

/* -------------------------------------------------------------------------- */
/* Reusable Studio Primitives                                                 */
/* -------------------------------------------------------------------------- */

function StepCard({
  step,
  title,
  subtitle,
  headerRight,
  children,
}: {
  step: number;
  title: string;
  subtitle: string;
  headerRight?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs sm:p-6">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-semibold text-accent-ink shadow-2xs tabular-nums">
            {step}
          </span>
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold leading-snug text-ink">{title}</h2>
            <p className="mt-0.5 text-xs text-muted">{subtitle}</p>
          </div>
        </div>
        {headerRight ? <div className="shrink-0">{headerRight}</div> : null}
      </div>
      {children}
    </section>
  );
}

function ToggleSwitch({
  checked,
  onChange,
  disabled = false,
  label,
  id,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label?: string;
  id?: string;
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors focus:outline-none focus:ring-2 focus:ring-accent/30 disabled:opacity-55 ${
        checked
          ? "border-accent bg-accent"
          : "border-line bg-surface-muted"
      }`}
    >
      <span
        className={`pointer-events-none inline-block size-4.5 rounded-full bg-surface shadow-xs transition-transform ${
          checked ? "translate-x-5.5" : "translate-x-0.5"
        }`}
      />
    </button>
  );
}

function SelectionCheckCircle({ selected }: { selected: boolean }) {
  return (
    <span
      className={`flex size-5 shrink-0 items-center justify-center rounded-full border transition ${
        selected
          ? "border-accent bg-accent text-accent-ink shadow-2xs"
          : "border-line bg-surface"
      }`}
    >
      {selected ? <Check className="size-3 stroke-[2.75]" /> : null}
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/* Visual Scope Multi-Select Picker (with Debounced Server-Side Item Search)  */
/* -------------------------------------------------------------------------- */

interface TargetPickerListProps {
  scope: Exclude<PromoScope, "any" | "same">;
  selectedIds: string[];
  onSelectedIdsChange: (next: string[]) => void;
  tone?: "accent" | "emerald";
  categories: TargetOption[];
  brands: TargetOption[];
  initialProducts: TargetOption[];
  productCache: Map<string, TargetOption>;
  onMergeProducts: (items: TargetOption[]) => void;
  activeStoreId: string;
  catalogLoading: boolean;
  totalCatalogProducts: number | null;
  errorMessage?: string | null;
}

function TargetPickerList({
  scope,
  selectedIds,
  onSelectedIdsChange,
  tone = "accent",
  categories,
  brands,
  initialProducts,
  productCache,
  onMergeProducts,
  activeStoreId,
  catalogLoading,
  totalCatalogProducts,
  errorMessage,
}: TargetPickerListProps) {
  const [query, setQuery] = useState("");
  const [serverResults, setServerResults] = useState<TargetOption[] | null>(null);
  const [searchingServer, setSearchingServer] = useState(false);
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setQuery("");
    setServerResults(null);
    setSearchingServer(false);
    abortRef.current?.abort();
  }, [scope]);

  // Debounced server-side search for Specific Products (bypasses any initial page cap)
  useEffect(() => {
    if (scope !== "item") return;
    const trimmed = query.trim();
    if (!trimmed) {
      abortRef.current?.abort();
      setServerResults(null);
      setSearchingServer(false);
      return;
    }
    if (!activeStoreId) return;

    setSearchingServer(true);
    const timer = window.setTimeout(() => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;

      void apiJson<RawStoreItem[] | { items?: RawStoreItem[] }>(
        `/api/v1/stores/${encodeURIComponent(activeStoreId)}/items?search=${encodeURIComponent(trimmed)}&per_page=50`,
        { signal: ctrl.signal },
      )
        .then((res) => {
          if (ctrl.signal.aborted) return;
          const list = Array.isArray(res)
            ? res
            : Array.isArray(res?.items)
              ? res.items
              : [];
          const mapped = list.map(mapRawItemToOption);
          onMergeProducts(mapped);
          setServerResults(mapped);
        })
        .catch((err) => {
          if (err instanceof DOMException && err.name === "AbortError") return;
          // Fall back to client-filtered initial list if server request errors
          setServerResults(null);
        })
        .finally(() => {
          if (!ctrl.signal.aborted) {
            setSearchingServer(false);
          }
        });
    }, 250);

    return () => {
      window.clearTimeout(timer);
    };
  }, [scope, query, activeStoreId, onMergeProducts]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const baseOptions = useMemo<TargetOption[]>(() => {
    if (scope === "category") return categories;
    if (scope === "brand") return brands;
    return initialProducts;
  }, [scope, categories, brands, initialProducts]);

  const optionsById = useMemo(() => {
    const map = new Map<string, TargetOption>();
    if (scope === "item") {
      productCache.forEach((v, k) => map.set(k, v));
    }
    for (const o of baseOptions) map.set(o.id, o);
    if (serverResults) {
      for (const o of serverResults) map.set(o.id, o);
    }
    return map;
  }, [scope, baseOptions, serverResults, productCache]);

  const visibleOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (scope === "item" && q && serverResults !== null) {
      return serverResults;
    }
    if (!q) return baseOptions;
    return baseOptions.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        o.fullLabel.toLowerCase().includes(q) ||
        (o.sub ?? "").toLowerCase().includes(q) ||
        (o.categoryName ?? "").toLowerCase().includes(q),
    );
  }, [scope, baseOptions, serverResults, query]);

  const toggleId = (id: string) => {
    if (selectedIds.includes(id)) {
      onSelectedIdsChange(selectedIds.filter((x) => x !== id));
    } else {
      onSelectedIdsChange([...selectedIds, id]);
    }
  };

  const isEmerald = tone === "emerald";
  const countBadgeClass = isEmerald
    ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300"
    : "bg-accent-soft text-accent-strong";
  const chipClass = isEmerald
    ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-200"
    : "border-accent/30 bg-accent-soft/80 text-accent-strong";
  const checkboxCheckedClass = isEmerald
    ? "border-emerald-600 bg-emerald-600 text-white"
    : "border-accent bg-accent text-accent-ink";
  const rowSelectedClass = isEmerald
    ? "bg-emerald-50/55 dark:bg-emerald-950/25"
    : "bg-accent-soft/40";

  const searchPlaceholder =
    scope === "item"
      ? "Search full catalog by product name, SKU, or barcode..."
      : scope === "category"
        ? "Search categories or subcategories..."
        : "Search brands...";

  return (
    <div className="space-y-2.5">
      <div
        className={`overflow-hidden rounded-xl border bg-surface ${
          errorMessage
            ? "border-rose-400 ring-1 ring-rose-400/30 dark:border-rose-700"
            : "border-line"
        }`}
      >
        {/* Selected Summary & Chips Strip */}
        <div className="space-y-2 border-b border-line/80 bg-surface-muted/40 px-3.5 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-[11.5px] font-semibold text-ink">
                Selected{" "}
                {scope === "item" ? "Products" : scope === "category" ? "Categories" : "Brands"}
              </span>
              <span
                className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-semibold tabular-nums ${countBadgeClass}`}
              >
                {selectedIds.length} selected
              </span>
            </div>
            {selectedIds.length > 0 ? (
              <button
                type="button"
                onClick={() => onSelectedIdsChange([])}
                className="text-[11px] font-semibold text-muted transition hover:text-rose-600"
              >
                Clear all
              </button>
            ) : (
              <span className="text-[11px] text-muted">Pick 1 or more below</span>
            )}
          </div>

          {selectedIds.length > 0 ? (
            <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto pt-0.5">
              {selectedIds.map((id) => {
                const opt = optionsById.get(id);
                const chipLabel = opt?.fullLabel ?? opt?.label ?? `Item ${id.slice(0, 8)}`;
                return (
                  <span
                    key={id}
                    className={`inline-flex max-w-full items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-semibold ${chipClass}`}
                  >
                    <span className="max-w-[240px] truncate" title={chipLabel}>
                      {chipLabel}
                    </span>
                    <button
                      type="button"
                      onClick={() => toggleId(id)}
                      aria-label={`Remove ${chipLabel}`}
                      className="rounded p-0.5 opacity-75 transition hover:opacity-100"
                    >
                      <X className="size-3" />
                    </button>
                  </span>
                );
              })}
            </div>
          ) : null}
        </div>

        {/* Full-Width Search Input */}
        <div className="relative border-b border-line/80 bg-surface px-3 py-2">
          {searchingServer ? (
            <Loader2 className="pointer-events-none absolute top-1/2 left-5.5 size-3.5 -translate-y-1/2 animate-spin text-accent" />
          ) : (
            <Search className="pointer-events-none absolute top-1/2 left-5.5 size-3.5 -translate-y-1/2 text-muted" />
          )}
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={searchPlaceholder}
            className="h-9 w-full rounded-lg border border-line bg-bg pl-8 pr-8 text-xs text-ink outline-none transition focus:border-accent focus:bg-surface"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear search"
              className="absolute top-1/2 right-5.5 -translate-y-1/2 text-muted hover:text-ink"
            >
              <X className="size-3.5" />
            </button>
          ) : null}
        </div>

        {/* Scrollable Catalog Rows */}
        <div className="max-h-60 divide-y divide-line/60 overflow-y-auto">
          {(catalogLoading && baseOptions.length === 0) || (searchingServer && visibleOptions.length === 0) ? (
            <div className="space-y-2 p-3">
              {[1, 2, 3].map((n) => (
                <div key={n} className="h-10 animate-pulse rounded-lg bg-surface-muted/70" />
              ))}
            </div>
          ) : visibleOptions.length === 0 && !query.trim() ? (
            <div className="px-4 py-6 text-center text-xs text-muted">
              No {scope === "item" ? "products" : scope === "category" ? "categories" : "brands"}{" "}
              found in your active catalog yet.
            </div>
          ) : visibleOptions.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-1.5 px-4 py-6 text-center text-xs text-muted">
              <span>No matches for &ldquo;{query.trim()}&rdquo;</span>
              <button
                type="button"
                onClick={() => setQuery("")}
                className="font-semibold text-accent hover:underline"
              >
                Clear search
              </button>
            </div>
          ) : (
            visibleOptions.map((opt) => {
              const picked = selectedIds.includes(opt.id);
              const priceText = scope === "item" ? formatRupeesFromPaise(opt.pricePaise) : null;
              const hasValidThumb = Boolean(opt.imageUrl && !brokenImages[opt.id]);

              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => toggleId(opt.id)}
                  className={`flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition ${
                    picked ? rowSelectedClass : "hover:bg-surface-muted/45"
                  }`}
                >
                  <span
                    className={`flex size-4.5 shrink-0 items-center justify-center rounded-md border transition ${
                      picked ? checkboxCheckedClass : "border-line bg-surface"
                    }`}
                  >
                    {picked ? <Check className="size-3 stroke-[2.75]" /> : null}
                  </span>

                  {scope === "item" ? (
                    <>
                      <div className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line/70 bg-surface-muted/60">
                        {hasValidThumb ? (
                          <img
                            src={opt.imageUrl ?? ""}
                            alt={opt.label}
                            className="size-8 object-cover"
                            onError={() =>
                              setBrokenImages((prev) => ({ ...prev, [opt.id]: true }))
                            }
                          />
                        ) : (
                          <Package className="size-4 text-muted" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-semibold text-ink">{opt.label}</p>
                        <p className="truncate text-[11px] text-muted">
                          {opt.sub ? <span className="font-mono">{opt.sub}</span> : null}
                          {opt.sub && opt.categoryName ? " · " : null}
                          {opt.categoryName ? <span>{opt.categoryName}</span> : null}
                          {!opt.sub && !opt.categoryName ? "Store item" : null}
                        </p>
                      </div>
                      {priceText ? (
                        <span className="shrink-0 text-xs font-semibold tabular-nums text-ink">
                          {priceText}
                        </span>
                      ) : null}
                    </>
                  ) : (
                    <>
                      <div className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-line/70 bg-surface-muted/60 text-muted">
                        {scope === "category" ? (
                          <FolderTree className="size-3.5" />
                        ) : (
                          <Tag className="size-3.5" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="truncate text-xs text-ink">
                            {opt.isSubcategory && opt.parentLabel ? (
                              <>
                                <span className="font-medium text-muted">
                                  {opt.parentLabel} ›{" "}
                                </span>
                                <span className="font-semibold text-ink">{opt.label}</span>
                              </>
                            ) : (
                              <span className="font-semibold text-ink">{opt.label}</span>
                            )}
                          </p>
                          {opt.isSubcategory ? (
                            <span className="shrink-0 rounded-md border border-line bg-surface-muted/70 px-1.5 py-0.5 text-[10px] font-semibold text-muted">
                              Subcategory
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <span className="shrink-0 rounded-full bg-surface-muted px-2 py-0.5 text-[10.5px] font-semibold tabular-nums text-muted">
                        {opt.count ?? 0} {opt.count === 1 ? "item" : "items"}
                      </span>
                    </>
                  )}
                </button>
              );
            })
          )}
        </div>

        {/* Footer Hint for Large Product Catalogs */}
        {scope === "item" && totalCatalogProducts && totalCatalogProducts > initialProducts.length && !query.trim() ? (
          <div className="border-t border-line/70 bg-surface-muted/30 px-3.5 py-1.5 text-[11px] text-muted">
            Showing {initialProducts.length} of {totalCatalogProducts.toLocaleString("en-IN")} catalog items. Type above to search across your entire catalog.
          </div>
        ) : null}
      </div>

      {errorMessage ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11.5px] font-medium text-rose-700 dark:border-rose-900/70 dark:bg-rose-950/40 dark:text-rose-300"
        >
          <AlertCircle className="size-3.5 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      ) : null}
    </div>
  );
}

interface RewardScopePickerProps {
  scope: PromoScope;
  onScopeChange: (next: PromoScope) => void;
  selectedIds: string[];
  onSelectedIdsChange: (next: string[]) => void;
  includeSameOption?: boolean;
  sameOptionLabel?: string;
  sameOptionHint?: string;
  anyOptionHint?: string;
  categories: TargetOption[];
  brands: TargetOption[];
  initialProducts: TargetOption[];
  productCache: Map<string, TargetOption>;
  onMergeProducts: (items: TargetOption[]) => void;
  activeStoreId: string;
  catalogLoading: boolean;
  totalCatalogProducts: number | null;
  errorMessage?: string | null;
}

function RewardScopePicker({
  scope,
  onScopeChange,
  selectedIds,
  onSelectedIdsChange,
  includeSameOption = false,
  sameOptionLabel = "Same qualifying items",
  sameOptionHint = "Discount applies to the same qualifying items configured in Step 4 (cheapest eligible unit discounted).",
  anyOptionHint = "Applies to any eligible item in the cart.",
  categories,
  brands,
  initialProducts,
  productCache,
  onMergeProducts,
  activeStoreId,
  catalogLoading,
  totalCatalogProducts,
  errorMessage,
}: RewardScopePickerProps) {
  const tabs = useMemo(() => {
    const base: Array<{ value: PromoScope; label: string; icon: typeof Layers }> = [
      { value: "any", label: "All Products", icon: Layers },
      { value: "category", label: "Categories", icon: FolderTree },
      { value: "brand", label: "Brands", icon: Tag },
      { value: "item", label: "Specific Products", icon: Package },
    ];
    if (includeSameOption) {
      return [{ value: "same" as PromoScope, label: sameOptionLabel, icon: Repeat }, ...base];
    }
    return base;
  }, [includeSameOption, sameOptionLabel]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Reward target scope">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = scope === tab.value;
          return (
            <button
              key={tab.value}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => {
                if (scope !== tab.value) {
                  onScopeChange(tab.value);
                  onSelectedIdsChange([]);
                }
              }}
              className={`inline-flex h-8.5 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition ${
                active
                  ? "border-emerald-600 bg-emerald-600 text-white shadow-2xs"
                  : "border-line bg-surface text-muted hover:border-emerald-500/40 hover:text-ink"
              }`}
            >
              <Icon className="size-3.5 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {scope === "any" || scope === "same" ? (
        <div className="flex items-center gap-2 rounded-xl border border-line/80 bg-surface px-3.5 py-2.5 text-[11.5px] text-muted">
          {scope === "same" ? (
            <Repeat className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
          ) : (
            <Layers className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
          )}
          <span>{scope === "same" ? sameOptionHint : anyOptionHint}</span>
        </div>
      ) : (
        <TargetPickerList
          scope={scope}
          selectedIds={selectedIds}
          onSelectedIdsChange={onSelectedIdsChange}
          tone="emerald"
          categories={categories}
          brands={brands}
          initialProducts={initialProducts}
          productCache={productCache}
          onMergeProducts={onMergeProducts}
          activeStoreId={activeStoreId}
          catalogLoading={catalogLoading}
          totalCatalogProducts={totalCatalogProducts}
          errorMessage={errorMessage}
        />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Main Promotion Form Studio Component                                       */
/* -------------------------------------------------------------------------- */

export function PromotionFormStudio({ mode, promotionId }: PromotionFormStudioProps) {
  const router = useRouter();
  const topErrorRef = useRef<HTMLDivElement>(null);

  // Loading & fetch state
  const [loadingPromo, setLoadingPromo] = useState(mode === "edit");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [locationsLoading, setLocationsLoading] = useState(true);

  // Reference catalogs & locations
  const [categories, setCategories] = useState<TargetOption[]>([]);
  const [brands, setBrands] = useState<TargetOption[]>([]);
  const [initialProducts, setInitialProducts] = useState<TargetOption[]>([]);
  const [productCache, setProductCache] = useState<Map<string, TargetOption>>(() => new Map());
  const [totalCatalogProducts, setTotalCatalogProducts] = useState<number | null>(null);
  const [locations, setLocations] = useState<StoreLocation[]>([]);
  const [activeStoreId, setActiveStoreId] = useState<string>("");

  // Card 1 — Basics
  const [name, setName] = useState("");
  const [promoType, setPromoType] = useState<PromoType>("discount");
  const [lastRetailType, setLastRetailType] = useState<RetailPromoType>("bogo");
  const [code, setCode] = useState("");
  const [description, setDescription] = useState("");
  const [channels, setChannels] = useState<PromoChannel[]>(["all"]);

  // Card 2 — Discount value / Offer mechanics
  const [discountType, setDiscountType] = useState<DiscountType>("percent");
  const [discountValue, setDiscountValue] = useState("");
  const [maxDiscountRupees, setMaxDiscountRupees] = useState("");
  const [buyQty, setBuyQty] = useState("1");
  const [getQty, setGetQty] = useState("1");
  const [getDiscountPct, setGetDiscountPct] = useState("100");
  const [getScope, setGetScope] = useState<PromoScope>("same");
  const [getTargetIds, setGetTargetIds] = useState<string[]>([]);
  const [slabRows, setSlabRows] = useState<SlabRowDraft[]>([
    { minQty: "3", minRupees: "", mode: "pct", value: "10" },
  ]);
  const [bundlePriceRupees, setBundlePriceRupees] = useState("199");

  // Card 3 — Validity
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [restrictHours, setRestrictHours] = useState(false);
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>([]);
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");

  // Card 4 — Conditions
  const [minCartRupees, setMinCartRupees] = useState("");
  const [minItemCount, setMinItemCount] = useState("");
  const [buyScope, setBuyScope] = useState<PromoScope>("any");
  const [buyTargetIds, setBuyTargetIds] = useState<string[]>([]);

  // Card 5 — Locations
  const [selectedStoreIds, setSelectedStoreIds] = useState<string[]>([]);

  // Card 6 — Stacking & limits
  const [priority, setPriority] = useState("10");
  const [stackable, setStackable] = useState(false);
  const [maxRedemptions, setMaxRedemptions] = useState("");
  const [perCustomerLimit, setPerCustomerLimit] = useState("");

  // Existing status & metadata (for Edit mode preview)
  const [currentStatus, setCurrentStatus] = useState<PromoStatus>("active");
  const [redemptionCount, setRedemptionCount] = useState(0);

  // Validation & Submit
  const [savingAction, setSavingAction] = useState<null | "draft" | "active">(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [buyScopeError, setBuyScopeError] = useState<string | null>(null);
  const [getScopeError, setGetScopeError] = useState<string | null>(null);

  const mergeProductsIntoCache = useCallback((items: TargetOption[]) => {
    if (items.length === 0) return;
    setProductCache((prev) => {
      const next = new Map(prev);
      for (const item of items) {
        next.set(item.id, item);
      }
      return next;
    });
  }, []);

  // Load categories, brands, stores/warehouses, and initial catalog page
  useEffect(() => {
    let mounted = true;
    setCatalogLoading(true);
    setLocationsLoading(true);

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
      setLocationsLoading(false);

      const resolvedStoreId =
        meRes?.active_store_id ||
        meRes?.store?.id ||
        meRes?.stores?.[0]?.id ||
        storesArr[0]?.id ||
        "";
      setActiveStoreId(resolvedStoreId);

      if (resolvedStoreId) {
        try {
          const itemsRes = await apiJson<
            RawStoreItem[] | { items?: RawStoreItem[]; pagination?: { total?: number } }
          >(`/api/v1/stores/${encodeURIComponent(resolvedStoreId)}/items?per_page=80`);
          const list = Array.isArray(itemsRes)
            ? itemsRes
            : Array.isArray(itemsRes?.items)
              ? itemsRes.items
              : [];
          const total =
            !Array.isArray(itemsRes) && typeof itemsRes?.pagination?.total === "number"
              ? itemsRes.pagination.total
              : null;
          if (mounted) {
            const mapped = list.map(mapRawItemToOption);
            setInitialProducts(mapped);
            setTotalCatalogProducts(total);
            mergeProductsIntoCache(mapped);
          }
        } catch {
          // non-fatal
        }
      }

      if (mounted) {
        setCatalogLoading(false);
      }
    });

    return () => {
      mounted = false;
    };
  }, [mergeProductsIntoCache]);

  // Hydrate existing promotion in Edit mode
  useEffect(() => {
    if (mode !== "edit" || !promotionId) return;
    let mounted = true;
    setLoadingPromo(true);
    setLoadError(null);

    const hydrate = (p: PromotionRecord) => {
      setName(p.name ?? "");
      setDescription(p.description ?? "");
      setCode(p.code ?? "");
      const pType: PromoType = p.promo_type || "discount";
      setPromoType(pType);
      if (pType !== "discount") {
        setLastRetailType(pType);
      }
      setChannels(Array.isArray(p.channels) && p.channels.length > 0 ? p.channels : ["all"]);

      // Discount type & value
      const isFixed =
        p.discount_type === "fixed" ||
        (!p.discount_type && (p.discount_amount_paise ?? 0) > 0 && !(p.get_discount_bps > 0));
      setDiscountType(isFixed ? "fixed" : "percent");
      if (pType === "discount" || pType === "happy_hour") {
        if (isFixed) {
          setDiscountValue(
            p.discount_amount_paise && p.discount_amount_paise > 0
              ? String(p.discount_amount_paise / 100)
              : "",
          );
        } else {
          setDiscountValue(
            p.get_discount_bps && p.get_discount_bps > 0
              ? formatPercentNumber(p.get_discount_bps / 100)
              : "",
          );
        }
      }

      setBuyScope(p.buy_scope || "any");
      setBuyTargetIds(Array.isArray(p.buy_target_ids) ? p.buy_target_ids : []);
      setBuyQty(String(p.buy_qty ?? (pType === "bundle_price" ? 3 : 1)));

      const normalizedGetScope: PromoScope =
        pType === "cart_threshold_freebie" && (!p.get_scope || p.get_scope === "same")
          ? "any"
          : p.get_scope || "same";
      setGetScope(normalizedGetScope);
      setGetTargetIds(Array.isArray(p.get_target_ids) ? p.get_target_ids : []);
      setGetQty(String(p.get_qty ?? 1));
      setGetDiscountPct(formatPercentNumber((p.get_discount_bps ?? 10000) / 100));

      if (pType === "slab_discount" && Array.isArray(p.slab_tiers_json) && p.slab_tiers_json.length > 0) {
        setSlabRows(
          p.slab_tiers_json.map((t) => ({
            minQty: t.min_qty ? String(t.min_qty) : "",
            minRupees: t.min_paise ? String(Math.round(t.min_paise / 100)) : "",
            mode: t.discount_paise ? "flat" : "pct",
            value: t.discount_paise
              ? String(t.discount_paise / 100)
              : String(t.discount_pct ?? 10),
          })),
        );
      } else {
        setSlabRows([{ minQty: "3", minRupees: "", mode: "pct", value: "10" }]);
      }

      if (
        pType === "bundle_price" &&
        p.slab_tiers_json &&
        !Array.isArray(p.slab_tiers_json) &&
        p.slab_tiers_json.bundle_price_paise
      ) {
        setBundlePriceRupees(String(p.slab_tiers_json.bundle_price_paise / 100));
      } else {
        setBundlePriceRupees("199");
      }

      setMinCartRupees(p.min_cart_paise > 0 ? String(p.min_cart_paise / 100) : "");
      setMinItemCount(p.min_item_count && p.min_item_count > 0 ? String(p.min_item_count) : "");
      setMaxDiscountRupees(
        p.max_discount_paise && p.max_discount_paise > 0
          ? String(p.max_discount_paise / 100)
          : "",
      );

      const hasHours = Boolean(
        p.start_time ||
          p.end_time ||
          (Array.isArray(p.days_of_week) && p.days_of_week.length > 0) ||
          pType === "happy_hour",
      );
      setRestrictHours(hasHours);
      setDaysOfWeek(Array.isArray(p.days_of_week) ? p.days_of_week : []);
      setStartTime(p.start_time ? p.start_time.slice(0, 5) : "");
      setEndTime(p.end_time ? p.end_time.slice(0, 5) : "");
      setStartsAt(p.starts_at ? p.starts_at.slice(0, 10) : "");
      setEndsAt(p.ends_at ? p.ends_at.slice(0, 10) : "");

      setSelectedStoreIds(Array.isArray(p.store_ids) ? p.store_ids.filter(Boolean) : []);
      setPriority(String(p.priority ?? 10));
      setStackable(Boolean(p.stackable));
      setMaxRedemptions(
        p.max_redemptions && p.max_redemptions > 0 ? String(p.max_redemptions) : "",
      );
      setPerCustomerLimit(
        p.per_customer_limit && p.per_customer_limit > 0 ? String(p.per_customer_limit) : "",
      );
      setCurrentStatus(resolvePromoStatus(p));
      setRedemptionCount(p.redemption_count ?? 0);

      // Hydrate any selected item IDs that might not be in the first catalog page
      const itemIdsToResolve = Array.from(
        new Set([
          ...(p.buy_scope === "item" && Array.isArray(p.buy_target_ids) ? p.buy_target_ids : []),
          ...(p.get_scope === "item" && Array.isArray(p.get_target_ids) ? p.get_target_ids : []),
        ]),
      ).slice(0, 25);

      if (itemIdsToResolve.length > 0) {
        void Promise.all(
          itemIdsToResolve.map((itemId) =>
            apiJson<RawStoreItem | { product?: RawStoreItem; item?: RawStoreItem }>(
              `/api/v1/catalog/own/products/${encodeURIComponent(itemId)}`,
            )
              .then((res) => {
                const raw =
                  (res as { product?: RawStoreItem; item?: RawStoreItem })?.product ??
                  (res as { product?: RawStoreItem; item?: RawStoreItem })?.item ??
                  (res as RawStoreItem);
                return raw && raw.id ? mapRawItemToOption(raw) : null;
              })
              .catch(() => null),
          ),
        ).then((resolved) => {
          if (!mounted) return;
          const valid = resolved.filter((x): x is TargetOption => x !== null);
          if (valid.length > 0) mergeProductsIntoCache(valid);
        });
      }
    };

    void apiJson<PromotionRecord | { promotion?: PromotionRecord }>(
      `/api/v1/promotions/${encodeURIComponent(promotionId)}`,
    )
      .then((res) => {
        if (!mounted) return;
        const rec =
          (res as { promotion?: PromotionRecord })?.promotion ?? (res as PromotionRecord);
        if (!rec || !rec.id) {
          setLoadError("Promotion not found.");
          return;
        }
        hydrate(rec);
      })
      .catch(async (err) => {
        if (!mounted) return;
        // Graceful fallback if single-item GET route is unavailable
        if (err instanceof ApiError && err.status === 405) {
          try {
            const list = await apiJson<PromotionRecord[]>("/api/v1/promotions");
            if (!mounted) return;
            const found = (Array.isArray(list) ? list : []).find((r) => r.id === promotionId);
            if (found) {
              hydrate(found);
              return;
            }
          } catch {
            // fall through
          }
        }
        setLoadError(err instanceof Error ? err.message : "Failed to load promotion.");
      })
      .finally(() => {
        if (mounted) setLoadingPromo(false);
      });

    return () => {
      mounted = false;
    };
  }, [mode, promotionId, mergeProductsIntoCache]);

  const targetLookups = useMemo(() => {
    const categoriesById = new Map<string, TargetOption>();
    for (const c of categories) categoriesById.set(c.id, c);
    const brandsById = new Map<string, TargetOption>();
    for (const b of brands) brandsById.set(b.id, b);
    const productsById = new Map<string, TargetOption>(productCache);
    for (const p of initialProducts) productsById.set(p.id, p);
    return { categoriesById, brandsById, productsById };
  }, [categories, brands, initialProducts, productCache]);

  const locationsById = useMemo(() => {
    const map = new Map<string, StoreLocation>();
    for (const loc of locations) map.set(loc.id, loc);
    return map;
  }, [locations]);

  const isTopDiscount = promoType === "discount";
  const allLocationsEffective =
    selectedStoreIds.length === 0 ||
    (locations.length > 0 && selectedStoreIds.length === locations.length);

  /* ----------------------------- Handlers ----------------------------- */

  function selectTopMode(nextMode: "discount" | "promotion") {
    setFormError(null);
    setBuyScopeError(null);
    setGetScopeError(null);
    if (nextMode === "discount") {
      setPromoType("discount");
      setGetScope("same");
      setGetTargetIds([]);
    } else {
      handleSelectRetailMechanic(lastRetailType);
    }
  }

  function handleSelectRetailMechanic(nextType: RetailPromoType) {
    setPromoType(nextType);
    setLastRetailType(nextType);
    setFormError(null);
    setBuyScopeError(null);
    setGetScopeError(null);

    if (nextType === "bogo") {
      setGetScope("same");
      setGetTargetIds([]);
      if (!getDiscountPct || getDiscountPct === "0") setGetDiscountPct("100");
    } else if (nextType === "buy_x_get_y") {
      if (!getDiscountPct || getDiscountPct === "0") setGetDiscountPct("100");
    } else if (nextType === "bundle_price") {
      setGetScope("same");
      setGetTargetIds([]);
      if (Number(buyQty) < 2) setBuyQty("3");
    } else if (nextType === "slab_discount") {
      setGetScope("same");
      setGetTargetIds([]);
    } else if (nextType === "happy_hour") {
      setGetScope("same");
      setGetTargetIds([]);
      setRestrictHours(true);
      if (!startTime) setStartTime("15:00");
      if (!endTime) setEndTime("18:00");
      if (!discountValue) setDiscountValue("15");
    } else if (nextType === "cart_threshold_freebie") {
      if (getScope === "same") {
        setGetScope("any");
        setGetTargetIds([]);
      }
      if (!getDiscountPct || getDiscountPct === "0") setGetDiscountPct("100");
    }
  }

  function toggleChannel(ch: PromoChannel) {
    if (ch === "all") {
      setChannels(["all"]);
      return;
    }
    setChannels((prev) => {
      const withoutAll = prev.filter((c) => c !== "all");
      const exists = withoutAll.includes(ch);
      const next = exists ? withoutAll.filter((c) => c !== ch) : [...withoutAll, ch];
      return next.length === 0 ? ["all"] : next;
    });
  }

  function toggleLocation(locId: string) {
    setSelectedStoreIds((prev) =>
      prev.includes(locId) ? prev.filter((id) => id !== locId) : [...prev, locId],
    );
  }

  function toggleDay(dayId: number) {
    setDaysOfWeek((prev) =>
      prev.includes(dayId)
        ? prev.filter((d) => d !== dayId)
        : [...prev, dayId].sort((a, b) => a - b),
    );
  }

  function failValidation(message: string) {
    setFormError(message);
    window.requestAnimationFrame(() => {
      topErrorRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }

  async function handleSubmit(targetStatus: "draft" | "active") {
    setFormError(null);
    setBuyScopeError(null);
    setGetScopeError(null);

    if (!name.trim()) {
      failValidation("Promotion name is required.");
      return;
    }

    // Validate offer mechanics
    let resolvedDiscountType: DiscountType | null = null;
    let resolvedDiscountAmountPaise: number | null = null;
    let resolvedGetDiscountBps = Math.round(
      Math.max(0, Math.min(100, Number(getDiscountPct) || 0)) * 100,
    );
    let parsedBuyQty = Math.max(1, Number(buyQty) || 1);
    const parsedGetQty = Math.max(1, Number(getQty) || 1);
    let slabPayload: unknown = null;

    if (promoType === "discount" || promoType === "happy_hour") {
      const numericVal = Number(discountValue);
      resolvedDiscountType = discountType;
      if (!Number.isFinite(numericVal) || numericVal <= 0) {
        failValidation(
          discountType === "percent"
            ? "Enter a discount percentage greater than 0%."
            : "Enter a fixed discount amount greater than ₹0.",
        );
        return;
      }
      if (discountType === "percent") {
        if (numericVal > 100) {
          failValidation("Discount percentage cannot exceed 100%.");
          return;
        }
        resolvedGetDiscountBps = Math.round(numericVal * 100);
        resolvedDiscountAmountPaise = null;
      } else {
        resolvedGetDiscountBps = 0;
        resolvedDiscountAmountPaise = Math.round(numericVal * 100);
      }
    } else if (promoType === "bogo" || promoType === "buy_x_get_y") {
      if (parsedBuyQty < 1 || parsedGetQty < 1) {
        failValidation("Buy Qty and Get Qty must both be at least 1.");
        return;
      }
      if (resolvedGetDiscountBps <= 0) {
        failValidation("Discount on Y (%) must be between 1% and 100%.");
        return;
      }
    } else if (promoType === "slab_discount") {
      const built = slabRows
        .map((r) => {
          const tier: Record<string, number> = {};
          const mq = Number(r.minQty);
          const mr = Number(r.minRupees);
          const v = Number(r.value);
          if (Number.isFinite(mq) && mq > 0) tier.min_qty = mq;
          if (Number.isFinite(mr) && mr > 0) tier.min_paise = Math.round(mr * 100);
          if (r.mode === "flat" && Number.isFinite(v) && v > 0) {
            tier.discount_paise = Math.round(v * 100);
          } else if (Number.isFinite(v) && v > 0) {
            tier.discount_pct = Math.min(100, v);
          }
          return tier;
        })
        .filter((t) => (t.min_qty || t.min_paise) && (t.discount_pct || t.discount_paise));
      if (built.length === 0) {
        failValidation("Add at least one valid slab tier (min qty or min spend + discount).");
        return;
      }
      slabPayload = built;
    } else if (promoType === "bundle_price") {
      parsedBuyQty = Math.max(2, Number(buyQty) || 2);
      const bp = Number(bundlePriceRupees);
      if (!Number.isFinite(bp) || bp <= 0) {
        failValidation("Enter a positive combo bundle price in ₹.");
        return;
      }
      slabPayload = { bundle_price_paise: Math.round(bp * 100) };
    } else if (promoType === "cart_threshold_freebie") {
      const minCartVal = Number(minCartRupees);
      if (!Number.isFinite(minCartVal) || minCartVal <= 0) {
        failValidation("Enter a positive minimum cart threshold in ₹ for the freebie.");
        return;
      }
      if (resolvedGetDiscountBps <= 0) {
        failValidation("Discount on gift (%) must be between 1% and 100%.");
        return;
      }
    }

    // Validate date & time schedule
    if (startsAt && endsAt && endsAt < startsAt) {
      failValidation("End date must be on or after the start date.");
      return;
    }
    if (restrictHours) {
      const hasStart = Boolean(startTime.trim());
      const hasEnd = Boolean(endTime.trim());
      if (promoType === "happy_hour" && (!hasStart || !hasEnd)) {
        failValidation("Happy Hour requires both a start time and an end time in Step 3.");
        return;
      }
      if (hasStart !== hasEnd) {
        failValidation("Please pick both a start time and an end time for the active hours window.");
        return;
      }
    }

    // Validate product scopes
    const usesBuyScope = promoType !== "cart_threshold_freebie";
    const usesGetScope =
      promoType === "buy_x_get_y" || promoType === "cart_threshold_freebie";

    let firstScopeErr: string | null = null;
    if (
      usesBuyScope &&
      (buyScope === "item" || buyScope === "category" || buyScope === "brand") &&
      buyTargetIds.length === 0
    ) {
      const msg = `Please select at least one ${scopeNounSingular(buyScope)}, or switch to 'All products'.`;
      setBuyScopeError(msg);
      firstScopeErr = msg;
    }

    if (
      usesGetScope &&
      (getScope === "item" || getScope === "category" || getScope === "brand") &&
      getTargetIds.length === 0
    ) {
      const msg = `Please select at least one ${scopeNounSingular(getScope)} for the reward, or choose another scope.`;
      setGetScopeError(msg);
      if (!firstScopeErr) firstScopeErr = msg;
    }

    if (firstScopeErr) {
      failValidation(firstScopeErr);
      return;
    }

    const effectiveBuyScope: PromoScope =
      promoType === "cart_threshold_freebie" ? "any" : buyScope;
    const effectiveBuyTargets =
      effectiveBuyScope === "any" || effectiveBuyScope === "same" ? null : buyTargetIds;

    const effectiveGetScope: PromoScope =
      promoType === "buy_x_get_y"
        ? getScope
        : promoType === "cart_threshold_freebie"
          ? getScope === "same"
            ? "any"
            : getScope
          : "same";
    const effectiveGetTargets =
      effectiveGetScope === "any" || effectiveGetScope === "same" ? null : getTargetIds;

    // Empty or all locations => store_ids: null (all stores & warehouses)
    const effectiveStoreIds = allLocationsEffective ? null : selectedStoreIds;

    const parsedMinCartPaise = minCartRupees.trim()
      ? Math.max(0, Math.round((Number(minCartRupees) || 0) * 100))
      : 0;
    const parsedMinItems =
      minItemCount.trim() && Number(minItemCount) > 0
        ? Math.floor(Number(minItemCount))
        : null;
    const parsedMaxDiscPaise =
      maxDiscountRupees.trim() && Number(maxDiscountRupees) > 0
        ? Math.round(Number(maxDiscountRupees) * 100)
        : null;
    const parsedMaxRedemptions =
      maxRedemptions.trim() && Number(maxRedemptions) > 0
        ? Math.floor(Number(maxRedemptions))
        : null;
    const parsedPerCustomerLimit =
      perCustomerLimit.trim() && Number(perCustomerLimit) > 0
        ? Math.floor(Number(perCustomerLimit))
        : null;

    const payload = {
      name: name.trim(),
      description: description.trim() ? description.trim() : null,
      code: code.trim() ? code.trim().toUpperCase() : null,
      promo_type: promoType,
      status: targetStatus,
      is_active: targetStatus === "active",
      discount_type: resolvedDiscountType,
      discount_amount_paise: resolvedDiscountAmountPaise,
      channels,
      store_ids: effectiveStoreIds,
      buy_scope: effectiveBuyScope,
      buy_target_ids: effectiveBuyTargets,
      buy_qty: parsedBuyQty,
      get_scope: effectiveGetScope,
      get_target_ids: effectiveGetTargets,
      get_qty: parsedGetQty,
      get_discount_bps: resolvedGetDiscountBps,
      slab_tiers_json: slabPayload,
      min_cart_paise: parsedMinCartPaise,
      min_item_count: parsedMinItems,
      max_discount_paise: parsedMaxDiscPaise,
      max_redemptions: parsedMaxRedemptions,
      per_customer_limit: parsedPerCustomerLimit,
      days_of_week: restrictHours && daysOfWeek.length > 0 ? daysOfWeek : null,
      start_time: restrictHours && startTime.trim() ? startTime.trim() : null,
      end_time: restrictHours && endTime.trim() ? endTime.trim() : null,
      starts_at: startsAt.trim() || null,
      ends_at: endsAt.trim() || null,
      priority: Math.max(1, Math.min(1000, parseInt(priority, 10) || 10)),
      stackable,
    };

    setSavingAction(targetStatus);
    try {
      if (mode === "edit" && promotionId) {
        await apiJson(`/api/v1/promotions/${encodeURIComponent(promotionId)}`, {
          method: "PUT",
          body: payload,
        });
        notify.success(
          targetStatus === "draft"
            ? `Saved "${name.trim()}" as draft.`
            : `Updated and activated "${name.trim()}".`,
        );
      } else {
        await apiJson("/api/v1/promotions", {
          method: "POST",
          body: payload,
        });
        notify.success(
          targetStatus === "draft"
            ? `Saved "${name.trim()}" as draft.`
            : `Created and activated "${name.trim()}".`,
        );
      }
      router.push("/online-store/promotions");
    } catch (err) {
      failValidation(err instanceof Error ? err.message : "Failed to save promotion.");
    } finally {
      setSavingAction(null);
    }
  }

  /* ------------------------ Live Preview Computation ------------------------ */

  const previewHero = useMemo((): { primary: string; suffix?: string } => {
    const valNum = Number(discountValue);
    const pctVal = Math.max(0, Math.min(100, Number(getDiscountPct) || 0));
    const bQty = Math.max(1, Number(buyQty) || 1);
    const gQty = Math.max(1, Number(getQty) || 1);

    if (promoType === "discount" || promoType === "happy_hour") {
      if (discountType === "fixed") {
        const amt = Number.isFinite(valNum) && valNum > 0 ? formatRupeesNumber(valNum) : "0";
        return { primary: `₹${amt}`, suffix: "OFF" };
      }
      const pct = Number.isFinite(valNum) && valNum > 0 ? formatPercentNumber(valNum) : "0";
      return { primary: `${pct}%`, suffix: "OFF" };
    }
    if (promoType === "bogo" || promoType === "buy_x_get_y") {
      return {
        primary: `BUY ${bQty} GET ${gQty}`,
        suffix: pctVal === 100 ? "FREE" : `${formatPercentNumber(pctVal)}% OFF`,
      };
    }
    if (promoType === "slab_discount") {
      const firstValid = slabRows.find(
        (r) => (Number(r.minQty) > 0 || Number(r.minRupees) > 0) && Number(r.value) > 0,
      );
      if (firstValid) {
        const cond =
          Number(firstValid.minQty) > 0
            ? `BUY ${firstValid.minQty}+`
            : `₹${formatRupeesNumber(Number(firstValid.minRupees))}+`;
        const save =
          firstValid.mode === "flat"
            ? `SAVE ₹${formatRupeesNumber(Number(firstValid.value))}`
            : `SAVE ${formatPercentNumber(Number(firstValid.value))}%`;
        return { primary: cond, suffix: save };
      }
      return { primary: "TIERED", suffix: "SLAB" };
    }
    if (promoType === "bundle_price") {
      const bp = Number(bundlePriceRupees) > 0 ? formatRupeesNumber(Number(bundlePriceRupees)) : "0";
      return { primary: `ANY ${Math.max(2, bQty)}`, suffix: `FOR ₹${bp}` };
    }
    // cart_threshold_freebie
    const minSpend = Number(minCartRupees) > 0 ? `ON ₹${formatRupeesNumber(Number(minCartRupees))}+` : undefined;
    return {
      primary: pctVal === 100 ? "FREE GIFT" : `${formatPercentNumber(pctVal)}% OFF GIFT`,
      suffix: minSpend,
    };
  }, [
    promoType,
    discountType,
    discountValue,
    buyQty,
    getQty,
    getDiscountPct,
    slabRows,
    bundlePriceRupees,
    minCartRupees,
  ]);

  const previewValidityText = useMemo(() => {
    if (!startsAt && !endsAt) return "Always";
    if (startsAt && endsAt) {
      return `${formatIsoDatePretty(startsAt)} → ${formatIsoDatePretty(endsAt)}`;
    }
    if (startsAt) return `From ${formatIsoDatePretty(startsAt)}`;
    return `Until ${formatIsoDatePretty(endsAt)}`;
  }, [startsAt, endsAt]);

  const previewHoursText = useMemo(() => {
    if (!restrictHours) return null;
    const timePart =
      startTime && endTime
        ? `${formatTime12h(startTime)} – ${formatTime12h(endTime)}`
        : "Select hours";
    const daysPart =
      daysOfWeek.length === 0 || daysOfWeek.length === 7
        ? "Every day"
        : DAY_LABELS.filter((d) => daysOfWeek.includes(d.id))
            .map((d) => d.short)
            .join(", ");
    return { timePart, daysPart };
  }, [restrictHours, startTime, endTime, daysOfWeek]);

  const previewScopeSummary = useMemo(() => {
    if (promoType === "cart_threshold_freebie") {
      return resolveScopeTargetsSummary(
        getScope === "same" ? "any" : getScope,
        getTargetIds,
        targetLookups,
      );
    }
    return resolveScopeTargetsSummary(buyScope, buyTargetIds, targetLookups);
  }, [promoType, buyScope, buyTargetIds, getScope, getTargetIds, targetLookups]);

  const previewLimitsText = useMemo(() => {
    const parts: string[] = [];
    if (maxRedemptions.trim() && Number(maxRedemptions) > 0) {
      parts.push(`Max ${Number(maxRedemptions).toLocaleString("en-IN")} total`);
    }
    if (perCustomerLimit.trim() && Number(perCustomerLimit) > 0) {
      parts.push(`${Number(perCustomerLimit)}/customer`);
    }
    return parts.length > 0 ? parts.join(" · ") : "Unlimited";
  }, [maxRedemptions, perCustomerLimit]);

  const previewChannelsText = useMemo(() => {
    if (channels.includes("all")) return "All channels";
    return channels.map(formatChannelLabel).join(", ");
  }, [channels]);

  const selectedLocationsList = useMemo(
    () =>
      selectedStoreIds
        .map((id) => locationsById.get(id))
        .filter((l): l is StoreLocation => Boolean(l)),
    [selectedStoreIds, locationsById],
  );

  const previewBadgeStatus: PromoStatus = mode === "edit" ? currentStatus : "active";

  /* -------------------------- Loading / Error State ------------------------- */

  if (loadingPromo) {
    return (
      <div className="mx-auto max-w-6xl space-y-5 py-2">
        <div className="flex items-center justify-between">
          <div className="space-y-2">
            <div className="h-4 w-36 animate-pulse rounded-lg bg-surface-muted" />
            <div className="h-7 w-52 animate-pulse rounded-xl bg-surface-muted" />
          </div>
          <div className="flex gap-2">
            <div className="h-9.5 w-24 animate-pulse rounded-xl bg-surface-muted" />
            <div className="h-9.5 w-32 animate-pulse rounded-xl bg-surface-muted" />
          </div>
        </div>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="space-y-4">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-48 animate-pulse rounded-2xl border border-line bg-surface" />
            ))}
          </div>
          <div className="space-y-4">
            <div className="h-40 animate-pulse rounded-2xl bg-surface-muted" />
            <div className="h-28 animate-pulse rounded-2xl border border-line bg-surface" />
            <div className="h-32 animate-pulse rounded-2xl border border-line bg-surface" />
          </div>
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="mx-auto max-w-3xl space-y-4 py-6">
        <Link
          href="/online-store/promotions"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted transition hover:text-ink"
        >
          <ArrowLeft className="size-3.5" />
          Back to Promotions
        </Link>
        <ErrorStateBanner title="Could not load promotion" message={loadError} />
      </div>
    );
  }

  /* ------------------------------ Card 2 Copy ------------------------------- */

  const card2Header = (() => {
    switch (promoType) {
      case "discount":
        return {
          title: "Discount value",
          subtitle: "How much to take off the cart or eligible items.",
        };
      case "happy_hour":
        return {
          title: "Happy hour discount",
          subtitle: "Discount applied automatically during the scheduled hours in Step 3.",
        };
      case "bogo":
        return {
          title: "BOGO offer rules",
          subtitle: "Buy X units and get Y units free or discounted from the same pool.",
        };
      case "buy_x_get_y":
        return {
          title: "Buy X Get Y offer rules",
          subtitle: "Configure qualifying buy quantity, reward quantity, and reward items.",
        };
      case "slab_discount":
        return {
          title: "Quantity / spend slab tiers",
          subtitle: "Progressive tiers that reward larger orders automatically.",
        };
      case "bundle_price":
        return {
          title: "Combo / bundle price",
          subtitle: "Fixed combo price when shoppers mix & match N qualifying items.",
        };
      case "cart_threshold_freebie":
        return {
          title: "Threshold gift rules",
          subtitle: "Unlock a free or discounted gift item when cart total meets threshold.",
        };
    }
  })();

  const scopeCards: Array<{
    value: Exclude<PromoScope, "same">;
    title: string;
    desc: string;
    icon: typeof LayoutGrid;
  }> = [
    {
      value: "any",
      title: "All products",
      desc: "Applies to every item in the cart.",
      icon: LayoutGrid,
    },
    {
      value: "category",
      title: "Specific categories",
      desc: "Categories & subcategories.",
      icon: FolderTree,
    },
    {
      value: "brand",
      title: "Specific brands",
      desc: "Select one or more brands.",
      icon: Tag,
    },
    {
      value: "item",
      title: "Specific products",
      desc: "Search any product in your catalog.",
      icon: Package,
    },
  ];

  const isBusy = savingAction !== null;

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-16">
      {/* Top Action Header Bar */}
      <header className="flex flex-col gap-4 border-b border-line pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0 space-y-1">
          <nav
            aria-label="Breadcrumb"
            className="flex items-center gap-1.5 text-xs font-medium text-muted"
          >
            <Link
              href="/online-store/promotions"
              className="transition hover:text-accent"
            >
              Promotions
            </Link>
            <ChevronRight className="size-3.5 text-faint" />
            <span className="text-ink">{mode === "edit" ? "Edit" : "Create"}</span>
          </nav>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-semibold tracking-tight text-ink sm:text-2xl">
              {mode === "edit" ? "Edit promotion" : "New promotion"}
            </h1>
            {mode === "edit" ? (
              <StatusBadge
                status={
                  currentStatus === "active"
                    ? "active"
                    : currentStatus === "draft"
                      ? "pending"
                      : "inactive"
                }
                label={
                  currentStatus === "active"
                    ? "Active"
                    : currentStatus === "draft"
                      ? "Draft"
                      : "Paused"
                }
              />
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/online-store/promotions"
            className="inline-flex h-9.5 items-center justify-center rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink transition hover:bg-surface-muted"
          >
            Cancel
          </Link>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handleSubmit("draft")}
            className="inline-flex h-9.5 items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink shadow-2xs transition hover:border-accent/40 hover:bg-surface-muted disabled:opacity-55"
          >
            {savingAction === "draft" ? (
              <Loader2 className="size-3.5 animate-spin text-accent" />
            ) : (
              <Save className="size-3.5 text-muted" />
            )}
            <span>Save as Draft</span>
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handleSubmit("active")}
            className="inline-flex h-9.5 items-center justify-center gap-1.5 rounded-xl bg-accent px-4.5 text-xs font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:opacity-55"
          >
            {savingAction === "active" ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Check className="size-4" />
            )}
            <span>Save &amp; Activate</span>
          </button>
        </div>
      </header>

      {/* Top Validation Banner */}
      {formError ? (
        <div ref={topErrorRef}>
          <ErrorStateBanner title="Please fix before saving" message={formError} />
        </div>
      ) : null}

      {/* 2-Column Studio Body */}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        {/* Left Column — 6 Numbered Step Cards */}
        <div className="space-y-5">
          {/* CARD 1 — BASICS */}
          <StepCard
            step={1}
            title="Basics"
            subtitle="Give the promotion a clear name and choose its type."
          >
            <div className="space-y-4">
              {/* Name */}
              <div>
                <label
                  htmlFor="promo-name-input"
                  className="mb-1.5 block text-xs font-semibold text-ink"
                >
                  <span className="text-rose-500">* </span>Name
                </label>
                <input
                  id="promo-name-input"
                  type="text"
                  required
                  maxLength={160}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Summer Weekend Special"
                  className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink outline-none transition placeholder:text-faint focus:border-accent focus:ring-2 focus:ring-accent/15"
                />
              </div>

              {/* Type Switcher + Optional Code */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <span className="mb-1.5 block text-xs font-semibold text-ink">
                    Promotion Type
                  </span>
                  <div
                    role="radiogroup"
                    aria-label="Promotion category"
                    className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-surface-muted/70 p-1"
                  >
                    <button
                      type="button"
                      role="radio"
                      aria-checked={isTopDiscount}
                      onClick={() => selectTopMode("discount")}
                      className={`inline-flex h-8.5 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition ${
                        isTopDiscount
                          ? "bg-accent text-accent-ink shadow-xs"
                          : "text-muted hover:text-ink"
                      }`}
                    >
                      <Percent className="size-3.5" />
                      <span>Discount</span>
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={!isTopDiscount}
                      onClick={() => selectTopMode("promotion")}
                      className={`inline-flex h-8.5 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition ${
                        !isTopDiscount
                          ? "bg-accent text-accent-ink shadow-xs"
                          : "text-muted hover:text-ink"
                      }`}
                    >
                      <Gift className="size-3.5" />
                      <span>Retail Promotion</span>
                    </button>
                  </div>
                  <p className="mt-1.5 text-[11px] text-muted">
                    {isTopDiscount
                      ? "Unconditional % or ₹ reduction that applies directly to the cart or selected items."
                      : "Multi-buy BOGO, Buy X Get Y, slabs, combos, happy hours, and threshold freebies."}
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="promo-code-input"
                    className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-ink"
                  >
                    <span>Code</span>
                    <span className="font-normal text-muted">Optional</span>
                  </label>
                  <input
                    id="promo-code-input"
                    type="text"
                    maxLength={40}
                    value={code}
                    onChange={(e) => setCode(e.target.value.toUpperCase().replace(/\s+/g, ""))}
                    placeholder="SUMMER15"
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 font-mono text-[13px] font-semibold uppercase tracking-wide text-ink outline-none transition placeholder:font-sans placeholder:font-normal placeholder:normal-case placeholder:tracking-normal placeholder:text-faint focus:border-accent focus:ring-2 focus:ring-accent/15"
                  />
                  <p className="mt-1.5 text-[11px] text-muted">
                    If set, customers must enter this code at checkout. Leave blank to auto-apply.
                  </p>
                </div>
              </div>

              {/* Retail Promotion Mechanic Picker (shown when Retail Promotion is selected) */}
              {!isTopDiscount ? (
                <div className="rounded-xl border border-line bg-bg/70 p-3.5">
                  <p className="mb-2.5 text-[11.5px] font-semibold text-ink">
                    Select Promotion Mechanic
                  </p>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {RETAIL_PROMO_TYPES.map((key) => {
                      const meta = PROMO_TYPE_META[key];
                      const active = promoType === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => handleSelectRetailMechanic(key)}
                          className={`flex flex-col justify-between rounded-xl border p-3 text-left transition ${
                            active
                              ? "border-accent bg-accent-soft/45 ring-1 ring-accent/25"
                              : "border-line bg-surface hover:border-accent/40"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`text-xs font-semibold ${
                                active ? "text-accent-strong" : "text-ink"
                              }`}
                            >
                              {meta.short}
                            </span>
                            <SelectionCheckCircle selected={active} />
                          </div>
                          <p className="mt-1.5 line-clamp-2 text-[11px] leading-snug text-muted">
                            {meta.desc}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {/* Description */}
              <div>
                <label
                  htmlFor="promo-description-input"
                  className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-ink"
                >
                  <span>Description</span>
                  <span className="font-normal text-muted">Optional</span>
                </label>
                <textarea
                  id="promo-description-input"
                  rows={2}
                  maxLength={500}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="A short note for staff or receipts."
                  className="w-full rounded-xl border border-line bg-surface px-3.5 py-2.5 text-xs text-ink outline-none transition placeholder:text-faint focus:border-accent focus:ring-2 focus:ring-accent/15"
                />
              </div>

              {/* Eligible Channels */}
              <div>
                <span className="mb-2 block text-xs font-semibold text-ink">
                  Eligible Channels
                </span>
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      ["all", "All Channels"],
                      ["pos", "POS"],
                      ["online", "Online Store"],
                      ["kiosk", "Kiosk"],
                    ] as const
                  ).map(([ch, label]) => {
                    const active = channels.includes(ch);
                    return (
                      <button
                        key={ch}
                        type="button"
                        onClick={() => toggleChannel(ch)}
                        className={`inline-flex h-8.5 items-center gap-1.5 rounded-xl border px-3.5 text-xs font-semibold transition ${
                          active
                            ? "border-accent bg-accent text-accent-ink shadow-2xs"
                            : "border-line bg-surface text-muted hover:border-accent/40 hover:text-ink"
                        }`}
                      >
                        {active ? <Check className="size-3.5" /> : null}
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </StepCard>

          {/* CARD 2 — DISCOUNT VALUE / OFFER MECHANICS */}
          <StepCard step={2} title={card2Header.title} subtitle={card2Header.subtitle}>
            {/* Direct % / ₹ Discount OR Happy Hour */}
            {promoType === "discount" || promoType === "happy_hour" ? (
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-12 md:items-end">
                  <div className="md:col-span-5">
                    <span className="mb-1.5 block text-xs font-semibold text-ink">
                      Discount type
                    </span>
                    <div
                      role="radiogroup"
                      aria-label="Discount type"
                      className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-surface-muted/70 p-1"
                    >
                      <button
                        type="button"
                        role="radio"
                        aria-checked={discountType === "percent"}
                        onClick={() => setDiscountType("percent")}
                        className={`inline-flex h-8.5 items-center justify-center gap-1 rounded-lg px-2.5 text-xs font-semibold transition ${
                          discountType === "percent"
                            ? "bg-accent text-accent-ink shadow-xs"
                            : "text-muted hover:text-ink"
                        }`}
                      >
                        <span>% Percentage</span>
                      </button>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={discountType === "fixed"}
                        onClick={() => setDiscountType("fixed")}
                        className={`inline-flex h-8.5 items-center justify-center gap-1 rounded-lg px-2.5 text-xs font-semibold transition ${
                          discountType === "fixed"
                            ? "bg-accent text-accent-ink shadow-xs"
                            : "text-muted hover:text-ink"
                        }`}
                      >
                        <span>₹ Fixed</span>
                      </button>
                    </div>
                  </div>

                  <div className="md:col-span-4">
                    <label
                      htmlFor="promo-discount-value"
                      className="mb-1.5 block text-xs font-semibold text-ink"
                    >
                      <span className="text-rose-500">* </span>Value
                    </label>
                    <div className="flex h-10 overflow-hidden rounded-xl border border-line bg-surface focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/15">
                      {discountType === "fixed" ? (
                        <span className="flex items-center border-r border-line bg-surface-muted/60 px-3 text-xs font-semibold text-muted">
                          ₹
                        </span>
                      ) : null}
                      <input
                        id="promo-discount-value"
                        type="number"
                        min={0}
                        max={discountType === "percent" ? 100 : undefined}
                        step="any"
                        value={discountValue}
                        onChange={(e) => setDiscountValue(e.target.value)}
                        placeholder={discountType === "percent" ? "15" : "100"}
                        className="h-full min-w-0 flex-1 bg-transparent px-3 text-[13px] font-semibold tabular-nums text-ink outline-none placeholder:font-normal placeholder:text-faint"
                      />
                      {discountType === "percent" ? (
                        <span className="flex items-center border-l border-line bg-surface-muted/60 px-3 text-xs font-semibold text-muted">
                          %
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="md:col-span-3">
                    <label
                      htmlFor="promo-max-cap"
                      className="mb-1.5 block text-xs font-semibold text-ink"
                    >
                      Max Cap (₹) <span className="font-normal text-muted">Opt.</span>
                    </label>
                    <div className="flex h-10 overflow-hidden rounded-xl border border-line bg-surface focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/15">
                      <span className="flex items-center border-r border-line bg-surface-muted/60 px-2.5 text-xs font-semibold text-muted">
                        ₹
                      </span>
                      <input
                        id="promo-max-cap"
                        type="number"
                        min={0}
                        step="any"
                        value={maxDiscountRupees}
                        onChange={(e) => setMaxDiscountRupees(e.target.value)}
                        placeholder="No cap"
                        className="h-full min-w-0 flex-1 bg-transparent px-2.5 text-xs font-medium tabular-nums text-ink outline-none placeholder:text-faint"
                      />
                    </div>
                  </div>
                </div>

                {promoType === "happy_hour" ? (
                  <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-300">
                    <Clock className="size-4 shrink-0" />
                    <span>
                      Configure the active Happy Hour days &amp; clock window in{" "}
                      <strong>Step 3 (Validity)</strong> below.
                    </span>
                  </div>
                ) : null}
              </div>
            ) : null}

            {/* BOGO & Buy X Get Y */}
            {promoType === "bogo" || promoType === "buy_x_get_y" ? (
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-ink">
                      <span className="text-rose-500">* </span>Buy Qty (X)
                    </label>
                    <input
                      type="number"
                      min={1}
                      step={1}
                      value={buyQty}
                      onChange={(e) => setBuyQty(e.target.value)}
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] font-semibold tabular-nums text-ink outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-ink">
                      <span className="text-rose-500">* </span>Get Qty (Y)
                    </label>
                    <input
                      type="number"
                      min={1}
                      step={1}
                      value={getQty}
                      onChange={(e) => setGetQty(e.target.value)}
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] font-semibold tabular-nums text-ink outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-ink">
                      Discount on Y (%) <span className="font-normal text-muted">100 = Free</span>
                    </label>
                    <div className="flex h-10 overflow-hidden rounded-xl border border-line bg-surface focus-within:border-accent">
                      <input
                        type="number"
                        min={1}
                        max={100}
                        step="any"
                        value={getDiscountPct}
                        onChange={(e) => setGetDiscountPct(e.target.value)}
                        className="h-full min-w-0 flex-1 bg-transparent px-3 text-[13px] font-semibold tabular-nums text-ink outline-none"
                      />
                      <span className="flex items-center border-l border-line bg-surface-muted/60 px-3 text-xs font-semibold text-muted">
                        %
                      </span>
                    </div>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-ink">
                      Max Cap (₹) <span className="font-normal text-muted">Opt.</span>
                    </label>
                    <div className="flex h-10 overflow-hidden rounded-xl border border-line bg-surface focus-within:border-accent">
                      <span className="flex items-center border-r border-line bg-surface-muted/60 px-2.5 text-xs font-semibold text-muted">
                        ₹
                      </span>
                      <input
                        type="number"
                        min={0}
                        step="any"
                        value={maxDiscountRupees}
                        onChange={(e) => setMaxDiscountRupees(e.target.value)}
                        placeholder="No cap"
                        className="h-full min-w-0 flex-1 bg-transparent px-2.5 text-xs font-medium tabular-nums text-ink outline-none placeholder:text-faint"
                      />
                    </div>
                  </div>
                </div>

                {promoType === "buy_x_get_y" ? (
                  <div className="space-y-3 rounded-xl border border-emerald-500/30 bg-emerald-50/30 p-4 dark:border-emerald-800/50 dark:bg-emerald-950/15">
                    <div>
                      <h3 className="text-xs font-semibold text-ink">
                        Reward Scope · What does the customer get ({Math.max(1, Number(getQty) || 1)}×)?
                      </h3>
                      <p className="mt-0.5 text-[11px] text-muted">
                        Choose whether the discounted Y item(s) come from the same qualifying pool (Step 4) or a specific reward catalog.
                      </p>
                    </div>
                    <RewardScopePicker
                      scope={getScope}
                      onScopeChange={(next) => {
                        setGetScope(next);
                        setGetScopeError(null);
                      }}
                      selectedIds={getTargetIds}
                      onSelectedIdsChange={(next) => {
                        setGetTargetIds(next);
                        if (next.length > 0) setGetScopeError(null);
                      }}
                      includeSameOption
                      sameOptionLabel="Same qualifying items"
                      sameOptionHint="Customer receives the discount on the exact same qualifying pool selected in Step 4."
                      anyOptionHint="Customer can receive the reward on any item in the store."
                      categories={categories}
                      brands={brands}
                      initialProducts={initialProducts}
                      productCache={productCache}
                      onMergeProducts={mergeProductsIntoCache}
                      activeStoreId={activeStoreId}
                      catalogLoading={catalogLoading}
                      totalCatalogProducts={totalCatalogProducts}
                      errorMessage={getScopeError}
                    />
                  </div>
                ) : null}
              </div>
            ) : null}

            {/* Quantity / Spend Slab Tiers */}
            {promoType === "slab_discount" ? (
              <div className="space-y-4">
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-ink">Slab Tiers</span>
                    <button
                      type="button"
                      onClick={() =>
                        setSlabRows((prev) => [
                          ...prev,
                          { minQty: "", minRupees: "", mode: "pct", value: "15" },
                        ])
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-accent-soft px-2.5 py-1 text-xs font-semibold text-accent-strong transition hover:opacity-90"
                    >
                      <Plus className="size-3.5" />
                      Add Tier
                    </button>
                  </div>

                  <div className="hidden grid-cols-12 gap-2 px-1 text-[11px] font-medium text-muted sm:grid">
                    <span className="col-span-3">Min Qty</span>
                    <span className="col-span-3">Or Min Spend (₹)</span>
                    <span className="col-span-3">Discount Mode</span>
                    <span className="col-span-2">Value</span>
                    <span className="col-span-1" />
                  </div>

                  {slabRows.map((row, idx) => (
                    <div
                      key={idx}
                      className="grid grid-cols-2 items-center gap-2 rounded-xl border border-line/80 bg-bg/50 p-2.5 sm:grid-cols-12 sm:border-0 sm:bg-transparent sm:p-0"
                    >
                      <input
                        type="number"
                        min={0}
                        placeholder="Min Qty (e.g. 3)"
                        value={row.minQty}
                        onChange={(e) =>
                          setSlabRows((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, minQty: e.target.value } : r)),
                          )
                        }
                        className="h-9.5 rounded-xl border border-line bg-surface px-3 text-xs tabular-nums text-ink outline-none focus:border-accent sm:col-span-3"
                      />
                      <input
                        type="number"
                        min={0}
                        placeholder="Or Min ₹"
                        value={row.minRupees}
                        onChange={(e) =>
                          setSlabRows((prev) =>
                            prev.map((r, i) =>
                              i === idx ? { ...r, minRupees: e.target.value } : r,
                            ),
                          )
                        }
                        className="h-9.5 rounded-xl border border-line bg-surface px-3 text-xs tabular-nums text-ink outline-none focus:border-accent sm:col-span-3"
                      />
                      <select
                        value={row.mode}
                        onChange={(e) =>
                          setSlabRows((prev) =>
                            prev.map((r, i) =>
                              i === idx ? { ...r, mode: e.target.value as "pct" | "flat" } : r,
                            ),
                          )
                        }
                        className="h-9.5 rounded-xl border border-line bg-surface px-2.5 text-xs font-medium text-ink outline-none focus:border-accent sm:col-span-3"
                      >
                        <option value="pct">% Off</option>
                        <option value="flat">₹ Flat Off</option>
                      </select>
                      <div className="flex items-center gap-1.5 sm:col-span-3">
                        <input
                          type="number"
                          min={0}
                          step="any"
                          placeholder="Value"
                          value={row.value}
                          onChange={(e) =>
                            setSlabRows((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, value: e.target.value } : r)),
                            )
                          }
                          className="h-9.5 min-w-0 flex-1 rounded-xl border border-line bg-surface px-3 text-xs font-semibold tabular-nums text-ink outline-none focus:border-accent"
                        />
                        <button
                          type="button"
                          disabled={slabRows.length <= 1}
                          onClick={() => setSlabRows((prev) => prev.filter((_, i) => i !== idx))}
                          aria-label={`Remove tier ${idx + 1}`}
                          className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl text-rose-500 transition hover:bg-rose-50 disabled:opacity-30 dark:hover:bg-rose-950/40"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="max-w-xs">
                  <label className="mb-1.5 block text-xs font-semibold text-ink">
                    Maximum Discount Cap (₹) <span className="font-normal text-muted">Optional</span>
                  </label>
                  <div className="flex h-10 overflow-hidden rounded-xl border border-line bg-surface focus-within:border-accent">
                    <span className="flex items-center border-r border-line bg-surface-muted/60 px-3 text-xs font-semibold text-muted">
                      ₹
                    </span>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={maxDiscountRupees}
                      onChange={(e) => setMaxDiscountRupees(e.target.value)}
                      placeholder="No cap"
                      className="h-full min-w-0 flex-1 bg-transparent px-3 text-xs tabular-nums text-ink outline-none placeholder:text-faint"
                    />
                  </div>
                </div>
              </div>
            ) : null}

            {/* Combo / Bundle Price */}
            {promoType === "bundle_price" ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-ink">
                    <span className="text-rose-500">* </span>Bundle Qty
                  </label>
                  <input
                    type="number"
                    min={2}
                    step={1}
                    value={buyQty}
                    onChange={(e) => setBuyQty(e.target.value)}
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] font-semibold tabular-nums text-ink outline-none focus:border-accent"
                  />
                  <p className="mt-1 text-[11px] text-muted">Minimum 2 items per combo.</p>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-ink">
                    <span className="text-rose-500">* </span>Fixed Combo Price (₹)
                  </label>
                  <div className="flex h-10 overflow-hidden rounded-xl border border-line bg-surface focus-within:border-accent">
                    <span className="flex items-center border-r border-line bg-surface-muted/60 px-3 text-xs font-semibold text-muted">
                      ₹
                    </span>
                    <input
                      type="number"
                      min={1}
                      step="any"
                      value={bundlePriceRupees}
                      onChange={(e) => setBundlePriceRupees(e.target.value)}
                      placeholder="199"
                      className="h-full min-w-0 flex-1 bg-transparent px-3 text-[13px] font-semibold tabular-nums text-ink outline-none"
                    />
                  </div>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-ink">
                    Max Discount Cap (₹) <span className="font-normal text-muted">Opt.</span>
                  </label>
                  <div className="flex h-10 overflow-hidden rounded-xl border border-line bg-surface focus-within:border-accent">
                    <span className="flex items-center border-r border-line bg-surface-muted/60 px-3 text-xs font-semibold text-muted">
                      ₹
                    </span>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={maxDiscountRupees}
                      onChange={(e) => setMaxDiscountRupees(e.target.value)}
                      placeholder="No cap"
                      className="h-full min-w-0 flex-1 bg-transparent px-3 text-xs tabular-nums text-ink outline-none placeholder:text-faint"
                    />
                  </div>
                </div>
              </div>
            ) : null}

            {/* Cart Threshold Freebie */}
            {promoType === "cart_threshold_freebie" ? (
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-ink">
                      <span className="text-rose-500">* </span>Min Cart Threshold (₹)
                    </label>
                    <div className="flex h-10 overflow-hidden rounded-xl border border-line bg-surface focus-within:border-accent">
                      <span className="flex items-center border-r border-line bg-surface-muted/60 px-3 text-xs font-semibold text-muted">
                        ₹
                      </span>
                      <input
                        type="number"
                        min={1}
                        step="any"
                        value={minCartRupees}
                        onChange={(e) => setMinCartRupees(e.target.value)}
                        placeholder="999"
                        className="h-full min-w-0 flex-1 bg-transparent px-3 text-[13px] font-semibold tabular-nums text-ink outline-none"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-ink">
                      <span className="text-rose-500">* </span>Gift Qty
                    </label>
                    <input
                      type="number"
                      min={1}
                      step={1}
                      value={getQty}
                      onChange={(e) => setGetQty(e.target.value)}
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] font-semibold tabular-nums text-ink outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-ink">
                      Gift Discount (%) <span className="font-normal text-muted">100 = Free</span>
                    </label>
                    <div className="flex h-10 overflow-hidden rounded-xl border border-line bg-surface focus-within:border-accent">
                      <input
                        type="number"
                        min={1}
                        max={100}
                        step="any"
                        value={getDiscountPct}
                        onChange={(e) => setGetDiscountPct(e.target.value)}
                        className="h-full min-w-0 flex-1 bg-transparent px-3 text-[13px] font-semibold tabular-nums text-ink outline-none"
                      />
                      <span className="flex items-center border-l border-line bg-surface-muted/60 px-3 text-xs font-semibold text-muted">
                        %
                      </span>
                    </div>
                  </div>
                </div>

                <div className="space-y-3 rounded-xl border border-emerald-500/30 bg-emerald-50/30 p-4 dark:border-emerald-800/50 dark:bg-emerald-950/15">
                  <div>
                    <h3 className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                      <Gift className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                      Free / Discounted Gift Item Scope
                    </h3>
                    <p className="mt-0.5 text-[11px] text-muted">
                      Pick which gift items get unlocked once the cart reaches the threshold above.
                    </p>
                  </div>
                  <RewardScopePicker
                    scope={getScope === "same" ? "any" : getScope}
                    onScopeChange={(next) => {
                      setGetScope(next);
                      setGetScopeError(null);
                    }}
                    selectedIds={getTargetIds}
                    onSelectedIdsChange={(next) => {
                      setGetTargetIds(next);
                      if (next.length > 0) setGetScopeError(null);
                    }}
                    anyOptionHint="The cheapest eligible item in the shopper's cart gets unlocked as the gift."
                    categories={categories}
                    brands={brands}
                    initialProducts={initialProducts}
                    productCache={productCache}
                    onMergeProducts={mergeProductsIntoCache}
                    activeStoreId={activeStoreId}
                    catalogLoading={catalogLoading}
                    totalCatalogProducts={totalCatalogProducts}
                    errorMessage={getScopeError}
                  />
                </div>
              </div>
            ) : null}
          </StepCard>

          {/* CARD 3 — VALIDITY */}
          <StepCard step={3} title="Validity" subtitle="When the promotion is honored.">
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-ink">
                    <span>Starts at</span>
                    <span className="font-normal text-muted">Optional</span>
                  </label>
                  <DatePicker
                    value={startsAt}
                    onChange={setStartsAt}
                    placeholder="Select date"
                    triggerClassName="h-10 w-full rounded-xl border-line text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-ink">
                    <span>Ends at</span>
                    <span className="font-normal text-muted">Optional</span>
                  </label>
                  <DatePicker
                    value={endsAt}
                    onChange={setEndsAt}
                    placeholder="Select date"
                    triggerClassName="h-10 w-full rounded-xl border-line text-xs"
                  />
                </div>
              </div>

              {/* Restrict to specific hours toggle */}
              <div className="space-y-3 pt-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="restrict-hours-toggle"
                    className="inline-flex cursor-pointer items-center gap-2.5 text-xs font-semibold text-ink"
                  >
                    <ToggleSwitch
                      id="restrict-hours-toggle"
                      checked={restrictHours}
                      onChange={(next) => {
                        setRestrictHours(next);
                        if (next && !startTime && !endTime) {
                          setStartTime("15:00");
                          setEndTime("18:00");
                        }
                      }}
                      disabled={promoType === "happy_hour"}
                      label="Restrict to specific hours of the day"
                    />
                    <span>Restrict to specific hours of the day</span>
                  </label>
                  {promoType === "happy_hour" ? (
                    <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10.5px] font-semibold text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-300">
                      Always active for Happy Hour
                    </span>
                  ) : null}
                </div>

                {restrictHours ? (
                  <div className="space-y-4 rounded-xl border border-line bg-bg/70 p-4">
                    <div>
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-ink">
                          Active Days of Week{" "}
                          <span className="font-normal text-muted">(None = Every day)</span>
                        </span>
                        {daysOfWeek.length > 0 ? (
                          <button
                            type="button"
                            onClick={() => setDaysOfWeek([])}
                            className="text-[11px] font-semibold text-accent hover:underline"
                          >
                            Every day
                          </button>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {DAY_LABELS.map((d) => {
                          const active = daysOfWeek.includes(d.id);
                          return (
                            <button
                              key={d.id}
                              type="button"
                              onClick={() => toggleDay(d.id)}
                              className={`h-8.5 min-w-11 rounded-xl border px-3 text-xs font-semibold transition ${
                                active
                                  ? "border-accent bg-accent text-accent-ink shadow-2xs"
                                  : "border-line bg-surface text-muted hover:border-accent/40 hover:text-ink"
                              }`}
                            >
                              {d.short}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <label className="mb-1.5 block text-xs font-semibold text-ink">
                          Start Time
                        </label>
                        <TimePicker
                          value={startTime}
                          onChange={setStartTime}
                          placeholder="Start time"
                        />
                      </div>
                      <div>
                        <label className="mb-1.5 block text-xs font-semibold text-ink">
                          End Time
                        </label>
                        <TimePicker
                          value={endTime}
                          onChange={setEndTime}
                          placeholder="End time"
                        />
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          </StepCard>

          {/* CARD 4 — CONDITIONS */}
          <StepCard
            step={4}
            title="Conditions"
            subtitle="Minimum requirements and catalog scope before the promotion kicks in."
          >
            <div className="space-y-5">
              {/* Minimum Cart Total & Minimum Item Count */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="promo-min-cart"
                    className="mb-1.5 block text-xs font-semibold text-ink"
                  >
                    Minimum cart total (₹)
                  </label>
                  <div className="flex h-10 overflow-hidden rounded-xl border border-line bg-surface focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/15">
                    <span className="flex items-center border-r border-line bg-surface-muted/60 px-3 text-xs font-semibold text-muted">
                      ₹
                    </span>
                    <input
                      id="promo-min-cart"
                      type="number"
                      min={0}
                      step="any"
                      value={minCartRupees}
                      onChange={(e) => setMinCartRupees(e.target.value)}
                      placeholder="0.00"
                      className="h-full min-w-0 flex-1 bg-transparent px-3 text-xs font-medium tabular-nums text-ink outline-none placeholder:text-faint"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="promo-min-items"
                    className="mb-1.5 block text-xs font-semibold text-ink"
                  >
                    Minimum item count
                  </label>
                  <input
                    id="promo-min-items"
                    type="number"
                    min={0}
                    step={1}
                    value={minItemCount}
                    onChange={(e) => setMinItemCount(e.target.value)}
                    placeholder="0"
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-xs font-medium tabular-nums text-ink outline-none transition placeholder:text-faint focus:border-accent focus:ring-2 focus:ring-accent/15"
                  />
                </div>
              </div>

              {/* Product Scope Selector Cards */}
              {promoType === "cart_threshold_freebie" ? (
                <div className="flex items-start gap-2.5 rounded-xl border border-line bg-bg/70 px-4 py-3 text-xs text-muted">
                  <Layers className="mt-0.5 size-4 shrink-0 text-accent" />
                  <span>
                    Cart Threshold Freebies qualify on the entire cart total above. Choose the
                    unlocked gift items in <strong>Step 2</strong>.
                  </span>
                </div>
              ) : (
                <div className="space-y-3.5">
                  <div>
                    <span className="block text-xs font-semibold text-ink">Product scope</span>
                    <p className="mt-0.5 text-[11px] text-muted">
                      {promoType === "buy_x_get_y"
                        ? "Choose which products count toward the qualifying Buy X requirement."
                        : "Choose whether this offer applies across all items or specific parts of your catalog."}
                    </p>
                  </div>

                  <div
                    role="radiogroup"
                    aria-label="Product scope"
                    className="grid grid-cols-1 gap-2.5 sm:grid-cols-2"
                  >
                    {scopeCards.map((card) => {
                      const Icon = card.icon;
                      const active = buyScope === card.value;
                      return (
                        <button
                          key={card.value}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => {
                            if (buyScope !== card.value) {
                              setBuyScope(card.value);
                              setBuyTargetIds([]);
                              setBuyScopeError(null);
                            }
                          }}
                          className={`flex items-center gap-3 rounded-xl border p-3.5 text-left transition ${
                            active
                              ? "border-accent bg-accent-soft/35 ring-1 ring-accent/25"
                              : "border-line bg-surface hover:border-accent/40"
                          }`}
                        >
                          <div
                            className={`flex size-9 shrink-0 items-center justify-center rounded-xl transition ${
                              active
                                ? "bg-accent text-accent-ink shadow-2xs"
                                : "bg-surface-muted text-muted"
                            }`}
                          >
                            <Icon className="size-4" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-semibold text-ink">{card.title}</p>
                            <p className="mt-0.5 text-[11px] text-muted">{card.desc}</p>
                          </div>
                          <SelectionCheckCircle selected={active} />
                        </button>
                      );
                    })}
                  </div>

                  {/* Expanded Visual Searchable Multi-Select Picker */}
                  {buyScope === "item" || buyScope === "category" || buyScope === "brand" ? (
                    <TargetPickerList
                      scope={buyScope}
                      selectedIds={buyTargetIds}
                      onSelectedIdsChange={(next) => {
                        setBuyTargetIds(next);
                        if (next.length > 0) setBuyScopeError(null);
                      }}
                      tone="accent"
                      categories={categories}
                      brands={brands}
                      initialProducts={initialProducts}
                      productCache={productCache}
                      onMergeProducts={mergeProductsIntoCache}
                      activeStoreId={activeStoreId}
                      catalogLoading={catalogLoading}
                      totalCatalogProducts={totalCatalogProducts}
                      errorMessage={buyScopeError}
                    />
                  ) : null}
                </div>
              )}
            </div>
          </StepCard>

          {/* CARD 5 — LOCATIONS (STORES & WAREHOUSES) */}
          <StepCard
            step={5}
            title="Locations"
            subtitle="Stores & warehouses where this promotion is honored."
            headerRight={
              locations.length > 0 ? (
                <div className="flex items-center gap-3">
                  {selectedStoreIds.length < locations.length ? (
                    <button
                      type="button"
                      onClick={() => setSelectedStoreIds(locations.map((l) => l.id))}
                      className="text-xs font-semibold text-accent hover:underline"
                    >
                      Select all
                    </button>
                  ) : null}
                  {selectedStoreIds.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => setSelectedStoreIds([])}
                      className="text-xs font-semibold text-muted hover:text-ink hover:underline"
                    >
                      Clear (All locations)
                    </button>
                  ) : null}
                </div>
              ) : null
            }
          >
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line/80 bg-bg/70 px-3.5 py-2 text-[11.5px]">
                <span className="text-muted">
                  {allLocationsEffective
                    ? "Leave none selected (or select all) to run across every store & warehouse."
                    : `Restricted to ${selectedStoreIds.length} of ${locations.length} location${locations.length === 1 ? "" : "s"}.`}
                </span>
                <span
                  className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                    allLocationsEffective
                      ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                      : "bg-accent-soft text-accent-strong"
                  }`}
                >
                  {allLocationsEffective ? "All locations" : `${selectedStoreIds.length} selected`}
                </span>
              </div>

              {locationsLoading ? (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {[1, 2].map((n) => (
                    <div
                      key={n}
                      className="h-16 animate-pulse rounded-xl border border-line bg-surface-muted/60"
                    />
                  ))}
                </div>
              ) : locations.length === 0 ? (
                <div className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-xs text-muted">
                  No stores or warehouses found. This promotion will apply across all active
                  locations.
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {locations.map((loc) => {
                    const selected = selectedStoreIds.includes(loc.id);
                    const isWh = isWarehouseLocation(loc);
                    const subtitleParts = [loc.city, loc.code].filter(Boolean);

                    return (
                      <button
                        key={loc.id}
                        type="button"
                        onClick={() => toggleLocation(loc.id)}
                        className={`flex items-center gap-3 rounded-xl border p-3.5 text-left transition ${
                          selected
                            ? "border-accent bg-accent-soft/35 ring-1 ring-accent/25"
                            : "border-line bg-surface hover:border-accent/40"
                        }`}
                      >
                        <div
                          className={`flex size-9 shrink-0 items-center justify-center rounded-xl transition ${
                            selected
                              ? "bg-accent text-accent-ink shadow-2xs"
                              : "bg-surface-muted text-muted"
                          }`}
                        >
                          {isWh ? <Warehouse className="size-4" /> : <Store className="size-4" />}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="truncate text-xs font-semibold text-ink">{loc.name}</p>
                            <span
                              className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${
                                isWh
                                  ? "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-900/60 dark:bg-violet-950/50 dark:text-violet-300"
                                  : "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900/60 dark:bg-sky-950/50 dark:text-sky-300"
                              }`}
                            >
                              {isWh ? "Dark Store / Warehouse" : "Retail Store"}
                            </span>
                          </div>
                          <p className="mt-0.5 truncate text-[11px] text-muted">
                            {subtitleParts.length > 0 ? subtitleParts.join(" · ") : "—"}
                          </p>
                        </div>

                        <SelectionCheckCircle selected={selected} />
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </StepCard>

          {/* CARD 6 — STACKING & LIMITS */}
          <StepCard
            step={6}
            title="Stacking & limits"
            subtitle="How this competes with other promotions, and how often it can be used."
          >
            <div className="space-y-5">
              {/* Priority + Stackable */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:items-start">
                <div>
                  <label
                    htmlFor="promo-priority"
                    className="mb-1.5 block text-xs font-semibold text-ink"
                  >
                    Priority
                  </label>
                  <input
                    id="promo-priority"
                    type="number"
                    min={1}
                    max={1000}
                    step={1}
                    value={priority}
                    onChange={(e) => setPriority(e.target.value)}
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold tabular-nums text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                  />
                  <p className="mt-1.5 text-[11px] text-muted">
                    Lower priority number runs first; best exclusive discount wins when overlapping.
                  </p>
                </div>

                <div>
                  <span className="mb-1.5 block text-xs font-semibold text-ink">Stackable</span>
                  <div className="flex min-h-10 items-center gap-3 rounded-xl border border-line bg-bg/50 px-3.5 py-2">
                    <ToggleSwitch
                      checked={stackable}
                      onChange={setStackable}
                      label="Stackable with other promotions"
                    />
                    <span className="text-xs font-medium text-ink">
                      {stackable
                        ? "Yes — can combine with other promotions"
                        : "No — exclusive (only this one wins)"}
                    </span>
                  </div>
                </div>
              </div>

              {/* Usage Limits */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="promo-max-redemptions"
                    className="mb-1.5 block text-xs font-semibold text-ink"
                  >
                    Total usage limit
                  </label>
                  <input
                    id="promo-max-redemptions"
                    type="number"
                    min={1}
                    step={1}
                    value={maxRedemptions}
                    onChange={(e) => setMaxRedemptions(e.target.value)}
                    placeholder="Unlimited"
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-xs font-medium tabular-nums text-ink outline-none transition placeholder:text-faint focus:border-accent focus:ring-2 focus:ring-accent/15"
                  />
                  <p className="mt-1.5 text-[11px] text-muted">
                    Leave blank for unlimited.
                    {mode === "edit" && redemptionCount > 0
                      ? ` (${redemptionCount.toLocaleString("en-IN")} used so far)`
                      : ""}
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="promo-per-customer"
                    className="mb-1.5 block text-xs font-semibold text-ink"
                  >
                    Per-customer limit
                  </label>
                  <input
                    id="promo-per-customer"
                    type="number"
                    min={1}
                    step={1}
                    value={perCustomerLimit}
                    onChange={(e) => setPerCustomerLimit(e.target.value)}
                    placeholder="Unlimited"
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-xs font-medium tabular-nums text-ink outline-none transition placeholder:text-faint focus:border-accent focus:ring-2 focus:ring-accent/15"
                  />
                  <p className="mt-1.5 text-[11px] text-muted">Leave blank for unlimited.</p>
                </div>
              </div>
            </div>
          </StepCard>
        </div>

        {/* Right Sticky Live Preview Sidebar */}
        <aside className="space-y-4 lg:sticky lg:top-6">
          {/* Dark Gradient Hero Preview Card */}
          <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-slate-950 via-indigo-950 to-violet-950 p-5 text-white shadow-lg ring-1 ring-white/10">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-10 -right-10 size-36 rounded-full bg-violet-500/30 blur-3xl"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-10 -left-10 size-28 rounded-full bg-indigo-500/20 blur-2xl"
            />

            <div className="relative">
              <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-indigo-200/75">
                Preview
              </p>

              <div className="mt-2.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <span className="text-3xl font-semibold tracking-tight tabular-nums text-white">
                  {previewHero.primary}
                </span>
                {previewHero.suffix ? (
                  <span className="text-xs font-semibold uppercase tracking-wider text-indigo-200/85">
                    {previewHero.suffix}
                  </span>
                ) : null}
              </div>

              <p
                className="mt-2.5 truncate text-sm font-semibold text-white/95"
                title={name.trim() || "Untitled promotion"}
              >
                {name.trim() || "Untitled promotion"}
              </p>

              {description.trim() ? (
                <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-indigo-100/75">
                  {description.trim()}
                </p>
              ) : null}

              <div className="mt-4 flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center rounded-md border border-white/15 bg-white/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-indigo-100">
                  {PROMO_TYPE_META[promoType].previewTag}
                </span>

                {code.trim() ? (
                  <span className="inline-flex items-center gap-1 rounded-md border border-amber-400/30 bg-amber-400/15 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide text-amber-200">
                    <Tag className="size-2.5" />
                    {code.trim().toUpperCase()}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-md border border-sky-400/25 bg-sky-400/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-sky-200">
                    <Zap className="size-2.5" />
                    Auto-apply
                  </span>
                )}

                <span
                  className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                    previewBadgeStatus === "active"
                      ? "border-emerald-400/30 bg-emerald-500/20 text-emerald-300"
                      : previewBadgeStatus === "draft"
                        ? "border-amber-400/30 bg-amber-500/20 text-amber-200"
                        : "border-slate-400/30 bg-slate-500/25 text-slate-200"
                  }`}
                >
                  {previewBadgeStatus}
                </span>
              </div>
            </div>
          </div>

          {/* Applies At Summary Card */}
          <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-ink">
                <MapPin className="size-3.5 text-accent" />
                <span>Applies at</span>
              </div>
              <span className="inline-flex min-w-6 items-center justify-center rounded-full border border-accent/25 bg-accent-soft px-2 py-0.5 text-[10.5px] font-semibold tabular-nums text-accent-strong">
                {allLocationsEffective ? "All" : selectedLocationsList.length}
              </span>
            </div>

            {allLocationsEffective ? (
              <p className="mt-2.5 text-xs text-muted">
                All stores &amp; warehouses
                {locations.length > 0 ? ` (${locations.length})` : ""}
              </p>
            ) : (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {selectedLocationsList.map((loc) => (
                  <span
                    key={loc.id}
                    className="inline-flex items-center gap-1 rounded-lg border border-line bg-bg px-2 py-0.5 text-[11px] font-medium text-ink"
                  >
                    {isWarehouseLocation(loc) ? (
                      <Warehouse className="size-3 text-violet-500" />
                    ) : (
                      <Store className="size-3 text-sky-500" />
                    )}
                    <span className="max-w-[190px] truncate">{loc.name}</span>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Validity Summary Card */}
          <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
            <div className="flex items-center gap-2 text-xs font-semibold text-ink">
              <Calendar className="size-3.5 text-accent" />
              <span>Validity</span>
            </div>
            <dl className="mt-2.5 space-y-1.5 text-xs">
              <div className="flex items-start justify-between gap-3">
                <dt className="text-muted">Window</dt>
                <dd className="text-right font-semibold text-ink">{previewValidityText}</dd>
              </div>
              {previewHoursText ? (
                <>
                  <div className="flex items-start justify-between gap-3">
                    <dt className="text-muted">Hours</dt>
                    <dd className="text-right font-semibold tabular-nums text-ink">
                      {previewHoursText.timePart}
                    </dd>
                  </div>
                  <div className="flex items-start justify-between gap-3">
                    <dt className="text-muted">Days</dt>
                    <dd className="text-right font-semibold text-ink">
                      {previewHoursText.daysPart}
                    </dd>
                  </div>
                </>
              ) : null}
            </dl>
          </div>

          {/* Conditions Summary Card */}
          <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
            <div className="flex items-center gap-2 text-xs font-semibold text-ink">
              <Filter className="size-3.5 text-accent" />
              <span>Conditions</span>
            </div>
            <dl className="mt-2.5 space-y-1.5 text-xs">
              <div className="flex items-start justify-between gap-3">
                <dt className="text-muted">Cart</dt>
                <dd className="text-right font-semibold tabular-nums text-ink">
                  {Number(minCartRupees) > 0
                    ? `₹${formatRupeesNumber(Number(minCartRupees))}+`
                    : "Any"}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-3">
                <dt className="text-muted">Items</dt>
                <dd className="text-right font-semibold tabular-nums text-ink">
                  {Number(minItemCount) > 0 ? `${Math.floor(Number(minItemCount))}+ items` : "Any"}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-3">
                <dt className="text-muted">
                  {promoType === "cart_threshold_freebie" ? "Gift" : "Scope"}
                </dt>
                <dd
                  className="max-w-[190px] truncate text-right font-semibold text-ink"
                  title={previewScopeSummary.tooltip}
                >
                  {previewScopeSummary.text}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-3">
                <dt className="text-muted">Channels</dt>
                <dd className="text-right font-semibold text-ink">{previewChannelsText}</dd>
              </div>
              <div className="flex items-start justify-between gap-3">
                <dt className="text-muted">Stacking</dt>
                <dd className="text-right font-semibold text-ink">
                  {stackable ? "Stackable" : "Exclusive"} · #{Math.max(1, parseInt(priority, 10) || 10)}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-3">
                <dt className="text-muted">Limits</dt>
                <dd className="text-right font-semibold tabular-nums text-ink">
                  {previewLimitsText}
                </dd>
              </div>
            </dl>
          </div>
        </aside>
      </div>

      {/* Sticky Bottom Save Bar */}
      <div className="sticky bottom-3 z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface/95 px-4 py-3 shadow-lg backdrop-blur-md">
        <div className="flex min-w-0 items-center gap-2.5 text-xs">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent-strong">
            <BadgePercent className="size-4" />
          </span>
          <div className="min-w-0">
            <p className="truncate font-semibold text-ink">
              {name.trim() || "Untitled promotion"}
            </p>
            <p className="truncate text-[11px] text-muted">
              {previewHero.primary}
              {previewHero.suffix ? ` ${previewHero.suffix}` : ""} ·{" "}
              {allLocationsEffective
                ? "All locations"
                : `${selectedLocationsList.length} location${selectedLocationsList.length === 1 ? "" : "s"}`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/online-store/promotions"
            className="inline-flex h-9 items-center justify-center rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink transition hover:bg-surface-muted"
          >
            Cancel
          </Link>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handleSubmit("draft")}
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink transition hover:border-accent/40 hover:bg-surface-muted disabled:opacity-55"
          >
            {savingAction === "draft" ? (
              <Loader2 className="size-3.5 animate-spin text-accent" />
            ) : (
              <Save className="size-3.5 text-muted" />
            )}
            <span>Save as Draft</span>
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handleSubmit("active")}
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:opacity-55"
          >
            {savingAction === "active" ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Check className="size-3.5" />
            )}
            <span>Save &amp; Activate</span>
          </button>
        </div>
      </div>
    </div>
  );
}
