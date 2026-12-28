import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:driver_app/core/api_client.dart';
import 'package:driver_app/core/driver_error_humanizer.dart';
import 'package:driver_app/core/location_service.dart';
import 'package:driver_app/core/models.dart';
import 'package:driver_app/core/navigation_launcher.dart';
import 'package:driver_app/core/offline_queue.dart';
import 'package:driver_app/core/theme.dart';
import 'package:driver_app/features/account/driver_account_screen.dart';
import 'package:driver_app/features/auth/driver_login_screen.dart';
import 'package:driver_app/features/dispatch/dispatch_map_screen.dart';
import 'package:driver_app/features/earnings/earnings_cod_screen.dart';
import 'package:driver_app/features/fleet/fleet_trip_runner_screen.dart';
import 'package:driver_app/features/orders/order_execution_screen.dart';
import 'package:driver_app/features/orders/orders_queue_screen.dart';
import 'package:driver_app/main.dart';
import 'package:driver_app/state/driver_state.dart';
import 'package:driver_app/widgets/driver_badges.dart';
import 'package:driver_app/widgets/driver_states.dart';
import 'package:driver_app/widgets/driver_toast.dart';

import 'driver_app_test.dart';

class _UpgradeApiClient extends FakeDriverApiClient {
  _UpgradeApiClient({
    super.driver,
    super.activeOrders,
    super.completedOrders,
    super.failedOrders,
    super.fleetTrips,
    super.ledgerEntries,
  });

  bool failGetMeWith401 = false;
  bool failUpdateSettings = false;
  int fleetTripsCallCount = 0;
  int ledgerCallCount = 0;
  int maskedCallCount = 0;
  int updateSettingsCallCount = 0;
  Completer<MaskedCallResult>? maskedCallCompleter;
  DriverStatistics? customStatistics;
  String? lastRequestedOtpMobile;

  @override
  Future<OtpRequestResult> requestMobileOtp({
    required String mobile,
    String? storeSlug,
  }) async {
    lastRequestedOtpMobile = mobile;
    return super.requestMobileOtp(mobile: mobile, storeSlug: storeSlug);
  }

  @override
  Future<DriverProfile> getMe() async {
    if (failGetMeWith401) {
      getMeCallCount += 1;
      onUnauthorized?.call();
      throw const DriverApiException(
        message: 'Unauthorized',
        statusCode: 401,
      );
    }
    return super.getMe();
  }

  @override
  Future<DriverFeed> getFeed() async {
    final base = await super.getFeed();
    if (customStatistics == null) return base;
    return DriverFeed(
      authenticated: base.authenticated,
      driver: base.driver,
      incomingOffers: base.incomingOffers,
      activeOrders: base.activeOrders,
      completedOrders: base.completedOrders,
      failedOrders: base.failedOrders,
      statistics: customStatistics!,
    );
  }

  @override
  Future<List<FleetTrip>> getFleetTrips() async {
    fleetTripsCallCount += 1;
    return super.getFleetTrips();
  }

  @override
  Future<LedgerPage> getLedger({
    String? type,
    int page = 1,
    int perPage = 25,
  }) async {
    ledgerCallCount += 1;
    return super.getLedger(type: type, page: page, perPage: perPage);
  }

  @override
  Future<MaskedCallResult> initiateMaskedCustomerCall(String orderId) async {
    maskedCallCount += 1;
    lastMaskedCallOrderId = orderId;
    if (maskedCallCompleter != null) {
      return maskedCallCompleter!.future;
    }
    return super.initiateMaskedCustomerCall(orderId);
  }

  @override
  Future<DriverSettingsPayload> updateSettings(
    DriverSettingsPayload payload,
  ) async {
    updateSettingsCallCount += 1;
    if (failUpdateSettings) {
      throw const DriverApiException(
        message: 'Failed to save driver settings.',
        statusCode: 500,
      );
    }
    return super.updateSettings(payload);
  }
}

DeliveryOrder _buildOrder({
  String id = 'ord-upg-1',
  String number = 'ORD-7701',
  String status = 'assigned',
  String? deliveryStatus,
  String paymentMethod = 'cod',
  String paymentStatus = 'pending',
  int totalPaise = 50000,
  int codDuePaise = 50000,
  bool otpRequired = true,
  bool packingReady = true,
  bool maskedCallingEnabled = false,
  bool canCallCustomer = true,
  String? failureNote,
}) {
  return DeliveryOrder(
    id: id,
    number: number,
    status: status,
    deliveryStatus: deliveryStatus ??
        (status == 'delivery_failed' ? 'failed' : status),
    paymentMethod: paymentMethod,
    paymentStatus: paymentStatus,
    totalPaise: totalPaise,
    codDuePaise: codDuePaise,
    otpRequired: otpRequired,
    packingReady: packingReady,
    maskedCallingEnabled: maskedCallingEnabled,
    canCallCustomer: canCallCustomer,
    failureNote: failureNote,
    customerName: 'Kavya Sharma',
    customerPhone: maskedCallingEnabled ? '******2233' : '+919900112233',
    address: '42 Indiranagar 100ft Rd',
    city: 'Bengaluru',
    pincode: '560038',
    hasCoordinates: true,
    latitude: 12.9742,
    longitude: 77.6481,
    storeName: 'Taza Fresh Mart',
    storeAddress: '12th Main Indiranagar, Bengaluru',
    storeLat: 12.9784,
    storeLng: 77.6408,
    storeHasCoordinates: true,
    itemsCount: 2,
    lines: const [
      DeliveryOrderLine(
        name: 'Organic Apples',
        qty: 2,
        unitPricePaise: 25000,
        totalPaise: 50000,
      ),
    ],
  );
}

