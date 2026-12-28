import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/theme.dart';
import '../../state/app_state.dart';
import '../../widgets/common_widgets.dart';
import '../../widgets/taza_category_icon.dart';

/// Restrained SelfX surface & neutral stage tokens for the flagship product viewer.
class SelfXViewerColors {
  SelfXViewerColors._();

  static const Color cardLight = Color(0xFFFFFFFF);
  static const Color cardDark = Color(0xFF181B20);
  static const Color stageLight = Color(0xFFF5F6F8);
  static const Color stageDark = Color(0xFF1F232B);

  static Color cardSurface(TazaColorPalette taza) =>
      taza.isDark ? cardDark : cardLight;

  static Color stageSurface(TazaColorPalette taza) =>
      taza.isDark ? stageDark : stageLight;
}

/// Minimal restrained circular outline icon button used in product viewer headers.
class ProductViewerIconBtn extends StatelessWidget {
  const ProductViewerIconBtn({
    super.key,
    required this.icon,
    required this.iconColor,
    required this.onTap,
    this.iconSize = 19,
    this.semanticLabel,
  });

  final IconData icon;
  final Color iconColor;
  final VoidCallback onTap;
  final double iconSize;
  final String? semanticLabel;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final btn = Material(
      color: SelfXViewerColors.stageSurface(taza),
      shape: CircleBorder(
        side: BorderSide(color: taza.border.withValues(alpha: 0.9)),
      ),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        customBorder: const CircleBorder(),
        child: SizedBox(
          width: 38,
          height: 38,
          child: Icon(icon, color: iconColor, size: iconSize),
        ),
      ),
    );
    if (semanticLabel == null) return btn;
    return Semantics(
      button: true,
      label: semanticLabel,
      child: btn,
    );
  }
}

/// Large, uncropped (`BoxFit.contain`) swipeable multi-image product gallery
/// mounted on a clean light-neutral `#F7F6F3` (dark `#26211D`) stage with
/// minimal `8px` padding, subtle page fade/scale transitions, pagination dots,
/// variant-sync page reset, and tap-to-open pinch-to-zoom lightbox.
class ProductImageGallery extends StatefulWidget {
  const ProductImageGallery({
    super.key,
    required this.images,
    required this.height,
    required this.fallbackCategory,
    this.heroTag,
    this.pageViewKey,
    this.borderRadius = 18.0,
    this.assignTestKeys = true,
  });

  final List<String> images;
  final double height;
  final String fallbackCategory;
  final String? heroTag;
  final Key? pageViewKey;
  final double borderRadius;
  final bool assignTestKeys;

  @override
  State<ProductImageGallery> createState() => _ProductImageGalleryState();
}

class _ProductImageGalleryState extends State<ProductImageGallery> {
  int _pageIndex = 0;

