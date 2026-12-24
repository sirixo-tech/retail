"use client";

import {
  ArrowLeft,
  Ban,
  Check,
  ChevronLeft,
  ChevronRight,
  Heart,
  Layers,
  Minus,
  Moon,
  Package,
  Plus,
  Repeat,
  RotateCcw,
  Ruler,
  Share2,
  ShieldCheck,
  Shirt,
  ShoppingBag,
  ShoppingCart,
  Star,
  Sun,
  Tag,
  Truck,
} from "lucide-react";
import { type TouchEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  extractProductMasterSpecs,
  readActiveStoreSlug,
  type StorefrontAddress,
} from "../lib/storefront-client";
import { localizeProductName, tStorefront } from "../lib/storefront-i18n";
import { ProductReviewsSection } from "./product-reviews-section";
import { SubscriptionDrawerModal } from "./subscription-drawer-modal";

export interface ProductDetailItem {
  id: string;
  slug?: string | null;
  sku?: string | null;
  name: string;
  selling_price_paise: number | null;
  mrp_paise?: number | null;
  category?: string | null;
  category_name?: string | null;
  sub_category?: string | null;
  brand?: string | null;
  brand_name?: string | null;
  unit_short?: string | null;
  sold_by?: "unit" | "weight" | string | null;
  image?: string | null;
  image_url?: string | null;
  gallery?: string[];
  on_hand?: number;
  available_qty?: number;
  track_stock?: boolean;
  is_available?: boolean;
  in_stock?: boolean;
  description?: string | null;
  variant_group_id?: string | null;
  variant_label?: string | null;
  variant_parent_name?: string | null;
  variants?: ProductDetailItem[];
  allVariants?: ProductDetailItem[];
  fashion_enabled?: boolean;
  combo_components?: Array<{
    store_item_id?: string;
    sku?: string;
    name?: string;
    item_name?: string;
    title?: string;
    qty?: number;
    quantity?: number;
    unit?: string;
  }> | null;
  details?: Record<string, unknown> | string | null;
  translations?: Record<string, { name?: string; description?: string }> | null;
  is_returnable?: boolean;
  return_window_days?: number | null;
  pack_size?: string | null;
  pack_config_units?: string | null;
  packaging_type?: string | null;
  product_form?: string | null;
  selling_format?: string | null;
  shelf_life?: string | null;
  shelf_life_value?: number | null;
  shelf_life_unit?: string | null;
  storage_type?: string | null;
  fssai_license_no?: string | null;
  manufacturer?: string | null;
  inventory_classification?: string | null;
  avg_rating?: number | null;
  review_count?: number | null;
  is_subscribable?: boolean;
  subscription_discount_bps?: number | null;
  subscription_frequencies?: string[] | null;
}

export interface StorefrontProductDetailViewProps {
  product: ProductDetailItem;
  allProducts?: ProductDetailItem[];
  relatedProducts?: ProductDetailItem[];
  storeName: string;
  storeSlug?: string;
  brandPrimaryColor: string;
  darkMode?: boolean;
  hasCustomPageBackground?: boolean;
  onlineSettings?: any;
  deliveryEtaLabel?: string | null;
  qtyInCart: number;
  totalCartCount?: number;
  wishlistIds?: string[];
  showWishlist?: boolean;
  showMrpStrike?: boolean;
  showDiscountBadge?: boolean;
  lowStockThreshold?: number;
  selectedLanguage?: string;
  tryonEnabled?: boolean;
  enableDarkModeToggle?: boolean;
  onToggleDarkMode?: () => void;
  formatPrice: (paise: number) => string;
  resolveImage?: (item: ProductDetailItem) => string | null;
  onBack: () => void;
  onAddQty: (item: ProductDetailItem, qtyToAdd: number) => void;
  onBuyNow?: (item: ProductDetailItem, qtyToAdd: number) => void;
  onOpenCart?: () => void;
  onToggleWishlist?: (id: string) => void;
  onSelectProduct: (item: ProductDetailItem) => void;
  onSelectCategory?: (category: string) => void;
  onSelectBrand?: (brand: string) => void;
  onOpenTryOn?: (item: ProductDetailItem) => void;
  onSelectFashionSize?: (item: ProductDetailItem) => void;
  isSignedIn?: boolean;
  customerAddresses?: StorefrontAddress[];
  onRequestSignIn?: () => void;
  onRatingUpdated?: (productId: string, avgRating: number, reviewCount: number) => void;
}

function parseDetailsSafe(raw: unknown): Record<string, any> {
  if (!raw) return {};
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? (parsed as Record<string, any>) : {};
    } catch {
      return {};
    }
  }
  if (typeof raw === "object") return raw as Record<string, any>;
  return {};
}

function defaultResolveImage(item: ProductDetailItem): string | null {
  if (item.image && typeof item.image === "string" && item.image.trim()) return item.image.trim();
  if (item.image_url && typeof item.image_url === "string" && item.image_url.trim()) {
    return item.image_url.trim();
  }
  const d = parseDetailsSafe(item.details);
  if (typeof d.image === "string" && d.image.trim()) return d.image.trim();
  if (Array.isArray(d.images) && typeof d.images[0] === "string" && d.images[0].trim()) {
    return d.images[0].trim();
  }
  if (Array.isArray(d.gallery) && typeof d.gallery[0] === "string" && d.gallery[0].trim()) {
    return d.gallery[0].trim();
  }
  if (Array.isArray(item.gallery) && typeof item.gallery[0] === "string" && item.gallery[0].trim()) {
    return item.gallery[0].trim();
  }
  return null;
}

function extractGallery(
  item: ProductDetailItem,
  details: Record<string, any>,
  resolver?: (item: ProductDetailItem) => string | null,
): string[] {
  const candidates: unknown[] = [
    resolver ? resolver(item) : null,
    item.image,
    item.image_url,
    ...(Array.isArray(item.gallery) ? item.gallery : []),
    details.image,
    ...(Array.isArray(details.gallery) ? details.gallery : []),
    ...(Array.isArray(details.images) ? details.images : []),
  ];
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const c of candidates) {
    if (typeof c === "string") {
      const trimmed = c.trim();
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        unique.push(trimmed);
      }
    }
  }
  return unique;
}

