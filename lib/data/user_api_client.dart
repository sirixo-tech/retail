import 'package:dio/dio.dart';
import 'package:uuid/uuid.dart';
import '../core/models.dart';
export '../core/models.dart'
    show CheckoutPaymentInfo, CheckoutResult, PaymentStatusResult;

class ApiException implements Exception {
  const ApiException(this.message, {this.statusCode, this.code});

  final String message;
  final int? statusCode;
  final String? code;

  @override
  String toString() => message;
}

class AuthResult {
  const AuthResult({
    required this.token,
    required this.shopper,
  });

  final String token;
  final Shopper shopper;
}

/// Abstract contract for all Global Shopper & Storefront API calls.
/// Implemented by [DioUserApiClient] for live HTTP and easily stubbed in tests.
abstract class UserApiClient {
  String get baseUrl;
  void setBaseUrl(String url);
  void setAuthToken(String? token);
  void setOnUnauthorized(Future<void> Function()? callback);

  // Global Discovery
  Future<List<MarketplaceStore>> fetchNearbyStores({
    double? lat,
    double? lng,
    double? radiusKm,
    String? pincode,
    String? query,
    String? city,
    String? category,
    bool? openNow,
    String sort = 'distance',
  });

  Future<List<ProductItem>> searchMarketplaceItems({
    required String query,
    double? lat,
    double? lng,
    String? city,
    String? category,
    int page = 1,
    int perPage = 24,
  });

  // Global Shopper Auth
  Future<String?> requestShopperOtp(String phone);
  Future<AuthResult> verifyShopperOtp({
    required String phone,
    required String otp,
    String? name,
  });
  Future<AuthResult> registerShopper({
    required String name,
    required String email,
    required String password,
    String? phone,
  });
  Future<AuthResult> loginShopper({
    required String email,
    required String password,
  });
  Future<AuthResult> loginWithGoogle(String idToken);
  Future<AuthResult> loginWithApple({
    required String identityToken,
    required String authorizationCode,
    String? name,
    String? email,
  });
  Future<void> logoutShopper();

  // Shopper Account & Global Hub
  Future<Shopper> fetchShopperMe();
  Future<Shopper> updateShopperMe({
    required String name,
    String? email,
    String? phone,
  });
  Future<List<ShopperAddress>> fetchAddresses();
  Future<ShopperAddress> createAddress(ShopperAddress address);
  Future<ShopperAddress> updateAddress(ShopperAddress address);
  Future<void> deleteAddress(String id);
  Future<List<OrderSummary>> fetchShopperOrders({String status = 'all'});
  Future<RewardsSummary> fetchShopperRewards();
  Future<void> registerPushToken({required String token, required String platform});
  Future<void> unregisterPushToken(String token);
  Future<DeletionRequestStatus> fetchDeletionRequest();
  Future<DeletionRequestStatus> submitDeletionRequest({String? reason});
  Future<DeletionRequestStatus> cancelDeletionRequest();

  // Per-Store Storefront APIs (seamlessly authenticated via Bearer gss_...)
  Future<StorefrontDetail> fetchStorefront(String slug, {MarketplaceStore? fallbackStore});
  Future<List<ProductItem>> fetchStoreItems(
    String slug, {
    String? query,
    String? categoryId,
    String? brandId,
    int page = 1,
    int perPage = 30,
    String? storeName,
  });
  Future<PaginatedProducts> fetchStoreItemsPage(
    String slug, {
    String? query,
    String? categoryId,
    String? brandId,
    int page = 1,
    int perPage = 30,
    String? storeName,
  });
  Future<List<ProductItem>> fetchRecommendations(
    String slug, {
    required List<String> cartItemIds,
    String? storeName,
  });
  Future<CartQuote> quoteCart(
    String slug, {
    required List<CartItem> items,
    String? couponCode,
    String? giftCardCode,
    String? giftCardPin,
    String fulfillmentType = 'delivery',
    String? deliverySlotId,
    String? deliverySlotDate,
    String? deliverySlotLabel,
    int redeemPoints = 0,
    int tipPaise = 0,
    ShopperAddress? address,
  });
  Future<List<CouponItem>> fetchCoupons(String slug);
  Future<List<DeliverySlot>> fetchDeliverySlots(String slug, {String? date});
  Future<List<PaymentGatewayOption>> fetchGateways(String slug);
  Future<CheckoutResult> checkout(
    String slug, {
    required List<CartItem> items,
    required ShopperAddress address,
    required String paymentMethod,
    String? customerName,
    String? customerPhone,
    String? customerEmail,
    String? couponCode,
    String? giftCardCode,
    String? giftCardPin,
    String fulfillmentType = 'delivery',
    DeliverySlot? deliverySlot,
    int redeemPoints = 0,
    int tipPaise = 0,
    String? note,
    String? idempotencyKey,
  });
  Future<PaymentStatusResult> checkOrderPaymentStatus(
    String orderId, {
    String? trackingToken,
  });
  Future<PaymentStatusResult> verifyOrderPayment(
    String orderId,
    Map<String, dynamic> payload, {
    String? trackingToken,
    String? idempotencyKey,
  });
  Future<PaymentStatusResult> cancelOrderPayment(
    String slug,
    String orderId, {
    String? trackingToken,
    String? reason,
  });

  // Live Tracking & Order Chat
  Future<LiveOrderTrack> trackOrder({
    required String orderNumber,
    String? token,
    String? phone,
  });
  Future<List<OrderChatMessage>> fetchOrderMessages({
    required String orderNumber,
    String? token,
  });
  Future<OrderChatMessage> sendOrderMessage({
    required String orderNumber,
    required String message,
    String? token,
  });

  // Platform Config, Super Admin Google Auth / Maps Proxy & AI Voice Agent
  Future<GoogleAuthConfig> fetchGoogleAuthConfig();
  Future<MapsConfig> fetchMapsConfig();
  Future<AiPublicStatus> fetchAiStatus();
  Future<VoiceAgentReply> sendVoiceCommand(String slug, String transcript);
  Future<List<PlacePrediction>> mapsAutocomplete(
    String query, {
    double? lat,
    double? lng,
  });
  Future<PlaceDetailsResult?> mapsPlaceDetails(String placeId);
  Future<PlaceDetailsResult?> mapsReverseGeocode(double lat, double lng);

  // Store Favourites, Loyalty, Wallet, Feedback, Returns & Support
  Future<Set<String>> fetchFavourites(String slug);
  Future<void> addFavourite(String slug, String storeItemId);
  Future<void> removeFavourite(String slug, String storeItemId);
  Future<StoreWalletInfo> fetchStoreWallet(String storeSlug);
  Future<void> submitDeliveryFeedback({
    required String storeSlug,
    required String orderId,
    required int rating,
    List<String> tags = const [],
    String? comment,
    String? idempotencyKey,
  });
  Future<void> requestReturn({
    required String slug,
    required String orderId,
    required String reason,
    String? notes,
    String? trackingToken,
    List<Map<String, dynamic>> items = const [],
    String? idempotencyKey,
  });
  Future<LoyaltyProgramInfo> fetchStoreLoyalty(String slug);
  Future<LoyaltyProgramInfo> joinStoreLoyalty(String slug);
  Future<List<SupportCategory>> fetchSupportCategories(String slug);
  Future<List<SupportTicket>> fetchSupportTickets(String slug, {String? phone});
  Future<SupportTicket> createSupportTicket(
    String slug, {
    required String subject,
    required String message,
    required String category,
    String? customerName,
    String? customerPhone,
    String? customerEmail,
    String? orderNumber,
    String? idempotencyKey,
  });

