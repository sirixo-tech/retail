import 'dart:async';
import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../core/error_humanizer.dart';
import '../core/models.dart';
import '../core/push_notification_service.dart';
import '../core/theme.dart';
import '../data/user_api_client.dart';

enum CartAddResult { added, needsStoreSwitch }

/// Centralized reactive state for SelfX Shop (Taza Quick-Commerce Edition).
/// Persists shopper session token strictly in `FlutterSecureStorage` (never
/// mirrored to plaintext `SharedPreferences`), active delivery address,
/// auto-selected active store, multi-store-guarded cart, wishlists, theme mode,
/// and runtime Super Admin Google/Apple Auth / Maps configs.
class AppState extends ChangeNotifier {
  AppState({
    required this.api,
    FlutterSecureStorage? secureStorage,
    PushNotificationService? pushService,
    bool skipInitialLoad = false,
    this.useSecureStorage = true,
  })  : _secureStorage = secureStorage ?? const FlutterSecureStorage(),
        pushService = pushService ?? PushNotificationService.instance {
    api.setOnUnauthorized(_handleSessionExpired);
    if (!skipInitialLoad) {
      bootstrap();
    }
  }

  /// Gates developer server URL switching in UI and bootstrap hydration (F-07).
  static const bool allowServerSwitch =
      kDebugMode || bool.fromEnvironment('ALLOW_SERVER_SWITCH');

  /// Validates a server base URL. In release builds, only `https://` is allowed.
  /// Returns `null` when valid, or a user-facing error message when invalid.
  static String? validateServerBaseUrl(
    String raw, {
    bool releaseMode = kReleaseMode,
  }) {
    final trimmed = raw.trim();
    if (trimmed.isEmpty) return 'Please enter a server URL.';
    final uri = Uri.tryParse(trimmed);
    if (uri == null || !uri.hasScheme || uri.host.trim().isEmpty) {
      return 'Enter a valid URL (e.g. https://api.example.com).';
    }
    final scheme = uri.scheme.toLowerCase();
    if (scheme != 'https' && scheme != 'http') {
      return 'Server URL must use https:// or http://.';
    }
    if (releaseMode && scheme != 'https') {
      return 'HTTPS is required for server URLs in release builds.';
    }
    return null;
  }

  final UserApiClient api;
  final FlutterSecureStorage _secureStorage;
  final PushNotificationService pushService;
  final bool useSecureStorage;

  String get apiBaseUrl => api.baseUrl;

  static const String _envStoreSlug = String.fromEnvironment('STORE_SLUG');
  static const _kOnboarding = 'selfx_onboarding_done';
  static const _kGuest = 'selfx_guest_mode';
  static const _kToken = 'selfx_shopper_token';
  static const _kShopper = 'selfx_shopper_json';
  static const _kAddresses = 'selfx_addresses_json';
  static const _kActiveAddressId = 'selfx_active_address_id';
  static const _kActiveStoreSlug = 'selfx_active_store_slug';
  static const _kCartStore = 'selfx_cart_store_json';
  static const _kCartItems = 'selfx_cart_items_json';
  static const _kThemeMode = 'selfx_theme_mode';
  static const _kGlassOverride = 'selfx_glass_override';
  static const _kBaseUrl = 'selfx_api_base_url';
  static const _kFavourites = 'selfx_favourites_json';
  static const _kWishlistedItems = 'selfx_wishlisted_items_json';
  static const _kRecentSearches = 'selfx_recent_searches';

  /// Optional storefront slug override supplied via `--dart-define=STORE_SLUG=...`
  /// (or injected in tests via [configuredStoreSlugOverride]).
  String? configuredStoreSlugOverride;

  String? get effectiveConfiguredStoreSlug {
    final raw = configuredStoreSlugOverride ?? _envStoreSlug;
    final trimmed = raw.trim();
    return trimmed.isEmpty ? null : trimmed;
  }

  bool _initialized = false;
  bool get initialized => _initialized;

  bool _hasCompletedOnboarding = false;
  bool get hasCompletedOnboarding => _hasCompletedOnboarding;

  bool _isGuestMode = false;
  bool get isGuestMode => _isGuestMode;

  Shopper? _shopper;
  Shopper? get shopper => _shopper;

  String? _authToken;
  String? get authToken => _authToken;
  bool get isSignedIn => _authToken != null && _authToken!.isNotEmpty && _shopper != null;

  bool _signingOut = false;

  ThemeMode _themeMode = ThemeMode.light;
  ThemeMode get themeMode => _themeMode;

  /// Scoped theme notifier so `MaterialApp` only rebuilds on theme changes,
  /// NOT on every cart/poll/loading update (F-39).
  final ValueNotifier<ThemeMode> themeModeNotifier = ValueNotifier<ThemeMode>(ThemeMode.light);

  // Super Admin server appearance + optional local shopper Glass override (#19)
  AppAppearanceConfig _serverAppearance = AppAppearanceConfig.classicDefault;
  bool? _localGlassOverride;
  bool? get localGlassOverride => _localGlassOverride;

  final ValueNotifier<AppAppearanceConfig> appearanceNotifier =
      ValueNotifier<AppAppearanceConfig>(AppAppearanceConfig.classicDefault);

  AppAppearanceConfig get serverAppearance => _serverAppearance;
  AppAppearanceConfig get effectiveAppearance => appearanceNotifier.value;
  bool get isLiquidGlassEnabled => appearanceNotifier.value.isLiquidGlass;
  bool get allowAppearanceUserOverride => _serverAppearance.allowUserOverride;
  String get activeFontPreset => appearanceNotifier.value.fontPreset;

  void _recomputeAppearance({bool notify = true}) {
    final resolvedUiStyle =
        (_serverAppearance.allowUserOverride && _localGlassOverride != null)
            ? (_localGlassOverride! ? 'liquid_glass' : 'classic')
            : _serverAppearance.uiStyle;
    final next = _serverAppearance.copyWith(uiStyle: resolvedUiStyle);
    AppTheme.applyFontPreset(next.fontPreset);
    if (appearanceNotifier.value != next) {
      appearanceNotifier.value = next;
      if (notify) notifyListeners();
    }
  }

  Future<void> setLocalGlassOverride(bool? enabled) async {
    if (!_serverAppearance.allowUserOverride) return;
    _localGlassOverride = enabled;
    _recomputeAppearance();
    try {
      final prefs = await SharedPreferences.getInstance();
      if (enabled == null) {
        await prefs.remove(_kGlassOverride);
      } else {
        await prefs.setString(
          _kGlassOverride,
          enabled ? 'liquid_glass' : 'classic',
        );
      }
    } catch (_) {}
  }

  void applyServerAppearance(AppAppearanceConfig config) {
    _serverAppearance = config;
    _recomputeAppearance();
  }

  // 5-tab Taza Shell: 0 = Home, 1 = Categories, 2 = Buy Again, 3 = Orders, 4 = Account
  int _currentTabIndex = 0;
  int get currentTabIndex => _currentTabIndex;

