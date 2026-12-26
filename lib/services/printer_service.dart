import 'dart:convert';
import 'package:flutter/foundation.dart' show visibleForTesting;
import 'package:uuid/uuid.dart';
import '../core/formatters.dart';
import '../core/models.dart';
import '../data/local_store.dart';
import '../data/pos_api_client.dart';
import 'hardware_registry.dart';
import 'hardware_transport.dart';

/// Thrown when physical USB / LAN / Bluetooth printing fails AND the raw ESC/POS
/// payload has been safely persisted to the local SQLite `offline_print_queue`
/// for automatic reprint on hardware reconnect.
class PrintQueuedOfflineException implements Exception {
  final String jobId;
  final String cause;
  final int pendingCount;

  const PrintQueuedOfflineException({
    required this.jobId,
    required this.cause,
    required this.pendingCount,
  });

  @override
  String toString() =>
      'Printer offline ($cause) — receipt queued locally for automatic reprint ($pendingCount pending).';
}

/// Summary returned by [PosPrinterService.flushOfflinePrintQueue].
class PrintQueueFlushResult {
  final int printedCount;
  final int failedCount;
  final int remainingCount;
  final String? lastError;

  const PrintQueueFlushResult({
    required this.printedCount,
    required this.failedCount,
    required this.remainingCount,
    this.lastError,
  });
}

/// Production Direct-Only ESC/POS Thermal Printer & Cash Drawer Driver:
///  1. Direct Native USB Thermal Printer (Windows Win32 `winspool.lib` + Android USB OTG + macOS/Linux CUPS)
///  2. Direct LAN / Wi-Fi Thermal Printer (`TCP 9100`)
///  3. Direct Native Bluetooth ESC/POS Printer (Android RFCOMM SPP + Windows BT SPP Virtual COM)
///
/// Failed physical prints automatically persist raw ESC/POS payloads to local
/// SQLite `offline_print_queue` and auto-flush on hardware reconnect.
class PosPrinterService {
  static const List<int> escInit = [0x1B, 0x40];
  static const List<int> alignLeft = [0x1B, 0x61, 0x00];
  static const List<int> alignCenter = [0x1B, 0x61, 0x01];
  static const List<int> boldOn = [0x1B, 0x45, 0x01];
  static const List<int> boldOff = [0x1B, 0x45, 0x00];
  static const List<int> doubleSizeOn = [0x1D, 0x21, 0x11];
  static const List<int> normalSize = [0x1D, 0x21, 0x00];
  static const List<int> feedOnly = [0x0A, 0x0A, 0x0A];
  static const List<int> feedAndCut = [0x0A, 0x0A, 0x0A, 0x1D, 0x56, 0x41, 0x03];
  static const List<int> feedAndFullCut = [0x0A, 0x0A, 0x0A, 0x1D, 0x56, 0x00];
  static const List<int> cashDrawerKick = [0x1B, 0x70, 0x00, 0x19, 0xFA];

  /// Supported direct physical thermal printer drivers.
  static const List<String> directDrivers = ['usb', 'lan_tcp', 'bluetooth'];

  static const Uuid _uuid = Uuid();
  static PosLocalStore? _sharedLocalStore;
  static bool _isFlushingPrintQueue = false;

  /// Sanitizes Unicode text to clean printable ASCII/CP437 bytes so ESC/POS
  /// thermal printers never emit garbled UTF-8 multi-byte glyphs like `Â·` (`F-34`).
  static String sanitizeEscPosText(String input) {
    final replaced = input
        .replaceAll('₹', 'Rs.')
        .replaceAll('·', '-')
        .replaceAll('•', '*')
        .replaceAll('—', '-')
        .replaceAll('–', '-')
        .replaceAll('×', 'x')
        .replaceAll('‘', "'")
        .replaceAll('’', "'")
        .replaceAll('“', '"')
        .replaceAll('”', '"')
        .replaceAll('…', '...')
        .replaceAll('\u00A0', ' ');
    final buf = StringBuffer();
    for (final rune in replaced.runes) {
      if (rune == 0x0A || rune == 0x0D || rune == 0x09 || (rune >= 0x20 && rune <= 0x7E)) {
        buf.writeCharCode(rune);
      } else {
        buf.write('?');
      }
    }
    return buf.toString();
  }

  static List<int> _encodeEscPosLine(String s) =>
      ascii.encode('${sanitizeEscPosText(s)}\n');

  /// Adjusts trailing ESC/POS cutter command according to [cutMode] (`partial` | `full` | `none`).
  static List<int> applyCutMode(List<int> escPosBytes, String cutMode) {
    final mode = cutMode.trim().toLowerCase();
    if (mode != 'full' && mode != 'none') {
      return List<int>.from(escPosBytes);
    }
    final base = List<int>.from(escPosBytes);
    var hadDrawerKick = false;
    while (base.length >= cashDrawerKick.length &&
        _endsWithBytes(base, cashDrawerKick)) {
      base.removeRange(base.length - cashDrawerKick.length, base.length);
      hadDrawerKick = true;
    }
    if (base.length >= feedAndCut.length && _endsWithBytes(base, feedAndCut)) {
      base.removeRange(base.length - feedAndCut.length, base.length);
      base.addAll(mode == 'full' ? feedAndFullCut : feedOnly);
    } else if (base.length >= feedAndFullCut.length &&
        _endsWithBytes(base, feedAndFullCut) &&
        mode == 'none') {
      base.removeRange(base.length - feedAndFullCut.length, base.length);
      base.addAll(feedOnly);
    }
    if (hadDrawerKick) {
      base.addAll(cashDrawerKick);
    }
    return base;
  }

  /// Registers the shared [PosLocalStore] instance used for offline print queue
  /// persistence and flush operations.
  static void configureOfflineQueue(PosLocalStore? store) {
    _sharedLocalStore = store;
  }

  /// Resolves any saved [PosPrinterConfig.driver] to one of the 3 direct
  /// physical transports (`usb`, `lan_tcp`, `bluetooth`). Legacy modes
  /// (`print_agent`, `cloud_queue`, `browser_print`) map cleanly to the best
  /// configured physical transport without breaking older saved configs.
  static String resolveDirectDriver(PosPrinterConfig config) {
    final raw = config.driver.trim().toLowerCase();
    if (raw == 'usb' || raw == 'lan_tcp' || raw == 'bluetooth') {
      return raw;
    }
    if (config.usbDeviceId.trim().isNotEmpty ||
        config.usbDeviceName.trim().isNotEmpty) {
      return 'usb';
    }
    final trimmedHost = config.host.trim();
    if (trimmedHost.isNotEmpty && trimmedHost != '192.168.1.100') {
      return 'lan_tcp';
    }
    if (config.bluetoothAddress.trim().isNotEmpty ||
        config.bluetoothName.trim().isNotEmpty) {
      return 'bluetooth';
    }
    return 'usb';
  }

  /// Maps thermal paper width in millimetres to ESC/POS Font A columns:
  ///  - `<= 60mm` (`56mm`, `58mm`) -> `32` cols
  ///  - `80mm` -> `48` cols
  ///  - `>= 100mm` (`112mm`) -> `64` cols
  static int columnsForPaperMm(int paperMm) {
    if (paperMm <= 60) return 32;
    if (paperMm >= 100) return 64;
    return 48;
  }

