import 'dart:convert';
import 'package:dio/dio.dart';
import 'package:uuid/uuid.dart';
import '../core/brand_config.dart';
import '../core/formatters.dart';
import '../core/models.dart';

class PosApiException implements Exception {
  final String message;
  final String? code;
  final int? statusCode;
  final bool isNetworkError;
  final Map<String, dynamic> details;

  const PosApiException(
    this.message, {
    this.code,
    this.statusCode,
    this.isNetworkError = false,
    this.details = const {},
  });

  bool get isPinRequired => statusCode == 401 && code == 'auth.pin_required';
  bool get isFeatureDisabled => statusCode == 403 && code == 'feature.disabled';
  bool get isExpiredBatchOnly => code == 'conflict.expired_batch_only';
  bool get isBatchRecalled => code == 'batch.recalled';

  /// Human-friendly error message surfacing actionable cashier guidance for
  /// Batch/FEFO blocks (`conflict.expired_batch_only`, `batch.recalled`) and
  /// platform feature flags (`403 feature.disabled`).
  String get cashierDisplayMessage {
    if (isFeatureDisabled) {
      return message.isNotEmpty
          ? message
          : 'This feature is currently disabled for this workspace by platform administration.';
    }
    if (isExpiredBatchOnly) {
      return message.isNotEmpty
          ? 'Expired Batch Block: $message'
          : 'Only expired stock batches remain for an item in this cart. Remove the item or receive fresh stock.';
    }
    if (isBatchRecalled) {
      return message.isNotEmpty
          ? 'Recalled Batch Block: $message'
          : 'The selected batch has been recalled and cannot be sold. Choose another active batch.';
    }
    return message;
  }

  @override
  String toString() => message;
}

class PosApiClient {
  static const Uuid _uuid = Uuid();
  static final RegExp _storePathRegex = RegExp(r'/stores/([^/?#]+)');

  final String baseUrl;
  String? _token;
  String? _storeId;
  DateTime? _tokenExpiresAt;
  bool _isPairedTerminal = false;
  void Function(String newToken, DateTime? expiresAt)? onTokenRefreshed;
  void Function()? onSessionExpired;
  Future<String?>? _refreshInFlight;
  late final Dio _dio;

  PosApiClient({
    required String baseUrl,
    String? token,
    String? storeId,
    DateTime? tokenExpiresAt,
    bool isPairedTerminal = false,
    this.onTokenRefreshed,
    this.onSessionExpired,
    Dio? dio,
  }) : baseUrl = BrandConfig.normalizeBaseUrl(baseUrl) {
    _token = token;
    _storeId = storeId;
    _tokenExpiresAt = tokenExpiresAt;
    _isPairedTerminal = isPairedTerminal;
    _dio = dio ??
        Dio(BaseOptions(
          baseUrl: '${this.baseUrl}/api/v1',
          connectTimeout: const Duration(seconds: 12),
          receiveTimeout: const Duration(seconds: 20),
          headers: {
            'Accept': 'application/json',
            'Content-Type': 'application/json',
          },
        ));
    _dio.interceptors.add(InterceptorsWrapper(
      onRequest: (options, handler) {
        if (_token != null && _token!.isNotEmpty) {
          options.headers['Authorization'] = 'Bearer $_token';
        }
        final existingStoreHeader = options.headers['X-Store-Id']?.toString();
        if (existingStoreHeader == null || existingStoreHeader.isEmpty) {
          final resolvedStore = _resolveStoreIdForRequest(options);
          if (resolvedStore != null && resolvedStore.isNotEmpty) {
            options.headers['X-Store-Id'] = resolvedStore;
          }
        }
        handler.next(options);
      },
    ));
  }

  void close() {
    _dio.close();
  }

  String? _resolveStoreIdForRequest(RequestOptions options) {
    final pathMatch = _storePathRegex.firstMatch(options.path);
    if (pathMatch != null && pathMatch.group(1) != null && pathMatch.group(1)!.isNotEmpty) {
      return pathMatch.group(1)!;
    }
    final qStore = options.queryParameters['store_id']?.toString().trim();
    if (qStore != null && qStore.isNotEmpty) return qStore;
    if (options.data is Map) {
      final dStore = (options.data as Map)['store_id']?.toString().trim();
      if (dStore != null && dStore.isNotEmpty) return dStore;
    }
    return _storeId;
  }

  String? get currentToken => _token;
  String? get currentStoreId => _storeId;
  bool get isPairedTerminal => _isPairedTerminal;
  DateTime? get tokenExpiresAt => _tokenExpiresAt;

  void setToken(String? token, {DateTime? expiresAt, bool? isPairedTerminal}) {
    _token = token;
    if (expiresAt != null) _tokenExpiresAt = expiresAt;
    if (isPairedTerminal != null) _isPairedTerminal = isPairedTerminal;
  }

  void setStoreId(String? storeId) {
    _storeId = storeId;
  }

  bool get _shouldProactivelyRefresh {
    if (_token == null || _token!.isEmpty) return false;
    final exp = _tokenExpiresAt;
    if (exp == null) return false;
    final remaining = exp.toUtc().difference(DateTime.now().toUtc());
    return !remaining.isNegative && remaining <= const Duration(minutes: 15);
  }

  /// Rotates a staff Sanctum token (`POST /api/v1/auth/tokens/refresh`) or a
  /// paired `TerminalDevice` token (`POST /api/v1/pos/terminal/token/refresh`)
  /// using a single-flight lock so concurrent requests never double-rotate (`F-20`).
  Future<String?> refreshAccessToken() {
    if (_token == null || _token!.isEmpty) {
      return Future.value(null);
    }
    final existing = _refreshInFlight;
    if (existing != null) return existing;

    final completer = _performTokenRefresh();
    _refreshInFlight = completer;
    return completer.whenComplete(() {
      if (identical(_refreshInFlight, completer)) {
        _refreshInFlight = null;
      }
    });
  }

  Future<String?> _performTokenRefresh() async {
    final endpoint =
        _isPairedTerminal ? '/pos/terminal/token/refresh' : '/auth/tokens/refresh';
    try {
      final res = await _dio.post<dynamic>(
        endpoint,
        options: Options(extra: const {'skipAuthRefresh': true}),
      );
      final body = res.data;
      final data = (body is Map && body['data'] is Map)
          ? Map<String, dynamic>.from(body['data'] as Map)
          : (body is Map ? Map<String, dynamic>.from(body) : const <String, dynamic>{});
      final freshToken = data['token']?.toString().trim();
      if (freshToken == null || freshToken.isEmpty) return null;
      final nextExp = parseServerDateTime(
        data['expires_at'] ?? data['token_expires_at'],
        toLocal: false,
      );
      _token = freshToken;
      _tokenExpiresAt = nextExp;
      onTokenRefreshed?.call(freshToken, nextExp);
      return freshToken;
    } catch (_) {
      return null;
    }
  }

  /// Revokes the active staff Sanctum token on the backend (`F-36`).
  /// Calls `POST /api/v1/auth/logout` with graceful fallback to
  /// `POST /api/v1/auth/staff/logout`.
  Future<void> logout() async {
    if (_token == null || _token!.isEmpty) return;
    try {
      await _call(() => _dio.post('/auth/logout'), allowRefresh: false);
    } on PosApiException catch (e) {
      if (e.statusCode == 404 || e.statusCode == 405) {
        await _call(() => _dio.post('/auth/staff/logout'), allowRefresh: false);
        return;
      }
      rethrow;
    }
  }

