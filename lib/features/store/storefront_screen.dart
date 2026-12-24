import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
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
import '../../widgets/taza_filter_sort_sheet.dart';
import '../../widgets/taza_product_card.dart';
import '../cart/cart_checkout_screen.dart';
import 'instamart_product_sheet.dart';

/// Screen 4: Taza Split-Pane Category Browse Storefront.
/// - Clean white header (`←`, Category/Store title, real delivery promise · X items, circular Search button)
/// - 80px Left Sub-Category / Category Rail (`#FFF1EA` soft peach active fill + 3px `#C84B1F` bar)
/// - Right Pane: Pill filter strip (`Sort | Brand | In Stock | Price`), responsive `TazaProductCard`
///   grid, dark-cocoa (`#4A2212`) inline Combo/Bundle spotlight card, and shared Variant Picker sheet
/// - Floating burnt-orange Cart summary pill at bottom when bag has items!
class StorefrontScreen extends StatefulWidget {
  const StorefrontScreen({
    super.key,
    required this.store,
    this.initialCategory,
  });

  final MarketplaceStore store;
  final String? initialCategory;

  @override
  State<StorefrontScreen> createState() => _StorefrontScreenState();
}

class _StorefrontScreenState extends State<StorefrontScreen> {
  StorefrontDetail? _detail;
  List<ProductItem> _rawItems = const [];
  List<ProductItem> _items = const [];
  int _page = 1;
  bool _hasMore = false;
  bool _loadingMore = false;
  bool _loading = true;
  String? _error;

  String _selectedRailKey = 'All';
  bool _showSearch = false;
  TazaFilterState _filterState = TazaFilterState.empty;
  final TextEditingController _searchCtrl = TextEditingController();

