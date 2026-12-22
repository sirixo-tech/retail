import 'dart:async';
import 'dart:collection';
import 'dart:convert';
import 'dart:math';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';

class DriverBreadcrumb {
  const DriverBreadcrumb({
    required this.category,
    required this.message,
    required this.level,
    required this.timestamp,
    this.data,
  });

  final String category;
  final String message;
  final String level;
  final String timestamp;
  final Map<String, dynamic>? data;

  Map<String, dynamic> toJson() => <String, dynamic>{
        'category': category,
        'message': message,
        'level': level,
        'timestamp': timestamp,
        if (data != null && data!.isNotEmpty) 'data': data,
      };
}

class ParsedDriverSentryDsn {
  const ParsedDriverSentryDsn({
    required this.dsn,
    required this.publicKey,
    required this.envelopeUrl,
  });

  final String dsn;
  final String publicKey;
  final String envelopeUrl;
}

/// Zero-PII, DSN-gated global crash handler and breadcrumb tracker for SelfX Driver.
///
/// Enable crash reporting in builds via `--dart-define=SENTRY_DSN=https://<key>@<host>/<projectId>`.
/// When `SENTRY_DSN` is empty, `captureException` is a safe local-only no-op.
class DriverObservability {
  DriverObservability._();

  static const String _envDsn = String.fromEnvironment('SENTRY_DSN');
  static const String _envName = String.fromEnvironment(
    'SENTRY_ENVIRONMENT',
    defaultValue: kReleaseMode ? 'production' : 'development',
  );
  static const String _envRelease = String.fromEnvironment(
    'APP_RELEASE',
    defaultValue: 'driver-app@1.0.0',
  );

  static const int maxBreadcrumbs = 30;

  static final RegExp _sensitiveKeyRe = RegExp(
    r'(password|passcode|pin|token|secret|authorization|x-driver-token|cookie|otp|phone|mobile|email|address|license|plate)',
    caseSensitive: false,
  );
  static final RegExp _bearerRe = RegExp(
    r'Bearer\s+[A-Za-z0-9\-._~+/]+=*',
    caseSensitive: false,
  );
  static final RegExp _driverTokenHeaderRe = RegExp(
    r'(X-Driver-Token\s*[:=]\s*)[^\s,;\]}"\x27]+',
    caseSensitive: false,
  );
  static final RegExp _querySecretRe = RegExp(
    r'([?&](?:token|key|secret|password|otp|code|auth|session)=)[^&\s]+',
    caseSensitive: false,
  );
  static final RegExp _emailRe = RegExp(
    r'[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}',
  );
  static final RegExp _phoneRe = RegExp(
    r'(?:\+?\d[\d\s-]{8,14}\d)',
  );

  static final ListQueue<DriverBreadcrumb> _breadcrumbs =
      ListQueue<DriverBreadcrumb>();
  static final Random _random = Random();

  static String _dsn = _envDsn;
  static String _release = _envRelease;
  static String _environment = _envName;
  static Dio? _dio;
  static bool _handlersInstalled = false;

  static bool get isEnabled => parseDsn(_dsn) != null;

  static List<DriverBreadcrumb> get breadcrumbs =>
      List<DriverBreadcrumb>.unmodifiable(_breadcrumbs);

  static void configure({
    String? dsn,
    String? release,
    String? environment,
    Dio? dio,
  }) {
    if (dsn != null) _dsn = dsn.trim();
    if (release != null && release.trim().isNotEmpty) _release = release.trim();
    if (environment != null && environment.trim().isNotEmpty) {
      _environment = environment.trim();
    }
    if (dio != null) _dio = dio;
  }

  /// Wires `FlutterError.onError` and `PlatformDispatcher.instance.onError` once.
  static void installGlobalHandlers() {
    if (_handlersInstalled) return;
    _handlersInstalled = true;

    final previousFlutterError = FlutterError.onError;
    FlutterError.onError = (FlutterErrorDetails details) {
      if (kDebugMode) {
        if (previousFlutterError != null) {
          previousFlutterError(details);
        } else {
          FlutterError.presentError(details);
        }
      }
      unawaited(
        captureException(
          details.exception,
          stackTrace: details.stack,
          context: <String, dynamic>{
            'mechanism': 'FlutterError.onError',
            if (details.library != null) 'library': details.library,
          },
        ),
      );
    };

    PlatformDispatcher.instance.onError = (Object error, StackTrace stack) {
      if (kDebugMode) {
        debugPrint('[DriverObservability] Unhandled async error: ${scrubString(error.toString())}');
      }
      unawaited(
        captureException(
          error,
          stackTrace: stack,
          context: const <String, dynamic>{
            'mechanism': 'PlatformDispatcher.onError',
          },
        ),
      );
      return true;
    };
  }

