import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:driver_app/core/models.dart';
import 'package:driver_app/core/offline_queue.dart';
import 'package:driver_app/core/theme.dart';
import 'package:driver_app/features/fleet/fleet_trip_runner_screen.dart';
import 'package:driver_app/features/orders/orders_queue_screen.dart';
import 'package:driver_app/state/driver_state.dart';
import 'package:driver_app/widgets/driver_toast.dart';

import 'driver_app_test.dart';

Future<DriverState> _bootState(FakeDriverApiClient api) async {
  SharedPreferences.setMockInitialValues({});
  final tokenStore = InMemorySecureTokenStore();
  await tokenStore.write('selfx_driver_token_v1', 'drv-token-valid');
  api.configure(token: 'drv-token-valid');
  final state = DriverState(
    apiClient: api,
    locationService: FakeLocationService(),
    offlineQueue: OfflineQueueStore(),
    tokenStore: tokenStore,
    enableTimers: false,
    useSecureStorage: false,
  );
  await state.initialize();
  return state;
}

void main() {
  group('Wave 5 — Transfer-Linked branch_replenishment Fleet Trips', () {
    test('FleetTrip.fromJson parses backend branch_replenishment JSON with null optional fields cleanly', () {
      final trip = FleetTrip.fromJson(const {
        'id': 'trip-trf-1',
        'trip_number': 'TRP-2026-0412',
        'trip_kind': 'branch_replenishment',
        'status': 'in_transit',
        'origin_store_name': null,
        'vehicle_name': 'Chilled Van 01',
        'vehicle_number': 'MH12AB1234',
        'notes': 'Auto-linked from Stock Transfer TRF-2026-0091',
        'stops': [
          {
            'id': 'stop-pickup-1',
            'trip_id': 'trip-trf-1',
            'sequence': 1,
            'stop_type': 'hub_pickup',
            'order_id': null,
            'stock_transfer_id': 'trf-91',
            'transfer_number': 'TRF-2026-0091',
            'store_id': 'wh-1',
            'label': null,
            'store_name': 'Central Warehouse',
            'customer_name': null,
            'address': null,
            'lat': null,
            'lng': null,
            'otp_required': null,
            'status': 'completed',
          },
          {
            'id': 'stop-drop-2',
            'trip_id': 'trip-trf-1',
            'sequence': 2,
            'stop_type': 'branch_transfer',
            'order_id': null,
            'stock_transfer_id': 'trf-91',
            'transfer_number': 'TRF-2026-0091',
            'store_id': 'st-1',
            'label': 'Deliver: Indiranagar Branch',
            'customer_name': null,
            'address': '100ft Rd, Indiranagar',
            'lat': null,
            'lng': null,
            'otp_required': null,
            'status': 'pending',
          },
        ],
      });

      expect(trip.isActive, isTrue);
      expect(trip.tripKindLabel, 'Branch Replenishment');
      expect(trip.stockTransferId, 'trf-91');
      expect(trip.transferNumber, 'TRF-2026-0091');
      expect(trip.effectiveOriginName, 'Central Warehouse');
      expect(trip.stops.length, 2);

      final pickup = trip.stops[0];
      expect(pickup.stopType, 'hub_pickup');
      expect(pickup.stopTypeLabel, 'Warehouse Hub');
      expect(pickup.label, 'Central Warehouse');
      expect(pickup.otpRequired, isFalse);
      expect(pickup.hasCoordinates, isFalse);

      final drop = trip.stops[1];
      expect(drop.stopType, 'branch_transfer');
      expect(drop.stopTypeLabel, 'Branch Drop');
      expect(drop.label, 'Deliver: Indiranagar Branch');
      expect(drop.otpRequired, isFalse);
    });

    testWidgets('OrdersQueueScreen & FleetTripRunnerScreen render transfer badge and transition stop en_route -> arrived -> completed without OTP', (tester) async {
      tester.view.physicalSize = const Size(412, 915);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(() {
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
      });

      final transferTrip = FleetTrip.fromJson(const {
        'id': 'trip-trf-2',
        'trip_number': 'TRP-2026-0500',
        'trip_kind': 'branch_replenishment',
        'status': 'in_transit',
        'origin_store_name': 'Central Warehouse',
        'vehicle_name': 'Chilled Van 01',
        'vehicle_number': 'MH12AB1234',
        'stops': [
          {
            'id': 'stop-hub-1',
            'trip_id': 'trip-trf-2',
            'sequence': 1,
            'stop_type': 'hub_pickup',
            'stock_transfer_id': 'trf-500',
            'transfer_number': 'TRF-2026-0500',
            'label': 'Pickup: Central Warehouse',
            'address': 'Peenya Industrial Area',
            'status': 'completed',
          },
          {
            'id': 'stop-branch-2',
            'trip_id': 'trip-trf-2',
            'sequence': 2,
            'stop_type': 'branch_transfer',
            'stock_transfer_id': 'trf-500',
            'transfer_number': 'TRF-2026-0500',
            'label': 'Deliver: Indiranagar Branch',
            'address': '100ft Rd, Indiranagar',
            'status': 'pending',
          },
        ],
      });

      final api = FakeDriverApiClient(fleetTrips: [transferTrip]);
      final state = await _bootState(api);
      addTearDown(state.dispose);

      // 1) OrdersQueueScreen displays Fleet Trips card with Branch Replenishment + transfer number
      await tester.pumpWidget(
        MaterialApp(
          theme: DriverTheme.light(),
          home: Scaffold(
            body: OrdersQueueScreen(
              state: state,
              initialFilter: OrdersQueueFilter.fleetTrips,
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.textContaining('Branch Replenishment'), findsWidgets);
      expect(find.textContaining('TRF-2026-0500'), findsWidgets);

      // 2) FleetTripRunnerScreen renders transfer badge + transitions stop pending -> en_route -> arrived -> completed
      await tester.pumpWidget(
        MaterialApp(
          theme: DriverTheme.light(),
          home: FleetTripRunnerScreen(
            state: state,
            tripId: transferTrip.id,
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('fleet_trip_transfer_badge')), findsOneWidget);
      expect(find.textContaining('Transfer TRF-2026-0500'), findsOneWidget);
      expect(find.text('Pickup: Central Warehouse'), findsOneWidget);
      expect(find.text('Deliver: Indiranagar Branch'), findsOneWidget);

      // Scroll down to bring Stop #2 (branch_transfer) cleanly into viewport
      await tester.drag(find.byType(ListView).first, const Offset(0, -380));
      await tester.pumpAndSettle();

      // Step 1: pending -> en_route
      final enRouteBtn = find.byKey(const Key('fleet_stop_enroute_stop-branch-2'));
      await tester.tap(enRouteBtn);
      await tester.pumpAndSettle();

      // Step 2: en_route -> arrived
      final arrivedBtn = find.byKey(const Key('fleet_stop_arrive_stop-branch-2'));
      await tester.tap(arrivedBtn);
      await tester.pumpAndSettle();

      // Step 3: arrived -> completed (no OTP required for branch_transfer!)
      final completeBtn = find.byKey(const Key('fleet_stop_complete_stop-branch-2'));
      await tester.tap(completeBtn);
      await tester.pumpAndSettle();

      // Non-OTP branch transfer completion sheet still confirms cleanly without OTP input
      expect(find.byKey(const Key('fleet_stop_otp_input')), findsNothing);
      final confirmSheetBtn = find.byKey(const Key('fleet_stop_confirm_complete_btn'));
      if (confirmSheetBtn.evaluate().isNotEmpty) {
        await tester.tap(confirmSheetBtn);
        await tester.pumpAndSettle();
      }
      final updatedTrip = state.fleetTrips.firstWhere((t) => t.id == transferTrip.id);
      expect(updatedTrip.stops[1].status, 'completed');

      DriverToast.clearAll();
    });
  });
}
