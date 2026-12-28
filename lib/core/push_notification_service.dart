import 'dart:async';
import 'dart:convert';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import '../data/user_api_client.dart';
import 'user_toast.dart';

/// Parsed push notification payload used to route notification taps cleanly to
/// Live Tracking, Orders Hub, or Offers/Home.
class PushNotificationPayload {
  const PushNotificationPayload({
    this.type,
    this.orderNumber,
    this.orderId,
    this.trackingToken,
    this.storeSlug,
    this.title,
    this.body,
    this.rawData = const {},
  });

  final String? type;
  final String? orderNumber;
  final String? orderId;
  final String? trackingToken;
  final String? storeSlug;
  final String? title;
  final String? body;
  final Map<String, dynamic> rawData;

  bool get hasOrderTrackingTarget =>
      orderNumber != null && orderNumber!.trim().isNotEmpty;

  bool get isOrderRelated {
    if (hasOrderTrackingTarget || (orderId != null && orderId!.isNotEmpty)) {
      return true;
    }
    final t = type?.toLowerCase() ?? '';
    return t.contains('order') ||
        t.contains('delivery') ||
        t.contains('dispatch') ||
        t.contains('driver') ||
        t.contains('rider');
  }

  bool get isOfferOrPromo {
    final t = type?.toLowerCase() ?? '';
    return t.contains('offer') ||
        t.contains('promo') ||
        t.contains('coupon') ||
        t.contains('reward') ||
        t.contains('deal');
  }

  factory PushNotificationPayload.fromMap(
    Map<String, dynamic> data, {
    String? title,
    String? body,
  }) {
    String? clean(dynamic v) {
      if (v == null) return null;
      final s = v.toString().trim();
      return s.isEmpty ? null : s;
    }

    return PushNotificationPayload(
      type: clean(data['type'] ?? data['category'] ?? data['channel']),
      orderNumber: clean(data['order_number'] ?? data['number']),
      orderId: clean(data['order_id']),
      trackingToken: clean(data['tracking_token'] ?? data['token']),
      storeSlug: clean(data['store_slug'] ?? data['slug']),
      title: clean(title ?? data['title']),
      body: clean(body ?? data['body']),
      rawData: Map<String, dynamic>.from(data),
    );
  }

  Map<String, dynamic> toJson() => {
        ...rawData,
        if (type != null) 'type': type,
        if (orderNumber != null) 'order_number': orderNumber,
        if (orderId != null) 'order_id': orderId,
        if (trackingToken != null) 'tracking_token': trackingToken,
        if (storeSlug != null) 'store_slug': storeSlug,
        if (title != null) 'title': title,
        if (body != null) 'body': body,
      };
}

/// Crash-safe end-to-end Firebase Cloud Messaging & Local Notifications service.
///
/// If `google-services.json` / `GoogleService-Info.plist` is not configured yet
/// (or on unsupported platforms / headless widget tests), [initialize] catches
/// the initialization failure, logs once, and silently runs in no-op mode so the
/// app NEVER crashes.
class PushNotificationService {
  PushNotificationService();

  static final PushNotificationService instance = PushNotificationService();

  static const String orderUpdatesChannelId = 'selfx_order_updates';
  static const String offersPromosChannelId = 'selfx_offers_promos';

  static const AndroidNotificationChannel _orderUpdatesChannel =
      AndroidNotificationChannel(
    orderUpdatesChannelId,
    'Order Updates',
    description: 'Live order confirmations, packing & rider delivery updates',
    importance: Importance.high,
  );

  static const AndroidNotificationChannel _offersPromosChannel =
      AndroidNotificationChannel(
    offersPromosChannelId,
    'Offers & Promotions',
    description: 'Store deals, coupons, rewards and seasonal offers',
    importance: Importance.defaultImportance,
  );

  final FlutterLocalNotificationsPlugin _localNotifications =
      FlutterLocalNotificationsPlugin();

  bool _initialized = false;
  Completer<bool>? _initCompleter;
  bool _firebaseReady = false;
  bool _loggedUnavailable = false;
  bool _localNotificationsReady = false;
  bool _iosNativeForegroundAlertEnabled = false;
  String? _currentToken;
  UserApiClient? _boundApi;
  bool _shopperSignedIn = false;

  void Function(PushNotificationPayload payload)? _onNotificationTap;
  PushNotificationPayload? _pendingPayload;

  StreamSubscription<String>? _tokenRefreshSub;
  StreamSubscription<RemoteMessage>? _onMessageSub;
  StreamSubscription<RemoteMessage>? _onMessageOpenedSub;

  bool get isInitialized => _initialized;
  bool get isFirebaseConfigured => _firebaseReady;
  String? get currentToken => _currentToken;

  void _logUnavailableOnce(Object error) {
    if (_loggedUnavailable) return;
    _loggedUnavailable = true;
    debugPrint(
      '[PushNotificationService] Firebase not configured; running in no-op mode ($error)',
    );
  }

  String _resolvePlatform() {
    if (kIsWeb) return 'web';
    return switch (defaultTargetPlatform) {
      TargetPlatform.iOS || TargetPlatform.macOS => 'ios',
      _ => 'android',
    };
  }

