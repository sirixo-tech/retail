import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:user_app/core/models.dart';
import 'package:user_app/core/theme.dart';
import 'package:user_app/core/user_toast.dart';
import 'package:user_app/features/cart/cart_checkout_screen.dart';
import 'package:user_app/features/orders/live_tracking_screen.dart';
import 'package:user_app/features/store/product_detail_screen.dart';
import 'package:user_app/state/app_state.dart';
import 'user_app_test.dart' show FakeUserApiClient;

class _Phase2ApiClient extends FakeUserApiClient {
  String? lastQuoteGiftCardCode;
  String? lastCheckoutGiftCardCode;
  bool returnBogoQuote = false;
  int giftCardBalancePaise = 20000; // ₹200
  final List<ProductReviewItem> reviews = [
    const ProductReviewItem(
      id: 'rev-seed-1',
      storeItemId: 'item-milk',
      reviewerName: 'Ananya K',
      isVerifiedPurchase: true,
      rating: 5,
      title: 'Farm fresh every morning',
      body: 'Delivered chilled before 7 AM with zero spills.',
      merchantReply: 'Thank you Ananya! Glad you love our A2 milk.',
    ),
  ];
  int submittedReviewCount = 0;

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
    String? gstin,
  }) async {
    lastQuoteGiftCardCode = giftCardCode;
    lastQuotePaymentMethod = paymentMethod;
    final sub = items.fold<int>(0, (s, c) => s + c.lineTotalPaise);
    final mrp = items.fold<int>(0, (s, c) => s + c.lineMrpPaise);
    final promoDisc = returnBogoQuote ? 4500 : 0;
    final appliedPromos = returnBogoQuote
        ? const [
            AppliedPromotion(
              id: 'promo-bogo',
              name: 'Buy 1 Get 1 Free Milk',
              promoType: 'bogo',
              discountPaise: 4500,
              autoApplied: true,
            ),
          ]
        : const <AppliedPromotion>[];
    final freeItems = returnBogoQuote && items.isNotEmpty
        ? [
            FreePromoItem(
              storeItemId: items.first.item.id,
              name: items.first.item.name,
              qty: 1,
              promotionId: 'promo-bogo',
              promotionName: 'Buy 1 Get 1 Free Milk',
            ),
          ]
        : const <FreePromoItem>[];
    final lineDiscounts = returnBogoQuote && items.isNotEmpty
        ? {items.first.item.id: 4500}
        : const <String, int>{};

    final grand = (sub - promoDisc).clamp(0, 1 << 30);
    final gcDisc = (giftCardCode != null && giftCardCode.isNotEmpty)
        ? (giftCardBalancePaise < grand ? giftCardBalancePaise : grand)
        : 0;
    final payable = (grand - gcDisc).clamp(0, 1 << 30);

    return CartQuote(
      subtotalPaise: sub,
      mrpTotalPaise: mrp,
      itemSavingsPaise: (mrp - sub).clamp(0, 1 << 30),
      promoDiscountPaise: promoDisc,
      appliedPromotions: appliedPromos,
      freeItems: freeItems,
      lineDiscounts: lineDiscounts,
      giftCardDiscountPaise: gcDisc,
      appliedGiftCard: gcDisc > 0
          ? AppliedGiftCard(
              code: giftCardCode!,
              balancePaise: giftCardBalancePaise,
              appliedPaise: gcDisc,
              remainingBalancePaise: giftCardBalancePaise - gcDisc,
            )
          : null,
      grandTotalPaise: grand,
      payableTotalPaise: payable,
      isServerQuoted: true,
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
    String? gstin,
    String? idempotencyKey,
  }) async {
    lastCheckoutGiftCardCode = giftCardCode;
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
      gstin: gstin,
      idempotencyKey: idempotencyKey,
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
      balancePaise: giftCardBalancePaise,
    );
  }

  @override
  Future<ProductReviewsPage> fetchProductReviews(
    String slug,
    String itemId, {
    int page = 1,
    int perPage = 10,
  }) async {
    final avg = reviews.isEmpty
        ? 0.0
        : reviews.fold<int>(0, (s, r) => s + r.rating) / reviews.length;
    return ProductReviewsPage(
      avgRating: avg,
      reviewCount: reviews.length,
      reviews: List.of(reviews),
      total: reviews.length,
    );
  }

  @override
  Future<ProductReviewItem> submitProductReview(
    String slug,
    String itemId, {
    required int rating,
    String? title,
    String? body,
  }) async {
    submittedReviewCount++;
    final created = ProductReviewItem(
      id: 'rev-new-$submittedReviewCount',
      storeItemId: itemId,
      reviewerName: 'Surya Shopper',
      isVerifiedPurchase: true,
      rating: rating,
      title: title,
      body: body,
    );
    reviews.insert(0, created);
    return created;
  }
}

