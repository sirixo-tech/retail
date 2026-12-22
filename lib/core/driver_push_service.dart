import 'dart:async';
import 'dart:convert';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'api_client.dart';
import 'push_platform_web.dart'
    if (dart.library.io) 'push_platform_io.dart' as push_platform;

/// Top-level Firebase Messaging background isolate handler for SelfX Driver.
/// Defensively initializes Firebase and never crashes if Firebase configs are absent.
@pragma('vm:entry-point')
Future<void> driverFirebaseBackgroundMessageHandler(RemoteMessage message) async {
  try {
    if (Firebase.apps.isEmpty) {
      await Firebase.initializeApp();
    }
  } catch (_) {
    // Firebase config files (google-services.json / GoogleService-Info.plist) not yet present.
  }
}

/// Crash-safe Firebase Cloud Messaging + Local Notifications service for SelfX Driver App.
///
/// - 100% crash-safe without `google-services.json` / `GoogleService-Info.plist`
///   (falls back silently to no-op mode so live runs and tests never crash).
/// - Uses a shared [Completer] in [initialize] to prevent cold-start token registration races.
/// - Omits restricted iOS `criticalAlert` permission (App Store compliant).
/// - Avoids duplicate foreground banners on iOS when native APNs foreground alert is active.
/// - Matches ALL backend push `type` values (`new_offer`, `order_assigned`, `order_cancelled`,
///   `chat_message`, `fleet_trip_assigned`, plus dot/legacy aliases).
class DriverPushService {
  DriverPushService._();

  static final DriverPushService instance = DriverPushService._();

  static const String deliveryOffersChannelId = 'selfx_delivery_offers';
  static const String deliveryUpdatesChannelId = 'selfx_delivery_updates';

  static const List<String> defaultTopics = <String>[
    'driver_orders',
    'driver_chat',
    'fleet_trips',
  ];

  static const AndroidNotificationChannel deliveryOffersChannel =
      AndroidNotificationChannel(
    deliveryOffersChannelId,
    'Delivery Offers',
    description: 'High-priority incoming delivery offers and order assignments',
    importance: Importance.max,
    playSound: true,
    enableVibration: true,
  );

  static const AndroidNotificationChannel deliveryUpdatesChannel =
      AndroidNotificationChannel(
    deliveryUpdatesChannelId,
    'Delivery Updates',
    description: 'Order status changes, dispatch notes, and customer chat alerts',
    importance: Importance.high,
    playSound: true,
    enableVibration: true,
  );

  static const Set<String> _offerTypes = <String>{
    'new_offer',
    'order_assigned',
    'delivery.order_ready',
    'delivery.assigned',
    'delivery_offer',
    'new_delivery_offer',
    'offer',
    'dispatch_offer',
  };

  static const Set<String> _cancelledTypes = <String>{
    'order_cancelled',
    'delivery.cancelled',
    'delivery.order_cancelled',
    'order.cancelled',
  };

  static const Set<String> _chatTypes = <String>{
    'chat_message',
    'delivery.chat',
    'order_chat',
    'driver_chat',
  };

  static const Set<String> _fleetTripTypes = <String>{
    'fleet_trip_assigned',
    'fleet.trip_assigned',
    'fleet_trip',
    'trip_assigned',
  };

  final FlutterLocalNotificationsPlugin _localNotifications =
      FlutterLocalNotificationsPlugin();

  Completer<bool>? _initCompleter;
  bool _initialized = false;
  bool _firebaseReady = false;
  bool _localNotificationsReady = false;
  String? _currentToken;
  String? _lastRegisteredToken;
  DriverApiClient? _activeApi;

  Future<void> Function()? _onRefreshRequested;
  Future<void> Function(Map<String, dynamic> data)? _onNotificationTap;
  bool Function()? _vibrationEnabledProvider;
  bool Function()? _soundEnabledProvider;
  bool Function()? _notifyNewOrderProvider;
  bool Function()? _notifyChatProvider;
  Map<String, dynamic>? _pendingTapData;

  StreamSubscription<RemoteMessage>? _onMessageSub;
  StreamSubscription<RemoteMessage>? _onMessageOpenedSub;
  StreamSubscription<String>? _onTokenRefreshSub;

