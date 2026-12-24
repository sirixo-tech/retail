"use client";

import { ShoppingBag, Store } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import {
  StorefrontProductDetailView,
  type ProductDetailItem,
} from "../../components/storefront-product-detail-view";
import {
  readActiveStoreSlug,
  readStoreCart,
  saveActiveStoreSlug,
  writeStoreCart,
} from "../../lib/storefront-client";
import {
  DEFAULT_STOREFRONT_CURRENCY,
  formatStorefrontMoney,
  resolveStorefrontCurrency,
  type StorefrontCurrencyMeta,
} from "../../lib/storefront-i18n";
import { storefrontSkin } from "../../theme-skin";

function slugifyProductName(name?: string | null): string {
  return String(name || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function normalizeStoreItem(raw: any): ProductDetailItem {
  const detailsObj =
    typeof raw?.details === "string"
      ? (() => {
          try {
            return JSON.parse(raw.details);
          } catch {
            return {};
          }
        })()
      : (raw?.details as Record<string, any> | null) || {};

  const resolvedImage =
    raw?.image ||
    raw?.image_url ||
    detailsObj?.image ||
    (Array.isArray(detailsObj?.images) ? detailsObj.images[0] : null) ||
    (Array.isArray(raw?.gallery) ? raw.gallery[0] : null) ||
    null;

  return {
    id: String(raw?.id ?? ""),
    slug: raw?.slug ?? null,
    sku: raw?.sku ?? null,
    name: String(raw?.name ?? raw?.sku ?? "Product"),
    selling_price_paise:
      typeof raw?.selling_price_paise === "number" ? raw.selling_price_paise : null,
    mrp_paise: typeof raw?.mrp_paise === "number" ? raw.mrp_paise : null,
    category: raw?.category ?? raw?.category_name ?? null,
    category_name: raw?.category_name ?? raw?.category ?? null,
    sub_category: raw?.sub_category ?? null,
    brand: raw?.brand ?? raw?.brand_name ?? null,
    brand_name: raw?.brand_name ?? raw?.brand ?? null,
    unit_short: raw?.unit_short ?? null,
    sold_by: raw?.sold_by ?? detailsObj?.sold_by ?? "unit",
    image: resolvedImage,
    image_url: resolvedImage,
    gallery: Array.isArray(raw?.gallery)
      ? raw.gallery
      : Array.isArray(detailsObj?.gallery)
        ? detailsObj.gallery
        : Array.isArray(detailsObj?.images)
          ? detailsObj.images
          : [],
    on_hand: typeof raw?.on_hand === "number" ? raw.on_hand : undefined,
    available_qty:
      typeof raw?.available_qty === "number"
        ? raw.available_qty
        : typeof raw?.on_hand === "number"
          ? raw.on_hand
          : undefined,
    track_stock: typeof raw?.track_stock === "boolean" ? raw.track_stock : true,
    is_available: typeof raw?.is_available === "boolean" ? raw.is_available : true,
    in_stock: typeof raw?.in_stock === "boolean" ? raw.in_stock : true,
    description: raw?.description ?? detailsObj?.description ?? null,
    variant_group_id: raw?.variant_group_id ?? detailsObj?.variant_group_id ?? null,
    variant_label: raw?.variant_label ?? detailsObj?.variant_label ?? null,
    variant_parent_name: raw?.variant_parent_name ?? detailsObj?.variant_parent_name ?? null,
    fashion_enabled: Boolean(
      raw?.fashion_enabled || detailsObj?.fashion_enabled || detailsObj?.is_fashion_item,
    ),
    combo_components: Array.isArray(raw?.combo_components)
      ? raw.combo_components
      : Array.isArray(detailsObj?.combo_components)
        ? detailsObj.combo_components
        : null,
    details: detailsObj,
    translations: raw?.translations ?? null,
    is_returnable: raw?.is_returnable !== false,
    return_window_days:
      raw?.return_window_days !== undefined && raw?.return_window_days !== null
        ? Number(raw.return_window_days)
        : null,
    pack_size: raw?.pack_size ?? detailsObj?.pack_size ?? null,
    pack_config_units: raw?.pack_config_units ?? detailsObj?.pack_config_units ?? null,
    packaging_type: raw?.packaging_type ?? detailsObj?.packaging_type ?? null,
    product_form: raw?.product_form ?? detailsObj?.product_form ?? null,
    selling_format: raw?.selling_format ?? detailsObj?.selling_format ?? null,
    shelf_life: raw?.shelf_life ?? detailsObj?.shelf_life ?? null,
    shelf_life_value:
      raw?.shelf_life_value !== undefined && raw?.shelf_life_value !== null
        ? Number(raw.shelf_life_value)
        : detailsObj?.shelf_life_value !== undefined && detailsObj?.shelf_life_value !== null
          ? Number(detailsObj.shelf_life_value)
          : null,
    shelf_life_unit: raw?.shelf_life_unit ?? detailsObj?.shelf_life_unit ?? null,
    storage_type: raw?.storage_type ?? detailsObj?.storage_type ?? null,
    fssai_license_no: raw?.fssai_license_no ?? detailsObj?.fssai_license_no ?? null,
    manufacturer: raw?.manufacturer ?? detailsObj?.manufacturer ?? null,
    inventory_classification:
      raw?.inventory_classification ?? detailsObj?.inventory_classification ?? null,
    avg_rating:
      typeof raw?.avg_rating === "number" && Number.isFinite(raw.avg_rating)
        ? raw.avg_rating
        : 0,
    review_count:
      typeof raw?.review_count === "number" && Number.isFinite(raw.review_count)
        ? raw.review_count
        : 0,
    is_subscribable: Boolean(raw?.is_subscribable),
    subscription_discount_bps:
      typeof raw?.subscription_discount_bps === "number" &&
      Number.isFinite(raw.subscription_discount_bps)
        ? raw.subscription_discount_bps
        : 0,
    subscription_frequencies: Array.isArray(raw?.subscription_frequencies)
      ? raw.subscription_frequencies
      : null,
  };
}

export function ProductDetailClient({ initialStoreSlug = "" }: { initialStoreSlug?: string }) {
  const params = useParams<{ slug: string }>();
  const slugParam = decodeURIComponent(params?.slug || "");
  const [storeSlug, setStoreSlug] = useState(initialStoreSlug);
  const [storeName, setStoreName] = useState("Online Store");
  const [allProducts, setAllProducts] = useState<ProductDetailItem[]>([]);
  const [product, setProduct] = useState<ProductDetailItem | null>(null);
  const [storeSettings, setStoreSettings] = useState<any>(null);
  const [deliveryEtaLabel, setDeliveryEtaLabel] = useState<string | null>(null);
  const [currencyMeta, setCurrencyMeta] = useState<StorefrontCurrencyMeta>(
    DEFAULT_STOREFRONT_CURRENCY,
  );
  const [loading, setLoading] = useState(true);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [wishlistIds, setWishlistIds] = useState<string[]>([]);
  const [darkMode, setDarkMode] = useState(false);

  useEffect(() => {
    try {
      if (window.localStorage.getItem("selfx_storefront_dark_mode") === "1") {
        setDarkMode(true);
      }
    } catch {}
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem("selfx_storefront_dark_mode", darkMode ? "1" : "0");
    } catch {}
    document.documentElement.dataset.storefrontTheme = darkMode ? "dark" : "light";
    document.documentElement.classList.toggle("dark", darkMode);
  }, [darkMode]);

  useEffect(() => {
    const queryStore =
      typeof window !== "undefined"
        ? (new URLSearchParams(window.location.search).get("store") || "").trim()
        : "";
    const activeSlug = queryStore || initialStoreSlug.trim() || readActiveStoreSlug("").trim();
    setStoreSlug(activeSlug);

    if (!activeSlug) {
      setProduct(null);
      setAllProducts([]);
      setLoading(false);
      return;
    }

    saveActiveStoreSlug(activeSlug);
    setQty(readStoreCart(activeSlug));

    try {
      const rawWish = window.localStorage.getItem(`selfx_wishlist_v1:${activeSlug}`);
      if (rawWish) {
        const parsed = JSON.parse(rawWish);
        if (Array.isArray(parsed)) setWishlistIds(parsed.map(String));
      }
    } catch {}

    let cancelled = false;
    async function loadProduct() {
      setLoading(true);
      try {
        const [itemsRes, storeRes] = await Promise.all([
          fetch(`/api/v1/public/stores/${encodeURIComponent(activeSlug)}/items`, {
            cache: "no-store",
          }),
          fetch(`/api/v1/public/stores/${encodeURIComponent(activeSlug)}`, { cache: "no-store" }),
        ]);
        if (cancelled) return;
        if (storeRes.ok) {
          const storeBody = (await storeRes.json()) as {
            data?: {
              name?: string;
              online_store_settings?: any;
              online_store?: any;
              settings?: any;
              delivery_promise?: {
                badge_label?: string | null;
                summary_label?: string | null;
                estimated_delivery_label?: string | null;
              } | null;
            };
          };
          const d = storeBody.data;
          const os =
            d?.online_store_settings ??
            d?.online_store ??
            d?.settings?.online_store ??
            null;
          setStoreSettings(os);
          setStoreName(os?.basics?.storeName?.trim() || d?.name?.trim() || "Online Store");
          setCurrencyMeta(resolveStorefrontCurrency(d));
          const eta =
            d?.delivery_promise?.badge_label ||
            d?.delivery_promise?.estimated_delivery_label ||
            d?.delivery_promise?.summary_label ||
            null;
          setDeliveryEtaLabel(eta);
        }
        if (itemsRes.ok) {
          const body = (await itemsRes.json()) as { data?: any[] };
          const list = Array.isArray(body.data) ? body.data.map(normalizeStoreItem) : [];
          setAllProducts(list);
          const needle = slugParam.trim().toLowerCase();
          const found =
            list.find(
              (item) =>
                (item.slug && item.slug.toLowerCase() === needle) ||
                item.id.toLowerCase() === needle ||
                (item.sku && item.sku.toLowerCase() === needle) ||
                slugifyProductName(item.name) === needle,
            ) || null;
          setProduct(found);
        }
      } catch {
        if (!cancelled) {
          setProduct(null);
          setAllProducts([]);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadProduct();
    return () => {
      cancelled = true;
    };
  }, [slugParam, initialStoreSlug]);

  function addItemQty(id: string, delta: number) {
    if (!storeSlug) return;
    setQty((prev) => {
      const copy = { ...prev };
      const next = (copy[id] || 0) + delta;
      if (next <= 0) delete copy[id];
      else copy[id] = next;
      writeStoreCart(storeSlug, copy);
      return copy;
    });
  }

  function toggleWishlist(id: string) {
    setWishlistIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      if (storeSlug) {
        try {
          window.localStorage.setItem(`selfx_wishlist_v1:${storeSlug}`, JSON.stringify(next));
        } catch {}
      }
      return next;
    });
  }

  const totalCartCount = useMemo(
    () => Object.values(qty).reduce((sum, n) => sum + (n > 0 ? n : 0), 0),
    [qty],
  );

  const skin = storefrontSkin(storeSettings);
  const storeHref = storeSlug ? `/store/${encodeURIComponent(storeSlug)}` : "/";
  const cartHref = storeSlug ? `/cart?store=${encodeURIComponent(storeSlug)}` : "/cart";
  const showMrpStrike = storeSettings?.themeConfig?.showMrpStrike !== false;
  const showDiscountBadge = storeSettings?.themeConfig?.showDiscountPercentageBadge !== false;
  const showWishlist = storeSettings?.themeConfig?.showAddToWishlist !== false;
  const enableDarkModeToggle = storeSettings?.appearance?.enableDarkModeToggle !== false;

  const navigateBackToStore = () => {
    if (typeof window !== "undefined") {
      window.location.href = storeHref;
    }
  };

  const navigateToCart = () => {
    if (typeof window !== "undefined") {
      window.location.href = cartHref;
    }
  };

  const handleSelectProduct = (nextItem: ProductDetailItem) => {
    setProduct(nextItem);
    if (typeof window !== "undefined" && storeSlug) {
      const nextSlug = encodeURIComponent(nextItem.slug || nextItem.id);
      const nextUrl = `/p/${nextSlug}?store=${encodeURIComponent(storeSlug)}`;
      try {
        window.history.replaceState({}, document.title, nextUrl);
      } catch {}
    }
  };

  if (loading) {
    return (
      <div
        data-sf-theme={skin.variant}
        data-storefront-theme={darkMode ? "dark" : "light"}
        className={`min-h-screen px-4 py-12 ${
          darkMode ? "bg-[#0E1015] text-[#F3F5F8]" : "bg-[#f8f9fc] text-slate-900"
        }`}
      >
        <div className="mx-auto max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-8">
          <div
            className={`lg:col-span-6 aspect-square rounded-[32px] animate-pulse ${
              darkMode ? "bg-[#151923]" : "bg-slate-200/70"
            }`}
          />
          <div className="lg:col-span-6 space-y-4">
            <div className={`h-8 w-2/3 rounded-xl animate-pulse ${darkMode ? "bg-[#151923]" : "bg-slate-200/70"}`} />
            <div className={`h-4 w-1/3 rounded-lg animate-pulse ${darkMode ? "bg-[#151923]" : "bg-slate-200/70"}`} />
            <div className={`h-24 w-full rounded-2xl animate-pulse ${darkMode ? "bg-[#151923]" : "bg-slate-200/70"}`} />
            <div className={`h-32 w-full rounded-3xl animate-pulse ${darkMode ? "bg-[#151923]" : "bg-slate-200/70"}`} />
          </div>
        </div>
      </div>
    );
  }

  if (!storeSlug) {
    return (
      <div
        data-sf-theme={skin.variant}
        data-storefront-theme={darkMode ? "dark" : "light"}
        className={`min-h-screen flex items-center justify-center px-4 py-12 ${
          darkMode ? "bg-[#0E1015] text-[#F3F5F8]" : "bg-[#f8f9fc] text-slate-900"
        }`}
      >
        <div
          className={`max-w-md w-full rounded-3xl border p-10 text-center ${
            darkMode ? "border-[#2A303C] bg-[#151923]" : "border-slate-200 bg-white"
          }`}
        >
          <Store className="mx-auto h-10 w-10 text-slate-400" />
          <h1 className="mt-3 text-base font-bold">Store not specified</h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Open this product link from a store page so we can load live pricing and stock.
          </p>
          <Link
            href="/"
            style={{ backgroundColor: skin.primary }}
            className="mt-5 inline-flex h-11 items-center rounded-full px-6 text-xs font-bold text-white transition hover:opacity-95"
          >
            Browse Stores
          </Link>
        </div>
      </div>
    );
  }

  if (!product) {
    return (
      <div
        data-sf-theme={skin.variant}
        data-storefront-theme={darkMode ? "dark" : "light"}
        className={`min-h-screen flex items-center justify-center px-4 py-12 ${
          darkMode ? "bg-[#0E1015] text-[#F3F5F8]" : "bg-[#f8f9fc] text-slate-900"
        }`}
      >
        <div
          className={`max-w-md w-full rounded-3xl border p-10 text-center ${
            darkMode ? "border-[#2A303C] bg-[#151923]" : "border-slate-200 bg-white"
          }`}
        >
          <ShoppingBag className="mx-auto h-10 w-10 text-slate-400" />
          <h2 className="mt-3 text-base font-bold">Product not found in this store</h2>
          <Link
            href={storeHref}
            style={{ backgroundColor: skin.primary }}
            className="mt-5 inline-flex h-11 items-center rounded-full px-6 text-xs font-bold text-white transition hover:opacity-95"
          >
            Browse Store Items
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div
      data-sf-theme={skin.variant}
      data-storefront-theme={darkMode ? "dark" : "light"}
    >
      {skin.css ? <style>{skin.css}</style> : null}
      <StorefrontProductDetailView
        product={product}
        allProducts={allProducts}
        storeName={storeName}
        storeSlug={storeSlug}
        brandPrimaryColor={skin.primary}
        darkMode={darkMode}
        onlineSettings={storeSettings}
        deliveryEtaLabel={deliveryEtaLabel}
        qtyInCart={qty[product.id] ?? 0}
        totalCartCount={totalCartCount}
        wishlistIds={wishlistIds}
        showWishlist={showWishlist}
        showMrpStrike={showMrpStrike}
        showDiscountBadge={showDiscountBadge}
        lowStockThreshold={Number(
          storeSettings?.basics?.lowStockBadgeThreshold ??
            storeSettings?.basics?.lowStockThreshold ??
            5,
        )}
        enableDarkModeToggle={enableDarkModeToggle}
        onToggleDarkMode={() => setDarkMode((d) => !d)}
        formatPrice={(p) => formatStorefrontMoney(p, currencyMeta)}
        onBack={navigateBackToStore}
        onAddQty={(target, delta) => addItemQty(target.id, delta)}
        onBuyNow={(target, count) => {
          addItemQty(target.id, count);
          navigateToCart();
        }}
        onOpenCart={navigateToCart}
        onToggleWishlist={toggleWishlist}
        onSelectProduct={handleSelectProduct}
      />
    </div>
  );
}
