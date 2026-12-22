import 'package:flutter/material.dart';
import '../../core/fly_to_cart.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/theme.dart';
import '../../state/app_state.dart';
import '../../widgets/common_widgets.dart';
import '../../widgets/store_closed_banner.dart';
import '../../widgets/taza_animations.dart';
import '../../widgets/taza_category_icon.dart';
import '../../widgets/taza_error_view.dart';
import '../../widgets/taza_product_card.dart';
import '../../widgets/taza_voice_assistant_sheet.dart';
import '../address/address_book_screen.dart';
import '../search/global_search_screen.dart';
import '../store/instamart_product_sheet.dart';
import '../store/storefront_screen.dart';

/// Tab 1: Taza Quick-Commerce Home Hub.
/// - Top vertical Taza brand gradient header (Image 1 layout) with live backend
///   delivery promise, real store distance pill, address selector, and twin
///   circular white Wallet (with floating tabular balance pill) & Profile buttons.
/// - Sticky pinned Search Bar + Animated 5-Bar Voice Assistant button +
///   Horizontal Category Icon Strip (Image 3 layout) staying fixed on scroll!
/// - 100% live backend-driven — zero hardcoded categories, banners, ETAs, or timers.
class HomeHubScreen extends StatefulWidget {
  const HomeHubScreen({
    super.key,
    this.onOpenSearchWithQuery,
    this.onOpenCategories,
  });

  final void Function(String? initialQuery)? onOpenSearchWithQuery;
  final VoidCallback? onOpenCategories;

  @override
  State<HomeHubScreen> createState() => _HomeHubScreenState();
}

class _HomeHubScreenState extends State<HomeHubScreen> {
  final PageController _bannerCtrl = PageController(viewportFraction: 0.90);
  int _bannerPage = 0;
  String _selectedTab = 'All';

  @override
  void dispose() {
    _bannerCtrl.dispose();
    super.dispose();
  }

  void _openSearch(String? query) {
    if (widget.onOpenSearchWithQuery != null) {
      widget.onOpenSearchWithQuery!(query);
      return;
    }
    Navigator.of(context).push(
      TazaPageRoute<void>(
        builder: (_) => GlobalSearchScreen(initialQuery: query),
      ),
    );
  }

  void _openVoiceAssistant(
    MarketplaceStore? activeStore,
    List<String> tabNames,
  ) {
    showTazaVoiceAssistantSheet(
      context,
      onSearch: (q) => _openSearch(q),
      onClearSearch: () => setState(() => _selectedTab = 'All'),
      onFilterCategory: (cat) {
        final match = tabNames.firstWhere(
          (t) => t.toLowerCase() == cat.toLowerCase(),
          orElse: () => '',
        );
        if (match.isNotEmpty) {
          setState(() => _selectedTab = match);
        } else if (activeStore != null && mounted) {
          Navigator.of(context).push(
            TazaPageRoute<void>(
              builder: (_) => StorefrontScreen(
                store: activeStore,
                initialCategory: cat,
              ),
            ),
          );
        }
      },
    );
  }

  void _openProductDetail(
    ProductItem item,
    MarketplaceStore store,
    List<ProductItem> siblingItems,
  ) {
    final state = AppStateScope.of(context);
    showInstamartProductPopup(
      context,
      item: item,
      siblingItems: siblingItems,
      store: store,
      returnPolicy:
          state.activeStoreDetail?.returnPolicy ?? const ReturnPolicy(),
    );
  }

  Future<void> _handleQuickAdd(
    ProductItem item,
    MarketplaceStore store,
    GlobalKey sourceKey,
  ) async {
    if (item.variants.length > 1) {
      await showTazaVariantPickerSheet(
        context,
        item: item,
        store: store,
      );
      return;
    }
    final state = AppStateScope.of(context);
    final added = await addItemWithStoreGuard(
      context: context,
      appState: state,
      item: item,
      store: store,
    );
    if (!added || !mounted) return;
    FlyToCartAnimator.launch(
      context,
      sourceKey: sourceKey,
      accentColor: context.taza.brand,
    );
  }

  List<StoreCategory> _resolveCategories(AppState state) {
    final detailCats =
        state.activeStoreDetail?.categories ?? const <StoreCategory>[];
    if (detailCats.isNotEmpty) return detailCats;
    final map = <String, StoreCategory>{};
    for (final item in state.activeStoreItems) {
      final c = item.category?.trim();
      if (c != null && c.isNotEmpty) {
        map.putIfAbsent(
          c.toLowerCase(),
          () => StoreCategory(id: c.toLowerCase(), name: c),
        );
      }
    }
    return map.values.toList();
  }

  int _productGridColumns(double width) {
    if (width >= 1000) return 6;
    if (width >= 680) return 4;
    return 3;
  }

  double _productCardExtent(double width, int cols) {
    final cellWidth = ((width - 32 - (cols - 1) * 8) / cols).clamp(90.0, 220.0);
    return TazaProductCard.gridExtent(cellWidth, showEta: true);
  }

