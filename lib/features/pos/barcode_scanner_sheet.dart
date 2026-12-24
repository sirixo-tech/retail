import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import '../../core/models.dart';
import '../../core/pos_breakpoints.dart';
import '../../core/theme.dart';

/// Prevents duplicate camera scans of the same barcode within [window] (default 1.2s)
/// while still allowing immediate scanning of a DIFFERENT barcode right away.
class BarcodeScanDebouncer {
  final Duration window;
  final DateTime Function() _clock;

  String? _lastCode;
  DateTime? _lastAcceptedAt;

  BarcodeScanDebouncer({
    this.window = const Duration(milliseconds: 1200),
    DateTime Function()? clock,
  }) : _clock = clock ?? DateTime.now;

  /// Returns `true` if [rawCode] should be processed now, or `false` if empty or
  /// debounced as a duplicate within [window].
  bool shouldAccept(String rawCode) {
    final normalized = rawCode.trim().toLowerCase();
    if (normalized.isEmpty) return false;

    final now = _clock();
    if (_lastCode == normalized &&
        _lastAcceptedAt != null &&
        now.difference(_lastAcceptedAt!) < window) {
      return false;
    }

    _lastCode = normalized;
    _lastAcceptedAt = now;
    return true;
  }

  void reset() {
    _lastCode = null;
    _lastAcceptedAt = null;
  }
}

enum PosBarcodeMatchKind { kioskQr, weightedEan13, catalogItem, notFound }

/// Immutable resolution outcome of a scanned barcode, QR code, or typed SKU.
class PosBarcodeLookupResult {
  final PosBarcodeMatchKind kind;
  final String normalizedCode;
  final PosItem? item;
  final double? weightKg;
  final int? embeddedPricePaise;

  const PosBarcodeLookupResult({
    required this.kind,
    required this.normalizedCode,
    this.item,
    this.weightKg,
    this.embeddedPricePaise,
  });

  bool get isFound => kind != PosBarcodeMatchKind.notFound;
  bool get isPriceEmbedded => embeddedPricePaise != null;
}

/// Pure, single-source-of-truth barcode & QR lookup shared across:
///  - Android/iOS camera scanner (`PosBarcodeScannerSheet`)
///  - External USB/Bluetooth HID keyboard-wedge scanner
///  - Search field Enter/submit
class PosBarcodeLookup {
  PosBarcodeLookup._();

  static const Set<String> _gs1PricePrefixes = {'21', '22'};
  static const Set<String> _gs1StandardScalePrefixes = {'02', '20', '21', '22'};

