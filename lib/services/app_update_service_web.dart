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
  void Function(double progress)? onProgress,
  Dio? dio,
}) async {
  final target = (info.downloadUrl?.trim().isNotEmpty == true)
      ? info.downloadUrl!.trim()
      : (info.storeUrl?.trim() ?? '');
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
