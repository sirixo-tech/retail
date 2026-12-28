import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../core/api_client.dart';
import '../core/driver_error_humanizer.dart';
import '../core/driver_observability.dart';
import '../core/driver_push_service.dart';
import '../core/location_service.dart';
import '../core/models.dart';
import '../core/offline_queue.dart';
import '../widgets/driver_toast.dart';

/// Encrypted token storage abstraction so `X-Driver-Token` is NEVER mirrored
/// into plaintext `SharedPreferences`, while unit tests can inject an in-memory store.
abstract class SecureTokenStore {
  Future<String?> read(String key);
  Future<void> write(String key, String value);
  Future<void> delete(String key);
}

class FlutterSecureTokenStore implements SecureTokenStore {
  FlutterSecureTokenStore({FlutterSecureStorage? storage})
      : _storage = storage ??
            const FlutterSecureStorage(
              aOptions: AndroidOptions(encryptedSharedPreferences: true),
              iOptions: IOSOptions(
                accessibility: KeychainAccessibility.first_unlock_this_device,
              ),
            );

  final FlutterSecureStorage _storage;

  @override
  Future<String?> read(String key) async {
    try {
      return await _storage.read(key: key);
    } catch (_) {
      return null;
    }
  }

  @override
  Future<void> write(String key, String value) async {
    try {
      await _storage.write(key: key, value: value);
    } catch (_) {
      // Never fall back to plaintext SharedPreferences.
    }
  }

  @override
  Future<void> delete(String key) async {
    try {
      await _storage.delete(key: key);
    } catch (_) {}
  }
}

class InMemorySecureTokenStore implements SecureTokenStore {
  final Map<String, String> _values = <String, String>{};

  @override
  Future<String?> read(String key) async => _values[key];

  @override
  Future<void> write(String key, String value) async {
    _values[key] = value;
  }

  @override
  Future<void> delete(String key) async {
    _values.remove(key);
  }
}

typedef DriverAuthRouteState = ({bool initialized, bool authenticated});

/// Central Delivery Partner application state.
/// Manages strict 2-method auth, encrypted token persistence/refresh, 10s smart feed polling,
/// background-capable GPS streaming (with 10s throttle + test fallback), incoming offer alerting,
/// atomic/idempotent offline action queueing, fleet multi-stop trips, and paginated earnings ledger.
class DriverState extends ChangeNotifier {
  DriverState({
    required this.apiClient,
    DriverLocationService? locationService,
    OfflineQueueStore? offlineQueue,
    DriverPushService? pushService,
    SecureTokenStore? tokenStore,
    this.enableTimers = true,
    this.useSecureStorage = true,
    this.allowServerSwitchOverride,
    this.requireHttpsOverride,
    String defaultBaseUrl = DioDriverApiClient.defaultBaseUrl,
    String defaultStoreSlug = '',
  })  : _locationService = locationService ?? GeolocatorLocationService(),
        _offlineQueue = offlineQueue ?? OfflineQueueStore(),
        _pushService = pushService ?? DriverPushService.instance,
        _tokenStore = tokenStore ??
            (useSecureStorage
                ? FlutterSecureTokenStore()
                : InMemorySecureTokenStore()),
        _serverBaseUrl = defaultBaseUrl,
        _storeSlug = defaultStoreSlug {
    apiClient.onUnauthorized = _handleUnauthorized;
    _pushService.attachCallbacks(
      onRefreshRequested: refreshNow,
      onNotificationTap: handlePushNotificationTap,
      vibrationEnabledProvider: () => _vibrationEnabled,
      soundEnabledProvider: () => _soundEnabled,
      notifyNewOrderProvider: () => _driver?.notifyNewOrder ?? true,
      notifyChatProvider: () => _driver?.notifyChat ?? true,
    );
  }

  static const String _kTokenKey = 'selfx_driver_token_v1';
  static const String _kTokenIssuedKey = 'selfx_driver_token_issued_ms_v1';
  static const String _kBaseUrlKey = 'selfx_driver_base_url_v1';
  static const String _kStoreSlugKey = 'selfx_driver_store_slug_v1';
  static const String _kDarkModeKey = 'selfx_driver_dark_mode_v1';
  static const String _kSoundKey = 'selfx_driver_sound_v1';
  static const String _kVibrationKey = 'selfx_driver_vibration_v1';

  static const bool _allowServerSwitchEnv = bool.fromEnvironment(
    'ALLOW_SERVER_SWITCH',
    defaultValue: false,
  );

  static const Duration _streamPingThrottle = Duration(seconds: 10);
  static const Duration _stationaryKeepAliveInterval = Duration(seconds: 30);

  final DriverApiClient apiClient;
  final DriverLocationService _locationService;
  final OfflineQueueStore _offlineQueue;
  final DriverPushService _pushService;
  final SecureTokenStore _tokenStore;
  final bool enableTimers;
  final bool useSecureStorage;
  @visibleForTesting
  final bool? allowServerSwitchOverride;
  @visibleForTesting
  final bool? requireHttpsOverride;

  // Scoped root notifiers so MaterialApp never rebuilds on 10s polls / 15s GPS ticks.
  final ValueNotifier<ThemeMode> _themeModeNotifier =
      ValueNotifier<ThemeMode>(ThemeMode.light);
  final ValueNotifier<DriverAuthRouteState> _authRouteNotifier =
      ValueNotifier<DriverAuthRouteState>(
    (initialized: false, authenticated: false),
  );

  // Config & session
  bool _initialized = false;
  bool _isBusy = false;
  bool _isLoggingOut = false;
  bool _isRefreshingFeed = false;
  bool _isTogglingDuty = false;
  bool _isSavingSettings = false;
  bool _isFlushingQueue = false;
  bool _sendingLocation = false;
  bool _initiatingCall = false;
  String? _callingOrderId;
  Future<void>? _refreshInFlight;
  String? _token;
  DateTime? _tokenIssuedAt;
  String _serverBaseUrl;
  String _storeSlug;
  bool _darkMode = false;
  bool _soundEnabled = true;
  bool _vibrationEnabled = true;

  // Auth policy & Maps config
  DriverPortalAuthConfig _portalAuthConfig = const DriverPortalAuthConfig();
  bool _loadingAuthConfig = false;
  MapsConfig _mapsConfig = const MapsConfig();

  // Feed & domain data
  DriverProfile? _driver;
  List<DeliveryOrder> _incomingOffers = const [];
  List<DeliveryOrder> _activeOrders = const [];
  List<DeliveryOrder> _completedOrders = const [];
  List<DeliveryOrder> _failedOrders = const [];
  DriverStatistics _statistics = const DriverStatistics();

  // Focused order & directions
  String? _selectedOrderId;
  final Map<String, DirectionsResult> _directionsByOrder = {};
  final Map<String, List<DeliveryMessage>> _messagesByOrder = {};

  // Offer alert overlay tracking & push-tap navigation target
  final Set<String> _dismissedOfferIds = <String>{};
  DeliveryOrder? _activeOfferAlert;
  String? _pendingNavigationOrderId;
  String? _pendingNavigationTripId;
  bool _pendingRevealOfferOverlay = false;

  // Fleet trips & ledger
  List<FleetTrip> _fleetTrips = const [];
  bool _loadingFleetTrips = false;
  LedgerPage _ledgerPage = const LedgerPage();
  bool _ledgerLoaded = false;
  String _ledgerFilter = 'all';
  bool _loadingLedger = false;
  bool _loadingMoreLedger = false;
  final Set<String> _pendingSyncOrderIds = <String>{};

  // GPS & Offline Queue diagnostics
  DriverLocationFix? _lastLocationFix;
  DateTime? _lastHeartbeatAt;
  DateTime? _lastLocationSendAt;
  int _heartbeatCount = 0;
  String _gpsSource = 'phone_primary';
  bool _hardwareDeviceActive = false;
  DateTime? _hardwareLastPingAt;
  bool _lastSyncOnline = true;
  DateTime? _lastFeedSyncedAt;
  String? _lastError;

  // Background timers & GPS stream
  Timer? _feedTimer;
  Timer? _gpsTimer;
  Timer? _gpsKeepAliveTimer;
  Timer? _tokenRefreshTimer;
  StreamSubscription<DriverLocationFix>? _locationSub;
  bool _disposed = false;

  // Root scoped listenables (F-39)
  ValueListenable<ThemeMode> get themeModeListenable => _themeModeNotifier;
  ValueListenable<DriverAuthRouteState> get authRouteListenable =>
      _authRouteNotifier;

  // Feature flags (F-07)
  bool get canSwitchServer =>
      allowServerSwitchOverride ?? (kDebugMode || _allowServerSwitchEnv);
  bool get requireHttpsServerUrl => requireHttpsOverride ?? !kDebugMode;

  /// Validates a candidate server URL and enforces `https://` in release builds.
  static String? validateServerUrl(
    String raw, {
    required bool requireHttps,
  }) {
    final trimmed = raw.trim();
    if (trimmed.isEmpty) {
      return 'Enter a valid server URL.';
    }
    final uri = Uri.tryParse(trimmed);
    if (uri == null || !uri.hasScheme || uri.host.trim().isEmpty) {
      return 'Server URL must include scheme and host (e.g. https://retail.sirixo.com).';
    }
    final scheme = uri.scheme.toLowerCase();
    if (scheme != 'https' && scheme != 'http') {
      return 'Only http:// and https:// server URLs are supported.';
    }
    if (requireHttps && scheme != 'https') {
      return 'HTTPS server URL is required in release builds.';
    }
    return null;
  }

