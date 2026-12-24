"use client";

import {
  BadgeCheck,
  CheckCircle2,
  ChevronDown,
  Loader2,
  MessageSquare,
  Send,
  Star,
  Store,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  fetchProductReviews,
  readActiveStoreSlug,
  readCustomerSession,
  submitProductReview,
  type StorefrontProductReview,
} from "../lib/storefront-client";

export interface ProductReviewsSectionProps {
  storeSlug?: string;
  productId: string;
  productName?: string;
  initialAvgRating?: number | null;
  initialReviewCount?: number | null;
  brandPrimaryColor: string;
  darkMode?: boolean;
  isSignedIn?: boolean;
  compact?: boolean;
  onRequestSignIn?: () => void;
  onSummaryUpdated?: (summary: { avg_rating: number; review_count: number }) => void;
}

const STAR_ROWS = [5, 4, 3, 2, 1] as const;

export function ProductReviewsSection({
  storeSlug,
  productId,
  productName,
  initialAvgRating,
  initialReviewCount,
  brandPrimaryColor,
  darkMode = false,
  isSignedIn,
  compact = false,
  onRequestSignIn,
  onSummaryUpdated,
}: ProductReviewsSectionProps) {
  const effectiveSlug = useMemo(
    () => (storeSlug?.trim() || readActiveStoreSlug("").trim()),
    [storeSlug],
  );
  const primary = brandPrimaryColor?.trim() || "#f26b21";

  const [avgRating, setAvgRating] = useState<number>(
    typeof initialAvgRating === "number" && Number.isFinite(initialAvgRating)
      ? initialAvgRating
      : 0,
  );
  const [reviewCount, setReviewCount] = useState<number>(
    typeof initialReviewCount === "number" && Number.isFinite(initialReviewCount)
      ? initialReviewCount
      : 0,
  );
  const [histogram, setHistogram] = useState<Record<string, number>>({
    "5": 0,
    "4": 0,
    "3": 0,
    "2": 0,
    "1": 0,
  });
  const [reviews, setReviews] = useState<StorefrontProductReview[]>([]);
  const [page, setPage] = useState(1);
  const [lastPage, setLastPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  // Review composer state
  const [composerOpen, setComposerOpen] = useState(false);
  const [selectedStars, setSelectedStars] = useState(5);
  const [hoverStars, setHoverStars] = useState(0);
  const [titleInput, setTitleInput] = useState("");
  const [bodyInput, setBodyInput] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const hasCustomerSession = Boolean(isSignedIn || readCustomerSession()?.token);
  const onSummaryUpdatedRef = useRef(onSummaryUpdated);
  onSummaryUpdatedRef.current = onSummaryUpdated;

  const loadReviews = useCallback(
    async (targetPage = 1, append = false) => {
      if (!effectiveSlug || !productId) return;
      if (append) setLoadingMore(true);
      else setLoading(true);
      try {
        const res = await fetchProductReviews(
          effectiveSlug,
          productId,
          targetPage,
          compact ? 5 : 10,
        );
        if (!res) return;
        setAvgRating(res.avg_rating);
        setReviewCount(res.review_count);
        setHistogram(res.histogram);
        setPage(res.pagination.page);
        setLastPage(res.pagination.last_page);
        setReviews((prev) => (append ? [...prev, ...res.reviews] : res.reviews));
        onSummaryUpdatedRef.current?.({
          avg_rating: res.avg_rating,
          review_count: res.review_count,
        });
      } finally {
        if (append) setLoadingMore(false);
        else setLoading(false);
      }
    },
    [effectiveSlug, productId, compact],
  );

  const initialRatingRef = useRef({ avg: initialAvgRating, count: initialReviewCount });
  initialRatingRef.current = { avg: initialAvgRating, count: initialReviewCount };

  useEffect(() => {
    const initAvg = initialRatingRef.current.avg;
    const initCnt = initialRatingRef.current.count;
    setAvgRating(
      typeof initAvg === "number" && Number.isFinite(initAvg)
        ? initAvg
        : 0,
    );
    setReviewCount(
      typeof initCnt === "number" && Number.isFinite(initCnt)
        ? initCnt
        : 0,
    );
    setReviews([]);
    setPage(1);
    setLastPage(1);
    setComposerOpen(false);
    setFeedback(null);
    void loadReviews(1, false);
  }, [productId, effectiveSlug, loadReviews]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveSlug || !productId || submitting) return;
    if (!hasCustomerSession) {
      setFeedback({ ok: false, text: "Please sign in to submit a review." });
      onRequestSignIn?.();
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await submitProductReview(effectiveSlug, productId, {
        rating: selectedStars,
        title: titleInput,
        body: bodyInput,
      });
      if (!res.ok) {
        setFeedback({ ok: false, text: res.message });
        if (res.status === 401) {
          onRequestSignIn?.();
        }
        return;
      }
      setTitleInput("");
      setBodyInput("");
      setComposerOpen(false);
      setFeedback({ ok: true, text: "Thank you! Your verified review has been published." });
      await loadReviews(1, false);
    } finally {
      setSubmitting(false);
    }
  };

  if (!effectiveSlug || !productId) return null;

  const cardSurface = darkMode
    ? "border-[#2A303C] bg-[#1A1F2C] text-slate-100"
    : "border-slate-200/80 bg-[#FAF9F7] text-slate-900";
  const innerSurface = darkMode
    ? "border-[#2A303C] bg-[#151923]"
    : "border-slate-200/80 bg-white";
  const mutedText = darkMode ? "text-slate-400" : "text-slate-500";
  const totalHistogram = Math.max(
    reviewCount,
    STAR_ROWS.reduce((sum, s) => sum + Number(histogram[String(s)] ?? 0), 0),
  );
  const activeStars = hoverStars || selectedStars;

  return (
    <section
      aria-label="Customer reviews"
      className={`rounded-2xl border ${compact ? "p-3.5 space-y-3" : "p-4 sm:p-5 space-y-4"} ${cardSurface}`}
    >
      {/* Header + Write Review CTA */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <MessageSquare size={compact ? 14 : 16} style={{ color: primary }} className="shrink-0" />
          <h3 className={`${compact ? "text-[13px]" : "text-[15px]"} font-extrabold tracking-tight`}>
            Ratings &amp; Reviews
          </h3>
          {reviewCount > 0 ? (
            <span
              className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold tabular-nums ${
                darkMode ? "bg-white/10 text-slate-300" : "bg-slate-200/70 text-slate-700"
              }`}
            >
              {reviewCount}
            </span>
          ) : null}
        </div>

        {hasCustomerSession ? (
          <button
            type="button"
            onClick={() => {
              setComposerOpen((v) => !v);
              setFeedback(null);
            }}
            style={
              composerOpen
                ? undefined
                : {
                    borderColor: primary,
                    color: primary,
                  }
            }
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11.5px] font-bold transition hover:opacity-90 cursor-pointer ${
              composerOpen
                ? darkMode
                  ? "border-[#2A303C] bg-[#151923] text-slate-300"
                  : "border-slate-200 bg-white text-slate-600"
                : darkMode
                  ? "bg-[#151923]"
                  : "bg-white"
            }`}
          >
            <Star size={12.5} className={!composerOpen ? "fill-current" : ""} />
            <span>{composerOpen ? "Cancel" : "Write a Review"}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              if (onRequestSignIn) {
                onRequestSignIn();
              } else if (typeof window !== "undefined") {
                window.location.href = `/account?store=${encodeURIComponent(effectiveSlug)}`;
              }
            }}
            className={`inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 text-[11.5px] font-bold transition hover:opacity-90 cursor-pointer ${innerSurface}`}
            style={{ color: primary }}
          >
            <span>Sign in to review</span>
          </button>
        )}
      </div>

      {/* Rating Summary + 5★ -> 1★ Distribution Bars */}
      <div className={`grid gap-3 rounded-xl border p-3 ${compact ? "grid-cols-1" : "sm:grid-cols-12 sm:items-center"} ${innerSurface}`}>
        <div className={`${compact ? "flex items-center justify-between" : "sm:col-span-4 flex flex-col items-center justify-center text-center"} gap-1`}>
          <div className="flex items-center gap-1.5">
            <span className={`${compact ? "text-[24px]" : "text-[30px]"} font-extrabold leading-none tabular-nums`}>
              {reviewCount > 0 ? avgRating.toFixed(1) : "—"}
            </span>
            <Star
              size={compact ? 18 : 22}
              className={
                reviewCount > 0
                  ? "fill-amber-400 text-amber-400"
                  : darkMode
                    ? "text-slate-600"
                    : "text-slate-300"
              }
            />
          </div>
          <div className={`text-[11.5px] font-medium ${mutedText}`}>
            {reviewCount > 0
              ? `Based on ${reviewCount} review${reviewCount === 1 ? "" : "s"}`
              : "No reviews yet"}
          </div>
        </div>

        <div className={`${compact ? "" : "sm:col-span-8"} space-y-1.5`}>
          {STAR_ROWS.map((star) => {
            const count = Number(histogram[String(star)] ?? 0);
            const pct = totalHistogram > 0 ? Math.round((count / totalHistogram) * 100) : 0;
            return (
              <div key={star} className="flex items-center gap-2 text-[11px]">
                <span className="inline-flex w-7 shrink-0 items-center justify-end gap-0.5 font-bold tabular-nums">
                  <span>{star}</span>
                  <Star size={10} className="fill-amber-400 text-amber-400" />
                </span>
                <div
                  className={`h-2 flex-1 overflow-hidden rounded-full ${
                    darkMode ? "bg-[#232938]" : "bg-slate-100"
                  }`}
                >
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${pct}%`,
                      backgroundColor: star >= 4 ? "#16A34A" : star === 3 ? "#F59E0B" : "#EF4444",
                    }}
                  />
                </div>
                <span className={`w-7 shrink-0 text-right font-semibold tabular-nums ${mutedText}`}>
                  {count}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Inline Feedback Banner */}
      {feedback ? (
        <div
          className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-[12px] font-semibold ${
            feedback.ok
              ? darkMode
                ? "border-emerald-800/70 bg-emerald-950/50 text-emerald-300"
                : "border-emerald-200 bg-emerald-50 text-emerald-700"
              : darkMode
                ? "border-rose-800/70 bg-rose-950/50 text-rose-300"
                : "border-rose-200 bg-rose-50 text-rose-700"
          }`}
        >
          {feedback.ok ? <CheckCircle2 size={14} className="shrink-0" /> : null}
          <span>{feedback.text}</span>
        </div>
      ) : null}

      {/* Write a Review Inline Composer */}
      {composerOpen ? (
        <form onSubmit={(e) => void handleSubmit(e)} className={`rounded-xl border p-3.5 space-y-3 ${innerSurface}`}>
          <div className="space-y-1">
            <label className={`block text-[11.5px] font-bold ${mutedText}`}>
              Your Rating{productName ? ` for ${productName}` : ""}
            </label>
            <div className="flex items-center gap-1" role="radiogroup" aria-label="Star rating">
              {[1, 2, 3, 4, 5].map((starVal) => {
                const filled = starVal <= activeStars;
                return (
                  <button
                    key={starVal}
                    type="button"
                    onMouseEnter={() => setHoverStars(starVal)}
                    onMouseLeave={() => setHoverStars(0)}
                    onClick={() => setSelectedStars(starVal)}
                    aria-label={`Rate ${starVal} out of 5 stars`}
                    className="p-0.5 transition hover:scale-110 active:scale-95 cursor-pointer"
                  >
                    <Star
                      size={22}
                      className={
                        filled
                          ? "fill-amber-400 text-amber-400"
                          : darkMode
                            ? "text-slate-600"
                            : "text-slate-300"
                      }
                    />
                  </button>
                );
              })}
              <span className="ml-2 text-[12px] font-bold tabular-nums">{selectedStars} / 5</span>
            </div>
          </div>

          <div className="space-y-1">
            <label className={`block text-[11.5px] font-bold ${mutedText}`}>
              Review Headline <span className="font-normal opacity-75">(optional)</span>
            </label>
            <input
              type="text"
              maxLength={160}
              value={titleInput}
              onChange={(e) => setTitleInput(e.target.value)}
              placeholder="e.g. Super fresh & neatly packed"
              className={`h-9 w-full rounded-xl border px-3 text-[12.5px] outline-none ${
                darkMode
                  ? "border-[#2A303C] bg-[#1A1F2C] text-white placeholder:text-slate-500"
                  : "border-slate-200 bg-slate-50 text-slate-900 placeholder:text-slate-400"
              }`}
            />
          </div>

          <div className="space-y-1">
            <label className={`block text-[11.5px] font-bold ${mutedText}`}>
              Review Details <span className="font-normal opacity-75">(optional)</span>
            </label>
            <textarea
              rows={3}
              maxLength={2000}
              value={bodyInput}
              onChange={(e) => setBodyInput(e.target.value)}
              placeholder="Share quality, taste, freshness, or packaging feedback..."
              className={`w-full rounded-xl border px-3 py-2 text-[12.5px] outline-none resize-none ${
                darkMode
                  ? "border-[#2A303C] bg-[#1A1F2C] text-white placeholder:text-slate-500"
                  : "border-slate-200 bg-slate-50 text-slate-900 placeholder:text-slate-400"
              }`}
            />
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setComposerOpen(false)}
              className={`h-9 rounded-xl border px-3.5 text-[12px] font-bold cursor-pointer ${
                darkMode
                  ? "border-[#2A303C] text-slate-300 hover:bg-[#232938]"
                  : "border-slate-200 text-slate-600 hover:bg-slate-50"
              }`}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              style={{ backgroundColor: primary }}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl px-4 text-[12px] font-bold text-white shadow-2xs transition hover:opacity-95 disabled:opacity-60 cursor-pointer"
            >
              {submitting ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
              <span>{submitting ? "Submitting..." : "Submit Review"}</span>
            </button>
          </div>
        </form>
      ) : null}

      {/* Reviews List */}
      {loading && reviews.length === 0 ? (
        <div className={`flex items-center justify-center gap-2 py-5 text-[12px] ${mutedText}`}>
          <Loader2 size={14} className="animate-spin" />
          <span>Loading verified reviews...</span>
        </div>
      ) : reviews.length === 0 ? (
        <div
          className={`rounded-xl border border-dashed px-4 py-5 text-center text-[12px] ${
            darkMode ? "border-[#2A303C] text-slate-400" : "border-slate-200 text-slate-500"
          }`}
        >
          Be the first to share a verified review for this product.
        </div>
      ) : (
        <div className="space-y-2.5">
          {reviews.map((rev) => (
            <article key={rev.id} className={`rounded-xl border p-3 space-y-2 ${innerSurface}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  <span className="inline-flex items-center gap-0.5 rounded-md bg-emerald-600 px-1.5 py-0.5 text-[10.5px] font-extrabold text-white tabular-nums">
                    <span>{rev.rating}</span>
                    <Star size={9.5} className="fill-white text-white" />
                  </span>
                  <span className="text-[12.5px] font-bold truncate">{rev.reviewer_name}</span>
                  {rev.is_verified_purchase ? (
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                        darkMode
                          ? "border-emerald-800/70 bg-emerald-950/50 text-emerald-300"
                          : "border-emerald-200 bg-emerald-50 text-emerald-700"
                      }`}
                    >
                      <BadgeCheck size={11} />
                      <span>Verified Buyer</span>
                    </span>
                  ) : null}
                </div>
                <span className={`text-[10.5px] font-medium ${mutedText}`}>
                  {new Date(rev.created_at).toLocaleDateString("en-IN", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })}
                </span>
              </div>

              {rev.title ? (
                <div className="text-[12.5px] font-bold leading-snug">{rev.title}</div>
              ) : null}
              {rev.body ? (
                <p
                  className={`text-[12px] leading-relaxed whitespace-pre-line ${
                    darkMode ? "text-slate-300" : "text-slate-600"
                  }`}
                >
                  {rev.body}
                </p>
              ) : null}

              {rev.merchant_reply ? (
                <div
                  className={`rounded-xl border-l-[3px] px-3 py-2 text-[11.5px] space-y-0.5 ${
                    darkMode ? "bg-[#1E2433] text-slate-300" : "bg-slate-50 text-slate-700"
                  }`}
                  style={{ borderLeftColor: primary }}
                >
                  <div className="flex items-center gap-1.5 text-[10.5px] font-bold" style={{ color: primary }}>
                    <Store size={11.5} />
                    <span>Store Reply</span>
                  </div>
                  <p className="leading-relaxed">{rev.merchant_reply}</p>
                </div>
              ) : null}
            </article>
          ))}

          {page < lastPage ? (
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => void loadReviews(page + 1, true)}
              className={`flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border text-[12px] font-bold transition hover:opacity-90 disabled:opacity-60 cursor-pointer ${innerSurface}`}
              style={{ color: primary }}
            >
              {loadingMore ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <ChevronDown size={14} />
              )}
              <span>{loadingMore ? "Loading..." : "Load more reviews"}</span>
            </button>
          ) : null}
        </div>
      )}
    </section>
  );
}