  bool get _isSupportedPlatform {
    if (kIsWeb) return true;
    return defaultTargetPlatform == TargetPlatform.android ||
        defaultTargetPlatform == TargetPlatform.iOS ||
        defaultTargetPlatform == TargetPlatform.macOS;
  }

  /// Registers a tap callback (e.g. from `MainShell`) and immediately delivers
  /// any buffered cold-start notification payload.
  void setOnNotificationTap(
    void Function(PushNotificationPayload payload)? callback,
  ) {
    _onNotificationTap = callback;
    if (callback != null && _pendingPayload != null) {
      final pending = _pendingPayload!;
      _pendingPayload = null;
      callback(pending);
    }
  }

  /// Safely initializes Firebase Core, FCM permission, Android channels,
  /// foreground heads-up display, and notification tap listeners.
  /// Returns `true` if Firebase push is live, or `false` in safe no-op mode.
  Future<bool> initialize({
    void Function(PushNotificationPayload payload)? onTap,
  }) async {
    if (onTap != null) {
      _onNotificationTap = onTap;
    }
    if (_initialized) {
      if (_onNotificationTap != null && _pendingPayload != null) {
        final pending = _pendingPayload!;
        _pendingPayload = null;
        _onNotificationTap!(pending);
      }
      return _firebaseReady;
    }
    if (_initCompleter != null) {
      return _initCompleter!.future;
    }

    final completer = Completer<bool>();
    _initCompleter = completer;

    try {
      if (!_isSupportedPlatform) {
        _logUnavailableOnce('unsupported platform $defaultTargetPlatform');
        _firebaseReady = false;
        return false;
      }

      try {
        if (Firebase.apps.isEmpty) {
          await Firebase.initializeApp();
        }
        _firebaseReady = Firebase.apps.isNotEmpty;
      } catch (e) {
        _logUnavailableOnce(e);
        _firebaseReady = false;
        return false;
      }

      if (!_firebaseReady) {
        return false;
      }

      try {
        final messaging = FirebaseMessaging.instance;

        // 1. Request notification permission cleanly
        try {
          await messaging.requestPermission(
            alert: true,
            badge: true,
            sound: true,
            provisional: false,
          );
        } catch (_) {}

        if (!kIsWeb) {
          try {
            await messaging.setForegroundNotificationPresentationOptions(
              alert: true,
              badge: true,
              sound: true,
            );
            if (defaultTargetPlatform == TargetPlatform.iOS ||
                defaultTargetPlatform == TargetPlatform.macOS) {
              _iosNativeForegroundAlertEnabled = true;
            }
          } catch (_) {}
        }

        // 2. Initialize local notifications + Android notification channels
        await _initLocalNotifications();

        // 3. Foreground heads-up notifications
        await _onMessageSub?.cancel();
        _onMessageSub = FirebaseMessaging.onMessage.listen(
          (RemoteMessage message) {
            unawaited(_showForegroundLocalNotification(message));
          },
          onError: (_) {},
        );

        // 4. Notification tap when app is in background
        await _onMessageOpenedSub?.cancel();
        _onMessageOpenedSub = FirebaseMessaging.onMessageOpenedApp.listen(
          (RemoteMessage message) {
            _dispatchTap(
              PushNotificationPayload.fromMap(
                message.data,
                title: message.notification?.title,
                body: message.notification?.body,
              ),
            );
          },
          onError: (_) {},
        );

        // 5. Notification tap when app was terminated (cold start)
        try {
          final initialMessage = await messaging.getInitialMessage();
          if (initialMessage != null) {
            _dispatchTap(
              PushNotificationPayload.fromMap(
                initialMessage.data,
                title: initialMessage.notification?.title,
                body: initialMessage.notification?.body,
              ),
            );
          }
        } catch (_) {}

        // 6. Listen to FCM token rotations and re-sync when signed in
        await _tokenRefreshSub?.cancel();
        _tokenRefreshSub = messaging.onTokenRefresh.listen(
          (String refreshedToken) {
            final cleaned = refreshedToken.trim();
            if (cleaned.isEmpty) return;
            _currentToken = cleaned;
            final api = _boundApi;
            if (api != null && _shopperSignedIn) {
              unawaited(
                api
                    .registerPushToken(
                      token: cleaned,
                      platform: _resolvePlatform(),
                    )
                    .catchError((_) {}),
              );
            }
          },
          onError: (_) {},
        );
      } catch (e) {
        _logUnavailableOnce(e);
        _firebaseReady = false;
      }

      return _firebaseReady;
    } finally {
      _initialized = true;
      if (!completer.isCompleted) {
        completer.complete(_firebaseReady);
      }
      _initCompleter = null;
    }
  }