  // Getters
  bool get initialized => _initialized;
  bool get isAuthenticated => _token != null && _token!.isNotEmpty;
  bool get isBusy => _isBusy;
  bool get isRefreshingFeed => _isRefreshingFeed;
  bool get isTogglingDuty => _isTogglingDuty;
  bool get isSavingSettings => _isSavingSettings;
  bool get isFlushingQueue => _isFlushingQueue;
  bool get isInitiatingCall => _initiatingCall;
  bool isCallingOrder(String orderId) =>
      _initiatingCall && _callingOrderId == orderId;
  bool get isLocationStreamActive => _locationSub != null;
  bool get ledgerLoaded => _ledgerLoaded;
  bool hasPendingOfflineSync(String orderId) =>
      _pendingSyncOrderIds.contains(orderId) ||
      _offlineQueue.items.any(
        (a) =>
            a.kind == 'order_status' &&
            a.payload['order_id']?.toString() == orderId,
      );
  String get serverBaseUrl => _serverBaseUrl;
  String get storeSlug => _storeSlug;
  bool get darkMode => _darkMode;
  bool get soundEnabled => _soundEnabled;
  bool get vibrationEnabled => _vibrationEnabled;

  DriverPortalAuthConfig get portalAuthConfig => _portalAuthConfig;
  bool get loadingAuthConfig => _loadingAuthConfig;
  MapsConfig get mapsConfig => _mapsConfig;

  DriverProfile? get driver => _driver;
  bool get isOnline => _driver?.isOnline ?? false;
  List<DeliveryOrder> get incomingOffers => _incomingOffers;
  List<DeliveryOrder> get activeOrders => _activeOrders;
  List<DeliveryOrder> get completedOrders => _completedOrders;
  List<DeliveryOrder> get failedOrders => _failedOrders;
  DriverStatistics get statistics => _statistics;

  DeliveryOrder? get activeOfferAlert => _activeOfferAlert;
  String? get pendingNavigationOrderId => _pendingNavigationOrderId;
  String? get pendingNavigationTripId => _pendingNavigationTripId;
  bool get pendingRevealOfferOverlay => _pendingRevealOfferOverlay;

  String? consumePendingNavigationOrderId() {
    final target = _pendingNavigationOrderId;
    _pendingNavigationOrderId = null;
    return target;
  }

  String? consumePendingNavigationTripId() {
    final target = _pendingNavigationTripId;
    _pendingNavigationTripId = null;
    return target;
  }

  bool consumePendingRevealOfferOverlay() {
    final flag = _pendingRevealOfferOverlay;
    _pendingRevealOfferOverlay = false;
    return flag;
  }

  List<FleetTrip> get fleetTrips => _fleetTrips;
  List<FleetTrip> get activeFleetTrips =>
      _fleetTrips.where((t) => t.isActive).toList();
  bool get loadingFleetTrips => _loadingFleetTrips;

  LedgerPage get ledgerPage => _ledgerPage;
  String get ledgerFilter => _ledgerFilter;
  bool get loadingLedger => _loadingLedger;
  bool get loadingMoreLedger => _loadingMoreLedger;
  bool get hasMoreLedger => _ledgerPage.page < _ledgerPage.lastPage;

  DriverLocationFix? get lastLocationFix => _lastLocationFix;
  DateTime? get lastHeartbeatAt => _lastHeartbeatAt;
  int get heartbeatCount => _heartbeatCount;
  String get gpsSource => _gpsSource;
  bool get hardwareDeviceActive => _hardwareDeviceActive;
  DateTime? get hardwareLastPingAt => _hardwareLastPingAt;
  bool get isHardwareGpsPrimary =>
      _hardwareDeviceActive && isHardwareGpsSource(_gpsSource);
  String get gpsSourceLabel {
    if (isHardwareGpsPrimary) return 'Vehicle GPS Active (Hardware)';
    if (_gpsSource == 'phone_fallback') return 'Phone GPS Fallback';
    return 'Phone GPS Active';
  }
  bool get lastSyncOnline => _lastSyncOnline;
  DateTime? get lastFeedSyncedAt => _lastFeedSyncedAt;
  String? get lastError => _lastError;
  List<QueuedAction> get queuedActions => _offlineQueue.items;
  int get queuedActionsCount => _offlineQueue.length;

  int get totalOrdersBadgeCount => _incomingOffers.length + _activeOrders.length;

  DeliveryOrder? get selectedActiveOrder {
    if (_activeOrders.isEmpty) return null;
    if (_selectedOrderId != null) {
      for (final o in _activeOrders) {
        if (o.id == _selectedOrderId) return o;
      }
    }
    return _activeOrders.first;
  }

  DirectionsResult? directionsFor(String orderId) => _directionsByOrder[orderId];

  List<DeliveryMessage> messagesFor(String orderId) =>
      _messagesByOrder[orderId] ?? const [];

  DeliveryOrder? findOrderById(String orderId) {
    for (final list in [
      _activeOrders,
      _incomingOffers,
      _completedOrders,
      _failedOrders,
    ]) {
      for (final o in list) {
        if (o.id == orderId) return o;
      }
    }
    return null;
  }

  FleetTrip? findTripById(String tripId) {
    for (final t in _fleetTrips) {
      if (t.id == tripId) return t;
    }
    return null;
  }

  void _syncRootNotifiers() {
    if (_disposed) return;
    final nextTheme = _darkMode ? ThemeMode.dark : ThemeMode.light;
    if (_themeModeNotifier.value != nextTheme) {
      _themeModeNotifier.value = nextTheme;
    }
    final nextRoute = (
      initialized: _initialized,
      authenticated: isAuthenticated,
    );
    if (_authRouteNotifier.value != nextRoute) {
      _authRouteNotifier.value = nextRoute;
    }
  }

  void _safeNotify() {
    if (!_disposed) {
      _syncRootNotifiers();
      notifyListeners();
    }
  }

  /// Reads token strictly from [SecureTokenStore] and performs a one-time
  /// migration from any legacy plaintext `SharedPreferences` key, then deletes
  /// the plaintext key permanently (F-06).
  Future<String?> _readStoredToken(SharedPreferences prefs) async {
    String? token = await _tokenStore.read(_kTokenKey);
    final legacyPlaintext = prefs.getString(_kTokenKey);
    if (legacyPlaintext != null) {
      if ((token == null || token.isEmpty) && legacyPlaintext.isNotEmpty) {
        token = legacyPlaintext;
        await _tokenStore.write(_kTokenKey, legacyPlaintext);
      }
      await prefs.remove(_kTokenKey);
    }
    return (token != null && token.isNotEmpty) ? token : null;
  }

  /// Writes token strictly to [SecureTokenStore] — NEVER to plaintext `SharedPreferences` (F-06).
  Future<void> _writeStoredToken(String? token) async {
    final prefs = await SharedPreferences.getInstance();
    // Always guarantee plaintext token key is absent from SharedPreferences.
    await prefs.remove(_kTokenKey);

    if (token == null || token.isEmpty) {
      await prefs.remove(_kTokenIssuedKey);
      await _tokenStore.delete(_kTokenKey);
      return;
    }
    final nowMs = DateTime.now().millisecondsSinceEpoch;
    _tokenIssuedAt = DateTime.fromMillisecondsSinceEpoch(nowMs);
    await prefs.setInt(_kTokenIssuedKey, nowMs);
    await _tokenStore.write(_kTokenKey, token);
  }

  /// Hydrates local session, preferences, offline queue, auth config, maps config, and live feed.
  Future<void> initialize() async {
    final prefs = await SharedPreferences.getInstance();
    final savedUrl = prefs.getString(_kBaseUrlKey);
    if (savedUrl != null &&
        validateServerUrl(savedUrl, requireHttps: requireHttpsServerUrl) ==
            null) {
      _serverBaseUrl = savedUrl;
    }
    _storeSlug = prefs.getString(_kStoreSlugKey) ?? _storeSlug;
    _darkMode = prefs.getBool(_kDarkModeKey) ?? false;
    _soundEnabled = prefs.getBool(_kSoundKey) ?? true;
    _vibrationEnabled = prefs.getBool(_kVibrationKey) ?? true;
    final issuedMs = prefs.getInt(_kTokenIssuedKey);
    if (issuedMs != null) {
      _tokenIssuedAt = DateTime.fromMillisecondsSinceEpoch(issuedMs);
    }

    _token = await _readStoredToken(prefs);
    apiClient.configure(baseUrl: _serverBaseUrl, token: _token);

    await _offlineQueue.load();
    _syncPendingOrderIdsFromQueue();
    await _pushService.initialize();
    await Future.wait([
      loadPortalAuthConfig(),
      loadMapsConfig(),
    ]);

    if (isAuthenticated && !_isLoggingOut) {
      await _maybeRefreshToken();
    }
    if (isAuthenticated && !_isLoggingOut) {
      final sessionOk = await verifySession();
      if (sessionOk && isAuthenticated && !_isLoggingOut) {
        await refreshFeed(silent: true);
      }
    }
    if (isAuthenticated && !_isLoggingOut) {
      await loadFleetTrips(silent: true);
    }
    if (isAuthenticated && !_isLoggingOut) {
      await loadLedger(silent: true);
    }
    if (isAuthenticated && !_isLoggingOut) {
      _startBackgroundLoops();
      unawaited(_pushService.registerForAuthenticatedDriver(apiClient));
      unawaited(_pushService.flushPendingTapIfReady());
      if (_offlineQueue.length > 0) {
        unawaited(flushOfflineQueue(silent: true));
      }
    }

    _initialized = true;
    _safeNotify();
  }