  static PosBarcodeLookupResult resolve({
    required String rawCode,
    required List<PosItem> catalog,
    bool scaleEnabled = true,
    String scalePrefix = '02,20,21,22',
  }) {
    final code = rawCode.trim();
    if (code.isEmpty) {
      return const PosBarcodeLookupResult(
        kind: PosBarcodeMatchKind.notFound,
        normalizedCode: '',
      );
    }

    // 1. Stage 2 Kiosk Pickup QR auto-detection (`KSK-...`)
    if (code.toUpperCase().startsWith('KSK-')) {
      return PosBarcodeLookupResult(
        kind: PosBarcodeMatchKind.kioskQr,
        normalizedCode: code.toUpperCase(),
      );
    }

    final lower = code.toLowerCase();

    // 1b. Exact barcode match takes precedence (prevents false scale parsing)
    final exactBarcode = catalog
        .where((i) => i.barcode?.trim().toLowerCase() == lower)
        .firstOrNull;
    if (exactBarcode != null) {
      return PosBarcodeLookupResult(
        kind: PosBarcodeMatchKind.catalogItem,
        normalizedCode: code,
        item: exactBarcode,
      );
    }

    // 2. GS1 Weighing Scale EAN-13 parser:
    //    - Weight-embedded (`20` / `02` + any custom non-price prefix): [PP][5-digit PLU][5-digit grams][C]
    //    - Price-embedded (`21` / `22`): [PP][5-digit PLU][5-digit price in paise][C]
    if (scaleEnabled && RegExp(r'^\d{13}$').hasMatch(code)) {
      final prefixes = scalePrefix
          .split(',')
          .map((e) => e.trim())
          .where((e) => e.isNotEmpty)
          .toSet()
        ..addAll(_gs1StandardScalePrefixes);
      final prefix = code.substring(0, 2);
      if (prefixes.contains(prefix)) {
        final plu = code.substring(2, 7);
        final pluTrimmed = plu.replaceFirst(RegExp(r'^0+'), '');
        final effectivePluTrimmed = pluTrimmed.isEmpty ? '0' : pluTrimmed;
        final rawValue = int.tryParse(code.substring(7, 12)) ?? 0;
        if (rawValue > 0) {
          final match = catalog.where((i) {
            final itemPlu = (i.plu ?? '').trim();
            final itemPluTrimmed = itemPlu.replaceFirst(RegExp(r'^0+'), '');
            final skuSuffix = pluTrimmed.isEmpty ? plu : pluTrimmed;
            return (itemPlu.isNotEmpty &&
                    (itemPlu == plu ||
                        itemPlu == effectivePluTrimmed ||
                        (itemPluTrimmed.isNotEmpty &&
                            itemPluTrimmed == effectivePluTrimmed))) ||
                i.sku == plu ||
                i.barcode == plu ||
                i.sku.endsWith(skuSuffix);
          }).firstOrNull;
          if (match != null) {
            if (_gs1PricePrefixes.contains(prefix)) {
              final rawQty = match.sellingPricePaise > 0
                  ? rawValue / match.sellingPricePaise
                  : 1.0;
              final roundedQty = double.parse(rawQty.toStringAsFixed(3));
              final qty = roundedQty > 0 ? roundedQty : 0.001;
              return PosBarcodeLookupResult(
                kind: PosBarcodeMatchKind.weightedEan13,
                normalizedCode: code,
                item: match,
                weightKg: qty,
                embeddedPricePaise: rawValue,
              );
            }
            final kg = double.parse((rawValue / 1000.0).toStringAsFixed(3));
            if (kg > 0) {
              return PosBarcodeLookupResult(
                kind: PosBarcodeMatchKind.weightedEan13,
                normalizedCode: code,
                item: match,
                weightKg: kg,
              );
            }
          }
        }
      }
    }

    // 3. Exact match by SKU, PLU, or exact name (case-insensitive)
    final exact = catalog
        .where(
          (i) =>
              i.sku.trim().toLowerCase() == lower ||
              (i.plu?.trim().toLowerCase() == lower) ||
              i.name.trim().toLowerCase() == lower,
        )
        .firstOrNull;
    if (exact != null) {
      return PosBarcodeLookupResult(
        kind: PosBarcodeMatchKind.catalogItem,
        normalizedCode: code,
        item: exact,
      );
    }

    return PosBarcodeLookupResult(
      kind: PosBarcodeMatchKind.notFound,
      normalizedCode: code,
    );
  }
}

/// Result returned from the caller after handling a camera/manual scan so
/// [PosBarcodeScannerSheet] can display instant inline feedback or pop cleanly.
class PosBarcodeScanFeedback {
  final bool matched;
  final String message;

  /// When `true` (e.g., weighted item needing keypad or Kiosk QR modal),
  /// closes the camera scanner immediately so the follow-up modal can appear cleanly.
  final bool closeSheet;

  const PosBarcodeScanFeedback({
    required this.matched,
    required this.message,
    this.closeSheet = false,
  });
}

/// Industry-standard hybrid POS Camera Barcode / QR Scanner Sheet (`F-37`):
///  - Live viewfinder with reticle overlay, torch toggle, and front/back camera switch
///  - 1.2s duplicate debounce via [BarcodeScanDebouncer]
///  - Haptic + audio beep feedback on scan
///  - Graceful permission-denied & unsupported-host states
///  - Built-in manual barcode / SKU fallback input (keyboard-safe)
class PosBarcodeScannerSheet extends StatefulWidget {
  final Future<PosBarcodeScanFeedback> Function(String code) onCodeScanned;
  final Duration debounceWindow;

  /// Optional test preview builder (avoids invoking native camera channels in widget tests).
  @visibleForTesting
  final Widget? cameraPreviewOverride;

