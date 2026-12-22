import 'dart:async';
import 'dart:io';
import 'package:flutter/services.dart';

const MethodChannel _hwChannel = MethodChannel('com.selfx.pos/hardware');

Future<void> playNativeBeep({
  required int freqHz,
  required int durationMs,
  double volume = 0.75,
  String? effectName,
}) async {
  try {
    if (Platform.isWindows) {
      await _hwChannel.invokeMethod('playBeep', {
        'freqHz': freqHz,
        'durationMs': durationMs,
        'volume': volume.clamp(0.0, 1.0),
      });
      return;
    }
    if (Platform.isAndroid) {
      await _hwChannel.invokeMethod('playBeep', {
        'effect': effectName ?? 'cartAdd',
        'freqHz': freqHz,
        'durationMs': durationMs,
        'volume': volume.clamp(0.0, 1.0),
      });
      return;
    }
    await SystemSound.play(SystemSoundType.click);
  } catch (_) {
    try {
      await SystemSound.play(SystemSoundType.click);
    } catch (_) {}
  }
}

Future<void> playNativeTone(
  String effectName,
  double volume, {
  int? freqHz,
  int? durationMs,
}) async {
  final safeVol = volume.clamp(0.0, 1.0);
  try {
    if (Platform.isAndroid) {
      await _hwChannel.invokeMethod('playBeep', {
        'effect': effectName,
        'durationMs': durationMs ?? 80,
        'volume': safeVol,
      });
      return;
    }

    if (Platform.isWindows) {
      // Route named POS effects through WinMM waveform chimes honoring the
      // user's volume slider instead of forcing monotone ::Beep() (`F-56`).
      if (effectName.trim().isNotEmpty) {
        await _hwChannel.invokeMethod('playSound', {
          'effect': effectName,
          'volume': safeVol,
        });
      } else {
        await _hwChannel.invokeMethod('playBeep', {
          'freqHz': freqHz ?? 960,
          'durationMs': durationMs ?? 65,
          'volume': safeVol,
        });
      }
      return;
    }

    if (Platform.isMacOS) {
      final soundFile = switch (effectName) {
        'paymentSuccess' => '/System/Library/Sounds/Glass.aiff',
        'newOrderChime' => '/System/Library/Sounds/Ping.aiff',
        'errorBuzz' => '/System/Library/Sounds/Basso.aiff',
        'scanBeep' => '/System/Library/Sounds/Tink.aiff',
        _ => '/System/Library/Sounds/Pop.aiff',
      };
      unawaited(
        Process.start('afplay', ['-v', safeVol.toStringAsFixed(2), soundFile])
            .then<void>((_) {})
            .catchError((_) {}),
      );
      return;
    }

    await SystemSound.play(SystemSoundType.click);
  } catch (_) {
    try {
      await SystemSound.play(SystemSoundType.click);
    } catch (_) {}
  }
}
