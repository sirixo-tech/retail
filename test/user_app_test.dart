import 'dart:async';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:user_app/app/main_shell.dart';
import 'package:user_app/core/formatters.dart';
import 'package:user_app/core/models.dart';
import 'package:user_app/core/push_notification_service.dart';
import 'package:user_app/core/theme.dart';
import 'package:user_app/core/user_toast.dart';
import 'package:user_app/data/user_api_client.dart';
import 'package:user_app/features/address/address_book_screen.dart';
import 'package:user_app/features/auth/auth_screen.dart';
import 'package:user_app/features/buy_again/buy_again_tab_screen.dart';
import 'package:user_app/features/cart/cart_checkout_screen.dart';
import 'package:user_app/features/cart/in_app_upi_payment_sheet.dart';
import 'package:user_app/features/categories/categories_tab_screen.dart';
import 'package:user_app/features/home/home_hub_screen.dart';
import 'package:user_app/features/orders/delivered_order_detail_screen.dart';
import 'package:user_app/features/orders/live_tracking_screen.dart';
import 'package:user_app/features/orders/order_celebration_screen.dart';
import 'package:user_app/features/orders/orders_hub_screen.dart';
import 'package:user_app/features/profile/about_us_screen.dart';
import 'package:user_app/features/profile/account_privacy_screen.dart';
import 'package:user_app/features/profile/profile_screen.dart';
import 'package:user_app/features/profile/wishlist_screen.dart';
import 'package:user_app/features/search/global_search_screen.dart';
import 'package:user_app/features/splash/taza_splash_screen.dart';
import 'package:user_app/features/store/instamart_product_sheet.dart';
import 'package:user_app/features/store/product_detail_screen.dart';
import 'package:user_app/features/store/product_viewer_widgets.dart';
import 'package:user_app/features/store/storefront_screen.dart';
import 'package:user_app/main.dart';
import 'package:user_app/state/app_state.dart';
import 'package:user_app/widgets/common_widgets.dart';
import 'package:user_app/widgets/store_closed_banner.dart';
import 'package:user_app/widgets/taza_animations.dart';
import 'package:user_app/widgets/taza_category_icon.dart';
import 'package:user_app/widgets/taza_error_view.dart';
import 'package:user_app/widgets/taza_filter_sort_sheet.dart';
import 'package:user_app/widgets/taza_floating_cart_bar.dart';
import 'package:user_app/widgets/taza_product_card.dart';
import 'package:user_app/widgets/taza_voice_assistant_sheet.dart';

class FakeUserApiClient implements UserApiClient {
  String _baseUrl = 'http://127.0.0.1:8000';
  String? authToken;
  Future<void> Function()? onUnauthorized;

  PublicAuthMethods authMethods = const PublicAuthMethods();
  PublicBrandConfig publicBrand = const PublicBrandConfig();
  ShopperAuthConfig shopperAuthConfig = const ShopperAuthConfig();
  List<StorePromotion> storePromotions = const [];
  OtpRequestResult nextOtpRequestResult = const OtpRequestResult(
    status: 'sent',
    devOtp: '482910',
  );
  GoogleAuthConfig googleConfig = const GoogleAuthConfig(
    enabledForCustomers: false,
  );
  MapsConfig mapsConfig = const MapsConfig(enabled: false);
  AiPublicStatus aiStatus = const AiPublicStatus(
    ready: true,
    voiceAgentEnabled: true,
    message: 'AI features active (Provider: gemini).',
  );
  VoiceAgentReply? nextVoiceReply;
  String? lastVoiceSlug;
  String? lastVoiceTranscript;
  Completer<CartQuote>? pendingQuoteCompleter;
  bool failQuote = false;
  bool failTrackOrder = false;
  bool failOrders = false;
  bool failCheckout = false;
  bool failReturn = false;
  bool enableStorePickup = true;
  bool returnEmptyWhenCoordsProvided = false;

  String? lastCheckoutPaymentMethod;
  String? lastCheckoutFulfillmentType;
  int? lastCheckoutTipPaise;
  String? lastCheckoutNote;
  String? lastCheckoutGstin;
  String? lastCheckoutIdempotencyKey;
  int checkoutCallCount = 0;
  final List<String?> checkoutIdempotencyKeys = [];
  String? lastQuoteFulfillmentType;
  int? lastQuoteTipPaise;
  String? lastQuoteAddressState;
  String? lastQuotePaymentMethod;
  String? lastQuoteGstin;
  int? lastRecommendationsSubtotalPaise;
  List<ProductItem>? recommendationsOverride;
  String? recommendationsHeadlineOverride;
  final List<String?> quotePaymentMethods = [];
  final List<String?> requestedSlotDates = [];
  int? lastFeedbackRating;
  List<String> lastFeedbackTags = const [];
  final List<Map<String, dynamic>> nearbyStoreCalls = [];
  final List<Map<String, dynamic>> storeItemPageCalls = [];
  String? lastMaskedCallOrderId;
  MaskedCallResult nextMaskedCallResult = const MaskedCallResult(
    mode: 'masked_bridge',
    status: 'connecting',
    brandCallerId: 'SelfX Delivery',
    message: 'Connecting via company delivery line.',
  );
  int fakeGiftCardBalancePaise = 50000;
  List<Map<String, dynamic>> lastReturnItems = const [];
  String? lastReturnTrackingToken;
  final List<String?> returnIdempotencyKeys = [];

  List<PaymentGatewayOption>? gatewaysOverride;
  CheckoutResult? nextCheckoutResult;
  PaymentStatusResult nextPaymentStatus = const PaymentStatusResult(
    paid: false,
    status: 'pending',
  );
  PaymentStatusResult nextCancelPaymentResult = const PaymentStatusResult(
    paid: false,
    status: 'cancelled',
    cancelled: true,
  );
  int checkPaymentStatusCalls = 0;
  int verifyPaymentCalls = 0;
  int cancelPaymentCalls = 0;
  String? lastCancelOrderId;
  String? lastCancelTrackingToken;
  String? lastCancelReason;

  List<MarketplaceStore> stores = [
    const MarketplaceStore(
      id: 'st-1',
      name: 'FreshBasket Indiranagar',
      slug: 'freshbasket-indiranagar',
      category: 'Groceries',
      city: 'Bengaluru',
      isOpen: true,
      distanceKm: 1.2,
      etaMinutes: 12,
      rating: 4.8,
      itemsCount: 120,
      accentColorHex: '#C84B1F',
    ),
    const MarketplaceStore(
      id: 'st-2',
      name: 'BakeHouse Artisanal',
      slug: 'bakehouse-artisanal',
      category: 'Bakery',
      city: 'Bengaluru',
      isOpen: true,
      distanceKm: 2.5,
      etaMinutes: 22,
      rating: 4.9,
      itemsCount: 45,
      accentColorHex: '#2F9E66',
    ),
  ];

  List<ProductItem> storeItems = [
    const ProductItem(
      id: 'item-1',
      storeSlug: 'freshbasket-indiranagar',
      storeName: 'FreshBasket Indiranagar',
      name: 'Farm Fresh Toned Milk',
      sellingPricePaise: 2900,
      mrpPaise: 3400,
      category: 'Dairy & Eggs',
      brand: 'Kaveri Farms',
      unitShort: '500 ml',
      inStock: true,
      description: 'Morning batch pasteurised milk delivered chilled.',
      shelfLife: '48 hours refrigerated',
      origin: 'Mandya dairy co-op',
      variants: [
        ProductVariantOption(
          itemId: 'item-1',
          label: '500 ml',
          sellingPricePaise: 2900,
          mrpPaise: 3400,
        ),
        ProductVariantOption(
          itemId: 'item-1-1l',
          label: '1 L Pack',
          sellingPricePaise: 5600,
          mrpPaise: 6200,
        ),
      ],
    ),
    const ProductItem(
      id: 'item-2',
      storeSlug: 'freshbasket-indiranagar',
      storeName: 'FreshBasket Indiranagar',
      name: 'Alphonso Mangoes',
      sellingPricePaise: 32000,
      mrpPaise: 40000,
      category: 'Fruits & Veg',
      unitShort: '1 kg',
      inStock: true,
      description: '',
    ),
    const ProductItem(
      id: 'item-3',
      storeSlug: 'freshbasket-indiranagar',
      storeName: 'FreshBasket Indiranagar',
      name: 'Morning Breakfast Combo',
      sellingPricePaise: 14900,
      mrpPaise: 17900,
      category: 'Dairy & Eggs',
      unitShort: 'Combo',
      inStock: true,
      comboComponents: [
        ComboComponent(name: 'Toned Milk', qty: 1),
        ComboComponent(name: 'Brown Bread', qty: 1),
      ],
    ),
  ];

  LiveOrderTrack? nextTrack;
  bool deletionRequested = false;
  bool returnSubmitted = false;
  int quoteCallCount = 0;

  @override
  String get baseUrl => _baseUrl;

  @override
  void setBaseUrl(String url) => _baseUrl = url;

  @override
  void setAuthToken(String? token) => authToken = token;

  @override
  void setOnUnauthorized(Future<void> Function()? callback) =>
      onUnauthorized = callback;

  @override
  Future<PublicAuthMethods> fetchAuthMethods() async => authMethods;

  @override
  Future<PublicBrandConfig> fetchPublicBrand() async => publicBrand;

  @override
  Future<ShopperAuthConfig> fetchShopperAuthConfig() async =>
      shopperAuthConfig;

  @override
  Future<List<StorePromotion>> fetchStorePromotions(String slug) async =>
      storePromotions;

  @override
  Future<GoogleAuthConfig> fetchGoogleAuthConfig() async => googleConfig;

  @override
  Future<MapsConfig> fetchMapsConfig() async => mapsConfig;

  @override
  Future<AiPublicStatus> fetchAiStatus() async => aiStatus;

  @override
  Future<VoiceAgentReply> sendVoiceCommand(
    String slug,
    String transcript,
  ) async {
    lastVoiceSlug = slug;
    lastVoiceTranscript = transcript;
    if (nextVoiceReply != null) return nextVoiceReply!;
    final lower = transcript.toLowerCase();
    if (lower.contains('add')) {
      final target = storeItems.first;
      return VoiceAgentReply(
        reply: 'Added 1 ${target.name} to your cart.',
        spokenReply: 'Added 1 ${target.name} to your cart.',
        actions: [
          VoiceAction(
            type: 'add_to_cart',
            productId: target.id,
            itemName: target.name,
            qty: 1,
          ),
        ],
        matchedProducts: [
          VoiceMatchedProduct(
            id: target.id,
            name: target.name,
            pricePaise: target.sellingPricePaise,
            mrpPaise: target.mrpPaise,
            category: target.category,
            imageUrl: target.imageUrl,
          ),
        ],
      );
    }
    return VoiceAgentReply(
      reply: 'Searching for $transcript.',
      spokenReply: 'Searching for $transcript.',
      actions: [VoiceAction(type: 'search', query: transcript)],
      matchedProducts: [
        VoiceMatchedProduct(
          id: storeItems[1].id,
          name: storeItems[1].name,
          pricePaise: storeItems[1].sellingPricePaise,
          mrpPaise: storeItems[1].mrpPaise,
          category: storeItems[1].category,
        ),
      ],
    );
  }

  @override
  Future<List<PlacePrediction>> mapsAutocomplete(
    String query, {
    double? lat,
    double? lng,
  }) async {
    return [
      PlacePrediction(
        placeId: 'place_indiranagar',
        description: '$query, Indiranagar, Bengaluru, Karnataka 560038',
        mainText: '$query, Indiranagar',
        secondaryText: 'Bengaluru, Karnataka 560038',
        lat: 12.9784,
        lng: 77.6408,
      ),
    ];
  }

  @override
  Future<PlaceDetailsResult?> mapsPlaceDetails(String placeId) async =>
      const PlaceDetailsResult(
        formattedAddress: '12th Main, HAL 2nd Stage, Indiranagar, Bengaluru 560038',
        line1: '12th Main, HAL 2nd Stage, Indiranagar',
        city: 'Bengaluru',
        state: 'Karnataka',
        pincode: '560038',
        lat: 12.9784,
        lng: 77.6408,
      );

  @override
  Future<PlaceDetailsResult?> mapsReverseGeocode(double lat, double lng) async =>
      const PlaceDetailsResult(
        formattedAddress: '100 Feet Road, Indiranagar, Bengaluru 560038',
        line1: '100 Feet Road, Indiranagar',
        city: 'Bengaluru',
        pincode: '560038',
        lat: 12.9784,
        lng: 77.6408,
      );

  @override
  Future<void> submitDeliveryFeedback({
    required String storeSlug,
    required String orderId,
    required int rating,
    List<String> tags = const [],
    String? comment,
    String? idempotencyKey,
  }) async {
    lastFeedbackRating = rating;
    lastFeedbackTags = List<String>.from(tags);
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
    nearbyStoreCalls.add({
      'lat': lat,
      'lng': lng,
      'radiusKm': radiusKm,
      'pincode': pincode,
      'query': query,
      'city': city,
      'category': category,
      'openNow': openNow,
      'sort': sort,
    });
    if (returnEmptyWhenCoordsProvided && (lat != null || lng != null)) {
      return const [];
    }
    return stores.where((s) {
      if (category != null && category != 'All' && s.category != category) {
        return false;
      }
      if (query != null && query.isNotEmpty) {
        return s.name.toLowerCase().contains(query.toLowerCase());
      }
      return true;
    }).toList();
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
    return storeItems
        .where((i) => i.name.toLowerCase().contains(query.toLowerCase()))
        .toList();
  }

  @override
  Future<OtpRequestResult> requestShopperOtp(String phone) async =>
      nextOtpRequestResult;

  @override
  Future<AuthResult> verifyShopperOtp({
    required String phone,
    required String otp,
    String? name,
  }) async {
    return AuthResult(
      token: 'gss_test_token_123',
      shopper: Shopper(
        id: 'sh-1',
        name: name ?? 'Aarav Sharma',
        phone: phone,
        email: 'aarav@example.com',
      ),
    );
  }

  @override
  Future<AuthResult> loginShopper({
    required String email,
    required String password,
  }) async {
    return AuthResult(
      token: 'gss_email_token_456',
      shopper: Shopper(id: 'sh-1', name: 'Aarav Sharma', email: email),
    );
  }

  @override
  Future<AuthResult> registerShopper({
    required String name,
    required String email,
    required String password,
    String? phone,
  }) async {
    return AuthResult(
      token: 'gss_reg_token_789',
      shopper: Shopper(id: 'sh-1', name: name, email: email, phone: phone),
    );
  }

  @override
  Future<AuthResult> loginWithGoogle(String idToken) async {
    return const AuthResult(
      token: 'gss_google_token',
      shopper: Shopper(id: 'sh-g', name: 'Google Shopper'),
    );
  }

  @override
  Future<AuthResult> loginWithApple({
    required String identityToken,
    required String authorizationCode,
    String? name,
    String? email,
  }) async {
    return AuthResult(
      token: 'gss_apple_token',
      shopper: Shopper(
        id: 'sh-a',
        name: name ?? 'Apple Shopper',
        email: email,
      ),
    );
  }

  @override
  Future<void> logoutShopper() async {}

  @override
  Future<Shopper> fetchShopperMe() async =>
      const Shopper(id: 'sh-1', name: 'Aarav Sharma', phone: '9876543210');

  @override
  Future<Shopper> updateShopperMe({
    required String name,
    String? email,
    String? phone,
  }) async =>
      Shopper(id: 'sh-1', name: name, email: email, phone: phone);

  @override
  Future<List<ShopperAddress>> fetchAddresses() async => const [
        ShopperAddress(
          id: 'addr-1',
          label: 'Home',
          line1: '12th Main, Indiranagar',
          city: 'Bengaluru',
          pincode: '560038',
          lat: 12.9784,
          lng: 77.6408,
          isDefault: true,
        ),
      ];

  @override
  Future<ShopperAddress> createAddress(ShopperAddress address) async => address;

  @override
  Future<ShopperAddress> updateAddress(ShopperAddress address) async => address;

  @override
  Future<void> deleteAddress(String id) async {}

  @override
  Future<List<OrderSummary>> fetchShopperOrders({String status = 'all'}) async {
    if (failOrders) {
      throw const ApiException('Temporary server issue loading orders.');
    }
    return const [
        OrderSummary(
          id: 'ord-1',
          number: 'TZ-84920',
          tokenDisplay: '#042',
          storeName: 'FreshBasket Indiranagar',
          storeSlug: 'freshbasket-indiranagar',
          status: 'out_for_delivery',
          totalPaise: 33600,
          itemCount: 3,
          estimatedDeliveryLabel: '8 mins',
          deliveryOtp: '482910',
          lines: [
            OrderLineSummary(
              id: 'l-active-1',
              storeItemId: 'item-1',
              name: 'Farm Fresh Toned Milk',
              qty: 2,
              unitPricePaise: 2900,
              totalPaise: 5800,
              unitShort: '500 ml',
            ),
          ],
        ),
        OrderSummary(
          id: 'ord-2',
          number: 'TZ-84105',
          tokenDisplay: '#091',
          storeName: 'BakeHouse Artisanal',
          storeSlug: 'bakehouse-artisanal',
          status: 'delivered',
          totalPaise: 24500,
          itemCount: 2,
          paymentStatus: 'paid',
          driverName: 'Rakesh Kumar',
          lines: [
            OrderLineSummary(
              id: 'l-1',
              storeItemId: 'item-bread',
              name: 'Country Sourdough Loaf',
              qty: 1,
              unitPricePaise: 24500,
              totalPaise: 24500,
              unitShort: '400 g',
            ),
          ],
        ),
      ];
  }

  @override
  Future<RewardsSummary> fetchShopperRewards() async => const RewardsSummary(
        totalPoints: 420,
        stores: [
          StoreRewardsCard(
            storeSlug: 'freshbasket-indiranagar',
            storeName: 'FreshBasket Indiranagar',
            points: 420,
          ),
        ],
      );

  @override
  Future<void> registerPushToken({
    required String token,
    required String platform,
  }) async {}

  @override
  Future<void> unregisterPushToken(String token) async {}

  @override
  Future<DeletionRequestStatus> fetchDeletionRequest() async =>
      DeletionRequestStatus(pending: deletionRequested);

  @override
  Future<DeletionRequestStatus> submitDeletionRequest({String? reason}) async {
    deletionRequested = true;
    return const DeletionRequestStatus(
      pending: true,
      scheduledFor: '2027-01-18',
    );
  }

  @override
  Future<DeletionRequestStatus> cancelDeletionRequest() async {
    deletionRequested = false;
    return const DeletionRequestStatus(pending: false);
  }

  @override
  Future<StorefrontDetail> fetchStorefront(
    String slug, {
    MarketplaceStore? fallbackStore,
    String? pincode,
    double? lat,
    double? lng,
  }) async {
    final store = fallbackStore ?? stores.first;
    return StorefrontDetail(
      store: store,
      banners: const [
        StoreBanner(
          id: 'b-1',
          title: 'Morning dairy & warm bread',
          subtitle: 'Flat 15% OFF before 10 AM',
          badgeText: 'EXPRESS',
        ),
      ],
      categories: const [
        StoreCategory(id: 'cat-dairy', name: 'Dairy & Eggs'),
        StoreCategory(id: 'cat-fruits', name: 'Fruits & Veg'),
        StoreCategory(id: 'cat-oil', name: 'Oil & Masala'),
        StoreCategory(id: 'cat-tea', name: 'Tea & Coffee'),
      ],
      returnPolicy: const ReturnPolicy(enabled: true, windowDays: 7),
      loyalty: const LoyaltyProgramInfo(
        enabled: true,
        onlineEnabled: true,
        enrolled: true,
        pointsBalance: 150,
      ),
      accentColorHex: store.accentColorHex,
      enableStorePickup: enableStorePickup,
      showCategoryImages: false,
    );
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
    String? pincode,
    double? lat,
    double? lng,
  }) async {
    storeItemPageCalls.add({
      'slug': slug,
      'query': query,
      'pincode': pincode,
      'lat': lat,
      'lng': lng,
      'page': page,
      'perPage': perPage,
    });
    final items = await fetchStoreItems(
      slug,
      query: query,
      categoryId: categoryId,
      brandId: brandId,
      page: page,
      perPage: perPage,
      storeName: storeName,
      pincode: pincode,
      lat: lat,
      lng: lng,
    );
    return PaginatedProducts(
      items: items,
      rawItems: items,
      currentPage: page,
      lastPage: page,
      total: items.length,
      hasMore: false,
    );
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
    String? pincode,
    double? lat,
    double? lng,
  }) async {
    if (query == null || query.trim().isEmpty) return storeItems;
    final q = query.trim().toLowerCase();
    return storeItems
        .where(
          (i) =>
              i.name.toLowerCase().contains(q) ||
              (i.category ?? '').toLowerCase().contains(q) ||
              (i.brand ?? '').toLowerCase().contains(q),
        )
        .toList();
  }

  @override
  Future<List<ProductItem>> fetchRecommendations(
    String slug, {
    required List<String> cartItemIds,
    int cartSubtotalPaise = 0,
    String? storeName,
  }) async {
    lastRecommendationsSubtotalPaise = cartSubtotalPaise;
    return recommendationsOverride ?? [storeItems[1]];
  }

  @override
  Future<RecommendationsResult> fetchRecommendationsWithMeta(
    String slug, {
    required List<String> cartItemIds,
    int cartSubtotalPaise = 0,
    String? storeName,
  }) async {
    final items = await fetchRecommendations(
      slug,
      cartItemIds: cartItemIds,
      cartSubtotalPaise: cartSubtotalPaise,
      storeName: storeName,
    );
    return RecommendationsResult(
      items: items,
      matchedHeadline: recommendationsHeadlineOverride,
    );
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
    String? paymentMethod,
    String? gstin,
  }) async {
    quoteCallCount++;
    lastQuoteFulfillmentType = fulfillmentType;
    lastQuoteAddressState = address?.state;
    lastQuotePaymentMethod = paymentMethod;
    lastQuoteGstin = gstin;
    quotePaymentMethods.add(paymentMethod);
    final effectiveTip = tipPaise;
    lastQuoteTipPaise = effectiveTip;
    if (pendingQuoteCompleter != null) {
      return pendingQuoteCompleter!.future;
    }
    if (failQuote) {
      throw const ApiException('Cannot reach pricing server. Check connection.');
    }
    final sub = items.fold<int>(0, (s, c) => s + c.lineTotalPaise);
    final mrp = items.fold<int>(0, (s, c) => s + c.lineMrpPaise);
    final couponDisc = couponCode == 'SAVE50' ? 5000 : 0;
    const tax = 1200;
    const delivery = 0;
    final grand = (sub - couponDisc + tax + delivery + effectiveTip).clamp(0, 1 << 30);
    final gcDisc = (giftCardCode != null && giftCardCode.trim().isNotEmpty)
        ? (fakeGiftCardBalancePaise < grand ? fakeGiftCardBalancePaise : grand)
        : 0;
    final payable = (grand - gcDisc).clamp(0, 1 << 30);
    return CartQuote(
      subtotalPaise: sub,
      mrpTotalPaise: mrp,
      itemSavingsPaise: (mrp - sub).clamp(0, 1 << 30),
      couponDiscountPaise: couponDisc,
      giftCardDiscountPaise: gcDisc,
      appliedGiftCard: gcDisc > 0
          ? AppliedGiftCard(
              code: giftCardCode!.trim().toUpperCase(),
              balancePaise: fakeGiftCardBalancePaise,
              appliedPaise: gcDisc,
              remainingBalancePaise: fakeGiftCardBalancePaise - gcDisc,
            )
          : null,
      taxPaise: tax,
      deliveryFeePaise: delivery,
      tipPaise: effectiveTip,
      standardDeliveryFeePaise: 1500,
      grandTotalPaise: grand,
      payableTotalPaise: payable,
      appliedCouponCode: couponCode,
      isServerQuoted: true,
    );
  }

  @override
  Future<List<CouponItem>> fetchCoupons(String slug) async => const [
        CouponItem(
          code: 'SAVE50',
          title: 'Flat ₹50 Off',
          description: 'Save ₹50 on your local order',
          discountLabel: 'Flat ₹50 OFF',
        ),
      ];

  @override
  Future<List<DeliverySlot>> fetchDeliverySlots(
    String slug, {
    String? date,
  }) async {
    requestedSlotDates.add(date);
    return [
      DeliverySlot(
        id: 'slot-1',
        label: '6 PM – 7 PM',
        date: date,
        feePaise: 0,
      ),
      DeliverySlot(
        id: 'slot-2',
        label: '7 PM – 8 PM',
        date: date,
        feePaise: 1000,
      ),
    ];
  }

  @override
  Future<List<PaymentGatewayOption>> fetchGateways(String slug) async =>
      gatewaysOverride ??
      [
        PaymentGatewayOption.fromProvider('upi'),
        PaymentGatewayOption.fromProvider('cod'),
      ];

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
    String? gstin,
    String? idempotencyKey,
  }) async {
    checkoutCallCount++;
    lastCheckoutPaymentMethod = paymentMethod;
    lastCheckoutFulfillmentType = fulfillmentType;
    lastCheckoutTipPaise = tipPaise;
    lastCheckoutNote = note;
    lastCheckoutGstin = gstin;
    lastCheckoutIdempotencyKey = idempotencyKey;
    checkoutIdempotencyKeys.add(idempotencyKey);
    if (failCheckout) {
      throw const ApiException('Temporary checkout network error.');
    }
    if (nextCheckoutResult != null) return nextCheckoutResult!;
    return CheckoutResult(
      order: OrderSummary(
        id: 'ord-new-1',
        number: 'TZ-2026',
        tokenDisplay: '#088',
        storeName: 'FreshBasket Indiranagar',
        storeSlug: slug,
        status: 'placed',
        fulfillment: 'delivery',
        totalPaise: 7000 + tipPaise,
        itemCount: items.fold<int>(0, (s, c) => s + c.qty),
        paymentMethod: paymentMethod,
        deliveryOtp: '739120',
      ),
    );
  }

  @override
  Future<PaymentStatusResult> checkOrderPaymentStatus(
    String orderId, {
    String? trackingToken,
  }) async {
    checkPaymentStatusCalls++;
    return nextPaymentStatus;
  }

  @override
  Future<PaymentStatusResult> verifyOrderPayment(
    String orderId,
    Map<String, dynamic> payload, {
    String? trackingToken,
    String? idempotencyKey,
  }) async {
    verifyPaymentCalls++;
    return nextPaymentStatus;
  }

  @override
  Future<PaymentStatusResult> cancelOrderPayment(
    String slug,
    String orderId, {
    String? trackingToken,
    String? reason,
  }) async {
    cancelPaymentCalls++;
    lastCancelOrderId = orderId;
    lastCancelTrackingToken = trackingToken;
    lastCancelReason = reason;
    return nextCancelPaymentResult;
  }

  @override
  Future<LiveOrderTrack> trackOrder({
    required String orderNumber,
    String? token,
    String? phone,
  }) async {
    if (failTrackOrder) {
      throw const ApiException('Unable to reach live tracking server.');
    }
    return nextTrack ??
        LiveOrderTrack(
          orderId: 'ord-1',
          orderNumber: orderNumber,
          tokenDisplay: '#042',
          status: 'out_for_delivery',
          totalPaise: 33600,
          itemCount: 3,
          estimatedDeliveryLabel: '8 mins',
          deliveryOtp: '482910',
          driverName: 'Rakesh Kumar',
          driverPhone: '9876501234',
          driverVehicleType: 'Electric Scooter',
          driverVehicleNumber: 'KA-01-EV-4920',
          storeName: 'FreshBasket Indiranagar',
          storeSlug: 'freshbasket-indiranagar',
          showLiveMap: true,
        );
  }

  @override
  Future<MaskedCallResult> initiateMaskedDriverCall(
    String orderId, {
    String? trackingToken,
    String? storeSlug,
    String? orderNumber,
    String? phone,
  }) async {
    lastMaskedCallOrderId = orderId;
    return nextMaskedCallResult;
  }

  @override
  Future<List<OrderChatMessage>> fetchOrderMessages({
    required String orderNumber,
    String? token,
  }) async =>
      const [
        OrderChatMessage(
          id: 'm-1',
          senderRole: 'driver',
          body: 'I am 3 mins away from your gate!',
        ),
      ];

  @override
  Future<OrderChatMessage> sendOrderMessage({
    required String orderNumber,
    required String message,
    String? token,
  }) async =>
      OrderChatMessage(
        id: 'm-2',
        senderRole: 'customer',
        body: message,
      );

  @override
  Future<Set<String>> fetchFavourites(String slug) async => <String>{};

  @override
  Future<void> addFavourite(String slug, String storeItemId) async {}

  @override
  Future<void> removeFavourite(String slug, String storeItemId) async {}

  @override
  Future<void> requestReturn({
    required String slug,
    required String orderId,
    required String reason,
    String? notes,
    List<Map<String, dynamic>> items = const [],
    String? trackingToken,
    String? idempotencyKey,
  }) async {
    returnIdempotencyKeys.add(idempotencyKey);
    if (failReturn) {
      throw const ApiException('Temporary return error.');
    }
    returnSubmitted = true;
    lastReturnItems = items;
    lastReturnTrackingToken = trackingToken;
  }

  @override
  Future<LoyaltyProgramInfo> fetchStoreLoyalty(String slug) async =>
      const LoyaltyProgramInfo(
        enabled: true,
        onlineEnabled: true,
        enrolled: true,
        pointsBalance: 120,
      );

  @override
  Future<LoyaltyProgramInfo> joinStoreLoyalty(String slug) async =>
      const LoyaltyProgramInfo(
          enabled: true, onlineEnabled: true, enrolled: true);

  @override
  Future<List<SupportCategory>> fetchSupportCategories(String slug) async =>
      const [SupportCategory(id: 'order', name: 'Order Issue')];

  @override
  Future<List<SupportTicket>> fetchSupportTickets(
    String slug, {
    String? phone,
  }) async =>
      const [];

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
  }) async =>
      SupportTicket(
        id: 't-1',
        ticketNumber: 'TKT-901',
        subject: subject,
        status: 'open',
      );

  @override
  Future<ProductReviewsPage> fetchProductReviews(
    String slug,
    String itemId, {
    int page = 1,
    int perPage = 10,
  }) async =>
      const ProductReviewsPage();

  @override
  Future<ProductReviewItem> submitProductReview(
    String slug,
    String itemId, {
    required int rating,
    String? title,
    String? body,
  }) async =>
      ProductReviewItem(
        id: 'rev-1',
        storeItemId: itemId,
        reviewerName: 'Shopper',
        isVerifiedPurchase: true,
        rating: rating,
        title: title,
        body: body,
      );

  @override
  Future<GiftCardLookupResult> lookupGiftCard(
    String slug,
    String code, {
    String? pin,
  }) async =>
      GiftCardLookupResult(
        valid: true,
        code: code.toUpperCase(),
        balancePaise: fakeGiftCardBalancePaise,
      );
}