  Future<void> _initLocalNotifications() async {
    if (kIsWeb || _localNotificationsReady) return;
    try {
      const androidInit = AndroidInitializationSettings('@mipmap/ic_launcher');
      const darwinInit = DarwinInitializationSettings(
        requestAlertPermission: false,
        requestBadgePermission: false,
        requestSoundPermission: false,
      );
      const settings = InitializationSettings(
        android: androidInit,
        iOS: darwinInit,
        macOS: darwinInit,
      );

      await _localNotifications.initialize(
        settings,
        onDidReceiveNotificationResponse: (NotificationResponse response) {
          final rawPayload = response.payload;
          if (rawPayload == null || rawPayload.trim().isEmpty) return;
          try {
            final decoded = jsonDecode(rawPayload);
            if (decoded is Map) {
              _dispatchTap(
                PushNotificationPayload.fromMap(
                  Map<String, dynamic>.from(decoded),
                ),
              );
            }
          } catch (_) {}
        },
      );

      final androidPlugin = _localNotifications
          .resolvePlatformSpecificImplementation<
              AndroidFlutterLocalNotificationsPlugin>();
      if (androidPlugin != null) {
        await androidPlugin.createNotificationChannel(_orderUpdatesChannel);
        await androidPlugin.createNotificationChannel(_offersPromosChannel);
      }
      _localNotificationsReady = true;
    } catch (_) {
      _localNotificationsReady = false;
    }
  }

  Future<void> _showForegroundLocalNotification(RemoteMessage message) async {
    final payload = PushNotificationPayload.fromMap(
      message.data,
      title: message.notification?.title,
      body: message.notification?.body,
    );
    final title = payload.title;
    final body = payload.body;
    if ((title == null || title.isEmpty) && (body == null || body.isEmpty)) {
      return;
    }

    // Show rich in-app foreground notification banner with 1-tap View CTA
    UserToast.show(
      body?.isNotEmpty == true ? body! : (title ?? 'New update'),
      title: body?.isNotEmpty == true ? title : null,
      type: payload.isOrderRelated ? UserToastType.success : UserToastType.info,
      duration: const Duration(seconds: 5),
      actionLabel: payload.hasOrderTrackingTarget || payload.isOrderRelated
          ? 'View'
          : null,
      onAction: payload.hasOrderTrackingTarget || payload.isOrderRelated
          ? () => _dispatchTap(payload)
          : null,
    );

    if (kIsWeb || !_localNotificationsReady) return;
    // On iOS/macOS, APNs already displays foreground alerts when
    // setForegroundNotificationPresentationOptions(alert: true) is active and
    // the message contains a notification payload. Skip local show() to avoid
    // duplicate banners.
    final isApple = defaultTargetPlatform == TargetPlatform.iOS ||
        defaultTargetPlatform == TargetPlatform.macOS;
    if (isApple &&
        _iosNativeForegroundAlertEnabled &&
        message.notification != null) {
      return;
    }

    final isOrder = payload.isOrderRelated;
    final channel = isOrder ? _orderUpdatesChannel : _offersPromosChannel;
    final details = NotificationDetails(
      android: AndroidNotificationDetails(
        channel.id,
        channel.name,
        channelDescription: channel.description,
        importance: isOrder ? Importance.high : Importance.defaultImportance,
        priority: isOrder ? Priority.high : Priority.defaultPriority,
      ),
      iOS: const DarwinNotificationDetails(
        presentAlert: true,
        presentBadge: true,
        presentSound: true,
      ),
    );

    try {
      await _localNotifications.show(
        message.hashCode & 0x7fffffff,
        title,
        body,
        details,
        payload: jsonEncode(payload.toJson()),
      );
    } catch (_) {}
  }

  void _dispatchTap(PushNotificationPayload payload) {
    final cb = _onNotificationTap;
    if (cb != null) {
      cb(payload);
    } else {
      _pendingPayload = payload;
    }
  }

  /// Obtains the current FCM token and registers it with
  /// `POST /api/v1/public/shopper/push-tokens` for the signed-in shopper.
  /// Safe no-op when Firebase is unconfigured.
  Future<void> syncTokenForShopper(UserApiClient api) async {
    _boundApi = api;
    _shopperSignedIn = true;

    if (!_initialized) {
      await initialize();
    }
    if (!_firebaseReady) return;

    try {
      final token = (await FirebaseMessaging.instance.getToken())?.trim();
      if (token == null || token.isEmpty) return;
      _currentToken = token;
      await api.registerPushToken(
        token: token,
        platform: _resolvePlatform(),
      );
    } catch (_) {
      // Never throw on push registration failure
    }
  }

  /// Unregisters the active device push token via
  /// `DELETE /api/v1/public/shopper/push-tokens` before clearing auth session.
  /// Safe no-op if no token was registered or Firebase is unconfigured.
  Future<void> unregisterOnLogout(UserApiClient api) async {
    _shopperSignedIn = false;
    final token = _currentToken?.trim();
    _currentToken = null;
    if (token == null || token.isEmpty) return;
    try {
      await api.unregisterPushToken(token);
    } catch (_) {
      // Never block logout on network error
    }
  }

  Future<void> dispose() async {
    await _tokenRefreshSub?.cancel();
    await _onMessageSub?.cancel();
    await _onMessageOpenedSub?.cancel();
    _tokenRefreshSub = null;
    _onMessageSub = null;
    _onMessageOpenedSub = null;
  }
}