  const PosBarcodeScannerSheet({
    super.key,
    required this.onCodeScanned,
    this.debounceWindow = const Duration(milliseconds: 1200),
    this.cameraPreviewOverride,
  });

  static Future<void> show({
    required BuildContext context,
    required Future<PosBarcodeScanFeedback> Function(String code) onCodeScanned,
    Widget? cameraPreviewOverride,
  }) {
    return showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      backgroundColor: Colors.transparent,
      builder: (ctx) => PosBarcodeScannerSheet(
        onCodeScanned: onCodeScanned,
        cameraPreviewOverride: cameraPreviewOverride,
      ),
    );
  }

  @override
  State<PosBarcodeScannerSheet> createState() => _PosBarcodeScannerSheetState();
}

class _PosBarcodeScannerSheetState extends State<PosBarcodeScannerSheet> {
  MobileScannerController? _scannerCtrl;
  late final BarcodeScanDebouncer _debouncer;
  final TextEditingController _manualCtrl = TextEditingController();

  bool _processing = false;
  PosBarcodeScanFeedback? _lastFeedback;
  int _scanCount = 0;

  bool get _canUseLiveCamera =>
      widget.cameraPreviewOverride == null &&
      PosBreakpoints.supportsCameraScanner;

  @override
  void initState() {
    super.initState();
    _debouncer = BarcodeScanDebouncer(window: widget.debounceWindow);
    if (_canUseLiveCamera) {
      _scannerCtrl = MobileScannerController(
        detectionSpeed: DetectionSpeed.normal,
        detectionTimeoutMs: 250,
        facing: CameraFacing.back,
      );
    }
  }

  @override
  void dispose() {
    _manualCtrl.dispose();
    final ctrl = _scannerCtrl;
    _scannerCtrl = null;
    if (ctrl != null) {
      unawaited(ctrl.dispose());
    }
    super.dispose();
  }

  Future<void> _handleDetectedCode(String raw, {bool bypassDebounce = false}) async {
    final code = raw.trim();
    if (code.isEmpty || _processing) return;
    if (!bypassDebounce && !_debouncer.shouldAccept(code)) return;

    _processing = true;
    try {
      unawaited(HapticFeedback.mediumImpact());
      final feedback = await widget.onCodeScanned(code);
      if (!mounted) return;
      setState(() {
        _lastFeedback = feedback;
        if (feedback.matched) _scanCount++;
      });
      if (feedback.closeSheet && mounted) {
        Navigator.of(context).pop();
      }
    } finally {
      _processing = false;
    }
  }

  void _onCameraDetect(BarcodeCapture capture) {
    for (final barcode in capture.barcodes) {
      final value = barcode.rawValue?.trim();
      if (value != null && value.isNotEmpty) {
        unawaited(_handleDetectedCode(value));
        return;
      }
    }
  }

  void _submitManual() {
    final code = _manualCtrl.text.trim();
    if (code.isEmpty) return;
    _manualCtrl.clear();
    unawaited(_handleDetectedCode(code, bypassDebounce: true));
  }