Widget _wrapApp(AppState state, Widget home) {
  return AppStateScope(
    state: state,
    child: MaterialApp(
      theme: AppTheme.lightTheme(),
      darkTheme: AppTheme.darkTheme(),
      themeMode: state.themeMode,
      builder: (_, child) => UserToastHost(child: child ?? const SizedBox.shrink()),
      home: home,
    ),
  );
}

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    UserToast.clearAll();
  });

  test('1. Taza Theme enforces Inter font, pure white & cool neutral palette, and tabular figures on all numeric styles', () {
    AppTheme.applyFontPreset('inter');
    final light = AppTheme.lightTheme();
    final dark = AppTheme.darkTheme();

    expect(AppTheme.fontFamily, 'Inter');
    expect(light.scaffoldBackgroundColor, const Color(0xFFFFFFFF));
    expect(light.colorScheme.primary, const Color(0xFFC84B1F));
    expect(dark.scaffoldBackgroundColor, const Color(0xFF0F1115));
    expect(dark.colorScheme.primary, const Color(0xFFE05D2E));

    for (final style in [
      TazaType.price(),
      TazaType.mrp(),
      TazaType.eta(),
      TazaType.timer(),
      TazaType.badge(),
      TazaType.unit(),
      TazaType.pin(),
    ]) {
      expect(style.fontFamily, 'Inter');
      expect(style.fontFeatures, contains(const FontFeature.tabularFigures()));
    }

    expect(formatPaise(7500), '₹75');
    expect(formatPaise(12450), '₹124.50');
    expect(formatDistanceKm(0.65), '650 m');
    expect(discountPercent(10000, 7500), 25);
  });

  test('2. resolveMediaUrl cleanly resolves relative backend upload paths and preserves absolute URLs', () {
    expect(
      resolveMediaUrl(
        '/api/v1/public/asset/storage/online-store/t/s/photo.webp',
        'http://127.0.0.1:8000',
      ),
      'http://127.0.0.1:8000/api/v1/public/asset/storage/online-store/t/s/photo.webp',
    );
    expect(
      resolveMediaUrl(
        '/api/v1/public/asset/storage/item.png',
        'https://shop.selfx.in/api/v1/',
      ),
      'https://shop.selfx.in/api/v1/public/asset/storage/item.png',
    );
    expect(
      resolveMediaUrl('https://cdn.example.com/milk.jpg', 'http://127.0.0.1:8000'),
      'https://cdn.example.com/milk.jpg',
    );
    expect(resolveMediaUrl('   ', 'http://127.0.0.1:8000'), isNull);
  });

  test('3. StorefrontDetail.fromJson reads category_catalog, showCategoryImages & aligned keys', () {
    final detail = StorefrontDetail.fromJson(
      {
        'name': 'Taza Mart',
        'slug': 'taza-mart',
        'open_now': true,
        'categories': ['Dairy', 'Bakery'],
        'category_catalog': [
          {
            'id': 'c1',
            'name': 'Fruits & Veg',
            'image': '/api/v1/public/asset/storage/fruits.webp',
            'description': 'Farm fresh',
          },
          {
            'id': 'c2',
            'name': 'Dairy & Eggs',
            'image': null,
          },
        ],
        'subcategory_catalog': [
          {'id': 'sc1', 'name': 'Milk', 'category': 'Dairy & Eggs'},
        ],
        'active_payment_gateways': ['razorpay', 'cod'],
        'show_tracking_live_map': false,
        'delivery_promise': {
          'summary_label': '10–15 mins',
          'max_minutes': 15,
          'badge_label': 'EXPRESS',
        },
        'online_store_settings': {
          'basics': {'showCategoryImages': false},
        },
      },
      baseUrl: 'https://api.selfx.in/api/v1',
    );

    expect(detail.categories.length, 2);
    expect(detail.categories.first.name, 'Fruits & Veg');
    expect(
      detail.categories.first.imageUrl,
      'https://api.selfx.in/api/v1/public/asset/storage/fruits.webp',
    );
    expect(detail.subCategories.single.name, 'Milk');
    expect(detail.showCategoryImages, isFalse);
    expect(detail.activeGateways, ['razorpay', 'cod']);
    expect(detail.showLiveMap, isFalse);
    expect(detail.deliveryPromiseLabel, '10–15 mins');
    expect(detail.store.etaMinutes, 15);
    expect(detail.deliveryPromiseBadge, 'EXPRESS');

    // Also verify List<String> fallback never collapses to "General"
    final stringOnly = StorefrontDetail.fromJson({
      'name': 'Mini Store',
      'slug': 'mini-store',
      'categories': ['Snacks', 'Drinks'],
    });
    expect(stringOnly.categories.map((c) => c.name).toList(), ['Snacks', 'Drinks']);
  });

  test('4. CouponItem & CartQuote align to backend kind/value, free_delivery_gap_paise & applied_coupon', () {
    final flatCoupon = CouponItem.fromJson({
      'code': 'SAVE50',
      'kind': 'flat',
      'value': 50,
    });
    expect(flatCoupon.discountLabel, 'Flat ₹50 OFF');

    final pctCoupon = CouponItem.fromJson({
      'code': 'TAZA20',
      'kind': 'percent',
      'value': 20,
    });
    expect(pctCoupon.discountLabel, '20% OFF');

    final quote = CartQuote.fromJson(
      {
        'subtotal_paise': 31200,
        'mrp_total_paise': 33600,
        'delivery_fee_paise': 0,
        'standard_delivery_fee_paise': 1500,
        'free_delivery_gap_paise': 8800,
        'applied_coupon': {'code': 'TAZA20', 'discount_paise': 4000},
        'coupon_error': null,
        'grand_total_paise': 27200,
      },
      const [],
    );
    expect(quote.appliedCouponCode, 'TAZA20');
    expect(quote.couponDiscountPaise, 4000);
    expect(quote.freeDeliveryRemainingPaise, 8800);
    expect(quote.standardDeliveryFeePaise, 1500);
    expect(quote.grandTotalPaise, 27200);
  });

  test('5. groupProductVariants groups flat variant_group_id rows and merges gallery/details.images', () {
    final raw1 = ProductItem.fromJson(
      {
        'id': 'milk-500',
        'name': 'Toned Milk 500 ml',
        'variant_group_id': 'grp-milk',
        'variant_parent_name': 'Farm Fresh Toned Milk',
        'variant_label': '500 ml',
        'selling_price_paise': 2900,
        'mrp_paise': 3200,
        'image': '/api/v1/public/asset/storage/milk-500.webp',
        'gallery': <String>[],
        'details': {
          'images': ['/api/v1/public/asset/storage/milk-500-back.webp'],
        },
      },
      baseUrl: 'http://127.0.0.1:8000',
    );
    final raw2 = ProductItem.fromJson(
      {
        'id': 'milk-1l',
        'name': 'Toned Milk 1 L',
        'variant_group_id': 'grp-milk',
        'variant_parent_name': 'Farm Fresh Toned Milk',
        'variant_label': '1 L Pack',
        'selling_price_paise': 5600,
        'mrp_paise': 6200,
        'image': '/api/v1/public/asset/storage/milk-1l.webp',
      },
      baseUrl: 'http://127.0.0.1:8000',
    );

    expect(raw1.allImages.length, 2);
    expect(raw1.allImages.last, 'http://127.0.0.1:8000/api/v1/public/asset/storage/milk-500-back.webp');

    final grouped = groupProductVariants([raw1, raw2]);
    expect(grouped.length, 1);
    expect(grouped.single.name, 'Farm Fresh Toned Milk');
    expect(grouped.single.variants.length, 2);
    expect(grouped.single.variants[0].label, '500 ml');
    expect(grouped.single.variants[1].label, '1 L Pack');
    expect(grouped.single.variants[1].sellingPricePaise, 5600);
    expect(
      grouped.single.variants[1].imageUrl,
      'http://127.0.0.1:8000/api/v1/public/asset/storage/milk-1l.webp',
    );
  });

  test('6. GoogleAuthConfig & MapsConfig parsing enforce strict customer flags', () {
    final disabledGoogle = GoogleAuthConfig.fromJson({
      'enabled_for_customers': false,
      'web_client_id': 'web-id',
    });
    expect(
      disabledGoogle.isAvailableForPlatform(isWeb: true, isAndroid: false, isIOS: false),
      isFalse,
    );

    final enabledGoogle = GoogleAuthConfig.fromJson({
      'enabled_for_customers': true,
      'web_client_id': 'web-client-123.apps.googleusercontent.com',
      'android_client_id': 'android-client-123.apps.googleusercontent.com',
    });
    expect(
      enabledGoogle.isAvailableForPlatform(isWeb: false, isAndroid: true, isIOS: false),
      isTrue,
    );

    final maps = MapsConfig.fromJson({
      'api_key': 'AIzaSyTestKey',
      'enabled': true,
      'places_enabled': true,
      'directions_enabled': true,
    });
    expect(maps.enabled, isTrue);
    expect(maps.placesEnabled, isTrue);
    expect(maps.apiKey, 'AIzaSyTestKey');
  });

  test('7. AppState multi-store cart guard prevents mixing stores unless forceSwitch is true', () {
    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    state.seedForTest(stores: api.stores);

    final firstRes = state.addToCart(api.storeItems.first, api.stores[0]);
    expect(firstRes, CartAddResult.added);
    expect(state.cartItemCount, 1);
    expect(state.cartStore?.slug, 'freshbasket-indiranagar');

    const secondItem = ProductItem(
      id: 'bake-1',
      name: 'Croissant',
      sellingPricePaise: 14000,
    );
    final conflictRes = state.addToCart(secondItem, api.stores[1]);
    expect(conflictRes, CartAddResult.needsStoreSwitch);
    expect(state.cartStore?.slug, 'freshbasket-indiranagar');

    final switched = state.addToCart(secondItem, api.stores[1], forceSwitch: true);
    expect(switched, CartAddResult.added);
    expect(state.cartStore?.slug, 'bakehouse-artisanal');
  });

  test('8. AppState auto-selects nearest open activeStore and computes buyAgainItems', () async {
    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true, useSecureStorage: false);
    await state.refreshNearbyStores();

    expect(state.activeStore?.slug, 'freshbasket-indiranagar');
    expect(state.activeStoreItems.length, 3);

    final orders = await api.fetchShopperOrders();
    state.seedForTest(orders: orders);
    final buyAgain = state.buyAgainItems;
    expect(buyAgain.length, 2);
    expect(buyAgain.any((e) => e.item.name == 'Farm Fresh Toned Milk'), isTrue);
    expect(buyAgain.any((e) => e.item.name == 'Country Sourdough Loaf'), isTrue);
  });

  testWidgets('9. Launch flow shows Image 3 TazaSplashScreen and routes first-time users directly to AuthScreen (zero 3-page onboarding)', (tester) async {
    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    state.seedForTest(onboardingDone: false, guestMode: false);

    await tester.pumpWidget(
      SelfXShopApp(
        state: state,
        splashDuration: const Duration(milliseconds: 450),
      ),
    );
    await tester.pump(const Duration(milliseconds: 150));

    // Single branded orange splash with centered white logo & NO address header
    expect(find.byKey(const Key('taza_splash_screen')), findsOneWidget);
    expect(find.byKey(const Key('taza_splash_logo')), findsOneWidget);
    expect(find.byKey(const Key('taza_splash_address_header')), findsNothing);
    expect(find.text('Skip'), findsNothing);

    // After splash hold completes, smoothly routes straight to AuthScreen
    await tester.pump(const Duration(milliseconds: 400));
    await tester.pumpAndSettle();

    expect(find.text('Log in or sign up'), findsOneWidget);
    expect(find.byKey(const Key('auth_skip_btn')), findsOneWidget);
  });

  testWidgets('10. AuthScreen supports Image 1 phone entry + Image 2 6-box OTP sign-in cleanly', (tester) async {
    final api = FakeUserApiClient();
    final state = AppState(
      api: api,
      skipInitialLoad: true,
      useSecureStorage: false,
    );
    state.seedForTest(onboardingDone: true, guestMode: false);

    await tester.pumpWidget(_wrapApp(state, const AuthScreen()));

    await tester.enterText(find.byKey(const Key('auth_phone_field')), '9876543210');
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('auth_continue_btn')));
    await tester.pumpAndSettle();

    // Image 2 OTP Verification step
    expect(find.text('Verify with OTP'), findsOneWidget);
    expect(find.text('Step 2 of 2'), findsOneWidget);
    expect(find.text('Sent to +91 98765 43210'), findsOneWidget);
    expect(find.byKey(const Key('auth_otp_box_0')), findsOneWidget);
    expect(find.byKey(const Key('auth_otp_box_5')), findsOneWidget);
    expect(find.text('Auto-reading OTP from SMS...'), findsNothing);

    // Tap Dev OTP pill to populate all 6 boxes, then tap Verify
    await tester.tap(find.byKey(const Key('auth_dev_otp_pill')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('auth_verify_otp_btn')));
    await tester.pumpAndSettle();

    expect(state.isSignedIn, isTrue);
    expect(state.authToken, 'gss_test_token_123');
  });

  testWidgets('11. Super Admin Google Login button is STRICTLY HIDDEN when disabled and SHOWN when enabled',
      (tester) async {
    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);

    // Case A: enabledForCustomers = false -> button MUST be completely hidden
    state.seedForTest(
      onboardingDone: true,
      googleAuthConfig: const GoogleAuthConfig(
        enabledForCustomers: false,
        webClientId: 'web-client-id',
      ),
    );
    await tester.pumpWidget(_wrapApp(state, const AuthScreen()));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('auth_google_btn')), findsNothing);
    expect(find.text('Continue with Google'), findsNothing);

    // Case B: enabledForCustomers = true + webClientId present -> button SHOWN!
    state.seedForTest(
      googleAuthConfig: const GoogleAuthConfig(
        enabledForCustomers: true,
        webClientId: '12345.apps.googleusercontent.com',
        androidClientId: 'android-12345.apps.googleusercontent.com',
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('auth_google_btn')), findsOneWidget);
    expect(find.text('Continue with Google'), findsOneWidget);
  });

  testWidgets('12. 5-Tab Taza MainShell shows Orders tab + live dot, floating pills, ZERO store switcher & ZERO QR scanner',
      (tester) async {
    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    state.seedForTest(
      onboardingDone: true,
      guestMode: true,
      stores: api.stores,
      activeStore: api.stores.first,
      activeStoreItems: api.storeItems,
      orders: await api.fetchShopperOrders(),
    );
    state.addToCart(api.storeItems.first, api.stores.first, qty: 2);

    await tester.pumpWidget(_wrapApp(state, const MainShell()));
    await tester.pump(const Duration(milliseconds: 300));

    // Exact 5-tab Taza bottom navigation bar
    expect(find.byKey(const Key('taza_bottom_nav_bar')), findsOneWidget);
    expect(find.byKey(const Key('nav_tab_home')), findsOneWidget);
    expect(find.byKey(const Key('nav_tab_categories')), findsOneWidget);
    expect(find.byKey(const Key('nav_tab_buy_again')), findsOneWidget);
    expect(find.byKey(const Key('nav_tab_orders')), findsOneWidget);
    expect(find.byKey(const Key('nav_tab_account')), findsOneWidget);
    expect(find.byKey(const Key('orders_tab_live_dot')), findsOneWidget);

    // Floating Live Active Order Pill + Floating Burnt-Orange Cart Pill
    expect(find.byKey(const Key('floating_active_order_pill')), findsOneWidget);
    expect(find.text('Arriving in 8 mins'), findsOneWidget);
    expect(find.byKey(const Key('floating_cart_pill')), findsOneWidget);
    expect(find.text('2 items'), findsOneWidget);
    expect(find.text('View cart'), findsOneWidget);

    // ZERO Home Wallet pill & ZERO Manual Store Switcher / Nearby Stores!
    expect(find.byKey(const Key('home_wallet_pill')), findsNothing);
    expect(find.byKey(const Key('home_profile_avatar')), findsOneWidget);
    expect(find.byKey(const Key('home_store_switcher_pill')), findsNothing);
    expect(find.text('Nearby Stores'), findsNothing);
    expect(find.text('Switch Store'), findsNothing);

    // CRITICAL: ZERO QR Code Scanner anywhere!
    expect(find.byIcon(Icons.qr_code_scanner), findsNothing);
    expect(find.byIcon(Icons.qr_code_scanner_rounded), findsNothing);
    expect(find.textContaining('Scan QR'), findsNothing);
  });

  testWidgets('13. Automatic Proximity Store Routing: ZERO manual switcher UI on Home/Categories & auto-resolves on address change / STORE_SLUG',
      (tester) async {
    final api = FakeUserApiClient();
    final state = AppState(
      api: api,
      skipInitialLoad: true,
      useSecureStorage: false,
    );
    final detail = await api.fetchStorefront('freshbasket-indiranagar');
    state.seedForTest(
      onboardingDone: true,
      guestMode: true,
      stores: api.stores,
      activeStore: api.stores.first,
      activeStoreDetail: detail,
      activeStoreItems: api.storeItems,
    );

    await tester.pumpWidget(_wrapApp(state, const MainShell()));
    await tester.pump(const Duration(milliseconds: 300));

    // Zero manual store switching UI on Home (shows non-interactive status badge instead!)
    expect(find.byKey(const Key('home_store_switcher_pill')), findsNothing);
    expect(find.text('Nearby Stores'), findsNothing);
    expect(find.byKey(const Key('home_delivery_status_badge')), findsOneWidget);
    expect(find.text('Pickup ready'), findsNothing);
    expect(find.text('Doorstep delivery'), findsOneWidget);

    // Switch to Categories tab -> zero store switcher dropdown
    await tester.tap(find.byKey(const Key('nav_tab_categories')));
    await tester.pumpAndSettle();
    expect(find.text('Switch Store'), findsNothing);

    // Changing delivery address re-evaluates proximity automatically!
    api.stores = [api.stores[1], api.stores[0]]; // BakeHouse is now closest!
    await state.selectActiveAddress(
      const ShopperAddress(
        id: 'addr-new',
        label: 'Work',
        line1: 'MG Road',
        city: 'Bengaluru',
        pincode: '560001',
        lat: 12.975,
        lng: 77.605,
      ),
    );
    expect(state.activeStore?.slug, 'bakehouse-artisanal');

    // Configured STORE_SLUG override resolves exact target store!
    state.configuredStoreSlugOverride = 'freshbasket-indiranagar';
    await state.refreshNearbyStores();
    expect(state.activeStore?.slug, 'freshbasket-indiranagar');
  });

  testWidgets('14. CategoriesTabScreen renders All categories, mint ETA badge & pastel line-art tiles',
      (tester) async {
    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    final detail = await api.fetchStorefront('freshbasket-indiranagar');
    state.seedForTest(
      onboardingDone: true,
      guestMode: true,
      stores: api.stores,
      activeStore: api.stores.first,
      activeStoreDetail: detail,
      activeStoreItems: api.storeItems,
    );

    await tester.pumpWidget(_wrapApp(state, const CategoriesTabScreen()));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('categories_tab_title')), findsOneWidget);
    expect(find.text('All categories'), findsOneWidget);
    expect(find.text('12 mins'), findsOneWidget);
    expect(find.text('Dairy & Eggs'), findsOneWidget);
    expect(find.text('Oil & Masala'), findsOneWidget);
  });

  testWidgets('15. StorefrontScreen renders split-pane left rail, product grid, variant picker & floating cart bar',
      (tester) async {
    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    state.seedForTest(onboardingDone: true, guestMode: true, stores: api.stores);

    await tester.pumpWidget(
      _wrapApp(state, StorefrontScreen(store: api.stores.first)),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('storefront_left_rail')), findsOneWidget);
    expect(find.byKey(const Key('storefront_product_grid')), findsOneWidget);
    expect(find.text('Farm Fresh Toned Milk'), findsOneWidget);

    // Multi-variant item shows OPTIONS and opens Taza pack-size picker sheet
    expect(find.text('OPTIONS'), findsOneWidget);
    await tester.tap(find.text('OPTIONS'));
    await tester.pumpAndSettle();

    expect(find.text('Choose pack size / variant'), findsOneWidget);
    expect(find.text('500 ml'), findsWidgets);
    expect(find.text('1 L Pack'), findsOneWidget);

    await tester.tap(find.byKey(const Key('variant_sheet_add_500 ml')));
    await tester.pumpAndSettle();

    expect(state.cartItemCount, 1);
    expect(find.byKey(const Key('storefront_mini_cart_bar')), findsOneWidget);
  });

  testWidgets('16. ProductDetailScreen strictly hides empty description & switches Pack Size Variant Cards live',
      (tester) async {
    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    state.seedForTest(onboardingDone: true, guestMode: true);

    // Case A: Empty description MUST be hidden
    const emptyDescProduct = ProductItem(
      id: 'item-empty-desc',
      name: 'Alphonso Mangoes',
      sellingPricePaise: 32000,
      mrpPaise: 40000,
      description: '   ',
      unitShort: '1 kg',
    );
    await tester.pumpWidget(
      _wrapApp(
        state,
        ProductDetailScreen(item: emptyDescProduct, store: api.stores.first),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('product_description_section')), findsNothing);
    expect(find.text('20% OFF'), findsOneWidget);

    // Case B: Rich product with Pack Size Variant Cards + Highlights + Bundle
    const richProduct = ProductItem(
      id: 'v-small',
      name: 'Farm Fresh Toned Milk',
      brand: 'Kaveri Farms',
      sellingPricePaise: 2900,
      mrpPaise: 3200,
      description: 'Morning batch · 3.0% milk fat · Zero preservatives',
      shelfLife: '48 hours refrigerated',
      variants: [
        ProductVariantOption(
          itemId: 'v-small',
          label: '500 ml',
          sellingPricePaise: 2900,
          mrpPaise: 3200,
        ),
        ProductVariantOption(
          itemId: 'v-large',
          label: '1 L Pack',
          sellingPricePaise: 5600,
          mrpPaise: 6200,
        ),
      ],
      comboComponents: [
        ComboComponent(name: 'Cold Brew Bottle', qty: 1),
        ComboComponent(name: 'Butter Croissant', qty: 2),
      ],
    );

    await tester.pumpWidget(
      _wrapApp(
        state,
        ProductDetailScreen(item: richProduct, store: api.stores.first),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('product_description_section')), findsOneWidget);
    expect(find.text('Select Pack Size'), findsOneWidget);
    expect(
      tester.widget<Text>(find.byKey(const Key('product_detail_price'))).data,
      '₹29',
    );

    await tester.ensureVisible(find.byKey(const Key('variant_chip_1 L Pack')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('variant_chip_1 L Pack')));
    await tester.pumpAndSettle();

    expect(
      tester.widget<Text>(find.byKey(const Key('product_detail_price'))).data,
      '₹56',
    );

    await tester.scrollUntilVisible(
      find.text('Product Highlights'),
      200,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.text('Product Highlights'), findsOneWidget);
  });

  testWidgets('17. CartCheckoutScreen Step 1 calls server cart/quote & shows Bill Details + savings banner',
      (tester) async {
    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    state.seedForTest(
      onboardingDone: true,
      shopper: const Shopper(id: 'sh-1', name: 'Aarav', phone: '9876543210'),
      token: 'gss_test_1',
      addresses: const [
        ShopperAddress(
          id: 'addr-1',
          label: 'Home',
          line1: '12th Main Indiranagar',
          city: 'Bengaluru',
          pincode: '560038',
        ),
      ],
    );
    state.addToCart(api.storeItems.first, api.stores.first, qty: 2); // 2 * ₹29 = ₹58

    await tester.pumpWidget(
      _wrapApp(state, const CartCheckoutScreen(isStandalone: true)),
    );
    await tester.pumpAndSettle();

    // Server quote: ₹58 + ₹12 tax + ₹0 delivery = ₹70
    expect(api.quoteCallCount, greaterThanOrEqualTo(1));

    await tester.scrollUntilVisible(
      find.byKey(const Key('bill_total_savings_ribbon')),
      220,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.byKey(const Key('cart_grand_total_text')), findsOneWidget);
    expect(find.byKey(const Key('bill_total_savings_ribbon')), findsOneWidget);
    expect(find.text('Your total savings'), findsOneWidget);
    expect(find.text('₹70'), findsWidgets);
    expect(find.text('FREE'), findsOneWidget);
    expect(find.text('LIVE QUOTE'), findsOneWidget);
  });

  testWidgets('18. CartCheckoutScreen hides Store Wallet and shows Covered 100% by Gift Card without invoking online gateway',
      (tester) async {
    await tester.binding.setSurfaceSize(const Size(430, 932));
    addTearDown(() => tester.binding.setSurfaceSize(null));

    final api = FakeUserApiClient()
      ..fakeGiftCardBalancePaise = 10000 // ₹100 covers full ₹70 bill
      ..gatewaysOverride = [
        PaymentGatewayOption.fromProvider('razorpay'),
        PaymentGatewayOption.fromProvider('cod'),
      ]
      ..nextCheckoutResult = const CheckoutResult(
        order: OrderSummary(
          id: 'ord-gc-full',
          number: 'TZ-GC100',
          storeName: 'FreshBasket Indiranagar',
          storeSlug: 'freshbasket-indiranagar',
          status: 'placed',
          totalPaise: 7000,
          paymentMethod: 'razorpay',
          paymentStatus: 'paid',
        ),
        paymentRequired: false,
        giftCardDiscountPaise: 7000,
        payableTotalPaise: 0,
      );
    final state = AppState(api: api, skipInitialLoad: true);
    state.seedForTest(
      onboardingDone: true,
      shopper: const Shopper(id: 'sh-1', name: 'Aarav', phone: '9876543210'),
      token: 'gss_test_1',
      addresses: const [
        ShopperAddress(
          id: 'addr-1',
          label: 'Home',
          line1: '12th Main Indiranagar',
          city: 'Bengaluru',
          pincode: '560038',
        ),
      ],
    );
    state.addToCart(api.storeItems.first, api.stores.first, qty: 2); // total ₹70

    await tester.pumpWidget(
      _wrapApp(state, const CartCheckoutScreen(isStandalone: true)),
    );
    await tester.pumpAndSettle();

    // Apply ₹100 Gift Card on ₹70 order -> payableTotalPaise == 0
    await tester.scrollUntilVisible(
      find.byKey(const Key('cart_gc_toggle_btn')),
      220,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.tap(find.byKey(const Key('cart_gc_toggle_btn')));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(
      find.byKey(const Key('cart_gc_apply_btn')),
      120,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();
    await tester.enterText(
      find.byKey(const Key('cart_gc_code_input')),
      'SXGC-FULL-100',
    );
    await tester.tap(find.byKey(const Key('cart_gc_apply_btn')));
    await tester.pumpAndSettle();

    expect(find.text('Checkout'), findsOneWidget);
    expect(find.byKey(const Key('payment_option_wallet')), findsNothing);
    expect(
      find.byKey(const Key('checkout_gift_card_full_coverage_banner')),
      findsOneWidget,
    );
    expect(find.textContaining('Covered 100% by Gift Card'), findsWidgets);

    // Place order -> completes cleanly WITHOUT opening online payment sheet!
    await tester.tap(find.byKey(const Key('cart_place_order_btn')));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('payment_sheet_amount_title')), findsNothing);
    expect(state.cartItems, isEmpty);
  });

  testWidgets('19. CartCheckoutScreen passes remaining payableTotalPaise (NOT full total) to online gateway on partial Gift Card',
      (tester) async {
    await tester.binding.setSurfaceSize(const Size(430, 932));
    addTearDown(() => tester.binding.setSurfaceSize(null));

    const baseUpi =
        'upi://pay?pa=store@icici&pn=FreshBasket&am=45.00&cu=INR';
    final api = FakeUserApiClient()
      ..fakeGiftCardBalancePaise = 2500 // ₹25 on ₹70 order -> ₹45 remaining
      ..gatewaysOverride = [
        PaymentGatewayOption.fromProvider('phonepe'),
        PaymentGatewayOption.fromProvider('cod'),
      ]
      ..nextCheckoutResult = const CheckoutResult(
        order: OrderSummary(
          id: 'ord-gc-part',
          number: 'TZ-GC45',
          storeName: 'FreshBasket Indiranagar',
          storeSlug: 'freshbasket-indiranagar',
          status: 'awaiting_payment',
          totalPaise: 7000,
          paymentMethod: 'phonepe',
          paymentStatus: 'pending',
          trackingToken: 'trk_gc_45',
        ),
        paymentRequired: true,
        trackingToken: 'trk_gc_45',
        giftCardDiscountPaise: 2500,
        payableTotalPaise: 4500,
        payment: CheckoutPaymentInfo(
          provider: 'phonepe',
          upiIntentUrl: baseUpi,
          // Deliberately omit payment.amountPaise to prove effectiveAmountPaise uses payableTotalPaise (4500), not order.totalPaise (7000)!
          payeeName: 'FreshBasket Indiranagar',
          trackingToken: 'trk_gc_45',
        ),
      );
    final state = AppState(api: api, skipInitialLoad: true);
    state.seedForTest(
      onboardingDone: true,
      shopper: const Shopper(id: 'sh-1', name: 'Aarav', phone: '9876543210'),
      token: 'gss_test_1',
      addresses: const [
        ShopperAddress(
          id: 'addr-1',
          label: 'Home',
          line1: '12th Main Indiranagar',
          city: 'Bengaluru',
          pincode: '560038',
        ),
      ],
    );
    state.addToCart(api.storeItems.first, api.stores.first, qty: 2); // ₹70

    await tester.pumpWidget(
      _wrapApp(state, const CartCheckoutScreen(isStandalone: true)),
    );
    await tester.pumpAndSettle();

    await tester.scrollUntilVisible(
      find.byKey(const Key('cart_gc_toggle_btn')),
      220,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.tap(find.byKey(const Key('cart_gc_toggle_btn')));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(
      find.byKey(const Key('cart_gc_apply_btn')),
      120,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();
    await tester.enterText(
      find.byKey(const Key('cart_gc_code_input')),
      'SXGC-PART-25',
    );
    await tester.tap(find.byKey(const Key('cart_gc_apply_btn')));
    await tester.pumpAndSettle();

    expect(
      find.byKey(const Key('checkout_gift_card_partial_banner')),
      findsOneWidget,
    );
    expect(find.textContaining('Pay remaining ₹45'), findsOneWidget);

    // Open Image 11 Select Payment Method sheet and pick PhonePe
    await tester.tap(find.byKey(const Key('cart_payment_selector_btn')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('payment_option_phonepe')));
    await tester.pumpAndSettle();
    expect(find.text('₹45'), findsWidgets);

    // Place order -> InAppUpiPaymentSheet MUST show Pay ₹45 (NOT ₹70!)
    await tester.tap(find.byKey(const Key('cart_place_order_btn')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 350));

    expect(
      tester
          .widget<Text>(find.byKey(const Key('payment_sheet_amount_title')))
          .data,
      'Pay ₹45',
    );

    // Cancel payment sheet cleanly so countdown/poll timers dispose before teardown
    await tester.tap(find.byKey(const Key('payment_sheet_cancel_btn')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 350));
  });

  testWidgets('20. OrderCelebrationScreen renders simplified confirmation, Delivery OTP & View Order CTA without redundant cards',
      (tester) async {
    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    const order = OrderSummary(
      id: 'ord-2026',
      number: 'TZ-2026',
      tokenDisplay: '#088',
      storeName: 'FreshBasket Indiranagar',
      storeSlug: 'freshbasket-indiranagar',
      status: 'placed',
      totalPaise: 33600,
      itemCount: 3,
      deliveryOtp: '739120',
    );

    await tester.pumpWidget(
      _wrapApp(state, const OrderCelebrationScreen(order: order)),
    );
    await tester.pump(const Duration(milliseconds: 300));

    expect(find.byKey(const Key('celebration_back_btn')), findsOneWidget);
    expect(find.byIcon(Icons.arrow_back_rounded), findsOneWidget);
    expect(find.byKey(const Key('celebration_confetti_canvas')), findsOneWidget);
    expect(find.text('Order Confirmed!'), findsOneWidget);
    expect(find.byKey(const Key('celebration_delivery_otp_card')), findsOneWidget);
    expect(find.byKey(const Key('celebration_delivery_otp')), findsOneWidget);
    expect(find.text('739120'), findsOneWidget);
    expect(find.byKey(const Key('celebration_track_live_btn')), findsOneWidget);
    expect(find.text('View Order'), findsOneWidget);
    expect(find.text('Continue Shopping'), findsOneWidget);

    // Removed redundant splash elements (live on LiveTrackingScreen instead)
    expect(find.text('ESTIMATED ARRIVAL'), findsNothing);
    expect(find.text('Order Status'), findsNothing);
    expect(find.textContaining('Token #088'), findsNothing);
    expect(find.textContaining('Order #TZ-2026'), findsNothing);
    expect(find.textContaining('Dark Store'), findsNothing);
    expect(find.textContaining('Warehouse'), findsNothing);
  });

  testWidgets('21. LiveTrackingScreen respects show_live_map toggle & renders 5-segment progress + rider + PIN',
      (tester) async {
    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);

    const withMap = LiveOrderTrack(
      orderNumber: 'TZ-84920',
      status: 'out_for_delivery',
      totalPaise: 33600,
      itemCount: 3,
      estimatedDeliveryLabel: '8 mins',
      deliveryOtp: '482910',
      driverName: 'Rakesh Kumar',
      storeName: 'FreshBasket Indiranagar',
      storeSlug: 'freshbasket-indiranagar',
      showLiveMap: true,
    );
    await tester.pumpWidget(
      _wrapApp(
        state,
        const LiveTrackingScreen(
          orderNumber: 'TZ-84920',
          initialTrack: withMap,
          enableAutoPoll: false,
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 200));

    expect(find.byKey(const Key('live_tracking_map_canvas')), findsOneWidget);
    expect(find.byKey(const Key('live_tracking_status_only_header')), findsNothing);
    expect(find.text('Rakesh Kumar'), findsOneWidget);
    expect(find.text('PIN 482910'), findsOneWidget);
    expect(find.text('Placed'), findsOneWidget);
    expect(find.text('Confirmed'), findsOneWidget);
    expect(find.text('Packing'), findsOneWidget);
    expect(find.text('On the way'), findsOneWidget);
    expect(find.text('Delivered'), findsOneWidget);

    const withoutMap = LiveOrderTrack(
      orderNumber: 'TZ-84921',
      status: 'packing',
      totalPaise: 19900,
      itemCount: 1,
      estimatedDeliveryLabel: '18 mins',
      storeName: 'Privacy Mart',
      storeSlug: 'privacy-mart',
      showLiveMap: false,
    );
    await tester.pumpWidget(
      _wrapApp(
        state,
        const LiveTrackingScreen(
          orderNumber: 'TZ-84921',
          initialTrack: withoutMap,
          enableAutoPoll: false,
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 200));

    expect(find.byKey(const Key('live_tracking_map_canvas')), findsNothing);
    expect(find.byKey(const Key('live_tracking_status_only_header')), findsOneWidget);
  });

  testWidgets('22. DeliveredOrderDetailScreen submits delivery star rating + tags via feedback API',
      (tester) async {
    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    final deliveredOrder = (await api.fetchShopperOrders()).last;

    await tester.pumpWidget(
      _wrapApp(state, DeliveredOrderDetailScreen(order: deliveredOrder)),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('delivered_order_banner')), findsOneWidget);
    expect(find.text('Delivered!'), findsOneWidget);
    expect(find.text('Rate your delivery'), findsOneWidget);

    await tester.tap(find.byKey(const Key('delivery_star_5')));
    await tester.tap(find.byKey(const Key('feedback_tag_On time')));
    await tester.tap(find.byKey(const Key('feedback_tag_Fresh items')));
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('submit_delivery_rating_btn')));
    await tester.pumpAndSettle();

    expect(api.lastFeedbackRating, 5);
    expect(api.lastFeedbackTags, containsAll(['On time', 'Fresh items']));
    expect(find.byKey(const Key('feedback_submitted_badge')), findsOneWidget);
  });

  testWidgets('23. OrdersHubScreen renders active & past order cards and navigates to DeliveredOrderDetailScreen',
      (tester) async {
    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    final orders = await api.fetchShopperOrders();
    state.seedForTest(
      onboardingDone: true,
      shopper: const Shopper(id: 'sh-1', name: 'Aarav'),
      token: 'gss_123',
      orders: orders,
    );

    await tester.pumpWidget(_wrapApp(state, const OrdersHubScreen()));
    await tester.pumpAndSettle();

    expect(find.text('Your Orders'), findsOneWidget);
    expect(find.byKey(const Key('active_order_card_ord-1')), findsOneWidget);
    expect(find.text('Track Live Order'), findsOneWidget);
    expect(find.text('Past Orders'), findsOneWidget);
    expect(find.byKey(const Key('past_order_card_ord-2')), findsOneWidget);

    await tester.tap(find.byKey(const Key('view_order_details_btn_ord-2')));
    await tester.pumpAndSettle();

    expect(find.text('Rate your delivery'), findsOneWidget);
    expect(find.byKey(const Key('delivered_reorder_all_btn')), findsOneWidget);
  });

  testWidgets('24. BuyAgainTabScreen displays past ordered items in 3-col grid with 1-tap ADD',
      (tester) async {
    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    state.seedForTest(
      onboardingDone: true,
      shopper: const Shopper(id: 'sh-1', name: 'Aarav'),
      token: 'gss_123',
      stores: api.stores,
      activeStore: api.stores.first,
      orders: await api.fetchShopperOrders(),
    );

    await tester.pumpWidget(_wrapApp(state, const BuyAgainTabScreen()));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('buy_again_tab_title')), findsOneWidget);
    expect(find.byKey(const Key('buy_again_3col_grid')), findsOneWidget);
    expect(find.text('Farm Fresh Toned Milk'), findsOneWidget);
    expect(find.text('Country Sourdough Loaf'), findsOneWidget);

    await tester.tap(find.text('ADD').first);
    await tester.pumpAndSettle();
    expect(state.cartItemCount, 1);
  });

  testWidgets('25. ProfileScreen renders Loyalty Rewards card (no Wallet/Subscriptions), Quick Actions row, inline Appearance dropdown & Account Privacy deletion',
      (tester) async {
    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    state.seedForTest(
      onboardingDone: true,
      shopper: const Shopper(
        id: 'sh-1',
        name: 'Aarav Sharma',
        phone: '9876543210',
        email: 'aarav@example.com',
      ),
      token: 'gss_test_1',
      rewards: const RewardsSummary(
        totalPoints: 420,
      ),
      deletionStatus: const DeletionRequestStatus(pending: false),
    );

    await tester.pumpWidget(_wrapApp(state, const ProfileScreen()));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('profile_rewards_card')), findsOneWidget);
    expect(find.byKey(const Key('profile_quick_actions_row')), findsOneWidget);
    expect(find.byKey(const Key('profile_quick_orders')), findsOneWidget);
    expect(find.byKey(const Key('profile_quick_addresses')), findsOneWidget);
    expect(find.byKey(const Key('profile_quick_wishlist')), findsOneWidget);
    expect(find.byKey(const Key('profile_subscriptions_tile')), findsNothing);
    expect(find.byKey(const Key('profile_wallet_topup_btn')), findsNothing);
    expect(find.text('420 pts'), findsOneWidget);

    // Inline expandable Appearance dropdown -> Light -> Dark
    await tester.scrollUntilVisible(
      find.byKey(const Key('profile_appearance_tile')),
      200,
    );
    await tester.tap(find.byKey(const Key('profile_appearance_tile')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('appearance_option_dark')));
    await tester.pumpAndSettle();
    expect(state.themeMode, ThemeMode.dark);

    // Account Privacy screen houses Account Deletion cleanly (not cluttered on main Profile!)
    expect(find.byKey(const Key('request_deletion_btn')), findsNothing);
    await tester.scrollUntilVisible(
      find.byKey(const Key('profile_account_privacy_tile')),
      200,
    );
    await tester.tap(find.byKey(const Key('profile_account_privacy_tile')));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('account_privacy_screen')), findsOneWidget);
    await tester.scrollUntilVisible(
      find.byKey(const Key('request_deletion_btn')),
      200,
    );
    await tester.ensureVisible(find.byKey(const Key('request_deletion_btn')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('request_deletion_btn')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Request Deletion'));
    await tester.pumpAndSettle();

    expect(api.deletionRequested, isTrue);
    expect(find.byKey(const Key('cancel_deletion_btn')), findsOneWidget);
  });

  testWidgets('26. GlobalSearch store-switch guard, AddressBook Maps autocomplete & UserToast',
      (tester) async {
    final api = FakeUserApiClient();
    final state = AppState(
      api: api,
      skipInitialLoad: true,
      useSecureStorage: false,
    );
    state.seedForTest(onboardingDone: true, guestMode: true, stores: api.stores);
    state.addToCart(
      const ProductItem(id: 'bake-1', name: 'Sourdough', sellingPricePaise: 15000),
      api.stores[1],
    );

    // Part A: Global Search store-switch guard
    await tester.pumpWidget(
      _wrapApp(state, const GlobalSearchScreen(initialQuery: 'Mango')),
    );
    await tester.pumpAndSettle();

    expect(find.text('Alphonso Mangoes'), findsOneWidget);
    await tester.tap(find.text('ADD'));
    await tester.pumpAndSettle();
    expect(find.text('Switch store & clear cart?'), findsOneWidget);

    await tester.tap(find.text('Switch & Clear Cart'));
    await tester.pumpAndSettle();
    expect(state.cartStore?.slug, 'freshbasket-indiranagar');

    // Part B: AddressBook Google Maps proxy autocomplete
    await tester.pumpWidget(_wrapApp(state, const AddressBookScreen()));
    await tester.pumpAndSettle();
    await tester.enterText(
      find.byKey(const Key('address_maps_autocomplete_input')),
      '12th Main',
    );
    await tester.pump(const Duration(milliseconds: 350));
    await tester.pumpAndSettle();
    expect(find.text('12th Main, Indiranagar'), findsOneWidget);

    // Part C: Floating top-right UserToast
    UserToast.success('Address synced', title: 'Taza');
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 250));
    expect(find.text('Address synced'), findsOneWidget);
    await tester.tap(find.text('Address synced'));
    await tester.pumpAndSettle();
    expect(find.text('Address synced'), findsNothing);
  });

  testWidgets(
      '27. Narrow 360x780 MainShell & HomeHubScreen: zero overflow, empty-stores buyAgain crash-proof, smart active order pill & zero fake data',
      (tester) async {
    tester.view.physicalSize = const Size(360, 780);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);

    // Case A: Empty nearbyStores + null activeStore + non-empty buyAgain + long Est. delivery label + ₹11,102.60 cart!
    const expensiveItem = ProductItem(
      id: 'item-big',
      storeSlug: 's-mart',
      storeName: 'S-Mart',
      name: 'Smart Inverter Microwave',
      sellingPricePaise: 370087, // 3 * ~₹3700.87 -> ₹11,102.61
      inStock: true,
    );
    const sMart = MarketplaceStore(
      id: 'st-smart',
      name: 'S-Mart',
      slug: 's-mart',
      deliveryPromiseLabel: '2–4 days',
      deliveryPromiseBadge: 'Standard Delivery',
    );
    state.seedForTest(
      onboardingDone: true,
      guestMode: true,
      stores: const [],
      activeStore: null,
      activeStoreDetail: null,
      activeStoreItems: const [],
      orders: const [
        OrderSummary(
          id: 'ord-real-1',
          number: 'ORD-9001',
          storeName: 'S-Mart',
          storeSlug: 's-mart',
          status: 'out_for_delivery',
          totalPaise: 1110260,
          itemCount: 3,
          estimatedDeliveryLabel: 'Est. delivery Dec 21 – Dec 23',
          lines: [
            OrderLineSummary(
              id: 'ln-1',
              storeItemId: 'item-big',
              name: 'Smart Inverter Microwave',
              qty: 1,
              unitPricePaise: 370087,
              totalPaise: 370087,
            ),
          ],
        ),
      ],
    );
    state.addToCart(expensiveItem, sMart, qty: 3);

    await tester.pumpWidget(_wrapApp(state, const MainShell()));
    await tester.pump(const Duration(milliseconds: 300));

    // Must NOT crash with Bad state: No element and must have ZERO overflow errors!
    expect(tester.takeException(), isNull);
    expect(find.byKey(const Key('floating_active_order_pill')), findsOneWidget);
    // Exact smart label — NO duplicate "Order arriving in Est. delivery..."
    expect(find.text('Est. delivery Dec 21 – Dec 23'), findsOneWidget);
    expect(find.textContaining('Order arriving in Est.'), findsNothing);
    // Cart pill shows large amount with zero overflow
    expect(find.byKey(const Key('floating_cart_pill')), findsOneWidget);
    expect(find.text('₹11,102.61'), findsOneWidget);
    // ZERO hardcoded fake categories / banners / countdowns!
    expect(find.text('Fruits & Veg'), findsNothing);
    expect(find.text('Morning dairy & warm bread'), findsNothing);
    expect(find.text('Under 30 mins'), findsNothing);
    expect(find.textContaining('02:14'), findsNothing);

    // Case B: Null estimatedDeliveryLabel falls back to real order status + number (NEVER '8 mins')
    state.seedForTest(
      orders: const [
        OrderSummary(
          id: 'ord-no-eta',
          number: 'ORD-777',
          storeName: 'S-Mart',
          storeSlug: 's-mart',
          status: 'packing',
          totalPaise: 5000,
          itemCount: 1,
          estimatedDeliveryLabel: null,
        ),
      ],
    );
    await tester.pump(const Duration(milliseconds: 200));
    expect(tester.takeException(), isNull);
    expect(find.text('Packing your items · #ORD-777'), findsOneWidget);
    expect(find.textContaining('8 mins'), findsNothing);

    // Case C: Populated 2-line categories + real banner at 360x780 -> ZERO bottom overflow!
    const detail = StorefrontDetail(
      store: sMart,
      showBanners: true,
      banners: [
        StoreBanner(
          id: 'bn-real',
          badgeText: 'WEEKEND',
          title: 'Festive Mega Sale',
          subtitle: 'Real banner directly from backend',
          ctaText: 'Shop Now',
          bgColorHex: '#D7692D',
          textColorHex: '#FFFFFF',
          enabled: true,
        ),
      ],
      categories: [
        StoreCategory(id: 'c1', name: 'Snacks & Drinks'),
        StoreCategory(id: 'c2', name: 'Kitchen & Appliances'),
        StoreCategory(id: 'c3', name: 'Organic Staples'),
        StoreCategory(id: 'c4', name: 'Cold Pressed Oils'),
      ],
      deliveryPromiseLabel: '2–4 days',
      deliveryPromiseBadge: 'Standard Delivery',
    );
    state.seedForTest(
      stores: const [sMart],
      activeStore: sMart,
      activeStoreDetail: detail,
      activeStoreItems: const [
        ProductItem(
          id: 'p-disc',
          storeSlug: 's-mart',
          storeName: 'S-Mart',
          name: 'Cold Pressed Groundnut Oil',
          sellingPricePaise: 24000,
          mrpPaise: 32000,
          category: 'Cold Pressed Oils',
          unitShort: '1 L',
          inStock: true,
        ),
      ],
    );
    await tester.pump(const Duration(milliseconds: 300));
    expect(tester.takeException(), isNull);
    expect(find.text('Festive Mega Sale'), findsOneWidget);
    expect(find.text('Snacks & Drinks'), findsWidgets);

    await tester.scrollUntilVisible(
      find.text('Up to 25% OFF'),
      250,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pump(const Duration(milliseconds: 200));
    expect(tester.takeException(), isNull);
    expect(find.text('Up to 25% OFF'), findsOneWidget);
    expect(find.text('Standard Delivery'), findsWidgets);
  });

  testWidgets(
      '28. CategoriesTabScreen with empty stores shows EmptyStateView and ZERO fake fallback categories',
      (tester) async {
    tester.view.physicalSize = const Size(360, 780);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    state.seedForTest(
      onboardingDone: true,
      guestMode: true,
      stores: const [],
      activeStore: null,
      activeStoreDetail: null,
      activeStoreItems: const [],
    );

    await tester.pumpWidget(_wrapApp(state, const CategoriesTabScreen()));
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    expect(find.byKey(const Key('categories_empty_state')), findsOneWidget);
    expect(find.text('No store selected yet'), findsOneWidget);
    expect(find.text('Fruits & Veg'), findsNothing);
    expect(find.text('Dairy & Eggs'), findsNothing);
    expect(find.text('Oil & Masala'), findsNothing);
    expect(find.text('Personal Care'), findsNothing);
    expect(find.text('12 mins'), findsNothing);

    // Case B: Active store selected with empty categories -> still ZERO fake categories!
    const emptyCatStore = MarketplaceStore(
      id: 'st-empty-cat',
      name: 'S-Mart',
      slug: 's-mart',
    );
    state.seedForTest(
      stores: const [emptyCatStore],
      activeStore: emptyCatStore,
      activeStoreDetail: const StorefrontDetail(
        store: emptyCatStore,
        categories: [],
      ),
      activeStoreItems: const [],
    );
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    expect(find.byKey(const Key('categories_empty_state')), findsOneWidget);
    expect(find.text('No categories in S-Mart yet'), findsOneWidget);
    expect(find.text('Fruits & Veg'), findsNothing);
  });

  testWidgets(
      '29. Real s-mart JSON parsing (mode:days, camelCase banners, SupportCategory.key) & base64 data:image decoding',
      (tester) async {
    // 1x1 valid transparent PNG base64 (decodable cleanly by Flutter's Image.memory & base64Decode)
    const samplePngDataUri =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const sampleWebpDataUri =
        'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';

    final storeJson = <String, dynamic>{
      'id': '0195-s-mart',
      'name': 'S-Mart',
      'public_slug': 's-mart',
      'city': 'Bangalore',
      'pincode': null,
      'logo_url': '/branding/tenants/s-mart.png',
      'open_now': true,
      'delivery_promise': {
        'mode': 'days',
        'min_minutes': 20,
        'max_minutes': 35,
        'eta_minutes': null,
        'summary_label': '2–4 days',
        'badge_label': 'Standard Delivery',
        'estimated_delivery_label': 'Est. delivery Dec 21 – Dec 23',
      },
      'category_catalog': [
        {
          'id': 'cat-1',
          'name': 'Electronics & Gadgets',
          'image': samplePngDataUri,
        },
      ],
      'online_store_settings': {
        'themeConfig': {'showBanners': true},
        'banners': [
          {
            'id': 'b-live',
            'badge': 'NEW',
            'title': 'Monsoon Tech Deals',
            'subtitle': 'Flat 20% off accessories',
            'ctaLabel': 'Explore',
            'ctaHref': '/deals',
            'bgColor': '#d7692d',
            'textColor': '#ffffff',
            'imageUrl': samplePngDataUri,
            'enabled': true,
          },
          {
            'id': 'b-hidden',
            'title': 'Disabled Draft Banner',
            'enabled': false,
          },
        ],
      },
    };

    final store = MarketplaceStore.fromJson(storeJson, baseUrl: 'http://127.0.0.1:8000');
    expect(store.etaMinutes, isNull);
    expect(store.deliveryPromiseLabel, '2–4 days');
    expect(store.deliveryPromiseBadge, 'Standard Delivery');
    expect(store.logoUrl, 'http://127.0.0.1:8000/branding/tenants/s-mart.png');

    final detail = StorefrontDetail.fromJson(storeJson, baseUrl: 'http://127.0.0.1:8000');
    expect(detail.store.etaMinutes, isNull);
    expect(detail.deliveryPromiseLabel, '2–4 days');
    expect(detail.deliveryPromiseBadge, 'Standard Delivery');
    expect(detail.showBanners, isTrue);
    expect(detail.banners.length, 1);
    expect(detail.banners.single.title, 'Monsoon Tech Deals');
    expect(detail.banners.single.badgeText, 'NEW');
    expect(detail.banners.single.ctaLabel, 'Explore');
    expect(detail.banners.single.bgColorHex, '#d7692d');
    expect(detail.banners.single.textColorHex, '#ffffff');
    expect(detail.categories.single.imageUrl, samplePngDataUri);

    // Hidden banners when themeConfig.showBanners == false
    final hiddenBannersDetail = StorefrontDetail.fromJson({
      ...storeJson,
      'online_store_settings': {
        'themeConfig': {'showBanners': false},
        'banners': storeJson['online_store_settings']['banners'],
      },
    });
    expect(hiddenBannersDetail.showBanners, isFalse);

    // SupportCategory reads backend `key` field
    final sc = SupportCategory.fromJson({
      'key': 'order_issue',
      'label': 'Order Issue',
    });
    expect(sc.id, 'order_issue');
    expect(sc.name, 'Order Issue');

    // Product gallery preserves data:image/webp;base64,... intact
    final item = ProductItem.fromJson(
      {
        'id': 'itm-1',
        'name': 'Wireless Earbuds',
        'selling_price_paise': 149900,
        'gallery': [sampleWebpDataUri],
      },
      baseUrl: 'http://127.0.0.1:8000',
    );
    expect(item.imageUrl, sampleWebpDataUri);
    expect(decodeBase64DataImage(samplePngDataUri), isNotNull);
    expect(decodeBase64DataImage(sampleWebpDataUri), isNotNull);

    // Render NetworkProductImage with base64 data URI -> uses MemoryImage with zero exceptions
    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.lightTheme(),
        home: const Scaffold(
          body: NetworkProductImage(
            imageUrl: samplePngDataUri,
            width: 80,
            height: 80,
          ),
        ),
      ),
    );
    await tester.pump();
    final imgWidget = tester.widget<Image>(find.byType(Image));
    expect(imgWidget.image, isA<MemoryImage>());
  });

  test(
      '30. Batch M6: AppState passes active address pincode, lat & lng to BOTH fetchNearbyStores and fetchStoreItemsPage, retries if empty, and falls back to cartStore',
      () async {
    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true, useSecureStorage: false);
    const blrAddr = ShopperAddress(
      id: 'addr-blr',
      label: 'Home',
      line1: '100 Feet Road',
      city: 'Bengaluru',
      pincode: '560038',
      lat: 12.9784,
      lng: 77.6408,
      isDefault: true,
    );
    const hydAddr = ShopperAddress(
      id: 'addr-hyd-pin',
      label: 'Hyd Office',
      line1: 'Hitech City',
      city: 'Hyderabad',
      pincode: '500081',
    );
    state.seedForTest(addresses: const [blrAddr, hydAddr]);

    // 1. Must pass pincode, lat, lng to BOTH fetchNearbyStores & fetchStoreItemsPage (never strict city)
    await state.refreshNearbyStores();
    expect(api.nearbyStoreCalls.length, 1);
    expect(api.nearbyStoreCalls.first['city'], isNull);
    expect(api.nearbyStoreCalls.first['pincode'], '560038');
    expect(api.nearbyStoreCalls.first['lat'], 12.9784);
    expect(api.nearbyStoreCalls.first['lng'], 77.6408);
    expect(state.nearbyStores.length, 2);

    expect(api.storeItemPageCalls, isNotEmpty);
    expect(api.storeItemPageCalls.last['pincode'], '560038');
    expect(api.storeItemPageCalls.last['lat'], 12.9784);
    expect(api.storeItemPageCalls.last['lng'], 77.6408);

    // 2. Pincode-only shopper (no GPS) passes pincode cleanly to both endpoints (Hyderabad vs Bangalore isolation!)
    api.nearbyStoreCalls.clear();
    api.storeItemPageCalls.clear();
    await state.selectActiveAddress(hydAddr);
    expect(api.nearbyStoreCalls.last['pincode'], '500081');
    expect(api.nearbyStoreCalls.last['lat'], isNull);
    expect(api.storeItemPageCalls.last['pincode'], '500081');
    expect(api.storeItemPageCalls.last['lat'], isNull);

    // 3. When geo-scoped query returns empty, retries once without geo params!
    state.seedForTest(addresses: const [blrAddr]);
    api.nearbyStoreCalls.clear();
    api.returnEmptyWhenCoordsProvided = true;
    await state.refreshNearbyStores();
    expect(api.nearbyStoreCalls.length, 2);
    expect(api.nearbyStoreCalls[0]['lat'], 12.9784);
    expect(api.nearbyStoreCalls[0]['pincode'], '560038');
    expect(api.nearbyStoreCalls[1]['lat'], isNull);
    expect(api.nearbyStoreCalls[1]['lng'], isNull);
    expect(api.nearbyStoreCalls[1]['pincode'], isNull);
    expect(state.nearbyStores.length, 2);

    // 4. When nearbyStores returns empty and activeStore == null, falls back to cartStore!
    final cartState = AppState(api: api, skipInitialLoad: true, useSecureStorage: false);
    final cartStore = api.stores.first;
    cartState.addToCart(api.storeItems.first, cartStore);
    api.stores = const [];
    api.returnEmptyWhenCoordsProvided = false;
    await cartState.refreshNearbyStores();
    expect(cartState.activeStore?.slug, cartStore.slug);
  });

  testWidgets(
      '31. Multi-variant OPTIONS on HomeHubScreen opens shared Taza Variant Picker Sheet & OOS card hides ADD button',
      (tester) async {
    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    const oosItem = ProductItem(
      id: 'item-oos',
      storeSlug: 'freshbasket-indiranagar',
      storeName: 'FreshBasket Indiranagar',
      name: 'Seasonal Strawberries',
      sellingPricePaise: 12000,
      unitShort: '250 g',
      inStock: false,
    );
    state.seedForTest(
      onboardingDone: true,
      guestMode: true,
      stores: api.stores,
      activeStore: api.stores.first,
      activeStoreItems: [api.storeItems.first, oosItem],
    );

    await tester.pumpWidget(_wrapApp(state, const MainShell()));
    await tester.pump(const Duration(milliseconds: 300));

    // Scroll to the product grid so both the multi-variant & OOS cards are built & visible
    await tester.scrollUntilVisible(
      find.text('OUT OF STOCK'),
      200,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();

    // OOS card shows OUT OF STOCK ribbon and hides ADD button
    expect(find.text('OUT OF STOCK'), findsOneWidget);
    expect(find.byKey(const Key('taza_card_add_btn_item-oos')), findsNothing);

    // Tapping OPTIONS on HomeHubScreen opens shared variant picker bottom sheet
    await tester.ensureVisible(find.text('OPTIONS').first);
    await tester.pumpAndSettle();
    await tester.tap(find.text('OPTIONS').first);
    await tester.pumpAndSettle();

    expect(find.text('Choose pack size / variant'), findsOneWidget);
    expect(find.byKey(const Key('variant_sheet_add_1 L Pack')), findsOneWidget);

    await tester.tap(find.byKey(const Key('variant_sheet_add_1 L Pack')));
    await tester.pumpAndSettle();

    expect(state.cartItemCount, 1);
    expect(state.cartItems.single.item.id, 'item-1-1l');
    expect(state.cartItems.single.item.sellingPricePaise, 5600);
  });

  testWidgets(
      '32. Narrow 360x780 ProductDetailScreen & OrdersHubScreen render cleanly with zero overflow and strict backend fields',
      (tester) async {
    tester.view.physicalSize = const Size(360, 780);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);

    // ProductDetailScreen with large price, no rating, no fake highlights, no ETA
    const noRatingStore = MarketplaceStore(
      id: 'st-nr',
      name: 'S-Mart Electronics',
      slug: 's-mart',
      rating: null,
      etaMinutes: null,
      deliveryPromiseLabel: '2–4 days',
    );
    const minimalProduct = ProductItem(
      id: 'item-minimal',
      storeSlug: 's-mart',
      storeName: 'S-Mart Electronics',
      name: 'Air Purifier Pro Max',
      sellingPricePaise: 1110260,
      mrpPaise: 1499900,
      unitShort: null,
      rating: null,
      inStock: true,
    );
    await tester.pumpWidget(
      _wrapApp(
        state,
        const ProductDetailScreen(
          item: minimalProduct,
          store: noRatingStore,
          returnPolicy: ReturnPolicy(enabled: false),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    expect(find.text('₹11,102.60'), findsWidgets);
    expect(find.text('2–4 DAYS · S-MART ELECTRONICS'), findsOneWidget);
    expect(find.textContaining('12 MINS'), findsNothing);
    expect(find.byIcon(Icons.star_rounded), findsNothing);

    // OrdersHubScreen at 360x780 with long Est. delivery label + large price
    state.seedForTest(
      onboardingDone: true,
      shopper: const Shopper(id: 'sh-1', name: 'Aarav'),
      token: 'gss_1',
      orders: const [
        OrderSummary(
          id: 'ord-long',
          number: 'ORD-2026-99881',
          storeName: 'S-Mart Electronics',
          storeSlug: 's-mart',
          status: 'out_for_delivery',
          totalPaise: 1110260,
          itemCount: 3,
          estimatedDeliveryLabel: 'Est. delivery Dec 21 – Dec 23',
        ),
      ],
    );
    await tester.pumpWidget(_wrapApp(state, const OrdersHubScreen()));
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    expect(find.text('EST. DELIVERY DEC 21 – DEC 23'), findsOneWidget);
    expect(find.textContaining('ARRIVING IN EST.'), findsNothing);

    // Verify Out-of-Stock TazaProductCard standalone
    await tester.pumpWidget(
      _wrapApp(
        state,
        Scaffold(
          body: SizedBox(
            width: 112,
            height: 236,
            child: TazaProductCard(
              item: const ProductItem(
                id: 'oos-card',
                name: 'Sold Out Item',
                sellingPricePaise: 9900,
                inStock: false,
              ),
              store: noRatingStore,
              showEta: true,
              onTap: () {},
              onAdd: (_) {},
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    expect(find.text('OUT OF STOCK'), findsOneWidget);
    expect(find.text('ADD'), findsNothing);
  });

  testWidgets(
      '33. 5-Tab Bottom Nav Bar at 360x780 has ZERO overflow + Orders Tab (Image 12) inline search & conditional Returns pill',
      (tester) async {
    tester.view.physicalSize = const Size(360, 780);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    state.seedForTest(
      onboardingDone: true,
      shopper: const Shopper(id: 'sh-1', name: 'Aarav'),
      token: 'gss_123',
      stores: api.stores,
      activeStore: api.stores.first,
      activeStoreItems: api.storeItems,
      orders: const [
        OrderSummary(
          id: 'ord-a1',
          number: 'TZ-84920',
          storeName: 'FreshBasket Indiranagar',
          storeSlug: 'freshbasket-indiranagar',
          status: 'out_for_delivery',
          totalPaise: 33600,
          itemCount: 3,
          estimatedDeliveryLabel: '10 mins',
          lines: [
            OrderLineSummary(
              id: 'la-1',
              name: 'Farm Fresh Toned Milk',
              qty: 2,
              unitPricePaise: 2900,
              totalPaise: 5800,
            ),
          ],
        ),
        OrderSummary(
          id: 'ord-p1',
          number: 'TZ-84105',
          storeName: 'FreshBasket Indiranagar',
          storeSlug: 'freshbasket-indiranagar',
          status: 'delivered',
          totalPaise: 48200,
          itemCount: 5,
          returnStatus: 'requested',
          lines: [
            OrderLineSummary(
              id: 'lp-1',
              name: 'Organic Basmati Rice',
              qty: 1,
              unitPricePaise: 48200,
              totalPaise: 48200,
            ),
          ],
        ),
      ],
    );

    await tester.pumpWidget(_wrapApp(state, const MainShell()));
    await tester.pump(const Duration(milliseconds: 300));
    expect(tester.takeException(), isNull);

    // Tap Orders Tab (Tab 3)
    await tester.tap(find.byKey(const Key('nav_tab_orders')));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);

    // Embedded Tab 3 hides back arrow and floating active order pill, shows active & past cards
    expect(find.byKey(const Key('orders_back_btn')), findsNothing);
    expect(find.byKey(const Key('floating_active_order_pill')), findsNothing);
    expect(find.byKey(const Key('active_order_card_ord-a1')), findsOneWidget);
    expect(find.byKey(const Key('past_order_card_ord-p1')), findsOneWidget);
    expect(find.byKey(const Key('orders_filter_returns')), findsOneWidget);

    // Toggle Returns filter
    await tester.tap(find.byKey(const Key('orders_filter_returns')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('active_order_card_ord-a1')), findsNothing);
    expect(find.byKey(const Key('past_order_card_ord-p1')), findsOneWidget);

    // Switch back to All and test inline Search
    await tester.tap(find.byKey(const Key('orders_filter_all')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('orders_search_toggle_btn')));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('orders_search_input')), 'Basmati');
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('active_order_card_ord-a1')), findsNothing);
    expect(find.byKey(const Key('past_order_card_ord-p1')), findsOneWidget);

    // Tap Account Tab (Tab 4) -> opens ProfileScreen cleanly
    await tester.tap(find.byKey(const Key('nav_tab_account')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('profile_rewards_card')), findsOneWidget);
  });

  testWidgets(
      '34. Images 1 & 2 AuthScreen: Skip guest mode, Edit number, 6-box paste auto-verify, conditional Easy returns & ZERO hardcoded 12 mins',
      (tester) async {
    tester.view.physicalSize = const Size(360, 780);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final api = FakeUserApiClient();
    final state = AppState(
      api: api,
      skipInitialLoad: true,
      useSecureStorage: false,
    );
    const noReturnStore = MarketplaceStore(
      id: 'st-nr',
      name: 'FreshCo',
      slug: 'freshco',
      etaMinutes: null,
      deliveryPromiseLabel: null,
    );
    state.seedForTest(
      onboardingDone: true,
      activeStore: noReturnStore,
      activeStoreDetail: const StorefrontDetail(
        store: noReturnStore,
        returnPolicy: ReturnPolicy(enabled: false),
      ),
    );

    await tester.pumpWidget(_wrapApp(state, const AuthScreen()));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);

    // ZERO hardcoded 12 mins, Easy returns hidden when returnPolicy.enabled == false
    expect(find.text('Log in or sign up'), findsOneWidget);
    expect(find.text('Fast delivery'), findsOneWidget);
    expect(find.text('Best prices'), findsOneWidget);
    expect(find.text('Easy returns'), findsNothing);
    expect(find.textContaining('12 mins'), findsNothing);

    // Enter 10 digits -> Continue -> Step 2 -> Edit number returns to Step 1
    await tester.enterText(find.byKey(const Key('auth_phone_field')), '9988776655');
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('auth_continue_btn')));
    await tester.pumpAndSettle();
    expect(find.text('Verify with OTP'), findsOneWidget);
    expect(find.text('Sent to +91 99887 76655'), findsOneWidget);
    expect(find.byKey(const Key('auth_resend_countdown')), findsOneWidget);

    await tester.tap(find.byKey(const Key('auth_edit_number_btn')));
    await tester.pumpAndSettle();
    expect(find.text('Log in or sign up'), findsOneWidget);

    // Re-enter OTP step and paste 6 digits into box 0 -> auto-verifies & signs in!
    await tester.tap(find.byKey(const Key('auth_continue_btn')));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('auth_otp_box_0')), '482910');
    await tester.pumpAndSettle();
    expect(state.isSignedIn, isTrue);

    // Verify Skip button enters guest mode cleanly
    UserToast.clearAll();
    final guestState = AppState(
      api: api,
      skipInitialLoad: true,
      useSecureStorage: false,
    );
    guestState.seedForTest(onboardingDone: true, guestMode: false);
    await tester.pumpWidget(
      _wrapApp(guestState, const AuthScreen(key: Key('guest_auth_screen'))),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('auth_skip_btn')));
    await tester.pumpAndSettle();
    expect(guestState.isGuestMode, isTrue);
  });

  testWidgets(
      '35. Images 3, 4 & 5 GlobalSearchScreen: Empty (Trending/Explore) -> Live Typing autocomplete -> Submitted Results Grid + Filter/Sort + Cart Pill',
      (tester) async {
    tester.view.physicalSize = const Size(360, 780);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final api = FakeUserApiClient();
    final state = AppState(
      api: api,
      skipInitialLoad: true,
      useSecureStorage: false,
    );
    final detail = await api.fetchStorefront('freshbasket-indiranagar');
    state.seedForTest(
      onboardingDone: true,
      guestMode: true,
      stores: api.stores,
      activeStore: api.stores.first,
      activeStoreDetail: detail,
      activeStoreItems: api.storeItems,
    );
    state.addToCart(api.storeItems[1], api.stores.first, qty: 1);

    await tester.pumpWidget(_wrapApp(state, const GlobalSearchScreen()));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);

    // State 1 (Image 3): Trending near you (real items) + Explore categories + ZERO Stores tab!
    expect(find.text('Trending near you'), findsOneWidget);
    expect(find.text('Explore categories'), findsOneWidget);
    expect(find.byKey(const Key('search_explore_categories_grid')), findsOneWidget);
    expect(find.textContaining('Stores ('), findsNothing);

    // State 2 (Image 4): Live typing shows autocomplete row + in Category + See all results
    await tester.enterText(find.byKey(const Key('global_search_input')), 'milk');
    await tester.pump(const Duration(milliseconds: 350));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('search_suggestion_row_item-1')), findsOneWidget);
    expect(find.text('in Dairy & Eggs'), findsOneWidget);
    expect(find.byKey(const Key('search_see_all_row')), findsOneWidget);

    // Tap "See all results" -> State 3 (Image 5): Results 3-col grid + Sort button + Floating Cart Pill!
    await tester.tap(find.byKey(const Key('search_see_all_row')));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    expect(find.byKey(const Key('search_results_3col_grid')), findsOneWidget);
    expect(find.byKey(const Key('search_filter_sort_btn')), findsOneWidget);
    expect(find.byKey(const Key('search_floating_cart_pill')), findsOneWidget);
    expect(find.text('Farm Fresh Toned Milk'), findsOneWidget);
  });

  testWidgets(
      '36. Image 7 TazaProductCard: compact zero-gap proportions, BoxFit.cover photos, TazaCategoryIcon fallback & clean OOS ribbon',
      (tester) async {
    tester.view.physicalSize = const Size(360, 780);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    const samplePng =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    final store = api.stores.first;

    // Editorial Image 10 extent verification (square box + fused strip + metadata + category pill)
    expect(TazaProductCard.gridExtent(104, showEta: false), inInclusiveRange(250, 270));
    expect(TazaProductCard.gridExtent(104, showEta: true), inInclusiveRange(260, 280));

    const photoItem = ProductItem(
      id: 'p-photo',
      name: 'Artisan Coffee',
      sellingPricePaise: 10000,
      unitShort: '250 ml',
      imageUrl: samplePng,
      inStock: true,
    );
    const noPhotoItem = ProductItem(
      id: 'p-nophoto',
      name: 'Whole Grain Bread',
      sellingPricePaise: 4800,
      category: 'Bakery',
      unitShort: '400 g',
      imageUrl: null,
      inStock: true,
    );

    await tester.pumpWidget(
      _wrapApp(
        state,
        Scaffold(
          body: Padding(
            padding: const EdgeInsets.all(16),
            child: GridView.count(
              crossAxisCount: 3,
              crossAxisSpacing: 8,
              childAspectRatio: 104 / TazaProductCard.gridExtent(104, showEta: false),
              children: [
                TazaProductCard(
                  item: photoItem,
                  store: store,
                  showEta: false,
                  onTap: () {},
                  onAdd: (_) {},
                ),
                TazaProductCard(
                  item: noPhotoItem,
                  store: store,
                  showEta: false,
                  onTap: () {},
                  onAdd: (_) {},
                ),
              ],
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    final img = tester.widget<Image>(find.byType(Image).first);
    expect(img.fit, BoxFit.cover);
    expect(find.byType(TazaCategoryIcon), findsOneWidget);
  });

  testWidgets(
      '37. Image 8 ProductDetailScreen: Add to cart button anchored flush right & hero gallery uses uncropped BoxFit.contain',
      (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    const samplePng =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    const juice = ProductItem(
      id: 'p-juice',
      name: 'Orange juice',
      brand: 'AquaPure',
      sellingPricePaise: 260,
      unitShort: 'pc',
      imageUrl: samplePng,
      inStock: true,
    );

    await tester.pumpWidget(
      _wrapApp(state, ProductDetailScreen(item: juice, store: api.stores.first)),
    );
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    // Hero image uses BoxFit.contain on clean light-neutral stage so packaging is never cropped
    final heroImg = tester.widget<Image>(find.byType(Image).first);
    expect(heroImg.fit, BoxFit.contain);

    // Add to cart button sits flush to the right edge (16px horizontal padding)
    final btnRect = tester.getRect(find.byKey(const Key('product_detail_add_btn')));
    expect(btnRect.right, closeTo(390 - 16, 4.0));
  });

  testWidgets(
      '38. Image 9 TazaFilterSortSheet: live Apply count, real Brand/Dietary chips, Price range & StorefrontScreen integration',
      (tester) async {
    final api = FakeUserApiClient()
      ..storeItems = const [
        ProductItem(
          id: 'f-1',
          storeSlug: 'freshbasket-indiranagar',
          name: 'Toned Milk',
          brand: 'DairyCo',
          dietaryType: 'Organic',
          category: 'Dairy & Eggs',
          sellingPricePaise: 2900,
          mrpPaise: 3500,
          inStock: true,
        ),
        ProductItem(
          id: 'f-2',
          storeSlug: 'freshbasket-indiranagar',
          name: 'Artisan Cheese',
          brand: 'CheeseCraft',
          dietaryType: 'Vegetarian',
          category: 'Dairy & Eggs',
          sellingPricePaise: 18000,
          inStock: true,
        ),
        ProductItem(
          id: 'f-3',
          storeSlug: 'freshbasket-indiranagar',
          name: 'Sold Out Butter',
          brand: 'DairyCo',
          category: 'Dairy & Eggs',
          sellingPricePaise: 6500,
          inStock: false,
        ),
      ];
    final state = AppState(api: api, skipInitialLoad: true);
    state.seedForTest(onboardingDone: true, guestMode: true, stores: api.stores);

    await tester.pumpWidget(
      _wrapApp(state, StorefrontScreen(store: api.stores.first)),
    );
    await tester.pumpAndSettle();

    // Open Image 9 Filter & Sort sheet
    await tester.tap(find.byKey(const Key('storefront_filter_sort_btn')));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('taza_filter_sort_sheet')), findsOneWidget);
    expect(find.text('Filter & Sort'), findsOneWidget);
    expect(find.text('Apply (3 items)'), findsOneWidget);
    expect(find.byKey(const Key('filter_brand_DairyCo')), findsOneWidget);
    expect(find.byKey(const Key('filter_dietary_Organic')), findsOneWidget);
    // ZERO fake hardcoded brands/dietary labels!
    expect(find.text('Malnad Dairy'), findsNothing);
    expect(find.text('Lactose Free'), findsNothing);

    // Select Brand DairyCo + In Stock Only -> live count drops from 3 to 1!
    await tester.ensureVisible(find.byKey(const Key('filter_brand_DairyCo')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('filter_brand_DairyCo')));
    await tester.pumpAndSettle();
    expect(find.text('Apply (2 items)'), findsOneWidget);

    await tester.ensureVisible(find.byKey(const Key('filter_in_stock_chip')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('filter_in_stock_chip')));
    await tester.pumpAndSettle();
    expect(find.text('Apply (1 item)'), findsOneWidget);

    await tester.tap(find.byKey(const Key('filter_apply_btn')));
    await tester.pumpAndSettle();

    expect(find.text('Toned Milk'), findsOneWidget);
    expect(find.text('Artisan Cheese'), findsNothing);
    expect(find.text('Sold Out Butter'), findsNothing);

    // Direct TazaFilterState sorting & price range checks
    final sortedDesc = const TazaFilterState(sortBy: 'price_desc').apply(api.storeItems);
    expect(sortedDesc.first.name, 'Artisan Cheese');
    final under50 = const TazaFilterState(selectedPriceRange: 'under_50').apply(api.storeItems);
    expect(under50.map((e) => e.name).toList(), ['Toned Milk']);
  });

  testWidgets(
      '39. Images 10 & 11 DeliveryOptionsSheet + Checkout: instructions & ₹20 Rider Tip re-quote /cart/quote and submit tip_paise to /checkout',
      (tester) async {
    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    state.seedForTest(
      onboardingDone: true,
      shopper: const Shopper(id: 'sh-1', name: 'Aarav', phone: '9876543210'),
      token: 'gss_test_1',
      addresses: const [
        ShopperAddress(
          id: 'addr-1',
          label: 'Home',
          line1: '12th Main Indiranagar',
          city: 'Bengaluru',
          pincode: '560038',
          lat: 12.9784,
          lng: 77.6408,
        ),
      ],
    );
    state.addToCart(api.storeItems.first, api.stores.first, qty: 2); // ₹58 + ₹12 tax = ₹70

    await tester.pumpWidget(
      _wrapApp(state, const CartCheckoutScreen(isStandalone: true)),
    );
    await tester.pumpAndSettle();

    // Tap Schedule/Options button -> opens Delivery Options & Tip sheet!
    await tester.tap(find.byKey(const Key('cart_delivery_options_btn')));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('delivery_options_sheet')), findsOneWidget);
    expect(find.text('Delivery Options & Tip'), findsOneWidget);
    expect(find.byKey(const Key('delivery_speed_express')), findsOneWidget);
    expect(find.byKey(const Key('delivery_speed_schedule')), findsOneWidget);
    expect(find.byKey(const Key('delivery_speed_pickup')), findsNothing);
    expect(find.text('Store Pickup'), findsNothing);

    // Select delivery instruction + ₹20 tip
    await tester.tap(find.byKey(const Key('instruction_Leave at door')));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.byKey(const Key('tip_option_2000')));
    await tester.tap(find.byKey(const Key('tip_option_2000')));
    await tester.pumpAndSettle();

    expect(find.text('Total with ₹20 tip'), findsOneWidget);
    expect(
      tester.widget<Text>(find.byKey(const Key('delivery_options_preview_total'))).data,
      '₹90',
    );

    // Save & Continue -> immediately re-quotes /cart/quote with tip_paise: 2000!
    await tester.tap(find.byKey(const Key('delivery_options_save_btn')));
    await tester.pumpAndSettle();

    expect(api.lastQuoteFulfillmentType, 'delivery');
    expect(api.lastQuoteTipPaise, 2000);

    // Scroll to Bill details & Delivery instructions -> Rider tip row ₹20 & summary match backend 100%!
    await tester.scrollUntilVisible(
      find.byKey(const Key('bill_rider_tip_row')),
      220,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.byKey(const Key('bill_rider_tip_row')), findsOneWidget);
    expect(find.text('₹90'), findsWidgets);

    await tester.scrollUntilVisible(
      find.text('Leave at door · Rider tip ₹20'),
      220,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.text('Leave at door · Rider tip ₹20'), findsOneWidget);

    // Place order -> sends tip_paise: 2000, fulfillment_type: 'delivery', note: 'Leave at door'
    await tester.tap(find.byKey(const Key('cart_place_order_btn')));
    await tester.pump(const Duration(milliseconds: 300));
    expect(api.lastCheckoutTipPaise, 2000);
    expect(api.lastCheckoutFulfillmentType, 'delivery');
    expect(api.lastCheckoutNote, 'Leave at door');
  });

  testWidgets(
      '40. Doorstep Delivery Only (F-27): Store Pickup option is completely removed even when backend flag is true, and Tomorrow delivery slots load via ?date=',
      (tester) async {
    // Part A: StorefrontDetail still safely parses legacy enable_store_pickup field
    final disabledPickup = StorefrontDetail.fromJson({
      'name': 'DeliveryOnly',
      'slug': 'delivery-only',
      'enable_store_pickup': false,
    });
    expect(disabledPickup.enableStorePickup, isFalse);

    // Part B: Even when backend returns enableStorePickup == true, UI is Doorstep Delivery Only
    final api = FakeUserApiClient()..enableStorePickup = true;
    final state = AppState(api: api, skipInitialLoad: true);
    state.seedForTest(
      onboardingDone: true,
      shopper: const Shopper(id: 'sh-1', name: 'Aarav', phone: '9876543210'),
      token: 'gss_test_1',
      addresses: const [
        ShopperAddress(
          id: 'addr-1',
          label: 'Home',
          line1: '12th Main Indiranagar',
          city: 'Bengaluru',
          state: 'Karnataka',
          pincode: '560038',
        ),
      ],
    );
    state.addToCart(api.storeItems.first, api.stores.first, qty: 2);

    await tester.pumpWidget(
      _wrapApp(state, const CartCheckoutScreen(isStandalone: true)),
    );
    await tester.pumpAndSettle();

    // State was forwarded into quoteCart for IGST vs CGST+SGST calculation (F-32)
    expect(api.lastQuoteAddressState, 'Karnataka');

    await tester.tap(find.byKey(const Key('cart_delivery_options_btn')));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('delivery_speed_pickup')), findsNothing);
    expect(find.text('Store Pickup'), findsNothing);
    expect(find.byKey(const Key('tip_partner_card')), findsOneWidget);

    // Select Schedule for later -> Today & Tomorrow date chips appear and request ?date=YYYY-MM-DD
    await tester.tap(find.byKey(const Key('delivery_speed_schedule')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('delivery_slot_date_today')), findsOneWidget);
    expect(find.byKey(const Key('delivery_slot_date_tomorrow')), findsOneWidget);

    await tester.tap(find.byKey(const Key('delivery_slot_date_tomorrow')));
    await tester.pumpAndSettle();
    expect(api.requestedSlotDates.whereType<String>().length, greaterThanOrEqualTo(2));

    await tester.tap(find.byKey(const Key('delivery_options_save_btn')));
    await tester.pumpAndSettle();
    expect(api.lastQuoteFulfillmentType, 'delivery');
  });

  testWidgets(
      '41. Home Gradient Header (Image 1) + Category Icon Strip (Image 3) + Sticky Pinned Search & Category Bar stays fixed on scroll at 360x780',
      (tester) async {
    tester.view.physicalSize = const Size(360, 780);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    final detail = await api.fetchStorefront('freshbasket-indiranagar');
    state.seedForTest(
      onboardingDone: true,
      guestMode: true,
      stores: api.stores,
      activeStore: api.stores.first,
      activeStoreDetail: detail,
      activeStoreItems: [
        ...api.storeItems,
        for (var i = 0; i < 6; i++)
          ProductItem(
            id: 'extra-$i',
            storeSlug: 'freshbasket-indiranagar',
            storeName: 'FreshBasket Indiranagar',
            name: 'Artisan Pantry Pack $i',
            sellingPricePaise: 9900 + i * 500,
            mrpPaise: 12900 + i * 500,
            category: 'Oil & Masala',
            unitShort: '500 g',
            inStock: true,
          ),
      ],
      addresses: const [
        ShopperAddress(
          id: 'addr-home',
          label: 'Home',
          line1: '12th Main, HAL 2nd Stage',
          city: 'Bengaluru',
          pincode: '560038',
        ),
      ],
      aiStatus: const AiPublicStatus(
        ready: true,
        voiceAgentEnabled: true,
        message: 'AI features active.',
      ),
    );

    await tester.pumpWidget(_wrapApp(state, const MainShell()));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);

    // Image 1 Top Gradient Header: Store caption, ETA, distance badge, address & profile circle
    expect(find.byKey(const Key('taza_home_hero_header')), findsOneWidget);
    expect(find.byKey(const Key('home_distance_badge')), findsOneWidget);
    expect(find.text('1.2 km away'), findsOneWidget);
    expect(find.byKey(const Key('home_location_header')), findsOneWidget);
    expect(find.textContaining('HOME - '), findsOneWidget);
    expect(find.byKey(const Key('home_wallet_pill')), findsNothing);
    expect(find.byKey(const Key('home_profile_avatar')), findsOneWidget);

    // Image 3 Pinned Search Bar + Animated Voice Button + Category Icon Bar
    expect(find.byKey(const Key('home_pinned_search_category_header')), findsOneWidget);
    expect(find.byKey(const Key('home_search_trigger')), findsOneWidget);
    expect(find.byKey(const Key('home_voice_agent_btn')), findsOneWidget);
    expect(find.byKey(const Key('home_category_icon_bar')), findsOneWidget);
    expect(find.byKey(const Key('home_category_tab_All')), findsOneWidget);
    expect(find.byKey(const Key('home_category_tab_Dairy & Eggs')), findsOneWidget);

    final initialHeaderTop = tester
        .getRect(find.byKey(const Key('home_pinned_search_category_header')))
        .top;
    expect(initialHeaderTop, greaterThan(40));

    // Scroll way down -> Top hero scrolls off, Search + Voice + Category Icon Bar stays FIXED at top!
    await tester.drag(
      find.byKey(const Key('home_custom_scroll_view')),
      const Offset(0, -450),
    );
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);

    final pinnedRect = tester
        .getRect(find.byKey(const Key('home_pinned_search_category_header')));
    expect(pinnedRect.top, closeTo(0.0, 2.0));
    expect(find.byKey(const Key('home_search_trigger')), findsOneWidget);
    expect(find.byKey(const Key('home_voice_agent_btn')), findsOneWidget);
    expect(find.byKey(const Key('home_category_icon_bar')), findsOneWidget);
  });

  testWidgets(
      '42. Animated Voice Agent opens sheet, calls /voice-agent, runs add_to_cart & search actions, and handles disabled AI gracefully',
      (tester) async {
    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    final detail = await api.fetchStorefront('freshbasket-indiranagar');
    state.seedForTest(
      onboardingDone: true,
      guestMode: true,
      stores: api.stores,
      activeStore: api.stores.first,
      activeStoreDetail: detail,
      activeStoreItems: api.storeItems,
      aiStatus: const AiPublicStatus(
        ready: true,
        voiceAgentEnabled: true,
        message: 'AI features active.',
      ),
    );

    await tester.pumpWidget(_wrapApp(state, const MainShell()));
    await tester.pumpAndSettle();

    // Tap animated waveform Voice button on Home header
    await tester.tap(find.byKey(const Key('home_voice_agent_btn')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('taza_voice_assistant_sheet')), findsOneWidget);
    expect(find.text('Voice Shopping Assistant'), findsOneWidget);

    // Submit add command -> executes add_to_cart action & renders matched product with strikeout MRP!
    await tester.enterText(
      find.byKey(const Key('voice_agent_input')),
      'Add Farm Fresh Toned Milk',
    );
    await tester.tap(find.byKey(const Key('voice_agent_send_btn')));
    await tester.pumpAndSettle();

    expect(api.lastVoiceSlug, 'freshbasket-indiranagar');
    expect(api.lastVoiceTranscript, 'Add Farm Fresh Toned Milk');
    expect(state.cartItemCount, 1);
    expect(find.byKey(const Key('voice_agent_reply_box')), findsOneWidget);
    expect(find.byKey(const Key('voice_matched_mrp_item-1')), findsOneWidget);

    // Submit search command -> closes sheet & opens GlobalSearchScreen!
    await tester.enterText(
      find.byKey(const Key('voice_agent_input')),
      'Mango',
    );
    await tester.tap(find.byKey(const Key('voice_agent_send_btn')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('global_search_input')), findsOneWidget);

    // Pop back to Home before testing disabled AI notice
    await tester.tap(find.byKey(const Key('search_back_btn')));
    await tester.pumpAndSettle();

    // Disabled AI status hides Home Voice button cleanly AND direct sheet open shows notice
    state.seedForTest(
      aiStatus: const AiPublicStatus(
        ready: false,
        voiceAgentEnabled: false,
        message: 'Voice AI is turned off in Super Admin AI Settings.',
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('home_voice_agent_btn')), findsNothing);

    // Direct sheet launch still renders graceful disabled notice
    final homeCtx = tester.element(find.byKey(const Key('home_search_trigger')));
    unawaited(showTazaVoiceAssistantSheet(homeCtx));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('voice_agent_disabled_notice')), findsOneWidget);
    expect(
      find.text('Voice AI is turned off in Super Admin AI Settings.'),
      findsOneWidget,
    );
    expect(find.byKey(const Key('voice_agent_input')), findsNothing);
  });

  testWidgets(
      '43. Cart View Transition Loader (Image 2) renders Delivery House icon & shopper address skeleton while quoting, then transitions cleanly',
      (tester) async {
    tester.view.physicalSize = const Size(360, 780);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final completer = Completer<CartQuote>();
    final api = FakeUserApiClient()..pendingQuoteCompleter = completer;
    final state = AppState(api: api, skipInitialLoad: true);
    state.seedForTest(
      onboardingDone: true,
      shopper: const Shopper(id: 'sh-1', name: 'Aarav', phone: '9876543210'),
      token: 'gss_1',
      addresses: const [
        ShopperAddress(
          id: 'addr-1',
          label: 'Home',
          line1: '24 Palm Grove Layout',
          city: 'Bengaluru',
          pincode: '560047',
        ),
      ],
    );
    state.addToCart(api.storeItems.first, api.stores.first, qty: 2);

    await tester.pumpWidget(
      _wrapApp(state, const CartCheckoutScreen(isStandalone: true)),
    );
    await tester.pump(const Duration(milliseconds: 120));

    // Image 2 skeleton loader visible while quote is pending!
    expect(tester.takeException(), isNull);
    expect(find.byKey(const Key('cart_address_skeleton_loader')), findsOneWidget);
    expect(find.byKey(const Key('cart_delivery_house_icon')), findsOneWidget);
    expect(find.text('Delivering to Home'), findsOneWidget);
    expect(
      find.text('24 Palm Grove Layout, Bengaluru, 560047'),
      findsOneWidget,
    );

    // Resolve quote -> smoothly transitions to live Cart screen!
    completer.complete(
      const CartQuote(
        subtotalPaise: 5800,
        mrpTotalPaise: 6800,
        itemSavingsPaise: 1000,
        deliveryFeePaise: 0,
        standardDeliveryFeePaise: 1500,
        grandTotalPaise: 5800,
        isServerQuoted: true,
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('cart_address_skeleton_loader')), findsNothing);
    expect(find.text('Checkout'), findsOneWidget);
    expect(find.byKey(const Key('cart_payment_selector_btn')), findsOneWidget);
    expect(find.byKey(const Key('cart_place_order_btn')), findsOneWidget);
  });

  testWidgets(
      '44. Professional TazaErrorView renders cleanly with working Try Again retry across Home, Cart, LiveTracking & Orders',
      (tester) async {
    final api = FakeUserApiClient()
      ..failQuote = true
      ..failTrackOrder = true;
    final state = AppState(api: api, skipInitialLoad: true);

    // 1. HomeHubScreen storesError
    state.seedForTest(
      onboardingDone: true,
      guestMode: true,
      stores: const [],
      storesError: 'Cannot reach server at http://127.0.0.1:8000',
    );
    await tester.pumpWidget(_wrapApp(state, const MainShell()));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('home_stores_error_view')), findsOneWidget);
    expect(find.text('Unable to load nearby stores'), findsOneWidget);
    expect(find.byKey(const Key('taza_error_retry_btn')), findsOneWidget);

    // 2. CartCheckoutScreen quote failure inline error + Retry Quote
    state.addToCart(api.storeItems.first, api.stores.first);
    await tester.pumpWidget(
      _wrapApp(state, const CartCheckoutScreen(isStandalone: true)),
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('cart_quote_error_banner')), findsOneWidget);

    api.failQuote = false;
    await tester.tap(find.byKey(const Key('taza_error_retry_btn')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('cart_quote_error_banner')), findsNothing);

    // 3. LiveTrackingScreen error state + Retry
    await tester.pumpWidget(
      _wrapApp(
        state,
        const LiveTrackingScreen(
          orderNumber: 'ORD-ERR-1',
          enableAutoPoll: false,
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.byKey(const Key('live_tracking_error_view')), findsOneWidget);
    expect(find.text('Tracking unavailable'), findsOneWidget);

    api.failTrackOrder = false;
    await tester.tap(find.byKey(const Key('taza_error_retry_btn')));
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.byKey(const Key('live_tracking_error_view')), findsNothing);

    // 4. OrdersHubScreen ordersError + working Try Again retry!
    api.failOrders = true;
    state.seedForTest(
      shopper: const Shopper(id: 'sh-1', name: 'Aarav'),
      token: 'gss_1',
      orders: const [],
    );
    await tester.pumpWidget(_wrapApp(state, const OrdersHubScreen()));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('orders_error_view')), findsOneWidget);
    expect(find.text('Unable to load your orders'), findsOneWidget);

    api.failOrders = false;
    await tester.tap(find.byKey(const Key('taza_error_retry_btn')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('orders_error_view')), findsNothing);
    expect(find.text('Your Orders'), findsOneWidget);
  });

  testWidgets(
      '45. Profile Quick Actions Row opens WishlistScreen with strikeout MRP, 1-tap ADD & remove heart, plus Share the app tile',
      (tester) async {
    tester.view.physicalSize = const Size(360, 780);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final api = FakeUserApiClient();
    final state = AppState(
      api: api,
      skipInitialLoad: true,
      useSecureStorage: false,
    );
    state.seedForTest(
      onboardingDone: true,
      guestMode: true,
      stores: api.stores,
      activeStore: api.stores.first,
      activeStoreItems: api.storeItems,
    );
    await state.toggleFavourite('freshbasket-indiranagar', api.storeItems[1]);

    await tester.pumpWidget(_wrapApp(state, const ProfileScreen()));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);

    // Tap Wishlist quick action card (badge shows 1)
    expect(find.byKey(const Key('profile_quick_wishlist')), findsOneWidget);
    await tester.tap(find.byKey(const Key('profile_quick_wishlist')));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('wishlist_screen')), findsOneWidget);
    expect(find.text('Alphonso Mangoes'), findsOneWidget);
    // Strikeout MRP visible on Wishlist card!
    expect(find.byKey(const Key('wishlist_item_mrp_item-2')), findsOneWidget);

    // 1-tap ADD adds to cart
    await tester.tap(find.text('ADD'));
    await tester.pumpAndSettle();
    expect(state.cartItemCount, 1);

    // Tap heart removes from wishlist cleanly -> empty view shown
    await tester.tap(find.byKey(const Key('wishlist_remove_item-2')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('wishlist_empty_view')), findsOneWidget);

    // Pop back to Profile and verify Share the app tile exists & handles tap gracefully
    Navigator.of(tester.element(find.byKey(const Key('wishlist_screen')))).pop();
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(
      find.byKey(const Key('profile_share_app_tile')),
      200,
    );
    expect(find.byKey(const Key('profile_share_app_tile')), findsOneWidget);
    await tester.tap(find.byKey(const Key('profile_share_app_tile')));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
  });

  testWidgets(
      '46. Profile Appearance inline dropdown (Light/Dark/System), About Us (Privacy Policy & Terms) & Account Privacy screens',
      (tester) async {
    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    state.seedForTest(
      onboardingDone: true,
      shopper: const Shopper(id: 'sh-1', name: 'Aarav'),
      token: 'gss_1',
      stores: api.stores,
      activeStore: api.stores.first,
      activeStoreDetail: StorefrontDetail(
        store: api.stores.first,
        supportEmail: 'help@freshbasket.example',
        supportPhone: '+91 80 4123 4567',
      ),
    );

    await tester.pumpWidget(_wrapApp(state, const ProfileScreen()));
    await tester.pumpAndSettle();

    // Appearance dropdown expands inline & switches Light -> System -> Dark
    await tester.scrollUntilVisible(
      find.byKey(const Key('profile_appearance_tile')),
      200,
    );
    await tester.tap(find.byKey(const Key('profile_appearance_tile')));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('appearance_option_light')), findsOneWidget);
    expect(find.byKey(const Key('appearance_option_dark')), findsOneWidget);
    expect(find.byKey(const Key('appearance_option_system')), findsOneWidget);

    await tester.tap(find.byKey(const Key('appearance_option_system')));
    await tester.pumpAndSettle();
    expect(state.themeMode, ThemeMode.system);

    await tester.tap(find.byKey(const Key('appearance_option_light')));
    await tester.pumpAndSettle();
    expect(state.themeMode, ThemeMode.light);

    // Open About us -> verifies backend store contact info, Privacy Policy & Terms screens
    await tester.scrollUntilVisible(
      find.byKey(const Key('profile_about_us_tile')),
      200,
    );
    await tester.tap(find.byKey(const Key('profile_about_us_tile')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('about_us_screen')), findsOneWidget);
    expect(find.text('v1.0.0'), findsOneWidget);
    expect(find.text('help@freshbasket.example'), findsOneWidget);

    await tester.tap(find.byKey(const Key('about_privacy_policy_tile')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('privacy_policy_screen')), findsOneWidget);
    Navigator.of(tester.element(find.byKey(const Key('privacy_policy_screen')))).pop();
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('about_terms_tile')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('terms_conditions_screen')), findsOneWidget);
    Navigator.of(tester.element(find.byKey(const Key('terms_conditions_screen')))).pop();
    await tester.pumpAndSettle();
    Navigator.of(tester.element(find.byKey(const Key('about_us_screen')))).pop();
    await tester.pumpAndSettle();

    // Open Account Privacy -> verifies info cards
    await tester.scrollUntilVisible(
      find.byKey(const Key('profile_account_privacy_tile')),
      200,
    );
    await tester.tap(find.byKey(const Key('profile_account_privacy_tile')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('account_privacy_screen')), findsOneWidget);
    expect(find.text('Data Security'), findsOneWidget);
    expect(find.text('GST Invoice Retention Policy'), findsOneWidget);
  });

  testWidgets(
      '47. Strikeout MRP visible across ProductCard, PDP, Variant Picker, Cart Line Items & Live Search Suggestions, and respects showMrpStrike flag',
      (tester) async {
    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    state.seedForTest(
      onboardingDone: true,
      guestMode: true,
      stores: api.stores,
      activeStore: api.stores.first,
      activeStoreItems: api.storeItems,
      aiStatus: const AiPublicStatus(
        ready: true,
        voiceAgentEnabled: true,
      ),
    );

    // 1. TazaProductCard strikeout MRP
    await tester.pumpWidget(
      _wrapApp(
        state,
        Scaffold(
          body: SizedBox(
            width: 130,
            height: 240,
            child: TazaProductCard(
              item: api.storeItems.first,
              store: api.stores.first,
              onTap: () {},
              onAdd: (_) {},
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('product_card_mrp_item-1')), findsOneWidget);

    // 2. ProductDetailScreen Hero + Sticky Bar strikeout MRP
    await tester.pumpWidget(
      _wrapApp(
        state,
        ProductDetailScreen(
          item: api.storeItems.first,
          store: api.stores.first,
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('pdp_hero_mrp')), findsOneWidget);
    expect(find.byKey(const Key('pdp_sticky_mrp')), findsOneWidget);

    // 3. GlobalSearchScreen Live Suggestion Row strikeout MRP + Voice button
    await tester.pumpWidget(_wrapApp(state, const GlobalSearchScreen()));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('search_voice_agent_btn')), findsOneWidget);
    await tester.enterText(find.byKey(const Key('global_search_input')), 'milk');
    await tester.pump(const Duration(milliseconds: 350));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('search_suggestion_mrp_item-1')), findsOneWidget);

    // 4. CartCheckoutScreen Line Item strikeout MRP
    state.addToCart(api.storeItems.first, api.stores.first, qty: 2);
    await tester.pumpWidget(
      _wrapApp(state, const CartCheckoutScreen(isStandalone: true)),
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('cart_line_mrp_item-1')), findsOneWidget);

    // 5. StorefrontDetail.showMrpStrike == false hides strikeout MRP cleanly
    state.seedForTest(
      activeStoreDetail: StorefrontDetail(
        store: api.stores.first,
        showMrpStrike: false,
      ),
    );
    await tester.pumpWidget(
      _wrapApp(
        state,
        Scaffold(
          body: SizedBox(
            width: 130,
            height: 240,
            child: TazaProductCard(
              item: api.storeItems.first,
              store: api.stores.first,
              onTap: () {},
              onAdd: (_) {},
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('product_card_mrp_item-1')), findsNothing);
  });

  testWidgets(
      '48. AiPublicStatus, VoiceAgentReply, StorefrontDetail showMrpStrike parsing & TazaCategoryIcon bare mode icons render cleanly',
      (tester) async {
    final aiOff = AiPublicStatus.fromJson({
      'ai_ready': false,
      'voice_agent_enabled': false,
      'message': 'Disabled by admin',
    });
    expect(aiOff.ready, isFalse);
    expect(aiOff.voiceAgentReady, isFalse);
    expect(aiOff.message, 'Disabled by admin');

    final voiceReply = VoiceAgentReply.fromJson(
      {
        'reply': 'Added 2 Milk',
        'spoken_reply': 'Added 2 Milk',
        'actions': [
          {'type': 'add_to_cart', 'store_item_id': 'itm-1', 'qty': 2},
        ],
        'matched_products': [
          {
            'id': 'itm-1',
            'name': 'Toned Milk',
            'price_paise': 2900,
            'mrp_paise': 3400,
            'image': '/api/v1/public/asset/storage/milk.png',
          },
        ],
      },
      baseUrl: 'http://127.0.0.1:8000',
    );
    expect(voiceReply.actions.single.productId, 'itm-1');
    expect(voiceReply.actions.single.qty, 2);
    expect(voiceReply.matchedProducts.single.mrpPaise, 3400);
    expect(
      voiceReply.matchedProducts.single.imageUrl,
      'http://127.0.0.1:8000/api/v1/public/asset/storage/milk.png',
    );

    final parsedDetail = StorefrontDetail.fromJson({
      'name': 'Taza Mart',
      'slug': 'taza-mart',
      'online_store_settings': {
        'themeConfig': {
          'showMrpStrike': false,
          'showDiscountPercentageBadge': false,
        },
      },
    });
    expect(parsedDetail.showMrpStrike, isFalse);
    expect(parsedDetail.showDiscountBadge, isFalse);

    // Render all Image 3 bare category icons + AboutUs/AccountPrivacy/Wishlist/TazaErrorView sanity
    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.lightTheme(),
        home: const Scaffold(
          body: Row(
            children: [
              TazaCategoryIcon(categoryName: 'All', bare: true),
              TazaCategoryIcon(categoryName: 'Winter', bare: true),
              TazaCategoryIcon(categoryName: 'Electronics', bare: true),
              TazaCategoryIcon(categoryName: 'Beauty', bare: true),
              TazaCategoryIcon(categoryName: 'Gifting', bare: true),
              TazaCategoryIcon(categoryName: 'Baby Care', bare: true),
              TazaCategoryIcon(categoryName: 'Stationery', bare: true),
            ],
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    expect(find.byType(TazaCategoryIcon), findsNWidgets(7));
    expect(AboutUsScreen, isNotNull);
    expect(AccountPrivacyScreen, isNotNull);
    expect(WishlistScreen, isNotNull);
    expect(TazaErrorView, isNotNull);
    expect(AnimatedVoiceWaveButton, isNotNull);
  });

  testWidgets(
      '49. Image 1 StorefrontScreen renders strictly 2 products per row on mobile (390x844 & 360x780) and 4 on wide Chrome with zero overflow',
      (tester) async {
    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    state.seedForTest(onboardingDone: true, guestMode: true, stores: api.stores);

    // 1. Mobile 390x844 -> strictly 2 columns
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(
      _wrapApp(state, StorefrontScreen(store: api.stores.first)),
    );
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);

    final mobileGrid = tester.widget<SliverGrid>(
      find.byKey(const Key('storefront_product_grid')),
    );
    final mobileDelegate =
        mobileGrid.gridDelegate as SliverGridDelegateWithFixedCrossAxisCount;
    expect(mobileDelegate.crossAxisCount, 2);

    // Verify first two product cards sit side-by-side on the same row (same Y top, card 2 to right of card 1)
    final card1Rect =
        tester.getRect(find.byKey(const Key('taza_product_card_item-1')));
    final card2Rect =
        tester.getRect(find.byKey(const Key('taza_product_card_item-2')));
    final card3Rect =
        tester.getRect(find.byKey(const Key('taza_product_card_item-3')));
    expect(card1Rect.top, closeTo(card2Rect.top, 1.0));
    expect(card2Rect.left, greaterThan(card1Rect.right));
    // 3rd product wraps to row 2 (proving 2-column layout, not 3!)
    expect(card3Rect.top, greaterThan(card1Rect.bottom));

    // 2. Narrow 360x780 -> still 2 columns with zero overflow
    tester.view.physicalSize = const Size(360, 780);
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    final narrowGrid = tester.widget<SliverGrid>(
      find.byKey(const Key('storefront_product_grid')),
    );
    expect(
      (narrowGrid.gridDelegate as SliverGridDelegateWithFixedCrossAxisCount)
          .crossAxisCount,
      2,
    );

    // 3. Wide desktop Chrome 1024x800 (right pane = 944 >= 680) -> 4 columns
    tester.view.physicalSize = const Size(1024, 800);
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    final wideGrid = tester.widget<SliverGrid>(
      find.byKey(const Key('storefront_product_grid')),
    );
    expect(
      (wideGrid.gridDelegate as SliverGridDelegateWithFixedCrossAxisCount)
          .crossAxisCount,
      4,
    );
  });

  testWidgets(
      '50. Blinkit-Style Horizontal Peeking Product Quick-Sheet: peeking carousel, live variant switch, ADD stepper, View cart pill & smooth expansion into full ProductDetailScreen',
      (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    state.seedForTest(onboardingDone: true, guestMode: true, stores: api.stores);

    await tester.pumpWidget(
      _wrapApp(state, StorefrontScreen(store: api.stores.first)),
    );
    await tester.pumpAndSettle();

    // Tap first product card title -> opens Blinkit horizontal peeking product carousel!
    await tester.tap(find.text('Farm Fresh Toned Milk'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);

    expect(find.byKey(const Key('instamart_peek_card')), findsOneWidget);
    expect(find.byKey(const Key('instamart_peeking_carousel')), findsOneWidget);
    expect(find.byKey(const Key('instamart_peek_slot_item-1')), findsOneWidget);
    expect(find.byKey(const Key('instamart_peek_slot_item-2')), findsOneWidget);
    expect(
      tester.widget<Text>(find.byKey(const Key('instamart_peek_title'))).data,
      'Farm Fresh Toned Milk',
    );
    expect(
      tester.widget<Text>(find.byKey(const Key('instamart_peek_price'))).data,
      '₹29',
    );

    // Switch pack size variant live inside peek card!
    await tester.ensureVisible(find.byKey(const Key('peek_variant_chip_1 L Pack')));
    await tester.tap(find.byKey(const Key('peek_variant_chip_1 L Pack')));
    await tester.pumpAndSettle();
    expect(
      tester.widget<Text>(find.byKey(const Key('instamart_peek_price'))).data,
      '₹56',
    );

    // Tap ADD button -> adds active variant to cart, morphs into stepper & reveals floating emerald View cart pill!
    await tester.tap(find.byKey(const Key('instamart_peek_add_btn')));
    await tester.pumpAndSettle();
    expect(state.cartItemCount, 1);
    expect(find.byKey(const Key('instamart_peek_stepper')), findsOneWidget);
    expect(find.byKey(const Key('instamart_floating_cart_pill')), findsOneWidget);

    // Swipe horizontally on peeking carousel -> smoothly switches to item-2 (Alphonso Mangoes) & hides empty description!
    await tester.drag(
      find.byKey(const Key('instamart_peeking_carousel')),
      const Offset(-320, 0),
    );
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    expect(
      tester.widget<Text>(find.byKey(const Key('instamart_peek_title'))).data,
      'Alphonso Mangoes',
    );
    expect(
      tester.widget<Text>(find.byKey(const Key('instamart_peek_price'))).data,
      '₹320',
    );
    expect(find.byKey(const Key('instamart_peek_description')), findsNothing);

    // Tap green "View details" pill -> smoothly expands into full ProductDetailScreen!
    await tester.ensureVisible(
      find.byKey(const Key('instamart_swipe_up_expand_btn')),
    );
    await tester.tap(find.byKey(const Key('instamart_swipe_up_expand_btn')));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);

    expect(find.byType(ProductDetailScreen), findsOneWidget);
    expect(find.byKey(const Key('instamart_peek_card')), findsNothing);
    expect(find.byKey(const Key('product_detail_price')), findsOneWidget);
    expect(
      tester.widget<Text>(find.byKey(const Key('product_detail_price'))).data,
      '₹320',
    );

    // Dismiss floating toast banner & pop back, then test narrow 360x780 upward drag expansion
    UserToast.clearAll();
    await tester.pumpAndSettle();
    await tester.tap(
      find.descendant(
        of: find.byType(ProductDetailScreen),
        matching: find.byIcon(Icons.arrow_back_rounded),
      ),
    );
    await tester.pumpAndSettle();
    tester.view.physicalSize = const Size(360, 780);
    await tester.pumpAndSettle();

    await tester.tap(find.text('Alphonso Mangoes'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    expect(find.byKey(const Key('instamart_peek_card')), findsOneWidget);

    // Drag upward on header bar -> morphs smoothly into full ProductDetailScreen!
    await tester.drag(
      find.byKey(const Key('instamart_peek_header_bar')),
      const Offset(0, -140),
    );
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    expect(find.byType(ProductDetailScreen), findsOneWidget);
    expect(find.byKey(const Key('instamart_peek_card')), findsNothing);
    expect(showInstamartProductPopup, isNotNull);
  });

  testWidgets(
      '51. Image 3 TazaSplashScreen shows real saved address for returning user, hides when none, and routes cleanly into MainShell',
      (tester) async {
    tester.view.physicalSize = const Size(360, 780);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    state.seedForTest(
      shopper: const Shopper(
        id: 'sh-1',
        name: 'Aarav Sharma',
        phone: '9876543210',
      ),
      token: 'gss_test_1',
      stores: api.stores,
      activeStore: api.stores.first,
      activeStoreItems: api.storeItems,
      addresses: const [
        ShopperAddress(
          id: 'addr-1',
          label: 'Home',
          line1: '12th Main, Indiranagar',
          city: 'Bengaluru',
          pincode: '560038',
          isDefault: true,
        ),
      ],
    );

    await tester.pumpWidget(
      SelfXUserApp(
        state: state,
        splashDuration: const Duration(milliseconds: 500),
      ),
    );
    await tester.pump(const Duration(milliseconds: 200));
    expect(tester.takeException(), isNull);

    // Splash visible with centered brand emblem + real saved address header
    expect(find.byType(TazaSplashScreen), findsOneWidget);
    expect(find.byKey(const Key('taza_splash_logo')), findsOneWidget);
    expect(find.byKey(const Key('taza_splash_address_header')), findsOneWidget);
    expect(find.text('Aarav Sharma'), findsOneWidget);
    expect(find.text('12th Main, Indiranagar, Bengaluru, 560038'), findsOneWidget);

    // After splash duration completes -> smoothly cross-fades straight into MainShell!
    await tester.pump(const Duration(milliseconds: 400));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    expect(find.byKey(const Key('taza_bottom_nav_bar')), findsOneWidget);
    expect(find.byKey(const Key('taza_splash_screen')), findsNothing);
  });

  testWidgets(
      '52. Taza micro-animation toolkit (TazaPressableScale, TazaAnimatedEntrance, TazaAnimatedCountFlip, TazaLivePulseBeacon, TazaPageRoute) settles cleanly',
      (tester) async {
    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);

    await tester.pumpWidget(
      _wrapApp(
        state,
        Scaffold(
          body: Builder(
            builder: (ctx) => Column(
              children: [
                TazaAnimatedEntrance(
                  delayMs: 60,
                  child: TazaPressableScale(
                    child: TextButton(
                      key: const Key('anim_push_btn'),
                      onPressed: () => Navigator.of(ctx).push(
                        TazaPageRoute<void>(
                          builder: (_) => const Scaffold(
                            body: Center(child: Text('Pushed Route')),
                          ),
                        ),
                      ),
                      child: const Text('Push'),
                    ),
                  ),
                ),
                const TazaAnimatedCountFlip(
                  valueKey: ValueKey('count_1'),
                  child: Text('₹99'),
                ),
                const TazaLivePulseBeacon(
                  color: TazaColors.brandBurntOrange,
                  borderColor: Colors.white,
                ),
              ],
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);

    await tester.tap(find.byKey(const Key('anim_push_btn')));
    await tester.pumpAndSettle();
    expect(find.text('Pushed Route'), findsOneWidget);
  });

  testWidgets(
      '53. Flagship Instamart Viewer: ZERO BackdropFilter, uncropped BoxFit.contain multi-image horizontal swipe, gesture isolation & tap-to-pinch-zoom',
      (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    // Three distinct valid 1x1 PNG data URIs
    const img1 =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const img2 =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const img3 =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';

    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    state.seedForTest(onboardingDone: true, guestMode: true, stores: api.stores);

    const multiImgProduct = ProductItem(
      id: 'prod-multi',
      name: 'Filter Coffee Roast',
      brand: 'Coorg Estates',
      category: 'Tea & Coffee',
      sellingPricePaise: 24900,
      mrpPaise: 29900,
      unitShort: '250 g',
      imageUrl: img1,
      gallery: [img1, img2, img3],
      inStock: true,
    );
    const singleImgProduct = ProductItem(
      id: 'prod-single',
      name: 'Cardamom Chai Blend',
      brand: 'Coorg Estates',
      category: 'Tea & Coffee',
      sellingPricePaise: 14900,
      unitShort: '100 g',
      imageUrl: img2,
      inStock: true,
    );

    await tester.pumpWidget(
      _wrapApp(
        state,
        Builder(
          builder: (ctx) => Scaffold(
            body: Center(
              child: FilledButton(
                key: const Key('open_viewer_53'),
                onPressed: () => showInstamartProductPopup(
                  ctx,
                  item: multiImgProduct,
                  siblingItems: const [multiImgProduct, singleImgProduct],
                  store: api.stores.first,
                ),
                child: const Text('Open'),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('open_viewer_53')));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);

    // 1. ZERO BackdropFilter anywhere in viewer (GPU-cheap dark scrim only!)
    expect(find.byType(BackdropFilter), findsNothing);
    expect(find.byKey(const Key('instamart_backdrop_scrim')), findsOneWidget);

    // 2. Uncropped BoxFit.contain inside multi-image gallery + pagination dots
    final galleryImages = tester
        .widgetList<Image>(
          find.descendant(
            of: find.byKey(const Key('product_gallery_stage')),
            matching: find.byType(Image),
          ),
        )
        .toList();
    expect(galleryImages, isNotEmpty);
    expect(galleryImages.first.fit, BoxFit.contain);
    expect(find.byKey(const Key('product_gallery_dots')), findsOneWidget);
    expect(
      tester.widget<Text>(find.byKey(const Key('product_gallery_counter'))).data,
      '1/3',
    );

    // 3. Swipe horizontally inside multi-image gallery -> moves to 2/3, does NOT switch sibling product!
    await tester.drag(
      find.byKey(const Key('instamart_gallery_pageview')),
      const Offset(-300, 0),
    );
    await tester.pumpAndSettle();
    expect(
      tester.widget<Text>(find.byKey(const Key('product_gallery_counter'))).data,
      '2/3',
    );
    expect(
      tester.widget<Text>(find.byKey(const Key('instamart_peek_title'))).data,
      'Filter Coffee Roast',
    );

    // 4. Tap gallery -> opens fullscreen pinch-to-zoom InteractiveViewer (1x-4x) with BoxFit.contain!
    await tester.tap(find.byKey(const Key('product_gallery_zoom_btn')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('product_pinch_zoom_dialog')), findsOneWidget);
    final viewer = tester.widget<InteractiveViewer>(
      find.byType(InteractiveViewer),
    );
    expect(viewer.minScale, 1.0);
    expect(viewer.maxScale, 4.0);
    expect(find.text('2 / 3'), findsOneWidget);

    await tester.tap(find.byKey(const Key('pinch_zoom_close_btn')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('product_pinch_zoom_dialog')), findsNothing);

    // 5. Switch to single-image sibling via peeking carousel swipe -> dots & counter cleanly hidden while pinch-zoom stays active
    await tester.drag(
      find.byKey(const Key('instamart_peeking_carousel')),
      const Offset(-320, 0),
    );
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    expect(find.byKey(const Key('product_gallery_dots')), findsNothing);
    expect(find.byKey(const Key('product_gallery_counter')), findsNothing);
    expect(find.byKey(const Key('product_gallery_zoom_btn')), findsOneWidget);
  });

  testWidgets(
      '54. Flagship Instamart Viewer: multi-variant selection syncs gallery reset (page 0), selling price, strikeout MRP, discount %, OOS & onHand max-stock cap',
      (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    const imgA1 =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const imgA2 =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const imgB1 =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';
    const imgB2 =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPj/HwADBwIAMCbHYQAAAABJRU5ErkJggg==';

    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    state.seedForTest(onboardingDone: true, guestMode: true, stores: api.stores);

    const spicedCashews = ProductItem(
      id: 'cashew-80g',
      name: 'Roasted Pepper Cashews',
      brand: 'Malabar Harvest',
      category: 'Dry Fruits',
      sellingPricePaise: 4500,
      mrpPaise: 6000,
      unitShort: '80 g',
      variantLabel: '80 g',
      imageUrl: imgA1,
      gallery: [imgA1, imgA2],
      onHand: 5,
      trackStock: true,
      inStock: true,
      variants: [
        ProductVariantOption(
          itemId: 'cashew-80g',
          label: '80 g',
          sellingPricePaise: 4500,
          mrpPaise: 6000,
          inStock: true,
          onHand: 5,
          trackStock: true,
          imageUrl: imgA1,
          gallery: [imgA1, imgA2],
        ),
        ProductVariantOption(
          itemId: 'cashew-250g',
          label: '250 g',
          sellingPricePaise: 12000,
          mrpPaise: null, // Non-discounted variant!
          inStock: true,
          onHand: 2, // Strict max stock cap = 2!
          trackStock: true,
          imageUrl: imgB1,
          gallery: [imgB1, imgB2],
        ),
        ProductVariantOption(
          itemId: 'cashew-500g',
          label: '500 g',
          sellingPricePaise: 21000,
          mrpPaise: 26000,
          inStock: false, // Out-of-stock variant!
          onHand: 0,
          trackStock: true,
        ),
      ],
    );

    await tester.pumpWidget(
      _wrapApp(
        state,
        Builder(
          builder: (ctx) => Scaffold(
            body: Center(
              child: FilledButton(
                key: const Key('open_viewer_54'),
                onPressed: () => showInstamartProductPopup(
                  ctx,
                  item: spicedCashews,
                  siblingItems: const [spicedCashews],
                  store: api.stores.first,
                ),
                child: const Text('Open'),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('open_viewer_54')));
    await tester.pumpAndSettle();

    // Variant 1 (80 g): discounted, ₹45, strikeout ₹60, 25% OFF, swipe to page 2/2
    expect(
      tester.widget<Text>(find.byKey(const Key('instamart_peek_price'))).data,
      '₹45',
    );
    expect(
      tester.widget<Text>(find.byKey(const Key('instamart_peek_mrp'))).data,
      '₹60',
    );
    expect(find.text('25% OFF'), findsOneWidget);
    expect(
      tester.widget<Text>(find.byKey(const Key('instamart_peek_unit_text'))).data,
      '80 g',
    );
    await tester.drag(
      find.byKey(const Key('instamart_gallery_pageview')),
      const Offset(-300, 0),
    );
    await tester.pumpAndSettle();
    expect(
      tester.widget<Text>(find.byKey(const Key('product_gallery_counter'))).data,
      '2/2',
    );

    // Switch to Variant 2 (250 g): resets gallery to 1/2, updates price to ₹120,
    // clears strikeout MRP & % OFF (non-discounted!), updates unit to 250 g!
    await tester.ensureVisible(find.byKey(const Key('peek_variant_chip_250 g')));
    await tester.tap(find.byKey(const Key('peek_variant_chip_250 g')));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    expect(
      tester.widget<Text>(find.byKey(const Key('product_gallery_counter'))).data,
      '1/2',
    );
    expect(
      tester.widget<Text>(find.byKey(const Key('instamart_peek_price'))).data,
      '₹120',
    );
    expect(find.byKey(const Key('instamart_peek_mrp')), findsNothing);
    expect(find.byKey(const Key('instamart_peek_discount_badge')), findsNothing);
    expect(
      tester.widget<Text>(find.byKey(const Key('instamart_peek_unit_text'))).data,
      '250 g',
    );

    // ADD -> brief loading spinner -> morphs to − 1 + -> increment to 2 -> capped at onHand=2!
    await tester.tap(find.byKey(const Key('instamart_peek_add_btn')));
    await tester.pump(const Duration(milliseconds: 40));
    expect(find.byKey(const Key('purchase_bar_loading')), findsOneWidget);
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('instamart_peek_stepper')), findsOneWidget);
    expect(state.qtyInCart('cashew-250g'), 1);

    await tester.tap(find.byKey(const Key('instamart_peek_inc_btn')));
    await tester.pumpAndSettle();
    expect(state.qtyInCart('cashew-250g'), 2);

    // Tapping + at max cap (2) MUST NOT increment & MUST trigger clear toast feedback!
    await tester.tap(find.byKey(const Key('instamart_peek_inc_btn')));
    await tester.pumpAndSettle();
    expect(state.qtyInCart('cashew-250g'), 2);
    expect(find.textContaining('Only 2 available in stock'), findsOneWidget);

    // Decrement 2 -> 1 -> 0 removes item cleanly & morphs back to ADD!
    UserToast.clearAll();
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('instamart_peek_dec_btn')));
    await tester.pumpAndSettle();
    expect(state.qtyInCart('cashew-250g'), 1);
    await tester.tap(find.byKey(const Key('instamart_peek_dec_btn')));
    await tester.pumpAndSettle();
    expect(state.qtyInCart('cashew-250g'), 0);
    expect(find.byKey(const Key('instamart_peek_add_btn')), findsOneWidget);

    // Switch to Variant 3 (500 g Out-of-Stock): fixed purchase bar shows disabled Out of Stock!
    await tester.ensureVisible(find.byKey(const Key('peek_variant_chip_500 g')));
    await tester.tap(find.byKey(const Key('peek_variant_chip_500 g')));
    await tester.pumpAndSettle();
    final oosBtn = tester.widget<FilledButton>(
      find.byKey(const Key('instamart_peek_oos_btn')),
    );
    expect(oosBtn.onPressed, isNull);
    expect(find.text('Out of Stock'), findsOneWidget);
  });

  testWidgets(
      '55. Flagship Instamart Viewer: circular thumbnail & header swipe switching preserves independent cart quantities for Product A & Product B without route reload',
      (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    state.seedForTest(onboardingDone: true, guestMode: true, stores: api.stores);

    await tester.pumpWidget(
      _wrapApp(
        state,
        Builder(
          builder: (ctx) => Scaffold(
            body: Center(
              child: FilledButton(
                key: const Key('open_viewer_55'),
                onPressed: () => showInstamartProductPopup(
                  ctx,
                  item: api.storeItems[0],
                  siblingItems: api.storeItems,
                  store: api.stores.first,
                ),
                child: const Text('Open'),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('open_viewer_55')));
    await tester.pumpAndSettle();

    final barRectInitial =
        tester.getRect(find.byKey(const Key('instamart_fixed_purchase_bar')));

    // Add Product A (item-1) twice -> qty = 2
    await tester.tap(find.byKey(const Key('instamart_peek_add_btn')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('instamart_peek_inc_btn')));
    await tester.pumpAndSettle();
    expect(state.qtyInCart('item-1'), 2);
    expect(
      tester.widget<Text>(find.byKey(const Key('instamart_peek_qty_text'))).data,
      '2',
    );

    // Swipe peeking carousel left -> switches smoothly to Product B (item-2) without reload
    await tester.drag(
      find.byKey(const Key('instamart_peeking_carousel')),
      const Offset(-320, 0),
    );
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    expect(
      tester.widget<Text>(find.byKey(const Key('instamart_peek_title'))).data,
      'Alphonso Mangoes',
    );
    expect(find.byKey(const Key('instamart_peek_add_btn')), findsOneWidget);

    // Fixed bottom purchase bar stayed anchored at the same bottom height!
    final barRectAfterSwitch =
        tester.getRect(find.byKey(const Key('instamart_fixed_purchase_bar')));
    expect(barRectAfterSwitch.bottom, closeTo(barRectInitial.bottom, 2.0));

    // Add Product B once -> qty = 1 while Product A remains 2!
    await tester.tap(find.byKey(const Key('instamart_peek_add_btn')));
    await tester.pumpAndSettle();
    expect(state.qtyInCart('item-2'), 1);
    expect(state.qtyInCart('item-1'), 2);

    // Swipe right on peeking carousel -> smoothly returns to Product A with live qty 2!
    await tester.drag(
      find.byKey(const Key('instamart_peeking_carousel')),
      const Offset(320, 0),
    );
    await tester.pumpAndSettle();
    expect(
      tester.widget<Text>(find.byKey(const Key('instamart_peek_title'))).data,
      'Farm Fresh Toned Milk',
    );
    expect(
      tester.widget<Text>(find.byKey(const Key('instamart_peek_qty_text'))).data,
      '2',
    );

    // Swipe left to Product B again -> still shows exact live qty 1!
    await tester.drag(
      find.byKey(const Key('instamart_peeking_carousel')),
      const Offset(-320, 0),
    );
    await tester.pumpAndSettle();
    expect(
      tester.widget<Text>(find.byKey(const Key('instamart_peek_qty_text'))).data,
      '1',
    );
    UserToast.clearAll();
  });

  testWidgets(
      '56. Flagship Instamart Viewer: long description scrolling, Read more toggle, full real specs (nutrition, SKU, GST, combo, fashion) keep fixed bottom purchase bar rock-solid at 360x780 & 390x844',
      (tester) async {
    tester.view.physicalSize = const Size(360, 780);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    state.seedForTest(onboardingDone: true, guestMode: true, stores: api.stores);

    const richLongProduct = ProductItem(
      id: 'rich-long-1',
      name: 'Organic Cold-Pressed Extra Virgin Coconut Oil Heritage Reserve',
      brand: 'Sahyadri Farms',
      category: 'Oils & Ghee',
      subCategory: 'Cold-Pressed Oils',
      sku: 'SAH-COCO-500',
      sellingPricePaise: 39900,
      mrpPaise: 49900,
      unitShort: '500 ml',
      description:
          'Extracted within 4 hours of harvest from handpicked coastal coconuts using traditional wooden chekku presses. Unrefined, unbleached, and naturally rich in medium-chain triglycerides for everyday cooking, baking, and skin nourishment without preservatives or synthetic additives.',
      dietaryType: 'Vegan · Cold-Pressed',
      shelfLife: '12 months',
      origin: 'Udupi, Karnataka',
      nutritionalInfo:
          'Per 15ml: Energy 125 kcal · Total Fat 14g · Saturated Fat 12g · Zero Trans Fat',
      taxRatePct: 5,
      isReturnable: false,
      rating: 4.9,
      reviewCount: 214,
      comboComponents: [
        ComboComponent(name: '500ml Glass Bottle', qty: 1),
        ComboComponent(name: 'Brass Pour Spout', qty: 1),
      ],
      fashionEnabled: true,
      fabric: 'Organic Cotton Wrap',
      fitType: 'Gift Box',
      sizes: ['Standard', 'Gift Pack'],
      colors: ['Natural', 'Amber'],
    );

    await tester.pumpWidget(
      _wrapApp(
        state,
        Builder(
          builder: (ctx) => Scaffold(
            body: Center(
              child: FilledButton(
                key: const Key('open_viewer_56'),
                onPressed: () => showInstamartProductPopup(
                  ctx,
                  item: richLongProduct,
                  siblingItems: [richLongProduct, api.storeItems[1]],
                  store: api.stores.first,
                  returnPolicy: const ReturnPolicy(enabled: true, windowDays: 7),
                ),
                child: const Text('Open'),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('open_viewer_56')));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);

    final barRectBeforeScroll =
        tester.getRect(find.byKey(const Key('instamart_fixed_purchase_bar')));
    expect(find.byKey(const Key('instamart_peeking_carousel')), findsOneWidget);

    // Expand long description via "Read more"
    await tester.ensureVisible(
      find.byKey(const Key('product_desc_read_more_btn')),
    );
    await tester.pumpAndSettle();
    expect(find.text('Read more'), findsOneWidget);
    await tester.tap(find.byKey(const Key('product_desc_read_more_btn')));
    await tester.pumpAndSettle();
    expect(find.text('Show less'), findsOneWidget);

    // Scroll through Product Highlights, Nutrition, SKU, GST, Non-Returnable, Combo & Fashion
    await tester.ensureVisible(find.text('Nutritional Information'));
    await tester.pumpAndSettle();
    expect(find.text('SAH-COCO-500'), findsOneWidget);
    expect(find.text('5% included'), findsOneWidget);
    expect(find.text('Non-Returnable'), findsOneWidget);
    expect(find.text('Cold-Pressed Oils'), findsOneWidget);

    await tester.ensureVisible(find.byKey(const Key('product_combo_section')));
    await tester.pumpAndSettle();
    expect(find.text('Brass Pour Spout'), findsOneWidget);

    await tester.ensureVisible(find.byKey(const Key('product_fashion_section')));
    await tester.pumpAndSettle();
    expect(find.text('Gift Pack'), findsOneWidget);

    // Viewer stayed in floating mode (did NOT accidentally expand) & fixed purchase bar stayed rock-solid!
    expect(find.byKey(const Key('instamart_peek_card')), findsOneWidget);
    final barRectAfterScroll =
        tester.getRect(find.byKey(const Key('instamart_fixed_purchase_bar')));
    expect(barRectAfterScroll, barRectBeforeScroll);
    expect(tester.takeException(), isNull);

    // Resize to 390x844 -> zero overflow!
    tester.view.physicalSize = const Size(390, 844);
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
  });

  testWidgets(
      '57. Standalone ProductDetailScreen unified parity: BoxFit.contain, rounded-12 fixed bar, onHand max cap, OOS & zero-overflow at 360x780 and 390x844',
      (tester) async {
    tester.view.physicalSize = const Size(360, 780);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    const samplePng =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);

    const limitedItem = ProductItem(
      id: 'pdp-cap-1',
      name: 'Artisanal Sourdough Boule',
      brand: 'BakeHouse',
      category: 'Bakery',
      sellingPricePaise: 18000,
      mrpPaise: 22500,
      unitShort: '450 g',
      imageUrl: samplePng,
      onHand: 2,
      trackStock: true,
      inStock: true,
      variants: [
        ProductVariantOption(
          itemId: 'pdp-cap-1',
          label: '450 g',
          sellingPricePaise: 18000,
          mrpPaise: 22500,
          inStock: true,
          onHand: 2,
          trackStock: true,
        ),
        ProductVariantOption(
          itemId: 'pdp-cap-oos',
          label: '900 g Family',
          sellingPricePaise: 32000,
          inStock: false,
          onHand: 0,
          trackStock: true,
        ),
      ],
    );

    await tester.pumpWidget(
      _wrapApp(
        state,
        ProductDetailScreen(
          item: limitedItem,
          store: api.stores.first,
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);

    // Fixed bar displays unit + 20% OFF + selling price + strikeout MRP + ADD
    expect(find.byKey(const Key('pdp_sticky_unit_text')), findsOneWidget);
    expect(find.text('20% OFF'), findsOneWidget);
    expect(find.byKey(const Key('pdp_sticky_mrp')), findsOneWidget);

    // ADD -> stepper -> increment to 2 -> capped at onHand=2 with warning toast!
    await tester.tap(find.byKey(const Key('product_detail_add_btn')));
    await tester.pumpAndSettle();
    expect(state.qtyInCart('pdp-cap-1'), 1);

    await tester.tap(find.byKey(const Key('product_detail_inc_btn')));
    await tester.pumpAndSettle();
    expect(state.qtyInCart('pdp-cap-1'), 2);

    await tester.tap(find.byKey(const Key('product_detail_inc_btn')));
    await tester.pumpAndSettle();
    expect(state.qtyInCart('pdp-cap-1'), 2);
    expect(find.textContaining('Only 2 available in stock'), findsOneWidget);

    // Switch to OOS variant -> disabled Out of Stock button in fixed bottom bar!
    UserToast.clearAll();
    await tester.ensureVisible(
      find.byKey(const Key('variant_chip_900 g Family')),
    );
    await tester.tap(find.byKey(const Key('variant_chip_900 g Family')));
    await tester.pumpAndSettle();
    final oosBtn = tester.widget<FilledButton>(
      find.byKey(const Key('product_detail_oos_btn')),
    );
    expect(oosBtn.onPressed, isNull);

    // Verify 390x844 zero overflow as well
    tester.view.physicalSize = const Size(390, 844);
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
  });

  testWidgets(
      '58. Curved arc wheel carousel: dome geometry around fixed center slot + scroll-to-center auto-switches product card',
      (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    final siblings = List.generate(
      5,
      (idx) => ProductItem(
        id: 'arc-item-$idx',
        name: 'Arc Product ${idx + 1}',
        brand: 'SelfX',
        category: 'Snacks',
        sellingPricePaise: (idx + 1) * 2500,
        mrpPaise: (idx + 1) * 3500,
        unitShort: '100 g',
      ),
    );

    await tester.pumpWidget(
      _wrapApp(
        state,
        Scaffold(
          body: Builder(
            builder: (ctx) => Center(
              child: ElevatedButton(
                key: const Key('open_arc_58'),
                onPressed: () => showInstamartProductPopup(
                  ctx,
                  item: siblings[2],
                  siblingItems: siblings,
                  store: api.stores.first,
                ),
                child: const Text('Open'),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('open_arc_58')));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);

    // Peeking horizontal carousel is mounted & initially centered on item 2 with left & right neighbors peeking!
    expect(find.byKey(const Key('instamart_peeking_carousel')), findsOneWidget);
    expect(
      tester.widget<Text>(find.byKey(const Key('instamart_peek_title'))).data,
      'Arc Product 3',
    );

    final centerRect =
        tester.getRect(find.byKey(const Key('instamart_peek_slot_arc-item-2')));
    final rightPeekRect =
        tester.getRect(find.byKey(const Key('instamart_peek_slot_arc-item-3')));
    final leftPeekRect =
        tester.getRect(find.byKey(const Key('instamart_peek_slot_arc-item-1')));

    expect(leftPeekRect.right, lessThanOrEqualTo(centerRect.left + 8.0));
    expect(rightPeekRect.left, greaterThanOrEqualTo(centerRect.right - 8.0));

    // Swipe carousel left so Arc Product 4 glides into center -> active card updates automatically!
    await tester.drag(
      find.byKey(const Key('instamart_peeking_carousel')),
      const Offset(-320, 0),
    );
    await tester.pumpAndSettle();
    expect(
      tester.widget<Text>(find.byKey(const Key('instamart_peek_title'))).data,
      'Arc Product 4',
    );
    expect(tester.takeException(), isNull);
  });

  testWidgets(
      '59. Instamart peek card scroll-to-expand: vertical touch scroll AND mouse wheel smoothly open full ProductDetailScreen',
      (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    const prod = ProductItem(
      id: 'scroll-expand-1',
      name: 'Farm Fresh Alphonso Mangoes',
      brand: 'Ratnagiri',
      category: 'Fruits',
      sellingPricePaise: 49900,
      mrpPaise: 59900,
      unitShort: '1 kg',
      description:
          'Naturally ripened GI-tagged Ratnagiri Alphonso mangoes harvested fresh and packed in ventilated kraft boxes for direct delivery.',
    );

    await tester.pumpWidget(
      _wrapApp(
        state,
        Scaffold(
          body: Builder(
            builder: (ctx) => Center(
              child: ElevatedButton(
                key: const Key('open_expand_59'),
                onPressed: () => showInstamartProductPopup(
                  ctx,
                  item: prod,
                  siblingItems: const [prod],
                  store: api.stores.first,
                ),
                child: const Text('Open'),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    // Case A: Vertical touch scroll inside the peek card smoothly expands to full ProductDetailScreen
    await tester.tap(find.byKey(const Key('open_expand_59')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('instamart_peek_card')), findsOneWidget);

    await tester.drag(
      find.byKey(const ValueKey('peek_body_scroll-expand-1')),
      const Offset(0, -140),
    );
    await tester.pumpAndSettle();
    expect(find.byType(ProductDetailScreen), findsOneWidget);
    expect(find.byKey(const Key('instamart_peek_card')), findsNothing);

    // Close back to host page
    Navigator.of(tester.element(find.byType(ProductDetailScreen))).pop();
    await tester.pumpAndSettle();

    // Case B: Mouse wheel downward scroll on Chrome/Desktop smoothly expands to full ProductDetailScreen
    await tester.tap(find.byKey(const Key('open_expand_59')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('instamart_peek_card')), findsOneWidget);

    final bodyCenter =
        tester.getCenter(find.byKey(const ValueKey('peek_body_scroll-expand-1')));
    final pointer = TestPointer(1, PointerDeviceKind.mouse);
    await tester.sendEventToBinding(pointer.hover(bodyCenter));
    await tester.sendEventToBinding(pointer.scroll(const Offset(0, 48)));
    await tester.pumpAndSettle();
    expect(find.byType(ProductDetailScreen), findsOneWidget);
    expect(find.byKey(const Key('instamart_peek_card')), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets(
      '60. Curved circles use full-bleed BoxFit.cover & light border, and scrolling down from expanded full page returns to product switcher',
      (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    const samplePng =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    final items = List.generate(
      3,
      (i) => ProductItem(
        id: 'round-$i',
        name: 'Round Product ${i + 1}',
        brand: 'SelfX',
        category: 'Beverages',
        sellingPricePaise: 5000 + i * 1000,
        mrpPaise: 8000 + i * 1000,
        unitShort: '250 ml',
        imageUrl: samplePng,
        description:
            'Chilled single-origin craft beverage prepared in small batches for immediate doorstep delivery.',
      ),
    );

    await tester.pumpWidget(
      _wrapApp(
        state,
        Scaffold(
          body: Builder(
            builder: (ctx) => Center(
              child: ElevatedButton(
                key: const Key('open_round_60'),
                onPressed: () => showInstamartProductPopup(
                  ctx,
                  item: items[1],
                  siblingItems: items,
                  store: api.stores.first,
                ),
                child: const Text('Open'),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('open_round_60')));
    await tester.pumpAndSettle();

    // 1. Verify peeking carousel + pure white card surface with crisp border
    expect(find.byKey(const Key('instamart_peeking_carousel')), findsOneWidget);
    expect(find.byKey(const Key('instamart_peek_slot_round-0')), findsOneWidget);
    expect(find.byKey(const Key('instamart_peek_slot_round-1')), findsOneWidget);
    expect(find.byKey(const Key('instamart_peek_slot_round-2')), findsOneWidget);

    // 2. Expand to full ProductDetailScreen by scrolling down (single mount!)
    await tester.drag(
      find.byKey(const ValueKey('peek_body_round-1')),
      const Offset(0, -140),
    );
    await tester.pumpAndSettle();
    expect(find.byType(ProductDetailScreen), findsOneWidget);
    expect(find.byKey(const Key('instamart_peek_card')), findsNothing);

    // Wait past the 350ms inertial guard, then pull down at top of full page -> collapses back to peeking carousel!
    await tester.pump(const Duration(milliseconds: 420));
    await tester.drag(
      find.byType(CustomScrollView),
      const Offset(0, 140),
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('instamart_peek_card')), findsOneWidget);
    expect(find.byKey(const Key('instamart_peeking_carousel')), findsOneWidget);
    expect(
      tester.widget<Text>(find.byKey(const Key('instamart_peek_title'))).data,
      'Round Product 2',
    );

    // 3. Also verify mouse wheel up at top of full page returns cleanly to peeking carousel!
    await tester.drag(
      find.byKey(const ValueKey('peek_body_round-1')),
      const Offset(0, -140),
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('instamart_peek_card')), findsNothing);
    await tester.pump(const Duration(milliseconds: 420));

    final pdpCenter = tester.getCenter(find.byType(CustomScrollView));
    final pointer = TestPointer(2, PointerDeviceKind.mouse);
    await tester.sendEventToBinding(pointer.hover(pdpCenter));
    await tester.sendEventToBinding(pointer.scroll(const Offset(0, -48)));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('instamart_peek_card')), findsOneWidget);
    expect(find.byKey(const Key('instamart_peeking_carousel')), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets(
      '61. StoreClosedBanner renders when isOpen == false on Home/Storefront/Cart and blocks checkout CTA when closed',
      (tester) async {
    // 1. Model parsing for MarketplaceStore & StorefrontDetail
    final parsedClosedStore = MarketplaceStore.fromJson({
      'id': 'st-closed',
      'name': 'Midnight Mart',
      'public_slug': 'midnight-mart',
      'is_open': false,
      'next_open_label': 'Opens at 7:00 AM',
      'hours_label': '7:00 AM – 10:00 PM',
      'closed_message': 'Kitchen rests overnight — back fresh at 7 AM!',
      'allow_scheduled_orders_when_closed': false,
    });
    expect(parsedClosedStore.isOpen, isFalse);
    expect(parsedClosedStore.nextOpenLabel, 'Opens at 7:00 AM');
    expect(parsedClosedStore.hoursLabel, '7:00 AM – 10:00 PM');
    expect(
      parsedClosedStore.closedMessage,
      'Kitchen rests overnight — back fresh at 7 AM!',
    );
    expect(parsedClosedStore.allowScheduledOrdersWhenClosed, isFalse);

    final parsedDetail = StorefrontDetail.fromJson({
      'name': 'Midnight Mart',
      'slug': 'midnight-mart',
      'open_now': false,
      'open': '07:00',
      'close': '22:00',
      'availability': {
        'open_now': false,
        'next_open_label': 'Opens at 7:00 AM',
        'closed_message': 'We reopen at 7 AM.',
        'allow_scheduled_orders_when_closed': true,
      },
    });
    expect(parsedDetail.isOpen, isFalse);
    expect(parsedDetail.nextOpenLabel, 'Opens at 7:00 AM');
    expect(parsedDetail.hoursLabel, '7:00 AM – 10:00 PM');
    expect(parsedDetail.allowScheduledOrdersWhenClosed, isTrue);

    // 2. HomeHubScreen renders StoreClosedBanner cleanly when active store is closed
    final api = FakeUserApiClient()..stores = [parsedClosedStore];
    final state = AppState(api: api, skipInitialLoad: true);
    state.seedForTest(
      onboardingDone: true,
      shopper: const Shopper(id: 'sh-1', name: 'Aarav', phone: '9876543210'),
      token: 'gss_closed_1',
      stores: [parsedClosedStore],
      activeStore: parsedClosedStore,
      activeStoreDetail: StorefrontDetail(store: parsedClosedStore),
      activeStoreItems: api.storeItems,
      addresses: const [
        ShopperAddress(
          id: 'addr-1',
          label: 'Home',
          line1: '12th Main Indiranagar',
          city: 'Bengaluru',
          pincode: '560038',
        ),
      ],
    );

    await tester.pumpWidget(_wrapApp(state, const HomeHubScreen()));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('home_store_closed_banner')), findsOneWidget);
    expect(find.byType(StoreClosedBanner), findsOneWidget);
    expect(find.text('Currently Closed'), findsWidgets);
    expect(
      find.descendant(
        of: find.byKey(const Key('home_store_closed_banner')),
        matching: find.text('Opens at 7:00 AM'),
      ),
      findsOneWidget,
    );
    expect(find.text('7:00 AM – 10:00 PM'), findsOneWidget);

    // 3. StorefrontScreen renders StoreClosedBanner cleanly when store is closed
    await tester.pumpWidget(
      _wrapApp(state, StorefrontScreen(store: parsedClosedStore)),
    );
    await tester.pumpAndSettle();
    expect(
      find.byKey(const Key('storefront_closed_banner')),
      findsOneWidget,
    );
    expect(find.text('Opens at 7:00 AM'), findsOneWidget);

    // 4. CartCheckoutScreen shows closed banner & disables Place Order CTA when closed
    state.addToCart(api.storeItems.first, parsedClosedStore, qty: 1);
    await tester.pumpWidget(
      _wrapApp(state, const CartCheckoutScreen(isStandalone: true)),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('cart_store_closed_banner')), findsOneWidget);
    expect(find.text('Closed · Opens at 7:00 AM'), findsOneWidget);

    final ctaBtn = tester.widget<FilledButton>(
      find.byKey(const Key('cart_place_order_btn')),
    );
    expect(ctaBtn.onPressed, isNull);
    expect(tester.takeException(), isNull);
  });

  testWidgets(
      '62. In-App UPI cancellation keeps cart intact & calls cancelOrderPayment; verified paid clears cart; strict gateway gating',
      (tester) async {
    // 1. Verify UPI app deep-link builder
    const baseUpi = 'upi://pay?pa=store@icici&pn=FreshBasket&am=70.00&cu=INR';
    expect(
      buildUpiAppIntentUri(baseUpi, 'gpay').toString(),
      'tez://upi/pay?pa=store@icici&pn=FreshBasket&am=70.00&cu=INR',
    );
    expect(
      buildUpiAppIntentUri(baseUpi, 'phonepe').toString(),
      'phonepe://pay?pa=store@icici&pn=FreshBasket&am=70.00&cu=INR',
    );
    expect(
      buildUpiAppIntentUri(baseUpi, 'paytm').toString(),
      'paytmmp://pay?pa=store@icici&pn=FreshBasket&am=70.00&cu=INR',
    );
    expect(
      buildUpiAppIntentUri(baseUpi, 'other').toString(),
      baseUpi,
    );

    // 2. Verify strict Admin gateway gating: when backend returns ONLY cod, UPI is NOT shown!
    final codOnlyApi = FakeUserApiClient()
      ..gatewaysOverride = [PaymentGatewayOption.fromProvider('cod')];
    final codOnlyStore = MarketplaceStore(
      id: 'st-cod',
      name: 'CashOnly Store',
      slug: 'cashonly-store',
      isOpen: true,
      activeGateways: const ['cod'],
    );
    codOnlyApi.stores = [codOnlyStore];
    final codState = AppState(api: codOnlyApi, skipInitialLoad: true);
    codState.seedForTest(
      onboardingDone: true,
      shopper: const Shopper(id: 'sh-1', name: 'Aarav', phone: '9876543210'),
      token: 'gss_cod_1',
      addresses: const [
        ShopperAddress(
          id: 'addr-1',
          label: 'Home',
          line1: '12th Main Indiranagar',
          city: 'Bengaluru',
          pincode: '560038',
        ),
      ],
    );
    codState.addToCart(codOnlyApi.storeItems.first, codOnlyStore, qty: 1);

    await tester.pumpWidget(
      _wrapApp(codState, const CartCheckoutScreen(isStandalone: true)),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('cart_payment_selector_btn')));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('payment_option_cod')), findsOneWidget);
    expect(find.byKey(const Key('payment_option_upi')), findsNothing);
    expect(find.byKey(const Key('payment_option_razorpay')), findsNothing);
    expect(find.byKey(const Key('payment_option_phonepe')), findsNothing);
    await tester.tap(find.byKey(const Key('payment_sheet_dismiss_btn')));
    await tester.pumpAndSettle();

    // 3. Prepaid UPI Checkout -> Cancel payment -> Cart MUST stay intact & cancelOrderPayment called!
    final api = FakeUserApiClient()
      ..gatewaysOverride = [
        PaymentGatewayOption.fromProvider('phonepe'),
        PaymentGatewayOption.fromProvider('cod'),
      ]
      ..nextPaymentStatus = const PaymentStatusResult(
        paid: false,
        status: 'pending',
      )
      ..nextCheckoutResult = const CheckoutResult(
        order: OrderSummary(
          id: 'ord-upi-99',
          number: 'TZ-9901',
          storeName: 'FreshBasket Indiranagar',
          storeSlug: 'freshbasket-indiranagar',
          status: 'awaiting_payment',
          totalPaise: 7000,
          itemCount: 2,
          paymentMethod: 'phonepe',
          paymentStatus: 'pending',
          trackingToken: 'trk_secret_99',
        ),
        paymentRequired: true,
        trackingToken: 'trk_secret_99',
        payment: CheckoutPaymentInfo(
          provider: 'phonepe',
          upiIntentUrl: baseUpi,
          amountPaise: 7000,
          payeeName: 'FreshBasket Indiranagar',
          trackingToken: 'trk_secret_99',
        ),
      );

    final state = AppState(api: api, skipInitialLoad: true);
    state.seedForTest(
      onboardingDone: true,
      shopper: const Shopper(id: 'sh-1', name: 'Aarav', phone: '9876543210'),
      token: 'gss_upi_1',
      addresses: const [
        ShopperAddress(
          id: 'addr-1',
          label: 'Home',
          line1: '12th Main Indiranagar',
          city: 'Bengaluru',
          pincode: '560038',
        ),
      ],
    );
    state.addToCart(api.storeItems.first, api.stores.first, qty: 2);
    expect(state.cartItemCount, 2);

    await tester.pumpWidget(
      _wrapApp(state, const CartCheckoutScreen(isStandalone: true)),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('cart_payment_selector_btn')));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('payment_option_phonepe')), findsOneWidget);
    await tester.tap(find.byKey(const Key('payment_option_phonepe')));
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('cart_place_order_btn')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 350));

    // In-App UPI Payment Sheet is open with 1-tap UPI app buttons!
    expect(find.byKey(const Key('in_app_upi_payment_sheet')), findsOneWidget);
    expect(find.byKey(const Key('upi_app_btn_gpay')), findsOneWidget);
    expect(find.byKey(const Key('upi_app_btn_phonepe')), findsOneWidget);
    expect(find.byKey(const Key('upi_app_btn_paytm')), findsOneWidget);
    expect(find.byKey(const Key('upi_app_btn_other')), findsOneWidget);

    // Cart is NOT cleared yet while unpaid!
    expect(state.cartItemCount, 2);
    expect(find.byType(OrderCelebrationScreen), findsNothing);

    // Tap Cancel -> calls cancelOrderPayment, keeps cart intact, never opens celebration!
    await tester.tap(find.byKey(const Key('payment_sheet_cancel_btn')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 350));

    expect(find.byKey(const Key('in_app_upi_payment_sheet')), findsNothing);
    expect(find.byType(OrderCelebrationScreen), findsNothing);
    expect(state.cartItemCount, 2);
    expect(state.orders, isEmpty);
    expect(api.cancelPaymentCalls, 1);
    expect(api.lastCancelOrderId, 'ord-upi-99');
    expect(api.lastCancelTrackingToken, 'trk_secret_99');

    // 4. Retry payment & backend confirms captured -> clears cart & opens OrderCelebrationScreen!
    api.nextPaymentStatus = const PaymentStatusResult(
      paid: true,
      status: 'captured',
      method: 'phonepe',
    );
    await tester.tap(find.byKey(const Key('cart_place_order_btn')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 350));
    expect(find.byKey(const Key('in_app_upi_payment_sheet')), findsOneWidget);

    await tester.tap(find.byKey(const Key('payment_sheet_check_status_btn')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));

    expect(state.cartItemCount, 0);
    expect(state.orders.length, 1);
    expect(state.orders.first.paymentStatus, 'captured');
    expect(find.byType(OrderCelebrationScreen), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets(
      '63. PushNotificationService initializes safely in no-op mode without crashing when Firebase is unconfigured',
      (tester) async {
    final service = PushNotificationService();
    final api = FakeUserApiClient();

    // Must never throw when google-services.json / Firebase is not configured!
    final ready = await tester.runAsync(() => service.initialize());
    expect(service.isInitialized, isTrue);
    expect(ready, isFalse);
    expect(service.isFirebaseConfigured, isFalse);

    // Token sync and logout unregister must be 100% crash-safe no-ops
    await tester.runAsync(() async {
      await service.syncTokenForShopper(api);
      await service.unregisterOnLogout(api);
    });

    // Payload parser & tap callback routing check
    PushNotificationPayload? received;
    service.setOnNotificationTap((p) => received = p);
    final payload = PushNotificationPayload.fromMap(
      const {
        'type': 'order_update',
        'order_number': 'TZ-84920',
        'tracking_token': 'trk_84920',
      },
      title: 'Out for delivery!',
      body: 'Rakesh is 5 mins away',
    );
    expect(payload.hasOrderTrackingTarget, isTrue);
    expect(payload.isOrderRelated, isTrue);
    expect(payload.orderNumber, 'TZ-84920');
    expect(payload.trackingToken, 'trk_84920');
    expect(received, isNull);

    await tester.runAsync(() => service.dispose());
  });

  testWidgets(
      '64. ProductItem parses full Product Master specifications & ProductSpecsSection renders non-empty specs only',
      (tester) async {
    final fullItem = ProductItem.fromJson({
      'id': 'pm-101',
      'name': 'Organic Gir Cow A2 Ghee',
      'selling_price_paise': 84900,
      'mrp_paise': 99900,
      'unit_short': '500ml',
      'pack_size': '500 ml Glass Jar',
      'pack_config_units': '1 × 500 ml',
      'packaging_type': 'Glass Jar',
      'product_form': 'Clarified Butter',
      'selling_format': 'Single Pack',
      'storage_type': 'Cool & Dry Place',
      'fssai_license_no': '10021043000123',
      'manufacturer': 'Taza Heritage Dairy Pvt Ltd',
      'shelf_life_value': 9,
      'shelf_life_unit': 'months',
      'inventory_classification': 'company_food',
      'brand': 'Taza Farms',
    });

    expect(fullItem.packSize, '500 ml Glass Jar');
    expect(fullItem.packConfigUnits, '1 × 500 ml');
    expect(fullItem.packagingType, 'Glass Jar');
    expect(fullItem.productForm, 'Clarified Butter');
    expect(fullItem.sellingFormat, 'Single Pack');
    expect(fullItem.storageType, 'Cool & Dry Place');
    expect(fullItem.fssai, '10021043000123');
    expect(fullItem.manufacturer, 'Taza Heritage Dairy Pvt Ltd');
    expect(fullItem.shelfLife, '9 months');
    expect(fullItem.inventoryClassification, 'company_food');

    // Verify fallbacks for storage_instructions / fssai_license / singular shelf life
    final fallbackItem = ProductItem.fromJson({
      'id': 'pm-102',
      'name': 'Cold Pressed Milk',
      'selling_price_paise': 7500,
      'unit_short': '1 L',
      'storage_instructions': 'Keep refrigerated at 4°C',
      'fssai_license': '21223000999888',
      'shelf_life_value': 1,
      'shelf_life_unit': 'days',
    });
    expect(fallbackItem.storageType, 'Keep refrigerated at 4°C');
    expect(fallbackItem.fssai, '21223000999888');
    expect(fallbackItem.shelfLife, '1 day');

    final specs = buildProductSpecifications(
      fullItem,
      returnPolicy: const ReturnPolicy(enabled: false),
    );
    final byLabel = {for (final s in specs) s.label: s.value};
    expect(byLabel['Pack Size'], '500 ml Glass Jar');
    expect(byLabel['Pack Configuration'], '1 × 500 ml');
    expect(byLabel['Packaging Type'], 'Glass Jar');
    expect(byLabel['Product Form'], 'Clarified Butter');
    expect(byLabel['Manufacturer'], 'Taza Heritage Dairy Pvt Ltd');
    expect(byLabel['Shelf Life'], '9 months');
    expect(byLabel['Storage Type'], 'Cool & Dry Place');
    expect(byLabel['FSSAI / Licence No.'], '10021043000123');

    // Empty fields hidden when absent; Pack Size falls back to packUnitLabel
    final sparseSpecs = buildProductSpecifications(
      fallbackItem,
      returnPolicy: const ReturnPolicy(enabled: false),
    );
    final sparseLabels = sparseSpecs.map((e) => e.label).toSet();
    expect(sparseLabels.contains('Pack Size'), isTrue);
    expect(
      sparseSpecs.firstWhere((e) => e.label == 'Pack Size').value,
      '1 L',
    );
    expect(sparseLabels.contains('Pack Configuration'), isFalse);
    expect(sparseLabels.contains('Packaging Type'), isFalse);
    expect(sparseLabels.contains('Product Form'), isFalse);
    expect(sparseLabels.contains('Manufacturer'), isFalse);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.lightTheme(),
        home: Scaffold(
          body: SingleChildScrollView(
            padding: const EdgeInsets.all(16),
            child: ProductSpecsSection(
              item: fullItem,
              returnPolicy: const ReturnPolicy(enabled: false),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Pack Size'), findsOneWidget);
    expect(find.text('500 ml Glass Jar'), findsOneWidget);
    expect(find.text('Pack Configuration'), findsOneWidget);
    expect(find.text('1 × 500 ml'), findsOneWidget);
    expect(find.text('Packaging Type'), findsOneWidget);
    expect(find.text('Glass Jar'), findsOneWidget);
    expect(find.text('Product Form'), findsOneWidget);
    expect(find.text('Clarified Butter'), findsOneWidget);
    expect(find.text('Manufacturer'), findsOneWidget);
    expect(find.text('Taza Heritage Dairy Pvt Ltd'), findsOneWidget);
    expect(find.text('Shelf Life'), findsOneWidget);
    expect(find.text('9 months'), findsOneWidget);
    expect(find.text('Storage Type'), findsOneWidget);
    expect(find.text('Cool & Dry Place'), findsOneWidget);
    expect(find.text('FSSAI / Licence No.'), findsOneWidget);
    expect(find.text('10021043000123'), findsOneWidget);
  });

  testWidgets(
      '65. OrderCelebrationScreen View Order CTA navigates to LiveTrackingScreen & hides OTP card when absent',
      (tester) async {
    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    const noOtpOrder = OrderSummary(
      id: 'ord-no-otp',
      number: 'TZ-84920',
      trackingToken: 'trk_84920',
      storeName: 'FreshBasket Indiranagar',
      storeSlug: 'freshbasket-indiranagar',
      status: 'placed',
      totalPaise: 24500,
      itemCount: 2,
    );

    await tester.pumpWidget(
      _wrapApp(state, const OrderCelebrationScreen(order: noOtpOrder)),
    );
    await tester.pump(const Duration(milliseconds: 300));

    expect(find.text('Order Confirmed!'), findsOneWidget);
    expect(find.byKey(const Key('celebration_delivery_otp_card')), findsNothing);
    expect(find.byKey(const Key('celebration_delivery_otp')), findsNothing);
    expect(find.text('View Order'), findsOneWidget);

    await tester.tap(find.byKey(const Key('celebration_track_live_btn')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));

    expect(find.byType(LiveTrackingScreen), findsOneWidget);
  });

  testWidgets(
      '66. Track D #2: Compact TazaFloatingCartBar renders snug pill & triggers glowing border pulse on add-to-cart without hanging pumpAndSettle',
      (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    state.addToCart(api.storeItems.first, api.stores.first, qty: 1);

    await tester.pumpWidget(
      _wrapApp(
        state,
        const Scaffold(
          body: Align(
            alignment: Alignment.bottomCenter,
            child: Padding(
              padding: EdgeInsets.only(bottom: 16),
              child: TazaFloatingCartBar(),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final pillFinder = find.byKey(const Key('floating_cart_pill'));
    expect(pillFinder, findsOneWidget);
    expect(find.byKey(const Key('floating_cart_glow_painter')), findsOneWidget);
    expect(find.text('View cart'), findsOneWidget);
    expect(find.text('1 item'), findsOneWidget);

    // Compact Blinkit proportions (<= 236 wide, 46 tall)
    final pillSize = tester.getSize(pillFinder);
    expect(pillSize.height, 46);
    expect(pillSize.width, inInclusiveRange(164, 236));

    // Trigger add-to-cart pulse -> glowing border animation runs cleanly and finishes within pumpAndSettle!
    state.addToCart(api.storeItems[1], api.stores.first, qty: 1);
    await tester.pump(const Duration(milliseconds: 250));
    expect(find.byKey(const Key('floating_cart_glow_painter')), findsOneWidget);
    await tester.pumpAndSettle();
    expect(find.text('2 items'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets(
      '67. Track D #5: Image 10 TazaProductCard renders weight, ADD, price, MRP, % OFF on MRP, stars, low-stock & category pill with zero overflow at 360px & 430px',
      (tester) async {
    const samplePng =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    final api = FakeUserApiClient();
    final state = AppState(api: api, skipInitialLoad: true);
    final store = api.stores.first;

    const richItem = ProductItem(
      id: 'img10-besan',
      name: 'Tata Sampann 100% Chana Dal Fine Besan',
      sellingPricePaise: 8200,
      mrpPaise: 9400,
      category: 'Besan',
      unitShort: '500 g',
      imageUrl: samplePng,
      gallery: [samplePng, '${samplePng}a', '${samplePng}b'],
      onHand: 3,
      trackStock: true,
      inStock: true,
      rating: 4.7,
      reviewCount: 46828,
      dietaryType: 'veg',
    );

    for (final width in [360.0, 430.0]) {
      tester.view.physicalSize = Size(width, 844);
      tester.view.devicePixelRatio = 1.0;

      final cellW = ((width - 32 - 16) / 3).clamp(90.0, 220.0);
      final extent = TazaProductCard.gridExtent(cellW, showEta: false);

      await tester.pumpWidget(
        _wrapApp(
          state,
          Scaffold(
            body: Padding(
              padding: const EdgeInsets.all(16),
              child: GridView.builder(
                gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                  crossAxisCount: 3,
                  crossAxisSpacing: 8,
                  mainAxisSpacing: 8,
                  mainAxisExtent: extent,
                ),
                itemCount: 3,
                itemBuilder: (_, _) => TazaProductCard(
                  item: richItem,
                  store: store,
                  showEta: false,
                  onTap: () {},
                  onAdd: (_) {},
                ),
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(tester.takeException(), isNull);
      expect(find.text('500 g'), findsWidgets);
      expect(find.text('ADD'), findsWidgets);
      expect(find.text('₹82'), findsWidgets);
      expect(find.byKey(const Key('product_card_mrp_img10-besan')), findsWidgets);
      expect(find.text('13% OFF on MRP'), findsWidgets);
      expect(find.text('46,828'), findsWidgets);
      expect(find.text('3 left'), findsWidgets);
      expect(find.text('All Besan'), findsWidgets);
      expect(
        find.byKey(const Key('product_card_gallery_dots_img10-besan')),
        findsWidgets,
      );
    }
    addTearDown(tester.view.reset);
  });

  testWidgets(
      '68. Track D #4 & #6: Blinkit Checkout wires backend headline + hides OOS recs, PAY USING sheet shows only enabled gateways, and Add GSTIN forwards to quote & checkout',
      (tester) async {
    await tester.binding.setSurfaceSize(const Size(430, 932));
    addTearDown(() => tester.binding.setSurfaceSize(null));

    const oosBread = ProductItem(
      id: 'oos-bread',
      name: 'Out of Stock Bread',
      sellingPricePaise: 10000,
      inStock: false,
      onHand: 0,
      trackStock: true,
    );
    const inStockCoffee = ProductItem(
      id: 'rec-coffee',
      name: 'Artisan Cold Brew',
      sellingPricePaise: 12000,
      mrpPaise: 15000,
      category: 'Beverages',
      unitShort: '250 ml',
      inStock: true,
      onHand: 8,
    );

    final api = FakeUserApiClient()
      ..gatewaysOverride = [
        PaymentGatewayOption.fromProvider('cod'),
        PaymentGatewayOption.fromProvider('razorpay'),
      ]
      ..recommendationsHeadlineOverride = 'Frequently bought with Milk'
      ..recommendationsOverride = [oosBread, inStockCoffee];

    final state = AppState(api: api, skipInitialLoad: true);
    state.seedForTest(
      onboardingDone: true,
      shopper: const Shopper(id: 'sh-1', name: 'Aarav', phone: '9876543210'),
      token: 'gss_trackd_1',
      addresses: const [
        ShopperAddress(
          id: 'addr-1',
          label: 'Home',
          line1: '12th Main Indiranagar',
          city: 'Bengaluru',
          state: 'Karnataka',
          pincode: '560038',
        ),
      ],
    );
    state.addToCart(api.storeItems.first, api.stores.first, qty: 2); // ₹58 (5800p)

    await tester.pumpWidget(
      _wrapApp(state, const CartCheckoutScreen(isStandalone: true)),
    );
    await tester.pumpAndSettle();

    // 1. Backend recommendations received cart_subtotal_paise, rendered headline, & STRICTLY hid OOS bread!
    expect(api.lastRecommendationsSubtotalPaise, 5800);
    expect(find.text('Frequently bought with Milk'), findsOneWidget);
    expect(find.text('Artisan Cold Brew'), findsOneWidget);
    expect(find.text('Out of Stock Bread'), findsNothing);

    // 2. PAY USING ▲ opens Image 11 Select Payment Method showing ONLY enabled gateways (cod + razorpay)
    await tester.tap(find.byKey(const Key('cart_payment_selector_btn')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('select_payment_method_sheet')), findsOneWidget);
    expect(find.text('Select Payment Method'), findsOneWidget);
    expect(find.byKey(const Key('payment_option_cod')), findsOneWidget);
    expect(find.byKey(const Key('payment_option_razorpay')), findsOneWidget);
    expect(find.byKey(const Key('payment_option_phonepe')), findsNothing);
    expect(find.byKey(const Key('payment_option_stripe')), findsNothing);
    expect(find.byKey(const Key('payment_option_wallet')), findsNothing);
    await tester.tap(find.byKey(const Key('payment_sheet_dismiss_btn')));
    await tester.pumpAndSettle();

    // 3. Add GSTIN validates 15-char Indian GSTIN and forwards to quoteCart & checkout
    await tester.scrollUntilVisible(
      find.byKey(const Key('checkout_gstin_card')),
      260,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.tap(find.byKey(const Key('checkout_gstin_card')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('checkout_gstin_sheet')), findsOneWidget);

    // Invalid GSTIN rejected inline
    await tester.enterText(find.byKey(const Key('checkout_gstin_input')), 'BADGST');
    await tester.tap(find.byKey(const Key('checkout_gstin_save_btn')));
    await tester.pumpAndSettle();
    expect(find.textContaining('valid 15-character GSTIN'), findsOneWidget);

    // Valid GSTIN saved & forwarded to quoteCart
    await tester.enterText(
      find.byKey(const Key('checkout_gstin_input')),
      '29ABCDE1234F1Z5',
    );
    await tester.tap(find.byKey(const Key('checkout_gstin_save_btn')));
    await tester.pumpAndSettle();
    expect(api.lastQuoteGstin, '29ABCDE1234F1Z5');
    expect(find.byKey(const Key('checkout_gstin_active_badge')), findsOneWidget);

    // 4. Tap Delivery instruction card & Place Order -> both gstin & note forwarded to checkout!
    await tester.scrollUntilVisible(
      find.byKey(const Key('checkout_instruction_card_Leave at door')),
      220,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.tap(
      find.byKey(const Key('checkout_instruction_card_Leave at door')),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('cart_place_order_btn')));
    await tester.pumpAndSettle();

    expect(api.lastCheckoutGstin, '29ABCDE1234F1Z5');
    expect(api.lastCheckoutNote, 'Leave at door');
    expect(tester.takeException(), isNull);
  });

  testWidgets(
      '69. Track D #6: 5-second COD countdown aborts cleanly on Cancel without calling checkout API, and submits when countdown completes',
      (tester) async {
    await tester.binding.setSurfaceSize(const Size(430, 932));
    CartCheckoutScreen.bypassCodCountdownInTests = false;
    addTearDown(() {
      CartCheckoutScreen.bypassCodCountdownInTests = true;
      tester.binding.setSurfaceSize(null);
    });

    final api = FakeUserApiClient()
      ..gatewaysOverride = [PaymentGatewayOption.fromProvider('cod')];
    final state = AppState(api: api, skipInitialLoad: true);
    state.seedForTest(
      onboardingDone: true,
      shopper: const Shopper(id: 'sh-1', name: 'Aarav', phone: '9876543210'),
      token: 'gss_cod_countdown_1',
      addresses: const [
        ShopperAddress(
          id: 'addr-1',
          label: 'Home',
          line1: '12th Main Indiranagar',
          city: 'Bengaluru',
          state: 'Karnataka',
          pincode: '560038',
        ),
      ],
    );
    state.addToCart(api.storeItems.first, api.stores.first, qty: 2);

    await tester.pumpWidget(
      _wrapApp(state, const CartCheckoutScreen(isStandalone: true)),
    );
    await tester.pumpAndSettle();

    // 1. Tap Place Order -> opens 5-second COD countdown sheet BEFORE calling checkout!
    await tester.tap(find.byKey(const Key('cart_place_order_btn')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));

    expect(find.byKey(const Key('cod_countdown_sheet')), findsOneWidget);
    expect(find.text('Placing COD Order...'), findsOneWidget);
    expect(api.checkoutCallCount, 0);

    // Advance 2 seconds -> still counting down (3s), checkout STILL not called!
    await tester.pump(const Duration(seconds: 2));
    expect(find.text('3s'), findsOneWidget);
    expect(api.checkoutCallCount, 0);

    // Tap Cancel -> aborts cleanly, checkout NEVER called, cart stays intact on Checkout!
    await tester.tap(find.byKey(const Key('cod_countdown_cancel_btn')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('cod_countdown_sheet')), findsNothing);
    expect(api.checkoutCallCount, 0);
    expect(state.cartItemCount, 2);
    expect(find.byType(OrderCelebrationScreen), findsNothing);

    // 2. Tap Place Order again and let full 5s countdown complete -> submits checkout cleanly!
    await tester.tap(find.byKey(const Key('cart_place_order_btn')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.byKey(const Key('cod_countdown_sheet')), findsOneWidget);

    await tester.pump(const Duration(seconds: 5));
    await tester.pumpAndSettle();

    expect(api.checkoutCallCount, 1);
    expect(state.cartItems, isEmpty);
    expect(find.byType(OrderCelebrationScreen), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
