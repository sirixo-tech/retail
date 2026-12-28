import 'dart:async';
import 'package:flutter/gestures.dart';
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
import '../../widgets/taza_floating_cart_bar.dart';
import '../../widgets/taza_product_card.dart';
import 'instamart_product_sheet.dart';
import 'product_reviews_and_subscription_widgets.dart';
import 'product_viewer_widgets.dart';

/// Flagship SelfX Product Detail Screen (standalone & expanded viewer target).
///
/// Unified with the Instamart-style viewer:
/// - Clean white (`#FFFFFF` / dark `#1C1815`) surface & minimal outline icons
/// - Large uncropped `BoxFit.contain` multi-image gallery (`#F7F6F3` / `#26211D`
///   stage, `8px` padding, subtle swipe fade/scale, dots, tap-to-pinch-zoom 1×–4×)
/// - Synchronized variant cards (`Select Pack Size`) updating gallery (page 0),
///   selling price, strikeout MRP, discount %, availability & `onHand` max cap
/// - Strictly real non-empty description (collapsible `Read more`), 2-column
///   Product Highlights & Specifications grid, Combo Contents & Fashion Specs
/// - Permanently fixed `SafeArea`-aware rounded-12px bottom purchase bar
///   (`unit + % OFF + selling price + strikeout MRP` on left; morphing
///   `ADD` ↔ `− qty +` with loading state, max-stock cap & OOS on right)
class ProductDetailScreen extends StatefulWidget {
  const ProductDetailScreen({
    super.key,
    required this.item,
    required this.store,
    this.relatedItems = const [],
    this.returnPolicy = const ReturnPolicy(),
    this.accentColor = TazaColors.brandBurntOrange,
    this.heroTag,
    this.onCollapseToSwitcher,
  });

  final ProductItem item;
  final MarketplaceStore store;
  final List<ProductItem> relatedItems;
  final ReturnPolicy returnPolicy;
  final Color accentColor;
  final String? heroTag;
  final VoidCallback? onCollapseToSwitcher;

  @override
  State<ProductDetailScreen> createState() => _ProductDetailScreenState();
}

class _ProductDetailScreenState extends State<ProductDetailScreen> {
  final ScrollController _scrollCtrl = ScrollController();
  final GlobalKey _addSourceKey = GlobalKey(debugLabel: 'pdp_add_source');
  late ProductItem _activeItem;
  String? _selectedSize;
  String? _selectedColor;
  bool _cartUpdating = false;
  Timer? _cartUpdatingTimer;
  double _collapseOverscrollAccum = 0.0;
  double _appBarDragAccum = 0.0;
  double? _liveAvgRating;
  int? _liveReviewCount;

  @override
  void initState() {
    super.initState();
    _syncFromWidget();
  }