  bool get isInitialized => _initialized;
  bool get isFirebaseReady => _firebaseReady;
  String? get currentToken => _currentToken;
  Map<String, dynamic>? get pendingTapData => _pendingTapData;

  /// Native FCM + local notifications are active on real Android & iOS runtimes
  /// (guarded so Web, Windows, Linux, macOS desktop, and VM tests stay crash-free).
  static bool get isSupportedPlatform {
    if (kIsWeb) return false;
    return push_platform.isNativeMobilePushPlatform;
  }

  /// Normalized platform identifier accepted by `/api/v1/driver-pwa/push-tokens`.
  static String get platformName {
    if (kIsWeb) return 'web';
    return push_platform.nativePushPlatformName;
  }

  static String _normalizedType(Map<String, dynamic> data) {
    return (data['type'] ?? data['event'] ?? data['kind'] ?? '')
        .toString()
        .toLowerCase()
        .trim();
  }

  /// Returns true when the push payload represents a high-urgency delivery offer or assignment.
  static bool isOfferOrAssignmentPayload(Map<String, dynamic> data) =>
      _offerTypes.contains(_normalizedType(data));

  /// Returns true when the push payload represents an order cancellation.
  static bool isOrderCancelledPayload(Map<String, dynamic> data) =>
      _cancelledTypes.contains(_normalizedType(data));

  /// Returns true when the push payload represents a customer chat message.
  static bool isChatMessagePayload(Map<String, dynamic> data) =>
      _chatTypes.contains(_normalizedType(data));

  /// Returns true when the push payload represents a fleet trip assignment.
  static bool isFleetTripPayload(Map<String, dynamic> data) =>
      _fleetTripTypes.contains(_normalizedType(data));

  /// Attaches runtime callbacks from `DriverState`.
  void attachCallbacks({
    Future<void> Function()? onRefreshRequested,
    Future<void> Function(Map<String, dynamic> data)? onNotificationTap,
    bool Function()? vibrationEnabledProvider,
    bool Function()? soundEnabledProvider,
    bool Function()? notifyNewOrderProvider,
    bool Function()? notifyChatProvider,
  }) {
    if (onRefreshRequested != null) {
      _onRefreshRequested = onRefreshRequested;
    }
    if (onNotificationTap != null) {
      _onNotificationTap = onNotificationTap;
    }
    if (vibrationEnabledProvider != null) {
      _vibrationEnabledProvider = vibrationEnabledProvider;
    }
    if (soundEnabledProvider != null) {
      _soundEnabledProvider = soundEnabledProvider;
    }
    if (notifyNewOrderProvider != null) {
      _notifyNewOrderProvider = notifyNewOrderProvider;
    }
    if (notifyChatProvider != null) {
      _notifyChatProvider = notifyChatProvider;
    }
  }

  /// Replays any notification tap received during cold start once the driver is authenticated.
  Future<void> flushPendingTapIfReady() async {
    final pending = _pendingTapData;
    final handler = _onNotificationTap;
    if (pending == null || handler == null) return;
    _pendingTapData = null;
    try {
      await handler(pending);
    } catch (_) {}
  }

  /// Initializes Firebase Messaging & Local Notifications in 100% crash-safe mode.
  /// Shares a single [Completer] across concurrent callers to prevent cold-start races.
  /// Returns `true` when FCM is active, or `false` when running in safe no-op mode.
  Future<bool> initialize({
    @visibleForTesting bool forceNativeAttemptForTesting = false,
  }) {
    if (_initialized) return Future<bool>.value(_firebaseReady);
    final inFlight = _initCompleter;
    if (inFlight != null) return inFlight.future;

    final completer = Completer<bool>();
    _initCompleter = completer;

    _runInitialize(forceNativeAttemptForTesting: forceNativeAttemptForTesting)
        .then((ready) {
      _initialized = true;
      _firebaseReady = ready;
      if (!completer.isCompleted) {
        completer.complete(ready);
      }
    }).catchError((Object _) {
      _initialized = true;
      _firebaseReady = false;
      if (!completer.isCompleted) {
        completer.complete(false);
      }
    });

    return completer.future;
  }

