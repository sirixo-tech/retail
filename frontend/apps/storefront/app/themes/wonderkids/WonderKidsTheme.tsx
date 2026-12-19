"use client";

import {
  ArrowRight,
  Baby,
  Ban,
  BookOpen,
  Eye,
  Gift,
  Globe,
  Heart,
  HelpCircle,
  Home,
  LayoutGrid,
  Mail,
  Menu,
  Minus,
  Moon,
  Plus,
  Puzzle,
  Search,
  Shirt,
  ShoppingCart,
  Smile,
  Star,
  Sun,
  User,
  Utensils,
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

const KIDS_WORDMARK_COLORS = ["#7c5cfa", "#ec4899", "#f59e0b", "#10b981", "#3b82f6", "#8b5cf6"];
const KIDS_CAT_TONES = [
  "bg-[#efe7ff] text-[#6d4aff]",
  "bg-[#ffe4f1] text-[#db2777]",
  "bg-[#e7f8ef] text-[#059669]",
  "bg-[#fff1d6] text-[#d97706]",
  "bg-[#e7f1ff] text-[#2563eb]",
  "bg-[#ffe8dc] text-[#ea580c]",
  "bg-[#f3e8ff] text-[#7c3aed]",
  "bg-[#e6fbf3] text-[#0f9f6e]",
];
const KIDS_ICONS = [Baby, Puzzle, BookOpen, Shirt, Utensils, Sun, Gift, Smile];

export function WonderKidsTheme(props: ThemeLayoutProps) {
  const {
    displayStoreName,
    logoUrl,
    brandPrimaryColor,
    onlineSettings,
    storeAddress,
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
    newsletterEmail,
    setNewsletterEmail,
    onSubscribeNewsletter,
    newsletterSubscribed,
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

  const heroImage =
    hero.bannerImageUrl ||
    allItems.find((i) => productImageFor(i))?.image ||
    null;

  const headlineFull = String(hero.headline || "Play That Grows With Them").trim();
  const headlineParts = headlineFull.split(" ");
  const headlineTop = headlineParts.slice(0, Math.ceil(headlineParts.length / 2)).join(" ");
  const headlineAccent = headlineParts.slice(Math.ceil(headlineParts.length / 2)).join(" ");

  const headerSurfaceStyle = (() => {
    if (darkMode) return { className: "border-[#2A303C] bg-[#171A21] text-[#F3F5F8]", style: undefined as CSSProperties | undefined };
    if (appearance.topBarStyle === "dark") return { className: "border-slate-800 bg-[#0f172a] text-white", style: undefined };
    if (appearance.topBarStyle === "branded") return { className: "border-black/10 text-white", style: { backgroundColor: brandPrimaryColor || "#7c5cfa" } };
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
            ? "bg-transparent text-[#1e1b4b]"
            : "bg-[#fffaf6] text-[#1e1b4b]"
      }
    >
      {/* Main Header + Multicolor Wordmark + Pill Search */}
      <header
        className={`${stickyHeader ? "sticky top-0 z-30" : "relative z-20"} border-b ${appearance.headerShadowClass} ${headerSurfaceStyle.className}`}
        style={headerSurfaceStyle.style}
      >
        <div className={`mx-auto flex ${appearance.containerWidthClass} items-center justify-between gap-4 px-4 py-3 sm:px-6`}>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open menu"
              className={`grid size-9 place-items-center rounded-full lg:hidden cursor-pointer ${
                headerIsDarkTone ? "text-white hover:bg-white/10" : "text-slate-700 hover:bg-purple-50"
              }`}
            >
              <Menu size={20} />
            </button>

            <button type="button" onClick={openHome} className="flex items-center gap-2 text-left cursor-pointer">
              {logoUrl ? (
                <img src={logoUrl} alt={displayStoreName} className="size-9 rounded-xl object-contain" />
              ) : null}
              <div className="leading-none">
                <div className="sf-display text-[22px] font-extrabold tracking-tight uppercase">
                  {displayStoreName.split("").map((ch, idx) => (
                    <span
                      key={idx}
                      style={{
                        color:
                          appearance.topBarStyle === "branded"
                            ? "#ffffff"
                            : KIDS_WORDMARK_COLORS[idx % KIDS_WORDMARK_COLORS.length],
                      }}
                    >
                      {ch}
                    </span>
                  ))}
                </div>
                <div className={`text-[10px] font-bold tracking-wide ${headerIsDarkTone ? "text-white/80" : "text-[#7c5cfa]"}`}>
                  for happy little ones
                </div>
              </div>
            </button>
          </div>

          {/* Pill Search Bar with Animated Placeholder */}
          {appearance.showSearchBar ? (
            <div
              className={`hidden md:flex flex-1 max-w-xl items-center rounded-full border pl-4 pr-1.5 py-1 shadow-2xs focus-within:border-[#8B5CF6] ${
                darkMode ? "border-[#2A303C] bg-[#1F242E]" : "border-slate-200 bg-white"
              }`}
            >
              <div className="relative flex-1 flex items-center">
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  aria-label={tStorefront(langCode, "search")}
                  className={`h-8.5 w-full bg-transparent text-xs outline-none ${
                    darkMode ? "text-[#F3F5F8]" : "text-slate-800"
                  }`}
                />
                <AnimatedSearchPlaceholder
                  visible={!query}
                  terms={searchTerms || "Toys, Baby Gear, Clothing, Gifts"}
                  transition={searchTransition}
                  prefix={tStorefront(langCode, "searchFor")}
                  darkMode={darkMode}
                  className="text-xs"
                />
              </div>
              <button
                type="button"
                onClick={() => setSubView("shop")}
                aria-label={tStorefront(langCode, "search")}
                className="grid size-8.5 place-items-center rounded-full bg-[#7c5cfa] text-white hover:bg-[#6d4aff] transition cursor-pointer"
              >
                <Search size={14} />
              </button>
            </div>
          ) : (
            <div className="flex-1" />
          )}

          {/* Language, Dark Toggle, Account & Cart Icons */}
          <div className="flex items-center gap-3 shrink-0">
            {showLanguageSwitcher ? (
              <div
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 h-8.5 text-xs font-bold ${
                  headerIsDarkTone
                    ? "border-white/20 bg-white/10 text-white"
                    : "border-purple-200 bg-purple-50/70 text-[#6d4aff]"
                }`}
              >
                <Globe size={12} className="opacity-75 shrink-0 hidden sm:inline" />
                <select
                  value={langCode}
                  onChange={(e) => setSelectedLanguage(e.target.value)}
                  aria-label="Language"
                  className="bg-transparent text-xs font-bold outline-none cursor-pointer"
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
                className={`flex flex-col items-center text-[10.5px] font-bold cursor-pointer ${
                  headerIsDarkTone ? "text-amber-300 hover:text-amber-200" : "text-slate-600 hover:text-[#7c5cfa]"
                }`}
              >
                {darkMode ? <Sun size={18} /> : <Moon size={18} />}
                <span>{darkMode ? "Light" : "Dark"}</span>
              </button>
            ) : null}

            <button
              type="button"
              onClick={signedIn ? onOpenOrders : onOpenLogin}
              className={`flex flex-col items-center text-[10.5px] font-bold cursor-pointer ${
                headerIsDarkTone ? "text-white hover:opacity-80" : "text-slate-600 hover:text-[#7c5cfa]"
              }`}
            >
              <User size={19} />
              <span>{signedIn ? tStorefront(langCode, "profile") : tStorefront(langCode, "signIn")}</span>
            </button>

            <button
              type="button"
              onClick={onOpenCart}
              className={`relative flex flex-col items-center text-[10.5px] font-bold cursor-pointer ${
                headerIsDarkTone ? "text-white hover:opacity-80" : "text-slate-600 hover:text-[#7c5cfa]"
              }`}
            >
              <div className={`relative ${cartBadgePop ? "sf-cart-pop" : ""}`}>
                <ShoppingCart size={19} />
                <span className="num absolute -top-2 -right-2.5 grid size-4.5 place-items-center rounded-full bg-[#ec4899] text-[9.5px] font-extrabold text-white">
                  {totalItemsCount}
                </span>
              </div>
              <span>{tStorefront(langCode, "cart")}</span>
            </button>
          </div>
        </div>

        {/* Horizontal Icon Category Nav Bar + Yellow Deals Pill */}
        <div className={`border-t ${headerIsDarkTone ? "border-white/10" : "border-slate-100"}`}>
          <div className={`mx-auto flex ${appearance.containerWidthClass} items-center justify-center gap-2 overflow-x-auto px-4 py-2 sm:px-6 no-scrollbar`}>
            <button
              type="button"
              onClick={openHome}
              className={`inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                effectiveView === "home"
                  ? headerIsDarkTone ? "border-white text-white" : "border-[#7c5cfa] text-[#7c5cfa]"
                  : headerIsDarkTone ? "border-transparent text-white/80 hover:text-white" : "border-transparent text-slate-600 hover:text-[#7c5cfa]"
              }`}
            >
              <Home size={14} />
              {tStorefront(langCode, "home")}
            </button>

            {realCategories.slice(0, 7).map((cat, idx) => {
              const Icon = KIDS_ICONS[idx % KIDS_ICONS.length];
              const isAct = effectiveView === "shop" && activeCategory === cat.name;
              return (
                <button
                  key={cat.name}
                  type="button"
                  onClick={() => openCategory(cat.name)}
                  className={`inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                    isAct
                      ? headerIsDarkTone ? "border-white text-white" : "border-[#7c5cfa] text-[#7c5cfa]"
                      : headerIsDarkTone ? "border-transparent text-white/80 hover:text-white" : "border-transparent text-slate-600 hover:text-[#7c5cfa]"
                  }`}
                >
                  <Icon size={14} />
                  {cat.name}
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => openCategory("All")}
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#fef3c7] px-3.5 py-1 text-xs font-extrabold text-[#b45309] hover:bg-[#fde68a] transition cursor-pointer"
            >
              <Star size={12} className="fill-[#ec4899] text-[#ec4899]" />
              {tStorefront(langCode, "deals")}
            </button>

            <button
              type="button"
              onClick={onOpenContactModal}
              className={`inline-flex shrink-0 items-center gap-1 px-3 py-1.5 text-xs font-bold cursor-pointer ${
                headerIsDarkTone ? "text-white/80 hover:text-white" : "text-slate-600 hover:text-[#7c5cfa]"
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
          <div className="flex h-full w-72 flex-col bg-[#fffaf6] p-5 text-[#1e1b4b] shadow-2xl">
            <div className="flex items-center justify-between border-b border-purple-100 pb-3">
              <span className="sf-display font-extrabold text-[#7c5cfa]">{displayStoreName}</span>
              <button type="button" onClick={() => setMobileMenuOpen(false)} className="p-1 cursor-pointer">
                <X size={18} />
              </button>
            </div>
            <div className="mt-4 space-y-1 overflow-y-auto flex-1">
              <button type="button" onClick={openHome} className="flex w-full items-center gap-2 rounded-full px-3.5 py-2.5 text-xs font-bold hover:bg-purple-50">
                <Home size={14} /> Home
              </button>
              {realCategories.map((c) => (
                <button
                  key={c.name}
                  type="button"
                  onClick={() => openCategory(c.name)}
                  className="flex w-full items-center justify-between rounded-full px-3.5 py-2.5 text-xs font-bold hover:bg-purple-50"
                >
                  <span>{c.name}</span>
                  <span className="text-purple-400">{c.count}</span>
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
          themeVariant="littlejoy"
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
          themeVariant="littlejoy"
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
        <main className={`mx-auto ${appearance.containerWidthClass} space-y-12 px-4 py-7 sm:px-6`}>
          {/* UNIVERSAL THEME-AWARE BANNERS (or Fallback Blush Pink Hero when showBanners !== false & no custom banners) */}
          {showBanners && activeStoreBanners.length > 0 ? (
            <StorefrontBanners
              onlineSettings={onlineSettings}
              themeVariant="littlejoy"
              brandPrimaryColor={brandPrimaryColor}
              cornerRadiusClass="rounded-[28px]"
              onCtaClick={() => openCategory("All")}
            />
          ) : showBanners ? (
            <section className="relative overflow-hidden rounded-[28px] bg-gradient-to-r from-[#fce7f3] via-[#fdf2f8] to-[#fce7f3] shadow-2xs">
              <div className="grid grid-cols-1 items-center gap-8 px-7 py-10 sm:px-12 lg:grid-cols-12">
                <div className="lg:col-span-6 space-y-4">
                  <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#1e1b4b]">
                    <span>Build, stack, imagine</span>
                    <Heart size={13} className="text-[#ec4899]" />
                  </div>
                  <h1 className="sf-display text-4xl sm:text-[50px] font-bold leading-[1.06] tracking-tight text-[#1e1b4b]">
                    <span className="block">{headlineTop}</span>
                    {headlineAccent ? <span className="block text-[#ec4899]">{headlineAccent}</span> : null}
                  </h1>
                  <p className="max-w-md text-sm leading-relaxed text-[#5b5478]">
                    {hero.subheadline || "Playful toys, essentials, and thoughtful gifts loved by little hands and families."}
                  </p>
                  <div className="flex flex-wrap items-center gap-3 pt-2">
                    <button
                      type="button"
                      onClick={() => openCategory("All")}
                      className="inline-flex h-11 items-center gap-2 rounded-full bg-[#7c5cfa] px-6 text-xs font-extrabold text-white shadow-md hover:bg-[#6d4aff] transition cursor-pointer"
                    >
                      {tStorefront(langCode, "shopNow")} <ArrowRight size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => openCategory(realCategories[0]?.name || "All")}
                      className="inline-flex h-11 items-center rounded-full border-2 border-[#fde68a] bg-white px-6 text-xs font-extrabold text-[#1e1b4b] hover:bg-amber-50 transition cursor-pointer"
                    >
                      Gift Ideas
                    </button>
                  </div>
                </div>

                <div className="relative lg:col-span-6">
                  <div className="relative aspect-[16/10] w-full overflow-hidden rounded-[24px] bg-white shadow-md">
                    {heroImage ? (
                      <img src={heroImage} alt={displayStoreName} className="h-full w-full object-cover" />
                    ) : (
                      <div className="grid h-full w-full place-items-center bg-[#efe7ff] text-[#7c5cfa]">
                        <Puzzle size={48} />
                      </div>
                    )}
                  </div>
                  <div className="absolute -right-2 -top-4 grid size-20 place-items-center rounded-full bg-[#7c5cfa] text-xs font-extrabold text-white shadow-lg">
                    New in
                  </div>
                </div>
              </div>
              <div className="sf-kids-scallop h-3 w-full" />
            </section>
          ) : null}

          {/* PASTEL CIRCULAR CATEGORY ICON STRIP */}
          {realCategories.length > 0 ? (
            <section className="flex items-center justify-start sm:justify-center gap-5 overflow-x-auto pb-2 no-scrollbar">
              {realCategories.slice(0, 7).map((cat, idx) => {
                const Icon = KIDS_ICONS[idx % KIDS_ICONS.length];
                const tone = KIDS_CAT_TONES[idx % KIDS_CAT_TONES.length];
                return (
                  <button
                    key={cat.name}
                    type="button"
                    onClick={() => openCategory(cat.name)}
                    className="group flex w-22 shrink-0 flex-col items-center gap-2 text-center cursor-pointer"
                  >
                    <div className={`grid size-18 place-items-center rounded-full transition group-hover:scale-105 ${tone}`}>
                      <Icon size={24} strokeWidth={1.9} />
                    </div>
                    <span className="text-xs font-bold text-[#1e1b4b] dark:text-slate-200 line-clamp-1">
                      {cat.name}
                    </span>
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => openCategory("All")}
                className="group flex w-22 shrink-0 flex-col items-center gap-2 text-center cursor-pointer"
              >
                <div className="grid size-18 place-items-center rounded-full bg-slate-100 text-slate-700 transition group-hover:scale-105">
                  <LayoutGrid size={22} />
                </div>
                <span className="text-xs font-bold text-[#1e1b4b] dark:text-slate-200">
                  {tStorefront(langCode, "allCategories")}
                </span>
              </button>
            </section>
          ) : null}

          {/* CUSTOM COLLECTIONS */}
          {resolvedCollections.map((col) => (
            <section key={col.id} className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="sf-display text-2xl font-bold text-[#1e1b4b] dark:text-white">{col.name}</h2>
                  {col.description ? <p className="text-xs text-slate-500">{col.description}</p> : null}
                </div>
                <button
                  type="button"
                  onClick={() => openCategory("All")}
                  className="inline-flex items-center gap-1 text-xs font-extrabold text-[#7c5cfa] hover:underline cursor-pointer"
                >
                  {tStorefront(langCode, "viewAll")} <ArrowRight size={13} />
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2 sm:gap-4 sm:grid-cols-3 lg:grid-cols-6">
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
                      className={`group flex flex-col justify-between rounded-[22px] p-2 sm:p-2.5 transition ${appearance.cardStyleClass}`}
                    >
                      <div>
                        <div className={`relative ${appearance.imageAspectClass} w-full overflow-hidden rounded-[16px] ${darkMode ? "bg-[#1F242E]" : "bg-slate-100"}`}>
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
                            <span className="absolute left-2 top-2 rounded-full bg-[#ec4899] px-2 py-0.5 text-[10px] font-extrabold text-white">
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
                        <div className={`transition duration-200 ${outOfStock ? "opacity-60" : ""}`}>
                          <button type="button" onClick={() => showQuickViewModal && openProduct(item)} className="mt-3 block w-full text-left text-xs font-extrabold leading-snug text-[#1e1b4b] dark:text-white line-clamp-2 hover:text-[#7c5cfa] cursor-pointer">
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
                        <div className={`min-w-0 flex items-baseline gap-1 sm:gap-1.5 flex-wrap transition duration-200 ${outOfStock ? "opacity-60" : ""}`}>
                          <span className="num truncate text-[12px] sm:text-sm font-extrabold text-[#1e1b4b] dark:text-white">{formatPrice(price)}</span>
                          {showMrpStrike && hasDiscount ? (
                            <span className="num truncate text-[10px] sm:text-[11px] text-slate-400 line-through">{formatPrice(mrp)}</span>
                          ) : null}
                        </div>
                        {outOfStock ? (
                          <button type="button" disabled aria-label={`${displayName} out of stock`} className="grid size-7 sm:size-8.5 shrink-0 place-items-center rounded-full border border-slate-200 bg-slate-100 text-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-500 cursor-not-allowed">
                            <ShoppingCart size={13} className="sm:size-3.5 opacity-60" />
                          </button>
                        ) : count > 0 ? (
                          <div className="inline-flex h-7 sm:h-8 shrink-0 items-center rounded-full bg-[#7c5cfa] px-0.5 sm:px-1 text-white text-[11px] sm:text-xs font-bold">
                            <button type="button" onClick={() => decItem(item)} className="px-0.5 sm:px-1 cursor-pointer"><Minus size={11} /></button>
                            <span className="num px-0.5 sm:px-1">{count}</span>
                            <button type="button" onClick={() => addItem(item)} className="px-0.5 sm:px-1 cursor-pointer"><Plus size={11} /></button>
                          </div>
                        ) : (
                          <button type="button" onClick={() => addItem(item)} className="grid size-7 sm:size-8.5 shrink-0 place-items-center rounded-full bg-[#f3efff] text-[#7c5cfa] hover:bg-[#7c5cfa] hover:text-white cursor-pointer">
                            <ShoppingCart size={13} className="sm:size-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}

          {/* POPULAR PICKS ♥ — 6-Column Rounded Cards */}
          <section className="space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="sf-display flex items-center gap-2 text-2xl font-bold text-[#1e1b4b] dark:text-white">
                {tStorefront(langCode, "popular")} <Heart size={18} className="text-[#ec4899]" />
              </h2>
              <button
                type="button"
                onClick={() => openCategory("All")}
                className="inline-flex items-center gap-1 text-xs font-extrabold text-[#7c5cfa] hover:underline cursor-pointer"
              >
                {tStorefront(langCode, "viewAll")} <ArrowRight size={13} />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 sm:gap-4 sm:grid-cols-3 lg:grid-cols-6">
              {allItems.slice(0, 12).map((item) => {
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
                    className={`group flex flex-col justify-between rounded-[22px] p-2 sm:p-2.5 transition ${appearance.cardStyleClass}`}
                  >
                    <div>
                      <div className={`relative ${appearance.imageAspectClass} w-full overflow-hidden rounded-[16px] ${darkMode ? "bg-[#1F242E]" : "bg-slate-100"}`}>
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
                          <span className="absolute left-2 top-2 rounded-full bg-[#ec4899] px-2 py-0.5 text-[10px] font-extrabold text-white shadow-xs">
                            {pct}% OFF
                          </span>
                        ) : item.is_popular ? (
                          <span className="absolute left-2 top-2 rounded-full bg-[#10b981] px-2 py-0.5 text-[10px] font-extrabold text-white">
                            {tStorefront(langCode, "popular")}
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

                      <div className={`transition duration-200 ${outOfStock ? "opacity-60" : ""}`}>
                        <button
                          type="button"
                          onClick={() => {
                            if (showQuickViewModal) openProduct(item);
                          }}
                          className={`mt-3 block w-full text-left text-xs font-extrabold leading-snug text-[#1e1b4b] dark:text-white line-clamp-2 ${
                            showQuickViewModal ? "hover:text-[#7c5cfa] cursor-pointer" : "cursor-default"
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

                    <div className="mt-2.5 sm:mt-3 flex items-center justify-between gap-1 sm:gap-2 min-w-0">
                      <div className={`min-w-0 flex items-baseline gap-1 sm:gap-1.5 flex-wrap transition duration-200 ${outOfStock ? "opacity-60" : ""}`}>
                        <span className="num truncate text-[12px] sm:text-sm font-extrabold text-[#1e1b4b] dark:text-white">
                          {formatPrice(price)}
                        </span>
                        {showMrpStrike && hasDiscount ? (
                          <span className="num truncate text-[10px] sm:text-[11px] text-slate-400 line-through">{formatPrice(mrp)}</span>
                        ) : null}
                      </div>

                      <div className="relative shrink-0">
                        {recentlyAddedId === item.id ? (
                          <span className="sf-fly-plus pointer-events-none absolute -top-6 right-1 z-20 rounded-full bg-[#7c5cfa] px-2 py-0.5 text-[10px] font-extrabold text-white shadow-md">
                            +1
                          </span>
                        ) : null}
                        {outOfStock ? (
                          <button
                            type="button"
                            disabled
                            aria-label={`${displayName} out of stock`}
                            className="grid size-7 sm:size-8.5 shrink-0 place-items-center rounded-full border border-slate-200 bg-slate-100 text-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-500 cursor-not-allowed"
                          >
                            <ShoppingCart size={13} className="sm:size-3.5 opacity-60" />
                          </button>
                        ) : count > 0 ? (
                          <div className={`inline-flex h-7 sm:h-8 items-center rounded-full bg-[#7c5cfa] px-0.5 sm:px-1 text-white text-[11px] sm:text-xs font-bold ${recentlyAddedId === item.id ? "sf-cart-pop" : ""}`}>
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
                            className={`grid size-7 sm:size-8.5 shrink-0 place-items-center rounded-full transition active:scale-95 cursor-pointer ${
                              darkMode
                                ? "bg-[#231942] text-[#A78BFA] hover:bg-[#7c5cfa] hover:text-white"
                                : "bg-[#f3efff] text-[#7c5cfa] hover:bg-[#7c5cfa] hover:text-white"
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

          {/* WARM CREAM / DARK NEWSLETTER BANNER */}
          <section className={`rounded-[28px] px-7 py-8 sm:px-10 ${darkMode ? "border border-[#2A303C] bg-[#171A21]" : "bg-[#fef3c7]"}`}>
            <div className="flex flex-col items-start justify-between gap-6 lg:flex-row lg:items-center">
              <div className="flex items-start gap-4">
                <div className="grid size-14 shrink-0 -rotate-6 place-items-center rounded-2xl bg-[#7c5cfa] text-white shadow-md">
                  <Mail size={24} />
                </div>
                <div>
                  <h3 className={`sf-display text-xl font-bold ${darkMode ? "text-[#F3F5F8]" : "text-[#1e1b4b]"}`}>
                    Join the {displayStoreName} Family!
                  </h3>
                  <p className={`mt-0.5 text-xs ${darkMode ? "text-[#9BA4B5]" : "text-[#5b5478]"}`}>
                    Subscribe for exclusive offers, tips and new arrivals.
                  </p>
                  <p className={`mt-2 text-[11px] ${darkMode ? "text-[#6E778A]" : "text-slate-500"}`}>No spam. Unsubscribe anytime.</p>
                </div>
              </div>

              <div className="flex w-full max-w-md items-center gap-2">
                <input
                  type="email"
                  value={newsletterEmail}
                  onChange={(e) => setNewsletterEmail(e.target.value)}
                  placeholder="your@email.com"
                  className="h-11 flex-1 rounded-full bg-white px-5 text-xs text-slate-800 shadow-2xs outline-none placeholder:text-slate-400"
                />
                <button
                  type="button"
                  onClick={onSubscribeNewsletter}
                  className="h-11 rounded-full bg-[#7c5cfa] px-6 text-xs font-extrabold text-white shadow-md hover:bg-[#6d4aff] transition cursor-pointer"
                >
                  {newsletterSubscribed ? tStorefront(langCode, "subscribed") : tStorefront(langCode, "subscribe")}
                </button>
              </div>
            </div>
          </section>
        </main>
      )}

      {/* WAVY-TOP PURPLE FOOTER (Image 4) */}
      {showThemeFooter ? (
      <div className="mt-10">
        <svg viewBox="0 0 1440 54" className="block w-full h-9 sm:h-12" preserveAspectRatio="none">
          <path
            d="M0,28 C360,64 720,-8 1080,28 C1260,46 1380,34 1440,22 L1440,54 L0,54 Z"
            fill="#7c5cfa"
          />
        </svg>
        <footer className="bg-[#7c5cfa] text-purple-100">
          <div className="mx-auto grid max-w-[1260px] gap-8 px-6 py-10 sm:grid-cols-2 lg:grid-cols-4 text-xs">
            <div className="space-y-2.5">
              <div className="sf-display text-xl font-extrabold tracking-tight text-[#fde047] uppercase">
                {displayStoreName}
              </div>
              <p className="text-purple-100/85 leading-relaxed">
                {storeAddress || "Your one-stop shop for everything your little one needs. Quality, safety and happiness, always."}
              </p>
            </div>
            <div className="space-y-2">
              <div className="font-extrabold text-white">Shop</div>
              <button type="button" onClick={() => openCategory("All")} className="block hover:text-white cursor-pointer">All categories</button>
              {realCategories.slice(0, 4).map((c) => (
                <button key={c.name} type="button" onClick={() => openCategory(c.name)} className="block hover:text-white cursor-pointer">
                  {c.name}
                </button>
              ))}
            </div>
            <div className="space-y-2">
              <div className="font-extrabold text-white">Customer Care</div>
              <button type="button" onClick={onOpenOrders} className="block hover:text-white cursor-pointer">Track Order</button>
              <button type="button" onClick={onOpenContactModal} className="block hover:text-white cursor-pointer">Contact Us</button>
            </div>
            <div className="space-y-2">
              <div className="font-extrabold text-white">Account</div>
              <button type="button" onClick={signedIn ? onOpenOrders : onOpenLogin} className="block hover:text-white cursor-pointer">
                {signedIn ? "My Profile & Orders" : "Sign In / Account"}
              </button>
              <button type="button" onClick={onOpenCart} className="block hover:text-white cursor-pointer">Cart ({totalItemsCount})</button>
            </div>
          </div>
          <div className="border-t border-white/15 py-4 text-center text-[11px] text-purple-100/80">
            © {new Date().getFullYear()} {displayStoreName}. All rights reserved.
          </div>
        </footer>
      </div>
      ) : null}
    </div>
  );
}
