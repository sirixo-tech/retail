import 'dart:ui';
import 'package:flutter/material.dart';
import '../core/theme.dart';
import '../state/app_state.dart';

extension TazaGlassContext on BuildContext {
  /// Returns `true` when iOS Liquid Glass mode is active via Super Admin
  /// `user_app_appearance.ui_style == 'liquid_glass'` or the shopper's local
  /// Appearance override (when `allowUserOverride == true`).
  bool get isLiquidGlass =>
      AppStateScope.maybeOf(this)?.isLiquidGlassEnabled ?? false;
}

/// GPU-conscious iOS Liquid Glass surface:
/// - When `isGlass == true`: renders `ClipRRect` + `BackdropFilter(sigma: 18)`
///   + translucent tint gradient + specular 1px top highlight border + soft shadow.
/// - When `isGlass == false` (Classic default): renders a crisp solid `#FFFFFF`
///   (light) / `#181B20` (dark) card with `#E8EAED` / `#282D37` border and zero
///   `BackdropFilter` GPU cost.
class TazaGlassSurface extends StatelessWidget {
  const TazaGlassSurface({
    super.key,
    required this.child,
    this.borderRadius = const BorderRadius.all(Radius.circular(20)),
    this.padding,
    this.margin,
    this.blurSigma = 18.0,
    this.isGlassOverride,
    this.solidColor,
    this.borderColor,
    this.boxShadow,
    this.width,
    this.height,
  });

  final Widget child;
  final BorderRadius borderRadius;
  final EdgeInsetsGeometry? padding;
  final EdgeInsetsGeometry? margin;
  final double blurSigma;
  final bool? isGlassOverride;
  final Color? solidColor;
  final Color? borderColor;
  final List<BoxShadow>? boxShadow;
  final double? width;
  final double? height;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final glass = isGlassOverride ?? context.isLiquidGlass;

    if (!glass) {
      return Container(
        width: width,
        height: height,
        margin: margin,
        padding: padding,
        decoration: BoxDecoration(
          color: solidColor ?? taza.surface,
          borderRadius: borderRadius,
          border: Border.all(color: borderColor ?? taza.border, width: 1),
          boxShadow: boxShadow ??
              [
                BoxShadow(
                  color: Colors.black
                      .withValues(alpha: taza.isDark ? 0.24 : 0.05),
                  blurRadius: 12,
                  offset: const Offset(0, 4),
                ),
              ],
        ),
        child: child,
      );
    }

    final topTint = taza.isDark
        ? const Color(0xFF1F242E).withValues(alpha: 0.78)
        : Colors.white.withValues(alpha: 0.76);
    final bottomTint = taza.isDark
        ? const Color(0xFF141820).withValues(alpha: 0.64)
        : const Color(0xFFF5F6F8).withValues(alpha: 0.62);
    final specularBorder = borderColor ??
        (taza.isDark
            ? Colors.white.withValues(alpha: 0.14)
            : Colors.white.withValues(alpha: 0.78));

    return Container(
      width: width,
      height: height,
      margin: margin,
      decoration: BoxDecoration(
        borderRadius: borderRadius,
        boxShadow: boxShadow ??
            [
              BoxShadow(
                color: Colors.black
                    .withValues(alpha: taza.isDark ? 0.36 : 0.10),
                blurRadius: 24,
                offset: const Offset(0, 8),
              ),
            ],
      ),
      child: ClipRRect(
        borderRadius: borderRadius,
        child: BackdropFilter(
          filter: ImageFilter.blur(sigmaX: blurSigma, sigmaY: blurSigma),
          child: Container(
            padding: padding,
            decoration: BoxDecoration(
              borderRadius: borderRadius,
              gradient: LinearGradient(
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
                colors: [topTint, bottomTint],
              ),
              border: Border.all(color: specularBorder, width: 1.0),
            ),
            child: child,
          ),
        ),
      ),
    );
  }
}

