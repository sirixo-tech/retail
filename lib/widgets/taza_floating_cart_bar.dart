import 'dart:math' as math;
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

/// Compact Blinkit-style floating emerald (`#16803C`) `View cart` pill shared
/// across `MainShell`, `StorefrontScreen`, `GlobalSearchScreen`,
/// `WishlistScreen`, `InstamartProductSheet`, and `ProductDetailScreen`.
///
/// Features:
/// - Snug compact centered proportions (`height: 46`, `minWidth: 164`, `maxWidth: 236`)
/// - Overlapping circular product thumbnails (spring pop-in, up to 3, `28px`)
/// - Stacked `"View cart"` + `"1 item · ₹120"` with animated count/price flip
/// - Luminous 1.8s rotating `SweepGradient` neon/white-mint glowing border tracer,
///   pulsing emerald halo, and subtle micro-bounce on every add-to-cart (`badgePulse`)
/// - Bounded finite animation (never leaves an infinite ticker running in tests!)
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
      duration: const Duration(milliseconds: 260),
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

class _EmeraldCartPill extends StatefulWidget {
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
  State<_EmeraldCartPill> createState() => _EmeraldCartPillState();
}

class _EmeraldCartPillState extends State<_EmeraldCartPill>
    with SingleTickerProviderStateMixin {
  late final AnimationController _glowCtrl;
  int _lastPulseSeen = 0;

  @override
  void initState() {
    super.initState();
    _glowCtrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1800),
    );
    _lastPulseSeen = widget.badgePulse.value;
    widget.badgePulse.addListener(_onBadgePulseChanged);
    // Fire a crisp bounded entrance glow burst when newly revealed after adding an item.
    if (_lastPulseSeen > 0 && !tazaIsTestBinding()) {
      _glowCtrl.forward(from: 0.0);
    }
  }

  @override
  void didUpdateWidget(covariant _EmeraldCartPill oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.badgePulse != widget.badgePulse) {
      oldWidget.badgePulse.removeListener(_onBadgePulseChanged);
      _lastPulseSeen = widget.badgePulse.value;
      widget.badgePulse.addListener(_onBadgePulseChanged);
    }
  }

  void _onBadgePulseChanged() {
    final next = widget.badgePulse.value;
    if (next == _lastPulseSeen) return;
    _lastPulseSeen = next;
    if (!mounted) return;
    // Bounded 1.8s luminous border tracer + halo pulse — completes cleanly without hanging pumpAndSettle.
    _glowCtrl.forward(from: 0.0);
  }

  @override
  void dispose() {
    widget.badgePulse.removeListener(_onBadgePulseChanged);
    _glowCtrl.dispose();
    super.dispose();
  }

  double _burstEnvelope(double t) {
    if (t <= 0.0 || t >= 1.0) return 0.0;
    if (t < 0.12) {
      return Curves.easeOut.transform(t / 0.12);
    }
    if (t > 0.72) {
      return 1.0 - Curves.easeIn.transform((t - 0.72) / 0.28);
    }
    return 1.0;
  }

  double _bounceScale(double t) {
    if (t <= 0.0 || t >= 0.22) return 1.0;
    final phase = t / 0.22; // ~396ms micro-bounce
    return 1.0 + 0.055 * math.sin(phase * math.pi);
  }

  @override
  Widget build(BuildContext context) {
    final previewItems = widget.cartItems.take(3).toList();
    final thumbSize = widget.compact ? 25.0 : 28.0;
    final thumbOverlap =
        previewItems.length > 1 ? (widget.compact ? 11.5 : 13.0) : 0.0;
    final thumbStripWidth =
        thumbSize + (previewItems.length - 1).clamp(0, 2) * thumbOverlap;

    final pillHeight = widget.compact ? 42.0 : 46.0;
    final minW = widget.compact ? 148.0 : 164.0;
    final maxW = widget.compact ? 212.0 : 236.0;
    final chevronSize = widget.compact ? 24.0 : 26.0;
    final itemCountLabel =
        '${widget.itemCount} ${widget.itemCount == 1 ? 'item' : 'items'}';
    final metaStyle = TazaType.eta(
      size: widget.compact ? 10.5 : 11,
      color: Colors.white.withValues(alpha: 0.92),
      weight: FontWeight.w600,
    ).copyWith(height: 1.15);

    return AnimatedBuilder(
      animation: _glowCtrl,
      builder: (context, child) {
        final t = _glowCtrl.value;
        final isAnimating = _glowCtrl.isAnimating && t > 0.0 && t < 1.0;
        final envelope = isAnimating ? _burstEnvelope(t) : 0.0;
        final scale = isAnimating ? _bounceScale(t) : 1.0;

        return Transform.scale(
          scale: scale,
          child: Center(
            child: GestureDetector(
              key: widget.isFlyTarget ? FlyToCartAnimator.cartTargetKey : null,
              onTap: widget.onTap,
              child: CustomPaint(
                key: const Key('floating_cart_glow_painter'),
                foregroundPainter: _GlowingPillBorderPainter(
                  progress: t,
                  intensity: envelope,
                ),
                child: Container(
                  key: widget.pillKey,
                  height: pillHeight,
                  constraints: BoxConstraints(
                    minWidth: minW,
                    maxWidth: maxW,
                  ),
                  padding: EdgeInsets.fromLTRB(
                    widget.compact ? 5 : 6,
                    widget.compact ? 4 : 5,
                    widget.compact ? 8 : 10,
                    widget.compact ? 4 : 5,
                  ),
                  decoration: BoxDecoration(
                    gradient: const LinearGradient(
                      begin: Alignment.topLeft,
                      end: Alignment.bottomRight,
                      colors: [
                        Color(0xFF198A42),
                        TazaColors.emeraldCart,
                      ],
                    ),
                    borderRadius: BorderRadius.circular(99),
                    border: Border.all(
                      color: Color.lerp(
                        Colors.white.withValues(alpha: 0.28),
                        const Color(0xFFA7F3D0),
                        envelope,
                      )!,
                      width: 1.15,
                    ),
                    boxShadow: [
                      BoxShadow(
                        color: TazaColors.emeraldCart.withValues(
                          alpha: 0.34 + 0.18 * envelope,
                        ),
                        blurRadius: 14 + 10 * envelope,
                        spreadRadius: 0.5 + 1.8 * envelope,
                        offset: const Offset(0, 6),
                      ),
                      BoxShadow(
                        color: const Color(0xFF6EE7B7).withValues(
                          alpha: 0.16 + 0.42 * envelope,
                        ),
                        blurRadius: 8 + 12 * envelope,
                        spreadRadius: 0.2 + 1.2 * envelope,
                      ),
                    ],
                  ),
                  child: child,
                ),
              ),
            ),
          ),
        );
      },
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
                        duration: const Duration(milliseconds: 240),
                        curve: Curves.easeOutBack,
                        tween: Tween(begin: 0.72, end: 1.0),
                        builder: (context, s, c) =>
                            Transform.scale(scale: s, child: c),
                        child: Container(
                          width: thumbSize,
                          height: thumbSize,
                          decoration: BoxDecoration(
                            color: Colors.white,
                            shape: BoxShape.circle,
                            border: Border.all(
                              color: TazaColors.emeraldCart,
                              width: 1.6,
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
            const SizedBox(width: 8),
          ],
          Flexible(
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'View cart',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TazaType.button(
                    size: widget.compact ? 12 : 13,
                    color: Colors.white,
                    weight: FontWeight.w800,
                  ).copyWith(height: 1.1, letterSpacing: -0.2),
                ),
                const SizedBox(height: 1),
                TazaAnimatedCountFlip(
                  valueKey: ValueKey(
                    'emerald_meta_${widget.itemCount}_${widget.subtotalPaise}',
                  ),
                  child: Align(
                    alignment: Alignment.centerLeft,
                    child: FittedBox(
                      fit: BoxFit.scaleDown,
                      alignment: Alignment.centerLeft,
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(
                            itemCountLabel,
                            maxLines: 1,
                            style: metaStyle,
                          ),
                          if (widget.showSubtotal) ...[
                            Text(' · ', maxLines: 1, style: metaStyle),
                            Text(
                              formatPaise(widget.subtotalPaise),
                              maxLines: 1,
                              style: metaStyle.copyWith(
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                          ],
                        ],
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(width: 8),
          Container(
            width: chevronSize,
            height: chevronSize,
            decoration: BoxDecoration(
              color: Colors.white.withValues(alpha: 0.20),
              shape: BoxShape.circle,
            ),
            alignment: Alignment.center,
            child: Icon(
              Icons.chevron_right_rounded,
              color: Colors.white,
              size: widget.compact ? 16 : 18,
            ),
          ),
        ],
      ),
    );
  }
}

/// Paints a soft idle luminescent top-edge rim and, when triggered by an
/// add-to-cart pulse, a smooth rotating neon-mint/white `SweepGradient` border
/// tracer around the stadium pill silhouette.
class _GlowingPillBorderPainter extends CustomPainter {
  const _GlowingPillBorderPainter({
    required this.progress,
    required this.intensity,
  });

  final double progress;
  final double intensity;

  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty) return;
    final rect = Offset.zero & size;
    final radius = Radius.circular(size.height / 2);
    final rrect = RRect.fromRectAndRadius(rect.deflate(0.75), radius);

    // Subtle static luminescent rim sheen when active cart is idle
    final rimPaint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.1
      ..shader = LinearGradient(
        begin: Alignment.topCenter,
        end: Alignment.bottomCenter,
        colors: [
          Colors.white.withValues(alpha: 0.34),
          const Color(0xFF6EE7B7).withValues(alpha: 0.16),
          Colors.white.withValues(alpha: 0.08),
        ],
      ).createShader(rect);
    canvas.drawRRect(rrect, rimPaint);

    if (intensity <= 0.005) return;

    // Two smooth rotations over the 1.8s add-to-cart glow burst
    final angle = progress * math.pi * 4.0;
    final sweep = SweepGradient(
      transform: GradientRotation(angle),
      colors: [
        Colors.transparent,
        const Color(0xFF34D399).withValues(alpha: 0.55 * intensity),
        const Color(0xFFA7F3D0).withValues(alpha: 0.92 * intensity),
        Colors.white.withValues(alpha: 1.0 * intensity),
        const Color(0xFF6EE7B7).withValues(alpha: 0.72 * intensity),
        Colors.transparent,
        Colors.transparent,
      ],
      stops: const [0.0, 0.12, 0.22, 0.28, 0.36, 0.50, 1.0],
    ).createShader(rect);

    // Outer diffused neon halo along the traced arc
    final haloPaint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 3.6
      ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 4.5)
      ..shader = sweep;
    canvas.drawRRect(rrect, haloPaint);

    // Razor-crisp bright tracer beam along the border
    final tracerPaint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2.0
      ..shader = sweep;
    canvas.drawRRect(rrect, tracerPaint);
  }

  @override
  bool shouldRepaint(covariant _GlowingPillBorderPainter oldDelegate) {
    return oldDelegate.progress != progress ||
        oldDelegate.intensity != intensity;
  }
}
