import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/theme.dart';
import '../../state/app_state.dart';
import '../../widgets/common_widgets.dart';
import '../../widgets/taza_animations.dart';
import 'live_tracking_screen.dart';

/// Screen 10 (Reference Image 10): Taza Warm-Cream Order Confirmed Celebration.
/// - Warm cream `#FAF8F4` canvas + warm confetti particles in burnt-orange, mint & gold
/// - Spring-animated mint-bordered circle with crisp espresso checkmark
/// - `Order Confirmed!` + Order number + Token + Delivery OTP pill (if present)
/// - `ESTIMATED ARRIVAL` bold card with blush lightning icon & Home address
/// - `Order Status` timeline (never exposing internal warehouse/dark-store names!)
/// - Compact item thumbnails strip (`X items · ₹...`)
/// - Burnt-orange `Track Live Order` + crisp white outlined `Back to Home` + clean back button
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

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final state = AppStateScope.maybeOf(context);
    final order = widget.order;
    final tokenText = order.tokenDisplay ??
        '#${order.number.isNotEmpty ? order.number.split('-').last : order.id}';
    final etaText = (order.estimatedDeliveryLabel?.trim().isNotEmpty == true)
        ? order.estimatedDeliveryLabel!.trim()
        : (formatEtaOrNull(
              state?.activeStoreDetail?.store.etaMinutes ??
                  state?.activeStore?.etaMinutes,
              fallbackLabel: state?.activeStoreDetail?.deliveryPromiseLabel ??
                  state?.activeStore?.deliveryPromiseLabel,
            ) ??
            order.displayStatus);
    final addressLabel = state?.activeAddress?.label ?? 'Delivery Address';
    final addressLine = order.deliveryAddress ??
        state?.activeAddress?.formattedLine ??
        'Your selected delivery address';
    final paymentLabel = order.paymentMethod.toLowerCase() == 'cod'
        ? 'Pay on Delivery'
        : 'Paid ${formatPaise(order.totalPaise)} via ${order.paymentMethod.toUpperCase()}';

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
                // Clean Back Button Top Row
                Align(
                  alignment: Alignment.centerLeft,
                  child: IconButton(
                    onPressed: _goHome,
                    icon: Icon(Icons.arrow_back_rounded, color: taza.ink),
                  ),
                ),

                Expanded(
                  child: SingleChildScrollView(
                    padding: const EdgeInsets.fromLTRB(16, 4, 16, 20),
                    child: Column(
                      children: [
                        // Spring-animated Mint-Bordered Check Circle (Image 10)
                        ScaleTransition(
                          scale: _checkCtrl
                              .drive(CurveTween(curve: Curves.elasticOut)),
                          child: Container(
                            width: 78,
                            height: 78,
                            decoration: BoxDecoration(
                              color: taza.mintBg,
                              shape: BoxShape.circle,
                              border: Border.all(
                                color: taza.mintBorder,
                                width: 1.8,
                              ),
                            ),
                            alignment: Alignment.center,
                            child: Container(
                              width: 34,
                              height: 34,
                              decoration: BoxDecoration(
                                color: taza.ink,
                                shape: BoxShape.circle,
                              ),
                              child: Icon(
                                Icons.check_rounded,
                                color: taza.surface,
                                size: 20,
                              ),
                            ),
                          ),
                        ),

                        const SizedBox(height: 14),
                        Text(
                          'Order Confirmed!',
                          style: TazaType.sectionTitle(size: 25, color: taza.ink),
                        ),
                        const SizedBox(height: 6),
                        Text(
                          'Order #${order.number} · $paymentLabel',
                          textAlign: TextAlign.center,
                          style: TazaType.eta(
                            size: 13.5,
                            color: taza.inkMuted,
                            weight: FontWeight.w500,
                          ),
                        ),

                        const SizedBox(height: 18),

                        // ESTIMATED ARRIVAL Card (Image 10)
                        Container(
                          width: double.infinity,
                          padding: const EdgeInsets.all(16),
                          decoration: BoxDecoration(
                            color: taza.surface,
                            borderRadius: BorderRadius.circular(16),
                            border: Border.all(color: taza.border),
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                children: [
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Text(
                                          'ESTIMATED ARRIVAL',
                                          style: TextStyle(
                                            fontFamily: AppTheme.fontFamily,
                                            fontSize: 10.5,
                                            fontWeight: FontWeight.w800,
                                            letterSpacing: 0.7,
                                            color: taza.isDark
                                                ? taza.brand
                                                : taza.cocoa,
                                          ),
                                        ),
                                        const SizedBox(height: 4),
                                        Text(
                                          etaText,
                                          maxLines: 2,
                                          overflow: TextOverflow.ellipsis,
                                          style: TazaType.price(
                                            size: 24,
                                            color: taza.ink,
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                  Container(
                                    width: 48,
                                    height: 48,
                                    decoration: BoxDecoration(
                                      color: taza.peachSoft,
                                      borderRadius: BorderRadius.circular(14),
                                    ),
                                    child: Icon(
                                      Icons.bolt_rounded,
                                      color: taza.isDark ? taza.brand : taza.cocoa,
                                      size: 26,
                                    ),
                                  ),
                                ],
                              ),
                              const SizedBox(height: 12),
                              Divider(height: 1, color: taza.border),
                              const SizedBox(height: 12),
                              Row(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Icon(
                                    Icons.home_outlined,
                                    size: 18,
                                    color: taza.cocoa,
                                  ),
                                  const SizedBox(width: 10),
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Text(
                                          addressLabel,
                                          style: TextStyle(
                                            fontWeight: FontWeight.w800,
                                            fontSize: 13.5,
                                            color: taza.ink,
                                          ),
                                        ),
                                        const SizedBox(height: 2),
                                        Text(
                                          addressLine,
                                          maxLines: 2,
                                          overflow: TextOverflow.ellipsis,
                                          style: TextStyle(
                                            fontSize: 12.5,
                                            color: taza.inkMuted,
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                ],
                              ),
                              if (order.deliveryOtp != null &&
                                  order.deliveryOtp!.isNotEmpty) ...[
                                const SizedBox(height: 12),
                                Container(
                                  width: double.infinity,
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 12,
                                    vertical: 9,
                                  ),
                                  decoration: BoxDecoration(
                                    color: taza.highlightTile,
                                    borderRadius: BorderRadius.circular(10),
                                    border: Border.all(color: taza.border),
                                  ),
                                  child: Row(
                                    children: [
                                      Text(
                                        'Token $tokenText · Delivery PIN',
                                        style: TextStyle(
                                          fontSize: 12,
                                          fontWeight: FontWeight.w700,
                                          color: taza.inkMuted,
                                        ),
                                      ),
                                      const Spacer(),
                                      Text(
                                        order.deliveryOtp!,
                                        key: const Key('celebration_delivery_otp'),
                                        style: TazaType.pin(
                                          size: 15,
                                          color: taza.ink,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              ],
                            ],
                          ),
                        ),

                        const SizedBox(height: 14),

                        // Order Status Timeline Card (NO internal dark-store/warehouse labels!)
                        Container(
                          width: double.infinity,
                          padding: const EdgeInsets.all(16),
                          decoration: BoxDecoration(
                            color: taza.surface,
                            borderRadius: BorderRadius.circular(16),
                            border: Border.all(color: taza.border),
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                'Order Status',
                                style: TazaType.sectionTitle(
                                    size: 15.5, color: taza.ink),
                              ),
                              const SizedBox(height: 14),
                              _TimelineStep(
                                icon: Icons.check_rounded,
                                title: 'Order placed',
                                subtitle: 'Received just now · Token $tokenText',
                                state: _StepVisualState.completed,
                              ),
                              const SizedBox(height: 12),
                              _TimelineStep(
                                icon: Icons.inventory_2_outlined,
                                title: 'Packing your items',
                                subtitle: order.storeName,
                                state: _StepVisualState.current,
                              ),
                              const SizedBox(height: 12),
                              const _TimelineStep(
                                icon: Icons.two_wheeler_outlined,
                                title: 'Out for delivery',
                                subtitle: 'Rider will be assigned shortly',
                                state: _StepVisualState.upcoming,
                              ),
                            ],
                          ),
                        ),

                        const SizedBox(height: 14),

                        // Compact Item Thumbnails Strip (Image 10)
                        Container(
                          width: double.infinity,
                          padding: const EdgeInsets.all(14),
                          decoration: BoxDecoration(
                            color: taza.surface,
                            borderRadius: BorderRadius.circular(16),
                            border: Border.all(color: taza.border),
                          ),
                          child: Row(
                            children: [
                              if (order.lines.isNotEmpty)
                                Row(
                                  children: order.lines
                                      .take(3)
                                      .map(
                                        (l) => Padding(
                                          padding: const EdgeInsets.only(right: 8),
                                          child: NetworkProductImage(
                                            imageUrl: l.imageUrl,
                                            width: 44,
                                            height: 44,
                                            padding: const EdgeInsets.all(4),
                                            borderRadius:
                                                BorderRadius.circular(10),
                                            backgroundColor: taza.pedestal,
                                          ),
                                        ),
                                      )
                                      .toList(),
                                )
                              else
                                Container(
                                  width: 44,
                                  height: 44,
                                  decoration: BoxDecoration(
                                    color: taza.pedestal,
                                    borderRadius: BorderRadius.circular(10),
                                  ),
                                  child: Icon(
                                    Icons.shopping_bag_outlined,
                                    color: taza.inkMuted,
                                    size: 20,
                                  ),
                                ),
                              const SizedBox(width: 10),
                              Expanded(
                                child: Text(
                                  '${order.itemCount} ${order.itemCount == 1 ? 'item' : 'items'} · ${formatPaise(order.totalPaise)}',
                                  textAlign: TextAlign.end,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style:
                                      TazaType.price(size: 14.5, color: taza.ink),
                                ),
                              ),
                            ],
                          ),
                        ),

                        const SizedBox(height: 22),

                        // Primary Burnt-Orange Track Live Order + White Outlined Back to Home
                        SizedBox(
                          width: double.infinity,
                          height: 52,
                          child: FilledButton.icon(
                            key: const Key('celebration_track_live_btn'),
                            onPressed: () {
                              Navigator.of(context).pushReplacement(
                                TazaPageRoute<void>(
                                  builder: (_) => LiveTrackingScreen(
                                    orderNumber: order.number,
                                    trackingToken: order.trackingToken,
                                    initialSummary: order,
                                  ),
                                ),
                              );
                            },
                            icon: const Icon(Icons.location_on_outlined, size: 19),
                            label: const Text('Track Live Order'),
                          ),
                        ),
                        const SizedBox(height: 10),
                        SizedBox(
                          width: double.infinity,
                          height: 50,
                          child: OutlinedButton(
                            onPressed: _goHome,
                            style: OutlinedButton.styleFrom(
                              backgroundColor: taza.surface,
                              foregroundColor: taza.ink,
                              side: BorderSide(color: taza.border),
                            ),
                            child: const Text('Back to Home'),
                          ),
                        ),
                      ],
                    ),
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

enum _StepVisualState { completed, current, upcoming }

class _TimelineStep extends StatelessWidget {
  const _TimelineStep({
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.state,
  });

  final IconData icon;
  final String title;
  final String subtitle;
  final _StepVisualState state;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final bg = switch (state) {
      _StepVisualState.completed => taza.mintBg,
      _StepVisualState.current => taza.peachSoft,
      _StepVisualState.upcoming => taza.highlightTile,
    };
    final border = switch (state) {
      _StepVisualState.completed => taza.mintBorder,
      _StepVisualState.current => taza.brand,
      _StepVisualState.upcoming => taza.border,
    };
    final iconColor = switch (state) {
      _StepVisualState.completed => taza.mintText,
      _StepVisualState.current => taza.brand,
      _StepVisualState.upcoming => taza.inkMuted,
    };

    return Row(
      children: [
        Container(
          width: 34,
          height: 34,
          decoration: BoxDecoration(
            color: bg,
            shape: BoxShape.circle,
            border: Border.all(color: border, width: 1.2),
          ),
          child: Icon(icon, size: 17, color: iconColor),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                title,
                style: TextStyle(
                  fontFamily: AppTheme.fontFamily,
                  fontSize: 13.5,
                  fontWeight: state == _StepVisualState.upcoming
                      ? FontWeight.w500
                      : FontWeight.w800,
                  color: state == _StepVisualState.current
                      ? (taza.isDark ? taza.brand : taza.cocoa)
                      : (state == _StepVisualState.upcoming
                          ? taza.inkMuted
                          : taza.ink),
                ),
              ),
              Text(
                subtitle,
                style: TextStyle(fontSize: 12, color: taza.inkMuted),
              ),
            ],
          ),
        ),
      ],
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
