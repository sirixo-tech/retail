import 'dart:async';
import 'dart:math' as math;
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'theme.dart';

/// Semantic tone for global top-right POS toast notifications.
/// Mirrors SelfX Web Console (`frontend/packages/ui/src/toast.tsx`).
enum PosToastTone { success, error, warning, info }

/// Immutable notification entry displayed inside [PosToastHost].
@immutable
class PosToastItem {
  final String id;
  final String message;
  final String? title;
  final PosToastTone tone;
  final Duration duration;
  final DateTime createdAt;

  const PosToastItem({
    required this.id,
    required this.message,
    this.title,
    required this.tone,
    required this.duration,
    required this.createdAt,
  });
}

/// Global top-right Web-style notification popup controller.
///
/// Mount [PosToastHost] once inside `MaterialApp.builder` so notifications
/// always float above every screen, drawer, bottom sheet, and `showDialog` modal.
class PosToast {
  PosToast._();

  static const int maxStack = 5;
  static const Duration dedupeWindow = Duration(milliseconds: 350);

  static const Duration successDuration = Duration(milliseconds: 4500);
  static const Duration infoDuration = Duration(milliseconds: 4500);
  static const Duration warningDuration = Duration(milliseconds: 5000);
  static const Duration errorDuration = Duration(milliseconds: 5500);

  static final ValueNotifier<List<PosToastItem>> _notifier =
      ValueNotifier<List<PosToastItem>>(const <PosToastItem>[]);

  static int _seq = 0;
  static int _attachedHostCount = 0;
  static String? _lastDedupeKey;
  static DateTime? _lastDedupeAt;
  static Timer? _dedupeTimer;

  /// Clock provider (overrideable in unit tests for deterministic deduplication).
  @visibleForTesting
  static DateTime Function() clock = DateTime.now;

  /// Reactive toast list observed by [PosToastHost].
  static ValueListenable<List<PosToastItem>> get listenable => _notifier;

  /// Snapshot of currently queued/visible toast items.
  static List<PosToastItem> get activeToasts => _notifier.value;

  static Duration defaultDurationFor(PosToastTone tone) {
    switch (tone) {
      case PosToastTone.success:
        return successDuration;
      case PosToastTone.info:
        return infoDuration;
      case PosToastTone.warning:
        return warningDuration;
      case PosToastTone.error:
        return errorDuration;
    }
  }

  /// Displays a top-right notification popup. Returns its unique id, or `''` if
  /// ignored (empty message or suppressed by the 350ms deduplication window).
  static String show(
    String message, {
    PosToastTone tone = PosToastTone.success,
    String? title,
    Duration? duration,
  }) {
    final trimmed = message.trim();
    if (trimmed.isEmpty) return '';

    final trimmedTitle = title?.trim();
    final effectiveTitle =
        (trimmedTitle != null && trimmedTitle.isNotEmpty) ? trimmedTitle : null;
    final effectiveDuration = duration ?? defaultDurationFor(tone);
    final now = clock();
    final dedupeKey = '${tone.name}::${effectiveTitle ?? ''}::$trimmed';

    if (_attachedHostCount > 0) {
      // When a host is mounted, track the 350ms dedupe window via a zone-aware
      // timer (cancelled cleanly on host dispose) so both live wall-clock apps
      // and Flutter FakeAsync (`tester.pump`) behave identically.
      if (_lastDedupeKey == dedupeKey) {
        return '';
      }
      _lastDedupeKey = dedupeKey;
      _lastDedupeAt = now;
      _dedupeTimer?.cancel();
      _dedupeTimer = Timer(dedupeWindow, () {
        if (_lastDedupeKey == dedupeKey) {
          _lastDedupeKey = null;
        }
        _dedupeTimer = null;
      });
    } else {
      // Headless / no-host mode (e.g. unit tests or isolated widget tests):
      // never create unmanaged timers; enforce the 350ms window via [clock].
      if (_lastDedupeKey == dedupeKey &&
          _lastDedupeAt != null &&
          now.difference(_lastDedupeAt!) < dedupeWindow) {
        return '';
      }
      _lastDedupeKey = dedupeKey;
      _lastDedupeAt = now;
    }

    final id = 'pos-toast-${++_seq}';
    final item = PosToastItem(
      id: id,
      message: trimmed,
      title: effectiveTitle,
      tone: tone,
      duration: effectiveDuration,
      createdAt: now,
    );

    final next = <PosToastItem>[..._notifier.value, item];
    if (next.length > maxStack) {
      _notifier.value = List<PosToastItem>.unmodifiable(
        next.sublist(next.length - maxStack),
      );
    } else {
      _notifier.value = List<PosToastItem>.unmodifiable(next);
    }

    return id;
  }

