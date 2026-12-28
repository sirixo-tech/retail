import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import '../core/driver_error_humanizer.dart';
import '../core/theme.dart';

/// Reusable pure-white/dark-mode aware empty state with optional CTA.
class DriverEmptyState extends StatelessWidget {
  const DriverEmptyState({
    super.key,
    required this.icon,
    required this.title,
    required this.subtitle,
    this.actionLabel,
    this.onAction,
    this.scrollable = false,
  });

  final IconData icon;
  final String title;
  final String subtitle;
  final String? actionLabel;
  final VoidCallback? onAction;
  final bool scrollable;

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    final content = Center(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 28, vertical: 32),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 340),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Container(
                width: 60,
                height: 60,
                decoration: BoxDecoration(
                  color: p.surfaceSoft,
                  shape: BoxShape.circle,
                  border: Border.all(color: p.border),
                ),
                child: Icon(icon, size: 28, color: p.muted),
              ),
              const SizedBox(height: 14),
              Text(
                title,
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 6),
              Text(
                subtitle,
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.bodyMedium,
              ),
              if (actionLabel != null && onAction != null) ...[
                const SizedBox(height: 16),
                OutlinedButton(
                  onPressed: onAction,
                  child: Text(actionLabel!),
                ),
              ],
            ],
          ),
        ),
      ),
    );

    if (!scrollable) {
      return LayoutBuilder(
        builder: (context, constraints) {
          if (!constraints.hasBoundedHeight) return content;
          return SingleChildScrollView(
            child: ConstrainedBox(
              constraints: BoxConstraints(minHeight: constraints.maxHeight),
              child: content,
            ),
          );
        },
      );
    }

    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.only(top: 24, bottom: 32),
      children: [content],
    );
  }
}

/// Reusable humanized error recovery state with optional retry action.
class DriverErrorState extends StatelessWidget {
  const DriverErrorState({
    super.key,
    required this.title,
    this.error,
    this.message,
    this.onRetry,
    this.retryLabel = 'Try Again',
    this.scrollable = false,
  });

  final String title;
  final Object? error;
  final String? message;
  final VoidCallback? onRetry;
  final String retryLabel;
  final bool scrollable;

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    final displayMessage = message?.trim().isNotEmpty == true
        ? DriverErrorHumanizer.humanize(message)
        : DriverErrorHumanizer.humanize(error);

    final content = Center(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 32),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 360),
          child: Container(
            padding: const EdgeInsets.all(20),
            decoration: BoxDecoration(
              color: p.surface,
              borderRadius: BorderRadius.circular(18),
              border: Border.all(color: p.border),
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 52,
                  height: 52,
                  decoration: BoxDecoration(
                    color: p.dangerBg,
                    shape: BoxShape.circle,
                  ),
                  child: Icon(
                    Icons.error_outline_rounded,
                    size: 28,
                    color: p.dangerInk,
                  ),
                ),
                const SizedBox(height: 14),
                Text(
                  title,
                  textAlign: TextAlign.center,
                  style: Theme.of(context).textTheme.titleMedium,
                ),
                const SizedBox(height: 6),
                Text(
                  displayMessage,
                  textAlign: TextAlign.center,
                  style: Theme.of(context).textTheme.bodyMedium,
                ),
                if (onRetry != null) ...[
                  const SizedBox(height: 16),
                  FilledButton.icon(
                    key: const Key('driver_error_retry_btn'),
                    onPressed: onRetry,
                    icon: const Icon(Icons.refresh_rounded, size: 18),
                    label: Text(retryLabel),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );

    if (!scrollable) {
      return LayoutBuilder(
        builder: (context, constraints) {
          if (!constraints.hasBoundedHeight) return content;
          return SingleChildScrollView(
            child: ConstrainedBox(
              constraints: BoxConstraints(minHeight: constraints.maxHeight),
              child: content,
            ),
          );
        },
      );
    }

    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.only(top: 24, bottom: 32),
      children: [content],
    );
  }
}

/// Graceful global `ErrorWidget.builder` fallback that replaces Flutter's red/grey
/// crash screen with a clean, readable recovery panel.
class DriverRenderErrorFallback extends StatelessWidget {
  const DriverRenderErrorFallback({
    super.key,
    required this.details,
    this.onRetry,
  });

  final FlutterErrorDetails details;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) {
    final hasDirectionality = Directionality.maybeOf(context) != null;
    final brightness = Theme.of(context).brightness;
    final isDark = brightness == Brightness.dark;
    final bg = isDark ? DriverColors.canvasDark : DriverColors.canvasLight;
    final surface =
        isDark ? DriverColors.surfaceDark : DriverColors.surfaceSoftLight;
    final border = isDark ? DriverColors.borderDark : DriverColors.borderLight;
    final ink = isDark ? DriverColors.inkDark : DriverColors.inkLight;
    final muted = isDark ? DriverColors.mutedDark : DriverColors.mutedLight;
    final dangerBg = isDark ? DriverColors.dangerBgDark : DriverColors.dangerBg;
    final dangerInk =
        isDark ? DriverColors.dangerInkDark : DriverColors.danger;

    final body = Material(
      key: const Key('driver_global_error_fallback'),
      color: bg,
      child: SafeArea(
        child: LayoutBuilder(
          builder: (context, constraints) => SingleChildScrollView(
            child: ConstrainedBox(
              constraints: BoxConstraints(
                minHeight:
                    constraints.hasBoundedHeight ? constraints.maxHeight : 0,
              ),
              child: Center(
                child: Padding(
                  padding: const EdgeInsets.all(24),
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 360),
                    child: Container(
                      padding: const EdgeInsets.all(20),
                      decoration: BoxDecoration(
                        color: surface,
                        borderRadius: BorderRadius.circular(18),
                        border: Border.all(color: border),
                      ),
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Container(
                            width: 52,
                            height: 52,
                            decoration: BoxDecoration(
                              color: dangerBg,
                              shape: BoxShape.circle,
                            ),
                            child: Icon(
                              Icons.handyman_rounded,
                              size: 26,
                              color: dangerInk,
                            ),
                          ),
                          const SizedBox(height: 12),
                          Text(
                            'Display Issue Encountered',
                            textAlign: TextAlign.center,
                            style: TextStyle(
                              fontFamily: DriverType.fontFamily,
                              fontSize: 16,
                              fontWeight: FontWeight.w800,
                              color: ink,
                            ),
                          ),
                          const SizedBox(height: 6),
                          Text(
                            kDebugMode
                                ? DriverErrorHumanizer.humanize(
                                    details.exception,
                                    fallback:
                                        'A section failed to render. Pull to refresh or restart the screen.',
                                  )
                                : 'A section failed to load cleanly. Return to Dispatch or reopen the app to continue.',
                            textAlign: TextAlign.center,
                            style: TextStyle(
                              fontFamily: DriverType.fontFamily,
                              fontSize: 13,
                              color: muted,
                            ),
                          ),
                          if (onRetry != null) ...[
                            const SizedBox(height: 14),
                            FilledButton.icon(
                              onPressed: onRetry,
                              icon: const Icon(Icons.refresh_rounded, size: 18),
                              label: const Text('Reload'),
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
        ),
      ),
    );

    if (hasDirectionality) return body;
    return Directionality(textDirection: TextDirection.ltr, child: body);
  }
}
