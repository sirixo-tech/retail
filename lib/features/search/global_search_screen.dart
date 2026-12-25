import 'dart:async';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../../core/fly_to_cart.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/theme.dart';
import '../../state/app_state.dart';
import '../../widgets/common_widgets.dart';
import '../../widgets/taza_animations.dart';
import '../../widgets/taza_category_icon.dart';
import '../../widgets/taza_error_view.dart';
import '../../widgets/taza_filter_sort_sheet.dart';
import '../../widgets/taza_product_card.dart';
import '../../widgets/taza_voice_assistant_sheet.dart';
import '../cart/cart_checkout_screen.dart';
import '../store/instamart_product_sheet.dart';
import '../store/storefront_screen.dart';

/// Taza Single-Store Proximity-Routed Search (Exact Reference Images 3, 4 & 5):
/// - State 1 (Empty — Image 3): Burnt-orange bordered rounded-full input,
///   persisted `Recent searches` (`Clear`), real `Trending near you` peach pills,
///   and 4-column `Explore categories` grid using `TazaCategoryTile`.
/// - State 2 (Live Typing — Image 4): Instant + debounced autocomplete rows with
///   `44×44` `BoxFit.cover` thumbnail, bold-highlighted matching substring,
///   `in $category`, `↖` populate icon, and `See all results for "$q"` row.
/// - State 3 (Submitted Results — Image 5): Warm-stone rounded-full bar,
///   `Sort` button opening Image 9 `TazaFilterSortSheet` + dynamic quick filter chips,
///   `Showing N results for $q` + fuzzy `Did you mean ...?`, 3-col upgraded
///   `TazaProductCard` grid, and floating burnt-orange Cart summary pill!
class GlobalSearchScreen extends StatefulWidget {
  const GlobalSearchScreen({super.key, this.initialQuery});

  final String? initialQuery;

  @override
  State<GlobalSearchScreen> createState() => _GlobalSearchScreenState();
}

class _GlobalSearchScreenState extends State<GlobalSearchScreen> {
  static const String _kRecentSearchesKey = 'selfx_recent_searches';
  static const int _kMaxRecentSearches = 8;

  final TextEditingController _queryCtrl = TextEditingController();
  final FocusNode _searchFocus = FocusNode();
  Timer? _debounce;

  List<String> _recentSearches = const [];
  List<ProductItem> _remoteRawResults = const [];
  List<ProductItem> _remoteResults = const [];
  int _searchPage = 1;
  bool _searchHasMore = false;
  bool _loadingMoreResults = false;
  bool _searching = false;
  bool _submitted = false;
  String? _error;

  TazaFilterState _filterState = TazaFilterState.empty;
  String? _quickChipFilter; // dynamic category / brand / unit one-tap filter

