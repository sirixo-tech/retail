"use client";

import {
  ArrowRight,
  BadgePercent,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Heart,
  Minus,
  Package,
  Plus,
  Search,
  Share2,
  Star,
  Tag,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  type TouchEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  extractProductMasterSpecs,
  fetchPublicCoupons,
  fetchPublicPromotions,
  readActiveStoreSlug,
  type StorefrontAddress,
  type StorefrontCoupon,
  type StorefrontPublicPromotion,
} from "../lib/storefront-client";
import { localizeProductName, tStorefront } from "../lib/storefront-i18n";
import {
  StorefrontProductDetailView,
  type ProductDetailItem,
} from "./storefront-product-detail-view";

export function isMobileViewport(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(max-width: 1023px)").matches;
}

export interface InstamartProductPeekModalProps {
  product: ProductDetailItem;
  siblingProducts: ProductDetailItem[];
  allProducts: ProductDetailItem[];
  storeName: string;
  storeSlug?: string;
  brandPrimaryColor: string;
  ctaColor?: string;
  darkMode?: boolean;
  hasCustomPageBackground?: boolean;
  onlineSettings?: any;
  deliveryEtaLabel?: string | null;
  cart: Record<string, number>;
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
  onClose: () => void;
  onPromoteToDesktop?: (currentProduct: ProductDetailItem) => void;
  onUpdateCartQty: (itemId: string, delta: number) => void;
  onAddQty: (item: ProductDetailItem, qtyToAdd: number) => void;
  onBuyNow?: (item: ProductDetailItem, qtyToAdd: number) => void;
  onOpenCart?: () => void;
  onToggleWishlist?: (id: string) => void;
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
    defaultResolveImage(item),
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

function matchesProductGroup(a: ProductDetailItem, b: ProductDetailItem): boolean {
  if (a.id === b.id) return true;
  const gA = a.variant_group_id?.trim();
  const gB = b.variant_group_id?.trim();
  return Boolean(gA && gB && gA === gB);
}

function getTouchDistance(
  t1: { clientX: number; clientY: number },
  t2: { clientX: number; clientY: number },
): number {
  return Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
}

function buildHighlightChips(
  item: ProductDetailItem,
  details: Record<string, any>,
): Array<{ label: string; value: string }> {
  const chips: Array<{ label: string; value: string }> = [];
  const seen = new Set<string>();
  const push = (label: string, raw: unknown) => {
    if (chips.length >= 4 || raw === null || raw === undefined) return;
    const val = typeof raw === "string" ? raw.trim() : typeof raw === "number" ? String(raw) : "";
    if (!val || seen.has(label.toLowerCase())) return;
    seen.add(label.toLowerCase());
    chips.push({ label, value: val });
  };

  const brand = (item.brand || item.brand_name || "").trim();
  const unit = (item.variant_label || item.unit_short || "").trim();
  push("Brand", brand);

  for (const spec of extractProductMasterSpecs(item, details)) {
    const key = spec.label.toLowerCase();
    if (key.includes("pack") || key.includes("shelf") || key.includes("storage")) {
      push(spec.label, spec.value);
    }
  }

  if (!seen.has("pack size") && !seen.has("pack")) {
    push("Pack", unit);
  }

  const dietary =
    details.dietary_type ??
    details.diet_type ??
    details.food_type ??
    (details.is_veg === true || details.veg === true
      ? "Veg"
      : details.is_veg === false || details.veg === false
        ? "Non-Veg"
        : null);
  push("Dietary", dietary);

  if (chips.length < 3) {
    for (const spec of extractProductMasterSpecs(item, details)) {
      push(spec.label, spec.value);
    }
  }

  return chips.slice(0, 4);
}

export function InstamartProductPeekModal({
  product,
  siblingProducts,
  allProducts,
  storeName,
  storeSlug,
  brandPrimaryColor,
  ctaColor,
  darkMode = false,
  hasCustomPageBackground = false,
  onlineSettings,
  deliveryEtaLabel,
  cart,
  totalCartCount,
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
  onClose,
  onPromoteToDesktop,
  onUpdateCartQty,
  onAddQty,
  onBuyNow,
  onOpenCart,
  onToggleWishlist,
  onSelectCategory,
  onSelectBrand,
  onOpenTryOn,
  onSelectFashionSize,
  isSignedIn = false,
  customerAddresses = [],
  onRequestSignIn,
  onRatingUpdated,
}: InstamartProductPeekModalProps) {
  const [activeProduct, setActiveProduct] = useState<ProductDetailItem>(product);
  const [variantOverridesBySlot, setVariantOverridesBySlot] = useState<
    Record<number, ProductDetailItem>
  >({});
  const [expanded, setExpanded] = useState(false);
  const [closing, setClosing] = useState(false);
  const [imageIdxByProductId, setImageIdxByProductId] = useState<Record<string, number>>({});
  const [copiedShare, setCopiedShare] = useState(false);
  const [copiedCouponCode, setCopiedCouponCode] = useState<string | null>(null);
  const [brokenImgKeys, setBrokenImgKeys] = useState<Record<string, boolean>>({});
  const [pullVisualY, setPullVisualY] = useState(0);
  const [cartPulseSeq, setCartPulseSeq] = useState(0);
  const [heartPopId, setHeartPopId] = useState<string | null>(null);
  const [maxStockToast, setMaxStockToast] = useState(false);
  const [storePromotions, setStorePromotions] = useState<StorefrontPublicPromotion[]>([]);
  const [storeCoupons, setStoreCoupons] = useState<StorefrontCoupon[]>([]);

  // Fullscreen image lightbox state (pinch-to-zoom + double-tap + pan + swipe)
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [lightboxZoom, setLightboxZoom] = useState(1);
  const [lightboxPan, setLightboxPan] = useState({ x: 0, y: 0 });

  const resolvedSlug = useMemo(
    () => storeSlug?.trim() || readActiveStoreSlug("").trim(),
    [storeSlug],
  );

  const carouselRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<Array<HTMLDivElement | null>>([]);
  const scrollRafRef = useRef<number | null>(null);
  const programmaticScrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isProgrammaticScrollRef = useRef(false);
  const maxStockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const justSwipedStageRef = useRef(false);
  const lastExpandAtRef = useRef(0);

  const activeProductRef = useRef(activeProduct);
  activeProductRef.current = activeProduct;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onPromoteToDesktopRef = useRef(onPromoteToDesktop);
  onPromoteToDesktopRef.current = onPromoteToDesktop;

  const historyPushedRef = useRef(false);
  const historyTokenRef = useRef<string | null>(null);
  const closedByPopstateRef = useRef(false);
  const promotedRef = useRef(false);

  const cardDragRef = useRef<{
    x: number;
    y: number;
    fromHandle: boolean;
    startedAtTop: boolean;
    locked: "horizontal" | "vertical" | null;
  } | null>(null);

  const gallerySwipeRef = useRef<{
    x: number;
    y: number;
    locked: "horizontal" | "vertical" | null;
  } | null>(null);

  const lightboxPinchRef = useRef<{ dist: number; zoom: number } | null>(null);
  const lightboxPanRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const lightboxSwipeRef = useRef<{ x: number; y: number } | null>(null);
  const lightboxLastTapRef = useRef(0);

  // Build deduplicated peeking carousel list (up to 16 sibling products centered around clicked item)
  const baseCarouselItems = useMemo(() => {
    const source = siblingProducts.length > 0 ? siblingProducts : allProducts;
    const dedup: ProductDetailItem[] = [];
    const seenKeys = new Set<string>();
    for (const item of source) {
      if (!item?.id) continue;
      const key = item.variant_group_id?.trim() || item.id;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      dedup.push(item);
    }

    let anchorIdx = dedup.findIndex((p) => matchesProductGroup(p, product));
    if (anchorIdx === -1) {
      dedup.unshift(product);
      anchorIdx = 0;
    } else {
      dedup[anchorIdx] = product;
    }

    const MAX_ITEMS = 16;
    if (dedup.length <= MAX_ITEMS) return dedup;

    let start = Math.max(0, anchorIdx - Math.floor(MAX_ITEMS / 2));
    if (start + MAX_ITEMS > dedup.length) {
      start = Math.max(0, dedup.length - MAX_ITEMS);
    }
    return dedup.slice(start, start + MAX_ITEMS);
  }, [siblingProducts, allProducts, product]);

  const carouselItems = useMemo(
    () => baseCarouselItems.map((item, idx) => variantOverridesBySlot[idx] ?? item),
    [baseCarouselItems, variantOverridesBySlot],
  );

  const activeCarouselIndex = useMemo(() => {
    const idx = carouselItems.findIndex((p) => matchesProductGroup(p, activeProduct));
    return idx >= 0 ? idx : 0;
  }, [carouselItems, activeProduct]);
  const activeCarouselIndexRef = useRef(activeCarouselIndex);
  activeCarouselIndexRef.current = activeCarouselIndex;

  // Fetch live store offers & coupons once per modal open
  useEffect(() => {
    if (!resolvedSlug) return;
    let cancelled = false;
    void Promise.all([
      fetchPublicPromotions(resolvedSlug),
      fetchPublicCoupons(resolvedSlug),
    ]).then(([promos, coupons]) => {
      if (cancelled) return;
      setStorePromotions(promos);
      setStoreCoupons(coupons);
    });
    return () => {
      cancelled = true;
    };
  }, [resolvedSlug]);

  // Reset modal state when launched with a new product
  useEffect(() => {
    setActiveProduct(product);
    setVariantOverridesBySlot({});
    setExpanded(false);
    setClosing(false);
    setPullVisualY(0);
    setLightboxOpen(false);
    setLightboxZoom(1);
    setLightboxPan({ x: 0, y: 0 });
  }, [product]);

  // Lock page scroll while modal is open
  useEffect(() => {
    if (typeof document === "undefined") return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  const popModalHistoryEntry = useCallback((mode: "back" | "replace" = "back") => {
    if (typeof window === "undefined") return;
    if (!historyPushedRef.current || closedByPopstateRef.current) return;
    historyPushedRef.current = false;
    const expectedToken = historyTokenRef.current;
    historyTokenRef.current = null;
    try {
      const st = (window.history.state ?? {}) as Record<string, unknown>;
      if (expectedToken && st.__selfxMobilePdpToken === expectedToken) {
        if (mode === "back") {
          window.history.back();
        } else {
          const rest = { ...st };
          delete rest.__selfxMobilePdpToken;
          window.history.replaceState(rest, "");
        }
      }
    } catch {
      // ignore
    }
  }, []);

  // StrictMode-safe browser Back-button integration
  useEffect(() => {
    if (typeof window === "undefined") return;
    const currentState = (window.history.state ?? {}) as Record<string, unknown>;
    let token =
      typeof currentState.__selfxMobilePdpToken === "string"
        ? currentState.__selfxMobilePdpToken
        : null;

    if (!token) {
      token = `pdp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      try {
        window.history.pushState({ ...currentState, __selfxMobilePdpToken: token }, "");
        historyPushedRef.current = true;
      } catch {
        token = null;
        historyPushedRef.current = false;
      }
    } else {
      historyPushedRef.current = true;
    }
    historyTokenRef.current = token;

    const onPopState = (ev: PopStateEvent) => {
      if (!historyPushedRef.current) return;
      const evState = (ev.state ?? {}) as Record<string, unknown>;
      if (historyTokenRef.current && evState.__selfxMobilePdpToken === historyTokenRef.current) {
        return;
      }
      historyPushedRef.current = false;
      historyTokenRef.current = null;
      closedByPopstateRef.current = true;
      onCloseRef.current();
    };

    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("popstate", onPopState);
    };
  }, []);

  // Desktop viewport promotion guard
  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(max-width: 1023px)");
    const checkViewport = () => {
      if (promotedRef.current) return;
      if (!mq.matches) {
        promotedRef.current = true;
        popModalHistoryEntry("replace");
        if (onPromoteToDesktopRef.current) {
          onPromoteToDesktopRef.current(activeProductRef.current);
        } else {
          onCloseRef.current();
        }
      }
    };
    checkViewport();
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", checkViewport);
    }
    window.addEventListener("resize", checkViewport);
    return () => {
      if (typeof mq.removeEventListener === "function") {
        mq.removeEventListener("change", checkViewport);
      }
      window.removeEventListener("resize", checkViewport);
    };
  }, [popModalHistoryEntry]);

  // Smoothly scroll peeking carousel to a specific card index
  const scrollToCardIndex = useCallback((idx: number, smooth: boolean) => {
    const track = carouselRef.current;
    const cardEl = cardRefs.current[idx];
    if (!track || !cardEl) return;
    const targetLeft =
      cardEl.offsetLeft - (track.clientWidth - cardEl.clientWidth) / 2;

    if (programmaticScrollTimerRef.current) {
      clearTimeout(programmaticScrollTimerRef.current);
      programmaticScrollTimerRef.current = null;
    }
    if (smooth) {
      isProgrammaticScrollRef.current = true;
      track.scrollTo({ left: Math.max(0, targetLeft), behavior: "smooth" });
      programmaticScrollTimerRef.current = setTimeout(() => {
        isProgrammaticScrollRef.current = false;
      }, 420);
    } else {
      isProgrammaticScrollRef.current = false;
      track.scrollLeft = Math.max(0, targetLeft);
    }
  }, []);

  // Align peeking carousel to clicked product synchronously before paint
  useLayoutEffect(() => {
    if (expanded) return;
    const targetIdx = activeCarouselIndexRef.current >= 0 ? activeCarouselIndexRef.current : 0;
    scrollToCardIndex(targetIdx, false);
  }, [expanded, product, carouselItems.length, scrollToCardIndex]);

  // Update active card as user swipes horizontal scroll-snap carousel
  const handleCarouselScroll = useCallback(() => {
    if (isProgrammaticScrollRef.current || expanded) return;
    if (scrollRafRef.current !== null) {
      window.cancelAnimationFrame(scrollRafRef.current);
    }
    scrollRafRef.current = window.requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const track = carouselRef.current;
      if (!track) return;
      const trackCenter = track.scrollLeft + track.clientWidth / 2;
      let closestIdx = activeCarouselIndexRef.current;
      let minDist = Number.POSITIVE_INFINITY;
      for (let i = 0; i < carouselItems.length; i++) {
        const el = cardRefs.current[i];
        if (!el) continue;
        const cardCenter = el.offsetLeft + el.clientWidth / 2;
        const dist = Math.abs(cardCenter - trackCenter);
        if (dist < minDist) {
          minDist = dist;
          closestIdx = i;
        }
      }
      if (
        closestIdx !== activeCarouselIndexRef.current &&
        carouselItems[closestIdx]
      ) {
        setActiveProduct(carouselItems[closestIdx]);
        setMaxStockToast(false);
      }
    });
  }, [carouselItems, expanded]);

  const requestClose = useCallback(() => {
    if (closing) return;
    setLightboxOpen(false);
    setClosing(true);
    window.setTimeout(() => {
      popModalHistoryEntry("back");
      onClose();
    }, 180);
  }, [closing, onClose, popModalHistoryEntry]);

  const expandToFull = useCallback(() => {
    setPullVisualY(0);
    setExpanded((prev) => {
      if (prev) return prev;
      lastExpandAtRef.current = Date.now();
      return true;
    });
  }, []);

  const collapseToPeek = useCallback(() => {
    if (Date.now() - lastExpandAtRef.current < 320) return;
    setPullVisualY(0);
    setExpanded(false);
  }, []);

  const selectCardAtIndex = useCallback(
    (idx: number) => {
      const clamped = Math.max(0, Math.min(carouselItems.length - 1, idx));
      const next = carouselItems[clamped];
      if (!next) return;
      setActiveProduct(next);
      setMaxStockToast(false);
      scrollToCardIndex(clamped, true);
    },
    [carouselItems, scrollToCardIndex],
  );

  // Active product gallery for lightbox & keyboard nav
  const activeDetails = useMemo(
    () => parseDetailsSafe(activeProduct.details),
    [activeProduct.details],
  );
  const activeGallery = useMemo(
    () => extractGallery(activeProduct, activeDetails, resolveImage),
    [activeProduct, activeDetails, resolveImage],
  );
  const activeSafeImageIdx = useMemo(() => {
    const rawIdx = imageIdxByProductId[activeProduct.id] ?? 0;
    return activeGallery.length > 0
      ? Math.min(Math.max(0, rawIdx), activeGallery.length - 1)
      : 0;
  }, [activeGallery.length, activeProduct.id, imageIdxByProductId]);
  const activeCurrentImgUrl = activeGallery[activeSafeImageIdx] || null;
  const activeCurrentImgKey = activeCurrentImgUrl
    ? `${activeProduct.id}::${activeSafeImageIdx}::${activeCurrentImgUrl}`
    : "";
  const isActiveImgBroken = Boolean(activeCurrentImgKey && brokenImgKeys[activeCurrentImgKey]);

  // Keyboard navigation (Escape, Left/Right arrows)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) {
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        if (lightboxOpen) {
          setLightboxOpen(false);
          setLightboxZoom(1);
          setLightboxPan({ x: 0, y: 0 });
        } else if (expanded) {
          if (carouselItems.length > 1) collapseToPeek();
          else requestClose();
        } else {
          requestClose();
        }
        return;
      }
      if (lightboxOpen && activeGallery.length > 1) {
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          setLightboxZoom(1);
          setLightboxPan({ x: 0, y: 0 });
          setImageIdxByProductId((prev) => ({
            ...prev,
            [activeProduct.id]: (activeSafeImageIdx - 1 + activeGallery.length) % activeGallery.length,
          }));
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          setLightboxZoom(1);
          setLightboxPan({ x: 0, y: 0 });
          setImageIdxByProductId((prev) => ({
            ...prev,
            [activeProduct.id]: (activeSafeImageIdx + 1) % activeGallery.length,
          }));
        }
        return;
      }
      if (!expanded && carouselItems.length > 1) {
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          selectCardAtIndex(
            (activeCarouselIndex - 1 + carouselItems.length) % carouselItems.length,
          );
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          selectCardAtIndex((activeCarouselIndex + 1) % carouselItems.length);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    lightboxOpen,
    expanded,
    carouselItems.length,
    activeCarouselIndex,
    activeGallery.length,
    activeProduct.id,
    activeSafeImageIdx,
    collapseToPeek,
    requestClose,
    selectCardAtIndex,
  ]);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) window.cancelAnimationFrame(scrollRafRef.current);
      if (programmaticScrollTimerRef.current) clearTimeout(programmaticScrollTimerRef.current);
      if (maxStockTimerRef.current) clearTimeout(maxStockTimerRef.current);
    };
  }, []);

  // Compute cart pill summary & up to 3 circular product thumbnails
  const resolvedCartCount = useMemo(() => {
    if (typeof totalCartCount === "number" && Number.isFinite(totalCartCount)) {
      return totalCartCount;
    }
    return Object.values(cart || {}).reduce((acc, q) => acc + (Number(q) > 0 ? Number(q) : 0), 0);
  }, [cart, totalCartCount]);

  const cartThumbUrls = useMemo(() => {
    const urls: string[] = [];
    const byId = new Map<string, ProductDetailItem>();
    for (const p of allProducts) byId.set(p.id, p);
    for (const p of carouselItems) if (!byId.has(p.id)) byId.set(p.id, p);
    for (const [id, qtyVal] of Object.entries(cart || {})) {
      if (!qtyVal || qtyVal <= 0) continue;
      const found = byId.get(id);
      if (!found) continue;
      const img = (resolveImage ? resolveImage(found) : null) || defaultResolveImage(found);
      if (img && !urls.includes(img)) {
        urls.push(img);
        if (urls.length >= 3) break;
      }
    }
    return urls;
  }, [cart, allProducts, carouselItems, resolveImage]);

  // Colors: crisp emerald for cart CTA / highlights + brand accent for secondary touches
  const primary = brandPrimaryColor?.trim() || "#16803C";
  const actionGreen = "#16803C";
  const buttonColor = ctaColor?.trim() || actionGreen;
  const cleanedEta = (deliveryEtaLabel || "").trim();
  const canWishlist = showWishlist && Boolean(onToggleWishlist);

  const openLightbox = () => {
    if (justSwipedStageRef.current || !activeCurrentImgUrl || isActiveImgBroken) return;
    setLightboxZoom(1);
    setLightboxPan({ x: 0, y: 0 });
    setLightboxOpen(true);
  };

  const closeLightbox = () => {
    setLightboxOpen(false);
    setLightboxZoom(1);
    setLightboxPan({ x: 0, y: 0 });
  };

  const handleShare = (name: string) => {
    if (typeof window === "undefined") return;
    const shareUrl = window.location.href;
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      void navigator.share({ title: name, url: shareUrl }).catch(() => null);
    } else if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(shareUrl).catch(() => null);
      setCopiedShare(true);
      window.setTimeout(() => setCopiedShare(false), 1800);
    }
  };

  const handleCopyCoupon = (code: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(code).catch(() => null);
    }
    setCopiedCouponCode(code);
    window.setTimeout(() => setCopiedCouponCode((prev) => (prev === code ? null : prev)), 1800);
  };

  const triggerCartPulse = () => setCartPulseSeq((s) => s + 1);
  const triggerMaxStockHint = () => {
    setMaxStockToast(true);
    if (maxStockTimerRef.current) clearTimeout(maxStockTimerRef.current);
    maxStockTimerRef.current = setTimeout(() => setMaxStockToast(false), 1800);
  };

  // Vertical pull-up (expand) / pull-down (dismiss) gesture on active card
  const handleVerticalTouchStart = (e: TouchEvent<HTMLDivElement>, fromHandle: boolean) => {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    const targetScroll = (e.currentTarget as HTMLElement).scrollTop;
    cardDragRef.current = {
      x: t.clientX,
      y: t.clientY,
      fromHandle,
      startedAtTop: fromHandle || targetScroll <= 2,
      locked: null,
    };
  };

  const handleVerticalTouchMove = (e: TouchEvent<HTMLDivElement>) => {
    if (!cardDragRef.current || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - cardDragRef.current.x;
    const dy = t.clientY - cardDragRef.current.y;

    if (!cardDragRef.current.locked) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      cardDragRef.current.locked = Math.abs(dy) > Math.abs(dx) * 1.2 ? "vertical" : "horizontal";
    }
    if (cardDragRef.current.locked !== "vertical") return;

    if (dy < 0 && cardDragRef.current.fromHandle) {
      setPullVisualY(Math.max(-44, dy * 0.36));
    } else if (dy > 0 && cardDragRef.current.startedAtTop) {
      setPullVisualY(Math.min(72, dy * 0.42));
    }
  };

  const handleVerticalTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    if (!cardDragRef.current || e.changedTouches.length === 0) {
      cardDragRef.current = null;
      setPullVisualY(0);
      return;
    }
    const start = cardDragRef.current;
    cardDragRef.current = null;
    const t = e.changedTouches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    setPullVisualY(0);

    if (start.locked === "vertical" && Math.abs(dy) > Math.abs(dx) * 1.15) {
      if (dy < -42 && start.fromHandle) {
        expandToFull();
      } else if (dy > 84 && start.startedAtTop) {
        requestClose();
      }
    }
  };

  // Multi-image swipe inside active card stage (only claims horizontal swipe if item has >1 image)
  const handleStageTouchStart = (e: TouchEvent<HTMLDivElement>, galleryLen: number) => {
    if (galleryLen <= 1 || e.touches.length !== 1) return;
    gallerySwipeRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
      locked: null,
    };
  };

  const handleStageTouchMove = (e: TouchEvent<HTMLDivElement>, galleryLen: number) => {
    if (galleryLen <= 1 || !gallerySwipeRef.current || e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - gallerySwipeRef.current.x;
    const dy = e.touches[0].clientY - gallerySwipeRef.current.y;
    if (!gallerySwipeRef.current.locked) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      gallerySwipeRef.current.locked = Math.abs(dx) > Math.abs(dy) * 1.1 ? "horizontal" : "vertical";
    }
    if (gallerySwipeRef.current.locked === "horizontal") {
      e.stopPropagation();
    }
  };

  const handleStageTouchEnd = (
    e: TouchEvent<HTMLDivElement>,
    itemId: string,
    galleryLen: number,
    curIdx: number,
  ) => {
    if (galleryLen <= 1 || !gallerySwipeRef.current || e.changedTouches.length === 0) {
      gallerySwipeRef.current = null;
      return;
    }
    const start = gallerySwipeRef.current;
    gallerySwipeRef.current = null;
    if (start.locked !== "horizontal") return;
    e.stopPropagation();

    const dx = e.changedTouches[0].clientX - start.x;
    if (Math.abs(dx) >= 32) {
      justSwipedStageRef.current = true;
      window.setTimeout(() => {
        justSwipedStageRef.current = false;
      }, 220);
      const nextIdx = dx < 0 ? (curIdx + 1) % galleryLen : (curIdx - 1 + galleryLen) % galleryLen;
      setImageIdxByProductId((prev) => ({ ...prev, [itemId]: nextIdx }));
    }
  };

  // Lightbox touch handlers
  const handleLightboxTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) {
      lightboxPanRef.current = null;
      lightboxSwipeRef.current = null;
      lightboxPinchRef.current = {
        dist: getTouchDistance(e.touches[0], e.touches[1]),
        zoom: lightboxZoom,
      };
      return;
    }
    if (e.touches.length === 1) {
      const now = Date.now();
      if (now - lightboxLastTapRef.current < 280) {
        lightboxLastTapRef.current = 0;
        if (lightboxZoom > 1.05) {
          setLightboxZoom(1);
          setLightboxPan({ x: 0, y: 0 });
        } else {
          setLightboxZoom(2.25);
          setLightboxPan({ x: 0, y: 0 });
        }
        return;
      }
      lightboxLastTapRef.current = now;
      const t = e.touches[0];
      if (lightboxZoom > 1.05) {
        lightboxPanRef.current = {
          x: t.clientX,
          y: t.clientY,
          panX: lightboxPan.x,
          panY: lightboxPan.y,
        };
        lightboxSwipeRef.current = null;
      } else {
        lightboxSwipeRef.current = { x: t.clientX, y: t.clientY };
        lightboxPanRef.current = null;
      }
    }
  };

  const handleLightboxTouchMove = (e: TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2 && lightboxPinchRef.current) {
      const nextDist = getTouchDistance(e.touches[0], e.touches[1]);
      if (lightboxPinchRef.current.dist > 0) {
        const nextZoom = Math.max(
          1,
          Math.min(3.5, lightboxPinchRef.current.zoom * (nextDist / lightboxPinchRef.current.dist)),
        );
        setLightboxZoom(nextZoom);
        if (nextZoom <= 1.05) setLightboxPan({ x: 0, y: 0 });
      }
      return;
    }
    if (e.touches.length === 1 && lightboxPanRef.current && lightboxZoom > 1.05) {
      const t = e.touches[0];
      const maxPan = (lightboxZoom - 1) * 165;
      setLightboxPan({
        x: Math.max(-maxPan, Math.min(maxPan, lightboxPanRef.current.panX + (t.clientX - lightboxPanRef.current.x))),
        y: Math.max(-maxPan, Math.min(maxPan, lightboxPanRef.current.panY + (t.clientY - lightboxPanRef.current.y))),
      });
    }
  };

  const handleLightboxTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    if (e.touches.length < 2) lightboxPinchRef.current = null;
    if (e.touches.length === 0) {
      lightboxPanRef.current = null;
      if (
        lightboxSwipeRef.current &&
        lightboxZoom <= 1.05 &&
        activeGallery.length > 1 &&
        e.changedTouches.length > 0
      ) {
        const dx = e.changedTouches[0].clientX - lightboxSwipeRef.current.x;
        const dy = e.changedTouches[0].clientY - lightboxSwipeRef.current.y;
        if (Math.abs(dx) >= 42 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          const nextIdx =
            dx < 0
              ? (activeSafeImageIdx + 1) % activeGallery.length
              : (activeSafeImageIdx - 1 + activeGallery.length) % activeGallery.length;
          setImageIdxByProductId((prev) => ({ ...prev, [activeProduct.id]: nextIdx }));
        }
      }
      lightboxSwipeRef.current = null;
    }
  };

  // =========================================================================
  // EXPANDED FULL-SCREEN VIEW -> NATIVE <StorefrontProductDetailView>
  // =========================================================================
  if (expanded) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label={localizeProductName(activeProduct, selectedLanguage)}
        className={`fixed inset-0 z-[75] overflow-y-auto overscroll-contain ${
          darkMode ? "bg-[#0F1115] text-white" : "bg-white text-slate-900"
        }`}
      >
        <StorefrontProductDetailView
          product={activeProduct}
          allProducts={allProducts}
          relatedProducts={carouselItems.filter((c) => c.id !== activeProduct.id)}
          storeName={storeName}
          storeSlug={resolvedSlug}
          brandPrimaryColor={primary}
          darkMode={darkMode}
          hasCustomPageBackground={hasCustomPageBackground}
          onlineSettings={onlineSettings}
          deliveryEtaLabel={deliveryEtaLabel}
          qtyInCart={cart?.[activeProduct.id] ?? 0}
          totalCartCount={resolvedCartCount}
          wishlistIds={wishlistIds}
          showWishlist={showWishlist}
          showMrpStrike={showMrpStrike}
          showDiscountBadge={showDiscountBadge}
          lowStockThreshold={lowStockThreshold}
          selectedLanguage={selectedLanguage}
          tryonEnabled={tryonEnabled}
          enableDarkModeToggle={enableDarkModeToggle}
          onToggleDarkMode={onToggleDarkMode}
          formatPrice={formatPrice}
          resolveImage={resolveImage}
          onBack={() => {
            if (carouselItems.length > 1) {
              collapseToPeek();
            } else {
              requestClose();
            }
          }}
          onAddQty={onAddQty}
          onBuyNow={onBuyNow}
          onOpenCart={
            onOpenCart
              ? () => {
                  popModalHistoryEntry("replace");
                  onClose();
                  onOpenCart();
                }
              : undefined
          }
          onToggleWishlist={onToggleWishlist}
          onSelectProduct={(nextItem) => {
            setActiveProduct(nextItem);
          }}
          onSelectCategory={
            onSelectCategory
              ? (cat) => {
                  popModalHistoryEntry("replace");
                  onClose();
                  onSelectCategory(cat);
                }
              : undefined
          }
          onSelectBrand={
            onSelectBrand
              ? (brand) => {
                  popModalHistoryEntry("replace");
                  onClose();
                  onSelectBrand(brand);
                }
              : undefined
          }
          onOpenTryOn={
            onOpenTryOn
              ? (item) => {
                  popModalHistoryEntry("replace");
                  onClose();
                  onOpenTryOn(item);
                }
              : undefined
          }
          onSelectFashionSize={
            onSelectFashionSize
              ? (item) => {
                  popModalHistoryEntry("replace");
                  onClose();
                  onSelectFashionSize(item);
                }
              : undefined
          }
          isSignedIn={isSignedIn}
          customerAddresses={customerAddresses}
          onRequestSignIn={
            onRequestSignIn
              ? () => {
                  popModalHistoryEntry("replace");
                  onClose();
                  onRequestSignIn();
                }
              : undefined
          }
          onRatingUpdated={onRatingUpdated}
        />
      </div>
    );
  }

  // =========================================================================
  // BLINKIT-STYLE HORIZONTAL PEEKING QUICK-SHEET CAROUSEL
  // =========================================================================
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={localizeProductName(activeProduct, selectedLanguage)}
      onClick={(e) => {
        if (e.target === e.currentTarget) requestClose();
      }}
      className={`fixed inset-0 z-[75] flex flex-col justify-end bg-black/65 backdrop-blur-[2px] transition-opacity duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
        closing ? "opacity-0" : "opacity-100"
      }`}
    >
      {/* Floating Top Dismiss Scrim Spacer */}
      <div
        onClick={requestClose}
        className="flex-1 min-h-[24px] w-full flex items-end justify-center pb-2.5"
      >
        {carouselItems.length > 1 ? (
          <div className="pointer-events-none inline-flex items-center gap-1.5 rounded-full bg-black/45 px-3 py-1 text-[11px] font-semibold text-white/90 tabular-nums">
            <span>
              {activeCarouselIndex + 1} / {carouselItems.length}
            </span>
            <span className="opacity-65">· Swipe to browse</span>
          </div>
        ) : null}
      </div>

      {/* Horizontal Scroll-Snap Peeking Card Track */}
      <div
        ref={carouselRef}
        onScroll={handleCarouselScroll}
        onClick={(e) => {
          if (e.target === e.currentTarget) requestClose();
        }}
        style={{
          paddingLeft: "max(14px, calc(50vw - min(44vw, 215px)))",
          paddingRight: "max(14px, calc(50vw - min(44vw, 215px)))",
        }}
        className={`flex w-full items-end gap-3 overflow-x-auto overflow-y-hidden pb-[max(0.75rem,env(safe-area-inset-bottom))] snap-x snap-mandatory scrollbar-none touch-pan-x transition-transform duration-200 ${
          closing ? "translate-y-8 opacity-0" : "translate-y-0 opacity-100"
        }`}
      >
        {carouselItems.map((item, cardIdx) => {
          const isActiveCard = cardIdx === activeCarouselIndex;
          const itemDetails = parseDetailsSafe(item.details);
          const itemGallery = extractGallery(item, itemDetails, resolveImage);
          const curImgIdx =
            itemGallery.length > 0
              ? Math.min(Math.max(0, imageIdxByProductId[item.id] ?? 0), itemGallery.length - 1)
              : 0;
          const imgUrl = itemGallery[curImgIdx] || null;
          const imgKey = imgUrl ? `${item.id}::${curImgIdx}::${imgUrl}` : "";
          const imgBroken = Boolean(imgKey && brokenImgKeys[imgKey]);

          const displayName = localizeProductName(item, selectedLanguage);
          const brandName = (item.brand || item.brand_name || "").trim();
          const unitLabel = (item.variant_label || item.unit_short || "").trim();
          const unitPrice = item.selling_price_paise ?? 0;
          const mrpPrice = item.mrp_paise ?? 0;
          const hasDiscount = mrpPrice > unitPrice && unitPrice > 0;
          const discountPct = hasDiscount ? Math.round(((mrpPrice - unitPrice) / mrpPrice) * 100) : 0;

          const trackStock = item.track_stock !== false;
          const rawStockCount =
            typeof item.available_qty === "number" && Number.isFinite(item.available_qty)
              ? item.available_qty
              : typeof item.on_hand === "number" && Number.isFinite(item.on_hand)
                ? item.on_hand
                : null;
          const outOfStock =
            item.is_available === false ||
            item.in_stock === false ||
            (trackStock && rawStockCount !== null && rawStockCount <= 0);
          const effectiveLowThreshold =
            lowStockThreshold > 0
              ? lowStockThreshold
              : Number(onlineSettings?.basics?.lowStockBadgeThreshold || 5) || 5;
          const isLowStock =
            !outOfStock &&
            trackStock &&
            rawStockCount !== null &&
            rawStockCount > 0 &&
            rawStockCount <= effectiveLowThreshold;
          const qtyInCart = cart?.[item.id] ?? 0;
          const maxStockCap =
            trackStock && rawStockCount !== null && rawStockCount > 0 ? Math.floor(rawStockCount) : null;
          const atStockCap = maxStockCap !== null && qtyInCart >= maxStockCap;

          const avgRating =
            typeof item.avg_rating === "number" && Number.isFinite(item.avg_rating)
              ? item.avg_rating
              : 0;
          const reviewCount =
            typeof item.review_count === "number" && Number.isFinite(item.review_count)
              ? item.review_count
              : 0;

          const isFav = wishlistIds.includes(item.id);
          const highlights = buildHighlightChips(item, itemDetails);

          // Variant siblings for pack switching directly inside card
          const groupId = item.variant_group_id?.trim();
          const variantSiblings = (() => {
            const list: ProductDetailItem[] = [];
            if (groupId && allProducts.length > 0) {
              list.push(...allProducts.filter((p) => p.variant_group_id?.trim() === groupId));
            }
            if (list.length <= 1 && Array.isArray(item.allVariants) && item.allVariants.length > 1) {
              list.push(...item.allVariants);
            }
            const uniq = new Map<string, ProductDetailItem>();
            for (const v of list) if (v?.id && !uniq.has(v.id)) uniq.set(v.id, v);
            return uniq.size > 1 ? Array.from(uniq.values()) : [];
          })();

          // Filter store promotions/coupons relevant to this card (only real offers)
          const applicableOffers: Array<{ id: string; title: string; badge: string; code?: string }> = [];
          for (const promo of storePromotions) {
            if (applicableOffers.length >= 2) break;
            const targets = Array.isArray(promo.buy_target_ids) ? promo.buy_target_ids : [];
            const matchesItem =
              !promo.buy_scope ||
              promo.buy_scope === "all" ||
              promo.buy_scope === "cart" ||
              targets.length === 0 ||
              targets.includes(item.id);
            if (matchesItem && promo.name) {
              applicableOffers.push({
                id: `promo-${promo.id}`,
                title: promo.name,
                badge: promo.auto_applied ? "AUTO" : "OFFER",
              });
            }
          }
          for (const cpn of storeCoupons) {
            if (applicableOffers.length >= 3) break;
            const label =
              cpn.kind === "percent"
                ? `${cpn.value}% OFF${cpn.max_discount_rupees ? ` up to ₹${cpn.max_discount_rupees}` : ""}`
                : `Flat ₹${cpn.value} OFF`;
            applicableOffers.push({
              id: `cpn-${cpn.id}`,
              title: cpn.description?.trim() || `${label} with ${cpn.code}`,
              badge: cpn.code,
              code: cpn.code,
            });
          }

          const isFashion = Boolean(
            item.fashion_enabled || itemDetails.fashion_enabled || itemDetails.is_fashion_item,
          );
          const hasFashionSizes =
            isFashion && Array.isArray(itemDetails.sizes) && itemDetails.sizes.length > 0;

          return (
            <div
              key={`${baseCarouselItems[cardIdx]?.id || item.id}-${cardIdx}`}
              ref={(el) => {
                cardRefs.current[cardIdx] = el;
              }}
              onClick={() => {
                if (!isActiveCard) selectCardAtIndex(cardIdx);
              }}
              style={
                isActiveCard && pullVisualY !== 0
                  ? { transform: `translate3d(0, ${pullVisualY}px, 0)` }
                  : undefined
              }
              className={`relative flex w-[88vw] max-w-[430px] max-h-[86dvh] shrink-0 snap-center snap-always flex-col overflow-hidden rounded-[26px] border transition-all duration-250 ease-out ${
                darkMode
                  ? "border-white/10 bg-[#151923] text-white"
                  : "border-[#E8EAED] bg-white text-slate-900"
              } ${
                isActiveCard
                  ? "scale-100 opacity-100 shadow-[0_24px_56px_-14px_rgba(0,0,0,0.45)]"
                  : "scale-[0.95] opacity-80 cursor-pointer shadow-[0_14px_30px_-14px_rgba(0,0,0,0.35)]"
              }`}
            >
              {/* TOP BAR: v close (left), drag handle (center), ♡ / 🔍 / ↗ pills (right) */}
              <div
                onTouchStart={(e) => isActiveCard && handleVerticalTouchStart(e, true)}
                onTouchMove={(e) => isActiveCard && handleVerticalTouchMove(e)}
                onTouchEnd={(e) => isActiveCard && handleVerticalTouchEnd(e)}
                className={`relative z-20 flex shrink-0 items-center justify-between px-3.5 pt-3 pb-2 ${
                  darkMode ? "bg-[#151923]" : "bg-white"
                }`}
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    requestClose();
                  }}
                  aria-label="Close product preview"
                  className={`grid size-9 cursor-pointer place-items-center rounded-full border transition active:scale-92 ${
                    darkMode
                      ? "border-white/12 bg-[#1D222E] text-white hover:bg-[#252B3B]"
                      : "border-[#E8EAED] bg-[#F5F6F8] text-slate-800 hover:bg-slate-200/70"
                  }`}
                >
                  <ChevronDown size={19} strokeWidth={2.3} />
                </button>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (isActiveCard) expandToFull();
                  }}
                  aria-label="Expand product details"
                  className="flex h-8 cursor-pointer items-center justify-center px-4"
                >
                  <span
                    className={`h-1 w-10 rounded-full ${
                      darkMode ? "bg-white/25" : "bg-slate-300"
                    }`}
                  />
                </button>

                <div className="flex items-center gap-1.5">
                  {canWishlist && onToggleWishlist ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setHeartPopId(item.id);
                        window.setTimeout(() => setHeartPopId(null), 260);
                        onToggleWishlist(item.id);
                      }}
                      aria-label={isFav ? "Remove from wishlist" : "Save to wishlist"}
                      aria-pressed={isFav}
                      className={`grid size-9 cursor-pointer place-items-center rounded-full border transition active:scale-90 ${
                        heartPopId === item.id ? "scale-115" : "scale-100"
                      } ${
                        isFav
                          ? darkMode
                            ? "border-rose-800/70 bg-rose-950/60 text-rose-400"
                            : "border-rose-200 bg-rose-50 text-rose-500"
                          : darkMode
                            ? "border-white/12 bg-[#1D222E] text-slate-200"
                            : "border-[#E8EAED] bg-[#F5F6F8] text-slate-700"
                      }`}
                    >
                      <Heart
                        size={16}
                        strokeWidth={2.2}
                        className={isFav ? "fill-rose-500 text-rose-500" : ""}
                      />
                    </button>
                  ) : null}

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (isActiveCard) openLightbox();
                    }}
                    aria-label="Zoom product image"
                    className={`grid size-9 cursor-pointer place-items-center rounded-full border transition active:scale-92 ${
                      darkMode
                        ? "border-white/12 bg-[#1D222E] text-slate-200"
                        : "border-[#E8EAED] bg-[#F5F6F8] text-slate-700"
                    }`}
                  >
                    <Search size={15.5} strokeWidth={2.2} />
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleShare(displayName);
                    }}
                    aria-label="Share product"
                    className={`grid size-9 cursor-pointer place-items-center rounded-full border transition active:scale-92 ${
                      darkMode
                        ? "border-white/12 bg-[#1D222E] text-slate-200"
                        : "border-[#E8EAED] bg-[#F5F6F8] text-slate-700"
                    }`}
                  >
                    {copiedShare ? (
                      <Check size={15.5} strokeWidth={2.5} style={{ color: actionGreen }} />
                    ) : (
                      <Share2 size={15.5} strokeWidth={2.2} />
                    )}
                  </button>
                </div>
              </div>

              {/* SCROLLABLE CARD BODY */}
              <div
                onTouchStart={(e) => isActiveCard && handleVerticalTouchStart(e, false)}
                onTouchMove={(e) => isActiveCard && handleVerticalTouchMove(e)}
                onTouchEnd={(e) => isActiveCard && handleVerticalTouchEnd(e)}
                className="flex-1 min-h-0 overflow-y-auto overscroll-contain scrollbar-none"
              >
                {/* SWIPEABLE PRODUCT IMAGE GALLERY */}
                <div
                  onTouchStart={(e) => isActiveCard && handleStageTouchStart(e, itemGallery.length)}
                  onTouchMove={(e) => isActiveCard && handleStageTouchMove(e, itemGallery.length)}
                  onTouchEnd={(e) =>
                    isActiveCard &&
                    handleStageTouchEnd(e, item.id, itemGallery.length, curImgIdx)
                  }
                  className="px-4 pt-1 pb-2 select-none"
                >
                  <div
                    onClick={(e) => {
                      if (!isActiveCard) return;
                      e.stopPropagation();
                      openLightbox();
                    }}
                    className={`relative mx-auto flex h-[232px] sm:h-[260px] w-full items-center justify-center overflow-hidden rounded-2xl p-3 ${
                      darkMode ? "bg-[#1A1F2B]" : "bg-[#F5F6F8]"
                    } ${imgUrl && !imgBroken && isActiveCard ? "cursor-zoom-in" : ""}`}
                  >
                    {imgUrl && !imgBroken ? (
                      <img
                        src={imgUrl}
                        alt={displayName}
                        draggable={false}
                        onError={() =>
                          setBrokenImgKeys((prev) => ({ ...prev, [imgKey]: true }))
                        }
                        className={`max-h-full max-w-full object-contain transition-transform duration-200 ${
                          darkMode ? "rounded-xl" : "mix-blend-multiply"
                        } ${outOfStock ? "grayscale opacity-50" : ""}`}
                      />
                    ) : (
                      <Package
                        size={56}
                        className={darkMode ? "text-slate-600" : "text-slate-400"}
                      />
                    )}

                    {/* Multi-image prev/next arrows on active card */}
                    {isActiveCard && itemGallery.length > 1 ? (
                      <>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setImageIdxByProductId((prev) => ({
                              ...prev,
                              [item.id]: (curImgIdx - 1 + itemGallery.length) % itemGallery.length,
                            }));
                          }}
                          aria-label="Previous image"
                          className={`absolute left-2 top-1/2 -translate-y-1/2 grid size-7 cursor-pointer place-items-center rounded-full border shadow-2xs ${
                            darkMode
                              ? "border-white/10 bg-[#151923]/90 text-white"
                              : "border-[#E8EAED] bg-white/95 text-slate-800"
                          }`}
                        >
                          <ChevronLeft size={14} strokeWidth={2.5} />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setImageIdxByProductId((prev) => ({
                              ...prev,
                              [item.id]: (curImgIdx + 1) % itemGallery.length,
                            }));
                          }}
                          aria-label="Next image"
                          className={`absolute right-2 top-1/2 -translate-y-1/2 grid size-7 cursor-pointer place-items-center rounded-full border shadow-2xs ${
                            darkMode
                              ? "border-white/10 bg-[#151923]/90 text-white"
                              : "border-[#E8EAED] bg-white/95 text-slate-800"
                          }`}
                        >
                          <ChevronRight size={14} strokeWidth={2.5} />
                        </button>
                      </>
                    ) : null}
                  </div>

                  {/* Dot Indicators */}
                  {itemGallery.length > 1 ? (
                    <div className="mt-2 flex items-center justify-center gap-1.5">
                      {itemGallery.map((url, idx) => (
                        <button
                          key={`${item.id}-dot-${idx}-${url}`}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setImageIdxByProductId((prev) => ({ ...prev, [item.id]: idx }));
                          }}
                          aria-label={`Image ${idx + 1} of ${itemGallery.length}`}
                          className={`h-1.5 rounded-full transition-all duration-200 cursor-pointer ${
                            curImgIdx === idx
                              ? darkMode
                                ? "w-4 bg-white"
                                : "w-4 bg-slate-800"
                              : darkMode
                                ? "w-1.5 bg-white/25"
                                : "w-1.5 bg-slate-300"
                          }`}
                        />
                      ))}
                    </div>
                  ) : null}
                </div>

                {/* CARD CONTENT BODY */}
                <div className={`px-4 pt-2 space-y-3 ${resolvedCartCount > 0 && onOpenCart ? "pb-20" : "pb-4"}`}>
                  {/* HIGHLIGHT ATTRIBUTE CHIPS + GREEN "View details" PILL */}
                  <div className="flex items-stretch gap-1.5 overflow-x-auto pb-0.5 scrollbar-none">
                    {highlights.map((chip) => (
                      <div
                        key={chip.label}
                        className={`shrink-0 rounded-xl px-2.5 py-1.5 min-w-[78px] ${
                          darkMode
                            ? "bg-[#1D222E] border border-white/8"
                            : "bg-[#F5F6F8] border border-[#E8EAED]/80"
                        }`}
                      >
                        <div
                          className={`text-[9.5px] font-semibold uppercase tracking-wide ${
                            darkMode ? "text-slate-400" : "text-slate-500"
                          }`}
                        >
                          {chip.label}
                        </div>
                        <div
                          className={`mt-0.5 text-[11.5px] font-bold leading-tight truncate max-w-[104px] ${
                            darkMode ? "text-slate-100" : "text-slate-900"
                          }`}
                        >
                          {chip.value}
                        </div>
                      </div>
                    ))}

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!isActiveCard) {
                          selectCardAtIndex(cardIdx);
                        }
                        expandToFull();
                      }}
                      className={`shrink-0 inline-flex flex-col items-start justify-center rounded-xl border px-3 py-1.5 text-left transition active:scale-96 cursor-pointer ${
                        darkMode
                          ? "border-emerald-700/60 bg-emerald-950/50 text-emerald-300 hover:bg-emerald-950/80"
                          : "border-[#16803C]/25 bg-[#EBF9F1] text-[#16803C] hover:bg-[#DCF4E6]"
                      }`}
                    >
                      <span className="text-[11px] font-extrabold leading-tight inline-flex items-center gap-0.5">
                        <span>View details</span>
                        <ChevronRight size={12.5} strokeWidth={2.7} />
                      </span>
                      <span className="text-[9.5px] font-semibold opacity-80">
                        Specs &amp; reviews
                      </span>
                    </button>
                  </div>

                  {/* DELIVERY ETA + STAR RATING + REVIEW COUNT */}
                  {(cleanedEta || reviewCount > 0 || avgRating > 0) ? (
                    <div className="flex flex-wrap items-center gap-2">
                      {cleanedEta ? (
                        <span
                          className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-bold uppercase tracking-tight ${
                            darkMode
                              ? "bg-[#1D222E] text-slate-200"
                              : "bg-[#F5F6F8] text-slate-700"
                          }`}
                        >
                          <Clock size={11} className="text-[#16803C] shrink-0" />
                          <span>{cleanedEta}</span>
                        </span>
                      ) : null}

                      {reviewCount > 0 || avgRating > 0 ? (
                        <span className="inline-flex items-center gap-1 text-[11.5px] font-bold tabular-nums">
                          <span className="inline-flex items-center gap-0.5 text-amber-500">
                            <Star size={12} className="fill-amber-400 text-amber-500" />
                            <span className={darkMode ? "text-slate-100" : "text-slate-800"}>
                              {avgRating.toFixed(1)}
                            </span>
                          </span>
                          {reviewCount > 0 ? (
                            <span className={darkMode ? "text-slate-400 font-medium" : "text-slate-500 font-medium"}>
                              ({reviewCount.toLocaleString("en-IN")})
                            </span>
                          ) : null}
                        </span>
                      ) : null}
                    </div>
                  ) : null}