  @override
  void didUpdateWidget(covariant ProductImageGallery oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!_sameImageList(oldWidget.images, widget.images)) {
      _pageIndex = 0;
    }
  }

  bool _sameImageList(List<String> a, List<String> b) {
    if (identical(a, b)) return true;
    if (a.length != b.length) return false;
    for (var i = 0; i < a.length; i++) {
      if (a[i] != b[i]) return false;
    }
    return true;
  }

  void _openLightbox() {
    if (widget.images.isEmpty) return;
    HapticFeedback.selectionClick();
    showProductPinchZoomGallery(
      context,
      images: widget.images,
      initialIndex: _pageIndex.clamp(0, widget.images.length - 1),
    );
  }

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final stageBg = SelfXViewerColors.stageSurface(taza);
    final images = widget.images;
    final radius = BorderRadius.circular(widget.borderRadius);
    final setKey = ValueKey('gallery_set_${images.join("|")}');

    Widget stageContent;
    if (images.isEmpty) {
      stageContent = TazaCategoryIcon(
        key: const ValueKey('gallery_empty_fallback'),
        categoryName: widget.fallbackCategory,
        borderRadius: widget.borderRadius,
        backgroundColor: stageBg,
        strokeColor: taza.inkMuted.withValues(alpha: 0.72),
        iconSize: 48,
      );
    } else {
      stageContent = _GalleryPageSlider(
        key: setKey,
        images: images,
        stageBg: stageBg,
        radius: radius,
        fallbackCategory: widget.fallbackCategory,
        pageViewKey: widget.pageViewKey,
        onPageChanged: (i) {
          if (mounted && _pageIndex != i) {
            setState(() => _pageIndex = i);
          }
        },
      );
    }

    if (widget.heroTag != null) {
      stageContent = Hero(
        tag: widget.heroTag!,
        child: stageContent,
      );
    }

    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        GestureDetector(
          key: widget.assignTestKeys
              ? const Key('product_gallery_stage')
              : null,
          onTap: images.isNotEmpty ? _openLightbox : null,
          child: Container(
            height: widget.height,
            width: double.infinity,
            decoration: BoxDecoration(
              color: stageBg,
              borderRadius: radius,
              border: Border.all(
                color: taza.border.withValues(alpha: 0.65),
              ),
            ),
            clipBehavior: Clip.antiAlias,
            child: Stack(
              fit: StackFit.expand,
              children: [
                AnimatedSwitcher(
                  duration: const Duration(milliseconds: 220),
                  switchInCurve: Curves.easeOutCubic,
                  switchOutCurve: Curves.easeInCubic,
                  transitionBuilder: (child, anim) => FadeTransition(
                    opacity: anim,
                    child: ScaleTransition(
                      scale: Tween<double>(begin: 0.97, end: 1.0).animate(anim),
                      child: child,
                    ),
                  ),
                  child: KeyedSubtree(
                    key: setKey,
                    child: stageContent,
                  ),
                ),
                if (images.isNotEmpty)
                  Positioned(
                    right: 10,
                    bottom: 10,
                    child: GestureDetector(
                      key: widget.assignTestKeys
                          ? const Key('product_gallery_zoom_btn')
                          : null,
                      onTap: _openLightbox,
                      child: Container(
                        padding: const EdgeInsets.all(6),
                        decoration: BoxDecoration(
                          color: SelfXViewerColors.cardSurface(taza)
                              .withValues(alpha: 0.88),
                          shape: BoxShape.circle,
                          border: Border.all(
                            color: taza.border.withValues(alpha: 0.85),
                          ),
                        ),
                        child: Icon(
                          Icons.zoom_in_rounded,
                          size: 16,
                          color: taza.inkMuted,
                        ),
                      ),
                    ),
                  ),
                if (images.length > 1)
                  Positioned(
                    left: 10,
                    bottom: 10,
                    child: Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 8,
                        vertical: 3,
                      ),
                      decoration: BoxDecoration(
                        color: SelfXViewerColors.cardSurface(taza)
                            .withValues(alpha: 0.88),
                        borderRadius: BorderRadius.circular(99),
                        border: Border.all(
                          color: taza.border.withValues(alpha: 0.85),
                        ),
                      ),
                      child: Text(
                        '${_pageIndex + 1}/${images.length}',
                        key: widget.assignTestKeys
                            ? const Key('product_gallery_counter')
                            : null,
                        style: TazaType.badge(
                          size: 10,
                          color: taza.inkMuted,
                          weight: FontWeight.w700,
                        ),
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ),
        if (images.length > 1) ...[
          const SizedBox(height: 10),
          Row(
            key: widget.assignTestKeys
                ? const Key('product_gallery_dots')
                : null,
            mainAxisAlignment: MainAxisAlignment.center,
            children: List.generate(images.length, (i) {
              final active = i == _pageIndex;
              return AnimatedContainer(
                duration: const Duration(milliseconds: 200),
                curve: Curves.easeOutCubic,
                margin: const EdgeInsets.symmetric(horizontal: 3),
                width: active ? 18 : 5,
                height: 5,
                decoration: BoxDecoration(
                  color: active ? taza.brand : taza.border,
                  borderRadius: BorderRadius.circular(99),
                ),
              );
            }),
          ),
        ],
      ],
    );
  }
}

class _GalleryPageSlider extends StatefulWidget {
  const _GalleryPageSlider({
    super.key,
    required this.images,
    required this.stageBg,
    required this.radius,
    required this.fallbackCategory,
    required this.onPageChanged,
    this.pageViewKey,
  });

  final List<String> images;
  final Color stageBg;
  final BorderRadius radius;
  final String fallbackCategory;
  final ValueChanged<int> onPageChanged;
  final Key? pageViewKey;

  @override
  State<_GalleryPageSlider> createState() => _GalleryPageSliderState();
}

class _GalleryPageSliderState extends State<_GalleryPageSlider> {
  final PageController _ctrl = PageController();
  int _pageIndex = 0;

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final images = widget.images;
    return PageView.builder(
      key: widget.pageViewKey,
      controller: _ctrl,
      physics: images.length > 1
          ? const BouncingScrollPhysics()
          : const NeverScrollableScrollPhysics(),
      itemCount: images.length,
      onPageChanged: (i) {
        _pageIndex = i;
        widget.onPageChanged(i);
      },
      itemBuilder: (ctx, i) {
        return AnimatedBuilder(
          animation: _ctrl,
          builder: (context, child) {
            double delta = 0.0;
            if (_ctrl.positions.length == 1 && _ctrl.position.haveDimensions) {
              final page = _ctrl.page ?? _pageIndex.toDouble();
              delta = (page - i).abs().clamp(0.0, 1.0);
            }
            final scale = 1.0 - (delta * 0.045);
            final opacity = 1.0 - (delta * 0.22);
            return Opacity(
              opacity: opacity,
              child: Transform.scale(
                scale: scale,
                child: child,
              ),
            );
          },
          child: NetworkProductImage(
            key: ValueKey('gallery_img_${i}_${images[i]}'),
            imageUrl: images[i],
            fit: BoxFit.contain,
            padding: const EdgeInsets.all(8),
            borderRadius: widget.radius,
            backgroundColor: widget.stageBg,
            fallbackIcon: categoryIconFor(widget.fallbackCategory),
          ),
        );
      },
    );
  }
}

/// Opens a fullscreen pinch-to-zoom (`InteractiveViewer` 1x–4x) gallery viewer.
Future<void> showProductPinchZoomGallery(
  BuildContext context, {
  required List<String> images,
  int initialIndex = 0,
}) {
  if (images.isEmpty) return Future<void>.value();
  return showDialog<void>(
    context: context,
    barrierColor: Colors.black.withValues(alpha: 0.92),
    builder: (ctx) => _ProductPinchZoomDialog(
      images: images,
      initialIndex: initialIndex.clamp(0, images.length - 1),
    ),
  );
}