  // Delivery addresses
  List<ShopperAddress> _addresses = const [];
  List<ShopperAddress> get addresses => List.unmodifiable(_addresses);

  String? _activeAddressId;
  ShopperAddress? get activeAddress {
    if (_addresses.isEmpty) return null;
    if (_activeAddressId != null) {
      for (final a in _addresses) {
        if (a.id == _activeAddressId) return a;
      }
    }
    for (final a in _addresses) {
      if (a.isDefault) return a;
    }
    return _addresses.first;
  }

  // Global stores discovery + Active instant storefront (Q1 Option A)
  List<MarketplaceStore> _nearbyStores = const [];
  List<MarketplaceStore> get nearbyStores => List.unmodifiable(_nearbyStores);

  String? _persistedActiveStoreSlug;
  MarketplaceStore? _activeStore;
  MarketplaceStore? get activeStore => _activeStore;

  StorefrontDetail? _activeStoreDetail;
  StorefrontDetail? get activeStoreDetail => _activeStoreDetail;

  List<ProductItem> _activeStoreRawItems = const [];
  List<ProductItem> _activeStoreItems = const [];
  List<ProductItem> get activeStoreItems => List.unmodifiable(_activeStoreItems);

  int _activeStorePage = 1;
  bool _activeStoreHasMore = false;
  bool get activeStoreHasMore => _activeStoreHasMore;

  bool _loadingMoreActiveStore = false;
  bool get loadingMoreActiveStore => _loadingMoreActiveStore;

  bool _loadingActiveStore = false;
  bool get loadingActiveStore => _loadingActiveStore;
  String? _activeStoreError;
  String? get activeStoreError => _activeStoreError;
  List<StorePromotion> _activeStorePromotions = const [];
  List<StorePromotion> get activeStorePromotions =>
      List.unmodifiable(_activeStorePromotions);
  List<CouponItem> _activeStoreCoupons = const [];
  List<CouponItem> get activeStoreCoupons =>
      List.unmodifiable(_activeStoreCoupons);
  int _activeStoreLoadSeq = 0;

  // Runtime Super Admin Brand, Auth Methods, Shopper Auth Config, Google Auth, Maps & Voice AI
  PublicBrandConfig? _publicBrand;
  PublicBrandConfig? get publicBrand => _publicBrand;

  ShopperAuthConfig? _shopperAuthConfig;
  ShopperAuthConfig? get shopperAuthConfig => _shopperAuthConfig;

  PublicAuthMethods? _authMethods;
  PublicAuthMethods? get authMethods => _authMethods;

  GoogleAuthConfig? _googleAuthConfig;
  GoogleAuthConfig? get googleAuthConfig => _googleAuthConfig;

  MapsConfig? _mapsConfig;
  MapsConfig? get mapsConfig => _mapsConfig;

  AiPublicStatus? _aiStatus;
  AiPublicStatus? get aiStatus => _aiStatus;

  /// True only when both platform Voice AI is ready & enabled and the active
  /// store allows voice search. Defaults to `false` until `aiStatus` loads so
  /// disabled storefronts never flash a broken voice button.
  bool get isVoiceAssistantAvailable =>
      (_aiStatus?.voiceAgentReady ?? false) &&
      (_activeStoreDetail?.voiceSearchEnabled ?? true);

  bool get showMrpStrike => _activeStoreDetail?.showMrpStrike ?? true;
  bool get showDiscountBadge => _activeStoreDetail?.showDiscountBadge ?? true;
  bool get taxEnabled => _activeStoreDetail?.taxEnabled ?? true;
  String get taxScope => _activeStoreDetail?.taxScope ?? 'per_product';

  String _selectedCategory = 'All';
  String get selectedCategory => _selectedCategory;

  bool _storesLoading = false;
  bool get storesLoading => _storesLoading;

  String? _storesError;
  String? get storesError => _storesError;

  // Multi-store-guarded cart
  MarketplaceStore? _cartStore;
  MarketplaceStore? get cartStore => _cartStore;

  List<CartItem> _cartItems = const [];
  List<CartItem> get cartItems => List.unmodifiable(_cartItems);

  int get cartItemCount => _cartItems.fold<int>(0, (s, c) => s + c.qty);
  int get cartSubtotalPaise => _cartItems.fold<int>(0, (s, c) => s + c.lineTotalPaise);
  int get cartMrpTotalPaise => _cartItems.fold<int>(0, (s, c) => s + c.lineMrpPaise);
  int get cartSavingsPaise => (cartMrpTotalPaise - cartSubtotalPaise).clamp(0, 1 << 30);

  final ValueNotifier<int> cartBadgePulse = ValueNotifier<int>(0);

  // Wishlists per store
  final Map<String, Set<String>> _favouriteIdsByStore = {};
  final Map<String, ProductItem> _wishlistedProductsById = {};

  List<ProductItem> get wishlistedProducts =>
      List.unmodifiable(_wishlistedProductsById.values);

  // Cross-store orders & rewards
  List<OrderSummary> _orders = const [];
  List<OrderSummary> get orders => List.unmodifiable(_orders);

  bool _ordersLoading = false;
  bool get ordersLoading => _ordersLoading;

  String? _ordersError;
  String? get ordersError => _ordersError;

  OrderSummary? get activeOrder {
    for (final o in _orders) {
      if (o.isActive) return o;
    }
    return null;
  }

  /// Deduplicated frequent/recent ordered items across order history,
  /// enriched with live catalog price/stock/gallery when present in active store!
  List<BuyAgainEntry> get buyAgainItems {
    if (_orders.isEmpty) return const [];
    final liveById = <String, ProductItem>{};
    final liveByName = <String, ProductItem>{};
    for (final item in _activeStoreItems) {
      liveById[item.id] = item;
      liveByName[item.name.toLowerCase()] = item;
    }

    final counts = <String, int>{};
    final latestOrder = <String, OrderSummary>{};
    final sampleLine = <String, OrderLineSummary>{};
    final insertionOrder = <String>[];

    for (final order in _orders) {
      for (final line in order.lines) {
        final key = '${order.storeSlug}::${line.storeItemId ?? line.name.toLowerCase()}';
        if (!counts.containsKey(key)) {
          insertionOrder.add(key);
          latestOrder[key] = order;
          sampleLine[key] = line;
        }
        counts[key] = (counts[key] ?? 0) + 1;
      }
    }

    final entries = <BuyAgainEntry>[];
    for (final key in insertionOrder) {
      final order = latestOrder[key]!;
      final line = sampleLine[key]!;
      ProductItem? matched;
      if (_activeStore != null && _activeStore!.slug == order.storeSlug) {
        if (line.storeItemId != null) {
          matched = liveById[line.storeItemId!];
        }
        matched ??= liveByName[line.name.toLowerCase()];
      }
      final product = matched ??
          ProductItem(
            id: line.storeItemId ?? line.id,
            storeId: order.storeId,
            storeSlug: order.storeSlug,
            storeName: order.storeName,
            name: line.name,
            sellingPricePaise: line.unitPricePaise,
            unitShort: line.unitShort,
            imageUrl: line.imageUrl,
            inStock: true,
          );
      entries.add(
        BuyAgainEntry(
          item: product,
          storeSlug: order.storeSlug,
          storeName: order.storeName,
          orderCount: counts[key] ?? 1,
          lastOrderedAt: order.createdAt,
        ),
      );
    }

    entries.sort((a, b) => b.orderCount.compareTo(a.orderCount));
    return entries;
  }

