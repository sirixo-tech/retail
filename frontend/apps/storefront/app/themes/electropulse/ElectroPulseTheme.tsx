"use client";

import {
  ArrowRight,
  Ban,
  ChevronDown,
  Globe,
  Heart,
  HelpCircle,
  Menu,
  Minus,
  Moon,
  Plus,
  Search,
  ShoppingCart,
  Sun,
  Truck,
  User,
  X,
  Zap,
} from "lucide-react";
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatedSearchPlaceholder } from "../../components/animated-search-placeholder";
import { filterActiveBanners, StorefrontBanners } from "../../components/storefront-banners";
import { resolveAppearanceClasses } from "../../lib/storefront-appearance";
import { resolveCollectionsWithProducts } from "../../lib/storefront-collections";
import {
  countryFlagEmoji,
  formatStorefrontMoney,
  localizeProductName,
  normalizeLanguageCode,
  toFallbackLanguageMeta,
  tStorefront,
} from "../../lib/storefront-i18n";
import { isMobileViewport } from "../../components/instamart-product-peek-modal";
import type { CatalogItem, ThemeLayoutProps } from "../../theme-layouts";
import { ThemeProductDetail } from "../shared/ThemeProductDetail";
import { ThemeShopListing } from "../shared/ThemeShopListing";

