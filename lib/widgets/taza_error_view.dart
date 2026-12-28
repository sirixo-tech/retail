import 'package:flutter/material.dart';
import '../core/error_humanizer.dart';
import '../core/theme.dart';

enum TazaErrorKind {
  network,
  server,
  empty,
  notFound,
}

/// Reusable professional Taza error & empty state view with crisp custom
/// vector badge illustrations, human-friendly copy, primary burnt-orange
/// `Try Again` CTA, and optional secondary action.
class TazaErrorView extends StatelessWidget {
  const TazaErrorView({
    super.key,
    required this.kind,
    this.title,
    this.message,
    this.retryLabel = 'Try Again',
    this.onRetry,
    this.secondaryLabel,
    this.onSecondary,
    this.compact = false,
  });

  factory TazaErrorView.fromError(
    Object error, {
    Key? key,
    String? title,
    String retryLabel = 'Try Again',
    VoidCallback? onRetry,
    String? secondaryLabel,
    VoidCallback? onSecondary,
    bool compact = false,
  }) {
    final raw = error.toString();
    final lower = raw.toLowerCase();
    final TazaErrorKind detected;
    if (lower.contains('cannot reach') ||
        lower.contains('socket') ||
        lower.contains('network') ||
        lower.contains('timeout') ||
        lower.contains('connection') ||
        lower.contains('offline')) {
      detected = TazaErrorKind.network;
    } else if (lower.contains('404') || lower.contains('not found')) {
      detected = TazaErrorKind.notFound;
    } else {
      detected = TazaErrorKind.server;
    }
    return TazaErrorView(
      key: key,
      kind: detected,
      title: title,
      message: UserErrorHumanizer.humanize(error),
      retryLabel: retryLabel,
      onRetry: onRetry,
      secondaryLabel: secondaryLabel,
      onSecondary: onSecondary,
      compact: compact,
    );
  }

  final TazaErrorKind kind;
  final String? title;
  final String? message;
  final String retryLabel;
  final VoidCallback? onRetry;
  final String? secondaryLabel;
  final VoidCallback? onSecondary;
  final bool compact;

  String get _defaultTitle => switch (kind) {
        TazaErrorKind.network => 'Connection interrupted',
        TazaErrorKind.server => 'Unable to load right now',
        TazaErrorKind.empty => 'Nothing here yet',
        TazaErrorKind.notFound => 'We couldn\'t find that',
      };

  String get _defaultMessage => switch (kind) {
        TazaErrorKind.network =>
          'Check your internet connection or Server Settings and try again.',
        TazaErrorKind.server =>
          'We ran into a temporary server hiccup. Please give it another try.',
        TazaErrorKind.empty =>
          'Check back shortly or browse another aisle to explore available items.',
        TazaErrorKind.notFound =>
          'This item or order may have moved or is no longer available.',
      };

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final resolvedTitle = (title != null && title!.trim().isNotEmpty)
        ? title!.trim()
        : _defaultTitle;
    final resolvedMessage = (message != null && message!.trim().isNotEmpty)
        ? message!.trim()
        : _defaultMessage;

