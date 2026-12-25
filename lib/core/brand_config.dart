import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

/// Compile-time & white-label brand configuration for SelfX Retail POS (`F-56`).
/// Preserves localhost / LAN development URLs cleanly without forced rewrites.
class BrandConfig {
  static const String _appNameDefine = String.fromEnvironment('APP_NAME');
  static const String _brandNameDefine = String.fromEnvironment('BRAND_NAME');

  static String get appName {
    if (_appNameDefine.isNotEmpty) return _appNameDefine;
    if (_brandNameDefine.isNotEmpty) return _brandNameDefine;
    return 'SelfX POS';
  }

  static const String defaultApiUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: 'https://retail.sirixo.com',
  );

  static const String storefrontDomain = String.fromEnvironment(
    'STOREFRONT_DOMAIN',
    defaultValue: 'retail.sirixo.com',
  );

  static const String supportEmail = String.fromEnvironment(
    'SUPPORT_EMAIL',
    defaultValue: 'support@sirixo.com',
  );

  static const String primaryColorHex = String.fromEnvironment(
    'PRIMARY_COLOR',
    defaultValue: '#7C3AED',
  );

  /// Whether operators may switch the API server endpoint at runtime (`F-07`).
  /// Always allowed in debug builds; disabled in release unless explicitly built
  /// with `--dart-define=ALLOW_SERVER_SWITCH=true`.
  static const bool _allowServerSwitchEnv =
      bool.fromEnvironment('ALLOW_SERVER_SWITCH');

  static bool get allowServerSwitch => kDebugMode || _allowServerSwitchEnv;

  static Color get primaryColor {
    final clean = primaryColorHex.trim().replaceFirst('#', '');
    final parsed = int.tryParse(
      clean.length == 6 ? 'FF$clean' : clean,
      radix: 16,
    );
    return parsed != null ? Color(parsed) : const Color(0xFF7C3AED);
  }

  static String normalizeBaseUrl(String raw) {
    final trimmed = raw.trim();
    if (trimmed.isEmpty) return defaultApiUrl;
    var url = trimmed;
    if (!url.startsWith('http://') && !url.startsWith('https://')) {
      final isLocal = url.startsWith('localhost') ||
          url.startsWith('127.0.0.1') ||
          url.startsWith('10.') ||
          url.startsWith('192.168.');
      url = '${isLocal ? 'http' : 'https'}://$url';
    }
    while (url.endsWith('/')) {
      url = url.substring(0, url.length - 1);
    }
    if (url.endsWith('/api/v1')) {
      url = url.substring(0, url.length - '/api/v1'.length);
    }
    return url;
  }

  /// Validates a server URL for runtime switching (`F-07`):
  /// - Release builds require strict `https://`.
  /// - Debug builds allow `http://` (localhost / LAN) or `https://`.
  static String? validateServerUrl(String raw, {bool isRelease = kReleaseMode}) {
    final normalized = normalizeBaseUrl(raw);
    final uri = Uri.tryParse(normalized);
    if (uri == null || uri.host.isEmpty) {
      return 'Enter a valid server URL (e.g. https://retail.sirixo.com).';
    }
    final scheme = uri.scheme.toLowerCase();
    if (scheme != 'https' && scheme != 'http') {
      return 'Server URL must start with https://.';
    }
    if (isRelease && scheme != 'https') {
      return 'Release builds require an HTTPS (https://) server URL.';
    }
    return null;
  }
}
