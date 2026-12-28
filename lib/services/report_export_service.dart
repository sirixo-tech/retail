import 'dart:convert';
import 'dart:typed_data';
import 'package:intl/intl.dart';
import 'report_export_service_io.dart'
    if (dart.library.html) 'report_export_service_web.dart' as impl;

class ReportExportKpi {
  final String label;
  final String value;
  const ReportExportKpi({required this.label, required this.value});
}

class ReportExportSection {
  final String heading;
  final List<String> headers;
  final List<List<String>> rows;

  const ReportExportSection({
    required this.heading,
    required this.headers,
    required this.rows,
  });
}

class ReportExportBundle {
  final String title;
  final String slug;
  final String? dateRangeLabel;
  final List<String> filterSummary;
  final List<ReportExportKpi> kpis;
  final List<ReportExportSection> sections;

  const ReportExportBundle({
    required this.title,
    required this.slug,
    this.dateRangeLabel,
    this.filterSummary = const [],
    this.kpis = const [],
    this.sections = const [],
  });
}

class ReportExportResult {
  final String filename;
  final String locationLabel;
  final bool opened;

  const ReportExportResult({
    required this.filename,
    required this.locationLabel,
    this.opened = false,
  });
}

/// Cross-platform export & binary download saver for SelfX POS Reports
/// (CSV, Excel `.xls`, GSTR-1 JSON, GST Audit ZIP, Tally Prime XML).
class ReportExportService {
  ReportExportService._();

  static String _escapeCsvCell(String raw) {
    final safe = RegExp(r'^[=+\-@\t\r]').hasMatch(raw) ? "'$raw" : raw;
    return '"${safe.replaceAll('"', '""')}"';
  }

  static String _escapeHtml(String raw) {
    return raw
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;');
  }

  static String _timestampSlug() =>
      DateFormat('yyyyMMdd_HHmm').format(DateTime.now());

  static Uint8List buildCsvBytes(ReportExportBundle bundle) {
    final buf = StringBuffer();
    // UTF-8 BOM so Microsoft Excel on Windows displays ₹ properly
    buf.write('\uFEFF');
    buf.writeln(_escapeCsvCell(bundle.title));
    if (bundle.dateRangeLabel != null && bundle.dateRangeLabel!.isNotEmpty) {
      buf.writeln('${_escapeCsvCell('Period')},${_escapeCsvCell(bundle.dateRangeLabel!)}');
    }
    if (bundle.filterSummary.isNotEmpty) {
      buf.writeln(
        '${_escapeCsvCell('Filters')},${_escapeCsvCell(bundle.filterSummary.join(' | '))}',
      );
    }
    if (bundle.kpis.isNotEmpty) {
      buf.writeln();
      buf.writeln('${_escapeCsvCell('Metric')},${_escapeCsvCell('Value')}');
      for (final k in bundle.kpis) {
        buf.writeln('${_escapeCsvCell(k.label)},${_escapeCsvCell(k.value)}');
      }
    }
    for (final s in bundle.sections) {
      buf.writeln();
      if (s.heading.isNotEmpty) {
        buf.writeln(_escapeCsvCell(s.heading));
      }
      if (s.headers.isNotEmpty) {
        buf.writeln(s.headers.map(_escapeCsvCell).join(','));
      }
      for (final row in s.rows) {
        buf.writeln(row.map(_escapeCsvCell).join(','));
      }
    }
    return Uint8List.fromList(utf8.encode(buf.toString()));
  }

  static Uint8List buildExcelBytes(ReportExportBundle bundle) {
    final buf = StringBuffer()
      ..writeln('<!DOCTYPE html>')
      ..writeln('<html><head><meta charset="utf-8"/>')
      ..writeln('<style>')
      ..writeln('body{font-family:Calibri,Arial,sans-serif;font-size:11pt;}')
      ..writeln('h1{font-size:15pt;color:#4c1d95;margin-bottom:4px;}')
      ..writeln('h2{font-size:12pt;color:#111827;margin-top:14px;margin-bottom:6px;}')
      ..writeln('table{border-collapse:collapse;width:100%;margin-bottom:12px;}')
      ..writeln('th,td{border:1px solid #cbd5e1;padding:6px 8px;text-align:left;}')
      ..writeln('th{background:#ede9fe;color:#4c1d95;font-weight:700;}')
      ..writeln('</style></head><body>')
      ..writeln('<h1>${_escapeHtml(bundle.title)}</h1>');

    if (bundle.dateRangeLabel != null && bundle.dateRangeLabel!.isNotEmpty) {
      buf.writeln('<p><strong>Period:</strong> ${_escapeHtml(bundle.dateRangeLabel!)}</p>');
    }
    if (bundle.filterSummary.isNotEmpty) {
      buf.writeln('<p><strong>Filters:</strong> ${_escapeHtml(bundle.filterSummary.join(' · '))}</p>');
    }

    if (bundle.kpis.isNotEmpty) {
      buf.writeln('<h2>Key Metrics</h2><table><tr><th>Metric</th><th>Value</th></tr>');
      for (final k in bundle.kpis) {
        buf.writeln('<tr><td>${_escapeHtml(k.label)}</td><td>${_escapeHtml(k.value)}</td></tr>');
      }
      buf.writeln('</table>');
    }

    for (final s in bundle.sections) {
      if (s.heading.isNotEmpty) {
        buf.writeln('<h2>${_escapeHtml(s.heading)}</h2>');
      }
      buf.writeln('<table>');
      if (s.headers.isNotEmpty) {
        buf.writeln('<tr>${s.headers.map((h) => '<th>${_escapeHtml(h)}</th>').join()}</tr>');
      }
      for (final r in s.rows) {
        buf.writeln('<tr>${r.map((c) => '<td>${_escapeHtml(c)}</td>').join()}</tr>');
      }
      buf.writeln('</table>');
    }
    buf.writeln('</body></html>');
    return Uint8List.fromList(utf8.encode(buf.toString()));
  }

  static Future<ReportExportResult> exportCsv(ReportExportBundle bundle) {
    final bytes = buildCsvBytes(bundle);
    final filename = '${bundle.slug}_${_timestampSlug()}.csv';
    return saveBytes(
      bytes: bytes,
      filename: filename,
      mimeType: 'text/csv;charset=utf-8',
    );
  }

  static Future<ReportExportResult> exportExcel(ReportExportBundle bundle) {
    final bytes = buildExcelBytes(bundle);
    final filename = '${bundle.slug}_${_timestampSlug()}.xls';
    return saveBytes(
      bytes: bytes,
      filename: filename,
      mimeType: 'application/vnd.ms-excel;charset=utf-8',
    );
  }

  static Future<ReportExportResult> saveBytes({
    required Uint8List bytes,
    required String filename,
    String mimeType = 'application/octet-stream',
    bool openAfterSave = true,
  }) =>
      impl.saveExportBytesImpl(
        bytes: bytes,
        filename: filename,
        mimeType: mimeType,
        openAfterSave: openAfterSave,
      );
}
