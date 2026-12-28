import 'dart:typed_data';
import 'package:dio/dio.dart';
import 'driver_error_humanizer.dart';
import 'models.dart';

class DriverApiException implements Exception {
  const DriverApiException({
    required this.message,
    this.code = 'api.error',
    this.statusCode,
    this.isNetworkError = false,
  });

  final String message;
  final String code;
  final int? statusCode;
  final bool isNetworkError;

  @override
  String toString() => 'DriverApiException($code, $statusCode): $message';
}

/// Abstract API client contract matching 100% of real SelfX Driver backend endpoints.
abstract class DriverApiClient {
  String get baseUrl;
  String? get token;
  void Function()? onUnauthorized;

  void configure({String? baseUrl, String? token});
  String resolveMediaUrl(String? rawPath);

  Future<DriverPortalAuthConfig> getPortalAuthConfig({String? storeSlug});
  Future<MapsConfig> getPublicMapsConfig();

  Future<OtpRequestResult> requestMobileOtp({
    required String mobile,
    String? storeSlug,
  });
  Future<DriverAuthResult> verifyMobileOtp({
    required String mobile,
    required String otp,
    String? storeSlug,
  });
  Future<DriverAuthResult> loginEmailPassword({
    required String email,
    required String password,
    String? storeSlug,
  });

  Future<void> logout();
  Future<DriverProfile> getMe();
  Future<String?> refreshToken();
  Future<DriverFeed> getFeed();
  Future<bool> setAvailability(bool isOnline);

  Future<Map<String, dynamic>> sendLocation({
    required double lat,
    required double lng,
    double? heading,
    double? speed,
    double? accuracyM,
    int? batteryPct,
    String? tripId,
    String? orderId,
  });

  Future<Map<String, dynamic>> acceptOrder(
    String orderId, {
    String? idempotencyKey,
  });
  Future<Map<String, dynamic>> updateOrderStatus(
    String orderId, {
    required String status,
    String? otp,
    String? note,
    String? proofPhotoUrl,
    int? codCollectedPaise,
    String? idempotencyKey,
  });

  Future<String> uploadProofPhoto(
    String orderId, {
    required Uint8List bytes,
    required String filename,
  });

  Future<List<DeliveryMessage>> getOrderMessages(String orderId);
  Future<List<DeliveryMessage>> sendOrderMessage(String orderId, String body);

  /// Initiates a masked branded Click-to-Call session to reach the customer
  /// (`POST /api/v1/driver-pwa/orders/{orderId}/call-customer`).
  Future<MaskedCallResult> initiateMaskedCustomerCall(String orderId);

  Future<DriverSettingsPayload> updateSettings(DriverSettingsPayload settings);

  Future<void> registerPushToken({
    required String token,
    required String platform,
    List<String>? topics,
  });
  Future<void> unregisterPushToken({required String token});

  Future<LedgerPage> getLedger({
    int page = 1,
    int perPage = 25,
    String? type,
  });

  Future<List<FleetTrip>> getFleetTrips();
  Future<FleetStopUpdateResult> updateFleetStopStatus(
    String tripId,
    String stopId, {
    required String status,
    String? podPhotoUrl,
    String? notes,
    String? otp,
    String? idempotencyKey,
  });

  Future<DirectionsResult> getDirections({
    required double originLat,
    required double originLng,
    required List<RoutePoint> stops,
    bool optimize = false,
  });
}

