import 'package:intl/intl.dart';

/// Parses server-emitted timestamps safely without 5h30m IST drift (`F-30`).
///
/// Backend raw `DB::table()` queries may emit UTC timestamps without a `Z` or
/// numeric offset (e.g. `"2026-12-22 10:30:00"` or `"2026-12-22T10:30:00"`).
/// Dart's `DateTime.tryParse` treats offset-less strings as **local** time,
/// shifting UTC values by the local timezone offset (+5h30m in IST).
///
/// This helper:
/// - Returns `DateTime` values converted to local time (`toLocal()`).
/// - Treats numeric values as Unix epoch (seconds if `< 1e11`, milliseconds otherwise).
/// - Leaves date-only strings (`YYYY-MM-DD`) as local midnight.
/// - Treats datetime strings lacking a trailing `Z`/`z` or `±HH:MM` offset as UTC
///   before converting to local time.
DateTime? parseServerDateTime(dynamic raw, {bool toLocal = true}) {
  if (raw == null) return null;
  if (raw is DateTime) {
    return toLocal ? raw.toLocal() : raw.toUtc();
  }
  if (raw is num) {
    final v = raw.toInt();
    final ms = v.abs() < 100000000000 ? v * 1000 : v;
    final dt = DateTime.fromMillisecondsSinceEpoch(ms, isUtc: true);
    return toLocal ? dt.toLocal() : dt;
  }

  final s = raw.toString().trim();
  if (s.isEmpty) return null;

  // Date-only string (e.g. "2026-12-22") — keep as calendar date in local time.
  if (RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(s)) {
    final dt = DateTime.tryParse(s);
    if (dt == null) return null;
    return toLocal ? dt : dt.toUtc();
  }

  // Normalize SQL space separator ("YYYY-MM-DD HH:MM:SS") to ISO-8601 "T".
  final normalized = s.contains(' ') && !s.contains('T')
      ? s.replaceFirst(' ', 'T')
      : s;

  final hasExplicitOffset =
      RegExp(r'(?:[zZ]|[+-]\d{2}:?\d{2})$').hasMatch(normalized);
  final candidate = hasExplicitOffset ? normalized : '${normalized}Z';
  final parsed = DateTime.tryParse(candidate) ?? DateTime.tryParse(s);
  if (parsed == null) return null;
  return toLocal ? parsed.toLocal() : parsed.toUtc();
}

class PosFormat {
  static final NumberFormat _inr = NumberFormat('#,##,##0.00', 'en_IN');
  static final NumberFormat _inrWhole = NumberFormat('#,##,##0', 'en_IN');

  static String money(int paise, {bool trimZeroDecimals = false}) {
    final neg = paise < 0;
    final absVal = paise.abs() / 100.0;
    final formatted = (trimZeroDecimals && paise % 100 == 0)
        ? _inrWhole.format(absVal)
        : _inr.format(absVal);
    return '${neg ? '-' : ''}₹$formatted';
  }

  static String inr(int paise) => money(paise);

  static String qty(double v) {
    if ((v - v.roundToDouble()).abs() < 0.0001) {
      return v.round().toString();
    }
    return v.toStringAsFixed(2);
  }

  static String timeShort(String? iso) {
    if (iso == null || iso.isEmpty) return '--';
    final dt = parseServerDateTime(iso);
    if (dt == null) return iso;
    return DateFormat('dd MMM, hh:mm a').format(dt);
  }

  /// Formats product inventory status cleanly so negative stock (e.g. `-13`)
  /// NEVER appears as `-13 in stock`. Returns an `"Out of stock"` badge with an
  /// optional subtle manager tooltip/hint when stock is negative.
  static PosStockDisplay stockDisplay(
    double onHand, {
    bool trackStock = true,
    bool isAvailable = true,
  }) {
    final isNeg = trackStock && onHand < -0.0001;
    final oos = !isAvailable || (trackStock && onHand <= 0.0001);
    if (oos) {
      final negQty = isNeg ? '(${qty(onHand)})' : null;
      return PosStockDisplay(
        isOutOfStock: true,
        isNegative: isNeg,
        label: 'Out of stock',
        negativeHint: negQty,
        managerTooltip: isNeg
            ? 'Out of stock $negQty — negative inventory balance requires stock adjustment'
            : 'Out of stock',
      );
    }
    if (!trackStock) {
      return const PosStockDisplay(
        isOutOfStock: false,
        isNegative: false,
        label: 'In stock',
      );
    }
    return PosStockDisplay(
      isOutOfStock: false,
      isNegative: false,
      label: '${qty(onHand)} in stock',
    );
  }
}

