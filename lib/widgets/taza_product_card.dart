import 'package:flutter/material.dart';
import '../core/fly_to_cart.dart';
import '../core/formatters.dart';
import '../core/models.dart';
import '../core/theme.dart';
import '../core/user_toast.dart';
import '../state/app_state.dart';
import 'common_widgets.dart';
import 'taza_animations.dart';
import 'taza_category_icon.dart';

const List<double> _kGrayscaleMatrix = <double>[
  0.2126, 0.7152, 0.0722, 0, 0,
  0.2126, 0.7152, 0.0722, 0, 0,
  0.2126, 0.7152, 0.0722, 0, 0,
  0,      0,      0,      1, 0,
];

/// Magazine-crisp Taza 3-column Product Card (Image 7 Polish):
/// - Crisp white surface (`#FFFFFF`), `1px #EAE3D8` border, `14px` radius, `6px` padding
/// - Flush top square `#EAE6DF` warm-stone photo pedestal (`BoxFit.cover`, zero letterbox!)
/// - Subtle `TazaCategoryIcon` vector line-art (size 26) when no product photo exists
/// - Top-left soft mint bordered `% OFF` badge
/// - Bottom-right outlined burnt-orange `ADD` / `OPTIONS` button morphing into
///   solid `#C84B1F` `− qty +` stepper
/// - Out-of-Stock: desaturated grayscale photo + dark-frosted bottom `OUT OF STOCK`
///   ribbon + hidden `ADD` button + gently muted typography
/// - Tight, balanced content below image with ZERO dead white gap (`Spacer` never used).
class TazaProductCard extends StatefulWidget {
  const TazaProductCard({
    super.key,
    required this.item,
    required this.store,
    required this.onTap,
    required this.onAdd,
    this.etaMinutes,
    this.etaLabel,
    this.showEta = true,
    this.heroTagPrefix = 'product_hero_',
  });

  final ProductItem item;
  final MarketplaceStore store;
  final VoidCallback onTap;
  final void Function(GlobalKey sourceKey) onAdd;
  final int? etaMinutes;
  final String? etaLabel;
  final bool showEta;
  final String heroTagPrefix;

  /// Tight, overflow-proof grid extent derived directly from card [cellWidth]:
  /// ~190–198px when [showEta] is false, ~206–214px when [showEta] is true.
  static double gridExtent(double cellWidth, {bool showEta = false}) {
    final contentBelow = showEta ? 108.0 : 90.0;
    return (cellWidth + contentBelow).clamp(
      showEta ? 202.0 : 186.0,
      showEta ? 280.0 : 262.0,
    );
  }

  @override
  State<TazaProductCard> createState() => _TazaProductCardState();
}

class _TazaProductCardState extends State<TazaProductCard> {
  final GlobalKey _addKey = GlobalKey();

  int _qtyForProduct(AppState state) {
    if (widget.item.variants.length > 1) {
      var sum = 0;
      for (final v in widget.item.variants) {
        sum += state.qtyInCart(v.itemId);
      }
      if (sum > 0) return sum;
    }
    return state.qtyInCart(widget.item.id);
  }

