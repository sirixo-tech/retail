import 'package:flutter/material.dart';
import '../core/theme.dart';
import '../data/pos_api_client.dart';

/// Converts any caught error into a clean, cashier- and manager-readable message
/// (never exposing raw `Exception:` prefixes or stack artifacts).
String humanizePosError(
  Object error, {
  String fallback = 'Something went wrong. Please try again.',
}) {
  if (error is PosApiException) {
    return error.cashierDisplayMessage;
  }
  final raw = error.toString().trim();
  if (raw.isEmpty) return fallback;
  final cleaned = raw
      .replaceFirst(RegExp(r'^Exception:\s*', caseSensitive: false), '')
      .replaceFirst(RegExp(r'^StateError:\s*', caseSensitive: false), '')
      .replaceFirst(RegExp(r'^FormatException:\s*', caseSensitive: false), '')
      .trim();
  if (cleaned.isEmpty) return fallback;
  if (cleaned.contains('SocketException') ||
      cleaned.contains('Failed host lookup') ||
      cleaned.contains('Connection refused') ||
      cleaned.contains('Connection timed out')) {
    return 'Unable to reach the server. Check your internet connection and retry.';
  }
  return cleaned;
}

/// Visual tone classification for [PosErrorState] & [PosErrorBanner].
enum PosErrorTone { error, network, permission, entitlement, warning }

PosErrorTone classifyPosErrorTone(Object? error) {
  if (error is PosApiException) {
    if (error.isNetworkError) return PosErrorTone.network;
    if (error.isFeatureDisabled || error.isEntitlementRequired) {
      return PosErrorTone.entitlement;
    }
    if (error.isPermissionDenied || error.isUnauthorized) {
      return PosErrorTone.permission;
    }
  }
  return PosErrorTone.error;
}

String defaultTitleForPosError(Object? error) {
  if (error is PosApiException) {
    if (error.isNetworkError) return 'Connection Unavailable';
    if (error.isTokenScopeDenied) return 'Manager Access Required';
    if (error.isFeatureDisabled) return 'Feature Disabled';
    if (error.isModuleDisabled) return 'Module Not Enabled';
    if (error.isEntitlementRequired) return 'Plan Upgrade Required';
    if (error.isBranchDenied) return 'Branch Access Restricted';
    if (error.isPermissionDenied) return 'Permission Required';
    if (error.isUnauthorized) return 'Session Expired';
    if (error.isServerError) return 'Server Temporarily Unavailable';
  }
  return 'Could Not Load Data';
}

/// Reusable dark-mode-safe full-area error state card with automatic
/// classification for network, 403 permission, module/entitlement, and 5xx errors.
class PosErrorState extends StatelessWidget {
  final Object? error;
  final String? title;
  final String? message;
  final PosErrorTone? tone;
  final VoidCallback? onRetry;
  final String retryLabel;
  final Widget? secondaryAction;
  final bool compact;

  const PosErrorState({
    super.key,
    this.error,
    this.title,
    this.message,
    this.tone,
    this.onRetry,
    this.retryLabel = 'Try Again',
    this.secondaryAction,
    this.compact = false,
  });

