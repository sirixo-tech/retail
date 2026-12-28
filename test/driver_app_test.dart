import 'dart:io';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:driver_app/core/api_client.dart';
import 'package:driver_app/core/location_service.dart';
import 'package:driver_app/core/models.dart';
import 'package:driver_app/core/navigation_launcher.dart';
import 'package:driver_app/core/offline_queue.dart';
import 'package:driver_app/core/theme.dart';
import 'package:driver_app/features/account/driver_account_screen.dart';
import 'package:driver_app/features/earnings/earnings_cod_screen.dart';
import 'package:driver_app/features/fleet/fleet_trip_runner_screen.dart';
import 'package:driver_app/features/offers/incoming_offer_overlay.dart';
import 'package:driver_app/features/orders/order_execution_screen.dart';
import 'package:driver_app/main.dart';
import 'package:driver_app/state/driver_state.dart';
import 'package:driver_app/widgets/driver_google_map.dart';
import 'package:driver_app/widgets/driver_toast.dart';
import 'package:driver_app/widgets/slide_to_confirm.dart';

class FakeLocationService implements DriverLocationService {
  DriverLocationFix? nextFix = DriverLocationFix(
    lat: 12.9716,
    lng: 77.5946,
    heading: 90,
    speedKmh: 24,
    accuracyM: 8,
    batteryPct: 86,
    recordedAt: DateTime(2026, 12, 19, 10, 30),
  );

  @override
  Future<bool> ensurePermission() async => true;

  @override
  Future<DriverLocationFix?> getCurrentFix() async => nextFix;

  @override
  Stream<DriverLocationFix>? watchPositionStream() => null;
}

class FakeDriverApiClient implements DriverApiClient {
  FakeDriverApiClient({
    DriverPortalAuthConfig? authConfig,
    MapsConfig? mapsConfig,
    DriverProfile? driver,
    List<DeliveryOrder>? incomingOffers,
    List<DeliveryOrder>? activeOrders,
    List<DeliveryOrder>? completedOrders,
    List<DeliveryOrder>? failedOrders,
    List<FleetTrip>? fleetTrips,
    List<LedgerEntry>? ledgerEntries,
  })  : authConfig = authConfig ?? const DriverPortalAuthConfig(),
        mapsConfig = mapsConfig ?? const MapsConfig(),
        driver = driver ?? _defaultDriver(),
        incomingOffers = List<DeliveryOrder>.from(incomingOffers ?? const []),
        activeOrders = List<DeliveryOrder>.from(activeOrders ?? const []),
        completedOrders = List<DeliveryOrder>.from(completedOrders ?? const []),
        failedOrders = List<DeliveryOrder>.from(failedOrders ?? const []),
        fleetTrips = List<FleetTrip>.from(fleetTrips ?? const []),
        ledgerEntries = List<LedgerEntry>.from(ledgerEntries ?? _defaultLedger());

  static DriverProfile _defaultDriver() => const DriverProfile(
        id: 'drv-1',
        userId: 'usr-1',
        name: 'Arjun Verma',
        phone: '+919876543210',
        email: 'arjun@taza.store',
        vehicle: 'Motorcycle',
        vehicleType: 'Motorcycle',
        vehicleNumber: 'KA-01-TA-2026',
        licenseNumber: 'DL-KA01-998877',
        isOnline: true,
        driverLat: 12.9716,
        driverLng: 77.5946,
        storeName: 'Taza Fresh Mart',
        storeAddress: '12th Main Indiranagar, Bengaluru',
        storeCity: 'Bengaluru',
        storeLat: 12.9784,
        storeLng: 77.6408,
        storeHasCoordinates: true,
      );

  static List<LedgerEntry> _defaultLedger() => const [
        LedgerEntry(
          id: 'led-1',
          entryType: 'delivery_fee',
          amountPaise: 5500,
          status: 'posted',
          reference: 'ORD-9001',
          notes: 'Delivery fee earned on OTP-verified POD',
          createdAt: '2026-12-19T08:15:00Z',
        ),
        LedgerEntry(
          id: 'led-2',
          entryType: 'cod_collected',
          amountPaise: 64500,
          status: 'posted',
          reference: 'ORD-9001',
          notes: 'COD cash collected by driver — pending store remittance',
          createdAt: '2026-12-19T08:15:00Z',
        ),
        LedgerEntry(
          id: 'led-3',
          entryType: 'payout',
          amountPaise: 42000,
          status: 'settled',
          reference: 'PAY-2026-12',
          notes: 'Weekly rider payout transferred to UPI',
          createdAt: '2026-12-18T18:00:00Z',
        ),
      ];

  DriverPortalAuthConfig authConfig;
  MapsConfig mapsConfig;
  DriverProfile driver;
  List<DeliveryOrder> incomingOffers;
  List<DeliveryOrder> activeOrders;
  List<DeliveryOrder> completedOrders;
  List<DeliveryOrder> failedOrders;
  List<FleetTrip> fleetTrips;
  List<LedgerEntry> ledgerEntries;

  final Map<String, List<DeliveryMessage>> messagesByOrder = {
    'ord-1': const [
      DeliveryMessage(
        id: 'm-1',
        sender: 'customer',
        senderName: 'Meera Nair',
        body: 'Please ring the side gate bell.',
        createdAt: '2026-12-19T09:05:00Z',
      ),
    ],
  };

  bool simulateOffline = false;
  String expectedDeliveryOtp = '482910';
  Map<String, dynamic>? nextLocationResponse;
  String? lastRequestedSlug;
  String? lastUploadedPhotoUrl;
  int? lastCodCollectedPaise;
  int locationPostCount = 0;
  int statusPostCount = 0;
  int getMeCallCount = 0;
  String? lastLedgerTypeFilter;
  String? lastFleetStopOtp;
  String? lastFleetStopPodUrl;
  DriverSettingsPayload? lastSavedSettings;
  String? lastMaskedCallOrderId;
  MaskedCallResult nextMaskedCallResult = const MaskedCallResult(
    mode: 'masked_bridge',
    status: 'connecting',
    brandCallerId: 'Super-K Delivery',
    message: 'Connecting your call via company bridge.',
  );

  String _baseUrl = 'http://localhost:8000';
  String? _token;

  @override
  void Function()? onUnauthorized;

  @override
  String get baseUrl => _baseUrl;

  @override
  String? get token => _token;

  @override
  void configure({String? baseUrl, String? token}) {
    if (baseUrl != null && baseUrl.isNotEmpty) _baseUrl = baseUrl;
    if (token != null) _token = token.isEmpty ? null : token;
  }

  @override
  String resolveMediaUrl(String? rawPath) {
    if (rawPath == null || rawPath.isEmpty) return '';
    if (rawPath.startsWith('http')) return rawPath;
    return '$_baseUrl$rawPath';
  }

  void _checkOnline() {
    if (simulateOffline) {
      throw const DriverApiException(
        message: 'No internet connection',
        code: 'network.offline',
        isNetworkError: true,
      );
    }
  }

  @override
  Future<DriverPortalAuthConfig> getPortalAuthConfig({String? storeSlug}) async {
    lastRequestedSlug = storeSlug;
    return DriverPortalAuthConfig(
      emailPassword: authConfig.emailPassword,
      mobileOtp: authConfig.mobileOtp,
      storeSlug: storeSlug,
    );
  }

  @override
  Future<MapsConfig> getPublicMapsConfig() async => mapsConfig;

  @override
  Future<OtpRequestResult> requestMobileOtp({
    required String mobile,
    String? storeSlug,
  }) async {
    return const OtpRequestResult(
      sent: true,
      portal: 'driver',
      channel: 'sms',
      maskedIdentifier: '******3210',
      devOtp: '654321',
    );
  }

  @override
  Future<DriverAuthResult> verifyMobileOtp({
    required String mobile,
    required String otp,
    String? storeSlug,
  }) async {
    if (otp != '654321') {
      throw const DriverApiException(
        message: 'Invalid verification code.',
        code: 'auth.invalid_otp',
        statusCode: 422,
      );
    }
    _token = 'tok_driver_otp_valid';
    return DriverAuthResult(
      token: _token!,
      staffId: driver.id,
      name: driver.name,
      phone: driver.phone,
    );
  }

  @override
  Future<DriverAuthResult> loginEmailPassword({
    required String email,
    required String password,
    String? storeSlug,
  }) async {
    if (email != 'arjun@taza.store' || password != 'secret123') {
      throw const DriverApiException(
        message: 'Invalid email or password.',
        code: 'auth.invalid_credentials',
        statusCode: 401,
      );
    }
    _token = 'tok_driver_email_valid';
    return DriverAuthResult(
      token: _token!,
      staffId: driver.id,
      name: driver.name,
      email: driver.email,
    );
  }

  @override
  Future<void> logout() async {
    _token = null;
  }

  @override
  Future<DriverProfile> getMe() async {
    getMeCallCount += 1;
    return driver;
  }