  @override
  void didUpdateWidget(covariant ProductDetailScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.item.id != oldWidget.item.id ||
        widget.item.description != oldWidget.item.description) {
      _syncFromWidget();
    }
  }

  void _syncFromWidget() {
    _activeItem = widget.item;
    _liveAvgRating = null;
    _liveReviewCount = null;
    _selectedSize =
        _activeItem.sizes.isNotEmpty ? _activeItem.sizes.first : null;
    _selectedColor =
        _activeItem.colors.isNotEmpty ? _activeItem.colors.first : null;
  }

  @override
  void dispose() {
    _cartUpdatingTimer?.cancel();
    _scrollCtrl.dispose();
    super.dispose();
  }

  bool _handleBodyScrollNotification(ScrollNotification notification) {
    final onCollapse = widget.onCollapseToSwitcher;
    if (onCollapse == null || notification.metrics.axis != Axis.vertical) {
      return false;
    }

    if (notification is ScrollUpdateNotification) {
      final pixels = notification.metrics.pixels;
      final delta = notification.scrollDelta ?? 0.0;
      if (delta < 0 && pixels < -26.0) {
        _collapseOverscrollAccum = 0.0;
        onCollapse();
      } else if (delta > 0) {
        _collapseOverscrollAccum = 0.0;
      }
    } else if (notification is OverscrollNotification) {
      if (notification.overscroll < 0) {
        _collapseOverscrollAccum += -notification.overscroll;
        if (_collapseOverscrollAccum >= 18.0) {
          _collapseOverscrollAccum = 0.0;
          onCollapse();
        }
      } else {
        _collapseOverscrollAccum = 0.0;
      }
    } else if (notification is ScrollEndNotification) {
      _collapseOverscrollAccum = 0.0;
    }
    return false;
  }

  void _selectVariant(ProductVariantOption variant) {
    if (variant.itemId == _activeItem.id &&
        variant.label == _activeItem.variantLabel) {
      return;
    }
    HapticFeedback.selectionClick();
    setState(() {
      _activeItem = _activeItem.applyVariant(variant);
    });
  }

  Future<void> _addToCart() async {
    if (_cartUpdating || _activeItem.isOutOfStock) return;
    final state = AppStateScope.of(context);
    final currentQty = state.qtyInCart(
      _activeItem.id,
      size: _selectedSize,
      color: _selectedColor,
    );
    final maxCap = _activeItem.maxOrderQty;
    if (maxCap != null && currentQty >= maxCap) {
      _showMaxStockToast(maxCap);
      return;
    }

    setState(() => _cartUpdating = true);
    final added = await addItemWithStoreGuard(
      context: context,
      appState: state,
      item: _activeItem,
      store: widget.store,
      qty: 1,
      selectedSize: _selectedSize,
      selectedColor: _selectedColor,
    );
    if (!mounted) return;
    if (!added) {
      setState(() => _cartUpdating = false);
      return;
    }

    FlyToCartAnimator.launch(
      context,
      sourceKey: _addSourceKey,
      accentColor: TazaColors.emeraldCart,
    );
    HapticFeedback.mediumImpact();
    UserToast.success(
      'Added ${_activeItem.name} to your cart',
      title: widget.store.name,
    );
    _cartUpdatingTimer?.cancel();
    _cartUpdatingTimer = Timer(const Duration(milliseconds: 110), () {
      if (mounted) {
        setState(() => _cartUpdating = false);
      }
    });
  }

  void _incrementCart() {
    if (_cartUpdating || _activeItem.isOutOfStock) return;
    final state = AppStateScope.of(context);
    final currentQty = state.qtyInCart(
      _activeItem.id,
      size: _selectedSize,
      color: _selectedColor,
    );
    final maxCap = _activeItem.maxOrderQty;
    if (maxCap != null && currentQty >= maxCap) {
      _showMaxStockToast(maxCap);
      return;
    }
    FlyToCartAnimator.launch(
      context,
      sourceKey: _addSourceKey,
      accentColor: TazaColors.emeraldCart,
    );
    HapticFeedback.lightImpact();
    state.addToCart(
      _activeItem,
      widget.store,
      selectedSize: _selectedSize,
      selectedColor: _selectedColor,
    );
  }

  void _decrementCart() {
    if (_cartUpdating) return;
    final state = AppStateScope.of(context);
    HapticFeedback.lightImpact();
    state.decrementItem(
      _activeItem.id,
      size: _selectedSize,
      color: _selectedColor,
    );
  }

  void _showMaxStockToast(int maxCap) {
    HapticFeedback.selectionClick();
    UserToast.warning(
      'Only $maxCap available in stock',
      title: _activeItem.name,
    );
  }

  Future<void> _shareProduct() async {
    final text =
        '${_activeItem.name} (${formatPaise(_activeItem.sellingPricePaise)}) at ${widget.store.name} on SelfX Shop';
    await Clipboard.setData(ClipboardData(text: text));
    UserToast.info('Product details copied to clipboard');
  }

  @override
  Widget build(BuildContext context) {
    final state = AppStateScope.of(context);
    final taza = context.taza;
    final cardBg = SelfXViewerColors.cardSurface(taza);
    final stageBg = SelfXViewerColors.stageSurface(taza);
    final screenH = MediaQuery.of(context).size.height;
    final galleryHeight = (screenH * 0.34).clamp(260.0, 290.0);

    final images = _activeItem.allImages;
    final showMrp = state.showMrpStrike;
    final showDiscount = state.showDiscountBadge;
    final savePaise = (_activeItem.mrpPaise != null &&
            _activeItem.mrpPaise! > _activeItem.sellingPricePaise)
        ? _activeItem.mrpPaise! - _activeItem.sellingPricePaise
        : 0;
    final desc = _activeItem.trimmedDescription;
    final isFav = state.isFavourite(widget.store.slug, _activeItem.id);
    final cartQty = state.qtyInCart(
      _activeItem.id,
      size: _selectedSize,
      color: _selectedColor,
    );
    final etaText = formatEtaOrNull(
      widget.store.etaMinutes,
      fallbackLabel: widget.store.deliveryPromiseLabel,
    );
    final effectiveItemRating = (_liveAvgRating != null && _liveAvgRating! > 0)
        ? _liveAvgRating
        : _activeItem.rating;
    final effectiveReviewCount = _liveReviewCount ?? _activeItem.reviewCount;
    final double? ratingValue =
        (effectiveItemRating != null && effectiveItemRating > 0)
            ? effectiveItemRating
            : (widget.store.rating != null && widget.store.rating! > 0
                ? widget.store.rating
                : null);
    final ratingLabel = ratingValue == null
        ? null
        : (effectiveItemRating != null &&
                effectiveItemRating > 0 &&
                effectiveReviewCount != null &&
                effectiveReviewCount > 0
            ? '${ratingValue.toStringAsFixed(1)} ($effectiveReviewCount)'
            : ratingValue.toStringAsFixed(1));
    final storeDetail =
        state.activeStoreDetail?.store.slug == widget.store.slug
            ? state.activeStoreDetail
            : null;
    final storeTaxEnabled = storeDetail?.taxEnabled ?? true;
    final storeTaxScope = storeDetail?.taxScope ?? 'per_product';
    final specs = buildProductSpecifications(
      _activeItem,
      returnPolicy: widget.returnPolicy,
      taxEnabled: storeTaxEnabled,
      taxScope: storeTaxScope,
    );
    final hasLongNutrition = _activeItem.nutritionalInfo != null &&
        _activeItem.nutritionalInfo!.trim().length > 36;
    final hasSpecsCard = specs.isNotEmpty ||
        hasLongNutrition ||
        _activeItem.comboComponents.isNotEmpty ||
        (_activeItem.fashionEnabled &&
            (_activeItem.sizes.isNotEmpty || _activeItem.colors.isNotEmpty));
    final categoryLabel =
        (_activeItem.category != null && _activeItem.category!.trim().isNotEmpty)
            ? _activeItem.category!.trim()
            : null;
    final maxCap = _activeItem.maxOrderQty;

    return Scaffold(
      backgroundColor: taza.canvas,
      appBar: PreferredSize(
        preferredSize: const Size.fromHeight(kToolbarHeight),
        child: GestureDetector(
          behavior: HitTestBehavior.translucent,
          onVerticalDragUpdate: widget.onCollapseToSwitcher == null
              ? null
              : (details) {
                  _appBarDragAccum += details.primaryDelta ?? 0.0;
                  if (_appBarDragAccum > 36.0) {
                    _appBarDragAccum = 0.0;
                    widget.onCollapseToSwitcher!();
                  }
                },
          onVerticalDragEnd: widget.onCollapseToSwitcher == null
              ? null
              : (details) {
                  if (_appBarDragAccum > 36.0 ||
                      (details.primaryVelocity ?? 0.0) > 360.0) {
                    widget.onCollapseToSwitcher!();
                  }
                  _appBarDragAccum = 0.0;
                },
          child: AppBar(
            backgroundColor: cardBg,
            elevation: 0,
            scrolledUnderElevation: 0,
            leading: IconButton(
              icon: Icon(Icons.arrow_back_rounded, color: taza.ink),
              onPressed: () => Navigator.of(context).pop(),
            ),
            actions: [
              TazaHeartBurstButton(
                key: const Key('product_detail_wishlist_btn'),
                isFavourite: isFav,
                size: 38,
                iconSize: 19,
                backgroundColor: stageBg,
                borderColor: taza.border.withValues(alpha: 0.9),
                onTap: () async {
                  final added = await state.toggleFavourite(
                    widget.store.slug,
                    _activeItem,
                  );
                  UserToast.info(
                    added ? 'Saved to wishlist' : 'Removed from wishlist',
                  );
                },
              ),
              const SizedBox(width: 8),
              ProductViewerIconBtn(
                key: const Key('product_detail_share_btn'),
                icon: Icons.ios_share_rounded,
                iconColor: taza.ink,
                semanticLabel: 'Share product',
                onTap: _shareProduct,
              ),
              const SizedBox(width: 14),
            ],
          ),
        ),
      ),
      body: Stack(
        children: [
          Listener(
            onPointerSignal: (event) {
              final onCollapse = widget.onCollapseToSwitcher;
              if (onCollapse == null || event is! PointerScrollEvent) return;
              final atTop = !_scrollCtrl.hasClients || _scrollCtrl.offset <= 2.0;
              if (atTop && event.scrollDelta.dy < -10.0) {
                onCollapse();
              }
            },
            child: NotificationListener<ScrollNotification>(
              onNotification: _handleBodyScrollNotification,
              child: ScrollConfiguration(
                behavior: ScrollConfiguration.of(context).copyWith(
                  dragDevices: const {
                    PointerDeviceKind.touch,
                    PointerDeviceKind.mouse,
                    PointerDeviceKind.trackpad,
                    PointerDeviceKind.stylus,
                  },
                ),
                child: CustomScrollView(
                  controller: _scrollCtrl,
                  physics: const AlwaysScrollableScrollPhysics(
                    parent: BouncingScrollPhysics(),
                  ),
                  slivers: [
          // 1. Large Uncropped Multi-Image Gallery (`BoxFit.contain`, `#F7F6F3` stage)
          SliverToBoxAdapter(
            child: Container(
              color: cardBg,
              padding: const EdgeInsets.fromLTRB(16, 6, 16, 16),
              child: ProductImageGallery(
                key: ValueKey('pdp_gallery_${widget.item.id}'),
                pageViewKey: const Key('pdp_gallery_pageview'),
                images: images,
                height: galleryHeight,
                fallbackCategory: _activeItem.category ?? widget.store.category,
                heroTag: widget.heroTag ?? 'product_hero_${widget.item.id}',
              ),
            ),
          ),

          SliverToBoxAdapter(child: Divider(height: 1, color: taza.border)),

          // 2. Main Product Info + Variant Cards + Price + Description
          SliverToBoxAdapter(
            child: Container(
              color: cardBg,
              padding: const EdgeInsets.fromLTRB(16, 16, 16, 20),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  // Delivery Promise + Store pill + Optional Real Rating + Category pill
                  Wrap(
                    spacing: 8,
                    runSpacing: 6,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 10,
                          vertical: 5,
                        ),
                        decoration: BoxDecoration(
                          color: taza.peachSoft,
                          borderRadius: BorderRadius.circular(8),
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Icon(
                              etaText != null
                                  ? Icons.bolt_rounded
                                  : Icons.storefront_outlined,
                              size: 13,
                              color: taza.isDark ? taza.brand : taza.cocoa,
                            ),
                            const SizedBox(width: 4),
                            Flexible(
                              child: Text(
                                etaText != null
                                    ? '${etaText.toUpperCase()} · ${widget.store.name.toUpperCase()}'
                                    : widget.store.name.toUpperCase(),
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TazaType.badge(
                                  size: 10.5,
                                  color: taza.isDark ? taza.brand : taza.cocoa,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                      if (ratingLabel != null)
                        TazaMintBadge(
                          icon: Icons.star_rounded,
                          label: ratingLabel,
                          fontSize: 11,
                          padding: const EdgeInsets.symmetric(
                            horizontal: 9,
                            vertical: 5,
                          ),
                        ),
                      if (categoryLabel != null)
                        Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 8,
                            vertical: 4,
                          ),
                          decoration: BoxDecoration(
                            color: stageBg,
                            borderRadius: BorderRadius.circular(8),
                            border: Border.all(
                              color: taza.border.withValues(alpha: 0.8),
                            ),
                          ),
                          child: Text(
                            categoryLabel,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              fontFamily: AppTheme.fontFamily,
                              fontSize: 10.5,
                              fontWeight: FontWeight.w600,
                              color: taza.inkMuted,
                            ),
                          ),
                        ),
                    ],
                  ),

                  const SizedBox(height: 12),

                  // Uppercase Brand (strictly when backend returns one)
                  if (_activeItem.brand != null &&
                      _activeItem.brand!.trim().isNotEmpty) ...[
                    Text(
                      _activeItem.brand!.trim().toUpperCase(),
                      style: TextStyle(
                        fontFamily: AppTheme.fontFamily,
                        fontSize: 11.5,
                        fontWeight: FontWeight.w800,
                        letterSpacing: 0.6,
                        color: taza.isDark ? taza.brand : taza.cocoa,
                      ),
                    ),
                    const SizedBox(height: 4),
                  ],

                  // Product Title
                  Text(
                    _activeItem.name,
                    style: TazaType.sectionTitle(size: 22, color: taza.ink)
                        .copyWith(height: 1.18),
                  ),

                  // Description — STRICTLY HIDDEN if empty/whitespace!
                  if (desc != null) ...[
                    const SizedBox(height: 10),
                    ProductDescriptionBlock(
                      description: desc,
                      sectionKey: const Key('product_description_section'),
                    ),
                  ],

                  // Select Pack Size Variant Cards
                  if (_activeItem.variants.isNotEmpty) ...[
                    const SizedBox(height: 18),
                    ProductVariantSelector(
                      item: _activeItem,
                      showMrpStrike: showMrp,
                      onSelectVariant: _selectVariant,
                      chipKeyPrefix: 'variant_chip_',
                    ),
                  ],

                  const SizedBox(height: 16),

                  // Synchronized Price Row + Mint Save ₹X Pill
                  AnimatedSwitcher(
                    duration: const Duration(milliseconds: 180),
                    layoutBuilder: (currentChild, previousChildren) => Stack(
                      alignment: Alignment.centerLeft,
                      children: [
                        ...previousChildren,
                        ?currentChild,
                      ],
                    ),
                    child: Wrap(
                      key: ValueKey(
                        'pdp_price_${_activeItem.id}_${_activeItem.sellingPricePaise}_${_activeItem.mrpPaise}',
                      ),
                      spacing: 8,
                      runSpacing: 6,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        Text(
                          formatPaise(_activeItem.sellingPricePaise),
                          key: const Key('product_detail_price'),
                          style: TazaType.price(size: 24, color: taza.ink),
                        ),
                        if (showMrp &&
                            _activeItem.mrpPaise != null &&
                            _activeItem.mrpPaise! >
                                _activeItem.sellingPricePaise)
                          Text(
                            formatPaise(_activeItem.mrpPaise!),
                            key: const Key('pdp_hero_mrp'),
                            style:
                                TazaType.mrp(size: 15, color: taza.inkMuted),
                          ),
                        if (savePaise > 0)
                          TazaMintBadge(
                            label: 'Save ${formatPaise(savePaise)}',
                            fontSize: 11.5,
                            padding: const EdgeInsets.symmetric(
                              horizontal: 8,
                              vertical: 4,
                            ),
                          ),
                      ],
                    ),
                  ),
                  if (storeTaxEnabled) ...[
                    const SizedBox(height: 4),
                    Text(
                      storeTaxScope == 'global'
                          ? 'Store-wide tax applies at checkout'
                          : 'Inclusive of all taxes',
                      style: TextStyle(fontSize: 11.5, color: taza.inkMuted),
                    ),
                  ],
                ],
              ),
            ),
          ),

          // 3. Complete Product Highlights, Combo Contents & Fashion Specs
          if (hasSpecsCard) ...[
            const SliverToBoxAdapter(child: SizedBox(height: 10)),
            SliverToBoxAdapter(
              child: Container(
                color: cardBg,
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (specs.isNotEmpty || hasLongNutrition)
                      ProductSpecsSection(
                        item: _activeItem,
                        returnPolicy: widget.returnPolicy,
                        taxEnabled: storeTaxEnabled,
                        taxScope: storeTaxScope,
                      ),
                    if (_activeItem.comboComponents.isNotEmpty) ...[
                      if (specs.isNotEmpty || hasLongNutrition)
                        const SizedBox(height: 18),
                      ProductComboSection(
                        components: _activeItem.comboComponents,
                      ),
                    ],
                    if (_activeItem.fashionEnabled &&
                        (_activeItem.sizes.isNotEmpty ||
                            _activeItem.colors.isNotEmpty)) ...[
                      if (specs.isNotEmpty ||
                          hasLongNutrition ||
                          _activeItem.comboComponents.isNotEmpty)
                        const SizedBox(height: 18),
                      ProductFashionSection(
                        item: _activeItem,
                        selectedSize: _selectedSize,
                        selectedColor: _selectedColor,
                        onSelectSize: (s) => setState(() => _selectedSize = s),
                        onSelectColor: (c) =>
                            setState(() => _selectedColor = c),
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ],

          // 3b. Live Verified Product Reviews & Ratings
          const SliverToBoxAdapter(child: SizedBox(height: 10)),
          SliverToBoxAdapter(
            child: Container(
              color: cardBg,
              padding: const EdgeInsets.all(16),
              child: ProductReviewsSection(
                store: widget.store,
                item: _activeItem,
                onSummaryUpdated: (avg, cnt) {
                  if (mounted &&
                      (_liveAvgRating != avg || _liveReviewCount != cnt)) {
                    setState(() {
                      _liveAvgRating = avg;
                      _liveReviewCount = cnt;
                    });
                  }
                },
              ),
            ),
          ),

          // 4. Pairs well with responsive Cross-Sell Strip
          if (widget.relatedItems.isNotEmpty)
            SliverToBoxAdapter(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 20, 16, 28),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    SectionHeader(
                      title: 'Pairs well with',
                      actionLabel: 'See all',
                      onAction: () => Navigator.of(context).pop(),
                    ),
                    const SizedBox(height: 12),
                    LayoutBuilder(
                      builder: (ctx, c) {
                        final cols = c.maxWidth >= 720
                            ? 5
                            : (c.maxWidth >= 520 ? 4 : 3);
                        final cellW = ((c.maxWidth - (cols - 1) * 8) / cols)
                            .clamp(90.0, 220.0);
                        final tileExtent =
                            TazaProductCard.gridExtent(cellW, showEta: false);
                        final count = widget.relatedItems.length < cols
                            ? widget.relatedItems.length
                            : cols;
                        return GridView.builder(
                          shrinkWrap: true,
                          physics: const NeverScrollableScrollPhysics(),
                          gridDelegate:
                              SliverGridDelegateWithFixedCrossAxisCount(
                            crossAxisCount: cols,
                            crossAxisSpacing: 8,
                            mainAxisSpacing: 8,
                            mainAxisExtent: tileExtent,
                          ),
                          itemCount: count,
                          itemBuilder: (_, i) {
                            final rel = widget.relatedItems[i];
                            return TazaProductCard(
                              item: rel,
                              store: widget.store,
                              showEta: false,
                              heroTagPrefix: 'pdp_related_',
                              onTap: () => showInstamartProductPopup(
                                context,
                                item: rel,
                                siblingItems: widget.relatedItems,
                                store: widget.store,
                                returnPolicy: widget.returnPolicy,
                                accentColor: widget.accentColor,
                              ),
                              onAdd: (k) async {
                                if (rel.variants.length > 1) {
                                  await showTazaVariantPickerSheet(
                                    context,
                                    item: rel,
                                    store: widget.store,
                                  );
                                  return;
                                }
                                final ok = await addItemWithStoreGuard(
                                  context: context,
                                  appState: state,
                                  item: rel,
                                  store: widget.store,
                                );
                                if (ok && context.mounted) {
                                  FlyToCartAnimator.launch(
                                    context,
                                    sourceKey: k,
                                    accentColor: TazaColors.emeraldCart,
                                  );
                                }
                              },
                            );
                          },
                        );
                      },
                    ),
                  ],
                ),
              ),
            ),
            const SliverToBoxAdapter(child: SizedBox(height: 72)),
        ],
            ),
          ),
        ),
      ),
          if (state.cartItemCount > 0)
            const Positioned(
              left: 16,
              right: 16,
              bottom: 10,
              child: Center(
                child: TazaFloatingCartBar(
                  pillKey: Key('pdp_floating_cart_pill'),
                  compact: true,
                  showSubtotal: false,
                ),
              ),
            ),
        ],
      ),

      // 5. Permanently Fixed SafeArea-Aware Rounded-12px Bottom Purchase Bar
      bottomNavigationBar: ProductFixedPurchaseBar(
        barKey: const Key('product_detail_fixed_bar'),
        addSourceKey: _addSourceKey,
        item: _activeItem,
        cartQty: cartQty,
        showMrpStrike: showMrp,
        showDiscountBadge: showDiscount,
        isUpdating: _cartUpdating,
        useSafeAreaBottom: true,
        onAdd: _addToCart,
        onIncrement: _incrementCart,
        onDecrement: _decrementCart,
        onMaxStockHit: () {
          if (maxCap != null) _showMaxStockToast(maxCap);
        },
        priceKey: const Key('pdp_sticky_price'),
        mrpKey: const Key('pdp_sticky_mrp'),
        addButtonKey: const Key('product_detail_add_btn'),
        stepperKey: const Key('product_detail_stepper'),
        incrementKey: const Key('product_detail_inc_btn'),
        decrementKey: const Key('product_detail_dec_btn'),
        qtyTextKey: const Key('product_detail_qty_text'),
        oosButtonKey: const Key('product_detail_oos_btn'),
        discountBadgeKey: const Key('pdp_sticky_discount_badge'),
        unitTextKey: const Key('pdp_sticky_unit_text'),
      ),
    );
  }
}