class _ProductPinchZoomDialog extends StatefulWidget {
  const _ProductPinchZoomDialog({
    required this.images,
    required this.initialIndex,
  });

  final List<String> images;
  final int initialIndex;

  @override
  State<_ProductPinchZoomDialog> createState() =>
      _ProductPinchZoomDialogState();
}

class _ProductPinchZoomDialogState extends State<_ProductPinchZoomDialog> {
  late final PageController _ctrl;
  late int _index;

  @override
  void initState() {
    super.initState();
    _index = widget.initialIndex;
    _ctrl = PageController(initialPage: widget.initialIndex);
  }

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Dialog.fullscreen(
      key: const Key('product_pinch_zoom_dialog'),
      backgroundColor: Colors.black,
      child: Stack(
        children: [
          PageView.builder(
            controller: _ctrl,
            itemCount: widget.images.length,
            onPageChanged: (i) => setState(() => _index = i),
            itemBuilder: (_, i) => InteractiveViewer(
              minScale: 1.0,
              maxScale: 4.0,
              child: Center(
                child: NetworkProductImage(
                  imageUrl: widget.images[i],
                  fit: BoxFit.contain,
                  padding: const EdgeInsets.all(12),
                  backgroundColor: Colors.transparent,
                ),
              ),
            ),
          ),
          Positioned(
            top: 12,
            right: 12,
            child: SafeArea(
              child: IconButton.filled(
                key: const Key('pinch_zoom_close_btn'),
                style: IconButton.styleFrom(
                  backgroundColor: Colors.white.withValues(alpha: 0.16),
                  foregroundColor: Colors.white,
                ),
                onPressed: () => Navigator.of(context).pop(),
                icon: const Icon(Icons.close_rounded),
              ),
            ),
          ),
          if (widget.images.length > 1)
            Positioned(
              bottom: 24,
              left: 0,
              right: 0,
              child: SafeArea(
                top: false,
                child: Center(
                  child: Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 12,
                      vertical: 5,
                    ),
                    decoration: BoxDecoration(
                      color: Colors.white.withValues(alpha: 0.14),
                      borderRadius: BorderRadius.circular(99),
                    ),
                    child: Text(
                      '${_index + 1} / ${widget.images.length}',
                      style: TazaType.badge(size: 13, color: Colors.white),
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

/// Selectable `Select Pack Size` horizontal variant cards displaying pack label,
/// bold tabular selling price, inline strikeout MRP (`showMrpStrike`), and
/// out-of-stock dimming.
class ProductVariantSelector extends StatelessWidget {
  const ProductVariantSelector({
    super.key,
    required this.item,
    required this.showMrpStrike,
    required this.onSelectVariant,
    this.chipKeyPrefix = 'variant_chip_',
    this.compact = false,
  });

  final ProductItem item;
  final bool showMrpStrike;
  final ValueChanged<ProductVariantOption> onSelectVariant;
  final String chipKeyPrefix;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final variants = item.variants;
    if (variants.isEmpty) return const SizedBox.shrink();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                'Select Pack Size',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TazaType.sectionTitle(
                  size: compact ? 14 : 15,
                  color: taza.ink,
                ),
              ),
            ),
            if (variants.length > 1) ...[
              const SizedBox(width: 8),
              Text(
                '${variants.length} options',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontFamily: AppTheme.fontFamily,
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  color: taza.inkMuted,
                ),
              ),
            ],
          ],
        ),
        const SizedBox(height: 8),
        SizedBox(
          height: 84,
          child: ListView.separated(
            scrollDirection: Axis.horizontal,
            physics: const BouncingScrollPhysics(),
            itemCount: variants.length,
            separatorBuilder: (_, _) => const SizedBox(width: 8),
            itemBuilder: (_, i) {
              final v = variants[i];
              final selected =
                  v.itemId == item.id || v.label == item.variantLabel;
              final oos = v.isOutOfStock;
              final hasMrp = showMrpStrike &&
                  v.mrpPaise != null &&
                  v.mrpPaise! > v.sellingPricePaise;
              return GestureDetector(
                key: Key('$chipKeyPrefix${v.label}'),
                onTap: () => onSelectVariant(v),
                child: AnimatedContainer(
                  duration: const Duration(milliseconds: 180),
                  curve: Curves.easeOutCubic,
                  constraints: const BoxConstraints(minWidth: 106),
                  padding: const EdgeInsets.symmetric(
                    horizontal: 12,
                    vertical: 8,
                  ),
                  decoration: BoxDecoration(
                    color: selected
                        ? taza.peachSoft
                        : SelfXViewerColors.cardSurface(taza),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(
                      color: selected ? taza.brand : taza.border,
                      width: selected ? 1.5 : 1.0,
                    ),
                  ),
                  child: Opacity(
                    opacity: oos ? 0.48 : 1.0,
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        Text(
                          v.label,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontFamily: AppTheme.fontFamily,
                            fontSize: 12.5,
                            fontWeight: FontWeight.w700,
                            color: selected
                                ? (taza.isDark ? taza.brand : taza.cocoa)
                                : taza.ink,
                          ),
                        ),
                        const SizedBox(height: 4),
                        Row(
                          mainAxisSize: MainAxisSize.min,
                          crossAxisAlignment: CrossAxisAlignment.baseline,
                          textBaseline: TextBaseline.alphabetic,
                          children: [
                            Text(
                              formatPaise(v.sellingPricePaise),
                              style: TazaType.price(
                                size: 14,
                                color: taza.ink,
                              ),
                            ),
                            if (hasMrp) ...[
                              const SizedBox(width: 5),
                              Text(
                                formatPaise(v.mrpPaise!),
                                style: TazaType.mrp(
                                  size: 11,
                                  color: taza.inkMuted,
                                ),
                              ),
                            ],
                          ],
                        ),
                        if (oos)
                          Text(
                            'Out of stock',
                            style: TextStyle(
                              fontFamily: AppTheme.fontFamily,
                              fontSize: 10,
                              fontWeight: FontWeight.w600,
                              color: taza.dealRed,
                            ),
                          ),
                      ],
                    ),
                  ),
                ),
              );
            },
          ),
        ),
      ],
    );
  }
}

