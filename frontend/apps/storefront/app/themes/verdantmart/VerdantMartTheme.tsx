"use client";

import {
  ArrowRight,
  Ban,
  ChevronDown,
  Clock,
  Eye,
  Globe,
  Heart,
  HelpCircle,
  Home,
  LayoutGrid,
  Menu,
  Minus,
  Moon,
  Percent,
  Plus,
  Search,
  ShoppingBasket,
  ShoppingCart,
  Sun,
  Tag,
  Truck,
  User,
  X,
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

export function VerdantMartTheme(props: ThemeLayoutProps) {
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
    deliveryPromiseLabel,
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
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [catDropdownOpen, setCatDropdownOpen] = useState(false);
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
  const hero = cfg.hero ?? {};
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
  const deliveryEta = String(
    deliveryPromiseLabel || cfg.delivery?.estimatedDeliveryTime || cfg.basics?.deliveryEta || "Delivery in 30–60 min",
  );

  const effectiveView = query.trim() !== "" && subView === "home" ? "shop" : subView;

  function openCategory(cat: string) {
    setActiveCategory(cat);
    setSelectedProduct(null);
    setSubView("shop");
    setCatDropdownOpen(false);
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

  // Split store name for dual-tone FreshMart wordmark
  const nameWords = displayStoreName.trim().split(/\s+/);
  const firstWord = nameWords[0] || "Verdant";
  const restWords = nameWords.slice(1).join(" ");

  const heroImage =
    hero.bannerImageUrl ||
    allItems.find((i) => productImageFor(i))?.image ||
    null;

  const promoCat1 = realCategories[0];
  const promoCat2 = realCategories[1];

  // Category-grouped shelves for Home (Image 8)
  const categoryShelves = useMemo(() => {
    return realCategories
      .slice(0, 4)
      .map((cat) => ({
        cat,
        products: allItems.filter((i) => (i.category || "General") === cat.name).slice(0, 6),
      }))
      .filter((s) => s.products.length > 0);
  }, [realCategories, allItems]);

  const headerSurfaceStyle = (() => {
    if (darkMode) return { className: "border-[#2A303C] bg-[#171A21] text-[#F3F5F8]", style: undefined as CSSProperties | undefined };
    if (appearance.topBarStyle === "dark") return { className: "border-slate-800 bg-[#0f172a] text-white", style: undefined };
    if (appearance.topBarStyle === "branded") return { className: "border-black/10 text-white", style: { backgroundColor: brandPrimaryColor || "#16a34a" } };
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
            ? "bg-transparent text-slate-900"
            : "bg-white text-slate-900"
      }
    >
      {/* Main Header Bar */}
      <header
        className={`${stickyHeader ? "sticky top-0 z-30" : "relative z-20"} border-b ${appearance.headerShadowClass} ${headerSurfaceStyle.className}`}
        style={headerSurfaceStyle.style}
      >
        <div className={`mx-auto flex ${appearance.containerWidthClass} items-center justify-between gap-3 px-4 py-3 sm:px-6`}>
          {/* Left: Menu + Brand + Status Badge + Delivery Pill */}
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

            <button type="button" onClick={openHome} className="flex items-center gap-2.5 cursor-pointer">
              {logoUrl ? (
                <img src={logoUrl} alt={displayStoreName} className="size-9 rounded-xl object-contain" />
              ) : (
                <span className="grid size-9 place-items-center rounded-xl bg-[#16a34a] text-white shadow-xs">
                  <ShoppingBasket size={19} />
                </span>
              )}
              <span className="text-[20px] font-extrabold tracking-tight">
                <span className={headerIsDarkTone ? "text-white" : "text-slate-900"}>{firstWord}</span>
                {restWords ? (
                  <span className={appearance.topBarStyle === "branded" ? "text-white/90" : darkMode || appearance.topBarStyle === "dark" ? "text-[#4ADE80]" : "text-[#16a34a]"}>
                    {" "}{restWords}
                  </span>
                ) : null}
              </span>
            </button>

            <button
              type="button"
              onClick={onOpenAddressModal}
              className={`hidden xl:flex items-center gap-2 rounded-xl px-3 py-1.5 border text-left transition cursor-pointer ${
                darkMode
                  ? "bg-[#0F291A] border-[#1F4A2F] hover:bg-[#143723]"
                  : "bg-[#ecfdf5] border-[#d1fae5] hover:bg-[#d1fae5]/70"
              }`}
            >
              <Clock size={15} className={darkMode ? "text-[#4ADE80] shrink-0" : "text-[#16a34a] shrink-0"} />
              <div className="leading-tight max-w-[190px]">
                <div className={`text-[9px] font-bold uppercase tracking-wider ${darkMode ? "text-[#9BA4B5]" : "text-slate-500"}`}>
                  {deliveryEta}
                </div>
                <div className={`truncate text-[11.5px] font-bold ${darkMode ? "text-[#F3F5F8]" : "text-slate-800"}`}>
                  {selectedAddressLabel || "Select delivery address"}
                </div>
              </div>
            </button>
          </div>

          {/* Center: Combined Category Select + Search Input + Animated Placeholder */}
          {appearance.showSearchBar ? (
            <div
              className={`hidden md:flex flex-1 max-w-2xl items-stretch overflow-hidden ${appearance.inputRadiusClass} border shadow-2xs focus-within:border-[#22C55E] ${
                darkMode ? "border-[#2A303C] bg-[#1F242E]" : "border-slate-200 bg-white"
              }`}
            >
              <select
                value={activeCategory}
                onChange={(e) => openCategory(e.target.value)}
                aria-label="Filter category"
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
                  terms={searchTerms || "Fruits, Vegetables, Dairy, Snacks"}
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
                className="grid w-11 place-items-center bg-[#16a34a] text-white hover:bg-[#15803d] transition cursor-pointer"
              >
                <Search size={16} />
              </button>
            </div>
          ) : (
            <div className="flex-1" />
          )}

          {/* Right: Language + Dark Toggle + Account + Green Cart Pill */}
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
              className={`flex items-center gap-2 rounded-xl bg-[#16a34a] px-3 py-2 text-white shadow-xs hover:bg-[#15803d] transition cursor-pointer ${cartBadgePop ? "sf-cart-pop" : ""}`}
            >
              <div className="relative">
                <ShoppingCart size={17} />
                <span className="num absolute -top-2 -right-2 grid size-4 place-items-center rounded-full bg-[#f97316] text-[9.5px] font-extrabold text-white">
                  {totalItemsCount}
                </span>
              </div>
              <div className="hidden sm:block text-left leading-tight pl-1">
                <div className="text-[9.5px] text-emerald-100">{tStorefront(langCode, "cart")}</div>
                <div className="num text-xs font-extrabold">{formatPrice(grandTotalPaise)}</div>
              </div>
            </button>
          </div>
        </div>

        {/* Category Navigation Sub-Bar */}
        <div className={`border-t ${headerIsDarkTone ? "border-white/10" : "border-slate-100"}`}>
          <div className={`mx-auto flex ${appearance.containerWidthClass} items-center gap-2 overflow-x-auto px-4 py-2 sm:px-6 no-scrollbar`}>
            <div className="relative shrink-0">
              <button
                type="button"
                onClick={() => setCatDropdownOpen((v) => !v)}
                className="inline-flex h-9 items-center gap-2 rounded-xl bg-[#16a34a] px-3.5 text-xs font-bold text-white hover:bg-[#15803d] cursor-pointer"
              >
                <LayoutGrid size={14} />
                {tStorefront(langCode, "allCategories")}
                <ChevronDown size={13} />
              </button>
              {catDropdownOpen ? (
                <div className="absolute left-0 top-11 z-40 w-56 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xl">
                  <button
                    type="button"
                    onClick={() => openCategory("All")}
                    className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-[#ecfdf5] hover:text-[#15803d] cursor-pointer"
                  >
                    <span>All Products</span>
                    <span className="text-slate-400">{allItems.length}</span>
                  </button>
                  {realCategories.map((c) => (
                    <button
                      key={c.name}
                      type="button"
                      onClick={() => openCategory(c.name)}
                      className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-[#ecfdf5] hover:text-[#15803d] cursor-pointer"
                    >
                      <span className="truncate">{c.name}</span>
                      <span className="text-slate-400">{c.count}</span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>

            <button
              type="button"
              onClick={openHome}
              className={`inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition cursor-pointer ${
                effectiveView === "home"
                  ? "bg-[#ecfdf5] text-[#15803d]"
                  : headerIsDarkTone ? "text-white/80 hover:bg-white/10" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <Home size={13} />
              {tStorefront(langCode, "home")}
            </button>

            {realCategories.slice(0, 7).map((cat) => {
              const isAct = effectiveView === "shop" && activeCategory === cat.name;
              return (
                <button
                  key={cat.name}
                  type="button"
                  onClick={() => openCategory(cat.name)}
                  className={`inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition cursor-pointer ${
                    isAct
                      ? "bg-[#ecfdf5] text-[#15803d]"
                      : headerIsDarkTone ? "text-white/80 hover:bg-white/10" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                  }`}
                >
                  <Tag size={12} className="opacity-60" />
                  {cat.name}
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => openCategory("All")}
              className="inline-flex h-8.5 shrink-0 items-center gap-1 rounded-xl px-3 text-xs font-bold text-[#f97316] hover:bg-orange-50 cursor-pointer"
            >
              <Percent size={12} />
              {tStorefront(langCode, "deals")}
            </button>

            <button
              type="button"
              onClick={onOpenContactModal}
              className={`ml-auto inline-flex h-8.5 shrink-0 items-center gap-1 rounded-xl px-3 text-xs font-semibold cursor-pointer ${
                headerIsDarkTone ? "text-white/80 hover:bg-white/10" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <HelpCircle size={12} className="text-[#16a34a]" />
              {tStorefront(langCode, "helpCenter")}
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Drawer */}
      {mobileMenuOpen ? (
        <div className="fixed inset-0 z-50 flex bg-black/50 lg:hidden">
          <div className="flex h-full w-72 flex-col bg-white p-5 text-slate-900 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <span className="font-extrabold text-[#16a34a]">{displayStoreName}</span>
              <button type="button" onClick={() => setMobileMenuOpen(false)} className="p-1 cursor-pointer">
                <X size={18} />
              </button>
            </div>
            <div className="mt-4 space-y-1 overflow-y-auto flex-1">
              <button type="button" onClick={openHome} className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-xs font-bold hover:bg-[#ecfdf5]">
                <Home size={14} /> Home
              </button>
              {realCategories.map((c) => (
                <button
                  key={c.name}
                  type="button"
                  onClick={() => openCategory(c.name)}
                  className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-xs font-semibold hover:bg-[#ecfdf5]"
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
          themeVariant="freshmart"
          storeName={displayStoreName}
          brandPrimaryColor={brandPrimaryColor}
          product={selectedProduct}
          allProducts={items as CatalogItem[]}
          relatedItems={allItems.filter((i) => i.id !== selectedProduct.id && i.category === selectedProduct.category).slice(0, 8)}
          qtyInCart={qty[selectedProduct.id] ?? 0}
          totalCartCount={totalItemsCount}
          deliveryEtaLabel={deliveryPromiseLabel}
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
          themeVariant="freshmart"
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
        <main className={`mx-auto ${appearance.containerWidthClass} space-y-10 px-4 py-6 sm:px-6`}>
          {/* UNIVERSAL THEME-AWARE BANNERS (or Fallback Produce Hero when showBanners !== false & no custom banners) */}
          {showBanners && activeStoreBanners.length > 0 ? (
            <StorefrontBanners
              onlineSettings={onlineSettings}
              themeVariant="freshmart"
              brandPrimaryColor={brandPrimaryColor}
              cornerRadiusClass={appearance.cardRadiusClass}
              onCtaClick={() => openCategory("All")}
            />
          ) : showBanners ? (
            <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              <div className={`relative overflow-hidden ${appearance.cardRadiusClass} bg-[#14532d] lg:col-span-8 min-h-[320px] sm:min-h-[360px] flex items-center`}>
                {heroImage ? (
                  <img
                    src={heroImage}
                    alt={displayStoreName}
                    className="absolute inset-0 h-full w-full object-cover opacity-55"
                  />
                ) : null}
                <div className="absolute inset-0 bg-gradient-to-r from-[#052e16]/90 via-[#052e16]/65 to-transparent" />
                <div className="relative z-10 max-w-lg p-7 sm:p-10 space-y-4">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[#f97316] px-3 py-1 text-[11px] font-bold text-white shadow-xs">
                    <Percent size={12} />
                    Fresh Deals This Week
                  </span>
                  <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-emerald-200">
                    FRESH EVERY DAY
                  </div>
                  <h1 className="text-3xl sm:text-[42px] font-extrabold leading-[1.1] tracking-tight text-white">
                    {hero.headline || "Farm-fresh groceries delivered to your door"}
                  </h1>
                  <p className="text-sm text-emerald-50/90 leading-relaxed">
                    {hero.subheadline || "Fruits, vegetables, dairy and pantry staples at supermarket prices — picked fresh, delivered fast."}
                  </p>
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => openCategory("All")}
                      className="inline-flex h-11 items-center gap-2 rounded-xl bg-[#f97316] px-5 text-xs font-bold text-white shadow-md hover:bg-[#ea580c] transition cursor-pointer"
                    >
                      {tStorefront(langCode, "shopNow")} <ArrowRight size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => openCategory("All")}
                      className="inline-flex h-11 items-center rounded-xl bg-white px-5 text-xs font-bold text-slate-900 shadow-sm hover:bg-slate-50 transition cursor-pointer"
                    >
                      Weekly Deals
                    </button>
                  </div>
                </div>
              </div>

              {/* Right 2 Stacked Category Promo Cards */}
              <div className="grid grid-cols-2 gap-4 lg:col-span-4 lg:grid-cols-1">
                {[promoCat1, promoCat2].map((cat, idx) => {
                  if (!cat) return null;
                  const catImg = cat.image || allItems.find((i) => i.category === cat.name && productImageFor(i))?.image || null;
                  return (
                    <button
                      key={cat.name}
                      type="button"
                      onClick={() => openCategory(cat.name)}
                      className={`group relative overflow-hidden ${appearance.cardRadiusClass} border min-h-[168px] text-left cursor-pointer ${
                        darkMode ? "border-[#2A303C] bg-[#171A21]" : "border-slate-200/80 bg-[#f8fafc]"
                      }`}
                    >
                      {catImg ? (
                        <img src={catImg} alt={cat.name} className="absolute inset-0 h-full w-full object-cover transition duration-300 group-hover:scale-105" />
                      ) : null}
                      <div
                        className={`absolute inset-0 bg-gradient-to-t ${
                          darkMode
                            ? "from-[#0E1015]/95 via-[#171A21]/80 to-[#171A21]/20"
                            : "from-white/95 via-white/75 to-white/10"
                        }`}
                      />
                      <div className="relative z-10 flex h-full flex-col justify-end p-5">
                        <span className={`text-[10px] font-bold uppercase tracking-[0.12em] ${idx === 0 ? (darkMode ? "text-[#4ADE80]" : "text-[#16a34a]") : "text-[#fb923c]"}`}>
                          {idx === 0 ? "PICKED THIS MORNING" : "FRESH DAILY"}
                        </span>
                        <div className={`mt-0.5 text-lg font-extrabold ${darkMode ? "text-[#F3F5F8]" : "text-slate-900"}`}>{cat.name}</div>
                        <span className={`mt-1 inline-flex items-center gap-1 text-xs font-bold ${idx === 0 ? (darkMode ? "text-[#4ADE80]" : "text-[#16a34a]") : "text-[#fb923c]"}`}>
                          Shop {cat.name} <ArrowRight size={13} />
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          ) : null}

          {/* SHOP BY CATEGORY: Circular Photo Tiles */}
          {realCategories.length > 0 ? (
            <section className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-lg font-extrabold text-slate-900 dark:text-white">
                  <ShoppingBasket size={19} className="text-[#16a34a]" />
                  {tStorefront(langCode, "shopByCategory")}
                </h2>
                <button
                  type="button"
                  onClick={() => openCategory("All")}
                  className="inline-flex items-center gap-1 text-xs font-bold text-[#16a34a] hover:underline cursor-pointer"
                >
                  {tStorefront(langCode, "viewAll")} <ArrowRight size={13} />
                </button>
              </div>
              <div className="flex gap-5 overflow-x-auto pb-2 no-scrollbar">
                {realCategories.slice(0, 10).map((cat) => {
                  const catImg = cat.image || allItems.find((i) => i.category === cat.name && productImageFor(i))?.image || null;
                  return (
                    <button
                      key={cat.name}
                      type="button"
                      onClick={() => openCategory(cat.name)}
                      className="group flex w-24 shrink-0 flex-col items-center gap-2 text-center cursor-pointer"
                    >
                      <div className="size-20 overflow-hidden rounded-full border border-slate-200 bg-slate-100 shadow-2xs transition group-hover:scale-105 group-hover:border-[#16a34a]">
                        {catImg ? (
                          <img src={catImg} alt={cat.name} className="h-full w-full object-cover" />
                        ) : (
                          <div className="grid h-full w-full place-items-center bg-[#ecfdf5] text-[#16a34a] font-bold text-lg">
                            {cat.name.slice(0, 1)}
                          </div>
                        )}
                      </div>
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 line-clamp-1">
                        {cat.name}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          ) : null}

          {/* CUSTOM COLLECTIONS */}
          {resolvedCollections.map((col) => (
            <section key={col.id} className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">{col.name}</h2>
                  {col.description ? <p className="text-xs text-slate-500">{col.description}</p> : null}
                </div>
                <button
                  type="button"
                  onClick={() => openCategory("All")}
                  className="inline-flex items-center gap-1 text-xs font-bold text-[#16a34a] hover:underline cursor-pointer"
                >
                  {tStorefront(langCode, "viewAll")} <ArrowRight size={13} />
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2 sm:gap-3.5 sm:grid-cols-3 lg:grid-cols-6">
                {col.items.slice(0, 6).map((item) => {
                  const img = productImageFor(item);
                  const count = qty[item.id] ?? 0;
                  const price = item.selling_price_paise ?? 0;
                  const mrp = item.mrp_paise ?? 0;
                  const hasDiscount = mrp > price && price > 0;
                  const pct = hasDiscount ? Math.round(((mrp - price) / mrp) * 100) : 0;
                  const outOfStock = item.in_stock === false || item.is_available === false;
                  const isFav = wishlistIds.includes(item.id);
                  const displayName = localizeProductName(item, langCode);
                  return (
                    <div
                      key={item.id}
                      className={`group flex flex-col justify-between ${appearance.cardRadiusClass} p-1.5 sm:p-2.5 transition ${appearance.cardStyleClass}`}
                    >
                      <div>
                        <div className={`relative ${appearance.imageAspectClass} w-full overflow-hidden rounded-xl ${darkMode ? "bg-[#1F242E]" : "bg-slate-100"}`}>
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
                          ) : showDiscountBadge && pct >= 1 ? (
                            <span className="absolute left-2 top-2 rounded-md bg-[#f97316] px-1.5 py-0.5 text-[10px] font-extrabold text-white">
                              {pct}% OFF
                            </span>
                          ) : null}
                          {showWishlist ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onToggleWishlist(item.id);
                              }}
                              aria-label={isFav ? "Remove from wishlist" : "Add to wishlist"}
                              className="absolute right-2 top-2 z-20 grid size-7 place-items-center rounded-full bg-white/95 text-slate-700 shadow-sm cursor-pointer"
                            >
                              <Heart size={12} className={isFav ? "fill-rose-500 text-rose-500" : ""} />
                            </button>
                          ) : null}
                        </div>
                        <div className={`mt-2.5 space-y-0.5 transition duration-200 ${outOfStock ? "opacity-60" : ""}`}>
                          <div className="text-[11px] text-slate-400 truncate">{item.unit_short || "1 unit"}</div>
                          <button type="button" onClick={() => showQuickViewModal && openProduct(item)} className="block w-full truncate text-left text-xs font-bold text-slate-900 dark:text-white hover:underline cursor-pointer">
                            {displayName}
                          </button>
                          {item.is_returnable === false ? (
                            <span
                              title="Not eligible for return or refund"
                              className={`mt-0.5 inline-flex items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-[9px] font-bold leading-tight ${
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
                      <div className="mt-2.5 sm:mt-3 flex items-end justify-between gap-1 sm:gap-1.5 min-w-0">
                        <div className={`min-w-0 leading-tight transition duration-200 ${outOfStock ? "opacity-60" : ""}`}>
                          {showMrpStrike && hasDiscount ? (
                            <div className="num truncate text-[9.5px] sm:text-[10.5px] text-slate-400 line-through">{formatPrice(mrp)}</div>
                          ) : null}
                          <div className={`num truncate text-[12px] sm:text-sm font-extrabold ${hasDiscount ? "text-[#f97316]" : "text-slate-900 dark:text-white"}`}>
                            {formatPrice(price)}
                          </div>
                        </div>
                        {outOfStock ? (
                          <button type="button" disabled className="inline-flex h-7 sm:h-8 shrink-0 items-center rounded-lg border border-slate-200 bg-slate-100 px-2 text-[10px] font-semibold text-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-500 cursor-not-allowed">
                            {tStorefront(langCode, "soldOut")}
                          </button>
                        ) : count > 0 ? (
                          <div className="inline-flex h-7 sm:h-8 shrink-0 items-center rounded-lg bg-[#16a34a] px-0.5 sm:px-1 text-white text-[11px] sm:text-xs font-bold">
                            <button type="button" onClick={() => decItem(item)} className="px-0.5 sm:px-1 cursor-pointer"><Minus size={11} /></button>
                            <span className="num px-0.5 sm:px-1">{count}</span>
                            <button type="button" onClick={() => addItem(item)} className="px-0.5 sm:px-1 cursor-pointer"><Plus size={11} /></button>
                          </div>
                        ) : (
                          <button type="button" onClick={() => addItem(item)} className="inline-flex h-7 sm:h-8 shrink-0 items-center gap-0.5 sm:gap-1 rounded-lg border border-[#16a34a] bg-white px-1.5 sm:px-2.5 text-[10.5px] sm:text-xs font-bold text-[#16a34a] hover:bg-[#16a34a] hover:text-white cursor-pointer">
                            <Plus size={11} className="sm:size-3" /> {tStorefront(langCode, "add")}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}

          {/* CATEGORY-GROUPED 6-COLUMN PRODUCT ROWS */}
          {categoryShelves.map(({ cat, products }) => {
            const catThumb = cat.image || productImageFor(products[0]);
            return (
              <section key={cat.name} className="space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    {catThumb ? (
                      <img src={catThumb} alt={cat.name} className="size-8 rounded-full object-cover border border-slate-200" />
                    ) : null}
                    <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">{cat.name}</h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => openCategory(cat.name)}
                    className="inline-flex items-center gap-1 text-xs font-bold text-[#16a34a] hover:underline cursor-pointer"
                  >
                    {tStorefront(langCode, "viewAll")} <ArrowRight size={13} />
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-2 sm:gap-3.5 sm:grid-cols-3 lg:grid-cols-6">
                  {products.map((item) => {
                    const img = productImageFor(item);
                    const count = qty[item.id] ?? 0;
                    const price = item.selling_price_paise ?? 0;
                    const mrp = item.mrp_paise ?? 0;
                    const hasDiscount = mrp > price && price > 0;
                    const pct = hasDiscount ? Math.round(((mrp - price) / mrp) * 100) : 0;
                    const outOfStock = item.in_stock === false || item.is_available === false;
                    const isFav = wishlistIds.includes(item.id);
                    const displayName = localizeProductName(item, langCode);

                    return (
                      <div
                        key={item.id}
                        className={`group flex flex-col justify-between ${appearance.cardRadiusClass} p-1.5 sm:p-2.5 transition ${appearance.cardStyleClass}`}
                      >
                        <div>
                          <div className={`relative ${appearance.imageAspectClass} w-full overflow-hidden rounded-xl ${darkMode ? "bg-[#1F242E]" : "bg-slate-100"}`}>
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
                            ) : showDiscountBadge && pct >= 1 ? (
                              <span className="absolute left-2 top-2 rounded-md bg-[#f97316] px-1.5 py-0.5 text-[10px] font-extrabold text-white shadow-xs">
                                {pct}% OFF
                              </span>
                            ) : null}
                            <div className="absolute right-2 top-2 z-20 flex flex-col gap-1">
                              {showWishlist ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onToggleWishlist(item.id);
                                  }}
                                  aria-label={isFav ? `Remove ${displayName} from wishlist` : `Save ${displayName} to wishlist`}
                                  className="grid size-7 place-items-center rounded-full bg-white/95 text-slate-700 shadow-sm cursor-pointer"
                                >
                                  <Heart size={12} className={isFav ? "fill-rose-500 text-rose-500" : ""} />
                                </button>
                              ) : null}
                              {showQuickViewModal ? (
                                <button
                                  type="button"
                                  onClick={() => openProduct(item)}
                                  aria-label={`Quick view ${displayName}`}
                                  className="grid size-7 place-items-center rounded-full bg-white text-slate-700 shadow-sm opacity-0 transition group-hover:opacity-100 cursor-pointer"
                                >
                                  <Eye size={13} />
                                </button>
                              ) : null}
                            </div>
                          </div>

                          <div className={`mt-2.5 space-y-0.5 transition duration-200 ${outOfStock ? "opacity-60" : ""}`}>
                            <div className="text-[11px] text-slate-400 truncate">{item.unit_short || "1 unit"}</div>
                            <button
                              type="button"
                              onClick={() => {
                                if (showQuickViewModal) openProduct(item);
                              }}
                              className={`block w-full truncate text-left text-xs font-bold text-slate-900 dark:text-white ${
                                showQuickViewModal ? "hover:underline cursor-pointer" : "cursor-default"
                              }`}
                            >
                              {displayName}
                            </button>
                            {item.is_returnable === false ? (
                              <span
                                title="Not eligible for return or refund"
                                className={`mt-0.5 inline-flex items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-[9px] font-bold leading-tight ${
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

                        <div className="mt-2.5 sm:mt-3 flex items-end justify-between gap-1 sm:gap-1.5 min-w-0">
                          <div className={`min-w-0 leading-tight transition duration-200 ${outOfStock ? "opacity-60" : ""}`}>
                            {showMrpStrike && hasDiscount ? (
                              <div className="num truncate text-[9.5px] sm:text-[10.5px] text-slate-400 line-through">{formatPrice(mrp)}</div>
                            ) : null}
                            <div className={`num truncate text-[12px] sm:text-sm font-extrabold ${hasDiscount ? "text-[#f97316]" : "text-slate-900 dark:text-white"}`}>
                              {formatPrice(price)}
                            </div>
                          </div>

                          <div className="relative shrink-0">
                            {recentlyAddedId === item.id ? (
                              <span className="sf-fly-plus pointer-events-none absolute -top-6 right-1 z-20 rounded-full bg-[#16a34a] px-2 py-0.5 text-[10px] font-extrabold text-white shadow-md">
                                +1
                              </span>
                            ) : null}
                            {outOfStock ? (
                              <button
                                type="button"
                                disabled
                                className="inline-flex h-7 sm:h-8 items-center rounded-lg border border-slate-200 bg-slate-100 px-2 text-[10px] font-semibold text-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-500 cursor-not-allowed"
                              >
                                {tStorefront(langCode, "soldOut")}
                              </button>
                            ) : count > 0 ? (
                              <div className={`inline-flex h-7 sm:h-8 items-center rounded-lg bg-[#16a34a] px-0.5 sm:px-1 text-white text-[11px] sm:text-xs font-bold ${recentlyAddedId === item.id ? "sf-cart-pop" : ""}`}>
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
                                className={`inline-flex h-7 sm:h-8 items-center gap-0.5 sm:gap-1 rounded-lg border px-1.5 sm:px-2.5 text-[10.5px] sm:text-xs font-bold transition active:scale-95 cursor-pointer ${
                                  darkMode
                                    ? "border-[#22C55E] bg-[#0F291A] text-[#4ADE80] hover:bg-[#16a34a] hover:text-white"
                                    : "border-[#16a34a] bg-white text-[#16a34a] hover:bg-[#16a34a] hover:text-white"
                                }`}
                              >
                                <Plus size={11} className="sm:size-3" /> {tStorefront(langCode, "add")}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </main>
      )}

      {/* Deep Forest Green Supermarket Footer */}
      {showThemeFooter ? (
      <footer className="mt-12 bg-[#14532d] text-emerald-100">
        <div className="mx-auto grid max-w-[1320px] gap-8 px-6 py-12 sm:grid-cols-2 lg:grid-cols-4 text-xs">
          <div className="space-y-2.5">
            <div className="text-lg font-extrabold text-white">{displayStoreName}</div>
            <p className="text-emerald-200/80 leading-relaxed">{storeAddress || "Fresh organic groceries & daily supermarket essentials."}</p>
            {hours ? <p className="text-emerald-200/80">Hours: {hours}</p> : null}
          </div>
          <div className="space-y-2">
            <div className="font-bold text-white">Shop</div>
            <button type="button" onClick={() => openCategory("All")} className="block hover:text-white cursor-pointer">All Categories</button>
            {realCategories.slice(0, 4).map((c) => (
              <button key={c.name} type="button" onClick={() => openCategory(c.name)} className="block hover:text-white cursor-pointer">
                {c.name}
              </button>
            ))}
          </div>
          <div className="space-y-2">
            <div className="font-bold text-white">Customer Care</div>
            <button type="button" onClick={onOpenOrders} className="block hover:text-white cursor-pointer">Track Order</button>
            <button type="button" onClick={onOpenContactModal} className="block hover:text-white cursor-pointer">Help Center</button>
          </div>
          <div className="space-y-2">
            <div className="font-bold text-white">Account</div>
            <button type="button" onClick={signedIn ? onOpenOrders : onOpenLogin} className="block hover:text-white cursor-pointer">
              {signedIn ? "My Profile & Orders" : "Sign In / Account"}
            </button>
            <button type="button" onClick={onOpenCart} className="block hover:text-white cursor-pointer">View Cart ({totalItemsCount})</button>
          </div>
        </div>
        <div className="border-t border-emerald-800/70 py-4 text-center text-[11px] text-emerald-200/70">
          © {new Date().getFullYear()} {displayStoreName}. All rights reserved.
        </div>
      </footer>
      ) : null}
    </div>
  );
}