  static ParsedDriverSentryDsn? parseDsn(String? rawDsn) {
    final trimmed = rawDsn?.trim() ?? '';
    if (trimmed.isEmpty) return null;
    final uri = Uri.tryParse(trimmed);
    if (uri == null ||
        (uri.scheme != 'https' && uri.scheme != 'http') ||
        uri.host.isEmpty ||
        uri.userInfo.isEmpty) {
      return null;
    }
    final publicKey = uri.userInfo.split(':').first.trim();
    final segments = uri.pathSegments.where((s) => s.isNotEmpty).toList();
    if (publicKey.isEmpty || segments.isEmpty) return null;
    final projectId = segments.removeLast();
    final pathPrefix = segments.isEmpty ? '' : '/${segments.join('/')}';
    final portPart = uri.hasPort ? ':${uri.port}' : '';
    final envelopeUrl =
        '${uri.scheme}://${uri.host}$portPart$pathPrefix/api/$projectId/envelope/';
    return ParsedDriverSentryDsn(
      dsn: trimmed,
      publicKey: publicKey,
      envelopeUrl: envelopeUrl,
    );
  }

  /// Scrubs tokens, credentials, OTPs, emails, and phone numbers from any log string.
  static String scrubString(String raw) {
    var out = raw;
    out = out.replaceAll(_bearerRe, 'Bearer [REDACTED]');
    out = out.replaceAllMapped(
      _driverTokenHeaderRe,
      (m) => '${m.group(1)}[REDACTED]',
    );
    out = out.replaceAllMapped(
      _querySecretRe,
      (m) => '${m.group(1)}[REDACTED]',
    );
    out = out.replaceAll(_emailRe, '[REDACTED_EMAIL]');
    out = out.replaceAll(_phoneRe, '[REDACTED_PHONE]');
    return out;
  }

  /// Recursively scrubs sensitive keys and string values from diagnostic maps.
  static Map<String, dynamic> scrubMap(Map<String, dynamic> raw) {
    final cleaned = <String, dynamic>{};
    raw.forEach((key, value) {
      if (_sensitiveKeyRe.hasMatch(key)) {
        cleaned[key] = '[REDACTED]';
      } else if (value is String) {
        cleaned[key] = scrubString(value);
      } else if (value is Map) {
        cleaned[key] = scrubMap(
          value.map((k, v) => MapEntry(k.toString(), v)),
        );
      } else if (value is List) {
        cleaned[key] = value
            .map((e) => e is String
                ? scrubString(e)
                : (e is Map
                    ? scrubMap(e.map((k, v) => MapEntry(k.toString(), v)))
                    : e))
            .toList();
      } else {
        cleaned[key] = value;
      }
    });
    return cleaned;
  }

  static void recordBreadcrumb(
    String category,
    String message, {
    String level = 'info',
    Map<String, dynamic>? data,
  }) {
    if (_breadcrumbs.length >= maxBreadcrumbs) {
      _breadcrumbs.removeFirst();
    }
    _breadcrumbs.add(
      DriverBreadcrumb(
        category: category,
        message: scrubString(message),
        level: level,
        timestamp: DateTime.now().toUtc().toIso8601String(),
        data: data == null ? null : scrubMap(data),
      ),
    );
  }

  static String _randomHex(int length) {
    const chars = '0123456789abcdef';
    final sb = StringBuffer();
    for (var i = 0; i < length; i++) {
      sb.write(chars[_random.nextInt(16)]);
    }
    return sb.toString();
  }

  static Future<void> captureException(
    Object error, {
    StackTrace? stackTrace,
    Map<String, dynamic>? context,
  }) async {
    final safeMessage = scrubString(error.toString());
    final safeStack =
        stackTrace == null ? null : scrubString(stackTrace.toString());
    recordBreadcrumb('error', safeMessage, level: 'error', data: context);

    final parsed = parseDsn(_dsn);
    if (parsed == null) return;

    try {
      final eventId = _randomHex(32);
      final nowIso = DateTime.now().toUtc().toIso8601String();
      final payload = <String, dynamic>{
        'event_id': eventId,
        'timestamp': nowIso,
        'platform': 'other',
        'level': 'error',
        'release': _release,
        'environment': _environment,
        'tags': <String, String>{
          'app': 'driver_app',
        },
        'exception': {
          'values': [
            {
              'type': error.runtimeType.toString(),
              'value': safeMessage,
              if (safeStack != null) 'stacktrace': {'raw': safeStack},
            },
          ],
        },
        if (context != null && context.isNotEmpty) 'extra': scrubMap(context),
        'breadcrumbs': _breadcrumbs.map((b) => b.toJson()).toList(),
      };

      final header = jsonEncode({
        'event_id': eventId,
        'sent_at': nowIso,
        'dsn': parsed.dsn,
      });
      final itemHeader = jsonEncode({'type': 'event'});
      final body = '$header\n$itemHeader\n${jsonEncode(payload)}\n';

      final client = _dio ??
          Dio(
            BaseOptions(
              connectTimeout: const Duration(seconds: 5),
              sendTimeout: const Duration(seconds: 5),
              receiveTimeout: const Duration(seconds: 5),
            ),
          );
      await client.post<void>(
        parsed.envelopeUrl,
        data: body,
        options: Options(
          headers: <String, String>{
            'Content-Type': 'application/x-sentry-envelope',
            'X-Sentry-Auth':
                'Sentry sentry_version=7, sentry_key=${parsed.publicKey}, sentry_client=selfx-driver/1.0',
          },
        ),
      );
    } catch (_) {
      // Crash reporting must never throw or recurse.
    }
  }

  @visibleForTesting
  static void resetForTesting() {
    _breadcrumbs.clear();
    _dsn = '';
    _dio = null;
  }
}