  @override
  Widget build(BuildContext context) {
    final viewInsets = MediaQuery.viewInsetsOf(context);
    final screenHeight = MediaQuery.sizeOf(context).height;
    final sheetHeight = (screenHeight * 0.86).clamp(420.0, 760.0);

    return AnimatedPadding(
      duration: const Duration(milliseconds: 120),
      curve: Curves.easeOut,
      padding: EdgeInsets.only(bottom: viewInsets.bottom),
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: sheetHeight,
          maxWidth: 560,
        ),
        child: ClipRRect(
          borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
          child: Material(
            color: const Color(0xFF0B1120),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                // Top Header Bar
                Container(
                  decoration: const BoxDecoration(
                    gradient: PosTheme.drawerHeaderGradient,
                  ),
                  padding: const EdgeInsets.fromLTRB(16, 10, 8, 12),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Container(
                        width: 38,
                        height: 4,
                        margin: const EdgeInsets.only(bottom: 10),
                        decoration: BoxDecoration(
                          color: Colors.white.withValues(alpha: 0.42),
                          borderRadius: BorderRadius.circular(999),
                        ),
                      ),
                      Row(
                        children: [
                          Container(
                            width: 36,
                            height: 36,
                            decoration: BoxDecoration(
                              color: Colors.white.withValues(alpha: 0.16),
                              borderRadius: BorderRadius.circular(11),
                            ),
                            child: const Icon(
                              Icons.qr_code_scanner_rounded,
                              color: Colors.white,
                              size: 20,
                            ),
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                const Text(
                                  'SCAN BARCODE OR QR',
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(
                                    color: Colors.white70,
                                    fontSize: 10,
                                    fontWeight: FontWeight.w800,
                                    letterSpacing: 0.8,
                                  ),
                                ),
                                Text(
                                  _scanCount > 0
                                      ? 'Scanned $_scanCount item(s)'
                                      : 'Point camera at EAN, SKU or Kiosk QR',
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(
                                    color: Colors.white,
                                    fontSize: 14,
                                    fontWeight: FontWeight.w800,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          if (_scannerCtrl != null) ...[
                            ValueListenableBuilder<MobileScannerState>(
                              valueListenable: _scannerCtrl!,
                              builder: (_, state, _) {
                                final torchOn =
                                    state.torchState == TorchState.on;
                                final torchAvailable =
                                    state.torchState != TorchState.unavailable;
                                return IconButton(
                                  key: const Key('scanner-torch-btn'),
                                  tooltip: torchOn
                                      ? 'Turn off flashlight'
                                      : 'Turn on flashlight',
                                  onPressed: torchAvailable
                                      ? () => unawaited(
                                            _scannerCtrl!.toggleTorch(),
                                          )
                                      : null,
                                  constraints: const BoxConstraints(
                                    minWidth: 48,
                                    minHeight: 48,
                                  ),
                                  icon: Icon(
                                    torchOn
                                        ? Icons.flash_on_rounded
                                        : Icons.flash_off_rounded,
                                    color: torchOn
                                        ? const Color(0xFFFDE047)
                                        : Colors.white,
                                  ),
                                );
                              },
                            ),
                            IconButton(
                              key: const Key('scanner-switch-camera-btn'),
                              tooltip: 'Switch camera',
                              onPressed: () =>
                                  unawaited(_scannerCtrl!.switchCamera()),
                              constraints: const BoxConstraints(
                                minWidth: 48,
                                minHeight: 48,
                              ),
                              icon: const Icon(
                                Icons.cameraswitch_rounded,
                                color: Colors.white,
                              ),
                            ),
                          ],
                          IconButton(
                            key: const Key('scanner-close-btn'),
                            tooltip: 'Close scanner',
                            onPressed: () => Navigator.of(context).pop(),
                            constraints: const BoxConstraints(
                              minWidth: 48,
                              minHeight: 48,
                            ),
                            icon: const Icon(
                              Icons.close_rounded,
                              color: Colors.white,
                            ),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),

                // Camera Preview Area + Reticle Overlay
                Expanded(
                  child: Stack(
                    fit: StackFit.expand,
                    children: [
                      if (widget.cameraPreviewOverride != null)
                        widget.cameraPreviewOverride!
                      else if (_scannerCtrl != null)
                        MobileScanner(
                          controller: _scannerCtrl,
                          onDetect: _onCameraDetect,
                          errorBuilder: (ctx, error) =>
                              _buildCameraErrorState(error),
                          placeholderBuilder: (_) => const Center(
                            child: Column(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                CircularProgressIndicator(color: Colors.white),
                                SizedBox(height: 12),
                                Text(
                                  'Starting camera...',
                                  style: TextStyle(
                                    color: Colors.white70,
                                    fontSize: 13,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        )
                      else
                        _buildUnsupportedPlatformState(),

                      // Scan Reticle Overlay
                      if (_canUseLiveCamera ||
                          widget.cameraPreviewOverride != null)
                        IgnorePointer(
                          child: CustomPaint(
                            painter: _ScanReticlePainter(
                              accentColor: _lastFeedback == null
                                  ? PosTheme.accentPurple
                                  : (_lastFeedback!.matched
                                      ? PosTheme.emeraldBright
                                      : PosTheme.rose),
                            ),
                          ),
                        ),

                      // Live Last-Scan Feedback Pill
                      if (_lastFeedback != null)
                        Positioned(
                          left: 16,
                          right: 16,
                          bottom: 14,
                          child: Container(
                            key: const Key('scanner-feedback-banner'),
                            padding: const EdgeInsets.symmetric(
                              horizontal: 14,
                              vertical: 10,
                            ),
                            decoration: BoxDecoration(
                              color: (_lastFeedback!.matched
                                      ? PosTheme.emerald
                                      : PosTheme.rose)
                                  .withValues(alpha: 0.94),
                              borderRadius: BorderRadius.circular(14),
                              boxShadow: [
                                BoxShadow(
                                  color: Colors.black.withValues(alpha: 0.28),
                                  blurRadius: 12,
                                  offset: const Offset(0, 4),
                                ),
                              ],
                            ),
                            child: Row(
                              children: [
                                Icon(
                                  _lastFeedback!.matched
                                      ? Icons.check_circle_rounded
                                      : Icons.error_outline_rounded,
                                  color: Colors.white,
                                  size: 18,
                                ),
                                const SizedBox(width: 8),
                                Expanded(
                                  child: Text(
                                    _lastFeedback!.message,
                                    maxLines: 2,
                                    overflow: TextOverflow.ellipsis,
                                    style: const TextStyle(
                                      color: Colors.white,
                                      fontSize: 12.5,
                                      fontWeight: FontWeight.w700,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                    ],
                  ),
                ),

                // Manual Barcode / SKU Fallback Bar
                Container(
                  color: PosTheme.surfaceOf(context),
                  padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
                  child: SafeArea(
                    top: false,
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Text(
                          'MANUAL BARCODE / SKU FALLBACK',
                          style: TextStyle(
                            fontSize: 10,
                            fontWeight: FontWeight.w800,
                            letterSpacing: 0.7,
                            color: PosTheme.mutedInkOf(context),
                          ),
                        ),
                        const SizedBox(height: 6),
                        Row(
                          children: [
                            Expanded(
                              child: TextField(
                                key: const Key('scanner-manual-input'),
                                controller: _manualCtrl,
                                textInputAction: TextInputAction.done,
                                onSubmitted: (_) => _submitManual(),
                                style: const TextStyle(
                                  fontSize: 14,
                                  fontWeight: FontWeight.w600,
                                ),
                                decoration: const InputDecoration(
                                  hintText: 'Type EAN, SKU or KSK- code...',
                                  prefixIcon: Icon(
                                    Icons.keyboard_outlined,
                                    size: 18,
                                  ),
                                ),
                              ),
                            ),
                            const SizedBox(width: 8),
                            SizedBox(
                              height: 48,
                              child: ElevatedButton(
                                key: const Key('scanner-manual-submit-btn'),
                                onPressed: _submitManual,
                                style: ElevatedButton.styleFrom(
                                  backgroundColor: PosTheme.accentViolet,
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 18,
                                  ),
                                  shape: RoundedRectangleBorder(
                                    borderRadius: BorderRadius.circular(12),
                                  ),
                                ),
                                child: const Text(
                                  'Add',
                                  style: TextStyle(fontWeight: FontWeight.w800),
                                ),
                              ),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildCameraErrorState(MobileScannerException error) {
    final denied = error.errorCode == MobileScannerErrorCode.permissionDenied;
    final title = denied
        ? 'Camera Permission Required'
        : (error.errorCode == MobileScannerErrorCode.unsupported
            ? 'Camera Scanning Unavailable'
            : 'Unable to Start Camera');
    final description = denied
        ? 'Allow Camera permission for SelfX POS in device Settings to scan barcodes, or enter the barcode manually below.'
        : (error.errorDetails?.message ??
            'Use an external USB/Bluetooth barcode scanner or enter the barcode manually below.');

    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 58,
              height: 58,
              decoration: BoxDecoration(
                color: Colors.white.withValues(alpha: 0.1),
                shape: BoxShape.circle,
              ),
              child: Icon(
                denied
                    ? Icons.no_photography_outlined
                    : Icons.videocam_off_outlined,
                color: Colors.white,
                size: 28,
              ),
            ),
            const SizedBox(height: 14),
            Text(
              title,
              textAlign: TextAlign.center,
              style: const TextStyle(
                color: Colors.white,
                fontSize: 16,
                fontWeight: FontWeight.w800,
              ),
            ),
            const SizedBox(height: 6),
            Text(
              description,
              textAlign: TextAlign.center,
              style: const TextStyle(
                color: Colors.white70,
                fontSize: 12.5,
                height: 1.45,
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildUnsupportedPlatformState() {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 58,
              height: 58,
              decoration: BoxDecoration(
                color: Colors.white.withValues(alpha: 0.1),
                shape: BoxShape.circle,
              ),
              child: const Icon(
                Icons.barcode_reader,
                color: Colors.white,
                size: 28,
              ),
            ),
            const SizedBox(height: 14),
            const Text(
              'Camera Scanning Not Available Here',
              textAlign: TextAlign.center,
              style: TextStyle(
                color: Colors.white,
                fontSize: 15.5,
                fontWeight: FontWeight.w800,
              ),
            ),
            const SizedBox(height: 6),
            const Text(
              'Scan with your USB/Bluetooth HID scanner or enter a barcode/SKU manually below.',
              textAlign: TextAlign.center,
              style: TextStyle(
                color: Colors.white70,
                fontSize: 12.5,
                height: 1.45,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _ScanReticlePainter extends CustomPainter {
  final Color accentColor;

  _ScanReticlePainter({required this.accentColor});

  @override
  void paint(Canvas canvas, Size size) {
    final rectWidth = (size.width * 0.74).clamp(180.0, 290.0);
    final rectHeight = (size.height * 0.42).clamp(120.0, 200.0);
    final cutout = RRect.fromRectAndRadius(
      Rect.fromCenter(
        center: Offset(size.width / 2, size.height / 2),
        width: rectWidth,
        height: rectHeight,
      ),
      const Radius.circular(18),
    );

    // Dimmed mask around scan reticle
    final maskPath = Path()
      ..addRect(Offset.zero & size)
      ..addRRect(cutout)
      ..fillType = PathFillType.evenOdd;
    canvas.drawPath(
      maskPath,
      Paint()..color = Colors.black.withValues(alpha: 0.48),
    );

    // Subtle border
    canvas.drawRRect(
      cutout,
      Paint()
        ..color = Colors.white.withValues(alpha: 0.25)
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1.5,
    );

    // Corner brackets
    final bracketPaint = Paint()
      ..color = accentColor
      ..style = PaintingStyle.stroke
      ..strokeWidth = 4
      ..strokeCap = StrokeCap.round;

    const len = 24.0;
    final r = cutout.outerRect;

    // Top-left
    canvas.drawLine(Offset(r.left, r.top + len), Offset(r.left, r.top + 8), bracketPaint);
    canvas.drawLine(Offset(r.left + 8, r.top), Offset(r.left + len, r.top), bracketPaint);
    // Top-right
    canvas.drawLine(Offset(r.right - len, r.top), Offset(r.right - 8, r.top), bracketPaint);
    canvas.drawLine(Offset(r.right, r.top + 8), Offset(r.right, r.top + len), bracketPaint);
    // Bottom-left
    canvas.drawLine(Offset(r.left, r.bottom - len), Offset(r.left, r.bottom - 8), bracketPaint);
    canvas.drawLine(Offset(r.left + 8, r.bottom), Offset(r.left + len, r.bottom), bracketPaint);
    // Bottom-right
    canvas.drawLine(Offset(r.right - len, r.bottom), Offset(r.right - 8, r.bottom), bracketPaint);
    canvas.drawLine(Offset(r.right, r.bottom - 8), Offset(r.right, r.bottom - len), bracketPaint);

    // Center laser guide line
    canvas.drawLine(
      Offset(r.left + 16, r.center.dy),
      Offset(r.right - 16, r.center.dy),
      Paint()
        ..color = accentColor.withValues(alpha: 0.65)
        ..strokeWidth = 1.6,
    );
  }

  @override
  bool shouldRepaint(covariant _ScanReticlePainter oldDelegate) =>
      oldDelegate.accentColor != accentColor;
}