export function ElectroPulseTheme(props: ThemeLayoutProps) {
  const {
    displayStoreName,
    logoUrl,
    brandPrimaryColor,
    onlineSettings,
    storeAddress,
    hours,
    openNow,
    items,
    visibleItems,
    catalogItems,
    categoriesWithCounts,
    activeCategory,
    setActiveCategory,
    query,
    setQuery,
    sortBy,
    setSortBy,
    qty,
    updateItemQty,
    onAddProduct,
    totalItemsCount,
    grandTotalPaise,
    formatPrice: formatPriceProp,
    productImageFor,
    onOpenCart,
    onOpenLogin,
    onOpenOrders,
    onOpenQuickView,
    promotedProduct,
    onPromotedProductHandled,
    onOpenContactModal,
    onOpenAddressModal,
    selectedAddressLabel,
    isSignedIn,
    showThemeFooter = false,
    wishlistIds,
    onToggleWishlist,
    customerPhone,
    selectedLanguage,
    setSelectedLanguage,
    availableLanguages,
    currencyMeta,
    showLanguageSwitcher: showLanguageSwitcherProp,
    darkMode,
    setDarkMode,
  } = props;

  const formatPrice = useCallback(
    (paise: number) => (currencyMeta ? formatStorefrontMoney(paise, currencyMeta) : formatPriceProp(paise)),
    [currencyMeta, formatPriceProp],
  );

  const signedIn = isSignedIn ?? Boolean(customerPhone);

  const allItems = (catalogItems ?? items) as CatalogItem[];
  const realCategories = useMemo(
    () => categoriesWithCounts.filter((c) => c.name !== "All"),
    [categoriesWithCounts],
  );

  const [subView, setSubView] = useState<"home" | "shop" | "product">("home");
  const [selectedProduct, setSelectedProduct] = useState<CatalogItem | null>(null);
  const [featuredTab, setFeaturedTab] = useState<"top" | "best" | "sale">("top");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [recentlyAddedId, setRecentlyAddedId] = useState<string | null>(null);
  const [cartBadgePop, setCartBadgePop] = useState(false);
  const prevCartCountRef = useRef(totalItemsCount);

  useEffect(() => {
    if (totalItemsCount > prevCartCountRef.current) {
      setCartBadgePop(true);
      const t = window.setTimeout(() => setCartBadgePop(false), 420);
      prevCartCountRef.current = totalItemsCount;
      return () => window.clearTimeout(t);
    }
    prevCartCountRef.current = totalItemsCount;
  }, [totalItemsCount]);

  const cfg = onlineSettings ?? {};
  const themeCfg = cfg.themeConfig ?? {};
  const appearance = resolveAppearanceClasses(cfg.appearance, cfg.branding, darkMode);
  const showBanners = themeCfg.showBanners !== false;
  const activeStoreBanners = useMemo(() => filterActiveBanners(cfg.banners), [cfg.banners]);
  const showMrpStrike = themeCfg.showMrpStrike !== false;
  const showDiscountBadge = themeCfg.showDiscountPercentageBadge !== false;
  const showQuickViewModal = themeCfg.showQuickViewModal !== false;
  const showWishlist = themeCfg.showAddToWishlist !== false;
  const stickyHeader = themeCfg.stickyHeader !== false;
  const enabledLangCodes: string[] | undefined = Array.isArray(cfg.basics?.enabledLanguages)
    ? cfg.basics.enabledLanguages
    : undefined;
  const visibleLanguages = useMemo(
    () =>
      Array.isArray(availableLanguages) && availableLanguages.length > 0
        ? availableLanguages
        : toFallbackLanguageMeta(enabledLangCodes),
    [availableLanguages, enabledLangCodes],
  );
  const showLanguageSwitcher =
    (showLanguageSwitcherProp ?? (cfg.topbarFooter?.showLanguageSwitcher !== false)) &&
    visibleLanguages.length > 1;
  const langCode = normalizeLanguageCode(selectedLanguage);
  const searchTerms = cfg.appearance?.searchPlaceholderTerms;
  const searchTransition = cfg.appearance?.searchPlaceholderTransition || "fade";
  const resolvedCollections = useMemo(
    () =>
      resolveCollectionsWithProducts(cfg.collections, allItems, {
        showCollections: themeCfg.showCollections,
        hasEnabledCollectionsBlock: Array.isArray(cfg.blocks)
          ? cfg.blocks.some((b: any) => b?.type === "collections" && b?.enabled !== false)
          : false,
      }),
    [cfg.collections, allItems, themeCfg.showCollections, cfg.blocks],
  );

  const effectiveView = query.trim() !== "" && subView === "home" ? "shop" : subView;

  function openCategory(cat: string) {
    setActiveCategory(cat);
    setSelectedProduct(null);
    setSubView("shop");
    setMobileMenuOpen(false);
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function openHome() {
    setActiveCategory("All");
    setQuery("");
    setSelectedProduct(null);
    setSubView("home");
    setMobileMenuOpen(false);
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  }

  useEffect(() => {
    if (!promotedProduct) return;
    setSelectedProduct(promotedProduct as CatalogItem);
    setSubView("product");
    onPromotedProductHandled?.();
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  }, [promotedProduct, onPromotedProductHandled]);

  function openProduct(item: CatalogItem) {
    if (isMobileViewport()) {
      const pool = effectiveView === "shop" && visibleItems.length > 0 ? visibleItems : allItems;
      onOpenQuickView(item, pool);
      return;
    }
    setSelectedProduct(item);
    setSubView("product");
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function addItem(item: CatalogItem) {
    setRecentlyAddedId(item.id);
    window.setTimeout(() => {
      setRecentlyAddedId((prev) => (prev === item.id ? null : prev));
    }, 600);
    if (onAddProduct) {
      onAddProduct(item);
      return;
    }
    updateItemQty(item.id, (qty[item.id] ?? 0) + 1);
  }

  function decItem(item: CatalogItem) {
    updateItemQty(item.id, Math.max(0, (qty[item.id] ?? 0) - 1));
  }

  const featuredList = useMemo(() => {
    if (featuredTab === "sale") {
      const discounted = allItems.filter((i) => (i.mrp_paise ?? 0) > (i.selling_price_paise ?? 0));
      return (discounted.length > 0 ? discounted : allItems).slice(0, 10);
    }
    if (featuredTab === "best") {
      return [...allItems].sort((a, b) => (b.selling_price_paise ?? 0) - (a.selling_price_paise ?? 0)).slice(0, 10);
    }
    return allItems.slice(0, 10);
  }, [allItems, featuredTab]);

  // Split wordmark: first half dark slate, second half royal blue #2563EB (Image 14 & 15)
  const words = displayStoreName.trim().split(/\s+/);
  const w1 = words[0] || "Electro";
  const w2 = words.slice(1).join(" ");

  const headerSurfaceStyle = (() => {
    if (darkMode) return { className: "border-[#2A303C] bg-[#171A21] text-[#F3F5F8]", style: undefined as CSSProperties | undefined };
    if (appearance.topBarStyle === "dark") return { className: "border-slate-800 bg-[#0f172a] text-white", style: undefined };
    if (appearance.topBarStyle === "branded") return { className: "border-black/10 text-white", style: { backgroundColor: brandPrimaryColor || "#2563eb" } };
    if (appearance.topBarStyle === "glass") return { className: "border-slate-200/70 bg-white/80 backdrop-blur-md text-slate-900", style: undefined };
    return { className: "border-slate-200 bg-white text-slate-900", style: undefined };
  })();
  const headerIsDarkTone = darkMode || appearance.topBarStyle === "dark" || appearance.topBarStyle === "branded";

  return (
    <div
      className={
        darkMode
          ? "bg-[#0E1015] text-[#F3F5F8]"
          : appearance.hasCustomPageBackground
            ? "bg-transparent text-[#0f172a]"
            : "bg-[#f8fafc] text-[#0f172a]"
      }
    >
      {/* Main Header + Split Wordmark + Combined Search + Blue Cart */}
      <header
        className={`${stickyHeader ? "sticky top-0 z-30" : "relative z-20"} border-b ${appearance.headerShadowClass} ${headerSurfaceStyle.className}`}
        style={headerSurfaceStyle.style}
      >
        <div className={`mx-auto flex ${appearance.containerWidthClass} items-center justify-between gap-3 px-4 py-3 sm:px-6`}>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open menu"
              className={`grid size-9 place-items-center rounded-xl lg:hidden cursor-pointer ${
                headerIsDarkTone ? "text-white hover:bg-white/10" : "text-slate-700 hover:bg-slate-100"
              }`}
            >
              <Menu size={20} />
            </button>
            <button type="button" onClick={openHome} className="flex items-center gap-2 cursor-pointer">
              {logoUrl ? <img src={logoUrl} alt={displayStoreName} className="size-8 rounded-lg object-contain" /> : null}
              <span className="sf-display text-[22px] font-extrabold tracking-tight">
                <span className={headerIsDarkTone ? "text-white" : "text-[#0f172a]"}>{w1}</span>
                {w2 ? (
                  <span className={appearance.topBarStyle === "branded" ? "text-white/90" : darkMode || appearance.topBarStyle === "dark" ? "text-[#60A5FA]" : "text-[#2563eb]"}>
                    {" "}{w2}
                  </span>
                ) : null}
              </span>
            </button>
          </div>

          {/* Combined Category + Search Bar with Animated Placeholder */}
          {appearance.showSearchBar ? (
            <div
              className={`hidden md:flex flex-1 max-w-2xl items-stretch overflow-hidden ${appearance.inputRadiusClass} border shadow-2xs focus-within:border-[#3B82F6] ${
                darkMode ? "border-[#2A303C] bg-[#1F242E]" : "border-slate-200 bg-white"
              }`}
            >
              <select
                value={activeCategory}
                onChange={(e) => openCategory(e.target.value)}
                aria-label="Category filter"
                className={`border-r px-3 text-xs font-semibold outline-none cursor-pointer ${
                  darkMode
                    ? "border-[#2A303C] bg-[#171A21] text-[#F3F5F8]"
                    : "border-slate-200 bg-slate-50/70 text-slate-700"
                }`}
              >
                <option value="All">{tStorefront(langCode, "allCategories")}</option>
                {realCategories.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
              <div className="relative flex-1 flex items-center">
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  aria-label={tStorefront(langCode, "search")}
                  className={`h-10 w-full px-3.5 text-xs outline-none ${
                    darkMode
                      ? "bg-[#1F242E] text-[#F3F5F8]"
                      : "bg-white text-slate-800"
                  }`}
                />
                <AnimatedSearchPlaceholder
                  visible={!query}
                  terms={searchTerms || "Phones, Laptops, Audio, Accessories"}
                  transition={searchTransition}
                  prefix={tStorefront(langCode, "searchFor")}
                  darkMode={darkMode}
                  className="px-3.5 text-xs"
                />
              </div>
              <button
                type="button"
                onClick={() => setSubView("shop")}
                aria-label={tStorefront(langCode, "search")}
                className="grid w-11 place-items-center bg-[#2563eb] text-white hover:bg-[#1d4ed8] transition cursor-pointer"
              >
                <Search size={16} />
              </button>
            </div>
          ) : (
            <div className="flex-1" />
          )}

          {/* Language + Dark Toggle + Account + Cart Button */}
          <div className="flex items-center gap-2 shrink-0">
            {showLanguageSwitcher ? (
              <div
                className={`inline-flex items-center gap-1 rounded-xl border px-2 h-9 text-xs font-semibold ${
                  headerIsDarkTone
                    ? "border-white/20 bg-white/10 text-white"
                    : "border-slate-200 bg-slate-50 text-slate-700"
                }`}
              >
                <Globe size={13} className="opacity-70 shrink-0 hidden sm:inline" />
                <select
                  value={langCode}
                  onChange={(e) => setSelectedLanguage(e.target.value)}
                  aria-label="Language"
                  className="bg-transparent text-xs font-semibold outline-none cursor-pointer"
                >
                  {visibleLanguages.map((l) => (
                    <option key={l.code} value={l.code} className="text-slate-900">
                      {countryFlagEmoji(l.flag)} {l.code.toUpperCase()}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            {appearance.enableDarkModeToggle ? (
              <button
                type="button"
                onClick={() => setDarkMode(!darkMode)}
                aria-label={darkMode ? "Switch to light mode" : "Switch to dark mode"}
                className={`grid size-9 place-items-center rounded-xl border transition cursor-pointer ${
                  headerIsDarkTone
                    ? "border-white/20 bg-white/10 text-amber-300 hover:bg-white/15"
                    : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                }`}
              >
                {darkMode ? <Sun size={16} /> : <Moon size={16} />}
              </button>
            ) : null}

            <button
              type="button"
              onClick={signedIn ? onOpenOrders : onOpenLogin}
              className={`hidden sm:flex items-center gap-2 rounded-xl px-2.5 py-1.5 text-left transition cursor-pointer ${
                headerIsDarkTone ? "hover:bg-white/10" : "hover:bg-slate-100"
              }`}
            >
              <span
                className={`grid size-8 place-items-center rounded-full ${
                  headerIsDarkTone ? "bg-white/15 text-white" : "bg-slate-100 text-slate-600"
                }`}
              >
                <User size={15} />
              </span>
              <div className="leading-tight">
                <div className={`text-[10px] ${headerIsDarkTone ? "text-white/70" : "text-slate-400"}`}>
                  {tStorefront(langCode, "account")}
                </div>
                <div className={`text-xs font-bold ${headerIsDarkTone ? "text-white" : "text-slate-800"}`}>
                  {signedIn ? tStorefront(langCode, "profile") : tStorefront(langCode, "signIn")}
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={onOpenCart}
              className={`flex items-center gap-2.5 rounded-xl px-2.5 py-1.5 transition cursor-pointer ${
                headerIsDarkTone ? "hover:bg-white/10" : "hover:bg-slate-100"
              }`}
            >
              <div className={`relative grid size-9 place-items-center rounded-xl bg-[#2563eb] text-white shadow-xs ${cartBadgePop ? "sf-cart-pop" : ""}`}>
                <ShoppingCart size={16} />
                <span className="num absolute -top-1.5 -right-1.5 grid size-4.5 place-items-center rounded-full bg-[#ef4444] text-[9.5px] font-extrabold text-white">
                  {totalItemsCount}
                </span>
              </div>
              <div className="hidden sm:block text-left leading-tight">
                <div className={`text-[10px] ${headerIsDarkTone ? "text-white/70" : "text-slate-400"}`}>
                  {tStorefront(langCode, "cart")}
                </div>
                <div className={`num text-xs font-extrabold ${headerIsDarkTone ? "text-white" : "text-slate-900"}`}>
                  {formatPrice(grandTotalPaise)}
                </div>
              </div>
            </button>
          </div>
        </div>

        {/* Clean Horizontal Category Nav + Deals + Delivery Location */}
        <div className={`border-t ${headerIsDarkTone ? "border-white/10" : "border-slate-100"}`}>
          <div className={`mx-auto flex ${appearance.containerWidthClass} items-center gap-1.5 overflow-x-auto px-4 py-1.5 sm:px-6 no-scrollbar`}>
            <button
              type="button"
              onClick={openHome}
              className={`shrink-0 border-b-2 px-3 py-2 text-xs font-bold transition cursor-pointer ${
                effectiveView === "home"
                  ? headerIsDarkTone ? "border-white text-white" : "border-[#2563eb] text-[#2563eb]"
                  : headerIsDarkTone ? "border-transparent text-white/75 hover:text-white" : "border-transparent text-slate-600 hover:text-[#2563eb]"
              }`}
            >
              {tStorefront(langCode, "home")}
            </button>

            {realCategories.slice(0, 7).map((cat) => {
              const isAct = effectiveView === "shop" && activeCategory === cat.name;
              return (
                <button
                  key={cat.name}
                  type="button"
                  onClick={() => openCategory(cat.name)}
                  className={`inline-flex shrink-0 items-center gap-1 border-b-2 px-3 py-2 text-xs font-semibold transition cursor-pointer ${
                    isAct
                      ? headerIsDarkTone ? "border-white text-white" : "border-[#2563eb] text-[#2563eb]"
                      : headerIsDarkTone ? "border-transparent text-white/75 hover:text-white" : "border-transparent text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {cat.name}
                  <ChevronDown size={11} className="opacity-50" />
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => openCategory("All")}
              className="inline-flex shrink-0 items-center gap-1 px-3 py-2 text-xs font-bold text-[#ef4444] hover:underline cursor-pointer"
            >
              <Zap size={12} />
              {tStorefront(langCode, "deals")}
            </button>

            {onOpenAddressModal ? (
              <button
                type="button"
                onClick={onOpenAddressModal}
                className={`ml-auto hidden lg:inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                  headerIsDarkTone ? "bg-white/10 text-white hover:bg-white/20" : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                <Truck size={12} />
                <span className="max-w-[180px] truncate">
                  {selectedAddressLabel ? selectedAddressLabel : "Select address"}
                </span>
              </button>
            ) : null}

            <button
              type="button"
              onClick={onOpenContactModal}
              className={`shrink-0 inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold cursor-pointer ${
                headerIsDarkTone ? "text-white/80 hover:text-white" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <HelpCircle size={13} />
              {tStorefront(langCode, "support")}
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Drawer */}
      {mobileMenuOpen ? (
        <div className="fixed inset-0 z-50 flex bg-black/50 lg:hidden">
          <div className="flex h-full w-72 flex-col bg-white p-5 text-slate-900 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <span className="sf-display font-extrabold text-[#2563eb]">{displayStoreName}</span>
              <button type="button" onClick={() => setMobileMenuOpen(false)} className="p-1 cursor-pointer">
                <X size={18} />
              </button>
            </div>
            <div className="mt-4 space-y-1 overflow-y-auto flex-1">
              <button type="button" onClick={openHome} className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-xs font-bold hover:bg-blue-50">
                Home
              </button>
              {realCategories.map((c) => (
                <button
                  key={c.name}
                  type="button"
                  onClick={() => openCategory(c.name)}
                  className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-xs font-semibold hover:bg-blue-50"
                >
                  <span>{c.name}</span>
                  <span className="text-slate-400">{c.count}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="flex-1" onClick={() => setMobileMenuOpen(false)} />
        </div>
      ) : null}

      {/* BODY: Home | Shop Listing | Full PDP */}
      {effectiveView === "product" && selectedProduct ? (
        <ThemeProductDetail
          themeVariant="technova"
          storeName={displayStoreName}
          brandPrimaryColor={brandPrimaryColor}
          product={selectedProduct}
          allProducts={items as CatalogItem[]}
          relatedItems={allItems.filter((i) => i.id !== selectedProduct.id && i.category === selectedProduct.category).slice(0, 8)}
          qtyInCart={qty[selectedProduct.id] ?? 0}
          totalCartCount={totalItemsCount}
          deliveryEtaLabel={props.deliveryPromiseLabel}
          onAddQty={(item, delta) => updateItemQty(item.id, (qty[item.id] ?? 0) + delta)}
          onBuyNow={(item, count) => {
            updateItemQty(item.id, (qty[item.id] ?? 0) + count);
            onOpenCart();
          }}
          onOpenCart={onOpenCart}
          onNavigateHome={openHome}
          onNavigateShop={(cat) => openCategory(cat || "All")}
          onSelectRelated={openProduct}
          formatPrice={formatPrice}
          productImageFor={productImageFor}
          darkMode={darkMode}
          onlineSettings={onlineSettings}
          wishlistIds={wishlistIds}
          onToggleWishlist={onToggleWishlist}
          selectedLanguage={langCode}
          tryonEnabled={props.tryonEnabled}
          onOpenTryOn={props.onOpenTryOn}
          onSelectFashionSize={props.onSelectFashionSize}
        />
      ) : effectiveView === "shop" ? (
        <ThemeShopListing
          themeVariant="technova"
          items={visibleItems as CatalogItem[]}
          categories={categoriesWithCounts}
          activeCategory={activeCategory}
          onSelectCategory={setActiveCategory}
          query={query}
          onQueryChange={setQuery}
          sortBy={sortBy}
          onSortChange={setSortBy}
          qty={qty}
          onAdd={addItem}
          onDec={decItem}
          onOpenProduct={openProduct}
          formatPrice={formatPrice}
          productImageFor={productImageFor}
          darkMode={darkMode}
          onlineSettings={onlineSettings}
          wishlistIds={wishlistIds}
          onToggleWishlist={onToggleWishlist}
          selectedLanguage={langCode}
        />
      ) : (
        <main className={`mx-auto ${appearance.containerWidthClass} space-y-10 px-4 py-8 sm:px-6`}>
          {/* UNIVERSAL THEME-AWARE BANNERS */}
          {showBanners && activeStoreBanners.length > 0 ? (
            <StorefrontBanners
              onlineSettings={onlineSettings}
              themeVariant="technova"
              brandPrimaryColor={brandPrimaryColor}
              cornerRadiusClass={appearance.cardRadiusClass}
              onCtaClick={() => openCategory("All")}
            />
          ) : null}

          {/* FEATURED PRODUCTS + UNDERLINED TABS + 5-COLUMN GRID */}
          <section className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-6">
                <h2 className="sf-display text-2xl font-extrabold tracking-tight text-[#0f172a] dark:text-white">
                  {tStorefront(langCode, "featuredProducts")}
                </h2>
                <div className="flex items-center gap-5 text-xs font-bold">
                  {(
                    [
                      ["top", "Top Picks"],
                      ["best", "Best Rated"],
                      ["sale", "On Sale"],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setFeaturedTab(id)}
                      className={`border-b-2 pb-1 transition cursor-pointer ${
                        featuredTab === id
                          ? "border-[#2563eb] text-[#2563eb]"
                          : "border-transparent text-slate-500 hover:text-slate-900"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                onClick={() => openCategory("All")}
                className="inline-flex items-center gap-1 text-xs font-bold text-[#2563eb] hover:underline cursor-pointer"
              >
                {tStorefront(langCode, "viewAll")} <ArrowRight size={13} />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 sm:gap-4 sm:grid-cols-3 lg:grid-cols-5">
              {featuredList.map((item) => {
                const img = productImageFor(item);
                const count = qty[item.id] ?? 0;
                const price = item.selling_price_paise ?? 0;
                const mrp = item.mrp_paise ?? 0;
                const hasDiscount = mrp > price && price > 0;
                const discountPct = hasDiscount ? Math.round(((mrp - price) / mrp) * 100) : 0;
                const outOfStock = item.in_stock === false || item.is_available === false;
                const isFav = wishlistIds.includes(item.id);
                const displayName = localizeProductName(item, langCode);

                return (
                  <div
                    key={item.id}
                    className={`group flex flex-col justify-between ${appearance.cardRadiusClass} p-2 sm:p-3 transition ${appearance.cardStyleClass}`}
                  >
                    <div>
                      <div className={`relative ${appearance.imageAspectClass} w-full overflow-hidden rounded-xl ${darkMode ? "bg-[#1F242E]" : "bg-slate-50"}`}>
                        <button
                          type="button"
                          onClick={() => {
                            if (showQuickViewModal) openProduct(item);
                          }}
                          className={`block h-full w-full transition duration-200 ${showQuickViewModal ? "cursor-pointer" : "cursor-default"} ${
                            outOfStock ? "grayscale opacity-50" : ""
                          }`}
                        >
                          {img ? (
                            <img src={img} alt={displayName} className={`h-full w-full ${appearance.imageFitClass} transition ${outOfStock ? "" : "group-hover:scale-105"}`} />
                          ) : null}
                        </button>
                        {outOfStock ? (
                          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-slate-900/78 dark:bg-black/82 py-1 px-2 text-center backdrop-blur-[4px]">
                            <span className="text-[9.5px] font-semibold uppercase tracking-[0.04em] text-white">
                              {tStorefront(langCode, "outOfStock")}
                            </span>
                          </div>
                        ) : showDiscountBadge && discountPct >= 1 ? (
                          <span className="absolute left-2 top-2 rounded-md bg-rose-600 px-2 py-0.5 text-[10px] font-bold text-white shadow-xs">
                            {discountPct}% OFF
                          </span>
                        ) : item.is_popular ? (
                          <span className="absolute left-2 top-2 rounded-md bg-[#16a34a] px-2 py-0.5 text-[10px] font-bold text-white">
                            {tStorefront(langCode, "popular")}
                          </span>
                        ) : null}
                        {showWishlist ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleWishlist(item.id);
                            }}
                            aria-label={isFav ? `Remove ${displayName} from wishlist` : `Save ${displayName} to wishlist`}
                            className="absolute right-2 top-2 z-20 grid size-7 place-items-center rounded-full bg-white/95 text-slate-700 shadow-xs transition hover:scale-105 cursor-pointer"
                          >
                            <Heart size={13} className={isFav ? "fill-rose-500 text-rose-500" : ""} />
                          </button>
                        ) : null}
                      </div>

                      <div className={`transition duration-200 ${outOfStock ? "opacity-60" : ""}`}>
                        <button
                          type="button"
                          onClick={() => {
                            if (showQuickViewModal) openProduct(item);
                          }}
                          className={`mt-3 block w-full text-left text-xs font-bold leading-snug text-[#0f172a] dark:text-white line-clamp-2 ${
                            showQuickViewModal ? "hover:text-[#2563eb] cursor-pointer" : "cursor-default"
                          }`}
                        >
                          {displayName}
                        </button>
                        {item.is_returnable === false ? (
                          <span
                            title="Not eligible for return or refund"
                            className={`mt-1 inline-flex items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-[9px] font-bold leading-tight ${
                              darkMode
                                ? "border-rose-900/60 bg-rose-950/50 text-rose-300"
                                : "border-rose-200 bg-rose-50 text-rose-700"
                            }`}
                          >
                            <Ban size={8.5} className="shrink-0" />
                            <span>Non-Returnable</span>
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <div className="mt-3 sm:mt-4 flex items-center justify-between gap-1 sm:gap-2 min-w-0">
                      <div className={`min-w-0 transition duration-200 ${outOfStock ? "opacity-60" : ""}`}>
                        <div className="num truncate text-[12px] sm:text-[15px] font-extrabold text-[#0f172a] dark:text-white">
                          {formatPrice(price)}
                        </div>
                        {showMrpStrike && hasDiscount ? (
                          <div className="num truncate text-[10px] sm:text-[11px] text-slate-400 line-through">{formatPrice(mrp)}</div>
                        ) : null}
                      </div>

                      <div className="relative shrink-0">
                        {recentlyAddedId === item.id ? (
                          <span className="sf-fly-plus pointer-events-none absolute -top-6 right-1 z-20 rounded-full bg-[#2563eb] px-2 py-0.5 text-[10px] font-extrabold text-white shadow-md">
                            +1
                          </span>
                        ) : null}
                        {outOfStock ? (
                          <button
                            type="button"
                            disabled
                            aria-label={`${displayName} out of stock`}
                            className="grid size-7 sm:size-8.5 shrink-0 place-items-center rounded-lg border border-slate-200 bg-slate-100 text-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-500 cursor-not-allowed"
                          >
                            <ShoppingCart size={13} className="sm:size-3.5 opacity-60" />
                          </button>
                        ) : count > 0 ? (
                          <div className={`inline-flex h-7 sm:h-8.5 items-center rounded-lg bg-[#2563eb] px-0.5 sm:px-1 text-white text-[11px] sm:text-xs font-bold ${recentlyAddedId === item.id ? "sf-cart-pop" : ""}`}>
                            <button type="button" onClick={() => decItem(item)} className="px-0.5 sm:px-1 cursor-pointer">
                              <Minus size={11} />
                            </button>
                            <span className="num px-0.5 sm:px-1">{count}</span>
                            <button type="button" onClick={() => addItem(item)} className="px-0.5 sm:px-1 cursor-pointer">
                              <Plus size={11} />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => addItem(item)}
                            aria-label={`Add ${displayName} to cart`}
                            className={`grid size-7 sm:size-8.5 shrink-0 place-items-center rounded-lg border transition active:scale-95 cursor-pointer ${
                              darkMode
                                ? "border-[#1E3A8A] bg-[#142240] text-[#60A5FA] hover:bg-[#2563eb] hover:text-white"
                                : "border-blue-200 bg-blue-50/50 text-[#2563eb] hover:bg-[#2563eb] hover:text-white"
                            }`}
                          >
                            <ShoppingCart size={13} className="sm:size-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* CUSTOM COLLECTIONS */}
          {resolvedCollections.map((col) => (
            <section key={col.id} className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="sf-display text-xl font-extrabold tracking-tight text-[#0f172a] dark:text-white">
                    {col.name}
                  </h2>
                  {col.description ? <p className="text-xs text-slate-500">{col.description}</p> : null}
                </div>
                <button
                  type="button"
                  onClick={() => openCategory("All")}
                  className="inline-flex items-center gap-1 text-xs font-bold text-[#2563eb] hover:underline cursor-pointer"
                >
                  {tStorefront(langCode, "viewAll")} <ArrowRight size={13} />
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2 sm:gap-4 sm:grid-cols-3 lg:grid-cols-5">
                {col.items.slice(0, 5).map((item) => {
                  const img = productImageFor(item);
                  const count = qty[item.id] ?? 0;
                  const price = item.selling_price_paise ?? 0;
                  const mrp = item.mrp_paise ?? 0;
                  const hasDiscount = mrp > price && price > 0;
                  const discountPct = hasDiscount ? Math.round(((mrp - price) / mrp) * 100) : 0;
                  const outOfStock = item.in_stock === false || item.is_available === false;
                  const displayName = localizeProductName(item, langCode);
                  return (
                    <div
                      key={item.id}
                      className={`group flex flex-col justify-between ${appearance.cardRadiusClass} p-2 sm:p-3 transition ${appearance.cardStyleClass}`}
                    >
                      <div>
                        <div className={`relative ${appearance.imageAspectClass} w-full overflow-hidden rounded-xl ${darkMode ? "bg-[#1F242E]" : "bg-slate-50"}`}>
                          <button
                            type="button"
                            onClick={() => showQuickViewModal && openProduct(item)}
                            className={`block h-full w-full cursor-pointer transition duration-200 ${
                              outOfStock ? "grayscale opacity-50" : ""
                            }`}
                          >
                            {img ? <img src={img} alt={displayName} className={`h-full w-full ${appearance.imageFitClass} transition ${outOfStock ? "" : "group-hover:scale-105"}`} /> : null}
                          </button>
                          {outOfStock ? (
                            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-slate-900/78 dark:bg-black/82 py-1 px-2 text-center backdrop-blur-[4px]">
                              <span className="text-[9.5px] font-semibold uppercase tracking-[0.04em] text-white">
                                {tStorefront(langCode, "outOfStock")}
                              </span>
                            </div>
                          ) : showDiscountBadge && discountPct >= 1 ? (
                            <span className="absolute left-2 top-2 rounded-md bg-rose-600 px-2 py-0.5 text-[10px] font-bold text-white">
                              {discountPct}% OFF
                            </span>
                          ) : null}
                        </div>
                        <div className={`transition duration-200 ${outOfStock ? "opacity-60" : ""}`}>
                          <button type="button" onClick={() => showQuickViewModal && openProduct(item)} className="mt-3 block w-full text-left text-xs font-bold line-clamp-2 hover:text-[#2563eb] cursor-pointer">
                            {displayName}
                          </button>
                          {item.is_returnable === false ? (
                            <span
                              title="Not eligible for return or refund"
                              className={`mt-1 inline-flex items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-[9px] font-bold leading-tight ${
                                darkMode
                                  ? "border-rose-900/60 bg-rose-950/50 text-rose-300"
                                  : "border-rose-200 bg-rose-50 text-rose-700"
                              }`}
                            >
                              <Ban size={8.5} className="shrink-0" />
                              <span>Non-Returnable</span>
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <div className="mt-2.5 sm:mt-3 flex items-center justify-between gap-1 sm:gap-2 min-w-0">
                        <div className={`min-w-0 transition duration-200 ${outOfStock ? "opacity-60" : ""}`}>
                          <div className="num truncate text-[12px] sm:text-[14px] font-extrabold">{formatPrice(price)}</div>
                          {showMrpStrike && hasDiscount ? (
                            <div className="num truncate text-[10px] sm:text-[11px] text-slate-400 line-through">{formatPrice(mrp)}</div>
                          ) : null}
                        </div>
                        {outOfStock ? (
                          <button type="button" disabled aria-label={`${displayName} out of stock`} className="grid size-7 sm:size-8 shrink-0 place-items-center rounded-lg border border-slate-200 bg-slate-100 text-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-500 cursor-not-allowed">
                            <ShoppingCart size={13} className="opacity-60" />
                          </button>
                        ) : count > 0 ? (
                          <div className="inline-flex h-7 sm:h-8 shrink-0 items-center rounded-lg bg-[#2563eb] px-0.5 sm:px-1 text-white text-[11px] sm:text-xs font-bold">
                            <button type="button" onClick={() => decItem(item)} className="px-0.5 sm:px-1 cursor-pointer"><Minus size={11} /></button>
                            <span className="num px-0.5 sm:px-1">{count}</span>
                            <button type="button" onClick={() => addItem(item)} className="px-0.5 sm:px-1 cursor-pointer"><Plus size={11} /></button>
                          </div>
                        ) : (
                          <button type="button" onClick={() => addItem(item)} className="grid size-7 sm:size-8 shrink-0 place-items-center rounded-lg border border-blue-200 bg-blue-50/50 text-[#2563eb] hover:bg-[#2563eb] hover:text-white cursor-pointer">
                            <ShoppingCart size={13} />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}

          {/* 3 CATEGORY PROMO BANNERS (Only shown when showBanners !== false) */}
          {showBanners && realCategories.length > 0 ? (
            <section className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {realCategories.slice(0, 3).map((cat, idx) => {
                const catImg = cat.image || allItems.find((i) => i.category === cat.name && productImageFor(i))?.image || null;
                const taglines = ["LEVEL UP YOUR SETUP", "SMARTER LIVING", "TOP PICKS"];
                const isLightCard = idx === 1;
                return (
                  <div
                    key={cat.name}
                    className={`group relative overflow-hidden ${appearance.cardRadiusClass} min-h-[210px] flex items-end p-6 ${
                      isLightCard ? "bg-slate-100 text-slate-900 border border-slate-200" : "bg-[#0f172a] text-white"
                    }`}
                  >
                    {catImg ? (
                      <img
                        src={catImg}
                        alt={cat.name}
                        className={`absolute inset-0 h-full w-full object-cover transition duration-300 group-hover:scale-105 ${
                          isLightCard ? "opacity-35" : "opacity-45"
                        }`}
                      />
                    ) : null}
                    <div
                      className={`absolute inset-0 ${
                        isLightCard
                          ? "bg-gradient-to-r from-white/95 via-white/75 to-transparent"
                          : "bg-gradient-to-r from-[#0f172a]/90 via-[#0f172a]/60 to-transparent"
                      }`}
                    />
                    <div className="relative z-10 space-y-2">
                      <div className={`text-[10px] font-bold uppercase tracking-[0.14em] ${isLightCard ? "text-slate-500" : "text-blue-300"}`}>
                        {taglines[idx % taglines.length]}
                      </div>
                      <h3 className="sf-display text-2xl font-extrabold">{cat.name}</h3>
                      <p className={`text-xs ${isLightCard ? "text-slate-600" : "text-slate-300"}`}>
                        {cat.count} product{cat.count === 1 ? "" : "s"} available
                      </p>
                      <button
                        type="button"
                        onClick={() => openCategory(cat.name)}
                        className="mt-2 inline-flex h-9 items-center gap-1.5 rounded-full bg-[#2563eb] px-4 text-xs font-bold text-white shadow-sm hover:bg-[#1d4ed8] transition cursor-pointer"
                      >
                        Shop {cat.name} <ArrowRight size={13} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </section>
          ) : null}
        </main>
      )}

      {/* Deep Slate Tech Footer */}
      {showThemeFooter ? (
      <footer className="mt-14 bg-[#0f172a] text-slate-300">
        <div className="mx-auto grid max-w-[1320px] gap-8 px-6 py-12 sm:grid-cols-2 lg:grid-cols-4 text-xs">
          <div className="space-y-2.5">
            <div className="sf-display text-lg font-extrabold text-white">{displayStoreName}</div>
            <p className="text-slate-400 leading-relaxed">{storeAddress || "Electronics, gadgets, and appliances with verified warranty."}</p>
            {hours ? <p className="text-slate-400">Hours: {hours}</p> : null}
          </div>
          <div className="space-y-2">
            <div className="font-bold text-white">Categories</div>
            {realCategories.slice(0, 5).map((c) => (
              <button key={c.name} type="button" onClick={() => openCategory(c.name)} className="block text-slate-400 hover:text-white cursor-pointer">
                {c.name}
              </button>
            ))}
          </div>
          <div className="space-y-2">
            <div className="font-bold text-white">Support</div>
            <button type="button" onClick={onOpenOrders} className="block text-slate-400 hover:text-white cursor-pointer">Track Order</button>
            <button type="button" onClick={onOpenContactModal} className="block text-slate-400 hover:text-white cursor-pointer">Help Center</button>
          </div>
          <div className="space-y-2">
            <div className="font-bold text-white">Account</div>
            <button type="button" onClick={signedIn ? onOpenOrders : onOpenLogin} className="block text-slate-400 hover:text-white cursor-pointer">
              {signedIn ? "My Profile & Orders" : "Sign In / Account"}
            </button>
            <button type="button" onClick={onOpenCart} className="block text-slate-400 hover:text-white cursor-pointer">Cart ({totalItemsCount})</button>
          </div>
        </div>
        <div className="border-t border-slate-800 py-4 text-center text-[11px] text-slate-500">
          © {new Date().getFullYear()} {displayStoreName}. All rights reserved.
        </div>
      </footer>
      ) : null}
    </div>
  );
}
