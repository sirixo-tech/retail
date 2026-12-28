import 'pos_file_reader.dart';

bool get supportsNativePickerImpl => false;

Future<PickedImportFile?> pickSpreadsheetFileImpl() async => null;

Future<PickedImportFile> readFileFromPathImpl(String rawPath) {
  throw UnsupportedError(
    'Direct file path reading is unavailable in the web build. Paste CSV rows directly instead.',
  );
}