    if (compact) {
      return Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: taza.surface,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(
            color: kind == TazaErrorKind.empty
                ? taza.border
                : taza.dealRed.withValues(alpha: 0.35),
          ),
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            _ErrorEmblemBadge(kind: kind, size: 42),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    resolvedTitle,
                    style: TazaType.sectionTitle(size: 14, color: taza.ink),
                  ),
                  const SizedBox(height: 3),
                  Text(
                    resolvedMessage,
                    maxLines: 3,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontFamily: AppTheme.fontFamily,
                      fontSize: 12.5,
                      height: 1.35,
                      color: taza.inkMuted,
                    ),
                  ),
                  if (onRetry != null) ...[
                    const SizedBox(height: 10),
                    SizedBox(
                      height: 36,
                      child: FilledButton.icon(
                        key: const Key('taza_error_retry_btn'),
                        onPressed: onRetry,
                        style: FilledButton.styleFrom(
                          backgroundColor: taza.brand,
                          minimumSize: const Size(0, 36),
                          padding: const EdgeInsets.symmetric(horizontal: 14),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(10),
                          ),
                          textStyle: TextStyle(
                            fontFamily: AppTheme.fontFamily,
                            fontSize: 12.5,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                        icon: const Icon(Icons.refresh_rounded, size: 15),
                        label: Text(retryLabel),
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ],
        ),
      );
    }

    return Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 380),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 32),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              _ErrorEmblemBadge(kind: kind, size: 84),
              const SizedBox(height: 18),
              Text(
                resolvedTitle,
                textAlign: TextAlign.center,
                style: TazaType.sectionTitle(size: 19, color: taza.ink),
              ),
              const SizedBox(height: 8),
              Text(
                resolvedMessage,
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontFamily: AppTheme.fontFamily,
                  fontSize: 13.5,
                  height: 1.45,
                  color: taza.inkMuted,
                ),
              ),
              if (onRetry != null || (secondaryLabel != null && onSecondary != null)) ...[
                const SizedBox(height: 22),
                Wrap(
                  spacing: 10,
                  runSpacing: 10,
                  alignment: WrapAlignment.center,
                  children: [
                    if (onRetry != null)
                      FilledButton.icon(
                        key: const Key('taza_error_retry_btn'),
                        onPressed: onRetry,
                        style: FilledButton.styleFrom(
                          backgroundColor: taza.brand,
                          foregroundColor: Colors.white,
                          minimumSize: const Size(140, 46),
                          padding: const EdgeInsets.symmetric(horizontal: 20),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(14),
                          ),
                        ),
                        icon: Icon(
                          kind == TazaErrorKind.empty
                              ? Icons.arrow_forward_rounded
                              : Icons.refresh_rounded,
                          size: 18,
                        ),
                        label: Text(retryLabel),
                      ),
                    if (secondaryLabel != null && onSecondary != null)
                      OutlinedButton(
                        key: const Key('taza_error_secondary_btn'),
                        onPressed: onSecondary,
                        style: OutlinedButton.styleFrom(
                          minimumSize: const Size(120, 46),
                          padding: const EdgeInsets.symmetric(horizontal: 18),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(14),
                          ),
                        ),
                        child: Text(secondaryLabel!),
                      ),
                  ],
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class _ErrorEmblemBadge extends StatelessWidget {
  const _ErrorEmblemBadge({
    required this.kind,
    required this.size,
  });

  final TazaErrorKind kind;
  final double size;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final outerBg = switch (kind) {
      TazaErrorKind.network => taza.peachSoft,
      TazaErrorKind.server => taza.isDark
          ? const Color(0xFF331B19)
          : TazaColors.dealRedSoft,
      TazaErrorKind.empty => taza.pastelButter,
      TazaErrorKind.notFound => taza.pastelLinen,
    };
    final ringColor = switch (kind) {
      TazaErrorKind.network => taza.brand.withValues(alpha: 0.22),
      TazaErrorKind.server => taza.dealRed.withValues(alpha: 0.24),
      TazaErrorKind.empty => TazaColors.warmGold.withValues(alpha: 0.30),
      TazaErrorKind.notFound => taza.border,
    };
    final accent = switch (kind) {
      TazaErrorKind.network => taza.brand,
      TazaErrorKind.server => taza.dealRed,
      TazaErrorKind.empty => taza.brand,
      TazaErrorKind.notFound => taza.isDark ? taza.brand : taza.cocoa,
    };

    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        color: outerBg,
        shape: BoxShape.circle,
        border: Border.all(color: ringColor, width: 1.5),
      ),
      alignment: Alignment.center,
      child: CustomPaint(
        size: Size.square(size * 0.48),
        painter: _TazaErrorIllustrationPainter(
          kind: kind,
          strokeColor: taza.ink,
          accentColor: accent,
        ),
      ),
    );
  }
}

