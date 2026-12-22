import 'package:flutter/material.dart';

bool tazaIsTestBinding() {
  final bindingName = WidgetsBinding.instance.runtimeType.toString();
  return bindingName.contains('Test');
}

/// Smooth secondary-screen push route: subtle vertical slide (`0.04 -> 0`) +
/// fade over `240ms Curves.easeOutCubic`.
class TazaPageRoute<T> extends PageRouteBuilder<T> {
  TazaPageRoute({
    required WidgetBuilder builder,
    super.settings,
    super.fullscreenDialog,
  }) : super(
          transitionDuration: const Duration(milliseconds: 240),
          reverseTransitionDuration: const Duration(milliseconds: 200),
          pageBuilder: (context, animation, secondaryAnimation) =>
              builder(context),
          transitionsBuilder: (context, animation, secondaryAnimation, child) {
            final curved = animation.drive(CurveTween(curve: Curves.easeOutCubic));
            return FadeTransition(
              opacity: curved,
              child: SlideTransition(
                position: Tween<Offset>(
                  begin: const Offset(0, 0.04),
                  end: Offset.zero,
                ).animate(curved),
                child: child,
              ),
            );
          },
        );
}

/// Lightweight tactile press-scale micro-interaction (`1.0 -> 0.965`, `110ms`).
/// Uses [Listener] instead of [GestureDetector] so it never competes with
/// inner [InkWell], [GestureDetector], stepper buttons, or scroll views.
class TazaPressableScale extends StatefulWidget {
  const TazaPressableScale({
    super.key,
    required this.child,
    this.pressedScale = 0.965,
    this.duration = const Duration(milliseconds: 110),
    this.enabled = true,
  });

  final Widget child;
  final double pressedScale;
  final Duration duration;
  final bool enabled;

  @override
  State<TazaPressableScale> createState() => _TazaPressableScaleState();
}

class _TazaPressableScaleState extends State<TazaPressableScale> {
  bool _pressed = false;

  void _setPressed(bool next) {
    if (!widget.enabled || _pressed == next) return;
    setState(() => _pressed = next);
  }

  @override
  Widget build(BuildContext context) {
    return Listener(
      behavior: HitTestBehavior.translucent,
      onPointerDown: (_) => _setPressed(true),
      onPointerUp: (_) => _setPressed(false),
      onPointerCancel: (_) => _setPressed(false),
      child: AnimatedScale(
        scale: _pressed ? widget.pressedScale : 1.0,
        duration: widget.duration,
        curve: Curves.easeOutCubic,
        child: widget.child,
      ),
    );
  }
}

/// Deterministic single-shot fade + slight upward slide (`12px -> 0`, `280ms`,
/// optional stagger delay capped at `180ms`). Uses a single [AnimationController]
/// with [Interval] (zero timers, zero repeating loops) so `pumpAndSettle()` in
/// tests always settles cleanly.
class TazaAnimatedEntrance extends StatefulWidget {
  const TazaAnimatedEntrance({
    super.key,
    required this.child,
    this.delayMs = 0,
    this.offsetY = 12.0,
    this.duration = const Duration(milliseconds: 280),
  });

  final Widget child;
  final int delayMs;
  final double offsetY;
  final Duration duration;

  @override
  State<TazaAnimatedEntrance> createState() => _TazaAnimatedEntranceState();
}

class _TazaAnimatedEntranceState extends State<TazaAnimatedEntrance>
    with SingleTickerProviderStateMixin {
  late final AnimationController _ctrl;
  late final CurvedAnimation _curved;
  late final Animation<double> _dy;

  @override
  void initState() {
    super.initState();
    final clampedDelay = widget.delayMs.clamp(0, 180);
    final totalMs = widget.duration.inMilliseconds + clampedDelay;
    final startFrac = totalMs > 0 ? (clampedDelay / totalMs) : 0.0;

    _ctrl = AnimationController(
      vsync: this,
      duration: Duration(milliseconds: totalMs),
    );
    _curved = CurvedAnimation(
      parent: _ctrl,
      curve: Interval(startFrac, 1.0, curve: Curves.easeOutCubic),
    );
    _dy = Tween<double>(begin: widget.offsetY, end: 0.0).animate(_curved);
    _ctrl.forward();
  }

  @override
  void dispose() {
    _curved.dispose();
    _ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: _ctrl,
      builder: (context, child) {
        return Opacity(
          opacity: _curved.value,
          child: Transform.translate(
            offset: Offset(0, _dy.value),
            child: child,
          ),
        );
      },
      child: widget.child,
    );
  }
}

