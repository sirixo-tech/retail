import 'dart:async';
import 'dart:convert';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import '../core/models.dart';
import '../core/pos_toast.dart';
import '../data/pos_api_client.dart';
import 'push_platform_web.dart'
    if (dart.library.io) 'push_platform_io.dart' as push_platform;
import 'sound_service.dart';

/// Top-level Firebase Messaging background handler for SelfX POS App.
/// Defensively initializes Firebase and never crashes if Firebase configs are absent.
@pragma('vm:entry-point')
Future<void> posFirebaseBackgroundMessageHandler(RemoteMessage message) async {
  try {
    if (Firebase.apps.isEmpty) {
      await Firebase.initializeApp();
    }
  } catch (_) {
    // Firebase configuration files not added yet — safe no-op.
  }
}

/// Crash-safe Firebase Cloud Messaging + Local Notifications service for SelfX POS App.
///
/// - Uses high-priority Android notification channel `selfx_new_orders` (high importance + sound).
/// - 100% crash-safe on Windows, Linux, Web, macOS, tests, and unconfigured mobile builds
///   (falls back silently to no-op mode when `google-services.json` / `GoogleService-Info.plist`
///   are not present yet).
/// - Registers FCM token on login / store switch via `POST /api/v1/pos-app/push-tokens` and
///   unregisters on logout via `DELETE /api/v1/pos-app/push-tokens`.
/// - Plays `PosSoundService.play(PosSoundEffect.newOrderChime, ...)` on foreground
///   `new_online_order` push messages and navigates to Store Display on tap.
class PosPushService {
  PosPushService._();

  static final PosPushService instance = PosPushService._();

  static const String newOrdersChannelId = 'selfx_new_orders';

  static const AndroidNotificationChannel newOrdersChannel =
      AndroidNotificationChannel(
    newOrdersChannelId,
    'New Online Orders',
    description: 'High-priority alerts for incoming online & kiosk store orders',
    importance: Importance.high,
    playSound: true,
    enableVibration: true,
  );

  final FlutterLocalNotificationsPlugin _localNotifications =
      FlutterLocalNotificationsPlugin();

  bool _initialized = false;
  Completer<bool>? _initCompleter;
  bool _firebaseReady = false;
  bool _localNotificationsReady = false;
  String? _currentToken;
  String? _lastRegisteredToken;
  String? _lastRegisteredStoreId;

  PosApiClient? _activeApi;
  String? _activeStoreId;
  String? _activeDeviceName;

  PosPrinterConfig Function()? _printerConfigProvider;
  void Function(Map<String, dynamic> data)? _onOpenStoreDisplay;
  void Function(Map<String, dynamic> data)? _onNewOrderReceived;
  Map<String, dynamic>? _pendingOpenStoreDisplayData;

  StreamSubscription<RemoteMessage>? _onMessageSub;
  StreamSubscription<RemoteMessage>? _onMessageOpenedSub;
  StreamSubscription<String>? _onTokenRefreshSub;

  bool get isInitialized => _initialized;
  bool get isFirebaseReady => _firebaseReady;
  String? get currentToken => _currentToken;

  /// Native FCM + local notifications are active on real Android & iOS runtimes
  /// (guarded so Web, Windows, Linux, macOS desktop, and VM tests stay crash-free).
  static bool get isSupportedPlatform {
    if (kIsWeb) return false;
    return push_platform.isNativeMobilePushPlatform;
  }

  /// Normalized platform identifier accepted by `/api/v1/pos-app/push-tokens`.
  static String get platformName {
    if (kIsWeb) return 'web';
    return push_platform.nativePushPlatformName;
  }

  /// Attaches runtime callbacks for chime playback and tap-to-Store-Display navigation.
  void attachCallbacks({
    PosPrinterConfig Function()? printerConfigProvider,
    void Function(Map<String, dynamic> data)? onOpenStoreDisplay,
    void Function(Map<String, dynamic> data)? onNewOrderReceived,
  }) {
    if (printerConfigProvider != null) {
      _printerConfigProvider = printerConfigProvider;
    }
    if (onOpenStoreDisplay != null) {
      _onOpenStoreDisplay = onOpenStoreDisplay;
      final pending = _pendingOpenStoreDisplayData;
      if (pending != null) {
        _pendingOpenStoreDisplayData = null;
        _onOpenStoreDisplay?.call(pending);
      }
    }
    if (onNewOrderReceived != null) {
      _onNewOrderReceived = onNewOrderReceived;
    }
  }

