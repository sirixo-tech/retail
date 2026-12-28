import 'package:dio/dio.dart';
import 'api_client.dart';

/// Converts raw technical exceptions (`DioException`, `SocketException`,
/// `FormatException`, `Exception: ...`) into clear, calm driver-facing copy.
class DriverErrorHumanizer {
  DriverErrorHumanizer._();

  static final RegExp _techPrefixRe = RegExp(
    r'^(?:DriverApiException\([^)]*\):\s*|DioException\s*\[[^\]]*\]:\s*|Exception:\s*|FormatException:\s*|StateError:\s*|SocketException:\s*|ClientException:\s*|HandshakeException:\s*)',
    caseSensitive: false,
  );

  static String humanize(
    Object? error, {
    String fallback = 'Something went wrong. Please try again.',
  }) {
    if (error == null) return fallback;

    if (error is DriverApiException) {
      if (error.isNetworkError) {
        return 'No internet connection. Check your signal and try again.';
      }
      final status = error.statusCode;
      final cleaned = _cleanMessage(error.message);
      if (status == 401 &&
          (cleaned == null ||
              cleaned.toLowerCase().contains('token') ||
              cleaned.toLowerCase().contains('unauth'))) {
        return _statusFallback(401)!;
      }
      if (cleaned != null && !_looksTechnical(cleaned)) {
        return cleaned;
      }
      return _statusFallback(status) ?? fallback;
    }

    if (error is DioException) {
      if (error.type == DioExceptionType.connectionError ||
          error.type == DioExceptionType.connectionTimeout ||
          error.type == DioExceptionType.sendTimeout ||
          error.type == DioExceptionType.receiveTimeout) {
        return 'No internet connection. Check your signal and try again.';
      }
      final status = error.response?.statusCode;
      final statusMsg = _statusFallback(status);
      if (statusMsg != null) return statusMsg;
      return fallback;
    }

    final raw = error.toString().trim();
    if (raw.isEmpty) return fallback;

    final lower = raw.toLowerCase();
    if (lower.contains('socketexception') ||
        lower.contains('failed host lookup') ||
        lower.contains('network is unreachable') ||
        lower.contains('connection refused') ||
        lower.contains('connection reset') ||
        lower.contains('connection closed') ||
        lower.contains('timed out') ||
        lower.contains('timeoutexception')) {
      return 'No internet connection. Check your signal and try again.';
    }
    if (lower.contains('handshakeexception') || lower.contains('certificate')) {
      return 'Secure connection could not be verified. Please try again shortly.';
    }
    if (lower.contains('formatexception') ||
        lower.contains('type \'null\' is not a subtype') ||
        lower.contains('rangeerror') ||
        lower.contains('nosuchmethoderror')) {
      return 'We received an unexpected response from the server. Please try again.';
    }

    final cleaned = _cleanMessage(raw);
    if (cleaned == null || _looksTechnical(cleaned)) {
      return fallback;
    }
    return cleaned;
  }

  static String? _statusFallback(int? status) {
    if (status == null) return null;
    if (status == 401) {
      return 'Your driver session expired. Please sign in again.';
    }
    if (status == 403) {
      return 'You do not have permission for this action.';
    }
    if (status == 404) {
      return 'This item is no longer available. Pull to refresh.';
    }
    if (status == 408) {
      return 'The request timed out. Please try again.';
    }
    if (status == 429) {
      return 'Too many requests. Please wait a moment and try again.';
    }
    if (status >= 500) {
      return 'Store server is temporarily busy. Please try again shortly.';
    }
    return null;
  }

  static String? _cleanMessage(String raw) {
    var out = raw.trim();
    if (out.isEmpty) return null;
    // Strip repeated technical prefixes like "Exception: DioException [...]: ..."
    for (var i = 0; i < 3; i++) {
      final next = out.replaceFirst(_techPrefixRe, '').trim();
      if (next == out) break;
      out = next;
    }
    // Truncate stack traces or multi-line exception dumps to the first readable line.
    if (out.contains('\n')) {
      out = out.split('\n').first.trim();
    }
    return out.isEmpty ? null : out;
  }

  static bool _looksTechnical(String text) {
    final lower = text.toLowerCase();
    return lower.contains('dioexception') ||
        lower.contains('socketexception') ||
        lower.contains('clientexception') ||
        lower.contains('formatexception') ||
        lower.contains('xmlhttprequest') ||
        lower.contains('httpstatus') ||
        lower.contains('status code of ') ||
        lower.contains('bad response') ||
        lower.contains('requestoptions') ||
        lower.contains('package:') ||
        lower.contains('dart:');
  }
}
