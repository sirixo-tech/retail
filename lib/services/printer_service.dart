import 'dart:async';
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

/// Unified Server-Compiled ESC/POS Thermal Printer & Cash Drawer Driver:
///  1. Direct Native USB Thermal Printer (Windows Win32 `winspool.lib` + Android USB OTG + macOS/Linux CUPS)
///  2. Direct LAN / Wi-Fi Thermal Printer (`TCP 9100`)
///  3. Direct Native Bluetooth ESC/POS Printer (Android RFCOMM SPP + Windows BT SPP Virtual COM)
///  4. Store Print Agent (`cloud_agent`) — server-queued jobs executed by the counter's paired Print Agent
///
/// Online sales, orders, reprints, reports, shifts, returns, voids, estimates,
/// kiosk handovers, labels, and test prints ALWAYS execute server-compiled
/// `ServerPrintJob` ESC/POS bytes from Laravel `ReceiptDispatch` via
/// [executeServerPrintJobs] so templates, logos, GST, copies, and cut modes match
/// Store Console `/printer-setup` 1:1.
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

  /// Supported printer transport drivers (3 direct physical + Store Print Agent cloud queue).
  static const List<String> directDrivers = [
    'usb',
    'lan_tcp',
    'bluetooth',
    'cloud_agent',
  ];

  /// Canonical `agent_id` sent on backend print compilation requests so `direct_local`
  /// claims are distinguishable from paired desktop Print Agents.
  static String get defaultAgentId => 'pos-app-$currentPlatformName';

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
      if (rune == 0x0A ||
          rune == 0x0D ||
          rune == 0x09 ||
          (rune >= 0x20 && rune <= 0x7E)) {
        buf.writeCharCode(rune);
      } else {
        buf.write('?');
      }
    }
    return buf.toString();
  }

  static List<int> _encodeEscPosLine(String s) =>
      ascii.encode('${sanitizeEscPosText(s)}\n');

  /// Returns `true` when [bytes] contain a raster bitmap print command:
  /// `GS v 0` (`0x1D 0x76 0x30`) or `ESC *` (`0x1B 0x2A`).
  static bool containsRasterEscPos(List<int> bytes) {
    for (var i = 0; i < bytes.length - 1; i++) {
      final b = bytes[i];
      if (b == 0x1D &&
          i + 2 < bytes.length &&
          bytes[i + 1] == 0x76 &&
          bytes[i + 2] == 0x30) {
        return true;
      }
      if (b == 0x1B && bytes[i + 1] == 0x2A) {
        return true;
      }
    }
    return false;
  }

  static bool _containsCashDrawerPulse(List<int> bytes) {
    for (var i = 0; i < bytes.length - 1; i++) {
      if (bytes[i] == 0x1B && bytes[i + 1] == 0x70) {
        return true;
      }
    }
    return false;
  }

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

  /// Resolves any saved [PosPrinterConfig.driver] to one of the 4 supported
  /// drivers (`usb`, `lan_tcp`, `bluetooth`, `cloud_agent`). Legacy modes
  /// (`print_agent`, `cloud_queue`, `browser_print`) map cleanly to the best
  /// configured physical transport without breaking older saved configs.
  static String resolveDirectDriver(PosPrinterConfig config) {
    final raw = config.driver.trim().toLowerCase();
    if (raw == 'usb' ||
        raw == 'lan_tcp' ||
        raw == 'bluetooth' ||
        raw == 'cloud_agent') {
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

  /// Word-boundary line wrapper for thermal slips so long strings never break mid-word.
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

  /// Generates GS1 restricted-circulation EAN-13 barcode string
  /// (prefix 20 + 5-digit PLU + 5-digit grams + check digit).
  static String buildWeightEan13({
    required String plu,
    required double weightKg,
    String prefix = '20',
  }) {
    final p2 = prefix.replaceAll(RegExp(r'\D'), '').padRight(2, '0').substring(0, 2);
    final plu5 = plu.replaceAll(RegExp(r'\D'), '').padLeft(5, '0');
    final pluTrim = plu5.length > 5 ? plu5.substring(plu5.length - 5) : plu5;
    final grams =
        (weightKg * 1000).round().clamp(1, 99999).toString().padLeft(5, '0');
    final body12 = '$p2$pluTrim$grams';
    var sum = 0;
    for (var idx = 0; idx < 12; idx++) {
      final d = int.parse(body12[idx]);
      sum += idx.isEven ? d : d * 3;
    }
    final check = (10 - (sum % 10)) % 10;
    return '$body12$check';
  }

  /// Minimal OFFLINE-ONLY provisional slip builder used STRICTLY when a POS sale
  /// is saved to the local SQLite outbox with zero internet connectivity.
  ///
  /// Online sales, orders, reprints, reports, shifts, returns, voids, estimates,
  /// kiosk handovers, labels, and test prints MUST ALWAYS use server-compiled
  /// `ServerPrintJob` payloads via [executeServerPrintJobs].
  static List<int> buildOfflineProvisionalSlipEscPos({
    required String storeName,
    required String provisionalNumber,
    required String dateTimeLabel,
    required String cashierName,
    String? customerName,
    required List<PosCartLine> lines,
    required CartTotals totals,
    required String paymentSummary,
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
    ww(storeName.toUpperCase());
    w(eq);
    ww('*** OFFLINE PROVISIONAL SLIP ***');
    out.addAll(boldOff);
    ww('Official invoice syncs when online');
    w(eq);

    out.addAll(alignLeft);
    w(_pair('Ref: $provisionalNumber', dateTimeLabel, cols));
    ww('Cashier: $cashierName');
    if (customerName != null && customerName.trim().isNotEmpty) {
      ww('Customer: ${customerName.trim()}');
    }
    w(sep);
    for (final line in lines) {
      final qtyStr = PosFormat.qty(line.qty);
      ww(line.item.name);
      w(_pair('  $qtyStr x ${_rs(line.unitPricePaise)}', _rs(line.lineTotalPaise), cols));
    }
    w(sep);
    if (totals.totalDiscountPaise > 0) {
      w(_pair('Discount', '-${_rs(totals.totalDiscountPaise)}', cols));
    }
    out.addAll(boldOn);
    w(_pair('TOTAL', _rs(totals.grandTotalPaise), cols));
    out.addAll(boldOff);
    ww('Paid via: $paymentSummary');
    w(sep);
    out.addAll(alignCenter);
    ww('PROVISIONAL - NOT A TAX INVOICE');
    out.addAll(feedAndCut);
    if (kickDrawer) out.addAll(cashDrawerKick);
    return out;
  }

  static List<int> _prepareServerJobBytes(
    ServerPrintJob job, {
    required bool isLast,
    required bool anyJobHasDrawer,
    required bool kickDrawerOverride,
    required bool drawerAlreadyKicked,
  }) {
    final raw = job.escPosBytes;
    if (raw == null || raw.isEmpty) return const [];
    final payload = List<int>.from(raw);
    final wantsDrawer =
        job.drawer || (kickDrawerOverride && !anyJobHasDrawer && isLast);
    if (wantsDrawer &&
        !drawerAlreadyKicked &&
        !_containsCashDrawerPulse(payload)) {
      payload.addAll(cashDrawerKick);
    }
    return payload;
  }

  /// Executes server-compiled [ServerPrintJob] payloads returned by Laravel
  /// `ReceiptDispatch`:
  ///  - When [resolveDirectDriver] is `'cloud_agent'`, jobs are already queued
  ///    on the backend for the store's paired Print Agent and returns immediately.
  ///  - When direct local (`'usb'`, `'lan_tcp'`, `'bluetooth'`), sorts [jobs] by
  ///    `sequence` ascending, decodes each job's `escPosBytes`, appends
  ///    [cashDrawerKick] only if `job.drawer || kickDrawerOverride` and not
  ///    already present, dispatches sequentially, pauses 250ms after any
  ///    raster-bearing job (`containsRasterEscPos`), fires non-blocking
  ///    `POST /print-jobs/{id}/ack`, and persists to SQLite `offline_print_queue`
  ///    on physical transport failure.
  static Future<String> executeServerPrintJobs({
    required PosPrinterConfig config,
    required List<ServerPrintJob> jobs,
    PosApiClient? api,
    String storeId = '',
    PosLocalStore? localStore,
    bool kickDrawerOverride = false,
    bool enqueueOnFailure = true,
    Duration rasterSettleDelay = const Duration(milliseconds: 250),
    Future<void> Function(String driver, PosPrinterConfig config, List<int> bytes)?
        transportOverride,
    Future<void> Function(Duration delay)? delayOverride,
  }) async {
    final driver = resolveDirectDriver(config);
    if (driver == 'cloud_agent') {
      if (jobs.isEmpty) {
        return 'Queued on Store Print Agent';
      }
      return 'Sent ${jobs.length} slip(s) to Store Print Agent';
    }

    final sorted = List<ServerPrintJob>.from(jobs)
      ..sort((a, b) => a.sequence.compareTo(b.sequence));
    final printable = sorted.where((j) => j.hasCommandData).toList();
    if (printable.isEmpty) {
      return 'No print slips returned by server.';
    }

    final scopedStoreId = storeId.trim();
    final anyJobHasDrawer = printable.any((j) => j.drawer);
    var drawerKicked = false;
    var printedCount = 0;
    String lastMessage = 'Printed via ${driver.toUpperCase()}';

    for (var i = 0; i < printable.length; i++) {
      final job = printable[i];
      final payload = _prepareServerJobBytes(
        job,
        isLast: i == printable.length - 1,
        anyJobHasDrawer: anyJobHasDrawer,
        kickDrawerOverride: kickDrawerOverride,
        drawerAlreadyKicked: drawerKicked,
      );
      if (payload.isEmpty) continue;
      if (_containsCashDrawerPulse(payload)) {
        drawerKicked = true;
      }

      try {
        lastMessage = await _dispatchDirectBytes(
          driver: driver,
          config: config,
          payload: payload,
          transportOverride: transportOverride,
        );
        printedCount++;

        if (containsRasterEscPos(payload)) {
          if (delayOverride != null) {
            await delayOverride(rasterSettleDelay);
          } else if (transportOverride == null) {
            await Future<void>.delayed(rasterSettleDelay);
          }
        }

        if (api != null && job.id.isNotEmpty) {
          unawaited(
            api.ackPrintJob(job.id, status: 'printed').catchError((_) {}),
          );
        }
      } catch (err) {
        final store = localStore ?? _sharedLocalStore;
        if (enqueueOnFailure && store != null) {
          String firstQueuedId = '';
          var queuedDrawer = drawerKicked;
          for (var rem = i; rem < printable.length; rem++) {
            final remJob = printable[rem];
            final remPayload = rem == i
                ? payload
                : _prepareServerJobBytes(
                    remJob,
                    isLast: rem == printable.length - 1,
                    anyJobHasDrawer: anyJobHasDrawer,
                    kickDrawerOverride: kickDrawerOverride,
                    drawerAlreadyKicked: queuedDrawer,
                  );
            if (remPayload.isEmpty) continue;
            if (_containsCashDrawerPulse(remPayload)) {
              queuedDrawer = true;
            }
            final qId = _uuid.v4();
            if (firstQueuedId.isEmpty) firstQueuedId = qId;
            await store.enqueuePrintJob(
              OfflinePrintJob(
                id: qId,
                storeId: scopedStoreId,
                jobType: remJob.kind.isNotEmpty ? remJob.kind : 'receipt',
                referenceId: remJob.id.isNotEmpty ? remJob.id : remJob.purpose,
                payloadBase64: base64Encode(remPayload),
                createdAt: DateTime.now().millisecondsSinceEpoch + rem,
                attempts: 1,
                lastError: err.toString(),
              ),
            );
          }
          final pendingCount = await store.pendingPrintJobCount(
            storeId: scopedStoreId.isNotEmpty ? scopedStoreId : null,
          );
          PosHardwareTelemetry.instance.updatePendingPrintJobsCount(pendingCount);
          throw PrintQueuedOfflineException(
            jobId: firstQueuedId,
            cause: err.toString(),
            pendingCount: pendingCount,
          );
        }

        if (api != null && job.id.isNotEmpty) {
          unawaited(
            api
                .ackPrintJob(
                  job.id,
                  status: 'failed',
                  failureReason: err.toString(),
                )
                .catchError((_) {}),
          );
        }
        rethrow;
      }
    }

    if (printedCount > 1) {
      return '$lastMessage ($printedCount slips)';
    }
    return lastMessage;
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

  /// Prints raw ESC/POS bytes directly over USB, LAN TCP 9100, Bluetooth SPP,
  /// or queues them to Store Print Agent when `driver == 'cloud_agent'`.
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

    if (driver == 'cloud_agent' && transportOverride == null) {
      if (api == null || scopedStoreId.isEmpty) {
        throw Exception(
          'Store Print Agent requires an active online store connection.',
        );
      }
      await api.queueCloudPrintJob(
        storeId: scopedStoreId,
        saleId: saleId,
        printerId: config.cloudPrinterId,
        rawBase64: base64Encode(payload),
        purpose: purpose ?? kind,
        kind: kind,
        cutMode: effectiveCutMode,
        kickDrawer: prepared.hasDrawerKick,
      );
      return 'Sent to Store Print Agent';
    }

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
    final filterStore =
        (scopedStore != null && scopedStore.isNotEmpty) ? scopedStore : null;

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
      if (driver == 'cloud_agent' && transportOverride == null) {
        return PrintQueueFlushResult(
          printedCount: 0,
          failedCount: 0,
          remainingCount: pending.length,
          lastError:
              'Switch to USB, LAN, or Bluetooth to flush locally queued offline receipts.',
        );
      }

      var printed = 0;
      var failed = 0;
      String? lastError;

      for (final job in pending) {
        try {
          final bytes = job.payloadBytes;
          await _dispatchDirectBytes(
            driver: driver,
            config: config,
            payload: bytes,
            transportOverride: transportOverride,
          );
          if (containsRasterEscPos(bytes) && transportOverride == null) {
            await Future<void>.delayed(const Duration(milliseconds: 250));
          }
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

  /// Kicks the RJ11 cash drawer directly over USB, LAN TCP 9100, Bluetooth SPP,
  /// or via Store Print Agent (`POST /stores/{store}/cash-drawer/kick`).
  static Future<String> kickCashDrawer({
    required PosPrinterConfig config,
    PosApiClient? api,
    String storeId = '',
  }) async {
    final driver = resolveDirectDriver(config);
    if (driver == 'cloud_agent') {
      if (api != null && storeId.trim().isNotEmpty) {
        await api.kickCashDrawerCloud(
          storeId: storeId.trim(),
          printerId: config.cloudPrinterId,
        );
        return 'Cash drawer kick queued via Store Print Agent';
      }
      throw Exception(
        'Store Print Agent cash drawer kick requires an online store connection.',
      );
    }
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

  /// Auto-prints server-compiled online order slips (`copy_type: 'all'`) via
  /// `POST /api/v1/print-jobs` -> [executeServerPrintJobs] when
  /// `config.printingEnabled && config.autoPrintOnlineOrders` are ON.
  ///
  /// Deduplicates globally per `(storeId, order.id)` across Store Display polling,
  /// POS Counter sync-pulse polling, and FCM push callbacks so an incoming order
  /// is never double-printed. Swallows transport/API errors cleanly so
  /// background order detection never throws uncaught exceptions.
  ///
  /// Returns `true` if the order was printed (or queued for offline/cloud reprint),
  /// `false` if skipped (toggle off, counter bill, missing API, already printed, or failed).
  static Future<bool> autoPrintOnlineOrder({
    required PosPrinterConfig config,
    required String storeName,
    required PosUnifiedOrder order,
    PosApiClient? api,
    String storeId = '',
    String? departmentId,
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
    if (api == null || scopedStore.isEmpty) {
      return false;
    }

    final dedupKey = '$scopedStore:$cleanOrderId';
    if (_autoPrintedOnlineOrderKeys.contains(dedupKey) ||
        _inFlightOnlineOrderKeys.contains(dedupKey)) {
      return false;
    }

    _inFlightOnlineOrderKeys.add(dedupKey);
    try {
      final jobs = await api.compilePrintJobs(
        storeId: scopedStore,
        orderId: cleanOrderId,
        copyType: 'all',
        purpose: 'store_copy',
        departmentId: departmentId,
        clientPrintMode: config.clientPrintMode,
        agentId: defaultAgentId,
        paperWidthMm: config.paperMm,
      );
      if (jobs.isEmpty && !config.isCloudAgentDriver) {
        _recordAutoPrintedOnlineOrderKey(dedupKey);
        return false;
      }

      final effectiveOverride =
          transportOverride ?? onlineOrderAutoPrintTransportOverride;
      final hasKnownPrinter = effectiveOverride != null ||
          config.isConfigured ||
          PosHardwareTelemetry.instance.usbPrinters.isNotEmpty;

      await executeServerPrintJobs(
        config: config,
        jobs: jobs,
        api: api,
        storeId: scopedStore,
        localStore: localStore,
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
}
