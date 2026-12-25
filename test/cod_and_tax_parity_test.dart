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
import 'package:user_app/features/cart/cart_checkout_screen.dart';
import 'package:user_app/features/store/product_detail_screen.dart';
import 'package:user_app/features/store/product_viewer_widgets.dart';
import 'package:user_app/state/app_state.dart';
import 'user_app_test.dart' show FakeUserApiClient;

class _RecordingAdapter implements HttpClientAdapter {
  _RecordingAdapter(this._responder);

  final Map<String, dynamic> Function(RequestOptions options) _responder;
  final List<RequestOptions> requests = [];

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    requests.add(options);
    final body = _responder(options);
    return ResponseBody.fromString(
      jsonEncode(body),
      200,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

class _CodTaxApiClient extends FakeUserApiClient {
  int configuredCodFeePaise = 2500;
  bool codEligible = true;
  String? codReason;
  String? codInstructions = 'Please keep exact cash or UPI ready at doorstep.';
  bool taxEnabled = true;
  int taxPaiseWhenEnabled = 1200;

  @override
  Future<List<PaymentGatewayOption>> fetchGateways(String slug) async => [
        PaymentGatewayOption.fromProvider('cod'),
        PaymentGatewayOption.fromProvider('upi'),
      ];

  @override
  Future<StorefrontDetail> fetchStorefront(
    String slug, {
    MarketplaceStore? fallbackStore,
    String? pincode,
    double? lat,
    double? lng,
  }) async {
    return StorefrontDetail(
      store: fallbackStore ?? stores.first,
      activeGateways: const ['cod', 'upi'],
      taxEnabled: taxEnabled,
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
    quoteCallCount++;
    lastQuotePaymentMethod = paymentMethod;
    quotePaymentMethods.add(paymentMethod);

    final sub = items.fold<int>(0, (s, c) => s + c.lineTotalPaise);
    final mrp = items.fold<int>(0, (s, c) => s + c.lineMrpPaise);
    final isCod = (paymentMethod ?? '').toLowerCase() == 'cod';
    final appliedCodFee =
        (isCod && codEligible && configuredCodFeePaise > 0)
            ? configuredCodFeePaise
            : 0;
    final tax = taxEnabled ? taxPaiseWhenEnabled : 0;
    final grand = (sub + tax + appliedCodFee + tipPaise).clamp(0, 1 << 30);

    return CartQuote(
      subtotalPaise: sub,
      mrpTotalPaise: mrp,
      itemSavingsPaise: (mrp - sub).clamp(0, 1 << 30),
      taxPaise: tax,
      taxEnabled: taxEnabled,
      taxInclusive: true,
      cgstPaise: tax ~/ 2,
      sgstPaise: tax - (tax ~/ 2),
      codFeePaise: appliedCodFee,
      codFeeConfigPaise: configuredCodFeePaise,
      codMinOrderPaise: 20000,
      codMaxOrderPaise: 500000,
      codEligible: codEligible,
      codReason: codReason,
      codInstructions: codInstructions,
      canCheckout: !isCod || codEligible,
      grandTotalPaise: grand,
      payableTotalPaise: grand,
      isServerQuoted: true,
    );
  }
}

Widget _wrapTestApp(AppState state, Widget child) {
  return AppStateScope(
    state: state,
    child: MaterialApp(
      theme: AppTheme.lightTheme(),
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

  group('CartQuote & StorefrontDetail COD + Tax JSON parity', () {
    test('CartQuote.fromJson parses full COD rules and tax breakdown fields', () {
      const item = ProductItem(
        id: 'item-1',
        name: 'Organic Honey',
        sellingPricePaise: 30000,
        mrpPaise: 35000,
      );
      const cartLine = CartItem(item: item, qty: 1);

      final quote = CartQuote.fromJson(
        {
          'subtotal_paise': 30000,
          'mrp_total_paise': 35000,
          'cod_fee_paise': 2500,
          'cod_fee_config_paise': 2500,
          'cod_min_order_paise': 20000,
          'cod_max_order_paise': 500000,
          'cod_eligible': false,
          'cod_reason': 'Cash on Delivery requires a minimum order of ₹200.',
          'cod_instructions': 'Keep exact change ready.',
          'can_checkout': false,
          'tax_enabled': false,
          'tax_inclusive': false,
          'tax_paise': 0,
          'cgst_paise': 450,
          'sgst_paise': 450,
          'igst_paise': 900,
          'cess_paise': 100,
          'grand_total_paise': 32500,
          'payable_total_paise': 32500,
        },
        const [cartLine],
      );

      expect(quote.codFeePaise, 2500);
      expect(quote.codFeeConfigPaise, 2500);
      expect(quote.codMinOrderPaise, 20000);
      expect(quote.codMaxOrderPaise, 500000);
      expect(quote.codEligible, isFalse);
      expect(
        quote.codReason,
        'Cash on Delivery requires a minimum order of ₹200.',
      );
      expect(quote.codInstructions, 'Keep exact change ready.');
      expect(quote.canCheckout, isFalse);
      expect(quote.taxEnabled, isFalse);
      expect(quote.taxInclusive, isFalse);
      expect(quote.cgstPaise, 450);
      expect(quote.sgstPaise, 450);
      expect(quote.igstPaise, 900);
      expect(quote.cessPaise, 100);
      expect(quote.grandTotalPaise, 32500);
    });

    test('CartQuote.fromJson and localFallback apply safe defaults when COD/tax fields are omitted', () {
      const item = ProductItem(
        id: 'item-1',
        name: 'Toned Milk',
        sellingPricePaise: 6000,
      );
      const cartLine = CartItem(item: item, qty: 2);

      final parsed = CartQuote.fromJson(
        {'subtotal_paise': 12000, 'grand_total_paise': 12000},
        const [cartLine],
      );
      expect(parsed.codFeePaise, 0);
      expect(parsed.codFeeConfigPaise, 0);
      expect(parsed.codMinOrderPaise, isNull);
      expect(parsed.codMaxOrderPaise, isNull);
      expect(parsed.codEligible, isTrue);
      expect(parsed.codReason, isNull);
      expect(parsed.codInstructions, isNull);
      expect(parsed.canCheckout, isTrue);
      expect(parsed.taxEnabled, isTrue);
      expect(parsed.taxInclusive, isTrue);
      expect(parsed.cgstPaise, 0);
      expect(parsed.sgstPaise, 0);
      expect(parsed.igstPaise, 0);
      expect(parsed.cessPaise, 0);

      final fallback = CartQuote.localFallback(
        const [cartLine],
        codFeePaise: 2500,
        codFeeConfigPaise: 2500,
        codEligible: true,
        taxEnabled: false,
      );
      expect(fallback.codFeePaise, 2500);
      expect(fallback.grandTotalPaise, 14500);
      expect(fallback.taxEnabled, isFalse);
    });

    test('StorefrontDetail.fromJson parses tax_enabled and tax_scope with safe defaults', () {
      final disabledGlobal = StorefrontDetail.fromJson({
        'id': 'st-1',
        'name': 'Zero Tax Store',
        'slug': 'zero-tax',
        'tax_enabled': false,
        'tax_scope': 'GLOBAL',
      });
      expect(disabledGlobal.taxEnabled, isFalse);
      expect(disabledGlobal.taxScope, 'global');

      final defaults = StorefrontDetail.fromJson({
        'id': 'st-2',
        'name': 'Default Store',
        'slug': 'default-store',
      });
      expect(defaults.taxEnabled, isTrue);
      expect(defaults.taxScope, 'per_product');
    });

    test('DioUserApiClient.quoteCart sends payment_method when non-empty and parses COD fields', () async {
      final adapter = _RecordingAdapter((options) {
        final pm = (options.data as Map)['payment_method'];
        final codFee = pm == 'cod' ? 2500 : 0;
        return {
          'data': {
            'subtotal_paise': 10000,
            'cod_fee_paise': codFee,
            'cod_fee_config_paise': 2500,
            'cod_eligible': true,
            'cod_instructions': 'Exact cash preferred.',
            'can_checkout': true,
            'tax_enabled': true,
            'tax_inclusive': true,
            'grand_total_paise': 10000 + codFee,
            'payable_total_paise': 10000 + codFee,
          },
        };
      });

      final dio = Dio()..httpClientAdapter = adapter;
      final api = DioUserApiClient(baseUrl: 'https://api.example.com', dio: dio);
      const cartLine = CartItem(
        item: ProductItem(id: 'i-1', name: 'Paneer', sellingPricePaise: 10000),
        qty: 1,
      );

      final codQuote = await api.quoteCart(
        'demo',
        items: const [cartLine],
        paymentMethod: 'cod',
      );
      expect((adapter.requests.last.data as Map)['payment_method'], 'cod');
      expect(codQuote.codFeePaise, 2500);
      expect(codQuote.codFeeConfigPaise, 2500);
      expect(codQuote.codInstructions, 'Exact cash preferred.');

      final upiQuote = await api.quoteCart(
        'demo',
        items: const [cartLine],
        paymentMethod: 'upi',
      );
      expect((adapter.requests.last.data as Map)['payment_method'], 'upi');
      expect(upiQuote.codFeePaise, 0);
      expect(upiQuote.codFeeConfigPaise, 2500);

      await api.quoteCart('demo', items: const [cartLine]);
      expect((adapter.requests.last.data as Map).containsKey('payment_method'), isFalse);
    });
  });

  group('CartCheckoutScreen live COD & tax UI parity', () {
    testWidgets(
      'Switching COD vs UPI re-quotes immediately, toggles COD fee row & instructions, and hides tax row when tax disabled',
      (tester) async {
        final api = _CodTaxApiClient()
          ..configuredCodFeePaise = 2500
          ..codEligible = true
          ..codInstructions = 'Please keep exact change ready.'
          ..taxEnabled = false;

        final state = AppState(api: api, skipInitialLoad: true);
        state.seedForTest(
          onboardingDone: true,
          guestMode: false,
          shopper: const Shopper(
            id: 'sh-1',
            name: 'Aarav',
            phone: '9876543210',
          ),
          stores: api.stores,
          activeStore: api.stores.first,
          activeStoreDetail: StorefrontDetail(
            store: api.stores.first,
            taxEnabled: false,
          ),
          addresses: const [
            ShopperAddress(
              id: 'addr-1',
              label: 'Home',
              line1: '100 Feet Rd',
              city: 'Bengaluru',
              state: 'Karnataka',
              pincode: '560038',
              isDefault: true,
            ),
          ],
        );
        state.addToCart(api.storeItems.first, api.stores.first, qty: 2);

        await tester.pumpWidget(
          _wrapTestApp(state, const CartCheckoutScreen(isStandalone: true)),
        );
        await tester.pumpAndSettle();

        // Initial quote passed paymentMethod: 'cod'
        expect(api.lastQuotePaymentMethod, 'cod');
        // Scroll to Bill Details on Step 0 (ListView lazily builds below-the-fold cards)
        await tester.scrollUntilVisible(
          find.byKey(const Key('cart_bill_summary_card')),
          300,
          scrollable: find.byType(Scrollable).first,
        );
        await tester.pumpAndSettle();
        // Tax disabled & taxPaise == 0 -> Taxes & GST row cleanly hidden
        expect(find.text('Taxes & GST'), findsNothing);
        // COD fee row visible in Bill Details
        expect(find.byKey(const Key('bill_cod_fee_row')), findsOneWidget);
        expect(find.text('Cash on Delivery Fee'), findsOneWidget);

        // Proceed to Checkout step
        await tester.tap(find.byKey(const Key('cart_proceed_checkout_btn')));
        await tester.pumpAndSettle();

        // COD tile shows fee badge & instructions when COD selected
        expect(find.byKey(const Key('payment_cod_fee_badge')), findsOneWidget);
        expect(find.text('+₹25 fee'), findsOneWidget);
        expect(find.byKey(const Key('payment_cod_instructions')), findsOneWidget);
        expect(find.text('Please keep exact change ready.'), findsOneWidget);

        // Scroll down to Order Summary on Checkout step
        await tester.scrollUntilVisible(
          find.byKey(const Key('bill_cod_fee_row')),
          250,
          scrollable: find.byType(Scrollable).first,
        );
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('bill_cod_fee_row')), findsOneWidget);
        expect(find.text('Taxes & GST'), findsNothing);

        final quotesBeforeSwitch = api.quoteCallCount;

        // Scroll back up to Payment Method card and tap UPI -> re-quotes immediately
        await tester.scrollUntilVisible(
          find.byKey(const Key('payment_option_upi')),
          -250,
          scrollable: find.byType(Scrollable).first,
        );
        await tester.pumpAndSettle();
        await tester.tap(find.byKey(const Key('payment_option_upi')));
        await tester.pumpAndSettle();

        expect(api.quoteCallCount, greaterThan(quotesBeforeSwitch));
        expect(api.lastQuotePaymentMethod, 'upi');
        // COD fee badge still informs shopper of COD fee config, instructions hidden
        expect(find.byKey(const Key('payment_cod_fee_badge')), findsOneWidget);
        expect(find.byKey(const Key('payment_cod_instructions')), findsNothing);

        // Scroll down to Order Summary to verify COD fee row is gone after switching to UPI
        await tester.scrollUntilVisible(
          find.text('Order Summary'),
          250,
          scrollable: find.byType(Scrollable).first,
        );
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('bill_cod_fee_row')), findsNothing);
      },
    );

    testWidgets(
      'Ineligible COD shows reason, disables COD order placement, and unblocks when switching to UPI',
      (tester) async {
        final api = _CodTaxApiClient()
          ..configuredCodFeePaise = 2500
          ..codEligible = false
          ..codReason = 'Cash on Delivery requires a minimum order of ₹200.';

        final state = AppState(api: api, skipInitialLoad: true);
        state.seedForTest(
          onboardingDone: true,
          guestMode: false,
          shopper: const Shopper(
            id: 'sh-1',
            name: 'Aarav',
            phone: '9876543210',
          ),
          stores: api.stores,
          activeStore: api.stores.first,
          addresses: const [
            ShopperAddress(
              id: 'addr-1',
              label: 'Home',
              line1: '100 Feet Rd',
              city: 'Bengaluru',
              state: 'Karnataka',
              pincode: '560038',
              isDefault: true,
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

        // COD tile clearly marked unavailable with backend reason
        expect(
          find.byKey(const Key('payment_cod_unavailable_badge')),
          findsOneWidget,
        );
        expect(find.byKey(const Key('payment_cod_reason')), findsOneWidget);
        expect(
          find.text('Cash on Delivery requires a minimum order of ₹200.'),
          findsOneWidget,
        );
        expect(
          find.byKey(const Key('checkout_cod_blocked_banner')),
          findsOneWidget,
        );

        // Place Order button is disabled while COD is selected & ineligible
        final placeBtn = tester.widget<FilledButton>(
          find.byKey(const Key('cart_place_order_btn')),
        );
        expect(placeBtn.onPressed, isNull);
        expect(find.text('COD Unavailable'), findsOneWidget);

        // Switching to UPI re-enables checkout immediately
        await tester.tap(find.byKey(const Key('payment_option_upi')));
        await tester.pumpAndSettle();

        expect(api.lastQuotePaymentMethod, 'upi');
        expect(
          find.byKey(const Key('checkout_cod_blocked_banner')),
          findsNothing,
        );
        final enabledBtn = tester.widget<FilledButton>(
          find.byKey(const Key('cart_place_order_btn')),
        );
        expect(enabledBtn.onPressed, isNotNull);
      },
    );
  });

  group('Product detail tax display respects store tax mode', () {
    const taxedItem = ProductItem(
      id: 'tax-item-1',
      name: 'Artisan Filter Coffee',
      sellingPricePaise: 24900,
      mrpPaise: 29900,
      unitShort: '250g',
      brand: 'Coorg Roast',
      taxRatePct: 18,
    );

    test('buildProductSpecifications handles per_product, taxEnabled=false, and global tax_scope', () {
      final perProduct = buildProductSpecifications(
        taxedItem,
        returnPolicy: const ReturnPolicy(enabled: false),
      );
      expect(
        perProduct.any(
          (s) => s.label == 'GST / Tax' && s.value == '18% included',
        ),
        isTrue,
      );

      final taxDisabled = buildProductSpecifications(
        taxedItem,
        returnPolicy: const ReturnPolicy(enabled: false),
        taxEnabled: false,
      );
      expect(taxDisabled.any((s) => s.label == 'GST / Tax'), isFalse);

      final globalTax = buildProductSpecifications(
        taxedItem,
        returnPolicy: const ReturnPolicy(enabled: false),
        taxEnabled: true,
        taxScope: 'global',
      );
      expect(
        globalTax.any(
          (s) =>
              s.label == 'GST / Tax' &&
              s.value == 'Store-wide tax applies at checkout',
        ),
        isTrue,
      );
      expect(globalTax.any((s) => s.value.contains('18%')), isFalse);
    });

    testWidgets(
      'ProductDetailScreen & ProductSpecsSection respect store taxEnabled=false and taxScope=global',
      (tester) async {
        final api = FakeUserApiClient();
        final store = api.stores.first;
        final state = AppState(api: api, skipInitialLoad: true);

        // 1. taxEnabled == false hides GST / Tax and Inclusive of all taxes
        state.seedForTest(
          onboardingDone: true,
          guestMode: true,
          stores: api.stores,
          activeStore: store,
          activeStoreDetail: StorefrontDetail(
            store: store,
            taxEnabled: false,
            taxScope: 'per_product',
          ),
        );

        await tester.pumpWidget(
          _wrapTestApp(
            state,
            ProductDetailScreen(
              item: taxedItem,
              store: store,
              returnPolicy: const ReturnPolicy(enabled: false),
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(find.text('GST / Tax'), findsNothing);
        expect(find.text('18% included'), findsNothing);
        expect(find.text('Inclusive of all taxes'), findsNothing);

        // 2. taxScope == 'global' displays store-wide tax notice instead of stale 18%
        state.seedForTest(
          activeStoreDetail: StorefrontDetail(
            store: store,
            taxEnabled: true,
            taxScope: 'global',
          ),
        );

        await tester.pumpWidget(
          _wrapTestApp(
            state,
            Scaffold(
              body: SingleChildScrollView(
                padding: const EdgeInsets.all(16),
                child: ProductSpecsSection(
                  item: taxedItem,
                  returnPolicy: const ReturnPolicy(enabled: false),
                ),
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(find.text('GST / Tax'), findsOneWidget);
        expect(find.text('Store-wide tax applies at checkout'), findsOneWidget);
        expect(find.text('18% included'), findsNothing);
      },
    );
  });
}