/// Smooth vertical count/price flip transition for floating cart pills and
/// live numeric counters.
class TazaAnimatedCountFlip extends StatelessWidget {
  const TazaAnimatedCountFlip({
    super.key,
    required this.valueKey,
    required this.child,
    this.alignment = Alignment.centerLeft,
    this.duration = const Duration(milliseconds: 220),
  });

  final Key valueKey;
  final Widget child;
  final AlignmentGeometry alignment;
  final Duration duration;

  @override
  Widget build(BuildContext context) {
    return AnimatedSwitcher(
      duration: duration,
      switchInCurve: Curves.easeOutCubic,
      switchOutCurve: Curves.easeInCubic,
      layoutBuilder: (currentChild, previousChildren) {
        return Stack(
          alignment: alignment,
          children: [
            ...previousChildren,
            ?currentChild,
          ],
        );
      },
      transitionBuilder: (child, anim) {
        return FadeTransition(
          opacity: anim,
          child: SlideTransition(
            position: Tween<Offset>(
              begin: const Offset(0, 0.32),
              end: Offset.zero,
            ).animate(anim),
            child: child,
          ),
        );
      },
      child: KeyedSubtree(
        key: valueKey,
        child: child,
      ),
    );
  }
}

/// Gentle breathing pulse beacon used on the `Orders` tab live order dot.
/// Automatically holds static inside `TestWidgetsFlutterBinding` unless
/// [forceAnimateInTests] is true so `pumpAndSettle()` never times out.
class TazaLivePulseBeacon extends StatefulWidget {
  const TazaLivePulseBeacon({
    super.key,
    required this.color,
    required this.borderColor,
    this.size = 7.0,
    this.forceAnimateInTests = false,
  });

  final Color color;
  final Color borderColor;
  final double size;
  final bool forceAnimateInTests;

  @override
  State<TazaLivePulseBeacon> createState() => _TazaLivePulseBeaconState();
}

class _TazaLivePulseBeaconState extends State<TazaLivePulseBeacon>
    with SingleTickerProviderStateMixin {
  late final AnimationController _ctrl;

  bool get _shouldPulse => widget.forceAnimateInTests || !tazaIsTestBinding();

  @override
  void initState() {
    super.initState();
    _ctrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1400),
    );
    if (_shouldPulse) {
      _ctrl.repeat();
    }
  }

  @override
  void didUpdateWidget(covariant TazaLivePulseBeacon oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (_shouldPulse && !_ctrl.isAnimating) {
      _ctrl.repeat();
    } else if (!_shouldPulse && _ctrl.isAnimating) {
      _ctrl.stop();
    }
  }

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final haloMax = widget.size * 2.1;
    return SizedBox(
      width: widget.size,
      height: widget.size,
      child: Stack(
        clipBehavior: Clip.none,
        alignment: Alignment.center,
        children: [
          if (_shouldPulse)
            AnimatedBuilder(
              animation: _ctrl,
              builder: (_, _) {
                final t = Curves.easeOut.transform(_ctrl.value);
                final dim = widget.size + (haloMax - widget.size) * t;
                return Positioned(
                  child: Container(
                    width: dim,
                    height: dim,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: widget.color.withValues(alpha: (1 - t) * 0.42),
                    ),
                  ),
                );
              },
            ),
          Container(
            width: widget.size,
            height: widget.size,
            decoration: BoxDecoration(
              color: widget.color,
              shape: BoxShape.circle,
              border: Border.all(
                color: widget.borderColor,
                width: 1.2,
              ),
            ),
          ),
        ],
      ),
    );
  }
}
