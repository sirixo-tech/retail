import 'dart:typed_data';
import 'pos_file_reader_io.dart'
    if (dart.library.html) 'pos_file_reader_web.dart' as impl;

class PickedImportFile {
  final String filename;
  final Uint8List bytes;
  final String? sourcePath;

  const PickedImportFile({
    required this.filename,
    required this.bytes,
    this.sourcePath,
  });
}

/// Cross-platform zero-dependency file picker & path reader for Opening Stock
/// bulk Excel/CSV dry-run imports.
class PosFileReader {
  PosFileReader._();

  static bool get supportsNativePicker => impl.supportsNativePickerImpl;

  static Future<PickedImportFile?> pickSpreadsheetFile() =>
      impl.pickSpreadsheetFileImpl();

  static Future<PickedImportFile> readFileFromPath(String path) =>
      impl.readFileFromPathImpl(path);
}