  /// Verifies the active driver session via `GET /driver-pwa/me`.
  /// Logs out cleanly on 401 while keeping offline sessions alive on network errors.
  Future<bool> verifySession() async {
    if (!isAuthenticated || _isLoggingOut) return false;
    try {
      final me = await apiClient.getMe();
      if (!isAuthenticated || _isLoggingOut) return false;
      _driver = me;
      _syncGpsSourceFromDriver(me);
      _lastSyncOnline = true;
      _safeNotify();
      return true;
    } on DriverApiException catch (e) {
      if (e.statusCode == 401) {
        await logout(showToast: false, revokeRemote: false);
        return false;
      }
      if (e.isNetworkError) {
        _lastSyncOnline = false;
        _safeNotify();
        return true;
      }
      return isAuthenticated && !_isLoggingOut;
    } catch (_) {
      return isAuthenticated && !_isLoggingOut;
    }
  }

  /// Called when the app returns to foreground (`AppLifecycleState.resumed`).
  Future<void> onAppResumed() async {
    if (!isAuthenticated || _isLoggingOut) return;
    final ok = await verifySession();
    if (!ok || !isAuthenticated || _isLoggingOut) return;
    await refreshFeed(silent: true);
    if (isAuthenticated && !_isLoggingOut) {
      _syncLocationTracking();
    }
  }

  void _syncPendingOrderIdsFromQueue() {
    _pendingSyncOrderIds
      ..clear()
      ..addAll(
        _offlineQueue.items
            .where((a) => a.kind == 'order_status')
            .map((a) => a.payload['order_id']?.toString() ?? '')
            .where((id) => id.isNotEmpty),
      );
  }

  /// Updates server host/slug (F-07): gated to debug/flag, enforces HTTPS in release,
  /// and forces full logout + token wipe before switching hosts so active tokens never leak.
  Future<bool> updateServerConfig({
    required String baseUrl,
    String? storeSlug,
  }) async {
    if (!canSwitchServer) {
      DriverToast.error(
        'Server switching is disabled in production builds.',
        title: 'Blocked',
      );
      return false;
    }

    final candidateUrl =
        baseUrl.trim().isEmpty ? _serverBaseUrl : baseUrl.trim();
    final validationError = validateServerUrl(
      candidateUrl,
      requireHttps: requireHttpsServerUrl,
    );
    if (validationError != null) {
      DriverToast.error(validationError, title: 'Invalid Server URL');
      return false;
    }

    String normalizeForCompare(String raw) {
      var s = raw.trim();
      while (s.endsWith('/')) {
        s = s.substring(0, s.length - 1);
      }
      if (s.endsWith('/api/v1')) {
        s = s.substring(0, s.length - 7);
      }
      return s.toLowerCase();
    }

    final hostChanged =
        normalizeForCompare(candidateUrl) != normalizeForCompare(_serverBaseUrl);
    if (hostChanged && isAuthenticated) {
      // Force full logout + token/cache wipe BEFORE pointing the client at a new host.
      await logout(showToast: false);
    }

    final cleanedSlug = (storeSlug ?? _storeSlug).trim();
    _serverBaseUrl = candidateUrl;
    _storeSlug = cleanedSlug;
    apiClient.configure(baseUrl: _serverBaseUrl, token: _token ?? '');

    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_kBaseUrlKey, _serverBaseUrl);
    await prefs.setString(_kStoreSlugKey, _storeSlug);

