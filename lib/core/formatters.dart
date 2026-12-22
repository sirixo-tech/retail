import 'package:intl/intl.dart';

final NumberFormat _inrWhole = NumberFormat('#,##,##0', 'en_IN');
final NumberFormat _inrDecimal = NumberFormat('#,##,##0.00', 'en_IN');

/// Formats an integer paise amount as INR (e.g. `₹249` or `₹249.50`).
String formatPaise(int paise, {String symbol = '₹'}) {
  final isNegative = paise < 0;
  final absPaise = paise.abs();
  final rupees = absPaise / 100.0;
  final formatted = absPaise % 100 == 0
      ? _inrWhole.format(absPaise ~/ 100)
      : _inrDecimal.format(rupees);
  return '${isNegative ? '-' : ''}$symbol$formatted';
}

/// Formats distance in kilometres cleanly (`650 m`, `1.2 km`, `14 km`),
/// returning `null` when coordinates/distance are unavailable.
String? formatDistanceOrNull(double? km) {
  if (km == null || km.isNaN || km < 0) return null;
  if (km < 1.0) {
    final meters = (km * 1000).round();
    return '$meters m';
  }
  if (km < 10.0) {
    return '${km.toStringAsFixed(1)} km';
  }
  return '${km.round()} km';
}

/// Formats distance in kilometres cleanly (`650 m`, `1.2 km`, `14 km`).
String formatDistanceKm(double? km) => formatDistanceOrNull(km) ?? '';

/// Formats delivery ETA minutes or returns a backend promise label.
/// Returns `null` when neither backend minutes nor promise label exist
/// (never fabricates fake ETAs).
String? formatEtaOrNull(int? minutes, {String? fallbackLabel}) {
  if (fallbackLabel != null && fallbackLabel.trim().isNotEmpty) {
    return fallbackLabel.trim();
  }
  if (minutes == null || minutes <= 0) return null;
  if (minutes < 60) return '$minutes mins';
  final hours = minutes ~/ 60;
  final rem = minutes % 60;
  if (rem == 0) return '$hours hr${hours == 1 ? '' : 's'}';
  return '${hours}h ${rem}m';
}

/// Formats delivery ETA minutes or backend promise label, returning `''` when absent.
String formatEta(int? minutes, {String? fallbackLabel}) =>
    formatEtaOrNull(minutes, fallbackLabel: fallbackLabel) ?? '';

final RegExp _etaAlreadyPrefixedRe = RegExp(
  r'(est\.|delivery|arriving|expected)',
  caseSensitive: false,
);

/// Smartly formats an active order ETA label without duplicating prefixes such as
/// `"Arriving in Est. delivery Dec 21 – Dec 23"`.
String formatArrivalLabel(
  String? rawLabel, {
  required String fallback,
}) {
  final cleaned = rawLabel?.trim();
  if (cleaned == null || cleaned.isEmpty) {
    return fallback;
  }
  if (_etaAlreadyPrefixedRe.hasMatch(cleaned)) {
    return cleaned;
  }
  return 'Arriving in $cleaned';
}

/// Calculates integer discount percentage when MRP exceeds selling price.
int? discountPercent(int? mrpPaise, int sellingPaise) {
  if (mrpPaise == null || mrpPaise <= sellingPaise || mrpPaise <= 0) {
    return null;
  }
  final pct = (((mrpPaise - sellingPaise) / mrpPaise) * 100).round();
  return pct > 0 ? pct : null;
}

final RegExp _naiveUtcDateTimeRe = RegExp(
  r'^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$',
);

/// Parses a server timestamp into device local time without 5h30m IST drift.
///
/// Laravel `DB::table()` queries often emit naive UTC timestamps like
/// `"2026-12-22 10:30:00"` without a trailing `'Z'` or offset. Standard
/// `DateTime.tryParse` treats those as device local time; this helper
/// normalizes naive UTC datetime strings by appending `'Z'` before `.toLocal()`.
DateTime? parseServerDateTime(dynamic raw) {
  if (raw == null) return null;
  if (raw is DateTime) return raw.isUtc ? raw.toLocal() : raw;
  final s = raw.toString().trim();
  if (s.isEmpty) return null;
  if (_naiveUtcDateTimeRe.hasMatch(s)) {
    final normalized = '${s.replaceFirst(' ', 'T')}Z';
    return DateTime.tryParse(normalized)?.toLocal();
  }
  final parsed = DateTime.tryParse(s);
  if (parsed == null) return null;
  return parsed.isUtc ? parsed.toLocal() : parsed;
}

/// Formats a server ISO-8601 / naive-UTC date string cleanly for order cards.
String formatOrderDate(String? iso) {
  if (iso == null || iso.trim().isEmpty) return '';
  final dt = parseServerDateTime(iso);
  if (dt == null) return iso;
  return DateFormat('d MMM, h:mm a').format(dt);
}

/// Formats a date or server timestamp cleanly as `d MMM yyyy` (e.g. deletion dates).
String formatServerDate(String? raw) {
  if (raw == null || raw.trim().isEmpty) return '';
  final dt = parseServerDateTime(raw);
  if (dt == null) return raw;
  return DateFormat('d MMM yyyy').format(dt);
}

/// Normalizes a 10-digit Indian phone number into clean digits.
String cleanPhoneDigits(String raw) {
  final digits = raw.replaceAll(RegExp(r'\D'), '');
  if (digits.length > 10 && digits.startsWith('91')) {
    return digits.substring(digits.length - 10);
  }
  return digits;
}