export function StorefrontProductDetailView({
  product,
  allProducts = [],
  relatedProducts,
  storeName,
  storeSlug,
  brandPrimaryColor,
  darkMode = false,
  hasCustomPageBackground = false,
  onlineSettings,
  deliveryEtaLabel,
  qtyInCart,
  totalCartCount = 0,
  wishlistIds = [],
  showWishlist = true,
  showMrpStrike = true,
  showDiscountBadge = true,
  lowStockThreshold = 5,
  selectedLanguage = "en",
  tryonEnabled = false,
  enableDarkModeToggle = false,
  onToggleDarkMode,
  formatPrice,
  resolveImage,
  onBack,
  onAddQty,
  onBuyNow,
  onOpenCart,
  onToggleWishlist,
  onSelectProduct,
  onSelectCategory,
  onSelectBrand,
  onOpenTryOn,
  onSelectFashionSize,
  isSignedIn = false,
  customerAddresses = [],
  onRequestSignIn,
  onRatingUpdated,
}: StorefrontProductDetailViewProps) {
  const [selectedQty, setSelectedQty] = useState(1);
  const [activeImageIdx, setActiveImageIdx] = useState(0);
  const [descExpanded, setDescExpanded] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);
  const [justAdded, setJustAdded] = useState(false);
  const [subscribeDrawerOpen, setSubscribeDrawerOpen] = useState(false);
  const [liveRating, setLiveRating] = useState<{ avg: number; count: number }>({
    avg: typeof product.avg_rating === "number" && Number.isFinite(product.avg_rating) ? product.avg_rating : 0,
    count: typeof product.review_count === "number" && Number.isFinite(product.review_count) ? product.review_count : 0,
  });
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const resolvedSlug = useMemo(
    () => storeSlug?.trim() || readActiveStoreSlug("").trim(),
    [storeSlug],
  );

  useEffect(() => {
    setSelectedQty(1);
    setActiveImageIdx(0);
    setDescExpanded(false);
    setJustAdded(false);
    setSubscribeDrawerOpen(false);
    setLiveRating({
      avg: typeof product.avg_rating === "number" && Number.isFinite(product.avg_rating) ? product.avg_rating : 0,
      count: typeof product.review_count === "number" && Number.isFinite(product.review_count) ? product.review_count : 0,
    });
  }, [product.id, product.avg_rating, product.review_count]);

  const primary = brandPrimaryColor?.trim() || "#f26b21";
  const details = useMemo(() => parseDetailsSafe(product.details), [product.details]);
  const gallery = useMemo(
    () => extractGallery(product, details, resolveImage),
    [product, details, resolveImage],
  );
  const safeImageIdx = gallery.length > 0 ? Math.min(Math.max(0, activeImageIdx), gallery.length - 1) : 0;

  const goPrevImage = useCallback(() => {
    if (gallery.length <= 1) return;
    setActiveImageIdx((prev) => (prev - 1 + gallery.length) % gallery.length);
  }, [gallery.length]);

  const goNextImage = useCallback(() => {
    if (gallery.length <= 1) return;
    setActiveImageIdx((prev) => (prev + 1) % gallery.length);
  }, [gallery.length]);

  useEffect(() => {
    if (gallery.length <= 1 || typeof window === "undefined") return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) {
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        goPrevImage();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        goNextImage();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [gallery.length, goPrevImage, goNextImage]);

  const handleStageTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (gallery.length <= 1 || e.touches.length === 0) return;
    const t = e.touches[0];
    touchStartRef.current = { x: t.clientX, y: t.clientY };
  };

  const handleStageTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    if (gallery.length <= 1 || !touchStartRef.current || e.changedTouches.length === 0) {
      touchStartRef.current = null;
      return;
    }
    const start = touchStartRef.current;
    touchStartRef.current = null;
    const t = e.changedTouches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) >= 36 && Math.abs(dx) > Math.abs(dy)) {
      if (dx < 0) goNextImage();
      else goPrevImage();
    }
  };

  const displayName = localizeProductName(product, selectedLanguage);
  const brandName = (product.brand || product.brand_name || "").trim();
  const categoryName = (product.category || product.category_name || "").trim();
  const unitLabel = (product.unit_short || "").trim();
  const soldByWeight =
    String(product.sold_by || details.sold_by || "").toLowerCase() === "weight" ||
    ["weighted", "loose", "weight"].includes(
      String(details.product_type || details.type || "").toLowerCase(),
    );
  const weightRateUnit = unitLabel || "kg";

  const unitPrice = product.selling_price_paise ?? 0;
  const mrpPrice = product.mrp_paise ?? 0;
  const hasDiscount = mrpPrice > unitPrice && unitPrice > 0;
  const discountPct = hasDiscount ? Math.round(((mrpPrice - unitPrice) / mrpPrice) * 100) : 0;
  const lineTotalPrice = unitPrice * selectedQty;
  const lineTotalMrp = mrpPrice * selectedQty;
  const lineSavings = hasDiscount ? (mrpPrice - unitPrice) * selectedQty : 0;

  // Real stock & availability
  const trackStock = product.track_stock !== false;
  const rawStockCount =
    typeof product.available_qty === "number" && Number.isFinite(product.available_qty)
      ? product.available_qty
      : typeof product.on_hand === "number" && Number.isFinite(product.on_hand)
        ? product.on_hand
        : null;
  const outOfStock =
    product.is_available === false ||
    product.in_stock === false ||
    (trackStock && rawStockCount !== null && rawStockCount <= 0);
  const effectiveLowStockThreshold =
    lowStockThreshold > 0
      ? lowStockThreshold
      : Number(onlineSettings?.basics?.lowStockBadgeThreshold || 5) || 5;
  const isLowStock =
    !outOfStock &&
    trackStock &&
    rawStockCount !== null &&
    rawStockCount > 0 &&
    rawStockCount <= effectiveLowStockThreshold;
  const maxSelectableQty =
    trackStock && rawStockCount !== null && rawStockCount > 0
      ? Math.max(1, Math.floor(rawStockCount))
      : 99;
  const showExactStockCount = onlineSettings?.basics?.showStockCount === true;

  // STRICT description rule: ONLY from Add Product (never fabricate fallback text!)
  const descriptionText = useMemo(() => {
    const langDesc =
      selectedLanguage && selectedLanguage !== "en"
        ? product.translations?.[selectedLanguage]?.description
        : undefined;
    const raw =
      (typeof langDesc === "string" && langDesc.trim()) ||
      (typeof product.description === "string" && product.description.trim()) ||
      (typeof details.description === "string" && details.description.trim()) ||
      (typeof details.note === "string" && details.note.trim()) ||
      "";
    return raw.trim();
  }, [product.description, product.translations, details.description, details.note, selectedLanguage]);
  const descriptionIsLong = descriptionText.length > 145 || descriptionText.includes("\n");

  // Variant siblings sharing variant_group_id
  const variantSiblings = useMemo(() => {
    const groupId = product.variant_group_id?.trim();
    const candidates: ProductDetailItem[] = [];
    if (groupId && allProducts.length > 0) {
      candidates.push(...allProducts.filter((p) => p.variant_group_id?.trim() === groupId));
    }
    if (candidates.length <= 1 && Array.isArray(product.allVariants) && product.allVariants.length > 1) {
      candidates.push(...product.allVariants);
    }
    if (candidates.length <= 1 && Array.isArray(product.variants) && product.variants.length > 1) {
      candidates.push(...product.variants);
    }
    const dedup = new Map<string, ProductDetailItem>();
    for (const v of candidates) {
      if (v && v.id && !dedup.has(v.id)) dedup.set(v.id, v);
    }
    if (dedup.size > 0 && !dedup.has(product.id)) {
      dedup.set(product.id, product);
    }
    return dedup.size > 1 ? Array.from(dedup.values()) : [];
  }, [product, allProducts]);

  // Combo / Bundle components
  const comboItems = useMemo(() => {
    const rawList = Array.isArray(product.combo_components)
      ? product.combo_components
      : Array.isArray(details.combo_components)
        ? details.combo_components
        : [];
    if (!rawList.length) return [];

    const byId = new Map(allProducts.map((p) => [p.id, p]));
    const bySku = new Map(
      allProducts
        .filter((p) => p.sku)
        .map((p) => [String(p.sku).toLowerCase(), p]),
    );

    return rawList
      .map((entry: any, idx: number) => {
        if (!entry || typeof entry !== "object") return null;
        const qtyNum = Number(entry.qty ?? entry.quantity ?? 1);
        const qtyDisplay = Number.isFinite(qtyNum) && qtyNum > 0 ? qtyNum : 1;
        const matched =
          (entry.store_item_id ? byId.get(String(entry.store_item_id)) : undefined) ||
          (entry.sku ? bySku.get(String(entry.sku).toLowerCase()) : undefined);
        const name = String(
          entry.name || entry.item_name || entry.title || matched?.name || entry.sku || "",
        ).trim();
        if (!name) return null;
        const unit = String(entry.unit || matched?.unit_short || "").trim();
        return {
          key: `${entry.store_item_id || entry.sku || name}-${idx}`,
          qty: qtyDisplay,
          name,
          unit,
        };
      })
      .filter(Boolean) as Array<{ key: string; qty: number; name: string; unit: string }>;
  }, [product.combo_components, details.combo_components, allProducts]);

  // Fashion & Apparel specs
  const isFashion = Boolean(
    product.fashion_enabled || details.fashion_enabled || details.is_fashion_item,
  );
  const fashionSpecs = useMemo(() => {
    if (!isFashion) return [];
    const specs: Array<{ label: string; value: string }> = [];
    const add = (label: string, val: unknown) => {
      const s = typeof val === "string" ? val.trim() : "";
      if (s) specs.push({ label, value: s });
    };
    add("Fabric", details.fabric);
    add("Fit", details.fit_type);
    add("Gender", details.gender);
    add("Pattern", details.pattern);
    add("Style", details.sleeve_neckline);
    add("Occasion", details.season_occasion);
    add("Care", details.care_instructions);
    return specs;
  }, [isFashion, details]);

  const fashionSizes = useMemo(() => {
    if (!isFashion || !Array.isArray(details.sizes)) return [];
    return details.sizes.map((s: unknown) => String(s || "").trim()).filter(Boolean);
  }, [isFashion, details.sizes]);

  const fashionColors = useMemo(() => {
    if (!isFashion || !Array.isArray(details.colors)) return [];
    return details.colors
      .map((c: any) => (typeof c === "string" ? c.trim() : String(c?.name || "").trim()))
      .filter(Boolean);
  }, [isFashion, details.colors]);

  const sizeGuideNote = isFashion && typeof details.size_guide_note === "string"
    ? details.size_guide_note.trim()
    : "";

  // Real Product Master Specifications (hides all empty fields cleanly)
  const productMasterSpecs = useMemo(
    () => extractProductMasterSpecs(product, details),
    [product, details],
  );
  const isSubscribable = product.is_subscribable === true;
  const subDiscountBps = Math.max(0, Number(product.subscription_discount_bps ?? 0));
  const subDiscountPct =
    subDiscountBps > 0
      ? +(subDiscountBps / 100).toFixed(subDiscountBps % 100 === 0 ? 0 : 1)
      : 0;

  const handleReviewsSummaryUpdated = useCallback(
    (summary: { avg_rating: number; review_count: number }) => {
      setLiveRating({ avg: summary.avg_rating, count: summary.review_count });
      onRatingUpdated?.(product.id, summary.avg_rating, summary.review_count);
    },
    [onRatingUpdated, product.id],
  );

  // Return & Refund Policy (ONLY when store returns are enabled)
  const returnPolicy = onlineSettings?.returns;
  const returnsEnabled = returnPolicy?.enabled === true;
  const itemReturnable = product.is_returnable !== false;
  const rawReturnDays = Number(
    product.return_window_days ??
      returnPolicy?.returnWindowDays ??
      returnPolicy?.return_window_days ??
      7,
  );
  const itemReturnWindowDays = Math.max(
    1,
    Math.min(90, Number.isFinite(rawReturnDays) ? Math.round(rawReturnDays) : 7),
  );
  const nonReturnableNote = String(
    returnPolicy?.nonReturnableNote ?? returnPolicy?.non_returnable_note ?? "",
  ).trim();

  // Related / Cross-sell products
  const computedRelated = useMemo(() => {
    const base =
      relatedProducts && relatedProducts.length > 0
        ? relatedProducts
        : allProducts.filter((p) => {
            if (p.id === product.id) return false;
            if (product.variant_group_id && p.variant_group_id === product.variant_group_id) {
              return false;
            }
            const pCat = (p.category || p.category_name || "").trim();
            return Boolean(
              (product.sub_category && p.sub_category === product.sub_category) ||
                (categoryName && pCat === categoryName),
            );
          });
    // Fallback to other store items if category has few items
    if (base.length > 0) return base.slice(0, 8);
    return allProducts
      .filter(
        (p) =>
          p.id !== product.id &&
          !(product.variant_group_id && p.variant_group_id === product.variant_group_id),
      )
      .slice(0, 8);
  }, [relatedProducts, allProducts, product.id, product.sub_category, product.variant_group_id, categoryName]);

  const isFav = wishlistIds.includes(product.id);
  const canWishlist = showWishlist && Boolean(onToggleWishlist);
  const cleanedEta = (deliveryEtaLabel || "").trim();

  const handleShare = () => {
    if (typeof window === "undefined") return;
    const shareUrl = window.location.href;
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      void navigator.share({ title: displayName, url: shareUrl }).catch(() => null);
    } else if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(shareUrl).catch(() => null);
      setCopiedShare(true);
      window.setTimeout(() => setCopiedShare(false), 2000);
    }
  };

  const handleAddToCartClick = () => {
    if (outOfStock) return;
    if (isFashion && onSelectFashionSize && fashionSizes.length > 0) {
      onSelectFashionSize(product);
      return;
    }
    onAddQty(product, selectedQty);
    setJustAdded(true);
    window.setTimeout(() => setJustAdded(false), 1600);
  };

  const stageBgClass = darkMode ? "bg-[#232836]" : "bg-[#EAE6DF]";
  const stageBorderClass = darkMode ? "border-white/10" : "border-[rgba(31,23,18,0.06)]";
  const mintBadgeClass = darkMode
    ? "bg-[#102B1E] border border-[#2F9E66] text-[#7AE2A8]"
    : "bg-[#EBF9F1] border border-[#2F9E66] text-[#146C43]";
  const softAccentBg = darkMode
    ? `color-mix(in srgb, ${primary} 20%, #151923)`
    : `color-mix(in srgb, ${primary} 11%, #ffffff)`;
  const softAccentBorder = darkMode
    ? `color-mix(in srgb, ${primary} 38%, #2a303c)`
    : `color-mix(in srgb, ${primary} 26%, #e2e8f0)`;
  const variantActiveBg = darkMode
    ? `color-mix(in srgb, ${primary} 18%, #1C212E)`
    : primary.toLowerCase() === "#f26b21" || primary.toLowerCase() === "#c84b1f"
      ? "#FFF1EA"
      : `color-mix(in srgb, ${primary} 10%, #FFF8F5)`;

  const subtitleParts = [
    unitLabel || (soldByWeight ? `Per ${weightRateUnit}` : ""),
    brandName,
    categoryName,
  ].filter(Boolean);

  // Reusable Details Content (rendered inside mobile sheet AND desktop right column)
  const renderProductDetailsContent = () => (
    <div className="space-y-5">
      {/* Title Row + Pack/Unit/Brand Subtitle + Circular Wishlist Heart */}
      <div className="flex items-start justify-between gap-3.5">
        <div className="min-w-0 flex-1 space-y-1.5">
          {categoryName ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {onSelectCategory ? (
                <button
                  type="button"
                  onClick={() => onSelectCategory(categoryName)}
                  style={{
                    backgroundColor: softAccentBg,
                    color: primary,
                    borderColor: softAccentBorder,
                  }}
                  className="inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold tracking-wide transition hover:opacity-85 cursor-pointer"
                >
                  {categoryName}
                </button>
              ) : (
                <span
                  style={{
                    backgroundColor: softAccentBg,
                    color: primary,
                    borderColor: softAccentBorder,
                  }}
                  className="inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold tracking-wide"
                >
                  {categoryName}
                </span>
              )}
              {soldByWeight ? (
                <span
                  className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                    darkMode
                      ? "border-[#2A303C] bg-[#1D2230] text-slate-300"
                      : "border-slate-200 bg-slate-50 text-slate-600"
                  }`}
                >
                  Sold by weight
                </span>
              ) : null}
            </div>
          ) : null}

          <h1
            className={`text-[22px] sm:text-[26px] lg:text-[30px] font-extrabold tracking-[-0.025em] leading-[1.18] ${
              darkMode ? "text-white" : "text-slate-900"
            }`}
          >
            {displayName}
          </h1>

          {subtitleParts.length > 0 ? (
            <p
              className={`text-[13px] sm:text-[13.5px] font-medium ${
                darkMode ? "text-slate-400" : "text-slate-500"
              }`}
            >
              {subtitleParts.join(" · ")}
            </p>
          ) : null}
        </div>

        {canWishlist && onToggleWishlist ? (
          <button
            type="button"
            onClick={() => onToggleWishlist(product.id)}
            aria-label={isFav ? "Remove from wishlist" : "Save to wishlist"}
            className={`mt-0.5 grid size-11 shrink-0 place-items-center rounded-full border shadow-2xs transition active:scale-90 cursor-pointer ${
              isFav
                ? "border-rose-200 bg-rose-50 text-rose-500 dark:border-rose-900/60 dark:bg-rose-950/50"
                : darkMode
                  ? "border-[#2A303C] bg-[#1C212E] text-slate-300 hover:bg-[#242B3B]"
                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
            }`}
          >
            <Heart size={19} className={isFav ? "fill-rose-500 text-rose-500" : ""} />
          </button>
        ) : null}
      </div>

      {/* Live Stock, Return Policy (only when store returns enabled), & Delivery ETA Pills */}
      <div className="flex flex-wrap items-center gap-2">
        {/* Real Stock & Availability Pill */}
        {outOfStock ? (
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11.5px] font-bold ${
              darkMode
                ? "border-rose-900/60 bg-rose-950/50 text-rose-300"
                : "border-rose-200 bg-rose-50 text-rose-700"
            }`}
          >
            <span className="size-1.5 rounded-full bg-rose-500" />
            <span>Out of Stock</span>
          </span>
        ) : isLowStock ? (
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11.5px] font-bold ${
              darkMode
                ? "border-amber-800/60 bg-amber-950/50 text-amber-300"
                : "border-amber-200 bg-amber-50 text-amber-800"
            }`}
          >
            <span className="size-1.5 rounded-full bg-amber-500 animate-pulse" />
            <span>Only {Math.floor(rawStockCount!)} left!</span>
          </span>
        ) : (
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11.5px] font-bold ${
              darkMode
                ? "border-emerald-900/60 bg-emerald-950/40 text-emerald-300"
                : "border-emerald-200 bg-emerald-50 text-emerald-700"
            }`}
          >
            <span className="size-1.5 rounded-full bg-emerald-500" />
            <span>
              {showExactStockCount && rawStockCount !== null && rawStockCount > 0
                ? `In Stock · ${Math.floor(rawStockCount)} available`
                : "In Stock"}
            </span>
          </span>
        )}

        {/* Return & Refund Policy Badge — ONLY shown when store returns are enabled */}
        {returnsEnabled ? (
          itemReturnable ? (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11.5px] font-bold ${
                darkMode
                  ? "border-emerald-900/60 bg-emerald-950/40 text-emerald-300"
                  : "border-emerald-200 bg-emerald-50 text-emerald-700"
              }`}
            >
              <RotateCcw size={12} className="shrink-0" />
              <span>{itemReturnWindowDays}-day easy returns</span>
            </span>
          ) : (
            <span
              title={nonReturnableNote || "Final sale — not eligible for return"}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11.5px] font-semibold ${
                darkMode
                  ? "border-[#2A303C] bg-[#1C212E] text-slate-400"
                  : "border-slate-200 bg-slate-100/80 text-slate-600"
              }`}
            >
              <Ban size={12} className="shrink-0" />
              <span>Non-returnable item</span>
            </span>
          )
        ) : null}

        {/* Delivery Promise ETA (only if configured) */}
        {cleanedEta ? (
          <span
            style={{
              backgroundColor: softAccentBg,
              borderColor: softAccentBorder,
              color: primary,
            }}
            className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11.5px] font-bold"
          >
            <Truck size={12} className="shrink-0" />
            <span>{cleanedEta}</span>
          </span>
        ) : null}
      </div>

      {/* Real Persistent Product Rating Badge (from Storefront Reviews API) */}
      {liveRating.count > 0 ? (
        <a
          href="#product-reviews-section"
          className="inline-flex w-fit items-center gap-2 rounded-full border px-3 py-1 text-xs font-bold transition hover:opacity-85"
          style={{
            borderColor: darkMode ? "#2A303C" : "#E2E8F0",
            backgroundColor: darkMode ? "#1C212E" : "#F8FAFC",
          }}
        >
          <span className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-1.5 py-0.5 text-[11px] font-extrabold text-white tabular-nums">
            <span>{liveRating.avg.toFixed(1)}</span>
            <Star size={10} className="fill-white text-white" />
          </span>
          <span className={darkMode ? "text-slate-300" : "text-slate-600"}>
            {liveRating.count} verified review{liveRating.count === 1 ? "" : "s"}
          </span>
        </a>
      ) : null}

      {/* Image 5 Pack Size Variant Cards (when sibling items share variant_group_id) */}
      {variantSiblings.length > 1 ? (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span
              className={`text-[13px] font-bold tracking-tight ${
                darkMode ? "text-slate-100" : "text-slate-900"
              }`}
            >
              Select Pack Size
            </span>
            <span className={`text-[11.5px] font-semibold tabular-nums ${darkMode ? "text-slate-400" : "text-slate-500"}`}>
              {variantSiblings.length} options
            </span>
          </div>
          <div className="flex gap-2.5 overflow-x-auto pb-1 no-scrollbar sm:flex-wrap">
            {variantSiblings.map((variant) => {
              const isSelected = variant.id === product.id;
              const vOut = variant.in_stock === false || variant.is_available === false;
              const chipTitle =
                variant.variant_label?.trim() ||
                variant.unit_short?.trim() ||
                variant.name;
              const vPrice = variant.selling_price_paise ?? 0;
              const vMrp = variant.mrp_paise ?? 0;
              const vHasDiscount = vMrp > vPrice && vPrice > 0;
              return (
                <button
                  key={variant.id}
                  type="button"
                  onClick={() => {
                    setActiveImageIdx(0);
                    onSelectProduct(variant);
                  }}
                  style={
                    isSelected
                      ? {
                          borderColor: primary,
                          backgroundColor: variantActiveBg,
                          color: darkMode ? "#ffffff" : "#1F1712",
                        }
                      : undefined
                  }
                  className={`inline-flex min-w-[104px] shrink-0 flex-col items-start justify-between rounded-xl px-3 py-2.5 text-left transition active:scale-[0.97] cursor-pointer ${
                    isSelected
                      ? "border-[1.5px] shadow-2xs"
                      : darkMode
                        ? "border border-[#2A303C] bg-[#1C212E] text-slate-200 hover:border-slate-600"
                        : "border border-slate-200 bg-white text-slate-800 hover:border-slate-300"
                  } ${vOut ? "opacity-55" : ""}`}
                >
                  <span className="text-[12.5px] font-bold leading-tight">{chipTitle}</span>
                  {vOut ? (
                    <span className="mt-1 text-[11px] font-semibold text-rose-500 dark:text-rose-400">
                      Out of stock
                    </span>
                  ) : (
                    <div className="mt-1 flex items-baseline gap-1.5 flex-wrap">
                      <span
                        className="text-[13px] font-extrabold leading-none tabular-nums"
                        style={{ color: isSelected ? primary : undefined }}
                      >
                        {formatPrice(vPrice)}
                      </span>
                      {showMrpStrike && vHasDiscount ? (
                        <span className="text-[11px] font-medium line-through opacity-60 tabular-nums">
                          {formatPrice(vMrp)}
                        </span>
                      ) : null}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Image 3 Signature Description Block: Subtle Accent Left Border + Learn more / Show less (STRICTLY hidden if empty!) */}
      {descriptionText ? (
        <div
          className="border-l-[3px] pl-3.5 py-0.5 space-y-1.5"
          style={{ borderColor: primary }}
        >
          <p
            className={`text-[13.5px] sm:text-[14px] leading-relaxed whitespace-pre-line ${
              darkMode ? "text-slate-300" : "text-slate-600"
            } ${!descExpanded && descriptionIsLong ? "line-clamp-3" : ""}`}
          >
            {descriptionText}
          </p>
          {descriptionIsLong ? (
            <button
              type="button"
              onClick={() => setDescExpanded((v) => !v)}
              style={{ color: primary }}
              className="inline-flex items-center gap-1 text-[12.5px] font-bold transition hover:opacity-80 cursor-pointer"
            >
              <span>{descExpanded ? "Show less" : "Learn more"}</span>
              <ChevronRight
                size={13}
                className={`transition-transform ${descExpanded ? "-rotate-90" : "rotate-90"}`}
              />
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Combo / Bundle Contents (only when combo_components is non-empty) */}
      {comboItems.length > 0 ? (
        <div
          className={`rounded-2xl border p-4 space-y-2.5 ${
            darkMode
              ? "border-[#2A303C] bg-[#1C212E]/80"
              : "border-slate-200/80 bg-slate-50/80"
          }`}
        >
          <div className="flex items-center gap-2">
            <Layers size={15} style={{ color: primary }} className="shrink-0" />
            <h2
              className={`text-[13px] font-extrabold tracking-tight ${
                darkMode ? "text-white" : "text-slate-900"
              }`}
            >
              What&apos;s included in this bundle
            </h2>
          </div>
          <ul className="space-y-1.5">
            {comboItems.map((comp) => (
              <li
                key={comp.key}
                className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-[12.5px] ${
                  darkMode
                    ? "border-[#2A303C] bg-[#151923] text-slate-200"
                    : "border-slate-200/70 bg-white text-slate-800"
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    style={{ backgroundColor: softAccentBg, color: primary }}
                    className="inline-flex min-w-7 items-center justify-center rounded-lg px-1.5 py-0.5 text-[11.5px] font-extrabold tabular-nums shrink-0"
                  >
                    {comp.qty}×
                  </span>
                  <span className="truncate font-semibold">{comp.name}</span>
                </div>
                {comp.unit ? (
                  <span className={`shrink-0 text-[11px] font-medium ${darkMode ? "text-slate-400" : "text-slate-500"}`}>
                    {comp.unit}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* Fashion & Apparel Specs + AI Virtual Try-On */}
      {isFashion && (fashionSpecs.length > 0 || fashionSizes.length > 0 || fashionColors.length > 0 || sizeGuideNote || (tryonEnabled && onOpenTryOn)) ? (
        <div
          className={`rounded-2xl border p-4 space-y-3 ${
            darkMode
              ? "border-[#2A303C] bg-[#1C212E]/70"
              : "border-slate-200/80 bg-slate-50/70"
          }`}
        >
          {fashionSpecs.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {fashionSpecs.map((spec) => (
                <div
                  key={spec.label}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11.5px] ${
                    darkMode
                      ? "border-[#2A303C] bg-[#151923] text-slate-200"
                      : "border-slate-200/80 bg-white text-slate-700"
                  }`}
                >
                  <span className={darkMode ? "text-slate-400" : "text-slate-500"}>
                    {spec.label}:
                  </span>
                  <span className="font-bold">{spec.value}</span>
                </div>
              ))}
            </div>
          ) : null}

          {fashionSizes.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={`text-[11.5px] font-bold mr-1 ${darkMode ? "text-slate-400" : "text-slate-500"}`}>
                Sizes:
              </span>
              {fashionSizes.map((sz) => (
                <span
                  key={sz}
                  className={`rounded-lg border px-2.5 py-1 text-[11.5px] font-bold ${
                    darkMode
                      ? "border-[#2A303C] bg-[#151923] text-slate-200"
                      : "border-slate-200 bg-white text-slate-800"
                  }`}
                >
                  {sz}
                </span>
              ))}
            </div>
          ) : null}

          {fashionColors.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={`text-[11.5px] font-bold mr-1 ${darkMode ? "text-slate-400" : "text-slate-500"}`}>
                Colors:
              </span>
              {fashionColors.map((col) => (
                <span
                  key={col}
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                    darkMode
                      ? "border-[#2A303C] bg-[#151923] text-slate-200"
                      : "border-slate-200 bg-white text-slate-700"
                  }`}
                >
                  {col}
                </span>
              ))}
            </div>
          ) : null}

          {sizeGuideNote ? (
            <div
              className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-[12px] ${
                darkMode
                  ? "border-[#2A303C] bg-[#151923] text-slate-300"
                  : "border-slate-200/80 bg-white text-slate-600"
              }`}
            >
              <Ruler size={14} style={{ color: primary }} className="mt-0.5 shrink-0" />
              <div>
                <span className="font-bold">Size Guide: </span>
                <span>{sizeGuideNote}</span>
              </div>
            </div>
          ) : null}

          {tryonEnabled && onOpenTryOn ? (
            <button
              type="button"
              onClick={() => onOpenTryOn(product)}
              className={`flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border text-[13px] font-bold transition active:scale-[0.98] ${
                darkMode
                  ? "border-slate-700 bg-white text-slate-900 hover:bg-slate-100"
                  : "border-slate-900 bg-slate-900 text-white hover:bg-slate-800"
              }`}
            >
              <Shirt size={15} style={{ color: primary }} />
              <span>Try On in AI Fitting Room</span>
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Non-returnable explanatory note if returns enabled & store added a custom note */}
      {returnsEnabled && !itemReturnable && nonReturnableNote ? (
        <div
          className={`flex items-start gap-2 rounded-2xl border px-3.5 py-2.5 text-[12px] ${
            darkMode
              ? "border-[#2A303C] bg-[#1C212E] text-slate-400"
              : "border-slate-200 bg-slate-50 text-slate-600"
          }`}
        >
          <Ban size={14} className="mt-0.5 shrink-0 opacity-75" />
          <span>{nonReturnableNote}</span>
        </div>
      ) : null}

      {/* Image 3 Signature Pricing + Pill Qty Stepper + Full-Width Themed Add to Cart CTA */}
      <div
        className={`rounded-3xl border p-4 sm:p-5 space-y-4 ${
          darkMode
            ? "border-[#2A303C] bg-[#1A1F2C]"
            : "border-slate-200/85 bg-slate-50/75"
        }`}
      >
        <div className="flex items-end justify-between gap-3 flex-wrap">
          {/* Left: Total Price (unitPrice × qty) + MRP strike + % OFF + Save + /kg unit rate */}
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className={`text-[11.5px] font-bold uppercase tracking-wider ${
                  darkMode ? "text-slate-400" : "text-slate-500"
                }`}
              >
                Total Price
              </span>
              {showDiscountBadge && hasDiscount && discountPct >= 1 ? (
                <span
                  className={`inline-flex items-center rounded-md px-2 py-0.5 text-[10.5px] font-extrabold tabular-nums ${mintBadgeClass}`}
                >
                  {discountPct}% OFF
                </span>
              ) : null}
              {showMrpStrike && lineSavings > 0 ? (
                <span
                  className={`inline-flex items-center rounded-md px-2 py-0.5 text-[10.5px] font-bold tabular-nums ${mintBadgeClass}`}
                >
                  Save {formatPrice(lineSavings)}
                </span>
              ) : null}
            </div>

            <div className="flex items-baseline gap-2.5 flex-wrap">
              <span
                className={`text-[28px] sm:text-[32px] font-extrabold tracking-tight leading-none tabular-nums ${
                  darkMode ? "text-white" : "text-slate-900"
                }`}
              >
                {formatPrice(lineTotalPrice)}
              </span>
              {soldByWeight ? (
                <span
                  className={`text-[13px] font-bold ${
                    darkMode ? "text-slate-400" : "text-slate-500"
                  }`}
                >
                  ({formatPrice(unitPrice)} / {weightRateUnit})
                </span>
              ) : null}
              {showMrpStrike && hasDiscount ? (
                <span className="text-[14px] font-semibold text-slate-400 line-through tabular-nums">
                  {formatPrice(lineTotalMrp)}
                </span>
              ) : null}
            </div>
            <p className={`text-[11px] font-medium ${darkMode ? "text-slate-400" : "text-slate-500"}`}>
              Inclusive of all taxes
              {selectedQty > 1 && !soldByWeight ? ` · ${formatPrice(unitPrice)} each` : ""}
            </p>
          </div>

          {/* Right: Pill Qty Stepper (- 1 +) */}
          {!outOfStock ? (
            <div
              className={`inline-flex h-11 items-center gap-1 rounded-full border px-1.5 shadow-2xs ${
                darkMode
                  ? "border-[#2A303C] bg-[#151923]"
                  : "border-slate-200 bg-white"
              }`}
            >
              <button
                type="button"
                disabled={selectedQty <= 1}
                onClick={() => setSelectedQty((q) => Math.max(1, q - 1))}
                aria-label="Decrease quantity"
                className={`grid size-8 place-items-center rounded-full transition cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                  darkMode
                    ? "text-slate-200 hover:bg-[#232938]"
                    : "text-slate-700 hover:bg-slate-100"
                }`}
              >
                <Minus size={15} strokeWidth={2.5} />
              </button>
              <span
                className={`w-8 text-center text-[15px] font-extrabold tabular-nums ${
                  darkMode ? "text-white" : "text-slate-900"
                }`}
              >
                {selectedQty}
              </span>
              <button
                type="button"
                disabled={selectedQty >= maxSelectableQty}
                onClick={() => setSelectedQty((q) => Math.min(maxSelectableQty, q + 1))}
                aria-label="Increase quantity"
                style={{ backgroundColor: softAccentBg, color: primary }}
                className="grid size-8 place-items-center rounded-full transition hover:opacity-90 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
              >
                <Plus size={15} strokeWidth={2.5} />
              </button>
            </div>
          ) : null}
        </div>

        {/* Full-Width Themed Add to Cart CTA */}
        <div className="space-y-2">
          <button
            type="button"
            disabled={outOfStock}
            onClick={handleAddToCartClick}
            style={
              outOfStock
                ? undefined
                : {
                    backgroundColor: primary,
                    boxShadow: `0 12px 26px -10px color-mix(in srgb, ${primary} 68%, transparent)`,
                  }
            }
            className={`flex h-[52px] w-full items-center justify-center gap-2.5 rounded-2xl px-6 text-[15px] font-extrabold transition active:scale-[0.98] ${
              outOfStock
                ? "cursor-not-allowed bg-slate-200 text-slate-500 dark:bg-slate-800 dark:text-slate-500"
                : "cursor-pointer text-white hover:opacity-95"
            }`}
          >
            {outOfStock ? (
              <span>Out of Stock</span>
            ) : justAdded ? (
              <>
                <Check size={18} strokeWidth={2.8} />
                <span>Added to cart</span>
              </>
            ) : (
              <>
                <ShoppingCart size={18} strokeWidth={2.3} />
                <span>
                  {isFashion && onSelectFashionSize && fashionSizes.length > 0
                    ? "Select Size & Add to Cart"
                    : tStorefront(selectedLanguage, "addToCart")}
                </span>
              </>
            )}
          </button>

          {/* Secondary Buy Now CTA (only Add to Cart & Buy Now — no View Cart pill beside Buy Now) */}
          {!outOfStock && onBuyNow ? (
            <button
              type="button"
              onClick={() => onBuyNow(product, selectedQty)}
              className={`flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border text-[13.5px] font-bold transition active:scale-[0.98] ${
                darkMode
                  ? "border-[#2A303C] bg-[#151923] text-slate-100 hover:bg-[#1E2433]"
                  : "border-slate-200 bg-white text-slate-900 hover:bg-slate-50"
              }`}
            >
              <ShoppingBag size={15.5} strokeWidth={2.2} style={{ color: primary }} />
              <span>{tStorefront(selectedLanguage, "buyNow")}</span>
            </button>
          ) : null}

          {/* Subscribe & Save CTA (shown whenever product.is_subscribable === true) */}
          {!outOfStock && isSubscribable ? (
            <button
              type="button"
              onClick={() => setSubscribeDrawerOpen(true)}
              className={`flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border-[1.5px] text-[13.5px] font-extrabold transition active:scale-[0.98] ${
                darkMode
                  ? "border-emerald-500/60 bg-emerald-950/40 text-emerald-300 hover:bg-emerald-950/60"
                  : "border-emerald-600/45 bg-emerald-50 text-emerald-800 hover:bg-emerald-100/75"
              }`}
            >
              <Repeat size={15.5} strokeWidth={2.3} />
              <span>Subscribe &amp; Save</span>
              {subDiscountPct > 0 ? (
                <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10.5px] font-extrabold text-white">
                  Save {subDiscountPct}%
                </span>
              ) : null}
            </button>
          ) : null}
        </div>
      </div>

      {/* Product Master Specifications (strictly non-empty fields only) */}
      {productMasterSpecs.length > 0 ? (
        <div
          className={`rounded-2xl border p-4 space-y-2.5 ${
            darkMode
              ? "border-[#2A303C] bg-[#1A1F2C]/85"
              : "border-slate-200/80 bg-slate-50/75"
          }`}
        >
          <h2
            className={`text-[13px] font-extrabold tracking-tight ${
              darkMode ? "text-slate-100" : "text-slate-900"
            }`}
          >
            Product Specifications
          </h2>
          <dl className="grid grid-cols-2 gap-2">
            {productMasterSpecs.map((spec) => (
              <div
                key={spec.key}
                className={`rounded-xl border px-3 py-2 ${
                  darkMode
                    ? "border-[#2A303C] bg-[#151923]"
                    : "border-slate-200/75 bg-white"
                }`}
              >
                <dt
                  className={`text-[10.5px] font-medium ${
                    darkMode ? "text-slate-400" : "text-slate-500"
                  }`}
                >
                  {spec.label}
                </dt>
                <dd
                  className={`mt-0.5 text-[12.5px] font-bold leading-snug break-words ${
                    darkMode ? "text-slate-100" : "text-slate-900"
                  }`}
                >
                  {spec.value}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}

      {/* Compact Product Metadata & Trust Strip */}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 border-t pt-4 text-[12px] ${
          darkMode ? "border-[#2A303C] text-slate-400" : "border-slate-200/80 text-slate-500"
        }`}
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <ShieldCheck size={14} style={{ color: primary }} />
            <span>Genuine · Direct from {storeName}</span>
          </span>
          {product.sku ? (
            <span className="inline-flex items-center gap-1 font-mono text-[11px]">
              <Tag size={12} className="opacity-70" />
              <span>SKU: {product.sku}</span>
            </span>
          ) : null}
        </div>

        {brandName && onSelectBrand ? (
          <button
            type="button"
            onClick={() => onSelectBrand(brandName)}
            style={{ color: primary }}
            className="inline-flex items-center gap-0.5 text-[12px] font-bold hover:underline cursor-pointer"
          >
            <span>More from {brandName}</span>
            <ChevronRight size={14} />
          </button>
        ) : null}
      </div>
    </div>
  );

  return (
    <div
      className={`min-h-screen pb-20 transition-colors ${
        darkMode
          ? "bg-[#0E1015] text-[#F3F5F8]"
          : hasCustomPageBackground
            ? "bg-transparent text-slate-900"
            : "bg-[#f8f9fc] text-slate-900"
      }`}
    >
      {/* DESKTOP TOP NAVIGATION BAR (lg+) */}
      <div
        className={`hidden lg:block sticky top-0 z-30 border-b backdrop-blur-md ${
          darkMode
            ? "border-[#2A303C] bg-[#151923]/90"
            : "border-slate-200/80 bg-white/90"
        }`}
      >
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBack}
              className={`inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-xs font-bold transition active:scale-95 ${
                darkMode
                  ? "border-[#2A303C] bg-[#1C212E] text-slate-100 hover:bg-[#252B3B]"
                  : "border-slate-200 bg-white text-slate-800 hover:bg-slate-50"
              }`}
            >
              <ArrowLeft size={14} />
              <span>Back to Store</span>
            </button>

            <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-slate-500 min-w-0">
              {categoryName ? (
                <>
                  <ChevronRight size={13} className="shrink-0 opacity-50" />
                  {onSelectCategory ? (
                    <button
                      type="button"
                      onClick={() => onSelectCategory(categoryName)}
                      className="truncate font-medium hover:underline cursor-pointer"
                    >
                      {categoryName}
                    </button>
                  ) : (
                    <span className="truncate font-medium">{categoryName}</span>
                  )}
                </>
              ) : null}
              <ChevronRight size={13} className="shrink-0 opacity-50" />
              <span
                className={`truncate font-bold ${darkMode ? "text-slate-200" : "text-slate-800"}`}
              >
                {displayName}
              </span>
            </nav>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {enableDarkModeToggle && onToggleDarkMode ? (
              <button
                type="button"
                onClick={onToggleDarkMode}
                aria-label="Toggle theme"
                className={`grid size-9 cursor-pointer place-items-center rounded-full border transition ${
                  darkMode
                    ? "border-[#2A303C] bg-[#1C212E] text-amber-300 hover:bg-[#252B3B]"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                {darkMode ? <Sun size={15} /> : <Moon size={15} />}
              </button>
            ) : null}

            <button
              type="button"
              onClick={handleShare}
              aria-label="Share product"
              className={`inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-xs font-bold transition ${
                darkMode
                  ? "border-[#2A303C] bg-[#1C212E] text-slate-200 hover:bg-[#252B3B]"
                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {copiedShare ? <Check size={14} style={{ color: primary }} /> : <Share2 size={14} />}
              <span>{copiedShare ? "Copied" : "Share"}</span>
            </button>

            {onOpenCart ? (
              <button
                type="button"
                onClick={onOpenCart}
                style={{ backgroundColor: primary }}
                className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-full px-4 text-xs font-bold text-white shadow-xs transition hover:opacity-95"
              >
                <ShoppingCart size={14} />
                <span>Cart{totalCartCount > 0 ? ` (${totalCartCount})` : ""}</span>
              </button>
            ) : null}
          </div>
        </div>
      </div>

      {/* ================================================================ */}
      {/* MOBILE LAYOUT (< lg): SINGLE SEAMLESS WARM-STONE STAGE + SHEET   */}
      {/* ================================================================ */}
      <div className="lg:hidden">
        {/* Clean Mobile Top Bar */}
        <div className="flex items-center justify-between px-4 pt-3.5 pb-2">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to store"
            className={`grid size-10 cursor-pointer place-items-center rounded-full border shadow-xs transition active:scale-90 ${
              darkMode
                ? "border-white/15 bg-[#151923] text-white"
                : "border-slate-200/80 bg-white text-slate-900"
            }`}
          >
            <ArrowLeft size={18} strokeWidth={2.4} />
          </button>

          <div className="flex items-center gap-2">
            {enableDarkModeToggle && onToggleDarkMode ? (
              <button
                type="button"
                onClick={onToggleDarkMode}
                aria-label="Toggle theme"
                className={`grid size-10 cursor-pointer place-items-center rounded-full border shadow-xs transition active:scale-90 ${
                  darkMode
                    ? "border-white/15 bg-[#151923] text-amber-300"
                    : "border-slate-200/80 bg-white text-slate-800"
                }`}
              >
                {darkMode ? <Sun size={16} /> : <Moon size={16} />}
              </button>
            ) : null}

            <button
              type="button"
              onClick={handleShare}
              aria-label="Share product"
              className={`grid size-10 cursor-pointer place-items-center rounded-full border shadow-xs transition active:scale-90 ${
                darkMode
                  ? "border-white/15 bg-[#151923] text-white"
                  : "border-slate-200/80 bg-white text-slate-900"
              }`}
            >
              {copiedShare ? <Check size={17} style={{ color: primary }} /> : <Share2 size={17} />}
            </button>
          </div>
        </div>

        {/* Single Unified Seamless Warm-Stone Image Stage (Zero Nested Conflicting Backgrounds) */}
        <div className="px-4 pb-4">
          <div
            onTouchStart={handleStageTouchStart}
            onTouchEnd={handleStageTouchEnd}
            className={`relative overflow-hidden rounded-2xl border px-6 py-7 select-none ${stageBgClass} ${stageBorderClass}`}
          >
            {!outOfStock && showDiscountBadge && hasDiscount && discountPct >= 1 ? (
              <span
                className={`pointer-events-none absolute left-3.5 top-3.5 z-10 rounded-lg px-2.5 py-1 text-[11px] font-extrabold tabular-nums shadow-2xs ${mintBadgeClass}`}
              >
                {discountPct}% OFF
              </span>
            ) : null}

            <div className="relative mx-auto flex h-[240px] sm:h-[290px] max-w-sm items-center justify-center">
              {gallery[safeImageIdx] ? (
                <img
                  src={gallery[safeImageIdx]}
                  alt={displayName}
                  draggable={false}
                  className={`max-h-full max-w-full object-contain transition duration-300 ${
                    darkMode ? "rounded-xl" : "mix-blend-multiply"
                  } ${outOfStock ? "grayscale opacity-50" : ""}`}
                />
              ) : (
                <Package size={64} className={darkMode ? "text-slate-600" : "text-slate-400"} />
              )}
            </div>

            {outOfStock ? (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-slate-900/80 dark:bg-black/82 py-2 px-4 text-center backdrop-blur-[4px]">
                <span className="text-xs font-semibold uppercase tracking-[0.06em] text-white">
                  {tStorefront(selectedLanguage, "outOfStock")}
                </span>
              </div>
            ) : null}

            {/* Floating Circular Prev / Next Gallery Controls */}
            {gallery.length > 1 ? (
              <>
                <button
                  type="button"
                  onClick={goPrevImage}
                  aria-label="Previous image"
                  className={`absolute left-2.5 top-1/2 z-20 grid size-9 -translate-y-1/2 cursor-pointer place-items-center rounded-full border shadow-sm backdrop-blur-md transition active:scale-90 ${
                    darkMode
                      ? "border-white/15 bg-[#151923]/80 text-white hover:bg-[#151923]"
                      : "border-black/10 bg-white/90 text-slate-900 hover:bg-white"
                  }`}
                >
                  <ChevronLeft size={18} strokeWidth={2.4} />
                </button>
                <button
                  type="button"
                  onClick={goNextImage}
                  aria-label="Next image"
                  className={`absolute right-2.5 top-1/2 z-20 grid size-9 -translate-y-1/2 cursor-pointer place-items-center rounded-full border shadow-sm backdrop-blur-md transition active:scale-90 ${
                    darkMode
                      ? "border-white/15 bg-[#151923]/80 text-white hover:bg-[#151923]"
                      : "border-black/10 bg-white/90 text-slate-900 hover:bg-white"
                  }`}
                >
                  <ChevronRight size={18} strokeWidth={2.4} />
                </button>
              </>
            ) : null}

            {/* Animated Pill Pagination Dots */}
            {gallery.length > 1 ? (
              <div className="mt-4 flex items-center justify-center gap-1.5">
                {gallery.map((imgUrl, idx) => (
                  <button
                    key={`${imgUrl}-${idx}`}
                    type="button"
                    onClick={() => setActiveImageIdx(idx)}
                    aria-label={`View image ${idx + 1}`}
                    style={safeImageIdx === idx ? { backgroundColor: primary } : undefined}
                    className={`h-2 rounded-full transition-all duration-300 cursor-pointer ${
                      safeImageIdx === idx
                        ? "w-6"
                        : darkMode
                          ? "w-2 bg-white/25 hover:bg-white/40"
                          : "w-2 bg-[#1F1712]/20 hover:bg-[#1F1712]/35"
                    }`}
                  />
                ))}
              </div>
            ) : null}
          </div>
        </div>

        {/* Clean Elevated Content Sheet */}
        <div
          className={`relative z-10 mx-4 rounded-2xl border px-4 py-5 shadow-xs ${
            darkMode
              ? "border-[#2A303C] bg-[#151923]"
              : "border-slate-200/80 bg-white"
          }`}
        >
          {renderProductDetailsContent()}
        </div>
      </div>

      {/* ================================================================ */}
      {/* DESKTOP LAYOUT (lg+): 2-COLUMN SEAMLESS GALLERY / DETAILS SPLIT  */}
      {/* ================================================================ */}
      <div className="hidden lg:block mx-auto max-w-6xl px-6 pt-8">
        <div className="grid grid-cols-12 gap-8 items-start">
          {/* Left Column: Single Seamless Warm-Stone Gallery Stage (Sticky) */}
          <div className="col-span-6 sticky top-24 space-y-4">
            <div
              onTouchStart={handleStageTouchStart}
              onTouchEnd={handleStageTouchEnd}
              className={`relative flex aspect-square items-center justify-center overflow-hidden rounded-2xl p-10 border select-none ${stageBgClass} ${stageBorderClass}`}
            >
              {gallery[safeImageIdx] ? (
                <img
                  src={gallery[safeImageIdx]}
                  alt={displayName}
                  draggable={false}
                  className={`max-h-full max-w-full object-contain transition duration-500 ${
                    darkMode ? "rounded-xl" : "mix-blend-multiply"
                  } ${outOfStock ? "grayscale opacity-50" : "hover:scale-[1.03]"}`}
                />
              ) : (
                <Package size={76} className={darkMode ? "text-slate-600" : "text-slate-400"} />
              )}

              {outOfStock ? (
                <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-slate-900/80 dark:bg-black/82 py-2.5 px-4 text-center backdrop-blur-[4px]">
                  <span className="text-xs font-semibold uppercase tracking-[0.06em] text-white">
                    {tStorefront(selectedLanguage, "outOfStock")}
                  </span>
                </div>
              ) : showDiscountBadge && hasDiscount && discountPct >= 1 ? (
                <span
                  className={`pointer-events-none absolute left-4 top-4 z-10 rounded-lg px-3 py-1 text-xs font-extrabold tabular-nums shadow-2xs ${mintBadgeClass}`}
                >
                  {discountPct}% OFF
                </span>
              ) : null}

              {/* Floating Circular Prev / Next Buttons + Animated Pill Dots */}
              {gallery.length > 1 ? (
                <>
                  <button
                    type="button"
                    onClick={goPrevImage}
                    aria-label="Previous image"
                    className={`absolute left-3.5 top-1/2 z-20 grid size-10 -translate-y-1/2 cursor-pointer place-items-center rounded-full border shadow-sm backdrop-blur-md transition hover:scale-105 active:scale-95 ${
                      darkMode
                        ? "border-white/15 bg-[#151923]/85 text-white hover:bg-[#151923]"
                        : "border-black/10 bg-white/90 text-slate-900 hover:bg-white"
                    }`}
                  >
                    <ChevronLeft size={20} strokeWidth={2.4} />
                  </button>
                  <button
                    type="button"
                    onClick={goNextImage}
                    aria-label="Next image"
                    className={`absolute right-3.5 top-1/2 z-20 grid size-10 -translate-y-1/2 cursor-pointer place-items-center rounded-full border shadow-sm backdrop-blur-md transition hover:scale-105 active:scale-95 ${
                      darkMode
                        ? "border-white/15 bg-[#151923]/85 text-white hover:bg-[#151923]"
                        : "border-black/10 bg-white/90 text-slate-900 hover:bg-white"
                    }`}
                  >
                    <ChevronRight size={20} strokeWidth={2.4} />
                  </button>

                  <div className="absolute inset-x-0 bottom-4 z-20 flex items-center justify-center gap-1.5">
                    {gallery.map((imgUrl, idx) => (
                      <button
                        key={`${imgUrl}-dot-${idx}`}
                        type="button"
                        onClick={() => setActiveImageIdx(idx)}
                        aria-label={`View image ${idx + 1}`}
                        style={safeImageIdx === idx ? { backgroundColor: primary } : undefined}
                        className={`h-2 rounded-full transition-all duration-300 cursor-pointer ${
                          safeImageIdx === idx
                            ? "w-6"
                            : darkMode
                              ? "w-2 bg-white/30 hover:bg-white/50"
                              : "w-2 bg-[#1F1712]/20 hover:bg-[#1F1712]/40"
                        }`}
                      />
                    ))}
                  </div>
                </>
              ) : null}
            </div>

            {gallery.length > 1 ? (
              <div className="flex items-center gap-3 overflow-x-auto pb-1 no-scrollbar">
                {gallery.map((imgUrl, idx) => (
                  <button
                    key={`${imgUrl}-${idx}`}
                    type="button"
                    onClick={() => setActiveImageIdx(idx)}
                    style={
                      safeImageIdx === idx ? { borderColor: primary } : undefined
                    }
                    className={`size-20 shrink-0 overflow-hidden rounded-xl border-2 p-2 transition cursor-pointer ${stageBgClass} ${
                      safeImageIdx === idx
                        ? "shadow-sm"
                        : darkMode
                          ? "border-[#2A303C] opacity-70 hover:opacity-100"
                          : "border-transparent opacity-75 hover:opacity-100"
                    }`}
                  >
                    <img
                      src={imgUrl}
                      alt={`${displayName} ${idx + 1}`}
                      className={`size-full object-contain ${darkMode ? "rounded-md" : "mix-blend-multiply"}`}
                    />
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          {/* Right Column: Clean Elevated Product Details Sheet */}
          <div className="col-span-6">
            <div
              className={`rounded-2xl border p-7 xl:p-8 shadow-xs ${
                darkMode
                  ? "border-[#2A303C] bg-[#151923]"
                  : "border-slate-200/80 bg-white"
              }`}
            >
              {renderProductDetailsContent()}
            </div>
          </div>
        </div>
      </div>

      {/* ================================================================ */}
      {/* PERSISTENT VERIFIED PRODUCT REVIEWS SECTION                      */}
      {/* ================================================================ */}
      {resolvedSlug ? (
        <div id="product-reviews-section" className="mx-auto max-w-6xl px-4 lg:px-6 pt-6 lg:pt-10">
          <ProductReviewsSection
            storeSlug={resolvedSlug}
            productId={product.id}
            productName={displayName}
            initialAvgRating={product.avg_rating}
            initialReviewCount={product.review_count}
            brandPrimaryColor={primary}
            darkMode={darkMode}
            isSignedIn={isSignedIn}
            onRequestSignIn={onRequestSignIn}
            onSummaryUpdated={handleReviewsSummaryUpdated}
          />
        </div>
      ) : null}

      {/* ================================================================ */}
      {/* RELATED / CROSS-SELL PRODUCTS CAROUSEL                           */}
      {/* ================================================================ */}
      {computedRelated.length > 0 ? (
        <section className="mx-auto max-w-6xl px-5 lg:px-6 pt-8 lg:pt-12 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2
              className={`text-[18px] sm:text-[20px] font-extrabold tracking-tight ${
                darkMode ? "text-white" : "text-slate-900"
              }`}
            >
              {tStorefront(selectedLanguage, "relatedProducts")}
            </h2>
            {categoryName && onSelectCategory ? (
              <button
                type="button"
                onClick={() => onSelectCategory(categoryName)}
                style={{ color: primary }}
                className="inline-flex items-center gap-0.5 text-[13px] font-bold hover:opacity-80 cursor-pointer"
              >
                <span>{tStorefront(selectedLanguage, "seeAll")}</span>
                <ChevronRight size={15} />
              </button>
            ) : null}
          </div>

          <div className="flex gap-3 overflow-x-auto pb-2 no-scrollbar lg:grid lg:grid-cols-4 lg:gap-4 lg:overflow-visible">
            {computedRelated.slice(0, 8).map((rel) => {
              const rImg = resolveImage ? resolveImage(rel) : defaultResolveImage(rel);
              const rName = localizeProductName(rel, selectedLanguage);
              const rPrice = rel.selling_price_paise ?? 0;
              const rMrp = rel.mrp_paise ?? 0;
              const rHasDisc = rMrp > rPrice && rPrice > 0;
              const rOut = rel.in_stock === false || rel.is_available === false;

              return (
                <button
                  key={rel.id}
                  type="button"
                  onClick={() => {
                    setActiveImageIdx(0);
                    onSelectProduct(rel);
                    if (typeof window !== "undefined") {
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }
                  }}
                  className={`group w-[156px] sm:w-[180px] lg:w-auto shrink-0 rounded-2xl border p-2.5 sm:p-3 text-left transition hover:shadow-md active:scale-[0.98] cursor-pointer ${
                    darkMode
                      ? "border-[#2A303C] bg-[#151923] hover:border-slate-600"
                      : "border-slate-200/80 bg-white hover:border-slate-300"
                  }`}
                >
                  <div
                    className={`relative aspect-square w-full overflow-hidden rounded-xl p-2.5 flex items-center justify-center ${stageBgClass}`}
                  >
                    {rImg ? (
                      <img
                        src={rImg}
                        alt={rName}
                        className={`max-h-full max-w-full object-contain transition duration-300 ${
                          darkMode ? "rounded-md" : "mix-blend-multiply"
                        } ${rOut ? "grayscale opacity-45" : "group-hover:scale-105"}`}
                      />
                    ) : (
                      <Package size={28} className={`text-slate-400 ${rOut ? "opacity-45" : ""}`} />
                    )}
                    {rOut ? (
                      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-slate-900/78 dark:bg-black/82 py-1 px-2 text-center backdrop-blur-[4px]">
                        <span className="text-[9.5px] font-semibold uppercase tracking-[0.04em] text-white">
                          {tStorefront(selectedLanguage, "outOfStock")}
                        </span>
                      </div>
                    ) : null}
                  </div>
                  <div className={`mt-2.5 space-y-0.5 min-w-0 transition ${rOut ? "opacity-55" : ""}`}>
                    <div
                      className={`line-clamp-2 text-[12.5px] font-bold leading-snug ${
                        darkMode ? "text-slate-100" : "text-slate-900"
                      }`}
                    >
                      {rName}
                    </div>
                    {rel.unit_short ? (
                      <div className={`text-[11px] font-medium truncate ${darkMode ? "text-slate-400" : "text-slate-500"}`}>
                        {rel.unit_short}
                      </div>
                    ) : null}
                    <div className="pt-1 flex items-baseline gap-1.5 flex-wrap">
                      <span
                        className={`text-[13.5px] font-extrabold tabular-nums ${
                          darkMode ? "text-white" : "text-slate-900"
                        }`}
                      >
                        {formatPrice(rPrice)}
                      </span>
                      {showMrpStrike && rHasDisc ? (
                        <span className="text-[11px] text-slate-400 line-through tabular-nums">
                          {formatPrice(rMrp)}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      ) : null}
      {/* Daily Essentials / Milk Subscription Drawer */}
      <SubscriptionDrawerModal
        open={subscribeDrawerOpen}
        storeSlug={resolvedSlug}
        product={product}
        brandPrimaryColor={primary}
        darkMode={darkMode}
        isSignedIn={isSignedIn}
        addresses={customerAddresses}
        formatPrice={formatPrice}
        onRequestSignIn={onRequestSignIn}
        onClose={() => setSubscribeDrawerOpen(false)}
      />
    </div>
  );
}