/// Product description block — strictly hidden if empty/whitespace, collapsible
/// with `Read more` / `Show less` when long.
class ProductDescriptionBlock extends StatefulWidget {
  const ProductDescriptionBlock({
    super.key,
    required this.description,
    this.sectionKey,
    this.collapsedMaxLines = 3,
  });

  final String? description;
  final Key? sectionKey;
  final int collapsedMaxLines;

  @override
  State<ProductDescriptionBlock> createState() =>
      _ProductDescriptionBlockState();
}

class _ProductDescriptionBlockState extends State<ProductDescriptionBlock> {
  bool _expanded = false;

  @override
  void didUpdateWidget(covariant ProductDescriptionBlock oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.description != widget.description) {
      _expanded = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    final desc = widget.description?.trim();
    if (desc == null || desc.isEmpty) return const SizedBox.shrink();
    final taza = context.taza;
    final isLong = desc.length > 110 || '\n'.allMatches(desc).length >= 2;

    return SizedBox(
      key: widget.sectionKey,
      width: double.infinity,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            desc,
            maxLines: _expanded ? null : widget.collapsedMaxLines,
            overflow:
                _expanded ? TextOverflow.visible : TextOverflow.ellipsis,
            style: TextStyle(
              fontFamily: AppTheme.fontFamily,
              fontSize: 13.5,
              height: 1.48,
              color: taza.inkMuted,
            ),
          ),
          if (isLong) ...[
            const SizedBox(height: 5),
            GestureDetector(
              key: const Key('product_desc_read_more_btn'),
              onTap: () => setState(() => _expanded = !_expanded),
              child: Text(
                _expanded ? 'Show less' : 'Read more',
                style: TextStyle(
                  fontFamily: AppTheme.fontFamily,
                  fontSize: 12.5,
                  fontWeight: FontWeight.w700,
                  color: taza.brand,
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

/// Builds a strictly real, non-empty specification list from backend fields.
List<({String label, String value})> buildProductSpecifications(
  ProductItem item, {
  required ReturnPolicy returnPolicy,
  bool taxEnabled = true,
  String taxScope = 'per_product',
}) {
  final specs = <({String label, String value})>[];
  void addIfPresent(String label, String? raw) {
    final trimmed = raw?.trim();
    if (trimmed != null && trimmed.isNotEmpty) {
      specs.add((label: label, value: trimmed));
    }
  }

  final resolvedPackSize =
      (item.packSize != null && item.packSize!.trim().isNotEmpty)
          ? item.packSize
          : item.packUnitLabel;
  addIfPresent('Pack Size', resolvedPackSize);
  addIfPresent('Pack Configuration', item.packConfigUnits);
  addIfPresent('Packaging Type', item.packagingType);
  addIfPresent('Product Form', item.productForm);
  addIfPresent('Brand', item.brand);
  addIfPresent('Manufacturer', item.manufacturer);
  addIfPresent('Category', item.category);
  addIfPresent('Sub-Category', item.subCategory);
  addIfPresent('Shelf Life', item.shelfLife);
  addIfPresent('Storage Type', item.storageType);
  addIfPresent('FSSAI / Licence No.', item.fssai);
  addIfPresent('Origin', item.origin);
  addIfPresent('Dietary Type', item.dietaryType);
  if (item.nutritionalInfo != null &&
      item.nutritionalInfo!.trim().isNotEmpty &&
      item.nutritionalInfo!.trim().length <= 36) {
    addIfPresent('Nutrition', item.nutritionalInfo);
  }
  addIfPresent('Fabric', item.fabric);
  addIfPresent('Fit', item.fitType);
  addIfPresent('Gender', item.gender);
  addIfPresent('Care', item.careInstructions);
  final normalizedTaxScope = taxScope.trim().toLowerCase();
  if (!taxEnabled) {
    // Store has disabled taxes — hide per-product GST/tax line cleanly.
  } else if (normalizedTaxScope == 'global') {
    specs.add((
      label: 'GST / Tax',
      value: 'Store-wide tax applies at checkout',
    ));
  } else if (item.taxRatePct != null && item.taxRatePct! > 0) {
    final pct = item.taxRatePct == item.taxRatePct!.roundToDouble()
        ? item.taxRatePct!.toStringAsFixed(0)
        : item.taxRatePct!.toStringAsFixed(1);
    final taxSuffix = (item.taxType != null && item.taxType!.trim().isNotEmpty)
        ? ' (${item.taxType!.trim()})'
        : ' included';
    specs.add((label: 'GST / Tax', value: '$pct%$taxSuffix'));
  } else {
    addIfPresent('GST / Tax', item.taxType);
  }
  if (returnPolicy.enabled || !item.isReturnable) {
    final canReturn = item.isReturnable && returnPolicy.enabled;
    final days = item.returnWindowDays ?? returnPolicy.windowDays;
    specs.add((
      label: 'Return Policy',
      value: canReturn ? '$days-day return' : 'Non-returnable',
    ));
  }
  addIfPresent('SKU', item.sku);
  return specs;
}

/// Collapsible 2-column Product Highlights & Specifications Grid built strictly
/// from real non-empty backend fields, plus optional full-width nutritional
/// info card and return policy badge.
class ProductSpecsSection extends StatefulWidget {
  const ProductSpecsSection({
    super.key,
    required this.item,
    required this.returnPolicy,
    this.initiallyExpanded = true,
    this.taxEnabled,
    this.taxScope,
  });

  final ProductItem item;
  final ReturnPolicy returnPolicy;
  final bool initiallyExpanded;
  final bool? taxEnabled;
  final String? taxScope;

  @override
  State<ProductSpecsSection> createState() => _ProductSpecsSectionState();
}

class _ProductSpecsSectionState extends State<ProductSpecsSection> {
  late bool _expanded;

  @override
  void initState() {
    super.initState();
    _expanded = widget.initiallyExpanded;
  }

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final appState = AppStateScope.maybeOf(context);
    final effectiveTaxEnabled =
        widget.taxEnabled ?? appState?.activeStoreDetail?.taxEnabled ?? true;
    final effectiveTaxScope =
        widget.taxScope ?? appState?.activeStoreDetail?.taxScope ?? 'per_product';
    final specs = buildProductSpecifications(
      widget.item,
      returnPolicy: widget.returnPolicy,
      taxEnabled: effectiveTaxEnabled,
      taxScope: effectiveTaxScope,
    );
    final longNutrition = widget.item.nutritionalInfo?.trim();
    final showLongNutrition =
        longNutrition != null && longNutrition.length > 36;
    final showNonReturnableBadge = !widget.item.isReturnable;
    final showReturnableBadge =
        widget.item.isReturnable && widget.returnPolicy.enabled;

    if (specs.isEmpty && !showLongNutrition) {
      return const SizedBox.shrink();
    }

    final stageBg = SelfXViewerColors.stageSurface(taza);

    return Column(
      key: const Key('product_highlights_section'),
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        InkWell(
          onTap: () => setState(() => _expanded = !_expanded),
          borderRadius: BorderRadius.circular(8),
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 4),
            child: Row(
              children: [
                Expanded(
                  child: Text(
                    'Product Highlights',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TazaType.sectionTitle(size: 15.5, color: taza.ink),
                  ),
                ),
                if (showNonReturnableBadge)
                  Container(
                    margin: const EdgeInsets.only(right: 6),
                    padding: const EdgeInsets.symmetric(
                      horizontal: 8,
                      vertical: 3,
                    ),
                    decoration: BoxDecoration(
                      color: stageBg,
                      borderRadius: BorderRadius.circular(8),
                      border: Border.all(color: taza.border),
                    ),
                    child: Text(
                      'Non-Returnable',
                      style: TazaType.badge(
                        size: 10,
                        color: taza.inkMuted,
                        weight: FontWeight.w700,
                      ),
                    ),
                  )
                else if (showReturnableBadge)
                  Container(
                    margin: const EdgeInsets.only(right: 6),
                    padding: const EdgeInsets.symmetric(
                      horizontal: 8,
                      vertical: 3,
                    ),
                    decoration: BoxDecoration(
                      color: taza.mintBg,
                      borderRadius: BorderRadius.circular(8),
                      border: Border.all(
                        color: taza.mintBorder.withValues(alpha: 0.5),
                      ),
                    ),
                    child: Text(
                      '${widget.item.returnWindowDays ?? widget.returnPolicy.windowDays}-day returns',
                      style: TazaType.badge(
                        size: 10,
                        color: taza.mintText,
                        weight: FontWeight.w700,
                      ),
                    ),
                  ),
                Icon(
                  _expanded
                      ? Icons.keyboard_arrow_up_rounded
                      : Icons.keyboard_arrow_down_rounded,
                  color: taza.inkMuted,
                  size: 20,
                ),
              ],
            ),
          ),
        ),
        if (_expanded) ...[
          const SizedBox(height: 10),
          if (specs.isNotEmpty)
            GridView.builder(
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                crossAxisCount: 2,
                crossAxisSpacing: 8,
                mainAxisSpacing: 8,
                mainAxisExtent: 62,
              ),
              itemCount: specs.length,
              itemBuilder: (_, i) {
                final s = specs[i];
                return Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 11,
                    vertical: 8,
                  ),
                  decoration: BoxDecoration(
                    color: stageBg,
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(
                      color: taza.border.withValues(alpha: 0.7),
                    ),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Text(
                        s.label,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontFamily: AppTheme.fontFamily,
                          fontSize: 11,
                          color: taza.inkMuted,
                          fontWeight: FontWeight.w500,
                        ),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        s.value,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TazaType.eta(
                          size: 12.5,
                          color: taza.ink,
                          weight: FontWeight.w700,
                        ),
                      ),
                    ],
                  ),
                );
              },
            ),
          if (showLongNutrition) ...[
            const SizedBox(height: 8),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: stageBg,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(
                  color: taza.border.withValues(alpha: 0.7),
                ),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Nutritional Information',
                    style: TextStyle(
                      fontFamily: AppTheme.fontFamily,
                      fontSize: 11,
                      color: taza.inkMuted,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    longNutrition,
                    style: TextStyle(
                      fontFamily: AppTheme.fontFamily,
                      fontSize: 12.5,
                      height: 1.4,
                      color: taza.ink,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ],
              ),
            ),
          ],
        ],
      ],
    );
  }
}

