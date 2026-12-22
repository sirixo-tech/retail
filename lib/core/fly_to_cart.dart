import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'theme.dart';

/// Launches a quick-commerce parabolic fly-to-cart particle from a tapped
/// `+ ADD` button toward the floating Cart FAB (or bottom-center target).
class FlyToCartAnimator {
  FlyToCartAnimator._();

  static final GlobalKey cartTargetKey = GlobalKey(debugLabel: 'floatingCartFab');

  static void launch(
    BuildContext context, {
    required GlobalKey sourceKey,
    Color accentColor = AppColors.brandOrange,
    VoidCallback? onLanded,
  }) {
    HapticFeedback.lightImpact();

    final overlay = Overlay.maybeOf(context);
    final sourceBox = sourceKey.currentContext?.findRenderObject() as RenderBox?;
    if (overlay == null || sourceBox == null || !sourceBox.hasSize) {
      onLanded?.call();
      return;
    }

    final start = sourceBox.localToGlobal(
      Offset(sourceBox.size.width / 2, sourceBox.size.height / 2),
    );

    Offset end;
    final targetBox =
        cartTargetKey.currentContext?.findRenderObject() as RenderBox?;
    if (targetBox != null && targetBox.hasSize) {
      end = targetBox.localToGlobal(
        Offset(targetBox.size.width / 2, targetBox.size.height / 2),
      );
    } else {
      final size = MediaQuery.of(context).size;
      end = Offset(size.width / 2, size.height - 46);
    }

    late OverlayEntry entry;
    entry = OverlayEntry(
      builder: (_) => _FlyingCartParticle(
        start: start,
        end: end,
        color: accentColor,
        onFinished: () {
          entry.remove();
          onLanded?.call();
        },
      ),
    );
    overlay.insert(entry);
  }
}

class _FlyingCartParticle extends StatefulWidget {
  const _FlyingCartParticle({
    required this.start,
    required this.end,
    required this.color,
    required this.onFinished,
  });

  final Offset start;
  final Offset end;
  final Color color;
  final VoidCallback onFinished;

  @override
  State<_FlyingCartParticle> createState() => _FlyingCartParticleState();
}

class _FlyingCartParticleState extends State<_FlyingCartParticle>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller;

  @override
  void initState() {
    super.initState();
    _controller = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 520),
    )
      ..addStatusListener((status) {
        if (status == AnimationStatus.completed) {
          widget.onFinished();
        }
      })
      ..forward();
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final control = Offset(
      (widget.start.dx + widget.end.dx) / 2,
      math.min(widget.start.dy, widget.end.dy) - 96,
    );

    return Positioned.fill(
      child: IgnorePointer(
        child: AnimatedBuilder(
          animation: _controller,
          builder: (context, _) {
            final t = Curves.easeInOutCubic.transform(_controller.value);
            final inv = 1 - t;
            final x = inv * inv * widget.start.dx +
                2 * inv * t * control.dx +
                t * t * widget.end.dx;
            final y = inv * inv * widget.start.dy +
                2 * inv * t * control.dy +
                t * t * widget.end.dy;
            final scale = (1.1 - 0.55 * t).clamp(0.45, 1.15);
            final opacity = t > 0.85 ? ((1 - t) / 0.15).clamp(0.0, 1.0) : 1.0;

            return Stack(
              children: [
                Positioned(
                  left: x - 14,
                  top: y - 14,
                  child: Opacity(
                    opacity: opacity,
                    child: Transform.scale(
                      scale: scale,
                      child: Container(
                        width: 28,
                        height: 28,
                        decoration: BoxDecoration(
                          color: widget.color,
                          shape: BoxShape.circle,
                          boxShadow: [
                            BoxShadow(
                              color: widget.color.withValues(alpha: 0.5),
                              blurRadius: 12,
                              spreadRadius: 1,
                            ),
                          ],
                        ),
                        child: const Icon(
                          Icons.shopping_bag_rounded,
                          color: Colors.white,
                          size: 15,
                        ),
                      ),
                    ),
                  ),
                ),
              ],
            );
          },
        ),
      ),
    );
  }
}
