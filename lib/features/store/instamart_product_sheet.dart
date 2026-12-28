import 'dart:async';
import 'dart:ui' show PointerDeviceKind, lerpDouble;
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
import '../cart/cart_checkout_screen.dart';
import '../search/global_search_screen.dart';
import 'product_detail_screen.dart';
import 'product_reviews_and_subscription_widgets.dart';
import 'product_viewer_widgets.dart';

/// Launches the Blinkit-style Horizontal Peeking Product Quick-Sheet Carousel:
/// - Dimmed translucent scrim (`Colors.black.withValues(alpha: 0.62)`)
/// - Horizontal `PageView.builder(viewportFraction: 0.90)` showing peeking left
///   & right neighboring product cards with swipe, tap-neighbor, scroll-wheel,
///   and keyboard arrow switching
/// - Pure `#FFFFFF` card surface with cool `#F5F6F8` highlight chips, gallery
///   dots, live offers/coupons strip, floating emerald `View cart` pill, and
///   permanently fixed bottom purchase bar
/// - Drag-up or tap `"View details"` expands smoothly into full
///   `ProductDetailScreen` with ZERO double-mount and ZERO duplicate review fetches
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
  static const double _kCardViewportFraction = 0.90;

  late final List<ProductItem> _items;
  final Map<int, ProductItem> _selectedProductByIndex = {};
  late int _activeIndex;
  late ProductItem _activeProduct;
  String? _selectedSize;
  String? _selectedColor;

  late final AnimationController _expandCtrl;
  late final Animation<double> _expandAnim;
  late PageController _cardCtrl;
  final GlobalKey _addSourceKey = GlobalKey(debugLabel: 'peek_add_source');
  final FocusNode _keyboardFocus = FocusNode(debugLabel: 'peek_carousel_keys');

  bool _expanded = false;
  bool _cartUpdating = false;
  Timer? _cartUpdatingTimer;
  Timer? _expandCooldownTimer;
  int? _programmaticTargetPage;
  bool _expandCooldown = false;
  double _overscrollAccum = 0.0;
  double _verticalDragAccum = 0.0;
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
      duration: const Duration(milliseconds: 280),
    );
    _expandAnim = CurvedAnimation(
      parent: _expandCtrl,
      curve: Curves.easeOutCubic,
      reverseCurve: Curves.easeInCubic,
    );
    _cardCtrl = PageController(
      initialPage: _activeIndex,
      viewportFraction: _kCardViewportFraction,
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
    _cardCtrl.dispose();
    _keyboardFocus.dispose();
    super.dispose();
  }

  void _applyActiveIndex(int index) {
    if (index < 0 || index >= _items.length || index == _activeIndex) return;
    HapticFeedback.selectionClick();
    _cartUpdatingTimer?.cancel();
    setState(() {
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
    if (_cardCtrl.hasClients) {
      _programmaticTargetPage = index;
      _cardCtrl
          .animateToPage(
            index,
            duration: const Duration(milliseconds: 280),
            curve: Curves.easeOutCubic,
          )
          .whenComplete(() {
        if (_programmaticTargetPage == index) {
          _programmaticTargetPage = null;
        }
      });
    }
  }

  void _onCardPageChanged(int page) {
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
    _expandCtrl.forward(from: 0.0);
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
    _expandCtrl.value = 0.0;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || !_cardCtrl.hasClients) return;
      _programmaticTargetPage = _activeIndex;
      _cardCtrl.jumpToPage(_activeIndex);
      _programmaticTargetPage = null;
    });
  }

  void _dismiss() {
    if (!mounted) return;
    Navigator.of(context).maybePop();
  }

  bool _handleScrollNotification(ScrollNotification notification) {
    if (_expanded) return false;
    if (notification.metrics.axis != Axis.vertical) return false;

    if (notification is ScrollUpdateNotification) {
      final delta = notification.scrollDelta ?? 0.0;
      final pixels = notification.metrics.pixels;
      final maxExtent = notification.metrics.maxScrollExtent;

      if (delta > 0) {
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

    FlyToCartAnimator.launch(
      context,
      sourceKey: _addSourceKey,
      accentColor: TazaColors.emeraldCart,
    );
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
    FlyToCartAnimator.launch(
      context,
      sourceKey: _addSourceKey,
      accentColor: TazaColors.emeraldCart,
    );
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

  void _openQuickSearchOrZoom(ProductItem item) {
    final imgs = item.allImages;
    if (imgs.isNotEmpty) {
      showProductPinchZoomGallery(context, images: imgs);
    } else {
      Navigator.of(context).push(
        TazaPageRoute<void>(
          builder: (_) => GlobalSearchScreen(initialQuery: item.name),
        ),
      );
    }
  }

  void _openCartFromSheet() {
    HapticFeedback.lightImpact();
    Navigator.of(context).push(
      TazaPageRoute<void>(
        builder: (_) => const CartCheckoutScreen(isStandalone: true),
      ),
    );
  }

  KeyEventResult _handleKeyEvent(FocusNode node, KeyEvent event) {
    if (event is! KeyDownEvent) return KeyEventResult.ignored;
    if (event.logicalKey == LogicalKeyboardKey.escape) {
      if (_expanded) {
        _collapseToPeek();
      } else {
        _dismiss();
      }
      return KeyEventResult.handled;
    }
    if (!_expanded && _items.length > 1) {
      if (event.logicalKey == LogicalKeyboardKey.arrowRight) {
        _selectSiblingIndex(_activeIndex + 1);
        return KeyEventResult.handled;
      }
      if (event.logicalKey == LogicalKeyboardKey.arrowLeft) {
        _selectSiblingIndex(_activeIndex - 1);
        return KeyEventResult.handled;
      }
    }
    return KeyEventResult.ignored;
  }

  @override
  Widget build(BuildContext context) {
    final media = MediaQuery.of(context);
    final screenH = media.size.height;
    final topInset = media.padding.top;
    final bottomInset = media.padding.bottom;

    final routeCurved =
        widget.routeAnimation.drive(CurveTween(curve: Curves.easeOutCubic));

    final relatedItems = _items
        .where((e) => e.id != _items[_activeIndex].id)
        .take(6)
        .toList();

    return Focus(
      focusNode: _keyboardFocus,
      onKeyEvent: _handleKeyEvent,
      child: AnimatedBuilder(
        animation: Listenable.merge([routeCurved, _expandAnim]),
        builder: (context, _) {
          final enter = routeCurved.value;
          final scrimAlpha = (0.64 * enter).clamp(0.0, 0.64);
          final peekScale = lerpDouble(0.95, 1.0, enter)!;
          final topMargin = topInset + 14.0;
          final bottomMargin = bottomInset + 14.0;
          final cardHeight =
              (screenH - topMargin - bottomMargin).clamp(320.0, screenH);

          return Material(
            color: Colors.transparent,
            child: Stack(
              children: [
                // 1. Dimmed translucent scrim (tap outside to dismiss)
                Positioned.fill(
                  child: GestureDetector(
                    key: const Key('instamart_backdrop_scrim'),
                    behavior: HitTestBehavior.opaque,
                    onTap: _expanded ? null : _dismiss,
                    child: ColoredBox(
                      color: Colors.black.withValues(alpha: scrimAlpha),
                    ),
                  ),
                ),

                // 2. Single-mount expanded ProductDetailScreen OR Blinkit peeking carousel
                if (_expanded)
                  Positioned.fill(
                    child: SlideTransition(
                      position: Tween<Offset>(
                        begin: const Offset(0, 0.06),
                        end: Offset.zero,
                      ).animate(_expandAnim),
                      child: FadeTransition(
                        opacity: _expandAnim.drive(
                          Tween<double>(begin: 0.72, end: 1.0),
                        ),
                        child: ProductDetailScreen(
                          key: ValueKey(
                            'instamart_full_pdp_${_activeProduct.id}',
                          ),
                          item: _activeProduct,
                          store: widget.store,
                          relatedItems: relatedItems,
                          returnPolicy: widget.returnPolicy,
                          accentColor: widget.accentColor,
                          heroTag: 'product_hero_${_activeProduct.id}',
                          onCollapseToSwitcher: _collapseToPeek,
                        ),
                      ),
                    ),
                  )
                else
                  Positioned(
                    top: topMargin + _dismissOffsetY,
                    left: 0,
                    right: 0,
                    bottom: bottomMargin - _dismissOffsetY,
                    child: Transform.scale(
                      scale: peekScale,
                      child: Opacity(
                        opacity: enter.clamp(0.0, 1.0),
                        child: _buildPeekingCarousel(
                          context,
                          cardHeight: cardHeight,
                        ),
                      ),
                    ),
                  ),
              ],
            ),
          );
        },
      ),
    );
  }

  Widget _buildPeekingCarousel(
    BuildContext context, {
    required double cardHeight,
  }) {
    return NotificationListener<ScrollStartNotification>(
      onNotification: (notification) {
        if (notification.metrics.axis == Axis.horizontal &&
            notification.dragDetails != null) {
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
          key: const Key('instamart_peeking_carousel'),
          controller: _cardCtrl,
          physics: _items.length > 1
              ? const BouncingScrollPhysics()
              : const NeverScrollableScrollPhysics(),
          padEnds: true,
          clipBehavior: Clip.none,
          itemCount: _items.length,
          onPageChanged: _onCardPageChanged,
          itemBuilder: (ctx, i) {
            final isActive = i == _activeIndex;
            final cardItem = isActive
                ? _activeProduct
                : (_selectedProductByIndex[i] ?? _items[i]);

            return AnimatedBuilder(
              animation: _cardCtrl,
              builder: (context, child) {
                final double currentPage = _cardCtrl.hasClients &&
                        _cardCtrl.position.haveDimensions
                    ? (_cardCtrl.page ?? _activeIndex.toDouble())
                    : _activeIndex.toDouble();
                final double absDiff = (i - currentPage).abs().clamp(0.0, 1.5);
                final double scale = (1.0 - absDiff * 0.045).clamp(0.92, 1.0);
                final double opacity = (1.0 - absDiff * 0.16).clamp(0.76, 1.0);

                return Transform.scale(
                  scale: scale,
                  child: Opacity(
                    opacity: opacity,
                    child: child,
                  ),
                );
              },
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 4),
                child: Align(
                  alignment: Alignment.center,
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 440),
                    child: GestureDetector(
                      key: Key('instamart_peek_slot_${_items[i].id}'),
                      behavior: HitTestBehavior.translucent,
                      onTap: isActive ? null : () => _selectSiblingIndex(i),
                      child: IgnorePointer(
                        ignoring: !isActive,
                        child: _buildPeekCard(
                          context,
                          item: cardItem,
                          isActive: isActive,
                          cardHeight: cardHeight,
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            );
          },
        ),
      ),
    );
  }

  List<_HighlightChipData> _buildHighlightChips(ProductItem item) {
    final chips = <_HighlightChipData>[];
    if (item.brand != null && item.brand!.trim().isNotEmpty) {
      chips.add(_HighlightChipData(label: 'Brand', value: item.brand!.trim()));
    }
    final unit = item.packUnitLabel;
    if (unit.isNotEmpty) {
      chips.add(_HighlightChipData(label: 'Pack', value: unit));
    }
    if (item.shelfLife != null && item.shelfLife!.trim().isNotEmpty) {
      chips.add(
        _HighlightChipData(label: 'Shelf Life', value: item.shelfLife!.trim()),
      );
    }
    if (item.dietaryType != null && item.dietaryType!.trim().isNotEmpty) {
      final raw = item.dietaryType!.trim().toLowerCase();
      final nice = raw == 'veg'
          ? 'Veg'
          : raw == 'non_veg' || raw == 'non-veg'
              ? 'Non-Veg'
              : raw == 'egg'
                  ? 'Egg'
                  : item.dietaryType!.trim();
      chips.add(_HighlightChipData(label: 'Dietary', value: nice));
    } else if (chips.length < 3 &&
        item.category != null &&
        item.category!.trim().isNotEmpty) {
      chips.add(
        _HighlightChipData(label: 'Category', value: item.category!.trim()),
      );
    }
    return chips.take(4).toList();
  }

  Widget _buildPeekCard(
    BuildContext context, {
    required ProductItem item,
    required bool isActive,
    required double cardHeight,
  }) {
    final state = AppStateScope.of(context);
    final taza = context.taza;
    final cardBg = SelfXViewerColors.cardSurface(taza);
    final stageBg = SelfXViewerColors.stageSurface(taza);
    final images = item.allImages;
    final isFav = state.isFavourite(widget.store.slug, item.id);
    final showMrp = state.showMrpStrike;
    final showDiscount = state.showDiscountBadge;
    final cartQty = state.qtyInCart(
      item.id,
      size: isActive ? _selectedSize : null,
      color: isActive ? _selectedColor : null,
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
    final galleryHeight = (cardHeight * 0.36).clamp(210.0, 268.0);
    final brandLabel = (item.brand != null && item.brand!.trim().isNotEmpty)
        ? item.brand!.trim()
        : null;
    final maxCap = item.maxOrderQty;
    final stockQty = item.maxOrderQty;
    final isLowStock =
        !item.isOutOfStock && stockQty != null && stockQty > 0 && stockQty <= 5;
    final discPct = discountPercent(item.mrpPaise, item.sellingPricePaise);
    final hasInlineMrp = showMrp &&
        item.mrpPaise != null &&
        item.mrpPaise! > item.sellingPricePaise;
    final highlightChips = _buildHighlightChips(item);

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

    final livePromotions = isActive &&
            state.activeStoreDetail?.store.slug == widget.store.slug
        ? state.activeStorePromotions
        : const <StorePromotion>[];
    final liveCoupons = isActive &&
            state.activeStoreDetail?.store.slug == widget.store.slug
        ? state.activeStoreCoupons
        : const <CouponItem>[];
    final hasOffers = livePromotions.isNotEmpty || liveCoupons.isNotEmpty;
    final hasCart = state.cartItemCount > 0;

    return Container(
      key: isActive ? const Key('instamart_peek_card') : null,
      decoration: BoxDecoration(
        color: cardBg,
        borderRadius: BorderRadius.circular(24),
        border: Border.all(
          color: taza.border.withValues(alpha: 0.9),
          width: 1.0,
        ),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: taza.isDark ? 0.36 : 0.18),
            blurRadius: 24,
            offset: const Offset(0, 10),
          ),
        ],
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(24),
        child: Column(
          children: [
            // Top Bar: v Close | Drag Handle | Heart Burst, Zoom/Search, Share
            GestureDetector(
              key: isActive ? const Key('instamart_peek_header_bar') : null,
              behavior: HitTestBehavior.translucent,
              onVerticalDragUpdate: _onCardVerticalDragUpdate,
              onVerticalDragEnd: _onCardVerticalDragEnd,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(14, 10, 14, 6),
                child: Row(
                  children: [
                    ProductViewerIconBtn(
                      key: isActive
                          ? const Key('instamart_peek_close_btn')
                          : null,
                      icon: Icons.keyboard_arrow_down_rounded,
                      iconSize: 22,
                      iconColor: taza.ink,
                      semanticLabel: 'Close product viewer',
                      onTap: _dismiss,
                    ),
                    const Spacer(),
                    Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Container(
                          width: 36,
                          height: 4,
                          decoration: BoxDecoration(
                            color: taza.border,
                            borderRadius: BorderRadius.circular(99),
                          ),
                        ),
                        if (_items.length > 1) ...[
                          const SizedBox(height: 4),
                          Text(
                            '${_activeIndex + 1} / ${_items.length}',
                            style: TextStyle(
                              fontFamily: AppTheme.fontFamily,
                              fontSize: 10,
                              fontWeight: FontWeight.w700,
                              color: taza.inkMuted,
                            ),
                          ),
                        ],
                      ],
                    ),
                    const Spacer(),
                    TazaHeartBurstButton(
                      key: isActive
                          ? const Key('instamart_peek_wishlist_btn')
                          : null,
                      isFavourite: isFav,
                      size: 38,
                      iconSize: 19,
                      backgroundColor: stageBg,
                      borderColor: taza.border.withValues(alpha: 0.9),
                      onTap: () async {
                        final added = await state.toggleFavourite(
                          widget.store.slug,
                          item,
                        );
                        UserToast.info(
                          added ? 'Saved to wishlist' : 'Removed from wishlist',
                        );
                      },
                    ),
                    const SizedBox(width: 6),
                    ProductViewerIconBtn(
                      key: isActive
                          ? const Key('instamart_peek_zoom_btn')
                          : null,
                      icon: Icons.search_rounded,
                      iconColor: taza.ink,
                      semanticLabel: 'Inspect or search product',
                      onTap: () => _openQuickSearchOrZoom(item),
                    ),
                    const SizedBox(width: 6),
                    ProductViewerIconBtn(
                      key: isActive
                          ? const Key('instamart_peek_share_btn')
                          : null,
                      icon: Icons.ios_share_rounded,
                      iconColor: taza.ink,
                      semanticLabel: 'Share product',
                      onTap: _shareActiveProduct,
                    ),
                  ],
                ),
              ),
            ),

            // Scrollable Card Body + Floating Emerald `View cart` pill overlay
            Expanded(
              child: Stack(
                children: [
                  Positioned.fill(
                    child: Listener(
                      onPointerSignal: (event) {
                        if (isActive &&
                            !_expanded &&
                            event is PointerScrollEvent &&
                            event.scrollDelta.dy > 12.0) {
                          _expandToFullPage();
                        }
                      },
                      child: NotificationListener<ScrollNotification>(
                        onNotification: isActive
                            ? _handleScrollNotification
                            : (_) => false,
                        child: SingleChildScrollView(
                          key: ValueKey('peek_body_${item.id}'),
                          physics: const AlwaysScrollableScrollPhysics(
                            parent: BouncingScrollPhysics(),
                          ),
                          padding: EdgeInsets.fromLTRB(
                            14,
                            4,
                            14,
                            hasCart ? 76 : 18,
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              // 1. Swipeable Product Image Gallery with dot indicators
                              ProductImageGallery(
                                key: ValueKey('peek_gallery_${item.id}'),
                                pageViewKey: isActive
                                    ? const Key('instamart_gallery_pageview')
                                    : null,
                                assignTestKeys: isActive,
                                images: images,
                                height: galleryHeight,
                                fallbackCategory:
                                    item.category ?? widget.store.category,
                              ),

                              const SizedBox(height: 12),

                              // 2. Highlight Attribute Chips + Emerald Green `View details` Pill
                              SingleChildScrollView(
                                scrollDirection: Axis.horizontal,
                                physics: const BouncingScrollPhysics(),
                                child: Row(
                                  children: [
                                    for (final chip in highlightChips) ...[
                                      Container(
                                        padding: const EdgeInsets.symmetric(
                                          horizontal: 10,
                                          vertical: 6,
                                        ),
                                        decoration: BoxDecoration(
                                          color: stageBg,
                                          borderRadius:
                                              BorderRadius.circular(10),
                                          border: Border.all(
                                            color: taza.border
                                                .withValues(alpha: 0.8),
                                          ),
                                        ),
                                        child: Column(
                                          crossAxisAlignment:
                                              CrossAxisAlignment.start,
                                          mainAxisSize: MainAxisSize.min,
                                          children: [
                                            Text(
                                              chip.label.toUpperCase(),
                                              style: TextStyle(
                                                fontFamily: AppTheme.fontFamily,
                                                fontSize: 9,
                                                fontWeight: FontWeight.w700,
                                                letterSpacing: 0.4,
                                                color: taza.inkMuted,
                                              ),
                                            ),
                                            const SizedBox(height: 1),
                                            Text(
                                              chip.value,
                                              maxLines: 1,
                                              overflow: TextOverflow.ellipsis,
                                              style: TextStyle(
                                                fontFamily: AppTheme.fontFamily,
                                                fontSize: 11.5,
                                                fontWeight: FontWeight.w700,
                                                color: taza.ink,
                                              ),
                                            ),
                                          ],
                                        ),
                                      ),
                                      const SizedBox(width: 8),
                                    ],
                                    // Emerald green View Details pill
                                    GestureDetector(
                                      key: isActive
                                          ? const Key(
                                              'instamart_swipe_up_expand_btn',
                                            )
                                          : null,
                                      onTap: _expandToFullPage,
                                      child: Container(
                                        padding: const EdgeInsets.symmetric(
                                          horizontal: 12,
                                          vertical: 10,
                                        ),
                                        decoration: BoxDecoration(
                                          color: TazaColors.emeraldCart
                                              .withValues(
                                            alpha: taza.isDark ? 0.18 : 0.10,
                                          ),
                                          borderRadius:
                                              BorderRadius.circular(10),
                                          border: Border.all(
                                            color: TazaColors.emeraldCart
                                                .withValues(alpha: 0.35),
                                          ),
                                        ),
                                        child: Row(
                                          mainAxisSize: MainAxisSize.min,
                                          children: [
                                            Text(
                                              'View details',
                                              style: TextStyle(
                                                fontFamily: AppTheme.fontFamily,
                                                fontSize: 11.5,
                                                fontWeight: FontWeight.w800,
                                                color: TazaColors.emeraldCart,
                                              ),
                                            ),
                                            const SizedBox(width: 2),
                                            const Icon(
                                              Icons.keyboard_arrow_up_rounded,
                                              size: 16,
                                              color: TazaColors.emeraldCart,
                                            ),
                                          ],
                                        ),
                                      ),
                                    ),
                                  ],
                                ),
                              ),

                              const SizedBox(height: 12),

                              // 3. ETA + Rating + Title + Pack/Unit + Low-Stock + Inline Price
                              Column(
                                key: isActive
                                    ? const Key('instamart_product_info_header')
                                    : null,
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  if (etaText != null ||
                                      ratingLabel != null ||
                                      isLowStock) ...[
                                    Wrap(
                                      spacing: 8,
                                      runSpacing: 6,
                                      crossAxisAlignment:
                                          WrapCrossAlignment.center,
                                      children: [
                                        if (etaText != null)
                                          Container(
                                            padding: const EdgeInsets.symmetric(
                                              horizontal: 8,
                                              vertical: 4,
                                            ),
                                            decoration: BoxDecoration(
                                              color: stageBg,
                                              borderRadius:
                                                  BorderRadius.circular(7),
                                            ),
                                            child: Row(
                                              mainAxisSize: MainAxisSize.min,
                                              children: [
                                                Icon(
                                                  Icons.bolt_rounded,
                                                  size: 13,
                                                  color: taza.brand,
                                                ),
                                                const SizedBox(width: 2),
                                                Text(
                                                  etaText.toUpperCase(),
                                                  style: TazaType.badge(
                                                    size: 10,
                                                    color: taza.ink,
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
                                        if (isLowStock)
                                          Container(
                                            padding: const EdgeInsets.symmetric(
                                              horizontal: 8,
                                              vertical: 4,
                                            ),
                                            decoration: BoxDecoration(
                                              color: taza.dealRed.withValues(
                                                alpha: 0.10,
                                              ),
                                              borderRadius:
                                                  BorderRadius.circular(7),
                                            ),
                                            child: Text(
                                              '$stockQty left',
                                              style: TextStyle(
                                                fontFamily: AppTheme.fontFamily,
                                                fontSize: 10.5,
                                                fontWeight: FontWeight.w800,
                                                color: taza.dealRed,
                                              ),
                                            ),
                                          ),
                                      ],
                                    ),
                                    const SizedBox(height: 8),
                                  ],

                                  // Bold Title
                                  Text(
                                    item.name,
                                    key: isActive
                                        ? const Key('instamart_peek_title')
                                        : null,
                                    maxLines: 3,
                                    overflow: TextOverflow.ellipsis,
                                    style: TazaType.sectionTitle(
                                      size: 19,
                                      color: taza.ink,
                                    ).copyWith(height: 1.22),
                                  ),

                                  if (item.packUnitLabel.isNotEmpty) ...[
                                    const SizedBox(height: 3),
                                    Text(
                                      item.packUnitLabel,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: TazaType.unit(
                                        size: 12.5,
                                        color: taza.inkMuted,
                                      ),
                                    ),
                                  ],

                                  const SizedBox(height: 8),

                                  // Inline Price + Strikethrough MRP + % OFF on MRP
                                  Wrap(
                                    spacing: 8,
                                    runSpacing: 4,
                                    crossAxisAlignment:
                                        WrapCrossAlignment.center,
                                    children: [
                                      Text(
                                        formatPaise(item.sellingPricePaise),
                                        style: TazaType.price(
                                          size: 20,
                                          color: taza.ink,
                                        ),
                                      ),
                                      if (hasInlineMrp)
                                        Text(
                                          'MRP ${formatPaise(item.mrpPaise!)}',
                                          style: TazaType.mrp(
                                            size: 13,
                                            color: taza.inkMuted,
                                          ),
                                        ),
                                      if (showDiscount && discPct != null)
                                        Container(
                                          padding: const EdgeInsets.symmetric(
                                            horizontal: 7,
                                            vertical: 3,
                                          ),
                                          decoration: BoxDecoration(
                                            color: TazaColors.emeraldCart
                                                .withValues(alpha: 0.12),
                                            borderRadius:
                                                BorderRadius.circular(6),
                                          ),
                                          child: Text(
                                            '$discPct% OFF on MRP',
                                            style: TextStyle(
                                              fontFamily: AppTheme.fontFamily,
                                              fontSize: 10.5,
                                              fontWeight: FontWeight.w800,
                                              color: TazaColors.emeraldCart,
                                            ),
                                          ),
                                        ),
                                    ],
                                  ),
                                ],
                              ),

                              // 4. Selectable Variant Cards
                              if (item.variants.length > 1) ...[
                                const SizedBox(height: 14),
                                ProductVariantSelector(
                                  item: item,
                                  showMrpStrike: showMrp,
                                  onSelectVariant: _selectVariant,
                                  chipKeyPrefix: isActive
                                      ? 'peek_variant_chip_'
                                      : 'peek_inactive_variant_${item.id}_',
                                  compact: true,
                                ),
                              ],

                              // 5. Applicable Live Store Offers / Coupons Strip
                              if (hasOffers) ...[
                                const SizedBox(height: 14),
                                _StoreOffersCard(
                                  promotions: livePromotions,
                                  coupons: liveCoupons,
                                  stageBg: stageBg,
                                ),
                              ],

                              // 6. Brand / Store Row
                              const SizedBox(height: 14),
                              Container(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 12,
                                  vertical: 10,
                                ),
                                decoration: BoxDecoration(
                                  color: stageBg,
                                  borderRadius: BorderRadius.circular(12),
                                  border: Border.all(
                                    color: taza.border.withValues(alpha: 0.8),
                                  ),
                                ),
                                child: Row(
                                  children: [
                                    Container(
                                      width: 32,
                                      height: 32,
                                      decoration: BoxDecoration(
                                        color: cardBg,
                                        borderRadius: BorderRadius.circular(9),
                                        border: Border.all(color: taza.border),
                                      ),
                                      child: Icon(
                                        Icons.storefront_rounded,
                                        size: 17,
                                        color: taza.brand,
                                      ),
                                    ),
                                    const SizedBox(width: 10),
                                    Expanded(
                                      child: Column(
                                        crossAxisAlignment:
                                            CrossAxisAlignment.start,
                                        children: [
                                          Text(
                                            brandLabel ?? widget.store.name,
                                            maxLines: 1,
                                            overflow: TextOverflow.ellipsis,
                                            style: TextStyle(
                                              fontFamily: AppTheme.fontFamily,
                                              fontSize: 13,
                                              fontWeight: FontWeight.w800,
                                              color: taza.ink,
                                            ),
                                          ),
                                          Text(
                                            brandLabel != null
                                                ? 'Sold by ${widget.store.name}'
                                                : 'Verified neighbourhood store',
                                            maxLines: 1,
                                            overflow: TextOverflow.ellipsis,
                                            style: TextStyle(
                                              fontFamily: AppTheme.fontFamily,
                                              fontSize: 11,
                                              fontWeight: FontWeight.w500,
                                              color: taza.inkMuted,
                                            ),
                                          ),
                                        ],
                                      ),
                                    ),
                                  ],
                                ),
                              ),

                              // 7. Collapsible Product Description (strictly hidden if empty)
                              if (desc != null) ...[
                                const SizedBox(height: 14),
                                ProductDescriptionBlock(
                                  description: desc,
                                  sectionKey: isActive
                                      ? const Key('instamart_peek_description')
                                      : null,
                                ),
                              ],

                              // 8. Specifications Grid (strictly real fields)
                              if (hasSpecs) ...[
                                const SizedBox(height: 14),
                                ProductSpecsSection(
                                  item: item,
                                  returnPolicy: widget.returnPolicy,
                                  taxEnabled: storeTaxEnabled,
                                  taxScope: storeTaxScope,
                                ),
                              ],

                              // 9. Combo / Bundle Contents
                              if (item.comboComponents.isNotEmpty) ...[
                                const SizedBox(height: 14),
                                ProductComboSection(
                                  components: item.comboComponents,
                                ),
                              ],

                              // 10. Fashion Selectors
                              if (item.fashionEnabled &&
                                  (item.sizes.isNotEmpty ||
                                      item.colors.isNotEmpty)) ...[
                                const SizedBox(height: 14),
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

                              // 11. Verified Product Reviews — ONLY mounted for active centered card!
                              if (isActive && !_expanded) ...[
                                const SizedBox(height: 14),
                                ProductReviewsSection(
                                  key: ValueKey('peek_reviews_${item.id}'),
                                  store: widget.store,
                                  item: item,
                                  compact: true,
                                ),
                              ],
                            ],
                          ),
                        ),
                      ),
                    ),
                  ),

                  // Floating Emerald Green `View cart` Pill hovering above sticky purchase bar
                  if (isActive && hasCart)
                    Positioned(
                      left: 16,
                      right: 16,
                      bottom: 10,
                      child: Center(
                        child: TazaFloatingCartBar(
                          pillKey: const Key('instamart_floating_cart_pill'),
                          compact: true,
                          showSubtotal: false,
                          onTap: _openCartFromSheet,
                        ),
                      ),
                    ),
                ],
              ),
            ),

            // Permanently Fixed Sticky Bottom Purchase Bar
            ProductFixedPurchaseBar(
              barKey:
                  isActive ? const Key('instamart_fixed_purchase_bar') : null,
              addSourceKey: isActive ? _addSourceKey : null,
              showTaxCaption: storeTaxEnabled && storeTaxScope != 'global',
              item: item,
              cartQty: cartQty,
              showMrpStrike: showMrp,
              showDiscountBadge: showDiscount,
              isUpdating: isActive && _cartUpdating,
              onAdd: _addActiveToCart,
              onIncrement: _incrementActiveInCart,
              onDecrement: _decrementActiveInCart,
              onMaxStockHit: () {
                if (maxCap != null) _showMaxStockToast(maxCap);
              },
              priceKey: isActive ? const Key('instamart_peek_price') : null,
              mrpKey: isActive ? const Key('instamart_peek_mrp') : null,
              addButtonKey:
                  isActive ? const Key('instamart_peek_add_btn') : null,
              stepperKey: isActive ? const Key('instamart_peek_stepper') : null,
              incrementKey:
                  isActive ? const Key('instamart_peek_inc_btn') : null,
              decrementKey:
                  isActive ? const Key('instamart_peek_dec_btn') : null,
              qtyTextKey:
                  isActive ? const Key('instamart_peek_qty_text') : null,
              oosButtonKey:
                  isActive ? const Key('instamart_peek_oos_btn') : null,
              discountBadgeKey:
                  isActive ? const Key('instamart_peek_discount_badge') : null,
              unitTextKey:
                  isActive ? const Key('instamart_peek_unit_text') : null,
            ),
          ],
        ),
      ),
    );
  }
}

class _HighlightChipData {
  const _HighlightChipData({required this.label, required this.value});
  final String label;
  final String value;
}

class _StoreOffersCard extends StatelessWidget {
  const _StoreOffersCard({
    required this.promotions,
    required this.coupons,
    required this.stageBg,
  });

  final List<StorePromotion> promotions;
  final List<CouponItem> coupons;
  final Color stageBg;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    return Container(
      key: const Key('instamart_store_offers_card'),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: stageBg,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: taza.border.withValues(alpha: 0.85)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Icon(
                Icons.local_offer_rounded,
                size: 14,
                color: TazaColors.emeraldCart,
              ),
              const SizedBox(width: 6),
              Text(
                'OFFERS & COUPONS',
                style: TextStyle(
                  fontFamily: AppTheme.fontFamily,
                  fontSize: 10.5,
                  fontWeight: FontWeight.w800,
                  letterSpacing: 0.5,
                  color: TazaColors.emeraldCart,
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          for (final promo in promotions.take(2)) ...[
            Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Icon(
                    Icons.verified_rounded,
                    size: 14,
                    color: TazaColors.emeraldCart,
                  ),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      promo.description != null &&
                              promo.description!.trim().isNotEmpty
                          ? '${promo.name} · ${promo.description!.trim()}'
                          : promo.name,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontFamily: AppTheme.fontFamily,
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: taza.ink,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],
          for (final coupon in coupons.take(2)) ...[
            InkWell(
              onTap: () async {
                await Clipboard.setData(ClipboardData(text: coupon.code));
                UserToast.success('Coupon ${coupon.code} copied');
              },
              borderRadius: BorderRadius.circular(8),
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 4),
                child: Row(
                  children: [
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 7,
                        vertical: 3,
                      ),
                      decoration: BoxDecoration(
                        color: TazaColors.emeraldCart.withValues(alpha: 0.12),
                        borderRadius: BorderRadius.circular(6),
                      ),
                      child: Text(
                        coupon.code,
                        style: TextStyle(
                          fontFamily: AppTheme.fontFamily,
                          fontSize: 11,
                          fontWeight: FontWeight.w800,
                          color: TazaColors.emeraldCart,
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        coupon.discountLabel ?? coupon.title,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontFamily: AppTheme.fontFamily,
                          fontSize: 12,
                          fontWeight: FontWeight.w600,
                          color: taza.inkMuted,
                        ),
                      ),
                    ),
                    Icon(
                      Icons.copy_rounded,
                      size: 14,
                      color: taza.inkMuted,
                    ),
                  ],
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}