  @override
  Widget build(BuildContext context) {
    final resolvedTone = tone ?? classifyPosErrorTone(error);
    final resolvedTitle = title ?? defaultTitleForPosError(error);
    final resolvedMsg = message ??
        (error != null
            ? humanizePosError(error!)
            : 'Unable to load this section right now. Please try again.');

    final (IconData icon, Color fg, Color bg, Color border) = switch (resolvedTone) {
      PosErrorTone.network => (
          Icons.wifi_off_rounded,
          PosTheme.amber,
          PosTheme.amberBgOf(context),
          PosTheme.amberBorderOf(context),
        ),
      PosErrorTone.permission => (
          Icons.lock_outline_rounded,
          PosTheme.accentViolet,
          PosTheme.accentFaintOf(context),
          PosTheme.accentSoftOf(context),
        ),
      PosErrorTone.entitlement => (
          Icons.workspace_premium_outlined,
          PosTheme.sky,
          PosTheme.skyBgOf(context),
          PosTheme.skyBorderOf(context),
        ),
      PosErrorTone.warning => (
          Icons.warning_amber_rounded,
          PosTheme.amber,
          PosTheme.amberBgOf(context),
          PosTheme.amberBorderOf(context),
        ),
      PosErrorTone.error => (
          Icons.error_outline_rounded,
          PosTheme.rose,
          PosTheme.roseBgOf(context),
          PosTheme.roseBorderOf(context),
        ),
    };

    return Center(
      child: ConstrainedBox(
        constraints: BoxConstraints(maxWidth: compact ? 380 : 480),
        child: Container(
          margin: EdgeInsets.all(compact ? 12 : 20),
          padding: EdgeInsets.symmetric(
            horizontal: compact ? 18 : 26,
            vertical: compact ? 20 : 28,
          ),
          decoration: BoxDecoration(
            color: PosTheme.surfaceOf(context),
            borderRadius: BorderRadius.circular(20),
            border: Border.all(color: PosTheme.borderOf(context)),
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Container(
                width: compact ? 48 : 56,
                height: compact ? 48 : 56,
                decoration: BoxDecoration(
                  color: bg,
                  borderRadius: BorderRadius.circular(16),
                  border: Border.all(color: border),
                ),
                child: Icon(icon, size: compact ? 24 : 28, color: fg),
              ),
              SizedBox(height: compact ? 12 : 16),
              Text(
                resolvedTitle,
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: compact ? 15 : 17,
                  fontWeight: FontWeight.w800,
                  color: PosTheme.inkOf(context),
                ),
              ),
              const SizedBox(height: 6),
              Text(
                resolvedMsg,
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: 12.5,
                  height: 1.45,
                  color: PosTheme.mutedInkOf(context),
                ),
              ),
              if (onRetry != null || secondaryAction != null) ...[
                SizedBox(height: compact ? 14 : 20),
                Wrap(
                  spacing: 10,
                  runSpacing: 10,
                  alignment: WrapAlignment.center,
                  children: [
                    if (onRetry != null)
                      ElevatedButton.icon(
                        key: const ValueKey('pos-error-retry-btn'),
                        onPressed: onRetry,
                        icon: const Icon(Icons.refresh_rounded, size: 17),
                        label: Text(retryLabel),
                      ),
                    ?secondaryAction,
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

/// Reusable dark-mode-safe empty state widget for reports, tables, and drawers.
class PosEmptyState extends StatelessWidget {
  final IconData icon;
  final String title;
  final String subtitle;
  final Widget? action;
  final bool compact;

  const PosEmptyState({
    super.key,
    this.icon = Icons.inbox_outlined,
    required this.title,
    required this.subtitle,
    this.action,
    this.compact = false,
  });

  @override
  Widget build(BuildContext context) {
    return Center(
      child: ConstrainedBox(
        constraints: BoxConstraints(maxWidth: compact ? 360 : 440),
        child: Padding(
          padding: EdgeInsets.symmetric(
            horizontal: compact ? 16 : 24,
            vertical: compact ? 20 : 32,
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Container(
                width: compact ? 46 : 54,
                height: compact ? 46 : 54,
                decoration: BoxDecoration(
                  color: PosTheme.accentFaintOf(context),
                  borderRadius: BorderRadius.circular(15),
                  border: Border.all(color: PosTheme.accentSoftOf(context)),
                ),
                child: Icon(
                  icon,
                  size: compact ? 22 : 26,
                  color: PosTheme.accentViolet,
                ),
              ),
              const SizedBox(height: 12),
              Text(
                title,
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: compact ? 14 : 15.5,
                  fontWeight: FontWeight.w800,
                  color: PosTheme.inkOf(context),
                ),
              ),
              const SizedBox(height: 4),
              Text(
                subtitle,
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: 12.5,
                  height: 1.45,
                  color: PosTheme.mutedInkOf(context),
                ),
              ),
              if (action != null) ...[
                const SizedBox(height: 16),
                action!,
              ],
            ],
          ),
        ),
      ),
    );
  }
}

/// Inline dark-mode-safe error/warning banner with optional Retry & Dismiss buttons.
class PosErrorBanner extends StatelessWidget {
  final Object? error;
  final String? message;
  final PosErrorTone? tone;
  final VoidCallback? onRetry;
  final VoidCallback? onDismiss;

  const PosErrorBanner({
    super.key,
    this.error,
    this.message,
    this.tone,
    this.onRetry,
    this.onDismiss,
  });

  @override
  Widget build(BuildContext context) {
    final resolvedTone = tone ?? classifyPosErrorTone(error);
    final text = message ??
        (error != null ? humanizePosError(error!) : 'An unexpected error occurred.');

    final (IconData icon, Color fg, Color bg, Color border) = switch (resolvedTone) {
      PosErrorTone.network || PosErrorTone.warning => (
          Icons.warning_amber_rounded,
          PosTheme.amber,
          PosTheme.amberBgOf(context),
          PosTheme.amberBorderOf(context),
        ),
      PosErrorTone.permission => (
          Icons.lock_outline_rounded,
          PosTheme.accentViolet,
          PosTheme.accentFaintOf(context),
          PosTheme.accentSoftOf(context),
        ),
      PosErrorTone.entitlement => (
          Icons.info_outline_rounded,
          PosTheme.sky,
          PosTheme.skyBgOf(context),
          PosTheme.skyBorderOf(context),
        ),
      PosErrorTone.error => (
          Icons.error_outline_rounded,
          PosTheme.rose,
          PosTheme.roseBgOf(context),
          PosTheme.roseBorderOf(context),
        ),
    };

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: border),
      ),
      child: Row(
        children: [
          Icon(icon, size: 18, color: fg),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              text,
              style: TextStyle(
                fontSize: 12.5,
                fontWeight: FontWeight.w600,
                color: fg,
                height: 1.35,
              ),
            ),
          ),
          if (onRetry != null) ...[
            const SizedBox(width: 8),
            TextButton(
              onPressed: onRetry,
              style: TextButton.styleFrom(
                foregroundColor: fg,
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                minimumSize: const Size(0, 32),
              ),
              child: const Text(
                'Retry',
                style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800),
              ),
            ),
          ],
          if (onDismiss != null)
            IconButton(
              onPressed: onDismiss,
              icon: Icon(Icons.close_rounded, size: 16, color: fg),
              visualDensity: VisualDensity.compact,
              tooltip: 'Dismiss',
            ),
        ],
      ),
    );
  }
}

