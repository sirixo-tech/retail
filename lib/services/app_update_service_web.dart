import 'package:dio/dio.dart';
import 'package:url_launcher/url_launcher.dart';
import 'app_update_service.dart';

Future<bool> openExternalUrlImpl(String url) async {
  final uri = Uri.tryParse(url.trim());
  if (uri == null) return false;
  return launchUrl(uri, mode: LaunchMode.externalApplication);
}

Future<String> downloadAndLaunchInstallerImpl(
  AppUpdateCheckResult info, {
  String? baseUrl,
  void Function(double progress)? onProgress,
  Dio? dio,
}) async {
  final effectiveBase = baseUrl ?? info.baseUrl;
  final resolvedDownload = resolveUpdateUrl(info.downloadUrl, baseUrl: effectiveBase);
  final resolvedStore = resolveUpdateUrl(info.storeUrl, baseUrl: effectiveBase);
  final target = resolvedDownload.isNotEmpty ? resolvedDownload : resolvedStore;
  if (target.isEmpty) {
    throw Exception('No installer download URL available for this update.');
  }
  final opened = await openExternalUrlImpl(target);
  if (!opened) {
    throw Exception('Unable to open update URL: $target');
  }
  onProgress?.call(1.0);
  return target;
}
