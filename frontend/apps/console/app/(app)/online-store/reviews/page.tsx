"use client";

import {
  confirmAction,
  ErrorStateBanner,
  Modal,
  notify,
  PageHeader,
  PaginationBar,
  StatusBadge,
} from "@selfx/ui";
import {
  BadgeCheck,
  Check,
  ExternalLink,
  Eye,
  EyeOff,
  Image as ImageIcon,
  MessageSquareReply,
  Receipt,
  RefreshCw,
  Search,
  Send,
  ShoppingBag,
  Star,
  Store,
  Trash2,
  Truck,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";

type ReviewTab = "product" | "delivery";
type ReviewStatus = "published" | "pending" | "hidden";

interface ProductReviewRow {
  id: string;
  store_id: string;
  store_item_id: string;
  customer_id: string | null;
  order_id: string | null;
  is_verified_purchase: boolean | number;
  rating: number;
  title: string | null;
  body: string | null;
  photo_urls: string[] | string | null;
  status: ReviewStatus;
  merchant_reply: string | null;
  merchant_replied_at: string | null;
  helpful_count?: number;
  created_at: string;
  item_sku?: string | null;
  item_name?: string | null;
  customer_name?: string | null;
  customer_phone?: string | null;
}

interface DeliveryRatingRow {
  id: string;
  order_id: string | null;
  order_number: string | null;
  order_total_paise: number | null;
  order_status: string | null;
  store_name: string | null;
  customer_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  driver_name: string | null;
  rating: number;
  delivery_rating: number | null;
  tags: string[];
  comment: string | null;
  merchant_reply: string | null;
  merchant_replied_at: string | null;
  created_at: string;
}

type ReplyTarget =
  | { kind: "product"; review: ProductReviewRow }
  | { kind: "delivery"; review: DeliveryRatingRow };

interface PaginatedResponse<T> {
  data?: T[];
  meta?: {
    total?: number;
    last_page?: number;
    current_page?: number;
    page?: number;
    per_page?: number;
    pagination?: {
      total?: number;
      last_page?: number;
      page?: number;
      per_page?: number;
    };
  };
  error?: { message?: string };
  message?: string;
}

const PER_PAGE = 25;

function getCsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function parsePhotoUrls(raw: ProductReviewRow["photo_urls"]): string[] {
  if (Array.isArray(raw)) {
    return raw.filter((u): u is string => typeof u === "string" && u.trim().length > 0);
  }
  if (typeof raw === "string" && raw.trim().startsWith("[")) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter((u): u is string => typeof u === "string" && u.trim().length > 0);
      }
    } catch {
      return [];
    }
  }
  return [];
}

