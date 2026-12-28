import 'dart:async';
import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:user_app/core/formatters.dart';
import 'package:user_app/core/models.dart';
import 'package:user_app/core/observability.dart';
import 'package:user_app/core/theme.dart';
import 'package:user_app/core/user_toast.dart';
import 'package:user_app/data/user_api_client.dart';
import 'package:user_app/features/auth/auth_screen.dart';
import 'package:user_app/features/cart/cart_checkout_screen.dart';
import 'package:user_app/features/categories/categories_tab_screen.dart';
import 'package:user_app/features/home/home_hub_screen.dart';
import 'package:user_app/features/orders/delivered_order_detail_screen.dart';
import 'package:user_app/features/orders/live_tracking_screen.dart';
import 'package:user_app/features/orders/order_celebration_screen.dart';
import 'package:user_app/features/orders/orders_hub_screen.dart';
import 'package:user_app/features/search/global_search_screen.dart';
import 'package:user_app/state/app_state.dart';
import 'package:user_app/widgets/taza_filter_sort_sheet.dart';
import 'package:user_app/widgets/taza_voice_assistant_sheet.dart';

import 'user_app_test.dart' show FakeUserApiClient;

/// In-memory [FlutterSecureStorage] stub for F-06 token migration & storage tests.
class _InMemorySecureStorage extends FlutterSecureStorage {
  _InMemorySecureStorage([Map<String, String>? initial])
      : store = Map<String, String>.from(initial ?? const {});

  final Map<String, String> store;

  @override
  Future<String?> read({
    required String key,
    AppleOptions? iOptions,
    AndroidOptions? aOptions,
    LinuxOptions? lOptions,
    WebOptions? webOptions,
    AppleOptions? mOptions,
    WindowsOptions? wOptions,
  }) async =>
      store[key];

  @override
  Future<void> write({
    required String key,
    required String? value,
    AppleOptions? iOptions,
    AndroidOptions? aOptions,
    LinuxOptions? lOptions,
    WebOptions? webOptions,
    AppleOptions? mOptions,
    WindowsOptions? wOptions,
  }) async {
    if (value == null) {
      store.remove(key);
    } else {
      store[key] = value;
    }
  }

  @override
  Future<void> delete({
    required String key,
    AppleOptions? iOptions,
    AndroidOptions? aOptions,
    LinuxOptions? lOptions,
    WebOptions? webOptions,
    AppleOptions? mOptions,
    WindowsOptions? wOptions,
  }) async {
    store.remove(key);
  }
}

/// Capturing Dio [HttpClientAdapter] for F-36/F-40/F-43/F-47 contract tests.
class _MockHttpAdapter implements HttpClientAdapter {
  _MockHttpAdapter(this.handler);

  final Future<ResponseBody> Function(RequestOptions options) handler;
  final List<RequestOptions> requests = [];

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) {
    requests.add(options);
    return handler(options);
  }

  @override
  void close({bool force = false}) {}
}

ResponseBody _jsonResponse(Object payload, {int statusCode = 200}) {
  return ResponseBody.fromString(
    jsonEncode(payload),
    statusCode,
    headers: {
      Headers.contentTypeHeader: [Headers.jsonContentType],
    },
  );
}

/// Fake [VoiceSpeechBridge] for deterministic F-33 STT/TTS widget tests.
class _FakeVoiceSpeechBridge implements VoiceSpeechBridge {
  _FakeVoiceSpeechBridge({this.sttAvailable = true});

  bool sttAvailable;
  final List<String> spokenTexts = [];
  int stopListeningCalls = 0;
  int stopSpeakingCalls = 0;
  void Function(String recognizedWords, bool isFinal)? _onResult;

  void emitTranscript(String words, {bool isFinal = false}) {
    _onResult?.call(words, isFinal);
  }

  @override
  Future<bool> initializeStt({
    required void Function(String status) onStatus,
    required void Function(String message, bool permanent) onError,
  }) async =>
      sttAvailable;

  @override
  Future<void> startListening({
    required void Function(String recognizedWords, bool isFinal) onResult,
  }) async {
    _onResult = onResult;
  }

  @override
  Future<void> stopListening() async {
    stopListeningCalls++;
  }

  @override
  Future<void> speak(String text) async {
    spokenTexts.add(text);
  }

  @override
  Future<void> stopSpeaking() async {
    stopSpeakingCalls++;
  }

  @override
  Future<void> dispose() async {
    await stopListening();
    await stopSpeaking();
  }
}

