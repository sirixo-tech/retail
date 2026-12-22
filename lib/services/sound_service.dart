import '../core/models.dart';
import 'sound_service_web.dart'
    if (dart.library.io) 'sound_service_io.dart' as impl;

enum PosSoundEffect {
  cartAdd,
  scanBeep,
  paymentSuccess,
  newOrderChime,
  errorBuzz,
}

/// Configurable POS audio profile supporting per-event toggles, volume, and
/// pitch/frequency scaling for counter terminals.
class PosSoundSettings {
  final bool enabled;
  final bool tapSound;
  final bool scanSound;
  final bool checkoutSound;
  final bool errorSound;
  final bool newOrderAlertSound;
  final double volume;
  final double pitchMultiplier;

  const PosSoundSettings({
    this.enabled = true,
    this.tapSound = true,
    this.scanSound = true,
    this.checkoutSound = true,
    this.errorSound = true,
    this.newOrderAlertSound = true,
    this.volume = 0.75,
    this.pitchMultiplier = 1.0,
  });

  factory PosSoundSettings.fromPrinterConfig(PosPrinterConfig cfg) =>
      PosSoundSettings(
        enabled: cfg.soundEnabled,
        tapSound: cfg.soundOnCartAdd,
        scanSound: cfg.scannerBeep,
        checkoutSound: cfg.soundOnPaymentSuccess,
        errorSound: cfg.soundOnError,
        newOrderAlertSound: cfg.soundOnNewOrder,
        volume: cfg.soundVolume.clamp(0.05, 1.0),
      );

  bool allows(PosSoundEffect effect) {
    if (!enabled) return false;
    return switch (effect) {
      PosSoundEffect.cartAdd => tapSound,
      PosSoundEffect.scanBeep => scanSound,
      PosSoundEffect.paymentSuccess => checkoutSound,
      PosSoundEffect.errorBuzz => errorSound,
      PosSoundEffect.newOrderChime => newOrderAlertSound,
    };
  }
}

/// Real Cross-Platform POS Sound Engine:
///  - Windows: Instant `<2ms` native Win32 `Beep(freqHz, durationMs)` via C++ MethodChannel (zero PowerShell!)
///  - Android: Native Kotlin `ToneGenerator` / `AudioTrack` on dedicated `soundExecutor` MethodChannel
///  - Web: Real Web Audio API synthesized chimes
///  - macOS / Linux: Native crisp audio fallback
class PosSoundService {
  static double _pitchMultiplier = 1.0;

  static double get pitchMultiplier => _pitchMultiplier;

  static void setPitchMultiplier(double multiplier) {
    _pitchMultiplier = multiplier.clamp(0.5, 2.0);
  }

  static ({int freqHz, int durationMs}) toneSpecFor(
    PosSoundEffect effect, {
    double? pitchMultiplier,
  }) {
    final scale = (pitchMultiplier ?? _pitchMultiplier).clamp(0.5, 2.0);
    final (baseFreq, durMs) = switch (effect) {
      PosSoundEffect.scanBeep => (1800, 65),
      PosSoundEffect.cartAdd => (920, 45),
      PosSoundEffect.paymentSuccess => (1240, 120),
      PosSoundEffect.newOrderChime => (1480, 150),
      PosSoundEffect.errorBuzz => (300, 160),
    };
    return (
      freqHz: (baseFreq * scale).round().clamp(150, 8000),
      durationMs: durMs,
    );
  }

  static Future<void> play(PosSoundEffect effect, PosPrinterConfig cfg) async {
    final settings = PosSoundSettings.fromPrinterConfig(cfg);
    if (!settings.allows(effect)) return;
    final spec = toneSpecFor(effect, pitchMultiplier: _pitchMultiplier);
    await impl.playNativeTone(
      effect.name,
      settings.volume,
      freqHz: spec.freqHz,
      durationMs: spec.durationMs,
    );
  }

  /// Plays an effect using explicit [PosSoundSettings] (including custom pitch).
  static Future<void> playWithSettings(
    PosSoundEffect effect,
    PosSoundSettings settings,
  ) async {
    if (!settings.allows(effect)) return;
    final spec = toneSpecFor(effect, pitchMultiplier: settings.pitchMultiplier);
    await impl.playNativeTone(
      effect.name,
      settings.volume.clamp(0.05, 1.0),
      freqHz: spec.freqHz,
      durationMs: spec.durationMs,
    );
  }

  /// Plays a tone directly for Test Sound buttons in POS Settings (ignoring per-event mute).
  static Future<void> playTest(
    PosSoundEffect effect,
    double volume, {
    double? pitchMultiplier,
  }) async {
    final spec = toneSpecFor(effect, pitchMultiplier: pitchMultiplier);
    await impl.playNativeTone(
      effect.name,
      volume.clamp(0.1, 1.0),
      freqHz: spec.freqHz,
      durationMs: spec.durationMs,
    );
  }

  /// Plays a raw frequency beep directly via native Win32 `Beep` / Android `ToneGenerator`.
  static Future<void> playBeep({
    int freqHz = 1000,
    int durationMs = 65,
    double volume = 0.75,
  }) async {
    await impl.playNativeBeep(
      freqHz: freqHz.clamp(37, 20000),
      durationMs: durationMs.clamp(15, 1500),
      volume: volume.clamp(0.05, 1.0),
    );
  }

  static Future<void> playTap(PosPrinterConfig cfg) =>
      play(PosSoundEffect.cartAdd, cfg);
  static Future<void> playScan(PosPrinterConfig cfg) =>
      play(PosSoundEffect.scanBeep, cfg);
  static Future<void> playCheckout(PosPrinterConfig cfg) =>
      play(PosSoundEffect.paymentSuccess, cfg);
  static Future<void> playError(PosPrinterConfig cfg) =>
      play(PosSoundEffect.errorBuzz, cfg);
  static Future<void> playNewOrderAlert(PosPrinterConfig cfg) =>
      play(PosSoundEffect.newOrderChime, cfg);
}