  @override
  Widget build(BuildContext context) {
    final state = AppStateScope.of(context);
    final taza = context.taza;
    final screenWidth = MediaQuery.of(context).size.width;
    final addr = state.activeAddress;
    final stores = state.nearbyStores;
    final activeStore =
        state.activeStore ?? (stores.isNotEmpty ? stores.first : null);
    final detail = state.activeStoreDetail;
    final allItems = state.activeStoreItems;
    final categories = _resolveCategories(state);
    final tabNames = categories.isEmpty
        ? const <String>[]
        : <String>['All', ...categories.map((c) => c.name)];
    final activeTab = tabNames.contains(_selectedTab) ? _selectedTab : 'All';

    final filteredItems = activeTab == 'All'
        ? allItems
        : allItems
            .where(
              (i) =>
                  (i.category ?? '').toLowerCase() == activeTab.toLowerCase(),
            )
            .toList();

    final buyAgain = state.buyAgainItems.take(3).toList();
    final freshPicks = filteredItems.take(6).toList();
    final dealPicks = allItems
        .where((i) => i.mrpPaise != null && i.mrpPaise! > i.sellingPricePaise)
        .toList()
      ..sort((a, b) {
        final da = discountPercent(a.mrpPaise, a.sellingPricePaise) ?? 0;
        final db = discountPercent(b.mrpPaise, b.sellingPricePaise) ?? 0;
        return db.compareTo(da);
      });
    final maxDealDiscount = dealPicks.fold<int>(
      0,
      (best, item) {
        final d = discountPercent(item.mrpPaise, item.sellingPricePaise) ?? 0;
        return d > best ? d : best;
      },
    );

    final banners = (detail != null && detail.showBanners)
        ? detail.banners.where((b) => b.enabled).toList()
        : const <StoreBanner>[];

    final realEta = formatEtaOrNull(
      activeStore?.etaMinutes,
      fallbackLabel:
          detail?.deliveryPromiseLabel ?? activeStore?.deliveryPromiseLabel,
    );
    final heroHeadline = realEta ??
        activeStore?.openStatusLabel ??
        (activeStore != null
            ? (activeStore.isOpen ? 'Open Now' : 'Currently Closed')
            : 'Discover Stores');
    final freshBadgeLabel = detail?.deliveryPromiseBadge ??
        detail?.deliveryPromiseLabel ??
        activeStore?.deliveryPromiseLabel;

    final String? distanceText = formatDistanceOrNull(activeStore?.distanceKm);

    final String? statusBadgeText = (() {
      final promiseBadge = detail?.deliveryPromiseBadge?.trim() ??
          activeStore?.deliveryPromiseBadge?.trim();
      if (promiseBadge != null &&
          promiseBadge.isNotEmpty &&
          promiseBadge.toLowerCase() != heroHeadline.toLowerCase()) {
        return promiseBadge;
      }
      final openLabel = activeStore?.openStatusLabel?.trim();
      if (openLabel != null &&
          openLabel.isNotEmpty &&
          openLabel.toLowerCase() != heroHeadline.toLowerCase()) {
        return openLabel;
      }
      if (activeStore != null && activeStore.isOpen && realEta != null) {
        return 'Doorstep delivery';
      }
      return null;
    })();

    final walletPaise = state.displayWalletPaise;
    final productCols = _productGridColumns(screenWidth);
    final productExtent = _productCardExtent(screenWidth, productCols);
    final catCols = screenWidth >= 900 ? 8 : (screenWidth >= 600 ? 6 : 4);

    // Rich vertical Taza brand gradient colors
    final Color statusBarBg =
        taza.isDark ? const Color(0xFF4A1F11) : TazaColors.brandBurntOrange;
    final List<Color> headerGradientColors = taza.isDark
        ? const [
            Color(0xFF4A1F11),
            Color(0xFF361910),
            Color(0xFF2B160F),
          ]
        : const [
            Color(0xFFC84B1F),
            Color(0xFFDE6435),
            Color(0xFFF7DFD2),
          ];

    return Scaffold(
      backgroundColor: taza.canvas,
      body: ColoredBox(
        color: statusBarBg,
        child: SafeArea(
          bottom: false,
          child: ColoredBox(
            color: taza.canvas,
            child: RefreshIndicator(
              color: taza.brand,
              onRefresh: () async {
                await state.refreshNearbyStores();
                if (state.isSignedIn) {
                  await state.refreshOrders();
                  await state.refreshRewards();
                }
              },
              child: CustomScrollView(
                key: const Key('home_custom_scroll_view'),
                physics: const AlwaysScrollableScrollPhysics(),
                slivers: [
                  // 1. Scrollable Top Taza Brand Gradient Header (Image 1 layout)
                  SliverToBoxAdapter(
                    child: Container(
                      key: const Key('taza_home_hero_header'),
                      decoration: BoxDecoration(
                        gradient: LinearGradient(
                          begin: Alignment.topCenter,
                          end: Alignment.bottomCenter,
                          colors: headerGradientColors,
                          stops: const [0.0, 0.56, 1.0],
                        ),
                      ),
                      padding: const EdgeInsets.fromLTRB(16, 10, 16, 8),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          // Left Column: Brand Caption + Bold Delivery Promise & Distance Pill + Address
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                // Store brand caption + optional companion status badge when distance pill occupies row 2
                                Row(
                                  children: [
                                    Flexible(
                                      child: Text(
                                        activeStore?.name ?? 'SelfX Shop',
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: TextStyle(
                                          fontFamily: AppTheme.fontFamily,
                                          fontSize: 12.5,
                                          fontWeight: FontWeight.w800,
                                          color: Colors.white
                                              .withValues(alpha: 0.94),
                                          letterSpacing: 0.1,
                                        ),
                                      ),
                                    ),
                                    if (distanceText != null &&
                                        statusBadgeText != null) ...[
                                      const SizedBox(width: 6),
                                      Container(
                                        key: const Key(
                                          'home_delivery_status_badge',
                                        ),
                                        padding: const EdgeInsets.symmetric(
                                          horizontal: 7,
                                          vertical: 2,
                                        ),
                                        decoration: BoxDecoration(
                                          color: Colors.black
                                              .withValues(alpha: 0.22),
                                          borderRadius:
                                              BorderRadius.circular(99),
                                        ),
                                        child: Text(
                                          statusBadgeText,
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: const TextStyle(
                                            fontFamily: AppTheme.fontFamily,
                                            fontSize: 10,
                                            fontWeight: FontWeight.w700,
                                            color: Colors.white,
                                          ),
                                        ),
                                      ),
                                    ],
                                  ],
                                ),
                                const SizedBox(height: 2),

                                // Row 2: Big Bold Tabular Delivery Promise + Frosted Distance / Status Pill
                                Row(
                                  crossAxisAlignment: CrossAxisAlignment.center,
                                  children: [
                                    Flexible(
                                      child: Text(
                                        heroHeadline,
                                        key: const Key('home_eta_headline'),
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: TazaType.price(
                                          size: 24,
                                          color: Colors.white,
                                          weight: FontWeight.w800,
                                          letterSpacing: -0.5,
                                        ),
                                      ),
                                    ),
                                    if (distanceText != null) ...[
                                      const SizedBox(width: 8),
                                      Flexible(
                                        child: Container(
                                          key: const Key('home_distance_badge'),
                                          padding: const EdgeInsets.symmetric(
                                            horizontal: 8,
                                            vertical: 4,
                                          ),
                                          decoration: BoxDecoration(
                                            color: Colors.white.withValues(
                                              alpha: taza.isDark ? 0.14 : 0.84,
                                            ),
                                            borderRadius:
                                                BorderRadius.circular(99),
                                          ),
                                          child: Row(
                                            mainAxisSize: MainAxisSize.min,
                                            children: [
                                              Icon(
                                                Icons.storefront_rounded,
                                                size: 13,
                                                color: taza.isDark
                                                    ? TazaColors.mintTextDark
                                                    : TazaColors.mintText,
                                              ),
                                              const SizedBox(width: 4),
                                              Flexible(
                                                child: Text(
                                                  '$distanceText away',
                                                  maxLines: 1,
                                                  overflow:
                                                      TextOverflow.ellipsis,
                                                  style: TazaType.eta(
                                                    size: 11,
                                                    color: taza.isDark
                                                        ? TazaColors
                                                            .mintTextDark
                                                        : TazaColors.mintText,
                                                    weight: FontWeight.w700,
                                                  ),
                                                ),
                                              ),
                                            ],
                                          ),
                                        ),
                                      ),
                                    ] else if (statusBadgeText != null) ...[
                                      const SizedBox(width: 8),
                                      Flexible(
                                        child: Container(
                                          key: const Key(
                                            'home_delivery_status_badge',
                                          ),
                                          padding: const EdgeInsets.symmetric(
                                            horizontal: 9,
                                            vertical: 4,
                                          ),
                                          decoration: BoxDecoration(
                                            color: Colors.white.withValues(
                                              alpha: taza.isDark ? 0.14 : 0.86,
                                            ),
                                            borderRadius:
                                                BorderRadius.circular(99),
                                          ),
                                          child: Row(
                                            mainAxisSize: MainAxisSize.min,
                                            children: [
                                              Icon(
                                                Icons.bolt_rounded,
                                                size: 13,
                                                color: taza.isDark
                                                    ? Colors.white
                                                    : TazaColors.cocoaDeep,
                                              ),
                                              const SizedBox(width: 4),
                                              Flexible(
                                                child: Text(
                                                  statusBadgeText,
                                                  maxLines: 1,
                                                  overflow:
                                                      TextOverflow.ellipsis,
                                                  style: TextStyle(
                                                    fontFamily:
                                                        AppTheme.fontFamily,
                                                    fontSize: 11,
                                                    fontWeight: FontWeight.w700,
                                                    color: taza.isDark
                                                        ? Colors.white
                                                        : TazaColors.cocoaDeep,
                                                  ),
                                                ),
                                              ),
                                            ],
                                          ),
                                        ),
                                      ),
                                    ],
                                  ],
                                ),

                                const SizedBox(height: 5),

                                // Row 3: Tappable Address Selector (`HOME - 12th Main ▾`)
                                InkWell(
                                  key: const Key('home_location_header'),
                                  onTap: () => Navigator.of(context).push(
                                    TazaPageRoute<void>(
                                      builder: (_) => const AddressBookScreen(
                                        selectMode: true,
                                      ),
                                    ),
                                  ),
                                  borderRadius: BorderRadius.circular(8),
                                  child: Padding(
                                    padding: const EdgeInsets.symmetric(
                                      vertical: 2,
                                    ),
                                    child: Row(
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        Flexible(
                                          child: Text.rich(
                                            TextSpan(
                                              children: addr != null
                                                  ? [
                                                      TextSpan(
                                                        text:
                                                            '${addr.label.toUpperCase()} - ',
                                                        style: TextStyle(
                                                          fontFamily: AppTheme
                                                              .fontFamily,
                                                          fontSize: 12.5,
                                                          fontWeight:
                                                              FontWeight.w800,
                                                          color: taza.isDark
                                                              ? Colors.white
                                                              : TazaColors
                                                                  .inkEspresso,
                                                        ),
                                                      ),
                                                      TextSpan(
                                                        text: addr.shortSummary,
                                                        style: TextStyle(
                                                          fontFamily: AppTheme
                                                              .fontFamily,
                                                          fontSize: 12.5,
                                                          fontWeight:
                                                              FontWeight.w600,
                                                          color: taza.isDark
                                                              ? Colors.white
                                                                  .withValues(
                                                                  alpha: 0.88,
                                                                )
                                                              : TazaColors
                                                                  .inkEspresso
                                                                  .withValues(
                                                                  alpha: 0.85,
                                                                ),
                                                        ),
                                                      ),
                                                    ]
                                                  : [
                                                      TextSpan(
                                                        text:
                                                            'Select delivery address',
                                                        style: TextStyle(
                                                          fontFamily: AppTheme
                                                              .fontFamily,
                                                          fontSize: 12.5,
                                                          fontWeight:
                                                              FontWeight.w700,
                                                          color: taza.isDark
                                                              ? Colors.white
                                                              : TazaColors
                                                                  .inkEspresso,
                                                        ),
                                                      ),
                                                    ],
                                            ),
                                            maxLines: 1,
                                            overflow: TextOverflow.ellipsis,
                                          ),
                                        ),
                                        const SizedBox(width: 2),
                                        Icon(
                                          Icons.arrow_drop_down_rounded,
                                          size: 20,
                                          color: taza.isDark
                                              ? Colors.white
                                              : TazaColors.inkEspresso,
                                        ),
                                      ],
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),

                          const SizedBox(width: 10),

                          // Right Twin Circular White Buttons (Image 1 exact top-right!)
                          Padding(
                            padding: const EdgeInsets.only(top: 4),
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                // 1. Circular White Wallet Button + Floating Mini Tabular Balance Badge
                                InkWell(
                                  key: const Key('home_wallet_pill'),
                                  onTap: () => state.setTabIndex(4),
                                  borderRadius: BorderRadius.circular(99),
                                  child: Padding(
                                    padding: const EdgeInsets.only(bottom: 7),
                                    child: Stack(
                                      clipBehavior: Clip.none,
                                      alignment: Alignment.center,
                                      children: [
                                        Container(
                                          width: 40,
                                          height: 40,
                                          decoration: BoxDecoration(
                                            color: Colors.white,
                                            shape: BoxShape.circle,
                                            boxShadow: [
                                              BoxShadow(
                                                color: Colors.black
                                                    .withValues(alpha: 0.10),
                                                blurRadius: 8,
                                                offset: const Offset(0, 2),
                                              ),
                                            ],
                                          ),
                                          alignment: Alignment.center,
                                          child: const Icon(
                                            Icons
                                                .account_balance_wallet_rounded,
                                            color: TazaColors.brandBurntOrange,
                                            size: 20,
                                          ),
                                        ),
                                        Positioned(
                                          bottom: -7,
                                          child: Container(
                                            padding: const EdgeInsets.symmetric(
                                              horizontal: 6,
                                              vertical: 1.5,
                                            ),
                                            decoration: BoxDecoration(
                                              color: Colors.white,
                                              borderRadius:
                                                  BorderRadius.circular(99),
                                              border: Border.all(
                                                color: TazaColors.borderWarm,
                                                width: 0.8,
                                              ),
                                              boxShadow: [
                                                BoxShadow(
                                                  color: Colors.black
                                                      .withValues(alpha: 0.08),
                                                  blurRadius: 4,
                                                  offset: const Offset(0, 1),
                                                ),
                                              ],
                                            ),
                                            child: Text(
                                              formatPaise(walletPaise),
                                              style: TazaType.price(
                                                size: 9.5,
                                                color: TazaColors.inkEspresso,
                                                weight: FontWeight.w800,
                                              ),
                                            ),
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                ),

                                const SizedBox(width: 8),

                                // 2. Circular White Account/Profile Button
                                InkWell(
                                  key: const Key('home_profile_avatar'),
                                  onTap: () => state.setTabIndex(4),
                                  borderRadius: BorderRadius.circular(99),
                                  child: Padding(
                                    padding: const EdgeInsets.only(bottom: 7),
                                    child: Container(
                                      width: 40,
                                      height: 40,
                                      decoration: BoxDecoration(
                                        color: Colors.white,
                                        shape: BoxShape.circle,
                                        boxShadow: [
                                          BoxShadow(
                                            color: Colors.black
                                                .withValues(alpha: 0.10),
                                            blurRadius: 8,
                                            offset: const Offset(0, 2),
                                          ),
                                        ],
                                      ),
                                      alignment: Alignment.center,
                                      child: const Icon(
                                        Icons.person_rounded,
                                        color: TazaColors.inkEspresso,
                                        size: 22,
                                      ),
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),

                  // 2. STICKY PINNED Search Bar + Animated Voice Button + Category Icon Bar (Images 1 & 3!)
                  SliverPersistentHeader(
                    pinned: true,
                    delegate: _PinnedSearchAndCategoryHeaderDelegate(
                      searchHint: activeStore != null
                          ? 'Search in ${activeStore.name}...'
                          : 'Search products...',
                      tabNames: tabNames,
                      activeTab: activeTab,
                      onSearchTap: () => _openSearch(null),
                      onVoiceTap: () =>
                          _openVoiceAssistant(activeStore, tabNames),
                      onSelectTab: (label) =>
                          setState(() => _selectedTab = label),
                    ),
                  ),

                  // 2b. Zepto/Blinkit-style Operational Hours Closed Banner
                  if (activeStore != null &&
                      !(detail?.isOpen ?? activeStore.isOpen))
                    SliverToBoxAdapter(
                      child: Padding(
                        padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
                        child: StoreClosedBanner(
                          key: const Key('home_store_closed_banner'),
                          store: detail?.store ?? activeStore,
                          nextOpenLabel: detail?.nextOpenLabel,
                          hoursLabel: detail?.hoursLabel,
                          closedMessage: detail?.closedMessage,
                          allowScheduledOrdersWhenClosed:
                              detail?.allowScheduledOrdersWhenClosed,
                        ),
                      ),
                    ),

                  // 3. Backend-Configured Hero Banner Carousel (ONLY when showBanners && enabled banners exist)
                  if (banners.isNotEmpty)
                    SliverToBoxAdapter(
                      child: Padding(
                        padding: const EdgeInsets.only(top: 16),
                        child: Column(
                          children: [
                            SizedBox(
                              height: 176,
                              child: PageView.builder(
                                controller: _bannerCtrl,
                                itemCount: banners.length,
                                onPageChanged: (i) =>
                                    setState(() => _bannerPage = i),
                                itemBuilder: (ctx, i) {
                                  final b = banners[i];
                                  return Padding(
                                    padding: const EdgeInsets.only(right: 10),
                                    child: _EditorialHeroBanner(
                                      banner: b,
                                      onTap: () {
                                        if (activeStore != null) {
                                          Navigator.of(context).push(
                                            TazaPageRoute<void>(
                                              builder: (_) => StorefrontScreen(
                                                store: activeStore,
                                              ),
                                            ),
                                          );
                                        }
                                      },
                                    ),
                                  );
                                },
                              ),
                            ),
                            if (banners.length > 1) ...[
                              const SizedBox(height: 10),
                              Row(
                                mainAxisAlignment: MainAxisAlignment.center,
                                children: List.generate(banners.length, (i) {
                                  final active = i == _bannerPage;
                                  return AnimatedContainer(
                                    duration: const Duration(milliseconds: 200),
                                    margin: const EdgeInsets.symmetric(
                                      horizontal: 3,
                                    ),
                                    width: active ? 20 : 6,
                                    height: 6,
                                    decoration: BoxDecoration(
                                      color: active ? taza.brand : taza.border,
                                      borderRadius: BorderRadius.circular(99),
                                    ),
                                  );
                                }),
                              ),
                            ],
                          ],
                        ),
                      ),
                    ),

                  // 4. Shop by category Grid (STRICTLY from backend categories — omitted if empty!)
                  if (categories.isNotEmpty)
                    SliverToBoxAdapter(
                      child: TazaAnimatedEntrance(
                        delayMs: 30,
                        child: Padding(
                          padding: const EdgeInsets.fromLTRB(16, 20, 16, 0),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              SectionHeader(
                                title: 'Shop by category',
                                actionLabel: 'See all',
                                onAction: () {
                                  if (widget.onOpenCategories != null) {
                                    widget.onOpenCategories!();
                                  } else {
                                    state.setTabIndex(1);
                                  }
                                },
                              ),
                              const SizedBox(height: 12),
                              GridView.builder(
                                key: const Key('home_category_grid'),
                                shrinkWrap: true,
                                physics: const NeverScrollableScrollPhysics(),
                                gridDelegate:
                                    SliverGridDelegateWithFixedCrossAxisCount(
                                  crossAxisCount: catCols,
                                  mainAxisSpacing: 12,
                                  crossAxisSpacing: 10,
                                  mainAxisExtent: 120,
                                ),
                                itemCount: categories.take(8).length,
                                itemBuilder: (_, i) {
                                  final cat = categories[i];
                                  return TazaCategoryTile(
                                    name: cat.name,
                                    imageUrl: cat.imageUrl,
                                    showCategoryImages:
                                        detail?.showCategoryImages ?? true,
                                    onTap: () {
                                      if (activeStore == null) return;
                                      Navigator.of(context).push(
                                        TazaPageRoute<void>(
                                          builder: (_) => StorefrontScreen(
                                            store: activeStore,
                                            initialCategory: cat.name,
                                          ),
                                        ),
                                      );
                                    },
                                  );
                                },
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),

                  // 5. Loading Skeletons / Professional Error View / Live Product Shelves
                  if ((state.loadingActiveStore || state.storesLoading) &&
                      allItems.isEmpty)
                    SliverToBoxAdapter(
                      child: Padding(
                        padding: const EdgeInsets.fromLTRB(16, 24, 16, 140),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const TazaShimmerBox(
                              width: 140,
                              height: 22,
                              borderRadius: 8,
                            ),
                            const SizedBox(height: 12),
                            Row(
                              children: const [
                                Expanded(child: TazaShimmerBox(height: 196)),
                                SizedBox(width: 8),
                                Expanded(child: TazaShimmerBox(height: 196)),
                                SizedBox(width: 8),
                                Expanded(child: TazaShimmerBox(height: 196)),
                              ],
                            ),
                          ],
                        ),
                      ),
                    )
                  else if (activeStore == null && state.storesError != null)
                    SliverToBoxAdapter(
                      child: TazaErrorView.fromError(
                        state.storesError!,
                        key: const Key('home_stores_error_view'),
                        title: 'Unable to load nearby stores',
                        retryLabel: 'Try Again',
                        onRetry: () => state.refreshNearbyStores(),
                      ),
                    )
                  else ...[
                    // Buy Again Shelf (safe store lookup — NEVER throws Bad state: No element!)
                    if (buyAgain.isNotEmpty)
                      SliverToBoxAdapter(
                        child: TazaAnimatedEntrance(
                          delayMs: 60,
                          child: Padding(
                            padding: const EdgeInsets.fromLTRB(16, 22, 16, 0),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                SectionHeader(
                                  title: 'Buy again',
                                  actionLabel: 'See all',
                                  onAction: () => state.setTabIndex(2),
                                ),
                                const SizedBox(height: 12),
                                GridView.builder(
                                  shrinkWrap: true,
                                  physics: const NeverScrollableScrollPhysics(),
                                  gridDelegate:
                                      SliverGridDelegateWithFixedCrossAxisCount(
                                    crossAxisCount: productCols,
                                    mainAxisSpacing: 8,
                                    crossAxisSpacing: 8,
                                    mainAxisExtent: productExtent,
                                  ),
                                  itemCount: buyAgain.length,
                                  itemBuilder: (_, i) {
                                    final entry = buyAgain[i];
                                    final s = state.resolveStore(
                                      slug: entry.storeSlug,
                                      name: entry.storeName,
                                      id: entry.item.storeId,
                                    );
                                    final shelfItems = [
                                      for (final e in buyAgain) e.item,
                                    ];
                                    return TazaProductCard(
                                      item: entry.item,
                                      store: s,
                                      heroTagPrefix: 'home_buyagain_',
                                      onTap: () => _openProductDetail(
                                        entry.item,
                                        s,
                                        shelfItems,
                                      ),
                                      onAdd: (k) =>
                                          _handleQuickAdd(entry.item, s, k),
                                    );
                                  },
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),

                    // Featured / Fresh Today Shelf (real backend delivery badge ONLY when present)
                    if (freshPicks.isNotEmpty && activeStore != null)
                      SliverToBoxAdapter(
                        child: TazaAnimatedEntrance(
                          delayMs: 90,
                          child: Padding(
                            padding: const EdgeInsets.fromLTRB(16, 22, 16, 0),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                SectionHeader(
                                  title: activeTab == 'All'
                                      ? 'Fresh today'
                                      : activeTab,
                                  badge: (freshBadgeLabel != null &&
                                          freshBadgeLabel.trim().isNotEmpty)
                                      ? TazaMintBadge(
                                          icon: Icons.bolt_rounded,
                                          label: freshBadgeLabel.trim(),
                                        )
                                      : null,
                                  actionLabel: 'See all',
                                  onAction: () => Navigator.of(context).push(
                                    TazaPageRoute<void>(
                                      builder: (_) => StorefrontScreen(
                                        store: activeStore,
                                        initialCategory: activeTab == 'All'
                                            ? null
                                            : activeTab,
                                      ),
                                    ),
                                  ),
                                ),
                                const SizedBox(height: 12),
                                GridView.builder(
                                  shrinkWrap: true,
                                  physics: const NeverScrollableScrollPhysics(),
                                  gridDelegate:
                                      SliverGridDelegateWithFixedCrossAxisCount(
                                    crossAxisCount: productCols,
                                    mainAxisSpacing: 8,
                                    crossAxisSpacing: 8,
                                    mainAxisExtent: productExtent,
                                  ),
                                  itemCount: freshPicks.length,
                                  itemBuilder: (_, i) {
                                    final item = freshPicks[i];
                                    return TazaProductCard(
                                      item: item,
                                      store: activeStore,
                                      heroTagPrefix: 'home_fresh_',
                                      onTap: () => _openProductDetail(
                                        item,
                                        activeStore,
                                        freshPicks,
                                      ),
                                      onAdd: (k) =>
                                          _handleQuickAdd(item, activeStore, k),
                                    );
                                  },
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),

                    // Deals Shelf (real computed max % OFF badge — ZERO fake countdown timer!)
                    if (dealPicks.isNotEmpty && activeStore != null)
                      SliverToBoxAdapter(
                        child: TazaAnimatedEntrance(
                          delayMs: 120,
                          child: Padding(
                            padding: const EdgeInsets.fromLTRB(16, 24, 16, 0),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                SectionHeader(
                                  title: 'Deal of the day',
                                  badge: maxDealDiscount > 0
                                      ? Container(
                                          padding: const EdgeInsets.symmetric(
                                            horizontal: 8,
                                            vertical: 3,
                                          ),
                                          decoration: BoxDecoration(
                                            color: taza.dealRed,
                                            borderRadius:
                                                BorderRadius.circular(99),
                                          ),
                                          child: Text(
                                            'Up to $maxDealDiscount% OFF',
                                            style: TazaType.timer(size: 10.5),
                                          ),
                                        )
                                      : null,
                                  actionLabel: 'See all',
                                  onAction: () => Navigator.of(context).push(
                                    TazaPageRoute<void>(
                                      builder: (_) => StorefrontScreen(
                                        store: activeStore,
                                      ),
                                    ),
                                  ),
                                ),
                                const SizedBox(height: 12),
                                GridView.builder(
                                  shrinkWrap: true,
                                  physics: const NeverScrollableScrollPhysics(),
                                  gridDelegate:
                                      SliverGridDelegateWithFixedCrossAxisCount(
                                    crossAxisCount: productCols,
                                    mainAxisSpacing: 8,
                                    crossAxisSpacing: 8,
                                    mainAxisExtent: productExtent,
                                  ),
                                  itemCount: dealPicks.take(3).length,
                                  itemBuilder: (_, i) {
                                    final item = dealPicks[i];
                                    return TazaProductCard(
                                      item: item,
                                      store: activeStore,
                                      heroTagPrefix: 'home_deals_',
                                      onTap: () => _openProductDetail(
                                        item,
                                        activeStore,
                                        dealPicks.take(6).toList(),
                                      ),
                                      onAdd: (k) =>
                                          _handleQuickAdd(item, activeStore, k),
                                    );
                                  },
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),

                    if (state.activeStoreHasMore && activeStore != null)
                      SliverToBoxAdapter(
                        child: Padding(
                          padding: const EdgeInsets.fromLTRB(16, 20, 16, 0),
                          child: SizedBox(
                            width: double.infinity,
                            height: 46,
                            child: OutlinedButton.icon(
                              key: const Key('home_load_more_btn'),
                              onPressed: state.loadingMoreActiveStore
                                  ? null
                                  : state.loadMoreActiveStoreItems,
                              icon: state.loadingMoreActiveStore
                                  ? const SizedBox(
                                      width: 16,
                                      height: 16,
                                      child: CircularProgressIndicator(
                                        strokeWidth: 2,
                                      ),
                                    )
                                  : const Icon(Icons.expand_more_rounded,
                                      size: 20),
                              label: Text(
                                state.loadingMoreActiveStore
                                    ? 'Loading more products...'
                                    : 'Load more products',
                              ),
                            ),
                          ),
                        ),
                      ),

                    if (activeStore == null && buyAgain.isEmpty)
                      SliverToBoxAdapter(
                        child: TazaErrorView(
                          kind: TazaErrorKind.empty,
                          title: 'No stores available yet',
                          message:
                              'Pull to refresh or update your delivery address to discover stores.',
                          retryLabel: 'Refresh Stores',
                          onRetry: () => state.refreshNearbyStores(),
                        ),
                      ),

                    // Bottom clearance for stacked Floating Active Order + Cart Pills
                    const SliverToBoxAdapter(child: SizedBox(height: 164)),
                  ],
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Sticky Pinned Header containing the Search Bar, Animated Voice Waveform Button,
/// and Horizontal Category Icon Strip (Images 1 & 3). Blends smoothly into the
/// top gradient when unscrolled, and locks into a crisp frosted surface on scroll!
class _PinnedSearchAndCategoryHeaderDelegate
    extends SliverPersistentHeaderDelegate {
  const _PinnedSearchAndCategoryHeaderDelegate({
    required this.searchHint,
    required this.tabNames,
    required this.activeTab,
    required this.onSearchTap,
    required this.onVoiceTap,
    required this.onSelectTab,
  });

  final String searchHint;
  final List<String> tabNames;
  final String activeTab;
  final VoidCallback onSearchTap;
  final VoidCallback onVoiceTap;
  final ValueChanged<String> onSelectTab;

  static const double _searchRowHeight = 64.0;
  static const double _categoryBarHeight = 64.0;

  double get _totalHeight =>
      _searchRowHeight + (tabNames.isNotEmpty ? _categoryBarHeight : 0.0) + 1.0;

  @override
  double get minExtent => _totalHeight;

  @override
  double get maxExtent => _totalHeight;

  @override
  Widget build(
    BuildContext context,
    double shrinkOffset,
    bool overlapsContent,
  ) {
    final taza = context.taza;
    final pinned = overlapsContent || shrinkOffset > 1.0;

    final BoxDecoration bgDecoration = pinned
        ? BoxDecoration(
            color: taza.surface,
            boxShadow: [
              BoxShadow(
                color:
                    Colors.black.withValues(alpha: taza.isDark ? 0.28 : 0.07),
                blurRadius: 12,
                offset: const Offset(0, 3),
              ),
            ],
          )
        : BoxDecoration(
            gradient: LinearGradient(
              begin: Alignment.topCenter,
              end: Alignment.bottomCenter,
              colors: taza.isDark
                  ? const [Color(0xFF2B160F), Color(0xFF14100D)]
                  : const [Color(0xFFF7DFD2), Color(0xFFFAF8F4)],
            ),
          );

    return Container(
      key: const Key('home_pinned_search_category_header'),
      decoration: bgDecoration,
      child: Column(
        mainAxisSize: MainAxisSize.max,
        children: [
          // Search Bar + Animated 5-Bar Voice Waveform Button
          SizedBox(
            height: _searchRowHeight,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
              child: Row(
                children: [
                  Expanded(
                    child: InkWell(
                      key: const Key('home_search_trigger'),
                      onTap: onSearchTap,
                      borderRadius: BorderRadius.circular(99),
                      child: Container(
                        height: 48,
                        padding: const EdgeInsets.symmetric(horizontal: 16),
                        decoration: BoxDecoration(
                          color: taza.isDark
                              ? taza.highlightTile
                              : Colors.white.withValues(alpha: 0.94),
                          borderRadius: BorderRadius.circular(99),
                          border: Border.all(
                            color: pinned
                                ? taza.border
                                : (taza.isDark
                                    ? taza.border
                                    : Colors.white.withValues(alpha: 0.9)),
                            width: 1.1,
                          ),
                          boxShadow: [
                            BoxShadow(
                              color: Colors.black.withValues(
                                alpha: taza.isDark ? 0.20 : 0.06,
                              ),
                              blurRadius: 10,
                              offset: const Offset(0, 2),
                            ),
                          ],
                        ),
                        child: Row(
                          children: [
                            Icon(
                              Icons.search_rounded,
                              color: taza.ink,
                              size: 21,
                            ),
                            const SizedBox(width: 10),
                            Expanded(
                              child: Text(
                                searchHint,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  fontFamily: AppTheme.fontFamily,
                                  fontSize: 14,
                                  color: taza.inkMuted,
                                  fontWeight: FontWeight.w500,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 10),
                  AnimatedVoiceWaveButton(
                    key: const Key('home_voice_agent_btn'),
                    size: 48,
                    backgroundColor: taza.isDark
                        ? taza.highlightTile
                        : Colors.white.withValues(alpha: 0.94),
                    borderColor: pinned
                        ? taza.border
                        : (taza.isDark
                            ? taza.border
                            : Colors.white.withValues(alpha: 0.9)),
                    barColor: taza.ink,
                    onTap: onVoiceTap,
                  ),
                ],
              ),
            ),
          ),

          // Horizontal Category Icon Strip (Image 3 exact hierarchy!)
          if (tabNames.isNotEmpty)
            SizedBox(
              key: const Key('home_category_icon_bar'),
              height: _categoryBarHeight,
              child: ListView.separated(
                padding: const EdgeInsets.symmetric(horizontal: 16),
                scrollDirection: Axis.horizontal,
                itemCount: tabNames.length,
                separatorBuilder: (_, _) => const SizedBox(width: 20),
                itemBuilder: (_, i) {
                  final label = tabNames[i];
                  final selected = label == activeTab;
                  return InkWell(
                    key: Key('home_category_tab_$label'),
                    onTap: () => onSelectTab(label),
                    borderRadius: BorderRadius.circular(10),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 2),
                      child: Column(
                        mainAxisAlignment: MainAxisAlignment.end,
                        children: [
                          TazaCategoryIcon(
                            categoryName: label,
                            bare: true,
                            iconSize: 24,
                            strokeColor: selected
                                ? taza.ink
                                : (taza.isDark
                                    ? taza.inkMuted
                                    : const Color(0xFF5A4C43)),
                            accentColor: selected
                                ? taza.brand
                                : TazaColors.warmGold,
                          ),
                          const SizedBox(height: 5),
                          ConstrainedBox(
                            constraints: const BoxConstraints(maxWidth: 88),
                            child: Text(
                              label,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontFamily: AppTheme.fontFamily,
                                fontSize: 11,
                                fontWeight: selected
                                    ? FontWeight.w800
                                    : FontWeight.w500,
                                color: selected
                                    ? taza.ink
                                    : (taza.isDark
                                        ? taza.inkMuted
                                        : const Color(0xFF5A4C43)),
                              ),
                            ),
                          ),
                          const SizedBox(height: 5),
                          AnimatedContainer(
                            duration: const Duration(milliseconds: 200),
                            height: 2.5,
                            width: selected ? 28 : 0,
                            decoration: BoxDecoration(
                              color: taza.brand,
                              borderRadius: BorderRadius.circular(99),
                            ),
                          ),
                        ],
                      ),
                    ),
                  );
                },
              ),
            ),

          Divider(height: 1, color: taza.border),
        ],
      ),
    );
  }

  @override
  bool shouldRebuild(
    covariant _PinnedSearchAndCategoryHeaderDelegate oldDelegate,
  ) {
    if (oldDelegate.searchHint != searchHint ||
        oldDelegate.activeTab != activeTab ||
        oldDelegate.tabNames.length != tabNames.length) {
      return true;
    }
    for (var i = 0; i < tabNames.length; i++) {
      if (oldDelegate.tabNames[i] != tabNames[i]) return true;
    }
    return false;
  }
}

class _EditorialHeroBanner extends StatelessWidget {
  const _EditorialHeroBanner({
    required this.banner,
    required this.onTap,
  });

  final StoreBanner banner;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final hasImage =
        banner.imageUrl != null && banner.imageUrl!.trim().isNotEmpty;
    final baseBg = parseHexColor(
      banner.bgColorHex,
      fallback: taza.cocoa,
    );
    final fgColor = parseHexColor(
      banner.textColorHex,
      fallback: Colors.white,
    );

    return GestureDetector(
      onTap: onTap,
      child: Container(
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(20),
          gradient: LinearGradient(
            begin: Alignment.centerLeft,
            end: Alignment.centerRight,
            colors: [
              baseBg,
              Color.lerp(baseBg, TazaColors.cocoaDeep, 0.25) ?? baseBg,
            ],
          ),
        ),
        clipBehavior: Clip.antiAlias,
        child: Stack(
          fit: StackFit.expand,
          children: [
            if (hasImage)
              NetworkProductImage(
                imageUrl: banner.imageUrl,
                fit: BoxFit.cover,
                borderRadius: BorderRadius.zero,
                backgroundColor: baseBg,
              ),
            if (hasImage)
              Container(
                decoration: BoxDecoration(
                  gradient: LinearGradient(
                    begin: Alignment.centerLeft,
                    end: Alignment.centerRight,
                    colors: [
                      TazaColors.cocoaDeep.withValues(alpha: 0.88),
                      TazaColors.cocoaDeep.withValues(alpha: 0.45),
                    ],
                  ),
                ),
              ),
            Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  if (banner.badgeText != null &&
                      banner.badgeText!.trim().isNotEmpty) ...[
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 8,
                        vertical: 3,
                      ),
                      decoration: BoxDecoration(
                        color: fgColor.withValues(alpha: 0.18),
                        borderRadius: BorderRadius.circular(99),
                      ),
                      child: Text(
                        banner.badgeText!.trim(),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TazaType.badge(
                          size: 9.5,
                          color: fgColor,
                        ),
                      ),
                    ),
                    const SizedBox(height: 6),
                  ],
                  if (banner.title.isNotEmpty)
                    Text(
                      banner.title,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontFamily: AppTheme.fontFamily,
                        fontSize: 18,
                        fontWeight: FontWeight.w800,
                        height: 1.15,
                        color: fgColor,
                        letterSpacing: -0.35,
                      ),
                    ),
                  if (banner.subtitle != null &&
                      banner.subtitle!.trim().isNotEmpty) ...[
                    const SizedBox(height: 4),
                    Text(
                      banner.subtitle!.trim(),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontFamily: AppTheme.fontFamily,
                        fontSize: 12,
                        fontWeight: FontWeight.w500,
                        color: fgColor.withValues(alpha: 0.88),
                      ),
                    ),
                  ],
                  if (banner.ctaText != null &&
                      banner.ctaText!.trim().isNotEmpty) ...[
                    const SizedBox(height: 10),
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 14,
                        vertical: 6,
                      ),
                      decoration: BoxDecoration(
                        color: Colors.white,
                        borderRadius: BorderRadius.circular(99),
                      ),
                      child: Text(
                        banner.ctaText!.trim(),
                        style: const TextStyle(
                          fontFamily: AppTheme.fontFamily,
                          fontSize: 12,
                          fontWeight: FontWeight.w800,
                          color: TazaColors.inkEspresso,
                        ),
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
