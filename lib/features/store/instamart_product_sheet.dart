import 'dart:async';
import 'dart:ui' show PointerDeviceKind, lerpDouble;
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/theme.dart';
import '../../core/user_toast.dart';
import '../../state/app_state.dart';
import '../../widgets/common_widgets.dart';
import '../../widgets/taza_category_icon.dart';
import 'product_detail_screen.dart';
import 'product_reviews_and_subscription_widgets.dart';
import 'product_viewer_widgets.dart';

/// Launches the flagship 60-FPS Instamart-style SelfX Product Viewer with:
/// - GPU-cheap dark translucent scrim (`Colors.black.withValues(alpha: 0.62)`)
/// - Clean elevated rounded-24px product detail card with uncropped `BoxFit.contain`
///   multi-image gallery (pinch-to-zoom on tap), complete scrollable specs,
///   synchronized variant selector, and permanently fixed bottom purchase bar
/// - Persistent circular sibling product carousel underneath with zero-reload
///   animated product-to-product switching and smooth expand-to-fullscreen mode
Future<void> showInstamartProductPopup(
  BuildContext context, {
  required ProductItem item,
  required MarketplaceStore store,
  List<ProductItem> siblingItems = const [],
  ReturnPolicy returnPolicy = const ReturnPolicy(),
  Color accentColor = TazaColors.brandBurntOrange,
}) {
  return Navigator.of(context).push<void>(
    PageRouteBuilder<void>(
      opaque: false,
      barrierDismissible: true,
      barrierColor: Colors.transparent,
      transitionDuration: const Duration(milliseconds: 260),
      reverseTransitionDuration: const Duration(milliseconds: 200),
      pageBuilder: (ctx, animation, secondaryAnimation) {
        return _InstamartProductPopupPage(
          initialItem: item,
          siblingItems: siblingItems,
          store: store,
          returnPolicy: returnPolicy,
          accentColor: accentColor,
          routeAnimation: animation,
        );
      },
    ),
  );
}

class _InstamartProductPopupPage extends StatefulWidget {
  const _InstamartProductPopupPage({
    required this.initialItem,
    required this.siblingItems,
    required this.store,
    required this.returnPolicy,
    required this.accentColor,
    required this.routeAnimation,
  });

  final ProductItem initialItem;
  final List<ProductItem> siblingItems;
  final MarketplaceStore store;
  final ReturnPolicy returnPolicy;
  final Color accentColor;
  final Animation<double> routeAnimation;

  @override
  State<_InstamartProductPopupPage> createState() =>
      _InstamartProductPopupPageState();
}