/// Combo / bundle item list rendered strictly when `comboComponents.isNotEmpty`.
class ProductComboSection extends StatelessWidget {
  const ProductComboSection({
    super.key,
    required this.components,
  });

  final List<ComboComponent> components;

  @override
  Widget build(BuildContext context) {
    if (components.isEmpty) return const SizedBox.shrink();
    final taza = context.taza;
    final stageBg = SelfXViewerColors.stageSurface(taza);

    return Column(
      key: const Key('product_combo_section'),
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          'Inside this Bundle (${components.length} items)',
          style: TazaType.sectionTitle(size: 15, color: taza.ink),
        ),
        const SizedBox(height: 10),
        Material(
          color: stageBg,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
            side: BorderSide(color: taza.border.withValues(alpha: 0.8)),
          ),
          clipBehavior: Clip.antiAlias,
          child: Column(
            children: components
                .map(
                  (c) => ListTile(
                    dense: true,
                    leading: Icon(
                      Icons.inventory_2_outlined,
                      color: taza.brand,
                      size: 18,
                    ),
                    title: Text(
                      c.name,
                      style: TextStyle(
                        fontFamily: AppTheme.fontFamily,
                        fontWeight: FontWeight.w700,
                        fontSize: 13,
                        color: taza.ink,
                      ),
                    ),
                    trailing: Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 8,
                        vertical: 3,
                      ),
                      decoration: BoxDecoration(
                        color: taza.peachSoft,
                        borderRadius: BorderRadius.circular(8),
                      ),
                      child: Text(
                        '×${c.qty == c.qty.roundToDouble() ? c.qty.round() : c.qty}',
                        style: TazaType.badge(
                          size: 11.5,
                          color: taza.brand,
                        ),
                      ),
                    ),
                  ),
                )
                .toList(),
          ),
        ),
      ],
    );
  }
}

