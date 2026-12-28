import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../core/fly_to_cart.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/theme.dart';
import '../../core/user_toast.dart';
import '../../state/app_state.dart';
import '../../widgets/common_widgets.dart';
import '../../widgets/taza_animations.dart';
import '../../widgets/taza_error_view.dart';
import '../../widgets/taza_floating_cart_bar.dart';
import '../store/instamart_product_sheet.dart';

/// Dedicated Saved Wishlist screen launched from Profile quick actions.
/// Displays wishlisted products with cool neutral thumbnails, bold tabular
/// price + strikeout MRP, variant-safe 1-tap `ADD` / stepper with FlyToCart,
/// heart burst toggle, pull-to-refresh, and unified floating emerald cart pill.
class WishlistScreen extends StatelessWidget {
  const WishlistScreen({super.key});

  int _qtyForProduct(AppState state, ProductItem item) {
    if (item.variants.length > 1) {
      var sum = 0;
      for (final v in item.variants) {
        sum += state.qtyInCart(v.itemId);
      }
      if (sum > 0) return sum;
    }
    return state.qtyInCart(item.id);
  }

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
    final ok = await addItemWithStoreGuard(
      context: context,
      appState: state,
      item: item,
      store: store,
    );
    if (ok && context.mounted) {
      FlyToCartAnimator.launch(
        context,
        sourceKey: sourceKey,
        accentColor: TazaColors.emeraldCart,
      );
      HapticFeedback.lightImpact();
      UserToast.success('Added ${item.name} to cart');
    }
  }

  Future<void> _handleDecrement(
    BuildContext context,
    AppState state,
    ProductItem item,
    MarketplaceStore store,
  ) async {
    if (item.variants.length > 1) {
      final variantsInCart = [
        for (final v in item.variants)
          if (state.qtyInCart(v.itemId) > 0) v,
      ];
      if (variantsInCart.length > 1) {
        await showTazaVariantPickerSheet(
          context,
          item: item,
          store: store,
        );
        return;
      }
      if (variantsInCart.length == 1) {
        state.decrementItem(variantsInCart.first.itemId);
        return;
      }
    }
    state.decrementItem(item.id);
  }

  Future<void> _refreshWishlist(AppState state) async {
    final slug = state.activeStore?.slug ?? state.cartStore?.slug;
    if (slug != null && slug.isNotEmpty) {
      await state.syncStoreFavourites(slug);
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = AppStateScope.of(context);
    final taza = context.taza;
    final items = state.wishlistedProducts;
    final showMrp = state.showMrpStrike;
    final showDiscountBadge = state.showDiscountBadge;
    final hasCart = state.cartItemCount > 0;

    return Scaffold(
      key: const Key('wishlist_screen'),
      backgroundColor: taza.canvas,
      appBar: AppBar(
        backgroundColor: taza.surface,
        elevation: 0,
        leading: IconButton(
          icon: Icon(Icons.arrow_back_rounded, color: taza.ink),
          onPressed: () => Navigator.of(context).pop(),
        ),
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(1),
          child: Divider(height: 1, color: taza.border),
        ),
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'Wishlist',
              style: TazaType.sectionTitle(size: 18, color: taza.ink),
            ),
            Text(
              '${items.length} saved ${items.length == 1 ? 'item' : 'items'}',
              style: TazaType.eta(
                size: 12,
                color: taza.inkMuted,
                weight: FontWeight.w500,
              ),
            ),
          ],
        ),
      ),
      body: Stack(
        children: [
          RefreshIndicator(
            color: taza.brand,
            onRefresh: () => _refreshWishlist(state),
            child: items.isEmpty
                ? ListView(
                    physics: const AlwaysScrollableScrollPhysics(),
                    children: [
                      const SizedBox(height: 60),
                      TazaErrorView(
                        key: const Key('wishlist_empty_view'),
                        kind: TazaErrorKind.empty,
                        title: 'Your wishlist is empty',
                        message:
                            'Tap the heart icon on any product to save it here for quick restocking.',
                        retryLabel: 'Explore Store',
                        onRetry: () {
                          Navigator.of(context).pop();
                          state.setTabIndex(0);
                        },
                      ),
                    ],
                  )
                : ListView.separated(
                    physics: const AlwaysScrollableScrollPhysics(),
                    padding: EdgeInsets.fromLTRB(
                      16,
                      14,
                      16,
                      hasCart ? 104 : 36,
                    ),
                    itemCount: items.length,
                    separatorBuilder: (_, _) => const SizedBox(height: 10),
                    itemBuilder: (_, i) {
                      final item = items[i];
                      final slug = item.storeSlug ??
                          state.activeStore?.slug ??
                          state.cartStore?.slug ??
                          'store';
                      final store = state.resolveStore(
                        slug: slug,
                        name:
                            item.storeName ?? state.activeStore?.name ?? 'Store',
                        id: item.storeId,
                      );
                      final disc =
                          discountPercent(item.mrpPaise, item.sellingPricePaise);
                      final qty = _qtyForProduct(state, item);
                      final hasMrp = showMrp &&
                          item.mrpPaise != null &&
                          item.mrpPaise! > item.sellingPricePaise;
                      return _WishlistItemCard(
                        item: item,
                        items: items,
                        store: store,
                        slug: slug,
                        disc: disc,
                        qty: qty,
                        hasMrp: hasMrp,
                        showDiscountBadge: showDiscountBadge,
                        onAdd: (k) => _handleAdd(context, state, item, store, k),
                        onIncrement: (k) {
                          if (item.variants.length > 1) {
                            _handleAdd(context, state, item, store, k);
                          } else {
                            final cap = item.maxOrderQty;
                            if (cap != null && qty >= cap) {
                              UserToast.warning('Only $cap available in stock');
                              return;
                            }
                            state.addToCart(item, store);
                            FlyToCartAnimator.launch(
                              context,
                              sourceKey: k,
                              accentColor: TazaColors.emeraldCart,
                            );
                          }
                        },
                        onDecrement: () =>
                            _handleDecrement(context, state, item, store),
                      );
                    },
                  ),
          ),
          if (hasCart)
            const Positioned(
              left: 16,
              right: 16,
              bottom: 14,
              child: SafeArea(
                top: false,
                child: TazaFloatingCartBar(
                  pillKey: Key('wishlist_floating_cart_pill'),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

class _WishlistItemCard extends StatefulWidget {
  const _WishlistItemCard({
    required this.item,
    required this.items,
    required this.store,
    required this.slug,
    required this.disc,
    required this.qty,
    required this.hasMrp,
    required this.showDiscountBadge,
    required this.onAdd,
    required this.onIncrement,
    required this.onDecrement,
  });

  final ProductItem item;
  final List<ProductItem> items;
  final MarketplaceStore store;
  final String slug;
  final int? disc;
  final int qty;
  final bool hasMrp;
  final bool showDiscountBadge;
  final void Function(GlobalKey sourceKey) onAdd;
  final void Function(GlobalKey sourceKey) onIncrement;
  final VoidCallback onDecrement;

  @override
  State<_WishlistItemCard> createState() => _WishlistItemCardState();
}

class _WishlistItemCardState extends State<_WishlistItemCard> {
  final GlobalKey _addKey = GlobalKey();

  @override
  Widget build(BuildContext context) {
    final state = AppStateScope.of(context);
    final taza = context.taza;
    final item = widget.item;

    return TazaPressableScale(
      child: InkWell(
        key: Key('wishlist_item_card_${item.id}'),
        onTap: () => showInstamartProductPopup(
          context,
          item: item,
          siblingItems: widget.items,
          store: widget.store,
          returnPolicy:
              state.activeStoreDetail?.returnPolicy ?? const ReturnPolicy(),
        ),
        borderRadius: BorderRadius.circular(16),
        child: Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            color: taza.surface,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: taza.border),
          ),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Stack(
                children: [
                  NetworkProductImage(
                    imageUrl: item.imageUrl,
                    width: 76,
                    height: 76,
                    fit: BoxFit.cover,
                    borderRadius: BorderRadius.circular(12),
                    backgroundColor: taza.pedestal,
                  ),
                  if (widget.showDiscountBadge && widget.disc != null)
                    Positioned(
                      top: 4,
                      left: 4,
                      child: TazaMintBadge(
                        label: '${widget.disc}% OFF',
                        fontSize: 8.5,
                        padding: const EdgeInsets.symmetric(
                          horizontal: 4,
                          vertical: 1.5,
                        ),
                      ),
                    ),
                ],
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Expanded(
                          child: Text(
                            item.name,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              fontFamily: AppTheme.fontFamily,
                              fontSize: 14,
                              fontWeight: FontWeight.w700,
                              color: taza.ink,
                              height: 1.25,
                            ),
                          ),
                        ),
                        const SizedBox(width: 6),
                        TazaHeartBurstButton(
                          key: Key('wishlist_remove_${item.id}'),
                          isFavourite: true,
                          size: 30,
                          iconSize: 19,
                          backgroundColor: Colors.transparent,
                          onTap: () async {
                            await state.toggleFavourite(widget.slug, item);
                            UserToast.info('Removed from wishlist');
                          },
                        ),
                      ],
                    ),
                    if (item.packUnitLabel.isNotEmpty ||
                        item.storeName != null) ...[
                      const SizedBox(height: 2),
                      Text(
                        [
                          if (item.packUnitLabel.isNotEmpty) item.packUnitLabel,
                          if (item.storeName != null &&
                              item.storeName!.isNotEmpty)
                            item.storeName!,
                        ].join(' · '),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TazaType.unit(
                          size: 11.5,
                          color: taza.inkMuted,
                        ),
                      ),
                    ],
                    const SizedBox(height: 10),
                    Row(
                      children: [
                        Expanded(
                          child: Wrap(
                            spacing: 6,
                            crossAxisAlignment: WrapCrossAlignment.center,
                            children: [
                              Text(
                                formatPaise(item.sellingPricePaise),
                                style: TazaType.price(
                                  size: 15,
                                  color: taza.ink,
                                ),
                              ),
                              if (widget.hasMrp)
                                Text(
                                  formatPaise(item.mrpPaise!),
                                  key: Key('wishlist_item_mrp_${item.id}'),
                                  style: TazaType.mrp(
                                    size: 12,
                                    color: taza.inkMuted,
                                  ),
                                ),
                            ],
                          ),
                        ),
                        const SizedBox(width: 8),
                        AnimatedAddStepper(
                          qty: widget.qty,
                          compact: true,
                          inStock: item.inStock,
                          hasVariants: item.variants.length > 1,
                          sourceKey: _addKey,
                          onAdd: () => widget.onAdd(_addKey),
                          onIncrement: () => widget.onIncrement(_addKey),
                          onDecrement: widget.onDecrement,
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