    await Future.wait([
      loadPortalAuthConfig(),
      loadMapsConfig(),
    ]);
    DriverToast.info(
      hostChanged
          ? 'Connected server updated. Please sign in again.'
          : 'Connected server updated',
    );
    _safeNotify();
    return true;
  }

  Future<void> loadPortalAuthConfig({String? storeSlug}) async {
    final slug = storeSlug ?? _storeSlug;
    _loadingAuthConfig = true;
    _safeNotify();
    try {
      _portalAuthConfig = await apiClient.getPortalAuthConfig(
        storeSlug: slug.isEmpty ? null : slug,
      );
    } catch (_) {
      // Keep previous or default strict 2-method config.
    } finally {
      _loadingAuthConfig = false;
      _safeNotify();
    }
  }

  Future<void> loadMapsConfig() async {
    try {
      _mapsConfig = await apiClient.getPublicMapsConfig();
      _safeNotify();
    } catch (_) {
      // Maps gracefully falls back to warm Taza route canvas.
    }
  }

  Future<OtpRequestResult?> requestOtp({required String mobile}) async {
    _isBusy = true;
    _lastError = null;
    _safeNotify();
    try {
      final result = await apiClient.requestMobileOtp(
        mobile: mobile,
        storeSlug: _storeSlug.isEmpty ? null : _storeSlug,
      );
      if (result.sent && result.channel != 'none') {
        DriverToast.success(
          '6-digit OTP sent to ${result.maskedIdentifier.isEmpty ? mobile : result.maskedIdentifier}',
          title: 'OTP Sent',
        );
      } else {
        DriverToast.info(
          'Use the verification code provided by your store dispatcher.',
          title: 'OTP Ready',
        );
      }
      return result;
    } on DriverApiException catch (e) {
      final msg = DriverErrorHumanizer.humanize(e);
      _lastError = msg;
      DriverToast.error(msg, title: 'OTP Request Failed');
      return null;
    } finally {
      _isBusy = false;
      _safeNotify();
    }
  }

  Future<bool> verifyOtp({
    required String mobile,
    required String otp,
  }) async {
    _isBusy = true;
    _lastError = null;
    _safeNotify();
    try {
      final auth = await apiClient.verifyMobileOtp(
        mobile: mobile,
        otp: otp,
        storeSlug: _storeSlug.isEmpty ? null : _storeSlug,
      );
      await _completeSignIn(auth);
      return true;
    } on DriverApiException catch (e) {
      final msg = DriverErrorHumanizer.humanize(e);
      _lastError = msg;
      DriverToast.error(msg, title: 'Verification Failed');
      return false;
    } finally {
      _isBusy = false;
      _safeNotify();
    }
  }

  Future<bool> loginEmailPassword({
    required String email,
    required String password,
  }) async {
    _isBusy = true;
    _lastError = null;
    _safeNotify();
    try {
      final auth = await apiClient.loginEmailPassword(
        email: email,
        password: password,
        storeSlug: _storeSlug.isEmpty ? null : _storeSlug,
      );
      await _completeSignIn(auth);
      return true;
    } on DriverApiException catch (e) {
      final msg = DriverErrorHumanizer.humanize(e);
      _lastError = msg;
      DriverToast.error(msg, title: 'Sign In Failed');
      return false;
    } finally {
      _isBusy = false;
      _safeNotify();
    }
  }

  Future<void> _completeSignIn(DriverAuthResult auth) async {
    _token = auth.token;
    apiClient.configure(token: _token);
    await _writeStoredToken(_token);
    _dismissedOfferIds.clear();
    _activeOfferAlert = null;
    await refreshFeed(silent: true);
    await Future.wait([
      loadFleetTrips(silent: true),
      loadLedger(silent: true),
      loadMapsConfig(),
    ]);
    _startBackgroundLoops();
    unawaited(
      _pushService.registerForAuthenticatedDriver(apiClient, force: true),
    );
    unawaited(_pushService.flushPendingTapIfReady());
    DriverObservability.recordBreadcrumb('auth', 'Driver signed in');
    DriverToast.success(
      'Welcome back, ${_driver?.name ?? auth.name ?? 'Partner'}',
      title: 'Signed In',
    );
    _safeNotify();
  }

  /// Signs out cleanly with re-entrancy guard (F-18) and wipes offline queue,
  /// secure token, and all driver-scoped caches (F-36).
  Future<void> logout({
    bool showToast = true,
    bool revokeRemote = true,
  }) async {
    if (_isLoggingOut) return;
    _isLoggingOut = true;
    try {
      _stopBackgroundLoops();
      final hadToken = _token != null && _token!.isNotEmpty;

      if (revokeRemote && hadToken) {
        await _pushService.unregister(apiClient);
        try {
          await apiClient.logout();
        } catch (_) {}
      } else {
        // Still attempt push-token unregister when token exists; /push-tokens is
        // exempt from 401 recursion and unregister swallows errors cleanly.
        await _pushService.unregister(apiClient);
      }

      _token = null;
      _tokenIssuedAt = null;
      apiClient.configure(token: '');
      await _writeStoredToken(null);
      await _offlineQueue.clear();

      _driver = null;
      _incomingOffers = const [];
      _activeOrders = const [];
      _completedOrders = const [];
      _failedOrders = const [];
      _statistics = const DriverStatistics();
      _fleetTrips = const [];
      _ledgerPage = const LedgerPage();
      _ledgerLoaded = false;
      _ledgerFilter = 'all';
      _loadingLedger = false;
      _loadingMoreLedger = false;
      _pendingSyncOrderIds.clear();
      _initiatingCall = false;
      _callingOrderId = null;
      _selectedOrderId = null;
      _activeOfferAlert = null;
      _pendingNavigationOrderId = null;
      _pendingNavigationTripId = null;
      _pendingRevealOfferOverlay = false;
      _dismissedOfferIds.clear();
      _directionsByOrder.clear();
      _messagesByOrder.clear();
      _lastLocationFix = null;
      _lastHeartbeatAt = null;
      _lastLocationSendAt = null;
      _heartbeatCount = 0;
      _gpsSource = 'phone_primary';
      _hardwareDeviceActive = false;
      _hardwareLastPingAt = null;
      _lastFeedSyncedAt = null;
      _lastError = null;
      _isFlushingQueue = false;
      _isRefreshingFeed = false;

      DriverObservability.recordBreadcrumb('auth', 'Driver signed out');
      if (showToast) {
        DriverToast.info('Signed out safely');
      }
      _safeNotify();
    } finally {
      _isLoggingOut = false;
    }
  }

  void _handleUnauthorized() {
    if (_isLoggingOut || !isAuthenticated) return;
    DriverToast.warning(
      'Your driver session expired. Please sign in again.',
      title: 'Session Expired',
    );
    unawaited(logout(showToast: false, revokeRemote: false));
  }

  Future<void> _maybeRefreshToken() async {
    if (!isAuthenticated || _isLoggingOut) return;
    if (_refreshInFlight != null) {
      return _refreshInFlight;
    }
    final issued = _tokenIssuedAt;
    if (issued != null &&
        DateTime.now().difference(issued) < const Duration(hours: 6)) {
      return;
    }
    final completer = Completer<void>();
    _refreshInFlight = completer.future;
    try {
      final refreshed = await apiClient.refreshToken();
      if (refreshed != null && refreshed.isNotEmpty && !_isLoggingOut) {
        _token = refreshed;
        apiClient.configure(token: refreshed);
        await _writeStoredToken(refreshed);
      }
    } catch (_) {
      // Non-fatal if endpoint isn't needed yet; current token continues until 401.
    } finally {
      _refreshInFlight = null;
      if (!completer.isCompleted) completer.complete();
    }
  }

  void _startBackgroundLoops() {
    if (!enableTimers) return;
    _stopBackgroundLoops();

    _feedTimer = Timer.periodic(const Duration(seconds: 10), (_) {
      if (!isAuthenticated || _isLoggingOut) return;
      final shouldPoll =
          isOnline || _activeOrders.isNotEmpty || activeFleetTrips.isNotEmpty;
      if (shouldPoll) {
        unawaited(refreshFeed(silent: true));
      }
    });

    _tokenRefreshTimer = Timer.periodic(const Duration(hours: 1), (_) {
      if (isAuthenticated && !_isLoggingOut) {
        unawaited(_maybeRefreshToken());
      }
    });

    _syncLocationTracking();
  }

  /// Starts or stops continuous background GPS tracking based on duty/active deliveries (F-24).
  /// Uses platform position stream (`AndroidSettings` FGS / `AppleSettings` background updates)
  /// with a 10-second send throttle, and gracefully falls back to periodic polling when streams
  /// are unsupported (Web / unit tests).
  void _syncLocationTracking() {
    if (!enableTimers || !isAuthenticated || _isLoggingOut) {
      _stopLocationTracking();
      return;
    }
    final shouldTrack =
        isOnline || _activeOrders.isNotEmpty || activeFleetTrips.isNotEmpty;
    if (!shouldTrack) {
      _stopLocationTracking();
      return;
    }
    if (_locationSub != null || _gpsTimer != null) return;

    if (!_tryAttachLocationStream()) {
      _startFallbackGpsTimer();
    }
  }

  bool _tryAttachLocationStream() {
    final stream = _locationService.watchPositionStream();
    if (stream == null) return false;
    _gpsTimer?.cancel();
    _gpsTimer = null;
    _locationSub = stream.listen(
      _onLocationStreamFix,
      onError: (Object _) {
        // If OS stream fails (e.g. permission denied or platform unsupported), fall back safely.
        _locationSub?.cancel();
        _locationSub = null;
        _gpsKeepAliveTimer?.cancel();
        _gpsKeepAliveTimer = null;
        _startFallbackGpsTimer();
      },
      onDone: () {
        _locationSub = null;
        _gpsKeepAliveTimer?.cancel();
        _gpsKeepAliveTimer = null;
        if (enableTimers && isAuthenticated && !_isLoggingOut) {
          final shouldTrack = isOnline ||
              _activeOrders.isNotEmpty ||
              activeFleetTrips.isNotEmpty;
          if (shouldTrack) {
            _startFallbackGpsTimer();
          }
        }
      },
      cancelOnError: false,
    );
    _startStationaryKeepAliveTimer();
    return true;
  }

  void _startStationaryKeepAliveTimer() {
    if (!enableTimers || _gpsKeepAliveTimer != null) return;
    _gpsKeepAliveTimer = Timer.periodic(_stationaryKeepAliveInterval, (_) {
      if (!isAuthenticated || _isLoggingOut || _locationSub == null) return;
      final shouldTrack =
          isOnline || _activeOrders.isNotEmpty || activeFleetTrips.isNotEmpty;
      if (!shouldTrack) return;
      final lastSent = _lastLocationSendAt;
      final isStale = lastSent == null ||
          DateTime.now().difference(lastSent) >= _stationaryKeepAliveInterval;
      if (isStale) {
        unawaited(_sendStationaryKeepAlive());
      }
    });
  }

  Future<void> _sendStationaryKeepAlive() async {
    if (_sendingLocation || !isAuthenticated || _isLoggingOut) return;
    final fresh = await _locationService.getCurrentFix();
    final fix = fresh ?? _lastLocationFix;
    if (fix == null) return;
    await _transmitLocationFix(
      DriverLocationFix(
        lat: fix.lat,
        lng: fix.lng,
        heading: fix.heading,
        speedKmh: fresh?.speedKmh ?? 0,
        accuracyM: fix.accuracyM,
        batteryPct: fix.batteryPct,
        recordedAt: DateTime.now(),
      ),
      silent: true,
    );
  }

  void _startFallbackGpsTimer() {
    if (!enableTimers || _gpsTimer != null || !isAuthenticated || _isLoggingOut) {
      return;
    }
    _gpsTimer = Timer.periodic(const Duration(seconds: 15), (_) {
      if (!isAuthenticated || _isLoggingOut) return;
      final shouldTrack =
          isOnline || _activeOrders.isNotEmpty || activeFleetTrips.isNotEmpty;
      if (shouldTrack) {
        unawaited(_fallbackHeartbeatAndMaybeUpgrade());
      }
    });
  }

  Future<void> _fallbackHeartbeatAndMaybeUpgrade() async {
    final fix = await _locationService.getCurrentFix();
    if (fix == null || !isAuthenticated || _isLoggingOut) return;
    await _transmitLocationFix(fix, silent: true);
    // Permission is now granted — upgrade back from fallback polling to real FGS/background stream!
    if (_locationSub == null &&
        _gpsTimer != null &&
        enableTimers &&
        isAuthenticated &&
        !_isLoggingOut) {
      _tryAttachLocationStream();
    }
  }

  void _onLocationStreamFix(DriverLocationFix fix) {
    if (!isAuthenticated || _isLoggingOut) return;
    _lastLocationFix = fix;
    final now = DateTime.now();
    if (_sendingLocation) return;
    if (_lastLocationSendAt != null &&
        now.difference(_lastLocationSendAt!) < _streamPingThrottle) {
      _safeNotify();
      return;
    }
    unawaited(_transmitLocationFix(fix, silent: true));
  }

  void _stopLocationTracking() {
    _locationSub?.cancel();
    _locationSub = null;
    _gpsTimer?.cancel();
    _gpsTimer = null;
    _gpsKeepAliveTimer?.cancel();
    _gpsKeepAliveTimer = null;
  }

  void _stopBackgroundLoops() {
    _feedTimer?.cancel();
    _feedTimer = null;
    _tokenRefreshTimer?.cancel();
    _tokenRefreshTimer = null;
    _stopLocationTracking();
  }

  /// Immediate silent feed refresh triggered by FCM foreground/tap push events
  /// so incoming delivery offers pop up instantaneously without waiting for the 10s poll timer.
  Future<void> refreshNow() async {
    if (!isAuthenticated || _isLoggingOut) return;
    await Future.wait([
      refreshFeed(silent: true),
      loadFleetTrips(silent: true),
    ]);
  }

  /// Handles tapping an FCM delivery notification (background or terminated launch):
  /// refreshes live orders/fleet trips and opens the matching Incoming Offer overlay,
  /// Active Delivery screen, or Fleet Trip runner.
  Future<void> handlePushNotificationTap(Map<String, dynamic> data) async {
    if (!isAuthenticated || _isLoggingOut) return;
    await refreshNow();

    final tripId = (data['trip_id'] ?? data['tripId'] ?? '').toString().trim();
    if (tripId.isNotEmpty || DriverPushService.isFleetTripPayload(data)) {
      if (tripId.isNotEmpty && findTripById(tripId) != null) {
        _pendingNavigationTripId = tripId;
        _safeNotify();
        return;
      }
      if (activeFleetTrips.isNotEmpty) {
        _pendingNavigationTripId = activeFleetTrips.first.id;
        _safeNotify();
        return;
      }
    }

    final orderId = (data['order_id'] ?? data['orderId'] ?? data['id'] ?? '')
        .toString()
        .trim();
    final isOfferPush = DriverPushService.isOfferOrAssignmentPayload(data);

    if (orderId.isNotEmpty) {
      for (final offer in _incomingOffers) {
        if (offer.id == orderId) {
          _pendingRevealOfferOverlay = true;
          previewOfferOverlay(offer);
          return;
        }
      }
      for (final active in _activeOrders) {
        if (active.id == orderId) {
          selectActiveOrder(active.id);
          _pendingNavigationOrderId = active.id;
          _safeNotify();
          return;
        }
      }
      final anyMatch = findOrderById(orderId);
      if (anyMatch != null) {
        _pendingNavigationOrderId = anyMatch.id;
        _safeNotify();
        return;
      }
    }

    if (isOfferPush && _incomingOffers.isNotEmpty) {
      _pendingRevealOfferOverlay = true;
      previewOfferOverlay(_incomingOffers.first);
      return;
    }

    if (_incomingOffers.isNotEmpty) {
      _pendingRevealOfferOverlay = true;
      previewOfferOverlay(_incomingOffers.first);
      return;
    }

    if (_activeOrders.isNotEmpty) {
      final target = selectedActiveOrder ?? _activeOrders.first;
      selectActiveOrder(target.id);
      _pendingNavigationOrderId = target.id;
      _safeNotify();
    }
  }

  Future<void> refreshFeed({bool silent = false}) async {
    if (!isAuthenticated || _isRefreshingFeed || _isLoggingOut) return;
    _isRefreshingFeed = true;
    if (!silent) _safeNotify();
    try {
      final feed = await apiClient.getFeed();
      if (_isLoggingOut) return;
      _driver = feed.driver;
      _syncGpsSourceFromDriver(feed.driver);
      _incomingOffers = feed.incomingOffers;
      _activeOrders = _mergeOptimisticOfflineActiveOrders(feed.activeOrders);
      _completedOrders = feed.completedOrders;
      _failedOrders = feed.failedOrders;
      _statistics = feed.statistics;
      _lastSyncOnline = true;
      _lastFeedSyncedAt = DateTime.now();
      _lastError = null;

      // Ensure selectedActiveOrder stays valid
      if (_activeOrders.isNotEmpty) {
        final exists = _activeOrders.any((o) => o.id == _selectedOrderId);
        if (!exists) {
          _selectedOrderId = _activeOrders.first.id;
        }
        final focus = selectedActiveOrder;
        if (focus != null && !_directionsByOrder.containsKey(focus.id)) {
          unawaited(loadRouteDirections(focus));
        }
      } else {
        _selectedOrderId = null;
      }

      // Sync GPS stream based on live online/active state
      _syncLocationTracking();

      // Trigger incoming 30s offer alert overlay if a fresh unseen offer arrived while online
      _evaluateIncomingOfferAlert();

      // Auto-flush offline queue once connectivity is confirmed
      if (_offlineQueue.length > 0 && !_isFlushingQueue) {
        unawaited(flushOfflineQueue(silent: true));
      }
    } on DriverApiException catch (e) {
      if (e.statusCode == 401) {
        await logout(showToast: false, revokeRemote: false);
        return;
      }
      if (e.isNetworkError) {
        _lastSyncOnline = false;
      }
      final friendly = DriverErrorHumanizer.humanize(e);
      _lastError = friendly;
      if (!silent) {
        DriverToast.error(friendly, title: 'Sync Error');
      }
    } finally {
      _isRefreshingFeed = false;
      _safeNotify();
    }
  }

  List<DeliveryOrder> _mergeOptimisticOfflineActiveOrders(
    List<DeliveryOrder> serverActive,
  ) {
    final pendingByOrderId = <String, String>{};
    for (final action in _offlineQueue.items) {
      if (action.kind == 'order_status') {
        final oid = action.payload['order_id']?.toString() ?? '';
        final st = action.payload['status']?.toString() ?? '';
        if (oid.isNotEmpty && st.isNotEmpty) {
          pendingByOrderId[oid] = st;
        }
      }
    }
    if (pendingByOrderId.isEmpty) return serverActive;
    final merged = <DeliveryOrder>[];
    for (final order in serverActive) {
      final pending = pendingByOrderId[order.id];
      if (pending == null) {
        merged.add(order);
        continue;
      }
      if (pending == 'declined' || pending == 'failed') {
        continue;
      }
      merged.add(_applyOptimisticStageToOrder(order, pending));
    }
    return merged;
  }

  DeliveryOrder _applyOptimisticStageToOrder(
    DeliveryOrder order,
    String status, {
    String? note,
  }) {
    switch (status) {
      case 'out_for_delivery':
        return order.copyWith(
          status: 'out_for_delivery',
          deliveryStatus: 'out_for_delivery',
        );
      case 'arrived':
        return order.copyWith(
          status: 'arrived',
          deliveryStatus: 'arrived',
        );
      case 'failed':
        return order.copyWith(
          status: 'delivery_failed',
          deliveryStatus: 'failed',
          failureNote: note ?? order.failureNote,
        );
      default:
        return order;
    }
  }

  void _evaluateIncomingOfferAlert() {
    if (!isOnline || _incomingOffers.isEmpty) {
      if (_activeOfferAlert != null &&
          !_incomingOffers.any((o) => o.id == _activeOfferAlert!.id)) {
        _activeOfferAlert = null;
      }
      return;
    }
    // Respect the driver's New Order Offer Alerts preference (F-51).
    if (!(_driver?.notifyNewOrder ?? true)) {
      return;
    }
    if (_activeOfferAlert != null) {
      final stillExists =
          _incomingOffers.any((o) => o.id == _activeOfferAlert!.id);
      if (stillExists) return;
      _activeOfferAlert = null;
    }

    for (final offer in _incomingOffers) {
      if (!_dismissedOfferIds.contains(offer.id)) {
        _activeOfferAlert = offer;
        if (_vibrationEnabled) {
          HapticFeedback.heavyImpact();
        }
        if (_soundEnabled) {
          SystemSound.play(SystemSoundType.alert);
        }
        break;
      }
    }
  }

  void dismissOfferOverlay(String orderId) {
    _dismissedOfferIds.add(orderId);
    if (_activeOfferAlert?.id == orderId) {
      _activeOfferAlert = null;
    }
    _safeNotify();
  }

  /// Auto-timeout local dismiss (snooze/hide popup) WITHOUT permanently calling
  /// `POST /status` `'declined'`. Drivers can still claim the offer from Orders -> Offers.
  void snoozeOfferOverlay(String orderId) {
    dismissOfferOverlay(orderId);
  }

  void previewOfferOverlay(DeliveryOrder order) {
    _dismissedOfferIds.remove(order.id);
    _activeOfferAlert = order;
    _safeNotify();
  }

  void selectActiveOrder(String orderId) {
    _selectedOrderId = orderId;
    final focus = selectedActiveOrder;
    if (focus != null) {
      unawaited(loadRouteDirections(focus));
    }
    _safeNotify();
  }

  Future<bool> toggleDutyOnline(bool nextOnline) async {
    if (_isTogglingDuty) return false;
    _isTogglingDuty = true;
    _safeNotify();
    try {
      final confirmed = await apiClient.setAvailability(nextOnline);
      if (_driver != null) {
        _driver = _driver!.copyWith(isOnline: confirmed);
      }
      if (confirmed) {
        DriverToast.success(
          'You are now ONLINE and visible for dispatch',
          title: 'On Duty',
        );
        _syncLocationTracking();
        unawaited(sendLocationHeartbeatNow(silent: true));
        unawaited(refreshFeed(silent: true));
      } else {
        _activeOfferAlert = null;
        _syncLocationTracking();
        DriverToast.info(
          'You are now OFFLINE. New order alerts paused.',
          title: 'Off Duty',
        );
      }
      return true;
    } on DriverApiException catch (e) {
      DriverToast.error(
        DriverErrorHumanizer.humanize(e),
        title: 'Duty Update Failed',
      );
      return false;
    } finally {
      _isTogglingDuty = false;
      _safeNotify();
    }
  }

  Future<bool> acceptOffer(DeliveryOrder order) async {
    _isBusy = true;
    _safeNotify();
    try {
      await apiClient.acceptOrder(
        order.id,
        idempotencyKey: generateUuidV4(),
      );
      _dismissedOfferIds.add(order.id);
      if (_activeOfferAlert?.id == order.id) {
        _activeOfferAlert = null;
      }
      _selectedOrderId = order.id;
      DriverToast.success(
        'Order #${order.number} accepted! Head to pickup.',
        title: 'Delivery Claimed',
      );
      await refreshFeed(silent: true);
      return true;
    } on DriverApiException catch (e) {
      DriverToast.error(
        DriverErrorHumanizer.humanize(e),
        title: 'Could Not Accept',
      );
      return false;
    } finally {
      _isBusy = false;
      _safeNotify();
    }
  }

  Future<bool> declineOffer(DeliveryOrder order, {String? note}) async {
    _dismissedOfferIds.add(order.id);
    if (_activeOfferAlert?.id == order.id) {
      _activeOfferAlert = null;
    }
    _safeNotify();

    // If order is unassigned offer, skipping hides locally; if assigned, notify backend declined.
    if (order.deliveryStaffId != null &&
        _driver != null &&
        order.deliveryStaffId == _driver!.id) {
      try {
        await apiClient.updateOrderStatus(
          order.id,
          status: 'declined',
          note: note ?? 'Declined by delivery partner',
          idempotencyKey: generateUuidV4(),
        );
        await refreshFeed(silent: true);
      } on DriverApiException catch (e) {
        DriverToast.error(DriverErrorHumanizer.humanize(e));
        return false;
      }
    }
    DriverToast.info('Skipped order #${order.number}');
    return true;
  }

  bool _isQueueableConnectivityFailure(DriverApiException e) {
    return e.isNetworkError ||
        e.statusCode == 502 ||
        e.statusCode == 503 ||
        e.statusCode == 504;
  }

  Future<bool> updateOrderStatus(
    String orderId, {
    required String status,
    String? otp,
    String? note,
    String? proofPhotoUrl,
    int? codCollectedPaise,
  }) async {
    _isBusy = true;
    _safeNotify();
    final actionId = generateUuidV4();
    try {
      await apiClient.updateOrderStatus(
        orderId,
        status: status,
        otp: otp,
        note: note,
        proofPhotoUrl: proofPhotoUrl,
        codCollectedPaise: codCollectedPaise,
        idempotencyKey: actionId,
      );
      if (_vibrationEnabled) {
        HapticFeedback.mediumImpact();
      }
      final toastText = switch (status) {
        'out_for_delivery' => 'Order picked up — out for delivery!',
        'arrived' => 'Marked arrived at customer doorstep',
        'delivered' => 'Delivery completed & verified!',
        'failed' => 'Order marked failed and store notified',
        'declined' => 'Order returned to store dispatch queue',
        _ => 'Order status updated',
      };
      if (status == 'failed') {
        DriverToast.warning(toastText, title: 'Delivery Failed');
      } else {
        DriverToast.success(toastText, title: 'Status Updated');
      }
      await refreshFeed(silent: true);
      if (status == 'delivered') {
        unawaited(loadLedger(silent: true));
      }
      return true;
    } on DriverApiException catch (e) {
      if (_isQueueableConnectivityFailure(e) && status != 'delivered') {
        await _offlineQueue.enqueue(
          QueuedAction(
            id: actionId,
            kind: 'order_status',
            payload: {
              'order_id': orderId,
              'status': status,
              'otp': otp,
              'note': note,
              'proof_photo_url': proofPhotoUrl,
              'cod_collected_paise': codCollectedPaise,
            },
            createdAt: DateTime.now().toUtc().toIso8601String(),
          ),
        );
        _pendingSyncOrderIds.add(orderId);
        // Optimistically update local order stage so rider cannot double-slide duplicate transitions.
        if (status == 'declined') {
          _activeOrders = _activeOrders.where((o) => o.id != orderId).toList();
          if (_selectedOrderId == orderId) {
            _selectedOrderId =
                _activeOrders.isNotEmpty ? _activeOrders.first.id : null;
          }
        } else if (status == 'failed') {
          DeliveryOrder? target;
          _activeOrders = _activeOrders.where((o) {
            if (o.id == orderId) {
              target = _applyOptimisticStageToOrder(o, 'failed', note: note);
              return false;
            }
            return true;
          }).toList();
          if (target != null) {
            _failedOrders = [
              target!,
              ..._failedOrders.where((o) => o.id != orderId),
            ];
          }
          if (_selectedOrderId == orderId) {
            _selectedOrderId =
                _activeOrders.isNotEmpty ? _activeOrders.first.id : null;
          }
        } else {
          _activeOrders = _activeOrders.map((o) {
            if (o.id != orderId) return o;
            return _applyOptimisticStageToOrder(o, status, note: note);
          }).toList();
        }
        _lastSyncOnline = false;
        DriverToast.warning(
          'Offline — status update queued and will sync automatically',
          title: 'Queued Offline',
        );
        _safeNotify();
        return true;
      }
      DriverToast.error(
        DriverErrorHumanizer.humanize(e),
        title: 'Update Failed',
      );
      return false;
    } finally {
      _isBusy = false;
      _safeNotify();
    }
  }

  Future<String?> uploadProofPhoto(
    String orderId, {
    required Uint8List bytes,
    required String filename,
  }) async {
    try {
      final url = await apiClient.uploadProofPhoto(
        orderId,
        bytes: bytes,
        filename: filename,
      );
      DriverToast.success('Proof of delivery photo uploaded');
      return url;
    } on DriverApiException catch (e) {
      DriverToast.error(
        DriverErrorHumanizer.humanize(e),
        title: 'Photo Upload Failed',
      );
      return null;
    }
  }

  Future<List<DeliveryMessage>> loadOrderMessages(
    String orderId, {
    bool silent = false,
  }) async {
    try {
      final messages = await apiClient.getOrderMessages(orderId);
      _messagesByOrder[orderId] = messages;
      _safeNotify();
      return messages;
    } on DriverApiException catch (e) {
      if (!silent) {
        DriverToast.error(
          DriverErrorHumanizer.humanize(e),
          title: 'Chat Error',
        );
      }
      return _messagesByOrder[orderId] ?? const [];
    }
  }

  Future<bool> sendOrderMessage(String orderId, String body) async {
    final trimmed = body.trim();
    if (trimmed.isEmpty) return false;
    try {
      final updated = await apiClient.sendOrderMessage(orderId, trimmed);
      _messagesByOrder[orderId] = updated;
      _safeNotify();
      return true;
    } on DriverApiException catch (e) {
      DriverToast.error(
        DriverErrorHumanizer.humanize(e),
        title: 'Message Failed',
      );
      return false;
    }
  }

  /// Requests a masked branded call bridge/virtual number to call the customer.
  /// Guarded with `_initiatingCall` to prevent duplicate Exotel/Twilio bridge calls on double-tap.
  Future<MaskedCallResult?> initiateMaskedCustomerCall(String orderId) async {
    if (_initiatingCall) return null;
    _initiatingCall = true;
    _callingOrderId = orderId;
    _safeNotify();
    try {
      return await apiClient.initiateMaskedCustomerCall(orderId);
    } on DriverApiException catch (e) {
      DriverToast.error(
        DriverErrorHumanizer.humanize(e),
        title: 'Call Failed',
      );
      return null;
    } finally {
      _initiatingCall = false;
      _callingOrderId = null;
      _safeNotify();
    }
  }

  Future<void> loadLedger({
    int page = 1,
    String? type,
    bool silent = false,
    bool append = false,
  }) async {
    if (!isAuthenticated || _isLoggingOut) return;
    if (type != null) {
      _ledgerFilter = type;
    }
    if (append) {
      if (_loadingMoreLedger || _loadingLedger || !hasMoreLedger) return;
      _loadingMoreLedger = true;
      _safeNotify();
    } else {
      _loadingLedger = true;
      if (!silent) _safeNotify();
    }
    try {
      final fetched = await apiClient.getLedger(
        page: page,
        type: _ledgerFilter == 'all' ? null : _ledgerFilter,
      );
      if (_isLoggingOut) return;
      if (append && page > 1) {
        final seenIds = _ledgerPage.items.map((e) => e.id).toSet();
        final merged = <LedgerEntry>[
          ..._ledgerPage.items,
          for (final item in fetched.items)
            if (item.id.isEmpty || seenIds.add(item.id)) item,
        ];
        _ledgerPage = LedgerPage(
          items: merged,
          summary: fetched.summary,
          page: fetched.page,
          perPage: fetched.perPage,
          total: fetched.total,
          lastPage: fetched.lastPage,
        );
      } else {
        _ledgerPage = fetched;
      }
      _ledgerLoaded = true;
    } on DriverApiException catch (e) {
      if (!silent) {
        DriverToast.error(
          DriverErrorHumanizer.humanize(e),
          title: 'Ledger Error',
        );
      }
    } finally {
      _loadingLedger = false;
      _loadingMoreLedger = false;
      _safeNotify();
    }
  }

  Future<void> loadMoreLedger() async {
    if (!hasMoreLedger || _loadingMoreLedger || _loadingLedger) return;
    await loadLedger(page: _ledgerPage.page + 1, append: true);
  }

  Future<void> loadFleetTrips({bool silent = false}) async {
    if (!isAuthenticated || _isLoggingOut) return;
    _loadingFleetTrips = true;
    if (!silent) _safeNotify();
    try {
      _fleetTrips = await apiClient.getFleetTrips();
      _syncGpsSourceFromFleetTrips(_fleetTrips);
      _syncLocationTracking();
    } on DriverApiException catch (e) {
      if (!silent) {
        DriverToast.error(
          DriverErrorHumanizer.humanize(e),
          title: 'Fleet Trips Error',
        );
      }
    } finally {
      _loadingFleetTrips = false;
      _safeNotify();
    }
  }

  /// Updates a fleet trip stop and immediately applies the full server-returned
  /// `trip` payload (auto-advanced next stop + trip progress) when provided (F-41).
  Future<bool> updateFleetStopStatus(
    String tripId,
    String stopId, {
    required String status,
    String? podPhotoUrl,
    String? notes,
    String? otp,
  }) async {
    _isBusy = true;
    _safeNotify();
    final actionId = generateUuidV4();
    try {
      final result = await apiClient.updateFleetStopStatus(
        tripId,
        stopId,
        status: status,
        podPhotoUrl: podPhotoUrl,
        notes: notes,
        otp: otp,
        idempotencyKey: actionId,
      );
      _applyFleetStopUpdate(tripId, stopId, result);
      DriverToast.success(
        'Stop #${result.stop.sequence} marked ${status.replaceAll('_', ' ')}',
        title: 'Fleet Stop Updated',
      );
      return true;
    } on DriverApiException catch (e) {
      if (_isQueueableConnectivityFailure(e)) {
        await _offlineQueue.enqueue(
          QueuedAction(
            id: actionId,
            kind: 'fleet_stop_status',
            payload: {
              'trip_id': tripId,
              'stop_id': stopId,
              'status': status,
              'pod_photo_url': podPhotoUrl,
              'notes': notes,
              'otp': otp,
            },
            createdAt: DateTime.now().toUtc().toIso8601String(),
          ),
        );
        _lastSyncOnline = false;
        DriverToast.warning(
          'Offline — fleet stop update queued for sync',
          title: 'Queued Offline',
        );
        _safeNotify();
        return true;
      }
      DriverToast.error(
        DriverErrorHumanizer.humanize(e),
        title: 'Fleet Stop Error',
      );
      return false;
    } finally {
      _isBusy = false;
      _safeNotify();
    }
  }

  void _applyFleetStopUpdate(
    String tripId,
    String stopId,
    FleetStopUpdateResult result,
  ) {
    final serverTrip = result.trip;
    if (serverTrip != null) {
      var replaced = false;
      _fleetTrips = _fleetTrips.map((trip) {
        if (trip.id != tripId) return trip;
        replaced = true;
        return serverTrip;
      }).toList();
      if (!replaced) {
        _fleetTrips = <FleetTrip>[serverTrip, ..._fleetTrips];
      }
      _syncLocationTracking();
      return;
    }
    _fleetTrips = _fleetTrips.map((trip) {
      if (trip.id != tripId) return trip;
      final nextStops = trip.stops
          .map((s) => s.id == stopId ? result.stop : s)
          .toList();
      final allDone = nextStops.isNotEmpty && nextStops.every((s) => s.isDone);
      return trip.copyWith(
        stops: nextStops,
        status: allDone ? 'completed' : 'in_transit',
      );
    }).toList();
    _syncLocationTracking();
  }

  Future<bool> updatePartnerSettings(DriverSettingsPayload payload) async {
    _isSavingSettings = true;
    _safeNotify();
    try {
      final saved = await apiClient.updateSettings(payload);
      if (_driver != null) {
        _driver = _driver!.copyWith(
          sharePhone: saved.sharePhone,
          notifyNewOrder: saved.notifyNewOrder,
          notifyChat: saved.notifyChat,
          vehicle: saved.vehicleType,
          vehicleType: saved.vehicleType,
          vehicleNumber: saved.vehicleNumber,
          licenseNumber: saved.licenseNumber,
          note: saved.note,
        );
      }
      if (!(saved.notifyNewOrder)) {
        _activeOfferAlert = null;
      }
      DriverToast.success(
        'Vehicle & alert preferences saved',
        title: 'Profile Updated',
      );
      return true;
    } on DriverApiException catch (e) {
      DriverToast.error(
        DriverErrorHumanizer.humanize(e),
        title: 'Save Failed',
      );
      return false;
    } finally {
      _isSavingSettings = false;
      _safeNotify();
    }
  }

  /// Applies alert toggle changes locally immediately so offer/chat alert
  /// behavior reflects the switch right away (F-51).
  void setLocalAlertPreferences({
    bool? sharePhone,
    bool? notifyNewOrder,
    bool? notifyChat,
  }) {
    if (_driver != null) {
      _driver = _driver!.copyWith(
        sharePhone: sharePhone ?? _driver!.sharePhone,
        notifyNewOrder: notifyNewOrder ?? _driver!.notifyNewOrder,
        notifyChat: notifyChat ?? _driver!.notifyChat,
      );
    }
    if (notifyNewOrder == false) {
      _activeOfferAlert = null;
    }
    _safeNotify();
  }

  /// Persists `share_phone`, `notify_new_order`, or `notify_chat` immediately via
  /// `PUT /driver-pwa/settings` using optimistic state + automatic rollback on error
  /// so the next 10-second feed poll never reverts the driver's toggle.
  Future<bool> updateAlertPreference({
    bool? sharePhone,
    bool? notifyNewOrder,
    bool? notifyChat,
  }) async {
    final prev = _driver;
    if (prev == null) return false;
    final nextSharePhone = sharePhone ?? prev.sharePhone;
    final nextNotifyNewOrder = notifyNewOrder ?? prev.notifyNewOrder;
    final nextNotifyChat = notifyChat ?? prev.notifyChat;

    // Optimistic update
    _driver = prev.copyWith(
      sharePhone: nextSharePhone,
      notifyNewOrder: nextNotifyNewOrder,
      notifyChat: nextNotifyChat,
    );
    if (!nextNotifyNewOrder) {
      _activeOfferAlert = null;
    }
    _safeNotify();

    try {
      final saved = await apiClient.updateSettings(
        DriverSettingsPayload(
          sharePhone: nextSharePhone,
          notifyNewOrder: nextNotifyNewOrder,
          notifyChat: nextNotifyChat,
          vehicleType: prev.vehicleType,
          vehicleNumber: prev.vehicleNumber,
          licenseNumber: prev.licenseNumber,
          note: prev.note,
        ),
      );
      if (_driver != null && !_isLoggingOut) {
        _driver = _driver!.copyWith(
          sharePhone: saved.sharePhone,
          notifyNewOrder: saved.notifyNewOrder,
          notifyChat: saved.notifyChat,
        );
      }
      _safeNotify();
      return true;
    } on DriverApiException catch (e) {
      // Rollback cleanly on failure
      _driver = prev;
      DriverToast.error(
        DriverErrorHumanizer.humanize(e),
        title: 'Preference Not Saved',
      );
      _safeNotify();
      return false;
    }
  }

  Future<DirectionsResult?> loadRouteDirections(DeliveryOrder order) async {
    final originLat =
        _lastLocationFix?.lat ?? _driver?.driverLat ?? order.storeLat;
    final originLng =
        _lastLocationFix?.lng ?? _driver?.driverLng ?? order.storeLng;
    if (originLat == null || originLng == null) return null;

    final stops = <RoutePoint>[];
    if (order.isAssignedStage &&
        order.storeLat != null &&
        order.storeLng != null) {
      stops.add(RoutePoint(lat: order.storeLat!, lng: order.storeLng!));
    }
    if (order.latitude != null && order.longitude != null) {
      stops.add(RoutePoint(lat: order.latitude!, lng: order.longitude!));
    }
    if (stops.isEmpty) return null;

    try {
      final res = await apiClient.getDirections(
        originLat: originLat,
        originLng: originLng,
        stops: stops,
        optimize: false,
      );
      _directionsByOrder[order.id] = res;
      _safeNotify();
      return res;
    } catch (_) {
      return null;
    }
  }

  Future<bool> sendLocationHeartbeatNow({bool silent = false}) async {
    if (!isAuthenticated || _isLoggingOut) return false;
    final fix = await _locationService.getCurrentFix();
    if (fix == null) {
      if (!silent) {
        DriverToast.warning(
          'GPS location unavailable. Enable location services.',
          title: 'GPS Warning',
        );
      }
      return false;
    }
    return _transmitLocationFix(fix, silent: silent);
  }

  void _syncGpsSourceFromDriver(DriverProfile profile) {
    // Only overwrite GPS telemetry when the backend explicitly supplied GPS
    // arbitration metadata on /feed (or hardware GPS is active) so older servers
    // omitting driver.gps_source never flicker the badge every 10s.
    if (!profile.hasGpsTelemetry && !profile.isHardwareGpsPrimary) {
      return;
    }
    _gpsSource = profile.gpsSource;
    _hardwareDeviceActive = profile.hardwareDeviceActive;
    if (profile.hardwareLastPingAt != null) {
      _hardwareLastPingAt = profile.hardwareLastPingAt;
    } else if (!profile.hardwareDeviceActive) {
      _hardwareLastPingAt = null;
    }
  }

  void _syncGpsSourceFromFleetTrips(List<FleetTrip> trips) {
    for (final trip in trips) {
      if (!trip.isActive) continue;
      if (trip.isHardwareGpsPrimary ||
          trip.hardwareDeviceActive ||
          (trip.gpsSource != 'phone_primary' && trip.gpsSource != 'driver_app') ||
          trip.hardwareLastPingAt != null) {
        _gpsSource = trip.gpsSource;
        _hardwareDeviceActive = trip.hardwareDeviceActive;
        if (trip.hardwareLastPingAt != null) {
          _hardwareLastPingAt = trip.hardwareLastPingAt;
        }
        if (_driver != null) {
          _driver = _driver!.copyWith(
            gpsSource: _gpsSource,
            hardwareDeviceActive: _hardwareDeviceActive,
            hardwareLastPingAt: _hardwareLastPingAt,
            hasGpsTelemetry: true,
          );
        }
        return;
      }
    }
  }

  void _applyLocationResponseGpsTelemetry(Map<String, dynamic> response) {
    if (response.isEmpty) return;
    final rawSource = response['gps_source']?.toString().trim();
    final hasSource = rawSource != null && rawSource.isNotEmpty;
    final hasHwActive = response.containsKey('hardware_device_active');
    final hasHwPing = response.containsKey('hardware_last_ping_at');
    if (!hasSource && !hasHwActive && !hasHwPing) return;

    if (hasSource) {
      _gpsSource = rawSource;
    }
    if (hasHwActive) {
      final raw = response['hardware_device_active'];
      if (raw is bool) {
        _hardwareDeviceActive = raw;
      } else if (raw is num) {
        _hardwareDeviceActive = raw != 0;
      } else if (raw is String) {
        final lower = raw.trim().toLowerCase();
        _hardwareDeviceActive =
            lower == 'true' || lower == '1' || lower == 'yes';
      }
    }
    if (hasHwPing) {
      _hardwareLastPingAt = parseServerDateTime(response['hardware_last_ping_at']);
    }
    if (_driver != null) {
      _driver = _driver!.copyWith(
        gpsSource: _gpsSource,
        hardwareDeviceActive: _hardwareDeviceActive,
        hardwareLastPingAt: _hardwareLastPingAt,
      );
    }
  }

  Future<bool> _transmitLocationFix(
    DriverLocationFix fix, {
    required bool silent,
  }) async {
    if (_sendingLocation || !isAuthenticated || _isLoggingOut) return false;
    _sendingLocation = true;
    _lastLocationFix = fix;
    final activeTripId =
        activeFleetTrips.isNotEmpty ? activeFleetTrips.first.id : null;
    final activeOrderId = selectedActiveOrder?.id;

    try {
      final response = await apiClient.sendLocation(
        lat: fix.lat,
        lng: fix.lng,
        heading: fix.heading,
        speed: fix.speedKmh,
        accuracyM: fix.accuracyM,
        batteryPct: fix.batteryPct,
        tripId: activeTripId,
        orderId: activeOrderId,
      );
      _lastHeartbeatAt = DateTime.now();
      _lastLocationSendAt = _lastHeartbeatAt;
      _heartbeatCount += 1;
      _lastSyncOnline = true;
      if (_driver != null) {
        _driver = _driver!.copyWith(driverLat: fix.lat, driverLng: fix.lng);
      }
      _applyLocationResponseGpsTelemetry(response);
      if (!silent) {
        DriverToast.success('Live GPS heartbeat sent');
      }
      _safeNotify();
      return true;
    } on DriverApiException catch (e) {
      if (_isQueueableConnectivityFailure(e)) {
        await _offlineQueue.enqueue(
          QueuedAction(
            id: generateUuidV4(),
            kind: 'location',
            payload: {
              'lat': fix.lat,
              'lng': fix.lng,
              'heading': fix.heading,
              'speed': fix.speedKmh,
              'accuracy_m': fix.accuracyM,
              'battery_pct': fix.batteryPct,
              'trip_id': activeTripId,
              'order_id': activeOrderId,
            },
            createdAt: DateTime.now().toUtc().toIso8601String(),
          ),
        );
        _lastSyncOnline = false;
        _lastLocationSendAt = DateTime.now();
        if (!silent) {
          DriverToast.warning('Offline — GPS breadcrumb queued');
        }
        _safeNotify();
      } else if (!silent) {
        DriverToast.error(
          DriverErrorHumanizer.humanize(e),
          title: 'GPS Error',
        );
      }
      return false;
    } finally {
      _sendingLocation = false;
    }
  }

  /// Flushes queued offline GPS heartbeats and status transitions in FIFO order.
  /// Atomically removes ONLY the specific flushed/permanent-failure action IDs so
  /// any new actions enqueued concurrently mid-flush are never lost (F-19).
  Future<int> flushOfflineQueue({bool silent = false}) async {
    if (_isFlushingQueue ||
        _offlineQueue.isEmpty ||
        !isAuthenticated ||
        _isLoggingOut) {
      return 0;
    }
    _isFlushingQueue = true;
    _safeNotify();

    var flushed = 0;
    var flushedOrderStatuses = 0;
    final snapshot = List<QueuedAction>.from(_offlineQueue.items);

    try {
      for (final action in snapshot) {
        if (!isAuthenticated || _isLoggingOut) break;
        try {
          if (action.kind == 'location') {
            final response = await apiClient.sendLocation(
              lat: (action.payload['lat'] as num).toDouble(),
              lng: (action.payload['lng'] as num).toDouble(),
              heading: (action.payload['heading'] as num?)?.toDouble(),
              speed: (action.payload['speed'] as num?)?.toDouble(),
              accuracyM: (action.payload['accuracy_m'] as num?)?.toDouble(),
              batteryPct: (action.payload['battery_pct'] as num?)?.toInt(),
              tripId: action.payload['trip_id']?.toString(),
              orderId: action.payload['order_id']?.toString(),
            );
            _heartbeatCount += 1;
            _lastHeartbeatAt = DateTime.now();
            _applyLocationResponseGpsTelemetry(response);
          } else if (action.kind == 'order_status') {
            await apiClient.updateOrderStatus(
              action.payload['order_id'].toString(),
              status: action.payload['status'].toString(),
              otp: action.payload['otp']?.toString(),
              note: action.payload['note']?.toString(),
              proofPhotoUrl: action.payload['proof_photo_url']?.toString(),
              codCollectedPaise:
                  (action.payload['cod_collected_paise'] as num?)?.toInt(),
              idempotencyKey: action.id,
            );
            flushedOrderStatuses += 1;
          } else if (action.kind == 'fleet_stop_status') {
            final tripId = action.payload['trip_id'].toString();
            final stopId = action.payload['stop_id'].toString();
            final res = await apiClient.updateFleetStopStatus(
              tripId,
              stopId,
              status: action.payload['status'].toString(),
              podPhotoUrl: action.payload['pod_photo_url']?.toString(),
              notes: action.payload['notes']?.toString(),
              otp: action.payload['otp']?.toString(),
              idempotencyKey: action.id,
            );
            _applyFleetStopUpdate(tripId, stopId, res);
          }

          // Remove ONLY this specific succeeded action ID immediately.
          await _offlineQueue.remove(action.id);
          _syncPendingOrderIdsFromQueue();
          flushed += 1;
          _lastSyncOnline = true;
        } on DriverApiException catch (e) {
          final statusCode = e.statusCode;
          if (_isQueueableConnectivityFailure(e) ||
              statusCode == 408 ||
              statusCode == 429) {
            _lastSyncOnline = false;
            await _offlineQueue.incrementRetry(action.id);
            break;
          } else if (statusCode == 401) {
            break;
          } else if (action.retryCount < 2 && (statusCode ?? 500) >= 500) {
            await _offlineQueue.incrementRetry(action.id);
          } else {
            // Drop permanent non-retryable 4xx errors so queue never deadlocks.
            await _offlineQueue.remove(action.id);
            _syncPendingOrderIdsFromQueue();
          }
        }
      }
    } finally {
      _isFlushingQueue = false;
      _syncPendingOrderIdsFromQueue();
      if (flushedOrderStatuses > 0 && isAuthenticated && !_isLoggingOut) {
        unawaited(refreshFeed(silent: true));
      }
      if (flushed > 0 && !silent) {
        DriverToast.success(
          'Synced $flushed queued ${flushed == 1 ? 'update' : 'updates'}',
          title: 'Back Online',
        );
      }
      _safeNotify();
    }
    return flushed;
  }

  Future<void> setDarkMode(bool value) async {
    _darkMode = value;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool(_kDarkModeKey, value);
    _safeNotify();
  }

  Future<void> setSoundEnabled(bool value) async {
    _soundEnabled = value;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool(_kSoundKey, value);
    _safeNotify();
  }

  Future<void> setVibrationEnabled(bool value) async {
    _vibrationEnabled = value;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool(_kVibrationKey, value);
    _safeNotify();
  }

  @override
  void dispose() {
    _disposed = true;
    _stopBackgroundLoops();
    _themeModeNotifier.dispose();
    _authRouteNotifier.dispose();
    super.dispose();
  }
}
