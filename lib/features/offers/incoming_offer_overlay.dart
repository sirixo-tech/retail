import 'dart:async';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import '../../core/models.dart';
import '../../core/theme.dart';
import '../../widgets/driver_badges.dart';

/// High-contrast Full-Screen Incoming Delivery Offer Alert Overlay.
/// Displays an animated 30-second countdown ring, pickup → dropoff timeline,
/// distance, item count, bold COD Collect / Prepaid pill, and Accept / Skip CTAs.
class IncomingOfferOverlay extends StatefulWidget {
  const IncomingOfferOverlay({
    super.key,
    required this.order,
    required this.onAccept,
    required this.onDecline,
    this.onTimeout,
    this.isBusy = false,
    this.durationSeconds = 30,
  });

  final DeliveryOrder order;
  final VoidCallback onAccept;
  final VoidCallback onDecline;

  /// Fired when the countdown hits 0s so auto-timeout dismisses locally (snooze)
  /// without permanently sending `POST /status` `'declined'`.
  final VoidCallback? onTimeout;
  final bool isBusy;
  final int durationSeconds;

  @override
  State<IncomingOfferOverlay> createState() => _IncomingOfferOverlayState();
}

class _IncomingOfferOverlayState extends State<IncomingOfferOverlay> {
  late int _remaining;
  Timer? _countdownTimer;

  @override
  void initState() {
    super.initState();
    _remaining = widget.durationSeconds;
    _startCountdown();
  }