  static String success(
    String message, {
    String? title,
    Duration? duration,
  }) =>
      show(
        message,
        tone: PosToastTone.success,
        title: title,
        duration: duration,
      );

  static String error(
    String message, {
    String? title,
    Duration? duration,
  }) =>
      show(
        message,
        tone: PosToastTone.error,
        title: title,
        duration: duration,
      );

  static String warning(
    String message, {
    String? title,
    Duration? duration,
  }) =>
      show(
        message,
        tone: PosToastTone.warning,
        title: title,
        duration: duration,
      );

  static String info(
    String message, {
    String? title,
    Duration? duration,
  }) =>
      show(
        message,
        tone: PosToastTone.info,
        title: title,
        duration: duration,
      );

  /// Dismisses a specific toast by id.
  static void dismiss(String id) {
    final current = _notifier.value;
    if (current.isEmpty) return;
    final next = current.where((t) => t.id != id).toList(growable: false);
    if (next.length != current.length) {
      _notifier.value = List<PosToastItem>.unmodifiable(next);
    }
  }

  /// Clears all active toasts and resets deduplication state (useful in tests).
  static void clearAll() {
    _dedupeTimer?.cancel();
    _dedupeTimer = null;
    _lastDedupeKey = null;
    _lastDedupeAt = null;
    if (_notifier.value.isNotEmpty) {
      _notifier.value = const <PosToastItem>[];
    }
  }

  static void _attachHost() {
    _attachedHostCount++;
  }

  static void _detachHost() {
    _attachedHostCount = math.max(0, _attachedHostCount - 1);
    if (_attachedHostCount == 0) {
      _dedupeTimer?.cancel();
      _dedupeTimer = null;
    }
  }
}

/// Global top-right overlay host rendering stacked [PosToastItem] cards without
/// intercepting pointer events outside the active toast cards.
class PosToastHost extends StatefulWidget {
  const PosToastHost({super.key});

  @override
  State<PosToastHost> createState() => _PosToastHostState();
}

class _PosToastHostState extends State<PosToastHost> {
  @override
  void initState() {
    super.initState();
    PosToast._attachHost();
  }

  @override
  void dispose() {
    PosToast._detachHost();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final mediaQuery = MediaQuery.of(context);
    final maxWidth = math.min(
      390.0,
      math.max(220.0, mediaQuery.size.width - 32.0),
    );

    return ValueListenableBuilder<List<PosToastItem>>(
      valueListenable: PosToast.listenable,
      builder: (context, toasts, _) {
        if (toasts.isEmpty) {
          return const SizedBox.shrink();
        }

        return Align(
          alignment: Alignment.topRight,
          child: Padding(
            padding: EdgeInsets.only(
              top: mediaQuery.padding.top + 16,
              right: 16,
              left: 16,
            ),
            child: ConstrainedBox(
              key: const ValueKey('pos-toast-stack'),
              constraints: BoxConstraints(maxWidth: maxWidth),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  for (var i = 0; i < toasts.length; i++) ...[
                    if (i > 0) const SizedBox(height: 10),
                    _PosToastCard(
                      key: ValueKey(toasts[i].id),
                      item: toasts[i],
                      onDismiss: () => PosToast.dismiss(toasts[i].id),
                    ),
                  ],
                ],
              ),
            ),
          ),
        );
      },
    );
  }
}

class _PosToastPalette {
  final Color cardBorder;
  final Color badgeBg;
  final Color badgeBorder;
  final Color badgeFg;
  final Color barColor;
  final IconData icon;

