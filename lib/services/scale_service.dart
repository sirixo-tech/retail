import 'package:flutter/foundation.dart';
import '../core/models.dart';
import 'scale_service_web.dart' if (dart.library.io) 'scale_service_io.dart' as impl;

class PosScaleState {
  final bool connected;
  final double liveWeightKg;
  final String statusText;
  final String? portLabel;
  final String? lastRawLine;

  const PosScaleState({
    this.connected = false,
    this.liveWeightKg = 0.0,
    this.statusText = 'Scale not connected',
    this.portLabel,
    this.lastRawLine,
  });

  PosScaleState copyWith({
    bool? connected,
    double? liveWeightKg,
    String? statusText,
    String? portLabel,
    String? lastRawLine,
  }) =>
      PosScaleState(
        connected: connected ?? this.connected,
        liveWeightKg: liveWeightKg ?? this.liveWeightKg,
        statusText: statusText ?? this.statusText,
        portLabel: portLabel ?? this.portLabel,
        lastRawLine: lastRawLine ?? this.lastRawLine,
      );
}

/// Exact port of Web POS `parseWeightFromSerialLine` (`weighing-scale.ts`)
/// supporting Essae, TVS, CAS, Mettler-Toledo, and generic RS232/USB serial scales.
///
/// Correctly handles adjacent units without spaces (`"500.0g"`, `"500g"`,
/// `"500 gm"`, `"500.0gms"`, `"1.250kg"`, `"ST,GS,+00500.0g"`) (`F-12`).
double? parseWeightFromSerialLine(String line, String unitMode) {
  final clean = line.trim();
  if (clean.isEmpty) return null;

  // Match the first numeric weight value and any unit immediately following it
  // (with or without whitespace, e.g. "+00500.0g", "500 gm", "1.250kg").
  final match = RegExp(
    r'([+-]?\s*\d+(?:\.\d{1,4})?)(?:\s*(kilograms|kilogram|kgs|kg|grams|gram|gms|gm|g)\b)?',
    caseSensitive: false,
  ).firstMatch(clean);
  if (match == null || match.group(1) == null) return null;

  final rawNum = match.group(1)!.replaceAll(RegExp(r'\s+'), '');
  final numeric = double.tryParse(rawNum);
  if (numeric == null || !numeric.isFinite || numeric < 0) return null;

  var unitToken = (match.group(2) ?? '').toLowerCase().trim();
  if (unitToken.isEmpty && match.end < clean.length) {
    final tail = clean.substring(match.end);
    final tailKg = RegExp(
      r'\b(kilograms|kilogram|kgs|kg)\b',
      caseSensitive: false,
    ).firstMatch(tail);
    final tailG = RegExp(
      r'\b(grams|gram|gms|gm|g)\b',
      caseSensitive: false,
    ).firstMatch(tail);
    if (tailKg != null) {
      unitToken = 'kg';
    } else if (tailG != null) {
      unitToken = 'g';
    }
  }

  final explicitKg = unitToken == 'kg' ||
      unitToken == 'kgs' ||
      unitToken == 'kilogram' ||
      unitToken == 'kilograms';
  final explicitGrams = !explicitKg &&
      (unitToken == 'g' ||
          unitToken == 'gm' ||
          unitToken == 'gms' ||
          unitToken == 'gram' ||
          unitToken == 'grams');

  if (unitMode == 'g' || (unitMode == 'auto' && explicitGrams)) {
    return double.parse((numeric / 1000.0).toStringAsFixed(3));
  }
  if (unitMode == 'kg' || (unitMode == 'auto' && explicitKg)) {
    return double.parse(numeric.toStringAsFixed(3));
  }
  if (rawNum.contains('.')) {
    return double.parse(numeric.toStringAsFixed(3));
  }
  return double.parse((numeric / 1000.0).toStringAsFixed(3));
}

String unescapeSerialCommand(String cmd) => cmd
    .replaceAll(r'\r', '\r')
    .replaceAll(r'\n', '\n')
    .replaceAll(r'\t', '\t');

/// Singleton Live Hardware Weighing Scale Controller:
///  - Flutter Web: Real Chrome/Edge Web Serial API (`navigator.serial.requestPort`)
///  - Android: Real USB OTG Serial (CDC/FTDI/CH340/CP210x) via MethodChannel
///  - Windows / macOS / Linux: Real COM / `/dev/cu.*` Serial reader
class PosScaleService {
  static final PosScaleService instance = PosScaleService._();
  PosScaleService._();

  final ValueNotifier<PosScaleState> state = ValueNotifier(const PosScaleState());

  Future<void> connect(
    PosPrinterConfig config, {
    String? portId,
    String weightRequestCommand = '',
  }) async {
    await impl.connectScaleImpl(
      state: state,
      baudRate: config.scaleBaudRate,
      dataBits: config.scaleDataBits,
      parity: config.scaleParity,
      unitMode: config.scaleUnit,
      portId: portId,
      weightRequestCommand: weightRequestCommand,
    );
  }

  Future<void> disconnect() async {
    await impl.disconnectScaleImpl(state: state);
  }
}