  RewardsSummary? _rewards;
  RewardsSummary? get rewards => _rewards;

  DeletionRequestStatus? _deletionStatus;
  DeletionRequestStatus? get deletionStatus => _deletionStatus;

  Future<void> bootstrap() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      _hasCompletedOnboarding = prefs.getBool(_kOnboarding) ?? false;
      _isGuestMode = prefs.getBool(_kGuest) ?? false;
      _persistedActiveStoreSlug = prefs.getString(_kActiveStoreSlug);

      final savedUrl = prefs.getString(_kBaseUrl);
      if (allowServerSwitch &&
          savedUrl != null &&
          savedUrl.trim().isNotEmpty &&
          validateServerBaseUrl(savedUrl) == null) {
        api.setBaseUrl(savedUrl);
      }

      final savedTheme = prefs.getString(_kThemeMode);
      if (savedTheme == 'dark') {
        _themeMode = ThemeMode.dark;
      } else if (savedTheme == 'system') {
        _themeMode = ThemeMode.system;
      } else {
        _themeMode = ThemeMode.light;
      }
      themeModeNotifier.value = _themeMode;

      final savedGlass = prefs.getString(_kGlassOverride);
      if (savedGlass == 'liquid_glass') {
        _localGlassOverride = true;
      } else if (savedGlass == 'classic') {
        _localGlassOverride = false;
      } else {
        _localGlassOverride = null;
      }
      _recomputeAppearance(notify: false);

      _authToken = await _readSecureToken(prefs);
      api.setAuthToken(_authToken);

      final shopperRaw = prefs.getString(_kShopper);
      if (shopperRaw != null && shopperRaw.isNotEmpty) {
        _shopper = Shopper.fromJson(
          Map<String, dynamic>.from(jsonDecode(shopperRaw) as Map),
          baseUrl: api.baseUrl,
        );
      }

      final addrRaw = prefs.getString(_kAddresses);
      if (addrRaw != null && addrRaw.isNotEmpty) {
        final decoded = jsonDecode(addrRaw) as List;
        _addresses = decoded
            .map((e) => ShopperAddress.fromJson(Map<String, dynamic>.from(e as Map)))
            .toList();
      }
      _activeAddressId = prefs.getString(_kActiveAddressId);

      final cartStoreRaw = prefs.getString(_kCartStore);
      if (cartStoreRaw != null && cartStoreRaw.isNotEmpty) {
        _cartStore = MarketplaceStore.fromJson(
          Map<String, dynamic>.from(jsonDecode(cartStoreRaw) as Map),
          baseUrl: api.baseUrl,
        );
      }

      final cartItemsRaw = prefs.getString(_kCartItems);
      if (cartItemsRaw != null && cartItemsRaw.isNotEmpty) {
        final decoded = jsonDecode(cartItemsRaw) as List;
        _cartItems = decoded
            .map(
              (e) => CartItem.fromJson(
                Map<String, dynamic>.from(e as Map),
                baseUrl: api.baseUrl,
              ),
            )
            .toList();
      }

      final favRaw = prefs.getString(_kFavourites);
      if (favRaw != null && favRaw.isNotEmpty) {
        final decoded = jsonDecode(favRaw) as Map;
        for (final entry in decoded.entries) {
          final list = (entry.value as List?)?.map((e) => e.toString()).toSet() ?? <String>{};
          _favouriteIdsByStore[entry.key.toString()] = list;
        }
      }