  // Verified Product Reviews
  Future<ProductReviewsPage> fetchProductReviews(
    String slug,
    String itemId, {
    int page = 1,
    int perPage = 10,
  });
  Future<ProductReviewItem> submitProductReview(
    String slug,
    String itemId, {
    required int rating,
    String? title,
    String? body,
  });

  // Gift Card Lookup
  Future<GiftCardLookupResult> lookupGiftCard(
    String slug,
    String code, {
    String? pin,
  });

  // Daily Essentials / Milk Subscriptions + Wallet Top-Up
  Future<CustomerSubscriptionsPage> fetchStoreSubscriptions(String slug);
  Future<List<CustomerSubscription>> fetchGlobalSubscriptions();
  Future<CustomerSubscription> createSubscription(
    String slug, {
    required String storeItemId,
    required double qty,
    required String frequency,
    String deliverySlot = '06:00-08:00',
    String? startDate,
    bool noRingDoorstepDrop = true,
    String? addressId,
    Map<String, dynamic>? addressSnapshot,
    String? notes,
  });
  Future<CustomerSubscription> updateSubscription(
    String slug,
    String subscriptionId, {
    double? qty,
    String? frequency,
    String? deliverySlot,
    bool? noRingDoorstepDrop,
  });
  Future<void> skipSubscriptionDate(
    String slug,
    String subscriptionId, {
    required String skipDate,
    String? reason,
  });
  Future<CustomerSubscription> pauseSubscription(
    String slug,
    String subscriptionId, {
    String? pausedFrom,
    String? pausedUntil,
  });
  Future<CustomerSubscription> resumeSubscription(
    String slug,
    String subscriptionId,
  );
  Future<void> cancelSubscription(
    String slug,
    String subscriptionId,
  );
  Future<WalletTopupIntent> initiateWalletTopup(
    String slug, {
    required int amountPaise,
    String provider = 'upi',
  });
  Future<WalletTopupVerifyResult> verifyWalletTopup(
    String slug, {
    required String intentId,
    required String gatewayPaymentId,
    String? signature,
  });
}