Widget _wrapTestApp(AppState state, Widget home) {
  return AppStateScope(
    state: state,
    child: MaterialApp(
      theme: AppTheme.lightTheme(),
      darkTheme: AppTheme.darkTheme(),
      themeMode: state.themeMode,
      builder: (_, child) =>
          UserToastHost(child: child ?? const SizedBox.shrink()),
      home: home,
    ),
  );
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() {
    SharedPreferences.setMockInitialValues({});
  });

  group('F-06 — Secure Token Storage & Legacy Plaintext Migration', () {
    test('migrates legacy plaintext token to FlutterSecureStorage and purges SharedPreferences', () async {
      SharedPreferences.setMockInitialValues({
        'selfx_shopper_token': 'gss_legacy_plain_tok_999',
        'selfx_shopper_json': jsonEncode({
          'id': 'sh-1',
          'name': 'Aarav',
          'phone': '9876543210',
        }),
      });
      final secure = _InMemorySecureStorage();
      final api = FakeUserApiClient();
      final state = AppState(
        api: api,
        secureStorage: secure,
        skipInitialLoad: true,
        useSecureStorage: true,
      );

      await state.bootstrap();

      final prefs = await SharedPreferences.getInstance();
      expect(state.authToken, 'gss_legacy_plain_tok_999');
      expect(secure.store['selfx_shopper_token'], 'gss_legacy_plain_tok_999');
      expect(prefs.getString('selfx_shopper_token'), isNull);
      expect(prefs.containsKey('selfx_shopper_token'), isFalse);

      // Saving a new auth session must NEVER mirror to SharedPreferences
      await state.setAuthSession(
        const AuthResult(
          token: 'gss_fresh_secure_tok_2026',
          shopper: Shopper(id: 'sh-2', name: 'Meera'),
        ),
      );
      expect(secure.store['selfx_shopper_token'], 'gss_fresh_secure_tok_2026');
      expect(prefs.getString('selfx_shopper_token'), isNull);
      expect(prefs.containsKey('selfx_shopper_token'), isFalse);
    });
  });

  group('F-07 — Server URL Validation & Logout Before Host Switch', () {
    test('enforces HTTPS in release builds and forces full logout before switching hosts', () async {
      expect(
        AppState.validateServerBaseUrl('http://staging.example.com', releaseMode: true),
        isNotNull,
      );
      expect(
        AppState.validateServerBaseUrl('https://api.selfx.in', releaseMode: true),
        isNull,
      );
      expect(
        AppState.validateServerBaseUrl('not-a-url', releaseMode: false),
        isNotNull,
      );

      final secure = _InMemorySecureStorage();
      final api = FakeUserApiClient();
      final state = AppState(
        api: api,
        secureStorage: secure,
        skipInitialLoad: true,
      );
      await state.setAuthSession(
        const AuthResult(
          token: 'gss_host_a_secret',
          shopper: Shopper(id: 'sh-1', name: 'Aarav'),
        ),
      );
      state.addToCart(api.storeItems.first, api.stores.first);
      expect(state.isSignedIn, isTrue);
      expect(state.cartItems, isNotEmpty);

      // Rejects HTTP in release mode
      await expectLater(
        () => state.setServerBaseUrl('http://evil.example.com', releaseMode: true),
        throwsA(isA<ApiException>()),
      );
      expect(state.isSignedIn, isTrue);

      // Valid HTTPS switch logs out and wipes token + cart before changing host
      await state.setServerBaseUrl('https://staging.selfx.in', releaseMode: true);
      expect(api.baseUrl, 'https://staging.selfx.in');
      expect(state.isSignedIn, isFalse);
      expect(state.authToken, isNull);
      expect(api.authToken, isNull);
      expect(state.cartItems, isEmpty);
      expect(secure.store['selfx_shopper_token'], isNull);
    });
  });

  group('F-16 — Stable Idempotency-Key on Checkout & Return Retries', () {
    testWidgets('reuses identical Idempotency-Key when retrying failed checkout', (tester) async {
      final api = FakeUserApiClient()..failCheckout = true;
      final state = AppState(api: api, skipInitialLoad: true, useSecureStorage: false);
      state.seedForTest(
        onboardingDone: true,
        shopper: const Shopper(id: 'sh-1', name: 'Aarav', phone: '9876543210'),
        token: 'gss_tok_1',
        addresses: const [
          ShopperAddress(
            id: 'addr-1',
            label: 'Home',
            line1: '12th Main',
            city: 'Bengaluru',
            state: 'Karnataka',
            pincode: '560038',
          ),
        ],
      );
      state.addToCart(api.storeItems.first, api.stores.first, qty: 1);

      await tester.pumpWidget(
        _wrapTestApp(state, const CartCheckoutScreen(isStandalone: true)),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('cart_proceed_checkout_btn')));
      await tester.pumpAndSettle();

      // Attempt 1 fails with transient network error
      await tester.tap(find.byKey(const Key('cart_place_order_btn')));
      await tester.pumpAndSettle();
      expect(api.checkoutIdempotencyKeys.length, 1);
      expect(api.checkoutIdempotencyKeys.first, isNotEmpty);

      // Attempt 2 succeeds -> MUST send exact same Idempotency-Key!
      api.failCheckout = false;
      await tester.tap(find.byKey(const Key('cart_place_order_btn')));
      await tester.pump(const Duration(milliseconds: 300));
      expect(api.checkoutIdempotencyKeys.length, 2);
      expect(api.checkoutIdempotencyKeys[1], api.checkoutIdempotencyKeys[0]);
    });

    testWidgets('reuses identical Idempotency-Key when retrying failed return request', (tester) async {
      tester.view.physicalSize = const Size(420, 1000);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      final api = FakeUserApiClient()..failReturn = true;
      final state = AppState(api: api, skipInitialLoad: true, useSecureStorage: false);
      state.seedForTest(
        onboardingDone: true,
        shopper: const Shopper(id: 'sh-1', name: 'Aarav', phone: '9876543210'),
        token: 'gss_tok_1',
      );
      final delivered = (await api.fetchShopperOrders())[1];

      await tester.pumpWidget(
        _wrapTestApp(state, DeliveredOrderDetailScreen(order: delivered)),
      );
      await tester.pumpAndSettle();

      await tester.scrollUntilVisible(
        find.byKey(const Key('delivered_request_return_btn')),
        250,
        scrollable: find.byType(Scrollable).first,
      );
      // Scroll slightly further so the button clears the sticky bottom bar.
      await tester.drag(find.byType(Scrollable).first, const Offset(0, -180));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('delivered_request_return_btn')));
      await tester.pumpAndSettle();

      // First submit fails
      await tester.tap(find.byKey(const Key('return_submit_btn')));
      await tester.pumpAndSettle();
      expect(api.returnIdempotencyKeys.length, 1);

      // Retry succeeds with identical Idempotency-Key
      api.failReturn = false;
      await tester.tap(find.byKey(const Key('return_submit_btn')));
      await tester.pumpAndSettle();
      expect(api.returnIdempotencyKeys.length, 2);
      expect(api.returnIdempotencyKeys[1], api.returnIdempotencyKeys[0]);
    });
  });

  group('F-23 — Sign in with Apple on iOS (§4.8)', () {
    testWidgets('renders Continue with Apple on iOS whenever Google Sign-In is enabled', (tester) async {
      debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
      try {
        final api = FakeUserApiClient();
        final state = AppState(api: api, skipInitialLoad: true, useSecureStorage: false);
        state.seedForTest(
          onboardingDone: true,
          googleAuthConfig: const GoogleAuthConfig(
            enabledForCustomers: true,
            webClientId: 'web-client-123',
            iosClientId: 'ios-client-123',
          ),
        );

        await tester.pumpWidget(_wrapTestApp(state, const AuthScreen()));
        await tester.pumpAndSettle();

        expect(find.byKey(const Key('auth_google_btn')), findsOneWidget);
        expect(find.byKey(const Key('auth_apple_btn')), findsOneWidget);
        expect(find.text('Continue with Apple'), findsOneWidget);

        // Sign in with Apple updates state cleanly
        final auth = await state.signInWithApple(
          identityToken: 'apple_jwt_xyz',
          authorizationCode: 'apple_code_123',
          name: 'Apple Customer',
          email: 'apple@example.com',
        );
        expect(auth.token, 'gss_apple_token');
        expect(state.isSignedIn, isTrue);
      } finally {
        debugDefaultTargetPlatformOverride = null;
      }
    });
  });

  group('F-28, F-17 & F-45 — Order Statuses, Signed Invoice & Store Support Cancel', () {
    test('maps arrived, partner_assigned, ready_for_pickup, picked_up, delivery_failed, expired & captured accurately', () {
      expect(resolveOrderStageIndex('confirmed'), 1);
      expect(resolveOrderStageIndex('out_for_delivery', deliveryStatus: 'arrived'), 3);
      expect(resolveOrderStageIndex('arrived'), 3);
      expect(resolveOrderStageIndex('partner_assigned'), 2);
      expect(resolveOrderStageIndex('ready_for_pickup'), 2);
      expect(resolveOrderStageIndex('picked_up'), 4);
      expect(resolveOrderStageIndex('delivered'), 4);
      expect(resolveOrderStageIndex('delivery_failed'), -1);
      expect(resolveOrderStageIndex('out_for_delivery', deliveryStatus: 'failed'), -1);
      expect(resolveOrderStageIndex('expired'), -1);
      expect(isOrderStatusDelivered('picked_up'), isTrue);
      expect(isOrderStatusTerminal('delivery_failed'), isTrue);
      expect(isOrderStatusTerminal('out_for_delivery', deliveryStatus: 'failed'), isTrue);
      expect(isOrderStatusTerminal('expired'), isTrue);
      expect(isOrderStatusCancelledOrFailed('delivery_failed'), isTrue);
      expect(isOrderStatusCancelledOrFailed('out_for_delivery', deliveryStatus: 'failed'), isTrue);
      expect(isOrderStatusCancelledOrFailed('expired'), isTrue);
      expect(isOrderStatusCancelledOrFailed('rejected'), isTrue);
      expect(isOrderStatusCancelledOrFailed('cancelled'), isTrue);
      expect(isPaymentStatusPaid('captured'), isTrue);
      expect(isPaymentStatusPaid('paid'), isTrue);
      expect(isPaymentStatusPaid('succeeded'), isTrue);
      expect(isPaymentStatusPaid('pending'), isFalse);
    });

    testWidgets('Cancelled order detail hides Rating and Return CTAs; signed invoice renders Download Invoice PDF', (tester) async {
      final api = FakeUserApiClient();
      final state = AppState(api: api, skipInitialLoad: true, useSecureStorage: false);
      const cancelledOrder = OrderSummary(
        id: 'ord-cancel-1',
        number: 'TZ-99100',
        storeName: 'FreshBasket Indiranagar',
        storeSlug: 'freshbasket-indiranagar',
        status: 'cancelled',
        totalPaise: 15000,
        paymentStatus: 'refunded',
      );

      await tester.pumpWidget(
        _wrapTestApp(state, const DeliveredOrderDetailScreen(order: cancelledOrder)),
      );
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('cancelled_order_banner')), findsOneWidget);
      expect(find.byKey(const Key('delivered_order_banner')), findsNothing);
      expect(find.byKey(const Key('delivered_rating_card')), findsNothing);
      expect(find.byKey(const Key('delivered_request_return_btn')), findsNothing);
      expect(find.byKey(const Key('delivered_invoice_pdf_btn')), findsNothing);

      // Delivered order with signed invoiceUrl + captured payment shows Paid & Invoice PDF button
      const deliveredWithInvoice = OrderSummary(
        id: 'ord-del-2',
        number: 'TZ-99200',
        storeName: 'FreshBasket Indiranagar',
        storeSlug: 'freshbasket-indiranagar',
        status: 'delivered',
        totalPaise: 24500,
        paymentStatus: 'captured',
        invoiceUrl: 'https://api.example.com/signed/invoice.pdf?sig=abc',
      );
      await tester.pumpWidget(
        _wrapTestApp(state, const DeliveredOrderDetailScreen(order: deliveredWithInvoice)),
      );
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('delivered_order_banner')), findsOneWidget);
      expect(find.textContaining('Paid'), findsOneWidget);
      await tester.scrollUntilVisible(
        find.byKey(const Key('delivered_invoice_pdf_btn')),
        200,
        scrollable: find.byType(Scrollable).first,
      );
      expect(find.byKey(const Key('delivered_invoice_pdf_btn')), findsOneWidget);
    });

    testWidgets('Placed order shows Need to cancel? Contact Store Support button opening Store Support sheet (F-45)', (tester) async {
      final api = FakeUserApiClient();
      final state = AppState(api: api, skipInitialLoad: true, useSecureStorage: false);
      state.seedForTest(
        onboardingDone: true,
        shopper: const Shopper(id: 'sh-1', name: 'Aarav', email: 'aarav@example.com'),
        token: 'gss_tok_1',
        stores: api.stores,
        activeStore: api.stores.first,
      );

      const placedTrack = LiveOrderTrack(
        orderId: 'ord-placed-1',
        orderNumber: 'TZ-5501',
        status: 'placed',
        totalPaise: 12000,
        paymentStatus: 'captured',
        storeName: 'FreshBasket Indiranagar',
        storeSlug: 'freshbasket-indiranagar',
        showLiveMap: false,
      );

      await tester.pumpWidget(
        _wrapTestApp(
          state,
          const LiveTrackingScreen(
            orderNumber: 'TZ-5501',
            initialTrack: placedTrack,
            enableAutoPoll: false,
          ),
        ),
      );
      await tester.pumpAndSettle();

      await tester.scrollUntilVisible(
        find.byKey(const Key('live_tracking_cancel_support_btn')),
        200,
        scrollable: find.byType(Scrollable).first,
      );
      expect(find.byKey(const Key('live_tracking_cancel_support_btn')), findsOneWidget);
      expect(find.text('Need to cancel? Contact Store Support'), findsOneWidget);

      await tester.tap(find.byKey(const Key('live_tracking_cancel_support_btn')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('store_support_sheet')), findsOneWidget);
      // Email-only shopper sees optional phone field in support sheet (F-43)
      expect(find.byKey(const Key('support_phone_field')), findsOneWidget);
    });

    testWidgets('OrdersHubScreen shows Need to cancel? Contact Store Support only on placed active orders', (tester) async {
      final api = FakeUserApiClient();
      final state = AppState(api: api, skipInitialLoad: true, useSecureStorage: false);
      state.seedForTest(
        onboardingDone: true,
        shopper: const Shopper(id: 'sh-1', name: 'Aarav', phone: '9876543210'),
        token: 'gss_tok_1',
        orders: const [
          OrderSummary(
            id: 'ord-p1',
            number: 'TZ-1001',
            storeName: 'FreshBasket',
            storeSlug: 'freshbasket-indiranagar',
            status: 'placed',
            totalPaise: 9900,
          ),
          OrderSummary(
            id: 'ord-p2',
            number: 'TZ-1002',
            storeName: 'FreshBasket',
            storeSlug: 'freshbasket-indiranagar',
            status: 'out_for_delivery',
            totalPaise: 14900,
          ),
        ],
      );

      await tester.pumpWidget(_wrapTestApp(state, const OrdersHubScreen()));
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('orders_cancel_support_btn_ord-p1')), findsOneWidget);
      expect(find.byKey(const Key('orders_cancel_support_btn_ord-p2')), findsNothing);
    });
  });

  group('F-30 & F-32 — Timestamp Normalization & Subcategory parent_id', () {
    test('parseServerDateTime treats naive YYYY-MM-DD HH:MM:SS timestamps as UTC before converting to local', () {
      final naive = parseServerDateTime('2026-12-22 14:30:00');
      final explicitUtc = parseServerDateTime('2026-12-22T14:30:00Z');
      final withOffset = parseServerDateTime('2026-12-22T20:00:00+05:30');

      expect(naive, isNotNull);
      expect(explicitUtc, isNotNull);
      expect(withOffset, isNotNull);
      expect(naive!.toUtc(), explicitUtc!.toUtc());
      expect(withOffset!.toUtc(), explicitUtc.toUtc());
    });

    test('StoreSubCategory parses parent_id and parent_name fields', () {
      final sub = StoreSubCategory.fromJson({
        'id': 'sub-42',
        'name': 'Organic Milk',
        'parent_id': 'cat-dairy',
        'parent_name': 'Dairy & Eggs',
      });
      expect(sub.id, 'sub-42');
      expect(sub.categoryId, 'cat-dairy');
      expect(sub.categoryName, 'Dairy & Eggs');
    });
  });

  group('F-33 — Voice Assistant STT/TTS Bridge, Mic Fallback & Store-Switch Guard', () {
    testWidgets('shows graceful text fallback when mic permission is denied', (tester) async {
      final api = FakeUserApiClient();
      final state = AppState(api: api, skipInitialLoad: true, useSecureStorage: false);
      state.seedForTest(
        onboardingDone: true,
        guestMode: true,
        stores: api.stores,
        activeStore: api.stores.first,
        activeStoreItems: api.storeItems,
      );
      final bridge = _FakeVoiceSpeechBridge(sttAvailable: false);

      await tester.pumpWidget(
        _wrapTestApp(
          state,
          Builder(
            builder: (ctx) => Scaffold(
              body: ElevatedButton(
                onPressed: () => showTazaVoiceAssistantSheet(ctx, speechBridge: bridge),
                child: const Text('Launch Voice'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('Launch Voice'));
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('voice_agent_mic_btn')));
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('voice_agent_mic_fallback')), findsOneWidget);
    });

    testWidgets('captures live STT transcript, speaks TTS reply, and guards multi-store cart switch', (tester) async {
      final api = FakeUserApiClient();
      final state = AppState(api: api, skipInitialLoad: true, useSecureStorage: false);
      state.seedForTest(
        onboardingDone: true,
        guestMode: true,
        stores: api.stores,
        activeStore: api.stores.first,
        activeStoreItems: api.storeItems,
      );
      // Pre-populate cart with Store #2 so adding from Store #1 triggers needsStoreSwitch!
      state.addToCart(
        const ProductItem(
          id: 'bake-1',
          storeSlug: 'bakehouse-artisanal',
          name: 'Sourdough',
          sellingPricePaise: 12000,
        ),
        api.stores[1],
      );

      final bridge = _FakeVoiceSpeechBridge(sttAvailable: true);
      await tester.pumpWidget(
        _wrapTestApp(
          state,
          Builder(
            builder: (ctx) => Scaffold(
              body: ElevatedButton(
                onPressed: () => showTazaVoiceAssistantSheet(ctx, speechBridge: bridge),
                child: const Text('Launch Voice'),
              ),
            ),
          ),
        ),
      );

      await tester.tap(find.text('Launch Voice'));
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('voice_agent_mic_btn')));
      await tester.pumpAndSettle();

      bridge.emitTranscript('Add toned milk', isFinal: true);
      await tester.pumpAndSettle();

      expect(api.lastVoiceTranscript, 'Add toned milk');
      expect(bridge.spokenTexts, isNotEmpty);
      // Multi-store switch dialog must appear instead of silently dropping/toasting!
      expect(find.text('Switch store & clear cart?'), findsOneWidget);

      // Keep Current Cart -> Store #2 stays intact!
      await tester.tap(find.text('Keep Current Cart'));
      await tester.pumpAndSettle();
      expect(state.cartStore?.slug, 'bakehouse-artisanal');
      expect(state.cartItems.first.item.id, 'bake-1');
    });

    testWidgets(
      'Wave A5: gates AnimatedVoiceWaveButton across Home, Search, and Categories via isVoiceAssistantAvailable',
      (tester) async {
        final api = FakeUserApiClient();
        final state = AppState(
          api: api,
          skipInitialLoad: true,
          useSecureStorage: false,
        );
        state.seedForTest(
          onboardingDone: true,
          guestMode: true,
          stores: api.stores,
          activeStore: api.stores.first,
          activeStoreDetail: StorefrontDetail(
            store: api.stores.first,
            voiceSearchEnabled: true,
          ),
          activeStoreItems: api.storeItems,
        );

        // 1. aiStatus == null -> hidden safely during initial load
        expect(state.isVoiceAssistantAvailable, isFalse);

        await tester.pumpWidget(_wrapTestApp(state, const HomeHubScreen()));
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('home_voice_agent_btn')), findsNothing);

        await tester.pumpWidget(_wrapTestApp(state, const GlobalSearchScreen()));
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('search_voice_agent_btn')), findsNothing);

        await tester.pumpWidget(_wrapTestApp(state, const CategoriesTabScreen()));
        await tester.pumpAndSettle();
        expect(
          find.byKey(const Key('categories_voice_agent_btn')),
          findsNothing,
        );

        // 2. Super Admin Voice AI enabled + Store voiceSearchEnabled = true -> visible on all 3 screens
        state.seedForTest(
          aiStatus: const AiPublicStatus(ready: true, voiceAgentEnabled: true),
        );
        expect(state.isVoiceAssistantAvailable, isTrue);

        await tester.pumpWidget(_wrapTestApp(state, const HomeHubScreen()));
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('home_voice_agent_btn')), findsOneWidget);

        await tester.pumpWidget(_wrapTestApp(state, const GlobalSearchScreen()));
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('search_voice_agent_btn')), findsOneWidget);

        await tester.pumpWidget(_wrapTestApp(state, const CategoriesTabScreen()));
        await tester.pumpAndSettle();
        expect(
          find.byKey(const Key('categories_voice_agent_btn')),
          findsOneWidget,
        );

        // 3. Storefront voiceSearchEnabled = false -> hidden even when platform AI is ready
        state.seedForTest(
          activeStoreDetail: StorefrontDetail(
            store: api.stores.first,
            voiceSearchEnabled: false,
          ),
        );
        expect(state.isVoiceAssistantAvailable, isFalse);
        await tester.pumpAndSettle();
        expect(
          find.byKey(const Key('categories_voice_agent_btn')),
          findsNothing,
        );

        await tester.pumpWidget(_wrapTestApp(state, const HomeHubScreen()));
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('home_voice_agent_btn')), findsNothing);

        await tester.pumpWidget(_wrapTestApp(state, const GlobalSearchScreen()));
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('search_voice_agent_btn')), findsNothing);

        // 4. Super Admin voiceAgentEnabled = false -> hidden even when store allows voice
        state.seedForTest(
          activeStoreDetail: StorefrontDetail(
            store: api.stores.first,
            voiceSearchEnabled: true,
          ),
          aiStatus: const AiPublicStatus(ready: true, voiceAgentEnabled: false),
        );
        expect(state.isVoiceAssistantAvailable, isFalse);
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('search_voice_agent_btn')), findsNothing);
      },
    );

    testWidgets(
      'Wave A5: runs add_to_cart before navigation pop and keeps TTS alive on navigation',
      (tester) async {
        final api = FakeUserApiClient()
          ..nextVoiceReply = const VoiceAgentReply(
            reply: 'Added 2 Toned Milk and opening your cart.',
            spokenReply: 'Added two toned milk and opening your cart.',
            actions: [
              // Navigation action intentionally ordered BEFORE add_to_cart!
              VoiceAction(type: 'open_cart'),
              VoiceAction(
                type: 'add_to_cart',
                productId: 'item-1',
                itemName: 'Farm Fresh Toned Milk',
                qty: 2,
              ),
            ],
            matchedProducts: [
              VoiceMatchedProduct(
                id: 'item-1',
                name: 'Farm Fresh Toned Milk',
                pricePaise: 5400,
              ),
            ],
          );
        final state = AppState(
          api: api,
          skipInitialLoad: true,
          useSecureStorage: false,
        );
        state.seedForTest(
          onboardingDone: true,
          guestMode: true,
          stores: api.stores,
          activeStore: api.stores.first,
          activeStoreDetail: StorefrontDetail(
            store: api.stores.first,
            voiceSearchEnabled: true,
          ),
          activeStoreItems: api.storeItems,
          aiStatus: const AiPublicStatus(ready: true, voiceAgentEnabled: true),
        );

        final navBridge = _FakeVoiceSpeechBridge(sttAvailable: true);
        await tester.pumpWidget(
          _wrapTestApp(
            state,
            Builder(
              builder: (ctx) => Scaffold(
                body: ElevatedButton(
                  onPressed: () => showTazaVoiceAssistantSheet(
                    ctx,
                    speechBridge: navBridge,
                  ),
                  child: const Text('Launch Voice'),
                ),
              ),
            ),
          ),
        );

        await tester.tap(find.text('Launch Voice'));
        await tester.pumpAndSettle();

        await tester.enterText(
          find.byKey(const Key('voice_agent_input')),
          'Add 2 milk and open cart',
        );
        await tester.tap(find.byKey(const Key('voice_agent_send_btn')));
        await tester.pumpAndSettle();

        // 1. add_to_cart was NOT aborted by open_cart's Navigator.pop()
        expect(state.cartItemCount, 2);
        // 2. Navigation to CartCheckoutScreen still happened & sheet dismissed
        expect(find.byKey(const Key('taza_voice_assistant_sheet')), findsNothing);
        expect(find.byType(CartCheckoutScreen), findsOneWidget);
        // 3. TTS was spoken, mic stopped on dispose, and TTS was NOT silenced!
        expect(
          navBridge.spokenTexts,
          contains('Added two toned milk and opening your cart.'),
        );
        expect(navBridge.stopListeningCalls, greaterThan(0));
        expect(navBridge.stopSpeakingCalls, 0);
      },
    );

    testWidgets(
      'Wave A5: manual dismissal of voice sheet stops both mic listening and TTS playback',
      (tester) async {
        final api = FakeUserApiClient();
        final state = AppState(
          api: api,
          skipInitialLoad: true,
          useSecureStorage: false,
        );
        state.seedForTest(
          onboardingDone: true,
          guestMode: true,
          stores: api.stores,
          activeStore: api.stores.first,
          activeStoreDetail: StorefrontDetail(
            store: api.stores.first,
            voiceSearchEnabled: true,
          ),
          activeStoreItems: api.storeItems,
          aiStatus: const AiPublicStatus(ready: true, voiceAgentEnabled: true),
        );

        final manualBridge = _FakeVoiceSpeechBridge(sttAvailable: true);
        await tester.pumpWidget(
          _wrapTestApp(
            state,
            Builder(
              builder: (ctx) => Scaffold(
                body: ElevatedButton(
                  onPressed: () => showTazaVoiceAssistantSheet(
                    ctx,
                    speechBridge: manualBridge,
                  ),
                  child: const Text('Launch Manual Voice'),
                ),
              ),
            ),
          ),
        );
        await tester.tap(find.text('Launch Manual Voice'));
        await tester.pumpAndSettle();
        await tester.tap(find.byKey(const Key('voice_agent_close_btn')));
        await tester.pumpAndSettle();

        expect(manualBridge.stopListeningCalls, greaterThan(0));
        expect(manualBridge.stopSpeakingCalls, greaterThan(0));
      },
    );
  });

  group('F-36, F-38, F-40, F-43 & F-47 — Dio Contract, 401 Wipe, Pagination & Race Tests', () {
    test('Dio 401 interceptor wipes entire user session & caches without looping on /logout', () async {
      final adapter = _MockHttpAdapter((options) async {
        if (options.path.contains('/public/shopper/orders') ||
            options.path.contains('/public/shopper/logout')) {
          return _jsonResponse({'message': 'Unauthenticated'}, statusCode: 401);
        }
        return _jsonResponse({'data': []});
      });

      final dio = Dio()..httpClientAdapter = adapter;
      final api = DioUserApiClient(baseUrl: 'https://api.example.com', dio: dio);
      final secure = _InMemorySecureStorage();
      final state = AppState(
        api: api,
        secureStorage: secure,
        skipInitialLoad: true,
      );

      state.seedForTest(
        onboardingDone: true,
        shopper: const Shopper(id: 'sh-1', name: 'Aarav'),
        token: 'gss_expired_tok',
        addresses: const [
          ShopperAddress(
            id: 'a-1',
            label: 'Home',
            line1: 'MG Road',
            city: 'Bengaluru',
            pincode: '560001',
          ),
        ],
      );
      state.addToCart(
        const ProductItem(id: 'p-1', name: 'Milk', sellingPricePaise: 3000),
        const MarketplaceStore(id: 's-1', name: 'Fresh', slug: 'fresh'),
      );
      await state.toggleFavourite(
        'fresh',
        const ProductItem(id: 'p-1', name: 'Milk', sellingPricePaise: 3000),
      );

      await state.refreshOrders();

      expect(state.isSignedIn, isFalse);
      expect(state.authToken, isNull);
      expect(state.addresses, isEmpty);
      expect(state.cartItems, isEmpty);
      expect(state.wishlistedProducts, isEmpty);
      expect(state.orders, isEmpty);
      expect(secure.store['selfx_shopper_token'], isNull);
    });

    test('DioUserApiClient contract: pagination meta, stable Idempotency-Key, state in quoteCart, cancelPayment paid race, loginWithApple, no /orders/track fallback', () async {
      final adapter = _MockHttpAdapter((options) async {
        if (options.path.endsWith('/items')) {
          final page = options.queryParameters['page'] ?? 1;
          return _jsonResponse({
            'data': [
              {
                'id': 'item-p$page',
                'name': 'Product Page $page',
                'selling_price_paise': 5000,
                'in_stock': true,
              },
            ],
            'meta': {
              'current_page': page,
              'per_page': 1,
              'total': 2,
              'last_page': 2,
            },
          });
        }
        if (options.path.endsWith('/cart/quote')) {
          return _jsonResponse({
            'data': {
              'subtotal_paise': 5000,
              'grand_total_paise': 5500,
              'tax_paise': 500,
            },
          });
        }
        if (options.path.endsWith('/checkout')) {
          return _jsonResponse({
            'data': {
              'order': {
                'id': 'ord-10',
                'number': 'TZ-10',
                'status': 'placed',
                'total_paise': 5500,
              },
            },
          });
        }
        if (options.path.endsWith('/cancel-payment')) {
          return _jsonResponse({
            'data': {
              'cancelled': false,
              'paid': true,
              'status': 'captured',
              'number': 'TZ-10',
            },
          });
        }
        if (options.path.endsWith('/public/orders/track')) {
          return _jsonResponse({'message': 'Not found'}, statusCode: 404);
        }
        if (options.path.endsWith('/public/shopper/auth/apple')) {
          return _jsonResponse({
            'data': {
              'token': 'gss_apple_real_tok',
              'shopper': {'id': 'sh-apple', 'name': 'Apple User'},
            },
          });
        }
        return _jsonResponse({'data': {}});
      });

      final dio = Dio()..httpClientAdapter = adapter;
      final api = DioUserApiClient(baseUrl: 'https://api.example.com', dio: dio);

      // 1. Pagination meta
      final p1 = await api.fetchStoreItemsPage('demo', page: 1, perPage: 1);
      expect(p1.hasMore, isTrue);
      expect(p1.lastPage, 2);
      final p2 = await api.fetchStoreItemsPage('demo', page: 2, perPage: 1);
      expect(p2.hasMore, isFalse);

      // 2. quoteCart passes address.state and forces delivery fulfillment
      const addr = ShopperAddress(
        id: 'a-1',
        label: 'Home',
        line1: 'Link Rd',
        city: 'Mumbai',
        state: 'Maharashtra',
        pincode: '400050',
      );
      const cartLine = CartItem(
        item: ProductItem(id: 'i-1', name: 'Ghee', sellingPricePaise: 5000),
        qty: 1,
      );
      await api.quoteCart('demo', items: const [cartLine], fulfillmentType: 'pickup', address: addr);
      final quoteReq = adapter.requests.last;
      expect((quoteReq.data as Map)['state'], 'Maharashtra');
      expect((quoteReq.data as Map)['fulfillment'], 'delivery');

      // 3. checkout forwards stable Idempotency-Key header
      await api.checkout(
        'demo',
        items: const [cartLine],
        address: addr,
        paymentMethod: 'cod',
        idempotencyKey: 'stable-idem-key-123',
      );
      final checkoutReq = adapter.requests.last;
      expect(checkoutReq.headers['Idempotency-Key'], 'stable-idem-key-123');
      expect((checkoutReq.data as Map)['state'], 'Maharashtra');
      expect((checkoutReq.data as Map)['fulfillment'], 'delivery');

      // 4. cancelOrderPayment inspects {paid: true} race response
      final cancelRes = await api.cancelOrderPayment('demo', 'ord-10');
      expect(cancelRes.isCapturedOrPaid, isTrue);
      expect(cancelRes.cancelled, isFalse);

      // 5. trackOrder does NOT hit dead /api/v1/orders/track fallback on 404
      final beforeTrack = adapter.requests.length;
      await expectLater(
        () => api.trackOrder(orderNumber: 'TZ-MISSING'),
        throwsA(isA<ApiException>()),
      );
      expect(adapter.requests.length - beforeTrack, 1);
      expect(adapter.requests.last.path, '/api/v1/public/orders/track');

      // 6. loginWithApple contract
      final appleAuth = await api.loginWithApple(
        identityToken: 'jwt-apple',
        authorizationCode: 'code-apple',
        name: 'Apple User',
      );
      expect(appleAuth.token, 'gss_apple_real_tok');
    });

    testWidgets('CartCheckoutScreen routes to OrderCelebrationScreen when cancelOrderPayment reports paid: true race', (tester) async {
      final api = FakeUserApiClient()
        ..nextCheckoutResult = const CheckoutResult(
          order: OrderSummary(
            id: 'ord-upi-race',
            number: 'TZ-RACE-1',
            storeName: 'FreshBasket Indiranagar',
            storeSlug: 'freshbasket-indiranagar',
            status: 'awaiting_payment',
            paymentMethod: 'upi',
            paymentStatus: 'pending',
            totalPaise: 7000,
          ),
          paymentRequired: true,
          payment: CheckoutPaymentInfo(
            provider: 'upi',
            upiIntentUrl: 'upi://pay?pa=store@upi&am=70.00',
            amountPaise: 7000,
          ),
        )
        ..nextCancelPaymentResult = const PaymentStatusResult(
          paid: true,
          status: 'captured',
          cancelled: false,
        );

      final state = AppState(api: api, skipInitialLoad: true, useSecureStorage: false);
      state.seedForTest(
        onboardingDone: true,
        shopper: const Shopper(id: 'sh-1', name: 'Aarav', phone: '9876543210'),
        token: 'gss_tok_1',
        addresses: const [
          ShopperAddress(
            id: 'addr-1',
            label: 'Home',
            line1: '12th Main',
            city: 'Bengaluru',
            pincode: '560038',
          ),
        ],
      );
      state.addToCart(api.storeItems.first, api.stores.first, qty: 1);

      await tester.pumpWidget(
        _wrapTestApp(state, const CartCheckoutScreen(isStandalone: true)),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('cart_proceed_checkout_btn')));
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('payment_option_upi')));
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('cart_place_order_btn')));
      // Do not pumpAndSettle while InAppUpiPaymentSheet runs its 1s countdown timer.
      await tester.pump(const Duration(milliseconds: 400));
      await tester.pump(const Duration(milliseconds: 400));

      // Dismiss in-app UPI sheet (user hits cancel right as webhook captured payment)
      expect(find.byKey(const Key('payment_sheet_cancel_btn')), findsOneWidget);
      await tester.tap(find.byKey(const Key('payment_sheet_cancel_btn')));
      await tester.pump(const Duration(milliseconds: 400));
      await tester.pump(const Duration(milliseconds: 400));

      // Should celebrate confirmed order and clear cart instead of showing failure!
      expect(find.byType(OrderCelebrationScreen), findsOneWidget);
      expect(state.cartItems, isEmpty);
    });

    test('AppState enforces item.maxOrderQty in addToCart & updateCartQty', () {
      final api = FakeUserApiClient();
      final state = AppState(api: api, skipInitialLoad: true, useSecureStorage: false);
      const limitedItem = ProductItem(
        id: 'lim-1',
        name: 'Limited Mangoes',
        sellingPricePaise: 10000,
        trackStock: true,
        onHand: 2,
      );
      state.addToCart(limitedItem, api.stores.first, qty: 5);
      expect(state.qtyInCart('lim-1'), 2);
      state.updateCartQty('lim-1||', 10);
      expect(state.qtyInCart('lim-1'), 2);
    });

    test('Observability.scrubPii redacts tokens, emails, phones and query secrets', () {
      const raw =
          'GET /track?tracking_token=secret123 failed with Bearer eyJhbGciOi token=gss_abcdef123456 for user@example.com phone +91 9876543210';
      final scrubbed = Observability.scrubPii(raw);
      expect(scrubbed, isNot(contains('secret123')));
      expect(scrubbed, isNot(contains('eyJhbGciOi')));
      expect(scrubbed, isNot(contains('gss_abcdef123456')));
      expect(scrubbed, isNot(contains('user@example.com')));
      expect(scrubbed, isNot(contains('9876543210')));
    });
  });

  group('F-55 — Disjoint Filter Price Bucket Boundaries', () {
    test('every boundary price maps to strictly one price bucket with zero overlap', () {
      final pricesPaise = [4999, 5000, 9999, 10000, 24999, 25000, 49999, 50000];
      final buckets = ['under_50', '50_100', '100_250', '250_500', '500_plus'];

      for (final price in pricesPaise) {
        final item = ProductItem(
          id: 'p-$price',
          name: 'Item $price',
          sellingPricePaise: price,
        );
        final matchedBuckets = buckets
            .where(
              (b) => TazaFilterState(selectedPriceRange: b)
                  .apply([item])
                  .isNotEmpty,
            )
            .toList();
        expect(
          matchedBuckets.length,
          1,
          reason: 'Price $price paise matched $matchedBuckets',
        );
      }

      // Verify exact bucket assignments at boundary values
      expect(
        const TazaFilterState(selectedPriceRange: 'under_50')
            .apply([const ProductItem(id: '1', name: 'A', sellingPricePaise: 5000)]),
        isEmpty,
      );
      expect(
        const TazaFilterState(selectedPriceRange: '50_100')
            .apply([const ProductItem(id: '1', name: 'A', sellingPricePaise: 5000)]),
        hasLength(1),
      );
      expect(
        const TazaFilterState(selectedPriceRange: '50_100')
            .apply([const ProductItem(id: '1', name: 'A', sellingPricePaise: 10000)]),
        isEmpty,
      );
      expect(
        const TazaFilterState(selectedPriceRange: '100_250')
            .apply([const ProductItem(id: '1', name: 'A', sellingPricePaise: 10000)]),
        hasLength(1),
      );
      expect(
        const TazaFilterState(selectedPriceRange: '250_500')
            .apply([const ProductItem(id: '1', name: 'A', sellingPricePaise: 50000)]),
        isEmpty,
      );
      expect(
        const TazaFilterState(selectedPriceRange: '500_plus')
            .apply([const ProductItem(id: '1', name: 'A', sellingPricePaise: 50000)]),
        hasLength(1),
      );
    });
  });
}