  /// Word-boundary line wrapper for thermal receipts so long headers, addresses,
  /// item names, and return-policy/footer strings never break mid-word.
  static List<String> wrapText(String text, int maxCols) {
    final width = maxCols < 8 ? 8 : maxCols;
    final out = <String>[];
    for (final rawLine in text.replaceAll('\r\n', '\n').split('\n')) {
      final trimmed = rawLine.trim();
      if (trimmed.isEmpty) continue;
      if (trimmed.length <= width) {
        out.add(trimmed);
        continue;
      }
      final words = trimmed.split(RegExp(r'\s+'));
      var current = '';
      for (final word in words) {
        if (word.isEmpty) continue;
        if (current.isEmpty) {
          if (word.length <= width) {
            current = word;
          } else {
            var start = 0;
            while (start < word.length) {
              final end = (start + width).clamp(0, word.length);
              final piece = word.substring(start, end);
              if (end < word.length) {
                out.add(piece);
              } else {
                current = piece;
              }
              start = end;
            }
          }
        } else if (current.length + 1 + word.length <= width) {
          current = '$current $word';
        } else {
          out.add(current);
          if (word.length <= width) {
            current = word;
          } else {
            current = '';
            var start = 0;
            while (start < word.length) {
              final end = (start + width).clamp(0, word.length);
              final piece = word.substring(start, end);
              if (end < word.length) {
                out.add(piece);
              } else {
                current = piece;
              }
              start = end;
            }
          }
        }
      }
      if (current.isNotEmpty) out.add(current);
    }
    return out;
  }

  static String _pair(String left, String right, int cols) {
    final space = cols - left.length - right.length;
    if (space >= 1) return '$left${' ' * space}$right';
    final maxLeft = cols - right.length - 1;
    if (maxLeft >= 1 && left.isNotEmpty) {
      final trimLeft = left.substring(0, maxLeft.clamp(1, left.length));
      return '$trimLeft $right';
    }
    if (left.isEmpty) return right;
    return '$left $right';
  }

  static String _rs(int paise) => 'Rs.${(paise / 100.0).toStringAsFixed(2)}';

  static bool _resolvePrintQueueToken(
    bool? explicit,
    Map<String, dynamic>? settings,
  ) {
    if (explicit != null) return explicit;
    if (settings == null || settings.isEmpty) return true;
    dynamic raw;
    final channels = settings['channels'];
    if (channels is Map) {
      final pos = channels['pos'];
      if (pos is Map && pos.containsKey('print_queue_token')) {
        raw = pos['print_queue_token'];
      }
    }
    raw ??= settings['print_queue_token'] ?? settings['printQueueToken'];
    if (raw == null) return true;
    if (raw is bool) return raw;
    if (raw is num) return raw != 0;
    final s = raw.toString().toLowerCase().trim();
    if (s == 'false' || s == '0' || s == 'no') return false;
    if (s == 'true' || s == '1' || s == 'yes') return true;
    return true;
  }

  static String? _cleanToken(String? raw) {
    final s = raw?.trim() ?? '';
    if (s.isEmpty || s == '—' || s == '-' || s == '--') return null;
    final stripped = s.replaceFirst(RegExp(r'^#'), '').trim();
    if (stripped.isEmpty || stripped == '—' || stripped == '-') return null;
    return stripped;
  }

  static String? _ps(
    Map<String, dynamic>? settings,
    String camelKey, [
    String? snakeKey,
  ]) {
    if (settings == null || settings.isEmpty) return null;
    final raw = settings[camelKey] ?? (snakeKey != null ? settings[snakeKey] : null);
    final s = raw?.toString().trim() ?? '';
    return s.isEmpty ? null : s;
  }

  static bool _endsWithBytes(List<int> haystack, List<int> needle) {
    if (haystack.length < needle.length) return false;
    final start = haystack.length - needle.length;
    for (var i = 0; i < needle.length; i++) {
      if (haystack[start + i] != needle[i]) return false;
    }
    return true;
  }

  /// Normalizes a single-copy ESC/POS payload and ensures any [cashDrawerKick]
  /// pulse appears **EXACTLY ONCE** at the very end when requested (or already
  /// present in [escPosBytes]).
  static ({List<int> bytes, bool hasDrawerKick}) prepareSingleCopyPayload({
    required List<int> escPosBytes,
    bool kickDrawer = false,
  }) {
    final base = List<int>.from(escPosBytes);
    var shouldKick = kickDrawer;
    while (base.length >= cashDrawerKick.length &&
        _endsWithBytes(base, cashDrawerKick)) {
      base.removeRange(base.length - cashDrawerKick.length, base.length);
      shouldKick = true;
    }
    if (shouldKick) {
      base.addAll(cashDrawerKick);
    }
    return (bytes: base, hasDrawerKick: shouldKick);
  }

  /// Backward-compatible wrapper around [prepareSingleCopyPayload] for callers
  /// that still pass a [copies] parameter.
  static ({List<int> bytes, bool hasDrawerKick}) assembleMultiCopyPayload({
    required List<int> escPosBytes,
    int copies = 1,
    bool kickDrawer = false,
  }) {
    final single = prepareSingleCopyPayload(
      escPosBytes: escPosBytes,
      kickDrawer: kickDrawer,
    );
    final safeCopies = copies.clamp(1, 3);
    if (safeCopies == 1) return single;

    final base = List<int>.from(single.bytes);
    if (single.hasDrawerKick && base.length >= cashDrawerKick.length) {
      base.removeRange(base.length - cashDrawerKick.length, base.length);
    }
    final payload = <int>[];
    for (var c = 0; c < safeCopies; c++) {
      payload.addAll(base);
    }
    if (single.hasDrawerKick) {
      payload.addAll(cashDrawerKick);
    }
    return (bytes: payload, hasDrawerKick: single.hasDrawerKick);
  }

