import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:user_app/core/models.dart';
import 'package:user_app/core/theme.dart';
import 'package:user_app/core/user_toast.dart';
import 'package:user_app/features/cart/cart_checkout_screen.dart';
import 'package:user_app/features/store/product_detail_screen.dart';
import 'package:user_app/features/subscriptions/subscriptions_screen.dart';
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

  int walletPaise = 15000;
  final List<CustomerSubscription> subs = [
    const CustomerSubscription(
      id: 'sub-milk-1',
      storeId: 'store-1',
      storeSlug: 'freshbasket-indiranagar',
      storeItemId: 'item-milk',
      itemName: 'A2 Desi Cow Milk 500ml',
      qty: 2,
      frequency: 'daily',
      deliverySlot: '06:00-08:00',
      noRingDoorstepDrop: true,
      status: 'active',
      nextDeliveryDate: '2026-12-25',
      unitPriceSnapshotPaise: 4500,
      discountBps: 500,
    ),
  ];

  String? lastSkippedDate;
  double? lastUpdatedQty;
  String? lastCreatedFrequency;
  bool? lastCreatedNoRing;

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
  }) async {
    lastQuoteGiftCardCode = giftCardCode;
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

  @override
  Future<CustomerSubscriptionsPage> fetchStoreSubscriptions(String slug) async {
    return CustomerSubscriptionsPage(
      walletBalancePaise: walletPaise,
      subscriptions: List.of(subs),
    );
  }

  @override
  Future<CustomerSubscription> createSubscription(
    String slug, {
    required String storeItemId,
    required double qty,
    required String frequency,
    String deliverySlot = '06:00-08:00',
    String? startDate,
    bool noRingDoorstepDrop = true,
    String? addressId,
    Map<String, dynamic>? addressSnapshot,
    String? notes,
  }) async {
    lastCreatedFrequency = frequency;
    lastCreatedNoRing = noRingDoorstepDrop;
    final created = CustomerSubscription(
      id: 'sub-created-${subs.length + 1}',
      storeId: 'store-1',
      storeSlug: slug,
      storeItemId: storeItemId,
      itemName: 'A2 Desi Cow Milk 500ml',
      qty: qty,
      frequency: frequency,
      deliverySlot: deliverySlot,
      noRingDoorstepDrop: noRingDoorstepDrop,
      startDate: startDate,
    );
    subs.insert(0, created);
    return created;
  }

  @override
  Future<void> skipSubscriptionDate(
    String slug,
    String subscriptionId, {
    required String skipDate,
    String? reason,
  }) async {
    lastSkippedDate = skipDate;
    final idx = subs.indexWhere((s) => s.id == subscriptionId);
    if (idx >= 0) {
      final old = subs[idx];
      subs[idx] = CustomerSubscription(
        id: old.id,
        storeId: old.storeId,
        storeSlug: old.storeSlug,
        storeItemId: old.storeItemId,
        itemName: old.itemName,
        qty: old.qty,
        frequency: old.frequency,
        deliverySlot: old.deliverySlot,
        noRingDoorstepDrop: old.noRingDoorstepDrop,
        status: old.status,
        nextDeliveryDate: old.nextDeliveryDate,
        unitPriceSnapshotPaise: old.unitPriceSnapshotPaise,
        discountBps: old.discountBps,
        upcomingSkips: [...old.upcomingSkips, skipDate],
      );
    }
  }

  @override
  Future<CustomerSubscription> pauseSubscription(
    String slug,
    String subscriptionId, {
    String? pausedFrom,
    String? pausedUntil,
  }) async {
    final idx = subs.indexWhere((s) => s.id == subscriptionId);
    final old = subs[idx];
    final updated = CustomerSubscription(
      id: old.id,
      storeId: old.storeId,
      storeSlug: old.storeSlug,
      storeItemId: old.storeItemId,
      itemName: old.itemName,
      qty: old.qty,
      frequency: old.frequency,
      deliverySlot: old.deliverySlot,
      noRingDoorstepDrop: old.noRingDoorstepDrop,
      status: 'paused',
      unitPriceSnapshotPaise: old.unitPriceSnapshotPaise,
      discountBps: old.discountBps,
    );
    subs[idx] = updated;
    return updated;
  }

  @override
  Future<CustomerSubscription> resumeSubscription(
    String slug,
    String subscriptionId,
  ) async {
    final idx = subs.indexWhere((s) => s.id == subscriptionId);
    final old = subs[idx];
    final updated = CustomerSubscription(
      id: old.id,
      storeId: old.storeId,
      storeSlug: old.storeSlug,
      storeItemId: old.storeItemId,
      itemName: old.itemName,
      qty: old.qty,
      frequency: old.frequency,
      deliverySlot: old.deliverySlot,
      noRingDoorstepDrop: old.noRingDoorstepDrop,
      status: 'active',
      unitPriceSnapshotPaise: old.unitPriceSnapshotPaise,
      discountBps: old.discountBps,
    );
    subs[idx] = updated;
    return updated;
  }

  @override
  Future<CustomerSubscription> updateSubscription(
    String slug,
    String subscriptionId, {
    double? qty,
    String? frequency,
    String? deliverySlot,
    bool? noRingDoorstepDrop,
  }) async {
    lastUpdatedQty = qty;
    final idx = subs.indexWhere((s) => s.id == subscriptionId);
    final old = subs[idx];
    final updated = CustomerSubscription(
      id: old.id,
      storeId: old.storeId,
      storeSlug: old.storeSlug,
      storeItemId: old.storeItemId,
      itemName: old.itemName,
      qty: qty ?? old.qty,
      frequency: frequency ?? old.frequency,
      deliverySlot: deliverySlot ?? old.deliverySlot,
      noRingDoorstepDrop: noRingDoorstepDrop ?? old.noRingDoorstepDrop,
      status: old.status,
      unitPriceSnapshotPaise: old.unitPriceSnapshotPaise,
      discountBps: old.discountBps,
    );
    subs[idx] = updated;
    return updated;
  }

  @override
  Future<void> cancelSubscription(String slug, String subscriptionId) async {
    final idx = subs.indexWhere((s) => s.id == subscriptionId);
    if (idx >= 0) {
      final old = subs[idx];
      subs[idx] = CustomerSubscription(
        id: old.id,
        storeId: old.storeId,
        storeSlug: old.storeSlug,
        storeItemId: old.storeItemId,
        itemName: old.itemName,
        qty: old.qty,
        frequency: old.frequency,
        deliverySlot: old.deliverySlot,
        noRingDoorstepDrop: old.noRingDoorstepDrop,
        status: 'cancelled',
      );
    }
  }

  @override
  Future<WalletTopupIntent> initiateWalletTopup(
    String slug, {
    required int amountPaise,
    String provider = 'upi',
  }) async {
    return WalletTopupIntent(
      intentId: 'intent-topup-1',
      gatewayOrderId: 'wtop_DEMO999',
      provider: provider,
      amountPaise: amountPaise,
    );
  }

  @override
  Future<WalletTopupVerifyResult> verifyWalletTopup(
    String slug, {
    required String intentId,
    required String gatewayPaymentId,
    String? signature,
  }) async {
    walletPaise += 50000;
    return WalletTopupVerifyResult(
      ok: true,
      intentId: intentId,
      creditedPaise: 50000,
      balancePaise: walletPaise,
    );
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
        'is_subscribable': true,
        'subscription_discount_bps': 500,
        'subscription_frequencies': ['daily', 'alternate_days', 'weekdays'],
        'avg_rating': 4.8,
        'review_count': 19,
      });
      expect(milk.isSubscribable, isTrue);
      expect(milk.subscriptionDiscountBps, 500);
      expect(milk.subscriptionUnitPricePaise, 4275);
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

      // Scroll smoothly so Gift Card section is in the center of the viewport
      await tester.drag(find.byType(ListView).first, const Offset(0, -320));
      await tester.pumpAndSettle();
      final gcToggle = find.byKey(const Key('cart_gc_toggle_btn'));
      await tester.tap(gcToggle);
      await tester.pumpAndSettle();

      await tester.drag(find.byType(ListView).first, const Offset(0, -140));
      await tester.pumpAndSettle();
      await tester.enterText(find.byKey(const Key('cart_gc_code_input')), 'SXGC-ABCD-1234');
      await tester.tap(find.byKey(const Key('cart_gc_apply_btn')));
      await tester.pumpAndSettle();

      expect(api.lastQuoteGiftCardCode, 'SXGC-ABCD-1234');
      expect(find.textContaining('Gift Card SXGC-ABCD-1234 applied'), findsOneWidget);
      await tester.drag(find.byType(ListView).first, const Offset(0, -250));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('bill_gift_card_row')), findsOneWidget);

      // Proceed to checkout & place order
      await tester.tap(find.byKey(const Key('cart_proceed_checkout_btn')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('cart_place_order_btn')));
      await tester.pumpAndSettle();

      expect(api.lastCheckoutGiftCardCode, 'SXGC-ABCD-1234');
    });
  });

  group('Phase 2 User App — Verified Product Reviews & Subscribe & Save', () {
    testWidgets('ProductDetailScreen shows live Reviews, Verified Buyer, Write a Review & Subscribe & Save CTA', (tester) async {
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
        isSubscribable: true,
        subscriptionDiscountBps: 500,
        subscriptionFrequencies: ['daily', 'alternate_days', 'weekdays', 'weekends'],
      );

      await tester.pumpWidget(
        _wrap(state, ProductDetailScreen(item: milk, store: store)),
      );
      await tester.pumpAndSettle();

      // Subscribe & Save CTA visible and functional (scroll clear of fixed bottom bar)
      final pdpScroll = find.byType(CustomScrollView).first;
      await tester.drag(pdpScroll, const Offset(0, -180));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('product_subscribe_cta')));
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('subscribe_and_save_sheet')), findsOneWidget);
      await tester.tap(find.byKey(const Key('subscribe_freq_alternate_days')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('subscribe_confirm_btn')));
      await tester.pumpAndSettle();

      expect(api.lastCreatedFrequency, 'alternate_days');
      expect(api.lastCreatedNoRing, isTrue);

      // Expand Verified Product Reviews section
      await tester.drag(pdpScroll, const Offset(0, -260));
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

  group('Phase 2 User App — My Subscriptions & Wallet Top-Up', () {
    testWidgets('SubscriptionsScreen handles Wallet Top-Up, Skip Tomorrow, Pause, Resume, Qty edit & Cancel', (tester) async {
      await tester.binding.setSurfaceSize(const Size(430, 932));
      addTearDown(() => tester.binding.setSurfaceSize(null));

      final api = _Phase2ApiClient();
      final state = AppState(
        api: api,
        skipInitialLoad: true,
        useSecureStorage: false,
      );
      _seedSignedIn(state, api);

      await tester.pumpWidget(
        _wrap(state, const SubscriptionsScreen(storeSlug: 'freshbasket-indiranagar')),
      );
      await tester.pumpAndSettle();

      expect(find.text('A2 Desi Cow Milk 500ml'), findsOneWidget);
      expect(find.text('No-Ring Drop'), findsOneWidget);

      // Wallet Top-Up flow
      await tester.tap(find.byKey(const Key('wallet_topup_btn')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('wallet_topup_sheet')), findsOneWidget);
      await tester.tap(find.byKey(const Key('wallet_topup_initiate_btn')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('wallet_topup_verify_btn')));
      await tester.pumpAndSettle();

      expect(api.walletPaise, 65000);

      // Skip Tomorrow
      await tester.tap(find.byKey(const Key('sub_skip_btn_sub-milk-1')));
      await tester.pumpAndSettle();
      expect(api.lastSkippedDate, isNotNull);

      // Pause & Resume
      await tester.tap(find.byKey(const Key('sub_pause_btn_sub-milk-1')));
      await tester.pumpAndSettle();
      expect(find.text('PAUSED'), findsOneWidget);

      await tester.tap(find.byKey(const Key('sub_resume_btn_sub-milk-1')));
      await tester.pumpAndSettle();
      expect(find.text('ACTIVE'), findsOneWidget);

      // Qty Edit
      await tester.tap(find.byKey(const Key('sub_qty_btn_sub-milk-1')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('sub_edit_qty_inc')));
      await tester.tap(find.byKey(const Key('sub_edit_qty_save')));
      await tester.pumpAndSettle();
      expect(api.lastUpdatedQty, 3.0);

      // Cancel
      await tester.tap(find.byKey(const Key('sub_cancel_btn_sub-milk-1')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('sub_cancel_confirm_btn')));
      await tester.pumpAndSettle();
      expect(find.text('CANCELLED'), findsOneWidget);
    });
  });
}