class DioUserApiClient implements UserApiClient {
  static const String defaultBaseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: 'https://retail.sirixo.com',
  );

  DioUserApiClient({
    String? baseUrl,
    Dio? dio,
    Future<void> Function()? onUnauthorized,
  })  : _baseUrl = _normalizeBaseUrl(baseUrl ?? defaultBaseUrl),
        _dio = dio ??
            Dio(
              BaseOptions(
                connectTimeout: const Duration(seconds: 12),
                receiveTimeout: const Duration(seconds: 18),
                sendTimeout: const Duration(seconds: 18),
                headers: const {
                  'Accept': 'application/json',
                  'Content-Type': 'application/json',
                },
              ),
            ) {
    _onUnauthorized = onUnauthorized;
    _dio.options.baseUrl = _baseUrl;
    _dio.interceptors.add(
      InterceptorsWrapper(
        onRequest: (options, handler) {
          if (_authToken != null && _authToken!.isNotEmpty) {
            options.headers['Authorization'] = 'Bearer $_authToken';
          } else {
            options.headers.remove('Authorization');
          }
          handler.next(options);
        },
        onError: (err, handler) async {
          if (err.response?.statusCode == 401 &&
              _shouldTriggerUnauthorized(err.requestOptions)) {
            _handlingUnauthorized = true;
            try {
              await _onUnauthorized?.call();
            } catch (_) {
              // Never fail error propagation if logout callback throws
            } finally {
              _handlingUnauthorized = false;
            }
          }
          handler.next(err);
        },
      ),
    );
  }

  static const Uuid _uuid = Uuid();
  final Dio _dio;
  String _baseUrl;
  String? _authToken;
  Future<void> Function()? _onUnauthorized;
  bool _handlingUnauthorized = false;

  bool _shouldTriggerUnauthorized(RequestOptions req) {
    if (_handlingUnauthorized) return false;
    final activeToken = _authToken;
    if (activeToken == null || activeToken.isEmpty) return false;
    final path = req.path.toLowerCase();
    if (path.contains('/public/shopper/login') ||
        path.contains('/public/shopper/register') ||
        path.contains('/public/shopper/otp/') ||
        path.contains('/public/shopper/auth/') ||
        path.contains('/public/shopper/logout') ||
        path.contains('/public/shopper/push-tokens')) {
      return false;
    }
    final sentAuth = req.headers['Authorization']?.toString();
    return sentAuth == 'Bearer $activeToken';
  }

  static String _normalizeBaseUrl(String raw) {
    final trimmed = raw.trim();
    if (trimmed.isEmpty) return defaultBaseUrl;
    return trimmed.endsWith('/') ? trimmed.substring(0, trimmed.length - 1) : trimmed;
  }

  @override
  String get baseUrl => _baseUrl;

  @override
  void setBaseUrl(String url) {
    _baseUrl = _normalizeBaseUrl(url);
    _dio.options.baseUrl = _baseUrl;
  }

  @override
  void setAuthToken(String? token) {
    final cleaned = token?.trim();
    _authToken = (cleaned == null || cleaned.isEmpty) ? null : cleaned;
  }

  @override
  void setOnUnauthorized(Future<void> Function()? callback) {
    _onUnauthorized = callback;
  }

  dynamic _unwrapData(dynamic body) {
    if (body is Map<String, dynamic>) {
      if (body.containsKey('data')) return body['data'];
    } else if (body is Map) {
      final m = Map<String, dynamic>.from(body);
      if (m.containsKey('data')) return m['data'];
      return m;
    }
    return body;
  }

  List<Map<String, dynamic>> _extractList(dynamic raw, {List<String> keys = const ['items', 'data', 'stores', 'orders', 'addresses', 'coupons', 'slots', 'messages', 'tickets', 'categories', 'gateways']}) {
    final unwrapped = _unwrapData(raw);
    if (unwrapped is List) {
      return unwrapped
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
    }
    if (unwrapped is Map) {
      final map = Map<String, dynamic>.from(unwrapped);
      for (final k in keys) {
        final candidate = map[k];
        if (candidate is List) {
          return candidate
              .whereType<Map>()
              .map((e) => Map<String, dynamic>.from(e))
              .toList();
        }
      }
    }
    return const [];
  }

  Map<String, dynamic> _extractMap(dynamic raw) {
    final unwrapped = _unwrapData(raw);
    if (unwrapped is Map<String, dynamic>) return unwrapped;
    if (unwrapped is Map) return Map<String, dynamic>.from(unwrapped);
    return const {};
  }

  Never _rethrow(Object err) {
    if (err is ApiException) throw err;
    if (err is DioException) {
      final status = err.response?.statusCode;
      final data = err.response?.data;
      String msg = 'Something went wrong. Please try again.';
      String? code;
      if (data is Map) {
        final m = Map<String, dynamic>.from(data);
        final errObj = m['error'];
        if (errObj is Map) {
          msg = errObj['message']?.toString() ?? msg;
          code = errObj['code']?.toString();
        } else if (m['message'] != null) {
          msg = m['message'].toString();
        }
        final errors = m['errors'];
        if (errors is Map && errors.isNotEmpty) {
          final first = errors.values.first;
          if (first is List && first.isNotEmpty) {
            msg = first.first.toString();
          }
        }
      } else if (err.type == DioExceptionType.connectionTimeout ||
          err.type == DioExceptionType.receiveTimeout ||
          err.type == DioExceptionType.sendTimeout) {
        msg = 'Request timed out. Please check your connection and try again.';
      } else if (err.type == DioExceptionType.connectionError) {
        msg = 'Cannot reach server at $_baseUrl. Check your internet connection.';
      }
      throw ApiException(msg, statusCode: status, code: code);
    }
    throw ApiException(err.toString());
  }

  Options _idempotentOptions([String? idempotencyKey]) {
    final cleaned = idempotencyKey?.trim();
    return Options(
      headers: {
        'Idempotency-Key':
            (cleaned != null && cleaned.isNotEmpty) ? cleaned : _uuid.v4(),
      },
    );
  }

  @override
  Future<List<MarketplaceStore>> fetchNearbyStores({
    double? lat,
    double? lng,
    double? radiusKm,
    String? pincode,
    String? query,
    String? city,
    String? category,
    bool? openNow,
    String sort = 'distance',
  }) async {
    try {
      final params = <String, dynamic>{
        'sort': sort,
        'lat': ?lat,
        'lng': ?lng,
        'radius_km': ?radiusKm,
        if (pincode != null && pincode.isNotEmpty) 'pincode': pincode,
        if (query != null && query.isNotEmpty) 'q': query,
        if (city != null && city.isNotEmpty) 'city': city,
        if (category != null && category.isNotEmpty && category != 'All')
          'category': category,
        if (openNow != null) 'open_now': openNow ? 1 : 0,
      };
      final res = await _dio.get('/api/v1/public/stores', queryParameters: params);
      return _extractList(res.data)
          .map((e) => MarketplaceStore.fromJson(e, baseUrl: _baseUrl))
          .toList();
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<List<ProductItem>> searchMarketplaceItems({
    required String query,
    double? lat,
    double? lng,
    String? city,
    String? category,
    int page = 1,
    int perPage = 24,
  }) async {
    try {
      final res = await _dio.get(
        '/api/v1/public/marketplace/items',
        queryParameters: {
          'q': query,
          'lat': ?lat,
          'lng': ?lng,
          if (city != null && city.isNotEmpty) 'city': city,
          if (category != null && category.isNotEmpty) 'category': category,
          'page': page,
          'per_page': perPage,
        },
      );
      return _extractList(res.data)
          .map((e) => ProductItem.fromJson(e, baseUrl: _baseUrl))
          .toList();
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<String?> requestShopperOtp(String phone) async {
    try {
      final res = await _dio.post(
        '/api/v1/public/shopper/otp/request',
        data: {'phone': phone},
      );
      final map = _extractMap(res.data);
      return map['debug_otp']?.toString() ?? map['otp']?.toString();
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<AuthResult> verifyShopperOtp({
    required String phone,
    required String otp,
    String? name,
  }) async {
    try {
      final res = await _dio.post(
        '/api/v1/public/shopper/otp/verify',
        data: {
          'phone': phone,
          'otp': otp,
          if (name != null && name.trim().isNotEmpty) 'name': name.trim(),
        },
      );
      return _parseAuthResult(res.data);
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<AuthResult> registerShopper({
    required String name,
    required String email,
    required String password,
    String? phone,
  }) async {
    try {
      final res = await _dio.post(
        '/api/v1/public/shopper/register',
        data: {
          'name': name.trim(),
          'email': email.trim(),
          'password': password,
          if (phone != null && phone.trim().isNotEmpty) 'phone': phone.trim(),
        },
      );
      return _parseAuthResult(res.data);
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<AuthResult> loginShopper({
    required String email,
    required String password,
  }) async {
    try {
      final res = await _dio.post(
        '/api/v1/public/shopper/login',
        data: {'email': email.trim(), 'password': password},
      );
      return _parseAuthResult(res.data);
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<AuthResult> loginWithGoogle(String idToken) async {
    try {
      final res = await _dio.post(
        '/api/v1/public/shopper/auth/google',
        data: {'id_token': idToken},
      );
      return _parseAuthResult(res.data);
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<AuthResult> loginWithApple({
    required String identityToken,
    required String authorizationCode,
    String? name,
    String? email,
  }) async {
    try {
      final res = await _dio.post(
        '/api/v1/public/shopper/auth/apple',
        data: {
          'identity_token': identityToken,
          'authorization_code': authorizationCode,
          if (name != null && name.trim().isNotEmpty) 'name': name.trim(),
          if (email != null && email.trim().isNotEmpty) 'email': email.trim(),
        },
      );
      return _parseAuthResult(res.data);
    } catch (e) {
      _rethrow(e);
    }
  }

  AuthResult _parseAuthResult(dynamic raw) {
    final map = _extractMap(raw);
    final token = (map['token'] ?? map['access_token'] ?? map['session_token'] ?? '').toString();
    final shopperRaw = map['shopper'] ?? map['customer'] ?? map['user'] ?? map;
    final shopper = Shopper.fromJson(
      shopperRaw is Map ? Map<String, dynamic>.from(shopperRaw) : map,
      baseUrl: _baseUrl,
    );
    if (token.isEmpty) {
      throw const ApiException('Authentication succeeded without a session token.');
    }
    return AuthResult(token: token, shopper: shopper);
  }

  @override
  Future<void> logoutShopper() async {
    try {
      await _dio.post('/api/v1/public/shopper/logout');
    } catch (_) {
      // Clear local session cleanly even if network fails
    }
  }

  @override
  Future<Shopper> fetchShopperMe() async {
    try {
      final res = await _dio.get('/api/v1/public/shopper/me');
      final map = _extractMap(res.data);
      final shopperObj = map['shopper'] is Map
          ? Map<String, dynamic>.from(map['shopper'] as Map)
          : map;
      return Shopper.fromJson(shopperObj, baseUrl: _baseUrl);
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<Shopper> updateShopperMe({
    required String name,
    String? email,
    String? phone,
  }) async {
    try {
      final res = await _dio.put(
        '/api/v1/public/shopper/me',
        data: {
          'name': name.trim(),
          if (email != null) 'email': email.trim(),
          if (phone != null) 'phone': phone.trim(),
        },
      );
      final map = _extractMap(res.data);
      final shopperObj = map['shopper'] is Map
          ? Map<String, dynamic>.from(map['shopper'] as Map)
          : map;
      return Shopper.fromJson(shopperObj, baseUrl: _baseUrl);
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<List<ShopperAddress>> fetchAddresses() async {
    try {
      final res = await _dio.get('/api/v1/public/shopper/addresses');
      return _extractList(res.data).map(ShopperAddress.fromJson).toList();
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<ShopperAddress> createAddress(ShopperAddress address) async {
    try {
      final res = await _dio.post(
        '/api/v1/public/shopper/addresses',
        data: address.toJson(),
      );
      final map = _extractMap(res.data);
      final obj = map['address'] is Map
          ? Map<String, dynamic>.from(map['address'] as Map)
          : map;
      return ShopperAddress.fromJson(obj);
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<ShopperAddress> updateAddress(ShopperAddress address) async {
    try {
      final res = await _dio.put(
        '/api/v1/public/shopper/addresses/${address.id}',
        data: address.toJson(),
      );
      final map = _extractMap(res.data);
      final obj = map['address'] is Map
          ? Map<String, dynamic>.from(map['address'] as Map)
          : map;
      return ShopperAddress.fromJson(obj);
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<void> deleteAddress(String id) async {
    try {
      await _dio.delete('/api/v1/public/shopper/addresses/$id');
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<List<OrderSummary>> fetchShopperOrders({String status = 'all'}) async {
    try {
      final res = await _dio.get(
        '/api/v1/public/shopper/orders',
        queryParameters: {'status': status},
      );
      return _extractList(res.data)
          .map((e) => OrderSummary.fromJson(e, baseUrl: _baseUrl))
          .toList();
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<RewardsSummary> fetchShopperRewards() async {
    try {
      final res = await _dio.get('/api/v1/public/shopper/rewards');
      return RewardsSummary.fromJson(_extractMap(res.data));
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<void> registerPushToken({
    required String token,
    required String platform,
  }) async {
    try {
      await _dio.post(
        '/api/v1/public/shopper/push-tokens',
        data: {'token': token, 'platform': platform},
      );
    } catch (_) {}
  }

  @override
  Future<void> unregisterPushToken(String token) async {
    try {
      await _dio.delete(
        '/api/v1/public/shopper/push-tokens',
        data: {'token': token},
      );
    } catch (_) {}
  }

  @override
  Future<DeletionRequestStatus> fetchDeletionRequest() async {
    try {
      final res = await _dio.get('/api/v1/public/shopper/deletion-request');
      return DeletionRequestStatus.fromJson(_extractMap(res.data));
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<DeletionRequestStatus> submitDeletionRequest({String? reason}) async {
    try {
      final res = await _dio.post(
        '/api/v1/public/shopper/deletion-request',
        data: {if (reason != null && reason.isNotEmpty) 'reason': reason},
        options: _idempotentOptions(),
      );
      return DeletionRequestStatus.fromJson(_extractMap(res.data));
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<DeletionRequestStatus> cancelDeletionRequest() async {
    try {
      final res = await _dio.delete('/api/v1/public/shopper/deletion-request');
      return DeletionRequestStatus.fromJson(_extractMap(res.data));
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<StorefrontDetail> fetchStorefront(
    String slug, {
    MarketplaceStore? fallbackStore,
  }) async {
    try {
      final res = await _dio.get('/api/v1/public/stores/$slug');
      return StorefrontDetail.fromJson(
        _extractMap(res.data),
        fallbackStore: fallbackStore,
        baseUrl: _baseUrl,
      );
    } catch (e) {
      _rethrow(e);
    }
  }

  int? _parsePositiveInt(dynamic raw) {
    if (raw == null) return null;
    if (raw is int) return raw;
    if (raw is num) return raw.toInt();
    return int.tryParse(raw.toString());
  }

  @override
  Future<PaginatedProducts> fetchStoreItemsPage(
    String slug, {
    String? query,
    String? categoryId,
    String? brandId,
    int page = 1,
    int perPage = 30,
    String? storeName,
  }) async {
    try {
      final res = await _dio.get(
        '/api/v1/public/stores/$slug/items',
        queryParameters: {
          if (query != null && query.isNotEmpty) 'q': query,
          if (categoryId != null && categoryId.isNotEmpty) 'category_id': categoryId,
          if (brandId != null && brandId.isNotEmpty) 'brand_id': brandId,
          'page': page,
          'per_page': perPage,
        },
      );
      final rawItems = _extractList(res.data)
          .map(
            (e) => ProductItem.fromJson(
              e,
              fallbackStoreSlug: slug,
              fallbackStoreName: storeName,
              baseUrl: _baseUrl,
            ),
          )
          .toList();
      final grouped = groupProductVariants(rawItems);

      int currentPage = page;
      int? lastPage;
      int? total;
      bool? explicitHasMore;
      if (res.data is Map) {
        final root = Map<String, dynamic>.from(res.data as Map);
        final meta = root['meta'] is Map
            ? Map<String, dynamic>.from(root['meta'] as Map)
            : const <String, dynamic>{};
        final pagination = meta['pagination'] is Map
            ? Map<String, dynamic>.from(meta['pagination'] as Map)
            : (root['pagination'] is Map
                ? Map<String, dynamic>.from(root['pagination'] as Map)
                : const <String, dynamic>{});
        currentPage = _parsePositiveInt(
              meta['current_page'] ??
                  pagination['current_page'] ??
                  pagination['page'] ??
                  root['current_page'],
            ) ??
            page;
        lastPage = _parsePositiveInt(
          meta['last_page'] ??
              pagination['last_page'] ??
              root['last_page'],
        );
        total = _parsePositiveInt(
          meta['total'] ?? pagination['total'] ?? root['total'],
        );
        if (meta['has_more'] is bool) {
          explicitHasMore = meta['has_more'] as bool;
        } else if (pagination['has_more'] is bool) {
          explicitHasMore = pagination['has_more'] as bool;
        }
      }

      final resolvedLastPage = lastPage ??
          ((total != null && perPage > 0)
              ? ((total + perPage - 1) ~/ perPage).clamp(1, 100000)
              : currentPage);
      final hasMore = explicitHasMore ??
          (lastPage != null
              ? currentPage < lastPage
              : (total != null
                  ? currentPage * perPage < total
                  : rawItems.length >= perPage));

      return PaginatedProducts(
        items: grouped,
        rawItems: rawItems,
        currentPage: currentPage,
        lastPage: resolvedLastPage,
        total: total,
        hasMore: hasMore,
      );
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<List<ProductItem>> fetchStoreItems(
    String slug, {
    String? query,
    String? categoryId,
    String? brandId,
    int page = 1,
    int perPage = 30,
    String? storeName,
  }) async {
    final res = await fetchStoreItemsPage(
      slug,
      query: query,
      categoryId: categoryId,
      brandId: brandId,
      page: page,
      perPage: perPage,
      storeName: storeName,
    );
    return res.items;
  }

  @override
  Future<List<ProductItem>> fetchRecommendations(
    String slug, {
    required List<String> cartItemIds,
    String? storeName,
  }) async {
    try {
      final res = await _dio.post(
        '/api/v1/public/stores/$slug/recommendations',
        data: {
          'cart_item_ids': cartItemIds,
          'channel': 'online',
        },
      );
      return _extractList(
        res.data,
        keys: const ['recommendations', 'items', 'data'],
      )
          .map(
            (e) => ProductItem.fromJson(
              e,
              fallbackStoreSlug: slug,
              fallbackStoreName: storeName,
              baseUrl: _baseUrl,
            ),
          )
          .toList();
    } catch (_) {
      return const [];
    }
  }

  @override
  Future<CartQuote> quoteCart(
    String slug, {
    required List<CartItem> items,
    String? couponCode,
    String? giftCardCode,
    String? giftCardPin,
    String fulfillmentType = 'delivery',
    String? deliverySlotId,
    String? deliverySlotDate,
    String? deliverySlotLabel,
    int redeemPoints = 0,
    int tipPaise = 0,
    ShopperAddress? address,
  }) async {
    try {
      final lines = items
          .map(
            (c) => {
              'store_item_id': c.item.id,
              'qty': c.qty,
              if (c.selectedSize != null) 'size': c.selectedSize,
              if (c.selectedColor != null) 'color': c.selectedColor,
              if (c.note != null) 'note': c.note,
            },
          )
          .toList();

      // Doorstep delivery only (F-27).
      const effectiveFulfillment = 'delivery';
      final effectiveTip = tipPaise;
      final stateName = address?.state?.trim();

      final res = await _dio.post(
        '/api/v1/public/stores/$slug/cart/quote',
        data: {
          'lines': lines,
          'items': lines,
          if (couponCode != null && couponCode.trim().isNotEmpty)
            'coupon_code': couponCode.trim().toUpperCase(),
          if (giftCardCode != null && giftCardCode.trim().isNotEmpty)
            'gift_card_code': giftCardCode.trim().toUpperCase(),
          if (giftCardPin != null && giftCardPin.trim().isNotEmpty)
            'gift_card_pin': giftCardPin.trim(),
          'fulfillment': effectiveFulfillment,
          'fulfillment_type': effectiveFulfillment,
          'delivery_slot_id': ?deliverySlotId,
          'delivery_slot_date': ?deliverySlotDate,
          'delivery_slot_label': ?deliverySlotLabel,
          'loyalty_points': redeemPoints,
          'redeem_points': redeemPoints,
          if (effectiveTip > 0) 'tip_paise': effectiveTip,
          if (address != null && address.line1.isNotEmpty) 'line1': address.line1,
          if (address != null && address.city.isNotEmpty) 'city': address.city,
          if (stateName != null && stateName.isNotEmpty) 'state': stateName,
          if (address != null && address.pincode.isNotEmpty) 'pincode': address.pincode,
          if (address?.lat != null) ...{
            'lat': address!.lat,
            'latitude': address.lat,
          },
          if (address?.lng != null) ...{
            'lng': address!.lng,
            'longitude': address.lng,
          },
        },
      );
      return CartQuote.fromJson(_extractMap(res.data), items);
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<List<CouponItem>> fetchCoupons(String slug) async {
    try {
      final res = await _dio.get('/api/v1/public/stores/$slug/coupons');
      return _extractList(res.data).map(CouponItem.fromJson).toList();
    } catch (_) {
      return const [];
    }
  }

  @override
  Future<List<DeliverySlot>> fetchDeliverySlots(
    String slug, {
    String? date,
  }) async {
    try {
      final trimmedDate = date?.trim();
      final res = await _dio.get(
        '/api/v1/public/stores/$slug/delivery-slots',
        queryParameters: {
          if (trimmedDate != null && trimmedDate.isNotEmpty) 'date': trimmedDate,
        },
      );
      return _extractList(res.data).map(DeliverySlot.fromJson).toList();
    } catch (_) {
      return const [];
    }
  }

  @override
  Future<List<PaymentGatewayOption>> fetchGateways(String slug) async {
    try {
      final res = await _dio.get('/api/v1/public/stores/$slug/gateways');
      final raw = _unwrapData(res.data);
      final providers = <String>[];

      void collectFromList(List<dynamic> list) {
        for (final entry in list) {
          if (entry is String) {
            final p = entry.trim().toLowerCase();
            if (p.isNotEmpty) providers.add(p);
          } else if (entry is Map) {
            final status = entry['status']?.toString().trim().toLowerCase();
            final enabled = entry['enabled'];
            if (status == 'disabled' || status == 'inactive' || enabled == false) {
              continue;
            }
            final p = entry['provider']?.toString().trim().toLowerCase();
            if (p != null && p.isNotEmpty) providers.add(p);
          }
        }
      }

      if (raw is List) {
        collectFromList(raw);
      } else if (raw is Map && raw['gateways'] is List) {
        collectFromList(raw['gateways'] as List);
      }
      if (providers.isEmpty) providers.add('cod');
      return providers.toSet().map(PaymentGatewayOption.fromProvider).toList();
    } catch (_) {
      return [PaymentGatewayOption.fromProvider('cod')];
    }
  }

  @override
  Future<CheckoutResult> checkout(
    String slug, {
    required List<CartItem> items,
    required ShopperAddress address,
    required String paymentMethod,
    String? customerName,
    String? customerPhone,
    String? customerEmail,
    String? couponCode,
    String? giftCardCode,
    String? giftCardPin,
    String fulfillmentType = 'delivery',
    DeliverySlot? deliverySlot,
    int redeemPoints = 0,
    int tipPaise = 0,
    String? note,
    String? idempotencyKey,
  }) async {
    try {
      final lines = items
          .map(
            (c) => {
              'store_item_id': c.item.id,
              'qty': c.qty,
              if (c.selectedSize != null) 'size': c.selectedSize,
              if (c.selectedColor != null) 'color': c.selectedColor,
              if (c.note != null) 'note': c.note,
            },
          )
          .toList();

      // Doorstep delivery only (F-27).
      const effectiveFulfillment = 'delivery';
      final effectiveTip = tipPaise;
      final stateName = address.state?.trim();

      final res = await _dio.post(
        '/api/v1/public/stores/$slug/checkout',
        options: _idempotentOptions(idempotencyKey),
        data: {
          'lines': lines,
          'items': lines,
          'fulfillment': effectiveFulfillment,
          'fulfillment_type': effectiveFulfillment,
          'payment_method': paymentMethod,
          'customer_name': (customerName ?? address.recipientName ?? 'Shopper').trim(),
          'customer_phone': (customerPhone ?? address.phone ?? '').trim(),
          if (customerEmail != null && customerEmail.isNotEmpty)
            'customer_email': customerEmail,
          'address': address.toJson(),
          'line1': address.line1,
          'address_line': address.line1,
          'city': address.city,
          if (stateName != null && stateName.isNotEmpty) 'state': stateName,
          'pincode': address.pincode,
          if (address.landmark != null) 'landmark': address.landmark,
          if (address.lat != null) ...{
            'lat': address.lat,
            'latitude': address.lat,
          },
          if (address.lng != null) ...{
            'lng': address.lng,
            'longitude': address.lng,
          },
          if (couponCode != null && couponCode.trim().isNotEmpty)
            'coupon_code': couponCode.trim().toUpperCase(),
          if (giftCardCode != null && giftCardCode.trim().isNotEmpty)
            'gift_card_code': giftCardCode.trim().toUpperCase(),
          if (giftCardPin != null && giftCardPin.trim().isNotEmpty)
            'gift_card_pin': giftCardPin.trim(),
          if (deliverySlot != null) ...{
            'delivery_slot_id': deliverySlot.id,
            if (deliverySlot.date != null) 'delivery_slot_date': deliverySlot.date,
            'delivery_slot_label': deliverySlot.label,
          },
          if (redeemPoints > 0) ...{
            'loyalty_points': redeemPoints,
            'redeem_points': redeemPoints,
          },
          if (effectiveTip > 0) 'tip_paise': effectiveTip,
          if (note != null && note.trim().isNotEmpty) ...{
            'note': note.trim(),
            'special_instructions': note.trim(),
          },
        },
      );

      final map = _extractMap(res.data);
      final orderMap = map['order'] is Map
          ? Map<String, dynamic>.from(map['order'] as Map)
          : map;
      final order = OrderSummary.fromJson(
        {
          ...orderMap,
          'store_slug': orderMap['store_slug'] ?? slug,
        },
        baseUrl: _baseUrl,
      );

      final paymentMap = map['payment'] is Map
          ? Map<String, dynamic>.from(map['payment'] as Map)
          : (orderMap['payment'] is Map
              ? Map<String, dynamic>.from(orderMap['payment'] as Map)
              : const <String, dynamic>{});

      final mergedPaymentMap = <String, dynamic>{
        ...paymentMap,
        if (map['provider'] != null && paymentMap['provider'] == null)
          'provider': map['provider'],
        if (map['payment_url'] != null && paymentMap['payment_url'] == null)
          'payment_url': map['payment_url'],
        if (map['checkout_url'] != null && paymentMap['checkout_url'] == null)
          'checkout_url': map['checkout_url'],
        if (map['upi_intent_url'] != null &&
            paymentMap['upi_intent_url'] == null)
          'upi_intent_url': map['upi_intent_url'],
        if (map['qr_data'] != null && paymentMap['qr_data'] == null)
          'qr_data': map['qr_data'],
        if (map['qr_string'] != null && paymentMap['qr_string'] == null)
          'qr_string': map['qr_string'],
        if (map['razorpay_order_id'] != null &&
            paymentMap['razorpay_order_id'] == null)
          'razorpay_order_id': map['razorpay_order_id'],
        if (map['key_id'] != null && paymentMap['key_id'] == null)
          'key_id': map['key_id'],
        if (map['amount_paise'] != null && paymentMap['amount_paise'] == null)
          'amount_paise': map['amount_paise'],
      };

      final resolvedTrackingToken = (orderMap['tracking_token'] ??
              map['tracking_token'] ??
              paymentMap['tracking_token'])
          ?.toString()
          .trim();
      final effectiveTrackingToken =
          (resolvedTrackingToken != null && resolvedTrackingToken.isNotEmpty)
              ? resolvedTrackingToken
              : order.trackingToken;

      final paymentInfo = mergedPaymentMap.isNotEmpty
          ? CheckoutPaymentInfo.fromJson(
              mergedPaymentMap,
              fallbackTrackingToken: effectiveTrackingToken,
              fallbackAmountPaise: order.totalPaise,
            )
          : null;

      final resolvedPaymentUrl = paymentInfo?.paymentUrl ??
          (map['payment_url'] ??
                  paymentMap['payment_url'] ??
                  paymentMap['redirect_url'] ??
                  paymentMap['checkout_url'])
              ?.toString();
      final resolvedGatewayOrderId = (map['gateway_order_id'] ??
              paymentMap['gateway_order_id'] ??
              paymentMap['razorpay_order_id'] ??
              paymentMap['provider_order_id'] ??
              paymentMap['transaction_id'] ??
              paymentMap['order_id'])
          ?.toString();

      final isOnlineMethod = paymentMethod.toLowerCase() != 'cod' &&
          paymentMethod.toLowerCase() != 'wallet';
      final isAlreadyPaid = order.isPaid;
      final paymentRequired = map['payment_required'] == true ||
          (paymentInfo != null && paymentInfo.hasActionablePayment) ||
          (resolvedPaymentUrl != null && resolvedPaymentUrl.isNotEmpty) ||
          (isOnlineMethod &&
              !isAlreadyPaid &&
              order.status.toLowerCase() == 'awaiting_payment');

      return CheckoutResult(
        order: order.copyWith(trackingToken: effectiveTrackingToken),
        paymentRequired: paymentRequired,
        paymentUrl: resolvedPaymentUrl,
        gatewayOrderId: resolvedGatewayOrderId,
        payment: paymentInfo,
        trackingToken: effectiveTrackingToken,
      );
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<PaymentStatusResult> checkOrderPaymentStatus(
    String orderId, {
    String? trackingToken,
  }) async {
    try {
      final cleanedToken = trackingToken?.trim();
      final res = await _dio.get(
        '/api/v1/public/orders/$orderId/payment-status',
        queryParameters: {
          if (cleanedToken != null && cleanedToken.isNotEmpty)
            'tracking_token': cleanedToken,
        },
        options: (cleanedToken != null && cleanedToken.isNotEmpty)
            ? Options(headers: {'X-Order-Tracking-Token': cleanedToken})
            : null,
      );
      return PaymentStatusResult.fromJson(_extractMap(res.data));
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<PaymentStatusResult> verifyOrderPayment(
    String orderId,
    Map<String, dynamic> payload, {
    String? trackingToken,
    String? idempotencyKey,
  }) async {
    try {
      final cleanedToken = trackingToken?.trim();
      final cleanedKey = idempotencyKey?.trim();
      final headers = <String, dynamic>{
        'Idempotency-Key':
            (cleanedKey != null && cleanedKey.isNotEmpty) ? cleanedKey : _uuid.v4(),
        if (cleanedToken != null && cleanedToken.isNotEmpty)
          'X-Order-Tracking-Token': cleanedToken,
      };
      final res = await _dio.post(
        '/api/v1/public/orders/$orderId/verify-payment',
        options: Options(headers: headers),
        data: {
          ...payload,
          if (cleanedToken != null && cleanedToken.isNotEmpty)
            'tracking_token': cleanedToken,
        },
      );
      return PaymentStatusResult.fromJson(_extractMap(res.data));
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<PaymentStatusResult> cancelOrderPayment(
    String slug,
    String orderId, {
    String? trackingToken,
    String? reason,
  }) async {
    try {
      final cleanedToken = trackingToken?.trim();
      final res = await _dio.post(
        '/api/v1/public/stores/$slug/orders/$orderId/cancel-payment',
        options: (cleanedToken != null && cleanedToken.isNotEmpty)
            ? Options(headers: {'X-Order-Tracking-Token': cleanedToken})
            : null,
        data: {
          if (cleanedToken != null && cleanedToken.isNotEmpty)
            'tracking_token': cleanedToken,
          if (reason != null && reason.trim().isNotEmpty)
            'reason': reason.trim(),
        },
      );
      final map = _extractMap(res.data);
      if (map.isEmpty) {
        return const PaymentStatusResult(
          paid: false,
          status: 'cancelled',
          cancelled: true,
        );
      }
      return PaymentStatusResult.fromJson(map);
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<LiveOrderTrack> trackOrder({
    required String orderNumber,
    String? token,
    String? phone,
  }) async {
    final payload = {
      'number': orderNumber,
      'order_number': orderNumber,
      if (token != null && token.isNotEmpty) ...{
        'token': token,
        'tracking_token': token,
      },
      if (phone != null && phone.isNotEmpty) 'phone': phone,
    };

    try {
      final res = await _dio.post('/api/v1/public/orders/track', data: payload);
      return LiveOrderTrack.fromJson(_extractMap(res.data), baseUrl: _baseUrl);
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<List<OrderChatMessage>> fetchOrderMessages({
    required String orderNumber,
    String? token,
  }) async {
    try {
      final res = await _dio.get(
        '/api/v1/public/orders/messages',
        queryParameters: {
          'order_number': orderNumber,
          'number': orderNumber,
          if (token != null && token.isNotEmpty) 'tracking_token': token,
        },
      );
      return _extractList(res.data).map(OrderChatMessage.fromJson).toList();
    } catch (_) {
      return const [];
    }
  }

  @override
  Future<OrderChatMessage> sendOrderMessage({
    required String orderNumber,
    required String message,
    String? token,
  }) async {
    try {
      final res = await _dio.post(
        '/api/v1/public/orders/messages',
        data: {
          'order_number': orderNumber,
          'number': orderNumber,
          'message': message.trim(),
          'body': message.trim(),
          if (token != null && token.isNotEmpty) 'tracking_token': token,
        },
      );
      final map = _extractMap(res.data);
      final rawMessages = map['messages'];
      if (rawMessages is List && rawMessages.isNotEmpty) {
        final last = rawMessages.last;
        if (last is Map) {
          return OrderChatMessage.fromJson(Map<String, dynamic>.from(last));
        }
      }
      return OrderChatMessage.fromJson(
        map.isEmpty || (map['message'] == null && map['body'] == null)
            ? {
                'id': _uuid.v4(),
                'sender_role': 'customer',
                'message': message.trim(),
                'created_at': DateTime.now().toIso8601String(),
              }
            : map,
      );
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<Set<String>> fetchFavourites(String slug) async {
    try {
      final res = await _dio.get('/api/v1/public/stores/$slug/favourites');
      final raw = _unwrapData(res.data);
      final ids = <String>{};
      if (raw is List) {
        for (final e in raw) {
          if (e is String) {
            ids.add(e);
          } else if (e is Map) {
            final id = (e['store_item_id'] ?? e['id'])?.toString();
            if (id != null && id.isNotEmpty) ids.add(id);
          }
        }
      } else if (raw is Map && raw['item_ids'] is List) {
        for (final e in raw['item_ids'] as List) {
          ids.add(e.toString());
        }
      }
      return ids;
    } catch (_) {
      return <String>{};
    }
  }

  @override
  Future<void> addFavourite(String slug, String storeItemId) async {
    try {
      await _dio.post(
        '/api/v1/public/stores/$slug/favourites',
        data: {'store_item_id': storeItemId},
      );
    } catch (_) {}
  }

  @override
  Future<void> removeFavourite(String slug, String storeItemId) async {
    try {
      await _dio.delete('/api/v1/public/stores/$slug/favourites/$storeItemId');
    } catch (_) {}
  }

  @override
  Future<void> requestReturn({
    required String slug,
    required String orderId,
    required String reason,
    String? notes,
    String? trackingToken,
    List<Map<String, dynamic>> items = const [],
    String? idempotencyKey,
  }) async {
    try {
      await _dio.post(
        '/api/v1/public/stores/$slug/orders/$orderId/returns',
        options: _idempotentOptions(idempotencyKey),
        data: {
          'reason_code': reason,
          if (notes != null && notes.trim().isNotEmpty)
            'customer_notes': notes.trim(),
          if (trackingToken != null && trackingToken.trim().isNotEmpty)
            'tracking_token': trackingToken.trim(),
          if (items.isNotEmpty) 'lines': items,
        },
      );
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<LoyaltyProgramInfo> fetchStoreLoyalty(String slug) async {
    try {
      final res = await _dio.get('/api/v1/public/stores/$slug/customer/loyalty');
      return LoyaltyProgramInfo.fromJson(_extractMap(res.data));
    } catch (_) {
      return const LoyaltyProgramInfo();
    }
  }

  @override
  Future<LoyaltyProgramInfo> joinStoreLoyalty(String slug) async {
    try {
      final res = await _dio.post('/api/v1/public/stores/$slug/customer/loyalty/join');
      return LoyaltyProgramInfo.fromJson(_extractMap(res.data));
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<List<SupportCategory>> fetchSupportCategories(String slug) async {
    try {
      final res = await _dio.get('/api/v1/public/stores/$slug/support/categories');
      return _extractList(res.data).map(SupportCategory.fromJson).toList();
    } catch (_) {
      return const [];
    }
  }

  @override
  Future<List<SupportTicket>> fetchSupportTickets(String slug, {String? phone}) async {
    try {
      final res = await _dio.get(
        '/api/v1/public/stores/$slug/support/tickets',
        queryParameters: {
          if (phone != null && phone.isNotEmpty) 'phone': phone,
        },
      );
      return _extractList(res.data).map(SupportTicket.fromJson).toList();
    } catch (_) {
      return const [];
    }
  }

  @override
  Future<SupportTicket> createSupportTicket(
    String slug, {
    required String subject,
    required String message,
    required String category,
    String? customerName,
    String? customerPhone,
    String? customerEmail,
    String? orderNumber,
    String? idempotencyKey,
  }) async {
    try {
      final trimmedName = customerName?.trim();
      final trimmedPhone = customerPhone?.trim();
      final trimmedEmail = customerEmail?.trim();
      final trimmedMsg = message.trim();
      final res = await _dio.post(
        '/api/v1/public/stores/$slug/support/tickets',
        options: _idempotentOptions(idempotencyKey),
        data: {
          'subject': subject.trim(),
          'message': trimmedMsg,
          'description': trimmedMsg,
          'category': category,
          if (trimmedName != null && trimmedName.isNotEmpty) ...{
            'customer_name': trimmedName,
            'requester_name': trimmedName,
          },
          if (trimmedPhone != null && trimmedPhone.isNotEmpty) ...{
            'customer_phone': trimmedPhone,
            'requester_phone': trimmedPhone,
          },
          if (trimmedEmail != null && trimmedEmail.isNotEmpty) ...{
            'customer_email': trimmedEmail,
            'requester_email': trimmedEmail,
          },
          if (orderNumber != null && orderNumber.isNotEmpty) 'order_number': orderNumber,
        },
      );
      return SupportTicket.fromJson(_extractMap(res.data));
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<GoogleAuthConfig> fetchGoogleAuthConfig() async {
    try {
      final res = await _dio.get('/api/v1/public/auth/google-config');
      return GoogleAuthConfig.fromJson(_extractMap(res.data));
    } catch (_) {
      return const GoogleAuthConfig(enabledForCustomers: false);
    }
  }

  @override
  Future<MapsConfig> fetchMapsConfig() async {
    try {
      final res = await _dio.get('/api/v1/public/maps');
      return MapsConfig.fromJson(_extractMap(res.data));
    } catch (_) {
      return const MapsConfig(enabled: false);
    }
  }

  @override
  Future<AiPublicStatus> fetchAiStatus() async {
    try {
      final res = await _dio.get('/api/v1/public/ai/status');
      return AiPublicStatus.fromJson(_extractMap(res.data));
    } catch (_) {
      return const AiPublicStatus(
        ready: false,
        voiceAgentEnabled: false,
        message: 'Voice assistant status is currently unavailable.',
      );
    }
  }

  @override
  Future<VoiceAgentReply> sendVoiceCommand(
    String slug,
    String transcript,
  ) async {
    try {
      final res = await _dio.post(
        '/api/v1/public/stores/$slug/voice-agent',
        data: {'transcript': transcript.trim()},
      );
      return VoiceAgentReply.fromJson(_extractMap(res.data), baseUrl: _baseUrl);
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<List<PlacePrediction>> mapsAutocomplete(
    String query, {
    double? lat,
    double? lng,
  }) async {
    try {
      final res = await _dio.get(
        '/api/v1/public/maps/autocomplete',
        queryParameters: {
          'q': query.trim(),
          'lat': ?lat,
          'lng': ?lng,
        },
      );
      return _extractList(
        res.data,
        keys: const ['predictions', 'results', 'items', 'data'],
      ).map(PlacePrediction.fromJson).toList();
    } catch (_) {
      return const [];
    }
  }

  @override
  Future<PlaceDetailsResult?> mapsPlaceDetails(String placeId) async {
    try {
      final res = await _dio.get(
        '/api/v1/public/maps/place-details',
        queryParameters: {'place_id': placeId},
      );
      final map = _extractMap(res.data);
      if (map.isEmpty) return null;
      return PlaceDetailsResult.fromJson(map);
    } catch (_) {
      return null;
    }
  }

  @override
  Future<PlaceDetailsResult?> mapsReverseGeocode(double lat, double lng) async {
    try {
      final res = await _dio.get(
        '/api/v1/public/maps/reverse-geocode',
        queryParameters: {'lat': lat, 'lng': lng},
      );
      final map = _extractMap(res.data);
      if (map.isEmpty) return null;
      return PlaceDetailsResult.fromJson(map);
    } catch (_) {
      return null;
    }
  }

  @override
  Future<StoreWalletInfo> fetchStoreWallet(String storeSlug) async {
    try {
      final res = await _dio.get('/api/v1/public/stores/$storeSlug/customer/wallet');
      return StoreWalletInfo.fromJson(_extractMap(res.data));
    } catch (_) {
      return const StoreWalletInfo(balancePaise: 0);
    }
  }

  @override
  Future<void> submitDeliveryFeedback({
    required String storeSlug,
    required String orderId,
    required int rating,
    List<String> tags = const [],
    String? comment,
    String? idempotencyKey,
  }) async {
    try {
      await _dio.post(
        '/api/v1/public/stores/$storeSlug/orders/$orderId/feedback',
        options: _idempotentOptions(idempotencyKey),
        data: {
          'rating': rating.clamp(1, 5),
          if (tags.isNotEmpty) 'tags': tags,
          if (comment != null && comment.trim().isNotEmpty) 'comment': comment.trim(),
        },
      );
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<ProductReviewsPage> fetchProductReviews(
    String slug,
    String itemId, {
    int page = 1,
    int perPage = 10,
  }) async {
    try {
      final res = await _dio.get(
        '/api/v1/public/stores/$slug/products/$itemId/reviews',
        queryParameters: {'page': page, 'per_page': perPage},
      );
      return ProductReviewsPage.fromJson(_extractMap(res.data));
    } catch (_) {
      return const ProductReviewsPage();
    }
  }

  @override
  Future<ProductReviewItem> submitProductReview(
    String slug,
    String itemId, {
    required int rating,
    String? title,
    String? body,
  }) async {
    try {
      final res = await _dio.post(
        '/api/v1/public/stores/$slug/products/$itemId/reviews',
        data: {
          'rating': rating.clamp(1, 5),
          if (title != null && title.trim().isNotEmpty) 'title': title.trim(),
          if (body != null && body.trim().isNotEmpty) 'body': body.trim(),
        },
      );
      return ProductReviewItem.fromJson(_extractMap(res.data));
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<GiftCardLookupResult> lookupGiftCard(
    String slug,
    String code, {
    String? pin,
  }) async {
    final cleanCode = code.trim().toUpperCase();
    try {
      final res = await _dio.post(
        '/api/v1/public/stores/$slug/gift-cards/lookup',
        data: {
          'code': cleanCode,
          if (pin != null && pin.trim().isNotEmpty) 'pin': pin.trim(),
        },
      );
      return GiftCardLookupResult.fromJson(
        _extractMap(res.data),
        fallbackCode: cleanCode,
      );
    } on DioException catch (e) {
      if (e.response?.statusCode == 422 && e.response?.data is Map) {
        final body = Map<String, dynamic>.from(e.response!.data as Map);
        final err = body['error'] is Map
            ? Map<String, dynamic>.from(body['error'] as Map)
            : body;
        final details = err['details'] is Map
            ? Map<String, dynamic>.from(err['details'] as Map)
            : const <String, dynamic>{};
        return GiftCardLookupResult(
          valid: false,
          code: cleanCode,
          requiresPin: details['requires_pin'] == true || err['requires_pin'] == true,
          error: (err['message'] ?? body['message'] ?? 'Invalid gift card.').toString(),
        );
      }
      _rethrow(e);
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<CustomerSubscriptionsPage> fetchStoreSubscriptions(String slug) async {
    try {
      final res = await _dio.get('/api/v1/public/stores/$slug/subscriptions');
      return CustomerSubscriptionsPage.fromJson(_extractMap(res.data));
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<List<CustomerSubscription>> fetchGlobalSubscriptions() async {
    try {
      final res = await _dio.get('/api/v1/public/shopper/subscriptions');
      final map = _extractMap(res.data);
      final raw = map['subscriptions'] is List
          ? map['subscriptions'] as List
          : const [];
      return raw
          .whereType<Map>()
          .map((e) => CustomerSubscription.fromJson(Map<String, dynamic>.from(e)))
          .toList();
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<CustomerSubscription> createSubscription(
    String slug, {
    required String storeItemId,
    required double qty,
    required String frequency,
    String deliverySlot = '06:00-08:00',
    String? startDate,
    bool noRingDoorstepDrop = true,
    String? addressId,
    Map<String, dynamic>? addressSnapshot,
    String? notes,
  }) async {
    try {
      final res = await _dio.post(
        '/api/v1/public/stores/$slug/subscriptions',
        data: {
          'store_item_id': storeItemId,
          'qty': qty,
          'frequency': frequency,
          'delivery_slot': deliverySlot,
          'no_ring_doorstep_drop': noRingDoorstepDrop,
          if (startDate != null && startDate.trim().isNotEmpty)
            'start_date': startDate.trim(),
          if (addressId != null && addressId.trim().isNotEmpty)
            'address_id': addressId.trim(),
          if (addressSnapshot != null && addressSnapshot.isNotEmpty)
            'address_snapshot': addressSnapshot,
          if (notes != null && notes.trim().isNotEmpty) 'notes': notes.trim(),
        },
      );
      return CustomerSubscription.fromJson(_extractMap(res.data));
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<CustomerSubscription> updateSubscription(
    String slug,
    String subscriptionId, {
    double? qty,
    String? frequency,
    String? deliverySlot,
    bool? noRingDoorstepDrop,
  }) async {
    try {
      final res = await _dio.put(
        '/api/v1/public/stores/$slug/subscriptions/$subscriptionId',
        data: {
          'qty': ?qty,
          'frequency': ?frequency,
          'delivery_slot': ?deliverySlot,
          'no_ring_doorstep_drop': ?noRingDoorstepDrop,
        },
      );
      return CustomerSubscription.fromJson(_extractMap(res.data));
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<void> skipSubscriptionDate(
    String slug,
    String subscriptionId, {
    required String skipDate,
    String? reason,
  }) async {
    try {
      await _dio.post(
        '/api/v1/public/stores/$slug/subscriptions/$subscriptionId/skip',
        data: {
          'skip_date': skipDate,
          if (reason != null && reason.trim().isNotEmpty) 'reason': reason.trim(),
        },
      );
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<CustomerSubscription> pauseSubscription(
    String slug,
    String subscriptionId, {
    String? pausedFrom,
    String? pausedUntil,
  }) async {
    try {
      final res = await _dio.post(
        '/api/v1/public/stores/$slug/subscriptions/$subscriptionId/pause',
        data: {
          if (pausedFrom != null && pausedFrom.isNotEmpty)
            'paused_from': pausedFrom,
          if (pausedUntil != null && pausedUntil.isNotEmpty)
            'paused_until': pausedUntil,
        },
      );
      return CustomerSubscription.fromJson(_extractMap(res.data));
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<CustomerSubscription> resumeSubscription(
    String slug,
    String subscriptionId,
  ) async {
    try {
      final res = await _dio.post(
        '/api/v1/public/stores/$slug/subscriptions/$subscriptionId/resume',
      );
      return CustomerSubscription.fromJson(_extractMap(res.data));
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<void> cancelSubscription(
    String slug,
    String subscriptionId,
  ) async {
    try {
      await _dio.delete(
        '/api/v1/public/stores/$slug/subscriptions/$subscriptionId',
      );
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<WalletTopupIntent> initiateWalletTopup(
    String slug, {
    required int amountPaise,
    String provider = 'upi',
  }) async {
    try {
      final res = await _dio.post(
        '/api/v1/public/stores/$slug/wallet/topup/initiate',
        data: {
          'amount_paise': amountPaise,
          'provider': provider,
        },
      );
      return WalletTopupIntent.fromJson(_extractMap(res.data));
    } catch (e) {
      _rethrow(e);
    }
  }

  @override
  Future<WalletTopupVerifyResult> verifyWalletTopup(
    String slug, {
    required String intentId,
    required String gatewayPaymentId,
    String? signature,
  }) async {
    try {
      final res = await _dio.post(
        '/api/v1/public/stores/$slug/wallet/topup/verify',
        data: {
          'intent_id': intentId,
          'gateway_payment_id': gatewayPaymentId,
          if (signature != null && signature.trim().isNotEmpty)
            'signature': signature.trim(),
        },
      );
      return WalletTopupVerifyResult.fromJson(_extractMap(res.data));
    } catch (e) {
      _rethrow(e);
    }
  }
}