  /// Generates valid ESC/POS thermal receipt bytes for 56mm/58mm (32 cols),
  /// 80mm (48 cols), or 112mm (64 cols), honoring optional `store.printer_settings`
  /// header/footer overrides and `print_queue_token` / `token_number`.
  static List<int> buildReceiptEscPos({
    required String storeName,
    String? storeAddress,
    String? storePhone,
    String? gstin,
    required String invoiceNumber,
    required String dateTimeLabel,
    required String cashierName,
    String? customerName,
    required List<PosCartLine> lines,
    required CartTotals totals,
    required String paymentSummary,
    Map<String, dynamic>? printerSettings,
    String? tokenNumber,
    bool? printQueueToken,
    int paperMm = 80,
    bool kickDrawer = false,
  }) {
    final cols = columnsForPaperMm(paperMm);
    final sep = '-' * cols;
    final out = <int>[...escInit];
    void w(String s) => out.addAll(_encodeEscPosLine(s));
    void ww(String s, [int? maxW]) {
      for (final line in wrapText(s, maxW ?? cols)) {
        w(line);
      }
    }

    final effectiveName =
        _ps(printerSettings, 'headerStoreName', 'header_store_name') ?? storeName;
    final tagline = _ps(printerSettings, 'headerTagline', 'header_tagline');
    final effectiveAddress =
        _ps(printerSettings, 'headerAddress', 'header_address') ?? storeAddress;
    final effectivePhone =
        _ps(printerSettings, 'headerPhone', 'header_phone') ?? storePhone;
    final effectiveGstin =
        _ps(printerSettings, 'headerGstin', 'header_gstin') ?? gstin;
    final fssai = _ps(printerSettings, 'headerFssai', 'header_fssai');
    final drugLic = _ps(printerSettings, 'headerDrugLic', 'header_drug_lic');
    final invoiceTitle =
        _ps(printerSettings, 'invoiceTitle', 'invoice_title') ?? 'TAX INVOICE';
    final returnPolicy =
        _ps(printerSettings, 'returnPolicyText', 'return_policy_text');
    final footerThankYou =
        _ps(printerSettings, 'footerThankYou', 'footer_thank_you') ??
            'Thank you for shopping with us!';
    final shouldPrintToken = _resolvePrintQueueToken(printQueueToken, printerSettings);
    final cleanToken = _cleanToken(tokenNumber);

    out.addAll(alignCenter);
    out.addAll(boldOn);
    out.addAll(doubleSizeOn);
    ww(effectiveName.toUpperCase(), cols ~/ 2);
    out.addAll(normalSize);
    out.addAll(boldOff);
    if (tagline != null) ww(tagline);
    if (effectiveAddress != null && effectiveAddress.trim().isNotEmpty) {
      ww(effectiveAddress.trim());
    }
    if (effectivePhone != null && effectivePhone.trim().isNotEmpty) {
      ww('Ph: ${effectivePhone.trim()}');
    }
    if (effectiveGstin != null && effectiveGstin.trim().isNotEmpty) {
      ww('GSTIN: ${effectiveGstin.trim()}');
    }
    if (fssai != null) ww('FSSAI: $fssai');
    if (drugLic != null) ww('Drug Lic: $drugLic');
    ww(invoiceTitle.toUpperCase());
    if (shouldPrintToken && cleanToken != null) {
      w(sep);
      out.addAll(boldOn);
      out.addAll(doubleSizeOn);
      w('TOKEN #$cleanToken');
      out.addAll(normalSize);
      out.addAll(boldOff);
    }
    out.addAll(alignLeft);
    w(sep);
    w(_pair('Bill: $invoiceNumber', dateTimeLabel, cols));
    ww('Cashier: $cashierName');
    if (customerName != null && customerName.trim().isNotEmpty) {
      ww('Customer: ${customerName.trim()}');
    }
    w(sep);
    out.addAll(boldOn);
    w(_pair('ITEM x QTY', 'AMOUNT', cols));
    out.addAll(boldOff);
    w(sep);

    for (final line in lines) {
      final qtyStr = PosFormat.qty(line.qty);
      ww(line.item.name);
      w(_pair('  $qtyStr x ${_rs(line.unitPricePaise)}', _rs(line.lineTotalPaise), cols));
    }

    w(sep);
    w(_pair('Subtotal', _rs(totals.subtotalPaise), cols));
    if (totals.totalDiscountPaise > 0) {
      w(_pair('Discount', '-${_rs(totals.totalDiscountPaise)}', cols));
    }
    if (totals.taxEnabled) {
      final visibleBreakdown =
          totals.taxBreakdown.where((l) => l.amountPaise > 0).toList();
      if (visibleBreakdown.isNotEmpty) {
        for (final line in visibleBreakdown) {
          w(_pair(
            '${line.name} (${line.formattedRatePercent}%)',
            _rs(line.amountPaise),
            cols,
          ));
        }
      } else if (totals.taxPaise > 0) {
        final halfTax = (totals.taxPaise / 200.0).toStringAsFixed(2);
        w(_pair('CGST + SGST', 'Rs.$halfTax + Rs.$halfTax', cols));
        if (totals.cessPaise > 0) {
          w(_pair('GST Cess', _rs(totals.cessPaise), cols));
        }
      } else if (totals.cessPaise > 0) {
        w(_pair('GST Cess', _rs(totals.cessPaise), cols));
      }
    }
    if (totals.roundOffPaise != 0) {
      w(_pair('Round Off', _rs(totals.roundOffPaise), cols));
    }
    w(sep);
    out.addAll(boldOn);
    w(_pair('NET PAYABLE', _rs(totals.grandTotalPaise), cols));
    out.addAll(boldOff);
    ww('Paid via: $paymentSummary');
    w(sep);
    out.addAll(alignCenter);
    if (returnPolicy != null) ww(returnPolicy);
    ww(footerThankYou);
    ww('Powered by SelfX Retail');
    out.addAll(feedAndCut);
    if (kickDrawer) out.addAll(cashDrawerKick);
    return out;
  }

  /// Stage 2 Kiosk Handover Receipt printed at POS counter after QR validation (`KSK-*`).
  static List<int> buildCounterHandoverReceiptEscPos({
    required String storeName,
    String? storeAddress,
    required String tokenNumber,
    required String orderNumber,
    String? qrCode,
    required String stampText,
    String paymentBadge = 'PAID & VERIFIED',
    String paymentMethod = 'PREPAID',
    String customerName = 'Kiosk Guest',
    String? customerPhone,
    required List<Map<String, dynamic>> lines,
    required int totalPaise,
    required String cashierName,
    required String dateTimeLabel,
    bool printServingChecklist = true,
    bool isDuplicate = false,
    int paperMm = 80,
    bool kickDrawer = false,
  }) {
    final cols = columnsForPaperMm(paperMm);
    final sep = '-' * cols;
    final eq = '=' * cols;
    final out = <int>[...escInit];
    void w(String s) => out.addAll(_encodeEscPosLine(s));
    void ww(String s, [int? maxW]) {
      for (final line in wrapText(s, maxW ?? cols)) {
        w(line);
      }
    }

    out.addAll(alignCenter);
    out.addAll(boldOn);
    out.addAll(doubleSizeOn);
    ww(storeName.toUpperCase(), cols ~/ 2);
    out.addAll(normalSize);
    out.addAll(boldOff);
    if (storeAddress != null && storeAddress.trim().isNotEmpty) {
      ww(storeAddress.trim());
    }
    w(eq);
    out.addAll(boldOn);
    if (isDuplicate) {
      ww('*** DUPLICATE / REPRINT ***');
    }
    if (stampText.trim().isNotEmpty) {
      ww(stampText.trim().toUpperCase());
    }
    out.addAll(doubleSizeOn);
    w('TOKEN #$tokenNumber');
    out.addAll(normalSize);
    ww('*** ${paymentBadge.toUpperCase()} ***');
    out.addAll(boldOff);
    w(eq);

    out.addAll(alignLeft);
    w(_pair('ORDER #$orderNumber', paymentMethod.toUpperCase(), cols));
    if (qrCode != null && qrCode.trim().isNotEmpty) {
      ww('QR: ${qrCode.trim()}');
    }
    ww('Customer: $customerName');
    if (customerPhone != null && customerPhone.trim().isNotEmpty) {
      ww('Phone: ${customerPhone.trim()}');
    }
    w(_pair('Cashier: $cashierName', dateTimeLabel, cols));
    w(sep);

    if (printServingChecklist) {
      out.addAll(boldOn);
      w('SERVING CHECKLIST');
      out.addAll(boldOff);
      for (final raw in lines) {
        final name = (raw['name'] ?? raw['description_snapshot'] ?? 'Item').toString();
        final qtyNum = raw['qty'] is num
            ? (raw['qty'] as num).toDouble()
            : double.tryParse(raw['qty']?.toString() ?? '') ?? 1.0;
        ww('[ ] ${PosFormat.qty(qtyNum)} x $name');
      }
    } else {
      out.addAll(boldOn);
      w(_pair('ITEM x QTY', 'AMOUNT', cols));
      out.addAll(boldOff);
      for (final raw in lines) {
        final name = (raw['name'] ?? raw['description_snapshot'] ?? 'Item').toString();
        final qtyNum = raw['qty'] is num
            ? (raw['qty'] as num).toDouble()
            : double.tryParse(raw['qty']?.toString() ?? '') ?? 1.0;
        final totalVal = raw['total'] ?? raw['total_paise'] ?? raw['line_total_paise'];
        final linePaise = totalVal is num
            ? totalVal.round()
            : int.tryParse(totalVal?.toString() ?? '') ?? 0;
        w(_pair('${PosFormat.qty(qtyNum)}x $name', _rs(linePaise), cols));
      }
    }

    w(sep);
    out.addAll(boldOn);
    w(_pair('TOTAL PAID', _rs(totalPaise), cols));
    out.addAll(boldOff);
    w(sep);
    out.addAll(alignCenter);
    ww('Counter Handover · SelfX POS');
    out.addAll(feedAndCut);
    if (kickDrawer) out.addAll(cashDrawerKick);
    return out;
  }

