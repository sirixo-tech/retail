import 'package:flutter/material.dart';
import 'pos_breakpoints.dart';
import 'theme.dart';

/// Marks whether a modal subtree is already presented inside a bottom sheet
/// (via [PosModal.show] on `< 600 dp` viewports) so [PosGradientModal] renders
/// edge-to-edge without an extra outer [Dialog] wrapper.
class PosModalScope extends InheritedWidget {
  final bool isSheet;

  const PosModalScope({
    super.key,
    required this.isSheet,
    required super.child,
  });

  static bool isSheetOf(BuildContext context) {
    return context
            .dependOnInheritedWidgetOfExactType<PosModalScope>()
            ?.isSheet ??
        false;
  }

  @override
  bool updateShouldNotify(PosModalScope oldWidget) =>
      isSheet != oldWidget.isSheet;
}

/// Width-adaptive modal presentation utility for SelfX POS:
///  - `< 600 dp` (phones / narrow split-screen): full-height draggable rounded bottom sheet
///    respecting `MediaQuery.viewInsetsOf(context).bottom` and `SafeArea`.
///  - `>= 600 dp` (tablets / desktop / Windows): centered [Dialog] via `showDialog`.
class PosModal {
  PosModal._();

  static Future<T?> show<T>({
    required BuildContext context,
    required WidgetBuilder builder,
    bool barrierDismissible = true,
    bool useRootNavigator = false,
    Color? barrierColor,
  }) {
    if (PosBreakpoints.isCompactContext(context)) {
      return showModalBottomSheet<T>(
        context: context,
        isScrollControlled: true,
        isDismissible: barrierDismissible,
        enableDrag: barrierDismissible,
        useSafeArea: true,
        useRootNavigator: useRootNavigator,
        barrierColor: barrierColor,
        backgroundColor: Colors.transparent,
        builder: (ctx) => PosModalScope(
          isSheet: true,
          child: AnimatedPadding(
            duration: const Duration(milliseconds: 120),
            curve: Curves.easeOut,
            padding: EdgeInsets.only(
              bottom: MediaQuery.viewInsetsOf(ctx).bottom,
            ),
            child: builder(ctx),
          ),
        ),
      );
    }

    return showDialog<T>(
      context: context,
      barrierDismissible: barrierDismissible,
      useRootNavigator: useRootNavigator,
      barrierColor: barrierColor,
      builder: builder,
    );
  }
}

/// Canonical SelfX POS Popup Shell (Strict Image 3 Design Rule + Mobile Sheet Adaptation):
///  - Desktop (`>= 600 dp`): Rounded 24px opaque centered Dialog with ambient elevation
///  - Compact (`< 600 dp`): Full-width rounded bottom sheet with drag handle, safe-area footer,
///    and keyboard-safe constraints (never clips on 360 dp phones!)
///  - Full-bleed purple-violet gradient header (`#6D28D9 -> #8B5CF6`)
///  - Translucent icon tile, uppercase tracked eyebrow, bold white title, optional count/subtitle
///  - Optional translucent pill header CTA (e.g. "+ Quick Add Customer", "Configure Printer")
///  - Circular translucent X close button
class PosGradientModal extends StatelessWidget {
  final String eyebrow;
  final String title;
  final String? subtitle;
  final IconData icon;
  final Widget? headerAction;
  final Widget body;
  final Widget? footer;
  final double maxWidth;
  final double maxHeight;
  final VoidCallback? onClose;
  final bool showCloseButton;

  const PosGradientModal({
    super.key,
    required this.eyebrow,
    required this.title,
    this.subtitle,
    required this.icon,
    this.headerAction,
    required this.body,
    this.footer,
    this.maxWidth = 480,
    this.maxHeight = 700,
    this.onClose,
    this.showCloseButton = true,
  });

