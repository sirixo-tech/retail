import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:driver_app/core/api_client.dart';
import 'package:driver_app/core/driver_observability.dart';
import 'package:driver_app/core/driver_push_service.dart';
import 'package:driver_app/core/location_service.dart';
import 'package:driver_app/core/models.dart';
import 'package:driver_app/core/offline_queue.dart';
import 'package:driver_app/core/theme.dart';
import 'package:driver_app/features/chat/customer_chat_sheet.dart';
import 'package:driver_app/features/earnings/earnings_cod_screen.dart';
import 'package:driver_app/features/fleet/fleet_trip_runner_screen.dart';
import 'package:driver_app/features/offers/incoming_offer_overlay.dart';
import 'package:driver_app/features/orders/order_execution_screen.dart';
import 'package:driver_app/main.dart';
import 'package:driver_app/state/driver_state.dart';
import 'package:driver_app/widgets/driver_toast.dart';

import 'driver_app_test.dart';

/// Custom Dio adapter for deterministic interceptor, header, and race tests.
class _MockHttpAdapter implements HttpClientAdapter {
  _MockHttpAdapter(this._handler);

  final Future<ResponseBody> Function(RequestOptions options) _handler;

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) {
    return _handler(options);
  }

  @override
  void close({bool force = false}) {}
}

ResponseBody _jsonResponse(Map<String, dynamic> body, {int statusCode = 200}) {
  return ResponseBody.fromString(
    jsonEncode(body),
    statusCode,
    headers: {
      Headers.contentTypeHeader: ['application/json'],
    },
  );
}

class _StreamingLocationService implements DriverLocationService {
  final StreamController<DriverLocationFix> controller =
      StreamController<DriverLocationFix>.broadcast();
  bool listenerAttached = false;
  bool listenerCancelled = false;

  DriverLocationFix? currentFix;

  @override
  Future<bool> ensurePermission() async => true;

  @override
  Future<DriverLocationFix?> getCurrentFix() async => currentFix;

  @override
  Stream<DriverLocationFix>? watchPositionStream() {
    late StreamController<DriverLocationFix> proxy;
    StreamSubscription<DriverLocationFix>? innerSub;
    proxy = StreamController<DriverLocationFix>(
      onListen: () {
        listenerAttached = true;
        innerSub = controller.stream.listen(proxy.add, onError: proxy.addError);
      },
      onCancel: () async {
        listenerCancelled = true;
        await innerSub?.cancel();
      },
    );
    return proxy.stream;
  }

  Future<void> dispose() => controller.close();
}

class _MidFlushEnqueueApiClient extends FakeDriverApiClient {
  _MidFlushEnqueueApiClient({required this.onFirstStatusFlush});

  final Future<void> Function() onFirstStatusFlush;
  final List<String?> capturedIdempotencyKeys = [];
  int _flushCalls = 0;

  @override
  Future<Map<String, dynamic>> updateOrderStatus(
    String orderId, {
    required String status,
    String? otp,
    String? note,
    String? proofPhotoUrl,
    int? codCollectedPaise,
    String? idempotencyKey,
  }) async {
    capturedIdempotencyKeys.add(idempotencyKey);
    _flushCalls += 1;
    if (_flushCalls == 1) {
      await onFirstStatusFlush();
    }
    return {'order_id': orderId, 'status': status};
  }
}

class _PaginatedLedgerApiClient extends FakeDriverApiClient {
  _PaginatedLedgerApiClient()
      : super(
          ledgerEntries: const [],
        );

  final List<int> requestedPages = [];

  @override
  Future<LedgerPage> getLedger({
    int page = 1,
    int perPage = 25,
    String? type,
  }) async {
    requestedPages.add(page);
    if (page == 1) {
      return const LedgerPage(
        items: [
          LedgerEntry(
            id: 'p1-1',
            entryType: 'delivery_fee',
            amountPaise: 5500,
            status: 'posted',
            reference: 'ORD-101',
            createdAt: '2026-12-19 08:15:00',
          ),
          LedgerEntry(
            id: 'p1-2',
            entryType: 'adjustment',
            amountPaise: -5000,
            status: 'posted',
            reference: 'ADJ-001',
            notes: 'Cash float adjustment',
            createdAt: '2026-12-19 09:00:00',
          ),
        ],
        summary: LedgerSummary(
          totalEarnedPaise: 12000,
          deliveryFeesPaise: 12000,
          codCashInHandPaise: 0,
          entriesCount: 3,
        ),
        page: 1,
        perPage: 2,
        total: 3,
        lastPage: 2,
      );
    }
    return const LedgerPage(
      items: [
        LedgerEntry(
          id: 'p2-1',
          entryType: 'delivery_fee',
          amountPaise: 6500,
          status: 'posted',
          reference: 'ORD-102',
          createdAt: '2026-12-18 14:30:00',
        ),
      ],
      summary: LedgerSummary(
        totalEarnedPaise: 12000,
        deliveryFeesPaise: 12000,
        codCashInHandPaise: 0,
        entriesCount: 3,
      ),
      page: 2,
      perPage: 2,
      total: 3,
      lastPage: 2,
    );
  }
}

class _FailingChatApiClient extends FakeDriverApiClient {
  _FailingChatApiClient({super.activeOrders});
  bool failSend = true;

  @override
  Future<List<DeliveryMessage>> sendOrderMessage(
    String orderId,
    String body,
  ) async {
    if (failSend) {
      throw const DriverApiException(
        message: 'Temporary network error',
        code: 'network.offline',
        isNetworkError: true,
      );
    }
    return super.sendOrderMessage(orderId, body);
  }
}