  /// Customer Return / Refund Credit Note thermal slip.
  static List<int> buildCreditNoteEscPos({
    required String storeName,
    String? storeAddress,
    String? gstin,
    required String creditNoteNumber,
    required String originalBillNumber,
    required String dateTimeLabel,
    required String cashierName,
    String? customerName,
    required String reason,
    required List<Map<String, dynamic>> returnedLines,
    int taxReversalPaise = 0,
    required int refundAmountPaise,
    String refundMode = 'ORIGINAL MODE',
    int paperMm = 80,
  }) {
    final cols = columnsForPaperMm(paperMm);
    final sep = '-' * cols;
    final eq = '=' * cols;
    final out = <int>[...escInit];
    void w(String s) => out.addAll(_encodeEscPosLine(s));
    void ww(String s, [int? maxW]) {
      for (final line in wrapText(s, maxW ?? cols)) {
        w(line);
      }
    }

    out.addAll(alignCenter);
    out.addAll(boldOn);
    out.addAll(doubleSizeOn);
    ww(storeName.toUpperCase(), cols ~/ 2);
    out.addAll(normalSize);
    out.addAll(boldOff);
    if (storeAddress != null && storeAddress.trim().isNotEmpty) {
      ww(storeAddress.trim());
    }
    if (gstin != null && gstin.trim().isNotEmpty) {
      ww('GSTIN: ${gstin.trim()}');
    }
    w(eq);
    out.addAll(boldOn);
    ww('CREDIT NOTE / REFUND');
    out.addAll(boldOff);
    w(eq);

    out.addAll(alignLeft);
    w(_pair('Credit Note #', creditNoteNumber, cols));
    w(_pair('Original Bill #', originalBillNumber, cols));
    w(_pair('Date', dateTimeLabel, cols));
    ww('Cashier: $cashierName');
    if (customerName != null && customerName.trim().isNotEmpty) {
      ww('Customer: ${customerName.trim()}');
    }
    if (reason.trim().isNotEmpty) {
      ww('Reason: ${reason.trim()}');
    }
    w(sep);
    out.addAll(boldOn);
    w(_pair('RETURNED ITEMS', 'REFUND', cols));
    out.addAll(boldOff);
    w(sep);

    for (final raw in returnedLines) {
      final name = (raw['name'] ?? 'Item').toString();
      final qtyNum = raw['qty'] is num
          ? (raw['qty'] as num).toDouble()
          : double.tryParse(raw['qty']?.toString() ?? '') ?? 1.0;
      final amtVal = raw['refund_paise'] ?? raw['total_paise'] ?? raw['total'] ?? 0;
      final amtPaise = amtVal is num ? amtVal.round() : int.tryParse('$amtVal') ?? 0;
      ww(name);
      w(_pair('  Qty: ${PosFormat.qty(qtyNum)}', _rs(amtPaise), cols));
    }

    w(sep);
    if (taxReversalPaise > 0) {
      final halfTax = (taxReversalPaise / 200.0).toStringAsFixed(2);
      w(_pair('Tax Reversal (CGST+SGST)', '-Rs.$halfTax - Rs.$halfTax', cols));
    }
    out.addAll(boldOn);
    w(_pair('REFUND AMOUNT', _rs(refundAmountPaise), cols));
    out.addAll(boldOff);
    w(_pair('Refund Mode', refundMode.toUpperCase(), cols));
    w(sep);
    out.addAll(alignCenter);
    ww('Customer Refund Copy · SelfX Retail');
    out.addAll(feedAndCut);
    return out;
  }

  /// Void Bill audit confirmation thermal slip.
  static List<int> buildVoidSlipEscPos({
    required String storeName,
    required String billNumber,
    required String reason,
    required int amountReversedPaise,
    required String cashierName,
    required String dateTimeLabel,
    String? customerName,
    int paperMm = 80,
  }) {
    final cols = columnsForPaperMm(paperMm);
    final sep = '-' * cols;
    final eq = '=' * cols;
    final out = <int>[...escInit];
    void w(String s) => out.addAll(_encodeEscPosLine(s));
    void ww(String s, [int? maxW]) {
      for (final line in wrapText(s, maxW ?? cols)) {
        w(line);
      }
    }

    out.addAll(alignCenter);
    out.addAll(boldOn);
    out.addAll(doubleSizeOn);
    ww(storeName.toUpperCase(), cols ~/ 2);
    out.addAll(normalSize);
    w(eq);
    ww('*** VOID RECEIPT ***');
    out.addAll(boldOff);
    w(eq);

    out.addAll(alignLeft);
    w(_pair('Bill #', billNumber, cols));
    w(_pair('Date', dateTimeLabel, cols));
    ww('Cashier: $cashierName');
    if (customerName != null && customerName.trim().isNotEmpty) {
      ww('Customer: ${customerName.trim()}');
    }
    ww('Reason: ${reason.trim().isEmpty ? 'Voided at POS counter' : reason.trim()}');
    w(sep);
    out.addAll(boldOn);
    w(_pair('AMOUNT REVERSED', _rs(amountReversedPaise), cols));
    out.addAll(boldOff);
    w(sep);
    out.addAll(alignCenter);
    ww('Audit Copy · Stock Restored');
    out.addAll(feedAndCut);
    return out;
  }

  /// Held Cart Estimate slip (explicitly marked NOT a Tax Invoice).
  static List<int> buildEstimateSlipEscPos({
    required String storeName,
    required String cartReference,
    required List<PosCartLine> lines,
    required int estimatedTotalPaise,
    String? customerName,
    String? dateTimeLabel,
    int paperMm = 80,
  }) {
    final cols = columnsForPaperMm(paperMm);
    final sep = '-' * cols;
    final eq = '=' * cols;
    final out = <int>[...escInit];
    void w(String s) => out.addAll(_encodeEscPosLine(s));
    void ww(String s, [int? maxW]) {
      for (final line in wrapText(s, maxW ?? cols)) {
        w(line);
      }
    }

    out.addAll(alignCenter);
    out.addAll(boldOn);
    out.addAll(doubleSizeOn);
    ww(storeName.toUpperCase(), cols ~/ 2);
    out.addAll(normalSize);
    w(eq);
    ww('*** ESTIMATE / NOT A TAX INVOICE ***');
    out.addAll(boldOff);
    w(eq);

    out.addAll(alignLeft);
    ww('Cart Ref: $cartReference');
    if (customerName != null && customerName.trim().isNotEmpty) {
      ww('Customer: ${customerName.trim()}');
    }
    if (dateTimeLabel != null && dateTimeLabel.trim().isNotEmpty) {
      ww('Date: ${dateTimeLabel.trim()}');
    }
    w(sep);
    out.addAll(boldOn);
    w(_pair('ITEM x QTY', 'ESTIMATE', cols));
    out.addAll(boldOff);
    w(sep);

    for (final line in lines) {
      ww(line.item.name);
      w(
        _pair(
          '  ${PosFormat.qty(line.qty)} x ${_rs(line.unitPricePaise)}',
          _rs(line.lineTotalPaise),
          cols,
        ),
      );
    }

    w(sep);
    out.addAll(boldOn);
    w(_pair('ESTIMATED TOTAL', _rs(estimatedTotalPaise), cols));
    out.addAll(boldOff);
    w(sep);
    out.addAll(alignCenter);
    ww('Estimate Only · Valid for Billing');
    out.addAll(feedAndCut);
    return out;
  }

