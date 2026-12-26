import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:user_app/core/models.dart';
import 'package:user_app/core/theme.dart';
import 'package:user_app/core/user_toast.dart';
import 'package:user_app/data/user_api_client.dart';
import 'package:user_app/features/auth/auth_screen.dart';
import 'package:user_app/features/cart/cart_checkout_screen.dart';
import 'package:user_app/state/app_state.dart';
import 'user_app_test.dart' show FakeUserApiClient;

class _GatingFakeApiClient extends FakeUserApiClient {
  bool storeGiftCardsEnabled = true;
  bool quoteGiftCardsEnabled = true;
  String? lastQuoteGiftCardCode;
  String? lastCheckoutGiftCardCode;
  String? lastCheckoutGiftCardPin;

  @override
  Future<StorefrontDetail> fetchStorefront(
    String slug, {
    MarketplaceStore? fallbackStore,
    String? pincode,
    double? lat,
    double? lng,
  }) async {
    final base = await super.fetchStorefront(
      slug,
      fallbackStore: fallbackStore,
      pincode: pincode,
      lat: lat,
      lng: lng,
    );
    return StorefrontDetail(
      store: base.store,
      banners: base.banners,
      categories: base.categories,
      returnPolicy: base.returnPolicy,
      loyalty: base.loyalty,
      accentColorHex: base.accentColorHex,
      enableStorePickup: base.enableStorePickup,
      showCategoryImages: base.showCategoryImages,
      giftCardsEnabled: storeGiftCardsEnabled,
    );
  }

  @override
  Future<CartQuote> quoteCart(
    String slug, {
    required List<CartItem> items,
    String? couponCode,
    String? giftCardCode,
    String? giftCardPin,
    String fulfillmentType = 'delivery',
    String? deliverySlotId,
    String? deliverySlotDate,
    String? deliverySlotLabel,
    int redeemPoints = 0,
    int tipPaise = 0,
    ShopperAddress? address,
    String? paymentMethod,
  }) async {
    lastQuoteGiftCardCode = giftCardCode;
    final subtotal = items.fold<int>(0, (s, c) => s + c.lineTotalPaise);
    final gcDisc = (quoteGiftCardsEnabled &&
            giftCardCode != null &&
            giftCardCode.isNotEmpty)
        ? 1000
        : 0;
    return CartQuote(
      subtotalPaise: subtotal,
      grandTotalPaise: subtotal,
      giftCardDiscountPaise: gcDisc,
      appliedGiftCard: gcDisc > 0
          ? AppliedGiftCard(
              code: giftCardCode!,
              balancePaise: 5000,
              appliedPaise: gcDisc,
              remainingBalancePaise: 4000,
            )
          : null,
      payableTotalPaise: (subtotal - gcDisc).clamp(0, 1 << 30),
      giftCardsEnabled: quoteGiftCardsEnabled,
      isServerQuoted: true,
    );
  }

  @override
  Future<GiftCardLookupResult> lookupGiftCard(
    String slug,
    String code, {
    String? pin,
  }) async {
    return GiftCardLookupResult(
      valid: true,
      code: code.trim().toUpperCase(),
      status: 'active',
      balancePaise: 5000,
    );
  }

  @override
  Future<CheckoutResult> checkout(
    String slug, {
    required List<CartItem> items,
    required ShopperAddress address,
    required String paymentMethod,
    String? customerName,
    String? customerPhone,
    String? customerEmail,
    String? couponCode,
    String? giftCardCode,
    String? giftCardPin,
    String fulfillmentType = 'delivery',
    DeliverySlot? deliverySlot,
    int redeemPoints = 0,
    int tipPaise = 0,
    String? note,
    String? idempotencyKey,
  }) async {
    lastCheckoutGiftCardCode = giftCardCode;
    lastCheckoutGiftCardPin = giftCardPin;
    return super.checkout(
      slug,
      items: items,
      address: address,
      paymentMethod: paymentMethod,
      customerName: customerName,
      customerPhone: customerPhone,
      customerEmail: customerEmail,
      couponCode: couponCode,
      giftCardCode: giftCardCode,
      giftCardPin: giftCardPin,
      fulfillmentType: fulfillmentType,
      deliverySlot: deliverySlot,
      redeemPoints: redeemPoints,
      tipPaise: tipPaise,
      note: note,
      idempotencyKey: idempotencyKey,
    );
  }
}