DeliveryOrder _buildTestOrder({
  String id = 'ord-t1',
  String number = 'TZ-9010',
  String status = 'arrived',
  String deliveryStatus = 'arrived',
  String paymentMethod = 'cod',
  String paymentStatus = 'pending',
  int totalPaise = 49000,
  String? deliveryStaffId = 'drv-1',
}) {
  return DeliveryOrder(
    id: id,
    number: number,
    status: status,
    deliveryStatus: deliveryStatus,
    deliveryStaffId: deliveryStaffId,
    customerName: 'Ananya Rao',
    customerPhone: '+919876543210',
    address: '88 Koramangala 4th Block',
    city: 'Bengaluru',
    pincode: '560034',
    hasCoordinates: true,
    latitude: 12.9352,
    longitude: 77.6245,
    storeName: 'Taza Fresh Mart',
    storeAddress: '12th Main Indiranagar',
    storeLat: 12.9784,
    storeLng: 77.6408,
    storeHasCoordinates: true,
    totalPaise: totalPaise,
    deliveryFeePaise: 4500,
    earningPaise: 4500,
    paymentMethod: paymentMethod,
    paymentStatus: paymentStatus,
    distanceKm: 3.1,
    etaMinutes: 12,
    itemsCount: 2,
    lines: const [
      DeliveryOrderLine(
        name: 'Fresh Tender Coconut',
        qty: 2,
        unitPricePaise: 24500,
        totalPaise: 49000,
      ),
    ],
  );
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() async {
    DriverToast.clearAll();
    SharedPreferences.setMockInitialValues({});
    await DriverPushService.instance.resetForTesting();
    DriverObservability.resetForTesting();
  });

  tearDown(() async {
    DriverToast.clearAll();
    await DriverPushService.instance.resetForTesting();
  });

  // ---------------------------------------------------------------------------
  // F-06: SECURE TOKEN STORAGE (ZERO PLAINTEXT IN SHARED_PREFERENCES)
  // ---------------------------------------------------------------------------
  group('F-06: Secure Token Storage & Legacy Migration', () {
    test('login stores token strictly in SecureTokenStore and NEVER writes plaintext to SharedPreferences', () async {
      final tokenStore = InMemorySecureTokenStore();
      final api = FakeDriverApiClient();
      final state = DriverState(
        apiClient: api,
        locationService: FakeLocationService(),
        tokenStore: tokenStore,
        enableTimers: false,
      );
      addTearDown(state.dispose);

      await state.initialize();
      final ok = await state.loginEmailPassword(
        email: 'arjun@taza.store',
        password: 'secret123',
      );
      expect(ok, isTrue);

      final prefs = await SharedPreferences.getInstance();
      expect(prefs.getString('selfx_driver_token_v1'), isNull);
      expect(
        await tokenStore.read('selfx_driver_token_v1'),
        'tok_driver_email_valid',
      );
    });

    test('initialize migrates legacy plaintext SharedPreferences token into SecureTokenStore and deletes plaintext key', () async {
      SharedPreferences.setMockInitialValues({
        'selfx_driver_token_v1': 'tok_legacy_plaintext',
      });
      final tokenStore = InMemorySecureTokenStore();
      final api = FakeDriverApiClient();
      final state = DriverState(
        apiClient: api,
        locationService: FakeLocationService(),
        tokenStore: tokenStore,
        enableTimers: false,
      );
      addTearDown(state.dispose);

      await state.initialize();

      expect(state.isAuthenticated, isTrue);
      expect(
        await tokenStore.read('selfx_driver_token_v1'),
        'tok_legacy_plaintext',
      );
      final prefs = await SharedPreferences.getInstance();
      expect(prefs.getString('selfx_driver_token_v1'), isNull);
    });
  });

  // ---------------------------------------------------------------------------
  // F-07: SERVER URL SWITCHER SECURITY GATE, HTTPS ENFORCEMENT & LOGOUT WIPE
  // ---------------------------------------------------------------------------
  group('F-07: Server URL Switcher Hardening', () {
    test('enforces https:// in release mode and wipes session before switching hosts', () async {
      final tokenStore = InMemorySecureTokenStore();
      await tokenStore.write('selfx_driver_token_v1', 'tok_live_secret');
      final api = FakeDriverApiClient();
      final state = DriverState(
        apiClient: api,
        locationService: FakeLocationService(),
        tokenStore: tokenStore,
        enableTimers: false,
        allowServerSwitchOverride: true,
        requireHttpsOverride: true,
        defaultBaseUrl: 'https://retail.sirixo.com',
      );
      addTearDown(state.dispose);
      await state.initialize();
      expect(state.isAuthenticated, isTrue);

      // Plain http:// must be rejected in release mode
      final rejected = await state.updateServerConfig(
        baseUrl: 'http://evil.attacker.test',
      );
      expect(rejected, isFalse);
      expect(state.serverBaseUrl, 'https://retail.sirixo.com');
      expect(state.isAuthenticated, isTrue);

      // Valid https:// host change must force logout + token wipe BEFORE switching host
      final switched = await state.updateServerConfig(
        baseUrl: 'https://staging.sirixo.com',
      );
      expect(switched, isTrue);
      expect(state.isAuthenticated, isFalse);
      expect(api.token, isNull);
      expect(await tokenStore.read('selfx_driver_token_v1'), isNull);
      expect(state.serverBaseUrl, 'https://staging.sirixo.com');
    });

    testWidgets('hides Server URL switcher on Login and Account when disabled in release', (tester) async {
      final api = FakeDriverApiClient();
      final state = DriverState(
        apiClient: api,
        locationService: FakeLocationService(),
        tokenStore: InMemorySecureTokenStore(),
        enableTimers: false,
        allowServerSwitchOverride: false,
      );
      addTearDown(state.dispose);
      await state.initialize();

      await tester.pumpWidget(
        DriverApp(initialState: state, autoInitialize: false),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('server_config_chip')), findsNothing);

      // Sign in and check Account tab
      await state.loginEmailPassword(
        email: 'arjun@taza.store',
        password: 'secret123',
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('nav_tab_account')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('account_server_config_btn')), findsNothing);
    });
  });

  // ---------------------------------------------------------------------------
  // F-18: STALE-TOKEN 401 REFRESH RACE PROTECTION & EXEMPT ENDPOINTS
  // ---------------------------------------------------------------------------
  group('F-18: Stale-Token 401 Race & Recursive Logout Protection', () {
    test('ignores stale-token 401 after refresh succeeds and exempts /push-tokens & /logout', () async {
      final staleRequestCompleter = Completer<void>();
      var unauthorizedCount = 0;

      final dio = Dio();
      dio.httpClientAdapter = _MockHttpAdapter((options) async {
        if (options.path == '/driver-pwa/feed') {
          if (options.headers['X-Driver-Token'] == 'tok_old') {
            await staleRequestCompleter.future;
            return _jsonResponse(
              {'error': {'code': 'auth.unauthorized', 'message': 'Expired'}},
              statusCode: 401,
            );
          }
          return _jsonResponse(
            {'error': {'code': 'auth.unauthorized', 'message': 'Revoked'}},
            statusCode: 401,
          );
        }
        if (options.path == '/driver-pwa/token/refresh') {
          return _jsonResponse({
            'data': {'driver_token': 'tok_new'},
          });
        }
        if (options.path == '/driver-pwa/push-tokens' ||
            options.path == '/driver-pwa/logout') {
          return _jsonResponse(
            {'error': {'code': 'auth.unauthorized', 'message': 'Expired'}},
            statusCode: 401,
          );
        }
        return _jsonResponse({'data': {}});
      });

      final client = DioDriverApiClient(
        baseUrl: 'https://retail.sirixo.com',
        token: 'tok_old',
        dio: dio,
        onUnauthorized: () => unauthorizedCount += 1,
      );

      // 1. Fire background feed request carrying tok_old
      final staleFeedFuture = client.getFeed();

      // 2. Refresh succeeds and rotates active token to tok_new before stale request returns 401
      final refreshed = await client.refreshToken();
      expect(refreshed, 'tok_new');
      expect(client.token, 'tok_new');

      // 3. Release stale 401 response -> MUST NOT fire onUnauthorized!
      staleRequestCompleter.complete();
      await expectLater(staleFeedFuture, throwsA(isA<DriverApiException>()));
      expect(unauthorizedCount, 0);

      // 4. 401 on /push-tokens and /logout MUST NOT fire onUnauthorized (no recursive loop!)
      await expectLater(
        client.unregisterPushToken(token: 'fcm_123'),
        throwsA(isA<DriverApiException>()),
      );
      await expectLater(
        client.registerPushToken(token: 'fcm_123', platform: 'android'),
        throwsA(isA<DriverApiException>()),
      );
      expect(unauthorizedCount, 0);

      // 5. Real 401 matching current active token on /driver-pwa/feed DOES fire onUnauthorized!
      await expectLater(client.getFeed(), throwsA(isA<DriverApiException>()));
      expect(unauthorizedCount, 1);

      // 6. 401 on /logout MUST NOT fire onUnauthorized
      await expectLater(client.logout(), throwsA(isA<DriverApiException>()));
      expect(unauthorizedCount, 1);
    });

    testWidgets('forced logout pops pushed OrderExecutionScreen cleanly', (tester) async {
      tester.view.physicalSize = const Size(430, 932);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(() {
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
      });

      final order = _buildTestOrder(id: 'ord-push-pop');
      final tokenStore = InMemorySecureTokenStore();
      await tokenStore.write('selfx_driver_token_v1', 'tok_active');
      final api = FakeDriverApiClient(activeOrders: [order]);
      final state = DriverState(
        apiClient: api,
        locationService: FakeLocationService(),
        tokenStore: tokenStore,
        enableTimers: false,
      );
      addTearDown(state.dispose);
      await state.initialize();

      await tester.pumpWidget(
        DriverApp(initialState: state, autoInitialize: false),
      );
      await tester.pumpAndSettle();

      // Push OrderExecutionScreen onto root Navigator
      await tester.tap(find.byKey(const Key('dispatch_details_btn')));
      await tester.pumpAndSettle();
      expect(find.byType(OrderExecutionScreen), findsOneWidget);

      // Simulate 401 forced logout while OrderExecutionScreen is pushed
      api.onUnauthorized?.call();
      await tester.pumpAndSettle();

      expect(state.isAuthenticated, isFalse);
      expect(find.byType(OrderExecutionScreen), findsNothing);
      expect(find.byKey(const Key('tab_mobile_otp')), findsOneWidget);
    });
  });

  // ---------------------------------------------------------------------------
  // F-19 & F-36: ATOMIC OFFLINE QUEUE FLUSH, IDEMPOTENCY-KEY & LOGOUT WIPE
  // ---------------------------------------------------------------------------
  group('F-19 & F-36: Atomic Offline Queue, Idempotency-Key & Logout Wipe', () {
    test('concurrent enqueue mid-flush survives atomic flush and replays stable Idempotency-Key', () async {
      final queue = OfflineQueueStore(storageKey: 'test_atomic_flush_v1');
      await queue.load();

      late DriverState state;
      final api = _MidFlushEnqueueApiClient(
        onFirstStatusFlush: () async {
          // Enqueue a brand-new action while act-1 is in flight!
          await queue.enqueue(
            const QueuedAction(
              id: 'act-added-mid-flush',
              kind: 'location',
              payload: {'lat': 12.98, 'lng': 77.61},
              createdAt: '2026-12-19T10:05:00Z',
            ),
          );
        },
      );

      final tokenStore = InMemorySecureTokenStore();
      await tokenStore.write('selfx_driver_token_v1', 'tok_active');
      state = DriverState(
        apiClient: api,
        locationService: FakeLocationService(),
        offlineQueue: queue,
        tokenStore: tokenStore,
        enableTimers: false,
      );
      addTearDown(state.dispose);
      await state.initialize();

      await queue.enqueue(
        const QueuedAction(
          id: '11111111-2222-4333-8444-555555555555',
          kind: 'order_status',
          payload: {'order_id': 'ord-1', 'status': 'out_for_delivery'},
          createdAt: '2026-12-19T10:00:00Z',
        ),
      );
      await queue.enqueue(
        const QueuedAction(
          id: '66666666-7777-4888-8999-aaaaaaaaaaaa',
          kind: 'order_status',
          payload: {'order_id': 'ord-1', 'status': 'arrived'},
          createdAt: '2026-12-19T10:01:00Z',
        ),
      );

      final flushed = await state.flushOfflineQueue(silent: true);
      expect(flushed, 2);
      // Both original actions received their exact UUID as Idempotency-Key
      expect(api.capturedIdempotencyKeys, [
        '11111111-2222-4333-8444-555555555555',
        '66666666-7777-4888-8999-aaaaaaaaaaaa',
      ]);
      // Action enqueued mid-flush MUST survive!
      expect(queue.length, 1);
      expect(queue.items.first.id, 'act-added-mid-flush');

      // Verify persisted copy in SharedPreferences also retains it
      final reloaded = OfflineQueueStore(storageKey: 'test_atomic_flush_v1');
      await reloaded.load();
      expect(reloaded.length, 1);
      expect(reloaded.items.first.id, 'act-added-mid-flush');
    });

    test('DioDriverApiClient attaches Idempotency-Key header and optimize:false on directions', () async {
      final capturedHeaders = <String, dynamic>{};
      Map<String, dynamic>? directionsPayload;

      final dio = Dio();
      dio.httpClientAdapter = _MockHttpAdapter((options) async {
        if (options.path.contains('/status')) {
          capturedHeaders.addAll(options.headers);
          return _jsonResponse({'data': {'ok': true}});
        }
        if (options.path == '/driver-pwa/directions') {
          directionsPayload = Map<String, dynamic>.from(options.data as Map);
          return _jsonResponse({
            'data': {
              'polyline': '',
              'total_distance_km': 2.5,
              'total_duration_minutes': 10,
            },
          });
        }
        return _jsonResponse({'data': {}});
      });

      final client = DioDriverApiClient(
        baseUrl: 'https://retail.sirixo.com',
        token: 'tok_live',
        dio: dio,
      );

      await client.updateOrderStatus(
        'ord-1',
        status: 'arrived',
        idempotencyKey: 'idem-uuid-001',
      );
      expect(capturedHeaders['Idempotency-Key'], 'idem-uuid-001');

      await client.getDirections(
        originLat: 12.97,
        originLng: 77.59,
        stops: const [
          RoutePoint(lat: 12.98, lng: 77.64),
          RoutePoint(lat: 12.93, lng: 77.62),
        ],
      );
      expect(directionsPayload?['optimize'], isFalse);
    });

    test('F-36: logout wipes OfflineQueueStore and all cached orders/ledger/trips', () async {
      final queue = OfflineQueueStore(storageKey: 'test_logout_wipe_v1');
      await queue.load();
      await queue.enqueue(
        const QueuedAction(
          id: 'queued-before-logout',
          kind: 'order_status',
          payload: {'order_id': 'ord-9', 'status': 'arrived'},
          createdAt: '2026-12-19T10:00:00Z',
        ),
      );
      final tokenStore = InMemorySecureTokenStore();
      await tokenStore.write('selfx_driver_token_v1', 'tok_driver_a');
      final api = FakeDriverApiClient(
        activeOrders: [_buildTestOrder()],
      );
      api.simulateOffline = true;
      final state = DriverState(
        apiClient: api,
        locationService: FakeLocationService(),
        offlineQueue: queue,
        tokenStore: tokenStore,
        enableTimers: false,
      );
      addTearDown(state.dispose);
      await state.initialize();
      expect(state.queuedActionsCount, 1);

      api.simulateOffline = false;
      await state.logout(showToast: false);

      expect(state.isAuthenticated, isFalse);
      expect(state.queuedActionsCount, 0);
      expect(state.activeOrders, isEmpty);
      expect(state.incomingOffers, isEmpty);
      expect(state.ledgerPage.items, isEmpty);
      expect(state.fleetTrips, isEmpty);
      expect(await tokenStore.read('selfx_driver_token_v1'), isNull);

      final reloaded = OfflineQueueStore(storageKey: 'test_logout_wipe_v1');
      await reloaded.load();
      expect(reloaded.isEmpty, isTrue);
    });
  });

  // ---------------------------------------------------------------------------
  // F-05: DRIVER COD UI ALIGNMENT (PAID COD VS UNPAID COD)
  // ---------------------------------------------------------------------------
  group('F-05: Driver COD vs Already-Paid COD Alignment', () {
    testWidgets('already-paid COD (succeeded) skips COD checkbox and omits cod_collected_paise', (tester) async {
      final paidCod = _buildTestOrder(
        id: 'ord-cod-paid',
        paymentMethod: 'cod',
        paymentStatus: 'succeeded',
        totalPaise: 54000,
      );
      expect(paidCod.isCod, isTrue);
      expect(paidCod.isPaid, isTrue);
      expect(paidCod.needsCodCollection, isFalse);

      final tokenStore = InMemorySecureTokenStore();
      await tokenStore.write('selfx_driver_token_v1', 'tok_active');
      final api = FakeDriverApiClient(activeOrders: [paidCod]);
      final state = DriverState(
        apiClient: api,
        locationService: FakeLocationService(),
        tokenStore: tokenStore,
        enableTimers: false,
      );
      addTearDown(state.dispose);
      await state.initialize();

      await tester.pumpWidget(
        MaterialApp(
          theme: DriverTheme.light(),
          builder: (_, child) => DriverToastHost(child: child!),
          home: OrderExecutionScreen(state: state, orderId: 'ord-cod-paid'),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.textContaining('COD Already Paid'), findsOneWidget);
      await tester.tap(find.byKey(const Key('open_handover_sheet_btn')));
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('handover_cod_alert_box')), findsNothing);
      expect(find.byKey(const Key('handover_prepaid_banner')), findsOneWidget);

      await tester.enterText(
        find.byKey(const Key('handover_otp_input')),
        '482910',
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('confirm_handover_btn')));
      await tester.pumpAndSettle();

      expect(api.lastCodCollectedPaise, isNull);
      expect(state.completedOrders.first.id, 'ord-cod-paid');
    });
  });

  // ---------------------------------------------------------------------------
  // F-24: BACKGROUND GPS POSITION STREAM & CLEAN CANCELLATION
  // ---------------------------------------------------------------------------
  group('F-24: Background GPS Stream Lifecycle & Throttle', () {
    test('subscribes to position stream on duty, throttles rapid pings, and cancels when Offline', () async {
      final loc = _StreamingLocationService();
      addTearDown(loc.dispose);

      final tokenStore = InMemorySecureTokenStore();
      await tokenStore.write('selfx_driver_token_v1', 'tok_active');
      final api = FakeDriverApiClient();
      final state = DriverState(
        apiClient: api,
        locationService: loc,
        tokenStore: tokenStore,
        enableTimers: true,
      );
      addTearDown(state.dispose);

      await state.initialize();
      expect(loc.listenerAttached, isTrue);
      expect(state.isLocationStreamActive, isTrue);

      // Push two rapid GPS fixes within 10s throttle window -> only 1 API call!
      loc.controller.add(DriverLocationFix(
        lat: 12.9711,
        lng: 77.5941,
        recordedAt: DateTime.now(),
      ));
      await Future<void>.delayed(const Duration(milliseconds: 20));
      loc.controller.add(DriverLocationFix(
        lat: 12.9715,
        lng: 77.5945,
        recordedAt: DateTime.now(),
      ));
      await Future<void>.delayed(const Duration(milliseconds: 20));
      expect(api.locationPostCount, 1);
      expect(state.lastLocationFix?.lat, closeTo(12.9715, 0.0001));

      // Going Offline cancels background location stream cleanly!
      await state.toggleDutyOnline(false);
      await Future<void>.delayed(const Duration(milliseconds: 20));
      expect(loc.listenerCancelled, isTrue);
      expect(state.isLocationStreamActive, isFalse);
    });
  });

  // ---------------------------------------------------------------------------
  // F-30: UTC -> LOCAL TIMESTAMP NORMALIZATION
  // ---------------------------------------------------------------------------
  group('F-30: parseServerDateTime UTC to Local Conversion', () {
    test('normalizes offset-less DB timestamps as UTC matching explicit Z and +05:30 instants', () {
      final sqlNaive = parseServerDateTime('2026-12-19 08:15:00');
      final isoNaive = parseServerDateTime('2026-12-19T08:15:00');
      final utcExplicit = parseServerDateTime('2026-12-19T08:15:00Z');
      final istExplicit = parseServerDateTime('2026-12-19T13:45:00+05:30');

      expect(sqlNaive, isNotNull);
      expect(isoNaive, isNotNull);
      expect(utcExplicit, isNotNull);
      expect(istExplicit, isNotNull);

      expect(sqlNaive!.isUtc, isFalse);
      expect(sqlNaive.toUtc(), DateTime.utc(2026, 12, 19, 8, 15, 0));
      expect(isoNaive!.toUtc(), sqlNaive.toUtc());
      expect(utcExplicit!.toUtc(), sqlNaive.toUtc());
      expect(istExplicit!.toUtc(), sqlNaive.toUtc());

      expect(parseServerDateTime(''), isNull);
      expect(parseServerDateTime(null), isNull);
    });
  });

  // ---------------------------------------------------------------------------
  // F-31: PUSH BACKEND TYPE ALIGNMENT & COLD-START COMPLETER
  // ---------------------------------------------------------------------------
  group('F-31: Push Type Alignment & Completer Safety', () {
    test('matches all backend push type strings and aliases', () {
      for (final type in [
        'new_offer',
        'order_assigned',
        'delivery.order_ready',
        'delivery.assigned',
        'delivery_offer',
      ]) {
        expect(
          DriverPushService.isOfferOrAssignmentPayload({'type': type}),
          isTrue,
          reason: 'Expected offer/assignment match for $type',
        );
      }
      expect(
        DriverPushService.isOrderCancelledPayload({'type': 'order_cancelled'}),
        isTrue,
      );
      expect(
        DriverPushService.isChatMessagePayload({'type': 'chat_message'}),
        isTrue,
      );
      expect(
        DriverPushService.isChatMessagePayload({'type': 'delivery.chat'}),
        isTrue,
      );
      expect(
        DriverPushService.isFleetTripPayload({'type': 'fleet_trip_assigned'}),
        isTrue,
      );
      expect(
        DriverPushService.isFleetTripPayload({'type': 'fleet.trip_assigned'}),
        isTrue,
      );
    });

    test('concurrent initialize() calls share one Completer safely', () async {
      final results = await Future.wait([
        DriverPushService.instance.initialize(),
        DriverPushService.instance.initialize(),
        DriverPushService.instance.initialize(),
      ]);
      expect(results, [false, false, false]);
      expect(DriverPushService.instance.isInitialized, isTrue);
    });
  });

  // ---------------------------------------------------------------------------
  // F-38: CRASH OBSERVABILITY PII SCRUBBING
  // ---------------------------------------------------------------------------
  group('F-38: DriverObservability PII & Token Scrubbing', () {
    test('redacts tokens, emails, phone numbers, and sensitive map keys', () {
      final scrubbed = DriverObservability.scrubString(
        'Failed X-Driver-Token: secret_drv_99 Bearer eyJhbGciOi.abc '
        'for arjun@taza.store +919876543210 ?token=xyz123',
      );
      expect(scrubbed, isNot(contains('secret_drv_99')));
      expect(scrubbed, isNot(contains('eyJhbGciOi')));
      expect(scrubbed, isNot(contains('arjun@taza.store')));
      expect(scrubbed, isNot(contains('9876543210')));
      expect(scrubbed, isNot(contains('xyz123')));

      final safeMap = DriverObservability.scrubMap({
        'otp': '482910',
        'password': 'secret',
        'order_id': 'ord-42',
      });
      expect(safeMap['otp'], '[REDACTED]');
      expect(safeMap['password'], '[REDACTED]');
      expect(safeMap['order_id'], 'ord-42');
    });
  });

  // ---------------------------------------------------------------------------
  // F-39: MATERIAL_APP DOES NOT REBUILD ON FEED/GPS POLLS
  // ---------------------------------------------------------------------------
  group('F-39: Scoped Root Theme Rebuilds', () {
    testWidgets('MaterialApp themeMode listenable ignores feed & GPS ticks and fires only on darkMode toggle', (tester) async {
      final tokenStore = InMemorySecureTokenStore();
      await tokenStore.write('selfx_driver_token_v1', 'tok_active');
      final api = FakeDriverApiClient();
      final state = DriverState(
        apiClient: api,
        locationService: FakeLocationService(),
        tokenStore: tokenStore,
        enableTimers: false,
      );
      addTearDown(state.dispose);
      await state.initialize();

      var themeNotifications = 0;
      state.themeModeListenable.addListener(() => themeNotifications += 1);

      await tester.pumpWidget(
        DriverApp(initialState: state, autoInitialize: false),
      );
      await tester.pumpAndSettle();

      await state.refreshFeed(silent: true);
      await state.sendLocationHeartbeatNow(silent: true);
      await tester.pump();
      expect(themeNotifications, 0);

      await state.setDarkMode(true);
      await tester.pump();
      expect(themeNotifications, 1);
    });
  });

  // ---------------------------------------------------------------------------
  // F-41 & F-57: LEDGER PAGINATION, NEGATIVE ADJUSTMENT, FLEET SYNC & UX POLISH
  // ---------------------------------------------------------------------------
  group('F-41, F-51 & F-57: Pagination, Fleet Sync, Settings Toggles & UX Polish', () {
    testWidgets('Ledger page 2+ Load More appends entries and formats negative adjustment cleanly (-₹50)', (tester) async {
      tester.view.physicalSize = const Size(430, 932);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(() {
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
      });

      expect(
        formatSignedLedgerAmount(const LedgerEntry(
          id: 'adj',
          entryType: 'adjustment',
          amountPaise: -5000,
        )),
        '-₹50',
      );

      final api = _PaginatedLedgerApiClient();
      final tokenStore = InMemorySecureTokenStore();
      await tokenStore.write('selfx_driver_token_v1', 'tok_active');
      final state = DriverState(
        apiClient: api,
        locationService: FakeLocationService(),
        tokenStore: tokenStore,
        enableTimers: false,
      );
      addTearDown(state.dispose);
      await state.initialize();

      await tester.pumpWidget(
        DriverApp(initialState: state, autoInitialize: false),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('nav_tab_earnings')));
      await tester.pumpAndSettle();

      final scroll = find
          .descendant(
            of: find.byType(EarningsCodScreen),
            matching: find.byType(Scrollable),
          )
          .first;

      await tester.scrollUntilVisible(
        find.byKey(const Key('ledger_load_more_btn')),
        120,
        scrollable: scroll,
      );
      await tester.pumpAndSettle();
      expect(find.text('-₹50'), findsOneWidget);
      expect(find.text('+-₹50'), findsNothing);
      expect(find.byKey(const Key('ledger_entry_p1-1')), findsOneWidget);

      // If not yet auto-loaded at bottom edge, tap the explicit Load More button.
      if (find.byKey(const Key('ledger_load_more_btn')).evaluate().isNotEmpty) {
        await tester.tap(find.byKey(const Key('ledger_load_more_btn')));
        await tester.pumpAndSettle();
      }

      expect(api.requestedPages, contains(2));
      expect(find.byKey(const Key('ledger_entry_p1-1')), findsOneWidget);
      expect(find.byKey(const Key('ledger_entry_p2-1')), findsOneWidget);
      expect(find.byKey(const Key('ledger_load_more_btn')), findsNothing);
    });

    test('F-41: updateFleetStopStatus applies full server-returned trip immediately', () async {
      final dio = Dio();
      dio.httpClientAdapter = _MockHttpAdapter((options) async {
        if (options.path.contains('/stops/stop-1/status')) {
          return _jsonResponse({
            'data': {
              'stop': {
                'id': 'stop-1',
                'trip_id': 'trip-9',
                'sequence': 1,
                'stop_type': 'hub_pickup',
                'label': 'Hub A',
                'status': 'completed',
              },
              'trip': {
                'id': 'trip-9',
                'trip_number': 'FLT-909',
                'trip_kind': 'mixed',
                'status': 'in_transit',
                'remaining_distance_km': 4.5,
                'stops': [
                  {
                    'id': 'stop-1',
                    'trip_id': 'trip-9',
                    'sequence': 1,
                    'stop_type': 'hub_pickup',
                    'label': 'Hub A',
                    'status': 'completed',
                  },
                  {
                    'id': 'stop-2',
                    'trip_id': 'trip-9',
                    'sequence': 2,
                    'stop_type': 'branch_transfer',
                    'label': 'Branch B',
                    'status': 'en_route',
                  },
                ],
              },
            },
          });
        }
        return _jsonResponse({'data': {}});
      });

      final client = DioDriverApiClient(
        baseUrl: 'https://retail.sirixo.com',
        token: 'tok_live',
        dio: dio,
      );
      final result = await client.updateFleetStopStatus(
        'trip-9',
        'stop-1',
        status: 'completed',
        idempotencyKey: 'fleet-idem-1',
      );
      expect(result.stop.status, 'completed');
      expect(result.trip, isNotNull);
      expect(result.trip!.remainingDistanceKm, closeTo(4.5, 0.01));
      expect(result.trip!.stops[1].status, 'en_route');
    });

    testWidgets('F-57: IncomingOfferOverlay pauses countdown while isBusy is true', (tester) async {
      var declined = false;
      final offer = _buildTestOrder(
        id: 'off-busy',
        status: 'ready',
        deliveryStatus: 'unassigned',
        deliveryStaffId: null,
      );

      await tester.pumpWidget(
        MaterialApp(
          theme: DriverTheme.light(),
          home: IncomingOfferOverlay(
            order: offer,
            durationSeconds: 2,
            isBusy: true,
            onAccept: () {},
            onDecline: () => declined = true,
          ),
        ),
      );

      expect(find.text('2s'), findsOneWidget);
      await tester.pump(const Duration(seconds: 5));
      expect(find.text('2s'), findsOneWidget);
      expect(declined, isFalse);
    });

    testWidgets('F-57: CustomerChatSheet preserves typed draft on send failure and clears only on success', (tester) async {
      final order = _buildTestOrder(id: 'ord-1');
      final api = _FailingChatApiClient(activeOrders: [order]);
      final tokenStore = InMemorySecureTokenStore();
      await tokenStore.write('selfx_driver_token_v1', 'tok_active');
      final state = DriverState(
        apiClient: api,
        locationService: FakeLocationService(),
        tokenStore: tokenStore,
        enableTimers: false,
      );
      addTearDown(state.dispose);
      await state.initialize();

      await tester.pumpWidget(
        MaterialApp(
          theme: DriverTheme.light(),
          builder: (_, child) => DriverToastHost(child: child!),
          home: Scaffold(
            body: CustomerChatSheet(state: state, order: order),
          ),
        ),
      );
      await tester.pumpAndSettle();

      await tester.enterText(
        find.byKey(const Key('chat_message_input')),
        'Reached apartment main gate',
      );
      await tester.tap(find.byKey(const Key('chat_send_btn')));
      await tester.pumpAndSettle();

      // Send failed -> draft MUST remain intact!
      final tfAfterFail = tester.widget<TextField>(
        find.byKey(const Key('chat_message_input')),
      );
      expect(tfAfterFail.controller!.text, 'Reached apartment main gate');

      // Now allow send to succeed -> draft clears cleanly!
      api.failSend = false;
      await tester.tap(find.byKey(const Key('chat_send_btn')));
      await tester.pumpAndSettle();
      final tfAfterSuccess = tester.widget<TextField>(
        find.byKey(const Key('chat_message_input')),
      );
      expect(tfAfterSuccess.controller!.text, isEmpty);
    });

    testWidgets('F-57: Fleet CTA on empty Dispatch opens Orders tab directly on Fleet Trips filter', (tester) async {
      tester.view.physicalSize = const Size(430, 932);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(() {
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
      });

      final api = FakeDriverApiClient(
        fleetTrips: const [
          FleetTrip(
            id: 'trip-nav-1',
            tripNumber: 'FLT-404',
            tripKind: 'branch_replenishment',
            status: 'in_transit',
            stops: [],
          ),
        ],
      );
      final tokenStore = InMemorySecureTokenStore();
      await tokenStore.write('selfx_driver_token_v1', 'tok_active');
      final state = DriverState(
        apiClient: api,
        locationService: FakeLocationService(),
        tokenStore: tokenStore,
        enableTimers: false,
      );
      addTearDown(state.dispose);
      await state.initialize();

      await tester.pumpWidget(
        DriverApp(initialState: state, autoInitialize: false),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('empty_open_fleet_trips_btn')));
      await tester.pumpAndSettle();

      // Fleet trip card is immediately visible because Fleet filter was selected!
      expect(find.byKey(const Key('fleet_trip_card_trip-nav-1')), findsOneWidget);

      // Opening the trip with empty stops renders the empty stops state cleanly
      await tester.tap(find.byKey(const Key('fleet_trip_card_trip-nav-1')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('fleet_empty_stops_card')), findsOneWidget);
    });

    test('F-51: disabling New Order Offer Alerts suppresses auto-popping offer overlay', () async {
      final offer = _buildTestOrder(
        id: 'off-suppressed',
        status: 'ready',
        deliveryStatus: 'unassigned',
        deliveryStaffId: null,
      );
      final api = FakeDriverApiClient(
        driver: const DriverProfile(
          id: 'drv-1',
          userId: 'usr-1',
          name: 'Arjun Verma',
          isOnline: true,
          notifyNewOrder: false,
        ),
        incomingOffers: [offer],
      );
      final tokenStore = InMemorySecureTokenStore();
      await tokenStore.write('selfx_driver_token_v1', 'tok_active');
      final state = DriverState(
        apiClient: api,
        locationService: FakeLocationService(),
        tokenStore: tokenStore,
        enableTimers: false,
      );
      addTearDown(state.dispose);
      await state.initialize();

      expect(state.incomingOffers.length, 1);
      expect(state.activeOfferAlert, isNull);
    });
  });

  // ---------------------------------------------------------------------------
  // F-47: 360dp COMPACT PHONE LAYOUT OVERFLOW TESTS
  // ---------------------------------------------------------------------------
  group('F-47: 360dp Compact Phone Layout Tests', () {
    void use360Phone(WidgetTester tester) {
      tester.view.physicalSize = const Size(360, 640);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(() {
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
      });
    }

    testWidgets('Login screen renders cleanly at 360x640dp with zero overflow', (tester) async {
      use360Phone(tester);
      final api = FakeDriverApiClient();
      final state = DriverState(
        apiClient: api,
        locationService: FakeLocationService(),
        tokenStore: InMemorySecureTokenStore(),
        enableTimers: false,
      );
      addTearDown(state.dispose);
      await state.initialize();

      await tester.pumpWidget(
        DriverApp(initialState: state, autoInitialize: false),
      );
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
    });

    testWidgets('All 4 shell tabs, OrderExecutionScreen & FleetTripRunnerScreen render cleanly at 360x640dp', (tester) async {
      use360Phone(tester);
      final order = _buildTestOrder(id: 'ord-360');
      const trip = FleetTrip(
        id: 'trip-360',
        tripNumber: 'FLT-360',
        tripKind: 'mixed',
        status: 'in_transit',
        stops: [
          FleetTripStop(
            id: 's1',
            tripId: 'trip-360',
            sequence: 1,
            stopType: 'hub_pickup',
            label: 'Central Cold Storage Hub',
            address: 'Peenya Industrial Area, Bengaluru',
            status: 'en_route',
          ),
          FleetTripStop(
            id: 's2',
            tripId: 'trip-360',
            sequence: 2,
            stopType: 'branch_transfer',
            label: 'Indiranagar Store',
            address: '100ft Rd, Indiranagar',
            status: 'arrived',
          ),
        ],
      );
      final api = FakeDriverApiClient(
        activeOrders: [order],
        fleetTrips: [trip],
      );
      final tokenStore = InMemorySecureTokenStore();
      await tokenStore.write('selfx_driver_token_v1', 'tok_active');
      final state = DriverState(
        apiClient: api,
        locationService: FakeLocationService(),
        tokenStore: tokenStore,
        enableTimers: false,
      );
      addTearDown(state.dispose);
      await state.initialize();

      await tester.pumpWidget(
        DriverApp(initialState: state, autoInitialize: false),
      );
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);

      for (final tabKey in [
        'nav_tab_orders',
        'nav_tab_earnings',
        'nav_tab_account',
        'nav_tab_dispatch',
      ]) {
        await tester.tap(find.byKey(Key(tabKey)));
        await tester.pumpAndSettle();
        final ex = tester.takeException();
        expect(
          ex,
          isNull,
          reason: 'Overflow on $tabKey: ${ex is FlutterError ? ex.toStringDeep() : ex}',
        );
      }

      // Open OrderExecutionScreen at 360dp
      await tester.ensureVisible(find.byKey(const Key('dispatch_details_btn')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('dispatch_details_btn')));
      await tester.pumpAndSettle();
      expect(find.byType(OrderExecutionScreen), findsOneWidget);
      expect(tester.takeException(), isNull);

      // Render FleetTripRunnerScreen at 360dp with en_route & arrived chips
      await tester.pumpWidget(
        MaterialApp(
          theme: DriverTheme.light(),
          builder: (_, child) => DriverToastHost(child: child!),
          home: FleetTripRunnerScreen(state: state, tripId: 'trip-360'),
        ),
      );
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(find.text('EN ROUTE'), 180);
      expect(find.text('EN ROUTE'), findsOneWidget);
      await tester.scrollUntilVisible(find.text('ARRIVED'), 180);
      expect(find.text('ARRIVED'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  });
}
