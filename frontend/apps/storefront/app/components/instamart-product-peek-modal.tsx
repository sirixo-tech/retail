"use client";

import {
  Ban,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Heart,
  Layers,
  Maximize2,
  Minus,
  Package,
  Plus,
  Repeat,
  RotateCcw,
  Ruler,
  Share2,
  Shirt,
  Star,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type TouchEvent,
  type WheelEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

const WHEEL_SLOT_PX = 74;
import {
  extractProductMasterSpecs,
  readActiveStoreSlug,
  type StorefrontAddress,
} from "../lib/storefront-client";
import { localizeProductName, tStorefront } from "../lib/storefront-i18n";
import { ProductReviewsSection } from "./product-reviews-section";
import type { ProductDetailItem } from "./storefront-product-detail-view";
import { SubscriptionDrawerModal } from "./subscription-drawer-modal";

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

function getTouchDistance(t1: { clientX: number; clientY: number }, t2: { clientX: number; clientY: number }): number {
  const dx = t1.clientX - t2.clientX;
  const dy = t1.clientY - t2.clientY;
  return Math.hypot(dx, dy);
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
  onlineSettings,
  deliveryEtaLabel,
  cart,
  wishlistIds = [],
  showWishlist = true,
  showMrpStrike = true,
  showDiscountBadge = true,
  lowStockThreshold = 5,
  selectedLanguage = "en",
  tryonEnabled = false,
  formatPrice,
  resolveImage,
  onClose,
  onPromoteToDesktop,
  onUpdateCartQty,
  onAddQty,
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
  const [expanded, setExpanded] = useState(false);
  const [closing, setClosing] = useState(false);
  const [activeImageIdx, setActiveImageIdx] = useState(0);
  const [swapOffsetPx, setSwapOffsetPx] = useState(0);
  const [swapSeq, setSwapSeq] = useState(0);
  const [descExpanded, setDescExpanded] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);
  const [brokenImgKeys, setBrokenImgKeys] = useState<Record<string, boolean>>({});
  const [loadedImgKeys, setLoadedImgKeys] = useState<Record<string, boolean>>({});
  const [pullVisualY, setPullVisualY] = useState(0);
  const [stageDragX, setStageDragX] = useState(0);
  const [cartPulseSeq, setCartPulseSeq] = useState(0);
  const [maxStockToast, setMaxStockToast] = useState(false);
  const [subscribeDrawerOpen, setSubscribeDrawerOpen] = useState(false);
  const [liveRatingByItemId, setLiveRatingByItemId] = useState<
    Record<string, { avg: number; count: number }>
  >({});
  const resolvedSlug = useMemo(
    () => storeSlug?.trim() || readActiveStoreSlug("").trim(),
    [storeSlug],
  );

  // Fullscreen image lightbox state (pinch-to-zoom + double-tap + pan + swipe)
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [lightboxZoom, setLightboxZoom] = useState(1);
  const [lightboxPan, setLightboxPan] = useState({ x: 0, y: 0 });

  // Continuous curved-arc wheel index (e.g. 2.0 when item 2 is dead-center)
  const [wheelPos, setWheelPos] = useState(0);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const railRef = useRef<HTMLDivElement | null>(null);
  const stageImgRef = useRef<HTMLImageElement | null>(null);
  const wheelAccumRef = useRef(0);
  const wheelResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const maxStockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const justSwipedStageRef = useRef(false);
  const prevBodyScrollTopRef = useRef(0);
  const lastExpandAtRef = useRef(0);

  // Curved arc wheel synchronization refs (zero feedback loops between tap/swipe/scroll)
  const programmaticWheelTargetRef = useRef<number | null>(null);
  const programmaticWheelTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wheelRafRef = useRef<number | null>(null);
  const wheelDragRef = useRef<{
    active: boolean;
    startX: number;
    startScrollLeft: number;
    dragged: boolean;
  }>({ active: false, startX: 0, startScrollLeft: 0, dragged: false });

  // Live refs for event listeners (popstate & viewport resize)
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

  // Touch intent refs
  const bodyTouchRef = useRef<{
    x: number;
    y: number;
    startedAtTop: boolean;
    startedAtBottom: boolean;
    fromHandle: boolean;
    insideHorizontalScroller: boolean;
    locked: "horizontal" | "vertical" | null;
  } | null>(null);

  const stageTouchRef = useRef<{
    x: number;
    y: number;
    locked: "horizontal" | "vertical" | null;
  } | null>(null);

  const lightboxPinchRef = useRef<{ dist: number; zoom: number } | null>(null);
  const lightboxPanRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const lightboxSwipeRef = useRef<{ x: number; y: number } | null>(null);
  const lightboxLastTapRef = useRef(0);

  // Sync if caller launches modal with a different initial product
  useEffect(() => {
    setActiveProduct(product);
    setActiveImageIdx(0);
    setExpanded(false);
    setClosing(false);
    setDescExpanded(false);
    setPullVisualY(0);
    setStageDragX(0);
    setLightboxOpen(false);
    setLightboxZoom(1);
    setLightboxPan({ x: 0, y: 0 });
    prevBodyScrollTopRef.current = 0;
  }, [product]);

  // Lock background page scroll while modal is open
  useEffect(() => {
    if (typeof document === "undefined") return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  // Safely pop the pushed modal history entry ONLY on explicit user close (never in StrictMode cleanup!)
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
      // ignore history errors
    }
  }, []);

  // StrictMode-safe browser Back-button integration (preserves Next.js App Router state)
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
        window.history.pushState(
          { ...currentState, __selfxMobilePdpToken: token },
          "",
        );
        historyPushedRef.current = true;
      } catch {
        token = null;
        historyPushedRef.current = false;
      }
    } else {
      // React 19 StrictMode remount reuses the exact same history entry without double-pushing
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
      // Never call window.history.back() inside cleanup — StrictMode unmount would queue
      // an async popstate that instantly closes the remounted modal.
      window.removeEventListener("popstate", onPopState);
    };
  }, []);

  // STRICT MOBILE-ONLY GUARD: promote cleanly to full desktop PDP if viewport widens >= 1024px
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

    // Immediate guard in case mounted on desktop width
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

  // Deduplicated circular carousel window (up to 16 sibling products centered around clicked product)
  const carouselItems = useMemo(() => {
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
    }

    const MAX_ITEMS = 16;
    if (dedup.length <= MAX_ITEMS) return dedup;

    let start = Math.max(0, anchorIdx - Math.floor(MAX_ITEMS / 2));
    if (start + MAX_ITEMS > dedup.length) {
      start = Math.max(0, dedup.length - MAX_ITEMS);
    }
    return dedup.slice(start, start + MAX_ITEMS);
  }, [siblingProducts, allProducts, product]);

  const activeCarouselIndex = useMemo(
    () => carouselItems.findIndex((p) => matchesProductGroup(p, activeProduct)),
    [carouselItems, activeProduct],
  );
  const activeCarouselIndexRef = useRef(activeCarouselIndex);
  activeCarouselIndexRef.current = activeCarouselIndex;

  const scrollWheelToIndex = useCallback((idx: number, smooth: boolean) => {
    const rail = railRef.current;
    if (!rail || idx < 0) return;
    const targetLeft = idx * WHEEL_SLOT_PX;
    if (programmaticWheelTimerRef.current) {
      clearTimeout(programmaticWheelTimerRef.current);
      programmaticWheelTimerRef.current = null;
    }
    if (smooth) {
      programmaticWheelTargetRef.current = idx;
      rail.scrollTo({ left: targetLeft, behavior: "smooth" });
      programmaticWheelTimerRef.current = setTimeout(() => {
        programmaticWheelTargetRef.current = null;
      }, 480);
    } else {
      programmaticWheelTargetRef.current = null;
      rail.scrollLeft = targetLeft;
      setWheelPos(idx);
    }
  }, []);

  const requestClose = useCallback(() => {
    if (closing) return;
    setLightboxOpen(false);
    setClosing(true);
    window.setTimeout(() => {
      popModalHistoryEntry("back");
      onClose();
    }, 180);
  }, [closing, onClose, popModalHistoryEntry]);

  const selectSibling = useCallback(
    (
      nextItem: ProductDetailItem,
      directionHint?: -1 | 0 | 1,
      opts?: { fromWheel?: boolean },
    ) => {
      if (nextItem.id === activeProductRef.current.id) return;
      const nextIdx = carouselItems.findIndex((p) => matchesProductGroup(p, nextItem));
      const curIdx = activeCarouselIndexRef.current;
      const dir =
        directionHint !== undefined
          ? directionHint
          : curIdx !== -1 && nextIdx !== -1
            ? nextIdx > curIdx
              ? 1
              : -1
            : 0;
      setSwapOffsetPx(dir * 18);
      setSwapSeq((s) => s + 1);
      setActiveProduct(nextItem);
      setActiveImageIdx(0);
      setDescExpanded(false);
      setStageDragX(0);
      setMaxStockToast(false);
      wheelAccumRef.current = 0;
      prevBodyScrollTopRef.current = 0;
      if (scrollRef.current) {
        scrollRef.current.scrollTo({ top: 0, behavior: "auto" });
      }
      if (!opts?.fromWheel && nextIdx >= 0) {
        scrollWheelToIndex(nextIdx, true);
      }
    },
    [carouselItems, scrollWheelToIndex],
  );

  const selectVariant = useCallback(
    (variant: ProductDetailItem) => {
      if (variant.id === activeProduct.id) return;
      setSwapOffsetPx(0);
      setSwapSeq((s) => s + 1);
      setActiveProduct(variant);
      setActiveImageIdx(0);
      setDescExpanded(false);
      setStageDragX(0);
      setMaxStockToast(false);
    },
    [activeProduct.id],
  );

  // Align curved wheel synchronously before paint when entering peek mode (zero frame-1 jump)
  useLayoutEffect(() => {
    if (expanded) return;
    const targetIdx = activeCarouselIndexRef.current >= 0 ? activeCarouselIndexRef.current : 0;
    scrollWheelToIndex(targetIdx, false);
  }, [expanded, product, carouselItems.length, scrollWheelToIndex]);

  // Curved arc wheel scroll listener: live 60-FPS arc curve + auto-select fixed center item!
  const handleWheelRailScroll = useCallback(() => {
    const rail = railRef.current;
    if (!rail || carouselItems.length <= 1) return;
    const rawPos = rail.scrollLeft / WHEEL_SLOT_PX;
    const clampedPos = Math.max(0, Math.min(carouselItems.length - 1, rawPos));

    if (wheelRafRef.current !== null) {
      window.cancelAnimationFrame(wheelRafRef.current);
    }
    wheelRafRef.current = window.requestAnimationFrame(() => {
      setWheelPos(clampedPos);
      wheelRafRef.current = null;
    });

    const centeredIdx = Math.max(0, Math.min(carouselItems.length - 1, Math.round(clampedPos)));
    if (programmaticWheelTargetRef.current !== null) {
      if (Math.abs(clampedPos - programmaticWheelTargetRef.current) <= 0.12) {
        programmaticWheelTargetRef.current = null;
        if (programmaticWheelTimerRef.current) {
          clearTimeout(programmaticWheelTimerRef.current);
          programmaticWheelTimerRef.current = null;
        }
      }
      return;
    }

    if (centeredIdx !== activeCarouselIndexRef.current && carouselItems[centeredIdx]) {
      const dir: -1 | 1 = centeredIdx > activeCarouselIndexRef.current ? 1 : -1;
      selectSibling(carouselItems[centeredIdx], dir, { fromWheel: true });
    }
  }, [carouselItems, selectSibling]);

  // Desktop / Chrome DevTools mouse drag & vertical-wheel spin on curved arc wheel
  const handleWheelMouseDown = (e: ReactMouseEvent<HTMLDivElement>) => {
    const rail = railRef.current;
    if (!rail) return;
    programmaticWheelTargetRef.current = null;
    wheelDragRef.current = {
      active: true,
      startX: e.clientX,
      startScrollLeft: rail.scrollLeft,
      dragged: false,
    };

    const onMove = (ev: MouseEvent) => {
      if (!wheelDragRef.current.active || !railRef.current) return;
      const dx = ev.clientX - wheelDragRef.current.startX;
      if (Math.abs(dx) > 5) wheelDragRef.current.dragged = true;
      railRef.current.scrollLeft = wheelDragRef.current.startScrollLeft - dx;
    };

    const onUp = () => {
      wheelDragRef.current.active = false;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      if (railRef.current) {
        const snapIdx = Math.max(
          0,
          Math.min(
            carouselItems.length - 1,
            Math.round(railRef.current.scrollLeft / WHEEL_SLOT_PX),
          ),
        );
        railRef.current.scrollTo({ left: snapIdx * WHEEL_SLOT_PX, behavior: "smooth" });
      }
      window.setTimeout(() => {
        wheelDragRef.current.dragged = false;
      }, 60);
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const handleWheelRailWheel = (e: WheelEvent<HTMLDivElement>) => {
    const rail = railRef.current;
    if (!rail) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && e.deltaY !== 0) {
      programmaticWheelTargetRef.current = null;
      rail.scrollLeft += e.deltaY;
    }
  };

  // Colors: SelfX brand orange — NEVER Swiggy blue
  const primary = brandPrimaryColor?.trim() || "#f26b21";
  const buttonPrimary = ctaColor?.trim() || primary;

  const details = useMemo(() => parseDetailsSafe(activeProduct.details), [activeProduct.details]);
  const gallery = useMemo(
    () => extractGallery(activeProduct, details, resolveImage),
    [activeProduct, details, resolveImage],
  );
  const safeImageIdx =
    gallery.length > 0 ? Math.min(Math.max(0, activeImageIdx), gallery.length - 1) : 0;
  const currentImgUrl = gallery[safeImageIdx] || null;
  const currentImgKey = currentImgUrl ? `${activeProduct.id}::${safeImageIdx}::${currentImgUrl}` : "";
  const isCurrentImgBroken = Boolean(currentImgKey && brokenImgKeys[currentImgKey]);
  const isCurrentImgLoaded = Boolean(currentImgKey && loadedImgKeys[currentImgKey]);

  // Immediately mark cached images as loaded without skeleton flicker
  useEffect(() => {
    if (!currentImgKey) return;
    const img = stageImgRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      setLoadedImgKeys((prev) => (prev[currentImgKey] ? prev : { ...prev, [currentImgKey]: true }));
    }
  }, [currentImgKey]);

  // Keyboard navigation: Escape closes lightbox first, then modal; Left/Right switches images (in lightbox) or sibling products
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
        } else {
          requestClose();
        }
        return;
      }
      if (lightboxOpen && gallery.length > 1) {
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          setLightboxZoom(1);
          setLightboxPan({ x: 0, y: 0 });
          setActiveImageIdx((prev) => (prev - 1 + gallery.length) % gallery.length);
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          setLightboxZoom(1);
          setLightboxPan({ x: 0, y: 0 });
          setActiveImageIdx((prev) => (prev + 1) % gallery.length);
        }
        return;
      }
      if (!expanded && carouselItems.length > 1) {
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          const cur = activeCarouselIndex >= 0 ? activeCarouselIndex : 0;
          const prevIdx = (cur - 1 + carouselItems.length) % carouselItems.length;
          selectSibling(carouselItems[prevIdx], -1);
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          const cur = activeCarouselIndex >= 0 ? activeCarouselIndex : 0;
          const nextIdx = (cur + 1) % carouselItems.length;
          selectSibling(carouselItems[nextIdx], 1);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxOpen, gallery.length, expanded, carouselItems, activeCarouselIndex, selectSibling, requestClose]);

  useEffect(() => {
    return () => {
      if (wheelResetTimerRef.current) clearTimeout(wheelResetTimerRef.current);
      if (maxStockTimerRef.current) clearTimeout(maxStockTimerRef.current);
      if (programmaticWheelTimerRef.current) clearTimeout(programmaticWheelTimerRef.current);
      if (wheelRafRef.current !== null) window.cancelAnimationFrame(wheelRafRef.current);
    };
  }, []);

  const displayName = localizeProductName(activeProduct, selectedLanguage);
  const brandName = (activeProduct.brand || activeProduct.brand_name || "").trim();
  const categoryName = (activeProduct.category || activeProduct.category_name || "").trim();
  const unitLabel = (activeProduct.variant_label || activeProduct.unit_short || "").trim();
  const soldByWeight =
    String(activeProduct.sold_by || details.sold_by || "").toLowerCase() === "weight" ||
    ["weighted", "loose", "weight"].includes(
      String(details.product_type || details.type || "").toLowerCase(),
    );

  const unitPrice = activeProduct.selling_price_paise ?? 0;
  const mrpPrice = activeProduct.mrp_paise ?? 0;
  const hasDiscount = mrpPrice > unitPrice && unitPrice > 0;
  const discountPct = hasDiscount ? Math.round(((mrpPrice - unitPrice) / mrpPrice) * 100) : 0;

  const trackStock = activeProduct.track_stock !== false;
  const rawStockCount =
    typeof activeProduct.available_qty === "number" && Number.isFinite(activeProduct.available_qty)
      ? activeProduct.available_qty
      : typeof activeProduct.on_hand === "number" && Number.isFinite(activeProduct.on_hand)
        ? activeProduct.on_hand
        : null;
  const outOfStock =
    activeProduct.is_available === false ||
    activeProduct.in_stock === false ||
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
  const qtyInCart = cart?.[activeProduct.id] ?? 0;
  const maxStockCap =
    trackStock && rawStockCount !== null && rawStockCount > 0 ? Math.floor(rawStockCount) : null;
  const atStockCap = maxStockCap !== null && qtyInCart >= maxStockCap;

  // Return Policy (strictly from real store/product data)
  const returnPolicy = onlineSettings?.returns;
  const returnsEnabled = returnPolicy?.enabled === true;
  const itemReturnable = activeProduct.is_returnable !== false;
  const rawReturnDays = Number(
    activeProduct.return_window_days ??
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

  // STRICT description rule: only real backend/merchant description; hidden if empty
  const descriptionText = useMemo(() => {
    const langDesc =
      selectedLanguage && selectedLanguage !== "en"
        ? activeProduct.translations?.[selectedLanguage]?.description
        : undefined;
    const raw =
      (typeof langDesc === "string" && langDesc.trim()) ||
      (typeof activeProduct.description === "string" && activeProduct.description.trim()) ||
      (typeof details.description === "string" && details.description.trim()) ||
      (typeof details.note === "string" && details.note.trim()) ||
      "";
    return raw.trim();
  }, [
    activeProduct.description,
    activeProduct.translations,
    details.description,
    details.note,
    selectedLanguage,
  ]);
  const descriptionIsLong = descriptionText.length > 150 || descriptionText.includes("\n");

  // Selectable Variant siblings sharing variant_group_id
  const variantSiblings = useMemo(() => {
    const groupId = activeProduct.variant_group_id?.trim();
    const candidates: ProductDetailItem[] = [];
    if (groupId && allProducts.length > 0) {
      candidates.push(...allProducts.filter((p) => p.variant_group_id?.trim() === groupId));
    }
    if (candidates.length <= 1 && Array.isArray(activeProduct.allVariants) && activeProduct.allVariants.length > 1) {
      candidates.push(...activeProduct.allVariants);
    }
    if (candidates.length <= 1 && Array.isArray(activeProduct.variants) && activeProduct.variants.length > 1) {
      candidates.push(...activeProduct.variants);
    }
    const dedup = new Map<string, ProductDetailItem>();
    for (const v of candidates) {
      if (v && v.id && !dedup.has(v.id)) dedup.set(v.id, v);
    }
    if (dedup.size > 0 && !dedup.has(activeProduct.id)) {
      dedup.set(activeProduct.id, activeProduct);
    }
    return dedup.size > 1 ? Array.from(dedup.values()) : [];
  }, [activeProduct, allProducts]);

  // Combo / Bundle components (only when real)
  const comboItems = useMemo(() => {
    const rawList = Array.isArray(activeProduct.combo_components)
      ? activeProduct.combo_components
      : Array.isArray(details.combo_components)
        ? details.combo_components
        : [];
    if (!rawList.length) return [];

    const byId = new Map(allProducts.map((p) => [p.id, p]));
    const bySku = new Map(
      allProducts.filter((p) => p.sku).map((p) => [String(p.sku).toLowerCase(), p]),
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
  }, [activeProduct.combo_components, details.combo_components, allProducts]);

  // Fashion & Apparel specs (only when fashion product)
  const isFashion = Boolean(
    activeProduct.fashion_enabled || details.fashion_enabled || details.is_fashion_item,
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

  const sizeGuideNote =
    isFashion && typeof details.size_guide_note === "string" ? details.size_guide_note.trim() : "";

  // Highlights & Specifications 2-column grid (STRICTLY real non-empty fields — NEVER invented!)
  const highlightSpecs = useMemo(() => {
    const rows: Array<{ label: string; value: string }> = [];
    const seen = new Set<string>();
    const add = (label: string, raw: unknown) => {
      if (raw === null || raw === undefined) return;
      let val = "";
      if (typeof raw === "string") {
        val = raw.trim();
      } else if (typeof raw === "number" && Number.isFinite(raw)) {
        val = String(raw);
      }
      if (!val || seen.has(label.toLowerCase())) return;
      seen.add(label.toLowerCase());
      rows.push({ label, value: val });
    };

    // Real Product Master Specifications (pack_size, pack_config_units, packaging_type,
    // product_form, selling_format, shelf_life, storage_type, fssai_license_no, manufacturer)
    for (const masterSpec of extractProductMasterSpecs(activeProduct, details)) {
      add(masterSpec.label, masterSpec.value);
    }

    // Fallback pack size from unitLabel when pack_size was not explicitly set
    if (!seen.has("pack size") && unitLabel) {
      add("Pack Size", unitLabel);
    }
    add("Brand", brandName);

    if (categoryName) {
      const subCat = (activeProduct.sub_category || "").trim();
      add(
        "Category",
        subCat && subCat.toLowerCase() !== categoryName.toLowerCase()
          ? `${categoryName} · ${subCat}`
          : categoryName,
      );
    }

    const explicitDietary =
      details.dietary_type ??
      details.diet_type ??
      details.food_type ??
      (details.is_veg === true || details.veg === true
        ? "Vegetarian"
        : details.is_veg === false || details.veg === false
          ? "Non-Vegetarian"
          : null);
    add("Dietary Type", explicitDietary);

    const nutritionObj =
      details.nutrition && typeof details.nutrition === "object" && !Array.isArray(details.nutrition)
        ? (details.nutrition as Record<string, unknown>)
        : details.nutritional_info &&
            typeof details.nutritional_info === "object" &&
            !Array.isArray(details.nutritional_info)
          ? (details.nutritional_info as Record<string, unknown>)
          : null;

    add("Calories", details.calories ?? details.energy ?? nutritionObj?.calories ?? nutritionObj?.energy);
    add("Protein", details.protein ?? nutritionObj?.protein);
    add("Carbs", details.carbs ?? details.carbohydrates ?? nutritionObj?.carbs ?? nutritionObj?.carbohydrates);
    add("Total Fat", details.fat ?? details.total_fat ?? nutritionObj?.fat ?? nutritionObj?.total_fat);
    add("Sugar", details.sugar ?? nutritionObj?.sugar);

    if (typeof details.nutritional_info === "string") add("Nutrition", details.nutritional_info);
    else if (typeof details.nutrition_info === "string") add("Nutrition", details.nutrition_info);
    else if (typeof details.nutrition === "string") add("Nutrition", details.nutrition);

    add("Origin", details.country_of_origin ?? details.origin ?? details.made_in);

    if (returnsEnabled) {
      add("Return Policy", itemReturnable ? `${itemReturnWindowDays}-day easy returns` : "Non-Returnable");
    } else if (activeProduct.is_returnable === false) {
      add("Return Policy", "Non-Returnable");
    }

    add("SKU", activeProduct.sku);

    return rows;
  }, [
    activeProduct,
    unitLabel,
    brandName,
    categoryName,
    details,
    returnsEnabled,
    itemReturnable,
    itemReturnWindowDays,
  ]);

  const ingredientsText =
    typeof details.ingredients === "string" ? details.ingredients.trim() : "";

  const liveRatingOverride = liveRatingByItemId[activeProduct.id];
  const ratingInfo = {
    avg:
      liveRatingOverride?.avg ??
      (typeof activeProduct.avg_rating === "number" && Number.isFinite(activeProduct.avg_rating)
        ? activeProduct.avg_rating
        : 0),
    count:
      liveRatingOverride?.count ??
      (typeof activeProduct.review_count === "number" && Number.isFinite(activeProduct.review_count)
        ? activeProduct.review_count
        : 0),
  };
  const isSubscribable = activeProduct.is_subscribable === true;
  const subDiscountBps = Math.max(0, Number(activeProduct.subscription_discount_bps ?? 0));
  const subDiscountPct =
    subDiscountBps > 0
      ? +(subDiscountBps / 100).toFixed(subDiscountBps % 100 === 0 ? 0 : 1)
      : 0;
  const handlePeekReviewsUpdated = useCallback(
    (summary: { avg_rating: number; review_count: number }) => {
      setLiveRatingByItemId((prev) => ({
        ...prev,
        [activeProduct.id]: { avg: summary.avg_rating, count: summary.review_count },
      }));
      onRatingUpdated?.(activeProduct.id, summary.avg_rating, summary.review_count);
    },
    [activeProduct.id, onRatingUpdated],
  );
  const isFav = wishlistIds.includes(activeProduct.id);
  const canWishlist = showWishlist && Boolean(onToggleWishlist);
  const cleanedEta = (deliveryEtaLabel || "").trim();

  // Clean performance-first color tokens (no heavy gradients / glassmorphism)
  const stageBgClass = darkMode ? "bg-[#1E2330]" : "bg-[#F7F6F3]";
  const mintBadgeClass = darkMode
    ? "bg-[#102B1E] border border-[#2F9E66]/70 text-[#7AE2A8]"
    : "bg-[#EBF9F1] border border-[#2F9E66]/55 text-[#146C43]";
  const softAccentBg = darkMode
    ? `color-mix(in srgb, ${primary} 18%, #151923)`
    : `color-mix(in srgb, ${primary} 10%, #ffffff)`;
  const softAccentBorder = darkMode
    ? `color-mix(in srgb, ${primary} 36%, #2a303c)`
    : `color-mix(in srgb, ${primary} 26%, #e2e8f0)`;
  const variantActiveBg = darkMode
    ? `color-mix(in srgb, ${primary} 16%, #1C212E)`
    : primary.toLowerCase() === "#f26b21" || primary.toLowerCase() === "#c84b1f"
      ? "#FFF4EE"
      : `color-mix(in srgb, ${primary} 9%, #FFF8F5)`;

  const triggerCartPulse = () => {
    setCartPulseSeq((s) => s + 1);
  };

  const triggerMaxStockHint = () => {
    setMaxStockToast(true);
    if (maxStockTimerRef.current) clearTimeout(maxStockTimerRef.current);
    maxStockTimerRef.current = setTimeout(() => setMaxStockToast(false), 1800);
  };

  const handleShare = () => {
    if (typeof window === "undefined") return;
    const shareUrl = window.location.href;
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      void navigator.share({ title: displayName, url: shareUrl }).catch(() => null);
    } else if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(shareUrl).catch(() => null);
      setCopiedShare(true);
      window.setTimeout(() => setCopiedShare(false), 1800);
    }
  };

  const expandToFull = useCallback(() => {
    setPullVisualY(0);
    setExpanded((prev) => {
      if (prev) return prev;
      lastExpandAtRef.current = Date.now();
      return true;
    });
  }, []);

  const collapseToPeek = useCallback(() => {
    if (Date.now() - lastExpandAtRef.current < 380) return;
    setPullVisualY(0);
    setExpanded((prev) => {
      if (!prev) return prev;
      prevBodyScrollTopRef.current = 0;
      wheelAccumRef.current = 0;
      if (scrollRef.current) {
        scrollRef.current.scrollTo({ top: 0, behavior: "auto" });
      }
      return false;
    });
  }, []);

  const handleToggleExpand = useCallback(() => {
    if (expanded) {
      collapseToPeek();
    } else {
      expandToFull();
    }
  }, [expanded, collapseToPeek, expandToFull]);

  // Scrolling downward inside the floating peek card smoothly expands into full-screen
  const handleBodyScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const nextTop = el.scrollTop;
    const scrollingDown = nextTop > prevBodyScrollTopRef.current;
    prevBodyScrollTopRef.current = nextTop;
    if (!expanded && scrollingDown && nextTop >= 26) {
      expandToFull();
    }
  };

  // Mouse wheel / trackpad:
  // - In peek mode: scroll down -> expand into full-screen (works on short content too)
  // - In full-screen mode: scroll down/up past top (deltaY < 0 at scrollTop <= 2) -> return to product switcher
  const handleBodyWheel = (e: WheelEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!expanded) {
      if (e.deltaY > 0) {
        wheelAccumRef.current += e.deltaY;
        if (wheelResetTimerRef.current) clearTimeout(wheelResetTimerRef.current);
        wheelResetTimerRef.current = setTimeout(() => {
          wheelAccumRef.current = 0;
        }, 320);
        if (wheelAccumRef.current >= 28) {
          wheelAccumRef.current = 0;
          expandToFull();
        }
      } else if (e.deltaY < 0) {
        wheelAccumRef.current = 0;
      }
      return;
    }

    const atTop = !el || el.scrollTop <= 2;
    if (atTop && e.deltaY < 0) {
      wheelAccumRef.current += e.deltaY;
      if (wheelResetTimerRef.current) clearTimeout(wheelResetTimerRef.current);
      wheelResetTimerRef.current = setTimeout(() => {
        wheelAccumRef.current = 0;
      }, 320);
      if (wheelAccumRef.current <= -28) {
        wheelAccumRef.current = 0;
        if (carouselItems.length > 1) {
          collapseToPeek();
        } else {
          requestClose();
        }
      }
    } else if (e.deltaY > 0) {
      wheelAccumRef.current = 0;
    }
  };

  // Card / Info Zone Touch Gestures:
  // - Vertical pull up at bottom/handle -> expand full-screen
  // - Vertical pull down at top/handle -> collapse from full-screen OR close from peek
  // - Horizontal swipe on product info zone (outside variant scroller) -> switch sibling products
  const handleCardTouchStart = (e: TouchEvent<HTMLDivElement>, fromHandle = false) => {
    if (e.touches.length !== 1) return;
    const el = scrollRef.current;
    const t = e.touches[0];
    const targetEl = e.target as HTMLElement | null;
    const insideHorizontalScroller = Boolean(targetEl?.closest('[data-no-product-swipe="true"]'));
    const startedAtTop = !el || el.scrollTop <= 2;
    const startedAtBottom = !el || el.scrollTop + el.clientHeight >= el.scrollHeight - 6;
    bodyTouchRef.current = {
      x: t.clientX,
      y: t.clientY,
      startedAtTop,
      startedAtBottom,
      fromHandle,
      insideHorizontalScroller,
      locked: null,
    };
  };

  const handleCardTouchMove = (e: TouchEvent<HTMLDivElement>) => {
    if (!bodyTouchRef.current || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - bodyTouchRef.current.x;
    const dy = t.clientY - bodyTouchRef.current.y;

    if (!bodyTouchRef.current.locked) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      bodyTouchRef.current.locked =
        Math.abs(dx) > Math.abs(dy) * 1.15 ? "horizontal" : "vertical";
    }

    if (bodyTouchRef.current.locked !== "vertical") return;

    if (!expanded) {
      if (dy < 0 && (bodyTouchRef.current.startedAtBottom || bodyTouchRef.current.fromHandle)) {
        setPullVisualY(Math.max(-40, dy * 0.32));
      } else if (dy > 0 && (bodyTouchRef.current.startedAtTop || bodyTouchRef.current.fromHandle)) {
        setPullVisualY(Math.min(68, dy * 0.42));
      }
    } else if (dy > 0 && (bodyTouchRef.current.startedAtTop || bodyTouchRef.current.fromHandle)) {
      setPullVisualY(Math.min(54, dy * 0.34));
    }
  };

  const handleCardTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    if (!bodyTouchRef.current || e.changedTouches.length === 0) {
      bodyTouchRef.current = null;
      setPullVisualY(0);
      return;
    }
    const start = bodyTouchRef.current;
    bodyTouchRef.current = null;
    const t = e.changedTouches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    setPullVisualY(0);

    if (start.locked === "vertical" && Math.abs(dy) > Math.abs(dx) * 1.15) {
      if (!expanded) {
        if (dy < -36) {
          expandToFull();
        } else if (dy > 88 && (start.startedAtTop || start.fromHandle)) {
          requestClose();
        }
      } else if (dy > 42 && (start.startedAtTop || start.fromHandle)) {
        if (carouselItems.length > 1) {
          collapseToPeek();
        } else {
          requestClose();
        }
      }
      return;
    }

    // Horizontal swipe on product info zone switches sibling products
    if (
      start.locked === "horizontal" &&
      !expanded &&
      !start.insideHorizontalScroller &&
      carouselItems.length > 1 &&
      Math.abs(dx) >= 54 &&
      Math.abs(dx) > Math.abs(dy) * 1.25
    ) {
      const cur = activeCarouselIndex >= 0 ? activeCarouselIndex : 0;
      if (dx < 0) {
        const nextIdx = (cur + 1) % carouselItems.length;
        selectSibling(carouselItems[nextIdx], 1);
      } else {
        const prevIdx = (cur - 1 + carouselItems.length) % carouselItems.length;
        selectSibling(carouselItems[prevIdx], -1);
      }
    }
  };

  // Gallery Stage Touch Gestures: intent-locked horizontal swipe so it NEVER conflicts with scroll or product switching
  const handleStageTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (gallery.length <= 1 || e.touches.length !== 1) return;
    stageTouchRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
      locked: null,
    };
  };

  const handleStageTouchMove = (e: TouchEvent<HTMLDivElement>) => {
    if (gallery.length <= 1 || !stageTouchRef.current || e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - stageTouchRef.current.x;
    const dy = e.touches[0].clientY - stageTouchRef.current.y;

    if (!stageTouchRef.current.locked) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      stageTouchRef.current.locked =
        Math.abs(dx) > Math.abs(dy) * 1.1 ? "horizontal" : "vertical";
    }

    if (stageTouchRef.current.locked === "horizontal") {
      e.stopPropagation();
      setStageDragX(Math.max(-68, Math.min(68, dx * 0.42)));
    }
  };

  const handleStageTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    if (gallery.length <= 1 || !stageTouchRef.current || e.changedTouches.length === 0) {
      stageTouchRef.current = null;
      setStageDragX(0);
      return;
    }
    const start = stageTouchRef.current;
    stageTouchRef.current = null;
    setStageDragX(0);

    if (start.locked !== "horizontal") return;
    e.stopPropagation();

    const t = e.changedTouches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) >= 34 && Math.abs(dx) > Math.abs(dy) * 1.1) {
      justSwipedStageRef.current = true;
      window.setTimeout(() => {
        justSwipedStageRef.current = false;
      }, 240);
      if (dx < 0) {
        setActiveImageIdx((prev) => (prev + 1) % gallery.length);
      } else {
        setActiveImageIdx((prev) => (prev - 1 + gallery.length) % gallery.length);
      }
    }
  };

  // Fullscreen Lightbox Pinch-to-Zoom, Double-Tap, Pan & Swipe
  const openLightbox = () => {
    if (justSwipedStageRef.current || !currentImgUrl || isCurrentImgBroken) return;
    setLightboxZoom(1);
    setLightboxPan({ x: 0, y: 0 });
    setLightboxOpen(true);
  };

  const closeLightbox = () => {
    setLightboxOpen(false);
    setLightboxZoom(1);
    setLightboxPan({ x: 0, y: 0 });
  };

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
        lightboxPanRef.current = { x: t.clientX, y: t.clientY, panX: lightboxPan.x, panY: lightboxPan.y };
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
      const nextX = Math.max(-maxPan, Math.min(maxPan, lightboxPanRef.current.panX + (t.clientX - lightboxPanRef.current.x)));
      const nextY = Math.max(-maxPan, Math.min(maxPan, lightboxPanRef.current.panY + (t.clientY - lightboxPanRef.current.y)));
      setLightboxPan({ x: nextX, y: nextY });
    }
  };

  const handleLightboxTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    if (e.touches.length < 2) {
      lightboxPinchRef.current = null;
    }
    if (e.touches.length === 0) {
      lightboxPanRef.current = null;
      if (lightboxSwipeRef.current && lightboxZoom <= 1.05 && gallery.length > 1 && e.changedTouches.length > 0) {
        const dx = e.changedTouches[0].clientX - lightboxSwipeRef.current.x;
        const dy = e.changedTouches[0].clientY - lightboxSwipeRef.current.y;
        if (Math.abs(dx) >= 42 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          if (dx < 0) {
            setActiveImageIdx((prev) => (prev + 1) % gallery.length);
          } else {
            setActiveImageIdx((prev) => (prev - 1 + gallery.length) % gallery.length);
          }
        }
      }
      lightboxSwipeRef.current = null;
    }
  };

  // Fixed Bottom Purchase Bar Actions
  const handleFooterAddClick = () => {
    if (outOfStock) return;
    if (isFashion && onSelectFashionSize && fashionSizes.length > 0) {
      popModalHistoryEntry("replace");
      onClose();
      onSelectFashionSize(activeProduct);
      return;
    }
    triggerCartPulse();
    onAddQty(activeProduct, 1);
  };

  const handleFooterDecrement = () => {
    triggerCartPulse();
    setMaxStockToast(false);
    onUpdateCartQty(activeProduct.id, -1);
  };

  const handleFooterIncrement = () => {
    if (atStockCap) {
      triggerMaxStockHint();
      return;
    }
    triggerCartPulse();
    onUpdateCartQty(activeProduct.id, 1);
  };

  const hasCarousel = carouselItems.length > 1;
  const brandOrStoreLabel = brandName || storeName.trim();

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={displayName}
      onClick={(e) => {
        if (!expanded && e.target === e.currentTarget) {
          requestClose();
        }
      }}
      className={`fixed inset-0 z-[75] flex flex-col items-center justify-center transition-opacity duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
        expanded
          ? "p-0 bg-black/75"
          : "px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-black/70"
      } ${closing ? "opacity-0" : "opacity-100"}`}
    >
      {/* ==================================================================== */}
      {/* MAIN FLOATING / EXPANDABLE INSTAMART PRODUCT CONTAINER               */}
      {/* ==================================================================== */}
      <div
        style={
          pullVisualY !== 0
            ? { transform: `translate3d(0, ${pullVisualY}px, 0)` }
            : undefined
        }
        className={`relative flex flex-col overflow-hidden transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          expanded
            ? "h-[100dvh] w-full max-w-[100vw] max-h-none rounded-none border-0 shadow-none"
            : `sf-peek-enter w-full max-w-[440px] ${
                hasCarousel ? "max-h-[calc(100dvh-134px)]" : "max-h-[86dvh]"
              } rounded-[24px] shadow-[0_18px_40px_-14px_rgba(0,0,0,0.38)] ${
                closing ? "scale-95 opacity-0" : "scale-100 opacity-100"
              }`
        } ${
          darkMode
            ? "bg-[#151923] text-[#F3F5F8] border border-white/10"
            : "bg-white text-slate-900 border border-black/[0.08]"
        }`}
      >
        {/* Minimal Consistent Top Bar Inside Container */}
        <div
          onTouchStart={(e) => handleCardTouchStart(e, true)}
          onTouchMove={handleCardTouchMove}
          onTouchEnd={handleCardTouchEnd}
          className={`relative z-20 flex shrink-0 items-center justify-between px-3.5 pb-2 ${
            expanded ? "pt-[max(0.75rem,env(safe-area-inset-top))]" : "pt-3"
          } ${stageBgClass}`}
        >
          {/* Left: Minimal Outline ChevronDown Close */}
          <button
            type="button"
            onClick={requestClose}
            aria-label="Close product viewer"
            className={`grid size-9 cursor-pointer place-items-center rounded-xl border transition active:scale-92 ${
              darkMode
                ? "border-white/12 bg-[#151923] text-white hover:bg-[#1E2433]"
                : "border-black/[0.08] bg-white text-slate-800 hover:bg-slate-50"
            }`}
          >
            <ChevronDown size={19} strokeWidth={2.2} />
          </button>

          {/* Center: Clean Drag Handle (zero text pills like "Browse more" in full view) */}
          {expanded ? (
            <div
              aria-hidden="true"
              className="flex h-8 items-center justify-center px-3"
            >
              <span
                className={`h-1 w-10 rounded-full ${
                  darkMode ? "bg-white/20" : "bg-black/15"
                }`}
              />
            </div>
          ) : (
            <button
              type="button"
              onClick={handleToggleExpand}
              aria-label="Expand full screen"
              title="Expand full screen"
              className="flex h-8 cursor-pointer items-center justify-center rounded-xl px-3 transition active:scale-95"
            >
              <span
                className={`h-1 w-10 rounded-full transition ${
                  darkMode ? "bg-white/25 hover:bg-white/40" : "bg-black/20 hover:bg-black/35"
                }`}
              />
            </button>
          )}

          {/* Right: Wishlist (Heart) & Share2 */}
          <div className="flex items-center gap-1.5">
            {canWishlist && onToggleWishlist ? (
              <button
                type="button"
                onClick={() => onToggleWishlist(activeProduct.id)}
                aria-label={isFav ? "Remove from wishlist" : "Save to wishlist"}
                aria-pressed={isFav}
                className={`grid size-9 cursor-pointer place-items-center rounded-xl border transition active:scale-92 ${
                  isFav
                    ? darkMode
                      ? "border-rose-800/70 bg-rose-950/60 text-rose-400"
                      : "border-rose-200 bg-rose-50 text-rose-500"
                    : darkMode
                      ? "border-white/12 bg-[#151923] text-slate-200 hover:bg-[#1E2433]"
                      : "border-black/[0.08] bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                <Heart size={16} strokeWidth={2.1} className={isFav ? "fill-rose-500 text-rose-500" : ""} />
              </button>
            ) : null}

            <button
              type="button"
              onClick={handleShare}
              aria-label="Share product"
              className={`grid size-9 cursor-pointer place-items-center rounded-xl border transition active:scale-92 ${
                darkMode
                  ? "border-white/12 bg-[#151923] text-slate-200 hover:bg-[#1E2433]"
                  : "border-black/[0.08] bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {copiedShare ? (
                <Check size={16} strokeWidth={2.4} style={{ color: primary }} />
              ) : (
                <Share2 size={16} strokeWidth={2.1} />
              )}
            </button>
          </div>
        </div>

        {/* ================================================================== */}
        {/* SCROLLABLE PRODUCT VIEWER BODY (GALLERY + COMPLETE REAL DETAILS)   */}
        {/* ================================================================== */}
        <div
          ref={scrollRef}
          onScroll={handleBodyScroll}
          onWheel={handleBodyWheel}
          onTouchStart={(e) => handleCardTouchStart(e, false)}
          onTouchMove={handleCardTouchMove}
          onTouchEnd={handleCardTouchEnd}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain scrollbar-none"
        >
          <div
            key={`${activeProduct.id}-${swapSeq}`}
            style={{ "--sf-swap-x": `${swapOffsetPx}px` } as CSSProperties}
            className="sf-peek-swap"
          >
            {/* SECTION 2B: LARGE UNCROPPED MULTI-IMAGE PRODUCT GALLERY */}
            <div
              onTouchStart={handleStageTouchStart}
              onTouchMove={handleStageTouchMove}
              onTouchEnd={handleStageTouchEnd}
              className={`relative px-3 pb-3.5 pt-1 select-none ${stageBgClass}`}
            >
              {/* Top-left Discount Badge */}
              {!outOfStock && showDiscountBadge && hasDiscount && discountPct >= 1 ? (
                <span
                  className={`pointer-events-none absolute left-4 top-2 z-10 rounded-lg px-2 py-0.5 text-[10.5px] font-extrabold tabular-nums ${mintBadgeClass}`}
                >
                  {discountPct}% OFF
                </span>
              ) : null}

              {/* Dominant Uncropped Gallery Stage (h-[270px] sm:h-[310px], p-3, object-contain) */}
              <div
                onClick={openLightbox}
                role={currentImgUrl && !isCurrentImgBroken ? "button" : undefined}
                tabIndex={currentImgUrl && !isCurrentImgBroken ? 0 : undefined}
                onKeyDown={(e) => {
                  if ((e.key === "Enter" || e.key === " ") && currentImgUrl && !isCurrentImgBroken) {
                    e.preventDefault();
                    openLightbox();
                  }
                }}
                aria-label={
                  currentImgUrl && !isCurrentImgBroken
                    ? `Zoom ${displayName} image`
                    : undefined
                }
                className={`relative mx-auto flex h-[270px] sm:h-[310px] w-full items-center justify-center p-3 overflow-hidden ${
                  currentImgUrl && !isCurrentImgBroken ? "cursor-zoom-in" : ""
                }`}
              >
                {/* Loading Skeleton Shimmer (Zero Layout Shift) */}
                {currentImgUrl && !isCurrentImgBroken && !isCurrentImgLoaded ? (
                  <div
                    aria-hidden="true"
                    className={`pointer-events-none absolute inset-4 rounded-2xl animate-pulse ${
                      darkMode ? "bg-white/[0.06]" : "bg-black/[0.05]"
                    }`}
                  />
                ) : null}

                {currentImgUrl && !isCurrentImgBroken ? (
                  <div
                    key={currentImgKey}
                    style={
                      stageDragX !== 0
                        ? { transform: `translate3d(${stageDragX}px, 0, 0)` }
                        : undefined
                    }
                    className="sf-gallery-img-in flex h-full w-full items-center justify-center transition-transform duration-150"
                  >
                    <img
                      ref={stageImgRef}
                      src={currentImgUrl}
                      alt={displayName}
                      draggable={false}
                      onLoad={() =>
                        setLoadedImgKeys((prev) =>
                          prev[currentImgKey] ? prev : { ...prev, [currentImgKey]: true },
                        )
                      }
                      onError={() =>
                        setBrokenImgKeys((prev) => ({
                          ...prev,
                          [currentImgKey]: true,
                        }))
                      }
                      className={`max-h-full max-w-full object-contain transition-opacity duration-200 ${
                        isCurrentImgLoaded ? "opacity-100" : "opacity-0"
                      } ${darkMode ? "rounded-xl" : "mix-blend-multiply"} ${
                        outOfStock ? "grayscale opacity-50" : ""
                      }`}
                    />
                  </div>
                ) : (
                  <Package size={64} className={darkMode ? "text-slate-600" : "text-slate-400"} />
                )}

                {/* Subtle Tap-to-Zoom Affordance */}
                {currentImgUrl && !isCurrentImgBroken ? (
                  <span
                    aria-hidden="true"
                    className={`pointer-events-none absolute bottom-2 right-2 z-10 grid size-7 place-items-center rounded-lg border ${
                      darkMode
                        ? "border-white/10 bg-[#151923]/90 text-slate-300"
                        : "border-black/[0.06] bg-white/90 text-slate-600"
                    }`}
                  >
                    <ZoomIn size={13.5} strokeWidth={2.2} />
                  </span>
                ) : null}

                {/* Prev / Next Arrows when gallery.length > 1 */}
                {gallery.length > 1 ? (
                  <>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setActiveImageIdx((prev) => (prev - 1 + gallery.length) % gallery.length);
                      }}
                      aria-label="Previous image"
                      className={`absolute left-1 top-1/2 z-10 grid size-8 -translate-y-1/2 cursor-pointer place-items-center rounded-xl border transition active:scale-90 ${
                        darkMode
                          ? "border-white/12 bg-[#151923]/95 text-white hover:bg-[#1E2433]"
                          : "border-black/[0.08] bg-white/95 text-slate-900 hover:bg-white"
                      }`}
                    >
                      <ChevronLeft size={16} strokeWidth={2.4} />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setActiveImageIdx((prev) => (prev + 1) % gallery.length);
                      }}
                      aria-label="Next image"
                      className={`absolute right-1 top-1/2 z-10 grid size-8 -translate-y-1/2 cursor-pointer place-items-center rounded-xl border transition active:scale-90 ${
                        darkMode
                          ? "border-white/12 bg-[#151923]/95 text-white hover:bg-[#1E2433]"
                          : "border-black/[0.08] bg-white/95 text-slate-900 hover:bg-white"
                      }`}
                    >
                      <ChevronRight size={16} strokeWidth={2.4} />
                    </button>
                  </>
                ) : null}
              </div>

              {/* Clean Gallery Pagination Dots */}
              {gallery.length > 1 ? (
                <div className="mt-1 flex items-center justify-center gap-1.5">
                  {gallery.map((imgUrl, idx) => (
                    <button
                      key={`${imgUrl}-${idx}`}
                      type="button"
                      onClick={() => setActiveImageIdx(idx)}
                      aria-label={`View image ${idx + 1} of ${gallery.length}`}
                      style={safeImageIdx === idx ? { backgroundColor: primary } : undefined}
                      className={`h-1.5 rounded-full transition-all duration-200 cursor-pointer ${
                        safeImageIdx === idx
                          ? "w-5"
                          : darkMode
                            ? "w-1.5 bg-white/25 hover:bg-white/45"
                            : "w-1.5 bg-black/20 hover:bg-black/40"
                      }`}
                    />
                  ))}
                </div>
              ) : null}
            </div>

            {/* ============================================================== */}
            {/* SECTION 2C & 2D: COMPLETE SCROLLABLE PRODUCT INFORMATION       */}
            {/* ============================================================== */}
            <div className="px-4 pt-4 pb-5 space-y-4">
              {/* Brand / Store + Category + ETA + Rating Meta Strip */}
              <div className="space-y-2">
                {brandOrStoreLabel || categoryName ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {brandOrStoreLabel ? (
                      brandName && onSelectBrand ? (
                        <button
                          type="button"
                          onClick={() => {
                            popModalHistoryEntry("replace");
                            onClose();
                            onSelectBrand(brandName);
                          }}
                          style={{
                            color: primary,
                            backgroundColor: softAccentBg,
                            borderColor: softAccentBorder,
                          }}
                          className="inline-flex items-center rounded-lg border px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-[0.04em] cursor-pointer transition hover:opacity-85"
                        >
                          {brandOrStoreLabel}
                        </button>
                      ) : (
                        <span
                          style={{
                            color: primary,
                            backgroundColor: softAccentBg,
                            borderColor: softAccentBorder,
                          }}
                          className="inline-flex items-center rounded-lg border px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-[0.04em]"
                        >
                          {brandOrStoreLabel}
                        </span>
                      )
                    ) : null}

                    {categoryName && categoryName.toLowerCase() !== brandOrStoreLabel.toLowerCase() ? (
                      onSelectCategory ? (
                        <button
                          type="button"
                          onClick={() => {
                            popModalHistoryEntry("replace");
                            onClose();
                            onSelectCategory(categoryName);
                          }}
                          className={`inline-flex items-center rounded-lg border px-2 py-0.5 text-[10.5px] font-semibold cursor-pointer transition ${
                            darkMode
                              ? "border-[#2A303C] bg-[#1C212E] text-slate-300 hover:border-slate-500"
                              : "border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300"
                          }`}
                        >
                          {categoryName}
                        </button>
                      ) : (
                        <span
                          className={`inline-flex items-center rounded-lg border px-2 py-0.5 text-[10.5px] font-semibold ${
                            darkMode
                              ? "border-[#2A303C] bg-[#1C212E] text-slate-300"
                              : "border-slate-200 bg-slate-50 text-slate-600"
                          }`}
                        >
                          {categoryName}
                        </span>
                      )
                    ) : null}

                    {soldByWeight ? (
                      <span
                        className={`inline-flex items-center rounded-lg border px-2 py-0.5 text-[10.5px] font-semibold ${
                          darkMode
                            ? "border-[#2A303C] bg-[#1C212E] text-slate-300"
                            : "border-slate-200 bg-slate-50 text-slate-600"
                        }`}
                      >
                        Sold by weight
                      </span>
                    ) : null}
                  </div>
                ) : null}

                {/* Product Name */}
                <h2
                  className={`text-[19px] sm:text-[21px] font-extrabold leading-[1.24] tracking-[-0.02em] ${
                    darkMode ? "text-white" : "text-slate-900"
                  }`}
                >
                  {displayName}
                </h2>

                {/* Conditional Real Badges: Delivery ETA, Rating, Stock Alert, Return Policy */}
                {(cleanedEta ||
                  (ratingInfo && ratingInfo.count > 0) ||
                  outOfStock ||
                  isLowStock ||
                  returnsEnabled ||
                  activeProduct.is_returnable === false) ? (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    {cleanedEta ? (
                      <span
                        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-semibold ${
                          darkMode
                            ? "border-[#2A303C] bg-[#1C212E] text-slate-200"
                            : "border-slate-200 bg-slate-50 text-slate-700"
                        }`}
                      >
                        <Clock size={11} style={{ color: primary }} className="shrink-0" />
                        <span>{cleanedEta}</span>
                      </span>
                    ) : null}

                    {ratingInfo && ratingInfo.count > 0 ? (
                      <span
                        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-bold tabular-nums ${
                          darkMode
                            ? "border-emerald-900/60 bg-emerald-950/40 text-emerald-300"
                            : "border-emerald-200 bg-emerald-50 text-emerald-700"
                        }`}
                      >
                        <Star size={11} className="fill-emerald-500 text-emerald-500 shrink-0" />
                        <span>{ratingInfo.avg.toFixed(1)}</span>
                        <span className="font-medium opacity-75">({ratingInfo.count})</span>
                      </span>
                    ) : null}

                    {outOfStock ? (
                      <span
                        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-bold ${
                          darkMode
                            ? "border-rose-900/60 bg-rose-950/40 text-rose-300"
                            : "border-rose-200 bg-rose-50 text-rose-700"
                        }`}
                      >
                        <span className="size-1.5 rounded-full bg-rose-500" />
                        <span>Out of Stock</span>
                      </span>
                    ) : isLowStock && rawStockCount !== null ? (
                      <span
                        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-bold tabular-nums ${
                          darkMode
                            ? "border-amber-800/60 bg-amber-950/40 text-amber-300"
                            : "border-amber-200 bg-amber-50 text-amber-800"
                        }`}
                      >
                        <span className="size-1.5 rounded-full bg-amber-500" />
                        <span>Only {Math.floor(rawStockCount)} left</span>
                      </span>
                    ) : null}

                    {activeProduct.is_returnable === false ? (
                      <span
                        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-semibold ${
                          darkMode
                            ? "border-rose-900/60 bg-rose-950/40 text-rose-300"
                            : "border-rose-200 bg-rose-50 text-rose-700"
                        }`}
                      >
                        <Ban size={11} className="shrink-0" />
                        <span>Non-Returnable</span>
                      </span>
                    ) : returnsEnabled ? (
                      <span
                        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-semibold ${
                          darkMode
                            ? "border-emerald-900/60 bg-emerald-950/40 text-emerald-300"
                            : "border-emerald-200 bg-emerald-50 text-emerald-700"
                        }`}
                      >
                        <RotateCcw size={11} className="shrink-0" />
                        <span>{itemReturnWindowDays}-day returns</span>
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {/* Selectable Variant Cards (Select Pack Size / Option) */}
              {variantSiblings.length > 1 ? (
                <div className="space-y-2" data-no-product-swipe="true">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-[12.5px] font-bold tracking-tight ${
                        darkMode ? "text-slate-100" : "text-slate-900"
                      }`}
                    >
                      Select Pack Size
                    </span>
                    <span
                      className={`text-[11px] font-semibold tabular-nums ${
                        darkMode ? "text-slate-400" : "text-slate-500"
                      }`}
                    >
                      {variantSiblings.length} options
                    </span>
                  </div>

                  <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-none">
                    {variantSiblings.map((variant) => {
                      const isSelected = variant.id === activeProduct.id;
                      const vTrack = variant.track_stock !== false;
                      const vStock =
                        typeof variant.available_qty === "number" && Number.isFinite(variant.available_qty)
                          ? variant.available_qty
                          : typeof variant.on_hand === "number" && Number.isFinite(variant.on_hand)
                            ? variant.on_hand
                            : null;
                      const vOut =
                        variant.in_stock === false ||
                        variant.is_available === false ||
                        (vTrack && vStock !== null && vStock <= 0);
                      const chipTitle =
                        variant.variant_label?.trim() ||
                        variant.unit_short?.trim() ||
                        variant.name;
                      const vPrice = variant.selling_price_paise ?? 0;
                      const vMrp = variant.mrp_paise ?? 0;
                      const vHasDiscount = vMrp > vPrice && vPrice > 0;
                      const vDiscPct = vHasDiscount
                        ? Math.round(((vMrp - vPrice) / vMrp) * 100)
                        : 0;
                      const vCartQty = cart?.[variant.id] ?? 0;

                      return (
                        <button
                          key={variant.id}
                          type="button"
                          onClick={() => selectVariant(variant)}
                          style={
                            isSelected
                              ? {
                                  borderColor: primary,
                                  backgroundColor: variantActiveBg,
                                  color: darkMode ? "#ffffff" : "#1F1712",
                                }
                              : undefined
                          }
                          className={`relative inline-flex min-w-[104px] shrink-0 flex-col items-start justify-between rounded-xl px-3 py-2 text-left transition active:scale-[0.97] cursor-pointer ${
                            isSelected
                              ? "border-[1.5px]"
                              : darkMode
                                ? "border border-[#2A303C] bg-[#1C212E] text-slate-200 hover:border-slate-600"
                                : "border border-slate-200 bg-white text-slate-800 hover:border-slate-300"
                          } ${vOut ? "opacity-55" : ""}`}
                        >
                          <div className="flex w-full items-center justify-between gap-1.5">
                            <span className="text-[12px] font-bold leading-tight truncate">
                              {chipTitle}
                            </span>
                            {vCartQty > 0 ? (
                              <span
                                style={{ backgroundColor: buttonPrimary }}
                                className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-md px-1 text-[9.5px] font-extrabold text-white tabular-nums"
                              >
                                {vCartQty}
                              </span>
                            ) : null}
                          </div>

                          {vOut ? (
                            <span className="mt-1.5 text-[10.5px] font-semibold text-rose-500">
                              Out of stock
                            </span>
                          ) : (
                            <div className="mt-1.5 space-y-0.5">
                              <div className="flex items-baseline gap-1.5 flex-wrap">
                                <span
                                  className="text-[13px] font-extrabold leading-none tabular-nums"
                                  style={{ color: isSelected ? primary : undefined }}
                                >
                                  {formatPrice(vPrice)}
                                </span>
                                {showMrpStrike && vHasDiscount ? (
                                  <span className="text-[10.5px] line-through opacity-55 tabular-nums">
                                    {formatPrice(vMrp)}
                                  </span>
                                ) : null}
                              </div>
                              {showDiscountBadge && vHasDiscount && vDiscPct >= 1 ? (
                                <span className="block text-[9.5px] font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                                  {vDiscPct}% OFF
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

              {/* Product Description (STRICTLY hidden if empty, collapsible if long) */}
              {descriptionText ? (
                <div
                  className={`rounded-xl border p-3.5 space-y-1.5 ${
                    darkMode
                      ? "border-[#2A303C] bg-[#1A1F2C]"
                      : "border-slate-200/80 bg-[#FAF9F7]"
                  }`}
                >
                  <h3
                    className={`text-[12px] font-bold uppercase tracking-[0.04em] ${
                      darkMode ? "text-slate-400" : "text-slate-500"
                    }`}
                  >
                    About this product
                  </h3>
                  <p
                    className={`text-[13px] leading-relaxed whitespace-pre-line ${
                      darkMode ? "text-slate-200" : "text-slate-700"
                    } ${!descExpanded && descriptionIsLong ? "line-clamp-3" : ""}`}
                  >
                    {descriptionText}
                  </p>
                  {descriptionIsLong ? (
                    <button
                      type="button"
                      onClick={() => setDescExpanded((prev) => !prev)}
                      style={{ color: primary }}
                      className="inline-flex items-center gap-1 pt-0.5 text-[12px] font-bold cursor-pointer hover:opacity-80"
                    >
                      <span>{descExpanded ? "Show less" : "Read more"}</span>
                      {descExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                    </button>
                  ) : null}
                </div>
              ) : null}

              {/* Combo / Bundle Contents (only when real combo product) */}
              {comboItems.length > 0 ? (
                <div
                  className={`rounded-xl border p-3.5 space-y-2 ${
                    darkMode
                      ? "border-[#2A303C] bg-[#1A1F2C]"
                      : "border-slate-200/80 bg-[#FAF9F7]"
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <Layers size={14} style={{ color: primary }} className="shrink-0" />
                    <h3
                      className={`text-[12.5px] font-bold ${
                        darkMode ? "text-slate-100" : "text-slate-900"
                      }`}
                    >
                      What&apos;s included in this bundle
                    </h3>
                  </div>
                  <ul className="space-y-1.5">
                    {comboItems.map((comp) => (
                      <li
                        key={comp.key}
                        className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[12px] ${
                          darkMode
                            ? "border-[#2A303C] bg-[#151923] text-slate-200"
                            : "border-slate-200/70 bg-white text-slate-800"
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            style={{ backgroundColor: softAccentBg, color: primary }}
                            className="inline-flex min-w-6 items-center justify-center rounded-md px-1.5 py-0.5 text-[11px] font-extrabold tabular-nums shrink-0"
                          >
                            {comp.qty}×
                          </span>
                          <span className="truncate font-semibold">{comp.name}</span>
                        </div>
                        {comp.unit ? (
                          <span
                            className={`shrink-0 text-[11px] ${
                              darkMode ? "text-slate-400" : "text-slate-500"
                            }`}
                          >
                            {comp.unit}
                          </span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {/* Fashion Specs, Size Guide & AI Try-On (only when fashion product) */}
              {isFashion &&
              (fashionSpecs.length > 0 ||
                fashionSizes.length > 0 ||
                fashionColors.length > 0 ||
                sizeGuideNote ||
                (tryonEnabled && onOpenTryOn)) ? (
                <div
                  className={`rounded-xl border p-3.5 space-y-2.5 ${
                    darkMode
                      ? "border-[#2A303C] bg-[#1A1F2C]"
                      : "border-slate-200/80 bg-[#FAF9F7]"
                  }`}
                >
                  {fashionSpecs.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {fashionSpecs.map((spec) => (
                        <div
                          key={spec.label}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11.5px] ${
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
                      <span
                        className={`text-[11.5px] font-bold mr-0.5 ${
                          darkMode ? "text-slate-400" : "text-slate-500"
                        }`}
                      >
                        Sizes:
                      </span>
                      {fashionSizes.map((sz) => (
                        <span
                          key={sz}
                          className={`rounded-lg border px-2 py-0.5 text-[11px] font-bold ${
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
                      <span
                        className={`text-[11.5px] font-bold mr-0.5 ${
                          darkMode ? "text-slate-400" : "text-slate-500"
                        }`}
                      >
                        Colors:
                      </span>
                      {fashionColors.map((col) => (
                        <span
                          key={col}
                          className={`rounded-lg border px-2 py-0.5 text-[11px] font-semibold ${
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
                      className={`flex items-start gap-2 rounded-lg border px-2.5 py-2 text-[11.5px] ${
                        darkMode
                          ? "border-[#2A303C] bg-[#151923] text-slate-300"
                          : "border-slate-200/80 bg-white text-slate-600"
                      }`}
                    >
                      <Ruler size={13} style={{ color: primary }} className="mt-0.5 shrink-0" />
                      <div>
                        <span className="font-bold">Size Guide: </span>
                        <span>{sizeGuideNote}</span>
                      </div>
                    </div>
                  ) : null}

                  {tryonEnabled && onOpenTryOn ? (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenTryOn(activeProduct);
                      }}
                      className={`flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border text-[12.5px] font-bold transition active:scale-[0.98] ${
                        darkMode
                          ? "border-slate-700 bg-white text-slate-900 hover:bg-slate-100"
                          : "border-slate-900 bg-slate-900 text-white hover:bg-slate-800"
                      }`}
                    >
                      <Shirt size={14.5} style={{ color: primary }} />
                      <span>Try On in AI Fitting Room</span>
                    </button>
                  ) : null}
                </div>
              ) : null}

              {/* Highlights & Specifications (2-Column Grid — Strictly Real Non-Empty Data) */}
              {highlightSpecs.length > 0 || ingredientsText ? (
                <div className="space-y-2">
                  <h3
                    className={`text-[12.5px] font-bold tracking-tight ${
                      darkMode ? "text-slate-100" : "text-slate-900"
                    }`}
                  >
                    Highlights &amp; Specifications
                  </h3>

                  {highlightSpecs.length > 0 ? (
                    <div className="grid grid-cols-2 gap-2">
                      {highlightSpecs.map((spec) => (
                        <div
                          key={spec.label}
                          className={`rounded-xl border px-3 py-2 ${
                            darkMode
                              ? "border-[#2A303C] bg-[#1A1F2C]"
                              : "border-slate-200/75 bg-[#FAF9F7]"
                          }`}
                        >
                          <div
                            className={`text-[10.5px] font-medium ${
                              darkMode ? "text-slate-400" : "text-slate-500"
                            }`}
                          >
                            {spec.label}
                          </div>
                          <div
                            className={`mt-0.5 text-[12.5px] font-bold leading-snug break-words ${
                              darkMode ? "text-slate-100" : "text-slate-900"
                            }`}
                          >
                            {spec.value}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}

                  {ingredientsText ? (
                    <div
                      className={`rounded-xl border px-3 py-2.5 ${
                        darkMode
                          ? "border-[#2A303C] bg-[#1A1F2C]"
                          : "border-slate-200/75 bg-[#FAF9F7]"
                      }`}
                    >
                      <div
                        className={`text-[10.5px] font-medium ${
                          darkMode ? "text-slate-400" : "text-slate-500"
                        }`}
                      >
                        Ingredients
                      </div>
                      <p
                        className={`mt-0.5 text-[12px] leading-relaxed ${
                          darkMode ? "text-slate-200" : "text-slate-700"
                        }`}
                      >
                        {ingredientsText}
                      </p>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* Non-Returnable Custom Policy Note (if configured) */}
              {returnsEnabled && !itemReturnable && nonReturnableNote ? (
                <div
                  className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-[11.5px] ${
                    darkMode
                      ? "border-[#2A303C] bg-[#1A1F2C] text-slate-400"
                      : "border-slate-200/80 bg-slate-50 text-slate-600"
                  }`}
                >
                  <Ban size={13} className="mt-0.5 shrink-0 opacity-75" />
                  <span>{nonReturnableNote}</span>
                </div>
              ) : null}

              {/* Subscribe & Save CTA (shown whenever activeProduct.is_subscribable === true) */}
              {!outOfStock && isSubscribable ? (
                <button
                  type="button"
                  onClick={() => setSubscribeDrawerOpen(true)}
                  className={`flex h-10.5 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border-[1.5px] text-[12.5px] font-extrabold transition active:scale-[0.98] ${
                    darkMode
                      ? "border-emerald-500/60 bg-emerald-950/40 text-emerald-300 hover:bg-emerald-950/60"
                      : "border-emerald-600/45 bg-emerald-50 text-emerald-800 hover:bg-emerald-100/75"
                  }`}
                >
                  <Repeat size={14.5} strokeWidth={2.3} />
                  <span>Subscribe &amp; Save</span>
                  {subDiscountPct > 0 ? (
                    <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-extrabold text-white">
                      Save {subDiscountPct}%
                    </span>
                  ) : null}
                </button>
              ) : null}

              {/* Persistent Verified Product Reviews Section */}
              {resolvedSlug ? (
                <ProductReviewsSection
                  storeSlug={resolvedSlug}
                  productId={activeProduct.id}
                  productName={displayName}
                  initialAvgRating={activeProduct.avg_rating}
                  initialReviewCount={activeProduct.review_count}
                  brandPrimaryColor={primary}
                  darkMode={darkMode}
                  isSignedIn={isSignedIn}
                  compact={true}
                  onRequestSignIn={() => {
                    if (onRequestSignIn) {
                      onClose();
                      onRequestSignIn();
                    }
                  }}
                  onSummaryUpdated={handlePeekReviewsUpdated}
                />
              ) : null}

              {/* Subtle Full-Screen Expand Action (peek mode only — no "Back to product switcher" button in full view) */}
              {!expanded ? (
                <div className="pt-1 flex justify-center">
                  <button
                    type="button"
                    onClick={expandToFull}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11.5px] font-semibold transition active:scale-[0.97] cursor-pointer ${
                      darkMode
                        ? "border-[#2A303C] bg-[#1C212E] text-slate-300 hover:text-white"
                        : "border-slate-200 bg-slate-50 text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <Maximize2 size={12.5} />
                    <span>Expand full screen</span>
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </div>

        {/* ================================================================== */}
        {/* SECTION 3: FIXED BOTTOM PURCHASE BAR (NEVER SCROLLS AWAY!)         */}
        {/* ================================================================== */}
        <div
          onTouchStart={(e) => handleCardTouchStart(e, true)}
          onTouchMove={handleCardTouchMove}
          onTouchEnd={handleCardTouchEnd}
          className={`shrink-0 border-t px-4 pt-3 flex items-center justify-between gap-3 ${
            expanded
              ? "pb-[max(0.75rem,env(safe-area-inset-bottom))]"
              : "pb-3"
          } ${
            darkMode
              ? "border-[#2A303C] bg-[#151923]"
              : "border-slate-200/85 bg-white"
          }`}
        >
          {/* LEFT: Pack Unit + Mint % OFF + Strikeout MRP + Bold Tabular Price */}
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex items-center gap-1.5 flex-wrap">
              {unitLabel ? (
                <span
                  className={`text-[11.5px] font-semibold truncate max-w-[120px] ${
                    darkMode ? "text-slate-400" : "text-slate-500"
                  }`}
                >
                  {unitLabel}
                </span>
              ) : null}
              {unitLabel && !outOfStock && showDiscountBadge && hasDiscount && discountPct >= 1 ? (
                <span className="text-slate-300 dark:text-slate-600 text-[10px]">·</span>
              ) : null}
              {!outOfStock && showDiscountBadge && hasDiscount && discountPct >= 1 ? (
                <span
                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums ${mintBadgeClass}`}
                >
                  {discountPct}% OFF
                </span>
              ) : null}
            </div>

            <div className="flex items-baseline gap-2 flex-wrap">
              <span
                className={`text-[19px] sm:text-[20px] font-extrabold leading-none tabular-nums ${
                  darkMode ? "text-white" : "text-slate-900"
                }`}
              >
                {formatPrice(unitPrice)}
              </span>
              {showMrpStrike && hasDiscount ? (
                <span className="text-[12.5px] font-medium text-slate-400 line-through tabular-nums">
                  {formatPrice(mrpPrice)}
                </span>
              ) : null}
            </div>

            {atStockCap && qtyInCart > 0 ? (
              <div
                className={`text-[10.5px] font-semibold ${
                  maxStockToast
                    ? "text-amber-600 dark:text-amber-400"
                    : darkMode
                      ? "text-amber-400/90"
                      : "text-amber-700"
                }`}
              >
                Max stock ({maxStockCap}) in cart
              </div>
            ) : null}
          </div>

          {/* RIGHT: Fixed-Width Slot (min-w-[120px]) — Rounded-xl (12px) SelfX Orange ADD / Stepper */}
          <div className="shrink-0">
            {outOfStock ? (
              <button
                type="button"
                disabled
                className={`inline-flex h-11 min-w-[120px] items-center justify-center rounded-xl border px-4 text-[12.5px] font-bold cursor-not-allowed ${
                  darkMode
                    ? "border-[#2A303C] bg-[#1F2430] text-slate-400"
                    : "border-slate-200 bg-slate-100 text-slate-500"
                }`}
              >
                {tStorefront(selectedLanguage, "outOfStock") || "Out of Stock"}
              </button>
            ) : qtyInCart > 0 ? (
              <div
                key={`stepper-${cartPulseSeq}`}
                style={{ backgroundColor: buttonPrimary }}
                className={`${
                  cartPulseSeq > 0 ? "sf-qty-pulse" : ""
                } inline-flex h-11 min-w-[120px] items-center justify-between rounded-xl px-1.5 text-white`}
              >
                <button
                  type="button"
                  onClick={handleFooterDecrement}
                  aria-label="Decrease quantity"
                  className="grid size-8 cursor-pointer place-items-center rounded-lg transition hover:bg-white/15 active:scale-90"
                >
                  <Minus size={15} strokeWidth={2.7} />
                </button>
                <span className="min-w-[28px] text-center text-[15px] font-extrabold tabular-nums">
                  {qtyInCart}
                </span>
                <button
                  type="button"
                  disabled={atStockCap}
                  onClick={handleFooterIncrement}
                  aria-label={atStockCap ? "Maximum stock reached" : "Increase quantity"}
                  title={atStockCap ? "Max stock reached" : "Increase quantity"}
                  className="grid size-8 cursor-pointer place-items-center rounded-lg transition hover:bg-white/15 active:scale-90 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <Plus size={15} strokeWidth={2.7} />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleFooterAddClick}
                style={{ backgroundColor: buttonPrimary }}
                className="inline-flex h-11 min-w-[120px] cursor-pointer items-center justify-center rounded-xl px-5 text-[14px] font-extrabold uppercase tracking-wide text-white transition hover:opacity-95 active:scale-[0.97]"
              >
                <span>{tStorefront(selectedLanguage, "add") || "ADD"}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ==================================================================== */}
      {/* SECTION 4: CURVED ARC CIRCULAR PRODUCT WHEEL (FIXED CENTER SLOT)     */}
      {/* ==================================================================== */}
      {hasCarousel ? (
        <div
          aria-label="Switch products"
          className={`relative shrink-0 w-full max-w-[460px] transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            expanded
              ? "mt-0 h-0 translate-y-6 opacity-0 pointer-events-none overflow-hidden"
              : `mt-2 h-[114px] translate-y-0 opacity-100 sf-carousel-enter ${
                  closing ? "translate-y-4 opacity-0" : ""
                }`
          }`}
        >
          {/* Fixed center dome highlight reticle — single light clean ring */}
          <div
            aria-hidden="true"
            style={{
              borderColor: "rgba(255, 255, 255, 0.85)",
              boxShadow: "0 4px 14px rgba(0, 0, 0, 0.22)",
            }}
            className="pointer-events-none absolute left-1/2 top-2 z-30 size-[66px] -translate-x-1/2 rounded-full border-[1.5px]"
          />

          <div
            ref={railRef}
            onScroll={handleWheelRailScroll}
            onMouseDown={handleWheelMouseDown}
            onWheel={handleWheelRailWheel}
            style={{
              paddingLeft: `calc(50% - ${WHEEL_SLOT_PX / 2}px)`,
              paddingRight: `calc(50% - ${WHEEL_SLOT_PX / 2}px)`,
            }}
            className="flex h-full w-full items-start overflow-x-auto overflow-y-hidden pt-2 snap-x snap-mandatory touch-pan-x select-none scrollbar-none cursor-grab active:cursor-grabbing"
          >
            {carouselItems.map((sib, idx) => {
              const isActive = matchesProductGroup(sib, activeProduct);
              const thumbUrl =
                (resolveImage ? resolveImage(sib) : null) || defaultResolveImage(sib);
              const thumbKey = `thumb-${sib.id}`;
              const thumbBroken = Boolean(brokenImgKeys[thumbKey]);
              const sibName = localizeProductName(sib, selectedLanguage);

              // Continuous dome arc math:
              // center (0) = highest apex (0px, 1.0x), ±1 = +8.5px (0.86x), ±2 = +34px (0.72x)
              const diff = idx - wheelPos;
              const absDiff = Math.abs(diff);
              const arcY = Math.min(44, absDiff * absDiff * 8.5);
              const scale = Math.max(0.68, 1 - absDiff * 0.14);
              const opacity = Math.max(0.45, 1 - absDiff * 0.22);
              const isCentered = absDiff < 0.45;

              return (
                <div
                  key={sib.id}
                  style={{ width: `${WHEEL_SLOT_PX}px` }}
                  className="flex shrink-0 snap-center justify-center"
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (wheelDragRef.current.dragged) return;
                      selectSibling(sib);
                    }}
                    title={sibName}
                    aria-label={`View ${sibName}`}
                    aria-current={isActive ? "true" : undefined}
                    style={{
                      transform: `translate3d(0, ${arcY.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`,
                      opacity,
                      zIndex: isCentered ? 20 : Math.max(1, 10 - Math.round(absDiff)),
                    }}
                    className="relative flex size-[66px] shrink-0 items-center justify-center rounded-full cursor-pointer will-change-transform"
                  >
                    <span
                      className={`flex h-[62px] w-[62px] items-center justify-center overflow-hidden rounded-full ${stageBgClass} ${
                        isCentered ? "border-0" : "border border-white/35"
                      }`}
                    >
                      {thumbUrl && !thumbBroken ? (
                        <img
                          src={thumbUrl}
                          alt={sibName}
                          draggable={false}
                          onError={() =>
                            setBrokenImgKeys((prev) => ({ ...prev, [thumbKey]: true }))
                          }
                          className="h-full w-full rounded-full object-cover"
                        />
                      ) : (
                        <Package
                          size={isCentered ? 22 : 18}
                          className={darkMode ? "text-slate-400" : "text-slate-500"}
                        />
                      )}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* ==================================================================== */}
      {/* FULLSCREEN PINCH / ZOOM IMAGE LIGHTBOX                               */}
      {/* ==================================================================== */}
      {lightboxOpen && currentImgUrl && !isCurrentImgBroken ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${displayName} fullscreen image viewer`}
          onClick={(e) => {
            if (e.target === e.currentTarget) closeLightbox();
          }}
          className="fixed inset-0 z-[95] flex flex-col bg-black/95 text-white select-none"
        >
          {/* Lightbox Top Bar */}
          <div className="flex shrink-0 items-center justify-between px-4 pb-3 pt-[max(0.875rem,env(safe-area-inset-top))]">
            <span className="text-[12.5px] font-semibold text-white/80 tabular-nums">
              {gallery.length > 1 ? `${safeImageIdx + 1} / ${gallery.length}` : displayName}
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
                className="grid size-9 cursor-pointer place-items-center rounded-xl border border-white/15 bg-white/10 text-white transition active:scale-92"
              >
                {lightboxZoom > 1.05 ? <ZoomOut size={17} /> : <ZoomIn size={17} />}
              </button>

              <button
                type="button"
                onClick={closeLightbox}
                aria-label="Close fullscreen image"
                className="grid size-9 cursor-pointer place-items-center rounded-xl border border-white/15 bg-white/10 text-white transition active:scale-92"
              >
                <X size={18} />
              </button>
            </div>
          </div>

          {/* Pinch / Double-Tap / Pan Zoom Stage */}
          <div
            onTouchStart={handleLightboxTouchStart}
            onTouchMove={handleLightboxTouchMove}
            onTouchEnd={handleLightboxTouchEnd}
            className="relative flex flex-1 items-center justify-center overflow-hidden px-4 touch-none"
          >
            <img
              src={currentImgUrl}
              alt={displayName}
              draggable={false}
              style={{
                transform: `translate3d(${lightboxPan.x}px, ${lightboxPan.y}px, 0) scale(${lightboxZoom})`,
              }}
              className="max-h-[78dvh] max-w-full object-contain rounded-xl transition-transform duration-100 ease-out"
            />

            {gallery.length > 1 && lightboxZoom <= 1.05 ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setLightboxZoom(1);
                    setLightboxPan({ x: 0, y: 0 });
                    setActiveImageIdx((prev) => (prev - 1 + gallery.length) % gallery.length);
                  }}
                  aria-label="Previous image"
                  className="absolute left-3 top-1/2 grid size-10 -translate-y-1/2 cursor-pointer place-items-center rounded-xl border border-white/15 bg-black/70 text-white active:scale-92"
                >
                  <ChevronLeft size={20} />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLightboxZoom(1);
                    setLightboxPan({ x: 0, y: 0 });
                    setActiveImageIdx((prev) => (prev + 1) % gallery.length);
                  }}
                  aria-label="Next image"
                  className="absolute right-3 top-1/2 grid size-10 -translate-y-1/2 cursor-pointer place-items-center rounded-xl border border-white/15 bg-black/70 text-white active:scale-92"
                >
                  <ChevronRight size={20} />
                </button>
              </>
            ) : null}
          </div>

          {/* Lightbox Bottom Dots + Pinch Hint */}
          <div className="shrink-0 flex flex-col items-center gap-2 px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))]">
            {gallery.length > 1 ? (
              <div className="flex items-center justify-center gap-1.5">
                {gallery.map((imgUrl, idx) => (
                  <button
                    key={`lb-${imgUrl}-${idx}`}
                    type="button"
                    onClick={() => {
                      setLightboxZoom(1);
                      setLightboxPan({ x: 0, y: 0 });
                      setActiveImageIdx(idx);
                    }}
                    aria-label={`View image ${idx + 1}`}
                    style={safeImageIdx === idx ? { backgroundColor: primary } : undefined}
                    className={`h-1.5 rounded-full transition-all duration-200 cursor-pointer ${
                      safeImageIdx === idx ? "w-6" : "w-1.5 bg-white/35"
                    }`}
                  />
                ))}
              </div>
            ) : null}
            <span className="text-[11px] text-white/55">
              Pinch or double-tap to zoom
            </span>
          </div>
        </div>
      ) : null}
      {/* Daily Essentials / Milk Subscription Drawer */}
      <SubscriptionDrawerModal
        open={subscribeDrawerOpen}
        storeSlug={resolvedSlug}
        product={activeProduct}
        brandPrimaryColor={primary}
        darkMode={darkMode}
        isSignedIn={isSignedIn}
        addresses={customerAddresses}
        formatPrice={formatPrice}
        onRequestSignIn={() => {
          setSubscribeDrawerOpen(false);
          if (onRequestSignIn) {
            onClose();
            onRequestSignIn();
          }
        }}
        onClose={() => setSubscribeDrawerOpen(false)}
      />
    </div>
  );
}