/// Fashion specs & selectable size/color selectors rendered strictly when
/// `item.fashionEnabled` is true.
class ProductFashionSection extends StatelessWidget {
  const ProductFashionSection({
    super.key,
    required this.item,
    required this.selectedSize,
    required this.selectedColor,
    required this.onSelectSize,
    required this.onSelectColor,
  });

  final ProductItem item;
  final String? selectedSize;
  final String? selectedColor;
  final ValueChanged<String> onSelectSize;
  final ValueChanged<String> onSelectColor;

  @override
  Widget build(BuildContext context) {
    if (!item.fashionEnabled) return const SizedBox.shrink();
    final hasAny = item.sizes.isNotEmpty || item.colors.isNotEmpty;
    if (!hasAny) return const SizedBox.shrink();
    final taza = context.taza;

    return Column(
      key: const Key('product_fashion_section'),
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          'Fashion Details',
          style: TazaType.sectionTitle(size: 15, color: taza.ink),
        ),
        if (item.sizes.isNotEmpty) ...[
          const SizedBox(height: 8),
          Text(
            'Size',
            style: TextStyle(
              fontFamily: AppTheme.fontFamily,
              fontSize: 12,
              fontWeight: FontWeight.w600,
              color: taza.inkMuted,
            ),
          ),
          const SizedBox(height: 6),
          Wrap(
            spacing: 8,
            runSpacing: 6,
            children: item.sizes.map((s) {
              final sel = selectedSize == s;
              return ChoiceChip(
                label: Text(s),
                selected: sel,
                selectedColor: taza.peachSoft,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(10),
                ),
                side: BorderSide(color: sel ? taza.brand : taza.border),
                onSelected: (_) => onSelectSize(s),
              );
            }).toList(),
          ),
        ],
        if (item.colors.isNotEmpty) ...[
          const SizedBox(height: 10),
          Text(
            'Color',
            style: TextStyle(
              fontFamily: AppTheme.fontFamily,
              fontSize: 12,
              fontWeight: FontWeight.w600,
              color: taza.inkMuted,
            ),
          ),
          const SizedBox(height: 6),
          Wrap(
            spacing: 8,
            runSpacing: 6,
            children: item.colors.map((c) {
              final sel = selectedColor == c;
              return ChoiceChip(
                label: Text(c),
                selected: sel,
                selectedColor: taza.peachSoft,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(10),
                ),
                side: BorderSide(color: sel ? taza.brand : taza.border),
                onSelected: (_) => onSelectColor(c),
              );
            }).toList(),
          ),
        ],
      ],
    );
  }
}

