import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../core/fly_to_cart.dart';
import '../core/formatters.dart';
import '../core/models.dart';
import '../core/theme.dart';
import '../features/cart/cart_checkout_screen.dart';
import '../state/app_state.dart';
import 'common_widgets.dart';
import 'taza_animations.dart';

/// Unified emerald green (`#16803C`) floating `View cart` pill (Image 1 & Image 5)
/// shared across `MainShell`, `StorefrontScreen`, `GlobalSearchScreen`,
/// `WishlistScreen`, `InstamartProductSheet`, and `ProductDetailScreen`.
///
/// Features:
/// - Animated overlapping circular product thumbnails (spring pop-in, up to 3)
/// - Animated count & subtotal flip (`TazaAnimatedCountFlip`)
/// - Bounce pulse on every cart addition (`badgePulse`)
/// - Slide-in/out entrance (`AnimatedSwitcher`)
class TazaFloatingCartBar extends StatelessWidget {
  const TazaFloatingCartBar({
    super.key,
    this.pillKey = const Key('floating_cart_pill'),
    this.wrapperKey,
    this.isFlyTarget = false,
    this.compact = false,
    this.showSubtotal = true,
    this.onTap,
  });

  final Key pillKey;
  final Key? wrapperKey;
  final bool isFlyTarget;
  final bool compact;
  final bool showSubtotal;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final state = AppStateScope.of(context);
    final hasCart = state.cartItemCount > 0;

    return AnimatedSwitcher(
      duration: const Duration(milliseconds: 280),
      switchInCurve: Curves.easeOutBack,
      switchOutCurve: Curves.easeInCubic,
      transitionBuilder: (child, anim) => SlideTransition(
        position: Tween<Offset>(
          begin: const Offset(0, 0.45),
          end: Offset.zero,
        ).animate(anim),
        child: FadeTransition(opacity: anim, child: child),
      ),
      child: hasCart
          ? _EmeraldCartPill(
              key: wrapperKey ?? const ValueKey('taza_floating_cart_active'),
              pillKey: pillKey,
              cartItems: state.cartItems,
              itemCount: state.cartItemCount,
              subtotalPaise: state.cartSubtotalPaise,
              badgePulse: state.cartBadgePulse,
              isFlyTarget: isFlyTarget,
              compact: compact,
              showSubtotal: showSubtotal,
              onTap: onTap ??
                  () {
                    HapticFeedback.lightImpact();
                    Navigator.of(context).push(
                      TazaPageRoute<void>(
                        builder: (_) =>
                            const CartCheckoutScreen(isStandalone: true),
                      ),
                    );
                  },
            )
          : const SizedBox.shrink(key: ValueKey('taza_floating_cart_empty')),
    );
  }
}

class _EmeraldCartPill extends StatelessWidget {
  const _EmeraldCartPill({
    super.key,
    required this.pillKey,
    required this.cartItems,
    required this.itemCount,
    required this.subtotalPaise,
    required this.badgePulse,
    required this.isFlyTarget,
    required this.compact,
    required this.showSubtotal,
    required this.onTap,
  });

  final Key pillKey;
  final List<CartItem> cartItems;
  final int itemCount;
  final int subtotalPaise;
  final ValueNotifier<int> badgePulse;
  final bool isFlyTarget;
  final bool compact;
  final bool showSubtotal;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final previewItems = cartItems.take(3).toList();
    final thumbSize = compact ? 28.0 : 32.0;
    final thumbOverlap = previewItems.length > 1 ? (compact ? 14.0 : 16.0) : 0.0;
    final thumbStripWidth =
        thumbSize + (previewItems.length - 1).clamp(0, 2) * thumbOverlap;

