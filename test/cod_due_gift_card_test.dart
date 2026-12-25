import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:driver_app/core/models.dart';
import 'package:driver_app/core/theme.dart';
import 'package:driver_app/features/orders/order_execution_screen.dart';
import 'package:driver_app/state/driver_state.dart';
import 'package:driver_app/widgets/driver_badges.dart';
import 'package:driver_app/widgets/driver_toast.dart';

import 'driver_app_test.dart';

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
  });

  group('DeliveryOrder COD due & Gift Card discount parsing', () {
    test('parses cod_due_paise and gift_card_discount_paise from int JSON values', () {
      final order = DeliveryOrder.fromJson({
        'id': 'ord-gc-1',
        'number': 'TZ-8001',
        'status': 'arrived',
        'delivery_status': 'arrived',
        'customer_name': 'Aarav Sharma',
        'total_paise': 50000,
        'gift_card_discount_paise': 20000,
        'cod_due_paise': 30000,
        'payment_method': 'cod',
        'payment_status': 'pending',
      });

      expect(order.totalPaise, 50000);
      expect(order.giftCardDiscountPaise, 20000);
      expect(order.codDuePaise, 30000);
      expect(order.cashToCollectPaise, 30000);
      expect(order.needsCodCollection, isTrue);
    });

    test('parses num/double and numeric string values safely', () {
      final order = DeliveryOrder.fromJson({
        'id': 'ord-gc-2',
        'number': 'TZ-8002',
        'status': 'arrived',
        'delivery_status': 'arrived',
        'customer_name': 'Meera Nair',
        'total_paise': 75000.0,
        'gift_card_discount_paise': '25000',
        'cod_due_paise': 50000.0,
        'payment_method': 'pay_at_store',
        'payment_status': 'pending',
      });

      expect(order.totalPaise, 75000);
      expect(order.giftCardDiscountPaise, 25000);
      expect(order.codDuePaise, 50000);
      expect(order.cashToCollectPaise, 50000);
      expect(order.needsCodCollection, isTrue);
    });

    test('falls back to totalPaise when cod_due_paise is absent or null', () {
      final absentOrder = DeliveryOrder.fromJson({
        'id': 'ord-legacy-1',
        'number': 'TZ-8003',
        'status': 'arrived',
        'delivery_status': 'arrived',
        'customer_name': 'Vikram Rao',
        'total_paise': 45000,
        'payment_method': 'cod',
        'payment_status': 'pending',
      });

      expect(absentOrder.codDuePaise, isNull);
      expect(absentOrder.giftCardDiscountPaise, 0);
      expect(absentOrder.cashToCollectPaise, 45000);
      expect(absentOrder.needsCodCollection, isTrue);

      final nullOrder = DeliveryOrder.fromJson({
        'id': 'ord-legacy-2',
        'number': 'TZ-8004',
        'status': 'arrived',
        'delivery_status': 'arrived',
        'customer_name': 'Vikram Rao',
        'total_paise': 45000,
        'cod_due_paise': null,
        'gift_card_discount_paise': null,
        'payment_method': 'cod',
        'payment_status': 'pending',
      });

      expect(nullOrder.codDuePaise, isNull);
      expect(nullOrder.giftCardDiscountPaise, 0);
      expect(nullOrder.cashToCollectPaise, 45000);
      expect(nullOrder.needsCodCollection, isTrue);
    });

    test('skips COD cash collection when Gift Card covers 100% (cod_due_paise == 0)', () {
      final fullyCovered = DeliveryOrder.fromJson({
        'id': 'ord-gc-full',
        'number': 'TZ-8005',
        'status': 'arrived',
        'delivery_status': 'arrived',
        'customer_name': 'Neha Kapoor',
        'total_paise': 50000,
        'gift_card_discount_paise': 50000,
        'cod_due_paise': 0,
        'payment_method': 'cod',
        'payment_status': 'pending',
      });

      expect(fullyCovered.codDuePaise, 0);
      expect(fullyCovered.cashToCollectPaise, 0);
      expect(fullyCovered.needsCodCollection, isFalse);
    });

    test('copyWith preserves codDuePaise and giftCardDiscountPaise across status transitions', () {
      final assigned = DeliveryOrder.fromJson({
        'id': 'ord-gc-copy',
        'number': 'TZ-8006',
        'status': 'partner_assigned',
        'delivery_status': 'assigned',
        'customer_name': 'Rohan Verma',
        'total_paise': 50000,
        'gift_card_discount_paise': 20000,
        'cod_due_paise': 30000,
        'payment_method': 'cod',
        'payment_status': 'pending',
      });

      final arrived = assigned.copyWith(
        status: 'arrived',
        deliveryStatus: 'arrived',
      );

      expect(arrived.codDuePaise, 30000);
      expect(arrived.giftCardDiscountPaise, 20000);
      expect(arrived.cashToCollectPaise, 30000);
    });
  });

  group('COD Gift Card UI & Handover Cash Collection', () {
    testWidgets('PaymentModeBadge displays cashToCollectPaise instead of totalPaise', (tester) async {
      final order = DeliveryOrder.fromJson({
        'id': 'ord-badge-1',
        'number': 'TZ-8101',
        'status': 'ready',
        'delivery_status': 'assigned',
        'customer_name': 'Priya Menon',
        'total_paise': 50000,
        'gift_card_discount_paise': 20000,
        'cod_due_paise': 30000,
        'payment_method': 'cod',
        'payment_status': 'pending',
      });

      await tester.pumpWidget(
        MaterialApp(
          theme: DriverTheme.light(),
          home: Scaffold(
            body: Center(child: PaymentModeBadge(order: order)),
          ),
        ),
      );

      expect(find.text('COD COLLECT ₹300'), findsOneWidget);
      expect(find.text('COD COLLECT ₹500'), findsNothing);
    });

    testWidgets(
      'OrderExecutionScreen and DoorstepHandoverSheet display ₹300 cash-to-collect, '
      'show Gift Card helper note, keep ₹500 Order Total, and submit 30000 paise',
      (tester) async {
        final order = DeliveryOrder.fromJson({
          'id': 'ord-exec-gc',
          'number': 'TZ-8102',
          'status': 'arrived',
          'delivery_status': 'arrived',
          'customer_name': 'Karan Patel',
          'total_paise': 50000,
          'gift_card_discount_paise': 20000,
          'cod_due_paise': 30000,
          'payment_method': 'cod',
          'payment_status': 'pending',
          'otp_required': true,
        });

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
          MaterialApp(
            theme: DriverTheme.light(),
            builder: (_, child) => DriverToastHost(child: child!),
            home: OrderExecutionScreen(state: state, orderId: 'ord-exec-gc'),
          ),
        );
        await tester.pumpAndSettle();

        // Payment banner shows cash due (₹300) and Gift Card breakdown helper note.
        final bannerAmount = tester.widget<Text>(
          find.byKey(const Key('order_payment_banner_amount')),
        );
        expect(bannerAmount.data, '₹300');
        expect(
          find.byKey(const Key('cod_gift_card_helper_note')),
          findsOneWidget,
        );
        expect(
          find.text('Order total ₹500 · ₹200 paid via Gift Card · Collect ₹300 cash'),
          findsOneWidget,
        );

        // Overall Order Total remains ₹500 in the items breakdown card (scroll down ListView).
        await tester.scrollUntilVisible(
          find.text('Cash to Collect (COD)'),
          200,
          scrollable: find.byType(Scrollable).first,
        );
        await tester.pumpAndSettle();
        expect(find.text('Order Total'), findsOneWidget);
        expect(find.text('₹500'), findsOneWidget);
        expect(find.text('Paid via Gift Card'), findsOneWidget);
        expect(find.text('-₹200'), findsOneWidget);
        expect(find.text('Cash to Collect (COD)'), findsOneWidget);

        // Primary CTA asks to collect ₹300 (not ₹500).
        expect(find.text('Collect ₹300 & Complete (OTP)'), findsOneWidget);

        // Open Doorstep Handover Sheet.
        await tester.tap(find.byKey(const Key('open_handover_sheet_btn')));
        await tester.pumpAndSettle();

        expect(find.text('Collect ₹300 Cash'), findsOneWidget);
        expect(
          find.text('I have collected ₹300 cash from the customer'),
          findsOneWidget,
        );
        expect(
          find.byKey(const Key('handover_cod_gift_card_note')),
          findsOneWidget,
        );

        // Complete handover and verify API submission uses codDuePaise (30000), not totalPaise (50000).
        await tester.enterText(
          find.byKey(const Key('handover_otp_input')),
          '482910',
        );
        await tester.tap(find.byKey(const Key('handover_cod_checkbox')));
        await tester.pumpAndSettle();
        await tester.tap(find.byKey(const Key('confirm_handover_btn')));
        await tester.pumpAndSettle();

        expect(api.lastCodCollectedPaise, 30000);
        expect(state.completedOrders.first.id, 'ord-exec-gc');
      },
    );
  });
}