  @override
  Future<String?> refreshToken() async => _token;

  @override
  Future<DriverFeed> getFeed() async {
    _checkOnline();
    final codInHand = ledgerEntries
        .where((e) => e.entryType == 'cod_collected')
        .fold<int>(0, (s, e) => s + e.amountPaise);
    return DriverFeed(
      authenticated: true,
      driver: driver,
      incomingOffers: List<DeliveryOrder>.from(incomingOffers),
      activeOrders: List<DeliveryOrder>.from(activeOrders),
      completedOrders: List<DeliveryOrder>.from(completedOrders),
      failedOrders: List<DeliveryOrder>.from(failedOrders),
      statistics: DriverStatistics(
        avgEtaMinutes: 16,
        totalDeliveries: completedOrders.length + 12,
        deliveredTodayCount: completedOrders.length + 4,
        assignedCount: activeOrders.length,
        onRoadCount: activeOrders.where((o) => o.isOutForDelivery).length,
        deliveryFeesPaise: 68500,
        earningsPaise: 68500,
        totalDistanceKm: 42.6,
        codCashInHandPaise: codInHand,
        codOrdersCount: 3,
        prepaidOrdersCount: 9,
        onTimeRatePct: 96,
        weeklyBars: const [
          WeeklyBar(day: 'Mon', date: '2026-12-13', deliveries: 5, orderValuePaise: 120000, earningsPaise: 22500),
          WeeklyBar(day: 'Tue', date: '2026-12-14', deliveries: 7, orderValuePaise: 168000, earningsPaise: 31500),
          WeeklyBar(day: 'Wed', date: '2026-12-15', deliveries: 4, orderValuePaise: 98000, earningsPaise: 18000),
          WeeklyBar(day: 'Thu', date: '2026-12-16', deliveries: 9, orderValuePaise: 245000, earningsPaise: 40500),
          WeeklyBar(day: 'Fri', date: '2026-12-17', deliveries: 6, orderValuePaise: 155000, earningsPaise: 27000),
          WeeklyBar(day: 'Sat', date: '2026-12-18', deliveries: 11, orderValuePaise: 310000, earningsPaise: 49500),
          WeeklyBar(day: 'Sun', date: '2026-12-19', deliveries: 8, orderValuePaise: 215000, earningsPaise: 36000),
        ],
      ),
    );
  }

  @override
  Future<bool> setAvailability(bool isOnline) async {
    _checkOnline();
    driver = driver.copyWith(isOnline: isOnline);
    return isOnline;
  }

  @override
  Future<Map<String, dynamic>> sendLocation({
    required double lat,
    required double lng,
    double? heading,
    double? speed,
    double? accuracyM,
    int? batteryPct,
    String? tripId,
    String? orderId,
  }) async {
    _checkOnline();
    locationPostCount += 1;
    driver = driver.copyWith(driverLat: lat, driverLng: lng);
    return {
      'recorded': true,
      'driver_lat': lat,
      'driver_lng': lng,
      ...?nextLocationResponse,
    };
  }

  @override
  Future<Map<String, dynamic>> acceptOrder(
    String orderId, {
    String? idempotencyKey,
  }) async {
    _checkOnline();
    final idx = incomingOffers.indexWhere((o) => o.id == orderId);
    if (idx < 0) {
      throw const DriverApiException(
        message: 'Offer already claimed',
        code: 'order.already_assigned',
        statusCode: 409,
      );
    }
    final claimed = incomingOffers.removeAt(idx).copyWith(
          status: 'partner_assigned',
          deliveryStatus: 'assigned',
          deliveryStaffId: driver.id,
          deliveryStaffName: driver.name,
        );
    activeOrders.insert(0, claimed);
    return {'accepted': true, 'order_id': orderId};
  }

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
    _checkOnline();
    statusPostCount += 1;
    final idx = activeOrders.indexWhere((o) => o.id == orderId);
    if (idx < 0) {
      throw const DriverApiException(
        message: 'Order not found',
        code: 'resource.not_found',
        statusCode: 404,
      );
    }
    final order = activeOrders[idx];
    if (status == 'delivered') {
      if (order.otpRequired && otp != expectedDeliveryOtp) {
        throw const DriverApiException(
          message: 'The customer Delivery OTP does not match.',
          code: 'validation.invalid_otp',
          statusCode: 422,
        );
      }
      lastCodCollectedPaise = codCollectedPaise;
      final completed = order.copyWith(
        status: 'delivered',
        deliveryStatus: 'delivered',
        paymentStatus: 'captured',
        proofPhotoUrl: proofPhotoUrl,
      );
      activeOrders.removeAt(idx);
      completedOrders.insert(0, completed);
      if (order.isCod) {
        ledgerEntries.insert(
          0,
          LedgerEntry(
            id: 'led-cod-${order.id}',
            entryType: 'cod_collected',
            amountPaise: order.totalPaise,
            status: 'posted',
            reference: order.number,
            notes: 'COD cash collected by driver',
            createdAt: '2026-12-19T10:45:00Z',
          ),
        );
      }
      return {'order_id': orderId, 'status': 'delivered'};
    }
    if (status == 'failed') {
      final failed = order.copyWith(
        status: 'delivery_failed',
        deliveryStatus: 'failed',
        failureNote: note,
      );
      activeOrders.removeAt(idx);
      failedOrders.insert(0, failed);
      return {'order_id': orderId, 'status': 'failed'};
    }
    activeOrders[idx] = order.copyWith(
      status: status == 'assigned' ? 'partner_assigned' : status,
      deliveryStatus: status,
    );
    return {'order_id': orderId, 'status': status, 'delivery_status': status};
  }

  @override
  Future<String> uploadProofPhoto(
    String orderId, {
    required Uint8List bytes,
    required String filename,
  }) async {
    _checkOnline();
    lastUploadedPhotoUrl = '/api/v1/public/asset/pod/$orderId/$filename';
    return lastUploadedPhotoUrl!;
  }

  @override
  Future<List<DeliveryMessage>> getOrderMessages(String orderId) async {
    return List<DeliveryMessage>.from(messagesByOrder[orderId] ?? const []);
  }

  @override
  Future<List<DeliveryMessage>> sendOrderMessage(
    String orderId,
    String body,
  ) async {
    final list = List<DeliveryMessage>.from(messagesByOrder[orderId] ?? const []);
    list.add(
      DeliveryMessage(
        id: 'm-${list.length + 1}',
        sender: 'partner',
        senderName: driver.name,
        body: body,
        createdAt: '2026-12-19T09:12:00Z',
      ),
    );
    messagesByOrder[orderId] = list;
    return list;
  }

  @override
  Future<MaskedCallResult> initiateMaskedCustomerCall(String orderId) async {
    _checkOnline();
    lastMaskedCallOrderId = orderId;
    return nextMaskedCallResult;
  }

  @override
  Future<DriverSettingsPayload> updateSettings(
    DriverSettingsPayload settings,
  ) async {
    _checkOnline();
    lastSavedSettings = settings;
    driver = driver.copyWith(
      sharePhone: settings.sharePhone,
      notifyNewOrder: settings.notifyNewOrder,
      notifyChat: settings.notifyChat,
      vehicle: settings.vehicleType,
      vehicleType: settings.vehicleType,
      vehicleNumber: settings.vehicleNumber,
      licenseNumber: settings.licenseNumber,
      note: settings.note,
    );
    return settings;
  }

  @override
  Future<void> registerPushToken({
    required String token,
    required String platform,
    List<String>? topics,
  }) async {}

  @override
  Future<void> unregisterPushToken({required String token}) async {}

  @override
  Future<LedgerPage> getLedger({
    int page = 1,
    int perPage = 25,
    String? type,
  }) async {
    lastLedgerTypeFilter = type;
    final filtered = ledgerEntries.where((e) {
      if (type == null || type.isEmpty || type == 'all') return true;
      if (type == 'cod') {
        return e.entryType == 'cod_collected' || e.entryType == 'cod_remitted';
      }
      return e.entryType == type;
    }).toList();
    final codCollected = ledgerEntries
        .where((e) => e.entryType == 'cod_collected')
        .fold<int>(0, (s, e) => s + e.amountPaise);
    final codRemitted = ledgerEntries
        .where((e) => e.entryType == 'cod_remitted')
        .fold<int>(0, (s, e) => s + e.amountPaise);
    final codInHand = (codCollected - codRemitted).clamp(0, 1 << 31);
    final fees = ledgerEntries
        .where((e) => e.entryType == 'delivery_fee')
        .fold<int>(0, (s, e) => s + e.amountPaise);
    return LedgerPage(
      items: filtered,
      summary: LedgerSummary(
        totalEarnedPaise: fees + 63000,
        deliveryFeesPaise: fees,
        codCollectedPaise: codCollected,
        codRemittedPaise: codRemitted,
        codCashInHandPaise: codInHand,
        entriesCount: filtered.length,
      ),
      page: page,
      perPage: perPage,
      total: filtered.length,
      lastPage: 1,
    );
  }

  @override
  Future<List<FleetTrip>> getFleetTrips() async =>
      List<FleetTrip>.from(fleetTrips);

  @override
  Future<FleetStopUpdateResult> updateFleetStopStatus(
    String tripId,
    String stopId, {
    required String status,
    String? podPhotoUrl,
    String? notes,
    String? otp,
    String? idempotencyKey,
  }) async {
    _checkOnline();
    lastFleetStopOtp = otp;
    lastFleetStopPodUrl = podPhotoUrl;
    final tIdx = fleetTrips.indexWhere((t) => t.id == tripId);
    final trip = fleetTrips[tIdx];
    final nextStops = trip.stops.map((s) {
      if (s.id != stopId) return s;
      return s.copyWith(
        status: status,
        podPhotoUrl: podPhotoUrl,
        delayReason: status == 'delayed' ? notes : s.delayReason,
      );
    }).toList();
    final allDone = nextStops.isNotEmpty && nextStops.every((s) => s.isDone);
    final updatedTrip = trip.copyWith(
      stops: nextStops,
      status: status == 'delayed'
          ? 'delayed'
          : (allDone ? 'completed' : 'in_transit'),
    );
    fleetTrips[tIdx] = updatedTrip;
    return FleetStopUpdateResult(
      stop: nextStops.firstWhere((s) => s.id == stopId),
      trip: updatedTrip,
    );
  }

  @override
  Future<DirectionsResult> getDirections({
    required double originLat,
    required double originLng,
    required List<RoutePoint> stops,
    bool optimize = false,
  }) async {
    return DirectionsResult(
      polyline: '_p~iF~ps|U_ulLnnqC_mqNvxq`@',
      points: decodeGooglePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@'),
      totalDistanceKm: 3.4,
      totalDurationMinutes: 14,
      legs: const [DirectionsLeg(distanceKm: 3.4, durationMinutes: 14)],
    );
  }
}