  /// Initializes Firebase Messaging & Local Notifications in crash-safe mode.
  /// Uses a shared [Completer] so concurrent cold-start callers (e.g.
  /// `syncRegistration` right after boot) await completion cleanly instead of
  /// skipping token registration (`F-31`).
  /// Returns `true` when FCM is live, or `false` when running in safe no-op mode.
  Future<bool> initialize({
    @visibleForTesting bool forceNativeAttemptForTesting = false,
  }) async {
    if (_initialized) return _firebaseReady;
    final inFlight = _initCompleter;
    if (inFlight != null) return inFlight.future;

    final completer = Completer<bool>();
    _initCompleter = completer;

    if (!forceNativeAttemptForTesting && !isSupportedPlatform) {
      _firebaseReady = false;
      _initialized = true;
      completer.complete(false);
      return false;
    }

    try {
      if (Firebase.apps.isEmpty) {
        await Firebase.initializeApp();
      }

      await _initLocalNotifications();

      final messaging = FirebaseMessaging.instance;
      FirebaseMessaging.onBackgroundMessage(posFirebaseBackgroundMessageHandler);

      try {
        await messaging.requestPermission(
          alert: true,
          badge: true,
          sound: true,
        );
        await messaging.setForegroundNotificationPresentationOptions(
          alert: true,
          badge: true,
          sound: true,
        );
      } catch (_) {
        // Permission prompt failures never crash app boot.
      }

      _onMessageSub = FirebaseMessaging.onMessage.listen((RemoteMessage msg) {
        unawaited(
          handleForegroundPayload(
            data: Map<String, dynamic>.from(msg.data),
            title: msg.notification?.title,
            body: msg.notification?.body,
          ),
        );
      });

      _onMessageOpenedSub =
          FirebaseMessaging.onMessageOpenedApp.listen((RemoteMessage msg) {
        handleNotificationTap(Map<String, dynamic>.from(msg.data));
      });

      _onTokenRefreshSub = messaging.onTokenRefresh.listen((String nextToken) {
        _currentToken = nextToken;
        final api = _activeApi;
        final storeId = _activeStoreId;
        if (api != null && storeId != null && storeId.isNotEmpty) {
          unawaited(
            syncRegistration(
              api: api,
              storeId: storeId,
              deviceName: _activeDeviceName,
              force: true,
            ),
          );
        }
      });

      try {
        final initial = await messaging.getInitialMessage();
        if (initial != null) {
          handleNotificationTap(Map<String, dynamic>.from(initial.data));
        }
      } catch (_) {}

      try {
        _currentToken = await messaging.getToken();
      } catch (_) {}

      _firebaseReady = true;
      _initialized = true;
      completer.complete(true);
      return true;
    } catch (_) {
      // Missing google-services.json / GoogleService-Info.plist or unsupported host -> no-op.
      _firebaseReady = false;
      _initialized = true;
      completer.complete(false);
      return false;
    } finally {
      if (identical(_initCompleter, completer)) {
        _initCompleter = null;
      }
    }
  }

  Future<void> _initLocalNotifications() async {
    try {
      const androidInit = AndroidInitializationSettings('@mipmap/ic_launcher');
      const darwinInit = DarwinInitializationSettings();
      const initSettings = InitializationSettings(
        android: androidInit,
        iOS: darwinInit,
        macOS: darwinInit,
      );

      await _localNotifications.initialize(
        initSettings,
        onDidReceiveNotificationResponse: (NotificationResponse response) {
          final payload = _decodePayload(response.payload);
          handleNotificationTap(payload);
        },
      );

      final androidImpl = _localNotifications
          .resolvePlatformSpecificImplementation<
              AndroidFlutterLocalNotificationsPlugin>();
      if (androidImpl != null) {
        await androidImpl.createNotificationChannel(newOrdersChannel);
      }
      _localNotificationsReady = true;
    } catch (_) {
      _localNotificationsReady = false;
    }
  }

  /// Registers the current FCM token with the backend for [storeId].
  /// Safe to call on login and whenever the active store changes.
  Future<void> syncRegistration({
    required PosApiClient api,
    required String storeId,
    String? deviceName,
    bool force = false,
  }) async {
    _activeApi = api;
    _activeStoreId = storeId;
    _activeDeviceName = deviceName;

    if (!_initialized) {
      await initialize();
    }
    if (!_firebaseReady || storeId.isEmpty) return;

    try {
      _currentToken ??= await FirebaseMessaging.instance.getToken();
    } catch (_) {}

    final token = _currentToken?.trim();
    if (token == null || token.isEmpty) return;
    if (!force &&
        _lastRegisteredToken == token &&
        _lastRegisteredStoreId == storeId) {
      return;
    }

    try {
      await api.registerPushToken(
        token: token,
        platform: platformName,
        storeId: storeId,
        deviceName: (deviceName != null && deviceName.trim().isNotEmpty)
            ? deviceName.trim()
            : 'SelfX POS Terminal',
      );
      _lastRegisteredToken = token;
      _lastRegisteredStoreId = storeId;
    } catch (_) {
      // Non-blocking: offline or server push route not enabled yet.
    }
  }

