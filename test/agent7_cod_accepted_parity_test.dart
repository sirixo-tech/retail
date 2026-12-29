import 'dart:convert';
import 'dart:typed_data';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:user_app/core/models.dart';
import 'package:user_app/core/theme.dart';
import 'package:user_app/core/user_toast.dart';
import 'package:user_app/data/user_api_client.dart';
import 'package:user_app/features/orders/live_tracking_screen.dart';
import 'package:user_app/features/orders/order_celebration_screen.dart';
import 'package:user_app/features/orders/orders_hub_screen.dart';
import 'package:user_app/state/app_state.dart';
import 'user_app_test.dart' show FakeUserApiClient;

class _StaticJsonAdapter implements HttpClientAdapter {
  _StaticJsonAdapter(this._responder);

  final Map<String, dynamic> Function(RequestOptions options) _responder;

  @override
  void close({bool force = false}) {}

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    return ResponseBody.fromString(
      jsonEncode(_responder(options)),
      200,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
      },
    );
  }
}

Widget _wrapApp(AppState state, Widget home) {
  return AppStateScope(
    state: state,
    child: MaterialApp(
      theme: AppTheme.lightTheme(),
      builder: (_, child) =>
          UserToastHost(child: child ?? const SizedBox.shrink()),
      home: home,
    ),
  );
}

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
  });

  group('Q1 Option B — Auto-Confirmed COD Orders Opening at status == accepted', () {
    test('UserApiClient.checkout forwards top-level delivery_otp into accepted COD OrderSummary', () async {
      final dio = Dio(BaseOptions(baseUrl: 'http://127.0.0.1:8000/api/v1'))
        ..httpClientAdapter = _StaticJsonAdapter((_) => {
              'data': {
                'order': {
                  'id': 'ord-cod-1',
                  'number': 'ORD-COD-9901',
                  'status': 'accepted',
                  'payment_method': 'cod',
                  'payment_status': 'pending',
                  'total_paise': 34500,
                  'store_name': 'FreshBasket Indiranagar',
                  'store_slug': 'freshbasket-indiranagar',
                },
                // Top-level delivery_otp outside nested order map
                'delivery_otp': '482910',
              },
            });

      final client = DioUserApiClient(
        baseUrl: 'http://127.0.0.1:8000',
        dio: dio,
      )..setAuthToken('tok-shopper');

      final result = await client.checkout(
        'freshbasket-indiranagar',
        items: const [
          CartItem(
            item: ProductItem(
              id: 'it-1',
              sku: 'MILK-1L',
              name: 'Fresh Milk 1L',
              sellingPricePaise: 6400,
              mrpPaise: 7000,
            ),
            qty: 2,
          ),
        ],
        paymentMethod: 'cod',
        customerName: 'Aarav',
        customerPhone: '9876543210',
        address: const ShopperAddress(
          id: 'addr-1',
          label: 'Home',
          line1: '100ft Rd',
          city: 'Bengaluru',
          pincode: '560038',
        ),
      );

      expect(result.order.status, 'accepted');
      expect(result.order.isAccepted, isTrue);
      expect(result.order.canContactCancelSupport, isTrue);
      expect(result.order.deliveryOtp, '482910');
    });

    testWidgets('OrderCelebrationScreen displays Delivery OTP cleanly for accepted COD order', (tester) async {
      final state = AppState(
        api: FakeUserApiClient(),
        skipInitialLoad: true,
        useSecureStorage: false,
      );
      state.seedForTest(
        onboardingDone: true,
        shopper: const Shopper(id: 'sh-1', name: 'Aarav', phone: '9876543210'),
        token: 'tok-1',
      );

      const acceptedCodOrder = OrderSummary(
        id: 'ord-cod-1',
        number: 'ORD-COD-9901',
        storeName: 'FreshBasket Indiranagar',
        storeSlug: 'freshbasket-indiranagar',
        status: 'accepted',
        paymentMethod: 'cod',
        paymentStatus: 'pending',
        totalPaise: 34500,
        deliveryOtp: '482910',
      );

      await tester.pumpWidget(
        _wrapApp(state, const OrderCelebrationScreen(order: acceptedCodOrder)),
      );
      await tester.pumpAndSettle();

      expect(find.textContaining('482910'), findsOneWidget);
      expect(find.text('View Order'), findsOneWidget);
    });

    testWidgets('LiveTrackingScreen renders Placed✓ → Confirmed on 5-step bar and Need to cancel? Contact Store Support at status == accepted', (tester) async {
      final state = AppState(
        api: FakeUserApiClient(),
        skipInitialLoad: true,
        useSecureStorage: false,
      );
      state.seedForTest(
        onboardingDone: true,
        shopper: const Shopper(id: 'sh-1', name: 'Aarav', phone: '9876543210'),
        token: 'tok-1',
      );

      const acceptedTrack = LiveOrderTrack(
        orderId: 'ord-cod-1',
        orderNumber: 'ORD-COD-9901',
        status: 'accepted',
        fulfillment: 'delivery',
        paymentMethod: 'cod',
        paymentStatus: 'pending',
        totalPaise: 34500,
        storeName: 'FreshBasket Indiranagar',
        storeSlug: 'freshbasket-indiranagar',
        deliveryOtp: '482910',
        showLiveMap: false,
      );

      expect(resolveOrderStageIndex('accepted'), 1);
      expect(acceptedTrack.isAccepted, isTrue);
      expect(acceptedTrack.canContactCancelSupport, isTrue);

      await tester.pumpWidget(
        _wrapApp(
          state,
          const LiveTrackingScreen(
            orderNumber: 'ORD-COD-9901',
            initialTrack: acceptedTrack,
            enableAutoPoll: false,
          ),
        ),
      );
      await tester.pumpAndSettle();

      // 5-step progress labels present (Placed ✓ -> Confirmed active)
      expect(find.text('Placed'), findsWidgets);
      expect(find.text('Confirmed'), findsWidgets);

      // Cancel support card visible for accepted COD order
      await tester.scrollUntilVisible(
        find.byKey(const Key('live_tracking_cancel_support_btn')),
        200,
        scrollable: find.byType(Scrollable).first,
      );
      expect(find.byKey(const Key('live_tracking_cancel_support_btn')), findsOneWidget);
      expect(find.text('Need to cancel? Contact Store Support'), findsOneWidget);
    });

    testWidgets('OrdersHubScreen shows Need to cancel? Contact Store Support for both placed and accepted orders', (tester) async {
      final state = AppState(
        api: FakeUserApiClient(),
        skipInitialLoad: true,
        useSecureStorage: false,
      );
      state.seedForTest(
        onboardingDone: true,
        shopper: const Shopper(id: 'sh-1', name: 'Aarav', phone: '9876543210'),
        token: 'tok-1',
        orders: const [
          OrderSummary(
            id: 'ord-placed',
            number: 'TZ-1001',
            storeName: 'FreshBasket',
            storeSlug: 'freshbasket-indiranagar',
            status: 'placed',
            totalPaise: 9900,
          ),
          OrderSummary(
            id: 'ord-cod-accepted',
            number: 'TZ-1002',
            storeName: 'FreshBasket',
            storeSlug: 'freshbasket-indiranagar',
            status: 'accepted',
            paymentMethod: 'cod',
            totalPaise: 19900,
          ),
          OrderSummary(
            id: 'ord-ofd',
            number: 'TZ-1003',
            storeName: 'FreshBasket',
            storeSlug: 'freshbasket-indiranagar',
            status: 'out_for_delivery',
            totalPaise: 14900,
          ),
        ],
      );

      await tester.pumpWidget(_wrapApp(state, const OrdersHubScreen()));
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('orders_cancel_support_btn_ord-placed')), findsOneWidget);
      expect(find.byKey(const Key('orders_cancel_support_btn_ord-cod-accepted')), findsOneWidget);
      expect(find.byKey(const Key('orders_cancel_support_btn_ord-ofd')), findsNothing);
    });
  });
}