  /// Generates thermal receipt bytes for an existing Counter Bill or Online Order.
  static List<int> buildOrderReceiptEscPos({
    required String storeName,
    required PosUnifiedOrder order,
    Map<String, dynamic>? printerSettings,
    bool? printQueueToken,
    int paperMm = 80,
  }) {
    final cols = columnsForPaperMm(paperMm);
    final sep = '-' * cols;
    final out = <int>[...escInit];
    void w(String s) => out.addAll(_encodeEscPosLine(s));
    void ww(String s, [int? maxW]) {
      for (final line in wrapText(s, maxW ?? cols)) {
        w(line);
      }
    }

    final effectiveName =
        _ps(printerSettings, 'headerStoreName', 'header_store_name') ?? storeName;
    final tagline = _ps(printerSettings, 'headerTagline', 'header_tagline');
    final headerAddr = _ps(printerSettings, 'headerAddress', 'header_address');
    final headerPhone = _ps(printerSettings, 'headerPhone', 'header_phone');
    final headerGstin = _ps(printerSettings, 'headerGstin', 'header_gstin');
    final returnPolicy = _ps(printerSettings, 'returnPolicyText', 'return_policy_text');
    final footerThankYou =
        _ps(printerSettings, 'footerThankYou', 'footer_thank_you') ?? 'Thank you!';
    final shouldPrintToken = _resolvePrintQueueToken(printQueueToken, printerSettings);
    final cleanToken = _cleanToken(order.tokenDisplay);

    out.addAll(alignCenter);
    out.addAll(boldOn);
    out.addAll(doubleSizeOn);
    ww(effectiveName.toUpperCase(), cols ~/ 2);
    out.addAll(normalSize);
    out.addAll(boldOff);
    if (tagline != null) ww(tagline);
    if (headerAddr != null) ww(headerAddr);
    if (headerPhone != null) ww('Ph: $headerPhone');
    if (headerGstin != null) ww('GSTIN: $headerGstin');
    if (shouldPrintToken && cleanToken != null) {
      out.addAll(boldOn);
      out.addAll(doubleSizeOn);
      w('TOKEN #$cleanToken');
      out.addAll(normalSize);
      out.addAll(boldOff);
    }
    ww(order.isCounter ? 'COUNTER RECEIPT' : 'ONLINE ORDER INVOICE');
    out.addAll(alignLeft);
    w(sep);
    w(_pair('Order: ${order.number}', order.status.toUpperCase(), cols));
    ww('Customer: ${order.customerName}');
    if (order.customerPhone != null && order.customerPhone!.isNotEmpty) {
      ww('Phone: ${order.customerPhone}');
    }
    if (order.fullAddress.isNotEmpty) ww('Addr: ${order.fullAddress}');
    w(sep);
    for (final l in order.lines) {
      w(_pair('${PosFormat.qty(l.qty)}x ${l.name}', _rs(l.totalPaise), cols));
    }
    w(sep);
    if (order.discountPaise > 0) w(_pair('Discount', '-${_rs(order.discountPaise)}', cols));
    if (order.deliveryFeePaise > 0) w(_pair('Delivery', _rs(order.deliveryFeePaise), cols));
    out.addAll(boldOn);
    w(_pair('TOTAL', _rs(order.totalPaise), cols));
    out.addAll(boldOff);
    w(_pair('Payment', '${order.paymentMethod.toUpperCase()} (${order.paymentStatus.toUpperCase()})', cols));
    if (order.duePaise > 0) w(_pair('AMOUNT DUE', _rs(order.duePaise), cols));
    w(sep);
    out.addAll(alignCenter);
    if (returnPolicy != null) ww(returnPolicy);
    ww(footerThankYou);
    out.addAll(feedAndCut);
    return out;
  }

  /// Generates a compact Counter / Warehouse Packing Slip.
  static List<int> buildPackingSlipEscPos({
    required String storeName,
    required PosUnifiedOrder order,
    int paperMm = 80,
  }) {
    final cols = columnsForPaperMm(paperMm);
    final sep = '=' * cols;
    final out = <int>[...escInit];
    void w(String s) => out.addAll(_encodeEscPosLine(s));
    void ww(String s, [int? maxW]) {
      for (final line in wrapText(s, maxW ?? cols)) {
        w(line);
      }
    }

    out.addAll(alignCenter);
    out.addAll(boldOn);
    out.addAll(doubleSizeOn);
    w('TOKEN #${order.tokenDisplay}');
    out.addAll(normalSize);
    ww('PACKING / PICK SLIP');
    out.addAll(boldOff);
    ww('$storeName · ${order.number}');
    out.addAll(alignLeft);
    w(sep);
    ww('Channel: ${order.isCounter ? 'COUNTER' : 'ONLINE (${order.fulfillment.toUpperCase()})'}');
    ww('Customer: ${order.customerName}');
    w(sep);
    out.addAll(boldOn);
    for (final l in order.lines) {
      ww('[ ] ${PosFormat.qty(l.qty)} x ${l.name}');
    }
    out.addAll(boldOff);
    w(sep);
    out.addAll(feedAndCut);
    return out;
  }

  /// Generates ESC/POS thermal bytes for any of the 8 retail POS reports.
  static List<int> buildPosReportEscPos({
    required String reportType,
    required String title,
    required String storeName,
    required String periodLabel,
    required Map<String, dynamic> data,
    int paperMm = 80,
  }) {
    final cols = columnsForPaperMm(paperMm);
    final sep = '-' * cols;
    final out = <int>[...escInit];
    void w(String s) => out.addAll(_encodeEscPosLine(s));
    void ww(String s) {
      for (final line in wrapText(s, cols)) {
        w(line);
      }
    }
    int i(dynamic v) => v is num ? v.round() : int.tryParse(v?.toString() ?? '') ?? 0;

    out.addAll(alignCenter);
    out.addAll(boldOn);
    ww(storeName.toUpperCase());
    ww(title.toUpperCase());
    out.addAll(boldOff);
    ww(periodLabel);
    out.addAll(alignLeft);
    w(sep);

    if (reportType == 'sales-summary') {
      w(_pair('Bills', '${i(data['bills_count'])}', cols));
      w(_pair('Items Sold', '${data['items_sold_qty'] ?? 0}', cols));
      w(_pair('Avg Ticket', _rs(i(data['avg_ticket_paise'])), cols));
      w(_pair('Subtotal', _rs(i(data['subtotal_paise'])), cols));
      w(_pair('Discounts', '-${_rs(i(data['discount_paise']))}', cols));
      w(_pair('Tax (GST)', _rs(i(data['tax_paise'])), cols));
      w(_pair('Returns', '-${_rs(i(data['returns_paise']))}', cols));
      w(sep);
      out.addAll(boldOn);
      w(_pair('NET SALES', _rs(i(data['net_sales_paise'])), cols));
      out.addAll(boldOff);
    } else if (reportType == 'terminal-consolidated') {
      for (final m in (data['methods'] as List? ?? const [])) {
        final row = Map<String, dynamic>.from(m as Map);
        w(_pair('${row['method']} (${row['count']})', _rs(i(row['amount_paise'])), cols));
      }
      w(sep);
      out.addAll(boldOn);
      w(_pair('GRAND TOTAL', _rs(i(data['grand_total_paise'])), cols));
      out.addAll(boldOff);
    } else if (reportType == 'item-wise') {
      for (final it in (data['items'] as List? ?? const [])) {
        final row = Map<String, dynamic>.from(it as Map);
        w(_pair('${row['name']} x${row['qty']}', _rs(i(row['total_paise'])), cols));
      }
      w(sep);
      out.addAll(boldOn);
      w(_pair('TOTAL', _rs(i(data['total_paise'])), cols));
      out.addAll(boldOff);
    } else if (reportType == 'category-wise') {
      for (final c in (data['categories'] as List? ?? const [])) {
        final row = Map<String, dynamic>.from(c as Map);
        w(_pair('${row['category']} (${row['qty']})', _rs(i(row['total_paise'])), cols));
      }
      w(sep);
      out.addAll(boldOn);
      w(_pair('TOTAL', _rs(i(data['total_paise'])), cols));
      out.addAll(boldOff);
    } else if (reportType == 'sales-channel') {
      for (final c in (data['channels'] as List? ?? const [])) {
        final row = Map<String, dynamic>.from(c as Map);
        w(_pair('${row['channel']} (${row['orders']})', _rs(i(row['total_paise'])), cols));
      }
      w(sep);
      out.addAll(boldOn);
      w(_pair('TOTAL', _rs(i(data['grand_total_paise'])), cols));
      out.addAll(boldOff);
    } else if (reportType == 'tax-summary') {
      for (final s in (data['slabs'] as List? ?? const [])) {
        final row = Map<String, dynamic>.from(s as Map);
        w(_pair('GST ${row['rate_percent']}% ${row['hsn'] ?? ''}', _rs(i(row['total_tax_paise'])), cols));
      }
      w(sep);
      out.addAll(boldOn);
      w(_pair('TOTAL TAX', _rs(i(data['total_tax_paise'])), cols));
      out.addAll(boldOff);
    } else if (reportType == 'shift-report') {
      final s = data['shift'] is Map ? Map<String, dynamic>.from(data['shift'] as Map) : null;
      if (s == null) {
        ww('No shift recorded for this period.');
      } else {
        w(_pair('Report Kind', '${data['report_kind'] ?? 'X'}-REPORT', cols));
        w(_pair('Status', '${s['status'] ?? ''}', cols));
        w(_pair('Opening Cash', _rs(i(s['opening_cash_paise'])), cols));
        w(_pair('Bills', '${s['bills_count'] ?? 0}', cols));
        w(_pair('Total Sales', _rs(i(s['total_sales_paise'])), cols));
        for (final p in (s['payments'] as List? ?? const [])) {
          final pm = Map<String, dynamic>.from(p as Map);
          w(_pair('  ${pm['method']}', _rs(i(pm['amount_paise'])), cols));
        }
      }
    } else {
      w(_pair('Voided Bills (${i(data['voids_count'])})', _rs(i(data['voids_total_paise'])), cols));
      w(_pair('Returns (${i(data['returns_count'])})', _rs(i(data['returns_total_paise'])), cols));
    }

    w(sep);
    out.addAll(alignCenter);
    ww('Printed via SelfX POS');
    out.addAll(feedAndCut);
    return out;
  }