DeliveryOrder _sampleOrder({
  String id = 'ord-1',
  String number = 'TZ-4012',
  String status = 'partner_assigned',
  String deliveryStatus = 'assigned',
  String paymentMethod = 'cod',
  String paymentStatus = 'pending',
  int totalPaise = 84500,
  int feePaise = 4500,
  String? deliveryStaffId = 'drv-1',
}) {
  return DeliveryOrder(
    id: id,
    number: number,
    status: status,
    deliveryStatus: deliveryStatus,
    deliveryStaffId: deliveryStaffId,
    deliveryStaffName: deliveryStaffId != null ? 'Arjun Verma' : null,
    customerName: 'Meera Nair',
    customerPhone: '+919900112233',
    address: '42 Palm Grove Rd, Indiranagar',
    city: 'Bengaluru',
    pincode: '560038',
    landmark: 'Near Metro Pillar 64',
    orderNotes: 'Keep chilled items upright',
    hasCoordinates: true,
    latitude: 12.9742,
    longitude: 77.6481,
    storeName: 'Taza Fresh Mart',
    storeAddress: '12th Main Indiranagar, Bengaluru',
    storeLat: 12.9784,
    storeLng: 77.6408,
    storeHasCoordinates: true,
    totalPaise: totalPaise,
    deliveryFeePaise: feePaise,
    earningPaise: feePaise,
    paymentMethod: paymentMethod,
    paymentStatus: paymentStatus,
    distanceKm: 2.8,
    etaMinutes: 14,
    itemsCount: 3,
    lines: const [
      DeliveryOrderLine(
        name: 'Organic Alphonso Mangoes 1kg',
        qty: 1,
        unitPricePaise: 54500,
        totalPaise: 54500,
      ),
      DeliveryOrderLine(
        name: 'A2 Gir Cow Milk 1L',
        qty: 2,
        unitPricePaise: 15000,
        totalPaise: 30000,
      ),
    ],
  );
}

FleetTrip _sampleFleetTrip() => const FleetTrip(
      id: 'trip-1',
      tripNumber: 'FLT-882',
      tripKind: 'branch_replenishment',
      status: 'in_transit',
      vehicleName: 'Tata Ace EV',
      vehicleNumber: 'KA-01-EV-9001',
      originStoreName: 'Taza Central Hub',
      totalLoadKg: 340,
      totalDistanceKm: 18.4,
      remainingDistanceKm: 12.2,
      stops: [
        FleetTripStop(
          id: 'stop-1',
          tripId: 'trip-1',
          sequence: 1,
          stopType: 'hub_pickup',
          label: 'Cold Storage Warehouse A',
          address: 'Peenya Industrial Estate, Bengaluru',
          lat: 13.0285,
          lng: 77.5197,
          loadKg: 180,
          status: 'pending',
          etaAt: '2026-12-19T11:00:00Z',
        ),
        FleetTripStop(
          id: 'stop-2',
          tripId: 'trip-1',
          sequence: 2,
          stopType: 'branch_transfer',
          label: 'Taza Indiranagar Branch',
          address: '100ft Road Indiranagar, Bengaluru',
          lat: 12.9784,
          lng: 77.6408,
          loadKg: 160,
          status: 'pending',
          etaAt: '2026-12-19T12:15:00Z',
        ),
      ],
    );

void _usePhoneViewport(WidgetTester tester) {
  tester.view.physicalSize = const Size(430, 932);
  tester.view.devicePixelRatio = 1.0;
  addTearDown(() {
    tester.view.resetPhysicalSize();
    tester.view.resetDevicePixelRatio();
  });
}

