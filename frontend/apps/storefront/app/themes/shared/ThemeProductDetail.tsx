"use client";

import {
  StorefrontProductDetailView,
  type ProductDetailItem,
} from "../../components/storefront-product-detail-view";
import { resolveAppearanceClasses } from "../../lib/storefront-appearance";
import type { CatalogItem } from "../../theme-layouts";

export interface ThemeProductDetailProps {
  themeVariant: "technova" | "littlejoy" | "freshmart";
  storeName: string;
  brandPrimaryColor?: string;
  product: CatalogItem;
  allProducts?: CatalogItem[];
  relatedItems: CatalogItem[];
  qtyInCart: number;
  totalCartCount?: number;
  deliveryEtaLabel?: string | null;
  onAddQty: (item: CatalogItem, delta: number) => void;
  onBuyNow: (item: CatalogItem, count: number) => void;
  onOpenCart?: () => void;
  onNavigateHome: () => void;
  onNavigateShop: (category?: string) => void;
  onSelectRelated: (item: CatalogItem) => void;
  formatPrice: (paise: number) => string;
  productImageFor: (item: CatalogItem) => string | null;
  darkMode?: boolean;
  onlineSettings?: any;
  wishlistIds?: string[];
  onToggleWishlist?: (id: string) => void;
  selectedLanguage?: string;
  tryonEnabled?: boolean;
  onOpenTryOn?: (item: CatalogItem) => void;
  onSelectFashionSize?: (item: CatalogItem) => void;
}

export function ThemeProductDetail({
  themeVariant,
  storeName,
  brandPrimaryColor,
  product,
  allProducts = [],
  relatedItems,
  qtyInCart,
  totalCartCount = 0,
  deliveryEtaLabel,
  onAddQty,
  onBuyNow,
  onOpenCart,
  onNavigateHome,
  onNavigateShop,
  onSelectRelated,
  formatPrice,
  productImageFor,
  darkMode = false,
  onlineSettings,
  wishlistIds = [],
  onToggleWishlist,
  selectedLanguage = "en",
  tryonEnabled = false,
  onOpenTryOn,
  onSelectFashionSize,
}: ThemeProductDetailProps) {
  const appearance = resolveAppearanceClasses(
    onlineSettings?.appearance,
    onlineSettings?.branding,
    darkMode,
  );
  const themeCfg = onlineSettings?.themeConfig ?? {};
  const showMrpStrike = themeCfg.showMrpStrike !== false;
  const showDiscountBadge = themeCfg.showDiscountPercentageBadge !== false;
  const showWishlist = themeCfg.showAddToWishlist !== false && Boolean(onToggleWishlist);

  const variantDefaultColor =
    themeVariant === "littlejoy"
      ? "#7c5cfa"
      : themeVariant === "freshmart"
        ? "#16a34a"
        : "#2563eb";
  const resolvedPrimary =
    brandPrimaryColor?.trim() ||
    onlineSettings?.branding?.primaryColor?.trim() ||
    onlineSettings?.basics?.primaryColor?.trim() ||
    variantDefaultColor;

  return (
    <StorefrontProductDetailView
      product={product}
      allProducts={allProducts}
      relatedProducts={relatedItems}
      storeName={storeName}
      brandPrimaryColor={resolvedPrimary}
      darkMode={darkMode}
      hasCustomPageBackground={appearance.hasCustomPageBackground}
      onlineSettings={onlineSettings}
      deliveryEtaLabel={deliveryEtaLabel}
      qtyInCart={qtyInCart}
      totalCartCount={totalCartCount}
      wishlistIds={wishlistIds}
      showWishlist={showWishlist}
      showMrpStrike={showMrpStrike}
      showDiscountBadge={showDiscountBadge}
      lowStockThreshold={Number(
        onlineSettings?.basics?.lowStockBadgeThreshold ??
          onlineSettings?.basics?.lowStockThreshold ??
          5,
      )}
      selectedLanguage={selectedLanguage}
      tryonEnabled={tryonEnabled}
      formatPrice={formatPrice}
      resolveImage={(item: ProductDetailItem) => productImageFor(item as CatalogItem)}
      onBack={onNavigateHome}
      onAddQty={(target, delta) => onAddQty(target as CatalogItem, delta)}
      onBuyNow={(target, count) => onBuyNow(target as CatalogItem, count)}
      onOpenCart={onOpenCart}
      onToggleWishlist={onToggleWishlist}
      onSelectProduct={(next) => onSelectRelated(next as CatalogItem)}
      onSelectCategory={(cat) => onNavigateShop(cat)}
      onOpenTryOn={onOpenTryOn ? (target) => onOpenTryOn(target as CatalogItem) : undefined}
      onSelectFashionSize={
        onSelectFashionSize ? (target) => onSelectFashionSize(target as CatalogItem) : undefined
      }
    />
  );
}