class _InstamartProductPopupPageState extends State<_InstamartProductPopupPage>
    with SingleTickerProviderStateMixin {
  static const double _kCarouselAreaHeight = 114.0;
  static const double _kWheelViewportFraction = 0.21;
  static const double _kWheelCircleSize = 66.0;

  late final List<ProductItem> _items;
  final Map<int, ProductItem> _selectedProductByIndex = {};
  late int _activeIndex;
  late ProductItem _activeProduct;
  String? _selectedSize;
  String? _selectedColor;
  int _switchDirection = 1;

  late final AnimationController _expandCtrl;
  late final Animation<double> _expandAnim;
  late final PageController _wheelCtrl;

  bool _expanded = false;
  bool _cartUpdating = false;
  Timer? _cartUpdatingTimer;
  Timer? _expandCooldownTimer;
  int? _programmaticTargetPage;
  bool _expandCooldown = false;
  double _overscrollAccum = 0.0;
  double _verticalDragAccum = 0.0;
  double _horizontalDragAccum = 0.0;
  double _dismissOffsetY = 0.0;

  @override
  void initState() {
    super.initState();

    // Build deduplicated sibling list preserving natural shelf order
    final list = <ProductItem>[];
    final seen = <String>{};
    var foundInitial = false;
    for (final s in widget.siblingItems) {
      if (seen.add(s.id)) {
        list.add(s);
        if (s.id == widget.initialItem.id) foundInitial = true;
      }
    }
    if (!foundInitial) {
      list.insert(0, widget.initialItem);
    }
    _items = list;
    _activeIndex = _items
        .indexWhere((e) => e.id == widget.initialItem.id)
        .clamp(0, _items.length - 1);
    _activeProduct = _items[_activeIndex];
    _selectedProductByIndex[_activeIndex] = _activeProduct;
    _syncFashionSelections();

    _expandCtrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 300),
    );
    _expandAnim = CurvedAnimation(
      parent: _expandCtrl,
      curve: Curves.easeOutCubic,
      reverseCurve: Curves.easeInCubic,
    );
    _wheelCtrl = PageController(
      initialPage: _activeIndex,
      viewportFraction: _kWheelViewportFraction,
    );
  }

  void _syncFashionSelections() {
    _selectedSize =
        _activeProduct.sizes.isNotEmpty ? _activeProduct.sizes.first : null;
    _selectedColor =
        _activeProduct.colors.isNotEmpty ? _activeProduct.colors.first : null;
  }

  @override
  void dispose() {
    _cartUpdatingTimer?.cancel();
    _expandCooldownTimer?.cancel();
    _expandCtrl.dispose();
    _wheelCtrl.dispose();
    super.dispose();
  }

  void _applyActiveIndex(int index) {
    if (index < 0 || index >= _items.length || index == _activeIndex) return;
    HapticFeedback.selectionClick();
    _cartUpdatingTimer?.cancel();
    setState(() {
      _switchDirection = index > _activeIndex ? 1 : -1;
      _activeIndex = index;
      _activeProduct = _selectedProductByIndex[index] ?? _items[index];
      _selectedProductByIndex[index] = _activeProduct;
      _syncFashionSelections();
      _cartUpdating = false;
      _overscrollAccum = 0.0;
    });
  }

  void _selectSiblingIndex(int index) {
    if (index < 0 || index >= _items.length || index == _activeIndex) return;
    _applyActiveIndex(index);
    if (_wheelCtrl.hasClients) {
      _programmaticTargetPage = index;
      _wheelCtrl
          .animateToPage(
            index,
            duration: const Duration(milliseconds: 260),
            curve: Curves.easeOutCubic,
          )
          .whenComplete(() {
        if (_programmaticTargetPage == index) {
          _programmaticTargetPage = null;
        }
      });
    }
  }

  void _onWheelPageChanged(int page) {
    if (page < 0 || page >= _items.length) return;
    if (_programmaticTargetPage != null) {
      if (page == _programmaticTargetPage) {
        _programmaticTargetPage = null;
      }
      return;
    }
    _applyActiveIndex(page);
  }

  void _selectVariant(ProductVariantOption variant) {
    if (variant.itemId == _activeProduct.id &&
        variant.label == _activeProduct.variantLabel) {
      return;
    }
    HapticFeedback.selectionClick();
    setState(() {
      _activeProduct = _activeProduct.applyVariant(variant);
      _selectedProductByIndex[_activeIndex] = _activeProduct;
    });
  }

  void _expandToFullPage() {
    if (_expanded) return;
    HapticFeedback.lightImpact();
    _expandCooldown = true;
    _expandCooldownTimer?.cancel();
    _expandCooldownTimer = Timer(const Duration(milliseconds: 350), () {
      _expandCooldown = false;
    });
    setState(() {
      _expanded = true;
      _dismissOffsetY = 0.0;
      _overscrollAccum = 0.0;
      _verticalDragAccum = 0.0;
    });
    _expandCtrl.forward();
  }

  void _collapseToPeek() {
    if (!_expanded || _expandCooldown) return;
    HapticFeedback.lightImpact();
    setState(() {
      _expanded = false;
      _dismissOffsetY = 0.0;
      _overscrollAccum = 0.0;
      _verticalDragAccum = 0.0;
    });
    _expandCtrl.reverse();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || !_wheelCtrl.hasClients) return;
      _programmaticTargetPage = _activeIndex;
      _wheelCtrl.jumpToPage(_activeIndex);
      _programmaticTargetPage = null;
    });
  }

  void _dismiss() {
    if (!mounted) return;
    Navigator.of(context).maybePop();
  }

  bool _handleScrollNotification(ScrollNotification notification) {
    if (_expanded) return false;
    // Strictly isolate vertical scrolls from horizontal gallery/variant scrollers.
    if (notification.metrics.axis != Axis.vertical) return false;

    if (notification is ScrollUpdateNotification) {
      final delta = notification.scrollDelta ?? 0.0;
      final pixels = notification.metrics.pixels;
      final maxExtent = notification.metrics.maxScrollExtent;

      if (delta > 0) {
        // Expand cleanly when user drags/scrolls down into product details, OR bounces past bottom
        if ((notification.dragDetails != null && pixels >= 16.0) ||
            pixels > maxExtent + 6.0) {
          _expandToFullPage();
          return false;
        }
        if (notification.dragDetails != null) {
          _overscrollAccum += delta;
          if (_overscrollAccum >= 18.0) {
            _expandToFullPage();
            return false;
          }
        }
      } else if (delta < 0) {
        _overscrollAccum = 0.0;
        if (pixels < -72.0 && notification.dragDetails != null) {
          _dismiss();
        }
      }
    } else if (notification is OverscrollNotification) {
      if (notification.overscroll > 0) {
        _overscrollAccum += notification.overscroll;
        if (_overscrollAccum >= 14.0) {
          _expandToFullPage();
        }
      } else if (notification.overscroll < -68.0 &&
          notification.dragDetails != null) {
        _dismiss();
      } else {
        _overscrollAccum = 0.0;
      }
    } else if (notification is ScrollEndNotification) {
      _overscrollAccum = 0.0;
    }
    return false;
  }

  void _onCardVerticalDragUpdate(DragUpdateDetails details) {
    if (_expanded) return;
    final dy = details.primaryDelta ?? 0.0;
    _verticalDragAccum += dy;
    if (_verticalDragAccum > 0) {
      setState(() {
        _dismissOffsetY = (_verticalDragAccum * 0.55).clamp(0.0, 140.0);
      });
    } else if (_verticalDragAccum < -52.0) {
      _expandToFullPage();
    }
  }

  void _onCardVerticalDragEnd(DragEndDetails details) {
    if (_expanded) return;
    final velocity = details.primaryVelocity ?? 0.0;
    if (_verticalDragAccum < -52.0 || velocity < -450.0) {
      _expandToFullPage();
    } else if (_verticalDragAccum > 90.0 || velocity > 550.0) {
      _dismiss();
    } else if (_dismissOffsetY != 0.0) {
      setState(() => _dismissOffsetY = 0.0);
    }
    _verticalDragAccum = 0.0;
  }

  void _onHorizontalSiblingDragUpdate(DragUpdateDetails details) {
    if (_items.length <= 1) return;
    _horizontalDragAccum += details.primaryDelta ?? 0.0;
  }

  void _onHorizontalSiblingSwipe(DragEndDetails details) {
    if (_items.length <= 1) return;
    final vx = details.primaryVelocity ?? 0.0;
    final dx = _horizontalDragAccum;
    _horizontalDragAccum = 0.0;
    if (vx < -240 || dx < -56.0) {
      _selectSiblingIndex(_activeIndex + 1);
    } else if (vx > 240 || dx > 56.0) {
      _selectSiblingIndex(_activeIndex - 1);
    }
  }

  Future<void> _addActiveToCart() async {
    if (_cartUpdating || _activeProduct.isOutOfStock) return;
    final state = AppStateScope.of(context);
    final currentQty = state.qtyInCart(
      _activeProduct.id,
      size: _selectedSize,
      color: _selectedColor,
    );
    final maxCap = _activeProduct.maxOrderQty;
    if (maxCap != null && currentQty >= maxCap) {
      _showMaxStockToast(maxCap);
      return;
    }

    setState(() => _cartUpdating = true);
    final added = await addItemWithStoreGuard(
      context: context,
      appState: state,
      item: _activeProduct,
      store: widget.store,
      selectedSize: _selectedSize,
      selectedColor: _selectedColor,
    );
    if (!mounted) return;
    if (!added) {
      setState(() => _cartUpdating = false);
      return;
    }

    HapticFeedback.mediumImpact();
    UserToast.success(
      'Added ${_activeProduct.name} to your cart',
      title: widget.store.name,
    );
    _cartUpdatingTimer?.cancel();
    _cartUpdatingTimer = Timer(const Duration(milliseconds: 110), () {
      if (mounted) {
        setState(() => _cartUpdating = false);
      }
    });
  }

  void _incrementActiveInCart() {
    if (_cartUpdating || _activeProduct.isOutOfStock) return;
    final state = AppStateScope.of(context);
    final currentQty = state.qtyInCart(
      _activeProduct.id,
      size: _selectedSize,
      color: _selectedColor,
    );
    final maxCap = _activeProduct.maxOrderQty;
    if (maxCap != null && currentQty >= maxCap) {
      _showMaxStockToast(maxCap);
      return;
    }
    HapticFeedback.lightImpact();
    state.addToCart(
      _activeProduct,
      widget.store,
      selectedSize: _selectedSize,
      selectedColor: _selectedColor,
    );
  }

  void _decrementActiveInCart() {
    if (_cartUpdating) return;
    final state = AppStateScope.of(context);
    HapticFeedback.lightImpact();
    state.decrementItem(
      _activeProduct.id,
      size: _selectedSize,
      color: _selectedColor,
    );
  }

  void _showMaxStockToast(int maxCap) {
    HapticFeedback.selectionClick();
    UserToast.warning(
      'Only $maxCap available in stock',
      title: _activeProduct.name,
    );
  }

  Future<void> _shareActiveProduct() async {
    final text =
        '${_activeProduct.name} (${formatPaise(_activeProduct.sellingPricePaise)}) at ${widget.store.name} on SelfX Shop';
    await Clipboard.setData(ClipboardData(text: text));
    UserToast.info('Product details copied to clipboard');
  }

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final cardBg = SelfXViewerColors.cardSurface(taza);
    final media = MediaQuery.of(context);
    final screenW = media.size.width;
    final screenH = media.size.height;
    final topInset = media.padding.top;
    final bottomInset = media.padding.bottom;

    final routeCurved =
        widget.routeAnimation.drive(CurveTween(curve: Curves.easeOutCubic));

    final relatedItems = _items
        .where((e) => e.id != _items[_activeIndex].id)
        .take(6)
        .toList();

    return AnimatedBuilder(
      animation: Listenable.merge([routeCurved, _expandAnim]),
      builder: (context, _) {
        final enter = routeCurved.value;
        final t = _expandAnim.value;

        // Floating card geometry -> Expanded full-screen geometry
        final baseHInset = screenW > 520 ? (screenW - 460.0) / 2.0 : 12.0;
        final hMargin = lerpDouble(baseHInset, 0.0, t)!;
        final topMargin = lerpDouble(topInset + 10.0, 0.0, t)!;
        final stage1BottomMargin = bottomInset + _kCarouselAreaHeight + 10.0;
        final bottomMargin = lerpDouble(stage1BottomMargin, 0.0, t)!;
        final radius = lerpDouble(24.0, 0.0, t)!;
        final cardHeight =
            (screenH - topMargin - bottomMargin).clamp(280.0, screenH);

        // GPU-cheap dark translucent scrim (zero blur layer overhead)
        final scrimAlpha = (0.70 * enter).clamp(0.0, 0.70);
        final peekScale = lerpDouble(0.95, 1.0, enter)!;
        final peekOpacity = (1.0 - t * 1.35).clamp(0.0, 1.0);
        final fullOpacity = ((t - 0.18) / 0.82).clamp(0.0, 1.0);
        final carouselOpacity = (enter * (1.0 - t * 2.2)).clamp(0.0, 1.0);
        final carouselOffsetY = lerpDouble(24.0, 0.0, enter)! + t * 92.0;

        return Material(
          color: Colors.transparent,
          child: Stack(
            children: [
              // 1. Crisp 60-FPS dark translucent scrim (tap outside to dismiss)
              Positioned.fill(
                child: GestureDetector(
                  key: const Key('instamart_backdrop_scrim'),
                  behavior: HitTestBehavior.opaque,
                  onTap: t < 0.35 ? _dismiss : null,
                  child: ColoredBox(
                    color: Colors.black.withValues(alpha: scrimAlpha),
                  ),
                ),
              ),

              // 2. Main Product Detail Card Container (Floating 24px -> Fullscreen)
              Positioned(
                top: topMargin + (1.0 - t) * _dismissOffsetY,
                left: hMargin,
                right: hMargin,
                bottom: bottomMargin - (1.0 - t) * _dismissOffsetY,
                child: Transform.scale(
                  scale: lerpDouble(peekScale, 1.0, t)!,
                  child: Opacity(
                    opacity: enter.clamp(0.0, 1.0),
                    child: Container(
                      decoration: BoxDecoration(
                        color: cardBg,
                        borderRadius: BorderRadius.circular(radius),
                        border: t < 0.98
                            ? Border.all(
                                color: taza.border
                                    .withValues(alpha: 0.9 * (1.0 - t)),
                                width: 1.0,
                              )
                            : null,
                        boxShadow: t < 0.98
                            ? [
                                BoxShadow(
                                  color: Colors.black
                                      .withValues(alpha: 0.22 * (1.0 - t)),
                                  blurRadius: 24,
                                  offset: const Offset(0, 10),
                                ),
                              ]
                            : null,
                      ),
                      child: ClipRRect(
                        borderRadius: BorderRadius.circular(radius),
                        child: t >= 0.995
                            ? ProductDetailScreen(
                                key: ValueKey(
                                  'instamart_full_pdp_${_activeProduct.id}',
                                ),
                                item: _activeProduct,
                                store: widget.store,
                                relatedItems: relatedItems,
                                returnPolicy: widget.returnPolicy,
                                accentColor: widget.accentColor,
                                heroTag:
                                    'instamart_expanded_${_activeProduct.id}',
                                onCollapseToSwitcher: _collapseToPeek,
                              )
                            : Stack(
                                fit: StackFit.expand,
                                children: [
                                  if (peekOpacity > 0.01)
                                    Opacity(
                                      opacity: peekOpacity,
                                      child: IgnorePointer(
                                        ignoring: _expanded,
                                        child: _buildPeekCardContent(
                                          context,
                                          cardHeight: cardHeight,
                                        ),
                                      ),
                                    ),
                                  if (fullOpacity > 0.01)
                                    Opacity(
                                      opacity: fullOpacity,
                                      child: IgnorePointer(
                                        ignoring: !_expanded,
                                        child: ProductDetailScreen(
                                          item: _activeProduct,
                                          store: widget.store,
                                          relatedItems: relatedItems,
                                          returnPolicy: widget.returnPolicy,
                                          accentColor: widget.accentColor,
                                          heroTag:
                                              'instamart_expanded_${_activeProduct.id}',
                                          onCollapseToSwitcher: _collapseToPeek,
                                        ),
                                      ),
                                    ),
                                ],
                              ),
                      ),
                    ),
                  ),
                ),
              ),

              // 3. Curved Arc Circular Product Wheel underneath card (fixed center slot)
              if (carouselOpacity > 0.01)
                Positioned(
                  left: 0,
                  right: 0,
                  bottom: bottomInset + 4,
                  height: _kCarouselAreaHeight,
                  child: IgnorePointer(
                    ignoring: _expanded,
                    child: Transform.translate(
                      offset: Offset(0, carouselOffsetY),
                      child: Opacity(
                        opacity: carouselOpacity,
                        child: _buildCircularCarousel(context),
                      ),
                    ),
                  ),
                ),
            ],
          ),
        );
      },
    );
  }

  Widget _buildPeekCardContent(
    BuildContext context, {
    required double cardHeight,
  }) {
    final state = AppStateScope.of(context);
    final taza = context.taza;
    final cardBg = SelfXViewerColors.cardSurface(taza);
    final stageBg = SelfXViewerColors.stageSurface(taza);
    final item = _activeProduct;
    final images = item.allImages;
    final isFav = state.isFavourite(widget.store.slug, item.id);
    final showMrp = state.showMrpStrike;
    final showDiscount = state.showDiscountBadge;
    final cartQty = state.qtyInCart(
      item.id,
      size: _selectedSize,
      color: _selectedColor,
    );
    final etaText = formatEtaOrNull(
      widget.store.etaMinutes,
      fallbackLabel: widget.store.deliveryPromiseLabel,
    );
    final double? ratingValue = (item.rating != null && item.rating! > 0)
        ? item.rating
        : (widget.store.rating != null && widget.store.rating! > 0
            ? widget.store.rating
            : null);
    final ratingLabel = ratingValue == null
        ? null
        : (item.rating != null &&
                item.rating! > 0 &&
                item.reviewCount != null &&
                item.reviewCount! > 0
            ? '${ratingValue.toStringAsFixed(1)} (${item.reviewCount})'
            : ratingValue.toStringAsFixed(1));
    final desc = item.trimmedDescription;
    final galleryHeight = (cardHeight * 0.39).clamp(242.0, 284.0);
    final brandLabel = (item.brand != null && item.brand!.trim().isNotEmpty)
        ? item.brand!.trim()
        : null;
    final categoryLabel =
        (item.category != null && item.category!.trim().isNotEmpty)
            ? item.category!.trim()
            : null;
    final maxCap = item.maxOrderQty;
    final storeDetail =
        state.activeStoreDetail?.store.slug == widget.store.slug
            ? state.activeStoreDetail
            : null;
    final storeTaxEnabled = storeDetail?.taxEnabled ?? true;
    final storeTaxScope = storeDetail?.taxScope ?? 'per_product';
    final hasSpecs = buildProductSpecifications(
          item,
          returnPolicy: widget.returnPolicy,
          taxEnabled: storeTaxEnabled,
          taxScope: storeTaxScope,
        ).isNotEmpty ||
        (item.nutritionalInfo != null &&
            item.nutritionalInfo!.trim().length > 36);

    return Container(
      key: const Key('instamart_peek_card'),
      color: cardBg,
      child: Column(
        children: [
          // Top Bar: Close/Collapse | Drag Handle | Favourite & Share
          GestureDetector(
            key: const Key('instamart_peek_header_bar'),
            behavior: HitTestBehavior.translucent,
            onVerticalDragUpdate: _onCardVerticalDragUpdate,
            onVerticalDragEnd: _onCardVerticalDragEnd,
            onHorizontalDragUpdate:
                _items.length > 1 ? _onHorizontalSiblingDragUpdate : null,
            onHorizontalDragEnd:
                _items.length > 1 ? _onHorizontalSiblingSwipe : null,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(14, 10, 14, 6),
              child: Row(
                children: [
                  ProductViewerIconBtn(
                    key: const Key('instamart_peek_close_btn'),
                    icon: Icons.keyboard_arrow_down_rounded,
                    iconSize: 22,
                    iconColor: taza.ink,
                    semanticLabel: 'Close product viewer',
                    onTap: _dismiss,
                  ),
                  const Spacer(),
                  Container(
                    width: 36,
                    height: 4,
                    decoration: BoxDecoration(
                      color: taza.border,
                      borderRadius: BorderRadius.circular(99),
                    ),
                  ),
                  const Spacer(),
                  ProductViewerIconBtn(
                    key: const Key('instamart_peek_wishlist_btn'),
                    icon: isFav
                        ? Icons.favorite_rounded
                        : Icons.favorite_border_rounded,
                    iconColor: isFav ? taza.dealRed : taza.ink,
                    semanticLabel:
                        isFav ? 'Remove from wishlist' : 'Save to wishlist',
                    onTap: () async {
                      HapticFeedback.lightImpact();
                      final added = await state.toggleFavourite(
                        widget.store.slug,
                        item,
                      );
                      UserToast.info(
                        added ? 'Saved to wishlist' : 'Removed from wishlist',
                      );
                    },
                  ),
                  const SizedBox(width: 8),
                  ProductViewerIconBtn(
                    key: const Key('instamart_peek_share_btn'),
                    icon: Icons.ios_share_rounded,
                    iconColor: taza.ink,
                    semanticLabel: 'Share product',
                    onTap: _shareActiveProduct,
                  ),
                ],
              ),
            ),
          ),

          // Scrollable Complete Product Information inside viewer
          Expanded(
            child: Listener(
              onPointerSignal: (event) {
                if (!_expanded &&
                    event is PointerScrollEvent &&
                    event.scrollDelta.dy > 12.0) {
                  _expandToFullPage();
                }
              },
              child: NotificationListener<ScrollNotification>(
                onNotification: _handleScrollNotification,
                child: ScrollConfiguration(
                  behavior: ScrollConfiguration.of(context).copyWith(
                    dragDevices: const {
                      PointerDeviceKind.touch,
                      PointerDeviceKind.mouse,
                      PointerDeviceKind.trackpad,
                      PointerDeviceKind.stylus,
                    },
                  ),
                  child: AnimatedSwitcher(
                    duration: const Duration(milliseconds: 220),
                    switchInCurve: Curves.easeOutCubic,
                    switchOutCurve: Curves.easeInCubic,
                    transitionBuilder: (child, anim) {
                      final offsetTween = Tween<Offset>(
                        begin: Offset(0.08 * _switchDirection, 0),
                        end: Offset.zero,
                      );
                      return FadeTransition(
                        opacity: anim,
                        child: SlideTransition(
                          position: offsetTween.animate(anim),
                          child: child,
                        ),
                      );
                    },
                    child: SingleChildScrollView(
                      key: ValueKey('peek_body_${_items[_activeIndex].id}'),
                      physics: const AlwaysScrollableScrollPhysics(
                        parent: BouncingScrollPhysics(),
                      ),
                      padding: const EdgeInsets.fromLTRB(16, 4, 16, 18),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          // Large, Uncropped Multi-Image Product Gallery (`BoxFit.contain`)
                          ProductImageGallery(
                            key: ValueKey(
                              'peek_gallery_${_items[_activeIndex].id}',
                            ),
                            pageViewKey:
                                const Key('instamart_gallery_pageview'),
                            images: images,
                            height: galleryHeight,
                            fallbackCategory:
                                item.category ?? widget.store.category,
                          ),

                          const SizedBox(height: 14),

                          // Product Info Header (supports horizontal swipe to switch sibling!)
                          GestureDetector(
                            key: const Key('instamart_product_info_header'),
                            behavior: HitTestBehavior.translucent,
                            onHorizontalDragUpdate: _items.length > 1
                                ? _onHorizontalSiblingDragUpdate
                                : null,
                            onHorizontalDragEnd: _items.length > 1
                                ? _onHorizontalSiblingSwipe
                                : null,
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                // Brand / Store Name + Category Pill
                                Wrap(
                                  spacing: 8,
                                  runSpacing: 6,
                                  crossAxisAlignment: WrapCrossAlignment.center,
                                  children: [
                                    Text(
                                      (brandLabel ?? widget.store.name)
                                          .toUpperCase(),
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: TextStyle(
                                        fontFamily: AppTheme.fontFamily,
                                        fontSize: 11,
                                        fontWeight: FontWeight.w800,
                                        letterSpacing: 0.6,
                                        color: taza.isDark
                                            ? taza.brand
                                            : taza.cocoa,
                                      ),
                                    ),
                                    if (categoryLabel != null)
                                      Container(
                                        padding: const EdgeInsets.symmetric(
                                          horizontal: 8,
                                          vertical: 3,
                                        ),
                                        decoration: BoxDecoration(
                                          color: stageBg,
                                          borderRadius:
                                              BorderRadius.circular(8),
                                          border: Border.all(
                                            color: taza.border
                                                .withValues(alpha: 0.8),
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

                                const SizedBox(height: 6),

                                // Product Name
                                Text(
                                  item.name,
                                  key: const Key('instamart_peek_title'),
                                  maxLines: 3,
                                  overflow: TextOverflow.ellipsis,
                                  style: TazaType.sectionTitle(
                                    size: 20,
                                    color: taza.ink,
                                  ).copyWith(height: 1.2),
                                ),

                                // Real Delivery Estimate & Optional Real Rating Pill
                                if (etaText != null || ratingLabel != null) ...[
                                  const SizedBox(height: 9),
                                  Wrap(
                                    spacing: 8,
                                    runSpacing: 6,
                                    crossAxisAlignment:
                                        WrapCrossAlignment.center,
                                    children: [
                                      if (etaText != null)
                                        Container(
                                          padding: const EdgeInsets.symmetric(
                                            horizontal: 9,
                                            vertical: 4,
                                          ),
                                          decoration: BoxDecoration(
                                            color: taza.peachSoft,
                                            borderRadius:
                                                BorderRadius.circular(8),
                                          ),
                                          child: Row(
                                            mainAxisSize: MainAxisSize.min,
                                            children: [
                                              Icon(
                                                Icons.bolt_rounded,
                                                size: 13,
                                                color: taza.isDark
                                                    ? taza.brand
                                                    : taza.cocoa,
                                              ),
                                              const SizedBox(width: 3),
                                              Flexible(
                                                child: Text(
                                                  etaText.toUpperCase(),
                                                  maxLines: 1,
                                                  overflow:
                                                      TextOverflow.ellipsis,
                                                  style: TazaType.badge(
                                                    size: 10,
                                                    color: taza.isDark
                                                        ? taza.brand
                                                        : taza.cocoa,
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
                                          fontSize: 10.5,
                                          padding: const EdgeInsets.symmetric(
                                            horizontal: 8,
                                            vertical: 4,
                                          ),
                                        ),
                                    ],
                                  ),
                                ],
                              ],
                            ),
                          ),

                          // Selectable Variant Cards (`Select Pack Size`)
                          if (item.variants.length > 1) ...[
                            const SizedBox(height: 16),
                            ProductVariantSelector(
                              item: item,
                              showMrpStrike: showMrp,
                              onSelectVariant: _selectVariant,
                              chipKeyPrefix: 'peek_variant_chip_',
                              compact: true,
                            ),
                          ],

                          // Collapsible Product Description (strictly hidden if empty)
                          if (desc != null) ...[
                            const SizedBox(height: 14),
                            ProductDescriptionBlock(
                              description: desc,
                              sectionKey:
                                  const Key('instamart_peek_description'),
                            ),
                          ],

                          // Complete Product Highlights & Specifications Grid (strictly real fields)
                          if (hasSpecs) ...[
                            const SizedBox(height: 16),
                            ProductSpecsSection(
                              item: item,
                              returnPolicy: widget.returnPolicy,
                              taxEnabled: storeTaxEnabled,
                              taxScope: storeTaxScope,
                            ),
                          ],

                          // Combo / Bundle Contents (strictly when combo)
                          if (item.comboComponents.isNotEmpty) ...[
                            const SizedBox(height: 16),
                            ProductComboSection(
                              components: item.comboComponents,
                            ),
                          ],

                          // Fashion Specs & Selectors (strictly when fashion)
                          if (item.fashionEnabled &&
                              (item.sizes.isNotEmpty ||
                                  item.colors.isNotEmpty)) ...[
                            const SizedBox(height: 16),
                            ProductFashionSection(
                              item: item,
                              selectedSize: _selectedSize,
                              selectedColor: _selectedColor,
                              onSelectSize: (s) =>
                                  setState(() => _selectedSize = s),
                              onSelectColor: (c) =>
                                  setState(() => _selectedColor = c),
                            ),
                          ],

                          // Expandable Verified Product Reviews & Write a Review
                          const SizedBox(height: 14),
                          ProductReviewsSection(
                            key: ValueKey('peek_reviews_${item.id}'),
                            store: widget.store,
                            item: item,
                            compact: true,
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),

          // Whisper-clean expand-to-fullscreen bar (always reachable by tap or upward swipe)
          GestureDetector(
            key: const Key('instamart_swipe_up_expand_btn'),
            behavior: HitTestBehavior.opaque,
            onTap: _expandToFullPage,
            onVerticalDragUpdate: _onCardVerticalDragUpdate,
            onVerticalDragEnd: _onCardVerticalDragEnd,
            child: Container(
              width: double.infinity,
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
              decoration: BoxDecoration(
                color: stageBg,
                border: Border(
                  top: BorderSide(
                    color: taza.border.withValues(alpha: 0.7),
                  ),
                ),
              ),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Flexible(
                    child: Text(
                      'Swipe up for full details',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontFamily: AppTheme.fontFamily,
                        fontSize: 11.5,
                        fontWeight: FontWeight.w700,
                        color: taza.inkMuted,
                      ),
                    ),
                  ),
                  const SizedBox(width: 4),
                  Icon(
                    Icons.keyboard_arrow_up_rounded,
                    size: 16,
                    color: taza.brand,
                  ),
                ],
              ),
            ),
          ),

          // Rock-Solid Permanently Fixed Bottom Purchase Bar (NEVER scrolls or shifts!)
          ProductFixedPurchaseBar(
            barKey: const Key('instamart_fixed_purchase_bar'),
            item: item,
            cartQty: cartQty,
            showMrpStrike: showMrp,
            showDiscountBadge: showDiscount,
            isUpdating: _cartUpdating,
            onAdd: _addActiveToCart,
            onIncrement: _incrementActiveInCart,
            onDecrement: _decrementActiveInCart,
            onMaxStockHit: () {
              if (maxCap != null) _showMaxStockToast(maxCap);
            },
            priceKey: const Key('instamart_peek_price'),
            mrpKey: const Key('instamart_peek_mrp'),
            addButtonKey: const Key('instamart_peek_add_btn'),
            stepperKey: const Key('instamart_peek_stepper'),
            incrementKey: const Key('instamart_peek_inc_btn'),
            decrementKey: const Key('instamart_peek_dec_btn'),
            qtyTextKey: const Key('instamart_peek_qty_text'),
            oosButtonKey: const Key('instamart_peek_oos_btn'),
            discountBadgeKey: const Key('instamart_peek_discount_badge'),
            unitTextKey: const Key('instamart_peek_unit_text'),
          ),
        ],
      ),
    );
  }

  Widget _buildCircularCarousel(BuildContext context) {
    final taza = context.taza;
    final stageBg = SelfXViewerColors.stageSurface(taza);

    return SizedBox(
      key: const Key('instamart_circular_scroller'),
      height: _kCarouselAreaHeight,
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 460),
          child: Stack(
            clipBehavior: Clip.none,
            children: [
              // 1. Horizontally scrollable curved arc wheel (snaps into fixed center slot!)
              Positioned.fill(
                child: Listener(
                  onPointerSignal: (event) {
                    if (event is PointerScrollEvent && _items.length > 1) {
                      final delta = event.scrollDelta.dx.abs() >
                              event.scrollDelta.dy.abs()
                          ? event.scrollDelta.dx
                          : event.scrollDelta.dy;
                      if (delta > 12 && _activeIndex < _items.length - 1) {
                        _selectSiblingIndex(_activeIndex + 1);
                      } else if (delta < -12 && _activeIndex > 0) {
                        _selectSiblingIndex(_activeIndex - 1);
                      }
                    }
                  },
                  child: NotificationListener<ScrollStartNotification>(
                    onNotification: (notification) {
                      if (notification.dragDetails != null) {
                        _programmaticTargetPage = null;
                      }
                      return false;
                    },
                    child: ScrollConfiguration(
                      behavior: ScrollConfiguration.of(context).copyWith(
                        dragDevices: const {
                          PointerDeviceKind.touch,
                          PointerDeviceKind.mouse,
                          PointerDeviceKind.trackpad,
                          PointerDeviceKind.stylus,
                        },
                      ),
                      child: PageView.builder(
                        key: const Key('instamart_circular_wheel'),
                        controller: _wheelCtrl,
                        physics: const BouncingScrollPhysics(),
                        padEnds: true,
                        clipBehavior: Clip.none,
                        itemCount: _items.length,
                        onPageChanged: _onWheelPageChanged,
                        itemBuilder: (ctx, i) {
                          final prod = _items[i];
                          final hasPhoto = prod.imageUrl != null &&
                              prod.imageUrl!.trim().isNotEmpty;

                          return AnimatedBuilder(
                            animation: _wheelCtrl,
                            builder: (context, child) {
                              final double currentPage = _wheelCtrl.hasClients &&
                                      _wheelCtrl.position.haveDimensions
                                  ? (_wheelCtrl.page ?? _activeIndex.toDouble())
                                  : _activeIndex.toDouble();
                              final double diff = i - currentPage;
                              final double absDiff = diff.abs();
                              // Smooth dome arc curve:
                              // center (0) = 0px apex (1.0x), ±1 = +8.5px (0.86x), ±2 = +34px (0.72x)
                              final double arcY =
                                  (absDiff * absDiff * 8.5).clamp(0.0, 44.0);
                              final double scale =
                                  (1.0 - absDiff * 0.14).clamp(0.68, 1.0);
                              final double opacity =
                                  (1.0 - absDiff * 0.22).clamp(0.45, 1.0);
                              final bool isCentered = absDiff < 0.45;

                              return Align(
                                alignment: Alignment.topCenter,
                                child: Padding(
                                  padding: const EdgeInsets.only(top: 8.0),
                                  child: Transform.translate(
                                    offset: Offset(0, arcY),
                                    child: Transform.scale(
                                      scale: scale,
                                      child: Opacity(
                                        opacity: opacity,
                                        child: GestureDetector(
                                          key: Key('instamart_circle_${prod.id}'),
                                          behavior: HitTestBehavior.opaque,
                                          onTap: () => _selectSiblingIndex(i),
                                          child: SizedBox(
                                            width: _kWheelCircleSize,
                                            height: _kWheelCircleSize,
                                            child: Center(
                                              child: Container(
                                                width: 62.0,
                                                height: 62.0,
                                                decoration: BoxDecoration(
                                                  shape: BoxShape.circle,
                                                  color: stageBg,
                                                  border: isCentered
                                                      ? null
                                                      : Border.all(
                                                          color: Colors.white
                                                              .withValues(
                                                            alpha: 0.35,
                                                          ),
                                                          width: 1.0,
                                                        ),
                                                ),
                                                child: ClipOval(
                                                  child: Container(
                                                    color: stageBg,
                                                    child: hasPhoto
                                                        ? NetworkProductImage(
                                                            imageUrl:
                                                                prod.imageUrl,
                                                            fit: BoxFit.cover,
                                                            padding:
                                                                EdgeInsets.zero,
                                                            borderRadius:
                                                                BorderRadius
                                                                    .circular(
                                                              99,
                                                            ),
                                                            backgroundColor:
                                                                stageBg,
                                                            fallbackIcon:
                                                                categoryIconFor(
                                                              prod.category ??
                                                                  widget.store
                                                                      .category,
                                                            ),
                                                          )
                                                        : TazaCategoryIcon(
                                                            categoryName:
                                                                prod.category ??
                                                                    prod.name,
                                                            circular: true,
                                                            backgroundColor:
                                                                stageBg,
                                                            strokeColor: taza
                                                                .inkMuted
                                                                .withValues(
                                                              alpha: 0.8,
                                                            ),
                                                            iconSize: isCentered
                                                                ? 24
                                                                : 20,
                                                          ),
                                                  ),
                                                ),
                                              ),
                                            ),
                                          ),
                                        ),
                                      ),
                                    ),
                                  ),
                                ),
                              );
                            },
                          );
                        },
                      ),
                    ),
                  ),
                ),
              ),

              // 2. Fixed Center Highlight Reticle — single light clean ring
              Positioned(
                top: 8.0,
                left: 0,
                right: 0,
                child: IgnorePointer(
                  child: Center(
                    child: Container(
                      key: const Key('instamart_fixed_center_ring'),
                      width: _kWheelCircleSize,
                      height: _kWheelCircleSize,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        border: Border.all(
                          color: Colors.white.withValues(alpha: 0.85),
                          width: 1.5,
                        ),
                        boxShadow: [
                          BoxShadow(
                            color: Colors.black.withValues(alpha: 0.22),
                            blurRadius: 12,
                            offset: const Offset(0, 4),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
