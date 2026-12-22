import 'package:flutter/material.dart';
import '../../core/fly_to_cart.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/theme.dart';
import '../../core/user_toast.dart';
import '../../state/app_state.dart';
import '../../widgets/common_widgets.dart';
import '../../widgets/taza_animations.dart';
import '../../widgets/taza_product_card.dart';
import '../auth/auth_screen.dart';
import '../store/instamart_product_sheet.dart';

/// Tab 3: Buy Again Tab (Taza 4-Tab Shell).
/// Shows deduplicated frequent & recently ordered items from the shopper's
/// cross-store order history with live price/stock sync and 1-tap ADD steppers.
class BuyAgainTabScreen extends StatelessWidget {
  const BuyAgainTabScreen({super.key});

  Future<void> _handleAdd(
    BuildContext context,
    AppState state,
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
    final added = await addItemWithStoreGuard(
      context: context,
      appState: state,
      item: item,
      store: store,
    );
    if (!added || !context.mounted) return;
    FlyToCartAnimator.launch(
      context,
      sourceKey: sourceKey,
      accentColor: context.taza.brand,
    );
    UserToast.success('Added ${item.name} to cart');
  }

  @override
  Widget build(BuildContext context) {
    final state = AppStateScope.of(context);
    final taza = context.taza;
    final screenWidth = MediaQuery.of(context).size.width;
    final cols = screenWidth >= 1000 ? 6 : (screenWidth >= 680 ? 4 : 3);
    final cellWidth = ((screenWidth - 24 - (cols - 1) * 8) / cols).clamp(90.0, 220.0);
    final cardExtent = TazaProductCard.gridExtent(cellWidth, showEta: true);
    final entries = state.buyAgainItems;
    final activeStore = state.activeStore;
    final fallbackPopular = state.activeStoreItems.take(6).toList();
    final popularBadge = formatEtaOrNull(
      activeStore?.etaMinutes,
      fallbackLabel: state.activeStoreDetail?.deliveryPromiseLabel ??
          activeStore?.deliveryPromiseLabel,
    );

    return Scaffold(
      backgroundColor: taza.canvas,
      body: SafeArea(
        bottom: false,
        child: RefreshIndicator(
          color: taza.brand,
          onRefresh: () async {
            if (state.isSignedIn) {
              await state.refreshOrders();
            } else {
              await state.refreshNearbyStores();
            }
          },
          child: CustomScrollView(
            physics: const AlwaysScrollableScrollPhysics(),
            slivers: [
              // Clean Taza Header
              SliverToBoxAdapter(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
                  child: Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'Buy Again',
                              key: const Key('buy_again_tab_title'),
                              style: TazaType.sectionTitle(
                                size: 24,
                                color: taza.ink,
                              ),
                            ),
                            const SizedBox(height: 2),
                            Text(
                              entries.isNotEmpty
                                  ? '${entries.length} frequently ordered items'
                                  : 'Reorder your past items in 1 tap',
                              style: TextStyle(
                                fontSize: 12.5,
                                color: taza.inkMuted,
                              ),
                            ),
                          ],
                        ),
                      ),
                      TextButton.icon(
                        onPressed: () => state.setTabIndex(3),
                        style: TextButton.styleFrom(
                          foregroundColor: taza.brand,
                          padding: const EdgeInsets.symmetric(
                            horizontal: 10,
                            vertical: 6,
                          ),
                        ),
                        icon: const Icon(Icons.receipt_long_rounded, size: 17),
                        label: const Text(
                          'All Orders',
                          style: TextStyle(
                            fontWeight: FontWeight.w700,
                            fontSize: 13,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              SliverToBoxAdapter(child: Divider(height: 1, color: taza.border)),

              if (state.ordersLoading && entries.isEmpty) ...[
                SliverPadding(
                  key: const Key('buy_again_loading_skeleton'),
                  padding: const EdgeInsets.fromLTRB(12, 16, 12, 16),
                  sliver: SliverGrid(
                    gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                      crossAxisCount: cols,
                      mainAxisSpacing: 10,
                      crossAxisSpacing: 8,
                      mainAxisExtent: cardExtent,
                    ),
                    delegate: SliverChildBuilderDelegate(
                      (_, _) => const TazaShimmerBox(height: 185),
                      childCount: cols * 2,
                    ),
                  ),
                ),
              ] else if (entries.isNotEmpty) ...[
                SliverPadding(
                  padding: const EdgeInsets.fromLTRB(12, 16, 12, 16),
                  sliver: SliverGrid(
                    key: const Key('buy_again_3col_grid'),
                    gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                      crossAxisCount: cols,
                      mainAxisSpacing: 10,
                      crossAxisSpacing: 8,
                      mainAxisExtent: cardExtent,
                    ),
                    delegate: SliverChildBuilderDelegate(
                      (ctx, i) {
                        final entry = entries[i];
                        final store = state.resolveStore(
                          slug: entry.storeSlug,
                          name: entry.storeName,
                          id: entry.item.storeId,
                        );
                        return TazaProductCard(
                          item: entry.item,
                          store: store,
                          heroTagPrefix: 'buyagain_history_',
                          onTap: () => showInstamartProductPopup(
                            context,
                            item: entry.item,
                            siblingItems: [for (final e in entries) e.item],
                            store: store,
                            returnPolicy:
                                state.activeStoreDetail?.returnPolicy ??
                                    const ReturnPolicy(),
                          ),
                          onAdd: (k) =>
                              _handleAdd(context, state, entry.item, store, k),
                        );
                      },
                      childCount: entries.length,
                    ),
                  ),
                ),
              ] else ...[
                SliverToBoxAdapter(
                  child: EmptyStateView(
                    icon: Icons.replay_rounded,
                    title: state.isSignedIn
                        ? 'No past orders yet'
                        : 'Sign in to see your Buy Again list',
                    subtitle: state.isSignedIn
                        ? 'Items you order will automatically appear here for 1-tap restocking.'
                        : 'Sign in to sync your order history and restock favourites in seconds.',
                    ctaLabel: state.isSignedIn ? 'Explore Home' : 'Sign In',
                    onCtaPressed: () {
                      if (state.isSignedIn) {
                        state.setTabIndex(0);
                      } else {
                        Navigator.of(context).push(
                          TazaPageRoute<void>(
                            builder: (_) => const AuthScreen(allowBack: true),
                          ),
                        );
                      }
                    },
                  ),
                ),
              ],

              // Helpful quick-add shelf from active store
              if (fallbackPopular.isNotEmpty && activeStore != null) ...[
                SliverToBoxAdapter(
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(16, 8, 16, 10),
                    child: SectionHeader(
                      title: 'Popular at ${activeStore.name}',
                      badge: popularBadge != null
                          ? TazaMintBadge(
                              icon: Icons.bolt_rounded,
                              label: popularBadge,
                            )
                          : null,
                    ),
                  ),
                ),
                SliverPadding(
                  padding: const EdgeInsets.fromLTRB(12, 0, 12, 160),
                  sliver: SliverGrid(
                    gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                      crossAxisCount: cols,
                      mainAxisSpacing: 10,
                      crossAxisSpacing: 8,
                      mainAxisExtent: cardExtent,
                    ),
                    delegate: SliverChildBuilderDelegate(
                      (ctx, i) {
                        final item = fallbackPopular[i];
                        return TazaProductCard(
                          item: item,
                          store: activeStore,
                          heroTagPrefix: 'buyagain_popular_',
                          onTap: () => showInstamartProductPopup(
                            context,
                            item: item,
                            siblingItems: fallbackPopular,
                            store: activeStore,
                            returnPolicy:
                                state.activeStoreDetail?.returnPolicy ??
                                    const ReturnPolicy(),
                          ),
                          onAdd: (k) =>
                              _handleAdd(context, state, item, activeStore, k),
                        );
                      },
                      childCount: fallbackPopular.length,
                    ),
                  ),
                ),
              ] else
                const SliverToBoxAdapter(child: SizedBox(height: 150)),
            ],
          ),
        ),
      ),
    );
  }
}
