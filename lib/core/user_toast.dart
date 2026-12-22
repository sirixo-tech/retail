import 'dart:async';
import 'package:flutter/material.dart';
import 'theme.dart';

enum UserToastType { info, success, warning, error }

class _ToastEntry {
  _ToastEntry({
    required this.id,
    required this.message,
    required this.type,
    this.title,
  });

  final int id;
  final String message;
  final String? title;
  final UserToastType type;
}

/// Global top-right sleek notification toast service mounted in MaterialApp.builder.
/// Replaces bottom SnackBars cleanly across the entire consumer app.
class UserToast {
  UserToast._();

  static final ValueNotifier<List<_ToastEntry>> _entries =
      ValueNotifier<List<_ToastEntry>>([]);
  static final Map<int, Timer> _timers = <int, Timer>{};
  static int _seq = 0;

  static void show(
    String message, {
    String? title,
    UserToastType type = UserToastType.info,
    Duration duration = const Duration(seconds: 3),
  }) {
    final id = ++_seq;
    final entry = _ToastEntry(
      id: id,
      title: title,
      message: message,
      type: type,
    );
    final current = List<_ToastEntry>.from(_entries.value);
    current.insert(0, entry);
    if (current.length > 3) {
      final removed = current.removeLast();
      _timers.remove(removed.id)?.cancel();
    }
    _entries.value = current;

    _timers[id]?.cancel();
    _timers[id] = Timer(duration, () => dismiss(id));
  }

  static void success(String message, {String? title}) =>
      show(message, title: title, type: UserToastType.success);

  static void error(String message, {String? title}) => show(
        message,
        title: title,
        type: UserToastType.error,
        duration: const Duration(seconds: 4),
      );

  static void warning(String message, {String? title}) =>
      show(message, title: title, type: UserToastType.warning);

  static void info(String message, {String? title}) =>
      show(message, title: title, type: UserToastType.info);

  static void dismiss(int id) {
    _timers.remove(id)?.cancel();
    final updated = _entries.value.where((e) => e.id != id).toList();
    if (updated.length != _entries.value.length) {
      _entries.value = updated;
    }
  }

  static void clearAll() {
    for (final t in _timers.values) {
      t.cancel();
    }
    _timers.clear();
    _entries.value = [];
  }
}

/// Host wrapper mounted in `MaterialApp.builder` so toasts float cleanly in the top-right.
class UserToastHost extends StatefulWidget {
  const UserToastHost({super.key, required this.child});

  final Widget child;

  @override
  State<UserToastHost> createState() => _UserToastHostState();
}

class _UserToastHostState extends State<UserToastHost> {
  @override
  void dispose() {
    UserToast.clearAll();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Stack(
      children: [
        widget.child,
        Positioned(
          top: 0,
          right: 0,
          left: 0,
          child: SafeArea(
            bottom: false,
            child: Align(
              alignment: Alignment.topRight,
              child: Padding(
                padding: const EdgeInsets.only(top: 10, right: 14, left: 14),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 360),
                  child: ValueListenableBuilder<List<_ToastEntry>>(
                    valueListenable: UserToast._entries,
                    builder: (context, items, _) {
                      if (items.isEmpty) return const SizedBox.shrink();
                      return Column(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.end,
                        children: items
                            .map(
                              (entry) => Padding(
                                key: ValueKey('toast_${entry.id}'),
                                padding: const EdgeInsets.only(bottom: 8),
                                child: _ToastBanner(entry: entry),
                              ),
                            )
                            .toList(),
                      );
                    },
                  ),
                ),
              ),
            ),
          ),
        ),
      ],
    );
  }
}

class _ToastBanner extends StatelessWidget {
  const _ToastBanner({required this.entry});

  final _ToastEntry entry;

  @override
  Widget build(BuildContext context) {
    final (Color accent, IconData icon) = switch (entry.type) {
      UserToastType.success => (TazaColors.mintBorder, Icons.check_circle_rounded),
      UserToastType.error => (TazaColors.dealRed, Icons.error_rounded),
      UserToastType.warning => (TazaColors.warmGold, Icons.warning_amber_rounded),
      UserToastType.info => (TazaColors.brandBurntOrange, Icons.notifications_active_rounded),
    };

    return TweenAnimationBuilder<double>(
      duration: const Duration(milliseconds: 220),
      curve: Curves.easeOutCubic,
      tween: Tween(begin: 0.0, end: 1.0),
      builder: (context, t, child) {
        return Transform.translate(
          offset: Offset((1 - t) * 24, 0),
          child: Opacity(opacity: t.clamp(0.0, 1.0), child: child),
        );
      },
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          onTap: () => UserToast.dismiss(entry.id),
          borderRadius: BorderRadius.circular(16),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
            decoration: BoxDecoration(
              color: AppColors.obsidian.withValues(alpha: 0.96),
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: accent.withValues(alpha: 0.45), width: 1.2),
              boxShadow: [
                BoxShadow(
                  color: Colors.black.withValues(alpha: 0.24),
                  blurRadius: 18,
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
                    color: accent.withValues(alpha: 0.16),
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
                            fontFamily: AppTheme.fontFamily,
                            fontSize: 12.5,
                            fontWeight: FontWeight.w800,
                            color: Colors.white,
                          ),
                        ),
                      Text(
                        entry.message,
                        style: const TextStyle(
                          fontFamily: AppTheme.fontFamily,
                          fontSize: 13,
                          fontWeight: FontWeight.w600,
                          color: Color(0xFFF3F4F6),
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 8),
                const Icon(Icons.close_rounded, color: Color(0xFF9CA3AF), size: 16),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