  /// Generates GS1 restricted-circulation EAN-13 barcode (prefix 20 + 5-digit PLU + 5-digit grams + check digit).
  static String buildWeightEan13({required String plu, required double weightKg, String prefix = '20'}) {
    final p2 = prefix.replaceAll(RegExp(r'\D'), '').padRight(2, '0').substring(0, 2);
    final plu5 = plu.replaceAll(RegExp(r'\D'), '').padLeft(5, '0');
    final pluTrim = plu5.length > 5 ? plu5.substring(plu5.length - 5) : plu5;
    final grams = (weightKg * 1000).round().clamp(1, 99999).toString().padLeft(5, '0');
    final body12 = '$p2$pluTrim$grams';
    var sum = 0;
    for (var idx = 0; idx < 12; idx++) {
      final d = int.parse(body12[idx]);
      sum += idx.isEven ? d : d * 3;
    }
    final check = (10 - (sum % 10)) % 10;
    return '$body12$check';
  }

  /// Generates a Thermal Weighing Label with native ESC/POS EAN-13 barcode command.
  static List<int> buildWeightLabelEscPos({
    required String storeName,
    required String itemName,
    required String plu,
    required double weightKg,
    required int ratePerKgPaise,
    required int totalPaise,
    int paperMm = 58,
  }) {
    final cols = columnsForPaperMm(paperMm);
    final sep = '-' * cols;
    final ean13 = buildWeightEan13(plu: plu, weightKg: weightKg);
    final out = <int>[...escInit];
    void w(String s) => out.addAll(_encodeEscPosLine(s));
    void ww(String s, [int? maxW]) {
      for (final line in wrapText(s, maxW ?? cols)) {
        w(line);
      }
    }

    out.addAll(alignCenter);
    out.addAll(boldOn);
    ww(storeName.toUpperCase());
    out.addAll(doubleSizeOn);
    ww(itemName.toUpperCase(), cols ~/ 2);
    out.addAll(normalSize);
    out.addAll(boldOff);
    out.addAll(alignLeft);
    w(sep);
    w(_pair('PLU: $plu', 'WT: ${weightKg.toStringAsFixed(3)} kg', cols));
    w(_pair('RATE/KG: ${_rs(ratePerKgPaise)}', 'PRICE: ${_rs(totalPaise)}', cols));
    w(sep);
    out.addAll(alignCenter);
    out.addAll([0x1D, 0x68, 0x40, 0x1D, 0x77, 0x02, 0x1D, 0x48, 0x02, 0x1D, 0x6B, 0x43, 13]);
    out.addAll(utf8.encode(ean13));
    out.addAll(utf8.encode('\n'));
    ww('Scan at POS counter');
    out.addAll(feedAndCut);
    return out;
  }

  /// Generates thermal X/Z Shift Summary report.
  static List<int> buildShiftSummaryEscPos({
    required String storeName,
    required PosShift shift,
    int paperMm = 80,
    bool isClosed = false,
    int? actualCashPaise,
    int? differencePaise,
  }) {
    final cols = columnsForPaperMm(paperMm);
    final sep = '-' * cols;
    final out = <int>[...escInit];
    void w(String s) => out.addAll(_encodeEscPosLine(s));
    void ww(String s) {
      for (final line in wrapText(s, cols)) {
        w(line);
      }
    }
    final closed = isClosed || shift.status.toLowerCase() == 'closed';

    out.addAll(alignCenter);
    out.addAll(boldOn);
    ww(storeName.toUpperCase());
    ww(closed ? 'Z-REPORT (SHIFT CLOSED)' : 'X-REPORT (SHIFT ${shift.status.toUpperCase()})');
    out.addAll(boldOff);
    ww('Opened by: ${shift.openedByName}');
    out.addAll(alignLeft);
    w(sep);
    out.addAll(boldOn);
    w(_pair('SALES THIS SHIFT', _rs(shift.totalSalesPaise), cols));
    out.addAll(boldOff);
    w(_pair('Paid orders', '${shift.salesCount}', cols));
    w(_pair('Unpaid orders (${shift.unpaidOrdersCount})', _rs(shift.unpaidOrdersPaise), cols));
    w(sep);
    w('BY PAYMENT METHOD');
    for (final m in shift.byPaymentMethod) {
      w(_pair('  ${m.method} (${m.count})', _rs(m.totalPaise), cols));
    }
    w(sep);
    w('BREAKDOWN');
    w(_pair('  Discount', _rs(shift.discountPaise), cols));
    w(_pair('  Tax', _rs(shift.taxPaise), cols));
    w(_pair('  Refunds (${shift.refundsCount})', _rs(shift.refundsPaise), cols));
    w(sep);
    w('CASH DRAWER');
    w(_pair('  Opening balance', _rs(shift.openingCashPaise), cols));
    w(_pair('  + Cash sales', _rs(shift.cashSalesPaise), cols));
    w(_pair('  + Paid in', _rs(shift.cashInPaise), cols));
    w(_pair('  - Paid out', _rs(shift.cashOutPaise), cols));
    out.addAll(boldOn);
    w(_pair('EXPECTED IN DRAWER', _rs(shift.expectedCashPaise), cols));
    if (actualCashPaise != null) {
      w(_pair('ACTUAL COUNTED', _rs(actualCashPaise), cols));
    }
    if (differencePaise != null) {
      w(_pair('VARIANCE', _rs(differencePaise), cols));
    }
    out.addAll(boldOff);
    w(sep);
    out.addAll(feedAndCut);
    return out;
  }

  /// Generates a clean ESC/POS hardware test ticket.
  static List<int> buildTestPrintEscPos({
    required String storeName,
    required PosPrinterConfig config,
  }) {
    final cols = columnsForPaperMm(config.paperMm);
    final sep = '-' * cols;
    final out = <int>[...escInit];
    void w(String s) => out.addAll(_encodeEscPosLine(s));
    void ww(String s) {
      for (final line in wrapText(s, cols)) {
        w(line);
      }
    }

    final activeDriver = resolveDirectDriver(config);
    out.addAll(alignCenter);
    out.addAll(boldOn);
    out.addAll(doubleSizeOn);
    w('SELFX POS');
    out.addAll(normalSize);
    ww('PRINTER HARDWARE TEST');
    out.addAll(boldOff);
    out.addAll(alignLeft);
    w(sep);
    w(_pair('Store', storeName, cols));
    w(_pair('Driver', activeDriver.toUpperCase(), cols));
    w(_pair('Target', config.transportLabel, cols));
    w(_pair('Paper Width', '${config.paperMm}mm ($cols cols)', cols));
    w(_pair('Platform', currentPlatformName.toUpperCase(), cols));
    w(sep);
    out.addAll(alignCenter);
    ww('ESC/POS Thermal Link Verified OK');
    out.addAll(feedAndCut);
    return out;
  }