Widget _wrap(AppState state, Widget child) {
  return AppStateScope(
    state: state,
    child: MaterialApp(
      theme: AppTheme.lightTheme(),
      builder: (_, c) => UserToastHost(child: c ?? const SizedBox.shrink()),
      home: child,
    ),
  );
}

void _seedSignedIn(AppState state, _Phase2ApiClient api) {
  state.seedForTest(
    token: 'tok-p2',
    shopper: const Shopper(
      id: 'shop-1',
      name: 'Surya Shopper',
      phone: '+919876543210',
      email: 'surya@selfx.test',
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
    onboardingDone: true,
  );
}

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    UserToast.clearAll();
  });

  group('Phase 2 User App — Auto-Applied BOGO & Gift Card Checkout', () {
    test('CartQuote.fromJson parses applied_promotions, promo_discount_paise, free_items, line_discounts & gift card', () {
      final milk = ProductItem.fromJson({
        'id': 'item-milk',
        'name': 'A2 Milk 500ml',
        'selling_price_paise': 4500,
        'mrp_paise': 5000,
        'avg_rating': 4.8,
        'review_count': 19,
      });
      expect(milk.rating, 4.8);
      expect(milk.reviewCount, 19);

      final quote = CartQuote.fromJson(
        {
          'subtotal_paise': 9000,
          'mrp_total_paise': 10000,
          'mrp_savings_paise': 1000,
          'promo_discount_paise': 4500,
          'discount_paise': 4500,
          'applied_promotions': [
            {
              'id': 'p-1',
              'name': 'BOGO Dairy Morning',
              'promo_type': 'bogo',
              'discount_paise': 4500,
              'auto_applied': true,
            }
          ],
          'free_items': [
            {
              'store_item_id': 'item-milk',
              'name': 'A2 Milk 500ml',
              'qty': 1,
              'promotion_id': 'p-1',
              'promotion_name': 'BOGO Dairy Morning',
            }
          ],
          'line_discounts': {'item-milk': 4500},
          'gift_card_discount_paise': 2000,
          'applied_gift_card': {
            'code': 'SXGC-1234',
            'balance_paise': 5000,
            'applied_paise': 2000,
            'remaining_balance_paise': 3000,
          },
          'grand_total_paise': 4500,
          'payable_total_paise': 2500,
        },
        [CartItem(item: milk, qty: 2)],
      );

      expect(quote.promoDiscountPaise, 4500);
      expect(quote.couponDiscountPaise, 0);
      expect(quote.appliedPromotions.single.name, 'BOGO Dairy Morning');
      expect(quote.freeItems.single.storeItemId, 'item-milk');
      expect(quote.lineDiscounts['item-milk'], 4500);
      expect(quote.giftCardDiscountPaise, 2000);
      expect(quote.effectivePayablePaise, 2500);
    });

    testWidgets('CartCheckoutScreen renders BOGO banner + FREE pill, applies Gift Card & forwards code to checkout', (tester) async {
      await tester.binding.setSurfaceSize(const Size(430, 932));
      addTearDown(() => tester.binding.setSurfaceSize(null));

      final api = _Phase2ApiClient()
        ..returnBogoQuote = true
        ..giftCardBalancePaise = 2000;
      final state = AppState(
        api: api,
        skipInitialLoad: true,
        useSecureStorage: false,
      );
      _seedSignedIn(state, api);
      final store = api.stores.first;
      const milk = ProductItem(
        id: 'item-milk',
        name: 'A2 Desi Cow Milk 500ml',
        sellingPricePaise: 4500,
        mrpPaise: 5000,
      );
      state.addToCart(milk, store, qty: 2);

      await tester.pumpWidget(_wrap(state, const CartCheckoutScreen(isStandalone: true)));
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('cart_auto_promo_banner')), findsOneWidget);
      expect(find.textContaining('Buy 1 Get 1 Free Milk'), findsWidgets);
      expect(find.byKey(const Key('cart_item_free_pill_item-milk')), findsOneWidget);

      // Scroll cleanly so Gift Card section is visible
      await tester.scrollUntilVisible(
        find.byKey(const Key('cart_gc_toggle_btn')),
        250,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('cart_gc_toggle_btn')));
      await tester.pumpAndSettle();

      await tester.ensureVisible(find.byKey(const Key('cart_gc_code_input')));
      await tester.enterText(find.byKey(const Key('cart_gc_code_input')), 'SXGC-ABCD-1234');
      await tester.tap(find.byKey(const Key('cart_gc_apply_btn')));
      await tester.pumpAndSettle();

      expect(api.lastQuoteGiftCardCode, 'SXGC-ABCD-1234');
      expect(find.textContaining('Gift Card SXGC-ABCD-1234 applied'), findsOneWidget);
      await tester.scrollUntilVisible(
        find.byKey(const Key('bill_gift_card_row')),
        250,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('bill_gift_card_row')), findsOneWidget);

      // Place order directly from unified Checkout dock
      await tester.tap(find.byKey(const Key('cart_place_order_btn')));
      await tester.pumpAndSettle();

      expect(api.lastCheckoutGiftCardCode, 'SXGC-ABCD-1234');
    });
  });

  group('Phase 2 User App — Verified Product Reviews', () {
    testWidgets('ProductDetailScreen shows live Reviews, Verified Buyer & Write a Review without Subscribe & Save', (tester) async {
      await tester.binding.setSurfaceSize(const Size(430, 932));
      addTearDown(() => tester.binding.setSurfaceSize(null));

      final api = _Phase2ApiClient();
      final state = AppState(
        api: api,
        skipInitialLoad: true,
        useSecureStorage: false,
      );
      _seedSignedIn(state, api);
      final store = api.stores.first;
      const milk = ProductItem(
        id: 'item-milk',
        name: 'A2 Desi Cow Milk 500ml',
        sellingPricePaise: 4500,
        mrpPaise: 5000,
      );

      await tester.pumpWidget(
        _wrap(state, ProductDetailScreen(item: milk, store: store)),
      );
      await tester.pumpAndSettle();

      // Subscribe & Save CTA must NOT exist
      expect(find.byKey(const Key('product_subscribe_cta')), findsNothing);
      expect(find.byKey(const Key('product_subscribe_card')), findsNothing);

      // Expand Verified Product Reviews section
      final pdpScroll = find.byType(CustomScrollView).first;
      await tester.drag(pdpScroll, const Offset(0, -320));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('product_reviews_toggle')));
      await tester.pumpAndSettle();

      expect(find.text('Verified Buyer'), findsOneWidget);
      expect(find.text('Farm fresh every morning'), findsOneWidget);
      expect(find.text('Store Reply'), findsOneWidget);

      // Write a Review sheet
      await tester.tap(find.byKey(const Key('write_review_btn')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('write_review_sheet')), findsOneWidget);

      await tester.enterText(
        find.byKey(const Key('review_title_input')),
        'Super creamy',
      );
      await tester.enterText(
        find.byKey(const Key('review_body_input')),
        'Best morning milk in Indiranagar.',
      );
      await tester.tap(find.byKey(const Key('submit_review_btn')));
      await tester.pumpAndSettle();

      expect(api.submittedReviewCount, 1);
      expect(find.text('Super creamy'), findsOneWidget);
    });
  });

  group('Batch M2 User App — Masked Branded Delivery Partner Calling', () {
    testWidgets('LiveTrackingScreen shows Company Delivery Line, opens masked_bridge sheet & dials virtual_number / fallback', (tester) async {
      await tester.binding.setSurfaceSize(const Size(430, 932));
      addTearDown(() => tester.binding.setSurfaceSize(null));

      final dialed = <Uri>[];
      final track = LiveOrderTrack.fromJson({
        'id': 'ord-masked-99',
        'number': 'TZ-MSK-99',
        'status': 'out_for_delivery',
        'delivery_status': 'out_for_delivery',
        'total_paise': 28500,
        'delivery_staff_name': 'Rakesh Kumar',
        'delivery_staff_phone': '******1234',
        'delivery_vehicle_type': 'Electric Scooter',
        'delivery_vehicle_number': 'KA-01-EV-4920',
        'masked_calling_enabled': true,
        'can_call_driver': true,
        'store': {
          'name': 'FreshBasket Indiranagar',
          'slug': 'freshbasket-indiranagar',
          'phone': '+918040001111',
          'show_tracking_live_map': false,
        },
      });

      expect(track.maskedCallingEnabled, isTrue);
      expect(track.canCallDriver, isTrue);
      expect(track.shouldUseMaskedCalling, isTrue);

      final api = _Phase2ApiClient()
        ..nextTrack = track
        ..nextMaskedCallResult = const MaskedCallResult(
          mode: 'masked_bridge',
          status: 'connecting',
          brandCallerId: 'Super-K Delivery',
          message: 'Bridging call via company delivery line.',
        );
      final state = AppState(
        api: api,
        skipInitialLoad: true,
        useSecureStorage: false,
      );
      _seedSignedIn(state, api);

      await tester.pumpWidget(
        _wrap(
          state,
          LiveTrackingScreen(
            orderNumber: 'TZ-MSK-99',
            trackingToken: 'trk_99',
            initialTrack: track,
            enableAutoPoll: false,
            phoneLauncher: (uri) async {
              dialed.add(uri);
              return true;
            },
          ),
        ),
      );
      await tester.pumpAndSettle();

      // Raw personal rider number hidden; "Company Delivery Line" displayed
      expect(find.textContaining('Company Delivery Line'), findsOneWidget);
      expect(find.textContaining('******1234'), findsNothing);

      // Mode 1: masked_bridge -> opens clean connecting bottom sheet
      await tester.tap(find.byKey(const Key('live_tracking_call_btn')));
      await tester.pumpAndSettle();
      expect(api.lastMaskedCallOrderId, 'ord-masked-99');
      expect(find.byKey(const Key('masked_call_connecting_sheet')), findsOneWidget);
      expect(find.text('Connecting via Company Delivery Line…'), findsOneWidget);
      expect(
        find.textContaining(
          'Answer the incoming call from Super-K Delivery to connect with your delivery partner.',
        ),
        findsOneWidget,
      );
      expect(dialed, isEmpty);

      await tester.tap(find.byKey(const Key('masked_call_sheet_done_btn')));
      await tester.pumpAndSettle();

      // Mode 2: virtual_number -> dials allocated ExoPhone
      api.nextMaskedCallResult = const MaskedCallResult(
        mode: 'virtual_number',
        status: 'ready',
        virtualNumber: '+918045678901',
      );
      await tester.tap(find.byKey(const Key('live_tracking_call_btn')));
      await tester.pumpAndSettle();
      expect(dialed.length, 1);
      expect(dialed.last.toString(), 'tel:+918045678901');

      // Mode 3: direct fallback -> dials fallback_phone
      api.nextMaskedCallResult = const MaskedCallResult(
        mode: 'direct',
        status: 'ready',
        fallbackPhone: '+918040001111',
      );
      await tester.tap(find.byKey(const Key('live_tracking_call_btn')));
      await tester.pumpAndSettle();
      expect(dialed.length, 2);
      expect(dialed.last.toString(), 'tel:+918040001111');
    });
  });
}