/// Production Dio implementation with `X-Driver-Token` auth, 401 handling,
/// relative asset URL resolution, and multipart POD uploads.
class DioDriverApiClient implements DriverApiClient {
  static const String defaultBaseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: 'https://retail.sirixo.com',
  );

  DioDriverApiClient({
    String baseUrl = defaultBaseUrl,
    String? token,
    this.onUnauthorized,
    Dio? dio,
  })  : _baseUrl = _normalizeBaseUrl(baseUrl),
        _dio = dio ??
            Dio(
              BaseOptions(
                connectTimeout: const Duration(seconds: 12),
                receiveTimeout: const Duration(seconds: 20),
                sendTimeout: const Duration(seconds: 20),
                headers: const {
                  'Accept': 'application/json',
                  'Content-Type': 'application/json',
                },
              ),
            ) {
    _token = token;
    _dio.options.baseUrl = '$_baseUrl/api/v1';
    _dio.interceptors.add(
      InterceptorsWrapper(
        onRequest: (options, handler) {
          options.baseUrl = '$_baseUrl/api/v1';
          final isPublic = options.path.startsWith('/public/') ||
              options.path == '/driver-pwa/auth';
          if (!isPublic && _token != null && _token!.isNotEmpty) {
            options.headers['X-Driver-Token'] = _token;
          } else {
            options.headers.remove('X-Driver-Token');
          }
          handler.next(options);
        },
        onError: (err, handler) {
          final status = err.response?.statusCode;
          final path = err.requestOptions.path;
          final isExemptEndpoint = path == '/driver-pwa/auth' ||
              path == '/driver-pwa/logout' ||
              path == '/driver-pwa/push-tokens' ||
              path.startsWith('/public/');
          final sentToken =
              err.requestOptions.headers['X-Driver-Token']?.toString();
          final matchesActiveToken = _token != null &&
              _token!.isNotEmpty &&
              sentToken != null &&
              sentToken == _token;
          if (status == 401 && !isExemptEndpoint && matchesActiveToken) {
            onUnauthorized?.call();
          }
          handler.next(err);
        },
      ),
    );
  }

  final Dio _dio;
  String _baseUrl;
  String? _token;

  @override
  void Function()? onUnauthorized;

  @override
  String get baseUrl => _baseUrl;

  @override
  String? get token => _token;

  static String _normalizeBaseUrl(String raw) {
    var cleaned = raw.trim();
    if (cleaned.isEmpty) cleaned = defaultBaseUrl;
    while (cleaned.endsWith('/')) {
      cleaned = cleaned.substring(0, cleaned.length - 1);
    }
    if (cleaned.endsWith('/api/v1')) {
      cleaned = cleaned.substring(0, cleaned.length - 7);
    }
    return cleaned;
  }

  @override
  void configure({String? baseUrl, String? token}) {
    if (baseUrl != null && baseUrl.trim().isNotEmpty) {
      _baseUrl = _normalizeBaseUrl(baseUrl);
      _dio.options.baseUrl = '$_baseUrl/api/v1';
    }
    if (token != null) {
      _token = token.trim().isEmpty ? null : token.trim();
    }
  }

  void clearToken() {
    _token = null;
  }

  @override
  String resolveMediaUrl(String? rawPath) {
    if (rawPath == null || rawPath.trim().isEmpty) return '';
    final trimmed = rawPath.trim();
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      return trimmed;
    }
    if (trimmed.startsWith('/')) {
      return '$_baseUrl$trimmed';
    }
    return '$_baseUrl/$trimmed';
  }

  Map<String, dynamic> _unwrapMap(dynamic raw) {
    if (raw is Map<String, dynamic>) {
      if (raw['data'] is Map<String, dynamic>) {
        return raw['data'] as Map<String, dynamic>;
      }
      if (raw['data'] is Map) {
        return (raw['data'] as Map)
            .map((k, v) => MapEntry(k.toString(), v));
      }
      return raw;
    }
    if (raw is Map) {
      final map = raw.map((k, v) => MapEntry(k.toString(), v));
      if (map['data'] is Map) {
        return (map['data'] as Map).map((k, v) => MapEntry(k.toString(), v));
      }
      return map;
    }
    return const <String, dynamic>{};
  }

  DriverApiException _translateError(Object error) {
    if (error is DriverApiException) return error;
    if (error is DioException) {
      final isNet = error.type == DioExceptionType.connectionError ||
          error.type == DioExceptionType.connectionTimeout ||
          error.type == DioExceptionType.sendTimeout ||
          error.type == DioExceptionType.receiveTimeout;
      final status = error.response?.statusCode;
      final body = error.response?.data;
      if (body is Map) {
        final errBlock = body['error'];
        if (errBlock is Map) {
          final detailMessage = _extractFirstDetailMessage(errBlock['details']);
          final baseMsg = errBlock['message']?.toString();
          final message = (detailMessage != null &&
                  (baseMsg == null ||
                      baseMsg.isEmpty ||
                      baseMsg.toLowerCase().contains('highlighted fields')))
              ? detailMessage
              : (baseMsg ?? detailMessage);
          if (message != null && message.isNotEmpty) {
            return DriverApiException(
              message: message,
              code: (errBlock['code'] ?? 'api.error').toString(),
              statusCode: status,
              isNetworkError: isNet,
            );
          }
        }
        final topErrors = _extractFirstDetailMessage(body['errors']);
        if (topErrors != null && topErrors.isNotEmpty) {
          return DriverApiException(
            message: topErrors,
            code: 'validation.error',
            statusCode: status,
            isNetworkError: isNet,
          );
        }
        if (body['message'] != null) {
          return DriverApiException(
            message: body['message'].toString(),
            code: 'api.error',
            statusCode: status,
            isNetworkError: isNet,
          );
        }
      }
      if (isNet) {
        return const DriverApiException(
          message: 'No internet connection. Check your signal and try again.',
          code: 'network.offline',
          isNetworkError: true,
        );
      }
      return DriverApiException(
        message: DriverErrorHumanizer.humanize(
          error,
          fallback: 'Request failed. Please try again.',
        ),
        code: 'api.http_error',
        statusCode: status,
      );
    }
    return DriverApiException(
      message: DriverErrorHumanizer.humanize(error),
    );
  }

  String? _extractFirstDetailMessage(dynamic details) {
    if (details is Map) {
      for (final val in details.values) {
        if (val is List && val.isNotEmpty) {
          final first = val.first?.toString().trim();
          if (first != null && first.isNotEmpty) return first;
        } else if (val is String && val.trim().isNotEmpty) {
          return val.trim();
        }
      }
    }
    return null;
  }

  Future<T> _guard<T>(Future<T> Function() fn) async {
    try {
      return await fn();
    } catch (e) {
      throw _translateError(e);
    }
  }

  @override
  Future<DriverPortalAuthConfig> getPortalAuthConfig({String? storeSlug}) {
    return _guard(() async {
      final res = await _dio.get<dynamic>(
        '/public/portals/auth-config',
        queryParameters: {
          if (storeSlug != null && storeSlug.trim().isNotEmpty)
            'store_slug': storeSlug.trim(),
        },
      );
      return DriverPortalAuthConfig.fromJson(
        _unwrapMap(res.data),
        storeSlug: storeSlug,
      );
    });
  }

  @override
  Future<MapsConfig> getPublicMapsConfig() {
    return _guard(() async {
      final res = await _dio.get<dynamic>('/public/maps');
      return MapsConfig.fromJson(_unwrapMap(res.data));
    });
  }

  @override
  Future<OtpRequestResult> requestMobileOtp({
    required String mobile,
    String? storeSlug,
  }) {
    return _guard(() async {
      final res = await _dio.post<dynamic>(
        '/public/portals/otp/request',
        data: {
          'portal': 'driver',
          'identifier': mobile.trim(),
          if (storeSlug != null && storeSlug.trim().isNotEmpty)
            'store_slug': storeSlug.trim(),
        },
      );
      return OtpRequestResult.fromJson(_unwrapMap(res.data));
    });
  }

  @override
  Future<DriverAuthResult> verifyMobileOtp({
    required String mobile,
    required String otp,
    String? storeSlug,
  }) {
    return _guard(() async {
      final res = await _dio.post<dynamic>(
        '/public/portals/otp/verify',
        data: {
          'portal': 'driver',
          'identifier': mobile.trim(),
          'otp': otp.trim(),
          if (storeSlug != null && storeSlug.trim().isNotEmpty)
            'store_slug': storeSlug.trim(),
        },
      );
      final parsed = DriverAuthResult.fromJson(_unwrapMap(res.data));
      if (parsed.token.isEmpty) {
        throw const DriverApiException(
          message: 'Server did not return a driver session token.',
          code: 'auth.missing_token',
        );
      }
      _token = parsed.token;
      return parsed;
    });
  }

  @override
  Future<DriverAuthResult> loginEmailPassword({
    required String email,
    required String password,
    String? storeSlug,
  }) {
    return _guard(() async {
      final res = await _dio.post<dynamic>(
        '/driver-pwa/auth',
        data: {
          'email': email.trim(),
          'password': password,
          if (storeSlug != null && storeSlug.trim().isNotEmpty)
            'store_slug': storeSlug.trim(),
        },
      );
      final parsed = DriverAuthResult.fromJson(_unwrapMap(res.data));
      if (parsed.token.isEmpty) {
        throw const DriverApiException(
          message: 'Server did not return a driver session token.',
          code: 'auth.missing_token',
        );
      }
      _token = parsed.token;
      return parsed;
    });
  }

  @override
  Future<void> logout() {
    return _guard(() async {
      try {
        await _dio.post<dynamic>('/driver-pwa/logout');
      } finally {
        _token = null;
      }
    });
  }

  @override
  Future<DriverProfile> getMe() {
    return _guard(() async {
      final res = await _dio.get<dynamic>('/driver-pwa/me');
      final map = _unwrapMap(res.data);
      final driverMap = map['driver'] is Map
          ? (map['driver'] as Map).map((k, v) => MapEntry(k.toString(), v))
          : map;
      return DriverProfile.fromJson(driverMap);
    });
  }

  @override
  Future<String?> refreshToken() {
    return _guard(() async {
      final res = await _dio.post<dynamic>('/driver-pwa/token/refresh');
      final map = _unwrapMap(res.data);
      final next = (map['driver_token'] ?? map['token'])?.toString();
      if (next != null && next.isNotEmpty) {
        _token = next;
        return next;
      }
      return null;
    });
  }

  @override
  Future<DriverFeed> getFeed() {
    return _guard(() async {
      final res = await _dio.get<dynamic>('/driver-pwa/feed');
      return DriverFeed.fromJson(_unwrapMap(res.data));
    });
  }

  @override
  Future<bool> setAvailability(bool isOnline) {
    return _guard(() async {
      final res = await _dio.post<dynamic>(
        '/driver-pwa/availability',
        data: {'is_online': isOnline},
      );
      final map = _unwrapMap(res.data);
      return map['is_online'] == true || (map['is_online'] == null && isOnline);
    });
  }

  @override
  Future<Map<String, dynamic>> sendLocation({
    required double lat,
    required double lng,
    double? heading,
    double? speed,
    double? accuracyM,
    int? batteryPct,
    String? tripId,
    String? orderId,
  }) {
    return _guard(() async {
      final res = await _dio.post<dynamic>(
        '/driver-pwa/location',
        data: {
          'lat': lat,
          'lng': lng,
          'heading': ?heading,
          'speed': ?speed,
          'accuracy_m': ?accuracyM,
          'battery_pct': ?batteryPct,
          'trip_id': ?tripId,
          'order_id': ?orderId,
        },
      );
      return _unwrapMap(res.data);
    });
  }

  @override
  Future<Map<String, dynamic>> acceptOrder(
    String orderId, {
    String? idempotencyKey,
  }) {
    return _guard(() async {
      final res = await _dio.post<dynamic>(
        '/driver-pwa/orders/$orderId/accept',
        options: idempotencyKey != null && idempotencyKey.isNotEmpty
            ? Options(headers: {'Idempotency-Key': idempotencyKey})
            : null,
      );
      return _unwrapMap(res.data);
    });
  }

  @override
  Future<Map<String, dynamic>> updateOrderStatus(
    String orderId, {
    required String status,
    String? otp,
    String? note,
    String? proofPhotoUrl,
    int? codCollectedPaise,
    String? idempotencyKey,
  }) {
    return _guard(() async {
      final res = await _dio.post<dynamic>(
        '/driver-pwa/orders/$orderId/status',
        data: {
          'status': status,
          if (otp != null && otp.trim().isNotEmpty) 'otp': otp.trim(),
          if (note != null && note.trim().isNotEmpty) 'note': note.trim(),
          if (proofPhotoUrl != null && proofPhotoUrl.trim().isNotEmpty)
            'proof_photo_url': proofPhotoUrl.trim(),
          'cod_collected_paise': ?codCollectedPaise,
        },
        options: idempotencyKey != null && idempotencyKey.isNotEmpty
            ? Options(headers: {'Idempotency-Key': idempotencyKey})
            : null,
      );
      return _unwrapMap(res.data);
    });
  }

  @override
  Future<String> uploadProofPhoto(
    String orderId, {
    required Uint8List bytes,
    required String filename,
  }) {
    return _guard(() async {
      final formData = FormData.fromMap({
        'photo': MultipartFile.fromBytes(bytes, filename: filename),
      });
      final res = await _dio.post<dynamic>(
        '/driver-pwa/orders/$orderId/proof-photo',
        data: formData,
        options: Options(
          contentType: 'multipart/form-data',
          sendTimeout: const Duration(seconds: 60),
          receiveTimeout: const Duration(seconds: 60),
        ),
      );
      final map = _unwrapMap(res.data);
      final url = (map['proof_photo_url'] ?? map['url'] ?? '').toString();
      if (url.isEmpty) {
        throw const DriverApiException(
          message: 'Proof photo uploaded but no URL returned.',
          code: 'upload.empty_url',
        );
      }
      return url;
    });
  }

  @override
  Future<List<DeliveryMessage>> getOrderMessages(String orderId) {
    return _guard(() async {
      final res = await _dio.get<dynamic>('/driver-pwa/orders/$orderId/messages');
      final map = _unwrapMap(res.data);
      final list = map['messages'];
      if (list is List) {
        return list
            .whereType<Map>()
            .map((e) => DeliveryMessage.fromJson(
                  e.map((k, v) => MapEntry(k.toString(), v)),
                ))
            .toList();
      }
      return const [];
    });
  }

  @override
  Future<List<DeliveryMessage>> sendOrderMessage(String orderId, String body) {
    return _guard(() async {
      final res = await _dio.post<dynamic>(
        '/driver-pwa/orders/$orderId/messages',
        data: {'body': body.trim()},
      );
      final map = _unwrapMap(res.data);
      final list = map['messages'];
      if (list is List) {
        return list
            .whereType<Map>()
            .map((e) => DeliveryMessage.fromJson(
                  e.map((k, v) => MapEntry(k.toString(), v)),
                ))
            .toList();
      }
      return const [];
    });
  }

  @override
  Future<MaskedCallResult> initiateMaskedCustomerCall(String orderId) {
    return _guard(() async {
      final res = await _dio.post<dynamic>(
        '/driver-pwa/orders/$orderId/call-customer',
      );
      return MaskedCallResult.fromJson(_unwrapMap(res.data));
    });
  }

  @override
  Future<DriverSettingsPayload> updateSettings(DriverSettingsPayload settings) {
    return _guard(() async {
      final res = await _dio.put<dynamic>(
        '/driver-pwa/settings',
        data: settings.toJson(),
      );
      return DriverSettingsPayload.fromJson(_unwrapMap(res.data));
    });
  }

  @override
  Future<void> registerPushToken({
    required String token,
    required String platform,
    List<String>? topics,
  }) {
    return _guard(() async {
      await _dio.post<dynamic>(
        '/driver-pwa/push-tokens',
        data: {
          'token': token,
          'platform': platform,
          if (topics != null && topics.isNotEmpty) 'topics': topics,
        },
      );
    });
  }

  @override
  Future<void> unregisterPushToken({required String token}) {
    return _guard(() async {
      await _dio.delete<dynamic>(
        '/driver-pwa/push-tokens',
        data: {'token': token},
      );
    });
  }

  @override
  Future<LedgerPage> getLedger({
    int page = 1,
    int perPage = 25,
    String? type,
  }) {
    return _guard(() async {
      final res = await _dio.get<dynamic>(
        '/driver-pwa/ledger',
        queryParameters: {
          'page': page,
          'per_page': perPage,
          if (type != null && type.isNotEmpty && type != 'all') 'type': type,
        },
      );
      final raw = res.data;
      if (raw is Map<String, dynamic>) {
        final data = raw['data'];
        if (data is List) {
          // Envelope: { data: [...], summary: {...}, meta: {...} }
          return LedgerPage.fromJson({
            'rows': data,
            'summary': raw['summary'] ?? (raw['meta'] is Map ? raw['meta']['summary'] : null),
            'meta': raw['meta'],
          });
        }
        return LedgerPage.fromJson(_unwrapMap(raw));
      }
      return const LedgerPage();
    });
  }

  @override
  Future<List<FleetTrip>> getFleetTrips() {
    return _guard(() async {
      final res = await _dio.get<dynamic>('/driver-pwa/trips');
      final raw = res.data;
      List<dynamic> list = const [];
      if (raw is Map) {
        final data = raw['data'];
        if (data is List) {
          list = data;
        } else if (data is Map && data['trips'] is List) {
          list = data['trips'] as List<dynamic>;
        } else if (raw['trips'] is List) {
          list = raw['trips'] as List<dynamic>;
        }
      }
      return list
          .whereType<Map>()
          .map((e) => FleetTrip.fromJson(
                e.map((k, v) => MapEntry(k.toString(), v)),
              ))
          .toList();
    });
  }

  @override
  Future<FleetStopUpdateResult> updateFleetStopStatus(
    String tripId,
    String stopId, {
    required String status,
    String? podPhotoUrl,
    String? notes,
    String? otp,
    String? idempotencyKey,
  }) {
    return _guard(() async {
      final res = await _dio.post<dynamic>(
        '/driver-pwa/trips/$tripId/stops/$stopId/status',
        data: {
          'status': status,
          if (podPhotoUrl != null && podPhotoUrl.trim().isNotEmpty)
            'pod_photo_url': podPhotoUrl.trim(),
          if (notes != null && notes.trim().isNotEmpty) 'notes': notes.trim(),
          if (otp != null && otp.trim().isNotEmpty) 'otp': otp.trim(),
        },
        options: idempotencyKey != null && idempotencyKey.isNotEmpty
            ? Options(headers: {'Idempotency-Key': idempotencyKey})
            : null,
      );
      final map = _unwrapMap(res.data);
      final stopJson = map['stop'] is Map
          ? (map['stop'] as Map).map((k, v) => MapEntry(k.toString(), v))
          : map;
      final tripJson = map['trip'] is Map
          ? (map['trip'] as Map).map((k, v) => MapEntry(k.toString(), v))
          : null;
      return FleetStopUpdateResult(
        stop: FleetTripStop.fromJson(stopJson),
        trip: tripJson != null ? FleetTrip.fromJson(tripJson) : null,
      );
    });
  }

  @override
  Future<DirectionsResult> getDirections({
    required double originLat,
    required double originLng,
    required List<RoutePoint> stops,
    bool optimize = false,
  }) {
    return _guard(() async {
      final res = await _dio.post<dynamic>(
        '/driver-pwa/directions',
        data: {
          'origin_lat': originLat,
          'origin_lng': originLng,
          'stops': stops.map((s) => s.toJson()).toList(),
          'optimize': optimize,
        },
      );
      return DirectionsResult.fromJson(_unwrapMap(res.data));
    });
  }
}
