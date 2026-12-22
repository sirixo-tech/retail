import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:driver_app/core/driver_push_service.dart';
import 'package:driver_app/core/models.dart';
import 'package:driver_app/features/offers/incoming_offer_overlay.dart';
import 'package:driver_app/features/orders/order_execution_screen.dart';
import 'package:driver_app/main.dart';
import 'package:driver_app/state/driver_state.dart';
import 'package:driver_app/widgets/driver_toast.dart';

import 'driver_app_test.dart';

class _TrackingDriverApiClient extends FakeDriverApiClient {
  _TrackingDriverApiClient({
    super.activeOrders,
  });

  final List<({String token, String platform, List<String>? topics})>
      registeredPushTokens = [];
  final List<String> unregisteredPushTokens = [];
  int feedFetchCount = 0;

  @override
  Future<DriverFeed> getFeed() async {
    feedFetchCount += 1;
    return super.getFeed();
  }

  @override
  Future<void> registerPushToken({
    required String token,
    required String platform,
    List<String>? topics,
  }) async {
    registeredPushTokens.add(
      (token: token, platform: platform, topics: topics),
    );
  }

  @override
  Future<void> unregisterPushToken({required String token}) async {
    unregisteredPushTokens.add(token);
  }
}

DeliveryOrder _sampleOrder({
  required String id,
  required String number,
  required String status,
  String? deliveryStaffId,
}) {
  return DeliveryOrder(
    id: id,
    number: number,
    status: status,
    deliveryStatus: status == 'ready' ? 'unassigned' : 'assigned',
    paymentMethod: 'upi',
    paymentStatus: 'paid',
    totalPaise: 42000,
    deliveryFeePaise: 4500,
    earningPaise: 4500,
    customerName: 'Kavya Menon',
    customerPhone: '+919900112233',
    address: '42 100ft Road, Indiranagar',
    city: 'Bengaluru',
    pincode: '560038',
    hasCoordinates: true,
    latitude: 12.978,
    longitude: 77.641,
    storeName: 'Taza Fresh Mart',
    storeAddress: '12th Main Indiranagar',
    storeLat: 12.971,
    storeLng: 77.595,
    storeHasCoordinates: true,
    deliveryStaffId: deliveryStaffId,
    lines: const [
      DeliveryOrderLine(
        name: 'Organic Apples 1kg',
        qty: 1,
        unitPricePaise: 42000,
        totalPaise: 42000,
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
  });

  tearDown(() async {
    DriverToast.clearAll();
    await DriverPushService.instance.resetForTesting();
  });

  group('DriverPushService (Crash-Safe FCM)', () {
    test('initializes safely in no-op mode without crashing when Firebase is unconfigured', () async {
      final ready = await DriverPushService.instance.initialize();
      expect(ready, isFalse);
      expect(DriverPushService.instance.isInitialized, isTrue);
      expect(DriverPushService.instance.isFirebaseReady, isFalse);

      expect(
        DriverPushService.deliveryOffersChannel.id,
        'selfx_delivery_offers',
      );
      expect(
        DriverPushService.deliveryOffersChannel.importance,
        Importance.max,
      );
      expect(DriverPushService.deliveryOffersChannel.enableVibration, isTrue);
      expect(DriverPushService.deliveryOffersChannel.playSound, isTrue);

      expect(
        DriverPushService.deliveryUpdatesChannel.id,
        'selfx_delivery_updates',
      );
      expect(
        DriverPushService.deliveryUpdatesChannel.importance,
        Importance.high,
      );
    });

    test('registers token on login and unregisters token on logout', () async {
      final api = _TrackingDriverApiClient();
      DriverPushService.instance.setTokenForTesting('fcm_test_driver_tok_12345');

      final state = DriverState(
        apiClient: api,
        locationService: FakeLocationService(),
        enableTimers: false,
        useSecureStorage: false,
      );
      addTearDown(state.dispose);
      await state.initialize();

      final ok = await state.loginEmailPassword(
        email: 'arjun@taza.store',
        password: 'secret123',
      );
      expect(ok, isTrue);
      await Future<void>.delayed(Duration.zero);

      expect(api.registeredPushTokens.length, 1);
      expect(api.registeredPushTokens.first.token, 'fcm_test_driver_tok_12345');
      expect(
        api.registeredPushTokens.first.topics,
        containsAll(['driver_orders', 'driver_chat', 'fleet_trips']),
      );

      await state.logout(showToast: false);
      expect(api.unregisteredPushTokens, ['fcm_test_driver_tok_12345']);
    });

    test('foreground delivery_offer triggers immediate refreshNow() and pops activeOfferAlert', () async {
      SharedPreferences.setMockInitialValues({
        'selfx_driver_token_v1': 'tok_driver_active',
        'selfx_driver_token_issued_ms_v1': DateTime.now().millisecondsSinceEpoch,
      });

      final api = _TrackingDriverApiClient();
      final state = DriverState(
        apiClient: api,
        locationService: FakeLocationService(),
        enableTimers: false,
        useSecureStorage: false,
      );
      addTearDown(state.dispose);
      await state.initialize();

      expect(state.activeOfferAlert, isNull);
      final beforeCount = api.feedFetchCount;

      // Simulate a new offer arriving on backend just as FCM foreground push lands
      api.incomingOffers = [
        _sampleOrder(id: 'ord-offer-99', number: 'ORD-99', status: 'ready'),
      ];

      await DriverPushService.instance.handleForegroundPayload(
        data: const {
          'type': 'delivery_offer',
          'order_id': 'ord-offer-99',
        },
        title: 'New Delivery Offer #ORD-99',
        body: 'Earn ₹45 · 1.2 km pickup',
        showLocalNotification: false,
      );

      expect(api.feedFetchCount, greaterThan(beforeCount));
      expect(state.activeOfferAlert?.id, 'ord-offer-99');
    });

    testWidgets(
      'background/terminated notification tap navigates to Incoming Offer overlay or Active Delivery screen',
      (tester) async {
        SharedPreferences.setMockInitialValues({
          'selfx_driver_token_v1': 'tok_driver_active',
          'selfx_driver_token_issued_ms_v1': DateTime.now().millisecondsSinceEpoch,
        });

        final activeOrder = _sampleOrder(
          id: 'ord-act-77',
          number: 'ORD-77',
          status: 'partner_assigned',
          deliveryStaffId: 'drv-1',
        );
        final api = _TrackingDriverApiClient(activeOrders: [activeOrder]);

        final state = DriverState(
          apiClient: api,
          locationService: FakeLocationService(),
          enableTimers: false,
          useSecureStorage: false,
        );
        addTearDown(state.dispose);
        await state.initialize();

        await tester.pumpWidget(
          DriverApp(initialState: state, autoInitialize: false),
        );
        await tester.pumpAndSettle();

        // Tap active delivery push -> navigates directly to OrderExecutionScreen
        await DriverPushService.instance.handleNotificationTap({
          'type': 'order_assigned',
          'order_id': 'ord-act-77',
        });
        await tester.pumpAndSettle();

        expect(find.byType(OrderExecutionScreen), findsOneWidget);
        expect(find.text('Order #ORD-77'), findsOneWidget);

        // Tap incoming offer push -> pops back and opens IncomingOfferOverlay instantaneously
        api.incomingOffers = [
          _sampleOrder(id: 'ord-offer-88', number: 'ORD-88', status: 'ready'),
        ];
        await DriverPushService.instance.handleNotificationTap({
          'type': 'delivery_offer',
          'order_id': 'ord-offer-88',
        });
        await tester.pump(const Duration(milliseconds: 400));

        expect(state.activeOfferAlert?.id, 'ord-offer-88');
        expect(find.byType(IncomingOfferOverlay), findsOneWidget);

        // Dismiss offer overlay cleanly so countdown timer stops before test teardown
        state.dismissOfferOverlay('ord-offer-88');
        await tester.pumpAndSettle();
      },
    );
  });
}
