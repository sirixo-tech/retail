import 'package:flutter/foundation.dart';
import 'package:url_launcher/url_launcher.dart';

typedef ExternalUrlOpener = Future<bool> Function(Uri uri);

/// Launches 1-tap Turn-by-Turn Google Maps navigation and customer phone dialing.
class DriverNavigationLauncher {
  DriverNavigationLauncher._();

  /// Overridable hook for unit/widget testing.
  static ExternalUrlOpener? testOpener;

  static Future<bool> launchTurnByTurn({
    double? lat,
    double? lng,
    String? addressFallback,
    String? explicitUrl,
  }) async {
    final opener = testOpener ?? _defaultOpen;

    // 1. Prefer native Android Google Maps turn-by-turn intent when coordinates exist.
    if (lat != null &&
        lng != null &&
        !kIsWeb &&
        defaultTargetPlatform == TargetPlatform.android) {
      final navUri = Uri.parse('google.navigation:q=$lat,$lng&mode=d');
      if (await opener(navUri)) {
        return true;
      }
    }

    // 2. Universal Google Maps driving directions URL (works on Android, iOS & Web).
    if (lat != null && lng != null) {
      final webUri = Uri.parse(
        'https://www.google.com/maps/dir/?api=1&destination=$lat,$lng&travelmode=driving',
      );
      if (await opener(webUri)) {
        return true;
      }
    }

    if (explicitUrl != null && explicitUrl.trim().isNotEmpty) {
      final parsed = Uri.tryParse(explicitUrl.trim());
      if (parsed != null && await opener(parsed)) {
        return true;
      }
    }

    if (addressFallback != null && addressFallback.trim().isNotEmpty) {
      final q = Uri.encodeComponent(addressFallback.trim());
      final fallbackUri = Uri.parse(
        'https://www.google.com/maps/dir/?api=1&destination=$q&travelmode=driving',
      );
      return opener(fallbackUri);
    }

    return false;
  }

  static Future<bool> callPhone(String phone) async {
    final cleaned = phone.replaceAll(RegExp(r'[^0-9+]'), '');
    if (cleaned.isEmpty) return false;
    final opener = testOpener ?? _defaultOpen;
    return opener(Uri(scheme: 'tel', path: cleaned));
  }

  static Future<bool> _defaultOpen(Uri uri) async {
    try {
      return await launchUrl(uri, mode: LaunchMode.externalApplication);
    } catch (_) {
      return false;
    }
  }
}
