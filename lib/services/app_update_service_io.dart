import 'dart:io';
import 'package:crypto/crypto.dart';
import 'package:dio/dio.dart';
import 'package:flutter/services.dart';
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';
import 'package:url_launcher/url_launcher.dart';
import 'app_update_service.dart';

const MethodChannel _updateHwChannel = MethodChannel('com.selfx.pos/hardware');

Future<bool> openExternalUrlImpl(String url) async {
  final uri = Uri.tryParse(url.trim());
  if (uri == null) return false;
  return launchUrl(uri, mode: LaunchMode.externalApplication);
}

String _inferInstallerFilename(AppUpdateCheckResult info, Uri uri) {
  final lastSeg = uri.pathSegments.isNotEmpty ? uri.pathSegments.last : '';
  if (lastSeg.isNotEmpty && lastSeg.contains('.')) {
    return lastSeg.replaceAll(RegExp(r'[^a-zA-Z0-9._-]'), '_');
  }
  final ver = (info.latestVersion ?? 'latest').replaceAll(RegExp(r'[^a-zA-Z0-9._-]'), '_');
  if (Platform.isWindows) return 'SelfX-POS-Setup-$ver.exe';
  if (Platform.isAndroid) return 'selfx-pos-$ver.apk';
  return 'selfx-pos-$ver.bin';
}

Future<String> _computeFileSha256Hex(File file) async {
  final digest = await sha256.bind(file.openRead()).first;
  return digest.toString().toLowerCase();
}

Future<String> downloadAndLaunchInstallerImpl(
  AppUpdateCheckResult info, {
  String? baseUrl,
  void Function(double progress)? onProgress,
  Dio? dio,
}) async {
  final effectiveBase = baseUrl ?? info.baseUrl;
  final rawUrl = resolveUpdateUrl(info.downloadUrl, baseUrl: effectiveBase);
  final storeUrl = resolveUpdateUrl(info.storeUrl, baseUrl: effectiveBase);

  if (rawUrl.isEmpty) {
    if (storeUrl.isNotEmpty) {
      if (!isAllowedUpdateUrl(storeUrl)) {
        throw Exception('Blocked insecure store update URL: $storeUrl');
      }
      final opened = await openExternalUrlImpl(storeUrl);
      if (!opened) {
        throw Exception('Unable to open store update URL: $storeUrl');
      }
      return storeUrl;
    }
    throw Exception('No installer download URL available for this update.');
  }

  // Enforce HTTPS allowlist before downloading any binary (`F-25`).
  if (!isAllowedUpdateUrl(rawUrl)) {
    throw Exception('Refused to download update over insecure URL (HTTPS required): $rawUrl');
  }

  // Enforce mandatory 64-hex SHA-256 checksum before downloading/executing Windows installers (`F-25`).
  final expectedSha = (info.sha256 ?? '').trim().toLowerCase();
  if (Platform.isWindows && !RegExp(r'^[0-9a-f]{64}$').hasMatch(expectedSha)) {
    throw const AppUpdateIntegrityException(
      expectedSha256: 'required-sha256-missing',
      actualSha256: 'unverified',
    );
  }

  final uri = Uri.parse(rawUrl);
  final tmpDir = await getTemporaryDirectory();
  final updatesDir = Directory(p.join(tmpDir.path, 'selfx_updates'));
  if (!await updatesDir.exists()) {
    await updatesDir.create(recursive: true);
  }
  final filePath = p.join(updatesDir.path, _inferInstallerFilename(info, uri));
  final targetFile = File(filePath);

  final ownsClient = dio == null;
  final client = dio ??
      Dio(BaseOptions(
        connectTimeout: const Duration(seconds: 20),
        receiveTimeout: const Duration(minutes: 5),
      ));

  try {
    await client.download(
      rawUrl,
      filePath,
      onReceiveProgress: (received, total) {
        if (total > 0 && onProgress != null) {
          onProgress((received / total).clamp(0.0, 1.0));
        }
      },
    );
  } finally {
    if (ownsClient) {
      client.close();
    }
  }

  // Stream-hash downloaded file to avoid RAM spikes and verify SHA-256 strictly (`F-25`).
  if (expectedSha.isNotEmpty) {
    final actualSha = await _computeFileSha256Hex(targetFile);
    if (actualSha != expectedSha) {
      try {
        if (await targetFile.exists()) await targetFile.delete();
      } catch (_) {}
      throw AppUpdateIntegrityException(
        expectedSha256: expectedSha,
        actualSha256: actualSha,
      );
    }
  }

  if (Platform.isWindows) {
    // Launch verified Windows Inno Setup installer with UAC elevation via native
    // Win32 ShellExecuteExW (falling back to detached process) and exit POS cleanly
    // so the installer can replace locked files without conflict (`F-25`).
    var launchedViaShell = false;
    try {
      final res = await _updateHwChannel.invokeMethod<bool>('launchInstaller', {
        'path': filePath,
      });
      launchedViaShell = res == true;
    } catch (_) {
      launchedViaShell = false;
    }
    if (!launchedViaShell) {
      await Process.start(filePath, const [], mode: ProcessStartMode.detached);
    }
    exit(0);
  }

  if (Platform.isAndroid) {
    final targetUrl = storeUrl.isNotEmpty ? storeUrl : rawUrl;
    if (!isAllowedUpdateUrl(targetUrl)) {
      throw Exception('Blocked insecure Android update URL: $targetUrl');
    }
    final launched = await openExternalUrlImpl(targetUrl);
    if (!launched) {
      throw Exception('Unable to launch Android installer for $targetUrl');
    }
    return filePath;
  }

  final fileUri = Uri.file(filePath);
  await launchUrl(fileUri, mode: LaunchMode.externalApplication);
  return filePath;
}