      final wishItemsRaw = prefs.getString(_kWishlistedItems);
      if (wishItemsRaw != null && wishItemsRaw.isNotEmpty) {
        final decoded = jsonDecode(wishItemsRaw) as List;
        for (final e in decoded) {
          final item = ProductItem.fromJson(
            Map<String, dynamic>.from(e as Map),
            baseUrl: api.baseUrl,
          );
          _wishlistedProductsById[item.id] = item;
        }
      }
    } catch (_) {
      // Safe fallback in headless/test environments
    }

    _initialized = true;
    notifyListeners();

    // Hydrate runtime Super Admin configs in parallel with sequentialized
    // addresses -> nearby stores -> active store to eliminate boot race & duplicate fetches!
    final configFuture = refreshPlatformConfigs();

    if (isSignedIn) {
      await Future.wait([
        refreshShopperMe(),
        refreshAddresses(),
      ]);
      await Future.wait([
        configFuture,
        refreshNearbyStores(),
        refreshOrders(),
        refreshRewards(),
        refreshDeletionStatus(),
      ]);
      unawaited(pushService.syncTokenForShopper(api));
    } else {
      await Future.wait([
        configFuture,
        refreshNearbyStores(),
      ]);
    }
  }

  Future<void> refreshShopperMe() async {
    if (!isSignedIn) return;
    try {
      final latest = await api.fetchShopperMe();
      _shopper = latest;
      notifyListeners();
      try {
        final prefs = await SharedPreferences.getInstance();
        await prefs.setString(_kShopper, jsonEncode(latest.toJson()));
      } catch (_) {}
    } catch (_) {
      // Keep cached shopper cleanly on transient offline boot
    }
  }

  Future<void> refreshPlatformConfigs() async {
    try {
      final results = await Future.wait([
        api.fetchGoogleAuthConfig(),
        api.fetchMapsConfig(),
        api.fetchAiStatus(),
        api.fetchAuthMethods(),
        api.fetchPublicBrand(),
        api.fetchShopperAuthConfig(),
      ]);
      final googleCfg = results[0] as GoogleAuthConfig;
      _mapsConfig = results[1] as MapsConfig;
      _aiStatus = results[2] as AiPublicStatus;
      final methods = results[3] as PublicAuthMethods;
      final brand = results[4] as PublicBrandConfig;
      final shopperAuth = results[5] as ShopperAuthConfig;

      _authMethods = methods;
      _publicBrand = brand;
      _shopperAuthConfig = shopperAuth;
      // Merge Apple flag from shopperAuthConfig if GoogleAuthConfig didn't report it
      _googleAuthConfig = GoogleAuthConfig(
        enabledForCustomers:
            googleCfg.enabledForCustomers || shopperAuth.googleLoginEnabled,
        appleEnabledForCustomers:
            googleCfg.appleEnabledForCustomers || shopperAuth.appleLoginEnabled,
        oneTapEnabled: googleCfg.oneTapEnabled,
        webClientId: googleCfg.webClientId,
        androidClientId: googleCfg.androidClientId,
        iosClientId: googleCfg.iosClientId,
      );

      // Prefer non-default brand/methods user_app_appearance cleanly
      final resolvedAppearance =
          brand.userAppAppearance != AppAppearanceConfig.classicDefault
              ? brand.userAppAppearance
              : methods.userAppAppearance;
      _serverAppearance = resolvedAppearance;
      _recomputeAppearance(notify: false);
      notifyListeners();
    } catch (_) {}
  }

  Future<void> refreshAuthMethods() async {
    try {
      final methods = await api.fetchAuthMethods();
      _authMethods = methods;
      if (_publicBrand == null ||
          _publicBrand!.userAppAppearance == AppAppearanceConfig.classicDefault) {
        _serverAppearance = methods.userAppAppearance;
        _recomputeAppearance(notify: false);
      }
      notifyListeners();
    } catch (_) {}
  }

  Future<String?> _readSecureToken(SharedPreferences prefs) async {
    String? secureToken;
    if (useSecureStorage) {
      try {
        secureToken = await _secureStorage
            .read(key: _kToken)
            .timeout(const Duration(seconds: 2));
      } catch (_) {}
    }

    // One-time migration from legacy plaintext SharedPreferences storage (F-06):
    // move to FlutterSecureStorage and unconditionally delete plaintext key.
    final legacyPlaintext = prefs.getString(_kToken);
    if (legacyPlaintext != null && legacyPlaintext.isNotEmpty) {
      if (secureToken == null || secureToken.isEmpty) {
        secureToken = legacyPlaintext;
        if (useSecureStorage) {
          try {
            await _secureStorage
                .write(key: _kToken, value: legacyPlaintext)
                .timeout(const Duration(seconds: 2));
          } catch (_) {}
        }
      }
      try {
        await prefs.remove(_kToken);
      } catch (_) {}
    } else if (prefs.containsKey(_kToken)) {
      try {
        await prefs.remove(_kToken);
      } catch (_) {}
    }

    return (secureToken != null && secureToken.isNotEmpty) ? secureToken : null;
  }

  Future<void> _writeSecureToken(String? token) async {
    if (useSecureStorage) {
      try {
        if (token == null || token.isEmpty) {
          await _secureStorage
              .delete(key: _kToken)
              .timeout(const Duration(seconds: 2));
        } else {
          await _secureStorage
              .write(key: _kToken, value: token)
              .timeout(const Duration(seconds: 2));
        }
      } catch (_) {}
    }
    // Never mirror auth tokens into plaintext SharedPreferences (F-06).
    try {
      final prefs = await SharedPreferences.getInstance();
      if (prefs.containsKey(_kToken)) {
        await prefs.remove(_kToken);
      }
    } catch (_) {}
  }

  void setTabIndex(int index) {
    final clamped = index.clamp(0, 4);
    if (_currentTabIndex == clamped) return;
    _currentTabIndex = clamped;
    notifyListeners();
  }

  /// Backwards-compatible alias for [setTabIndex].
  void setTab(int index) => setTabIndex(index);

  Future<void> completeOnboarding() async {
    _hasCompletedOnboarding = true;
    notifyListeners();
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setBool(_kOnboarding, true);
    } catch (_) {}
  }

  Future<void> continueAsGuest() async {
    _hasCompletedOnboarding = true;
    _isGuestMode = true;
    notifyListeners();
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setBool(_kOnboarding, true);
      await prefs.setBool(_kGuest, true);
    } catch (_) {}
    await refreshNearbyStores();
  }

  Future<void> setAuthSession(AuthResult auth) async {
    _authToken = auth.token;
    _shopper = auth.shopper;
    _isGuestMode = false;
    _hasCompletedOnboarding = true;
    api.setAuthToken(auth.token);
    notifyListeners();

    await _writeSecureToken(auth.token);
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setBool(_kOnboarding, true);
      await prefs.setBool(_kGuest, false);
      await prefs.setString(_kShopper, jsonEncode(auth.shopper.toJson()));
    } catch (_) {}

    await refreshShopperProfileData();
    await refreshNearbyStores(forceReEvaluateProximity: true);
    unawaited(pushService.syncTokenForShopper(api));
  }

  Future<AuthResult> signInWithApple({
    required String identityToken,
    required String authorizationCode,
    String? name,
    String? email,
  }) async {
    final auth = await api.loginWithApple(
      identityToken: identityToken,
      authorizationCode: authorizationCode,
      name: name,
      email: email,
    );
    await setAuthSession(auth);
    return auth;
  }

  Future<void> updateShopperProfile({
    required String name,
    String? email,
    String? phone,
  }) async {
    final updated = await api.updateShopperMe(name: name, email: email, phone: phone);
    _shopper = updated;
    notifyListeners();
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_kShopper, jsonEncode(updated.toJson()));
    } catch (_) {}
  }

  Future<void> _handleSessionExpired() async {
    if (!isSignedIn || _signingOut) return;
    await signOut(notifyServer: false);
  }

  Future<void> signOut({bool notifyServer = true}) async {
    if (_signingOut) return;
    _signingOut = true;
    try {
      if (notifyServer && isSignedIn) {
        await pushService.unregisterOnLogout(api);
        await api.logoutShopper();
      }
      _authToken = null;
      _shopper = null;
      _orders = const [];
      _ordersError = null;
      _rewards = null;
      _deletionStatus = null;
      _addresses = const [];
      _activeAddressId = null;
      _cartItems = const [];
      _cartStore = null;
      _favouriteIdsByStore.clear();
      _wishlistedProductsById.clear();
      api.setAuthToken(null);
      cartBadgePulse.value++;
      notifyListeners();

      await _writeSecureToken(null);
      try {
        final prefs = await SharedPreferences.getInstance();
        await Future.wait([
          prefs.remove(_kToken),
          prefs.remove(_kShopper),
          prefs.remove(_kAddresses),
          prefs.remove(_kActiveAddressId),
          prefs.remove(_kCartStore),
          prefs.remove(_kCartItems),
          prefs.remove(_kFavourites),
          prefs.remove(_kWishlistedItems),
          prefs.remove(_kRecentSearches),
        ]);
      } catch (_) {}
    } finally {
      _signingOut = false;
    }
  }

  Future<void> setThemeMode(ThemeMode mode) async {
    _themeMode = mode;
    themeModeNotifier.value = mode;
    notifyListeners();
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(
        _kThemeMode,
        mode == ThemeMode.dark
            ? 'dark'
            : (mode == ThemeMode.system ? 'system' : 'light'),
      );
    } catch (_) {}
  }

  Future<void> setServerBaseUrl(
    String url, {
    bool releaseMode = kReleaseMode,
  }) async {
    final validationError = validateServerBaseUrl(url, releaseMode: releaseMode);
    if (validationError != null) {
      throw ApiException(validationError);
    }
    final normalized = url.trim().endsWith('/')
        ? url.trim().substring(0, url.trim().length - 1)
        : url.trim();
    final isHostChange =
        normalized.toLowerCase() != api.baseUrl.trim().toLowerCase();

    // Always force full logout + token/cache wipe before switching API hosts (F-07).
    if (isHostChange) {
      if (isSignedIn) {
        await signOut(notifyServer: false);
      } else {
        await _writeSecureToken(null);
        api.setAuthToken(null);
      }
      _activeStore = null;
      _activeStoreDetail = null;
      _activeStoreItems = const [];
      _activeStoreRawItems = const [];
      _activeStorePage = 1;
      _activeStoreHasMore = false;
      _nearbyStores = const [];
    }

    api.setBaseUrl(normalized);
    notifyListeners();
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_kBaseUrl, api.baseUrl);
    } catch (_) {}
    await Future.wait([
      refreshPlatformConfigs(),
      refreshNearbyStores(),
    ]);
  }

  Future<void> setSelectedCategory(String category) async {
    _selectedCategory = category;
    notifyListeners();
  }

  /// Null-safe & empty-list-safe store resolver used across Buy Again, Orders,
  /// Delivered Order Reorder, and Search — NEVER calls `.first` on an empty list!
  MarketplaceStore resolveStore({
    required String slug,
    required String name,
    String? id,
    String? logoUrl,
  }) {
    for (final s in _nearbyStores) {
      if (s.slug == slug) return s;
    }
    if (_activeStore != null && _activeStore!.slug == slug) {
      return _activeStore!;
    }
    if (_cartStore != null && _cartStore!.slug == slug) {
      return _cartStore!;
    }
    return MarketplaceStore(
      id: id ?? slug,
      name: name,
      slug: slug,
      logoUrl: logoUrl,
    );
  }

  /// Automatically resolves the active proximity-routed store on boot and whenever
  /// the shopper updates their delivery address (mirroring the Web Online Storefront):
  /// - Uses `--dart-define=STORE_SLUG=...` if supplied
  /// - Else queries `GET /api/v1/public/stores?lat=...&lng=...` and resolves the closest
  ///   active open store seamlessly (no manual store switcher UI!).
  Future<void> refreshNearbyStores({
    String? query,
    bool forceReEvaluateProximity = false,
  }) async {
    _storesLoading = true;
    _storesError = null;
    notifyListeners();

    try {
      final configuredSlug = effectiveConfiguredStoreSlug;
      final addr = activeAddress;
      final cleanPincode = addr?.pincode.trim();
      final effectivePincode =
          (cleanPincode != null && cleanPincode.isNotEmpty)
              ? cleanPincode
              : null;
      final sentGeo =
          addr?.lat != null || addr?.lng != null || effectivePincode != null;
      var list = await api.fetchNearbyStores(
        lat: addr?.lat,
        lng: addr?.lng,
        pincode: effectivePincode,
        query: query,
      );
      if (query == null && list.isEmpty && sentGeo) {
        list = await api.fetchNearbyStores();
      }
      _nearbyStores = list;
      _storesLoading = false;
      notifyListeners();

      if (configuredSlug != null) {
        MarketplaceStore? matched;
        for (final s in list) {
          if (s.slug == configuredSlug || s.rawSlug == configuredSlug) {
            matched = s;
            break;
          }
        }
        final target = matched ??
            MarketplaceStore(
              id: configuredSlug,
              name: configuredSlug,
              slug: configuredSlug,
            );
        if (forceReEvaluateProximity ||
            _activeStore?.slug != target.slug ||
            _activeStoreItems.isEmpty) {
          await selectActiveStore(target, persist: false);
        }
        return;
      }

      if (list.isNotEmpty) {
        final chosen = _pickProximityActiveStore(
          list,
          forceReEvaluateProximity: forceReEvaluateProximity,
        );
        if (chosen != null &&
            (forceReEvaluateProximity ||
                _activeStore?.slug != chosen.slug ||
                _activeStoreItems.isEmpty)) {
          await selectActiveStore(chosen, persist: false);
        }
      } else if (_activeStore == null && _cartStore != null) {
        await selectActiveStore(_cartStore!, persist: false);
      }
    } catch (e) {
      _storesError = UserErrorHumanizer.humanize(e);
      _storesLoading = false;
      notifyListeners();
      if (_activeStore == null && _cartStore != null) {
        await selectActiveStore(_cartStore!, persist: false);
      }
    }
  }

  MarketplaceStore? _pickProximityActiveStore(
    List<MarketplaceStore> stores, {
    bool forceReEvaluateProximity = false,
  }) {
    if (stores.isEmpty) return null;
    if (!forceReEvaluateProximity && _cartItems.isNotEmpty && _cartStore != null) {
      for (final s in stores) {
        if (s.slug == _cartStore!.slug) return s;
      }
    }
    final hasActivePincode =
        activeAddress != null && activeAddress!.pincode.trim().isNotEmpty;
    if (!forceReEvaluateProximity &&
        _persistedActiveStoreSlug != null &&
        _persistedActiveStoreSlug!.isNotEmpty &&
        activeAddress?.lat == null &&
        activeAddress?.lng == null &&
        !hasActivePincode) {
      for (final s in stores) {
        if (s.slug == _persistedActiveStoreSlug && s.isOpen) return s;
      }
    }
    // Closest open store from proximity-ordered backend response
    for (final s in stores) {
      if (s.isOpen) return s;
    }
    return stores.first;
  }

  Future<void> selectActiveStore(
    MarketplaceStore store, {
    bool persist = true,
  }) async {
    final seq = ++_activeStoreLoadSeq;
    final switchingStore = _activeStore != null && _activeStore!.slug != store.slug;
    _activeStore = store;
    _persistedActiveStoreSlug = store.slug;
    _selectedCategory = 'All';
    _activeStoreError = null;
    if (switchingStore) {
      _activeStoreDetail = null;
      _activeStoreItems = const [];
      _activeStoreRawItems = const [];
      _activeStorePromotions = const [];
      _activeStoreCoupons = const [];
    }
    _activeStorePage = 1;
    _activeStoreHasMore = false;
    _loadingMoreActiveStore = false;
    _loadingActiveStore = true;
    notifyListeners();

    if (persist) {
      try {
        final prefs = await SharedPreferences.getInstance();
        await prefs.setString(_kActiveStoreSlug, store.slug);
      } catch (_) {}
    }

    try {
      final addr = activeAddress;
      final cleanPincode = addr?.pincode.trim();
      final effectivePincode =
          (cleanPincode != null && cleanPincode.isNotEmpty)
              ? cleanPincode
              : null;
      final results = await Future.wait([
        api.fetchStorefront(
          store.slug,
          fallbackStore: store,
          pincode: effectivePincode,
          lat: addr?.lat,
          lng: addr?.lng,
        ),
        api.fetchStoreItemsPage(
          store.slug,
          storeName: store.name,
          page: 1,
          perPage: 60,
          pincode: effectivePincode,
          lat: addr?.lat,
          lng: addr?.lng,
        ),
        api
            .fetchStorePromotions(store.slug)
            .catchError((_) => const <StorePromotion>[]),
        api.fetchCoupons(store.slug).catchError((_) => const <CouponItem>[]),
      ]);
      if (seq != _activeStoreLoadSeq) return;
      final detail = results[0] as StorefrontDetail;
      final pageRes = results[1] as PaginatedProducts;
      final promotions = results[2] as List<StorePromotion>;
      final coupons = results[3] as List<CouponItem>;
      _activeStore = detail.store;
      _activeStoreDetail = detail;
      _activeStoreRawItems =
          pageRes.rawItems.isNotEmpty ? pageRes.rawItems : pageRes.items;
      _activeStoreItems = pageRes.items;
      _activeStorePromotions = promotions;
      _activeStoreCoupons = coupons;
      _activeStorePage = pageRes.currentPage;
      _activeStoreHasMore = pageRes.hasMore;
      _activeStoreError = null;
      _hydrateWishlistedProductsFromCatalog(store.slug);
      if (isSignedIn) {
        unawaited(syncStoreFavourites(store.slug));
      }
    } catch (e) {
      if (seq == _activeStoreLoadSeq) {
        _activeStoreError = UserErrorHumanizer.humanize(
          e,
          fallback: 'Unable to load store catalog right now. Please try again.',
        );
      }
    } finally {
      if (seq == _activeStoreLoadSeq) {
        _loadingActiveStore = false;
        notifyListeners();
      }
    }
  }

  Future<void> loadMoreActiveStoreItems() async {
    final store = _activeStore;
    if (store == null ||
        _loadingActiveStore ||
        _loadingMoreActiveStore ||
        !_activeStoreHasMore) {
      return;
    }
    final seq = _activeStoreLoadSeq;
    _loadingMoreActiveStore = true;
    notifyListeners();

    try {
      final addr = activeAddress;
      final cleanPincode = addr?.pincode.trim();
      final effectivePincode =
          (cleanPincode != null && cleanPincode.isNotEmpty)
              ? cleanPincode
              : null;
      final nextPage = _activeStorePage + 1;
      final pageRes = await api.fetchStoreItemsPage(
        store.slug,
        storeName: store.name,
        page: nextPage,
        perPage: 60,
        pincode: effectivePincode,
        lat: addr?.lat,
        lng: addr?.lng,
      );
      if (seq != _activeStoreLoadSeq) return;
      final incomingRaw =
          pageRes.rawItems.isNotEmpty ? pageRes.rawItems : pageRes.items;
      final seenIds = <String>{for (final item in _activeStoreRawItems) item.id};
      final merged = List<ProductItem>.from(_activeStoreRawItems);
      for (final item in incomingRaw) {
        if (seenIds.add(item.id)) {
          merged.add(item);
        }
      }
      _activeStoreRawItems = merged;
      _activeStoreItems = groupProductVariants(merged);
      _activeStorePage = pageRes.currentPage;
      _activeStoreHasMore = pageRes.hasMore && incomingRaw.isNotEmpty;
    } catch (_) {
      // Leave existing items intact on transient failure
    } finally {
      if (seq == _activeStoreLoadSeq) {
        _loadingMoreActiveStore = false;
        notifyListeners();
      }
    }
  }

  Future<void> refreshShopperProfileData() async {
    if (!isSignedIn) return;
    await Future.wait([
      refreshShopperMe(),
      refreshAddresses(),
      refreshOrders(),
      refreshRewards(),
      refreshDeletionStatus(),
    ]);
  }

  Future<void> refreshAddresses() async {
    if (!isSignedIn) return;
    try {
      final list = await api.fetchAddresses();
      _addresses = list;
      if (_addresses.isEmpty) {
        _activeAddressId = null;
      } else if (_activeAddressId == null ||
          !_addresses.any((a) => a.id == _activeAddressId)) {
        final def = _addresses.where((a) => a.isDefault);
        _activeAddressId = def.isNotEmpty ? def.first.id : _addresses.first.id;
      }
      await _persistAddresses();
      notifyListeners();
    } catch (_) {}
  }

  Future<void> saveAddress(ShopperAddress address, {bool isEdit = false}) async {
    ShopperAddress saved = address;
    if (isSignedIn) {
      saved = isEdit ? await api.updateAddress(address) : await api.createAddress(address);
    }
    final next = List<ShopperAddress>.from(_addresses);
    if (saved.isDefault) {
      for (var i = 0; i < next.length; i++) {
        next[i] = next[i].copyWith(isDefault: false);
      }
    }
    final idx = next.indexWhere((a) => a.id == saved.id);
    if (idx >= 0) {
      next[idx] = saved;
    } else {
      next.insert(0, saved);
    }
    _addresses = next;
    _activeAddressId = saved.id;
    await _persistAddresses();
    notifyListeners();
    await refreshNearbyStores(forceReEvaluateProximity: true);
  }

  Future<void> selectActiveAddress(ShopperAddress address) async {
    _activeAddressId = address.id;
    await _persistAddresses();
    notifyListeners();
    await refreshNearbyStores(forceReEvaluateProximity: true);
  }

  Future<void> deleteAddress(String id) async {
    if (isSignedIn) {
      await api.deleteAddress(id);
    }
    _addresses = _addresses.where((a) => a.id != id).toList();
    if (_activeAddressId == id) {
      _activeAddressId = _addresses.isNotEmpty ? _addresses.first.id : null;
    }
    await _persistAddresses();
    notifyListeners();
    await refreshNearbyStores(forceReEvaluateProximity: true);
  }

  Future<void> _persistAddresses() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(
        _kAddresses,
        jsonEncode(_addresses.map((e) => e.toJson()).toList()),
      );
      if (_activeAddressId != null) {
        await prefs.setString(_kActiveAddressId, _activeAddressId!);
      } else {
        await prefs.remove(_kActiveAddressId);
      }
    } catch (_) {}
  }

  // --- Multi-store guarded Cart ---
  bool wouldConflictStore(String storeSlug) {
    if (_cartItems.isEmpty || _cartStore == null) return false;
    return _cartStore!.slug != storeSlug;
  }

  int qtyInCart(String itemId, {String? size, String? color}) {
    var total = 0;
    for (final c in _cartItems) {
      if (c.item.id == itemId &&
          (size == null || c.selectedSize == size) &&
          (color == null || c.selectedColor == color)) {
        total += c.qty;
      }
    }
    return total;
  }

  int _maxQtyForItem(ProductItem item) {
    final cap = item.maxOrderQty;
    if (cap == null) return 999;
    return cap.clamp(1, 999);
  }

  /// Returns `false` when the item's tracked stock limit has already been reached in cart.
  bool canIncrementCartItem(ProductItem item, {String? size, String? color}) {
    final cap = item.maxOrderQty;
    if (cap == null) return true;
    return qtyInCart(item.id, size: size, color: color) < cap;
  }

  CartAddResult addToCart(
    ProductItem item,
    MarketplaceStore store, {
    int qty = 1,
    String? selectedSize,
    String? selectedColor,
    bool forceSwitch = false,
  }) {
    if (wouldConflictStore(store.slug)) {
      if (!forceSwitch) return CartAddResult.needsStoreSwitch;
      _cartItems = const [];
    }

    _cartStore = store;
    final list = List<CartItem>.from(_cartItems);
    final key = '${item.id}|${selectedSize ?? ''}|${selectedColor ?? ''}';
    final idx = list.indexWhere((c) => c.lineKey == key);
    final maxAllowed = _maxQtyForItem(item);
    if (idx >= 0) {
      list[idx] = list[idx].copyWith(
        qty: (list[idx].qty + qty).clamp(1, maxAllowed),
      );
    } else {
      list.add(
        CartItem(
          item: item,
          qty: qty.clamp(1, maxAllowed),
          selectedSize: selectedSize,
          selectedColor: selectedColor,
        ),
      );
    }
    _cartItems = list;
    cartBadgePulse.value++;
    _persistCart();
    notifyListeners();
    return CartAddResult.added;
  }

  void updateCartQty(String lineKey, int newQty) {
    final list = List<CartItem>.from(_cartItems);
    final idx = list.indexWhere((c) => c.lineKey == lineKey);
    if (idx < 0) return;
    if (newQty <= 0) {
      list.removeAt(idx);
    } else {
      final maxAllowed = _maxQtyForItem(list[idx].item);
      list[idx] = list[idx].copyWith(qty: newQty.clamp(1, maxAllowed));
    }
    _cartItems = list;
    if (_cartItems.isEmpty) {
      _cartStore = null;
    }
    cartBadgePulse.value++;
    _persistCart();
    notifyListeners();
  }

  void decrementItem(String itemId, {String? size, String? color}) {
    final idx = _cartItems.indexWhere(
      (c) =>
          c.item.id == itemId &&
          (size == null || c.selectedSize == size) &&
          (color == null || c.selectedColor == color),
    );
    if (idx < 0) return;
    final current = _cartItems[idx];
    updateCartQty(current.lineKey, current.qty - 1);
  }

  void clearCart() {
    _cartItems = const [];
    _cartStore = null;
    _persistCart();
    notifyListeners();
  }

  Future<void> _persistCart() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      if (_cartStore != null) {
        await prefs.setString(_kCartStore, jsonEncode(_cartStore!.toJson()));
      } else {
        await prefs.remove(_kCartStore);
      }
      await prefs.setString(
        _kCartItems,
        jsonEncode(_cartItems.map((e) => e.toJson()).toList()),
      );
    } catch (_) {}
  }

  // --- Wishlists ---
  bool isFavourite(String storeSlug, String itemId) {
    return _favouriteIdsByStore[storeSlug]?.contains(itemId) ?? false;
  }

  void _hydrateWishlistedProductsFromCatalog(String storeSlug) {
    final ids = _favouriteIdsByStore[storeSlug];
    if (ids == null || ids.isEmpty) return;
    var updated = false;
    final byId = <String, ProductItem>{
      for (final p in _activeStoreRawItems) p.id: p,
      for (final p in _activeStoreItems) p.id: p,
    };
    for (final id in ids) {
      final live = byId[id];
      if (live != null) {
        _wishlistedProductsById[id] = live;
        updated = true;
      }
    }
    if (updated) {
      unawaited(_persistFavourites());
    }
  }

  Future<void> syncStoreFavourites(String storeSlug) async {
    if (!isSignedIn) return;
    try {
      final remote = await api.fetchFavourites(storeSlug);
      final merged = {
        ...(_favouriteIdsByStore[storeSlug] ?? <String>{}),
        ...remote,
      };
      _favouriteIdsByStore[storeSlug] = merged;

      // Hydrate product details from active catalog (or fetch catalog if needed)
      if (merged.isNotEmpty) {
        final missingIds = merged
            .where((id) => !_wishlistedProductsById.containsKey(id))
            .toSet();
        if (missingIds.isNotEmpty) {
          if (_activeStore?.slug == storeSlug &&
              (_activeStoreRawItems.isNotEmpty || _activeStoreItems.isNotEmpty)) {
            _hydrateWishlistedProductsFromCatalog(storeSlug);
          } else {
            try {
              final catalog = await api.fetchStoreItems(
                storeSlug,
                perPage: 100,
              );
              for (final item in catalog) {
                if (merged.contains(item.id)) {
                  _wishlistedProductsById[item.id] = item;
                }
              }
            } catch (_) {}
          }
        }
      }
      await _persistFavourites();
      notifyListeners();
    } catch (_) {}
  }

  /// Resolves the live catalog [ProductItem] for a historical order line during
  /// Reorder so price, stock, variants & storeItemId stay fresh and valid.
  ProductItem? resolveLiveProductForReorder(
    OrderLineSummary line,
    MarketplaceStore store, {
    List<ProductItem>? storeCatalog,
  }) {
    final catalog = storeCatalog ??
        ((_activeStore?.slug == store.slug)
            ? [..._activeStoreRawItems, ..._activeStoreItems]
            : const <ProductItem>[]);
    if (line.storeItemId != null && line.storeItemId!.isNotEmpty) {
      for (final p in catalog) {
        if (p.id == line.storeItemId) return p;
      }
    }
    final targetName = line.name.trim().toLowerCase();
    for (final p in catalog) {
      if (p.name.trim().toLowerCase() == targetName) return p;
    }
    // If we have a valid storeItemId even when catalog isn't loaded yet, construct safely
    if (line.storeItemId != null && line.storeItemId!.isNotEmpty) {
      return ProductItem(
        id: line.storeItemId!,
        storeId: store.id,
        storeSlug: store.slug,
        storeName: store.name,
        name: line.name,
        sellingPricePaise: line.unitPricePaise,
        unitShort: line.unitShort,
        imageUrl: line.imageUrl,
      );
    }
    return null;
  }

  Future<bool> toggleFavourite(String storeSlug, ProductItem item) async {
    final set = _favouriteIdsByStore.putIfAbsent(storeSlug, () => <String>{});
    final adding = !set.contains(item.id);
    final previousProduct = _wishlistedProductsById[item.id];
    if (adding) {
      set.add(item.id);
      _wishlistedProductsById[item.id] = item;
    } else {
      set.remove(item.id);
      _wishlistedProductsById.remove(item.id);
    }
    _persistFavourites();
    notifyListeners();

    if (isSignedIn) {
      try {
        if (adding) {
          await api.addFavourite(storeSlug, item.id);
        } else {
          await api.removeFavourite(storeSlug, item.id);
        }
      } catch (e) {
        // Optimistic rollback on failure!
        if (adding) {
          set.remove(item.id);
          if (previousProduct != null) {
            _wishlistedProductsById[item.id] = previousProduct;
          } else {
            _wishlistedProductsById.remove(item.id);
          }
        } else {
          set.add(item.id);
          _wishlistedProductsById[item.id] = previousProduct ?? item;
        }
        _persistFavourites();
        notifyListeners();
        throw ApiException(UserErrorHumanizer.humanize(
          e,
          fallback: 'Could not update your wishlist right now. Please try again.',
        ));
      }
    }
    return adding;
  }

  Future<void> _persistFavourites() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final mapped = _favouriteIdsByStore.map((k, v) => MapEntry(k, v.toList()));
      await prefs.setString(_kFavourites, jsonEncode(mapped));
      await prefs.setString(
        _kWishlistedItems,
        jsonEncode(_wishlistedProductsById.values.map((e) => e.toJson()).toList()),
      );
    } catch (_) {}
  }

  // --- Orders, Rewards & Account Deletion ---
  void prependPlacedOrder(OrderSummary order) {
    _orders = [order, ..._orders.where((o) => o.id != order.id)];
    notifyListeners();
  }

  Future<void> refreshOrders({String status = 'all'}) async {
    if (!isSignedIn) return;
    _ordersLoading = true;
    _ordersError = null;
    notifyListeners();
    try {
      _orders = await api.fetchShopperOrders(status: status);
    } catch (e) {
      _ordersError = UserErrorHumanizer.humanize(e);
    } finally {
      _ordersLoading = false;
      notifyListeners();
    }
  }

  Future<void> refreshRewards() async {
    if (!isSignedIn) return;
    try {
      _rewards = await api.fetchShopperRewards();
      notifyListeners();
    } catch (_) {}
  }

  Future<void> refreshDeletionStatus() async {
    if (!isSignedIn) return;
    try {
      _deletionStatus = await api.fetchDeletionRequest();
      notifyListeners();
    } catch (_) {}
  }

  Future<DeletionRequestStatus> requestAccountDeletion({String? reason}) async {
    final res = await api.submitDeletionRequest(reason: reason);
    _deletionStatus = res;
    if (_shopper != null) {
      _shopper = _shopper!.copyWith(
        deletionPending: res.pending,
        deletionScheduledFor: res.scheduledFor,
      );
    }
    notifyListeners();
    return res;
  }

  Future<DeletionRequestStatus> cancelAccountDeletion() async {
    final res = await api.cancelDeletionRequest();
    _deletionStatus = res;
    if (_shopper != null) {
      _shopper = _shopper!.copyWith(deletionPending: false);
    }
    notifyListeners();
    return res;
  }

  // Seed helpers useful for tests or preview
  void seedForTest({
    List<MarketplaceStore>? stores,
    MarketplaceStore? activeStore,
    StorefrontDetail? activeStoreDetail,
    List<ProductItem>? activeStoreItems,
    List<StorePromotion>? activeStorePromotions,
    List<CouponItem>? activeStoreCoupons,
    bool? activeStoreHasMore,
    GoogleAuthConfig? googleAuthConfig,
    PublicAuthMethods? authMethods,
    PublicBrandConfig? publicBrand,
    ShopperAuthConfig? shopperAuthConfig,
    AppAppearanceConfig? appearance,
    MapsConfig? mapsConfig,
    AiPublicStatus? aiStatus,
    String? storesError,
    String? activeStoreError,
    String? ordersError,
    List<OrderSummary>? orders,
    List<ShopperAddress>? addresses,
    Shopper? shopper,
    String? token,
    RewardsSummary? rewards,
    DeletionRequestStatus? deletionStatus,
    bool? onboardingDone,
    bool? guestMode,
  }) {
    if (stores != null) {
      _nearbyStores = stores;
      if (activeStore == null && _activeStore == null && stores.isNotEmpty) {
        _activeStore = stores.first;
      }
    }
    if (activeStore != null) _activeStore = activeStore;
    if (activeStoreDetail != null) _activeStoreDetail = activeStoreDetail;
    if (activeStoreItems != null) {
      _activeStoreItems = activeStoreItems;
      _activeStoreRawItems = activeStoreItems;
    }
    if (activeStorePromotions != null) {
      _activeStorePromotions = activeStorePromotions;
    }
    if (activeStoreCoupons != null) {
      _activeStoreCoupons = activeStoreCoupons;
    }
    if (activeStoreHasMore != null) _activeStoreHasMore = activeStoreHasMore;
    if (googleAuthConfig != null) _googleAuthConfig = googleAuthConfig;
    if (authMethods != null) {
      _authMethods = authMethods;
      if (appearance == null) {
        _serverAppearance = authMethods.userAppAppearance;
      }
    }
    if (publicBrand != null) {
      _publicBrand = publicBrand;
      if (appearance == null &&
          publicBrand.userAppAppearance != AppAppearanceConfig.classicDefault) {
        _serverAppearance = publicBrand.userAppAppearance;
      }
    }
    if (shopperAuthConfig != null) _shopperAuthConfig = shopperAuthConfig;
    if (appearance != null) {
      _serverAppearance = appearance;
    }
    _recomputeAppearance(notify: false);
    if (mapsConfig != null) _mapsConfig = mapsConfig;
    if (aiStatus != null) _aiStatus = aiStatus;
    if (storesError != null) _storesError = storesError;
    if (activeStoreError != null) _activeStoreError = activeStoreError;
    if (ordersError != null) _ordersError = ordersError;
    if (orders != null) _orders = orders;
    if (addresses != null) {
      _addresses = addresses;
      if (addresses.isNotEmpty) _activeAddressId = addresses.first.id;
    }
    if (shopper != null) _shopper = shopper;
    if (token != null) {
      _authToken = token;
      api.setAuthToken(token);
    }
    if (rewards != null) _rewards = rewards;
    if (deletionStatus != null) _deletionStatus = deletionStatus;
    if (onboardingDone != null) _hasCompletedOnboarding = onboardingDone;
    if (guestMode != null) _isGuestMode = guestMode;
    _initialized = true;
    notifyListeners();
  }

  @override
  void dispose() {
    api.setOnUnauthorized(null);
    themeModeNotifier.dispose();
    appearanceNotifier.dispose();
    cartBadgePulse.dispose();
    super.dispose();
  }
}

class AppStateScope extends InheritedNotifier<AppState> {
  const AppStateScope({
    super.key,
    required AppState state,
    required super.child,
  }) : super(notifier: state);

  static AppState of(BuildContext context) {
    final scope = context.dependOnInheritedWidgetOfExactType<AppStateScope>();
    assert(scope != null, 'AppStateScope not found in widget tree');
    return scope!.notifier!;
  }

  static AppState? maybeOf(BuildContext context) {
    return context.dependOnInheritedWidgetOfExactType<AppStateScope>()?.notifier;
  }
}