  static Future<String> _dispatchDirectBytes({
    required String driver,
    required PosPrinterConfig config,
    required List<int> payload,
    Future<void> Function(String driver, PosPrinterConfig config, List<int> bytes)?
        transportOverride,
  }) async {
    if (transportOverride != null) {
      await transportOverride(driver, config, payload);
      return 'Printed via ${driver.toUpperCase()}';
    }

    if (driver == 'usb') {
      if (!supportsNativeUsb) {
        throw Exception('Direct USB printing requires the Android or Windows POS app.');
      }
      final target = config.usbDeviceId.trim().isNotEmpty
          ? config.usbDeviceId.trim()
          : config.usbDeviceName.trim();
      await sendUsbEscPos(target, payload);
      return 'Printed via USB (${config.usbDeviceName.isNotEmpty ? config.usbDeviceName : 'Default USB Printer'})';
    }

    if (driver == 'bluetooth') {
      if (!supportsNativeBluetooth) {
        throw Exception('Direct Bluetooth ESC/POS requires the Android or Windows POS app.');
      }
      final addr = config.bluetoothAddress.trim().isNotEmpty
          ? config.bluetoothAddress.trim()
          : config.bluetoothName.trim();
      if (addr.isEmpty) {
        throw Exception('No Bluetooth printer selected. Open Hardware & Printers and pair/select a device.');
      }
      await sendBluetoothEscPos(addr, payload);
      return 'Printed via Bluetooth (${config.bluetoothName.isNotEmpty ? config.bluetoothName : addr})';
    }

    // driver == 'lan_tcp'
    if (!supportsDirectLanTcp) {
      throw Exception('Direct LAN TCP 9100 printing requires the native POS app.');
    }
    if (config.host.trim().isEmpty) {
      throw Exception('LAN thermal printer IP address is not configured.');
    }
    await sendLanTcpEscPos(config.host.trim(), config.port, payload);
    return 'Printed via LAN ${config.host.trim()}:${config.port}';
  }

  /// Prints raw ESC/POS bytes directly over USB, LAN TCP 9100, or Bluetooth SPP.
  ///
  /// When direct physical printing fails and [enqueueOnFailure] is true
  /// (default `true` for receipts/slips/reports, `false` for `kind == 'test'`),
  /// the exact ESC/POS bytes are persisted into `offline_print_queue` so they
  /// automatically print when the printer reconnects.
  static Future<String> printRawBytes({
    required PosPrinterConfig config,
    required List<int> escPosBytes,
    PosApiClient? api,
    String storeId = '',
    String? saleId,
    int? copiesOverride,
    bool kickDrawer = false,
    String? cutMode,
    String? purpose,
    String kind = 'receipt',
    PosLocalStore? localStore,
    String? referenceId,
    bool? enqueueOnFailure,
    Future<void> Function(String driver, PosPrinterConfig config, List<int> bytes)?
        transportOverride,
  }) async {
    final overrideCut =
        (config.receiptOverrides['cut_mode'] ?? '').toString().trim();
    final effectiveCutMode = (cutMode != null && cutMode.trim().isNotEmpty)
        ? cutMode.trim()
        : (overrideCut.isNotEmpty ? overrideCut : 'partial');
    final adjustedBytes = applyCutMode(escPosBytes, effectiveCutMode);
    final effectiveCopies = (copiesOverride ?? config.copies).clamp(1, 3);
    final prepared = assembleMultiCopyPayload(
      escPosBytes: adjustedBytes,
      copies: effectiveCopies,
      kickDrawer: kickDrawer,
    );
    final payload = prepared.bytes;
    final driver = resolveDirectDriver(config);
    final shouldQueue = enqueueOnFailure ?? (kind != 'test');
    final scopedStoreId = storeId.trim();

    try {
      return await _dispatchDirectBytes(
        driver: driver,
        config: config,
        payload: payload,
        transportOverride: transportOverride,
      );
    } catch (err) {
      if (!shouldQueue) rethrow;
      final store = localStore ?? _sharedLocalStore;
      if (store == null) rethrow;
      final jobId = _uuid.v4();
      final job = OfflinePrintJob(
        id: jobId,
        storeId: scopedStoreId,
        jobType: kind,
        referenceId: referenceId ?? saleId,
        payloadBase64: base64Encode(payload),
        createdAt: DateTime.now().millisecondsSinceEpoch,
        attempts: 1,
        lastError: err.toString(),
      );
      await store.enqueuePrintJob(job);
      final pendingCount = await store.pendingPrintJobCount(
        storeId: scopedStoreId.isNotEmpty ? scopedStoreId : null,
      );
      PosHardwareTelemetry.instance.updatePendingPrintJobsCount(pendingCount);
      throw PrintQueuedOfflineException(
        jobId: jobId,
        cause: err.toString(),
        pendingCount: pendingCount,
      );
    }
  }

  /// Replays all queued ESC/POS jobs stored in `offline_print_queue` in FIFO
  /// order, guarded by a re-entrancy mutex (`_isFlushingPrintQueue`) so
  /// concurrent hot-plug + manual triggers never double-print receipts (`F-25`)
  /// and scoped by [storeId] when provided so jobs never leak across stores (`F-34`).
  static Future<PrintQueueFlushResult> flushOfflinePrintQueue({
    required PosPrinterConfig config,
    PosLocalStore? localStore,
    String? storeId,
    Future<void> Function(String driver, PosPrinterConfig config, List<int> bytes)?
        transportOverride,
  }) async {
    final store = localStore ?? _sharedLocalStore;
    if (store == null) {
      return const PrintQueueFlushResult(
        printedCount: 0,
        failedCount: 0,
        remainingCount: 0,
      );
    }

    final scopedStore = storeId?.trim();
    final filterStore = (scopedStore != null && scopedStore.isNotEmpty) ? scopedStore : null;

    if (_isFlushingPrintQueue) {
      final remainingNow = await store.pendingPrintJobCount(storeId: filterStore);
      return PrintQueueFlushResult(
        printedCount: 0,
        failedCount: 0,
        remainingCount: remainingNow,
      );
    }

    _isFlushingPrintQueue = true;
    try {
      final pending = await store.listPendingPrintJobs(storeId: filterStore);
      if (pending.isEmpty) {
        PosHardwareTelemetry.instance.updatePendingPrintJobsCount(0);
        return const PrintQueueFlushResult(
          printedCount: 0,
          failedCount: 0,
          remainingCount: 0,
        );
      }

      final driver = resolveDirectDriver(config);
      var printed = 0;
      var failed = 0;
      String? lastError;

      for (final job in pending) {
        try {
          await _dispatchDirectBytes(
            driver: driver,
            config: config,
            payload: job.payloadBytes,
            transportOverride: transportOverride,
          );
          await store.markPrintJobDone(job.id);
          printed++;
        } catch (err) {
          final msg = err.toString();
          lastError = msg;
          failed++;
          await store.markPrintJobFailed(job.id, msg);
        }
      }

      final remaining = await store.pendingPrintJobCount(storeId: filterStore);
      PosHardwareTelemetry.instance.updatePendingPrintJobsCount(remaining);
      return PrintQueueFlushResult(
        printedCount: printed,
        failedCount: failed,
        remainingCount: remaining,
        lastError: lastError,
      );
    } finally {
      _isFlushingPrintQueue = false;
    }
  }