    return ValueListenableBuilder<int>(
      valueListenable: badgePulse,
      builder: (context, pulseTick, _) {
        return TweenAnimationBuilder<double>(
          key: ValueKey('emerald_cart_pulse_$pulseTick'),
          duration: const Duration(milliseconds: 280),
          curve: Curves.easeOutBack,
          tween: Tween(begin: pulseTick == 0 ? 1.0 : 1.06, end: 1.0),
          builder: (context, scale, child) =>
              Transform.scale(scale: scale, child: child),
          child: Center(
            child: GestureDetector(
              key: isFlyTarget ? FlyToCartAnimator.cartTargetKey : null,
              onTap: onTap,
              child: Container(
                key: pillKey,
                height: compact ? 48 : 54,
                constraints: BoxConstraints(
                  minWidth: compact ? 186 : 230,
                  maxWidth: compact ? 290 : 380,
                ),
                padding: EdgeInsets.symmetric(
                  horizontal: compact ? 8 : 10,
                ),
                decoration: BoxDecoration(
                  color: TazaColors.emeraldCart,
                  borderRadius: BorderRadius.circular(99),
                  border: Border.all(
                    color: Colors.white.withValues(alpha: 0.22),
                    width: 1,
                  ),
                  boxShadow: [
                    BoxShadow(
                      color: TazaColors.emeraldCart.withValues(alpha: 0.42),
                      blurRadius: 20,
                      offset: const Offset(0, 8),
                    ),
                  ],
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (previewItems.isNotEmpty) ...[
                      SizedBox(
                        width: thumbStripWidth,
                        height: thumbSize,
                        child: Stack(
                          children: [
                            for (var i = 0; i < previewItems.length; i++)
                              Positioned(
                                left: i * thumbOverlap,
                                child: TweenAnimationBuilder<double>(
                                  key: ValueKey(
                                    'cart_thumb_${previewItems[i].item.id}',
                                  ),
                                  duration: const Duration(milliseconds: 260),
                                  curve: Curves.easeOutBack,
                                  tween: Tween(begin: 0.72, end: 1.0),
                                  builder: (context, s, child) =>
                                      Transform.scale(scale: s, child: child),
                                  child: Container(
                                    width: thumbSize,
                                    height: thumbSize,
                                    decoration: BoxDecoration(
                                      color: Colors.white,
                                      shape: BoxShape.circle,
                                      border: Border.all(
                                        color: TazaColors.emeraldCart,
                                        width: 1.8,
                                      ),
                                    ),
                                    clipBehavior: Clip.antiAlias,
                                    child: NetworkProductImage(
                                      imageUrl: previewItems[i].item.imageUrl,
                                      fit: BoxFit.contain,
                                      padding: const EdgeInsets.all(2),
                                      borderRadius: BorderRadius.circular(99),
                                      backgroundColor: Colors.white,
                                    ),
                                  ),
                                ),
                              ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 9),
                    ],
                    Flexible(
                      child: Column(
                        mainAxisAlignment: MainAxisAlignment.center,
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          if (showSubtotal) ...[
                            TazaAnimatedCountFlip(
                              valueKey: ValueKey('emerald_count_$itemCount'),
                              child: Align(
                                alignment: Alignment.centerLeft,
                                child: Text(
                                  '$itemCount ${itemCount == 1 ? 'item' : 'items'}',
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: TazaType.eta(
                                    size: compact ? 10.5 : 11.5,
                                    color: Colors.white.withValues(alpha: 0.90),
                                    weight: FontWeight.w600,
                                  ),
                                ),
                              ),
                            ),
                            TazaAnimatedCountFlip(
                              valueKey: ValueKey('emerald_total_$subtotalPaise'),
                              child: Align(
                                alignment: Alignment.centerLeft,
                                child: FittedBox(
                                  fit: BoxFit.scaleDown,
                                  alignment: Alignment.centerLeft,
                                  child: Text(
                                    formatPaise(subtotalPaise),
                                    maxLines: 1,
                                    style: TazaType.price(
                                      size: compact ? 13 : 14.5,
                                      color: Colors.white,
                                      weight: FontWeight.w800,
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ] else ...[
                            Text(
                              'View cart',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontFamily: AppTheme.fontFamily,
                                fontSize: compact ? 13 : 14,
                                fontWeight: FontWeight.w800,
                                color: Colors.white,
                                height: 1.1,
                              ),
                            ),
                            const SizedBox(height: 1),
                            TazaAnimatedCountFlip(
                              valueKey: ValueKey('emerald_count_$itemCount'),
                              child: Text(
                                '$itemCount ${itemCount == 1 ? 'item' : 'items'}',
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TazaType.eta(
                                  size: compact ? 10.5 : 11.5,
                                  color: Colors.white.withValues(alpha: 0.92),
                                  weight: FontWeight.w600,
                                ),
                              ),
                            ),
                          ],
                        ],
                      ),
                    ),
                    if (showSubtotal) ...[
                      Container(
                        width: 1,
                        height: 20,
                        margin: const EdgeInsets.symmetric(horizontal: 8),
                        color: Colors.white.withValues(alpha: 0.30),
                      ),
                      Text(
                        'View cart',
                        maxLines: 1,
                        style: TextStyle(
                          fontFamily: AppTheme.fontFamily,
                          fontSize: compact ? 12.5 : 13.5,
                          fontWeight: FontWeight.w800,
                          color: Colors.white,
                        ),
                      ),
                      const SizedBox(width: 6),
                    ] else
                      const SizedBox(width: 10),
                    Container(
                      width: compact ? 28 : 30,
                      height: compact ? 28 : 30,
                      decoration: BoxDecoration(
                        color: Colors.white.withValues(alpha: 0.18),
                        shape: BoxShape.circle,
                      ),
                      child: const Icon(
                        Icons.arrow_forward_rounded,
                        color: Colors.white,
                        size: 16,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}