Widget _wrapAuth(
  AppState state,
  Widget child, {
  ThemeMode themeMode = ThemeMode.light,
}) {
  return AppStateScope(
    state: state,
    child: MaterialApp(
      theme: AppTheme.lightTheme(),
      darkTheme: AppTheme.darkTheme(),
      themeMode: themeMode,
      builder: (_, c) => UserToastHost(child: c ?? const SizedBox.shrink()),
      home: child,
    ),
  );
}

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    UserToast.clearAll();
  });

  group('Track F3 — User App Login Buttons UI & Auth Policy Parity', () {
    test('PublicAuthMethods.fromJson parses flags and fails open by default', () {
      final defaults = PublicAuthMethods.fromJson(const {});
      expect(defaults.emailPassword, isTrue);
      expect(defaults.phoneOtp, isTrue);
      expect(defaults.allowRegistration, isTrue);

      final custom = PublicAuthMethods.fromJson({
        'email_password': false,
        'phone_otp': true,
        'allow_registration': false,
        'require_email_verification': true,
        'require_admin_approval': true,
      });
      expect(custom.emailPassword, isFalse);
      expect(custom.phoneOtp, isTrue);
      expect(custom.allowRegistration, isFalse);
      expect(custom.requireEmailVerification, isTrue);
      expect(custom.requireAdminApproval, isTrue);
    });

    test('DioUserApiClient.fetchAuthMethods calls /public/auth/methods, falls back on 404, and fails open offline', () async {
      final requestedPaths = <String>[];
      final dio = Dio(BaseOptions(baseUrl: 'https://api.example.com'));
      dio.interceptors.add(
        InterceptorsWrapper(
          onRequest: (options, handler) {
            requestedPaths.add(options.path);
            if (options.path == '/api/v1/public/auth/methods') {
              handler.resolve(
                Response(
                  requestOptions: options,
                  statusCode: 200,
                  data: {
                    'data': {
                      'email_password': true,
                      'phone_otp': false,
                    },
                  },
                ),
              );
              return;
            }
            handler.reject(DioException(requestOptions: options));
          },
        ),
      );
      final client = DioUserApiClient(baseUrl: 'https://api.example.com', dio: dio);
      final methods = await client.fetchAuthMethods();
      expect(requestedPaths, ['/api/v1/public/auth/methods']);
      expect(methods.emailPassword, isTrue);
      expect(methods.phoneOtp, isFalse);

      // Network failure -> fails open to defaults
      final offlineDio = Dio(BaseOptions(baseUrl: 'https://offline.example.com'));
      offlineDio.interceptors.add(
        InterceptorsWrapper(
          onRequest: (options, handler) {
            handler.reject(
              DioException(
                requestOptions: options,
                type: DioExceptionType.connectionError,
              ),
            );
          },
        ),
      );
      final offlineClient = DioUserApiClient(
        baseUrl: 'https://offline.example.com',
        dio: offlineDio,
      );
      final fallback = await offlineClient.fetchAuthMethods();
      expect(fallback.emailPassword, isTrue);
      expect(fallback.phoneOtp, isTrue);
    });

    testWidgets(
      'auth_email_mode_btn & auth_register_mode_btn render as real OutlinedButton / FilledButton (not TextButton) in Light & Dark mode without compact overflow',
      (tester) async {
        await tester.binding.setSurfaceSize(const Size(360, 640));
        addTearDown(() => tester.binding.setSurfaceSize(null));

        for (final mode in [ThemeMode.light, ThemeMode.dark]) {
          final api = FakeUserApiClient();
          final state = AppState(
            api: api,
            skipInitialLoad: true,
            useSecureStorage: false,
          );
          state.seedForTest(
            onboardingDone: true,
            authMethods: const PublicAuthMethods(
              emailPassword: true,
              phoneOtp: true,
            ),
            googleAuthConfig: const GoogleAuthConfig(
              enabledForCustomers: true,
              webClientId: 'web-client-123',
              androidClientId: 'android-client-123',
            ),
          );

          await tester.pumpWidget(
            _wrapAuth(state, AuthScreen(key: ValueKey('auth_${mode.name}')), themeMode: mode),
          );
          await tester.pumpAndSettle();
          expect(tester.takeException(), isNull);

          final emailFinder = find.byKey(const Key('auth_email_mode_btn'));
          final registerFinder = find.byKey(const Key('auth_register_mode_btn'));
          expect(emailFinder, findsOneWidget);
          expect(registerFinder, findsOneWidget);

          final emailWidget = tester.widget(emailFinder);
          final registerWidget = tester.widget(registerFinder);
          expect(emailWidget, isA<OutlinedButton>());
          expect(emailWidget, isNot(isA<TextButton>()));
          expect(registerWidget, isA<FilledButton>());
          expect(registerWidget, isNot(isA<TextButton>()));

          // Tactile 48px+ full-width targets
          expect(tester.getSize(emailFinder).height, greaterThanOrEqualTo(48));
          expect(tester.getSize(registerFinder).height, greaterThanOrEqualTo(48));

          // Leading icons & labels present
          expect(find.byIcon(Icons.mail_outline_rounded), findsOneWidget);
          expect(find.byIcon(Icons.person_add_alt_1_rounded), findsOneWidget);
          expect(find.text('Sign in with Email & Password'), findsOneWidget);
          expect(find.text('Create Account'), findsOneWidget);

          // Single clean OR divider even when Google Sign-In is also visible
          expect(find.text('OR'), findsOneWidget);
          expect(find.byKey(const Key('auth_google_btn')), findsOneWidget);
        }
      },
    );

    testWidgets(
      'phone_otp == false hides phone input & Continue button and elevates Sign in with Email & Password as primary FilledButton CTA',
      (tester) async {
        await tester.binding.setSurfaceSize(const Size(390, 844));
        addTearDown(() => tester.binding.setSurfaceSize(null));

        final api = FakeUserApiClient()
          ..authMethods = const PublicAuthMethods(
            emailPassword: true,
            phoneOtp: false,
          );
        final state = AppState(
          api: api,
          skipInitialLoad: true,
          useSecureStorage: false,
        );
        state.seedForTest(
          onboardingDone: true,
          googleAuthConfig: const GoogleAuthConfig(enabledForCustomers: false),
          authMethods: api.authMethods,
        );

        await tester.pumpWidget(_wrapAuth(state, const AuthScreen()));
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);

        expect(find.byKey(const Key('auth_phone_field')), findsNothing);
        expect(find.byKey(const Key('auth_continue_btn')), findsNothing);
        expect(find.text('Mobile number'), findsNothing);
        expect(find.text('OR'), findsNothing);

        final emailFinder = find.byKey(const Key('auth_email_mode_btn'));
        final registerFinder = find.byKey(const Key('auth_register_mode_btn'));
        expect(emailFinder, findsOneWidget);
        expect(registerFinder, findsOneWidget);
        expect(tester.widget(emailFinder), isA<FilledButton>());
        expect(tester.getSize(emailFinder).height, greaterThanOrEqualTo(52));
        expect(tester.widget(registerFinder), isA<FilledButton>());

        // Tapping elevated button still opens Email Sign-In sheet cleanly
        await tester.tap(emailFinder);
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('auth_email_field')), findsOneWidget);
      },
    );

    testWidgets(
      'email_password == false hides Sign in with Email & Password and Create Account buttons while keeping Phone OTP',
      (tester) async {
        await tester.binding.setSurfaceSize(const Size(390, 844));
        addTearDown(() => tester.binding.setSurfaceSize(null));

        final api = FakeUserApiClient()
          ..authMethods = const PublicAuthMethods(
            emailPassword: false,
            phoneOtp: true,
          );
        final state = AppState(
          api: api,
          skipInitialLoad: true,
          useSecureStorage: false,
        );
        state.seedForTest(
          onboardingDone: true,
          googleAuthConfig: const GoogleAuthConfig(enabledForCustomers: false),
          authMethods: api.authMethods,
        );

        await tester.pumpWidget(_wrapAuth(state, const AuthScreen()));
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);

        expect(find.byKey(const Key('auth_phone_field')), findsOneWidget);
        expect(find.byKey(const Key('auth_continue_btn')), findsOneWidget);
        expect(find.byKey(const Key('auth_email_mode_btn')), findsNothing);
        expect(find.byKey(const Key('auth_register_mode_btn')), findsNothing);
        expect(find.text('Sign in with Email & Password'), findsNothing);
        expect(find.text('Create Account'), findsNothing);
        expect(find.text('OR'), findsNothing);
      },
    );
  });

  group('Track F3 — User App Gift Cards Option B Feature Gating', () {
    test('StoreDetail & CartQuote default giftCardsEnabled to true and parse explicit false', () {
      const store = MarketplaceStore(
        id: 'st-gc',
        name: 'Gift Store',
        slug: 'gift-store',
      );
      final defaultDetail = StoreDetail.fromJson(
        {'id': 'st-gc', 'name': 'Gift Store', 'slug': 'gift-store'},
        fallbackStore: store,
      );
      expect(defaultDetail.giftCardsEnabled, isTrue);

      final disabledDetail = StoreDetail.fromJson(
        {
          'id': 'st-gc',
          'name': 'Gift Store',
          'slug': 'gift-store',
          'gift_cards_enabled': false,
        },
        fallbackStore: store,
      );
      expect(disabledDetail.giftCardsEnabled, isFalse);

      final defaultQuote = CartQuote.fromJson(
        {'subtotal_paise': 10000, 'grand_total_paise': 10000},
        const [],
      );
      expect(defaultQuote.giftCardsEnabled, isTrue);

      final disabledQuote = CartQuote.fromJson(
        {
          'subtotal_paise': 10000,
          'grand_total_paise': 10000,
          'gift_cards_enabled': false,
        },
        const [],
      );
      expect(disabledQuote.giftCardsEnabled, isFalse);
    });

    testWidgets(
      'giftCardsEnabled == false completely hides "Have a Gift Card?" on BOTH Cart and Checkout steps',
      (tester) async {
        await tester.binding.setSurfaceSize(const Size(430, 932));
        addTearDown(() => tester.binding.setSurfaceSize(null));

        final api = _GatingFakeApiClient()
          ..storeGiftCardsEnabled = false
          ..quoteGiftCardsEnabled = false;
        final state = AppState(
          api: api,
          skipInitialLoad: true,
          useSecureStorage: false,
        );
        final store = api.stores.first;
        state.seedForTest(
          token: 'tok-gc',
          shopper: const Shopper(
            id: 'sh-1',
            name: 'Surya Shopper',
            phone: '+919876543210',
            email: 'surya@example.com',
          ),
          addresses: const [
            ShopperAddress(
              id: 'addr-1',
              label: 'Home',
              line1: '12th Main Indiranagar',
              city: 'Bengaluru',
              state: 'Karnataka',
              pincode: '560038',
              isDefault: true,
            ),
          ],
          stores: api.stores,
          activeStore: store,
          activeStoreDetail: StorefrontDetail(
            store: store,
            giftCardsEnabled: false,
          ),
          onboardingDone: true,
        );
        state.addToCart(api.storeItems.first, store, qty: 2);

        await tester.pumpWidget(_wrapAuth(state, const CartCheckoutScreen()));
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);

        // Cart Step: strictly hidden
        expect(find.byKey(const Key('cart_gift_card_section')), findsNothing);
        expect(find.text('Have a Gift Card?'), findsNothing);

        // Advance to Checkout Step
        final proceedBtn = find.byKey(const Key('cart_proceed_checkout_btn'));
        expect(proceedBtn, findsOneWidget);
        await tester.tap(proceedBtn);
        await tester.pumpAndSettle();

        // Checkout Step: strictly hidden
        expect(find.byKey(const Key('cart_gift_card_section')), findsNothing);
        expect(find.text('Have a Gift Card?'), findsNothing);
      },
    );

    testWidgets(
      'quote.giftCardsEnabled == false hides Gift Card card and clears any previously applied gift card code before checkout',
      (tester) async {
        await tester.binding.setSurfaceSize(const Size(430, 932));
        addTearDown(() => tester.binding.setSurfaceSize(null));

        final api = _GatingFakeApiClient()
          ..storeGiftCardsEnabled = true
          ..quoteGiftCardsEnabled = true;
        final state = AppState(
          api: api,
          skipInitialLoad: true,
          useSecureStorage: false,
        );
        final store = api.stores.first;
        state.seedForTest(
          token: 'tok-gc-2',
          shopper: const Shopper(
            id: 'sh-2',
            name: 'Surya Shopper',
            phone: '+919876543210',
            email: 'surya@example.com',
          ),
          addresses: const [
            ShopperAddress(
              id: 'addr-1',
              label: 'Home',
              line1: '12th Main Indiranagar',
              city: 'Bengaluru',
              state: 'Karnataka',
              pincode: '560038',
              isDefault: true,
            ),
          ],
          stores: api.stores,
          activeStore: store,
          activeStoreDetail: StorefrontDetail(
            store: store,
            giftCardsEnabled: true,
          ),
          onboardingDone: true,
        );
        state.addToCart(api.storeItems.first, store, qty: 2);

        await tester.pumpWidget(_wrapAuth(state, const CartCheckoutScreen()));
        await tester.pumpAndSettle();

        // Gift card section visible initially -> apply a card
        final gcSection = find.byKey(const Key('cart_gift_card_section'));
        await tester.scrollUntilVisible(
          gcSection,
          250,
          scrollable: find.byType(Scrollable).first,
        );
        await tester.pumpAndSettle();
        expect(gcSection, findsOneWidget);

        await tester.ensureVisible(find.byKey(const Key('cart_gc_toggle_btn')));
        await tester.tap(find.byKey(const Key('cart_gc_toggle_btn')));
        await tester.pumpAndSettle();
        await tester.ensureVisible(find.byKey(const Key('cart_gc_code_input')));
        await tester.enterText(
          find.byKey(const Key('cart_gc_code_input')),
          'SXGC-9999',
        );
        await tester.ensureVisible(find.byKey(const Key('cart_gc_apply_btn')));
        await tester.tap(find.byKey(const Key('cart_gc_apply_btn')));
        await tester.pumpAndSettle();
        expect(api.lastQuoteGiftCardCode, 'SXGC-9999');

        // Now Super Admin disables online_store.gift_cards; trigger requote via cart qty bump
        api.quoteGiftCardsEnabled = false;
        state.addToCart(api.storeItems.first, store, qty: 1);
        await tester.pumpAndSettle();

        expect(find.byKey(const Key('cart_gift_card_section')), findsNothing);
        expect(find.text('Have a Gift Card?'), findsNothing);

        // Advance to Checkout and place order -> applied gift card must have been cleared
        await tester.tap(find.byKey(const Key('cart_proceed_checkout_btn')));
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('cart_gift_card_section')), findsNothing);

        final placeBtn = find.byKey(const Key('cart_place_order_btn'));
        expect(placeBtn, findsOneWidget);
        await tester.tap(placeBtn);
        await tester.pumpAndSettle();
        expect(api.lastCheckoutGiftCardCode, isNull);
        expect(api.lastCheckoutGiftCardPin, isNull);
      },
    );
  });
}