  const _PosToastPalette({
    required this.cardBorder,
    required this.badgeBg,
    required this.badgeBorder,
    required this.badgeFg,
    required this.barColor,
    required this.icon,
  });

  static _PosToastPalette resolve(PosToastTone tone, bool isDark) {
    switch (tone) {
      case PosToastTone.error:
        return _PosToastPalette(
          cardBorder: isDark ? const Color(0xCC9F1239) : PosTheme.roseBorder,
          badgeBg: isDark ? const Color(0x994C0519) : PosTheme.roseBg,
          badgeBorder: isDark ? const Color(0xFF9F1239) : const Color(0xFFFDA4AF),
          badgeFg: isDark ? const Color(0xFFFDA4AF) : PosTheme.rose,
          barColor: const Color(0xFFF43F5E),
          icon: Icons.error_outline_rounded,
        );
      case PosToastTone.warning:
        return _PosToastPalette(
          cardBorder: isDark ? const Color(0xCC92400E) : PosTheme.amberBorder,
          badgeBg: isDark ? const Color(0x99451A03) : PosTheme.amberBg,
          badgeBorder: isDark ? const Color(0xFF92400E) : const Color(0xFFFCD34D),
          badgeFg: isDark ? const Color(0xFFFCD34D) : PosTheme.amber,
          barColor: PosTheme.amberLight,
          icon: Icons.warning_amber_rounded,
        );
      case PosToastTone.info:
        return _PosToastPalette(
          cardBorder: isDark ? const Color(0xCC075985) : PosTheme.skyBorder,
          badgeBg: isDark ? const Color(0x99082F49) : PosTheme.skyBg,
          badgeBorder: isDark ? const Color(0xFF075985) : const Color(0xFF7DD3FC),
          badgeFg: isDark ? const Color(0xFF7DD3FC) : PosTheme.sky,
          barColor: const Color(0xFF0EA5E9),
          icon: Icons.info_outline_rounded,
        );
      case PosToastTone.success:
        return _PosToastPalette(
          cardBorder: isDark ? const Color(0xCC065F46) : PosTheme.emeraldBorder,
          badgeBg: isDark ? const Color(0x99022C22) : PosTheme.emeraldBg,
          badgeBorder: isDark ? const Color(0xFF065F46) : const Color(0xFF6EE7B7),
          badgeFg: isDark ? const Color(0xFF6EE7B7) : PosTheme.emerald,
          barColor: PosTheme.emeraldBright,
          icon: Icons.check_rounded,
        );
    }
  }
}

class _PosToastCard extends StatefulWidget {
  final PosToastItem item;
  final VoidCallback onDismiss;

  const _PosToastCard({
    super.key,
    required this.item,
    required this.onDismiss,
  });

  @override
  State<_PosToastCard> createState() => _PosToastCardState();
}

