import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../core/theme.dart';

/// Tactile burnt-orange slide-to-confirm bar that prevents accidental pocket taps
/// while riding. Features shimmer chevron track, spring snapback, and haptic feedback.
class SlideToConfirm extends StatefulWidget {
  const SlideToConfirm({
    super.key,
    required this.label,
    required this.onConfirmed,
    this.isLoading = false,
    this.enabled = true,
    this.animateShimmer = true,
    this.hapticsEnabled = true,
    this.backgroundColor = DriverColors.brand,
    this.icon = Icons.double_arrow_rounded,
  });

  final String label;
  final VoidCallback onConfirmed;
  final bool isLoading;
  final bool enabled;
  final bool animateShimmer;
  final bool hapticsEnabled;
  final Color backgroundColor;
  final IconData icon;

  @override
  State<SlideToConfirm> createState() => _SlideToConfirmState();
}

class _SlideToConfirmState extends State<SlideToConfirm>
    with TickerProviderStateMixin {
  static const double _height = 56;
  static const double _thumbSize = 48;
  static const double _padding = 4;

  double _progress = 0.0;
  bool _confirmed = false;
  late final AnimationController _snapController;
  late final AnimationController _shimmerController;
  Animation<double>? _snapAnim;

  @override
  void initState() {
    super.initState();
    _snapController = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 280),
    )..addListener(() {
        if (_snapAnim != null) {
          setState(() => _progress = _snapAnim!.value);
        }
      });
    _shimmerController = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1600),
    );
    if (widget.animateShimmer) {
      _shimmerController.repeat();
    }
  }

  @override
  void didUpdateWidget(covariant SlideToConfirm oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!widget.isLoading && oldWidget.isLoading && _confirmed) {
      _confirmed = false;
      _animateBackToStart();
    }
    if (oldWidget.label != widget.label && !widget.isLoading) {
      _confirmed = false;
      _progress = 0.0;
    }
  }

  @override
  void dispose() {
    _snapController.dispose();
    _shimmerController.dispose();
    super.dispose();
  }

  void _animateBackToStart() {
    _snapAnim = Tween<double>(begin: _progress, end: 0.0).animate(
      CurvedAnimation(parent: _snapController, curve: Curves.easeOutBack),
    );
    _snapController.forward(from: 0);
  }

  void _handleDragUpdate(DragUpdateDetails details, double maxTravel) {
    if (!widget.enabled || widget.isLoading || _confirmed || maxTravel <= 0) {
      return;
    }
    _snapController.stop();
    setState(() {
      _progress = (_progress + (details.delta.dx / maxTravel)).clamp(0.0, 1.0);
    });
  }

  void _handleDragEnd(DragEndDetails details) {
    if (!widget.enabled || widget.isLoading || _confirmed) return;
    if (_progress >= 0.78) {
      setState(() {
        _progress = 1.0;
        _confirmed = true;
      });
      if (widget.hapticsEnabled) {
        HapticFeedback.mediumImpact();
      }
      widget.onConfirmed();
      // Reset smoothly if caller does not transition into loading state.
      Future<void>.delayed(const Duration(milliseconds: 360), () {
        if (mounted && !widget.isLoading && _confirmed) {
          setState(() {
            _confirmed = false;
            _progress = 0.0;
          });
        }
      });
    } else {
      if (widget.hapticsEnabled) {
        HapticFeedback.selectionClick();
      }
      _animateBackToStart();
    }
  }

  @override
  Widget build(BuildContext context) {
    final bg = widget.enabled
        ? widget.backgroundColor
        : widget.backgroundColor.withValues(alpha: 0.45);

    return LayoutBuilder(
      builder: (context, constraints) {
        final totalWidth = constraints.maxWidth.isFinite
            ? constraints.maxWidth
            : 320.0;
        final maxTravel = (totalWidth - _thumbSize - (_padding * 2)).clamp(1.0, 2000.0);
        final thumbLeft = _padding + (_progress * maxTravel);

        return Semantics(
          button: true,
          label: widget.label,
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onHorizontalDragUpdate: (d) => _handleDragUpdate(d, maxTravel),
            onHorizontalDragEnd: _handleDragEnd,
            child: Container(
              height: _height,
              decoration: BoxDecoration(
                color: bg,
                borderRadius: BorderRadius.circular(16),
                boxShadow: [
                  BoxShadow(
                    color: bg.withValues(alpha: 0.28),
                    blurRadius: 14,
                    offset: const Offset(0, 6),
                  ),
                ],
              ),
              child: Stack(
                alignment: Alignment.centerLeft,
                children: [
                  // Progress highlight wash
                  Positioned.fill(
                    child: ClipRRect(
                      borderRadius: BorderRadius.circular(16),
                      child: Align(
                        alignment: Alignment.centerLeft,
                        child: Container(
                          width: thumbLeft + (_thumbSize * 0.5),
                          color: Colors.white.withValues(alpha: 0.14),
                        ),
                      ),
                    ),
                  ),
                  // Center label + animated chevron hints
                  Center(
                    child: Padding(
                      padding: const EdgeInsets.only(left: 44, right: 20),
                      child: widget.isLoading
                          ? const Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                SizedBox(
                                  width: 18,
                                  height: 18,
                                  child: CircularProgressIndicator(
                                    strokeWidth: 2.2,
                                    color: Colors.white,
                                  ),
                                ),
                                SizedBox(width: 10),
                                Text(
                                  'Updating...',
                                  style: TextStyle(
                                    fontFamily: DriverType.fontFamily,
                                    fontSize: 14.5,
                                    fontWeight: FontWeight.w700,
                                    color: Colors.white,
                                  ),
                                ),
                              ],
                            )
                          : Opacity(
                              opacity: (1.0 - (_progress * 1.1)).clamp(0.15, 1.0),
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Flexible(
                                    child: Text(
                                      widget.label,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: const TextStyle(
                                        fontFamily: DriverType.fontFamily,
                                        fontSize: 14.5,
                                        fontWeight: FontWeight.w700,
                                        color: Colors.white,
                                        letterSpacing: 0.1,
                                      ),
                                    ),
                                  ),
                                  const SizedBox(width: 6),
                                  AnimatedBuilder(
                                    animation: _shimmerController,
                                    builder: (context, _) {
                                      final t = _shimmerController.value;
                                      return Row(
                                        mainAxisSize: MainAxisSize.min,
                                        children: List.generate(3, (idx) {
                                          final wave = ((t * 3 - idx) % 3 + 3) % 3;
                                          final alpha = wave < 1.0
                                              ? (0.35 + (0.65 * (1.0 - wave)))
                                              : 0.35;
                                          return Icon(
                                            Icons.chevron_right_rounded,
                                            size: 16,
                                            color: Colors.white.withValues(alpha: alpha),
                                          );
                                        }),
                                      );
                                    },
                                  ),
                                ],
                              ),
                            ),
                    ),
                  ),
                  // Draggable crisp white thumb
                  Positioned(
                    left: thumbLeft,
                    top: _padding,
                    child: Container(
                      width: _thumbSize,
                      height: _thumbSize,
                      decoration: BoxDecoration(
                        color: Colors.white,
                        borderRadius: BorderRadius.circular(12),
                        boxShadow: [
                          BoxShadow(
                            color: Colors.black.withValues(alpha: 0.16),
                            blurRadius: 8,
                            offset: const Offset(0, 2),
                          ),
                        ],
                      ),
                      child: Icon(
                        _confirmed ? Icons.check_rounded : widget.icon,
                        color: widget.backgroundColor,
                        size: 24,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        );
      },
    );
  }
}