/// Global Flutter [ErrorWidget.builder] replacement so widget build crashes
/// render a clean branded recovery card instead of a raw red/grey error box.
class PosCrashRecoveryCard extends StatelessWidget {
  final FlutterErrorDetails details;
  final VoidCallback? onReload;

  const PosCrashRecoveryCard({
    super.key,
    required this.details,
    this.onReload,
  });

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final hasDir = Directionality.maybeOf(context) != null;
    final bg = isDark ? PosTheme.surfaceDark : PosTheme.surfaceLight;
    final border = isDark ? PosTheme.borderDark : PosTheme.borderLight;
    final ink = isDark ? PosTheme.inkDark : PosTheme.inkLight;
    final muted = isDark ? PosTheme.inkMutedDark : PosTheme.inkMutedLight;

    final card = Material(
      color: isDark ? PosTheme.canvasDark : PosTheme.canvasLight,
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 420),
          child: Container(
            margin: const EdgeInsets.all(20),
            padding: const EdgeInsets.all(24),
            decoration: BoxDecoration(
              color: bg,
              borderRadius: BorderRadius.circular(20),
              border: Border.all(color: border),
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 52,
                  height: 52,
                  decoration: BoxDecoration(
                    color: isDark ? const Color(0xFF321220) : PosTheme.roseBg,
                    borderRadius: BorderRadius.circular(15),
                    border: Border.all(
                      color: isDark
                          ? const Color(0xFF7F1D3A)
                          : PosTheme.roseBorder,
                    ),
                  ),
                  child: const Icon(
                    Icons.build_circle_outlined,
                    size: 26,
                    color: PosTheme.rose,
                  ),
                ),
                const SizedBox(height: 14),
                Text(
                  'Something interrupted this view',
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w800,
                    color: ink,
                  ),
                ),
                const SizedBox(height: 6),
                Text(
                  'Your POS session and unsaved bills are safe. Reload this screen to continue.',
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    fontSize: 12.5,
                    height: 1.45,
                    color: muted,
                  ),
                ),
                const SizedBox(height: 18),
                ElevatedButton.icon(
                  onPressed: onReload ??
                      () {
                        final nav = Navigator.maybeOf(context);
                        if (nav != null && nav.canPop()) {
                          nav.pop();
                        }
                      },
                  icon: const Icon(Icons.refresh_rounded, size: 17),
                  label: const Text('Reload Screen'),
                  style: ElevatedButton.styleFrom(
                    backgroundColor: PosTheme.accentViolet,
                    foregroundColor: Colors.white,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
    return hasDir ? card : Directionality(textDirection: TextDirection.ltr, child: card);
  }
}