/// Rock-solid permanently fixed bottom purchase bar shared by the Instamart
/// product viewer and standalone `ProductDetailScreen`.
///
/// - LEFT: Pack unit + `% OFF` mint badge (when discounted & enabled) + bold
///   tabular current selling price + original strikeout MRP (`showMrpStrike`).
/// - RIGHT: Rounded-xl (`BorderRadius.circular(12)`, height `46px`, minWidth `124px`)
///   SelfX-orange `ADD` button smoothly morphing (`AnimatedSwitcher` + spring scale,
///   200ms) into `−  qty  +` with brief updating spinner, max-stock cap enforcement
///   (`trackStock && onHand > 0 && qty >= onHand`), and clean `Out of Stock` /
///   `Unavailable` disabled state.
class ProductFixedPurchaseBar extends StatelessWidget {
  const ProductFixedPurchaseBar({
    super.key,
    required this.item,
    required this.cartQty,
    required this.showMrpStrike,
    required this.showDiscountBadge,
    required this.isUpdating,
    required this.onAdd,
    required this.onIncrement,
    required this.onDecrement,
    required this.onMaxStockHit,
    this.useSafeAreaBottom = false,
    this.showTaxCaption = false,
    this.addSourceKey,
    this.barKey,
    this.priceKey,
    this.mrpKey,
    this.addButtonKey,
    this.stepperKey,
    this.incrementKey,
    this.decrementKey,
    this.qtyTextKey,
    this.oosButtonKey,
    this.discountBadgeKey,
    this.unitTextKey,
  });

  final ProductItem item;
  final int cartQty;
  final bool showMrpStrike;
  final bool showDiscountBadge;
  final bool isUpdating;
  final VoidCallback onAdd;
  final VoidCallback onIncrement;
  final VoidCallback onDecrement;
  final VoidCallback onMaxStockHit;
  final bool useSafeAreaBottom;
  final bool showTaxCaption;
  final GlobalKey? addSourceKey;

  final Key? barKey;
  final Key? priceKey;
  final Key? mrpKey;
  final Key? addButtonKey;
  final Key? stepperKey;
  final Key? incrementKey;
  final Key? decrementKey;
  final Key? qtyTextKey;
  final Key? oosButtonKey;
  final Key? discountBadgeKey;
  final Key? unitTextKey;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final cardBg = SelfXViewerColors.cardSurface(taza);
    final discPct = discountPercent(item.mrpPaise, item.sellingPricePaise);
    final hasDiscountBadge = showDiscountBadge && discPct != null;
    final hasMrp = showMrpStrike &&
        item.mrpPaise != null &&
        item.mrpPaise! > item.sellingPricePaise;
    final unitText = item.packUnitLabel;
    final isOos = item.isOutOfStock;
    final maxCap = item.maxOrderQty;
    final atMaxStock = maxCap != null && cartQty >= maxCap;
    final oosLabel =
        (!item.isAvailable && item.inStock) ? 'Unavailable' : 'Out of Stock';

