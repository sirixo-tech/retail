import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Cross-platform Boot Auto-Start service for SelfX Retail POS terminals:
///  - Windows: Reads/writes `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` (`SelfXRetailPOS`)
///    via native C++ MethodChannel (`com.selfx.pos/hardware`)
///  - Android: Reads/writes `selfx_auto_start_on_boot` read by `BootReceiver` on
///    `ACTION_BOOT_COMPLETED` / `ACTION_LOCKED_BOOT_COMPLETED`
class BootAutoStartService {
  static const MethodChannel _channel = MethodChannel('com.selfx.pos/hardware');
  static const String _prefKey = 'selfx_auto_start_on_boot';

  static bool get isSupported =>
      !kIsWeb &&
      (defaultTargetPlatform == TargetPlatform.windows ||
          defaultTargetPlatform == TargetPlatform.android);

  static String get platformDescription {
    if (kIsWeb) return 'Web browser (not supported)';
    return switch (defaultTargetPlatform) {
      TargetPlatform.windows => 'Windows Startup Registry (HKCU Run)',
      TargetPlatform.android => 'Android Boot Receiver (BOOT_COMPLETED)',
      _ => 'Unsupported platform',
    };
  }

  /// Returns whether auto-start on boot is currently enabled.
  static Future<bool> isEnabled() async {
    if (!isSupported) return false;
    try {
      final nativeVal = await _channel.invokeMethod<bool>('getAutoStart');
      if (nativeVal != null) return nativeVal;
    } catch (_) {}
    try {
      final prefs = await SharedPreferences.getInstance();
      return prefs.getBool(_prefKey) ?? false;
    } catch (_) {
      return false;
    }
  }

  /// Enables or disables automatic POS launch on OS boot.
  /// Returns the effective enabled state after persisting natively.
  static Future<bool> setEnabled(bool enabled) async {
    if (!isSupported) return false;
    final nativeResult = await _channel.invokeMethod<bool>('setAutoStart', {
      'enabled': enabled,
    });
    final effective = nativeResult ?? enabled;
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setBool(_prefKey, effective);
    } catch (_) {}
    return effective;
  }
}