class PosStockDisplay {
  final bool isOutOfStock;
  final bool isNegative;
  final String label;
  final String? negativeHint;
  final String? managerTooltip;

  const PosStockDisplay({
    required this.isOutOfStock,
    required this.isNegative,
    required this.label,
    this.negativeHint,
    this.managerTooltip,
  });
}

class PosTaxBreakdownLine {
  final String name;
  final int rateBps;
  final int amountPaise;
  final String mode; // 'inclusive' | 'exclusive'

  const PosTaxBreakdownLine({
    required this.name,
    required this.rateBps,
    required this.amountPaise,
    this.mode = 'inclusive',
  });

  double get ratePercent => rateBps / 100.0;

  bool get isInclusive => mode == 'inclusive' || mode == 'included';

  String get formattedRatePercent {
    if (rateBps % 100 == 0) return '${rateBps ~/ 100}';
    final pct = rateBps / 100.0;
    if (rateBps % 10 == 0) return pct.toStringAsFixed(1);
    return pct.toStringAsFixed(2);
  }

  factory PosTaxBreakdownLine.fromJson(Map<String, dynamic> j) {
    final rawRate = j['rate_bps'];
    final rateBps = rawRate is num
        ? rawRate.round()
        : int.tryParse(rawRate?.toString() ?? '') ?? 0;
    final rawAmt = j['amount_paise'];
    final amountPaise = rawAmt is num
        ? rawAmt.round()
        : int.tryParse(rawAmt?.toString() ?? '') ?? 0;
    final rawMode = (j['mode'] ?? 'inclusive').toString().toLowerCase().trim();
    final mode = rawMode == 'exclusive' ? 'exclusive' : 'inclusive';
    return PosTaxBreakdownLine(
      name: (j['name'] ?? 'Tax').toString().trim(),
      rateBps: rateBps,
      amountPaise: amountPaise,
      mode: mode,
    );
  }

  Map<String, dynamic> toJson() => {
        'name': name,
        'rate_bps': rateBps,
        'amount_paise': amountPaise,
        'mode': mode,
      };
}

class CartTotals {
  final int subtotalPaise;
  final int manualDiscountPaise;
  final int promoDiscountPaise;
  final int couponDiscountPaise;
  final int loyaltyDiscountPaise;
  final int taxablePaise;
  final int taxPaise;
  final int cgstPaise;
  final int sgstPaise;
  final int igstPaise;
  final int cessPaise;
  final int shippingPaise;
  final int roundOffPaise;
  final int grandTotalPaise;
  final bool taxEnabled;
  final String taxScope; // 'per_product' | 'global'
  final List<PosTaxBreakdownLine> taxBreakdown;

  const CartTotals({
    required this.subtotalPaise,
    required this.manualDiscountPaise,
    this.promoDiscountPaise = 0,
    required this.couponDiscountPaise,
    required this.loyaltyDiscountPaise,
    required this.taxablePaise,
    required this.taxPaise,
    this.cgstPaise = 0,
    this.sgstPaise = 0,
    this.igstPaise = 0,
    this.cessPaise = 0,
    this.shippingPaise = 0,
    required this.roundOffPaise,
    required this.grandTotalPaise,
    this.taxEnabled = true,
    this.taxScope = 'per_product',
    this.taxBreakdown = const [],
  });

  int get totalDiscountPaise =>
      manualDiscountPaise +
      promoDiscountPaise +
      couponDiscountPaise +
      loyaltyDiscountPaise;

  int get commercialDiscountPaise =>
      manualDiscountPaise + promoDiscountPaise + couponDiscountPaise;
}