class _PosToastCardState extends State<_PosToastCard>
    with SingleTickerProviderStateMixin {
  AnimationController? _countdownCtrl;

  @override
  void initState() {
    super.initState();
    if (widget.item.duration > Duration.zero) {
      _countdownCtrl = AnimationController(
        vsync: this,
        duration: widget.item.duration,
      )
        ..addStatusListener((status) {
          if (status == AnimationStatus.completed && mounted) {
            widget.onDismiss();
          }
        })
        ..forward();
    }
  }

  @override
  void dispose() {
    _countdownCtrl?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final isDark = PosTheme.isDark(context);
    final surface = PosTheme.surfaceOf(context);
    final ink = PosTheme.inkOf(context);
    final mutedInk = PosTheme.mutedInkOf(context);
    final palette = _PosToastPalette.resolve(widget.item.tone, isDark);

    return TweenAnimationBuilder<double>(
      tween: Tween<double>(begin: 0.0, end: 1.0),
      duration: const Duration(milliseconds: 220),
      curve: Curves.easeOutCubic,
      builder: (context, t, child) {
        return Transform.translate(
          offset: Offset(24.0 * (1.0 - t), -10.0 * (1.0 - t)),
          child: Opacity(
            opacity: t.clamp(0.0, 1.0),
            child: child,
          ),
        );
      },
      child: Semantics(
        liveRegion: true,
        container: true,
        child: Container(
          key: ValueKey('pos-toast-card-${widget.item.id}'),
          decoration: BoxDecoration(
            color: surface,
            borderRadius: BorderRadius.circular(14),
            boxShadow: [
              BoxShadow(
                color: Colors.black.withValues(alpha: isDark ? 0.36 : 0.14),
                blurRadius: 24,
                offset: const Offset(0, 10),
                spreadRadius: -4,
              ),
              BoxShadow(
                color: Colors.black.withValues(alpha: isDark ? 0.20 : 0.06),
                blurRadius: 10,
                offset: const Offset(0, 6),
                spreadRadius: -4,
              ),
            ],
          ),
          foregroundDecoration: BoxDecoration(
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: palette.cardBorder, width: 1),
          ),
          child: ClipRRect(
            borderRadius: BorderRadius.circular(14),
            child: Material(
              type: MaterialType.transparency,
              child: Stack(
                children: [
                  Padding(
                    padding: const EdgeInsets.fromLTRB(14, 12, 12, 15),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.center,
                      children: [
                        Container(
                          width: 26,
                          height: 26,
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            color: palette.badgeBg,
                            border: Border.all(
                              color: palette.badgeBorder,
                              width: 1,
                            ),
                          ),
                          alignment: Alignment.center,
                          child: Icon(
                            palette.icon,
                            size: 15,
                            color: palette.badgeFg,
                          ),
                        ),
                        const SizedBox(width: 11),
                        Expanded(
                          child: widget.item.title != null
                              ? Column(
                                  mainAxisSize: MainAxisSize.min,
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      widget.item.title!,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: TextStyle(
                                        fontSize: 12.5,
                                        fontWeight: FontWeight.w700,
                                        color: ink,
                                        height: 1.25,
                                      ),
                                    ),
                                    const SizedBox(height: 2),
                                    Text(
                                      widget.item.message,
                                      maxLines: 4,
                                      overflow: TextOverflow.ellipsis,
                                      style: TextStyle(
                                        fontSize: 12.5,
                                        fontWeight: FontWeight.w500,
                                        color: mutedInk,
                                        height: 1.35,
                                      ),
                                    ),
                                  ],
                                )
                              : Text(
                                  widget.item.message,
                                  maxLines: 5,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(
                                    fontSize: 13,
                                    fontWeight: FontWeight.w600,
                                    color: ink,
                                    height: 1.35,
                                  ),
                                ),
                        ),
                        const SizedBox(width: 8),
                        Semantics(
                          button: true,
                          label: 'Dismiss notification',
                          child: MouseRegion(
                            cursor: SystemMouseCursors.click,
                            child: InkWell(
                              key: ValueKey('pos-toast-dismiss-${widget.item.id}'),
                              onTap: widget.onDismiss,
                              borderRadius: BorderRadius.circular(999),
                              child: Padding(
                                padding: const EdgeInsets.all(3),
                                child: Container(
                                  width: 20,
                                  height: 20,
                                  decoration: BoxDecoration(
                                    shape: BoxShape.circle,
                                    color: ink.withValues(alpha: 0.85),
                                  ),
                                  alignment: Alignment.center,
                                  child: Icon(
                                    Icons.close_rounded,
                                    size: 12,
                                    color: surface,
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                  if (_countdownCtrl != null)
                    Positioned(
                      left: 0,
                      right: 0,
                      bottom: 0,
                      height: 3,
                      child: ColoredBox(
                        color: palette.barColor.withValues(
                          alpha: isDark ? 0.18 : 0.12,
                        ),
                        child: AnimatedBuilder(
                          animation: _countdownCtrl!,
                          builder: (context, _) {
                            final remaining =
                                (1.0 - _countdownCtrl!.value).clamp(0.0, 1.0);
                            return Align(
                              alignment: Alignment.centerLeft,
                              child: FractionallySizedBox(
                                key: ValueKey(
                                  'pos-toast-progress-${widget.item.id}',
                                ),
                                widthFactor: remaining,
                                heightFactor: 1.0,
                                child: ColoredBox(color: palette.barColor),
                              ),
                            );
                          },
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