  @override
  Widget build(BuildContext context) {
    final screenSize = MediaQuery.sizeOf(context);
    final isSheet = PosModalScope.isSheetOf(context);
    final isCompact = isSheet || PosBreakpoints.isCompact(screenSize.width);
    final isDark = PosTheme.isDark(context);

    final radius = isCompact
        ? const BorderRadius.vertical(top: Radius.circular(24))
        : BorderRadius.circular(24);

    final effectiveMaxHeight = isCompact
        ? (screenSize.height * 0.92).clamp(260.0, screenSize.height)
        : maxHeight;

    final modalSurface = ClipRRect(
      borderRadius: radius,
      clipBehavior: Clip.antiAlias,
      child: Material(
        color: PosTheme.surfaceOf(context),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            // Edge-to-edge Vibrant Purple-Violet Gradient Header (zero outer border seam)
            DecoratedBox(
              decoration: const BoxDecoration(
                gradient: PosTheme.drawerHeaderGradient,
              ),
              child: Padding(
                padding: isCompact
                    ? const EdgeInsets.fromLTRB(14, 8, 10, 14)
                    : const EdgeInsets.fromLTRB(18, 16, 14, 16),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (isCompact) ...[
                      Container(
                        width: 38,
                        height: 4,
                        margin: const EdgeInsets.only(bottom: 10),
                        decoration: BoxDecoration(
                          color: Colors.white.withValues(alpha: 0.42),
                          borderRadius: BorderRadius.circular(999),
                        ),
                      ),
                    ],
                    Row(
                      children: [
                        Container(
                          width: isCompact ? 36 : 40,
                          height: isCompact ? 36 : 40,
                          decoration: BoxDecoration(
                            color: Colors.white.withValues(alpha: 0.16),
                            borderRadius: BorderRadius.circular(12),
                            border: Border.all(
                              color: Colors.white.withValues(alpha: 0.24),
                            ),
                          ),
                          child: Icon(
                            icon,
                            color: Colors.white,
                            size: isCompact ? 18 : 20,
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                eyebrow.toUpperCase(),
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  color: Colors.white.withValues(alpha: 0.84),
                                  fontSize: 10,
                                  fontWeight: FontWeight.w800,
                                  letterSpacing: 0.8,
                                ),
                              ),
                              const SizedBox(height: 1),
                              Text(
                                title,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  color: Colors.white,
                                  fontSize: isCompact ? 15.5 : 16.5,
                                  fontWeight: FontWeight.w800,
                                  letterSpacing: -0.3,
                                ),
                              ),
                              if (subtitle != null && subtitle!.isNotEmpty)
                                Text(
                                  subtitle!,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(
                                    color: Colors.white.withValues(alpha: 0.86),
                                    fontSize: 11.5,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                            ],
                          ),
                        ),
                        if (headerAction != null) ...[
                          const SizedBox(width: 6),
                          ConstrainedBox(
                            constraints: BoxConstraints(
                              maxWidth: isCompact ? 132 : 220,
                            ),
                            child: headerAction!,
                          ),
                        ],
                        if (showCloseButton) ...[
                          const SizedBox(width: 4),
                          Material(
                            color: Colors.transparent,
                            child: InkWell(
                              onTap:
                                  onClose ?? () => Navigator.of(context).pop(),
                              borderRadius: BorderRadius.circular(999),
                              child: SizedBox(
                                width: isCompact ? 44 : 36,
                                height: isCompact ? 44 : 36,
                                child: Center(
                                  child: Container(
                                    width: 34,
                                    height: 34,
                                    decoration: BoxDecoration(
                                      shape: BoxShape.circle,
                                      color: Colors.white.withValues(
                                        alpha: 0.16,
                                      ),
                                      border: Border.all(
                                        color: Colors.white.withValues(
                                          alpha: 0.22,
                                        ),
                                      ),
                                    ),
                                    child: const Icon(
                                      Icons.close_rounded,
                                      color: Colors.white,
                                      size: 17,
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ],
                      ],
                    ),
                  ],
                ),
              ),
            ),

            // Modal Body
            Flexible(child: body),

            // Optional Footer Strip
            if (footer != null)
              Container(
                padding: EdgeInsets.fromLTRB(
                  isCompact ? 14 : 18,
                  12,
                  isCompact ? 14 : 18,
                  14,
                ),
                decoration: BoxDecoration(
                  color: PosTheme.mutedSurfaceOf(
                    context,
                  ).withValues(alpha: 0.65),
                  border: Border(
                    top: BorderSide(color: PosTheme.borderOf(context)),
                  ),
                ),
                child: isCompact
                    ? SafeArea(top: false, child: footer!)
                    : footer!,
              ),
          ],
        ),
      ),
    );

    if (isSheet) {
      return ConstrainedBox(
        constraints: BoxConstraints(
          maxWidth: double.infinity,
          maxHeight: effectiveMaxHeight,
        ),
        child: DecoratedBox(
          decoration: BoxDecoration(
            borderRadius: radius,
            boxShadow: [
              BoxShadow(
                color: const Color(0xFF14122B).withValues(
                  alpha: isDark ? 0.55 : 0.20,
                ),
                blurRadius: 32,
                offset: const Offset(0, -8),
              ),
            ],
          ),
          child: modalSurface,
        ),
      );
    }

    if (isCompact) {
      // Fallback for compact viewports when opened via raw `showDialog` or mounted directly
      return Dialog(
        alignment: Alignment.bottomCenter,
        backgroundColor: Colors.transparent,
        elevation: 0,
        insetPadding: const EdgeInsets.only(top: 16),
        child: ConstrainedBox(
          constraints: BoxConstraints(
            maxWidth: screenSize.width,
            maxHeight: effectiveMaxHeight,
          ),
          child: modalSurface,
        ),
      );
    }

    return Dialog(
      backgroundColor: Colors.transparent,
      elevation: 0,
      insetPadding: const EdgeInsets.symmetric(horizontal: 18, vertical: 20),
      child: ConstrainedBox(
        constraints: BoxConstraints(maxWidth: maxWidth, maxHeight: maxHeight),
        child: DecoratedBox(
          decoration: BoxDecoration(
            borderRadius: radius,
            boxShadow: [
              BoxShadow(
                color: const Color(0xFF14122B).withValues(
                  alpha: isDark ? 0.58 : 0.24,
                ),
                blurRadius: 48,
                offset: const Offset(0, 18),
              ),
            ],
          ),
          child: modalSurface,
        ),
      ),
    );
  }

  /// Translucent pill button matching Image 3's "+ Quick Add Customer" button inside the gradient header.
  static Widget headerPillButton({
    required IconData icon,
    required String label,
    required VoidCallback onTap,
  }) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(999),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
        decoration: BoxDecoration(
          color: Colors.white.withValues(alpha: 0.16),
          borderRadius: BorderRadius.circular(999),
          border: Border.all(color: Colors.white.withValues(alpha: 0.28)),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 14, color: Colors.white),
            const SizedBox(width: 5),
            Flexible(
              child: Text(
                label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                  color: Colors.white,
                  fontSize: 11.5,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