Future<DriverState> _bootUpgradeState(
  _UpgradeApiClient api, {
  bool loggedIn = true,
  bool startAuthenticatedToken = false,
  bool runInitialize = true,
  DriverLocationService? locationService,
}) async {
  SharedPreferences.setMockInitialValues({});
  final tokenStore = InMemorySecureTokenStore();
  if (loggedIn || startAuthenticatedToken) {
    await tokenStore.write('selfx_driver_token_v1', 'drv-token-valid');
  }
  final state = DriverState(
    apiClient: api,
    locationService: locationService ?? FakeLocationService(),
    offlineQueue: OfflineQueueStore(),
    tokenStore: tokenStore,
    enableTimers: false,
    useSecureStorage: false,
  );
  if (loggedIn) {
    api.configure(token: 'drv-token-valid');
  }
  if (runInitialize) {
    await state.initialize();
  }
  return state;
}

void _phoneViewport(WidgetTester tester) {
  tester.view.physicalSize = const Size(412, 915);
  tester.view.devicePixelRatio = 1.0;
  addTearDown(() {
    tester.view.resetPhysicalSize();
    tester.view.resetDevicePixelRatio();
  });
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  tearDown(() {
    DriverNavigationLauncher.testOpener = null;
    DriverToast.clearAll();
  });

  group('1. Single 6-Box OTP & Login Overhaul (#6)', () {
    testWidgets(
      'SixDigitOtpField renders ONLY 6 tactile boxes (no redundant text input) and auto-completes on 6th digit',
      (tester) async {
        final controller = TextEditingController();
        final completedCodes = <String>[];

        await tester.pumpWidget(
          MaterialApp(
            theme: DriverTheme.light(),
            home: Scaffold(
              body: Padding(
                padding: const EdgeInsets.all(16),
                child: SixDigitOtpField(
                  controller: controller,
                  inputKey: const Key('test_otp_input'),
                  onCompleted: completedCodes.add,
                ),
              ),
            ),
          ),
        );

        // Exactly 6 visual digit boxes and only 1 transparent interactive TextField
        for (int i = 0; i < 6; i++) {
          expect(find.byKey(Key('otp_box_$i')), findsOneWidget);
        }
        expect(find.byType(TextField), findsOneWidget);
        expect(find.text('Enter 6-digit OTP'), findsNothing);

        // Typing / pasting 6 digits fills boxes and fires onCompleted once
        await tester.enterText(
          find.byKey(const Key('test_otp_input')),
          '482910',
        );
        await tester.pumpAndSettle();
        expect(completedCodes, ['482910']);
        expect(find.text('4'), findsOneWidget);
        expect(find.text('0'), findsOneWidget);

        // Backspace to 5 digits and re-entering 6th fires onCompleted again cleanly
        await tester.enterText(
          find.byKey(const Key('test_otp_input')),
          '48291',
        );
        await tester.pump();
        await tester.enterText(
          find.byKey(const Key('test_otp_input')),
          '482919',
        );
        await tester.pumpAndSettle();
        expect(completedCodes, ['482910', '482919']);

        controller.dispose();
      },
    );

    testWidgets(
      'DriverLoginScreen normalizes +91/leading 0, locks phone after OTP request, shows 30s countdown, and clears devOtp on Change Number',
      (tester) async {
        _phoneViewport(tester);

        // Normalization unit checks
        expect(
          DriverLoginScreen.normalizeIndianMobile('+91 +91 9876543210'),
          '9876543210',
        );
        expect(
          DriverLoginScreen.normalizeIndianMobile('09876543210'),
          '9876543210',
        );
        expect(
          DriverLoginScreen.normalizeIndianMobile('+919876543210'),
          '9876543210',
        );
        expect(
          DriverLoginScreen.normalizeIndianMobile('91-98765-43210'),
          '9876543210',
        );

        final api = _UpgradeApiClient();
        final state = await _bootUpgradeState(api, loggedIn: false);

        await tester.pumpWidget(
          DriverApp(initialState: state, autoInitialize: false),
        );
        await tester.pumpAndSettle();

        // Enter dirty +91-prefixed input -> normalized cleanly to 10 digits
        await tester.enterText(
          find.byKey(const Key('driver_mobile_input')),
          '+91 +91 9876543210',
        );
        await tester.tap(find.byKey(const Key('send_otp_btn')));
        await tester.pumpAndSettle();

        expect(api.lastRequestedOtpMobile, '9876543210');

        // Mobile TextField is locked once OTP is requested
        final mobileField = tester.widget<TextField>(
          find.byKey(const Key('driver_mobile_input')),
        );
        expect(mobileField.enabled, isFalse);

        // 30s countdown shown & dev OTP banner visible
        expect(find.textContaining('Resend ('), findsOneWidget);
        expect(find.byKey(const Key('dev_otp_banner')), findsOneWidget);

        // Change Number resets OTP state, clears stale devOtp, and unlocks mobile field
        await tester.tap(find.byKey(const Key('change_number_btn')));
        await tester.pumpAndSettle();

        expect(find.byKey(const Key('dev_otp_banner')), findsNothing);
        expect(find.byKey(const Key('send_otp_btn')), findsOneWidget);
        final unlockedField = tester.widget<TextField>(
          find.byKey(const Key('driver_mobile_input')),
        );
        expect(unlockedField.enabled, isTrue);
      },
    );

    test(
      'initialize() stops cleanly on expired-token 401 without calling loadFleetTrips/loadLedger and verifies session via getMe()',
      () async {
        final api = _UpgradeApiClient()..failGetMeWith401 = true;
        final state = await _bootUpgradeState(
          api,
          loggedIn: false,
          startAuthenticatedToken: true,
          runInitialize: false,
        );

        await state.initialize();

        expect(api.getMeCallCount, 1);
        expect(state.isAuthenticated, isFalse);
        expect(api.fleetTripsCallCount, 0);
        expect(api.ledgerCallCount, 0);

        // Valid token calls getMe() on initialize() AND onAppResumed()
        final okApi = _UpgradeApiClient();
        final okState = await _bootUpgradeState(okApi, loggedIn: true);
        expect(okApi.getMeCallCount, greaterThanOrEqualTo(1));
        final countBeforeResume = okApi.getMeCallCount;
        await okState.onAppResumed();
        expect(okApi.getMeCallCount, greaterThan(countBeforeResume));
      },
    );
  });

  group('2. Pure White Theme, M3 Popups, Dark Mode & Error Recovery (#2, #8, #9)', () {
    test(
      'DriverTheme uses pure white #FFFFFF light canvas and defines complete M3 popup/dialog/dropdown/sheet/snackbar themes',
      () {
        final light = DriverTheme.light();
        final dark = DriverTheme.dark();

        expect(light.scaffoldBackgroundColor, const Color(0xFFFFFFFF));
        expect(DriverColors.canvasLight, const Color(0xFFFFFFFF));
        expect(DriverColors.surfaceSoftLight, const Color(0xFFF5F6F8));
        expect(DriverColors.borderLight, const Color(0xFFE8EAED));

        expect(light.dialogTheme.backgroundColor, DriverColors.surfaceLight);
        expect(light.popupMenuTheme.color, DriverColors.surfaceLight);
        expect(light.dropdownMenuTheme.menuStyle, isNotNull);
        expect(light.bottomSheetTheme.backgroundColor, DriverColors.surfaceLight);
        expect(light.snackBarTheme.backgroundColor, isNotNull);

        expect(dark.dialogTheme.backgroundColor, DriverColors.surfaceDark);
        expect(dark.popupMenuTheme.color, DriverColors.surfaceDark);
        expect(dark.dropdownMenuTheme.menuStyle, isNotNull);
        expect(dark.bottomSheetTheme.backgroundColor, DriverColors.surfaceDark);
        expect(dark.snackBarTheme.backgroundColor, isNotNull);
      },
    );

    test(
      'DriverErrorHumanizer strips raw DioException/SocketException/Exception prefixes cleanly',
      () {
        final timeoutErr = DioException(
          requestOptions: RequestOptions(path: '/driver-pwa/feed'),
          type: DioExceptionType.connectionTimeout,
        );
        expect(
          DriverErrorHumanizer.humanize(timeoutErr),
          isNot(contains('DioException')),
        );
        expect(
          DriverErrorHumanizer.humanize(
            const SocketException('Failed host lookup'),
          ),
          contains('internet'),
        );
        expect(
          DriverErrorHumanizer.humanize(
            Exception('Exception: SocketException: broken pipe'),
          ),
          isNot(contains('Exception:')),
        );
        expect(
          DriverErrorHumanizer.humanize(
            const DriverApiException(message: 'Bad token', statusCode: 401),
          ),
          contains('session'),
        );
      },
    );

    testWidgets(
      'DriverErrorState and DriverRenderErrorFallback render cleanly with retry action',
      (tester) async {
        var retried = false;
        await tester.pumpWidget(
          MaterialApp(
            theme: DriverTheme.light(),
            home: Scaffold(
              body: Column(
                children: [
                  Expanded(
                    child: DriverErrorState(
                      title: 'Route sync paused',
                      message: 'Could not sync route right now.',
                      onRetry: () => retried = true,
                    ),
                  ),
                  Expanded(
                    child: DriverRenderErrorFallback(
                      details: FlutterErrorDetails(exception: StateError('boom')),
                    ),
                  ),
                ],
              ),
            ),
          ),
        );

        expect(find.text('Could not sync route right now.'), findsOneWidget);
        expect(find.text('Display Issue Encountered'), findsOneWidget);
        await tester.tap(find.text('Try Again'));
        expect(retried, isTrue);
      },
    );

    testWidgets(
      'IncomingOfferOverlay renders globally above pushed OrderExecutionScreen and auto-timeout snoozes locally without permanent decline',
      (tester) async {
        _phoneViewport(tester);
        final activeOrder = _buildOrder(
          id: 'ord-active',
          number: 'ORD-501',
          status: 'out_for_delivery',
        );
        final offerOrder = _buildOrder(
          id: 'ord-offer-99',
          number: 'ORD-999',
          status: 'assigned',
        );
        final api = _UpgradeApiClient(activeOrders: [activeOrder]);
        final state = await _bootUpgradeState(api, loggedIn: true);

        await tester.pumpWidget(
          DriverApp(initialState: state, autoInitialize: false),
        );
        await tester.pump(const Duration(milliseconds: 100));

        // Push OrderExecutionScreen onto Navigator
        await tester.tap(find.byKey(const Key('dispatch_details_btn')));
        await tester.pumpAndSettle();
        expect(find.byType(OrderExecutionScreen), findsOneWidget);

        // Deliver an incoming offer while driver is inside OrderExecutionScreen
        api.incomingOffers = [offerOrder];
        await state.refreshFeed(silent: true);
        await tester.pump();

        expect(find.byKey(const Key('incoming_offer_overlay')), findsOneWidget);
        expect(find.textContaining('ORD-999'), findsOneWidget);

        // Wait 31 seconds for auto-timeout -> must snooze locally WITHOUT calling POST /status 'declined'
        await tester.pump(const Duration(seconds: 31));
        await tester.pump();

        expect(find.byKey(const Key('incoming_offer_overlay')), findsNothing);
        expect(api.statusPostCount, 0);
      },
    );
  });

  group('3. Verified Functional Bug Fixes (#7, #20)', () {
    testWidgets(
      'History tab deduplicates duplicate completed/failed order IDs, shows failure_note & delivery_failed filter, and packingReady=false shows PackingWaitingPill',
      (tester) async {
        _phoneViewport(tester);
        final deliveredOrder = _buildOrder(
          id: 'ord-deliv-1',
          number: 'ORD-101',
          status: 'delivered',
        );
        final dupCompleted = _buildOrder(
          id: 'ord-fail-1',
          number: 'ORD-102',
          status: 'delivered',
        );
        final canonicalFailed = _buildOrder(
          id: 'ord-fail-1',
          number: 'ORD-102',
          status: 'delivery_failed',
          deliveryStatus: 'failed',
          failureNote: 'Customer phone unreachable after 3 attempts',
        );
        final packingOrder = _buildOrder(
          id: 'ord-pack-1',
          number: 'ORD-103',
          status: 'assigned',
          packingReady: false,
        );

        // Model-level deduplication check
        final deduped = deduplicateHistoryOrders(
          completedOrders: [deliveredOrder, dupCompleted],
          failedOrders: [canonicalFailed],
        );
        expect(deduped.length, 2);
        expect(
          deduped.where((o) => o.id == 'ord-fail-1').single.status,
          'delivery_failed',
        );

        final api = _UpgradeApiClient(
          activeOrders: [packingOrder],
          completedOrders: [deliveredOrder, dupCompleted],
          failedOrders: [canonicalFailed],
        );
        final state = await _bootUpgradeState(api, loggedIn: true);

        await tester.pumpWidget(
          DriverApp(initialState: state, autoInitialize: false),
        );
        await tester.pump(const Duration(milliseconds: 100));

        // On Dispatch tab, packingReady == false shows PackingWaitingPill instead of pickup slider
        expect(
          find.byKey(Key('dispatch_packing_not_ready_${packingOrder.id}')),
          findsOneWidget,
        );
        expect(find.text('Store is packing items...'), findsOneWidget);
        expect(find.byKey(const Key('dispatch_slide_start')), findsNothing);

        // Switch to Orders tab -> Active card also shows PackingWaitingPill
        await tester.tap(find.byKey(const Key('nav_tab_orders')));
        await tester.pumpAndSettle();
        expect(find.text('Store is packing items...'), findsOneWidget);

        // Switch to History sub-tab -> deduplicated to 2 orders (1 delivered + 1 failed with failure note)
        await tester.ensureVisible(
          find.byKey(const Key('orders_filter_history')),
        );
        await tester.tap(find.byKey(const Key('orders_filter_history')));
        await tester.pumpAndSettle();

        expect(find.byKey(const Key('order_card_ord-fail-1')), findsOneWidget);
        expect(find.byKey(const Key('order_card_ord-deliv-1')), findsOneWidget);
        expect(
          find.textContaining('Customer phone unreachable after 3 attempts'),
          findsOneWidget,
        );
        expect(find.text('FAILED'), findsOneWidget);

        // Tap Failed sub-filter -> only failed order remains
        await tester.tap(find.byKey(const Key('history_subfilter_failed')));
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('order_card_ord-fail-1')), findsOneWidget);
        expect(find.byKey(const Key('order_card_ord-deliv-1')), findsNothing);
      },
    );

    testWidgets(
      'OrderExecutionScreen navigates to Store Pickup while assigned and Customer Dropoff after pickup',
      (tester) async {
        _phoneViewport(tester);
        final launched = <Uri>[];
        DriverNavigationLauncher.testOpener = (uri) async {
          launched.add(uri);
          return true;
        };

        final order = _buildOrder(id: 'ord-exec-nav', status: 'assigned');
        final api = _UpgradeApiClient(activeOrders: [order]);
        final state = await _bootUpgradeState(api, loggedIn: true);

        await tester.pumpWidget(
          MaterialApp(
            theme: DriverTheme.light(),
            home: OrderExecutionScreen(state: state, orderId: order.id),
          ),
        );
        await tester.pumpAndSettle();

        expect(find.text('Navigate to Store'), findsOneWidget);
        await tester.tap(find.byKey(const Key('exec_navigate_btn')));
        await tester.pumpAndSettle();
        expect(launched.single.toString(), contains('12.9784,77.6408'));

        // Transition to out_for_delivery -> switches to Customer Dropoff
        launched.clear();
        await state.updateOrderStatus(order.id, status: 'out_for_delivery');
        await tester.pumpAndSettle();

        expect(find.text('Navigate to Customer'), findsOneWidget);
        await tester.tap(find.byKey(const Key('exec_navigate_btn')));
        await tester.pumpAndSettle();
        expect(launched.single.toString(), contains('12.9742,77.6481'));
        DriverToast.clearAll();
      },
    );

    test(
      'Hardware GPS driver.gps_source=hardware_gps stays stable across repeated feed polls without flickering',
      () async {
        final api = _UpgradeApiClient(
          driver: DriverProfile(
            id: 'drv-hw',
            userId: 'usr-hw',
            name: 'Vikram Singh',
            isOnline: true,
            gpsSource: 'hardware_gps',
            hardwareDeviceActive: true,
            hardwareLastPingAt: DateTime.utc(2026, 12, 27, 18, 0, 0),
          ),
        );
        final state = await _bootUpgradeState(api, loggedIn: true);

        expect(state.gpsSource, 'hardware_gps');
        expect(state.isHardwareGpsPrimary, isTrue);
        expect(state.hardwareDeviceActive, isTrue);

        // Polling again keeps hardware GPS badge steady without resetting to phone_fallback
        await state.refreshFeed(silent: true);
        expect(state.isHardwareGpsPrimary, isTrue);
        expect(isHardwareGpsSource('hardware_gps'), isTrue);
        expect(isHardwareGpsSource('hardware_primary'), isTrue);
        expect(isHardwareGpsSource('driver_app'), isFalse);
      },
    );

    testWidgets(
      'Masked call double-tap guard sends only 1 API request while in-flight and respects post-delivery grace window',
      (tester) async {
        _phoneViewport(tester);
        final completer = Completer<MaskedCallResult>();
        final order = _buildOrder(
          id: 'ord-call-guard',
          status: 'delivered',
          maskedCallingEnabled: true,
          canCallCustomer: true,
        );
        final api = _UpgradeApiClient(completedOrders: [order])
          ..maskedCallCompleter = completer;
        final state = await _bootUpgradeState(api, loggedIn: true);

        await tester.pumpWidget(
          MaterialApp(
            theme: DriverTheme.light(),
            home: OrderExecutionScreen(state: state, orderId: order.id),
          ),
        );
        await tester.pumpAndSettle();

        // Post-delivery grace window notice is visible & Call button is enabled
        expect(
          find.textContaining('Post-delivery call window active'),
          findsOneWidget,
        );

        // Rapid double-tap on Call button while API is still pending
        await tester.tap(find.byKey(const Key('exec_call_btn')));
        await tester.pump();
        expect(find.text('Calling...'), findsOneWidget);

        await tester.tap(
          find.byKey(const Key('exec_call_btn')),
          warnIfMissed: false,
        );
        await tester.pump();
        expect(api.maskedCallCount, 1);

        completer.complete(
          const MaskedCallResult(
            mode: 'masked_bridge',
            status: 'connecting',
            brandCallerId: 'Super-K Delivery',
            message: 'Bridge call placed',
          ),
        );
        await tester.pumpAndSettle();
        expect(state.isCallingOrder(order.id), isFalse);
      },
    );

    testWidgets(
      'DispatchMapScreen shows contactless delivery CTA when otpRequired=false and exact COD amount when cash due',
      (tester) async {
        _phoneViewport(tester);
        final contactlessPrepaid = _buildOrder(
          id: 'ord-cl-1',
          status: 'arrived',
          paymentMethod: 'upi',
          paymentStatus: 'paid',
          codDuePaise: 0,
          otpRequired: false,
        );
        final api1 = _UpgradeApiClient(activeOrders: [contactlessPrepaid]);
        final state1 = await _bootUpgradeState(api1, loggedIn: true);

        await tester.pumpWidget(
          MaterialApp(
            theme: DriverTheme.light(),
            home: Scaffold(
              body: DispatchMapScreen(
                state: state1,
                onJumpToOrdersTab: ({initialFilter}) {},
              ),
            ),
          ),
        );
        await tester.pump(const Duration(milliseconds: 100));
        expect(find.text('Complete Contactless Delivery'), findsOneWidget);

        final contactlessCod = _buildOrder(
          id: 'ord-cl-2',
          status: 'arrived',
          paymentMethod: 'cod',
          paymentStatus: 'pending',
          totalPaise: 50000,
          codDuePaise: 30000,
          otpRequired: false,
        );
        final api2 = _UpgradeApiClient(activeOrders: [contactlessCod]);
        final state2 = await _bootUpgradeState(api2, loggedIn: true);

        await tester.pumpWidget(
          MaterialApp(
            theme: DriverTheme.light(),
            home: Scaffold(
              body: DispatchMapScreen(
                state: state2,
                onJumpToOrdersTab: ({initialFilter}) {},
              ),
            ),
          ),
        );
        await tester.pump(const Duration(milliseconds: 100));
        expect(find.text('Collect ₹300 & Complete Delivery'), findsOneWidget);
      },
    );

    testWidgets(
      'EarningsCodScreen trusts ledger codCashInHandPaise=0 after full remittance, supports type=cod & type=bonus, and shows failed_count',
      (tester) async {
        _phoneViewport(tester);
        final api = _UpgradeApiClient(
          ledgerEntries: const [
            LedgerEntry(
              id: 'led-cod-1',
              entryType: 'cod_collected',
              amountPaise: 64500,
              status: 'posted',
              reference: 'ORD-9001',
              notes: 'Cash collected',
              createdAt: '2026-12-27T08:00:00Z',
            ),
            LedgerEntry(
              id: 'led-cod-2',
              entryType: 'cod_remitted',
              amountPaise: 64500,
              status: 'settled',
              reference: 'REM-9001',
              notes: 'Cash handed over to store cashier',
              createdAt: '2026-12-27T11:00:00Z',
            ),
            LedgerEntry(
              id: 'led-bonus-1',
              entryType: 'bonus',
              amountPaise: 15000,
              status: 'posted',
              reference: 'TIP-501',
              notes: 'Customer tip & peak incentive',
              createdAt: '2026-12-27T12:00:00Z',
            ),
          ],
        )..customStatistics = const DriverStatistics(
            totalDeliveries: 12,
            failedCount: 2,
            deliveredTodayCount: 4,
            earningsPaise: 42000,
            codCashInHandPaise: 64500, // stale feed stat — ledger has 0 after remittance!
            onTimeRatePct: 91,
          );

        final state = await _bootUpgradeState(api, loggedIn: true);
        expect(state.ledgerLoaded, isTrue);
        expect(state.ledgerPage.summary.codCashInHandPaise, 0);

        await tester.pumpWidget(
          MaterialApp(
            theme: DriverTheme.light(),
            home: Scaffold(
              body: AnimatedBuilder(
                animation: state,
                builder: (_, _) => EarningsCodScreen(state: state),
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();

        // KPI must show ₹0, NOT stale ₹645!
        final codKpi = find.byKey(const Key('kpi_cod_in_hand'));
        expect(
          find.descendant(of: codKpi, matching: find.text('₹0')),
          findsOneWidget,
        );
        expect(find.textContaining('2 failed'), findsOneWidget);

        // COD filter sends type=cod and displays BOTH cod_collected & cod_remitted
        final scroll = find
            .descendant(
              of: find.byType(EarningsCodScreen),
              matching: find.byType(Scrollable),
            )
            .first;
        await tester.scrollUntilVisible(
          find.byKey(const Key('ledger_filter_cod')),
          220,
          scrollable: scroll,
        );
        await tester.tap(find.byKey(const Key('ledger_filter_cod')));
        await tester.pumpAndSettle();

        expect(api.lastLedgerTypeFilter, 'cod');
        expect(find.byKey(const Key('ledger_entry_led-cod-1')), findsOneWidget);
        expect(find.byKey(const Key('ledger_entry_led-cod-2')), findsOneWidget);
        expect(find.byKey(const Key('ledger_entry_led-bonus-1')), findsNothing);

        // Tips / Bonus filter sends type=bonus
        await tester.tap(find.byKey(const Key('ledger_filter_bonus')));
        await tester.pumpAndSettle();

        expect(api.lastLedgerTypeFilter, 'bonus');
        expect(find.byKey(const Key('ledger_entry_led-bonus-1')), findsOneWidget);
        expect(find.byKey(const Key('ledger_entry_led-cod-1')), findsNothing);
      },
    );

    testWidgets(
      'Account alert toggles persist immediately with rollback on error, vehicle dropdown updates reactively, and Sound/Vibration toggles are independent',
      (tester) async {
        _phoneViewport(tester);
        final api = _UpgradeApiClient();
        final state = await _bootUpgradeState(api, loggedIn: true);

        await tester.pumpWidget(
          MaterialApp(
            theme: DriverTheme.light(),
            home: Scaffold(
              body: AnimatedBuilder(
                animation: state,
                builder: (_, _) => DriverAccountScreen(state: state),
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();

        final scroll = find
            .descendant(
              of: find.byType(DriverAccountScreen),
              matching: find.byType(Scrollable),
            )
            .first;

        // Toggle New Order Offer Alerts -> persists immediately via updateSettings
        await tester.scrollUntilVisible(
          find.byKey(const Key('toggle_notify_order')),
          200,
          scrollable: scroll,
        );
        await tester.tap(find.byKey(const Key('toggle_notify_order')));
        await tester.pumpAndSettle();

        expect(api.updateSettingsCallCount, 1);
        expect(state.driver!.notifyNewOrder, isFalse);

        // Toggle Share Phone -> persists immediately via updateSettings
        await tester.ensureVisible(
          find.byKey(const Key('toggle_share_phone')),
        );
        await tester.pumpAndSettle();
        await tester.tap(find.byKey(const Key('toggle_share_phone')));
        await tester.pumpAndSettle();
        expect(api.updateSettingsCallCount, 2);
        expect(state.driver!.sharePhone, isFalse);

        // Survives subsequent feed poll
        await state.refreshFeed(silent: true);
        expect(state.driver!.notifyNewOrder, isFalse);
        expect(state.driver!.sharePhone, isFalse);

        // Rollback on API error when toggling Chat Alerts
        api.failUpdateSettings = true;
        await tester.scrollUntilVisible(
          find.byKey(const Key('toggle_notify_chat')),
          200,
          scrollable: scroll,
        );
        await tester.tap(find.byKey(const Key('toggle_notify_chat')));
        await tester.pumpAndSettle();
        expect(state.driver!.notifyChat, isTrue); // rolled back cleanly!
        api.failUpdateSettings = false;

        // Sound and Vibration toggles operate independently
        await tester.scrollUntilVisible(
          find.byKey(const Key('toggle_sound')),
          200,
          scrollable: scroll,
        );
        await tester.tap(find.byKey(const Key('toggle_sound')));
        await tester.pumpAndSettle();
        expect(state.soundEnabled, isFalse);
        expect(state.vibrationEnabled, isTrue);

        await tester.scrollUntilVisible(
          find.byKey(const Key('toggle_vibration')),
          200,
          scrollable: scroll,
        );
        await tester.tap(find.byKey(const Key('toggle_vibration')));
        await tester.pumpAndSettle();
        expect(state.vibrationEnabled, isFalse);

        // Reactive vehicle dropdown updates when async feed changes vehicleType
        api.driver = DriverProfile(
          id: api.driver.id,
          userId: api.driver.userId,
          name: api.driver.name,
          vehicle: 'Mini Van',
          vehicleType: 'Mini Van',
          vehicleNumber: api.driver.vehicleNumber,
          isOnline: true,
        );
        await state.refreshFeed(silent: true);
        await tester.pumpAndSettle();
        await tester.scrollUntilVisible(
          find.byKey(const Key('vehicle_type_dropdown')),
          -250,
          scrollable: scroll,
        );
        expect(
          find.byKey(const ValueKey('vehicle_type_field_Mini Van')),
          findsOneWidget,
        );
        DriverToast.clearAll();
      },
    );

    testWidgets(
      'Offline updateOrderStatus optimistically updates active order stage and displays Offline Pending Sync badge',
      (tester) async {
        _phoneViewport(tester);
        final order = _buildOrder(id: 'ord-off-1', status: 'assigned');
        final api = _UpgradeApiClient(activeOrders: [order]);
        final state = await _bootUpgradeState(api, loggedIn: true);

        // Drop network after initial feed loaded
        api.simulateOffline = true;

        final ok = await state.updateOrderStatus(
          order.id,
          status: 'out_for_delivery',
        );
        expect(ok, isTrue);
        expect(state.hasPendingOfflineSync(order.id), isTrue);
        expect(state.activeOrders.single.status, 'out_for_delivery');

        await tester.pumpWidget(
          MaterialApp(
            theme: DriverTheme.light(),
            home: OrderExecutionScreen(state: state, orderId: order.id),
          ),
        );
        await tester.pumpAndSettle();

        expect(
          find.byKey(Key('offline_pending_sync_badge_${order.id}')),
          findsOneWidget,
        );
        expect(find.text('Offline · Pending Sync'), findsOneWidget);
        // Pickup slider is already replaced with Arrived slider (no duplicate pickup slide possible)
        expect(find.byKey(const Key('slide_start_delivery')), findsNothing);
        expect(find.byKey(const Key('slide_mark_arrived')), findsOneWidget);
        DriverToast.clearAll();
      },
    );

    testWidgets(
      'FleetTripRunner enforces 6-digit OTP + POD photo on OTP-gated stop, disables Delay when already delayed, and rejects dead dispatched status',
      (tester) async {
        _phoneViewport(tester);

        // Dead 'dispatched' status must NOT be considered active
        final deadTrip = FleetTrip.fromJson(const {
          'id': 'trip-dead',
          'trip_number': 'TRP-000',
          'trip_kind': 'customer_delivery',
          'status': 'dispatched',
          'stops': <dynamic>[],
        });
        expect(deadTrip.isActive, isFalse);

        // Stop JSON parsing of deliver_by_time & otp_required
        final parsedStop = FleetTripStop.fromJson(const {
          'id': 'stop-json',
          'trip_id': 'trip-1',
          'sequence': 1,
          'stop_type': 'customer_order',
          'label': 'Ananya Rao',
          'status': 'arrived',
          'address': '100ft Rd',
          'deliver_by_time': '2026-12-27T19:00:00Z',
          'otp_required': true,
        });
        expect(parsedStop.deliverByTime, '2026-12-27T19:00:00Z');
        expect(parsedStop.otpRequired, isTrue);

        const trip = FleetTrip(
          id: 'trip-1',
          tripNumber: 'TRP-901',
          tripKind: 'customer_delivery',
          status: 'in_transit',
          stops: [
            FleetTripStop(
              id: 'stop-otp-1',
              tripId: 'trip-1',
              orderId: 'ord-fleet-1',
              sequence: 1,
              stopType: 'customer_order',
              label: 'Ananya Rao',
              status: 'arrived',
              address: '42 Indiranagar, Bengaluru',
              deliverByTime: '2026-12-27T19:00:00Z',
              otpRequired: true,
            ),
            FleetTripStop(
              id: 'stop-delayed-2',
              tripId: 'trip-1',
              sequence: 2,
              stopType: 'branch_transfer',
              label: 'Koramangala Depot',
              status: 'delayed',
              address: 'Koramangala 4th Block',
              otpRequired: false,
            ),
          ],
        );

        final api = _UpgradeApiClient(fleetTrips: [trip]);
        final state = await _bootUpgradeState(api, loggedIn: true);

        await tester.pumpWidget(
          MaterialApp(
            theme: DriverTheme.light(),
            home: FleetTripRunnerScreen(
              state: state,
              tripId: trip.id,
              imagePickerHook: (_) async => (
                bytes: Uint8List.fromList([1, 2, 3, 4]),
                filename: 'fleet_pod.jpg',
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();

        // Already-delayed stop disables its Delay button
        final delayedBtn = tester.widget<OutlinedButton>(
          find.byKey(const Key('fleet_stop_delay_stop-delayed-2')),
        );
        expect(delayedBtn.onPressed, isNull);

        // OTP-gated arrived stop opens completion sheet requiring 6-digit OTP
        await tester.tap(
          find.byKey(const Key('fleet_stop_complete_stop-otp-1')),
        );
        await tester.pumpAndSettle();

        expect(find.byKey(const Key('fleet_stop_otp_input')), findsOneWidget);

        // Confirm button disabled before 6 digits
        final disabledConfirm = tester.widget<FilledButton>(
          find.byKey(const Key('fleet_stop_confirm_complete_btn')),
        );
        expect(disabledConfirm.onPressed, isNull);

        // Capture POD photo via hook
        await tester.tap(find.byKey(const Key('fleet_pod_camera_btn')));
        await tester.pumpAndSettle();
        expect(api.lastUploadedPhotoUrl, isNotNull);

        // Enter 6-digit OTP and submit
        await tester.enterText(
          find.byKey(const Key('fleet_stop_otp_input')),
          '123456',
        );
        await tester.pumpAndSettle();

        await tester.tap(
          find.byKey(const Key('fleet_stop_confirm_complete_btn')),
        );
        await tester.pumpAndSettle();

        expect(api.lastFleetStopOtp, '123456');
        expect(api.lastFleetStopPodUrl, isNotNull);
        DriverToast.clearAll();
      },
    );
  });
}
