import 'dart:io';
import 'dart:typed_data';
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';
import 'package:url_launcher/url_launcher.dart';
import 'report_export_service.dart';

String _sanitizeFilename(String name) {
  final base = p.basename(name.trim());
  final cleaned = base.replaceAll(RegExp(r'[^A-Za-z0-9._-]+'), '_');
  return cleaned.isEmpty ? 'selfx_report.bin' : cleaned;
}

Future<ReportExportResult> saveExportBytesImpl({
  required Uint8List bytes,
  required String filename,
  required String mimeType,
  required bool openAfterSave,
}) async {
  final safeName = _sanitizeFilename(filename);
  Directory? baseDir;
  try {
    baseDir = await getDownloadsDirectory();
  } catch (_) {}
  baseDir ??= await getApplicationDocumentsDirectory();

  final targetDir = Directory(p.join(baseDir.path, 'SelfX_Reports'));
  if (!await targetDir.exists()) {
    await targetDir.create(recursive: true);
  }

  final filePath = p.join(targetDir.path, safeName);
  final file = File(filePath);
  await file.writeAsBytes(bytes, flush: true);

  var opened = false;
  if (openAfterSave) {
    try {
      final uri = Uri.file(file.path);
      if (await canLaunchUrl(uri)) {
        opened = await launchUrl(uri, mode: LaunchMode.externalApplication);
      }
    } catch (_) {
      opened = false;
    }
  }

  return ReportExportResult(
    filename: safeName,
    locationLabel: file.path,
    opened: opened,
  );
}