  Future<Map<String, dynamic>> _call(
    Future<Response<dynamic>> Function() fn, {
    bool allowRefresh = true,
  }) async {
    if (allowRefresh && _shouldProactivelyRefresh) {
      await refreshAccessToken();
    }
    final tokenAtRequest = _token;
    try {
      final res = await fn();
      final body = res.data;
      if (body is Map<String, dynamic>) return body;
      return {'data': body};
    } on DioException catch (e) {
      final parsed = _toApiException(e);
      final canTryRefresh = allowRefresh &&
          parsed.statusCode == 401 &&
          parsed.code != 'auth.pin_required' &&
          tokenAtRequest != null &&
          tokenAtRequest.isNotEmpty;

      if (canTryRefresh) {
        // If another concurrent request already rotated the token, retry once with the fresh token.
        final refreshed = (_token != null &&
                _token!.isNotEmpty &&
                _token != tokenAtRequest)
            ? _token
            : await refreshAccessToken();
        if (refreshed != null && refreshed.isNotEmpty) {
          try {
            final retryRes = await fn();
            final retryBody = retryRes.data;
            if (retryBody is Map<String, dynamic>) return retryBody;
            return {'data': retryBody};
          } on DioException catch (retryErr) {
            final retryParsed = _toApiException(retryErr);
            if (retryParsed.statusCode == 401 &&
                retryParsed.code != 'auth.pin_required' &&
                _token == refreshed) {
              onSessionExpired?.call();
            }
            throw retryParsed;
          }
        }
        if (_token == tokenAtRequest) {
          onSessionExpired?.call();
        }
      }
      throw parsed;
    }
  }

  PosApiException _toApiException(DioException e) {
    final isNet = e.type == DioExceptionType.connectionTimeout ||
        e.type == DioExceptionType.receiveTimeout ||
        e.type == DioExceptionType.connectionError ||
        e.response == null;
    final data = e.response?.data;
    String msg = 'Request failed.';
    String? code;
    Map<String, dynamic> details = const {};
    if (data is Map) {
      final err = data['error'];
      if (err is Map) {
        msg = (err['message'] ?? msg).toString();
        code = err['code']?.toString();
        if (err['details'] is Map) {
          details = Map<String, dynamic>.from(err['details'] as Map);
        }
      } else if (data['errors'] is Map && (data['errors'] as Map).isNotEmpty) {
        final firstVal = (data['errors'] as Map).values.first;
        if (firstVal is List && firstVal.isNotEmpty) {
          msg = firstVal.first.toString();
        } else if (data['message'] != null) {
          msg = data['message'].toString();
        }
      } else if (data['message'] != null) {
        msg = data['message'].toString();
      }
      code ??= data['code']?.toString();
    } else if (isNet) {
      msg = 'Offline or server unreachable ($baseUrl).';
    }
    return PosApiException(
      msg,
      code: code,
      statusCode: e.response?.statusCode,
      isNetworkError: isNet,
      details: details,
    );
  }

  // ==================== AUTH & TERMINAL PAIRING ====================

  static const Map<String, dynamic> defaultPublicAuthMethods = {
    'email_password': true,
    'phone_otp': true,
    'allow_registration': true,
    'require_email_verification': false,
    'require_admin_approval': false,
  };

  /// Fetches Super Admin login & self-registration policies (`GET /api/v1/public/auth/methods`).
  /// Fails open to [defaultPublicAuthMethods] when offline or unreachable so POS startup is never blocked.
  Future<Map<String, dynamic>> fetchPublicAuthMethods() async {
    bool asBool(dynamic value, bool fallback) {
      if (value == null) return fallback;
      if (value is bool) return value;
      if (value is num) return value != 0;
      if (value is String) {
        final s = value.trim().toLowerCase();
        if (s == 'true' || s == '1' || s == 'yes') return true;
        if (s == 'false' || s == '0' || s == 'no') return false;
      }
      return fallback;
    }

    Map<String, dynamic> normalize(Map<String, dynamic> raw) {
      final data = raw['data'] is Map
          ? Map<String, dynamic>.from(raw['data'] as Map)
          : Map<String, dynamic>.from(raw);
      return {
        'email_password': asBool(data['email_password'], true),
        'phone_otp': asBool(data['phone_otp'], true),
        'allow_registration': asBool(data['allow_registration'], true),
        'require_email_verification':
            asBool(data['require_email_verification'], false),
        'require_admin_approval': asBool(data['require_admin_approval'], false),
      };
    }

    try {
      final json = await _call(
        () => _dio.get('/public/auth/methods'),
        allowRefresh: false,
      );
      return normalize(json);
    } on PosApiException catch (e) {
      if (e.statusCode == 404) {
        try {
          final fallback = await _call(
            () => _dio.get('/public/auth-methods'),
            allowRefresh: false,
          );
          return normalize(fallback);
        } catch (_) {}
      }
      return Map<String, dynamic>.from(defaultPublicAuthMethods);
    } catch (_) {
      return Map<String, dynamic>.from(defaultPublicAuthMethods);
    }
  }