/// Modern rounded modal dialog card (replaces raw Material `AlertDialog`)
/// with automatic Liquid Glass support and crisp pure-white classic fallback.
Future<T?> showTazaModalDialog<T>({
  required BuildContext context,
  required String title,
  String? subtitle,
  Widget? content,
  IconData? icon,
  Color? iconColor,
  String? cancelLabel,
  String? confirmLabel,
  Color? confirmColor,
  bool isDestructive = false,
  VoidCallback? onConfirm,
  T? cancelResult,
  T? confirmResult,
  bool barrierDismissible = true,
}) {
  return showGeneralDialog<T>(
    context: context,
    barrierDismissible: barrierDismissible,
    barrierLabel: 'Dismiss dialog',
    barrierColor: Colors.black.withValues(alpha: 0.48),
    transitionDuration: const Duration(milliseconds: 220),
    pageBuilder: (ctx, _, _) {
      final taza = ctx.taza;
      final accent = isDestructive
          ? taza.dealRed
          : (confirmColor ?? taza.brand);
      return SafeArea(
        child: Center(
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 22),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 400),
              child: Material(
                color: Colors.transparent,
                child: TazaGlassSurface(
                  borderRadius: BorderRadius.circular(24),
                  padding: const EdgeInsets.fromLTRB(22, 22, 22, 18),
                  child: SingleChildScrollView(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            if (icon != null) ...[
                              Container(
                                width: 42,
                                height: 42,
                                decoration: BoxDecoration(
                                  color: (iconColor ?? accent)
                                      .withValues(alpha: 0.12),
                                  borderRadius: BorderRadius.circular(13),
                                ),
                                child: Icon(
                                  icon,
                                  color: iconColor ?? accent,
                                  size: 22,
                                ),
                              ),
                              const SizedBox(width: 12),
                            ],
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    title,
                                    style: TazaType.sectionTitle(
                                      size: 18,
                                      color: taza.ink,
                                    ),
                                  ),
                                  if (subtitle != null &&
                                      subtitle.trim().isNotEmpty) ...[
                                    const SizedBox(height: 6),
                                    Text(
                                      subtitle,
                                      style: TextStyle(
                                        fontFamily: AppTheme.fontFamily,
                                        fontSize: 13.5,
                                        height: 1.45,
                                        color: taza.inkMuted,
                                      ),
                                    ),
                                  ],
                                ],
                              ),
                            ),
                          ],
                        ),
                        if (content != null) ...[
                          const SizedBox(height: 16),
                          content,
                        ],
                        if (cancelLabel != null || confirmLabel != null) ...[
                          const SizedBox(height: 20),
                          Row(
                            children: [
                              if (cancelLabel != null)
                                Expanded(
                                  child: OutlinedButton(
                                    onPressed: () =>
                                        Navigator.of(ctx).pop(cancelResult),
                                    style: OutlinedButton.styleFrom(
                                      minimumSize: const Size(0, 46),
                                      shape: RoundedRectangleBorder(
                                        borderRadius: BorderRadius.circular(13),
                                      ),
                                    ),
                                    child: Text(cancelLabel),
                                  ),
                                ),
                              if (cancelLabel != null && confirmLabel != null)
                                const SizedBox(width: 10),
                              if (confirmLabel != null)
                                Expanded(
                                  child: FilledButton(
                                    onPressed: () {
                                      if (onConfirm != null) {
                                        onConfirm();
                                      } else {
                                        Navigator.of(ctx).pop(confirmResult);
                                      }
                                    },
                                    style: FilledButton.styleFrom(
                                      backgroundColor: accent,
                                      foregroundColor: Colors.white,
                                      minimumSize: const Size(0, 46),
                                      shape: RoundedRectangleBorder(
                                        borderRadius: BorderRadius.circular(13),
                                      ),
                                    ),
                                    child: Text(confirmLabel),
                                  ),
                                ),
                            ],
                          ),
                        ],
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      );
    },
    transitionBuilder: (_, anim, _, child) {
      final curved = CurvedAnimation(parent: anim, curve: Curves.easeOutCubic);
      return FadeTransition(
        opacity: curved,
        child: ScaleTransition(
          scale: Tween<double>(begin: 0.94, end: 1.0).animate(curved),
          child: child,
        ),
      );
    },
  );
}

class TazaSheetAction<T> {
  const TazaSheetAction({
    required this.value,
    required this.label,
    required this.icon,
    this.subtitle,
    this.isDestructive = false,
  });

  final T value;
  final String label;
  final String? subtitle;
  final IconData icon;
  final bool isDestructive;
}

/// Modern rounded bottom action sheet (replaces raw Material `PopupMenuButton`)
/// with automatic Liquid Glass support.
Future<T?> showTazaActionSheet<T>({
  required BuildContext context,
  required String title,
  String? subtitle,
  required List<TazaSheetAction<T>> actions,
}) {
  return showModalBottomSheet<T>(
    context: context,
    backgroundColor: Colors.transparent,
    isScrollControlled: true,
    builder: (ctx) {
      final taza = ctx.taza;
      return SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
          child: TazaGlassSurface(
            borderRadius: BorderRadius.circular(24),
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 14),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Center(
                  child: Container(
                    width: 38,
                    height: 4,
                    decoration: BoxDecoration(
                      color: taza.border,
                      borderRadius: BorderRadius.circular(99),
                    ),
                  ),
                ),
                const SizedBox(height: 12),
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 6),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        title,
                        style: TazaType.sectionTitle(size: 16.5, color: taza.ink),
                      ),
                      if (subtitle != null && subtitle.trim().isNotEmpty) ...[
                        const SizedBox(height: 2),
                        Text(
                          subtitle,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontFamily: AppTheme.fontFamily,
                            fontSize: 12.5,
                            color: taza.inkMuted,
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
                const SizedBox(height: 10),
                ...actions.map((action) {
                  final color = action.isDestructive ? taza.dealRed : taza.ink;
                  return Padding(
                    padding: const EdgeInsets.only(bottom: 4),
                    child: Material(
                      color: Colors.transparent,
                      child: InkWell(
                        onTap: () => Navigator.of(ctx).pop(action.value),
                        borderRadius: BorderRadius.circular(14),
                        child: Padding(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 10,
                            vertical: 12,
                          ),
                          child: Row(
                            children: [
                              Container(
                                width: 36,
                                height: 36,
                                decoration: BoxDecoration(
                                  color: action.isDestructive
                                      ? taza.dealRed.withValues(alpha: 0.1)
                                      : taza.highlightTile,
                                  borderRadius: BorderRadius.circular(10),
                                ),
                                child: Icon(
                                  action.icon,
                                  size: 19,
                                  color: color,
                                ),
                              ),
                              const SizedBox(width: 12),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      action.label,
                                      style: TextStyle(
                                        fontFamily: AppTheme.fontFamily,
                                        fontSize: 14.5,
                                        fontWeight: FontWeight.w700,
                                        color: color,
                                      ),
                                    ),
                                    if (action.subtitle != null) ...[
                                      const SizedBox(height: 1),
                                      Text(
                                        action.subtitle!,
                                        style: TextStyle(
                                          fontFamily: AppTheme.fontFamily,
                                          fontSize: 12,
                                          color: taza.inkMuted,
                                        ),
                                      ),
                                    ],
                                  ],
                                ),
                              ),
                              Icon(
                                Icons.chevron_right_rounded,
                                size: 18,
                                color: taza.inkMuted,
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                  );
                }),
              ],
            ),
          ),
        ),
      );
    },
  );
}