  Future<bool> _runInitialize({
    required bool forceNativeAttemptForTesting,
  }) async {
    if (!forceNativeAttemptForTesting && !isSupportedPlatform) {
      return false;
    }

    try {
      if (Firebase.apps.isEmpty) {
        await Firebase.initializeApp();
      }

      await _initLocalNotifications();

      final messaging = FirebaseMessaging.instance;
      FirebaseMessaging.onBackgroundMessage(
        driverFirebaseBackgroundMessageHandler,
      );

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
        // Permission failures never block startup.
      }

      _onMessageSub = FirebaseMessaging.onMessage.listen((RemoteMessage msg) {
        unawaited(
          handleForegroundPayload(
            data: Map<String, dynamic>.from(msg.data),
            title: msg.notification?.title,
            body: msg.notification?.body,
            hasNativeNotification: msg.notification != null,
          ),
        );
      });

      _onMessageOpenedSub =
          FirebaseMessaging.onMessageOpenedApp.listen((RemoteMessage msg) {
        unawaited(handleNotificationTap(Map<String, dynamic>.from(msg.data)));
      });

      _onTokenRefreshSub = messaging.onTokenRefresh.listen((String nextToken) {
        _currentToken = nextToken;
        final api = _activeApi;
        if (api != null) {
          unawaited(registerForAuthenticatedDriver(api, force: true));
        }
      });

      try {
        final initial = await messaging.getInitialMessage();
        if (initial != null) {
          unawaited(
            handleNotificationTap(Map<String, dynamic>.from(initial.data)),
          );
        }
      } catch (_) {}

      try {
        _currentToken = await messaging.getToken();
      } catch (_) {}

      return true;
    } catch (_) {
      // Missing google-services.json / GoogleService-Info.plist or unsupported host -> no-op.
      return false;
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
          unawaited(handleNotificationTap(payload));
        },
      );

      final androidImpl = _localNotifications
          .resolvePlatformSpecificImplementation<
              AndroidFlutterLocalNotificationsPlugin>();
      if (androidImpl != null) {
        await androidImpl.createNotificationChannel(deliveryOffersChannel);
        await androidImpl.createNotificationChannel(deliveryUpdatesChannel);
      }
      _localNotificationsReady = true;
    } catch (_) {
      _localNotificationsReady = false;
    }
  }

  /// Registers the FCM token for the authenticated driver via `POST /driver-pwa/push-tokens`.
  Future<void> registerForAuthenticatedDriver(
    DriverApiClient api, {
    bool force = false,
  }) async {
    _activeApi = api;
    await initialize();

    if (_firebaseReady && (_currentToken == null || _currentToken!.isEmpty)) {
      try {
        _currentToken = await FirebaseMessaging.instance.getToken();
      } catch (_) {}
    }

    final token = _currentToken?.trim();
    if (token == null || token.isEmpty) return;
    if (!force && _lastRegisteredToken == token) return;

    try {
      await api.registerPushToken(
        token: token,
        platform: platformName,
        topics: defaultTopics,
      );
      _lastRegisteredToken = token;
    } catch (_) {
      // Non-blocking: offline or push token endpoint temporarily unavailable.
    }
  }

  /// Unregisters the active FCM token via `DELETE /driver-pwa/push-tokens` on driver logout.
  Future<void> unregister(DriverApiClient api) async {
    final token = (_currentToken ?? _lastRegisteredToken)?.trim();
    _activeApi = null;
    _lastRegisteredToken = null;
    if (token == null || token.isEmpty) return;

    try {
      await api.unregisterPushToken(token: token);
    } catch (_) {
      // Never block driver logout when offline.
    }
  }

  /// Handles foreground push notifications: displays a high-priority heads-up notification
  /// (skipping duplicate iOS local alert when native APNs foreground alert already displays)
  /// and triggers `driverState.refreshNow()` immediately.
  Future<void> handleForegroundPayload({
    required Map<String, dynamic> data,
    String? title,
    String? body,
    bool showLocalNotification = true,
    bool hasNativeNotification = false,
  }) async {
    final isOffer = isOfferOrAssignmentPayload(data);
    final isCancelled = isOrderCancelledPayload(data);
    final isChat = isChatMessagePayload(data);
    final isFleet = isFleetTripPayload(data);
    final channel = isOffer ? deliveryOffersChannel : deliveryUpdatesChannel;

    final soundEnabled = _soundEnabledProvider?.call() ?? true;
    final vibrationEnabled = _vibrationEnabledProvider?.call() ?? true;
    final allowOfferAlerts = _notifyNewOrderProvider?.call() ?? true;
    final allowChatAlerts = _notifyChatProvider?.call() ?? true;

    final defaultTitle = isOffer
        ? 'New Delivery Offer'
        : isCancelled
            ? 'Order Cancelled'
            : isChat
                ? 'Customer Message'
                : isFleet
                    ? 'Fleet Trip Assigned'
                    : 'Delivery Update';
    final defaultBody = isOffer
        ? 'Tap to view & accept your incoming delivery offer.'
        : isCancelled
            ? 'An assigned delivery order was cancelled by the store.'
            : isChat
                ? 'Your customer sent a new delivery note.'
                : isFleet
                    ? 'A multi-stop fleet trip has been assigned to you.'
                    : 'Your delivery feed has been updated.';

    final resolvedTitle = (title != null && title.trim().isNotEmpty)
        ? title.trim()
        : (data['title']?.toString().trim().isNotEmpty == true
            ? data['title'].toString().trim()
            : defaultTitle);
    final resolvedBody = (body != null && body.trim().isNotEmpty)
        ? body.trim()
        : (data['body']?.toString().trim().isNotEmpty == true
            ? data['body'].toString().trim()
            : defaultBody);

    final shouldAlertUser =
        (!isOffer || allowOfferAlerts) && (!isChat || allowChatAlerts);

    if (shouldAlertUser && (isOffer || isFleet)) {
      if (vibrationEnabled) {
        try {
          await HapticFeedback.heavyImpact();
        } catch (_) {}
      }
      if (soundEnabled) {
        try {
          await SystemSound.play(SystemSoundType.alert);
        } catch (_) {}
      }
    }

    // On iOS, when `setForegroundNotificationPresentationOptions(alert: true)` is active
    // and the push includes a native `notification` payload, iOS renders it directly.
    final suppressDuplicateIosBanner =
        platformName == 'ios' && hasNativeNotification;

    if (showLocalNotification &&
        shouldAlertUser &&
        !suppressDuplicateIosBanner &&
        _localNotificationsReady) {
      try {
        await _localNotifications.show(
          DateTime.now().millisecondsSinceEpoch.remainder(100000),
          resolvedTitle,
          resolvedBody,
          NotificationDetails(
            android: AndroidNotificationDetails(
              channel.id,
              channel.name,
              channelDescription: channel.description,
              importance: isOffer ? Importance.max : Importance.high,
              priority: isOffer ? Priority.max : Priority.high,
              playSound: soundEnabled,
              enableVibration: vibrationEnabled,
              category: isOffer
                  ? AndroidNotificationCategory.call
                  : AndroidNotificationCategory.status,
            ),
            iOS: DarwinNotificationDetails(
              presentAlert: true,
              presentBadge: true,
              presentSound: soundEnabled,
            ),
          ),
          payload: jsonEncode(data),
        );
      } catch (_) {}
    }

    final refresh = _onRefreshRequested;
    if (refresh != null) {
      try {
        await refresh();
      } catch (_) {}
    }
  }

  /// Handles notification tap from foreground banner, background, or terminated cold launch.
  Future<void> handleNotificationTap(Map<String, dynamic> data) async {
    final handler = _onNotificationTap;
    if (handler != null) {
      try {
        await handler(data);
      } catch (_) {}
    } else {
      _pendingTapData = Map<String, dynamic>.from(data);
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

  @visibleForTesting
  void setTokenForTesting(String? token) {
    _currentToken = token;
  }

  @visibleForTesting
  Future<void> resetForTesting() async {
    await _onMessageSub?.cancel();
    await _onMessageOpenedSub?.cancel();
    await _onTokenRefreshSub?.cancel();
    _onMessageSub = null;
    _onMessageOpenedSub = null;
    _onTokenRefreshSub = null;
    _initCompleter = null;
    _initialized = false;
    _firebaseReady = false;
    _localNotificationsReady = false;
    _currentToken = null;
    _lastRegisteredToken = null;
    _activeApi = null;
    _onRefreshRequested = null;
    _onNotificationTap = null;
    _vibrationEnabledProvider = null;
    _soundEnabledProvider = null;
    _notifyNewOrderProvider = null;
    _notifyChatProvider = null;
    _pendingTapData = null;
  }
}