  /// Unregisters the active FCM token on sign-out.
  Future<void> unregister({PosApiClient? api}) async {
    final targetApi = api ?? _activeApi;
    final token = (_currentToken ?? _lastRegisteredToken)?.trim();
    _activeApi = null;
    _activeStoreId = null;
    _lastRegisteredToken = null;
    _lastRegisteredStoreId = null;

    if (targetApi == null || token == null || token.isEmpty) return;
    try {
      await targetApi.unregisterPushToken(token);
    } catch (_) {
      // Never block sign-out when offline.
    }
  }

  /// Handles a foreground push notification payload (also directly testable in unit tests).
  Future<void> handleForegroundPayload({
    required Map<String, dynamic> data,
    String? title,
    String? body,
    bool showLocalNotification = true,
  }) async {
    final type = (data['type'] ?? data['event'] ?? '').toString().toLowerCase().trim();
    final isNewOrder = type == 'new_online_order' ||
        type == 'new_order' ||
        type == 'order_placed' ||
        type.isEmpty;

    final resolvedTitle = (title != null && title.trim().isNotEmpty)
        ? title.trim()
        : (data['title']?.toString().trim().isNotEmpty == true
            ? data['title'].toString().trim()
            : 'New Online Order');
    final resolvedBody = (body != null && body.trim().isNotEmpty)
        ? body.trim()
        : (data['body']?.toString().trim().isNotEmpty == true
            ? data['body'].toString().trim()
            : 'A new online order is waiting in Store Display.');

    if (isNewOrder) {
      final cfg = _printerConfigProvider?.call() ?? const PosPrinterConfig();
      try {
        await PosSoundService.play(PosSoundEffect.newOrderChime, cfg);
      } catch (_) {}
      PosToast.info(resolvedBody, title: resolvedTitle);
      _onNewOrderReceived?.call(data);
    }

    if (showLocalNotification && _localNotificationsReady) {
      try {
        await _localNotifications.show(
          DateTime.now().millisecondsSinceEpoch.remainder(100000),
          resolvedTitle,
          resolvedBody,
          NotificationDetails(
            android: AndroidNotificationDetails(
              newOrdersChannel.id,
              newOrdersChannel.name,
              channelDescription: newOrdersChannel.description,
              importance: Importance.high,
              priority: Priority.high,
              playSound: true,
              enableVibration: true,
            ),
            iOS: const DarwinNotificationDetails(
              presentAlert: true,
              presentBadge: true,
              presentSound: true,
            ),
          ),
          payload: jsonEncode(data),
        );
      } catch (_) {}
    }
  }

  /// Handles notification tap from foreground banner, background, or terminated launch.
  void handleNotificationTap(Map<String, dynamic> data) {
    final cb = _onOpenStoreDisplay;
    if (cb != null) {
      cb(data);
    } else {
      _pendingOpenStoreDisplayData = Map<String, dynamic>.from(data);
    }
  }

  Map<String, dynamic> _decodePayload(String? raw) {
    if (raw == null || raw.trim().isEmpty) return const {};
    try {
      final decoded = jsonDecode(raw);
      if (decoded is Map) {
        return Map<String, dynamic>.from(decoded);
      }
    } catch (_) {}
    return const {};
  }

  /// Resets internal state for deterministic unit tests.
  @visibleForTesting
  Future<void> resetForTesting() async {
    await _onMessageSub?.cancel();
    await _onMessageOpenedSub?.cancel();
    await _onTokenRefreshSub?.cancel();
    _onMessageSub = null;
    _onMessageOpenedSub = null;
    _onTokenRefreshSub = null;
    _initialized = false;
    _initCompleter = null;
    _firebaseReady = false;
    _localNotificationsReady = false;
    _currentToken = null;
    _lastRegisteredToken = null;
    _lastRegisteredStoreId = null;
    _activeApi = null;
    _activeStoreId = null;
    _activeDeviceName = null;
    _printerConfigProvider = null;
    _onOpenStoreDisplay = null;
    _onNewOrderReceived = null;
    _pendingOpenStoreDisplayData = null;
  }
}