Future<DriverState> _bootState(
  FakeDriverApiClient api, {
  bool loggedIn = false,
  FakeLocationService? location,
  OfflineQueueStore? queue,
}) async {
  SharedPreferences.setMockInitialValues(
    loggedIn ? {'selfx_driver_token_v1': 'tok_preauth'} : <String, Object>{},
  );
  final state = DriverState(
    apiClient: api,
    locationService: location ?? FakeLocationService(),
    offlineQueue: queue ?? OfflineQueueStore(),
    enableTimers: false,
    useSecureStorage: false,
  );
  await state.initialize();
  return state;
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() {
    DriverToast.clearAll();
    DriverNavigationLauncher.testOpener = null;
  });

  tearDown(() {
    DriverToast.clearAll();
    DriverNavigationLauncher.testOpener = null;
  });

  // ---------------------------------------------------------------------------
  // STRICT AUTH POLICY TESTS (1–8)
  // ---------------------------------------------------------------------------
  group('Strict 2-Method Driver Auth Policy', () {
    testWidgets('1. Both methods enabled shows Mobile+OTP & Email+Pass, ZERO registration & ZERO Google button', (tester) async {
      final api = FakeDriverApiClient(
        authConfig: const DriverPortalAuthConfig(
          emailPassword: true,
          mobileOtp: true,
        ),
      );
      final state = await _bootState(api);

      await tester.pumpWidget(DriverApp(initialState: state, autoInitialize: false));
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('tab_mobile_otp')), findsOneWidget);
      expect(find.byKey(const Key('tab_email_password')), findsOneWidget);
      expect(find.textContaining('Register'), findsNothing);
      expect(find.textContaining('Sign up'), findsNothing);
      expect(find.textContaining('Create account'), findsNothing);
      expect(find.textContaining('Google'), findsNothing);
    });

    testWidgets('2. Mobile+OTP ONLY policy hides Email & Password tab', (tester) async {
      final api = FakeDriverApiClient(
        authConfig: const DriverPortalAuthConfig(
          emailPassword: false,
          mobileOtp: true,
        ),
      );
      final state = await _bootState(api);

      await tester.pumpWidget(DriverApp(initialState: state, autoInitialize: false));
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('driver_mobile_input')), findsOneWidget);
      expect(find.byKey(const Key('tab_email_password')), findsNothing);
      expect(find.byKey(const Key('driver_email_input')), findsNothing);
    });

    testWidgets('3. Email+Password ONLY policy hides Mobile OTP tab', (tester) async {
      final api = FakeDriverApiClient(
        authConfig: const DriverPortalAuthConfig(
          emailPassword: true,
          mobileOtp: false,
        ),
      );
      final state = await _bootState(api);

      await tester.pumpWidget(DriverApp(initialState: state, autoInitialize: false));
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('driver_email_input')), findsOneWidget);
      expect(find.byKey(const Key('driver_password_input')), findsOneWidget);
      expect(find.byKey(const Key('tab_mobile_otp')), findsNothing);
      expect(find.byKey(const Key('driver_mobile_input')), findsNothing);
    });

    testWidgets('4. Both auth methods disabled shows admin-disabled notice and no login buttons', (tester) async {
      final api = FakeDriverApiClient(
        authConfig: const DriverPortalAuthConfig(
          emailPassword: false,
          mobileOtp: false,
        ),
      );
      final state = await _bootState(api);

      await tester.pumpWidget(DriverApp(initialState: state, autoInitialize: false));
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('driver_auth_disabled_notice')), findsOneWidget);
      expect(find.byKey(const Key('send_otp_btn')), findsNothing);
      expect(find.byKey(const Key('email_login_btn')), findsNothing);
    });

    testWidgets('5. Mobile + 6-digit OTP flow with dev-OTP banner signs into DriverMainShell', (tester) async {
      final api = FakeDriverApiClient();
      final state = await _bootState(api);

      await tester.pumpWidget(DriverApp(initialState: state, autoInitialize: false));
      await tester.pumpAndSettle();

      await tester.enterText(find.byKey(const Key('driver_mobile_input')), '9876543210');
      await tester.tap(find.byKey(const Key('send_otp_btn')));
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('dev_otp_banner')), findsOneWidget);
      await tester.ensureVisible(find.byKey(const Key('autofill_dev_otp_btn')));
      await tester.tap(find.byKey(const Key('autofill_dev_otp_btn')));
      await tester.pumpAndSettle();

      // Dev Fill fills the 6 boxes and auto-triggers onCompleted verification.
      expect(state.isAuthenticated, isTrue);
      expect(find.byKey(const Key('duty_toggle_pill')), findsOneWidget);
      expect(find.text('Arjun Verma'), findsOneWidget);
    });

    testWidgets('6. Email & Password flow signs into DriverMainShell', (tester) async {
      _usePhoneViewport(tester);
      final api = FakeDriverApiClient();
      final state = await _bootState(api);

      await tester.pumpWidget(DriverApp(initialState: state, autoInitialize: false));
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('tab_email_password')));
      await tester.pumpAndSettle();

      await tester.enterText(find.byKey(const Key('driver_email_input')), 'arjun@taza.store');
      await tester.enterText(find.byKey(const Key('driver_password_input')), 'secret123');
      await tester.tap(find.byKey(const Key('email_login_btn')));
      await tester.pumpAndSettle();

      expect(state.isAuthenticated, isTrue);
      expect(find.text('Taza Fresh Mart'), findsWidgets);
    });

    testWidgets('7. Logout clears session and returns to DriverLoginScreen', (tester) async {
      _usePhoneViewport(tester);
      final api = FakeDriverApiClient();
      final state = await _bootState(api, loggedIn: true);

      await tester.pumpWidget(DriverApp(initialState: state, autoInitialize: false));
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('nav_tab_account')));
      await tester.pumpAndSettle();

      final accountScroll = find
          .descendant(
            of: find.byType(DriverAccountScreen),
            matching: find.byType(Scrollable),
          )
          .first;
      await tester.scrollUntilVisible(
        find.byKey(const Key('driver_logout_btn')),
        250,
        scrollable: accountScroll,
      );
      await tester.drag(accountScroll, const Offset(0, -180));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('driver_logout_btn')));
      await tester.pumpAndSettle();

      expect(state.isAuthenticated, isFalse);
      expect(find.byKey(const Key('tab_mobile_otp')), findsOneWidget);
    });

    testWidgets('8. Server URL / Store Slug modal reloads portal auth config with slug', (tester) async {
      _usePhoneViewport(tester);
      final api = FakeDriverApiClient();
      final state = await _bootState(api);

      await tester.pumpWidget(DriverApp(initialState: state, autoInitialize: false));
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('server_config_chip')));
      await tester.pumpAndSettle();

      await tester.enterText(find.byKey(const Key('server_url_input')), 'https://taza.example.com');
      await tester.enterText(find.byKey(const Key('store_slug_input')), 'taza-indiranagar');
      await tester.tap(find.byKey(const Key('save_server_config_btn')));
      await tester.pumpAndSettle();

      expect(state.serverBaseUrl, 'https://taza.example.com');
      expect(api.lastRequestedSlug, 'taza-indiranagar');
    });
  });

  // ---------------------------------------------------------------------------
  // DUTY TOGGLE & 30s INCOMING OFFER OVERLAY TESTS (9–12)
  // ---------------------------------------------------------------------------
  group('Duty Toggle & Incoming 30s Offer Overlay', () {
    testWidgets('9. Online/Offline duty pill toggles availability via API', (tester) async {
      final api = FakeDriverApiClient();
      final state = await _bootState(api, loggedIn: true);

      await tester.pumpWidget(DriverApp(initialState: state, autoInitialize: false));
      await tester.pumpAndSettle();

      expect(find.text('ONLINE'), findsOneWidget);
      await tester.tap(find.byKey(const Key('duty_toggle_pill')));
      await tester.pumpAndSettle();

      expect(state.isOnline, isFalse);
      expect(find.text('OFFLINE'), findsOneWidget);

      await tester.tap(find.byKey(const Key('duty_toggle_pill')));
      await tester.pumpAndSettle();
      expect(state.isOnline, isTrue);
      expect(find.text('ONLINE'), findsOneWidget);
    });

    testWidgets('10. Incoming 30s offer overlay pops automatically and Accept claims order', (tester) async {
      final offer = _sampleOrder(
        id: 'off-1',
        number: 'TZ-7711',
        status: 'ready',
        deliveryStatus: 'unassigned',
        deliveryStaffId: null,
      );
      final api = FakeDriverApiClient(incomingOffers: [offer]);
      final state = await _bootState(api, loggedIn: true);

      await tester.pumpWidget(DriverApp(initialState: state, autoInitialize: false));
      await tester.pump(const Duration(milliseconds: 100));

      expect(find.byKey(const Key('incoming_offer_overlay')), findsOneWidget);
      expect(find.text('Order #TZ-7711'), findsOneWidget);
      expect(find.textContaining('COD COLLECT'), findsOneWidget);
      expect(find.byKey(const Key('offer_countdown_text')), findsOneWidget);

      await tester.tap(find.byKey(const Key('offer_accept_btn')));
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('incoming_offer_overlay')), findsNothing);
      expect(state.activeOrders.length, 1);
      expect(state.activeOrders.first.id, 'off-1');
    });

    testWidgets('11. Incoming offer overlay Skip Order dismisses without claiming', (tester) async {
      final offer = _sampleOrder(
        id: 'off-2',
        number: 'TZ-7712',
        status: 'ready',
        deliveryStatus: 'unassigned',
        deliveryStaffId: null,
      );
      final api = FakeDriverApiClient(incomingOffers: [offer]);
      final state = await _bootState(api, loggedIn: true);

      await tester.pumpWidget(DriverApp(initialState: state, autoInitialize: false));
      await tester.pump(const Duration(milliseconds: 100));

      expect(find.byKey(const Key('incoming_offer_overlay')), findsOneWidget);
      await tester.tap(find.byKey(const Key('offer_skip_btn')));
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('incoming_offer_overlay')), findsNothing);
      expect(state.activeOrders, isEmpty);
      expect(state.incomingOffers.length, 1);
    });

    testWidgets('12. IncomingOfferOverlay countdown ticks down and auto-declines at 0s', (tester) async {
      var declined = false;
      final offer = _sampleOrder(
        id: 'off-3',
        number: 'TZ-7713',
        status: 'ready',
        deliveryStatus: 'unassigned',
        deliveryStaffId: null,
      );

      await tester.pumpWidget(
        MaterialApp(
          theme: DriverTheme.light(),
          home: IncomingOfferOverlay(
            order: offer,
            durationSeconds: 3,
            onAccept: () {},
            onDecline: () => declined = true,
          ),
        ),
      );

      expect(find.text('3s'), findsOneWidget);
      await tester.pump(const Duration(seconds: 1));
      expect(find.text('2s'), findsOneWidget);
      await tester.pump(const Duration(seconds: 2));
      expect(declined, isTrue);
    });
  });

  // ---------------------------------------------------------------------------
  // FULL LIFECYCLE, 6-DIGIT OTP, COD & PAY_AT_STORE, POD PHOTO, FAILED (13–18)
  // ---------------------------------------------------------------------------
  group('Order Execution Lifecycle, COD/Pay-At-Store, 6-Digit OTP & POD Photo', () {
    testWidgets('13. Full COD lifecycle: assigned -> out_for_delivery -> arrived -> COD check + 6-digit OTP + POD photo -> delivered', (tester) async {
      _usePhoneViewport(tester);
      final order = _sampleOrder(
        id: 'ord-cod',
        number: 'TZ-5001',
        paymentMethod: 'cod',
        totalPaise: 84500,
      );
      final api = FakeDriverApiClient(activeOrders: [order]);
      final state = await _bootState(api, loggedIn: true);

      await tester.pumpWidget(
        DriverApp(
          initialState: state,
          autoInitialize: false,
          imagePickerHook: (_) async => (
            bytes: Uint8List.fromList([1, 2, 3, 4]),
            filename: 'doorstep_pod.jpg',
          ),
        ),
      );
      await tester.pump(const Duration(milliseconds: 100));

      // Open Execution screen from Dispatch Details
      await tester.tap(find.byKey(const Key('dispatch_details_btn')));
      await tester.pumpAndSettle();

      // Stage 1: Slide to Pick Up Order -> out_for_delivery
      await tester.drag(find.byKey(const Key('slide_start_delivery')), const Offset(500, 0));
      await tester.pumpAndSettle();
      expect(state.findOrderById('ord-cod')?.deliveryStatus, 'out_for_delivery');

      // Stage 2: Slide to Mark Arrived -> arrived
      await tester.drag(find.byKey(const Key('slide_mark_arrived')), const Offset(500, 0));
      await tester.pumpAndSettle();
      expect(state.findOrderById('ord-cod')?.deliveryStatus, 'arrived');

      // Stage 3: Open Doorstep Handover Sheet
      await tester.tap(find.byKey(const Key('open_handover_sheet_btn')));
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('handover_cod_alert_box')), findsOneWidget);

      // Enter 6-digit OTP WITHOUT checking COD box -> button must stay disabled!
      await tester.enterText(find.byKey(const Key('handover_otp_input')), '482910');
      await tester.pumpAndSettle();
      final btnDisabled = tester.widget<FilledButton>(
        find.byKey(const Key('confirm_handover_btn')),
      );
      expect(btnDisabled.onPressed, isNull);

      // Capture & upload POD photo via Camera
      await tester.tap(find.byKey(const Key('pod_camera_btn')));
      await tester.pumpAndSettle();
      expect(api.lastUploadedPhotoUrl, contains('doorstep_pod.jpg'));

      // Check mandatory COD cash collection checkbox -> button now enabled!
      await tester.tap(find.byKey(const Key('handover_cod_checkbox')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('confirm_handover_btn')));
      await tester.pumpAndSettle();

      expect(state.activeOrders, isEmpty);
      expect(state.completedOrders.length, 1);
      expect(state.completedOrders.first.deliveryStatus, 'delivered');
      expect(api.lastCodCollectedPaise, 84500);
    });

    testWidgets('14. pay_at_store order is enforced as COD with mandatory cash collection checkbox', (tester) async {
      final order = _sampleOrder(
        id: 'ord-pas',
        number: 'TZ-5002',
        status: 'arrived',
        deliveryStatus: 'arrived',
        paymentMethod: 'pay_at_store',
        paymentStatus: 'pending',
        totalPaise: 52000,
      );
      expect(order.isCod, isTrue);
      expect(order.needsCodCollection, isTrue);

      final api = FakeDriverApiClient(activeOrders: [order]);
      final state = await _bootState(api, loggedIn: true);

      await tester.pumpWidget(
        MaterialApp(
          theme: DriverTheme.light(),
          builder: (_, child) => DriverToastHost(child: child!),
          home: OrderExecutionScreen(state: state, orderId: 'ord-pas'),
        ),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('open_handover_sheet_btn')));
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('handover_cod_alert_box')), findsOneWidget);
      await tester.enterText(find.byKey(const Key('handover_otp_input')), '482910');
      await tester.pumpAndSettle();

      // Still disabled before COD checkbox
      expect(
        tester.widget<FilledButton>(find.byKey(const Key('confirm_handover_btn'))).onPressed,
        isNull,
      );

      await tester.tap(find.byKey(const Key('handover_cod_checkbox')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('confirm_handover_btn')));
      await tester.pumpAndSettle();

      expect(api.lastCodCollectedPaise, 52000);
      expect(state.completedOrders.first.id, 'ord-pas');
    });

    testWidgets('15. Prepaid order skips COD checkbox but strictly requires 6-digit OTP', (tester) async {
      final order = _sampleOrder(
        id: 'ord-pre',
        number: 'TZ-5003',
        status: 'arrived',
        deliveryStatus: 'arrived',
        paymentMethod: 'upi',
        paymentStatus: 'captured',
        totalPaise: 39000,
      );
      expect(order.needsCodCollection, isFalse);

      final api = FakeDriverApiClient(activeOrders: [order]);
      final state = await _bootState(api, loggedIn: true);

      await tester.pumpWidget(
        MaterialApp(
          theme: DriverTheme.light(),
          builder: (_, child) => DriverToastHost(child: child!),
          home: OrderExecutionScreen(state: state, orderId: 'ord-pre'),
        ),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('open_handover_sheet_btn')));
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('handover_cod_alert_box')), findsNothing);

      // 4 digits is NOT enough — backend enforces 6-digit OTP
      await tester.enterText(find.byKey(const Key('handover_otp_input')), '4829');
      await tester.pumpAndSettle();
      expect(
        tester.widget<FilledButton>(find.byKey(const Key('confirm_handover_btn'))).onPressed,
        isNull,
      );

      // 6 digits enables confirm
      await tester.enterText(find.byKey(const Key('handover_otp_input')), '482910');
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('confirm_handover_btn')));
      await tester.pumpAndSettle();

      expect(api.lastCodCollectedPaise, isNull);
      expect(state.completedOrders.first.id, 'ord-pre');
    });

    testWidgets('16. Wrong 6-digit OTP displays top-right DriverToast error and stays on sheet', (tester) async {
      final order = _sampleOrder(
        id: 'ord-bad-otp',
        status: 'arrived',
        deliveryStatus: 'arrived',
        paymentMethod: 'upi',
        paymentStatus: 'captured',
      );
      final api = FakeDriverApiClient(activeOrders: [order]);
      final state = await _bootState(api, loggedIn: true);

      await tester.pumpWidget(
        MaterialApp(
          theme: DriverTheme.light(),
          builder: (_, child) => DriverToastHost(child: child!),
          home: OrderExecutionScreen(state: state, orderId: 'ord-bad-otp'),
        ),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('open_handover_sheet_btn')));
      await tester.pumpAndSettle();
      await tester.enterText(find.byKey(const Key('handover_otp_input')), '111111');
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('confirm_handover_btn')));
      await tester.pump(const Duration(milliseconds: 250));

      expect(find.byKey(const Key('driver_toast_card')), findsOneWidget);
      expect(find.textContaining('OTP does not match'), findsOneWidget);
      expect(find.byKey(const Key('doorstep_handover_sheet')), findsOneWidget);
      DriverToast.clearAll();
      await tester.pump();
    });

    testWidgets('17. SlideToConfirm snaps back on short drag and confirms only on full drag', (tester) async {
      var confirmedCount = 0;
      await tester.pumpWidget(
        MaterialApp(
          theme: DriverTheme.light(),
          home: Scaffold(
            body: Padding(
              padding: const EdgeInsets.all(20),
              child: SlideToConfirm(
                key: const Key('test_slider'),
                label: 'Slide to Pick Up Order',
                animateShimmer: false,
                onConfirmed: () => confirmedCount += 1,
              ),
            ),
          ),
        ),
      );

      // Short accidental drag (<78%) -> snaps back
      await tester.drag(find.byKey(const Key('test_slider')), const Offset(80, 0));
      await tester.pump(const Duration(milliseconds: 350));
      expect(confirmedCount, 0);

      // Deliberate full drag -> confirms!
      await tester.drag(find.byKey(const Key('test_slider')), const Offset(500, 0));
      await tester.pump(const Duration(milliseconds: 400));
      expect(confirmedCount, 1);
    });

    testWidgets('18. Mark Failed Delivery modal marks order failed and buckets into History tab', (tester) async {
      _usePhoneViewport(tester);
      final order = _sampleOrder(id: 'ord-fail', number: 'TZ-6601');
      final api = FakeDriverApiClient(activeOrders: [order]);
      final state = await _bootState(api, loggedIn: true);

      await tester.pumpWidget(DriverApp(initialState: state, autoInitialize: false));
      await tester.pump(const Duration(milliseconds: 100));

      await tester.tap(find.byKey(const Key('dispatch_details_btn')));
      await tester.pumpAndSettle();

      final execScroll = find
          .descendant(
            of: find.byType(OrderExecutionScreen),
            matching: find.byType(Scrollable),
          )
          .first;
      await tester.scrollUntilVisible(
        find.byKey(const Key('mark_failed_open_btn')),
        250,
        scrollable: execScroll,
      );
      await tester.tap(find.byKey(const Key('mark_failed_open_btn')));
      await tester.pumpAndSettle();

      await tester.tap(find.text('Wrong address'));
      await tester.enterText(find.byKey(const Key('failed_note_input')), 'Building demolished');
      await tester.tap(find.byKey(const Key('confirm_failed_btn')));
      await tester.pumpAndSettle();

      expect(state.activeOrders, isEmpty);
      expect(state.failedOrders.length, 1);
      expect(state.failedOrders.first.failureNote, contains('Wrong address'));

      // Dismiss the top-right failure toast, then verify History tab buckets the failed order cleanly
      if (find.byKey(const Key('driver_toast_card')).evaluate().isNotEmpty) {
        await tester.tap(find.byKey(const Key('driver_toast_card')).first);
        await tester.pumpAndSettle();
      }
      await tester.tap(find.byKey(const Key('nav_tab_orders')));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.byKey(const Key('orders_filter_history')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('orders_filter_history')));
      await tester.pumpAndSettle();

      expect(find.text('#TZ-6601'), findsOneWidget);
      expect(find.text('FAILED'), findsOneWidget);
    });
  });

  // ---------------------------------------------------------------------------
  // LIVE CHAT, FLEET MULTI-STOP TRIPS, EARNINGS & ACCOUNT TESTS (19–24)
  // ---------------------------------------------------------------------------
  group('Chat, Fleet Trips, Earnings & Account', () {
    testWidgets('19. Customer live chat sheet loads thread, sends quick-reply chip & custom message', (tester) async {
      _usePhoneViewport(tester);
      final order = _sampleOrder(id: 'ord-1', number: 'TZ-4012');
      final api = FakeDriverApiClient(activeOrders: [order]);
      final state = await _bootState(api, loggedIn: true);

      await tester.pumpWidget(DriverApp(initialState: state, autoInitialize: false));
      await tester.pump(const Duration(milliseconds: 100));

      await tester.tap(find.byKey(const Key('dispatch_chat_btn')));
      await tester.pumpAndSettle();

      expect(find.text('Please ring the side gate bell.'), findsOneWidget);

      // Tap quick-reply chip
      await tester.ensureVisible(find.text('At your gate'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('At your gate'));
      await tester.pumpAndSettle();
      expect(find.text('At your gate'), findsWidgets);

      // Send custom text
      await tester.enterText(find.byKey(const Key('chat_message_input')), 'Here with your mangoes!');
      await tester.tap(find.byKey(const Key('chat_send_btn')));
      await tester.pumpAndSettle();

      expect(find.text('Here with your mangoes!'), findsOneWidget);
      expect(state.messagesFor('ord-1').length, 3);
    });

    testWidgets('20. Fleet multi-stop trip runner transitions stop en_route -> arrived -> completed & delay', (tester) async {
      _usePhoneViewport(tester);
      final api = FakeDriverApiClient(fleetTrips: [_sampleFleetTrip()]);
      final state = await _bootState(api, loggedIn: true);

      await tester.pumpWidget(
        MaterialApp(
          theme: DriverTheme.light(),
          builder: (_, child) => DriverToastHost(child: child!),
          home: FleetTripRunnerScreen(state: state, tripId: 'trip-1'),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('Trip FLT-882'), findsOneWidget);
      expect(find.text('Cold Storage Warehouse A'), findsOneWidget);

      // Stop 1: pending -> en_route -> arrived -> completed
      await tester.ensureVisible(find.byKey(const Key('fleet_stop_enroute_stop-1')));
      await tester.tap(find.byKey(const Key('fleet_stop_enroute_stop-1')));
      await tester.pumpAndSettle();
      expect(state.findTripById('trip-1')!.stops.first.status, 'en_route');

      await tester.ensureVisible(find.byKey(const Key('fleet_stop_arrive_stop-1')));
      await tester.tap(find.byKey(const Key('fleet_stop_arrive_stop-1')));
      await tester.pumpAndSettle();
      expect(state.findTripById('trip-1')!.stops.first.status, 'arrived');

      await tester.ensureVisible(find.byKey(const Key('fleet_stop_complete_stop-1')));
      await tester.tap(find.byKey(const Key('fleet_stop_complete_stop-1')));
      await tester.pumpAndSettle();
      expect(state.findTripById('trip-1')!.stops.first.status, 'completed');

      // Stop 2: report delay
      await tester.scrollUntilVisible(find.byKey(const Key('fleet_stop_delay_stop-2')), 200);
      await tester.tap(find.byKey(const Key('fleet_stop_delay_stop-2')));
      await tester.pumpAndSettle();
      expect(state.findTripById('trip-1')!.stops[1].status, 'delayed');
    });

    testWidgets('21. Earnings & COD Cash-in-Hand screen renders KPIs, 7-day chart & filterable ledger', (tester) async {
      _usePhoneViewport(tester);
      final api = FakeDriverApiClient();
      final state = await _bootState(api, loggedIn: true);

      await tester.pumpWidget(DriverApp(initialState: state, autoInitialize: false));
      await tester.pump(const Duration(milliseconds: 100));

      await tester.tap(find.byKey(const Key('nav_tab_earnings')));
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('kpi_today_deliveries')), findsOneWidget);
      expect(find.byKey(const Key('kpi_total_earned')), findsOneWidget);
      expect(find.byKey(const Key('kpi_cod_in_hand')), findsOneWidget);
      expect(find.byKey(const Key('kpi_on_time_rate')), findsOneWidget);
      expect(find.byKey(const Key('cod_settlement_card')), findsOneWidget);
      expect(find.byKey(const Key('weekly_bar_chart')), findsOneWidget);
      expect(find.text('₹645'), findsWidgets);

      // Tap day bar Mon
      await tester.ensureVisible(find.byKey(const Key('weekly_bar_day_0')));
      await tester.tap(find.byKey(const Key('weekly_bar_day_0')));
      await tester.pumpAndSettle();
      expect(find.textContaining('Mon: 5'), findsOneWidget);

      // Filter ledger to COD only
      final earningsScroll = find
          .descendant(
            of: find.byType(EarningsCodScreen),
            matching: find.byType(Scrollable),
          )
          .first;
      await tester.scrollUntilVisible(
        find.byKey(const Key('ledger_filter_cod')),
        250,
        scrollable: earningsScroll,
      );
      await tester.tap(find.byKey(const Key('ledger_filter_cod')));
      await tester.pumpAndSettle();
      expect(api.lastLedgerTypeFilter, 'cod');
      expect(find.byKey(const Key('ledger_entry_led-2')), findsOneWidget);
      expect(find.byKey(const Key('ledger_entry_led-3')), findsNothing);
    });

    testWidgets('22. Account screen saves vehicle type, plate number, license & note to API', (tester) async {
      _usePhoneViewport(tester);
      final api = FakeDriverApiClient();
      final state = await _bootState(api, loggedIn: true);

      await tester.pumpWidget(DriverApp(initialState: state, autoInitialize: false));
      await tester.pump(const Duration(milliseconds: 100));

      await tester.tap(find.byKey(const Key('nav_tab_account')));
      await tester.pumpAndSettle();

      await tester.enterText(find.byKey(const Key('vehicle_plate_input')), 'ka-05-ev-7788');
      await tester.enterText(find.byKey(const Key('license_number_input')), 'DL-KA05-112233');
      await tester.enterText(find.byKey(const Key('dispatch_note_input')), 'Insulated box installed');

      final accountScroll = find
          .descendant(
            of: find.byType(DriverAccountScreen),
            matching: find.byType(Scrollable),
          )
          .first;
      await tester.scrollUntilVisible(
        find.byKey(const Key('save_driver_settings_btn')),
        200,
        scrollable: accountScroll,
      );
      await tester.tap(find.byKey(const Key('save_driver_settings_btn')));
      await tester.pumpAndSettle();

      expect(api.lastSavedSettings, isNotNull);
      expect(api.lastSavedSettings!.vehicleNumber, 'KA-05-EV-7788');
      expect(api.lastSavedSettings!.licenseNumber, 'DL-KA05-112233');
      expect(state.driver!.note, 'Insulated box installed');
    });

    testWidgets('23. Dark mode toggle switches theme between Taza light cream and dark espresso', (tester) async {
      _usePhoneViewport(tester);
      final api = FakeDriverApiClient();
      final state = await _bootState(api, loggedIn: true);

      await tester.pumpWidget(DriverApp(initialState: state, autoInitialize: false));
      await tester.pump(const Duration(milliseconds: 100));

      expect(state.darkMode, isFalse);
      await tester.tap(find.byKey(const Key('nav_tab_account')));
      await tester.pumpAndSettle();

      final accountScroll = find
          .descendant(
            of: find.byType(DriverAccountScreen),
            matching: find.byType(Scrollable),
          )
          .first;
      await tester.scrollUntilVisible(
        find.byKey(const Key('toggle_dark_mode')),
        250,
        scrollable: accountScroll,
      );
      await tester.drag(accountScroll, const Offset(0, -160));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('toggle_dark_mode')));
      await tester.pumpAndSettle();

      expect(state.darkMode, isTrue);
      final app = tester.widget<MaterialApp>(find.byType(MaterialApp));
      expect(app.themeMode, ThemeMode.dark);
    });

    testWidgets('24. 1-Tap Turn-by-Turn Navigation & Call Customer invoke platform URIs', (tester) async {
      _usePhoneViewport(tester);
      final launched = <Uri>[];
      DriverNavigationLauncher.testOpener = (uri) async {
        launched.add(uri);
        return true;
      };

      final order = _sampleOrder(id: 'ord-nav');
      final api = FakeDriverApiClient(activeOrders: [order]);
      final state = await _bootState(api, loggedIn: true);

      await tester.pumpWidget(DriverApp(initialState: state, autoInitialize: false));
      await tester.pump(const Duration(milliseconds: 100));

      // Before pickup (assigned), navigation targets the Store pickup coords.
      expect(find.text('Navigate to Store'), findsOneWidget);
      await tester.tap(find.byKey(const Key('dispatch_nav_btn')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('dispatch_call_btn')));
      await tester.pumpAndSettle();

      expect(
        launched.any((u) => u.toString().contains('12.9784,77.6408')),
        isTrue,
      );
      expect(
        launched.any((u) => u.scheme == 'tel' && u.path == '+919900112233'),
        isTrue,
      );

      // Once picked up (out_for_delivery), navigation switches to Customer dropoff.
      launched.clear();
      await state.updateOrderStatus(order.id, status: 'out_for_delivery');
      await tester.pumpAndSettle();
      expect(find.text('Navigate to Customer'), findsOneWidget);
      await tester.tap(find.byKey(const Key('dispatch_nav_btn')));
      await tester.pumpAndSettle();
      expect(
        launched.any((u) => u.toString().contains('12.9742,77.6481')),
        isTrue,
      );
    });
  });

  // ---------------------------------------------------------------------------
  // TOASTS, ZERO SNACKBAR AUDIT, OFFLINE QUEUE & CORE UTILITIES (25–30)
  // ---------------------------------------------------------------------------
  group('Top-Right Toast, Offline Queue & Core Utilities', () {
    testWidgets('25. Top-right DriverToast renders cleanly and codebase has ZERO ScaffoldMessenger.showSnackBar', (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          theme: DriverTheme.light(),
          builder: (_, child) => DriverToastHost(child: child!),
          home: const Scaffold(body: SizedBox.shrink()),
        ),
      );

      DriverToast.success('Order synced!', title: 'Live Dispatch');
      await tester.pump(const Duration(milliseconds: 250));

      expect(find.byKey(const Key('driver_toast_card')), findsOneWidget);
      expect(find.text('Order synced!'), findsOneWidget);
      expect(find.text('Live Dispatch'), findsOneWidget);

      // Tap toast to dismiss immediately
      await tester.tap(find.byKey(const Key('driver_toast_card')));
      await tester.pump();
      expect(find.byKey(const Key('driver_toast_card')), findsNothing);

      // Static audit across every Dart file in lib/
      final libDir = Directory('lib');
      final dartFiles = libDir
          .listSync(recursive: true)
          .whereType<File>()
          .where((f) => f.path.endsWith('.dart'));
      for (final file in dartFiles) {
        final content = file.readAsStringSync();
        expect(
          content.contains('showSnackBar'),
          isFalse,
          reason: 'Forbidden showSnackBar found in ${file.path}',
        );
      }
    });

    test('26. Offline queue enqueues GPS heartbeat when network drops and flushes when online', () async {
      final api = FakeDriverApiClient();
      final state = await _bootState(api, loggedIn: true);

      api.simulateOffline = true;
      final sentOffline = await state.sendLocationHeartbeatNow(silent: true);
      expect(sentOffline, isFalse);
      expect(state.queuedActionsCount, 1);
      expect(state.queuedActions.first.kind, 'location');

      api.simulateOffline = false;
      final flushed = await state.flushOfflineQueue(silent: true);
      expect(flushed, 1);
      expect(state.queuedActionsCount, 0);
      expect(api.locationPostCount, 1);
    });

    testWidgets('27. Offline status update queues locally, displays header queued badge, and flushes online', (tester) async {
      final order = _sampleOrder(id: 'ord-q', status: 'out_for_delivery', deliveryStatus: 'out_for_delivery');
      final api = FakeDriverApiClient(activeOrders: [order]);
      final state = await _bootState(api, loggedIn: true);

      await tester.pumpWidget(DriverApp(initialState: state, autoInitialize: false));
      await tester.pump(const Duration(milliseconds: 100));

      api.simulateOffline = true;
      await state.updateOrderStatus('ord-q', status: 'arrived');
      await tester.pump();

      expect(state.queuedActionsCount, 1);
      expect(find.byKey(const Key('header_offline_queue_badge')), findsOneWidget);
      expect(find.text('1 queued'), findsOneWidget);

      api.simulateOffline = false;
      await tester.tap(find.byKey(const Key('header_offline_queue_badge')));
      await tester.pumpAndSettle();

      expect(state.queuedActionsCount, 0);
      expect(api.statusPostCount, 1);
    });

    test('28. OfflineQueueStore persists across reload and caps location backlog while keeping status updates', () async {
      SharedPreferences.setMockInitialValues({});
      final store1 = OfflineQueueStore(storageKey: 'test_queue_cap');
      await store1.load();

      await store1.enqueue(const QueuedAction(
        id: 'status-keep',
        kind: 'order_status',
        payload: {'order_id': 'o1', 'status': 'arrived'},
        createdAt: '2026-12-19T10:00:00Z',
      ));
      for (var i = 0; i < 20; i++) {
        await store1.enqueue(QueuedAction(
          id: 'loc-$i',
          kind: 'location',
          payload: {'lat': 12.97 + i * 0.001, 'lng': 77.59},
          createdAt: '2026-12-19T10:00:${i.toString().padLeft(2, '0')}Z',
        ));
      }

      final store2 = OfflineQueueStore(storageKey: 'test_queue_cap');
      final reloaded = await store2.load();
      expect(reloaded.any((a) => a.id == 'status-keep'), isTrue);
      final locCount = reloaded.where((a) => a.kind == 'location').length;
      expect(locCount, OfflineQueueStore.maxLocationBacklog);
    });

    testWidgets('29. Google Encoded Polyline decoder & DriverGoogleMap fallback canvas render cleanly', (tester) async {
      final decoded = decodeGooglePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
      expect(decoded.length, 3);
      expect(decoded.first.lat, closeTo(38.5, 0.01));
      expect(decoded.first.lng, closeTo(-120.2, 0.01));

      await tester.pumpWidget(
        MaterialApp(
          theme: DriverTheme.light(),
          home: Scaffold(
            body: DriverGoogleMap(
              mapsConfig: const MapsConfig(apiKey: 'AIzaTestKey', enabled: true),
              driverLat: 12.9716,
              driverLng: 77.5946,
              storeLat: 12.9784,
              storeLng: 77.6408,
              customerLat: 12.9742,
              customerLng: 77.6481,
              distanceKm: 2.8,
              etaMinutes: 14,
              forceCanvasFallback: true,
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('driver_route_canvas_map')), findsOneWidget);
      expect(find.text('Google Maps Live'), findsOneWidget);
      expect(find.text('2.8 km · 14 min'), findsOneWidget);
    });

    test('30. DioDriverApiClient resolves relative media URLs & DriverType formats INR currency cleanly', () {
      final client = DioDriverApiClient(baseUrl: 'https://api.taza.store/');
      expect(
        client.resolveMediaUrl('/api/v1/public/asset/pod/123.jpg'),
        'https://api.taza.store/api/v1/public/asset/pod/123.jpg',
      );
      expect(
        client.resolveMediaUrl('https://cdn.taza.store/img.png'),
        'https://cdn.taza.store/img.png',
      );
      expect(DriverType.money(125000), '₹1,250');
      expect(DriverType.money(84550), '₹845.50');
      expect(DriverType.distance(3.46), '3.5 km');
      expect(DriverType.initials('Arjun Verma'), 'AV');
    });

    testWidgets(
      '31. Hardware GPS dual-source parsing from Profile, FleetTrip & sendLocation updates Duty Header, Account Diagnostics & Fleet Runner',
      (tester) async {
        // 1. Model parsing verification
        final parsedDriver = DriverProfile.fromJson({
          'id': 'drv-hw-1',
          'user_id': 'usr-hw-1',
          'name': 'Arjun Verma',
          'store_name': 'Taza Fresh Mart',
          'gps_source': 'hardware_primary',
          'hardware_device_active': true,
          'hardware_last_ping_at': '2026-12-24T05:30:00Z',
        });
        expect(parsedDriver.gpsSource, 'hardware_primary');
        expect(parsedDriver.hardwareDeviceActive, isTrue);
        expect(parsedDriver.isHardwareGpsPrimary, isTrue);
        expect(parsedDriver.hardwareLastPingAt, isNotNull);

        final parsedTrip = FleetTrip.fromJson({
          'id': 'trip-hw-1',
          'trip_number': 'TRP-HW-01',
          'trip_kind': 'branch_replenishment',
          'status': 'in_transit',
          'gps_source': 'hardware_primary',
          'hardware_device_active': true,
          'hardware_last_ping_at': '2026-12-24T05:32:00Z',
          'stops': const [],
        });
        expect(parsedTrip.gpsSource, 'hardware_primary');
        expect(parsedTrip.hardwareDeviceActive, isTrue);
        expect(parsedTrip.isHardwareGpsPrimary, isTrue);
        expect(parsedTrip.hardwareLastPingAt, isNotNull);

        // 2. Start in default phone_primary mode -> sendLocation response flips to hardware_primary
        final api = FakeDriverApiClient(fleetTrips: [parsedTrip]);
        final state = await _bootState(api, loggedIn: true);

        // Active fleet trip reports hardware_primary -> synced on load
        expect(state.isHardwareGpsPrimary, isTrue);
        expect(state.gpsSourceLabel, 'Vehicle GPS Active (Hardware)');

        // Render full DriverMainShell -> verify Duty Header badge
        await tester.pumpWidget(
          DriverApp(initialState: state, autoInitialize: false),
        );
        await tester.pump(const Duration(milliseconds: 100));

        expect(find.byKey(const Key('header_gps_source_chip')), findsOneWidget);
        expect(find.text('Vehicle GPS Active (Hardware)'), findsWidgets);

        // Switch to Account tab -> verify Live GPS Diagnostics card shows Hardware GPS badge & standby explanation
        await tester.tap(find.byKey(const Key('nav_tab_account')));
        await tester.pumpAndSettle();
        await tester.scrollUntilVisible(
          find.byKey(const Key('gps_diagnostics_card')),
          200,
          scrollable: find
              .descendant(
                of: find.byType(DriverAccountScreen),
                matching: find.byType(Scrollable),
              )
              .first,
        );
        expect(find.byKey(const Key('account_gps_source_chip')), findsOneWidget);
        expect(find.textContaining('Phone GPS standing by as automatic fallback'), findsOneWidget);

        // Now sendLocation() returns phone_fallback (hardware tracker dropped offline)
        api.nextLocationResponse = {
          'gps_source': 'phone_fallback',
          'hardware_device_active': false,
          'hardware_last_ping_at': null,
        };
        final sent = await state.sendLocationHeartbeatNow(silent: true);
        expect(sent, isTrue);
        expect(state.gpsSource, 'phone_fallback');
        expect(state.hardwareDeviceActive, isFalse);
        expect(state.isHardwareGpsPrimary, isFalse);
        expect(state.gpsSourceLabel, 'Phone GPS Fallback');

        await tester.pumpAndSettle();
        expect(find.text('Phone GPS Fallback'), findsWidgets);

        // FleetTripRunnerScreen shows trip's Vehicle GPS Active (Hardware) badge
        await tester.pumpWidget(
          MaterialApp(
            theme: DriverTheme.light(),
            home: FleetTripRunnerScreen(state: state, tripId: 'trip-hw-1'),
          ),
        );
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('fleet_trip_gps_source_chip')), findsOneWidget);
        expect(find.text('Vehicle GPS Active (Hardware)'), findsOneWidget);
      },
    );

    testWidgets(
      '32. Masked Branded Calling hides raw customer digits, shows connecting modal for masked_bridge, and dials virtual_number / fallback cleanly',
      (tester) async {
        final dialedUris = <Uri>[];
        DriverNavigationLauncher.testOpener = (uri) async {
          dialedUris.add(uri);
          return true;
        };
        addTearDown(() => DriverNavigationLauncher.testOpener = null);

        final maskedOrder = DeliveryOrder.fromJson({
          'id': 'ord-masked-1',
          'number': 'TZ-MSK-101',
          'status': 'out_for_delivery',
          'delivery_status': 'out_for_delivery',
          'customer_name': 'Priya Menon',
          'customer_phone': '******4321',
          'address': '42 Indiranagar 2nd Stage',
          'city': 'Bengaluru',
          'pincode': '560038',
          'total_paise': 45000,
          'delivery_fee_paise': 4000,
          'payment_method': 'upi',
          'payment_status': 'captured',
          'masked_calling_enabled': true,
          'can_call_customer': true,
        });

        expect(maskedOrder.maskedCallingEnabled, isTrue);
        expect(maskedOrder.canCallCustomer, isTrue);
        expect(maskedOrder.shouldUseMaskedCalling, isTrue);
        expect(
          maskedOrder.customerContactDisplay,
          'Protected Number · Company Line',
        );

        final api = FakeDriverApiClient(activeOrders: [maskedOrder]);
        final state = await _bootState(api, loggedIn: true);

        await tester.pumpWidget(
          MaterialApp(
            theme: DriverTheme.light(),
            builder: (_, child) => DriverToastHost(child: child!),
            home: OrderExecutionScreen(
              state: state,
              orderId: 'ord-masked-1',
            ),
          ),
        );
        await tester.pumpAndSettle();

        // Raw/masked digits must NOT be shown; Protected Number label must render
        expect(find.text('Protected Number · Company Line'), findsOneWidget);
        expect(find.text('******4321'), findsNothing);

        // Mode 1: masked_bridge -> opens clean connecting modal with brandCallerId
        await tester.tap(find.byKey(const Key('exec_call_btn')));
        await tester.pumpAndSettle();
        expect(api.lastMaskedCallOrderId, 'ord-masked-1');
        expect(find.byKey(const Key('masked_call_connecting_sheet')), findsOneWidget);
        expect(
          find.text('Connecting via Company Delivery Line…'),
          findsOneWidget,
        );
        expect(
          find.textContaining(
            'Answer the incoming call from Super-K Delivery to connect with your customer.',
          ),
          findsOneWidget,
        );
        expect(dialedUris, isEmpty);

        // Close sheet
        await tester.tap(find.byKey(const Key('masked_call_sheet_done_btn')));
        await tester.pumpAndSettle();

        // Mode 2: virtual_number -> dials allocated ExoPhone/DID
        api.nextMaskedCallResult = const MaskedCallResult(
          mode: 'virtual_number',
          status: 'ready',
          virtualNumber: '+918045678900',
        );
        await tester.tap(find.byKey(const Key('exec_call_btn')));
        await tester.pumpAndSettle();
        expect(dialedUris.length, 1);
        expect(dialedUris.last.toString(), 'tel:+918045678900');

        // Mode 3: direct fallback -> dials fallback_phone
        api.nextMaskedCallResult = const MaskedCallResult(
          mode: 'direct',
          status: 'ready',
          fallbackPhone: '+919876543210',
        );
        await tester.tap(find.byKey(const Key('exec_call_btn')));
        await tester.pumpAndSettle();
        expect(dialedUris.length, 2);
        expect(dialedUris.last.toString(), 'tel:+919876543210');
      },
    );

    testWidgets(
      '33. DriverFeed propagates masked_calling_enabled & disables Call button when canCallCustomer is false',
      (tester) async {
        final feed = DriverFeed.fromJson({
          'authenticated': true,
          'masked_calling_enabled': true,
          'driver': {'id': 'drv-1', 'name': 'Arjun'},
          'incoming_offers': [
            {
              'id': 'ord-unassigned',
              'number': 'TZ-UN-1',
              'status': 'ready',
              'delivery_status': 'unassigned',
              'customer_name': 'Asha',
              'customer_phone': '',
              'total_paise': 12000,
              'can_call_customer': false,
            },
          ],
          'active_orders': [
            {
              'id': 'ord-active-masked',
              'number': 'TZ-AC-2',
              'status': 'out_for_delivery',
              'delivery_status': 'out_for_delivery',
              'customer_name': 'Kiran Rao',
              'customer_phone': '',
              'total_paise': 19500,
              'can_call_customer': true,
            },
          ],
          'completed_orders': [
            {
              'id': 'ord-done',
              'number': 'TZ-DN-3',
              'status': 'delivered',
              'delivery_status': 'delivered',
              'customer_name': 'Rohan',
              'customer_phone': '',
              'total_paise': 15000,
              'can_call_customer': false,
            },
          ],
        });

        expect(feed.incomingOffers.first.canCallCustomer, isFalse);
        expect(feed.activeOrders.first.maskedCallingEnabled, isTrue);
        expect(feed.activeOrders.first.canCallCustomer, isTrue);
        expect(feed.completedOrders.first.canCallCustomer, isFalse);

        final api = FakeDriverApiClient(
          activeOrders: [feed.activeOrders.first],
          completedOrders: [feed.completedOrders.first],
        );
        final state = await _bootState(api, loggedIn: true);

        // Completed order disables Call button cleanly
        await tester.pumpWidget(
          MaterialApp(
            theme: DriverTheme.light(),
            builder: (_, child) => DriverToastHost(child: child!),
            home: OrderExecutionScreen(
              state: state,
              orderId: 'ord-done',
            ),
          ),
        );
        await tester.pumpAndSettle();

        final callBtn = tester.widget<OutlinedButton>(
          find.byKey(const Key('exec_call_btn')),
        );
        expect(callBtn.onPressed, isNull);
      },
    );
  });
}