    Widget ctaChild;
    if (isOos) {
      ctaChild = FilledButton(
        key: oosButtonKey ?? const Key('purchase_bar_oos_btn'),
        onPressed: null,
        style: FilledButton.styleFrom(
          minimumSize: const Size(124, 46),
          padding: const EdgeInsets.symmetric(horizontal: 10),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
          ),
        ),
        child: Text(
          oosLabel,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: TextStyle(
            fontFamily: AppTheme.fontFamily,
            fontSize: 12.5,
            fontWeight: FontWeight.w700,
          ),
        ),
      );
    } else if (isUpdating) {
      ctaChild = Container(
        key: const Key('purchase_bar_loading'),
        height: 46,
        constraints: const BoxConstraints(minWidth: 124),
        decoration: BoxDecoration(
          color: taza.brand,
          borderRadius: BorderRadius.circular(12),
        ),
        alignment: Alignment.center,
        child: const SizedBox(
          width: 18,
          height: 18,
          child: CircularProgressIndicator(
            strokeWidth: 2.2,
            valueColor: AlwaysStoppedAnimation<Color>(Colors.white),
          ),
        ),
      );
    } else if (cartQty > 0) {
      ctaChild = Container(
        key: stepperKey ?? const Key('purchase_bar_stepper'),
        height: 46,
        constraints: const BoxConstraints(minWidth: 124),
        decoration: BoxDecoration(
          color: taza.brand,
          borderRadius: BorderRadius.circular(12),
        ),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Semantics(
              button: true,
              label: 'Decrease quantity',
              child: Material(
                color: Colors.transparent,
                child: InkWell(
                  key: decrementKey ?? const Key('purchase_bar_dec_btn'),
                  onTap: onDecrement,
                  borderRadius: const BorderRadius.horizontal(
                    left: Radius.circular(12),
                  ),
                  child: const SizedBox(
                    width: 40,
                    height: 46,
                    child: Icon(
                      Icons.remove_rounded,
                      color: Colors.white,
                      size: 20,
                    ),
                  ),
                ),
              ),
            ),
            Expanded(
              child: Center(
                child: AnimatedSwitcher(
                  duration: const Duration(milliseconds: 160),
                  transitionBuilder: (child, anim) => ScaleTransition(
                    scale: anim.drive(CurveTween(curve: Curves.easeOutBack)),
                    child: FadeTransition(opacity: anim, child: child),
                  ),
                  child: KeyedSubtree(
                    key: ValueKey('purchase_qty_$cartQty'),
                    child: Text(
                      '$cartQty',
                      key: qtyTextKey,
                      maxLines: 1,
                      style: TazaType.price(
                        size: 16,
                        color: Colors.white,
                      ),
                    ),
                  ),
                ),
              ),
            ),
            Semantics(
              button: true,
              enabled: !atMaxStock,
              label: atMaxStock
                  ? 'Maximum available stock reached'
                  : 'Increase quantity',
              child: Material(
                color: Colors.transparent,
                child: InkWell(
                  key: incrementKey ?? const Key('purchase_bar_inc_btn'),
                  onTap: atMaxStock ? onMaxStockHit : onIncrement,
                  borderRadius: const BorderRadius.horizontal(
                    right: Radius.circular(12),
                  ),
                  child: SizedBox(
                    width: 40,
                    height: 46,
                    child: Icon(
                      Icons.add_rounded,
                      color: atMaxStock
                          ? Colors.white.withValues(alpha: 0.38)
                          : Colors.white,
                      size: 20,
                    ),
                  ),
                ),
              ),
            ),
          ],
        ),
      );
    } else {
      ctaChild = FilledButton(
        key: addButtonKey ?? const Key('purchase_bar_add_btn'),
        onPressed: onAdd,
        style: FilledButton.styleFrom(
          backgroundColor: taza.brand,
          foregroundColor: Colors.white,
          elevation: 0,
          minimumSize: const Size(124, 46),
          padding: const EdgeInsets.symmetric(horizontal: 16),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
          ),
        ),
        child: Text(
          'ADD',
          style: TextStyle(
            fontFamily: AppTheme.fontFamily,
            fontSize: 15,
            fontWeight: FontWeight.w800,
            letterSpacing: 0.4,
          ),
        ),
      );
    }

    return Container(
      key: barKey ?? const Key('product_fixed_purchase_bar'),
      padding: const EdgeInsets.fromLTRB(16, 11, 16, 12),
      decoration: BoxDecoration(
        color: cardBg,
        border: Border(top: BorderSide(color: taza.border)),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: taza.isDark ? 0.22 : 0.04),
            blurRadius: 8,
            offset: const Offset(0, -2),
          ),
        ],
      ),
      child: SafeArea(
        top: false,
        bottom: useSafeAreaBottom,
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.center,
          children: [
            Expanded(
              child: AnimatedSwitcher(
                duration: const Duration(milliseconds: 180),
                switchInCurve: Curves.easeOutCubic,
                switchOutCurve: Curves.easeInCubic,
                layoutBuilder: (currentChild, previousChildren) => Stack(
                  alignment: Alignment.centerLeft,
                  children: [
                    ...previousChildren,
                    ?currentChild,
                  ],
                ),
                child: Column(
                  key: ValueKey(
                    'bar_price_${item.id}_${item.sellingPricePaise}_${item.mrpPaise}_$unitText',
                  ),
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (unitText.isNotEmpty || hasDiscountBadge) ...[
                      Wrap(
                        spacing: 6,
                        runSpacing: 4,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: [
                          if (unitText.isNotEmpty)
                            Text(
                              unitText,
                              key: unitTextKey ??
                                  const Key('purchase_bar_unit_text'),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TazaType.unit(
                                size: 12,
                                color: taza.inkMuted,
                              ),
                            ),
                          if (hasDiscountBadge)
                            TazaMintBadge(
                              key: discountBadgeKey ??
                                  const Key('purchase_bar_discount_badge'),
                              label: '$discPct% OFF',
                              fontSize: 10,
                              padding: const EdgeInsets.symmetric(
                                horizontal: 6,
                                vertical: 2,
                              ),
                            ),
                        ],
                      ),
                      const SizedBox(height: 2),
                    ],
                    Wrap(
                      spacing: 6,
                      runSpacing: 2,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        Text(
                          formatPaise(item.sellingPricePaise),
                          key: priceKey ?? const Key('purchase_bar_price'),
                          style: TazaType.price(
                            size: 20,
                            color: taza.ink,
                          ),
                        ),
                        if (hasMrp)
                          Text(
                            formatPaise(item.mrpPaise!),
                            key: mrpKey ?? const Key('purchase_bar_mrp'),
                            style: TazaType.mrp(
                              size: 13,
                              color: taza.inkMuted,
                            ),
                          ),
                      ],
                    ),
                    if (showTaxCaption)
                      Padding(
                        padding: const EdgeInsets.only(top: 1),
                        child: Text(
                          'Inclusive of all taxes',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontFamily: AppTheme.fontFamily,
                            fontSize: 10.5,
                            fontWeight: FontWeight.w500,
                            color: taza.inkMuted,
                          ),
                        ),
                      ),
                  ],
                ),
              ),
            ),
            const SizedBox(width: 12),
            SizedBox(
              key: addSourceKey,
              width: 132,
              height: 46,
              child: AnimatedSwitcher(
                duration: const Duration(milliseconds: 200),
                switchInCurve: Curves.easeOutBack,
                switchOutCurve: Curves.easeInCubic,
                transitionBuilder: (child, anim) => ScaleTransition(
                  scale: Tween<double>(begin: 0.92, end: 1.0).animate(anim),
                  child: FadeTransition(opacity: anim, child: child),
                ),
                child: ctaChild,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