  /// Strips binary ESC/POS control sequences into printable ASCII lines for preview.
  static String extractPlainTextFromEscPos(List<int> bytes) {
    final buf = StringBuffer();
    var i = 0;
    while (i < bytes.length) {
      final b = bytes[i];
      if (b == 0x1B && i + 1 < bytes.length) {
        final cmd = bytes[i + 1];
        if (cmd == 0x40) {
          i += 2;
        } else if (cmd == 0x70) {
          i += 5;
        } else {
          i += 3;
        }
        continue;
      }
      if (b == 0x1D && i + 1 < bytes.length) {
        final cmd = bytes[i + 1];
        if (cmd == 0x6B && i + 3 < bytes.length) {
          final len = bytes[i + 3];
          final codeBytes = bytes.sublist(
            (i + 4).clamp(0, bytes.length),
            (i + 4 + len).clamp(0, bytes.length),
          );
          buf.writeln('BARCODE: ${String.fromCharCodes(codeBytes)}');
          i += 4 + len;
        } else if (cmd == 0x56) {
          i += 4;
        } else {
          i += 3;
        }
        continue;
      }
      if (b == 0x0A || b == 0x0D || (b >= 0x20 && b <= 0x7E)) {
        buf.writeCharCode(b);
      }
      i++;
    }
    return buf.toString().trim();
  }

  /// Kicks the RJ11 cash drawer directly over USB, LAN TCP 9100, or Bluetooth SPP.
  static Future<String> kickCashDrawer({
    required PosPrinterConfig config,
    PosApiClient? api,
    String storeId = '',
  }) async {
    final driver = resolveDirectDriver(config);
    if (driver == 'usb') {
      if (!supportsNativeUsb) {
        throw Exception('Direct USB cash drawer kick requires Android or Windows POS app.');
      }
      final target = config.usbDeviceId.trim().isNotEmpty
          ? config.usbDeviceId.trim()
          : config.usbDeviceName.trim();
      await sendUsbEscPos(target, cashDrawerKick);
      return 'Cash drawer kicked via USB RJ11';
    }
    if (driver == 'bluetooth') {
      if (!supportsNativeBluetooth) {
        throw Exception('Direct Bluetooth cash drawer kick requires Android or Windows POS app.');
      }
      final addr = config.bluetoothAddress.trim().isNotEmpty
          ? config.bluetoothAddress.trim()
          : config.bluetoothName.trim();
      if (addr.isEmpty) {
        throw Exception('No Bluetooth printer selected. Open Hardware & Printers and pair/select a device.');
      }
      await sendBluetoothEscPos(addr, cashDrawerKick);
      return 'Cash drawer kicked via Bluetooth printer';
    }
    if (!supportsDirectLanTcp) {
      throw Exception('Direct LAN cash drawer kick requires the native POS app.');
    }
    await sendLanTcpEscPos(config.host.trim(), config.port, cashDrawerKick);
    return 'Cash drawer kicked via LAN ${config.host.trim()}:${config.port}';
  }

  static final Set<String> _autoPrintedOnlineOrderKeys = <String>{};
  static final Set<String> _inFlightOnlineOrderKeys = <String>{};
  static const int _maxTrackedOnlineOrderKeys = 500;

  /// Optional test-only transport override for [autoPrintOnlineOrder] so unit
  /// and widget tests can verify online-order auto-printing without invoking
  /// platform printer drivers.
  @visibleForTesting
  static Future<void> Function(
    String driver,
    PosPrinterConfig config,
    List<int> bytes,
  )? onlineOrderAutoPrintTransportOverride;

  /// Clears tracked auto-printed online order IDs and test transport overrides.
  @visibleForTesting
  static void resetAutoPrintedOnlineOrdersForTesting() {
    _autoPrintedOnlineOrderKeys.clear();
    _inFlightOnlineOrderKeys.clear();
    onlineOrderAutoPrintTransportOverride = null;
  }

  static void _recordAutoPrintedOnlineOrderKey(String key) {
    _autoPrintedOnlineOrderKeys.add(key);
    while (_autoPrintedOnlineOrderKeys.length > _maxTrackedOnlineOrderKeys) {
      _autoPrintedOnlineOrderKeys.remove(_autoPrintedOnlineOrderKeys.first);
    }
  }

  /// Auto-prints Packing Slip + Online Order Invoice for a newly arrived online
  /// order when `config.printingEnabled && config.autoPrintOnlineOrders` are ON.
  ///
  /// Deduplicates globally per `(storeId, order.id)` across Store Display polling,
  /// POS Counter sync-pulse polling, and FCM push callbacks so an incoming order
  /// is never double-printed. Swallows printer transport errors cleanly so
  /// background order detection never throws uncaught exceptions.
  ///
  /// Returns `true` if the order was printed (or queued for offline reprint),
  /// `false` if skipped (toggle off, counter bill, already printed, or failed).
  static Future<bool> autoPrintOnlineOrder({
    required PosPrinterConfig config,
    required String storeName,
    required PosUnifiedOrder order,
    PosApiClient? api,
    String storeId = '',
    Map<String, dynamic>? printerSettings,
    PosLocalStore? localStore,
    Future<void> Function(String driver, PosPrinterConfig config, List<int> bytes)?
        transportOverride,
  }) async {
    if (!config.printingEnabled || !config.autoPrintOnlineOrders) {
      return false;
    }
    if (order.isCounter) return false;
    final cleanOrderId = order.id.trim();
    if (cleanOrderId.isEmpty) return false;

    final scopedStore = storeId.trim().isNotEmpty
        ? storeId.trim()
        : (order.storeId?.trim() ?? '');
    final dedupKey = scopedStore.isNotEmpty
        ? '$scopedStore:$cleanOrderId'
        : cleanOrderId;

    if (_autoPrintedOnlineOrderKeys.contains(dedupKey) ||
        _inFlightOnlineOrderKeys.contains(dedupKey)) {
      return false;
    }

    _inFlightOnlineOrderKeys.add(dedupKey);
    try {
      final mergedSettings = <String, dynamic>{
        ...config.receiptOverrides,
        ...?printerSettings,
      };
      final overrideCut =
          (mergedSettings['cut_mode'] ?? '').toString().trim();
      final effectiveCutMode =
          overrideCut.isNotEmpty ? overrideCut : 'partial';

      final slipBytes = applyCutMode(
        buildPackingSlipEscPos(
          storeName: storeName,
          order: order,
          paperMm: config.paperMm,
        ),
        effectiveCutMode,
      );
      final invoiceBytes = applyCutMode(
        buildOrderReceiptEscPos(
          storeName: storeName,
          order: order,
          printerSettings: mergedSettings,
          printQueueToken: config.printQueueToken,
          paperMm: config.paperMm,
        ),
        effectiveCutMode,
      );
      final combinedBytes = <int>[...slipBytes, ...invoiceBytes];

      final effectiveOverride =
          transportOverride ?? onlineOrderAutoPrintTransportOverride;
      final hasKnownPrinter = effectiveOverride != null ||
          config.isConfigured ||
          PosHardwareTelemetry.instance.usbPrinters.isNotEmpty;

      await printRawBytes(
        config: config,
        escPosBytes: combinedBytes,
        api: api,
        storeId: scopedStore,
        saleId: order.saleId,
        copiesOverride: 1,
        cutMode: effectiveCutMode,
        purpose: 'store_copy',
        kind: 'online_order',
        localStore: localStore,
        referenceId: order.number.isNotEmpty ? order.number : cleanOrderId,
        enqueueOnFailure: hasKnownPrinter,
        transportOverride: effectiveOverride,
      );
      _recordAutoPrintedOnlineOrderKey(dedupKey);
      return true;
    } on PrintQueuedOfflineException {
      _recordAutoPrintedOnlineOrderKey(dedupKey);
      return true;
    } catch (_) {
      // Mark attempted so periodic polling does not endlessly retry when no
      // physical printer is attached yet; staff can still reprint manually.
      _recordAutoPrintedOnlineOrderKey(dedupKey);
      return false;
    } finally {
      _inFlightOnlineOrderKeys.remove(dedupKey);
    }
  }

  /// Legacy no-op retained until Track P4-C removes Print Agent references from UI modals.
  static Future<Map<String, dynamic>?> fetchPrintAgentInfo() async => null;

  /// Legacy no-op retained until Track P4-C removes Print Agent references from UI modals.
  static Future<bool> checkPrintAgentHealth() async => false;
}
