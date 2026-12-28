import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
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

/// Formats integer review counts with Indian/standard comma grouping (e.g. `46,828`).
String _formatReviewCount(int count) {
  final s = count.toString();
  if (s.length <= 3) return s;
  final buf = StringBuffer();
  final rem = s.length % 3;
  for (var i = 0; i < s.length; i++) {
    if (i > 0 && (i - rem) % 3 == 0) buf.write(',');
    buf.write(s[i]);
  }
  return buf.toString();
}

/// Editorial Quick-Commerce Product Card (Image 10 layout in Taza's theme):
/// - **Top Product Box:** Rounded `12px` neutral pedestal (`#F7F8FA` light / dark surface,
///   `1px #ECEEF2` hairline border) containing:
///   1. Square product photo (`BoxFit.cover`, `TazaCategoryIcon` fallback), optional
///      top-right veg/dietary or variant indicator, and bottom-left multi-image
///      pagination dots (`• • • •`) when `item.allImages.length > 1`.
///   2. Fused bottom white strip inside the same rounded box: pack weight/unit on
///      the left + crisp outlined brand `ADD` button (morphing into solid brand
///      `− qty +` stepper) cleanly anchored on the right.
/// - **Clean Editorial Content Below Box (NO heavy outer card border!):**
///   1. Bold tabular selling price (`15px w800`) + subtle strikethrough MRP (`product_card_mrp_*`)
///   2. Crisp `% OFF on MRP` accent-blue line when discounted
///   3. 2-line SemiBold product title (`12.5px w600`, `height: 1.24`)
///   4. 5 golden stars + formatted review count when rated
///   5. Low-stock urgency (`N left`) when `trackStock && onHand <= 5`
///   6. Soft brand-tinted bottom category / similar pill (`All {Category} ▸` / `See more like this ▸`)
class TazaProductCard extends StatefulWidget {
  const TazaProductCard({
    super.key,
    required this.item,
    required this.store,
    required this.onTap,
    required this.onAdd,
    this.onCategoryTap,
    this.etaMinutes,
    this.etaLabel,
    this.showEta = true,
    this.showCategoryPill = true,
    this.heroTagPrefix = 'product_hero_',
  });

  final ProductItem item;
  final MarketplaceStore store;
  final VoidCallback onTap;
  final void Function(GlobalKey sourceKey) onAdd;
  final VoidCallback? onCategoryTap;
  final int? etaMinutes;
  final String? etaLabel;
  final bool showEta;
  final bool showCategoryPill;
  final String heroTagPrefix;

