import 'dart:convert';
import 'dart:typed_data';
import 'package:url_launcher/url_launcher.dart';
import 'report_export_service.dart';

Future<ReportExportResult> saveExportBytesImpl({
  required Uint8List bytes,
  required String filename,
  required String mimeType,
  required bool openAfterSave,
}) async {
  final b64 = base64Encode(bytes);
  final dataUri = Uri.parse('data:$mimeType;base64,$b64');
  var opened = false;
  try {
    opened = await launchUrl(dataUri, mode: LaunchMode.externalApplication);
  } catch (_) {
    opened = false;
  }
  return ReportExportResult(
    filename: filename,
    locationLabel: 'Browser Download ($filename)',
    opened: opened,
  );
}
