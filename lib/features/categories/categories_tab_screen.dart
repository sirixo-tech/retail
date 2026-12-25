import 'package:flutter/material.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/theme.dart';
import '../../state/app_state.dart';
import '../../widgets/common_widgets.dart';
import '../../widgets/taza_animations.dart';
import '../../widgets/taza_category_icon.dart';
import '../../widgets/taza_error_view.dart';
import '../../widgets/taza_voice_assistant_sheet.dart';
import '../search/global_search_screen.dart';
import '../store/storefront_screen.dart';

/// Tab 2: All Categories Screen.
/// Strictly renders real categories from the active store backend API (ZERO hardcoded fallbacks).
class CategoriesTabScreen extends StatelessWidget {
  const CategoriesTabScreen({
    super.key,
    this.onOpenSearchWithQuery,
  });

  final void Function(String? query)? onOpenSearchWithQuery;

  Map<String, List<StoreCategory>> _groupCategories(List<StoreCategory> all) {
    if (all.isEmpty) return const {};
    if (all.length <= 8) {
      return {'Shop by Category': all};
    }

    final grocery = <StoreCategory>[];
    final snacks = <StoreCategory>[];
    final beauty = <StoreCategory>[];
    final household = <StoreCategory>[];
    final more = <StoreCategory>[];

    for (final c in all) {
      final s = c.name.toLowerCase();
      if (s.contains('fruit') ||
          s.contains('veg') ||
          s.contains('dairy') ||
          s.contains('milk') ||
          s.contains('egg') ||
          s.contains('bread') ||
          s.contains('bak') ||
          s.contains('atta') ||
          s.contains('rice') ||
          s.contains('oil') ||
          s.contains('masala') ||
          s.contains('grain') ||
          s.contains('fresh')) {
        grocery.add(c);
      } else if (s.contains('snack') ||
          s.contains('chip') ||
          s.contains('crisp') ||
          s.contains('tea') ||
          s.contains('coffee') ||
          s.contains('drink') ||
          s.contains('bev') ||
          s.contains('juice') ||
          s.contains('biscuit') ||
          s.contains('sweet') ||
          s.contains('choc')) {
        snacks.add(c);
      } else if (s.contains('skin') ||
          s.contains('bath') ||
          s.contains('body') ||
          s.contains('hair') ||
          s.contains('oral') ||
          s.contains('beauty') ||
          s.contains('personal') ||
          (s.contains('care') && !s.contains('pet'))) {
        beauty.add(c);
      } else if (s.contains('laundry') ||
          s.contains('clean') ||
          s.contains('tissue') ||
          s.contains('foil') ||
          s.contains('pet') ||
          s.contains('home') ||
          s.contains('house')) {
        household.add(c);
      } else {
        more.add(c);
      }
    }

    final groups = <String, List<StoreCategory>>{};
    if (grocery.isNotEmpty) groups['Grocery & Kitchen'] = grocery;
    if (snacks.isNotEmpty) groups['Snacks & Drinks'] = snacks;
    if (beauty.isNotEmpty) groups['Beauty & Personal Care'] = beauty;
    if (household.isNotEmpty) groups['Household'] = household;
    if (more.isNotEmpty) groups['More Aisles'] = more;
    return groups;
  }

  List<StoreCategory> _resolveCategories(AppState state) {
    final detailCats =
        state.activeStoreDetail?.categories ?? const <StoreCategory>[];
    if (detailCats.isNotEmpty) return detailCats;

    final fromItems = <String, StoreCategory>{};
    for (final item in state.activeStoreItems) {
      final cat = item.category?.trim();
      if (cat != null && cat.isNotEmpty) {
        fromItems.putIfAbsent(
          cat.toLowerCase(),
          () => StoreCategory(id: cat.toLowerCase(), name: cat),
        );
      }
    }
    return fromItems.values.toList();
  }

  void _openSearch(BuildContext context) {
    if (onOpenSearchWithQuery != null) {
      onOpenSearchWithQuery!(null);
      return;
    }
    Navigator.of(context).push(
      TazaPageRoute<void>(builder: (_) => const GlobalSearchScreen()),
    );
  }