  @override
  void initState() {
    super.initState();
    if (widget.initialCategory != null && widget.initialCategory!.trim().isNotEmpty) {
      _selectedRailKey = widget.initialCategory!.trim();
    }
    WidgetsBinding.instance.addPostFrameCallback((_) => _loadStorefront());
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadStorefront() async {
    final state = AppStateScope.of(context);
    setState(() {
      _loading = true;
      _error = null;
      _page = 1;
      _hasMore = false;
      _loadingMore = false;
    });
    try {
      final addr = state.activeAddress;
      final cleanPin = addr?.pincode.trim();
      final effectivePincode =
          (cleanPin != null && cleanPin.isNotEmpty) ? cleanPin : null;
      final results = await Future.wait([
        state.api.fetchStorefront(
          widget.store.slug,
          fallbackStore: widget.store,
          pincode: effectivePincode,
          lat: addr?.lat,
          lng: addr?.lng,
        ),
        state.api.fetchStoreItemsPage(
          widget.store.slug,
          storeName: widget.store.name,
          page: 1,
          perPage: 60,
          pincode: effectivePincode,
          lat: addr?.lat,
          lng: addr?.lng,
        ),
      ]);
      final detail = results[0] as StorefrontDetail;
      final pageRes = results[1] as PaginatedProducts;
      unawaited(state.syncStoreFavourites(widget.store.slug));

      if (!mounted) return;
      setState(() {
        _detail = detail;
        _rawItems = pageRes.rawItems.isNotEmpty ? pageRes.rawItems : pageRes.items;
        _items = pageRes.items;
        _page = pageRes.currentPage;
        _hasMore = pageRes.hasMore;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.toString();
        _loading = false;
      });
    }
  }

  Future<void> _loadMoreItems() async {
    if (_loading || _loadingMore || !_hasMore) return;
    setState(() => _loadingMore = true);
    try {
      final state = AppStateScope.of(context);
      final addr = state.activeAddress;
      final cleanPin = addr?.pincode.trim();
      final effectivePincode =
          (cleanPin != null && cleanPin.isNotEmpty) ? cleanPin : null;
      final pageRes = await state.api.fetchStoreItemsPage(
        widget.store.slug,
        storeName: widget.store.name,
        page: _page + 1,
        perPage: 60,
        pincode: effectivePincode,
        lat: addr?.lat,
        lng: addr?.lng,
      );
      if (!mounted) return;
      final incomingRaw =
          pageRes.rawItems.isNotEmpty ? pageRes.rawItems : pageRes.items;
      final seenIds = <String>{for (final item in _rawItems) item.id};
      final merged = List<ProductItem>.from(_rawItems);
      for (final item in incomingRaw) {
        if (seenIds.add(item.id)) merged.add(item);
      }
      setState(() {
        _rawItems = merged;
        _items = groupProductVariants(merged);
        _page = pageRes.currentPage;
        _hasMore = pageRes.hasMore && incomingRaw.isNotEmpty;
        _loadingMore = false;
      });
    } catch (_) {
      if (mounted) setState(() => _loadingMore = false);
    }
  }

  List<({String name, String? imageUrl})> get _railEntries {
    final entries = <({String name, String? imageUrl})>[
      (name: 'All', imageUrl: null),
    ];
    final seen = <String>{'all'};

    // If initialCategory was set and subcategories exist under it, match by
    // both categoryName AND parent categoryId (F-32)!
    final initCat = widget.initialCategory?.toLowerCase();
    if (initCat != null && (_detail?.subCategories.isNotEmpty ?? false)) {
      String? parentCatId;
      for (final c in _detail!.categories) {
        if (c.name.toLowerCase() == initCat) {
          parentCatId = c.id;
          break;
        }
      }
      for (final sub in _detail!.subCategories) {
        final match = sub.categoryName?.toLowerCase() == initCat ||
            (parentCatId != null && sub.categoryId == parentCatId);
        if (match && seen.add(sub.name.toLowerCase())) {
          entries.add((name: sub.name, imageUrl: sub.imageUrl));
        }
      }
    }

    for (final c in _detail?.categories ?? const <StoreCategory>[]) {
      if (c.name.isNotEmpty && seen.add(c.name.toLowerCase())) {
        entries.add((name: c.name, imageUrl: c.imageUrl));
      }
    }
    for (final item in _items) {
      final cat = item.category?.trim();
      if (cat != null && cat.isNotEmpty && seen.add(cat.toLowerCase())) {
        entries.add((name: cat, imageUrl: item.imageUrl));
      }
    }
    return entries;
  }

  List<ProductItem> get _railAndSearchItems {
    final q = _searchCtrl.text.trim().toLowerCase();
    final rail = _selectedRailKey.toLowerCase();

    return _items.where((item) {
      if (rail != 'all') {
        final catMatch = (item.category ?? '').toLowerCase() == rail;
        final subMatch = (item.subCategory ?? '').toLowerCase() == rail;
        if (!catMatch && !subMatch) return false;
      }
      if (q.isEmpty) return true;
      return item.name.toLowerCase().contains(q) ||
          (item.brand ?? '').toLowerCase().contains(q) ||
          (item.category ?? '').toLowerCase().contains(q);
    }).toList();
  }

  List<ProductItem> get _filteredItems =>
      _filterState.apply(_railAndSearchItems);

  ProductItem? get _comboSpotlight {
    for (final item in _items) {
      if (item.comboComponents.isNotEmpty) return item;
    }
    return null;
  }

  Future<void> _handleAddProduct(ProductItem item, GlobalKey sourceKey) async {
    final activeStore = _detail?.store ?? widget.store;
    if (item.variants.length > 1) {
      await showTazaVariantPickerSheet(
        context,
        item: item,
        store: activeStore,
      );
      return;
    }
    final state = AppStateScope.of(context);
    final added = await addItemWithStoreGuard(
      context: context,
      appState: state,
      item: item,
      store: activeStore,
    );
    if (!added || !mounted) return;
    FlyToCartAnimator.launch(
      context,
      sourceKey: sourceKey,
      accentColor: context.taza.brand,
    );
  }

  Future<void> _openFilterSortSheet() async {
    final updated = await showTazaFilterSortSheet(
      context,
      items: _railAndSearchItems,
      initial: _filterState,
    );
    if (updated != null && mounted) {
      setState(() => _filterState = updated);
    }
  }

  void _openProductDetail(ProductItem item) {
    final activeStore = _detail?.store ?? widget.store;
    final siblings = _filteredItems.isNotEmpty ? _filteredItems : _items;
    showInstamartProductPopup(
      context,
      item: item,
      siblingItems: siblings,
      store: activeStore,
      returnPolicy: _detail?.returnPolicy ?? const ReturnPolicy(),
    );
  }

  @override
  Widget build(BuildContext context) {
    final state = AppStateScope.of(context);
    final taza = context.taza;
    final activeStore = _detail?.store ?? widget.store;
    final railEntries = _railEntries;
    final filtered = _filteredItems;
    final showCategoryImages = _detail?.showCategoryImages ?? true;
    final combo = _comboSpotlight;
    final hasCartItems = state.cartItemCount > 0;
    final title = _selectedRailKey == 'All'
        ? activeStore.name
        : _selectedRailKey;
    final etaText = formatEtaOrNull(
      activeStore.etaMinutes,
      fallbackLabel:
          _detail?.deliveryPromiseLabel ?? activeStore.deliveryPromiseLabel,
    );
    final subtitleParts = <String>[
      ?etaText,
      '${filtered.length} ${filtered.length == 1 ? 'item' : 'items'}',
    ];

    return Scaffold(
      backgroundColor: taza.canvas,
      appBar: AppBar(
        backgroundColor: taza.surface,
        elevation: 0,
        leading: IconButton(
          icon: Icon(Icons.arrow_back_rounded, color: taza.ink),
          onPressed: () => Navigator.of(context).pop(),
        ),
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              title,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TazaType.sectionTitle(size: 17, color: taza.ink),
            ),
            Text(
              subtitleParts.join(' · '),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TazaType.eta(
                size: 12,
                color: taza.inkMuted,
                weight: FontWeight.w500,
              ),
            ),
          ],
        ),
        actions: [
          Padding(
            padding: const EdgeInsets.only(right: 12),
            child: InkWell(
              onTap: () => setState(() {
                _showSearch = !_showSearch;
                if (!_showSearch) _searchCtrl.clear();
              }),
              borderRadius: BorderRadius.circular(99),
              child: Container(
                width: 38,
                height: 38,
                decoration: BoxDecoration(
                  color: taza.highlightTile,
                  shape: BoxShape.circle,
                  border: Border.all(color: taza.border),
                ),
                child: Icon(
                  _showSearch ? Icons.close_rounded : Icons.search_rounded,
                  color: taza.ink,
                  size: 19,
                ),
              ),
            ),
          ),
        ],
        bottom: PreferredSize(
          preferredSize: Size.fromHeight(_showSearch ? 58 : 1),
          child: Column(
            children: [
              if (_showSearch)
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
                  child: TextField(
                    controller: _searchCtrl,
                    autofocus: true,
                    onChanged: (_) => setState(() {}),
                    decoration: InputDecoration(
                      hintText: 'Search inside ${activeStore.name}...',
                      prefixIcon: const Icon(Icons.search_rounded, size: 19),
                      isDense: true,
                    ),
                  ),
                ),
              Divider(height: 1, color: taza.border),
            ],
          ),
        ),
      ),
      body: Stack(
        children: [
          Column(
            children: [
              if (!(_detail?.isOpen ?? activeStore.isOpen))
                Padding(
                  padding: const EdgeInsets.fromLTRB(12, 10, 12, 8),
                  child: StoreClosedBanner(
                    key: const Key('storefront_closed_banner'),
                    store: activeStore,
                    nextOpenLabel: _detail?.nextOpenLabel,
                    hoursLabel: _detail?.hoursLabel,
                    closedMessage: _detail?.closedMessage,
                    allowScheduledOrdersWhenClosed:
                        _detail?.allowScheduledOrdersWhenClosed,
                    compact: true,
                  ),
                ),
              Expanded(
                child: Row(
                  children: [
              // 80px Left Sub-Category / Category Rail (Image 4)
              Container(
                key: const Key('storefront_left_rail'),
                width: 80,
                decoration: BoxDecoration(
                  color: taza.surface,
                  border: Border(right: BorderSide(color: taza.border)),
                ),
                child: ListView.builder(
                  padding: EdgeInsets.only(bottom: hasCartItems ? 96 : 24),
                  itemCount: railEntries.length,
                  itemBuilder: (_, i) {
                    final entry = railEntries[i];
                    final selected =
                        entry.name.toLowerCase() == _selectedRailKey.toLowerCase();
                    final hasPhoto = showCategoryImages &&
                        entry.imageUrl != null &&
                        entry.imageUrl!.trim().isNotEmpty;
                    return InkWell(
                      key: Key('rail_item_${entry.name}'),
                      onTap: () {
                        HapticFeedback.selectionClick();
                        setState(() => _selectedRailKey = entry.name);
                      },
                      child: Container(
                        padding: const EdgeInsets.symmetric(
                          vertical: 10,
                          horizontal: 6,
                        ),
                        decoration: BoxDecoration(
                          color: selected ? taza.peachSoft : Colors.transparent,
                          border: Border(
                            left: BorderSide(
                              color: selected ? taza.brand : Colors.transparent,
                              width: 3,
                            ),
                          ),
                        ),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            if (hasPhoto)
                              NetworkProductImage(
                                imageUrl: entry.imageUrl,
                                width: 44,
                                height: 44,
                                padding: const EdgeInsets.all(4),
                                borderRadius: BorderRadius.circular(12),
                                backgroundColor: taza.pedestal,
                              )
                            else
                              TazaCategoryIcon(
                                categoryName: entry.name,
                                size: 44,
                                borderRadius: 12,
                              ),
                            const SizedBox(height: 5),
                            Text(
                              entry.name,
                              maxLines: 2,
                              overflow: TextOverflow.ellipsis,
                              textAlign: TextAlign.center,
                              style: TextStyle(
                                fontFamily: AppTheme.fontFamily,
                                fontSize: 11,
                                height: 1.15,
                                fontWeight:
                                    selected ? FontWeight.w800 : FontWeight.w500,
                                color: selected
                                    ? (taza.isDark ? taza.brand : taza.cocoa)
                                    : taza.inkMuted,
                              ),
                            ),
                          ],
                        ),
                      ),
                    );
                  },
                ),
              ),

              // Right Pane: Pill Filters + 2-Col Mobile / 4-Col Wide Product Grid + Inline Combo Banner
              Expanded(
                child: Column(
                  children: [
                    // Horizontally Scrollable Pill Filter Strip
                    SizedBox(
                      height: 48,
                      child: ListView(
                        scrollDirection: Axis.horizontal,
                        padding: const EdgeInsets.symmetric(
                          horizontal: 10,
                          vertical: 8,
                        ),
                        children: [
                          _FilterPill(
                            key: const Key('storefront_filter_sort_btn'),
                            icon: Icons.tune_rounded,
                            label: _filterState.activeFilterCount > 0
                                ? 'Sort (${_filterState.activeFilterCount})'
                                : (_filterState.sortBy == 'relevance'
                                    ? 'Sort'
                                    : 'Sorted'),
                            active: _filterState.hasActiveFilters,
                            onTap: _openFilterSortSheet,
                          ),
                          const SizedBox(width: 8),
                          _FilterPill(
                            label: _filterState.selectedBrands.isEmpty
                                ? 'Brand'
                                : (_filterState.selectedBrands.length == 1
                                    ? _filterState.selectedBrands.first
                                    : 'Brands (${_filterState.selectedBrands.length})'),
                            active: _filterState.selectedBrands.isNotEmpty,
                            onTap: _openFilterSortSheet,
                          ),
                          const SizedBox(width: 8),
                          _FilterPill(
                            label: 'In Stock',
                            active: _filterState.inStockOnly,
                            onTap: () => setState(() {
                              _filterState = _filterState.copyWith(
                                inStockOnly: !_filterState.inStockOnly,
                              );
                            }),
                          ),
                          const SizedBox(width: 8),
                          _FilterPill(
                            label: 'Price',
                            active: _filterState.selectedPriceRange != null ||
                                _filterState.sortBy == 'price_asc' ||
                                _filterState.sortBy == 'price_desc',
                            onTap: _openFilterSortSheet,
                          ),
                        ],
                      ),
                    ),
                    Divider(height: 1, color: taza.border),

                    // Main Product Grid (Image 1: strictly 2 cols on mobile, 4 cols on wide >= 680)
                    Expanded(
                      child: LayoutBuilder(
                        builder: (ctx, constraints) {
                          final availableWidth =
                              constraints.maxWidth.clamp(200.0, 1400.0);
                          final gridCols = availableWidth >= 680 ? 4 : 2;
                          const gridSpacing = 8.0;
                          final cellW = ((availableWidth -
                                      20 -
                                      (gridCols - 1) * gridSpacing) /
                                  gridCols)
                              .clamp(100.0, 320.0);
                          final cardExtent = (cellW + 84.0).clamp(192.0, 420.0);

                          if (_loading) {
                            return Padding(
                              padding: const EdgeInsets.all(10),
                              child: GridView.builder(
                                key: const Key('storefront_shimmer_grid'),
                                gridDelegate:
                                    SliverGridDelegateWithFixedCrossAxisCount(
                                  crossAxisCount: gridCols,
                                  mainAxisSpacing: 10,
                                  crossAxisSpacing: gridSpacing,
                                  mainAxisExtent: cardExtent,
                                ),
                                itemCount: 8,
                                itemBuilder: (_, _) =>
                                    TazaShimmerBox(height: cardExtent),
                              ),
                            );
                          }
                          if (_error != null && _items.isEmpty) {
                            return TazaErrorView.fromError(
                              _error!,
                              key: const Key('storefront_error_view'),
                              title: 'Could not load store catalog',
                              retryLabel: 'Try Again',
                              onRetry: _loadStorefront,
                            );
                          }
                          if (filtered.isEmpty) {
                            return const TazaErrorView(
                              kind: TazaErrorKind.notFound,
                              title: 'No matching items',
                              message:
                                  'Try another aisle or clear your filters.',
                            );
                          }
                          return RefreshIndicator(
                            color: taza.brand,
                            onRefresh: _loadStorefront,
                            child: CustomScrollView(
                              slivers: [
                                SliverPadding(
                                  padding: const EdgeInsets.fromLTRB(
                                    10,
                                    10,
                                    10,
                                    12,
                                  ),
                                  sliver: SliverGrid(
                                    key: const Key('storefront_product_grid'),
                                    gridDelegate:
                                        SliverGridDelegateWithFixedCrossAxisCount(
                                      crossAxisCount: gridCols,
                                      mainAxisSpacing: 10,
                                      crossAxisSpacing: gridSpacing,
                                      mainAxisExtent: cardExtent,
                                    ),
                                    delegate: SliverChildBuilderDelegate(
                                      (ctx, idx) {
                                        final item = filtered[idx];
                                        return TazaProductCard(
                                          item: item,
                                          store: activeStore,
                                          showEta: false,
                                          onTap: () => _openProductDetail(item),
                                          onAdd: (k) =>
                                              _handleAddProduct(item, k),
                                        );
                                      },
                                      childCount: filtered.length,
                                    ),
                                  ),
                                ),

                                // Inline Dark-Cocoa Bundle Spotlight Banner
                                if (combo != null)
                                  SliverToBoxAdapter(
                                    child: Padding(
                                      padding: const EdgeInsets.fromLTRB(
                                        10,
                                        4,
                                        10,
                                        14,
                                      ),
                                      child: InkWell(
                                        onTap: () => _openProductDetail(combo),
                                        borderRadius: BorderRadius.circular(16),
                                        child: Container(
                                          padding: const EdgeInsets.all(14),
                                          decoration: BoxDecoration(
                                            color: taza.cocoa,
                                            borderRadius:
                                                BorderRadius.circular(16),
                                          ),
                                          child: Row(
                                            children: [
                                              Expanded(
                                                child: Column(
                                                  crossAxisAlignment:
                                                      CrossAxisAlignment.start,
                                                  children: [
                                                    Text(
                                                      combo.name,
                                                      maxLines: 2,
                                                      overflow:
                                                          TextOverflow.ellipsis,
                                                      style: const TextStyle(
                                                        fontFamily: AppTheme
                                                            .fontFamily,
                                                        fontSize: 15,
                                                        fontWeight:
                                                            FontWeight.w800,
                                                        color: Colors.white,
                                                      ),
                                                    ),
                                                    const SizedBox(height: 4),
                                                    Text(
                                                      '${combo.comboComponents.length} items · ${formatPaise(combo.sellingPricePaise)}',
                                                      style: TazaType.eta(
                                                        size: 12,
                                                        color: Colors.white
                                                            .withValues(
                                                          alpha: 0.85,
                                                        ),
                                                        weight: FontWeight.w500,
                                                      ),
                                                    ),
                                                  ],
                                                ),
                                              ),
                                              const SizedBox(width: 10),
                                              Container(
                                                padding:
                                                    const EdgeInsets.symmetric(
                                                  horizontal: 14,
                                                  vertical: 8,
                                                ),
                                                decoration: BoxDecoration(
                                                  color: Colors.white,
                                                  borderRadius:
                                                      BorderRadius.circular(99),
                                                ),
                                                child: const Text(
                                                  'Bundle',
                                                  style: TextStyle(
                                                    fontFamily:
                                                        AppTheme.fontFamily,
                                                    fontSize: 12.5,
                                                    fontWeight: FontWeight.w800,
                                                    color:
                                                        TazaColors.inkEspresso,
                                                  ),
                                                ),
                                              ),
                                            ],
                                          ),
                                        ),
                                      ),
                                    ),
                                  ),

                                if (_hasMore)
                                  SliverToBoxAdapter(
                                    child: Padding(
                                      padding: const EdgeInsets.fromLTRB(
                                        10,
                                        4,
                                        10,
                                        12,
                                      ),
                                      child: SizedBox(
                                        width: double.infinity,
                                        height: 44,
                                        child: OutlinedButton.icon(
                                          key: const Key(
                                            'storefront_load_more_btn',
                                          ),
                                          onPressed: _loadingMore
                                              ? null
                                              : _loadMoreItems,
                                          icon: _loadingMore
                                              ? const SizedBox(
                                                  width: 16,
                                                  height: 16,
                                                  child:
                                                      CircularProgressIndicator(
                                                    strokeWidth: 2,
                                                  ),
                                                )
                                              : const Icon(
                                                  Icons.expand_more_rounded,
                                                  size: 20,
                                                ),
                                          label: Text(
                                            _loadingMore
                                                ? 'Loading more...'
                                                : 'Load more products',
                                          ),
                                        ),
                                      ),
                                    ),
                                  ),

                                SliverToBoxAdapter(
                                  child: SizedBox(
                                    height: hasCartItems ? 92 : 24,
                                  ),
                                ),
                              ],
                            ),
                          );
                        },
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
              ),
            ],
          ),

          // Floating Burnt-Orange Cart Pill (Image 4 bottom)
          if (hasCartItems)
            Positioned(
              left: 16,
              right: 16,
              bottom: 14,
              child: SafeArea(
                top: false,
                child: Material(
                  color: Colors.transparent,
                  child: InkWell(
                    key: const Key('storefront_mini_cart_bar'),
                    onTap: () => Navigator.of(context).push(
                      TazaPageRoute<void>(
                        builder: (_) =>
                            const CartCheckoutScreen(isStandalone: true),
                      ),
                    ),
                    borderRadius: BorderRadius.circular(99),
                    child: Container(
                      height: 56,
                      padding: const EdgeInsets.symmetric(horizontal: 12),
                      decoration: BoxDecoration(
                        color: taza.brand,
                        borderRadius: BorderRadius.circular(99),
                        boxShadow: [
                          BoxShadow(
                            color: taza.brand.withValues(alpha: 0.35),
                            blurRadius: 16,
                            offset: const Offset(0, 6),
                          ),
                        ],
                      ),
                      child: Row(
                        children: [
                          SizedBox(
                            width: 32 +
                                (state.cartItems.take(3).length - 1)
                                        .clamp(0, 2) *
                                    18.0,
                            height: 32,
                            child: Stack(
                              children: [
                                for (var i = 0;
                                    i < state.cartItems.take(3).length;
                                    i++)
                                  Positioned(
                                    left: i * 18.0,
                                    child: Container(
                                      width: 32,
                                      height: 32,
                                      decoration: BoxDecoration(
                                        color: taza.pedestal,
                                        shape: BoxShape.circle,
                                        border: Border.all(
                                          color: Colors.white,
                                          width: 1.6,
                                        ),
                                      ),
                                      clipBehavior: Clip.antiAlias,
                                      child: NetworkProductImage(
                                        imageUrl: state.cartItems[i].item.imageUrl,
                                        padding: const EdgeInsets.all(3),
                                        borderRadius: BorderRadius.circular(99),
                                        backgroundColor: taza.pedestal,
                                      ),
                                    ),
                                  ),
                              ],
                            ),
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: TazaAnimatedCountFlip(
                              valueKey: ValueKey('sf_count_${state.cartItemCount}'),
                              child: Text(
                                '${state.cartItemCount} ${state.cartItemCount == 1 ? 'item' : 'items'}',
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TazaType.price(
                                  size: 13,
                                  color: Colors.white,
                                  weight: FontWeight.w700,
                                ),
                              ),
                            ),
                          ),
                          const SizedBox(width: 6),
                          Flexible(
                            flex: 0,
                            child: TazaAnimatedCountFlip(
                              valueKey: ValueKey('sf_total_${state.cartSubtotalPaise}'),
                              alignment: Alignment.centerRight,
                              child: Text(
                                formatPaise(state.cartSubtotalPaise),
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TazaType.price(
                                  size: 14,
                                  color: Colors.white,
                                  weight: FontWeight.w800,
                                ),
                              ),
                            ),
                          ),
                          Container(
                            width: 1,
                            height: 16,
                            margin: const EdgeInsets.symmetric(horizontal: 8),
                            color: Colors.white.withValues(alpha: 0.35),
                          ),
                          const Text(
                            'View cart',
                            maxLines: 1,
                            style: TextStyle(
                              fontFamily: AppTheme.fontFamily,
                              fontSize: 13,
                              fontWeight: FontWeight.w800,
                              color: Colors.white,
                            ),
                          ),
                          const Icon(
                            Icons.chevron_right_rounded,
                            color: Colors.white,
                            size: 17,
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

class _FilterPill extends StatelessWidget {
  const _FilterPill({
    super.key,
    this.icon,
    required this.label,
    required this.active,
    required this.onTap,
  });

  final IconData? icon;
  final String label;
  final bool active;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    return GestureDetector(
      onTap: onTap,
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 180),
        padding: const EdgeInsets.symmetric(horizontal: 12),
        decoration: BoxDecoration(
          color: active ? taza.peachSoft : taza.surface,
          borderRadius: BorderRadius.circular(99),
          border: Border.all(
            color: active ? taza.brand : taza.border,
            width: active ? 1.3 : 1,
          ),
        ),
        alignment: Alignment.center,
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (icon != null) ...[
              Icon(icon, size: 14, color: active ? taza.brand : taza.ink),
              const SizedBox(width: 4),
            ],
            Text(
              label,
              style: TextStyle(
                fontFamily: AppTheme.fontFamily,
                fontSize: 12,
                fontWeight: active ? FontWeight.w800 : FontWeight.w600,
                color: active
                    ? (taza.isDark ? taza.brand : taza.cocoa)
                    : taza.ink,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