                  {/* BOLD TITLE + PACK/UNIT + LOW-STOCK INDICATOR */}
                  <div className="space-y-1">
                    <h2
                      className={`text-[18px] font-extrabold leading-[1.25] tracking-[-0.02em] line-clamp-2 ${
                        darkMode ? "text-white" : "text-slate-900"
                      }`}
                    >
                      {displayName}
                    </h2>

                    <div className="flex flex-wrap items-center gap-2">
                      {unitLabel ? (
                        <span
                          className={`text-[12.5px] font-semibold ${
                            darkMode ? "text-slate-400" : "text-slate-600"
                          }`}
                        >
                          {unitLabel}
                        </span>
                      ) : null}
                      {outOfStock ? (
                        <span className="inline-flex items-center gap-1 rounded-md bg-rose-50 dark:bg-rose-950/50 px-2 py-0.5 text-[11px] font-bold text-rose-600 dark:text-rose-300">
                          Out of stock
                        </span>
                      ) : isLowStock && rawStockCount !== null ? (
                        <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 dark:bg-amber-950/50 px-2 py-0.5 text-[11px] font-bold text-amber-700 dark:text-amber-300 tabular-nums">
                          <span className="size-1.5 rounded-full bg-amber-500" />
                          <span>{Math.floor(rawStockCount)} left</span>
                        </span>
                      ) : null}
                    </div>
                  </div>

