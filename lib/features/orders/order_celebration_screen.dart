import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../core/models.dart';
import '../../core/theme.dart';
import '../../widgets/taza_animations.dart';
import 'live_tracking_screen.dart';

/// Simplified Order Confirmed Celebration Screen (parity with Web Storefront):
/// - Single clean top-left back icon button
/// - Warm cream `#FAF8F4` canvas + warm confetti particles in burnt-orange, mint & gold
/// - Spring-animated mint-bordered circle with crisp espresso checkmark + `Order Confirmed!`
/// - Prominent Delivery OTP card right beneath confirmation message (when OTP exists)
/// - Primary burnt-orange `View Order` CTA (navigating to [LiveTrackingScreen]) +
///   subtle `Continue Shopping` link
class OrderCelebrationScreen extends StatefulWidget {
  const OrderCelebrationScreen({
    super.key,
    required this.order,
    this.onContinueShopping,
  });

  final OrderSummary order;
  final VoidCallback? onContinueShopping;

  @override
  State<OrderCelebrationScreen> createState() => _OrderCelebrationScreenState();
}

class _OrderCelebrationScreenState extends State<OrderCelebrationScreen>
    with TickerProviderStateMixin {
  late final AnimationController _confettiCtrl;
  late final AnimationController _checkCtrl;
  late final List<_ConfettiPiece> _pieces;

  @override
  void initState() {
    super.initState();
    HapticFeedback.heavyImpact();

    final rng = math.Random(42);
    const palette = [
      TazaColors.brandBurntOrange,
      TazaColors.mintBorder,
      TazaColors.warmGold,
      TazaColors.cocoaDeep,
      Color(0xFFF4A261),
    ];
    _pieces = List.generate(42, (i) {
      final angle = rng.nextDouble() * math.pi * 2;
      final speed = 80 + rng.nextDouble() * 190;
      return _ConfettiPiece(
        vx: math.cos(angle) * speed,
        vy: math.sin(angle) * speed - 110,
        size: 5 + rng.nextDouble() * 6,
        spin: (rng.nextDouble() - 0.5) * 9,
        color: palette[i % palette.length],
        isCircle: i % 3 == 0,
      );
    });

    _confettiCtrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 2100),
    )..forward();

    _checkCtrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 780),
    )..forward();
  }

  @override
  void dispose() {
    _confettiCtrl.dispose();
    _checkCtrl.dispose();
    super.dispose();
  }

  void _goHome() {
    if (widget.onContinueShopping != null) {
      widget.onContinueShopping!();
    } else {
      Navigator.of(context).popUntil((r) => r.isFirst);
    }
  }

  void _openOrderTracking() {
    final order = widget.order;
    Navigator.of(context).pushReplacement(
      TazaPageRoute<void>(
        builder: (_) => LiveTrackingScreen(
          orderNumber: order.number,
          trackingToken: order.trackingToken,
          initialSummary: order,
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final deliveryOtp = widget.order.deliveryOtp?.trim();
    final hasOtp = deliveryOtp != null && deliveryOtp.isNotEmpty;

    return Scaffold(
      backgroundColor: taza.canvas,
      body: Stack(
        children: [
          // Warm Confetti Burst Canvas
          Positioned.fill(
            child: IgnorePointer(
              child: AnimatedBuilder(
                animation: _confettiCtrl,
                builder: (_, _) => CustomPaint(
                  key: const Key('celebration_confetti_canvas'),
                  painter: _ConfettiPainter(
                    pieces: _pieces,
                    progress: _confettiCtrl.value,
                  ),
                ),
              ),
            ),
          ),

          SafeArea(
            child: Column(
              children: [
                // Single Clean Top-Left Back Button
                Align(
                  alignment: Alignment.centerLeft,
                  child: IconButton(
                    key: const Key('celebration_back_btn'),
                    onPressed: _goHome,
                    tooltip: 'Back',
                    icon: Icon(Icons.arrow_back_rounded, color: taza.ink),
                  ),
                ),

                Expanded(
                  child: LayoutBuilder(
                    builder: (context, constraints) {
                      return SingleChildScrollView(
                        padding: const EdgeInsets.fromLTRB(24, 12, 24, 28),
                        child: ConstrainedBox(
                          constraints: BoxConstraints(
                            minHeight: (constraints.maxHeight - 40).clamp(0, double.infinity),
                          ),
                          child: Center(
                            child: ConstrainedBox(
                              constraints: const BoxConstraints(maxWidth: 420),
                              child: Column(
                                mainAxisAlignment: MainAxisAlignment.center,
                                children: [
                                  // Spring-animated Mint-Bordered Check Circle
                                  ScaleTransition(
                                    scale: _checkCtrl.drive(
                                      CurveTween(curve: Curves.elasticOut),
                                    ),
                                    child: Container(
                                      width: 84,
                                      height: 84,
                                      decoration: BoxDecoration(
                                        color: taza.mintBg,
                                        shape: BoxShape.circle,
                                        border: Border.all(
                                          color: taza.mintBorder,
                                          width: 2,
                                        ),
                                      ),
                                      alignment: Alignment.center,
                                      child: Container(
                                        width: 38,
                                        height: 38,
                                        decoration: BoxDecoration(
                                          color: taza.ink,
                                          shape: BoxShape.circle,
                                        ),
                                        child: Icon(
                                          Icons.check_rounded,
                                          color: taza.surface,
                                          size: 22,
                                        ),
                                      ),
                                    ),
                                  ),

                                  const SizedBox(height: 20),
                                  Text(
                                    'Order Confirmed!',
                                    textAlign: TextAlign.center,
                                    style: TazaType.sectionTitle(
                                      size: 26,
                                      color: taza.ink,
                                    ),
                                  ),
                                  const SizedBox(height: 8),
                                  Text(
                                    'Thank you for your order. We are preparing your items now.',
                                    textAlign: TextAlign.center,
                                    style: TazaType.eta(
                                      size: 14,
                                      color: taza.inkMuted,
                                      weight: FontWeight.w500,
                                    ),
                                  ),

                                  // Prominent Delivery OTP Card (when OTP exists)
                                  if (hasOtp) ...[
                                    const SizedBox(height: 24),
                                    Container(
                                      key: const Key('celebration_delivery_otp_card'),
                                      width: double.infinity,
                                      padding: const EdgeInsets.symmetric(
                                        horizontal: 20,
                                        vertical: 18,
                                      ),
                                      decoration: BoxDecoration(
                                        color: taza.surface,
                                        borderRadius: BorderRadius.circular(18),
                                        border: Border.all(color: taza.border),
                                      ),
                                      child: Column(
                                        children: [
                                          Row(
                                            mainAxisAlignment:
                                                MainAxisAlignment.center,
                                            children: [
                                              Icon(
                                                Icons.verified_user_outlined,
                                                size: 16,
                                                color: taza.isDark
                                                    ? taza.brand
                                                    : taza.cocoa,
                                              ),
                                              const SizedBox(width: 6),
                                              Text(
                                                'DELIVERY OTP',
                                                style: TextStyle(
                                                  fontFamily: AppTheme.fontFamily,
                                                  fontSize: 11.5,
                                                  fontWeight: FontWeight.w800,
                                                  letterSpacing: 0.8,
                                                  color: taza.isDark
                                                      ? taza.brand
                                                      : taza.cocoa,
                                                ),
                                              ),
                                            ],
                                          ),
                                          const SizedBox(height: 10),
                                          Container(
                                            padding: const EdgeInsets.symmetric(
                                              horizontal: 22,
                                              vertical: 10,
                                            ),
                                            decoration: BoxDecoration(
                                              color: taza.highlightTile,
                                              borderRadius:
                                                  BorderRadius.circular(12),
                                              border:
                                                  Border.all(color: taza.border),
                                            ),
                                            child: Text(
                                              deliveryOtp,
                                              key: const Key(
                                                'celebration_delivery_otp',
                                              ),
                                              style: TazaType.pin(
                                                size: 26,
                                                color: taza.ink,
                                              ),
                                            ),
                                          ),
                                          const SizedBox(height: 10),
                                          Text(
                                            'Share this PIN with your delivery partner at doorstep',
                                            textAlign: TextAlign.center,
                                            style: TextStyle(
                                              fontFamily: AppTheme.fontFamily,
                                              fontSize: 12.5,
                                              color: taza.inkMuted,
                                            ),
                                          ),
                                        ],
                                      ),
                                    ),
                                  ],

                                  const SizedBox(height: 28),

                                  // Primary View Order CTA -> LiveTrackingScreen
                                  SizedBox(
                                    width: double.infinity,
                                    height: 52,
                                    child: FilledButton.icon(
                                      key: const Key('celebration_track_live_btn'),
                                      onPressed: _openOrderTracking,
                                      icon: const Icon(
                                        Icons.receipt_long_rounded,
                                        size: 19,
                                      ),
                                      label: const Text('View Order'),
                                    ),
                                  ),
                                  const SizedBox(height: 8),

                                  // Subtle Continue Shopping Secondary Link
                                  TextButton(
                                    key: const Key(
                                      'celebration_continue_shopping_btn',
                                    ),
                                    onPressed: _goHome,
                                    style: TextButton.styleFrom(
                                      foregroundColor: taza.inkMuted,
                                      padding: const EdgeInsets.symmetric(
                                        horizontal: 16,
                                        vertical: 10,
                                      ),
                                    ),
                                    child: const Text(
                                      'Continue Shopping',
                                      style: TextStyle(
                                        fontFamily: AppTheme.fontFamily,
                                        fontSize: 14,
                                        fontWeight: FontWeight.w700,
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        ),
                      );
                    },
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _ConfettiPiece {
  const _ConfettiPiece({
    required this.vx,
    required this.vy,
    required this.size,
    required this.spin,
    required this.color,
    required this.isCircle,
  });

  final double vx;
  final double vy;
  final double size;
  final double spin;
  final Color color;
  final bool isCircle;
}

class _ConfettiPainter extends CustomPainter {
  const _ConfettiPainter({required this.pieces, required this.progress});

  final List<_ConfettiPiece> pieces;
  final double progress;

  @override
  void paint(Canvas canvas, Size size) {
    if (progress <= 0 || progress >= 1) return;
    final origin = Offset(size.width / 2, size.height * 0.24);
    final t = progress * 1.85;
    final fade = (1 - progress).clamp(0.0, 1.0);
    final paint = Paint()..style = PaintingStyle.fill;

    for (final p in pieces) {
      final dx = origin.dx + p.vx * t;
      final dy = origin.dy + p.vy * t + 0.5 * 300 * t * t;
      paint.color = p.color.withValues(alpha: fade * 0.85);
      canvas.save();
      canvas.translate(dx, dy);
      canvas.rotate(p.spin * t);
      if (p.isCircle) {
        canvas.drawCircle(Offset.zero, p.size * 0.48, paint);
      } else {
        canvas.drawRRect(
          RRect.fromRectAndRadius(
            Rect.fromCenter(
              center: Offset.zero,
              width: p.size * 1.4,
              height: p.size * 0.65,
            ),
            const Radius.circular(2),
          ),
          paint,
        );
      }
      canvas.restore();
    }
  }

  @override
  bool shouldRepaint(covariant _ConfettiPainter oldDelegate) =>
      oldDelegate.progress != progress;
}