function getInitials(name?: string | null, fallback = "C"): string {
  const clean = (name ?? "").trim();
  if (!clean) return fallback;
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[parts.length - 1]![0] ?? ""}`.toUpperCase();
}

function formatDate(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function formatRupees(paise?: number | null): string | null {
  if (paise === null || paise === undefined || Number.isNaN(Number(paise))) return null;
  const rupees = Number(paise) / 100;
  return `₹${rupees.toLocaleString("en-IN", {
    minimumFractionDigits: rupees % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

function extractMetaTotal<T>(json: PaginatedResponse<T> | null, fallbackCount: number): number {
  const raw = json?.meta?.total ?? json?.meta?.pagination?.total;
  return raw !== undefined && raw !== null ? Number(raw) : fallbackCount;
}

function extractMetaLastPage<T>(json: PaginatedResponse<T> | null): number {
  const raw = json?.meta?.last_page ?? json?.meta?.pagination?.last_page;
  return Math.max(1, Number(raw ?? 1));
}

function StarRow({ rating, size = 14 }: { rating: number; size?: number }) {
  const clamped = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${clamped} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((s) => (
        <Star
          key={s}
          size={size}
          className={
            s <= clamped
              ? "fill-amber-400 text-amber-400"
              : "fill-surface-muted text-line dark:text-zinc-700"
          }
        />
      ))}
    </span>
  );
}

export default function OnlineStoreReviewsPage() {
  const [activeTab, setActiveTab] = useState<ReviewTab>("product");

  // Badge totals (always kept live for both tabs)
  const [productBadgeTotal, setProductBadgeTotal] = useState<number>(0);
  const [deliveryBadgeTotal, setDeliveryBadgeTotal] = useState<number>(0);

  // Product Reviews state
  const [productReviews, setProductReviews] = useState<ProductReviewRow[]>([]);
  const [productLoading, setProductLoading] = useState(true);
  const [productError, setProductError] = useState<string | null>(null);
  const [productPage, setProductPage] = useState(1);
  const [productFilteredTotal, setProductFilteredTotal] = useState(0);
  const [productLastPage, setProductLastPage] = useState(1);

  // Order & Delivery Ratings state
  const [deliveryRatings, setDeliveryRatings] = useState<DeliveryRatingRow[]>([]);
  const [deliveryLoading, setDeliveryLoading] = useState(false);
  const [deliveryError, setDeliveryError] = useState<string | null>(null);
  const [deliveryPage, setDeliveryPage] = useState(1);
  const [deliveryFilteredTotal, setDeliveryFilteredTotal] = useState(0);
  const [deliveryLastPage, setDeliveryLastPage] = useState(1);

  // Shared & Tab-specific Filters
  const [searchInput, setSearchInput] = useState("");
  const [debouncedDeliverySearch, setDebouncedDeliverySearch] = useState("");
  const [ratingFilter, setRatingFilter] = useState<number | null>(null);
  const [statusFilter, setStatusFilter] = useState<"all" | ReviewStatus>("all");
  const [verifiedOnly, setVerifiedOnly] = useState(false);

  // Action busy state & modals
  const [busyId, setBusyId] = useState<string | null>(null);
  const [replyTarget, setReplyTarget] = useState<ReplyTarget | null>(null);
  const [replyDraft, setReplyDraft] = useState("");
  const [savingReply, setSavingReply] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  const productReqSeq = useRef(0);
  const deliveryReqSeq = useRef(0);

  // Honor optional ?tab=delivery deep link on mount
  useEffect(() => {
    if (typeof window === "undefined") return;
    const tabParam = new URLSearchParams(window.location.search).get("tab");
    if (tabParam === "delivery" || tabParam === "order") {
      setActiveTab("delivery");
    }
  }, []);

  // Debounce server-side search query for Order & Delivery Ratings
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedDeliverySearch(searchInput.trim());
    }, 260);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Fetch initial unfiltered counts for both tabs so both tab badges are accurate immediately
  const fetchTabCounts = useCallback(async () => {
    try {
      const [prodRes, delRes] = await Promise.all([
        fetch("/api/v1/reviews?page=1&per_page=1", {
          credentials: "include",
          headers: { Accept: "application/json" },
        }),
        fetch("/api/v1/reviews/delivery?page=1&per_page=1", {
          credentials: "include",
          headers: { Accept: "application/json" },
        }),
      ]);

      if ((prodRes.status === 401 || delRes.status === 401) && typeof window !== "undefined") {
        window.location.href = "/login";
        return;
      }

      if (prodRes.ok) {
        const prodJson = (await prodRes.json().catch(() => null)) as PaginatedResponse<ProductReviewRow> | null;
        setProductBadgeTotal(extractMetaTotal(prodJson, 0));
      }
      if (delRes.ok) {
        const delJson = (await delRes.json().catch(() => null)) as PaginatedResponse<DeliveryRatingRow> | null;
        setDeliveryBadgeTotal(extractMetaTotal(delJson, 0));
      }
    } catch {
      // Non-blocking: active tab fetch handles surfacing errors
    }
  }, []);

  useEffect(() => {
    void fetchTabCounts();
  }, [fetchTabCounts]);

  const fetchProductReviews = useCallback(async () => {
    const seq = ++productReqSeq.current;
    setProductLoading(true);
    setProductError(null);
    try {
      const params = new URLSearchParams({
        page: String(productPage),
        per_page: String(PER_PAGE),
      });
      if (statusFilter !== "all") params.set("status", statusFilter);
      if (ratingFilter !== null) params.set("rating", String(ratingFilter));
      if (verifiedOnly) params.set("verified_only", "1");

      const res = await fetch(`/api/v1/reviews?${params.toString()}`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (res.status === 401 && typeof window !== "undefined") {
        window.location.href = "/login";
        return;
      }
      const json = (await res.json().catch(() => null)) as PaginatedResponse<ProductReviewRow> | null;
      if (seq !== productReqSeq.current) return;

      if (!res.ok) {
        throw new Error(json?.error?.message || json?.message || `HTTP ${res.status}`);
      }
      const rows = Array.isArray(json?.data) ? json.data : [];
      const metaTotal = extractMetaTotal(json, rows.length);
      setProductReviews(rows);
      setProductFilteredTotal(metaTotal);
      setProductLastPage(extractMetaLastPage(json));

      if (statusFilter === "all" && ratingFilter === null && !verifiedOnly) {
        setProductBadgeTotal(metaTotal);
      }
    } catch (err) {
      if (seq !== productReqSeq.current) return;
      setProductError(err instanceof Error ? err.message : "Failed to load product reviews.");
    } finally {
      if (seq === productReqSeq.current) {
        setProductLoading(false);
      }
    }
  }, [productPage, statusFilter, ratingFilter, verifiedOnly]);

  const fetchDeliveryRatings = useCallback(async () => {
    const seq = ++deliveryReqSeq.current;
    setDeliveryLoading(true);
    setDeliveryError(null);
    try {
      const params = new URLSearchParams({
        page: String(deliveryPage),
        per_page: String(PER_PAGE),
      });
      if (ratingFilter !== null) params.set("rating", String(ratingFilter));
      if (debouncedDeliverySearch) params.set("q", debouncedDeliverySearch);

      const res = await fetch(`/api/v1/reviews/delivery?${params.toString()}`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (res.status === 401 && typeof window !== "undefined") {
        window.location.href = "/login";
        return;
      }
      const json = (await res.json().catch(() => null)) as PaginatedResponse<DeliveryRatingRow> | null;
      if (seq !== deliveryReqSeq.current) return;

      if (!res.ok) {
        throw new Error(json?.error?.message || json?.message || `HTTP ${res.status}`);
      }
      const rows = Array.isArray(json?.data) ? json.data : [];
      const metaTotal = extractMetaTotal(json, rows.length);
      setDeliveryRatings(rows);
      setDeliveryFilteredTotal(metaTotal);
      setDeliveryLastPage(extractMetaLastPage(json));

      if (ratingFilter === null && !debouncedDeliverySearch) {
        setDeliveryBadgeTotal(metaTotal);
      }
    } catch (err) {
      if (seq !== deliveryReqSeq.current) return;
      setDeliveryError(err instanceof Error ? err.message : "Failed to load order & delivery ratings.");
    } finally {
      if (seq === deliveryReqSeq.current) {
        setDeliveryLoading(false);
      }
    }
  }, [deliveryPage, ratingFilter, debouncedDeliverySearch]);

  useEffect(() => {
    if (activeTab === "product") {
      void fetchProductReviews();
    } else {
      void fetchDeliveryRatings();
    }
  }, [activeTab, fetchProductReviews, fetchDeliveryRatings]);

  function handleSwitchTab(nextTab: ReviewTab) {
    if (nextTab === activeTab) return;
    setActiveTab(nextTab);
    setSearchInput("");
    setDebouncedDeliverySearch("");
    setRatingFilter(null);
    setProductPage(1);
    setDeliveryPage(1);
  }

  function handleRefreshAll() {
    void fetchTabCounts();
    if (activeTab === "product") {
      void fetchProductReviews();
    } else {
      void fetchDeliveryRatings();
    }
  }

  function handleResetFilters() {
    setSearchInput("");
    setDebouncedDeliverySearch("");
    setRatingFilter(null);
    setStatusFilter("all");
    setVerifiedOnly(false);
    setProductPage(1);
    setDeliveryPage(1);
  }

  // Product review visibility toggle
  async function handleToggleVisibility(review: ProductReviewRow) {
    const nextStatus: ReviewStatus = review.status === "published" ? "hidden" : "published";
    setBusyId(review.id);
    try {
      const res = await fetch(`/api/v1/reviews/${review.id}`, {
        method: "PATCH",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify({ status: nextStatus }),
      });
      const json = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      if (!res.ok) {
        throw new Error(json?.error?.message || "Failed to update review visibility.");
      }
      setProductReviews((prev) =>
        prev.map((r) => (r.id === review.id ? { ...r, status: nextStatus } : r)),
      );
      notify.success(
        nextStatus === "published" ? "Review published on storefront." : "Review hidden from storefront.",
      );
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to update review.");
    } finally {
      setBusyId(null);
    }
  }

  // Unified Reply Modal open & save
  function openProductReplyModal(review: ProductReviewRow) {
    setReplyTarget({ kind: "product", review });
    setReplyDraft(review.merchant_reply ?? "");
  }

  function openDeliveryReplyModal(review: DeliveryRatingRow) {
    setReplyTarget({ kind: "delivery", review });
    setReplyDraft(review.merchant_reply ?? "");
  }

  async function handleSaveReply(e: FormEvent) {
    e.preventDefault();
    if (!replyTarget) return;
    setSavingReply(true);
    try {
      const cleanReply = replyDraft.trim();
      const endpoint =
        replyTarget.kind === "product"
          ? `/api/v1/reviews/${replyTarget.review.id}`
          : `/api/v1/reviews/delivery/${replyTarget.review.id}`;

      const res = await fetch(endpoint, {
        method: "PATCH",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify({ merchant_reply: cleanReply || null }),
      });
      const json = (await res.json().catch(() => null)) as {
        data?: { merchant_reply?: string | null; merchant_replied_at?: string | null };
        error?: { message?: string };
      } | null;
      if (!res.ok) {
        throw new Error(json?.error?.message || "Failed to save store reply.");
      }

      const updatedReply = json?.data?.merchant_reply ?? (cleanReply || null);
      const updatedAt = json?.data?.merchant_replied_at ?? (cleanReply ? new Date().toISOString() : null);

      if (replyTarget.kind === "product") {
        setProductReviews((prev) =>
          prev.map((r) =>
            r.id === replyTarget.review.id
              ? { ...r, merchant_reply: updatedReply, merchant_replied_at: updatedAt }
              : r,
          ),
        );
      } else {
        setDeliveryRatings((prev) =>
          prev.map((r) =>
            r.id === replyTarget.review.id
              ? { ...r, merchant_reply: updatedReply, merchant_replied_at: updatedAt }
              : r,
          ),
        );
      }

      notify.success(cleanReply ? "Official store reply saved." : "Store reply removed.");
      setReplyTarget(null);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to save reply.");
    } finally {
      setSavingReply(false);
    }
  }

  async function handleDeleteProductReview(review: ProductReviewRow) {
    const ok = await confirmAction({
      title: "Delete product review?",
      message: `Permanently delete this ${review.rating}-star review for "${review.item_name || review.item_sku || "Product"}"? Storefront star averages will recalculate immediately.`,
      confirmLabel: "Delete Review",
      tone: "danger",
    });
    if (!ok) return;
    setBusyId(review.id);
    try {
      const res = await fetch(`/api/v1/reviews/${review.id}`, {
        method: "DELETE",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
      });
      if (!res.ok) {
        const json = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(json?.error?.message || "Failed to delete review.");
      }
      setProductReviews((prev) => prev.filter((r) => r.id !== review.id));
      setProductFilteredTotal((t) => Math.max(0, t - 1));
      setProductBadgeTotal((t) => Math.max(0, t - 1));
      notify.success("Product review deleted.");
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to delete review.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteDeliveryRating(row: DeliveryRatingRow) {
    const orderLabel = row.order_number ? `Order #${row.order_number}` : "this order";
    const ok = await confirmAction({
      title: "Delete order & delivery rating?",
      message: `Permanently delete ${row.customer_name || "the customer"}'s rating for ${orderLabel}? This cannot be undone.`,
      confirmLabel: "Delete Rating",
      tone: "danger",
    });
    if (!ok) return;
    setBusyId(row.id);
    try {
      const res = await fetch(`/api/v1/reviews/delivery/${row.id}`, {
        method: "DELETE",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
      });
      if (!res.ok) {
        const json = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(json?.error?.message || "Failed to delete rating.");
      }
      setDeliveryRatings((prev) => prev.filter((r) => r.id !== row.id));
      setDeliveryFilteredTotal((t) => Math.max(0, t - 1));
      setDeliveryBadgeTotal((t) => Math.max(0, t - 1));
      notify.success("Order & delivery rating deleted.");
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to delete rating.");
    } finally {
      setBusyId(null);
    }
  }

  // Client-side quick filter on Product Reviews search input
  const filteredProductReviews = useMemo(() => {
    const q = searchInput.trim().toLowerCase();
    if (!q) return productReviews;
    return productReviews.filter(
      (r) =>
        (r.item_name ?? "").toLowerCase().includes(q) ||
        (r.item_sku ?? "").toLowerCase().includes(q) ||
        (r.customer_name ?? "").toLowerCase().includes(q) ||
        (r.customer_phone ?? "").toLowerCase().includes(q) ||
        (r.title ?? "").toLowerCase().includes(q) ||
        (r.body ?? "").toLowerCase().includes(q),
    );
  }, [productReviews, searchInput]);

  const activeLoading = activeTab === "product" ? productLoading : deliveryLoading;
  const activeError = activeTab === "product" ? productError : deliveryError;
  const hasActiveFilters =
    searchInput.trim().length > 0 ||
    ratingFilter !== null ||
    (activeTab === "product" && (statusFilter !== "all" || verifiedOnly));

  return (
    <div className="space-y-5">
      <PageHeader
        icon={<Star className="size-5" />}
        title="Customer Reviews & Ratings"
        description="Manage product reviews and order & delivery ratings submitted by your storefront customers."
        chips={[
          {
            label: `${productBadgeTotal.toLocaleString("en-IN")} Product Review${productBadgeTotal === 1 ? "" : "s"}`,
            tone: "neutral",
          },
          {
            label: `${deliveryBadgeTotal.toLocaleString("en-IN")} Order & Delivery Rating${deliveryBadgeTotal === 1 ? "" : "s"}`,
            tone: "info",
          },
        ]}
        actions={
          <button
            type="button"
            onClick={handleRefreshAll}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink shadow-2xs transition hover:bg-surface-muted"
          >
            <RefreshCw className={`size-3.5 text-muted ${activeLoading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        }
      />

      {activeError ? (
        <ErrorStateBanner
          title={
            activeTab === "product"
              ? "Could not load product reviews"
              : "Could not load order & delivery ratings"
          }
          message={activeError}
          onRetry={handleRefreshAll}
          retrying={activeLoading}
        />
      ) : null}

      {/* Unified Clean Reviews & Ratings Container */}
      <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        {/* Prominent 2-Tab Segmented Switcher Bar */}
        <div className="flex flex-col gap-3 border-b border-line bg-surface-muted/35 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div
            role="tablist"
            aria-label="Review Categories"
            className="inline-flex w-full items-center gap-1 rounded-xl border border-line bg-surface p-1 shadow-2xs sm:w-auto"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "product"}
              onClick={() => handleSwitchTab("product")}
              className={`inline-flex flex-1 items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition sm:flex-initial ${
                activeTab === "product"
                  ? "bg-accent text-accent-ink shadow-2xs"
                  : "text-muted hover:bg-surface-muted/70 hover:text-ink"
              }`}
            >
              <ShoppingBag className="size-3.5 shrink-0" />
              <span>Product Reviews</span>
              <span
                className={`num inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-[10.5px] font-semibold leading-none ${
                  activeTab === "product"
                    ? "bg-white/20 text-accent-ink"
                    : "bg-surface-muted text-muted"
                }`}
              >
                {productBadgeTotal.toLocaleString("en-IN")}
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "delivery"}
              onClick={() => handleSwitchTab("delivery")}
              className={`inline-flex flex-1 items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition sm:flex-initial ${
                activeTab === "delivery"
                  ? "bg-accent text-accent-ink shadow-2xs"
                  : "text-muted hover:bg-surface-muted/70 hover:text-ink"
              }`}
            >
              <Truck className="size-3.5 shrink-0" />
              <span>Order &amp; Delivery Ratings</span>
              <span
                className={`num inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-[10.5px] font-semibold leading-none ${
                  activeTab === "delivery"
                    ? "bg-white/20 text-accent-ink"
                    : "bg-surface-muted text-muted"
                }`}
              >
                {deliveryBadgeTotal.toLocaleString("en-IN")}
              </span>
            </button>
          </div>

          {hasActiveFilters ? (
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex items-center gap-1 self-start text-xs font-semibold text-accent hover:underline sm:self-auto"
            >
              <X className="size-3.5" />
              <span>Clear filters</span>
            </button>
          ) : null}
        </div>

        {/* Compact Filter Toolbar */}
        <div className="flex flex-col gap-3 border-b border-line px-4 py-3.5 sm:px-5 xl:flex-row xl:items-center xl:justify-between">
          {/* Search Input */}
          <div className="relative w-full xl:w-80">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => {
                setSearchInput(e.target.value);
                if (activeTab === "delivery") {
                  setDeliveryPage(1);
                }
              }}
              placeholder={
                activeTab === "product"
                  ? "Search product, customer, or review..."
                  : "Search order #, customer, driver, or comment..."
              }
              className="h-9 w-full rounded-xl border border-line bg-surface pl-9 pr-8 text-xs text-ink outline-none transition focus:border-accent"
            />
            {searchInput ? (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setSearchInput("");
                  if (activeTab === "delivery") {
                    setDebouncedDeliverySearch("");
                    setDeliveryPage(1);
                  }
                }}
                className="absolute top-1/2 right-2.5 -translate-y-1/2 text-muted hover:text-ink"
              >
                <X className="size-3.5" />
              </button>
            ) : null}
          </div>

          {/* Right Filter Controls */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Star Filter Pills */}
            <div
              role="group"
              aria-label="Filter by star rating"
              className="inline-flex items-center gap-0.5 rounded-xl border border-line bg-surface-muted/60 p-1"
            >
              <button
                type="button"
                onClick={() => {
                  setRatingFilter(null);
                  setProductPage(1);
                  setDeliveryPage(1);
                }}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                  ratingFilter === null
                    ? "bg-surface text-ink shadow-2xs"
                    : "text-muted hover:text-ink"
                }`}
              >
                All
              </button>
              {[5, 4, 3, 2, 1].map((star) => (
                <button
                  key={star}
                  type="button"
                  onClick={() => {
                    setRatingFilter((prev) => (prev === star ? null : star));
                    setProductPage(1);
                    setDeliveryPage(1);
                  }}
                  className={`inline-flex items-center gap-0.5 rounded-lg px-2 py-1 text-xs font-semibold tabular-nums transition ${
                    ratingFilter === star
                      ? "bg-surface text-ink shadow-2xs ring-1 ring-amber-400/40"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  <span>{star}</span>
                  <Star
                    className={`size-3 ${
                      ratingFilter === star
                        ? "fill-amber-400 text-amber-400"
                        : "fill-amber-400/75 text-amber-400/75"
                    }`}
                  />
                </button>
              ))}
            </div>

            {/* Product-tab specific controls */}
            {activeTab === "product" ? (
              <>
                <button
                  type="button"
                  role="switch"
                  aria-checked={verifiedOnly}
                  onClick={() => {
                    setVerifiedOnly((prev) => !prev);
                    setProductPage(1);
                  }}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition ${
                    verifiedOnly
                      ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/40 dark:bg-emerald-950/50 dark:text-emerald-300"
                      : "border-line bg-surface text-muted hover:bg-surface-muted/60 hover:text-ink"
                  }`}
                >
                  <BadgeCheck className="size-3.5" />
                  <span>Verified Only</span>
                </button>

                <div
                  role="group"
                  aria-label="Filter by moderation status"
                  className="inline-flex items-center gap-0.5 rounded-xl border border-line bg-surface-muted/60 p-1"
                >
                  {(
                    [
                      ["all", "All"],
                      ["published", "Published"],
                      ["pending", "Pending"],
                      ["hidden", "Hidden"],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        setStatusFilter(key);
                        setProductPage(1);
                      }}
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
              </>
            ) : null}
          </div>
        </div>

        {/* Feed Body */}
        {activeTab === "product" ? (
          productLoading && productReviews.length === 0 ? (
            <div className="divide-y divide-line">
              {[1, 2, 3].map((i) => (
                <div key={i} className="flex gap-3.5 p-5">
                  <div className="size-9 shrink-0 animate-pulse rounded-full bg-surface-muted" />
                  <div className="flex-1 space-y-2.5">
                    <div className="h-4 w-56 animate-pulse rounded-md bg-surface-muted" />
                    <div className="h-3.5 w-72 animate-pulse rounded-md bg-surface-muted" />
                    <div className="h-12 w-full max-w-2xl animate-pulse rounded-xl bg-surface-muted" />
                  </div>
                </div>
              ))}
            </div>
          ) : filteredProductReviews.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
              <div className="grid size-12 place-items-center rounded-2xl bg-surface-muted text-muted">
                <ShoppingBag className="size-5" />
              </div>
              <p className="mt-3.5 text-sm font-semibold text-ink">
                {hasActiveFilters ? "No matching product reviews" : "No product reviews yet"}
              </p>
              <p className="mt-1 max-w-sm text-xs text-muted">
                {hasActiveFilters
                  ? "Try clearing or adjusting your star, verification, or status filters."
                  : "Product ratings and reviews submitted on your online storefront will appear here automatically."}
              </p>
              {hasActiveFilters ? (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="mt-4 inline-flex h-8 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink transition hover:bg-surface-muted"
                >
                  Reset Filters
                </button>
              ) : null}
            </div>
          ) : (
            <div className="divide-y divide-line">
              {filteredProductReviews.map((review) => {
                const photos = parsePhotoUrls(review.photo_urls);
                const isVerified = Boolean(review.is_verified_purchase);
                const isBusy = busyId === review.id;
                const reviewerName = review.customer_name || "Shopper";

                return (
                  <article
                    key={review.id}
                    className="p-4 transition hover:bg-surface-muted/20 sm:p-5"
                  >
                    <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                      <div className="flex min-w-0 flex-1 items-start gap-3.5">
                        {/* Avatar Initial */}
                        <div
                          aria-hidden="true"
                          className="grid size-9 shrink-0 place-items-center rounded-full border border-accent/20 bg-accent-soft text-xs font-semibold text-accent"
                        >
                          {getInitials(reviewerName, "S")}
                        </div>

                        <div className="min-w-0 flex-1 space-y-2">
                          {/* Row 1: Reviewer + Badges + Stars + Status + Date */}
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
                            <span className="text-[13.5px] font-semibold text-ink">
                              {reviewerName}
                            </span>
                            {review.customer_phone ? (
                              <span className="font-mono text-[11px] text-muted">
                                {review.customer_phone}
                              </span>
                            ) : null}
                            {isVerified ? (
                              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/45 dark:text-emerald-300">
                                <BadgeCheck className="size-3" />
                                <span>Verified Buyer</span>
                              </span>
                            ) : null}
                            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200/80 bg-amber-50/70 px-2 py-0.5 dark:border-amber-900/50 dark:bg-amber-950/35">
                              <StarRow rating={review.rating} size={12} />
                              <span className="num text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                                {review.rating}/5
                              </span>
                            </span>
                            <StatusBadge
                              status={
                                review.status === "published"
                                  ? "active"
                                  : review.status === "pending"
                                    ? "pending"
                                    : "inactive"
                              }
                              label={
                                review.status === "published"
                                  ? "Published"
                                  : review.status === "pending"
                                    ? "Pending"
                                    : "Hidden"
                              }
                            />
                            <span className="text-[11px] text-faint">
                              {formatDate(review.created_at)}
                            </span>
                          </div>

                          {/* Row 2: Product Link & SKU Pill */}
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <Link
                              href={`/products/${encodeURIComponent(review.store_item_id)}`}
                              className="inline-flex items-center gap-1.5 font-semibold text-ink transition hover:text-accent hover:underline"
                            >
                              <ShoppingBag className="size-3.5 text-muted" />
                              <span>{review.item_name || review.item_sku || "Store Product"}</span>
                            </Link>
                            {review.item_sku ? (
                              <span className="rounded-md border border-line bg-surface-muted/70 px-1.5 py-0.5 font-mono text-[10.5px] text-muted">
                                {review.item_sku}
                              </span>
                            ) : null}
                            {review.order_id ? (
                              <Link
                                href={`/orders/${encodeURIComponent(review.order_id)}`}
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-muted transition hover:text-accent"
                              >
                                <ExternalLink className="size-3" />
                                <span>Order</span>
                              </Link>
                            ) : null}
                          </div>

                          {/* Row 3: Review Title & Body */}
                          {review.title ? (
                            <h3 className="text-[13.5px] font-semibold text-ink">{review.title}</h3>
                          ) : null}
                          {review.body ? (
                            <p className="max-w-3xl text-[13px] leading-relaxed text-ink/90 whitespace-pre-line">
                              {review.body}
                            </p>
                          ) : null}

                          {/* Row 4: Photo Thumbnails */}
                          {photos.length > 0 ? (
                            <div className="flex flex-wrap items-center gap-2 pt-0.5">
                              {photos.map((url, idx) => (
                                <button
                                  key={`${review.id}-photo-${idx}`}
                                  type="button"
                                  onClick={() => setLightboxUrl(url)}
                                  className="group relative size-16 overflow-hidden rounded-xl border border-line bg-surface-muted transition hover:border-accent"
                                >
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img
                                    src={url}
                                    alt={`Customer photo ${idx + 1}`}
                                    className="h-full w-full object-cover transition group-hover:scale-105"
                                  />
                                </button>
                              ))}
                            </div>
                          ) : null}

                          {/* Row 5: Official Store Reply Box */}
                          {review.merchant_reply ? (
                            <div className="mt-2 max-w-3xl rounded-xl border border-accent/20 bg-accent-soft/40 px-3.5 py-2.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-accent">
                                  <MessageSquareReply className="size-3.5" />
                                  <span>Official Store Reply</span>
                                </span>
                                {review.merchant_replied_at ? (
                                  <span className="text-[10.5px] text-muted">
                                    {formatDate(review.merchant_replied_at)}
                                  </span>
                                ) : null}
                              </div>
                              <p className="mt-1 text-xs leading-relaxed text-ink whitespace-pre-line">
                                {review.merchant_reply}
                              </p>
                            </div>
                          ) : null}
                        </div>
                      </div>

                      {/* Right-Aligned Actions */}
                      <div className="flex shrink-0 flex-wrap items-center gap-1.5 pl-12 lg:pl-0">
                        <button
                          type="button"
                          onClick={() => openProductReplyModal(review)}
                          className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink transition hover:border-accent/45 hover:text-accent"
                        >
                          <MessageSquareReply className="size-3.5" />
                          <span>{review.merchant_reply ? "Edit Reply" : "Reply"}</span>
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleToggleVisibility(review)}
                          className={`inline-flex h-8 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition disabled:opacity-50 ${
                            review.status === "published"
                              ? "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-900/60 dark:bg-amber-950/45 dark:text-amber-300"
                              : "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900/60 dark:bg-emerald-950/45 dark:text-emerald-300"
                          }`}
                        >
                          {review.status === "published" ? (
                            <>
                              <EyeOff className="size-3.5" />
                              <span>Hide</span>
                            </>
                          ) : (
                            <>
                              <Eye className="size-3.5" />
                              <span>Publish</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDeleteProductReview(review)}
                          title="Delete review"
                          aria-label="Delete product review"
                          className="inline-flex size-8 items-center justify-center rounded-xl border border-rose-200/70 bg-rose-50 text-rose-600 transition hover:bg-rose-100 disabled:opacity-50 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-400"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )
        ) : deliveryLoading && deliveryRatings.length === 0 ? (
          <div className="divide-y divide-line">
            {[1, 2, 3].map((i) => (
              <div key={i} className="flex gap-3.5 p-5">
                <div className="size-9 shrink-0 animate-pulse rounded-full bg-surface-muted" />
                <div className="flex-1 space-y-2.5">
                  <div className="h-4 w-60 animate-pulse rounded-md bg-surface-muted" />
                  <div className="h-6 w-80 animate-pulse rounded-full bg-surface-muted" />
                  <div className="h-10 w-full max-w-xl animate-pulse rounded-xl bg-surface-muted" />
                </div>
              </div>
            ))}
          </div>
        ) : deliveryRatings.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
            <div className="grid size-12 place-items-center rounded-2xl bg-surface-muted text-muted">
              <Truck className="size-5" />
            </div>
            <p className="mt-3.5 text-sm font-semibold text-ink">
              {hasActiveFilters
                ? "No matching order & delivery ratings"
                : "No order & delivery ratings yet"}
            </p>
            <p className="mt-1 max-w-sm text-xs text-muted">
              {hasActiveFilters
                ? "Try clearing your search or star filter to view all submitted ratings."
                : "When customers rate their order or delivery experience on your storefront, their ratings and tags appear here."}
            </p>
            {hasActiveFilters ? (
              <button
                type="button"
                onClick={handleResetFilters}
                className="mt-4 inline-flex h-8 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink transition hover:bg-surface-muted"
              >
                Reset Filters
              </button>
            ) : null}
          </div>
        ) : (
          <div className="divide-y divide-line">
            {deliveryRatings.map((row) => {
              const isBusy = busyId === row.id;
              const customerName = row.customer_name || "Customer";
              const orderTotal = formatRupees(row.order_total_paise);
              const hasDeliveryScore =
                row.delivery_rating !== null && row.delivery_rating !== undefined;

              return (
                <article
                  key={row.id}
                  className="p-4 transition hover:bg-surface-muted/20 sm:p-5"
                >
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                    <div className="flex min-w-0 flex-1 items-start gap-3.5">
                      {/* Avatar Initial */}
                      <div
                        aria-hidden="true"
                        className="grid size-9 shrink-0 place-items-center rounded-full border border-sky-200 bg-sky-50 text-xs font-semibold text-sky-700 dark:border-sky-900/60 dark:bg-sky-950/50 dark:text-sky-300"
                      >
                        {getInitials(customerName, "C")}
                      </div>

                      <div className="min-w-0 flex-1 space-y-2.5">
                        {/* Row 1: Customer + Order # + Store + Driver + Date */}
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
                          <span className="text-[13.5px] font-semibold text-ink">
                            {customerName}
                          </span>
                          {row.customer_phone ? (
                            <span className="font-mono text-[11px] text-muted">
                              {row.customer_phone}
                            </span>
                          ) : null}

                          {row.order_id ? (
                            <Link
                              href={`/orders/${encodeURIComponent(row.order_id)}`}
                              className="inline-flex items-center gap-1 rounded-full border border-accent/25 bg-accent-soft/60 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-accent transition hover:border-accent/50 hover:bg-accent-soft"
                            >
                              <Receipt className="size-3" />
                              <span>#{row.order_number || row.order_id.slice(0, 8)}</span>
                              {orderTotal ? (
                                <span className="font-sans text-ink/80">· {orderTotal}</span>
                              ) : null}
                            </Link>
                          ) : row.order_number ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-line bg-surface-muted px-2.5 py-0.5 font-mono text-[11px] font-semibold text-ink">
                              <Receipt className="size-3 text-muted" />
                              <span>#{row.order_number}</span>
                              {orderTotal ? <span className="font-sans text-muted">· {orderTotal}</span> : null}
                            </span>
                          ) : null}

                          {row.store_name ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-line bg-surface-muted/60 px-2 py-0.5 text-[11px] font-medium text-muted">
                              <Store className="size-3" />
                              <span>{row.store_name}</span>
                            </span>
                          ) : null}

                          {row.driver_name ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-700 dark:border-sky-900/60 dark:bg-sky-950/45 dark:text-sky-300">
                              <Truck className="size-3" />
                              <span>{row.driver_name}</span>
                            </span>
                          ) : null}

                          <span className="text-[11px] text-faint">
                            {formatDate(row.created_at)}
                          </span>
                        </div>

                        {/* Row 2: Crisp Dual Star Badges (or Single Overall Badge) */}
                        <div className="flex flex-wrap items-center gap-2">
                          {hasDeliveryScore ? (
                            <>
                              <span className="inline-flex items-center gap-1.5 rounded-xl border border-amber-200/80 bg-amber-50/75 px-2.5 py-1 text-xs dark:border-amber-900/50 dark:bg-amber-950/35">
                                <span className="text-[11px] font-semibold text-amber-900 dark:text-amber-200">
                                  Order
                                </span>
                                <StarRow rating={row.rating} size={12} />
                                <span className="num text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                                  {row.rating}/5
                                </span>
                              </span>

                              <span className="inline-flex items-center gap-1.5 rounded-xl border border-sky-200/90 bg-sky-50/75 px-2.5 py-1 text-xs dark:border-sky-900/50 dark:bg-sky-950/35">
                                <Truck className="size-3 text-sky-600 dark:text-sky-400" />
                                <span className="text-[11px] font-semibold text-sky-900 dark:text-sky-200">
                                  Delivery
                                </span>
                                <StarRow rating={row.delivery_rating ?? 0} size={12} />
                                <span className="num text-[11px] font-semibold text-sky-800 dark:text-sky-300">
                                  {row.delivery_rating}/5
                                </span>
                              </span>
                            </>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 rounded-xl border border-amber-200/80 bg-amber-50/75 px-2.5 py-1 text-xs dark:border-amber-900/50 dark:bg-amber-950/35">
                              <span className="text-[11px] font-semibold text-amber-900 dark:text-amber-200">
                                Overall
                              </span>
                              <StarRow rating={row.rating} size={12} />
                              <span className="num text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                                {row.rating}/5
                              </span>
                            </span>
                          )}
                        </div>

                        {/* Row 3: Feedback Tag Pills */}
                        {Array.isArray(row.tags) && row.tags.length > 0 ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {row.tags.map((tag, idx) => (
                              <span
                                key={`${row.id}-tag-${idx}`}
                                className="inline-flex items-center rounded-full border border-line bg-surface-muted/70 px-2.5 py-0.5 text-[11px] font-medium text-ink/85"
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        ) : null}

                        {/* Row 4: Customer Comment */}
                        {row.comment ? (
                          <p className="max-w-3xl border-l-2 border-line pl-3 text-[13px] leading-relaxed text-ink/90 whitespace-pre-line">
                            &ldquo;{row.comment}&rdquo;
                          </p>
                        ) : null}

                        {/* Row 5: Official Store Reply Box */}
                        {row.merchant_reply ? (
                          <div className="mt-2 max-w-3xl rounded-xl border border-accent/20 bg-accent-soft/40 px-3.5 py-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-accent">
                                <MessageSquareReply className="size-3.5" />
                                <span>Official Store Reply</span>
                              </span>
                              {row.merchant_replied_at ? (
                                <span className="text-[10.5px] text-muted">
                                  {formatDate(row.merchant_replied_at)}
                                </span>
                              ) : null}
                            </div>
                            <p className="mt-1 text-xs leading-relaxed text-ink whitespace-pre-line">
                              {row.merchant_reply}
                            </p>
                          </div>
                        ) : null}
                      </div>
                    </div>

                    {/* Right-Aligned Actions */}
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5 pl-12 lg:pl-0">
                      <button
                        type="button"
                        onClick={() => openDeliveryReplyModal(row)}
                        className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink transition hover:border-accent/45 hover:text-accent"
                      >
                        <MessageSquareReply className="size-3.5" />
                        <span>{row.merchant_reply ? "Edit Reply" : "Reply"}</span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDeleteDeliveryRating(row)}
                        title="Delete rating"
                        aria-label="Delete order and delivery rating"
                        className="inline-flex size-8 items-center justify-center rounded-xl border border-rose-200/70 bg-rose-50 text-rose-600 transition hover:bg-rose-100 disabled:opacity-50 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-400"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* Pagination */}
        {activeTab === "product" && productLastPage > 1 ? (
          <div className="px-4 pb-4 sm:px-5">
            <PaginationBar
              page={productPage}
              total={productFilteredTotal}
              perPage={PER_PAGE}
              onPageChange={setProductPage}
            />
          </div>
        ) : null}

        {activeTab === "delivery" && deliveryLastPage > 1 ? (
          <div className="px-4 pb-4 sm:px-5">
            <PaginationBar
              page={deliveryPage}
              total={deliveryFilteredTotal}
              perPage={PER_PAGE}
              onPageChange={setDeliveryPage}
            />
          </div>
        ) : null}
      </section>

      {/* Unified Gradient Modal for Official Store Reply (Product Reviews + Order & Delivery Ratings) */}
      <Modal
        open={Boolean(replyTarget)}
        onClose={() => setReplyTarget(null)}
        size="md"
        tone="info"
        icon={<MessageSquareReply className="size-5" />}
        eyebrow={
          replyTarget?.kind === "delivery"
            ? "Order & Delivery Feedback Response"
            : "Public Storefront Response"
        }
        title="Official Store Reply"
        description={
          replyTarget?.kind === "product"
            ? `Replying to ${replyTarget.review.customer_name || "Shopper"}'s ${replyTarget.review.rating}★ review on ${replyTarget.review.item_name || "Product"}`
            : replyTarget?.kind === "delivery"
              ? `Replying to ${replyTarget.review.customer_name || "Customer"}${replyTarget.review.order_number ? ` on Order #${replyTarget.review.order_number}` : ""}`
              : undefined
        }
        footer={
          <>
            <button
              type="button"
              onClick={() => setReplyTarget(null)}
              disabled={savingReply}
              className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink transition hover:bg-surface-muted disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="merchant-reply-form"
              disabled={savingReply}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:opacity-50"
            >
              <Send className="size-3.5" />
              <span>{savingReply ? "Saving..." : "Save Reply"}</span>
            </button>
          </>
        }
      >
        {replyTarget ? (
          <form
            id="merchant-reply-form"
            onSubmit={(e) => void handleSaveReply(e)}
            className="space-y-4"
          >
            {/* Context Preview */}
            <div className="space-y-2 rounded-xl border border-line bg-surface-muted/45 p-3.5">
              {replyTarget.kind === "product" ? (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <StarRow rating={replyTarget.review.rating} size={13} />
                    <span className="text-xs font-semibold text-ink">
                      {replyTarget.review.title || replyTarget.review.item_name || "Product Review"}
                    </span>
                  </div>
                  {replyTarget.review.body ? (
                    <p className="text-xs leading-relaxed text-muted whitespace-pre-line">
                      {replyTarget.review.body}
                    </p>
                  ) : null}
                </>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-ink">
                      <span>{replyTarget.review.delivery_rating != null ? "Order" : "Overall"}:</span>
                      <StarRow rating={replyTarget.review.rating} size={12} />
                    </span>
                    {replyTarget.review.delivery_rating != null ? (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-ink">
                        <span>Delivery:</span>
                        <StarRow rating={replyTarget.review.delivery_rating} size={12} />
                      </span>
                    ) : null}
                  </div>
                  {replyTarget.review.tags.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {replyTarget.review.tags.map((tag, i) => (
                        <span
                          key={`modal-tag-${i}`}
                          className="rounded-full border border-line bg-surface px-2 py-0.5 text-[10.5px] font-medium text-muted"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  ) : null}
                  {replyTarget.review.comment ? (
                    <p className="text-xs leading-relaxed text-muted whitespace-pre-line">
                      &ldquo;{replyTarget.review.comment}&rdquo;
                    </p>
                  ) : null}
                </>
              )}
            </div>

            <div>
              <label
                htmlFor="official-store-reply"
                className="mb-1.5 block text-xs font-semibold text-ink"
              >
                Official Store Reply{" "}
                <span className="font-normal text-muted">(Leave blank to clear reply)</span>
              </label>
              <textarea
                id="official-store-reply"
                rows={4}
                maxLength={1500}
                value={replyDraft}
                onChange={(e) => setReplyDraft(e.target.value)}
                placeholder={
                  replyTarget.kind === "delivery"
                    ? "Thank you for rating your order and delivery! We appreciate your feedback..."
                    : "Thank you for your feedback! We're glad you loved the quality..."
                }
                className="w-full rounded-xl border border-line bg-surface px-3 py-2.5 text-xs text-ink outline-none transition focus:border-accent"
              />
              <p className="mt-1 text-right text-[11px] tabular-nums text-faint">
                {replyDraft.length} / 1500
              </p>
            </div>
          </form>
        ) : null}
      </Modal>

      {/* Photo Lightbox Modal */}
      <Modal
        open={Boolean(lightboxUrl)}
        onClose={() => setLightboxUrl(null)}
        size="lg"
        tone="brand"
        icon={<ImageIcon className="size-5" />}
        title="Customer Review Photo"
        footer={
          <button
            type="button"
            onClick={() => setLightboxUrl(null)}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink"
          >
            <Check className="size-3.5" />
            <span>Close</span>
          </button>
        }
      >
        {lightboxUrl ? (
          <div className="flex items-center justify-center overflow-hidden rounded-2xl bg-black/5 p-2 dark:bg-white/5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={lightboxUrl}
              alt="Customer submitted review photo"
              className="max-h-[65vh] rounded-xl object-contain"
            />
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