                  {/* INLINE PACK / VARIANT SELECTOR (WHEN REAL VARIANTS EXIST) */}
                  {variantSiblings.length > 1 ? (
                    <div className="flex gap-1.5 overflow-x-auto pb-0.5 scrollbar-none">
                      {variantSiblings.map((variant) => {
                        const selected = variant.id === item.id;
                        const label =
                          variant.variant_label?.trim() ||
                          variant.unit_short?.trim() ||
                          variant.name;
                        return (
                          <button
                            key={variant.id}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setVariantOverridesBySlot((prev) => ({
                                ...prev,
                                [cardIdx]: variant,
                              }));
                              if (isActiveCard) setActiveProduct(variant);
                            }}
                            className={`shrink-0 rounded-xl border px-2.5 py-1.5 text-left transition active:scale-95 cursor-pointer ${
                              selected
                                ? darkMode
                                  ? "border-emerald-500 bg-emerald-950/40 text-white"
                                  : "border-[#16803C] bg-[#EBF9F1] text-slate-900"
                                : darkMode
                                  ? "border-white/10 bg-[#1D222E] text-slate-300"
                                  : "border-[#E8EAED] bg-[#F5F6F8] text-slate-700"
                            }`}
                          >
                            <div className="text-[11px] font-bold leading-tight">{label}</div>
                            <div className="mt-0.5 text-[11px] font-extrabold tabular-nums">
                              {formatPrice(variant.selling_price_paise ?? 0)}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  ) : null}

                  {/* BOLD PRICE + STRIKETHROUGH MRP + % OFF ON MRP */}
                  <div className="flex flex-wrap items-baseline gap-2 pt-0.5">
                    <span
                      className={`text-[21px] font-extrabold leading-none tabular-nums ${
                        darkMode ? "text-white" : "text-slate-900"
                      }`}
                    >
                      {formatPrice(unitPrice)}
                    </span>
                    {showMrpStrike && hasDiscount ? (
                      <span
                        className={`text-[12.5px] font-medium tabular-nums ${
                          darkMode ? "text-slate-400" : "text-slate-500"
                        }`}
                      >
                        MRP <span className="line-through">{formatPrice(mrpPrice)}</span>
                      </span>
                    ) : null}
                    {!outOfStock && showDiscountBadge && hasDiscount && discountPct >= 1 ? (
                      <span
                        className={`rounded-md px-1.5 py-0.5 text-[10.5px] font-extrabold tabular-nums ${
                          darkMode
                            ? "bg-blue-950/60 text-blue-300 border border-blue-800/50"
                            : "bg-blue-50 text-blue-700 border border-blue-200/80"
                        }`}
                      >
                        {discountPct}% OFF on MRP
                      </span>
                    ) : null}
                  </div>

                  {/* APPLICABLE STORE OFFERS / COUPONS STRIP */}
                  {applicableOffers.length > 0 ? (
                    <div
                      className={`rounded-2xl border p-2.5 space-y-1.5 ${
                        darkMode
                          ? "border-white/10 bg-[#1A1F2B]"
                          : "border-[#E8EAED] bg-[#F5F6F8]"
                      }`}
                    >
                      <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wide text-[#16803C] dark:text-emerald-400">
                        <BadgePercent size={13.5} className="shrink-0" />
                        <span>Applicable Store Offers</span>
                      </div>
                      <div className="space-y-1.5">
                        {applicableOffers.map((offer) => (
                          <div
                            key={offer.id}
                            className={`flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-[11.5px] ${
                              darkMode ? "bg-[#151923]" : "bg-white"
                            }`}
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              <Tag size={11.5} className="shrink-0 text-[#16803C]" />
                              <span className="truncate font-semibold">{offer.title}</span>
                            </div>
                            {offer.code ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleCopyCoupon(offer.code!);
                                }}
                                className={`shrink-0 rounded-md border px-2 py-0.5 font-mono text-[10px] font-extrabold cursor-pointer ${
                                  copiedCouponCode === offer.code
                                    ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                                    : darkMode
                                      ? "border-white/15 bg-[#1D222E] text-emerald-300"
                                      : "border-[#16803C]/30 bg-[#EBF9F1] text-[#16803C]"
                                }`}
                              >
                                {copiedCouponCode === offer.code ? "COPIED" : offer.code}
                              </button>
                            ) : (
                              <span className="shrink-0 rounded-md bg-emerald-50 dark:bg-emerald-950/60 px-1.5 py-0.5 text-[9.5px] font-extrabold text-[#16803C] dark:text-emerald-300">
                                {offer.badge}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {/* BRAND ROW */}
                  {brandName ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (onSelectBrand) {
                          popModalHistoryEntry("replace");
                          onClose();
                          onSelectBrand(brandName);
                        } else {
                          expandToFull();
                        }
                      }}
                      className={`flex w-full items-center justify-between rounded-2xl border px-3 py-2 text-left transition cursor-pointer ${
                        darkMode
                          ? "border-white/10 bg-[#1A1F2B] hover:bg-[#202636]"
                          : "border-[#E8EAED] bg-[#F5F6F8] hover:bg-slate-100"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-[12px] font-bold truncate">{brandName}</div>
                        <div
                          className={`text-[10.5px] font-medium ${
                            darkMode ? "text-slate-400" : "text-slate-500"
                          }`}
                        >
                          Explore all products
                        </div>
                      </div>
                      <ChevronRight
                        size={16}
                        className={darkMode ? "text-slate-400" : "text-slate-500"}
                      />
                    </button>
                  ) : null}
                </div>
              </div>

              {/* FLOATING EMERALD GREEN "View cart" PILL HOVERING ABOVE BOTTOM BAR */}
              {isActiveCard && resolvedCartCount > 0 && onOpenCart ? (
                <div className="pointer-events-none absolute inset-x-0 bottom-[74px] z-30 flex justify-center px-4">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      popModalHistoryEntry("replace");
                      onClose();
                      onOpenCart();
                    }}
                    className="pointer-events-auto inline-flex items-center gap-2.5 rounded-full bg-[#16803C] py-1.5 pl-2 pr-2.5 text-white shadow-[0_10px_24px_-6px_rgba(22,128,60,0.6)] transition hover:bg-[#136F34] active:scale-96 cursor-pointer"
                  >
                    {cartThumbUrls.length > 0 ? (
                      <div className="flex items-center -space-x-2">
                        {cartThumbUrls.map((thumb, idx) => (
                          <span
                            key={`cart-thumb-${idx}`}
                            className="grid size-7 overflow-hidden rounded-full border-2 border-[#16803C] bg-white"
                          >
                            <img
                              src={thumb}
                              alt=""
                              className="h-full w-full object-contain p-0.5"
                            />
                          </span>
                        ))}
                      </div>
                    ) : null}
                    <div className="text-left leading-tight pr-0.5">
                      <div className="text-[12.5px] font-extrabold">View cart</div>
                      <div className="text-[10.5px] font-semibold text-white/90 tabular-nums">
                        {resolvedCartCount} {resolvedCartCount === 1 ? "item" : "items"}
                      </div>
                    </div>
                    <span className="grid size-7 place-items-center rounded-full bg-white/18">
                      <ArrowRight size={14} strokeWidth={2.6} />
                    </span>
                  </button>
                </div>
              ) : null}

              {/* STICKY BOTTOM PURCHASE BAR */}
              <div
                className={`relative z-20 flex shrink-0 items-center justify-between gap-3 border-t px-4 py-3 ${
                  darkMode
                    ? "border-white/10 bg-[#151923]"
                    : "border-[#E8EAED] bg-white"
                }`}
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-baseline gap-1.5 flex-wrap">
                    {unitLabel ? (
                      <span
                        className={`text-[11.5px] font-semibold truncate max-w-[96px] ${
                          darkMode ? "text-slate-400" : "text-slate-500"
                        }`}
                      >
                        {unitLabel} ·
                      </span>
                    ) : null}
                    <span
                      className={`text-[17px] font-extrabold leading-none tabular-nums ${
                        darkMode ? "text-white" : "text-slate-900"
                      }`}
                    >
                      {formatPrice(unitPrice)}
                    </span>
                    {showMrpStrike && hasDiscount ? (
                      <span className="text-[11.5px] font-medium text-slate-400 line-through tabular-nums">
                        {formatPrice(mrpPrice)}
                      </span>
                    ) : null}
                  </div>
                  <div
                    className={`text-[10px] font-medium ${
                      atStockCap && qtyInCart > 0
                        ? maxStockToast
                          ? "text-amber-600 dark:text-amber-400 font-bold"
                          : "text-amber-700 dark:text-amber-400"
                        : darkMode
                          ? "text-slate-400"
                          : "text-slate-500"
                    }`}
                  >
                    {atStockCap && qtyInCart > 0
                      ? `Max stock (${maxStockCap}) in cart`
                      : "Inclusive of all taxes"}
                  </div>
                </div>

                <div className="shrink-0">
                  {outOfStock ? (
                    <button
                      type="button"
                      disabled
                      className={`inline-flex h-10 min-w-[116px] items-center justify-center rounded-xl border px-3.5 text-[12px] font-bold cursor-not-allowed ${
                        darkMode
                          ? "border-white/10 bg-[#1D222E] text-slate-400"
                          : "border-[#E8EAED] bg-[#F5F6F8] text-slate-500"
                      }`}
                    >
                      {tStorefront(selectedLanguage, "outOfStock") || "Out of Stock"}
                    </button>
                  ) : qtyInCart > 0 ? (
                    <div
                      key={`stepper-${item.id}-${cartPulseSeq}`}
                      style={{ backgroundColor: buttonColor }}
                      className={`${
                        cartPulseSeq > 0 ? "sf-qty-pulse" : ""
                      } inline-flex h-10 min-w-[116px] items-center justify-between rounded-xl px-1.5 text-white shadow-xs`}
                    >
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          triggerCartPulse();
                          setMaxStockToast(false);
                          onUpdateCartQty(item.id, -1);
                        }}
                        aria-label="Decrease quantity"
                        className="grid size-8 cursor-pointer place-items-center rounded-lg transition hover:bg-white/15 active:scale-90"
                      >
                        <Minus size={14.5} strokeWidth={2.8} />
                      </button>
                      <span className="min-w-[26px] text-center text-[14.5px] font-extrabold tabular-nums">
                        {qtyInCart}
                      </span>
                      <button
                        type="button"
                        disabled={atStockCap}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (atStockCap) {
                            triggerMaxStockHint();
                            return;
                          }
                          triggerCartPulse();
                          onUpdateCartQty(item.id, 1);
                        }}
                        aria-label={atStockCap ? "Maximum stock reached" : "Increase quantity"}
                        className="grid size-8 cursor-pointer place-items-center rounded-lg transition hover:bg-white/15 active:scale-90 disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <Plus size={14.5} strokeWidth={2.8} />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (hasFashionSizes && onSelectFashionSize) {
                          popModalHistoryEntry("replace");
                          onClose();
                          onSelectFashionSize(item);
                          return;
                        }
                        triggerCartPulse();
                        onAddQty(item, 1);
                      }}
                      style={{ backgroundColor: buttonColor }}
                      className="inline-flex h-10 min-w-[116px] cursor-pointer items-center justify-center rounded-xl px-5 text-[13.5px] font-extrabold uppercase tracking-wide text-white shadow-xs transition hover:opacity-95 active:scale-[0.96]"
                    >
                      <span>{tStorefront(selectedLanguage, "add") || "ADD"}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* FULLSCREEN PINCH / ZOOM IMAGE LIGHTBOX */}
      {lightboxOpen && activeCurrentImgUrl && !isActiveImgBroken ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${localizeProductName(activeProduct, selectedLanguage)} image viewer`}
          onClick={(e) => {
            if (e.target === e.currentTarget) closeLightbox();
          }}
          className="fixed inset-0 z-[95] flex flex-col bg-black/95 text-white select-none"
        >
          <div className="flex shrink-0 items-center justify-between px-4 pb-3 pt-[max(0.875rem,env(safe-area-inset-top))]">
            <span className="text-[12.5px] font-semibold text-white/80 tabular-nums">
              {activeGallery.length > 1
                ? `${activeSafeImageIdx + 1} / ${activeGallery.length}`
                : localizeProductName(activeProduct, selectedLanguage)}
            </span>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  if (lightboxZoom > 1.05) {
                    setLightboxZoom(1);
                    setLightboxPan({ x: 0, y: 0 });
                  } else {
                    setLightboxZoom(2.25);
                    setLightboxPan({ x: 0, y: 0 });
                  }
                }}
                aria-label={lightboxZoom > 1.05 ? "Zoom out" : "Zoom in"}
                className="grid size-9 cursor-pointer place-items-center rounded-full border border-white/15 bg-white/10 text-white"
              >
                {lightboxZoom > 1.05 ? <ZoomOut size={17} /> : <ZoomIn size={17} />}
              </button>

              <button
                type="button"
                onClick={closeLightbox}
                aria-label="Close fullscreen image"
                className="grid size-9 cursor-pointer place-items-center rounded-full border border-white/15 bg-white/10 text-white"
              >
                <X size={18} />
              </button>
            </div>
          </div>

          <div
            onTouchStart={handleLightboxTouchStart}
            onTouchMove={handleLightboxTouchMove}
            onTouchEnd={handleLightboxTouchEnd}
            className="relative flex flex-1 items-center justify-center overflow-hidden px-4 touch-none"
          >
            <img
              src={activeCurrentImgUrl}
              alt={localizeProductName(activeProduct, selectedLanguage)}
              draggable={false}
              style={{
                transform: `translate3d(${lightboxPan.x}px, ${lightboxPan.y}px, 0) scale(${lightboxZoom})`,
              }}
              className="max-h-[78dvh] max-w-full rounded-xl object-contain transition-transform duration-100 ease-out"
            />
          </div>

          <div className="shrink-0 flex flex-col items-center gap-2 px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))]">
            {activeGallery.length > 1 ? (
              <div className="flex items-center justify-center gap-1.5">
                {activeGallery.map((url, idx) => (
                  <button
                    key={`lb-${idx}-${url}`}
                    type="button"
                    onClick={() => {
                      setLightboxZoom(1);
                      setLightboxPan({ x: 0, y: 0 });
                      setImageIdxByProductId((prev) => ({ ...prev, [activeProduct.id]: idx }));
                    }}
                    aria-label={`View image ${idx + 1}`}
                    className={`h-1.5 rounded-full transition-all duration-200 cursor-pointer ${
                      activeSafeImageIdx === idx ? "w-6 bg-white" : "w-1.5 bg-white/35"
                    }`}
                  />
                ))}
              </div>
            ) : null}
            <span className="text-[11px] text-white/55">Pinch or double-tap to zoom</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