  @override
  Widget build(BuildContext context) {
    final state = AppStateScope.of(context);
    final taza = context.taza;
    final item = widget.item;
    final qty = _qtyForProduct(state);
    final showMrp = state.showMrpStrike;
    final showDiscount = state.showDiscountBadge;
    final disc = discountPercent(item.mrpPaise, item.sellingPricePaise);
    final resolvedEta = widget.etaLabel?.trim().isNotEmpty == true
        ? widget.etaLabel!.trim()
        : formatEtaOrNull(
            widget.etaMinutes ?? widget.store.etaMinutes,
            fallbackLabel: widget.store.deliveryPromiseLabel,
          );
    final unitText = item.packUnitLabel;
    final textPrimary = item.inStock ? taza.ink : taza.inkMuted;
    final hasPhoto = item.imageUrl != null && item.imageUrl!.trim().isNotEmpty;

    final Widget mediaWidget = hasPhoto
        ? NetworkProductImage(
            imageUrl: item.imageUrl,
            fit: BoxFit.cover,
            padding: EdgeInsets.zero,
            borderRadius: BorderRadius.circular(10),
            backgroundColor: taza.pedestal,
            fallbackIcon: categoryIconFor(
              item.category ?? widget.store.category,
            ),
          )
        : TazaCategoryIcon(
            categoryName: item.category ?? item.name,
            borderRadius: 10,
            backgroundColor: taza.pedestal,
            strokeColor: taza.inkMuted.withValues(alpha: 0.72),
            iconSize: 26,
          );

    final pedestalContent = Stack(
      clipBehavior: Clip.none,
      children: [
        Positioned.fill(
          child: Hero(
            tag: '${widget.heroTagPrefix}${item.id}',
            child: Container(
              decoration: BoxDecoration(
                color: taza.pedestal,
                borderRadius: BorderRadius.circular(10),
              ),
              clipBehavior: Clip.antiAlias,
              child: Stack(
                fit: StackFit.expand,
                children: [
                  if (item.inStock)
                    mediaWidget
                  else
                    ColorFiltered(
                      colorFilter: const ColorFilter.matrix(_kGrayscaleMatrix),
                      child: Opacity(
                        opacity: 0.72,
                        child: mediaWidget,
                      ),
                    ),
                  if (!item.inStock)
                    Positioned(
                      left: 0,
                      right: 0,
                      bottom: 0,
                      child: Container(
                        key: Key('out_of_stock_ribbon_${item.id}'),
                        padding: const EdgeInsets.symmetric(
                          horizontal: 4,
                          vertical: 4,
                        ),
                        color: const Color(0xCC181B20),
                        alignment: Alignment.center,
                        child: Text(
                          'OUT OF STOCK',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TazaType.badge(
                            size: 8.5,
                            color: Colors.white,
                            weight: FontWeight.w800,
                          ).copyWith(letterSpacing: 0.5),
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ),
        ),

        // Top-left Mint Bordered % OFF badge
        if (showDiscount && disc != null && item.inStock)
          Positioned(
            top: 4,
            left: 4,
            child: TazaMintBadge(
              label: '$disc% OFF',
              fontSize: 9.5,
              padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 2),
            ),
          ),

        // Bottom-right ADD / Stepper overlay (hidden when out of stock)
        if (item.inStock)
          Positioned(
            right: 4,
            bottom: 4,
            child: AnimatedAddStepper(
              qty: qty,
              compact: true,
              inStock: true,
              hasVariants: item.variants.length > 1,
              sourceKey: _addKey,
              onAdd: () => widget.onAdd(_addKey),
              onIncrement: () {
                if (item.variants.length > 1) {
                  widget.onAdd(_addKey);
                } else {
                  final cap = item.maxOrderQty;
                  if (cap != null && qty >= cap) {
                    UserToast.warning('Only $cap available in stock');
                    return;
                  }
                  state.addToCart(item, widget.store);
                  FlyToCartAnimator.launch(
                    context,
                    sourceKey: _addKey,
                    accentColor: TazaColors.emeraldCart,
                  );
                }
              },
              onDecrement: () {
                if (item.variants.length > 1) {
                  for (final v in item.variants) {
                    if (state.qtyInCart(v.itemId) > 0) {
                      state.decrementItem(v.itemId);
                      return;
                    }
                  }
                }
                state.decrementItem(item.id);
              },
            ),
          ),
      ],
    );

    return TazaPressableScale(
      child: GestureDetector(
        key: Key('taza_product_card_${item.id}'),
        onTap: widget.onTap,
        child: Container(
          decoration: BoxDecoration(
            color: taza.surface,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: taza.border, width: 1),
          ),
          padding: const EdgeInsets.all(6),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // Flush square media pedestal at the top — zero dead white gap!
              AspectRatio(
                aspectRatio: 1,
                child: pedestalContent,
              ),

              const SizedBox(height: 6),

              // Optional real backend ETA row (never fabricated)
              if (widget.showEta && resolvedEta != null) ...[
                Row(
                  children: [
                    Icon(Icons.schedule_rounded, size: 11, color: taza.inkMuted),
                    const SizedBox(width: 3),
                    Expanded(
                      child: Text(
                        resolvedEta,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TazaType.eta(
                          size: 10,
                          color: taza.inkMuted,
                          weight: FontWeight.w600,
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 2),
              ],

              // Bold Tabular Price + Strikeout MRP
              Row(
                crossAxisAlignment: CrossAxisAlignment.baseline,
                textBaseline: TextBaseline.alphabetic,
                children: [
                  Flexible(
                    child: Text(
                      formatPaise(item.sellingPricePaise),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TazaType.price(size: 13.5, color: textPrimary),
                    ),
                  ),
                  if (showMrp &&
                      item.mrpPaise != null &&
                      item.mrpPaise! > item.sellingPricePaise) ...[
                    const SizedBox(width: 4),
                    Flexible(
                      child: Text(
                        formatPaise(item.mrpPaise!),
                        key: Key('product_card_mrp_${item.id}'),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TazaType.mrp(size: 10.5, color: taza.inkMuted),
                      ),
                    ),
                  ],
                ],
              ),

              const SizedBox(height: 2),

              // Crisp 2-line SemiBold Product Title
              Text(
                item.name,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: TazaType.cardTitle(size: 12, color: textPrimary),
              ),

              // Real pack unit subtitle (rendered ONLY when non-empty)
              if (unitText.isNotEmpty) ...[
                const SizedBox(height: 2),
                Text(
                  unitText,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TazaType.unit(size: 10.5, color: taza.inkMuted),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
