import 'package:crypto/crypto.dart';
import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:package_info_plus/package_info_plus.dart';
import '../core/brand_config.dart';
import 'app_update_service_web.dart'
    if (dart.library.io) 'app_update_service_io.dart' as impl;

/// Thrown when a downloaded OTA installer fails SHA-256 integrity verification.
class AppUpdateIntegrityException implements Exception {
  final String expectedSha256;
  final String actualSha256;

  const AppUpdateIntegrityException({
    required this.expectedSha256,
    required this.actualSha256,
  });

  @override
  String toString() =>
      'Installer SHA-256 verification failed (expected $expectedSha256, got $actualSha256).';
}

/// Real installed app metadata from `package_info_plus`.
class InstalledAppInfo {
  final String appName;
  final String packageName;
  final String version;
  final String buildNumber;

  const InstalledAppInfo({
    required this.appName,
    required this.packageName,
    required this.version,
    required this.buildNumber,
  });

  String get displayVersion =>
      buildNumber.isNotEmpty ? '$version+$buildNumber' : version;
}

/// Parsed response from `GET /api/v1/public/apps/check-update`.
class AppUpdateCheckResult {
  final String appKey;
  final String platform;
  final bool updateAvailable;
  final bool forceUpdate;
  final String currentVersion;
  final String? latestVersion;
  final String? minVersion;
  final int rolloutPct;
  final String notes;
  final String? downloadUrl;
  final String? storeUrl;
  final String? sha256;
  final String? baseUrl;

  const AppUpdateCheckResult({
    required this.appKey,
    required this.platform,
    required this.updateAvailable,
    this.forceUpdate = false,
    required this.currentVersion,
    this.latestVersion,
    this.minVersion,
    this.rolloutPct = 100,
    this.notes = '',
    this.downloadUrl,
    this.storeUrl,
    this.sha256,
    this.baseUrl,
  });

  bool get hasInstallTarget =>
      (downloadUrl != null && downloadUrl!.trim().isNotEmpty) ||
      (storeUrl != null && storeUrl!.trim().isNotEmpty);

  factory AppUpdateCheckResult.fromApiJson(
    Map<String, dynamic> raw, {
    required String appKey,
    required String platform,
    required String fallbackCurrentVersion,
    String? baseUrl,
  }) {
    final data = raw['data'] is Map
        ? Map<String, dynamic>.from(raw['data'] as Map)
        : raw;
    final rawDownload = data['download_url']?.toString().trim();
    final rawStore = data['store_url']?.toString().trim();
    final resolvedDownload = (rawDownload != null && rawDownload.isNotEmpty)
        ? resolveUpdateUrl(rawDownload, baseUrl: baseUrl)
        : null;
    final resolvedStore = (rawStore != null && rawStore.isNotEmpty)
        ? resolveUpdateUrl(rawStore, baseUrl: baseUrl)
        : null;
    return AppUpdateCheckResult(
      appKey: appKey,
      platform: platform,
      updateAvailable: data['update_available'] == true,
      forceUpdate: data['force_update'] == true,
      currentVersion:
          (data['current_version'] ?? fallbackCurrentVersion).toString().trim(),
      latestVersion: data['latest_version']?.toString().trim(),
      minVersion: data['min_version']?.toString().trim(),
      rolloutPct: (data['rollout_pct'] as num?)?.toInt() ?? 100,
      notes: (data['notes'] ?? '').toString().trim(),
      downloadUrl: resolvedDownload,
      storeUrl: resolvedStore,
      sha256: data['sha256']?.toString().trim(),
      baseUrl: baseUrl,
    );
  }
}

/// Computes lowercase hex SHA-256 digest of [bytes].
String computeSha256Hex(List<int> bytes) => sha256.convert(bytes).toString();

/// Constant-format case-insensitive SHA-256 verification helper (`F-25`).
/// Rejects empty or non-64-hex digests so unsigned/unverified installers never bypass checks.
bool verifySha256Bytes(List<int> bytes, String expectedSha256) {
  final expected = expectedSha256.trim().toLowerCase();
  if (!RegExp(r'^[0-9a-f]{64}$').hasMatch(expected)) return false;
  return computeSha256Hex(bytes).toLowerCase() == expected;
}

/// Resolves relative OTA download/store paths (starting with `/`) cleanly against
/// the configured API [baseUrl] origin before HTTPS validation so server-hosted
/// installers never fail with an insecure-URL error.
String resolveUpdateUrl(String? rawUrl, {String? baseUrl}) {
  final trimmed = rawUrl?.trim() ?? '';
  if (trimmed.isEmpty) return '';
  if (trimmed.startsWith('/')) {
    final normalizedBase = (baseUrl != null && baseUrl.trim().isNotEmpty)
        ? BrandConfig.normalizeBaseUrl(baseUrl)
        : '';
    if (normalizedBase.isEmpty) return trimmed;
    final baseUri = Uri.tryParse(normalizedBase);
    if (baseUri == null || baseUri.scheme.isEmpty || baseUri.host.isEmpty) {
      return trimmed;
    }
    return baseUri.resolve(trimmed).toString();
  }
  return trimmed;
}

