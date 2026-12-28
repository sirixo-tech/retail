import 'dart:async';
import 'dart:ui';
import 'package:flutter/material.dart';
import '../state/app_state.dart';
import 'error_humanizer.dart';
import 'theme.dart';

enum UserToastType { info, success, warning, error }

class _ToastEntry {
  _ToastEntry({
    required this.id,
    required this.message,
    required this.type,
    this.title,
    this.actionLabel,
    this.onAction,
    this.dismissing = false,
  });

  final int id;
  final String message;
  final String? title;
  final UserToastType type;
  final String? actionLabel;
  final VoidCallback? onAction;
  final bool dismissing;

  _ToastEntry copyWith({bool? dismissing}) => _ToastEntry(
        id: id,
        message: message,
        title: title,
        type: type,
        actionLabel: actionLabel,
        onAction: onAction,
        dismissing: dismissing ?? this.dismissing,
      );
}

/// Global top notification & foreground FCM banner service mounted in `MaterialApp.builder`.
/// Features swipe-to-dismiss, smooth enter & exit animations, optional CTA button,
/// automatic error humanization, and iOS Liquid Glass frosted tint when enabled!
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
    String? actionLabel,
    VoidCallback? onAction,
  }) {
    final cleanedMessage = type == UserToastType.error
        ? UserErrorHumanizer.humanize(message)
        : message.trim();
    if (cleanedMessage.isEmpty) return;

    final id = ++_seq;
    final entry = _ToastEntry(
      id: id,
      title: title,
      message: cleanedMessage,
      type: type,
      actionLabel: actionLabel,
      onAction: onAction,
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

  static void success(
    String message, {
    String? title,
    String? actionLabel,
    VoidCallback? onAction,
  }) =>
      show(
        message,
        title: title,
        type: UserToastType.success,
        actionLabel: actionLabel,
        onAction: onAction,
      );

  static void error(
    String message, {
    String? title,
    String? actionLabel,
    VoidCallback? onAction,
  }) =>
      show(
        message,
        title: title,
        type: UserToastType.error,
        duration: const Duration(seconds: 4),
        actionLabel: actionLabel,
        onAction: onAction,
      );

  static void warning(
    String message, {
    String? title,
    String? actionLabel,
    VoidCallback? onAction,
  }) =>
      show(
        message,
        title: title,
        type: UserToastType.warning,
        actionLabel: actionLabel,
        onAction: onAction,
      );

  static void info(
    String message, {
    String? title,
    String? actionLabel,
    VoidCallback? onAction,
  }) =>
      show(
        message,
        title: title,
        type: UserToastType.info,
        actionLabel: actionLabel,
        onAction: onAction,
      );

  /// Smooth exit transition before removing from overlay stack.
  static void dismiss(int id, {bool immediate = false}) {
    _timers.remove(id)?.cancel();
    if (immediate) {
      final updated = _entries.value.where((e) => e.id != id).toList();
      if (updated.length != _entries.value.length) {
        _entries.value = updated;
      }
      return;
    }
    final exists = _entries.value.any((e) => e.id == id && !e.dismissing);
    if (!exists) return;
    _entries.value = _entries.value
        .map((e) => e.id == id ? e.copyWith(dismissing: true) : e)
        .toList();
    _timers[id] = Timer(const Duration(milliseconds: 190), () {
      _timers.remove(id);
      final updated = _entries.value.where((e) => e.id != id).toList();
      if (updated.length != _entries.value.length) {
        _entries.value = updated;
      }
    });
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
    final isGlass = AppStateScope.maybeOf(context)?.isLiquidGlassEnabled ?? false;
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
                  constraints: const BoxConstraints(maxWidth: 380),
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
                                child: _ToastBanner(
                                  entry: entry,
                                  isGlass: isGlass,
                                ),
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
  const _ToastBanner({
    required this.entry,
    required this.isGlass,
  });

  final _ToastEntry entry;
  final bool isGlass;

  @override
  Widget build(BuildContext context) {
    final (Color accent, IconData icon) = switch (entry.type) {
      UserToastType.success => (TazaColors.emeraldCart, Icons.check_circle_rounded),
      UserToastType.error => (TazaColors.dealRed, Icons.error_rounded),
      UserToastType.warning => (TazaColors.warmGold, Icons.warning_amber_rounded),
      UserToastType.info => (TazaColors.brandBurntOrange, Icons.notifications_active_rounded),
    };

    final innerCard = Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: () => UserToast.dismiss(entry.id),
        borderRadius: BorderRadius.circular(18),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
          decoration: BoxDecoration(
            color: isGlass
                ? const Color(0xFF141820).withValues(alpha: 0.78)
                : const Color(0xFF141820).withValues(alpha: 0.96),
            borderRadius: BorderRadius.circular(18),
            border: Border.all(
              color: isGlass
                  ? Colors.white.withValues(alpha: 0.18)
                  : accent.withValues(alpha: 0.45),
              width: 1.1,
            ),
            boxShadow: [
              BoxShadow(
                color: Colors.black.withValues(alpha: 0.24),
                blurRadius: 20,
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
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontFamily: AppTheme.fontFamily,
                          fontSize: 12.5,
                          fontWeight: FontWeight.w800,
                          color: Colors.white,
                        ),
                      ),
                    Text(
                      entry.message,
                      maxLines: 3,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontFamily: AppTheme.fontFamily,
                        fontSize: 13,
                        fontWeight: FontWeight.w600,
                        color: const Color(0xFFF3F4F6),
                      ),
                    ),
                  ],
                ),
              ),
              if (entry.actionLabel != null && entry.onAction != null) ...[
                const SizedBox(width: 8),
                TextButton(
                  onPressed: () {
                    final action = entry.onAction;
                    UserToast.dismiss(entry.id, immediate: true);
                    action?.call();
                  },
                  style: TextButton.styleFrom(
                    foregroundColor: Colors.white,
                    backgroundColor: accent.withValues(alpha: 0.25),
                    padding: const EdgeInsets.symmetric(
                      horizontal: 10,
                      vertical: 5,
                    ),
                    minimumSize: Size.zero,
                    tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(10),
                    ),
                  ),
                  child: Text(
                    entry.actionLabel!,
                    style: TextStyle(
                      fontFamily: AppTheme.fontFamily,
                      fontSize: 11.5,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
              ],
              const SizedBox(width: 6),
              const Icon(Icons.close_rounded, color: Color(0xFF9CA3AF), size: 16),
            ],
          ),
        ),
      ),
    );

    final surfaced = isGlass
        ? ClipRRect(
            borderRadius: BorderRadius.circular(18),
            child: BackdropFilter(
              filter: ImageFilter.blur(sigmaX: 16, sigmaY: 16),
              child: innerCard,
            ),
          )
        : innerCard;

    return Dismissible(
      key: ValueKey('toast_dismiss_${entry.id}'),
      direction: DismissDirection.horizontal,
      onDismissed: (_) => UserToast.dismiss(entry.id, immediate: true),
      child: AnimatedOpacity(
        duration: const Duration(milliseconds: 180),
        opacity: entry.dismissing ? 0.0 : 1.0,
        child: AnimatedSlide(
          duration: const Duration(milliseconds: 180),
          curve: Curves.easeOutCubic,
          offset: entry.dismissing ? const Offset(0, -0.25) : Offset.zero,
          child: TweenAnimationBuilder<double>(
            duration: const Duration(milliseconds: 220),
            curve: Curves.easeOutCubic,
            tween: Tween(begin: 0.0, end: 1.0),
            builder: (context, t, child) {
              return Transform.translate(
                offset: Offset(0, (1 - t) * -14),
                child: Opacity(opacity: t.clamp(0.0, 1.0), child: child),
              );
            },
            child: surfaced,
          ),
        ),
      ),
    );
  }
}
