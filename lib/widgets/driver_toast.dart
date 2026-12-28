import 'dart:async';
import 'package:flutter/material.dart';
import '../core/theme.dart';

enum DriverToastType { info, success, warning, error }

class DriverToastEntry {
  DriverToastEntry({
    required this.id,
    required this.message,
    required this.type,
    this.title,
    this.exiting = false,
  });

  final int id;
  final String message;
  final String? title;
  final DriverToastType type;
  final bool exiting;

  DriverToastEntry copyWith({bool? exiting}) => DriverToastEntry(
        id: id,
        message: message,
        type: type,
        title: title,
        exiting: exiting ?? this.exiting,
      );
}

/// Top-right floating animated notification popups across the entire Driver App.
/// Strictly replaces bottom ScaffoldMessenger SnackBars.
class DriverToast {
  DriverToast._();

  static final ValueNotifier<List<DriverToastEntry>> entries =
      ValueNotifier<List<DriverToastEntry>>([]);
  static final Map<int, Timer> _timers = <int, Timer>{};
  static final Map<int, Timer> _exitTimers = <int, Timer>{};
  static int _seq = 0;

  static void show(
    String message, {
    String? title,
    DriverToastType type = DriverToastType.info,
    Duration duration = const Duration(seconds: 3),
  }) {
    final id = ++_seq;
    final entry = DriverToastEntry(
      id: id,
      title: title,
      message: message,
      type: type,
    );
    final current = List<DriverToastEntry>.from(entries.value)..insert(0, entry);
    if (current.length > 3) {
      final removed = current.removeLast();
      _timers.remove(removed.id)?.cancel();
      _exitTimers.remove(removed.id)?.cancel();
    }
    entries.value = current;

    _timers[id]?.cancel();
    _timers[id] = Timer(duration, () => _beginAnimatedExit(id));
  }

  static void _beginAnimatedExit(int id) {
    _timers.remove(id)?.cancel();
    final idx = entries.value.indexWhere((e) => e.id == id);
    if (idx < 0) return;
    final updated = List<DriverToastEntry>.from(entries.value);
    updated[idx] = updated[idx].copyWith(exiting: true);
    entries.value = updated;

    _exitTimers[id]?.cancel();
    _exitTimers[id] = Timer(const Duration(milliseconds: 200), () {
      _exitTimers.remove(id);
      dismiss(id);
    });
  }

  static void success(String message, {String? title}) =>
      show(message, title: title, type: DriverToastType.success);

  static void error(String message, {String? title}) => show(
        message,
        title: title,
        type: DriverToastType.error,
        duration: const Duration(seconds: 4),
      );

  static void warning(String message, {String? title}) =>
      show(message, title: title, type: DriverToastType.warning);

  static void info(String message, {String? title}) =>
      show(message, title: title, type: DriverToastType.info);

  static void dismiss(int id) {
    _timers.remove(id)?.cancel();
    _exitTimers.remove(id)?.cancel();
    final updated = entries.value.where((e) => e.id != id).toList();
    if (updated.length != entries.value.length) {
      entries.value = updated;
    }
  }

  static void clearAll() {
    for (final t in _timers.values) {
      t.cancel();
    }
    _timers.clear();
    for (final t in _exitTimers.values) {
      t.cancel();
    }
    _exitTimers.clear();
    if (entries.value.isNotEmpty) {
      entries.value = [];
    }
  }

  static void _cancelTimersOnly() {
    for (final t in _timers.values) {
      t.cancel();
    }
    _timers.clear();
    for (final t in _exitTimers.values) {
      t.cancel();
    }
    _exitTimers.clear();
  }
}

/// Global overlay host mounted inside `MaterialApp.builder`.
class DriverToastHost extends StatefulWidget {
  const DriverToastHost({super.key, required this.child});

  final Widget child;

  @override
  State<DriverToastHost> createState() => _DriverToastHostState();
}