/// Validates that an OTA download URL uses HTTPS (strict in release builds;
/// permits `http://localhost` / `127.0.0.1` only in debug mode) (`F-25`).
bool isAllowedUpdateUrl(
  String rawUrl, {
  bool allowDebugLocalHttp = kDebugMode,
  String? baseUrl,
}) {
  final resolved = resolveUpdateUrl(rawUrl, baseUrl: baseUrl);
  final uri = Uri.tryParse(resolved.trim());
  if (uri == null || uri.host.isEmpty) return false;
  final scheme = uri.scheme.toLowerCase();
  if (scheme == 'https') return true;
  if (allowDebugLocalHttp && scheme == 'http') {
    final host = uri.host.toLowerCase();
    return host == 'localhost' || host == '127.0.0.1' || host == '10.0.2.2';
  }
  return false;
}

/// Compares two semantic version strings (e.g. `2.0.0` vs `2.1.3`).
/// Returns `< 0` if `a < b`, `0` if equal, `> 0` if `a > b`.
int compareSemver(String a, String b) {
  List<int> parse(String raw) {
    final core = raw.trim().replaceFirst(RegExp(r'^[vV]'), '').split('+').first.split('-').first;
    final parts = core.split('.');
    return List<int>.generate(
      3,
      (i) => i < parts.length ? (int.tryParse(parts[i]) ?? 0) : 0,
    );
  }

  final pa = parse(a);
  final pb = parse(b);
  for (var i = 0; i < 3; i++) {
    if (pa[i] != pb[i]) return pa[i].compareTo(pb[i]);
  }
  return 0;
}

/// OTA App Update & Real Version Service backed by `package_info_plus`,
/// `GET /api/v1/public/apps/check-update`, SHA-256 checksum verification, and
/// `url_launcher` / native installer execution.
class AppUpdateService {
  static String get currentPlatformKey {
    if (kIsWeb) return 'web';
    return switch (defaultTargetPlatform) {
      TargetPlatform.windows => 'windows',
      TargetPlatform.android => 'android',
      TargetPlatform.macOS => 'macos',
      TargetPlatform.linux => 'linux',
      TargetPlatform.iOS => 'ios',
      _ => 'android',
    };
  }

  /// Resolves the canonical backend platform app key:
  ///  - Windows / Desktop -> `selfx-desktop-pos`
  ///  - Android -> `selfx-android-pos`
  static String appKeyForPlatform([String? platform]) {
    final p = (platform ?? currentPlatformKey).toLowerCase().trim();
    if (p == 'android') return 'selfx-android-pos';
    return 'selfx-desktop-pos';
  }

  /// Reads real app name, package name, version, and build number via `package_info_plus`.
  static Future<InstalledAppInfo> getInstalledAppInfo() async {
    try {
      final info = await PackageInfo.fromPlatform();
      return InstalledAppInfo(
        appName: info.appName.isNotEmpty ? info.appName : 'SelfX POS',
        packageName: info.packageName,
        version: info.version.isNotEmpty ? info.version : '2.0.0',
        buildNumber: info.buildNumber,
      );
    } catch (_) {
      return const InstalledAppInfo(
        appName: 'SelfX POS',
        packageName: 'com.selfx.pos.pos_app',
        version: '2.0.0',
        buildNumber: '1',
      );
    }
  }

  /// Checks `GET /api/v1/public/apps/check-update` using the real installed version.
  static Future<AppUpdateCheckResult> checkForUpdate({
    required String baseUrl,
    String? currentVersionOverride,
    String? platformOverride,
    String? appKeyOverride,
    Dio? dio,
  }) async {
    final platform = (platformOverride ?? currentPlatformKey).toLowerCase().trim();
    final appKey = appKeyOverride ?? appKeyForPlatform(platform);
    final version = (currentVersionOverride != null && currentVersionOverride.trim().isNotEmpty)
        ? currentVersionOverride.trim()
        : (await getInstalledAppInfo()).version;

    final normalizedBase = BrandConfig.normalizeBaseUrl(baseUrl);
    final ownsClient = dio == null;
    final client = dio ??
        Dio(BaseOptions(
          connectTimeout: const Duration(seconds: 10),
          receiveTimeout: const Duration(seconds: 15),
          headers: const {'Accept': 'application/json'},
        ));

    try {
      final res = await client.get<dynamic>(
        '$normalizedBase/api/v1/public/apps/check-update',
        queryParameters: {
          'app': appKey,
          'platform': platform,
          'version': version,
        },
      );

      final body = res.data is Map
          ? Map<String, dynamic>.from(res.data as Map)
          : const <String, dynamic>{};

      return AppUpdateCheckResult.fromApiJson(
        body,
        appKey: appKey,
        platform: platform,
        fallbackCurrentVersion: version,
        baseUrl: normalizedBase,
      );
    } finally {
      if (ownsClient) {
        client.close();
      }
    }
  }

  /// Downloads the installer referenced by [info], verifies its SHA-256 digest
  /// when provided, and launches the installer cleanly on Windows & Android.
  /// Returns the local downloaded path (or opened URL on Web/store links).
  static Future<String> downloadAndLaunchInstaller(
    AppUpdateCheckResult info, {
    String? baseUrl,
    void Function(double progress)? onProgress,
    Dio? dio,
  }) =>
      impl.downloadAndLaunchInstallerImpl(
        info,
        baseUrl: baseUrl,
        onProgress: onProgress,
        dio: dio,
      );

  /// Opens any external URL cleanly using `url_launcher`.
  static Future<bool> openExternalUrl(String url) => impl.openExternalUrlImpl(url);
}
