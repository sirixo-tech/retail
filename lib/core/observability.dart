import 'dart:collection';
import 'dart:convert';
import 'dart:math';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';

class ObservabilityBreadcrumb {
  const ObservabilityBreadcrumb({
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

class ParsedSentryDsn {
  const ParsedSentryDsn({
    required this.dsn,
    required this.publicKey,
    required this.envelopeUrl,
  });

  final String dsn;
  final String publicKey;
  final String envelopeUrl;
}

/// Zero-PII, DSN-gated crash & observability reporter for SelfX Shop (`user_app`).
///
/// Enable in builds via `--dart-define=SENTRY_DSN=https://<key>@<host>/<projectId>`.
/// Automatically scrubs Bearer tokens, `gss_`/`scs_` shopper session tokens,
/// emails, phone numbers, and secret query parameters before logging or sending.
class Observability {
  static const String _envDsn = String.fromEnvironment('SENTRY_DSN');
  static const String _envName = String.fromEnvironment(
    'SENTRY_ENVIRONMENT',
    defaultValue: kReleaseMode ? 'production' : 'development',
  );
  static const String _envRelease = String.fromEnvironment(
    'APP_RELEASE',
    defaultValue: 'user-app@1.0.0',
  );

  static const int maxBreadcrumbs = 40;

  static final RegExp _redactKeyRe = RegExp(
    r'(password|passcode|pin|token|secret|authorization|cookie|otp|card|cvv|pan|aadhaar|bank|email|phone|mobile|address)',
    caseSensitive: false,
  );
  static final RegExp _bearerRe = RegExp(
    r'Bearer\s+[A-Za-z0-9\-._~+/]+=*',
    caseSensitive: false,
  );
  static final RegExp _sessionTokenRe = RegExp(
    r'\b(?:gss|scs|drv)_[A-Za-z0-9\-._~+/]{6,}',
  );
  static final RegExp _emailRe = RegExp(
    r'\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b',
  );
  static final RegExp _phoneRe = RegExp(
    r'(?:\+91[\s-]?)?\b[6-9]\d{9}\b',
  );
  static final RegExp _querySecretRe = RegExp(
    r'([?&](?:token|tracking_token|key|secret|password|otp|code|auth|session|phone|email)=)[^&\s]+',
    caseSensitive: false,
  );

  static final ListQueue<ObservabilityBreadcrumb> _breadcrumbs =
      ListQueue<ObservabilityBreadcrumb>();
  static final Random _random = Random();

  static String _dsn = _envDsn;
  static String _appName = 'user-app';
  static String _release = _envRelease;
  static String _environment = _envName;
  static Dio? _dio;

  static String? _storeSlug;

  static bool get isEnabled => parseDsn(_dsn) != null;

  static List<ObservabilityBreadcrumb> get breadcrumbs =>
      List<ObservabilityBreadcrumb>.unmodifiable(_breadcrumbs);

  static void configure({
    String? dsn,
    String? appName,
    String? release,
    String? environment,
    Dio? dio,
  }) {
    if (dsn != null) _dsn = dsn.trim();
    if (appName != null && appName.trim().isNotEmpty) _appName = appName.trim();
    if (release != null && release.trim().isNotEmpty) _release = release.trim();
    if (environment != null && environment.trim().isNotEmpty) {
      _environment = environment.trim();
    }
    if (dio != null) _dio = dio;
  }

  static void setStoreContext({String? storeSlug}) {
    _storeSlug = (storeSlug == null || storeSlug.trim().isEmpty)
        ? null
        : storeSlug.trim();
  }

  static ParsedSentryDsn? parseDsn(String? rawDsn) {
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
    return ParsedSentryDsn(
      dsn: trimmed,
      publicKey: publicKey,
      envelopeUrl: envelopeUrl,
    );
  }

  static String scrubPii(String input) => input
      .replaceAll(_bearerRe, 'Bearer [REDACTED]')
      .replaceAll(_sessionTokenRe, '[REDACTED_TOKEN]')
      .replaceAll(_emailRe, '[REDACTED_EMAIL]')
      .replaceAll(_phoneRe, '[REDACTED_PHONE]')
      .replaceAllMapped(_querySecretRe, (m) => '${m.group(1)}[REDACTED]');

  static void addBreadcrumb(
    String category,
    String message, {
    String level = 'info',
    Map<String, dynamic>? data,
  }) {
    final cleanCategory = category.trim().isEmpty
        ? 'app'
        : _truncate(category.trim(), 64);
    final cleanMessage = _truncate(scrubPii(message), 512);
    final cleanData = data == null ? null : _scrubMap(data);

    _breadcrumbs.addLast(
      ObservabilityBreadcrumb(
        category: cleanCategory,
        message: cleanMessage,
        level: level,
        timestamp: DateTime.now().toUtc().toIso8601String(),
        data: cleanData,
      ),
    );
    while (_breadcrumbs.length > maxBreadcrumbs) {
      _breadcrumbs.removeFirst();
    }
  }

  static Future<String?> captureException(
    Object error, {
    StackTrace? stackTrace,
    String level = 'error',
    String? route,
    Map<String, dynamic>? extra,
  }) async {
    final parsed = parseDsn(_dsn);
    final errorType = error.runtimeType.toString();
    final errorMessage = _truncate(scrubPii(error.toString()), 2000);

    if (parsed == null) {
      if (kDebugMode) {
        debugPrint(
          '[observability:$_appName] $errorType: $errorMessage',
        );
      }
      return null;
    }

    final eventId = _generateEventId();
    final frames = _parseFrames(stackTrace);
    final payload = <String, dynamic>{
      ..._buildBaseEvent(
        eventId: eventId,
        level: level,
        route: route,
        extra: extra,
      ),
      'exception': <String, dynamic>{
        'values': <Map<String, dynamic>>[
          <String, dynamic>{
            'type': errorType,
            'value': errorMessage,
            if (frames.isNotEmpty)
              'stacktrace': <String, dynamic>{'frames': frames},
          },
        ],
      },
    };

    await _sendEnvelope(parsed, eventId, payload);
    return eventId;
  }

  static Future<String?> captureMessage(
    String message, {
    String level = 'info',
    String? route,
    Map<String, dynamic>? extra,
  }) async {
    final parsed = parseDsn(_dsn);
    final cleanMsg = _truncate(scrubPii(message), 2000);
    if (parsed == null) {
      if (kDebugMode) {
        debugPrint('[observability:$_appName] [$level] $cleanMsg');
      }
      return null;
    }

    final eventId = _generateEventId();
    final payload = <String, dynamic>{
      ..._buildBaseEvent(
        eventId: eventId,
        level: level,
        route: route,
        extra: extra,
      ),
      'message': <String, dynamic>{'formatted': cleanMsg},
    };

    await _sendEnvelope(parsed, eventId, payload);
    return eventId;
  }

  static Map<String, dynamic> _buildBaseEvent({
    required String eventId,
    required String level,
    String? route,
    Map<String, dynamic>? extra,
  }) {
    final tags = <String, String>{
      'app': _appName,
      'platform_os': defaultTargetPlatform.name,
      if (_storeSlug != null && _storeSlug!.isNotEmpty)
        'storeSlug': _storeSlug!,
      if (route != null && route.trim().isNotEmpty)
        'route': _truncate(route.trim().split('?').first, 200),
    };

    final cleanExtra = extra == null ? null : _scrubMap(extra);
    return <String, dynamic>{
      'event_id': eventId,
      'timestamp': DateTime.now().toUtc().millisecondsSinceEpoch / 1000.0,
      'platform': 'other',
      'level': level,
      'environment': _environment,
      'release': _release,
      'tags': tags,
      if (cleanExtra != null && cleanExtra.isNotEmpty) 'extra': cleanExtra,
      if (_breadcrumbs.isNotEmpty)
        'breadcrumbs': <String, dynamic>{
          'values': _breadcrumbs.map((b) => b.toJson()).toList(growable: false),
        },
    };
  }

  static Future<void> _sendEnvelope(
    ParsedSentryDsn parsed,
    String eventId,
    Map<String, dynamic> eventPayload,
  ) async {
    try {
      final client = _dio ??= Dio(
        BaseOptions(
          connectTimeout: const Duration(seconds: 4),
          receiveTimeout: const Duration(seconds: 4),
          sendTimeout: const Duration(seconds: 4),
        ),
      );
      final envelopeHeader = jsonEncode(<String, dynamic>{
        'event_id': eventId,
        'sent_at': DateTime.now().toUtc().toIso8601String(),
        'dsn': parsed.dsn,
        'sdk': <String, String>{'name': 'retail.flutter', 'version': '1.0.0'},
      });
      final itemHeader = jsonEncode(<String, String>{
        'type': 'event',
        'content_type': 'application/json',
      });
      final body = '$envelopeHeader\n$itemHeader\n${jsonEncode(eventPayload)}';
      await client.post<void>(
        parsed.envelopeUrl,
        data: body,
        options: Options(
          headers: <String, String>{
            'Content-Type': 'application/x-sentry-envelope',
            'X-Sentry-Auth':
                'Sentry sentry_version=7, sentry_key=${parsed.publicKey}, sentry_client=retail.flutter/1.0.0',
          },
        ),
      );
    } catch (_) {
      // Telemetry failures must never disrupt shopping flows.
    }
  }

  static List<Map<String, dynamic>> _parseFrames(StackTrace? stackTrace) {
    if (stackTrace == null) return const [];
    final lines = stackTrace
        .toString()
        .split('\n')
        .where((l) => l.trim().isNotEmpty)
        .take(25)
        .toList();
    return lines
        .map(
          (line) => <String, dynamic>{
            'function': _truncate(scrubPii(line.trim()), 256),
          },
        )
        .toList()
        .reversed
        .toList(growable: false);
  }

  static String _generateEventId() {
    final buffer = StringBuffer();
    for (var i = 0; i < 32; i++) {
      buffer.write(_random.nextInt(16).toRadixString(16));
    }
    return buffer.toString();
  }

  static String _truncate(String input, int maxLen) =>
      input.length <= maxLen ? input : input.substring(0, maxLen);

  static Map<String, dynamic> _scrubMap(Map<String, dynamic> map, [int depth = 0]) {
    if (depth > 4) return const <String, dynamic>{'_truncated': true};
    final out = <String, dynamic>{};
    map.forEach((key, value) {
      if (_redactKeyRe.hasMatch(key)) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = _scrubValue(value, depth + 1);
      }
    });
    return out;
  }

  static dynamic _scrubValue(dynamic value, int depth) {
    if (depth > 4) return '[MAX_DEPTH]';
    if (value == null || value is num || value is bool) return value;
    if (value is String) return _truncate(scrubPii(value), 512);
    if (value is Map) {
      final casted = <String, dynamic>{};
      value.forEach((k, v) => casted[k.toString()] = v);
      return _scrubMap(casted, depth);
    }
    if (value is Iterable) {
      return value.take(20).map((e) => _scrubValue(e, depth + 1)).toList();
    }
    return _truncate(scrubPii(value.toString()), 512);
  }

  @visibleForTesting
  static void resetForTesting() {
    _breadcrumbs.clear();
    _storeSlug = null;
    _dsn = _envDsn;
    _appName = 'user-app';
    _release = _envRelease;
    _environment = _envName;
    _dio = null;
  }
}