  @override
  void initState() {
    super.initState();
    _loadRecentSearches();
    if (widget.initialQuery != null && widget.initialQuery!.trim().isNotEmpty) {
      final initial = widget.initialQuery!.trim();
      _queryCtrl.text = initial;
      _submitted = true;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _submitSearch(initial);
      });
    } else {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _searchFocus.requestFocus();
      });
    }
  }

  @override
  void didUpdateWidget(covariant GlobalSearchScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.initialQuery != null &&
        widget.initialQuery != oldWidget.initialQuery &&
        widget.initialQuery!.trim().isNotEmpty) {
      final q = widget.initialQuery!.trim();
      _queryCtrl.text = q;
      _submitSearch(q);
    }
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _searchFocus.dispose();
    _queryCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadRecentSearches() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final list = prefs.getStringList(_kRecentSearchesKey) ?? const [];
      if (mounted) {
        setState(() => _recentSearches = list);
      }
    } catch (_) {}
  }

  Future<void> _saveRecentSearch(String term) async {
    final cleaned = term.trim();
    if (cleaned.isEmpty) return;
    final next = <String>[
      cleaned,
      ..._recentSearches
          .where((e) => e.toLowerCase() != cleaned.toLowerCase()),
    ].take(_kMaxRecentSearches).toList();
    setState(() => _recentSearches = next);
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setStringList(_kRecentSearchesKey, next);
    } catch (_) {}
  }

  Future<void> _clearRecentSearches() async {
    setState(() => _recentSearches = const []);
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.remove(_kRecentSearchesKey);
    } catch (_) {}
  }

  void _onQueryChanged(String value) {
    _debounce?.cancel();
    final trimmed = value.trim();
    if (trimmed.isEmpty) {
      setState(() {
        _submitted = false;
        _remoteRawResults = const [];
        _remoteResults = const [];
        _searchPage = 1;
        _searchHasMore = false;
        _loadingMoreResults = false;
        _error = null;
        _searching = false;
        _quickChipFilter = null;
        _filterState = TazaFilterState.empty;
      });
      return;
    }
    setState(() {
      _submitted = false;
      _error = null;
    });
    _debounce = Timer(
      const Duration(milliseconds: 280),
      () => _fetchStoreMatches(trimmed),
    );
  }

  Future<void> _submitSearch(String rawQuery) async {
    final q = rawQuery.trim();
    if (q.isEmpty) return;
    _debounce?.cancel();
    _searchFocus.unfocus();
    _queryCtrl.text = q;
    _queryCtrl.selection = TextSelection.collapsed(offset: q.length);
    setState(() {
      _submitted = true;
      _quickChipFilter = null;
      _filterState = TazaFilterState.empty;
      _error = null;
    });
    unawaited(_saveRecentSearch(q));
    await _fetchStoreMatches(q);
  }

  Future<void> _fetchStoreMatches(String q) async {
    if (!mounted) return;
    final state = AppStateScope.of(context);
    final activeStore = state.activeStore ??
        (state.nearbyStores.isNotEmpty ? state.nearbyStores.first : null);
    if (activeStore == null) {
      setState(() => _searching = false);
      return;
    }

    setState(() {
      _searching = true;
      _error = null;
      _searchPage = 1;
      _searchHasMore = false;
      _loadingMoreResults = false;
    });

    try {
      final addr = state.activeAddress;
      final cleanPin = addr?.pincode.trim();
      final effectivePincode =
          (cleanPin != null && cleanPin.isNotEmpty) ? cleanPin : null;
      final pageRes = await state.api.fetchStoreItemsPage(
        activeStore.slug,
        query: q,
        storeName: activeStore.name,
        page: 1,
        perPage: 40,
        pincode: effectivePincode,
        lat: addr?.lat,
        lng: addr?.lng,
      );
      if (!mounted || _queryCtrl.text.trim().toLowerCase() != q.toLowerCase()) {
        return;
      }
      setState(() {
        _remoteRawResults =
            pageRes.rawItems.isNotEmpty ? pageRes.rawItems : pageRes.items;
        _remoteResults = pageRes.items;
        _searchPage = pageRes.currentPage;
        _searchHasMore = pageRes.hasMore;
        _searching = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.toString();
        _searching = false;
      });
    }
  }

  Future<void> _loadMoreSearchResults(String q) async {
    if (!mounted || _searching || _loadingMoreResults || !_searchHasMore) {
      return;
    }
    final state = AppStateScope.of(context);
    final activeStore = state.activeStore ??
        (state.nearbyStores.isNotEmpty ? state.nearbyStores.first : null);
    if (activeStore == null) return;

    setState(() => _loadingMoreResults = true);
    try {
      final addr = state.activeAddress;
      final cleanPin = addr?.pincode.trim();
      final effectivePincode =
          (cleanPin != null && cleanPin.isNotEmpty) ? cleanPin : null;
      final pageRes = await state.api.fetchStoreItemsPage(
        activeStore.slug,
        query: q,
        storeName: activeStore.name,
        page: _searchPage + 1,
        perPage: 40,
        pincode: effectivePincode,
        lat: addr?.lat,
        lng: addr?.lng,
      );
      if (!mounted || _queryCtrl.text.trim().toLowerCase() != q.toLowerCase()) {
        return;
      }
      final incomingRaw =
          pageRes.rawItems.isNotEmpty ? pageRes.rawItems : pageRes.items;
      final seenIds = <String>{for (final item in _remoteRawResults) item.id};
      final merged = List<ProductItem>.from(_remoteRawResults);
      for (final item in incomingRaw) {
        if (seenIds.add(item.id)) merged.add(item);
      }
      setState(() {
        _remoteRawResults = merged;
        _remoteResults = groupProductVariants(merged);
        _searchPage = pageRes.currentPage;
        _searchHasMore = pageRes.hasMore && incomingRaw.isNotEmpty;
        _loadingMoreResults = false;
      });
    } catch (_) {
      if (mounted) setState(() => _loadingMoreResults = false);
    }
  }

  /// Merges instant local active-store catalog matches with backend `/stores/{slug}/items?q=`
  /// results (deduplicated by `item.id`) so autocomplete is instantaneous AND complete!
  List<ProductItem> _combinedMatches(AppState state, String query) {
    final q = query.trim().toLowerCase();
    if (q.isEmpty) return const [];

    bool matchesQuery(ProductItem item) {
      return item.name.toLowerCase().contains(q) ||
          (item.category ?? '').toLowerCase().contains(q) ||
          (item.subCategory ?? '').toLowerCase().contains(q) ||
          (item.brand ?? '').toLowerCase().contains(q) ||
          item.packUnitLabel.toLowerCase().contains(q);
    }

    final seenIds = <String>{};
    final out = <ProductItem>[];

    for (final item in _remoteResults) {
      if (matchesQuery(item) && seenIds.add(item.id)) {
        out.add(item);
      }
    }
    for (final item in state.activeStoreItems) {
      if (matchesQuery(item) && seenIds.add(item.id)) {
        out.add(item);
      }
    }
    // If backend returned fuzzy/stemmed results that don't strictly contain substring,
    // keep them too so server-side synonyms work cleanly.
    if (out.isEmpty && _remoteResults.isNotEmpty) {
      for (final item in _remoteResults) {
        if (seenIds.add(item.id)) out.add(item);
      }
    }
    return out;
  }

  List<String> _extractQuickChips(List<ProductItem> matches) {
    final chips = <String>[];
    final seen = <String>{};
    void addChip(String? raw) {
      final s = raw?.trim();
      if (s == null || s.isEmpty || s.length > 22) return;
      if (seen.add(s.toLowerCase())) chips.add(s);
    }

    for (final item in matches) {
      addChip(item.subCategory);
      addChip(item.category);
      if (chips.length >= 4) break;
    }
    for (final item in matches) {
      addChip(item.brand);
      addChip(item.packUnitLabel);
      if (chips.length >= 6) break;
    }
    return chips;
  }

  List<ProductItem> _applyAllFilters(List<ProductItem> rawMatches) {
    var list = _filterState.apply(rawMatches);
    if (_quickChipFilter != null) {
      final needle = _quickChipFilter!.toLowerCase();
      list = list.where((item) {
        return (item.category ?? '').trim().toLowerCase() == needle ||
            (item.subCategory ?? '').trim().toLowerCase() == needle ||
            (item.brand ?? '').trim().toLowerCase() == needle ||
            item.packUnitLabel.trim().toLowerCase() == needle;
      }).toList();
    }
    return list;
  }

  /// Fuzzy "Did you mean ...?" strictly against active store's REAL products.
  String? _computeDidYouMean(AppState state, String query, int resultCount) {
    final q = query.trim().toLowerCase();
    if (q.length < 3 || resultCount >= 3) return null;
    final catalog = state.activeStoreItems;
    if (catalog.isEmpty) return null;

    String? bestName;
    int bestDist = 999;

    for (final item in catalog) {
      final name = item.name.trim();
      final lower = name.toLowerCase();
      if (lower == q) continue;
      if (lower.startsWith(q) && resultCount == 0) {
        return name;
      }
      final words = lower.split(RegExp(r'\s+'));
      var minWordDist = _levenshtein(q, lower);
      for (final w in words) {
        if (w.length < 3) continue;
        final d = _levenshtein(q, w);
        if (d < minWordDist) minWordDist = d;
      }
      if (minWordDist < bestDist) {
        bestDist = minWordDist;
        bestName = name;
      }
    }

    final threshold = q.length <= 4 ? 1 : (q.length <= 7 ? 2 : 3);
    if (bestName != null && bestDist <= threshold) {
      return bestName;
    }
    return null;
  }

  static int _levenshtein(String a, String b) {
    if (a == b) return 0;
    if (a.isEmpty) return b.length;
    if (b.isEmpty) return a.length;
    final prev = List<int>.generate(b.length + 1, (i) => i);
    final curr = List<int>.filled(b.length + 1, 0);
    for (var i = 1; i <= a.length; i++) {
      curr[0] = i;
      for (var j = 1; j <= b.length; j++) {
        final cost = a.codeUnitAt(i - 1) == b.codeUnitAt(j - 1) ? 0 : 1;
        curr[j] = math.min(
          math.min(curr[j - 1] + 1, prev[j] + 1),
          prev[j - 1] + cost,
        );
      }
      for (var j = 0; j <= b.length; j++) {
        prev[j] = curr[j];
      }
    }
    return prev[b.length];
  }

  String _dynamicSearchHint(AppState state) {
    final samples = <String>[];
    final seen = <String>{};
    for (final cat in state.activeStoreDetail?.categories ?? const <StoreCategory>[]) {
      final n = cat.name.trim();
      if (n.isNotEmpty && seen.add(n.toLowerCase())) {
        samples.add(n.toLowerCase());
      }
      if (samples.length >= 2) break;
    }
    for (final item in state.activeStoreItems) {
      if (samples.length >= 3) break;
      final firstWord = item.name.trim().split(RegExp(r'\s+')).first;
      if (firstWord.length >= 3 && seen.add(firstWord.toLowerCase())) {
        samples.add(firstWord.toLowerCase());
      }
    }
    if (samples.isEmpty) {
      final storeName = state.activeStore?.name;
      return storeName != null ? 'Search in $storeName...' : 'Search products...';
    }
    return 'Search for ${samples.join(', ')}...';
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

  List<String> _trendingProductTerms(AppState state) {
    final items = state.activeStoreItems;
    if (items.isEmpty) return const [];
    final popular = items.where((i) => i.isPopular).toList();
    final ordered = <ProductItem>[
      ...popular,
      ...items.where((i) => !i.isPopular),
    ];
    final terms = <String>[];
    final seen = <String>{};
    for (final item in ordered) {
      final n = item.name.trim();
      if (n.isNotEmpty && seen.add(n.toLowerCase())) {
        terms.add(n);
      }
      if (terms.length >= 6) break;
    }
    return terms;
  }

  MarketplaceStore _activeStoreOrFallback(AppState state, ProductItem item) {
    return state.activeStore ??
        state.resolveStore(
          slug: item.storeSlug ?? 'store',
          name: item.storeName ?? 'Store',
          id: item.storeId,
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
    final ok = await addItemWithStoreGuard(
      context: context,
      appState: state,
      item: item,
      store: store,
    );
    if (!ok || !mounted) return;
    FlyToCartAnimator.launch(
      context,
      sourceKey: sourceKey,
      accentColor: context.taza.brand,
    );
  }

  @override
  Widget build(BuildContext context) {
    final state = AppStateScope.of(context);
    final taza = context.taza;
    final query = _queryCtrl.text.trim();
    final hasQuery = query.isNotEmpty;
    final isResultsState = hasQuery && _submitted;
    final isTypingState = hasQuery && !_submitted;
    final rawMatches = hasQuery ? _combinedMatches(state, query) : const <ProductItem>[];
    final filteredResults = isResultsState
        ? _applyAllFilters(rawMatches)
        : rawMatches;
    final hasCart = state.cartItemCount > 0;

    return Scaffold(
      backgroundColor: taza.canvas,
      body: SafeArea(
        bottom: false,
        child: Stack(
          children: [
            Column(
              children: [
                // Top Search Bar + Animated Voice Assistant Button (Images 1, 3, 4 & 5)
                Container(
                  color: taza.surface,
                  padding: const EdgeInsets.fromLTRB(16, 10, 16, 10),
                  child: Row(
                    children: [
                      Expanded(
                        child: Container(
                          height: 48,
                          decoration: BoxDecoration(
                            color: isResultsState
                                ? taza.highlightTile
                                : taza.surface,
                            borderRadius: BorderRadius.circular(99),
                            border: Border.all(
                              color: isResultsState ? taza.border : taza.brand,
                              width: isResultsState ? 1.0 : 1.8,
                            ),
                          ),
                          child: Row(
                            children: [
                              IconButton(
                                key: const Key('search_back_btn'),
                                onPressed: () {
                                  if (Navigator.of(context).canPop()) {
                                    Navigator.of(context).pop();
                                  } else {
                                    state.setTabIndex(0);
                                  }
                                },
                                icon: Icon(
                                  Icons.arrow_back_rounded,
                                  color: taza.ink,
                                  size: 20,
                                ),
                              ),
                              Expanded(
                                child: TextField(
                                  key: const Key('global_search_input'),
                                  controller: _queryCtrl,
                                  focusNode: _searchFocus,
                                  onChanged: _onQueryChanged,
                                  onSubmitted: _submitSearch,
                                  onTap: () {
                                    if (_submitted && query.isNotEmpty) {
                                      setState(() => _submitted = false);
                                    }
                                  },
                                  textInputAction: TextInputAction.search,
                                  style: TextStyle(
                                    fontFamily: AppTheme.fontFamily,
                                    fontSize: 15,
                                    fontWeight: FontWeight.w500,
                                    color: taza.ink,
                                  ),
                                  decoration: InputDecoration(
                                    hintText: _dynamicSearchHint(state),
                                    hintStyle: TextStyle(
                                      fontFamily: AppTheme.fontFamily,
                                      fontSize: 14.5,
                                      color: taza.inkMuted,
                                    ),
                                    filled: false,
                                    border: InputBorder.none,
                                    enabledBorder: InputBorder.none,
                                    focusedBorder: InputBorder.none,
                                    isDense: true,
                                    contentPadding:
                                        const EdgeInsets.symmetric(vertical: 12),
                                  ),
                                ),
                              ),
                              if (hasQuery)
                                IconButton(
                                  key: const Key('search_clear_input_btn'),
                                  onPressed: () {
                                    _queryCtrl.clear();
                                    _onQueryChanged('');
                                    _searchFocus.requestFocus();
                                  },
                                  icon: Icon(
                                    Icons.close_rounded,
                                    color: taza.inkMuted,
                                    size: 20,
                                  ),
                                ),
                            ],
                          ),
                        ),
                      ),
                      if (state.isVoiceAssistantAvailable) ...[
                        const SizedBox(width: 8),
                        AnimatedVoiceWaveButton(
                          key: const Key('search_voice_agent_btn'),
                          size: 46,
                          backgroundColor: taza.highlightTile,
                          borderColor: taza.border,
                          barColor: taza.ink,
                          onTap: () => showTazaVoiceAssistantSheet(
                            context,
                            onSearch: (q) => _submitSearch(q),
                            onClearSearch: () {
                              _queryCtrl.clear();
                              _onQueryChanged('');
                            },
                          ),
                        ),
                      ],
                    ],
                  ),
                ),

                // State 3 Filter Pill Strip directly under Search Bar (Image 5)
                if (isResultsState)
                  _buildResultsFilterBar(rawMatches),

                Divider(height: 1, color: taza.border),

                // Main State Switcher
                Expanded(
                  child: !hasQuery
                      ? _buildEmptyState(state)
                      : isTypingState
                          ? _buildAutocompleteState(state, query, rawMatches)
                          : _buildResultsGridState(
                              state,
                              query,
                              rawMatches,
                              filteredResults,
                              hasCart,
                            ),
                ),
              ],
            ),

            // Persistent Floating Burnt-Orange Cart Pill in Results State (Image 5 bottom)
            if (isResultsState && hasCart)
              Positioned(
                left: 16,
                right: 16,
                bottom: 14,
                child: SafeArea(
                  top: false,
                  child: _SearchFloatingCartPill(
                    cartItems: state.cartItems,
                    itemCount: state.cartItemCount,
                    subtotalPaise: state.cartSubtotalPaise,
                    onTap: () => Navigator.of(context).push(
                      TazaPageRoute<void>(
                        builder: (_) =>
                            const CartCheckoutScreen(isStandalone: true),
                      ),
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }

  // ===========================================================================
  // STATE 1 — Empty Query (Image 3)
  // ===========================================================================
  Widget _buildEmptyState(AppState state) {
    final taza = context.taza;
    final trending = _trendingProductTerms(state);
    final categories = _resolveCategories(state);
    final activeStore = state.activeStore;
    final showImages = state.activeStoreDetail?.showCategoryImages ?? true;
    final screenWidth = MediaQuery.of(context).size.width;
    final catCols = screenWidth >= 900 ? 8 : (screenWidth >= 600 ? 6 : 4);

    if (_recentSearches.isEmpty && trending.isEmpty && categories.isEmpty) {
      return const EmptyStateView(
        icon: Icons.search_rounded,
        title: 'Search store catalog',
        subtitle: 'Type a product name, category, or brand to find items fast.',
      );
    }

    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 18, 16, 100),
      children: [
        // 1. Recent searches (Image 3)
        if (_recentSearches.isNotEmpty) ...[
          Row(
            children: [
              Expanded(
                child: Text(
                  'Recent searches',
                  style: TazaType.sectionTitle(size: 16.5, color: taza.ink),
                ),
              ),
              TextButton(
                key: const Key('search_clear_recent_btn'),
                onPressed: _clearRecentSearches,
                style: TextButton.styleFrom(
                  foregroundColor: taza.isDark ? taza.brand : taza.cocoa,
                  padding: const EdgeInsets.symmetric(horizontal: 6),
                  minimumSize: Size.zero,
                  tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                ),
                child: Text(
                  'Clear',
                  style: TextStyle(
                    fontFamily: AppTheme.fontFamily,
                    fontSize: 13.5,
                    fontWeight: FontWeight.w700,
                    color: taza.isDark ? taza.brand : taza.cocoa,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: _recentSearches.map((term) {
              return InkWell(
                key: Key('recent_search_chip_$term'),
                onTap: () => _submitSearch(term),
                borderRadius: BorderRadius.circular(99),
                child: Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 13,
                    vertical: 8,
                  ),
                  decoration: BoxDecoration(
                    color: taza.surface,
                    borderRadius: BorderRadius.circular(99),
                    border: Border.all(color: taza.border),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(
                        Icons.history_rounded,
                        size: 16,
                        color: taza.inkMuted,
                      ),
                      const SizedBox(width: 6),
                      Text(
                        term,
                        style: TextStyle(
                          fontFamily: AppTheme.fontFamily,
                          fontSize: 13,
                          fontWeight: FontWeight.w600,
                          color: taza.ink,
                        ),
                      ),
                    ],
                  ),
                ),
              );
            }).toList(),
          ),
          const SizedBox(height: 24),
        ],

        // 2. Trending near you — 100% real active store products (Image 3)
        if (trending.isNotEmpty) ...[
          TazaAnimatedEntrance(
            delayMs: 30,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Trending near you',
                  style: TazaType.sectionTitle(size: 16.5, color: taza.ink),
                ),
                const SizedBox(height: 10),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: trending.map((term) {
                    final fg = taza.isDark ? taza.brand : taza.cocoa;
                    return InkWell(
                      key: Key('trending_search_chip_$term'),
                      onTap: () => _submitSearch(term),
                      borderRadius: BorderRadius.circular(99),
                      child: Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 13,
                          vertical: 8,
                        ),
                        decoration: BoxDecoration(
                          color: taza.peachSoft,
                          borderRadius: BorderRadius.circular(99),
                          border: Border.all(
                            color: taza.brand.withValues(alpha: 0.16),
                          ),
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Icon(Icons.trending_up_rounded, size: 16, color: fg),
                            const SizedBox(width: 6),
                            Flexible(
                              child: Text(
                                term,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  fontFamily: AppTheme.fontFamily,
                                  fontSize: 13,
                                  fontWeight: FontWeight.w700,
                                  color: fg,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    );
                  }).toList(),
                ),
              ],
            ),
          ),
          const SizedBox(height: 24),
        ],

        // 3. Explore categories — 4-column grid of real categories (Image 3)
        if (categories.isNotEmpty) ...[
          TazaAnimatedEntrance(
            delayMs: 70,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Explore categories',
                  style: TazaType.sectionTitle(size: 16.5, color: taza.ink),
                ),
                const SizedBox(height: 12),
                GridView.builder(
                  key: const Key('search_explore_categories_grid'),
                  shrinkWrap: true,
                  physics: const NeverScrollableScrollPhysics(),
                  gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                    crossAxisCount: catCols,
                    mainAxisSpacing: 12,
                    crossAxisSpacing: 10,
                    mainAxisExtent: 118,
                  ),
                  itemCount: categories.take(8).length,
                  itemBuilder: (_, i) {
                    final cat = categories[i];
                    return TazaCategoryTile(
                      name: cat.name,
                      imageUrl: cat.imageUrl,
                      showCategoryImages: showImages,
                      onTap: () {
                        if (activeStore == null) {
                          _submitSearch(cat.name);
                          return;
                        }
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
        ],
      ],
    );
  }

  // ===========================================================================
  // STATE 2 — Live Typing Autocomplete (Image 4)
  // ===========================================================================
  Widget _buildAutocompleteState(
    AppState state,
    String query,
    List<ProductItem> matches,
  ) {
    final taza = context.taza;
    final activeStore = state.activeStore;
    final realEta = formatEtaOrNull(
      activeStore?.etaMinutes,
      fallbackLabel: state.activeStoreDetail?.deliveryPromiseLabel ??
          activeStore?.deliveryPromiseLabel,
    );
    final previewRows = matches.take(6).toList();

    return Container(
      color: taza.surface,
      child: ListView(
        children: [
          for (final item in previewRows) ...[
            InkWell(
              key: Key('search_suggestion_row_${item.id}'),
              onTap: () => _submitSearch(item.name),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 16,
                  vertical: 10,
                ),
                child: Row(
                  children: [
                    NetworkProductImage(
                      imageUrl: item.imageUrl,
                      width: 44,
                      height: 44,
                      fit: BoxFit.cover,
                      padding: EdgeInsets.zero,
                      borderRadius: BorderRadius.circular(12),
                      backgroundColor: taza.pedestal,
                      fallbackIcon: categoryIconFor(item.category ?? ''),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          _HighlightedMatchText(
                            text: item.packUnitLabel.isNotEmpty &&
                                    !item.name.toLowerCase().contains(
                                          item.packUnitLabel.toLowerCase(),
                                        )
                                ? '${item.name} ${item.packUnitLabel}'
                                : item.name,
                            query: query,
                            baseColor: taza.ink,
                          ),
                          const SizedBox(height: 3),
                          Wrap(
                            spacing: 6,
                            runSpacing: 2,
                            crossAxisAlignment: WrapCrossAlignment.center,
                            children: [
                              if (item.category != null &&
                                  item.category!.trim().isNotEmpty)
                                Text(
                                  'in ${item.category!.trim()}',
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(
                                    fontFamily: AppTheme.fontFamily,
                                    fontSize: 12,
                                    color: taza.inkMuted,
                                  ),
                                ),
                              Text(
                                formatPaise(item.sellingPricePaise),
                                style: TazaType.price(
                                  size: 12.5,
                                  color: taza.ink,
                                ),
                              ),
                              if (state.showMrpStrike &&
                                  item.mrpPaise != null &&
                                  item.mrpPaise! > item.sellingPricePaise)
                                Text(
                                  formatPaise(item.mrpPaise!),
                                  key: Key('search_suggestion_mrp_${item.id}'),
                                  style: TazaType.mrp(
                                    size: 11,
                                    color: taza.inkMuted,
                                  ),
                                ),
                            ],
                          ),
                        ],
                      ),
                    ),
                    IconButton(
                      key: Key('search_suggestion_fill_${item.id}'),
                      onPressed: () {
                        _queryCtrl.text = item.name;
                        _queryCtrl.selection =
                            TextSelection.collapsed(offset: item.name.length);
                        _onQueryChanged(item.name);
                      },
                      icon: Icon(
                        Icons.north_west_rounded,
                        size: 18,
                        color: taza.inkMuted,
                      ),
                    ),
                  ],
                ),
              ),
            ),
            Divider(height: 1, indent: 72, color: taza.border),
          ],

          // Bottom "See all results for $q" row (Image 4)
          InkWell(
            key: const Key('search_see_all_row'),
            onTap: () => _submitSearch(query),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
              child: Row(
                children: [
                  Container(
                    width: 44,
                    height: 44,
                    decoration: BoxDecoration(
                      color: taza.peachSoft,
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: Icon(
                      Icons.search_rounded,
                      color: taza.isDark ? taza.brand : taza.cocoa,
                      size: 20,
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text.rich(
                          TextSpan(
                            style: TextStyle(
                              fontFamily: AppTheme.fontFamily,
                              fontSize: 14.5,
                              color: taza.ink,
                            ),
                            children: [
                              const TextSpan(text: 'See all results for '),
                              TextSpan(
                                text: query,
                                style: const TextStyle(
                                  fontWeight: FontWeight.w800,
                                ),
                              ),
                            ],
                          ),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                        const SizedBox(height: 2),
                        Text(
                          _searching
                              ? 'Searching catalog...'
                              : '${matches.length} ${matches.length == 1 ? 'item' : 'items'} available${realEta != null ? ' in $realEta' : ''}',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TazaType.eta(
                            size: 12.5,
                            color: taza.inkMuted,
                            weight: FontWeight.w500,
                          ),
                        ),
                      ],
                    ),
                  ),
                  Icon(
                    Icons.arrow_forward_rounded,
                    color: taza.isDark ? taza.brand : taza.cocoa,
                    size: 20,
                  ),
                ],
              ),
            ),
          ),
          Divider(height: 1, color: taza.border),
        ],
      ),
    );
  }

  // ===========================================================================
  // STATE 3 — Submitted Results Grid (Image 5)
  // ===========================================================================
  Widget _buildResultsFilterBar(List<ProductItem> rawMatches) {
    final taza = context.taza;
    final quickChips = _extractQuickChips(rawMatches);
    final activeCount = _filterState.activeFilterCount;
    final hasSortOrFilter = _filterState.hasActiveFilters;

    return Container(
      color: taza.surface,
      height: 50,
      child: ListView(
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.fromLTRB(16, 2, 16, 10),
        children: [
          // Sort & Filter Button opening Image 9 Sheet
          InkWell(
            key: const Key('search_filter_sort_btn'),
            onTap: () async {
              final updated = await showTazaFilterSortSheet(
                context,
                items: rawMatches,
                initial: _filterState,
              );
              if (updated != null && mounted) {
                setState(() => _filterState = updated);
              }
            },
            borderRadius: BorderRadius.circular(99),
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 6),
              decoration: BoxDecoration(
                color: hasSortOrFilter ? taza.peachSoft : taza.surface,
                borderRadius: BorderRadius.circular(99),
                border: Border.all(
                  color: hasSortOrFilter ? taza.brand : taza.border,
                  width: hasSortOrFilter ? 1.5 : 1,
                ),
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(
                    Icons.tune_rounded,
                    size: 15,
                    color: hasSortOrFilter
                        ? (taza.isDark ? taza.brand : taza.cocoa)
                        : taza.ink,
                  ),
                  const SizedBox(width: 6),
                  Text(
                    activeCount > 0 ? 'Sort ($activeCount)' : 'Sort',
                    style: TazaType.badge(
                      size: 12.5,
                      color: hasSortOrFilter
                          ? (taza.isDark ? taza.brand : taza.cocoa)
                          : taza.ink,
                      weight: FontWeight.w700,
                    ),
                  ),
                ],
              ),
            ),
          ),

          // Dynamic Quick Filter Chips from Results
          for (final chip in quickChips) ...[
            const SizedBox(width: 8),
            Builder(
              builder: (_) {
                final selected = _quickChipFilter == chip;
                final activeFg = taza.isDark ? taza.brand : taza.cocoa;
                return InkWell(
                  key: Key('search_quick_chip_$chip'),
                  onTap: () => setState(() {
                    _quickChipFilter = selected ? null : chip;
                  }),
                  borderRadius: BorderRadius.circular(99),
                  child: Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 13,
                      vertical: 6,
                    ),
                    decoration: BoxDecoration(
                      color: selected ? taza.peachSoft : taza.surface,
                      borderRadius: BorderRadius.circular(99),
                      border: Border.all(
                        color: selected ? taza.brand : taza.border,
                        width: selected ? 1.5 : 1,
                      ),
                    ),
                    alignment: Alignment.center,
                    child: Text(
                      chip,
                      style: TextStyle(
                        fontFamily: AppTheme.fontFamily,
                        fontSize: 12.5,
                        fontWeight:
                            selected ? FontWeight.w800 : FontWeight.w600,
                        color: selected ? activeFg : taza.ink,
                      ),
                    ),
                  ),
                );
              },
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildResultsGridState(
    AppState state,
    String query,
    List<ProductItem> rawMatches,
    List<ProductItem> results,
    bool hasCart,
  ) {
    final taza = context.taza;
    if (_searching && results.isEmpty) {
      return Padding(
        padding: const EdgeInsets.all(16),
        child: GridView.builder(
          gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
            crossAxisCount: 3,
            mainAxisSpacing: 8,
            crossAxisSpacing: 8,
            mainAxisExtent: 190,
          ),
          itemCount: 6,
          itemBuilder: (_, _) => const TazaShimmerBox(height: 185),
        ),
      );
    }

    if (_error != null && results.isEmpty) {
      return TazaErrorView.fromError(
        _error!,
        key: const Key('search_error_view'),
        title: 'Search unavailable',
        retryLabel: 'Try Again',
        onRetry: () => _fetchStoreMatches(query),
      );
    }

    final suggestion = _computeDidYouMean(state, query, results.length);
    final linkColor = taza.isDark ? taza.brand : taza.cocoa;
    final screenWidth = MediaQuery.of(context).size.width;
    final cols = screenWidth >= 1000 ? 6 : (screenWidth >= 680 ? 4 : 3);
    final cellWidth =
        ((screenWidth - 32 - (cols - 1) * 8) / cols).clamp(90.0, 220.0);
    final cardExtent = TazaProductCard.gridExtent(cellWidth, showEta: false);

    return CustomScrollView(
      slivers: [
        // Result Summary Line + Smart "Did you mean ...?" (Image 5)
        SliverToBoxAdapter(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 14, 16, 12),
            child: Wrap(
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                Text.rich(
                  TextSpan(
                    style: TextStyle(
                      fontFamily: AppTheme.fontFamily,
                      fontSize: 13,
                      color: taza.inkMuted,
                      fontFeatures: TazaType.tabular,
                    ),
                    children: [
                      TextSpan(
                        text:
                            'Showing ${results.length} ${results.length == 1 ? 'result' : 'results'} for ',
                      ),
                      TextSpan(
                        text: query,
                        style: TextStyle(
                          fontWeight: FontWeight.w800,
                          color: taza.ink,
                        ),
                      ),
                      if (suggestion != null)
                        const TextSpan(text: ' · Did you mean '),
                    ],
                  ),
                ),
                if (suggestion != null)
                  GestureDetector(
                    key: const Key('search_did_you_mean_btn'),
                    onTap: () => _submitSearch(suggestion),
                    child: Text(
                      '$suggestion?',
                      style: TextStyle(
                        fontFamily: AppTheme.fontFamily,
                        fontSize: 13,
                        fontWeight: FontWeight.w700,
                        color: linkColor,
                        decoration: TextDecoration.underline,
                        decorationColor: linkColor,
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ),

        if (results.isEmpty)
          SliverToBoxAdapter(
            child: TazaErrorView(
              key: const Key('search_empty_results_view'),
              kind: TazaErrorKind.notFound,
              title: 'No matching items',
              message: _filterState.hasActiveFilters || _quickChipFilter != null
                  ? 'Try clearing your active filters or searching a broader term.'
                  : 'Try searching a different keyword or browse categories.',
              retryLabel: 'Clear Filters',
              onRetry: _filterState.hasActiveFilters || _quickChipFilter != null
                  ? () => setState(() {
                        _filterState = TazaFilterState.empty;
                        _quickChipFilter = null;
                      })
                  : null,
            ),
          )
        else ...[
          SliverPadding(
            padding: EdgeInsets.fromLTRB(
              16,
              0,
              16,
              _searchHasMore ? 12 : (hasCart ? 96 : 28),
            ),
            sliver: SliverGrid(
              key: const Key('search_results_3col_grid'),
              gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                crossAxisCount: cols,
                mainAxisSpacing: 8,
                crossAxisSpacing: 8,
                mainAxisExtent: cardExtent,
              ),
              delegate: SliverChildBuilderDelegate(
                (ctx, i) {
                  final item = results[i];
                  final store = _activeStoreOrFallback(state, item);
                  return TazaProductCard(
                    item: item,
                    store: store,
                    showEta: false,
                    onTap: () => showInstamartProductPopup(
                      context,
                      item: item,
                      siblingItems: results,
                      store: store,
                      returnPolicy: state.activeStoreDetail?.returnPolicy ??
                          const ReturnPolicy(),
                    ),
                    onAdd: (k) => _handleQuickAdd(item, store, k),
                  );
                },
                childCount: results.length,
              ),
            ),
          ),
          if (_searchHasMore)
            SliverToBoxAdapter(
              child: Padding(
                padding: EdgeInsets.fromLTRB(16, 4, 16, hasCart ? 96 : 28),
                child: SizedBox(
                  width: double.infinity,
                  height: 44,
                  child: OutlinedButton.icon(
                    key: const Key('search_load_more_btn'),
                    onPressed: _loadingMoreResults
                        ? null
                        : () => _loadMoreSearchResults(query),
                    icon: _loadingMoreResults
                        ? const SizedBox(
                            width: 16,
                            height: 16,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : const Icon(Icons.expand_more_rounded, size: 20),
                    label: Text(
                      _loadingMoreResults
                          ? 'Loading more results...'
                          : 'Load more results',
                    ),
                  ),
                ),
              ),
            ),
        ],
      ],
    );
  }
}

class _HighlightedMatchText extends StatelessWidget {
  const _HighlightedMatchText({
    required this.text,
    required this.query,
    required this.baseColor,
  });

  final String text;
  final String query;
  final Color baseColor;

  @override
  Widget build(BuildContext context) {
    final lowerText = text.toLowerCase();
    final lowerQuery = query.trim().toLowerCase();
    final idx = lowerQuery.isEmpty ? -1 : lowerText.indexOf(lowerQuery);
    if (idx < 0) {
      return Text(
        text,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: TextStyle(
          fontFamily: AppTheme.fontFamily,
          fontSize: 14.5,
          fontWeight: FontWeight.w500,
          color: baseColor,
        ),
      );
    }

    return Text.rich(
      TextSpan(
        style: TextStyle(
          fontFamily: AppTheme.fontFamily,
          fontSize: 14.5,
          fontWeight: FontWeight.w400,
          color: baseColor,
        ),
        children: [
          if (idx > 0) TextSpan(text: text.substring(0, idx)),
          TextSpan(
            text: text.substring(idx, idx + lowerQuery.length),
            style: const TextStyle(fontWeight: FontWeight.w800),
          ),
          if (idx + lowerQuery.length < text.length)
            TextSpan(text: text.substring(idx + lowerQuery.length)),
        ],
      ),
      maxLines: 1,
      overflow: TextOverflow.ellipsis,
    );
  }
}

class _SearchFloatingCartPill extends StatelessWidget {
  const _SearchFloatingCartPill({
    required this.cartItems,
    required this.itemCount,
    required this.subtotalPaise,
    required this.onTap,
  });

  final List<CartItem> cartItems;
  final int itemCount;
  final int subtotalPaise;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final preview = cartItems.take(3).toList();
    final overlap = preview.length > 1 ? 16.0 : 0.0;
    final stripWidth = 30.0 + (preview.length - 1).clamp(0, 2) * overlap;

    return Material(
      color: Colors.transparent,
      child: InkWell(
        key: const Key('search_floating_cart_pill'),
        onTap: onTap,
        borderRadius: BorderRadius.circular(99),
        child: Container(
          height: 54,
          padding: const EdgeInsets.symmetric(horizontal: 12),
          decoration: BoxDecoration(
            color: taza.brand,
            borderRadius: BorderRadius.circular(99),
            boxShadow: [
              BoxShadow(
                color: taza.brand.withValues(alpha: 0.36),
                blurRadius: 16,
                offset: const Offset(0, 6),
              ),
            ],
          ),
          child: Row(
            children: [
              SizedBox(
                width: stripWidth,
                height: 30,
                child: Stack(
                  children: [
                    for (var i = 0; i < preview.length; i++)
                      Positioned(
                        left: i * overlap,
                        child: Container(
                          width: 30,
                          height: 30,
                          decoration: BoxDecoration(
                            color: taza.pedestal,
                            shape: BoxShape.circle,
                            border: Border.all(color: Colors.white, width: 1.5),
                          ),
                          clipBehavior: Clip.antiAlias,
                          child: NetworkProductImage(
                            imageUrl: preview[i].item.imageUrl,
                            fit: BoxFit.cover,
                            padding: EdgeInsets.zero,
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
                  valueKey: ValueKey('search_cart_count_$itemCount'),
                  child: Text(
                    '$itemCount ${itemCount == 1 ? 'item' : 'items'}',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TazaType.eta(
                      size: 13,
                      color: Colors.white,
                      weight: FontWeight.w600,
                    ),
                  ),
                ),
              ),
              TazaAnimatedCountFlip(
                valueKey: ValueKey('search_cart_total_$subtotalPaise'),
                alignment: Alignment.centerRight,
                child: Text(
                  formatPaise(subtotalPaise),
                  style: TazaType.price(size: 15, color: Colors.white),
                ),
              ),
              Container(
                width: 1,
                height: 18,
                margin: const EdgeInsets.symmetric(horizontal: 10),
                color: Colors.white.withValues(alpha: 0.35),
              ),
              const Text(
                'View cart',
                style: TextStyle(
                  fontFamily: AppTheme.fontFamily,
                  fontSize: 13.5,
                  fontWeight: FontWeight.w800,
                  color: Colors.white,
                ),
              ),
              const SizedBox(width: 2),
              const Icon(
                Icons.chevron_right_rounded,
                color: Colors.white,
                size: 18,
              ),
            ],
          ),
        ),
      ),
    );
  }
}
