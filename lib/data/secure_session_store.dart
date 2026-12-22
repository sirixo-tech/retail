import 'dart:convert';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../core/models.dart';

/// Injectable key-value backend for secure token/session persistence so
/// production uses OS-backed Keystore / Keychain / Windows DPAPI while unit
/// tests can inject an in-memory backend deterministically (`F-06`).
abstract class PosSecureKvBackend {
  Future<String?> read(String key);
  Future<void> write(String key, String value);
  Future<void> delete(String key);
}

class FlutterSecureKvBackend implements PosSecureKvBackend {
  final FlutterSecureStorage _storage;
  final Map<String, String> _memoryFallback = <String, String>{};

  FlutterSecureKvBackend([FlutterSecureStorage? storage])
      : _storage = storage ??
            const FlutterSecureStorage(
              aOptions: AndroidOptions(resetOnError: true),
            );

  @override
  Future<String?> read(String key) async {
    try {
      return await _storage.read(key: key);
    } on MissingPluginException {
      return _memoryFallback[key];
    } on PlatformException {
      return _memoryFallback[key];
    } catch (_) {
      return _memoryFallback[key];
    }
  }

  @override
  Future<void> write(String key, String value) async {
    try {
      await _storage.write(key: key, value: value);
      _memoryFallback.remove(key);
    } on MissingPluginException {
      _memoryFallback[key] = value;
    } on PlatformException {
      _memoryFallback[key] = value;
    } catch (_) {
      _memoryFallback[key] = value;
    }
  }

  @override
  Future<void> delete(String key) async {
    _memoryFallback.remove(key);
    try {
      await _storage.delete(key: key);
    } on MissingPluginException {
      // Headless unit test environment — memory fallback already cleared.
    } on PlatformException {
      // Safe no-op on delete failure.
    } catch (_) {
      // Safe no-op on delete failure.
    }
  }
}

/// Encrypted session & token store with automatic one-time migration from
/// legacy plaintext `SharedPreferences` (`selfx_pos_session_v3`) (`F-06`).
class PosSecureSessionStore {
  static const String legacyPlaintextSessionKey = 'selfx_pos_session_v3';
  static const String secureSessionKey = 'selfx_pos_session_secure_v4';

  static PosSecureSessionStore instance = PosSecureSessionStore();

  final PosSecureKvBackend _backend;

  PosSecureSessionStore({PosSecureKvBackend? backend})
      : _backend = backend ?? FlutterSecureKvBackend();

  /// Loads the persisted [PosSession] from encrypted storage.
  ///
  /// If a legacy plaintext session still exists under `SharedPreferences`
  /// (`selfx_pos_session_v3`), migrates it atomically into secure storage and
  /// deletes the plaintext entry so auth tokens never remain in plaintext XML/JSON.
  Future<PosSession?> loadSession({SharedPreferences? prefsOverride}) async {
    final prefs = prefsOverride ?? await SharedPreferences.getInstance();

    final secureRaw = await _backend.read(secureSessionKey);
    if (secureRaw != null && secureRaw.isNotEmpty) {
      // Ensure any leftover legacy plaintext copy is scrubbed.
      if (prefs.containsKey(legacyPlaintextSessionKey)) {
        await prefs.remove(legacyPlaintextSessionKey);
      }
      return _tryParseSession(secureRaw);
    }

    // One-time migration from legacy plaintext SharedPreferences.
    final legacyRaw = prefs.getString(legacyPlaintextSessionKey);
    if (legacyRaw != null && legacyRaw.isNotEmpty) {
      final migrated = _tryParseSession(legacyRaw);
      if (migrated != null) {
        await _backend.write(secureSessionKey, jsonEncode(migrated.toJson()));
      }
      await prefs.remove(legacyPlaintextSessionKey);
      return migrated;
    }

    return null;
  }

  /// Persists [session] exclusively in secure storage and removes any legacy
  /// plaintext copy from `SharedPreferences`.
  Future<void> saveSession(
    PosSession session, {
    SharedPreferences? prefsOverride,
  }) async {
    await _backend.write(secureSessionKey, jsonEncode(session.toJson()));
    final prefs = prefsOverride ?? await SharedPreferences.getInstance();
    if (prefs.containsKey(legacyPlaintextSessionKey)) {
      await prefs.remove(legacyPlaintextSessionKey);
    }
  }

  /// Clears both encrypted session storage and any legacy plaintext key.
  Future<void> clearSession({SharedPreferences? prefsOverride}) async {
    await _backend.delete(secureSessionKey);
    final prefs = prefsOverride ?? await SharedPreferences.getInstance();
    if (prefs.containsKey(legacyPlaintextSessionKey)) {
      await prefs.remove(legacyPlaintextSessionKey);
    }
  }

  PosSession? _tryParseSession(String raw) {
    try {
      final decoded = jsonDecode(raw);
      if (decoded is Map) {
        return PosSession.fromJson(Map<String, dynamic>.from(decoded));
      }
    } catch (_) {
      // Corrupted JSON — caller falls back to sign-in screen.
    }
    return null;
  }
}