  @override
  Widget build(BuildContext context) {
    final state = AppStateScope.of(context);
    final taza = context.taza;
    final screenWidth = MediaQuery.of(context).size.width;
    final catCols = screenWidth >= 900 ? 8 : (screenWidth >= 600 ? 6 : 4);
    final store = state.activeStore;
    final detail = state.activeStoreDetail;
    final showImages = detail?.showCategoryImages ?? true;
    final categories = _resolveCategories(state);
    final grouped = _groupCategories(categories);
    final etaText = formatEtaOrNull(
      store?.etaMinutes,
      fallbackLabel: detail?.deliveryPromiseLabel ?? store?.deliveryPromiseLabel,
    );
    final isLoading = state.loadingActiveStore || state.storesLoading;

    return Scaffold(
      backgroundColor: taza.canvas,
      body: SafeArea(
        bottom: false,
        child: RefreshIndicator(
          color: taza.brand,
          onRefresh: () async {
            if (store != null) {
              await state.selectActiveStore(store, persist: false);
            } else {
              await state.refreshNearbyStores();
            }
          },
          child: CustomScrollView(
            physics: const AlwaysScrollableScrollPhysics(),
            slivers: [
              // Sticky Header: All categories + Real ETA badge + Store Switcher + Search
              SliverToBoxAdapter(
                child: Container(
                  color: taza.canvas,
                  padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              'All categories',
                              key: const Key('categories_tab_title'),
                              style: TazaType.sectionTitle(
                                size: 24,
                                color: taza.ink,
                              ),
                            ),
                          ),
                          if (etaText != null)
                            TazaMintBadge(
                              icon: Icons.bolt_rounded,
                              label: etaText,
                              fontSize: 12,
                              padding: const EdgeInsets.symmetric(
                                horizontal: 10,
                                vertical: 5,
                              ),
                            )
                          else if (store != null)
                            TazaMintBadge(
                              label: store.openStatusLabel ??
                                  (store.isOpen ? 'Open Now' : 'Closed'),
                              fontSize: 11.5,
                              padding: const EdgeInsets.symmetric(
                                horizontal: 10,
                                vertical: 5,
                              ),
                            ),
                        ],
                      ),
                      const SizedBox(height: 12),
                      // White rounded-full Search bar + Animated Voice button
                      Row(
                        children: [
                          Expanded(
                            child: InkWell(
                              key: const Key('categories_search_bar'),
                              onTap: () => _openSearch(context),
                              borderRadius: BorderRadius.circular(99),
                              child: Container(
                                height: 46,
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 16,
                                ),
                                decoration: BoxDecoration(
                                  color: taza.surface,
                                  borderRadius: BorderRadius.circular(99),
                                  border: Border.all(color: taza.border),
                                ),
                                child: Row(
                                  children: [
                                    Icon(
                                      Icons.search_rounded,
                                      color: taza.inkMuted,
                                      size: 20,
                                    ),
                                    const SizedBox(width: 10),
                                    Expanded(
                                      child: Text(
                                        store != null
                                            ? 'Search in ${store.name}...'
                                            : 'Search products...',
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: TextStyle(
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
                          if (state.isVoiceAssistantAvailable) ...[
                            const SizedBox(width: 8),
                            AnimatedVoiceWaveButton(
                              key: const Key('categories_voice_agent_btn'),
                              size: 46,
                              backgroundColor: taza.surface,
                              borderColor: taza.border,
                              barColor: taza.ink,
                              onTap: () => showTazaVoiceAssistantSheet(context),
                            ),
                          ],
                        ],
                      ),
                    ],
                  ),
                ),
              ),

              SliverToBoxAdapter(
                child: Divider(height: 1, color: taza.border),
              ),

              if (isLoading && categories.isEmpty)
                SliverPadding(
                  padding: const EdgeInsets.all(16),
                  sliver: SliverGrid(
                    gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                      crossAxisCount: catCols,
                      mainAxisSpacing: 16,
                      crossAxisSpacing: 12,
                      mainAxisExtent: 112,
                    ),
                    delegate: SliverChildBuilderDelegate(
                      (_, _) =>
                          const TazaShimmerBox(height: 80, borderRadius: 16),
                      childCount: 8,
                    ),
                  ),
                )
              else if (categories.isEmpty && state.storesError != null)
                SliverToBoxAdapter(
                  child: TazaErrorView.fromError(
                    state.storesError!,
                    key: const Key('categories_error_state'),
                    title: 'Unable to load categories',
                    retryLabel: 'Try Again',
                    onRetry: () => state.refreshNearbyStores(),
                  ),
                )
              else if (categories.isEmpty)
                SliverToBoxAdapter(
                  child: TazaErrorView(
                    key: const Key('categories_empty_state'),
                    kind: TazaErrorKind.empty,
                    title: store == null
                        ? 'No store selected yet'
                        : 'No categories in ${store.name} yet',
                    message: store == null
                        ? 'Pull down to refresh and load live aisles and categories.'
                        : 'Browse all available items in ${store.name} or pull down to refresh.',
                    retryLabel: store == null ? 'Refresh Stores' : 'Browse Store',
                    onRetry: () {
                      if (store == null) {
                        state.refreshNearbyStores();
                      } else {
                        Navigator.of(context).push(
                          TazaPageRoute<void>(
                            builder: (_) => StorefrontScreen(store: store),
                          ),
                        );
                      }
                    },
                  ),
                )
              else
                SliverPadding(
                  padding: const EdgeInsets.fromLTRB(16, 16, 16, 160),
                  sliver: SliverList.separated(
                    itemCount: grouped.length,
                    separatorBuilder: (_, _) => const SizedBox(height: 24),
                    itemBuilder: (ctx, groupIdx) {
                      final entry = grouped.entries.elementAt(groupIdx);
                      return TazaAnimatedEntrance(
                        delayMs: (groupIdx * 45).clamp(0, 180),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              entry.key,
                              style: TazaType.sectionTitle(
                                size: 17,
                                color: taza.ink,
                              ),
                            ),
                            const SizedBox(height: 12),
                            GridView.builder(
                              shrinkWrap: true,
                              physics: const NeverScrollableScrollPhysics(),
                              gridDelegate:
                                  SliverGridDelegateWithFixedCrossAxisCount(
                                crossAxisCount: catCols,
                                mainAxisSpacing: 14,
                                crossAxisSpacing: 10,
                                mainAxisExtent: 120,
                              ),
                              itemCount: entry.value.length,
                              itemBuilder: (_, i) {
                                final cat = entry.value[i];
                                return TazaCategoryTile(
                                  key: Key('category_tile_${cat.name}'),
                                  name: cat.name,
                                  imageUrl: cat.imageUrl,
                                  showCategoryImages: showImages,
                                  onTap: () {
                                    final targetStore = store ??
                                        (state.nearbyStores.isNotEmpty
                                            ? state.nearbyStores.first
                                            : null);
                                    if (targetStore == null) return;
                                    Navigator.of(context).push(
                                      TazaPageRoute<void>(
                                        builder: (_) => StorefrontScreen(
                                          store: targetStore,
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
                      );
                    },
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}
