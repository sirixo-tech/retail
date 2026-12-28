import 'dart:io';
import 'package:path/path.dart' as p;
import 'pos_file_reader.dart';

bool get supportsNativePickerImpl =>
    Platform.isMacOS || Platform.isWindows || Platform.isLinux;

Future<PickedImportFile?> pickSpreadsheetFileImpl() async {
  String? selectedPath;
  try {
    if (Platform.isMacOS) {
      final res = await Process.run('osascript', [
        '-e',
        'POSIX path of (choose file with prompt "Select Opening Stock Excel or CSV file" of type {"xlsx","xls","csv","txt"})',
      ]);
      if (res.exitCode == 0) {
        selectedPath = res.stdout.toString().trim();
      }
    } else if (Platform.isWindows) {
      final res = await Process.run('powershell', [
        '-NoProfile',
        '-Command',
        r'Add-Type -AssemblyName System.Windows.Forms; '
            r'$f = New-Object System.Windows.Forms.OpenFileDialog; '
            r'$f.Filter = "Spreadsheets (*.xlsx;*.xls;*.csv)|*.xlsx;*.xls;*.csv|All files (*.*)|*.*"; '
            r'if ($f.ShowDialog() -eq "OK") { Write-Output $f.FileName }',
      ]);
      if (res.exitCode == 0) {
        selectedPath = res.stdout.toString().trim();
      }
    } else if (Platform.isLinux) {
      final res = await Process.run('zenity', [
        '--file-selection',
        '--title=Select Opening Stock Excel or CSV file',
        '--file-filter=Spreadsheets | *.xlsx *.xls *.csv',
      ]);
      if (res.exitCode == 0) {
        selectedPath = res.stdout.toString().trim();
      }
    }
  } catch (_) {
    return null;
  }

  if (selectedPath == null || selectedPath.isEmpty) return null;
  return readFileFromPathImpl(selectedPath);
}

Future<PickedImportFile> readFileFromPathImpl(String rawPath) async {
  final clean = rawPath.trim().replaceAll('"', '');
  if (clean.isEmpty) {
    throw const FileSystemException('Enter a valid file path.');
  }
  final file = File(clean);
  if (!await file.exists()) {
    throw FileSystemException('File not found', clean);
  }
  final bytes = await file.readAsBytes();
  if (bytes.isEmpty) {
    throw FileSystemException('Selected file is empty', clean);
  }
  return PickedImportFile(
    filename: p.basename(file.path),
    bytes: bytes,
    sourcePath: file.path,
  );
}
