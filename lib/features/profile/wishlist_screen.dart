import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/theme.dart';
import '../../core/user_toast.dart';
import '../../state/app_state.dart';
import '../../widgets/common_widgets.dart';
import '../../widgets/taza_animations.dart';
import '../../widgets/taza_error_view.dart';
import '../store/instamart_product_sheet.dart';

/// Dedicated Saved Wishlist screen launched from Profile quick actions.
/// Displays wishlisted products with crisp `#EAE6DF` thumbnails, bold tabular
/// price + strikeout MRP, 1-tap `ADD` / stepper, and heart remove button.
class WishlistScreen extends StatelessWidget {
  const WishlistScreen({super.key});

  Future<void> _handleAdd(
    BuildContext context,
    AppState state,
    ProductItem item,
    MarketplaceStore store,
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
    if (ok) {
      HapticFeedback.lightImpact();
      UserToast.success('Added ${item.name} to cart');
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = AppStateScope.of(context);
    final taza = context.taza;
    final items = state.wishlistedProducts;
    final showMrp = state.showMrpStrike;
    final showDiscountBadge = state.showDiscountBadge;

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
      body: items.isEmpty
          ? TazaErrorView(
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
            )
          : ListView.separated(
              padding: const EdgeInsets.fromLTRB(16, 14, 16, 36),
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
                  name: item.storeName ?? state.activeStore?.name ?? 'Store',
                  id: item.storeId,
                );
                final disc =
                    discountPercent(item.mrpPaise, item.sellingPricePaise);
                final qty = state.qtyInCart(item.id);
                final hasMrp = showMrp &&
                    item.mrpPaise != null &&
                    item.mrpPaise! > item.sellingPricePaise;

                return TazaPressableScale(
                  child: InkWell(
                    key: Key('wishlist_item_card_${item.id}'),
                    onTap: () => showInstamartProductPopup(
                      context,
                      item: item,
                      siblingItems: items,
                      store: store,
                      returnPolicy: state.activeStoreDetail?.returnPolicy ??
                          const ReturnPolicy(),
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
                            if (showDiscountBadge && disc != null)
                              Positioned(
                                top: 4,
                                left: 4,
                                child: TazaMintBadge(
                                  label: '$disc% OFF',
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
                                  InkWell(
                                    key: Key('wishlist_remove_${item.id}'),
                                    onTap: () async {
                                      HapticFeedback.lightImpact();
                                      await state.toggleFavourite(slug, item);
                                      UserToast.info('Removed from wishlist');
                                    },
                                    borderRadius: BorderRadius.circular(99),
                                    child: Padding(
                                      padding: const EdgeInsets.all(4),
                                      child: Icon(
                                        Icons.favorite_rounded,
                                        color: taza.dealRed,
                                        size: 20,
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                              if (item.packUnitLabel.isNotEmpty ||
                                  item.storeName != null) ...[
                                const SizedBox(height: 2),
                                Text(
                                  [
                                    if (item.packUnitLabel.isNotEmpty)
                                      item.packUnitLabel,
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
                                      crossAxisAlignment:
                                          WrapCrossAlignment.center,
                                      children: [
                                        Text(
                                          formatPaise(item.sellingPricePaise),
                                          style: TazaType.price(
                                            size: 15,
                                            color: taza.ink,
                                          ),
                                        ),
                                        if (hasMrp)
                                          Text(
                                            formatPaise(item.mrpPaise!),
                                            key: Key(
                                              'wishlist_item_mrp_${item.id}',
                                            ),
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
                                    qty: qty,
                                    compact: true,
                                    inStock: item.inStock,
                                    hasVariants: item.variants.length > 1,
                                    onAdd: () =>
                                        _handleAdd(context, state, item, store),
                                    onIncrement: () {
                                      if (item.variants.length > 1) {
                                        _handleAdd(context, state, item, store);
                                      } else {
                                        final cap = item.maxOrderQty;
                                        if (cap != null && qty >= cap) {
                                          UserToast.warning(
                                            'Only $cap available in stock',
                                          );
                                          return;
                                        }
                                        state.addToCart(item, store);
                                      }
                                    },
                                    onDecrement: () =>
                                        state.decrementItem(item.id),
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
              },
            ),
    );
  }
}
