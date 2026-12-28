import 'package:dio/dio.dart';

/// Strips technical Dart/Dio/Platform exception prefixes, stack fragments,
/// and internal server URLs so shoppers always see calm, actionable copy.
class UserErrorHumanizer {
  UserErrorHumanizer._();

  static final RegExp _urlRe = RegExp(r'https?://[^\s\)\],]+', caseSensitive: false);
  static final RegExp _prefixRe = RegExp(
    r'^(?:ApiException|FormatException|SocketException|HttpException|HandshakeException|PlatformException|DioException(?:\s*\[[^\]]*\])?|Exception|Error)\s*:\s*',
    caseSensitive: false,
  );

  static String humanize(
    Object? error, {
    String fallback = 'Something went wrong. Please try again.',
  }) {
    if (error == null) return fallback;

    if (error is DioException) {
      final status = error.response?.statusCode;
      final serverMsg = _extractServerMessage(error.response?.data);
      if (serverMsg != null && serverMsg.isNotEmpty) {
        return _cleanText(serverMsg, fallback: fallback);
      }
      if (error.type == DioExceptionType.connectionTimeout ||
          error.type == DioExceptionType.receiveTimeout ||
          error.type == DioExceptionType.sendTimeout) {
        return 'The request timed out. Please check your internet connection and try again.';
      }
      if (error.type == DioExceptionType.connectionError) {
        return 'Unable to connect right now. Please check your internet connection and try again.';
      }
      if (error.type == DioExceptionType.cancel) {
        return 'The request was cancelled. Please try again.';
      }
      if (status != null) {
        if (status == 401) {
          return 'Your session has expired. Please sign in again.';
        }
        if (status == 403) {
          return 'You do not have permission to perform this action.';
        }
        if (status == 404) {
          return 'We could not find what you were looking for.';
        }
        if (status == 429) {
          return 'Too many requests right now. Please wait a moment and try again.';
        }
        if (status >= 500) {
          return 'Our servers are briefly busy. Please try again in a moment.';
        }
      }
      return fallback;
    }

    return _cleanText(error.toString(), fallback: fallback);
  }

  static String? _extractServerMessage(dynamic data) {
    if (data is Map) {
      final map = Map<String, dynamic>.from(data);
      final errObj = map['error'];
      if (errObj is Map && errObj['message'] != null) {
        return errObj['message'].toString().trim();
      }
      if (map['message'] != null) {
        return map['message'].toString().trim();
      }
      final errors = map['errors'];
      if (errors is Map && errors.isNotEmpty) {
        final first = errors.values.first;
        if (first is List && first.isNotEmpty) {
          return first.first.toString().trim();
        }
      }
    }
    return null;
  }

  static String _cleanText(String raw, {required String fallback}) {
    var text = raw.trim();
    if (text.isEmpty) return fallback;

    // Repeatedly strip known technical exception prefixes
    for (var i = 0; i < 3; i++) {
      final next = text.replaceFirst(_prefixRe, '').trim();
      if (next == text) break;
      text = next;
    }

    final lower = text.toLowerCase();

    // Detect raw platform / serialization / network jargon and map cleanly
    if (lower.contains('socketexception') ||
        lower.contains('failed host lookup') ||
        lower.contains('network is unreachable') ||
        lower.contains('connection refused') ||
        lower.contains('connection reset') ||
        lower.contains('cannot reach server')) {
      return 'Unable to connect right now. Please check your internet connection and try again.';
    }
    if (lower.contains('timed out') || lower.contains('timeoutexception')) {
      return 'The request timed out. Please check your internet connection and try again.';
    }
    if (lower.contains('handshakeexception') || lower.contains('certificate')) {
      return 'Could not establish a secure connection. Please try again shortly.';
    }
    if (lower.contains('formatexception') ||
        lower.contains('unexpected character') ||
        lower.contains('type \'null\' is not a subtype') ||
        lower.contains('nosuchmethoderror') ||
        lower.contains('rangeerror') ||
        lower.contains('stateerror') ||
        lower.contains('dioexception') ||
        lower.contains('platformexception') ||
        lower.contains('pigeon')) {
      return fallback;
    }

    // Strip any leaked internal server URLs
    text = text.replaceAll(_urlRe, 'the server').trim();
    text = text.replaceAll(RegExp(r'\s{2,}'), ' ').trim();

    if (text.isEmpty || text.length > 220) {
      return fallback;
    }
    return text;
  }
}
