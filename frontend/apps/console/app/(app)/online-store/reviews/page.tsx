"use client";

import {
  confirmAction,
  ErrorStateBanner,
  Modal,
  notify,
  PageHeader,
  PaginationBar,
  StatusBadge,
  StatusStrip,
} from "@selfx/ui";
import {
  BadgeCheck,
  Check,
  Eye,
  EyeOff,
  Image as ImageIcon,
  MessageSquareReply,
  RefreshCw,
  Search,
  Send,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";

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

function StarRow({ rating, size = 14 }: { rating: number; size?: number }) {
  return (
    <div className="inline-flex items-center gap-0.5" aria-label={`${rating} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((s) => (
        <Star
          key={s}
          size={size}
          className={
            s <= rating
              ? "fill-amber-400 text-amber-400"
              : "fill-surface-muted text-line dark:text-zinc-700"
          }
        />
      ))}
    </div>
  );
}

export default function OnlineStoreReviewsPage() {
  const [reviews, setReviews] = useState<ProductReviewRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [perPage] = useState(25);
  const [total, setTotal] = useState(0);
  const [lastPage, setLastPage] = useState(1);

  // Filters
  const [statusFilter, setStatusFilter] = useState<"all" | ReviewStatus>("all");
  const [ratingFilter, setRatingFilter] = useState<number | null>(null);
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [search, setSearch] = useState("");

  // Action busy state & modals
  const [busyId, setBusyId] = useState<string | null>(null);
  const [replyingReview, setReplyingReview] = useState<ProductReviewRow | null>(null);
  const [replyDraft, setReplyDraft] = useState("");
  const [savingReply, setSavingReply] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  const fetchReviews = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        page: String(page),
        per_page: String(perPage),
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
      const json = (await res.json().catch(() => null)) as {
        data?: ProductReviewRow[];
        meta?: { total?: number; last_page?: number; current_page?: number };
        error?: { message?: string };
        message?: string;
      } | null;

      if (!res.ok) {
        throw new Error(json?.error?.message || json?.message || `HTTP ${res.status}`);
      }
      const rows = Array.isArray(json?.data) ? json.data : [];
      setReviews(rows);
      setTotal(Number(json?.meta?.total ?? rows.length));
      setLastPage(Math.max(1, Number(json?.meta?.last_page ?? 1)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load customer reviews.");
    } finally {
      setLoading(false);
    }
  }, [page, perPage, statusFilter, ratingFilter, verifiedOnly]);

  useEffect(() => {
    void fetchReviews();
  }, [fetchReviews]);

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
      setReviews((prev) =>
        prev.map((r) => (r.id === review.id ? { ...r, status: nextStatus } : r)),
      );
      notify.success(nextStatus === "published" ? "Review published on storefront." : "Review hidden from storefront.");
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to update review.");
    } finally {
      setBusyId(null);
    }
  }

  function openReplyModal(review: ProductReviewRow) {
    setReplyingReview(review);
    setReplyDraft(review.merchant_reply ?? "");
  }

  async function handleSaveReply(e: FormEvent) {
    e.preventDefault();
    if (!replyingReview) return;
    setSavingReply(true);
    try {
      const cleanReply = replyDraft.trim();
      const res = await fetch(`/api/v1/reviews/${replyingReview.id}`, {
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
        throw new Error(json?.error?.message || "Failed to save merchant reply.");
      }
      setReviews((prev) =>
        prev.map((r) =>
          r.id === replyingReview.id
            ? {
                ...r,
                merchant_reply: json?.data?.merchant_reply ?? (cleanReply || null),
                merchant_replied_at: json?.data?.merchant_replied_at ?? (cleanReply ? new Date().toISOString() : null),
              }
            : r,
        ),
      );
      notify.success(cleanReply ? "Merchant reply published." : "Merchant reply removed.");
      setReplyingReview(null);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to save reply.");
    } finally {
      setSavingReply(false);
    }
  }

  async function handleDelete(review: ProductReviewRow) {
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
      setReviews((prev) => prev.filter((r) => r.id !== review.id));
      setTotal((t) => Math.max(0, t - 1));
      notify.success("Review deleted.");
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to delete review.");
    } finally {
      setBusyId(null);
    }
  }

  const filteredReviews = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return reviews;
    return reviews.filter(
      (r) =>
        (r.item_name ?? "").toLowerCase().includes(q) ||
        (r.item_sku ?? "").toLowerCase().includes(q) ||
        (r.customer_name ?? "").toLowerCase().includes(q) ||
        (r.customer_phone ?? "").toLowerCase().includes(q) ||
        (r.title ?? "").toLowerCase().includes(q) ||
        (r.body ?? "").toLowerCase().includes(q),
    );
  }, [reviews, search]);

  const kpis = useMemo(() => {
    const count = reviews.length;
    const sum = reviews.reduce((acc, r) => acc + (Number(r.rating) || 0), 0);
    const avg = count > 0 ? sum / count : 0;
    const published = reviews.filter((r) => r.status === "published").length;
    const hiddenOrPending = reviews.filter((r) => r.status !== "published").length;
    const verified = reviews.filter((r) => Boolean(r.is_verified_purchase)).length;
    const replied = reviews.filter((r) => Boolean(r.merchant_reply)).length;
    const dist: Record<number, number> = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
    for (const r of reviews) {
      const k = Math.max(1, Math.min(5, Math.round(Number(r.rating) || 5)));
      dist[k] = (dist[k] ?? 0) + 1;
    }
    return { count, avg, published, hiddenOrPending, verified, replied, dist };
  }, [reviews]);

  return (
    <div className="space-y-5">
      <PageHeader
        icon={<Star className="size-5" />}
        title="Product Reviews & Ratings"
        description="Moderate verified buyer product reviews, inspect customer photos, publish or hide submissions, and post official store replies."
        chips={[
          { label: `${total} total`, tone: "neutral" },
          { label: `${kpis.avg.toFixed(1)} ★ avg`, tone: "warn" },
          { label: `${kpis.verified} verified buyers`, tone: "success" },
          { label: `${kpis.replied} replied`, tone: "info" },
        ]}
        actions={
          <button
            type="button"
            onClick={() => void fetchReviews()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink transition hover:bg-surface-muted cursor-pointer"
          >
            <RefreshCw className={`size-3.5 text-muted ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        }
      />

      {error ? (
        <ErrorStateBanner
          title="Could not load reviews"
          message={error}
          onRetry={() => void fetchReviews()}
          retrying={loading}
        />
      ) : null}

      {/* Star Rating Summary KPIs + Histogram */}
      <div className="grid gap-3.5 lg:grid-cols-12">
        <div className="grid gap-3.5 sm:grid-cols-2 lg:col-span-7 lg:grid-cols-2">
          <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
            <p className="text-xs font-medium text-muted">Average Rating</p>
            <div className="mt-1.5 flex items-baseline gap-2.5">
              <span className="num text-3xl font-bold tracking-tight text-ink">
                {kpis.avg.toFixed(1)}
              </span>
              <StarRow rating={Math.round(kpis.avg)} size={16} />
            </div>
            <p className="mt-1 text-[11px] text-muted">
              Based on {total.toLocaleString()} customer review{total === 1 ? "" : "s"}
            </p>
          </div>

          <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
            <p className="text-xs font-medium text-muted">Verified Purchases</p>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="num text-3xl font-bold tracking-tight text-emerald-600 dark:text-emerald-400">
                {kpis.count > 0 ? Math.round((kpis.verified / kpis.count) * 100) : 0}%
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-950/45 dark:text-emerald-300">
                <BadgeCheck className="size-3.5" />
                {kpis.verified} verified
              </span>
            </div>
            <p className="mt-1 text-[11px] text-muted">
              Auto-matched against delivered store orders
            </p>
          </div>

          <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
            <p className="text-xs font-medium text-muted">Published vs Moderated</p>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="num text-2xl font-bold text-ink">{kpis.published}</span>
              <span className="text-xs text-muted">published</span>
              <span className="text-faint">·</span>
              <span className="num text-lg font-semibold text-amber-600 dark:text-amber-400">
                {kpis.hiddenOrPending}
              </span>
              <span className="text-xs text-muted">pending / hidden</span>
            </div>
          </div>

          <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
            <p className="text-xs font-medium text-muted">Merchant Response Rate</p>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="num text-2xl font-bold text-ink">
                {kpis.count > 0 ? Math.round((kpis.replied / kpis.count) * 100) : 0}%
              </span>
              <span className="text-xs text-muted">({kpis.replied} replies posted)</span>
            </div>
          </div>
        </div>

        {/* 5 -> 1 Star Distribution */}
        <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs lg:col-span-5">
          <div className="mb-2.5 flex items-center justify-between">
            <h3 className="text-xs font-bold text-ink">Star Breakdown</h3>
            {ratingFilter !== null ? (
              <button
                type="button"
                onClick={() => {
                  setRatingFilter(null);
                  setPage(1);
                }}
                className="text-[11px] font-semibold text-accent hover:underline cursor-pointer"
              >
                Clear {ratingFilter}★ filter
              </button>
            ) : (
              <span className="text-[11px] text-muted">Click a bar to filter</span>
            )}
          </div>
          <div className="space-y-2">
            {[5, 4, 3, 2, 1].map((star) => {
              const cnt = kpis.dist[star] ?? 0;
              const pct = kpis.count > 0 ? Math.round((cnt / kpis.count) * 100) : 0;
              const selected = ratingFilter === star;
              return (
                <button
                  key={star}
                  type="button"
                  onClick={() => {
                    setRatingFilter((prev) => (prev === star ? null : star));
                    setPage(1);
                  }}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-1 text-xs transition cursor-pointer ${
                    selected ? "bg-accent-soft/60 ring-1 ring-accent/30" : "hover:bg-surface-muted/60"
                  }`}
                >
                  <span className="inline-flex w-10 items-center gap-1 font-bold text-ink">
                    {star}
                    <Star className="size-3 fill-amber-400 text-amber-400" />
                  </span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-muted">
                    <div
                      className={`h-full rounded-full transition-all ${
                        star >= 4 ? "bg-emerald-500" : star === 3 ? "bg-amber-400" : "bg-rose-500"
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <span className="num w-14 text-right text-[11px] font-semibold text-muted">
                    {cnt} ({pct}%)
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Reviews Moderation List Container */}
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        <StatusStrip status={kpis.published > 0 ? "active" : "draft"} />

        {/* Filter Bar */}
        <div className="flex flex-col gap-3 border-b border-line p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative w-full lg:w-80">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search product, SKU, customer, review text..."
              className="h-9.5 w-full rounded-xl border border-line bg-surface pl-9 pr-8 text-xs text-ink outline-none focus:border-accent"
            />
            {search ? (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="absolute top-1/2 right-2.5 -translate-y-1/2 text-muted hover:text-ink cursor-pointer"
              >
                <X className="size-3.5" />
              </button>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink">
              <input
                type="checkbox"
                checked={verifiedOnly}
                onChange={(e) => {
                  setVerifiedOnly(e.target.checked);
                  setPage(1);
                }}
                className="size-3.5 rounded accent-accent"
              />
              <BadgeCheck className="size-3.5 text-emerald-600" />
              <span>Verified Only</span>
            </label>

            <div className="inline-flex items-center gap-1 rounded-xl border border-line bg-surface-muted/60 p-1">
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
                    setPage(1);
                  }}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition cursor-pointer ${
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

        {/* Review Rows */}
        {loading && reviews.length === 0 ? (
          <div className="space-y-3 p-4">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-28 animate-pulse rounded-2xl bg-surface-muted" />
            ))}
          </div>
        ) : filteredReviews.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-5 py-14 text-center">
            <div className="flex size-12 items-center justify-center rounded-2xl bg-surface-muted text-muted">
              <Star className="size-5" />
            </div>
            <p className="mt-3 text-sm font-bold text-ink">No customer reviews found</p>
            <p className="mt-1 max-w-md text-xs text-muted">
              Verified product reviews submitted on your online storefront will appear here for moderation and merchant replies.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-line">
            {filteredReviews.map((review) => {
              const photos = parsePhotoUrls(review.photo_urls);
              const isVerified = Boolean(review.is_verified_purchase);
              const isBusy = busyId === review.id;
              return (
                <article key={review.id} className="p-4 sm:p-5 transition hover:bg-surface-muted/25">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 flex-1 space-y-2">
                      {/* Header Meta */}
                      <div className="flex flex-wrap items-center gap-2">
                        <StarRow rating={review.rating} />
                        <StatusBadge
                          status={
                            review.status === "published"
                              ? "active"
                              : review.status === "pending"
                                ? "pending"
                                : "inactive"
                          }
                          label={review.status}
                        />
                        {isVerified ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/45 dark:text-emerald-300">
                            <BadgeCheck className="size-3.5" />
                            Verified Buyer
                          </span>
                        ) : null}
                        <span className="text-[11px] text-faint">
                          {new Date(review.created_at).toLocaleDateString("en-IN", {
                            day: "2-digit",
                            month: "short",
                            year: "numeric",
                          })}
                        </span>
                      </div>

                      {/* Product & Reviewer */}
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-bold text-ink">
                          {review.item_name || review.item_sku || "Store Product"}
                        </span>
                        {review.item_sku ? (
                          <span className="rounded-md bg-surface-muted px-1.5 py-0.5 font-mono text-[10.5px] text-muted">
                            {review.item_sku}
                          </span>
                        ) : null}
                        <span className="text-faint">·</span>
                        <span className="font-medium text-muted">
                          by <strong className="text-ink">{review.customer_name || "Shopper"}</strong>
                          {review.customer_phone ? ` (${review.customer_phone})` : ""}
                        </span>
                      </div>

                      {/* Title & Body */}
                      {review.title ? (
                        <h4 className="text-sm font-bold text-ink">{review.title}</h4>
                      ) : null}
                      {review.body ? (
                        <p className="max-w-3xl text-xs leading-relaxed text-ink/90 whitespace-pre-line">
                          {review.body}
                        </p>
                      ) : null}

                      {/* Photo Thumbnails */}
                      {photos.length > 0 ? (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {photos.map((url, idx) => (
                            <button
                              key={`${review.id}-photo-${idx}`}
                              type="button"
                              onClick={() => setLightboxUrl(url)}
                              className="group relative size-16 overflow-hidden rounded-xl border border-line bg-surface-muted transition hover:border-accent cursor-pointer"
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

                      {/* Existing Merchant Reply Callout */}
                      {review.merchant_reply ? (
                        <div className="mt-2 max-w-3xl rounded-xl border border-accent/25 bg-accent-soft/45 p-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-accent">
                              <MessageSquareReply className="size-3.5" />
                              Store Reply
                            </span>
                            {review.merchant_replied_at ? (
                              <span className="text-[10.5px] text-muted">
                                {new Date(review.merchant_replied_at).toLocaleDateString("en-IN", {
                                  day: "2-digit",
                                  month: "short",
                                })}
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-1 text-xs leading-relaxed text-ink">
                            {review.merchant_reply}
                          </p>
                        </div>
                      ) : null}
                    </div>

                    {/* Action Buttons */}
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5 sm:flex-col sm:items-end">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleToggleVisibility(review)}
                          className={`inline-flex h-8 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition disabled:opacity-50 cursor-pointer ${
                            review.status === "published"
                              ? "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-900/60 dark:bg-amber-950/45 dark:text-amber-300"
                              : "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900/60 dark:bg-emerald-950/45 dark:text-emerald-300"
                          }`}
                        >
                          {review.status === "published" ? (
                            <>
                              <EyeOff className="size-3.5" />
                              Hide
                            </>
                          ) : (
                            <>
                              <Eye className="size-3.5" />
                              Publish
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => openReplyModal(review)}
                          className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink transition hover:border-accent/45 hover:text-accent cursor-pointer"
                        >
                          <MessageSquareReply className="size-3.5" />
                          {review.merchant_reply ? "Edit Reply" : "Reply"}
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDelete(review)}
                          title="Delete review"
                          className="inline-flex size-8 items-center justify-center rounded-xl bg-rose-50 text-rose-600 transition hover:bg-rose-100 disabled:opacity-50 dark:bg-rose-950/40 dark:text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {lastPage > 1 ? (
          <div className="px-4 pb-4">
            <PaginationBar
              page={page}
              total={total}
              perPage={perPage}
              onPageChange={setPage}
            />
          </div>
        ) : null}
      </div>

      {/* Merchant Reply Gradient Modal */}
      <Modal
        open={Boolean(replyingReview)}
        onClose={() => setReplyingReview(null)}
        size="md"
        tone="info"
        icon={<MessageSquareReply className="size-5" />}
        eyebrow="Public Storefront Response"
        title="Merchant Reply"
        description={
          replyingReview
            ? `Replying to ${replyingReview.customer_name || "Shopper"}'s ${replyingReview.rating}★ review on ${replyingReview.item_name || "Product"}`
            : undefined
        }
        footer={
          <>
            <button
              type="button"
              onClick={() => setReplyingReview(null)}
              disabled={savingReply}
              className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="merchant-reply-form"
              disabled={savingReply}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer"
            >
              <Send className="size-3.5" />
              {savingReply ? "Saving..." : "Save Reply"}
            </button>
          </>
        }
      >
        {replyingReview ? (
          <form id="merchant-reply-form" onSubmit={(e) => void handleSaveReply(e)} className="space-y-4">
            <div className="rounded-xl border border-line bg-surface-muted/40 p-3">
              <div className="flex items-center gap-2">
                <StarRow rating={replyingReview.rating} size={13} />
                <span className="text-xs font-bold text-ink">
                  {replyingReview.title || replyingReview.item_name}
                </span>
              </div>
              {replyingReview.body ? (
                <p className="mt-1.5 text-xs text-muted">{replyingReview.body}</p>
              ) : null}
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-ink">
                Official Store Reply <span className="font-normal text-muted">(Leave blank to clear reply)</span>
              </label>
              <textarea
                rows={4}
                maxLength={1500}
                value={replyDraft}
                onChange={(e) => setReplyDraft(e.target.value)}
                placeholder="Thank you for your feedback! We're glad you loved the freshness..."
                className="w-full rounded-xl border border-line bg-surface px-3 py-2.5 text-xs text-ink outline-none focus:border-accent"
              />
              <p className="mt-1 text-right text-[11px] text-faint">{replyDraft.length} / 1500</p>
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
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink cursor-pointer"
          >
            <Check className="size-3.5" />
            Close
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