class _DriverToastHostState extends State<DriverToastHost> {
  @override
  void dispose() {
    DriverToast._cancelTimersOnly();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    // Position strictly below status bar + DriverMainShell's 96px AppBar + 8px margin.
    final topOffset = MediaQuery.paddingOf(context).top + 104;

    return Stack(
      children: [
        widget.child,
        Positioned(
          top: topOffset,
          right: 16,
          left: 16,
          child: Align(
            alignment: Alignment.topRight,
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 360),
              child: ValueListenableBuilder<List<DriverToastEntry>>(
                valueListenable: DriverToast.entries,
                builder: (context, items, _) {
                  if (items.isEmpty) return const SizedBox.shrink();
                  return Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: items
                        .map(
                          (entry) => Padding(
                            key: ValueKey('driver_toast_${entry.id}'),
                            padding: const EdgeInsets.only(bottom: 8),
                            child: _DriverToastCard(entry: entry),
                          ),
                        )
                        .toList(),
                  );
                },
              ),
            ),
          ),
        ),
      ],
    );
  }
}

class _DriverToastCard extends StatelessWidget {
  const _DriverToastCard({required this.entry});

  final DriverToastEntry entry;

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    final (Color accent, IconData icon) = switch (entry.type) {
      DriverToastType.success => (DriverColors.mintBorder, Icons.check_circle_rounded),
      DriverToastType.error => (DriverColors.danger, Icons.error_rounded),
      DriverToastType.warning => (DriverColors.amberBorder, Icons.warning_amber_rounded),
      DriverToastType.info => (DriverColors.brand, Icons.notifications_active_rounded),
    };
    final bgColor = p.isDark
        ? p.surfaceSoft.withValues(alpha: 0.98)
        : DriverColors.inkLight.withValues(alpha: 0.96);

    return AnimatedSlide(
      duration: const Duration(milliseconds: 200),
      curve: Curves.easeOutCubic,
      offset: entry.exiting ? const Offset(0.18, 0) : Offset.zero,
      child: AnimatedOpacity(
        duration: const Duration(milliseconds: 180),
        opacity: entry.exiting ? 0.0 : 1.0,
        child: TweenAnimationBuilder<double>(
          duration: const Duration(milliseconds: 220),
          curve: Curves.easeOutCubic,
          tween: Tween(begin: 0.0, end: 1.0),
          builder: (context, t, child) {
            return Transform.translate(
              offset: Offset((1 - t) * 28, 0),
              child: Opacity(opacity: t.clamp(0.0, 1.0), child: child),
            );
          },
          child: Dismissible(
            key: ValueKey('driver_toast_dismiss_${entry.id}'),
            direction: DismissDirection.horizontal,
            onDismissed: (_) => DriverToast.dismiss(entry.id),
            child: Material(
              color: Colors.transparent,
              child: InkWell(
                onTap: () => DriverToast.dismiss(entry.id),
                borderRadius: BorderRadius.circular(14),
                child: Container(
                  key: const Key('driver_toast_card'),
                  padding: const EdgeInsets.symmetric(
                    horizontal: 14,
                    vertical: 12,
                  ),
                  decoration: BoxDecoration(
                    color: bgColor,
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(
                      color: accent.withValues(alpha: 0.55),
                      width: 1.2,
                    ),
                    boxShadow: [
                      BoxShadow(
                        color: Colors.black.withValues(alpha: 0.22),
                        blurRadius: 16,
                        offset: const Offset(0, 8),
                      ),
                    ],
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Container(
                        width: 30,
                        height: 30,
                        decoration: BoxDecoration(
                          color: accent.withValues(alpha: 0.18),
                          shape: BoxShape.circle,
                        ),
                        child: Icon(icon, color: accent, size: 18),
                      ),
                      const SizedBox(width: 10),
                      Flexible(
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            if (entry.title != null && entry.title!.isNotEmpty)
                              Text(
                                entry.title!,
                                style: const TextStyle(
                                  fontFamily: DriverType.fontFamily,
                                  fontSize: 12.5,
                                  fontWeight: FontWeight.w800,
                                  color: Colors.white,
                                ),
                              ),
                            Text(
                              entry.message,
                              style: const TextStyle(
                                fontFamily: DriverType.fontFamily,
                                fontSize: 13,
                                fontWeight: FontWeight.w600,
                                color: Color(0xFFFAF6F1),
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 8),
                      const Icon(
                        Icons.close_rounded,
                        color: Color(0xFFBBA99B),
                        size: 16,
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