  Future<Map<String, dynamic>> generatePairCode() async {
    final json = await _call(() => _dio.post('/public/terminal-pairings'));
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  Future<Map<String, dynamic>> claimPairToken({
    required String code,
    required String pollToken,
    required String deviceName,
  }) async {
    final json = await _call(() => _dio.post(
          '/public/terminal-pairings/claim',
          data: {
            'code': code,
            'poll_token': pollToken,
            'device_name': deviceName,
          },
        ));
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  Future<Map<String, dynamic>> directTokenLogin({
    required String identifier,
    required String password,
    required String deviceName,
    String? storeId,
  }) async {
    final json = await _call(
      () => _dio.post(
        '/public/pos/token-login',
        data: {
          'identifier': identifier,
          'password': password,
          'device_name': deviceName,
          if (storeId != null && storeId.isNotEmpty) 'store_id': storeId,
        },
      ),
      allowRefresh: false,
    );
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  Future<Map<String, dynamic>> requestPhoneOtp({
    required String phone,
    String purpose = 'staff',
    String? slug,
  }) async {
    final json = await _call(() => _dio.post(
          '/public/pos/phone/request',
          data: {
            'phone': phone,
            'purpose': purpose,
            if (slug != null && slug.isNotEmpty) 'slug': slug,
          },
        ));
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  Future<Map<String, dynamic>> verifyPhoneOtp({
    required String phone,
    required String code,
    String purpose = 'staff',
    String deviceName = 'SelfX POS Terminal',
    String? slug,
  }) async {
    final json = await _call(() => _dio.post(
          '/public/pos/phone/verify',
          data: {
            'phone': phone,
            'code': code,
            'purpose': purpose,
            'device_name': deviceName,
            if (slug != null && slug.isNotEmpty) 'slug': slug,
          },
        ));
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  Future<Map<String, dynamic>> registerTenant({
    required String businessName,
    required String ownerName,
    required String email,
    required String password,
    String? slug,
    String? phone,
    String? otp,
    String storeType = 'Supermarket & Grocery',
    bool seedDemo = true,
    String deviceName = 'SelfX POS Terminal',
  }) async {
    final json = await _call(() => _dio.post(
          '/public/pos/register-tenant',
          data: {
            'business_name': businessName,
            'owner_name': ownerName,
            'email': email,
            'password': password,
            if (slug != null && slug.isNotEmpty) 'slug': slug,
            if (phone != null && phone.isNotEmpty) 'phone': phone,
            if (otp != null && otp.isNotEmpty) 'otp': otp,
            'store_type': storeType,
            'seed_demo': seedDemo,
            'device_name': deviceName,
          },
        ));
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  Future<Map<String, dynamic>> seedDemoCatalog(
    String storeId, {
    String? storeType,
  }) async {
    final json = await _call(() => _dio.post(
          '/stores/$storeId/demo-seed',
          data: {
            if (storeType != null && storeType.isNotEmpty) 'store_type': storeType,
          },
        ));
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  Future<Map<String, dynamic>> staffPinLogin({
    required String pin,
    String? storeId,
    String? terminalId,
  }) async {
    final json = await _call(() => _dio.post(
          '/pos/staff-pin-login',
          data: {
            'pin': pin,
            'store_id': ?storeId,
            'terminal_id': ?terminalId,
          },
        ));
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  // ==================== BOOTSTRAP & REAL-TIME SYNC ====================

  Future<Map<String, dynamic>> bootstrap(String storeId) async {
    final json = await _call(() => _dio.get('/stores/$storeId/pos-bootstrap'));
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  Future<Map<String, dynamic>> syncPulse(String storeId) async {
    final json = await _call(() => _dio.get('/stores/$storeId/pos-sync-pulse'));
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  Future<({List<PosItem> items, bool hasMore, String? syncCursor, List<String> deletedIds})>
      fetchCatalogPage(
    String storeId, {
    int page = 1,
    int perPage = 250,
    String? updatedSince,
  }) async {
    final json = await _call(() => _dio.get(
          '/stores/$storeId/items',
          queryParameters: {
            'page': page,
            'per_page': perPage,
            if (updatedSince != null && updatedSince.isNotEmpty)
              'updated_since': updatedSince,
          },
        ));
    final list = (json['data'] as List? ?? const [])
        .map((e) => PosItem.fromJson(Map<String, dynamic>.from(e as Map)))
        .toList();
    final meta = json['meta'] is Map
        ? Map<String, dynamic>.from(json['meta'] as Map)
        : const <String, dynamic>{};
    return (
      items: list,
      hasMore: meta['has_more'] == true,
      syncCursor: meta['sync_cursor']?.toString(),
      deletedIds: (meta['deleted_ids'] as List? ?? const [])
          .map((e) => e.toString())
          .toList(),
    );
  }

  // ==================== SHIFTS ====================

  Future<PosShift?> currentShift(String storeId) async {
    final json = await _call(() => _dio.get('/stores/$storeId/shifts/current'));
    if (json['data'] == null) return null;
    return PosShift.fromJson(Map<String, dynamic>.from(json['data'] as Map));
  }

  Future<Map<String, dynamic>> openShift(
    String storeId, {
    required int openingCashPaise,
    String? terminalId,
  }) async {
    final json = await _call(() => _dio.post(
          '/stores/$storeId/shifts/open',
          data: {
            'opening_cash_paise': openingCashPaise,
            'terminal_id': ?terminalId,
          },
        ));
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  Future<Map<String, dynamic>> closeShift(
    String storeId, {
    required int actualCashPaise,
    List<Map<String, int>> denominations = const [],
    String? clientPrintMode,
    String? agentId,
    int? paperWidthMm,
  }) async {
    final json = await _call(() => _dio.post(
          '/stores/$storeId/shifts/close',
          data: {
            'actual_cash_paise': actualCashPaise,
            if (denominations.isNotEmpty) 'denominations': denominations,
            if (clientPrintMode != null && clientPrintMode.trim().isNotEmpty)
              'client_print_mode': clientPrintMode.trim(),
            if (agentId != null && agentId.trim().isNotEmpty)
              'agent_id': agentId.trim(),
            if (paperWidthMm != null && paperWidthMm > 0)
              'paper_width_mm': paperWidthMm,
          },
        ));
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  Future<void> recordCashMovement(
    String storeId, {
    required String kind, // 'in' | 'out'
    required int amountPaise,
    required String reason,
  }) async {
    await _call(() => _dio.post(
          '/stores/$storeId/shifts/cash',
          data: {
            'direction': kind,
            'amount_paise': amountPaise,
            'reason': reason,
          },
        ));
  }

  // ==================== CHECKOUT, COUPONS, DYNAMIC QR, OFFLINE SYNC ====================

  Future<PosAppliedCoupon> validateCoupon(
    String storeId, {
    required String code,
    required int subtotalPaise,
    String? customerId,
    List<Map<String, dynamic>>? lines,
  }) async {
    final json = await _call(() => _dio.post(
          '/stores/$storeId/pos/coupons/validate',
          data: {
            'code': code,
            'subtotal_paise': subtotalPaise,
            if (customerId != null && customerId.isNotEmpty)
              'customer_id': customerId,
            if (lines != null && lines.isNotEmpty) 'lines': lines,
          },
        ));
    final d = Map<String, dynamic>.from(json['data'] as Map);
    final rawFree = d['free_items'] is List ? d['free_items'] as List : const [];
    return PosAppliedCoupon(
      couponId: (d['coupon_id'] ?? d['promotion_id'] ?? '').toString(),
      code: (d['code'] ?? code).toString(),
      discountPaise: (d['discount_paise'] as num? ?? 0).round(),
      description: (d['description'] ?? '').toString(),
      kind: d['kind']?.toString(),
      freeItems: rawFree
          .whereType<Map>()
          .map((e) => PosFreeItem.fromJson(Map<String, dynamic>.from(e)))
          .toList(),
    );
  }

  /// Live POS cart quote evaluating auto-applied BOGO / Buy-X-Get-Y / Slab /
  /// Happy-Hour promotions, coupons, loyalty, and GST (`POST /stores/{store}/pos/quote`).
  Future<PosCartQuote> quotePosCart(
    String storeId, {
    required List<Map<String, dynamic>> lines,
    String? customerId,
    int? discountPaise,
    double? discountPercent,
    String? couponCode,
    int? loyaltyPoints,
    int? shippingPaise,
  }) async {
    final json = await _call(() => _dio.post(
          '/stores/$storeId/pos/quote',
          data: {
            'lines': lines,
            if (customerId != null && customerId.isNotEmpty)
              'customer_id': customerId,
            if (discountPaise != null && discountPaise > 0)
              'discount_paise': discountPaise,
            if (discountPercent != null && discountPercent > 0)
              'discount_percent': discountPercent,
            if (couponCode != null && couponCode.trim().isNotEmpty)
              'coupon_code': couponCode.trim(),
            if (loyaltyPoints != null && loyaltyPoints > 0)
              'loyalty_points': loyaltyPoints,
            if (shippingPaise != null && shippingPaise > 0)
              'shipping_paise': shippingPaise,
          },
        ));
    final d = json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
    return PosCartQuote.fromJson(d);
  }

  /// Verify a Gift Card / Store Credit Voucher code (+ optional 4-digit PIN)
  /// via `POST /api/v1/gift-cards/lookup`.
  Future<PosGiftCardLookupResult> lookupGiftCard(
    String code, {
    String? pin,
  }) async {
    final cleanCode = code.trim().toUpperCase();
    try {
      final json = await _call(() => _dio.post(
            '/gift-cards/lookup',
            data: {
              'code': cleanCode,
              if (pin != null && pin.trim().isNotEmpty) 'pin': pin.trim(),
            },
          ));
      final d = json['data'] is Map
          ? Map<String, dynamic>.from(json['data'] as Map)
          : Map<String, dynamic>.from(json);
      return PosGiftCardLookupResult.fromJson(d, fallbackCode: cleanCode);
    } on PosApiException catch (e) {
      if (e.statusCode == 422) {
        return PosGiftCardLookupResult(
          valid: false,
          code: cleanCode,
          requiresPin: e.details['requires_pin'] == true,
          error: e.message,
        );
      }
      rethrow;
    }
  }

  Future<Map<String, dynamic>> completeSale(
    String storeId,
    Map<String, dynamic> payload, {
    String? clientPrintMode,
    String? agentId,
    int? paperWidthMm,
    String? cashierPin,
    String? idempotencyKey,
  }) async {
    final body = Map<String, dynamic>.from(payload);
    if (clientPrintMode != null && clientPrintMode.trim().isNotEmpty) {
      body['client_print_mode'] = clientPrintMode.trim();
    }
    if (agentId != null && agentId.trim().isNotEmpty) {
      body['agent_id'] = agentId.trim();
    }
    if (paperWidthMm != null && paperWidthMm > 0) {
      body['paper_width_mm'] = paperWidthMm;
    }
    final resolvedKey = (idempotencyKey != null && idempotencyKey.trim().isNotEmpty)
        ? idempotencyKey.trim()
        : (body['client_uuid']?.toString().trim().isNotEmpty == true
            ? body['client_uuid'].toString().trim()
            : _uuid.v4());
    final json = await _call(() => _dio.post(
          '/stores/$storeId/sales',
          data: body,
          options: Options(headers: {
            'Idempotency-Key': resolvedKey,
            'X-Store-Id': storeId,
            if (cashierPin != null && cashierPin.trim().isNotEmpty)
              'X-Cashier-Pin': cashierPin.trim(),
          }),
        ));
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  /// Alias for [completeSale] preserving standard `createSale` naming with
  /// unified server printing options (`clientPrintMode`, `agentId`, `paperWidthMm`)
  /// and caller-held [idempotencyKey] support (`F-16`).
  Future<Map<String, dynamic>> createSale(
    String storeId,
    Map<String, dynamic> payload, {
    String? clientPrintMode,
    String? agentId,
    int? paperWidthMm,
    String? cashierPin,
    String? idempotencyKey,
  }) =>
      completeSale(
        storeId,
        payload,
        clientPrintMode: clientPrintMode,
        agentId: agentId,
        paperWidthMm: paperWidthMm,
        cashierPin: cashierPin,
        idempotencyKey: idempotencyKey,
      );

  Future<Map<String, dynamic>> syncOfflineSales(
    String storeId,
    List<Map<String, dynamic>> sales, {
    String? idempotencyKey,
  }) async {
    final key = (idempotencyKey != null && idempotencyKey.trim().isNotEmpty)
        ? idempotencyKey.trim()
        : 'sync-$storeId-${_uuid.v4()}';
    final json = await _call(() => _dio.post(
          '/stores/$storeId/sales/sync',
          data: {'sales': sales},
          options: Options(headers: {
            'Idempotency-Key': key,
            'X-Store-Id': storeId,
          }),
        ));
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  Future<Map<String, dynamic>> createDynamicUpiQr(
    String storeId, {
    required int amountPaise,
    String? orderRef,
  }) async {
    final json = await _call(() => _dio.post(
          '/stores/$storeId/pos/dynamic-qr',
          data: {
            'amount_paise': amountPaise,
            if (orderRef != null && orderRef.isNotEmpty) 'order_ref': orderRef,
          },
        ));
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  Future<Map<String, dynamic>> checkDynamicUpiStatus(
    String storeId,
    String transactionId, {
    String provider = 'phonepe',
  }) async {
    final json = await _call(
      () => _dio.get(
        '/stores/$storeId/pos/dynamic-qr/$transactionId/status',
        queryParameters: {'provider': provider},
      ),
    );
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  // ==================== CUSTOMERS ====================

  Future<List<PosCustomer>> searchCustomers(String query) async {
    final json = await _call(() => _dio.get(
          '/customers',
          queryParameters: {'q': query, 'per_page': 25},
        ));
    final raw = json['data'];
    final list = raw is List ? raw : (raw is Map && raw['items'] is List ? raw['items'] as List : const []);
    return list
        .map((e) => PosCustomer.fromJson(Map<String, dynamic>.from(e as Map)))
        .toList();
  }

  Future<PosCustomer> createCustomer({
    required String name,
    required String phone,
    String? email,
    String? gstin,
  }) async {
    final json = await _call(() => _dio.post(
          '/customers',
          data: {
            'name': name,
            'phone': phone,
            if (email != null && email.isNotEmpty) 'email': email,
            if (gstin != null && gstin.isNotEmpty) 'gstin': gstin,
          },
        ));
    return PosCustomer.fromJson(Map<String, dynamic>.from(json['data'] as Map));
  }

  // ==================== TERMINALS, ORDERS, REPORTS & SALES ====================

  Future<List<PosTerminal>> fetchTerminals(String storeId, {String kind = 'pos'}) async {
    final json = await _call(() => _dio.get(
          '/stores/$storeId/terminals',
          queryParameters: {'kind': kind},
        ));
    final d = json['data'];
    final raw = (d is Map && d['pos_terminals'] is List)
        ? d['pos_terminals'] as List
        : (d is Map && d['terminals'] is List ? d['terminals'] as List : const []);
    return raw
        .map((e) => PosTerminal.fromJson(Map<String, dynamic>.from(e as Map)))
        .toList();
  }

  Future<Map<String, dynamic>> verifyTerminalPin(
    String storeId,
    String terminalId,
    String pin,
  ) async {
    final json = await _call(() => _dio.post(
          '/stores/$storeId/terminals/$terminalId/verify-pin',
          data: {'pin': pin},
        ));
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  Future<Map<String, dynamic>> sendTerminalHeartbeat(
    String terminalId, {
    String? appVersion,
    String? platform,
    bool? printerOnline,
  }) async {
    final json = await _call(() => _dio.post(
          '/pos/terminals/$terminalId/heartbeat',
          data: {
            if (appVersion != null && appVersion.isNotEmpty) 'app_version': appVersion,
            if (platform != null && platform.isNotEmpty) 'platform': platform,
            'printer_online': ?printerOnline,
          },
        ));
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : const {};
  }

  Future<Map<String, dynamic>> unpairTerminalFromDevice(
    String terminalId, {
    String? deviceName,
    String? platform,
    String? appVersion,
    String? reason,
  }) async {
    final json = await _call(() => _dio.post(
          '/pos/terminals/$terminalId/unpair-device',
          data: {
            if (deviceName != null && deviceName.isNotEmpty) 'device_name': deviceName,
            if (platform != null && platform.isNotEmpty) 'platform': platform,
            if (appVersion != null && appVersion.isNotEmpty) 'app_version': appVersion,
            if (reason != null && reason.isNotEmpty) 'reason': reason,
          },
        ));
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : const {};
  }

  Future<Map<String, dynamic>> fetchStaffProfile() async {
    final json = await _call(() => _dio.get('/auth/staff/me'));
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  Future<List<PosUnifiedOrder>> fetchUnifiedOrders(String storeId) async {
    final json = await _call(() => _dio.get(
          '/orders',
          queryParameters: {
            'store_id': storeId,
            'context': 'pos',
          },
        ));
    final raw = json['data'];
    final list = raw is List
        ? raw
        : (raw is Map && raw['orders'] is List ? raw['orders'] as List : const []);
    return list
        .map((e) => PosUnifiedOrder.fromJson(Map<String, dynamic>.from(e as Map)))
        .toList();
  }

  /// Fetches Online-Only Fulfillment orders for Store Display (`context: 'store_display'`).
  /// Strips Counter POS bills server-side and returns enriched line pick, bin, dept, driver & ETA fields.
  Future<List<PosUnifiedOrder>> fetchStoreDisplayOrders(
    String storeId, {
    bool includeOlder = false,
  }) async {
    final json = await _call(() => _dio.get(
          '/orders',
          queryParameters: {
            'store_id': storeId,
            'context': 'store_display',
            if (includeOlder) 'include_older': '1',
          },
        ));
    final raw = json['data'];
    final list = raw is List
        ? raw
        : (raw is Map && raw['orders'] is List ? raw['orders'] as List : const []);
    final metaKiosk = (json['meta'] is Map ? (json['meta'] as Map)['show_kiosk_pickup'] : null) ??
        json['show_kiosk_pickup'] ??
        (raw is Map ? raw['show_kiosk_pickup'] : null);
    return list.whereType<Map>().map((e) {
      final map = Map<String, dynamic>.from(e);
      if (metaKiosk is bool && !map.containsKey('show_kiosk_pickup')) {
        map['show_kiosk_pickup'] = metaKiosk;
      }
      return PosUnifiedOrder.fromJson(map);
    }).toList();
  }

  Future<Map<String, dynamic>> fetchOrderDetail(String orderId) async {
    final json = await _call(() => _dio.get('/orders/$orderId'));
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  Future<List<WarehouseDepartmentDto>> fetchWarehouseDepartments(String storeId) async {
    final json = await _call(() => _dio.get('/stores/$storeId/warehouse/departments'));
    final raw = json['data'];
    final list = raw is List
        ? raw
        : (raw is Map && raw['departments'] is List ? raw['departments'] as List : const []);
    return list
        .whereType<Map>()
        .map((e) => WarehouseDepartmentDto.fromJson(Map<String, dynamic>.from(e)))
        .toList();
  }

  Future<Map<String, dynamic>> pickOrderLine(
    String orderId,
    String lineId, {
    required String status,
    double? pickedQty,
    String? substituteItemId,
    String? substituteName,
    String? note,
  }) async {
    final json = await _call(() => _dio.post(
          '/orders/$orderId/lines/$lineId/pick',
          data: {
            'status': status,
            'result': status,
            'picked_qty': ?pickedQty,
            if (substituteItemId != null && substituteItemId.isNotEmpty)
              'substitute_item_id': substituteItemId,
            if (substituteName != null && substituteName.isNotEmpty)
              'substitute_name': substituteName,
            if (note != null && note.isNotEmpty) 'note': note,
          },
        ));
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : const {};
  }

  Future<List<PosItem>> searchCatalogForSubstitute(
    String storeId,
    String query, {
    int perPage = 8,
  }) async {
    final q = query.trim();
    if (q.isEmpty) return const [];
    final json = await _call(() => _dio.get(
          '/stores/$storeId/items',
          queryParameters: {
            'q': q,
            'per_page': perPage,
          },
        ));
    final raw = json['data'];
    final list = raw is List
        ? raw
        : (raw is Map && raw['items'] is List
            ? raw['items'] as List
            : (raw is Map && raw['data'] is List ? raw['data'] as List : const []));
    return list
        .whereType<Map>()
        .map((e) => PosItem.fromJson(Map<String, dynamic>.from(e)))
        .toList();
  }

  Future<Map<String, dynamic>> updateEstimatedDelivery(
    String orderId, {
    required String date,
    String? note,
    bool notifyCustomer = true,
  }) async {
    final trimmedNote = note?.trim();
    final json = await _call(() => _dio.patch(
          '/orders/$orderId/estimated-delivery',
          data: {
            'estimated_delivery_date': date,
            'estimated_delivery_note':
                (trimmedNote != null && trimmedNote.isNotEmpty) ? trimmedNote : null,
            'notify_customer': notifyCustomer,
          },
        ));
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : const {};
  }

  Future<List<DeliveryDriverDto>> fetchDeliveryDrivers() async {
    final json = await _call(() => _dio.get('/delivery/drivers'));
    final raw = json['data'];
    final list = raw is List
        ? raw
        : (raw is Map && raw['drivers'] is List ? raw['drivers'] as List : const []);
    return list
        .whereType<Map>()
        .map((e) => DeliveryDriverDto.fromJson(Map<String, dynamic>.from(e)))
        .toList();
  }

  Future<Map<String, dynamic>> assignDeliveryDriver(
    String orderId, {
    required String staffId,
    String? staffName,
    String? staffPhone,
  }) async {
    final json = await _call(() => _dio.post(
          '/delivery/orders/$orderId/assign',
          data: {
            'staff_id': staffId,
            if (staffName != null && staffName.isNotEmpty) 'staff_name': staffName,
            if (staffPhone != null && staffPhone.isNotEmpty) 'staff_phone': staffPhone,
          },
        ));
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : const {};
  }

  Future<List<Map<String, dynamic>>> fetchOrders({String? storeId}) async {
    final json = await _call(() => _dio.get(
          '/orders',
          queryParameters: {
            'store_id': ?storeId,
            'context': 'pos',
          },
        ));
    final raw = json['data'];
    final list = raw is List
        ? raw
        : (raw is Map && raw['orders'] is List
            ? raw['orders'] as List
            : (raw is Map && raw['items'] is List ? raw['items'] as List : const []));
    return list.map((e) => Map<String, dynamic>.from(e as Map)).toList();
  }

  Future<void> transitionOrder(String orderId, String toStatus, {String? reason}) async {
    await _call(() => _dio.post(
          '/orders/$orderId/transitions',
          data: {
            'to': toStatus,
            if (reason != null && reason.trim().isNotEmpty) 'reason': reason.trim(),
          },
        ));
  }

  Future<void> cancelOrder(
    String orderId, {
    String? reason,
    String? targetStatus,
  }) async {
    await _call(() => _dio.post(
          '/orders/$orderId/cancel',
          data: {
            if (reason != null && reason.trim().isNotEmpty) 'reason': reason.trim(),
            if (targetStatus != null && targetStatus.trim().isNotEmpty)
              'target_status': targetStatus.trim(),
          },
        ));
  }

  Future<void> updateSalePacking(String saleId, String status) async {
    await _call(() => _dio.post(
          '/sales/$saleId/packing',
          data: {'packing_status': status},
        ));
  }

  Future<Map<String, dynamic>> fetchPosReport({
    required String reportType,
    required String storeId,
    required String fromIso,
    required String toIso,
    bool excludeInvalid = true,
    String? customerId,
  }) async {
    final json = await _call(() => _dio.get(
          '/pos/reports/$reportType',
          queryParameters: {
            'store_id': storeId,
            'from': fromIso,
            'to': toIso,
            'exclude_invalid': excludeInvalid ? '1' : '0',
            if (customerId != null && customerId.isNotEmpty) 'customer_id': customerId,
          },
        ));
    final d = json['data'];
    if (d is Map && d['report'] is Map) {
      return Map<String, dynamic>.from(d['report'] as Map);
    }
    return d is Map ? Map<String, dynamic>.from(d) : const {};
  }

  Future<void> advanceOrderStatus(String orderId, String nextStatus) async {
    await transitionOrder(orderId, nextStatus);
  }

  Future<List<Map<String, dynamic>>> findRecentSales(String storeId, {String q = ''}) async {
    final json = await _call(() => _dio.get(
          '/stores/$storeId/sales/find',
          queryParameters: {if (q.isNotEmpty) 'q': q},
        ));
    final raw = json['data'];
    if (raw is List) {
      return raw.map((e) => Map<String, dynamic>.from(e as Map)).toList();
    }
    if (raw is Map && raw['sales'] is List) {
      return (raw['sales'] as List)
          .map((e) => Map<String, dynamic>.from(e as Map))
          .toList();
    }
    if (raw is Map && raw['id'] != null) {
      return [Map<String, dynamic>.from(raw)];
    }
    return const [];
  }

  Future<Map<String, dynamic>> voidSale(
    String saleId, {
    required String reason,
    String? pin,
    String? idempotencyKey,
    String? clientPrintMode,
    String? agentId,
    int? paperWidthMm,
  }) async {
    final key = (idempotencyKey != null && idempotencyKey.trim().isNotEmpty)
        ? idempotencyKey.trim()
        : 'void-$saleId-${_uuid.v4()}';
    final json = await _call(() => _dio.post(
          '/sales/$saleId/void',
          data: {
            'reason': reason,
            if (pin != null && pin.isNotEmpty) 'pin': pin,
            if (clientPrintMode != null && clientPrintMode.trim().isNotEmpty)
              'client_print_mode': clientPrintMode.trim(),
            if (agentId != null && agentId.trim().isNotEmpty)
              'agent_id': agentId.trim(),
            if (paperWidthMm != null && paperWidthMm > 0)
              'paper_width_mm': paperWidthMm,
          },
          options: Options(headers: {
            'Idempotency-Key': key,
            if (pin != null && pin.isNotEmpty) 'X-Cashier-Pin': pin,
          }),
        ));
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  Future<Map<String, dynamic>> fetchSaleReceipt(String saleId) async {
    final json = await _call(() => _dio.get('/sales/$saleId/receipt'));
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  Future<Map<String, dynamic>> returnSale({
    required String saleId,
    required String reason,
    required List<Map<String, dynamic>> lines,
    String? idempotencyKey,
    String? clientPrintMode,
    String? agentId,
    int? paperWidthMm,
  }) async {
    final key = (idempotencyKey != null && idempotencyKey.trim().isNotEmpty)
        ? idempotencyKey.trim()
        : 'return-$saleId-${_uuid.v4()}';
    final json = await _call(() => _dio.post(
          '/sales/$saleId/returns',
          data: {
            'reason': reason,
            'lines': lines,
            if (clientPrintMode != null && clientPrintMode.trim().isNotEmpty)
              'client_print_mode': clientPrintMode.trim(),
            if (agentId != null && agentId.trim().isNotEmpty)
              'agent_id': agentId.trim(),
            if (paperWidthMm != null && paperWidthMm > 0)
              'paper_width_mm': paperWidthMm,
          },
          options: Options(headers: {
            'Idempotency-Key': key,
          }),
        ));
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  /// Alias for [returnSale] supporting unified server-compiled return print jobs.
  Future<Map<String, dynamic>> createReturn({
    required String saleId,
    required String reason,
    required List<Map<String, dynamic>> lines,
    String? idempotencyKey,
    String? clientPrintMode,
    String? agentId,
    int? paperWidthMm,
  }) =>
      returnSale(
        saleId: saleId,
        reason: reason,
        lines: lines,
        idempotencyKey: idempotencyKey,
        clientPrintMode: clientPrintMode,
        agentId: agentId,
        paperWidthMm: paperWidthMm,
      );

  /// Validates a customer Kiosk pickup QR (`KSK-...`) at the POS counter.
  /// Returns `{ order, receipt, validations, print_jobs, message }` or throws [PosApiException]
  /// (e.g. HTTP 409 `conflict.qr_already_redeemed` with `details['validated_at']`).
  Future<Map<String, dynamic>> validateKioskQr({
    required String storeId,
    required String qrCode,
    bool reprint = false,
    bool localPrintHandled = false,
    bool collectPayment = false,
    String? clientPrintMode,
    String? agentId,
    int? paperWidthMm,
  }) async {
    final json = await _call(() => _dio.post(
          '/kiosk/validate-qr',
          data: {
            'code': qrCode.trim(),
            'store_id': storeId,
            'branch_id': storeId,
            'reprint': reprint,
            'local_print_handled': localPrintHandled,
            if (collectPayment) 'collect_payment': true,
            if (clientPrintMode != null && clientPrintMode.trim().isNotEmpty)
              'client_print_mode': clientPrintMode.trim(),
            if (agentId != null && agentId.trim().isNotEmpty)
              'agent_id': agentId.trim(),
            if (paperWidthMm != null && paperWidthMm > 0)
              'paper_width_mm': paperWidthMm,
          },
        ));
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  // ==================== PRODUCT MANAGEMENT (SYNCED WITH WEB) ====================

  Future<void> createProduct({
    required String storeId,
    required String name,
    required String sku,
    required int sellingPricePaise,
    required int mrpPaise,
    int costPaise = 0,
    int wholesalePaise = 0,
    int gstBps = 0,
    double openingQty = 0,
    double reorderPoint = 0,
    String? barcode,
    String? hsnCode,
    String? categoryId,
    String? brandId,
    String? unitId,
    String soldBy = 'unit',
    String? plu,
    bool trackStock = true,
    bool isPopular = false,
    bool isAvailable = true,
    bool onlineVisible = true,
  }) async {
    await _call(() => _dio.post(
          '/catalog/own/products',
          data: {
            'store_id': storeId,
            'name': name,
            'sku': sku,
            'selling_price_paise': sellingPricePaise,
            'mrp_paise': mrpPaise,
            'cost_paise': costPaise,
            'gst_bps': gstBps,
            'reorder_point': reorderPoint,
            'track_stock': trackStock,
            'online_visible': onlineVisible,
            'is_available': isAvailable,
            'is_popular': isPopular,
            if (barcode != null && barcode.isNotEmpty) 'barcode': barcode,
            if (hsnCode != null && hsnCode.isNotEmpty) 'hsn_code': hsnCode,
            if (categoryId != null && categoryId.isNotEmpty) 'category_id': categoryId,
            if (brandId != null && brandId.isNotEmpty) 'brand_id': brandId,
            if (unitId != null && unitId.isNotEmpty) 'unit_id': unitId,
            if (plu != null && plu.isNotEmpty) 'plu_code': plu,
            if (openingQty > 0) 'opening_qty': openingQty,
            'details': {
              'sold_by': soldBy,
              if (plu != null && plu.isNotEmpty) 'plu': plu,
              if (wholesalePaise > 0) 'wholesale_paise': wholesalePaise,
              if (barcode != null && barcode.isNotEmpty) 'predefined_barcode': barcode,
              if (hsnCode != null && hsnCode.isNotEmpty) 'hsn_code': hsnCode,
              'is_popular': isPopular,
            },
          },
        ));
  }

  Future<void> updateProductFull(String itemId, Map<String, dynamic> payload) async {
    await _call(() => _dio.put('/catalog/own/products/$itemId', data: payload));
  }

  Future<void> duplicateProduct(String itemId) async {
    await _call(() => _dio.post('/catalog/own/products/$itemId/duplicate'));
  }

  Future<void> deleteProduct(String itemId) async {
    await _call(() => _dio.delete('/catalog/own/products/$itemId'));
  }

  Future<void> updateProduct(
    String itemId, {
    required String name,
    required int sellingPricePaise,
    required int mrpPaise,
    required bool isAvailable,
    String? barcode,
  }) async {
    await updateProductFull(itemId, {
      'name': name,
      'selling_price_paise': sellingPricePaise,
      'mrp_paise': mrpPaise,
      'is_available': isAvailable,
      if (barcode != null && barcode.isNotEmpty) 'barcode': barcode,
    });
  }

  // ==================== CLOUD PRINTING & CASH DRAWER ====================

  String invoicePdfUrl(String saleId) =>
      '$baseUrl/api/v1/sales/${Uri.encodeComponent(saleId)}/invoice-pdf';

  Future<List<CloudPrinterDto>> fetchPrinters(String storeId) async {
    final json = await _call(() => _dio.get(
          '/printers',
          queryParameters: {'store_id': storeId},
        ));
    final raw = json['data'];
    final list = raw is List
        ? raw
        : (raw is Map && raw['printers'] is List ? raw['printers'] as List : const []);
    return list
        .whereType<Map>()
        .map((e) => CloudPrinterDto.fromJson(Map<String, dynamic>.from(e)))
        .toList();
  }

  Future<List<PrintJobDto>> fetchPrintJobs(String storeId, {int limit = 10}) async {
    final baseJson = await _call(() => _dio.get(
          '/print-jobs',
          queryParameters: {'store_id': storeId, 'limit': limit},
        ));
    final combined = <PrintJobDto>[];
    void addFrom(Map<String, dynamic> body) {
      final raw = body['data'];
      if (raw is List) {
        for (final item in raw) {
          if (item is Map) {
            combined.add(PrintJobDto.fromJson(Map<String, dynamic>.from(item)));
          }
        }
      }
    }

    addFrom(baseJson);

    final hasPrintedOrFailed = combined.any((j) => j.isPrinted || j.isFailed);
    if (!hasPrintedOrFailed) {
      final extra = await Future.wait<Map<String, dynamic>?>([
        _call(() => _dio.get(
              '/print-jobs',
              queryParameters: {'store_id': storeId, 'status': 'printed', 'limit': 6},
            )).catchError((_) => <String, dynamic>{}),
        _call(() => _dio.get(
              '/print-jobs',
              queryParameters: {'store_id': storeId, 'status': 'failed', 'limit': 6},
            )).catchError((_) => <String, dynamic>{}),
      ]);
      for (final res in extra) {
        if (res != null && res.isNotEmpty) addFrom(res);
      }
    }

    final dedup = <String, PrintJobDto>{};
    for (final job in combined) {
      if (job.id.isNotEmpty) dedup[job.id] = job;
    }
    final sorted = dedup.values.toList()
      ..sort((a, b) {
        final ta = parseServerDateTime(a.createdAt)?.millisecondsSinceEpoch ?? 0;
        final tb = parseServerDateTime(b.createdAt)?.millisecondsSinceEpoch ?? 0;
        return tb.compareTo(ta);
      });
    return sorted.take(limit).toList();
  }

  Future<void> testPrint(String printerId, {String? storeId}) async {
    try {
      await _call(() => _dio.post('/printers/$printerId/test-print'));
    } on PosApiException catch (e) {
      if (e.statusCode == 403 && storeId != null && storeId.isNotEmpty) {
        await _call(() => _dio.post(
              '/print-jobs',
              data: {
                'kind': 'receipt',
                'store_id': storeId,
                'printer_id': printerId,
                'purpose': 'test',
              },
            ));
        return;
      }
      rethrow;
    }
  }

  Future<void> retryPrintJob(
    String jobId, {
    String? storeId,
    PrintJobDto? fallbackJob,
  }) async {
    try {
      await _call(() => _dio.post('/print-jobs/$jobId/retry'));
    } on PosApiException catch (e) {
      if ((e.statusCode == 404 || e.statusCode == 405) &&
          fallbackJob != null &&
          storeId != null &&
          storeId.isNotEmpty) {
        final payload = <String, dynamic>{
          'kind': fallbackJob.kind.isNotEmpty ? fallbackJob.kind : 'receipt',
          'store_id': storeId,
          'purpose': fallbackJob.purpose == 'test' ? 'test' : 'reprint',
        };
        if (fallbackJob.orderId != null && fallbackJob.orderId!.isNotEmpty) {
          payload['order_id'] = fallbackJob.orderId;
          payload['copy_type'] = fallbackJob.purpose == 'customer_receipt'
              ? 'customer_receipt'
              : 'store_copy';
        } else if (fallbackJob.saleId != null && fallbackJob.saleId!.isNotEmpty) {
          payload['sale_id'] = fallbackJob.saleId;
        } else if (fallbackJob.commandPlan != null) {
          payload['command_plan'] = fallbackJob.commandPlan;
        }
        if (fallbackJob.printerId != null && fallbackJob.printerId!.isNotEmpty) {
          payload['printer_id'] = fallbackJob.printerId;
        }
        await _call(() => _dio.post('/print-jobs', data: payload));
        return;
      }
      rethrow;
    }
  }

  /// Requests server-compiled ESC/POS print jobs from `POST /api/v1/print-jobs`
  /// using the store's live `/printer-setup` template, logo, paper width, GST, and copy settings.
  Future<List<ServerPrintJob>> compilePrintJobs({
    required String storeId,
    String? saleId,
    String? orderId,
    String? printerId,
    String kind = 'receipt',
    String? purpose,
    String? copyType,
    String? departmentId,
    Map<String, dynamic>? payload,
    required String clientPrintMode,
    String? agentId,
    int? paperWidthMm,
  }) async {
    final body = <String, dynamic>{
      'store_id': storeId,
      'kind': kind,
      'client_print_mode': clientPrintMode,
      if (saleId != null && saleId.trim().isNotEmpty) 'sale_id': saleId.trim(),
      if (orderId != null && orderId.trim().isNotEmpty) 'order_id': orderId.trim(),
      if (printerId != null && printerId.trim().isNotEmpty)
        'printer_id': printerId.trim(),
      if (purpose != null && purpose.trim().isNotEmpty) 'purpose': purpose.trim(),
      if (copyType != null && copyType.trim().isNotEmpty)
        'copy_type': copyType.trim(),
      if (departmentId != null &&
          departmentId.trim().isNotEmpty &&
          departmentId.trim() != 'all')
        'department_id': departmentId.trim(),
      if (payload != null && payload.isNotEmpty) 'payload': payload,
      if (agentId != null && agentId.trim().isNotEmpty) 'agent_id': agentId.trim(),
      if (paperWidthMm != null && paperWidthMm > 0) 'paper_width_mm': paperWidthMm,
    };
    final json = await _call(() => _dio.post('/print-jobs', data: body));
    final data = json['data'];
    final fromData = ServerPrintJob.listFromResponse(data);
    if (fromData.isNotEmpty) return fromData;
    return ServerPrintJob.listFromResponse(json);
  }

  /// Acknowledges completion or failure of a `direct_local` server print job
  /// via `POST /api/v1/print-jobs/{id}/ack`.
  Future<void> ackPrintJob(
    String jobId, {
    String status = 'printed',
    String? failureReason,
  }) async {
    final cleanId = jobId.trim();
    if (cleanId.isEmpty) return;
    await _call(() => _dio.post(
          '/print-jobs/$cleanId/ack',
          data: {
            'status': status,
            if (failureReason != null && failureReason.trim().isNotEmpty)
              'failure_reason': failureReason.trim(),
          },
        ));
  }

  /// Compiles a thermal weighing scale barcode label on the backend via
  /// `POST /api/v1/stores/{store}/labels/compile` and decodes `data.escpos_base64`.
  Future<List<int>> compileWeightLabelEscPos({
    required String storeId,
    required String name,
    String? sku,
    String? barcode,
    required String plu,
    required double weightKg,
    required int ratePerKgPaise,
    int? sellingPricePaise,
    required int totalPaise,
    int paperWidthMm = 58,
    int copies = 1,
  }) async {
    final json = await _call(() => _dio.post(
          '/stores/$storeId/labels/compile',
          data: {
            'name': name,
            if (sku != null && sku.trim().isNotEmpty) 'sku': sku.trim(),
            if (barcode != null && barcode.trim().isNotEmpty)
              'barcode': barcode.trim(),
            if (plu.trim().isNotEmpty) 'plu': plu.trim(),
            'weight_kg': weightKg,
            'rate_per_kg_paise': ratePerKgPaise,
            'selling_price_paise': ?sellingPricePaise,
            'total_paise': totalPaise,
            'paper_width_mm': paperWidthMm,
            'copies': copies.clamp(1, 20),
          },
        ));
    final data = json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
    final b64 = (data['escpos_base64'] ??
            (data['command_plan'] is Map
                ? (data['command_plan'] as Map)['data']
                : null) ??
            data['data'])
        ?.toString()
        .trim();
    if (b64 == null || b64.isEmpty) {
      throw const PosApiException(
        'Server did not return compiled label ESC/POS payload.',
      );
    }
    return base64Decode(b64);
  }

  Future<void> reprintOrderCloud({
    required String storeId,
    required String orderId,
    required String copyType,
    String? departmentId,
  }) async {
    await _call(() => _dio.post(
          '/print-jobs',
          data: {
            'kind': 'receipt',
            'store_id': storeId,
            'order_id': orderId,
            'copy_type': copyType,
            'purpose': 'reprint',
            if (copyType == 'store_copy' &&
                departmentId != null &&
                departmentId.isNotEmpty &&
                departmentId != 'all')
              'department_id': departmentId,
          },
        ));
  }

  Future<void> queueCloudPrintJob({
    required String storeId,
    String? saleId,
    String? printerId,
    required String rawBase64,
    String purpose = 'raw_escpos',
    String kind = 'receipt',
    String cutMode = 'partial',
    bool kickDrawer = false,
    Map<String, dynamic>? metadata,
  }) async {
    await _call(() => _dio.post(
          '/print-jobs',
          data: {
            'store_id': storeId,
            'sale_id': ?saleId,
            'printer_id': ?printerId,
            'kind': kind,
            'cut': cutMode,
            'drawer': kickDrawer,
            'purpose': purpose,
            'command_plan': {
              'format': 'escpos',
              'data': rawBase64,
              if (printerId != null && printerId.isNotEmpty) 'printer_id': printerId,
              'metadata': {
                if (printerId != null && printerId.isNotEmpty) 'printer_id': printerId,
                'purpose': purpose,
                ...?metadata,
              },
            },
          },
        ));
  }

  Future<Map<String, dynamic>> kickCashDrawerCloud({
    required String storeId,
    String? printerId,
  }) async {
    final json = await _call(() => _dio.post(
          '/stores/$storeId/cash-drawer/kick',
          data: {
            if (printerId != null && printerId.isNotEmpty) 'printer_id': printerId,
          },
        ));
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  // ==================== NOTIFICATIONS ====================

  Future<List<PosNotificationItem>> fetchNotifications({int limit = 60}) async {
    final json = await _call(() => _dio.get(
          '/notifications',
          queryParameters: {'limit': limit},
        ));
    final raw = json['data'];
    final list = raw is List
        ? raw
        : (raw is Map && raw['items'] is List ? raw['items'] as List : const []);
    return list
        .whereType<Map>()
        .map((e) => PosNotificationItem.fromJson(Map<String, dynamic>.from(e)))
        .toList();
  }

  Future<void> deleteNotification(String id) async {
    await _call(() => _dio.delete('/notifications/$id'));
  }

  Future<void> clearAllNotifications() async {
    await _call(() => _dio.post('/notifications/clear'));
  }

  // ==================== TERMINAL SECURITY (WEB-SYNCED) ====================

  Future<Map<String, dynamic>> fetchTerminalSecurity(String terminalId) async {
    final json = await _call(() => _dio.get('/pos/terminals/$terminalId/security'));
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  Future<Map<String, dynamic>> updateTerminalSecurity(
    String terminalId, {
    String? storeId,
    bool? autoLockEnabled,
    int? autoLockMinutes,
    String? pin,
    String? currentPin,
  }) async {
    final data = <String, dynamic>{
      'auto_lock_enabled': ?autoLockEnabled,
      'auto_lock_minutes': ?autoLockMinutes,
      if (pin != null && pin.isNotEmpty) 'pin': pin,
      if (currentPin != null && currentPin.isNotEmpty) 'current_pin': currentPin,
    };
    try {
      final json = await _call(
        () => _dio.patch('/pos/terminals/$terminalId/security', data: data),
      );
      return json['data'] is Map
          ? Map<String, dynamic>.from(json['data'] as Map)
          : Map<String, dynamic>.from(json);
    } on PosApiException catch (e) {
      // Fallback to legacy PIN endpoint if Track P4-A security endpoint is not yet deployed
      if ((e.statusCode == 404 || e.statusCode == 405) &&
          pin != null &&
          pin.isNotEmpty &&
          storeId != null &&
          storeId.isNotEmpty) {
        final json = await _call(
          () => _dio.post(
            '/stores/$storeId/terminals/$terminalId/pin',
            data: {'pin': pin},
          ),
        );
        return json['data'] is Map
            ? Map<String, dynamic>.from(json['data'] as Map)
            : const {'has_pin': true};
      }
      rethrow;
    }
  }

  // ==================== RETAIL ADMINISTRATION ====================

  Future<Map<String, dynamic>> fetchStoreHours(String storeId) async {
    final json = await _call(() => _dio.get('/stores/$storeId/hours'));
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  /// Fetches store hours & open/closed availability status (`GET /api/v1/stores/{id}/hours`).
  Future<Map<String, dynamic>> fetchStoreAvailability(String storeId) async {
    return fetchStoreHours(storeId);
  }

  Future<Map<String, dynamic>> updateStoreHours(
    String storeId,
    Map<String, dynamic> payload,
  ) async {
    final json = await _call(
      () => _dio.put('/stores/$storeId/hours', data: payload),
    );
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  /// Toggles whether the store accepts online & kiosk orders (`PUT /api/v1/stores/{id}/availability`).
  /// Falls back to `PATCH /api/v1/stores/{id}/ordering-status` if the `/availability` endpoint is unavailable.
  Future<Map<String, dynamic>> setStoreOpenStatus(
    String storeId,
    bool isOpen,
  ) async {
    try {
      final json = await _call(
        () => _dio.put(
          '/stores/$storeId/availability',
          data: {'is_open': isOpen},
        ),
      );
      return json['data'] is Map
          ? Map<String, dynamic>.from(json['data'] as Map)
          : Map<String, dynamic>.from(json);
    } on PosApiException catch (e) {
      if (e.statusCode == 404 || e.statusCode == 405) {
        return updateOrderingStatus(storeId, isOpen: isOpen);
      }
      rethrow;
    }
  }

  Future<Map<String, dynamic>> updateOrderingStatus(
    String storeId, {
    required bool isOpen,
  }) async {
    final json = await _call(
      () => _dio.patch(
        '/stores/$storeId/ordering-status',
        data: {'is_open': isOpen},
      ),
    );
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  // ==================== PUSH NOTIFICATIONS (FCM) ====================

  /// Registers an FCM device push token for incoming online order alerts (`POST /api/v1/pos-app/push-tokens`).
  Future<void> registerPushToken({
    required String token,
    required String platform,
    String? storeId,
    String? deviceName,
  }) async {
    await _call(
      () => _dio.post(
        '/pos-app/push-tokens',
        data: {
          'token': token,
          'platform': platform,
          if (storeId != null && storeId.isNotEmpty) 'store_id': storeId,
          if (deviceName != null && deviceName.isNotEmpty) 'device_name': deviceName,
        },
      ),
    );
  }

  /// Unregisters an FCM device push token on logout (`DELETE /api/v1/pos-app/push-tokens`).
  Future<void> unregisterPushToken(String token) async {
    await _call(
      () => _dio.delete(
        '/pos-app/push-tokens',
        data: {'token': token},
      ),
    );
  }

  Future<Map<String, dynamic>> fetchSubscription() async {
    final json = await _call(() => _dio.get('/billing/subscription'));
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  Future<List<Map<String, dynamic>>> fetchBillingUsage() async {
    final json = await _call(() => _dio.get('/billing/usage'));
    final raw = json['data'];
    if (raw is List) {
      return raw.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
    }
    return const [];
  }

  Future<List<Map<String, dynamic>>> fetchBillingInvoices() async {
    final json = await _call(() => _dio.get('/billing/invoices'));
    final raw = json['data'];
    if (raw is List) {
      return raw.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
    }
    return const [];
  }

  Future<List<Map<String, dynamic>>> fetchCoupons() async {
    final json = await _call(() => _dio.get('/coupons'));
    final raw = json['data'];
    final list = raw is List
        ? raw
        : (raw is Map && raw['items'] is List ? raw['items'] as List : const []);
    return list.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
  }

  Future<Map<String, dynamic>> createCoupon(Map<String, dynamic> payload) async {
    final json = await _call(() => _dio.post('/coupons', data: payload));
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  Future<Map<String, dynamic>> toggleCoupon(String couponId) async {
    final json = await _call(() => _dio.post('/coupons/$couponId/toggle'));
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  Future<List<Map<String, dynamic>>> fetchTimeSlots() async {
    final json = await _call(() => _dio.get('/time-slots'));
    final raw = json['data'];
    final list = raw is List
        ? raw
        : (raw is Map && raw['items'] is List ? raw['items'] as List : const []);
    return list.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
  }

  Future<Map<String, dynamic>> updateTimeSlot(
    String id,
    Map<String, dynamic> payload,
  ) async {
    final json = await _call(() => _dio.patch('/time-slots/$id', data: payload));
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  Future<Map<String, dynamic>> fetchDeliveryTimeSlots() async {
    final json = await _call(() => _dio.get('/delivery-time-slots'));
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  Future<Map<String, dynamic>> updateDeliveryTimeSlot(
    String id,
    Map<String, dynamic> payload,
  ) async {
    final json = await _call(
      () => _dio.patch('/delivery-time-slots/$id', data: payload),
    );
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  Future<Map<String, dynamic>> fetchRecommendationRules(String storeId) async {
    final json = await _call(
      () => _dio.get('/stores/$storeId/recommendation-rules'),
    );
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }

  Future<Map<String, dynamic>> toggleRecommendationRule(
    String storeId,
    String ruleId,
  ) async {
    final json = await _call(
      () => _dio.patch('/stores/$storeId/recommendation-rules/$ruleId/toggle'),
    );
    return json['data'] is Map
        ? Map<String, dynamic>.from(json['data'] as Map)
        : Map<String, dynamic>.from(json);
  }
}