class _TazaErrorIllustrationPainter extends CustomPainter {
  const _TazaErrorIllustrationPainter({
    required this.kind,
    required this.strokeColor,
    required this.accentColor,
  });

  final TazaErrorKind kind;
  final Color strokeColor;
  final Color accentColor;

  @override
  void paint(Canvas canvas, Size size) {
    final sx = size.width / 24.0;
    final sy = size.height / 24.0;
    canvas.scale(sx, sy);

    final stroke = Paint()
      ..color = strokeColor
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.85
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;

    final accentStroke = Paint()
      ..color = accentColor
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.9
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;

    final accentFill = Paint()
      ..color = accentColor
      ..style = PaintingStyle.fill;

    switch (kind) {
      case TazaErrorKind.network:
        // Cloud with disconnected slash
        canvas.drawPath(
          Path()
            ..moveTo(6.5, 17.5)
            ..lineTo(17.5, 17.5)
            ..cubicTo(20.2, 17.5, 21.5, 15.6, 21.5, 13.4)
            ..cubicTo(21.5, 11.4, 20.0, 9.8, 18.0, 9.6)
            ..cubicTo(17.4, 6.6, 14.8, 4.8, 11.8, 5.2)
            ..cubicTo(9.4, 5.5, 7.6, 7.2, 7.2, 9.5)
            ..cubicTo(4.6, 9.8, 2.8, 11.6, 2.8, 14.0)
            ..cubicTo(2.8, 16.0, 4.4, 17.5, 6.5, 17.5),
          stroke,
        );
        canvas.drawLine(const Offset(4.5, 4.5), const Offset(19.5, 19.5), accentStroke);

      case TazaErrorKind.server:
        // Stacked server node with warm alert dot
        canvas.drawRRect(
          RRect.fromRectAndRadius(
            const Rect.fromLTWH(3.5, 4.5, 17, 6.5),
            const Radius.circular(2.5),
          ),
          stroke,
        );
        canvas.drawRRect(
          RRect.fromRectAndRadius(
            const Rect.fromLTWH(3.5, 13.0, 17, 6.5),
            const Radius.circular(2.5),
          ),
          stroke,
        );
        canvas.drawCircle(const Offset(7.2, 7.75), 1.1, accentFill);
        canvas.drawCircle(const Offset(7.2, 16.25), 1.1, accentFill);
        canvas.drawLine(const Offset(11, 7.75), const Offset(17, 7.75), stroke);
        canvas.drawLine(const Offset(11, 16.25), const Offset(14.5, 16.25), stroke);

      case TazaErrorKind.empty:
        // Minimal open shopping tote with warm handle accent
        canvas.drawPath(
          Path()
            ..moveTo(5.2, 8.8)
            ..lineTo(18.8, 8.8)
            ..lineTo(17.6, 19.6)
            ..quadraticBezierTo(17.5, 20.5, 16.5, 20.5)
            ..lineTo(7.5, 20.5)
            ..quadraticBezierTo(6.5, 20.5, 6.4, 19.6)
            ..close(),
          stroke,
        );
        canvas.drawPath(
          Path()
            ..moveTo(8.8, 8.8)
            ..cubicTo(8.8, 4.8, 15.2, 4.8, 15.2, 8.8),
          accentStroke,
        );
        canvas.drawLine(const Offset(9.5, 14.5), const Offset(14.5, 14.5), accentStroke);

      case TazaErrorKind.notFound:
        // Magnifier with subtle question / empty cue
        canvas.drawCircle(const Offset(10.8, 10.8), 6.5, stroke);
        canvas.drawLine(const Offset(15.6, 15.6), const Offset(20.2, 20.2), accentStroke);
        canvas.drawLine(const Offset(8.6, 10.8), const Offset(13.0, 10.8), accentStroke);
    }
  }

  @override
  bool shouldRepaint(covariant _TazaErrorIllustrationPainter oldDelegate) =>
      oldDelegate.kind != kind ||
      oldDelegate.strokeColor != strokeColor ||
      oldDelegate.accentColor != accentColor;
}