  /// Accurate overflow-proof grid extent for the Image 10 editorial layout
  /// across 3-col mobile (360px/430px), 2-col storefront, and wide grids.
  static double gridExtent(double cellWidth, {bool showEta = false}) {
    final contentBelow = showEta ? 168.0 : 158.0;
    return (cellWidth + contentBelow).clamp(
      showEta ? 260.0 : 250.0,
      440.0,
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

  Widget? _buildTopRightIndicator(ProductItem item, TazaColorPalette taza) {
    final diet = item.dietaryType?.trim().toLowerCase();
    if (diet == 'veg' || diet == 'vegetarian' || diet == 'vegan') {
      return _DietaryMark(isVeg: true, isDark: taza.isDark);
    }
    if (diet == 'non_veg' || diet == 'non-veg' || diet == 'nonveg') {
      return _DietaryMark(isVeg: false, isDark: taza.isDark);
    }
    if (item.variants.length > 1) {
      return Container(
        width: 22,
        height: 22,
        decoration: BoxDecoration(
          color: taza.surface.withValues(alpha: 0.92),
          borderRadius: BorderRadius.circular(6),
          border: Border.all(color: taza.border, width: 1),
        ),
        child: Icon(
          Icons.grid_view_rounded,
          size: 13,
          color: taza.ink,
        ),
      );
    }
    return null;
  }

  String _categoryPillLabel(ProductItem item) {
    final sub = item.subCategory?.trim();
    if (sub != null && sub.isNotEmpty) return 'All $sub';
    final cat = item.category?.trim();
    if (cat != null && cat.isNotEmpty) return 'All $cat';
    return 'See more like this';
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
    final hasMrpStrike = showMrp &&
        item.mrpPaise != null &&
        item.mrpPaise! > item.sellingPricePaise;
    final hasDiscountLine = showDiscount && disc != null && item.inStock;
    final hasRating = (item.rating ?? 0) > 0 || (item.reviewCount ?? 0) > 0;
    final isLowStock =
        item.inStock && item.trackStock && item.onHand > 0 && item.onHand <= 5;
    final unitText = item.packUnitLabel.isNotEmpty
        ? item.packUnitLabel
        : (item.packSize?.trim() ?? '');
    final textPrimary = item.inStock ? taza.ink : taza.inkMuted;
    final hasPhoto = item.imageUrl != null && item.imageUrl!.trim().isNotEmpty;
    final galleryCount = item.allImages.length > 1
        ? item.allImages.length
        : (item.gallery.length > 1 ? item.gallery.length : 0);
    final topRightBadge = _buildTopRightIndicator(item, taza);
    final accentBlue =
        taza.isDark ? const Color(0xFF60A5FA) : const Color(0xFF2563EB);
    final pillLabel = _categoryPillLabel(item);
    final pillFg = taza.isDark ? taza.brand : taza.brandPressed;

    final Widget mediaWidget = hasPhoto
        ? NetworkProductImage(
            imageUrl: item.imageUrl,
            fit: BoxFit.cover,
            padding: EdgeInsets.zero,
            borderRadius: const BorderRadius.vertical(top: Radius.circular(11)),
            backgroundColor: taza.pedestal,
            fallbackIcon: categoryIconFor(
              item.category ?? widget.store.category,
            ),
          )
        : TazaCategoryIcon(
            categoryName: item.category ?? item.name,
            borderRadius: 11,
            backgroundColor: taza.pedestal,
            strokeColor: taza.inkMuted.withValues(alpha: 0.72),
            iconSize: 28,
          );

    // Compute actual needed vertical space below the square photo so tightly
    // bounded containers never trigger RenderFlex overflow while real grids
    // always render a pristine 1:1 square photo!
    final double neededBelowPhoto = 32.0 + // fused weight/ADD strip
        6.0 + // gap below box
        19.0 + // bold price + MRP row
        (hasDiscountLine ? 15.0 : 0.0) +
        33.0 + // 2-line title
        (hasRating ? 15.0 : 0.0) +
        (isLowStock ? 15.0 : 0.0) +
        (widget.showCategoryPill ? 27.0 : 0.0) +
        4.0; // optical safety buffer

    return TazaPressableScale(
      child: GestureDetector(
        key: Key('taza_product_card_${item.id}'),
        onTap: widget.onTap,
        behavior: HitTestBehavior.opaque,
        child: LayoutBuilder(
          builder: (context, constraints) {
            final width =
                constraints.hasBoundedWidth ? constraints.maxWidth : 120.0;
            final double photoHeight = constraints.hasBoundedHeight
                ? (constraints.maxHeight - neededBelowPhoto)
                    .clamp(56.0, width)
                : width;
            final isTightWidth = width < 114;

            return Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                // 1. Top Rounded Product Box (Image + Fused Weight/ADD Strip)
                Stack(
                  clipBehavior: Clip.none,
                  children: [
                    Container(
                      decoration: BoxDecoration(
                        color: taza.surface,
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: taza.border, width: 1),
                      ),
                      clipBehavior: Clip.antiAlias,
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          // Product Photo Area
                          SizedBox(
                            width: double.infinity,
                            height: photoHeight,
                            child: Stack(
                              fit: StackFit.expand,
                              children: [
                                Hero(
                                  tag: '${widget.heroTagPrefix}${item.id}',
                                  child: Container(
                                    color: taza.pedestal,
                                    child: item.inStock
                                        ? mediaWidget
                                        : ColorFiltered(
                                            colorFilter:
                                                const ColorFilter.matrix(
                                              _kGrayscaleMatrix,
                                            ),
                                            child: Opacity(
                                              opacity: 0.72,
                                              child: mediaWidget,
                                            ),
                                          ),
                                  ),
                                ),

                                // Top-right dietary / variant indicator
                                if (topRightBadge != null && item.inStock)
                                  Positioned(
                                    top: 6,
                                    right: 6,
                                    child: topRightBadge,
                                  ),

                                // Bottom-left multi-image pagination dots
                                if (galleryCount > 1 && item.inStock)
                                  Positioned(
                                    left: 6,
                                    bottom: 6,
                                    child: Container(
                                      key: Key(
                                        'product_card_gallery_dots_${item.id}',
                                      ),
                                      padding: const EdgeInsets.symmetric(
                                        horizontal: 5,
                                        vertical: 3,
                                      ),
                                      decoration: BoxDecoration(
                                        color: taza.surface.withValues(
                                          alpha: 0.85,
                                        ),
                                        borderRadius: BorderRadius.circular(99),
                                      ),
                                      child: Row(
                                        mainAxisSize: MainAxisSize.min,
                                        children: List.generate(
                                          galleryCount.clamp(2, 4),
                                          (idx) => Container(
                                            width: idx == 0 ? 5 : 4,
                                            height: idx == 0 ? 5 : 4,
                                            margin: EdgeInsets.only(
                                              right: idx <
                                                      galleryCount.clamp(2, 4) -
                                                          1
                                                  ? 3
                                                  : 0,
                                            ),
                                            decoration: BoxDecoration(
                                              shape: BoxShape.circle,
                                              color: idx == 0
                                                  ? taza.ink
                                                  : taza.inkMuted.withValues(
                                                      alpha: 0.45,
                                                    ),
                                            ),
                                          ),
                                        ),
                                      ),
                                    ),
                                  ),

                                // Out-of-stock frosted bottom ribbon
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

                          // Thin divider + Fused Bottom Strip (Pack Unit on left)
                          Container(
                            height: 30,
                            width: double.infinity,
                            decoration: BoxDecoration(
                              color: taza.surface,
                              border: Border(
                                top: BorderSide(
                                  color: taza.border.withValues(alpha: 0.85),
                                  width: 0.8,
                                ),
                              ),
                            ),
                            padding: EdgeInsets.only(
                              left: 7,
                              right: item.inStock
                                  ? (qty > 0
                                      ? (isTightWidth ? 56 : 68)
                                      : (isTightWidth ? 46 : 56))
                                  : 7,
                            ),
                            alignment: Alignment.centerLeft,
                            child: item.inStock
                                ? Text(
                                    unitText.isNotEmpty ? unitText : '1 pc',
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: TazaType.unit(
                                      size: isTightWidth ? 10.5 : 11.5,
                                      color: taza.ink,
                                      weight: FontWeight.w700,
                                    ),
                                  )
                                : Row(
                                    children: [
                                      if (unitText.isNotEmpty)
                                        Expanded(
                                          child: Text(
                                            unitText,
                                            maxLines: 1,
                                            overflow: TextOverflow.ellipsis,
                                            style: TazaType.unit(
                                              size: 10.5,
                                              color: taza.inkMuted,
                                              weight: FontWeight.w600,
                                            ),
                                          ),
                                        ),
                                      Container(
                                        padding: const EdgeInsets.symmetric(
                                          horizontal: 5,
                                          vertical: 2,
                                        ),
                                        decoration: BoxDecoration(
                                          color: taza.pedestal,
                                          borderRadius:
                                              BorderRadius.circular(5),
                                        ),
                                        child: Text(
                                          'OOS',
                                          style: TazaType.badge(
                                            size: 8.5,
                                            color: taza.inkMuted,
                                            weight: FontWeight.w700,
                                          ),
                                        ),
                                      ),
                                    ],
                                  ),
                          ),
                        ],
                      ),
                    ),

                    // Crisp Outlined ADD / Solid Stepper overlapping right side of bottom strip (Image 10)
                    if (item.inStock)
                      Positioned(
                        right: 0,
                        bottom: 0,
                        child: _Image10AddButton(
                          qty: qty,
                          compact: isTightWidth,
                          hasVariants: item.variants.length > 1,
                          sourceKey: _addKey,
                          onAdd: () => widget.onAdd(_addKey),
                          onIncrement: () {
                            if (item.variants.length > 1) {
                              widget.onAdd(_addKey);
                            } else {
                              final cap = item.maxOrderQty;
                              if (cap != null && qty >= cap) {
                                UserToast.warning(
                                  'Only $cap available in stock',
                                );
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
                ),

                const SizedBox(height: 6),

                // 2. Price Row: Bold Tabular Selling Price + Subtle Strikethrough MRP
                Row(
                  crossAxisAlignment: CrossAxisAlignment.baseline,
                  textBaseline: TextBaseline.alphabetic,
                  children: [
                    Flexible(
                      child: Text(
                        formatPaise(item.sellingPricePaise),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TazaType.price(
                          size: isTightWidth ? 14 : 15,
                          color: textPrimary,
                          weight: FontWeight.w800,
                        ),
                      ),
                    ),
                    if (hasMrpStrike) ...[
                      const SizedBox(width: 4),
                      Flexible(
                        child: Text(
                          formatPaise(item.mrpPaise!),
                          key: Key('product_card_mrp_${item.id}'),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TazaType.mrp(
                            size: isTightWidth ? 10.5 : 11.5,
                            color: taza.inkMuted,
                          ),
                        ),
                      ),
                    ],
                  ],
                ),

                // 3. Crisp Discount Line ("12% OFF on MRP") when discounted
                if (hasDiscountLine) ...[
                  const SizedBox(height: 1.5),
                  Text(
                    '$disc% OFF on MRP',
                    key: Key('product_card_discount_${item.id}'),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TazaType.badge(
                      size: isTightWidth ? 10 : 11,
                      color: accentBlue,
                      weight: FontWeight.w700,
                    ),
                  ),
                ],

                const SizedBox(height: 2.5),

                // 4. Crisp 2-line SemiBold Product Title
                Text(
                  item.name,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: TazaType.cardTitle(
                    size: isTightWidth ? 12 : 12.5,
                    color: textPrimary,
                    weight: FontWeight.w600,
                  ),
                ),

                // 5. Golden Stars + Formatted Review Count (when rated)
                if (hasRating) ...[
                  const SizedBox(height: 3),
                  Row(
                    children: [
                      _CompactStarRow(rating: item.rating ?? 4.5),
                      if ((item.reviewCount ?? 0) > 0) ...[
                        const SizedBox(width: 3),
                        Flexible(
                          child: Text(
                            _formatReviewCount(item.reviewCount!),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TazaType.unit(
                              size: 10,
                              color: taza.inkMuted,
                              weight: FontWeight.w500,
                            ),
                          ),
                        ),
                      ],
                    ],
                  ),
                ],

                // 6. Low-Stock Urgency ("3 left") when trackStock && 1..5 onHand
                if (isLowStock) ...[
                  const SizedBox(height: 2.5),
                  Row(
                    key: Key('product_card_low_stock_${item.id}'),
                    children: [
                      Icon(
                        Icons.inventory_2_outlined,
                        size: 11,
                        color: taza.inkMuted,
                      ),
                      const SizedBox(width: 3),
                      Flexible(
                        child: Text(
                          '${item.onHand.toInt()} left',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TazaType.unit(
                            size: 10.5,
                            color: taza.inkSecondary,
                            weight: FontWeight.w600,
                          ),
                        ),
                      ),
                    ],
                  ),
                ],

                // 7. Bottom Category / Similar Pill ("All Besan ▸" / "See more like this ▸")
                if (widget.showCategoryPill) ...[
                  const SizedBox(height: 5),
                  GestureDetector(
                    key: Key('product_card_category_pill_${item.id}'),
                    onTap: widget.onCategoryTap ?? widget.onTap,
                    child: Container(
                      padding: const EdgeInsets.fromLTRB(7, 3, 4, 3),
                      decoration: BoxDecoration(
                        color: taza.isDark
                            ? taza.brand.withValues(alpha: 0.14)
                            : taza.peachSoft,
                        borderRadius: BorderRadius.circular(8),
                        border: Border.all(
                          color: taza.brand.withValues(alpha: 0.24),
                          width: 0.9,
                        ),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Flexible(
                            child: Text(
                              pillLabel,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TazaType.badge(
                                size: 10,
                                color: pillFg,
                                weight: FontWeight.w700,
                              ),
                            ),
                          ),
                          Icon(
                            Icons.arrow_right_rounded,
                            size: 14,
                            color: pillFg,
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
              ],
            );
          },
        ),
      ),
    );
  }
}

/// Crisp Image 10 outlined `ADD` button that sits cleanly on the bottom-right of
/// the top product box and morphs into a solid brand `− qty +` stepper when in cart.
class _Image10AddButton extends StatelessWidget {
  const _Image10AddButton({
    required this.qty,
    required this.compact,
    required this.hasVariants,
    required this.sourceKey,
    required this.onAdd,
    required this.onIncrement,
    required this.onDecrement,
  });

  final int qty;
  final bool compact;
  final bool hasVariants;
  final GlobalKey sourceKey;
  final VoidCallback onAdd;
  final VoidCallback onIncrement;
  final VoidCallback onDecrement;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final brand = taza.brand;
    final h = compact ? 30.0 : 33.0;

    return AnimatedSwitcher(
      duration: const Duration(milliseconds: 200),
      transitionBuilder: (child, anim) => ScaleTransition(
        scale: anim.drive(CurveTween(curve: Curves.easeOutBack)),
        child: FadeTransition(opacity: anim, child: child),
      ),
      child: qty <= 0
          ? GestureDetector(
              key: sourceKey,
              onTap: () {
                HapticFeedback.lightImpact();
                onAdd();
              },
              child: Container(
                height: h,
                constraints: BoxConstraints(minWidth: compact ? 46 : 54),
                padding: EdgeInsets.symmetric(horizontal: compact ? 9 : 12),
                decoration: BoxDecoration(
                  color: taza.surface,
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: brand, width: 1.4),
                  boxShadow: [
                    BoxShadow(
                      color: Colors.black.withValues(
                        alpha: taza.isDark ? 0.22 : 0.06,
                      ),
                      blurRadius: 6,
                      offset: const Offset(0, 2),
                    ),
                  ],
                ),
                alignment: Alignment.center,
                child: Text(
                  hasVariants ? 'OPTIONS' : 'ADD',
                  style: TazaType.badge(
                    size: compact ? 10.5 : 11.5,
                    color: brand,
                    weight: FontWeight.w800,
                  ),
                ),
              ),
            )
          : Container(
              key: const ValueKey('img10_stepper'),
              height: h,
              decoration: BoxDecoration(
                color: brand,
                borderRadius: BorderRadius.circular(10),
                boxShadow: [
                  BoxShadow(
                    color: brand.withValues(alpha: 0.28),
                    blurRadius: 8,
                    offset: const Offset(0, 2),
                  ),
                ],
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  InkWell(
                    onTap: () {
                      HapticFeedback.lightImpact();
                      onDecrement();
                    },
                    borderRadius: const BorderRadius.horizontal(
                      left: Radius.circular(10),
                    ),
                    child: Padding(
                      padding: EdgeInsets.symmetric(
                        horizontal: compact ? 5 : 7,
                      ),
                      child: const Icon(
                        Icons.remove_rounded,
                        color: Colors.white,
                        size: 14,
                      ),
                    ),
                  ),
                  Padding(
                    padding: EdgeInsets.symmetric(horizontal: compact ? 2 : 4),
                    child: Text(
                      '$qty',
                      style: TazaType.price(
                        size: compact ? 11.5 : 12.5,
                        color: Colors.white,
                        weight: FontWeight.w800,
                      ),
                    ),
                  ),
                  InkWell(
                    onTap: () {
                      HapticFeedback.lightImpact();
                      onIncrement();
                    },
                    borderRadius: const BorderRadius.horizontal(
                      right: Radius.circular(10),
                    ),
                    child: Padding(
                      padding: EdgeInsets.symmetric(
                        horizontal: compact ? 5 : 7,
                      ),
                      child: const Icon(
                        Icons.add_rounded,
                        color: Colors.white,
                        size: 14,
                      ),
                    ),
                  ),
                ],
              ),
            ),
    );
  }
}

class _CompactStarRow extends StatelessWidget {
  const _CompactStarRow({required this.rating});

  final double rating;

  @override
  Widget build(BuildContext context) {
    const starColor = Color(0xFFF5B400);
    final clamped = rating.clamp(0.0, 5.0);
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: List.generate(5, (i) {
        final idx = i + 1;
        IconData icon;
        if (clamped >= idx - 0.15) {
          icon = Icons.star_rounded;
        } else if (clamped >= idx - 0.65) {
          icon = Icons.star_half_rounded;
        } else {
          icon = Icons.star_outline_rounded;
        }
        return Icon(icon, size: 11, color: starColor);
      }),
    );
  }
}

class _DietaryMark extends StatelessWidget {
  const _DietaryMark({required this.isVeg, required this.isDark});

  final bool isVeg;
  final bool isDark;

  @override
  Widget build(BuildContext context) {
    final color = isVeg ? const Color(0xFF16803C) : const Color(0xFFD93829);
    return Container(
      width: 15,
      height: 15,
      decoration: BoxDecoration(
        color: isDark ? const Color(0xFF181B20) : Colors.white,
        borderRadius: BorderRadius.circular(3.5),
        border: Border.all(color: color, width: 1.2),
      ),
      alignment: Alignment.center,
      child: Container(
        width: 6.5,
        height: 6.5,
        decoration: BoxDecoration(
          color: color,
          shape: BoxShape.circle,
        ),
      ),
    );
  }
}