  @override
  void didUpdateWidget(covariant IncomingOfferOverlay oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.order.id != widget.order.id) {
      _remaining = widget.durationSeconds;
      _startCountdown();
    }
  }

  void _startCountdown() {
    _countdownTimer?.cancel();
    _countdownTimer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (!mounted) {
        timer.cancel();
        return;
      }
      // Pause countdown while an accept/decline request is in-flight (F-57).
      if (widget.isBusy) return;
      if (_remaining <= 1) {
        timer.cancel();
        (widget.onTimeout ?? widget.onDecline)();
      } else {
        setState(() => _remaining -= 1);
      }
    });
  }

  @override
  void dispose() {
    _countdownTimer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    final progress = (_remaining / widget.durationSeconds).clamp(0.0, 1.0);
    final urgent = _remaining <= 10;
    final ringColor = urgent ? DriverColors.danger : DriverColors.brand;

    return Material(
      key: const Key('incoming_offer_overlay'),
      color: Colors.black.withValues(alpha: p.isDark ? 0.8 : 0.72),
      child: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(20),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: Container(
                padding: const EdgeInsets.all(20),
                decoration: BoxDecoration(
                  color: p.surface,
                  borderRadius: BorderRadius.circular(20),
                  border: Border.all(
                    color: urgent ? DriverColors.danger : DriverColors.brand,
                    width: 1.6,
                  ),
                  boxShadow: [
                    BoxShadow(
                      color: Colors.black.withValues(alpha: 0.34),
                      blurRadius: 28,
                      offset: const Offset(0, 14),
                    ),
                  ],
                ),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    // Top header + 30s countdown ring
                    Row(
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Container(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 10,
                                  vertical: 4,
                                ),
                                decoration: BoxDecoration(
                                  color: urgent ? p.dangerBg : p.brandSoft,
                                  borderRadius: BorderRadius.circular(999),
                                ),
                                child: Text(
                                  urgent
                                      ? 'EXPIRING SOON'
                                      : 'NEW DELIVERY OFFER',
                                  style: TextStyle(
                                    fontFamily: DriverType.fontFamily,
                                    fontSize: 11,
                                    fontWeight: FontWeight.w800,
                                    letterSpacing: 0.6,
                                    color: ringColor,
                                  ),
                                ),
                              ),
                              const SizedBox(height: 8),
                              Text(
                                'Order #${widget.order.number}',
                                style: Theme.of(context).textTheme.headlineMedium,
                              ),
                              const SizedBox(height: 4),
                              Text(
                                'Earn ${DriverType.money(widget.order.earningPaise)} · ${widget.order.itemsCountLabel}',
                                style: DriverType.tabular(
                                  fontSize: 13.5,
                                  fontWeight: FontWeight.w700,
                                  color: p.mintInk,
                                ),
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(width: 12),
                        SizedBox(
                          width: 68,
                          height: 68,
                          child: CustomPaint(
                            painter: _CountdownRingPainter(
                              progress: progress,
                              activeColor: ringColor,
                              trackColor: p.border,
                            ),
                            child: Center(
                              child: Text(
                                '${_remaining}s',
                                key: const Key('offer_countdown_text'),
                                style: DriverType.tabular(
                                  fontSize: 18,
                                  fontWeight: FontWeight.w800,
                                  color: ringColor,
                                ),
                              ),
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 16),

                    // Metrics pills + COD / Prepaid badge
                    Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      children: [
                        PaymentModeBadge(order: widget.order),
                        _MetricPill(
                          icon: Icons.route_rounded,
                          label: DriverType.distance(widget.order.distanceKm),
                        ),
                        _MetricPill(
                          icon: Icons.schedule_rounded,
                          label: DriverType.eta(widget.order.etaMinutes),
                        ),
                        _MetricPill(
                          icon: Icons.shopping_bag_outlined,
                          label: widget.order.itemsCountLabel,
                        ),
                      ],
                    ),
                    const SizedBox(height: 16),

                    // Pickup → Dropoff vertical timeline
                    Container(
                      padding: const EdgeInsets.all(14),
                      decoration: BoxDecoration(
                        color: p.surfaceSoft,
                        borderRadius: BorderRadius.circular(14),
                        border: Border.all(color: p.border),
                      ),
                      child: Column(
                        children: [
                          _TimelinePoint(
                            dotColor: p.ink,
                            tag: 'PICKUP',
                            title: widget.order.storeName,
                            subtitle: widget.order.storeAddress.isNotEmpty
                                ? widget.order.storeAddress
                                : 'Store Dispatch Counter',
                          ),
                          Padding(
                            padding: const EdgeInsets.only(left: 5),
                            child: Row(
                              children: [
                                Container(
                                  width: 2,
                                  height: 18,
                                  color: p.border,
                                ),
                              ],
                            ),
                          ),
                          _TimelinePoint(
                            dotColor: DriverColors.brand,
                            tag: 'DROPOFF',
                            title: widget.order.customerName,
                            subtitle: widget.order.fullAddress,
                            landmark: widget.order.landmark,
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 18),

                    // Primary Accept CTA & Outlined Skip CTA
                    FilledButton.icon(
                      key: const Key('offer_accept_btn'),
                      onPressed: widget.isBusy ? null : widget.onAccept,
                      style: FilledButton.styleFrom(
                        minimumSize: const Size.fromHeight(54),
                      ),
                      icon: widget.isBusy
                          ? const SizedBox(
                              width: 18,
                              height: 18,
                              child: CircularProgressIndicator(
                                strokeWidth: 2.2,
                                color: Colors.white,
                              ),
                            )
                          : const Icon(Icons.check_circle_rounded, size: 20),
                      label: const Text('Accept Delivery'),
                    ),
                    const SizedBox(height: 10),
                    OutlinedButton(
                      key: const Key('offer_skip_btn'),
                      onPressed: widget.isBusy ? null : widget.onDecline,
                      style: OutlinedButton.styleFrom(
                        minimumSize: const Size.fromHeight(48),
                      ),
                      child: Text(
                        widget.order.deliveryStaffId != null
                            ? 'Decline'
                            : 'Skip Order',
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _MetricPill extends StatelessWidget {
  const _MetricPill({required this.icon, required this.label});

  final IconData icon;
  final String label;

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
      decoration: BoxDecoration(
        color: p.surfaceSoft,
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: p.border),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 13, color: p.muted),
          const SizedBox(width: 5),
          Text(
            label,
            style: DriverType.tabular(
              fontSize: 11.5,
              fontWeight: FontWeight.w700,
              color: p.ink,
            ),
          ),
        ],
      ),
    );
  }
}

class _TimelinePoint extends StatelessWidget {
  const _TimelinePoint({
    required this.dotColor,
    required this.tag,
    required this.title,
    required this.subtitle,
    this.landmark,
  });

  final Color dotColor;
  final String tag;
  final String title;
  final String subtitle;
  final String? landmark;

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Padding(
          padding: const EdgeInsets.only(top: 4),
          child: Container(
            width: 12,
            height: 12,
            decoration: BoxDecoration(
              color: dotColor,
              shape: BoxShape.circle,
              border: Border.all(color: p.surface, width: 2),
            ),
          ),
        ),
        const SizedBox(width: 10),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                tag,
                style: TextStyle(
                  fontFamily: DriverType.fontFamily,
                  fontSize: 10,
                  fontWeight: FontWeight.w800,
                  letterSpacing: 0.6,
                  color: p.muted,
                ),
              ),
              const SizedBox(height: 2),
              Text(
                title,
                style: Theme.of(context).textTheme.titleSmall,
              ),
              Text(
                subtitle,
                style: Theme.of(context).textTheme.bodySmall,
              ),
              if (landmark != null && landmark!.isNotEmpty)
                Text(
                  'Landmark: $landmark',
                  style: TextStyle(
                    fontFamily: DriverType.fontFamily,
                    fontSize: 11.5,
                    fontWeight: FontWeight.w600,
                    color: DriverColors.brand,
                  ),
                ),
            ],
          ),
        ),
      ],
    );
  }
}

class _CountdownRingPainter extends CustomPainter {
  _CountdownRingPainter({
    required this.progress,
    required this.activeColor,
    required this.trackColor,
  });

  final double progress;
  final Color activeColor;
  final Color trackColor;

  @override
  void paint(Canvas canvas, Size size) {
    final center = Offset(size.width / 2, size.height / 2);
    final radius = (math.min(size.width, size.height) / 2) - 4;
    const stroke = 5.5;

    canvas.drawCircle(
      center,
      radius,
      Paint()
        ..color = trackColor
        ..style = PaintingStyle.stroke
        ..strokeWidth = stroke,
    );

    final rect = Rect.fromCircle(center: center, radius: radius);
    canvas.drawArc(
      rect,
      -math.pi / 2,
      2 * math.pi * progress,
      false,
      Paint()
        ..color = activeColor
        ..style = PaintingStyle.stroke
        ..strokeCap = StrokeCap.round
        ..strokeWidth = stroke,
    );
  }

  @override
  bool shouldRepaint(covariant _CountdownRingPainter old) =>
      old.progress != progress || old.activeColor != activeColor;
}
