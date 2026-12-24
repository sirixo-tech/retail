import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pos_app/core/formatters.dart';
import 'package:pos_app/core/models.dart';
import 'package:pos_app/core/theme.dart';
import 'package:pos_app/data/local_store.dart';
import 'package:pos_app/data/pos_api_client.dart';
import 'package:pos_app/features/pos/batch_picker_dialog.dart';
import 'package:pos_app/features/pos/checkout_modal.dart';
import 'package:pos_app/features/pos/state/pos_workspace_controller.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _MemStore extends PosLocalStore {
  @override
  Future<void> init() async {}
  @override
  Future<List<PosItem>> loadCatalog(String storeId) async => const [];
  @override
  Future<void> upsertCatalog(String storeId, List<PosItem> items, {List<String> deletedIds = const []}) async {}
  @override
  Future<void> replaceCatalog(String storeId, List<PosItem> items) async {}
  @override
  Future<void> decrementLocalStock(String storeId, Map<String, double> qtyByItemId) async {}
  @override
  Future<List<OfflineSaleRecord>> listOfflineSales(String storeId) async => const [];
  @override
  Future<void> enqueueOfflineSale(OfflineSaleRecord record) async {}
  @override
  Future<void> markOfflineSaleError(String clientUuid, String status, String error) async {}
  @override
  Future<void> removeOfflineSale(String clientUuid) async {}
  @override
  Future<List<PosHeldCart>> listHeldCarts(String storeId) async => const [];
  @override
  Future<void> saveHeldCart(String storeId, PosHeldCart cart) async {}
  @override
  Future<void> deleteHeldCart(String storeId, String cartId) async {}
  @override
  Future<String?> getSyncCursor(String storeId) async => null;
  @override
  Future<void> setSyncCursor(String storeId, String cursor) async {}
  @override
  Future<void> enqueuePrintJob(OfflinePrintJob job) async {}
  @override
  Future<List<OfflinePrintJob>> listPendingPrintJobs({String? storeId}) async => const [];
  @override
  Future<void> markPrintJobDone(String id) async {}
  @override
  Future<void> markPrintJobFailed(String id, String error) async {}
  @override
  Future<int> pendingPrintJobCount({String? storeId}) async => 0;
  @override
  Future<void> saveDraftCart(String storeId, Map<String, dynamic> draftJson) async {}
  @override
  Future<Map<String, dynamic>?> loadDraftCart(String storeId) async => null;
  @override
  Future<void> clearDraftCart(String storeId) async {}
  @override
  Future<void> clearStoreCaches(String storeId) async {}
  @override
  Future<String> allocateOfflineInvoiceNumber(String terminalCode, {DateTime? now}) async => 'OFF-1';
}

PosSession _testSession() => PosSession(
      baseUrl: 'http://127.0.0.1:8000',
      token: 'tok-p2',
      tenantId: 'ten-1',
      tenantName: 'SelfX Fresh Mart',
      storeId: 'store-1',
      storeName: 'Indiranagar Flagship',
      isPairedTerminal: false,
      user: const PosUser(
        id: 'u-1',
        name: 'Cashier',
        email: 'cashier@selfx.test',
        role: 'owner',
        isOwner: true,
        permissions: ['*'],
      ),
    );

PosApiClient _mockApi(
  Response<dynamic> Function(RequestOptions options) handler,
) {
  final dio = Dio(BaseOptions(baseUrl: 'http://127.0.0.1:8000/api/v1'));
  dio.interceptors.add(
    InterceptorsWrapper(
      onRequest: (options, h) {
        final res = handler(options);
        if ((res.statusCode ?? 200) >= 400) {
          h.reject(
            DioException(
              requestOptions: options,
              response: res,
              type: DioExceptionType.badResponse,
            ),
          );
        } else {
          h.resolve(res);
        }
      },
    ),
  );
  return PosApiClient(
    baseUrl: 'http://127.0.0.1:8000',
    token: 'tok-p2',
    storeId: 'store-1',
    dio: dio,
  );
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() {
    SharedPreferences.setMockInitialValues({});
  });

  group('Phase 2 POS — Batch/FEFO & Cashier Batch Picker', () {
    test('Parses enable_batch_tracking, inventory_classification & active unexpired batches ordered FEFO first', () {
      final future1 = DateTime.now().add(const Duration(days: 5)).toIso8601String().substring(0, 10);
      final future2 = DateTime.now().add(const Duration(days: 30)).toIso8601String().substring(0, 10);
      final past = DateTime.now().subtract(const Duration(days: 2)).toIso8601String().substring(0, 10);

      final item = PosItem.fromJson({
        'id': 'item-milk',
        'sku': 'MLK-500',
        'name': 'Organic Milk 500ml',
        'selling_price_paise': 4000,
        'mrp_paise': 4500,
        'gst_bps': 0,
        'on_hand': 20,
        'track_stock': true,
        'is_available': true,
        'enable_batch_tracking': true,
        'inventory_classification': 'company_perishable',
        'batches': [
          {
            'id': 'b-later',
            'batch_number': 'LOT-202',
            'expiry_date': future2,
            'qty_remaining': 12,
            'status': 'active',
          },
          {
            'id': 'b-expired',
            'batch_number': 'LOT-099',
            'expiry_date': past,
            'qty_remaining': 5,
            'status': 'active',
          },
          {
            'id': 'b-fefo',
            'batch_number': 'LOT-101',
            'manufacturing_date': '2026-12-01',
            'expiry_date': future1,
            'qty_remaining': 8,
            'markdown_price_paise': 3200,
            'status': 'active',
          },
        ],
      });

      expect(item.enableBatchTracking, isTrue);
      expect(item.inventoryClassification, 'company_perishable');
      expect(item.isBatchTracked, isTrue);
      expect(item.activeUnexpiredBatches.length, 2);
      expect(item.activeUnexpiredBatches.first.id, 'b-fefo');
      expect(item.activeUnexpiredBatches.first.markdownPricePaise, 3200);
      expect(item.activeUnexpiredBatches.last.id, 'b-later');
    });

    test('PosCartLine includes batch_id in PosSalePayloadBuilder only when explicit batch selected', () {
      final item = PosItem.fromJson({
        'id': 'item-milk',
        'sku': 'MLK-500',
        'name': 'Organic Milk 500ml',
        'selling_price_paise': 4000,
        'mrp_paise': 4000,
        'gst_bps': 0,
        'on_hand': 20,
        'enable_batch_tracking': true,
      });

      final fefoLine = PosCartLine(item: item, qty: 2, unitPricePaise: 4000);
      expect(fefoLine.batchChipLabel, 'FEFO Auto');
      expect(fefoLine.toSaleLinePayload().containsKey('batch_id'), isFalse);

      final pickedLine = fefoLine.copyWith(
        selectedBatchId: 'batch-uuid-1',
        selectedBatchNumber: 'LOT-101',
        selectedBatchExpiry: '15 Jan',
      );
      expect(pickedLine.batchChipLabel, 'Batch #LOT-101 · Exp 15 Jan');

      final totals = PosCalculator.compute(
        lines: [pickedLine],
        manualDiscountPaise: 0,
        couponDiscountPaise: 0,
        loyaltyDiscountPaise: 0,
        taxInclusive: true,
        roundToRupee: true,
      );
      final payload = PosSalePayloadBuilder.build(
        clientUuid: 'uuid-batch-1',
        provisionalNumber: 'OFF-1',
        rungUpAtIso: '2026-12-24T10:00:00Z',
        cashTenderPaise: 8000,
        totals: totals,
        lines: [pickedLine],
        payments: [
          {'method': 'cash', 'amount_paise': 8000}
        ],
      );
      final lineMap = (payload['lines'] as List).first as Map<String, dynamic>;
      expect(lineMap['batch_id'], 'batch-uuid-1');
    });

    test('PosApiException surfaces crisp messages for conflict.expired_batch_only & batch.recalled', () {
      const expiredErr = PosApiException(
        'Only expired stock batches remain.',
        code: 'conflict.expired_batch_only',
        statusCode: 422,
      );
      expect(expiredErr.isExpiredBatchOnly, isTrue);
      expect(expiredErr.cashierDisplayMessage, contains('Expired Batch Block'));

      const recalledErr = PosApiException(
        'Batch has been recalled.',
        code: 'batch.recalled',
        statusCode: 422,
      );
      expect(recalledErr.isBatchRecalled, isTrue);
      expect(recalledErr.cashierDisplayMessage, contains('Recalled Batch Block'));
    });

    testWidgets('PosBatchPickerDialog highlights FEFO Recommended batch and returns picked lot', (tester) async {
      final expSoon = DateTime.now().add(const Duration(days: 4)).toIso8601String().substring(0, 10);
      final expLater = DateTime.now().add(const Duration(days: 40)).toIso8601String().substring(0, 10);
      final item = PosItem.fromJson({
        'id': 'item-1',
        'sku': 'MLK-1',
        'name': 'Fresh Paneer 200g',
        'selling_price_paise': 9000,
        'mrp_paise': 9000,
        'gst_bps': 500,
        'on_hand': 10,
        'enable_batch_tracking': true,
        'batches': [
          {'id': 'b-1', 'batch_number': 'PNR-A1', 'expiry_date': expSoon, 'qty_remaining': 4, 'status': 'active'},
          {'id': 'b-2', 'batch_number': 'PNR-B2', 'expiry_date': expLater, 'qty_remaining': 6, 'status': 'active'},
        ],
      });

      PosBatchPickResult? picked;
      await tester.pumpWidget(
        MaterialApp(
          theme: PosTheme.light(),
          home: Builder(
            builder: (ctx) => Scaffold(
              body: ElevatedButton(
                onPressed: () async {
                  picked = await PosBatchPickerDialog.show(ctx, item: item);
                },
                child: const Text('Open Batch Picker'),
              ),
            ),
          ),
        ),
      );

      await tester.tap(find.text('Open Batch Picker'));
      await tester.pumpAndSettle();

      expect(find.text('FEFO Auto'), findsOneWidget);
      expect(find.text('FEFO Recommended'), findsOneWidget);
      expect(find.text('Batch #PNR-A1'), findsOneWidget);

      await tester.tap(find.byKey(const ValueKey('batch-option-b-1')));
      await tester.pumpAndSettle();

      expect(picked, isNotNull);
      expect(picked!.batch?.id, 'b-1');
      expect(picked!.batch?.batchNumber, 'PNR-A1');
    });
  });

  group('Phase 2 POS — Auto-Applied BOGO / Slab Promotions & Quote', () {
    test('validateCoupon passes lines[] and quotePosCart parses BOGO applied_promotions + free_items', () async {
      Map<String, dynamic>? capturedCouponBody;
      Map<String, dynamic>? capturedQuoteBody;

      final api = _mockApi((opts) {
        if (opts.path.endsWith('/pos/coupons/validate')) {
          capturedCouponBody = Map<String, dynamic>.from(opts.data as Map);
          return Response(
            requestOptions: opts,
            statusCode: 200,
            data: {
              'data': {
                'promotion_id': 'promo-bogo-1',
                'code': 'BOGO2',
                'kind': 'bogo',
                'description': 'Buy 1 Get 1 Free',
                'discount_paise': 5000,
                'free_items': [
                  {
                    'store_item_id': 'item-snack',
                    'name': 'Masala Chips',
                    'qty': 1,
                    'promotion_id': 'promo-bogo-1',
                    'promotion_name': 'Buy 1 Get 1 Free',
                  }
                ],
              },
            },
          );
        }
        if (opts.path.endsWith('/pos/quote')) {
          capturedQuoteBody = Map<String, dynamic>.from(opts.data as Map);
          return Response(
            requestOptions: opts,
            statusCode: 200,
            data: {
              'data': {
                'subtotal_paise': 10000,
                'manual_discount_paise': 0,
                'promo_discount_paise': 5000,
                'coupon_discount_paise': 0,
                'loyalty_discount_paise': 0,
                'total_discount_paise': 5000,
                'shipping_paise': 0,
                'taxable_paise': 4762,
                'cgst_paise': 119,
                'sgst_paise': 119,
                'igst_paise': 0,
                'cess_paise': 0,
                'round_off_paise': 0,
                'total_paise': 5000,
                'applied_promotions': [
                  {
                    'id': 'promo-bogo-1',
                    'name': 'Weekend BOGO Snacks',
                    'code': null,
                    'promo_type': 'bogo',
                    'discount_paise': 5000,
                    'auto_applied': true,
                  }
                ],
                'free_items': [
                  {
                    'store_item_id': 'item-snack',
                    'name': 'Masala Chips',
                    'qty': 1,
                    'promotion_id': 'promo-bogo-1',
                    'promotion_name': 'Weekend BOGO Snacks',
                  }
                ],
              },
            },
          );
        }
        return Response(requestOptions: opts, statusCode: 404, data: {});
      });

      final lines = [
        {'store_item_id': 'item-snack', 'qty': 2, 'unit_price_paise': 5000},
      ];
      final coupon = await api.validateCoupon(
        'store-1',
        code: 'BOGO2',
        subtotalPaise: 10000,
        lines: lines,
      );
      expect(capturedCouponBody?['lines'], isA<List>());
      expect((capturedCouponBody?['lines'] as List).length, 1);
      expect(coupon.discountPaise, 5000);
      expect(coupon.freeItems.length, 1);
      expect(coupon.freeItems.first.storeItemId, 'item-snack');

      final quote = await api.quotePosCart('store-1', lines: lines);
      expect(capturedQuoteBody?['lines'], isA<List>());
      expect(quote.promoDiscountPaise, 5000);
      expect(quote.appliedPromotions.single.name, 'Weekend BOGO Snacks');
      expect(quote.appliedPromotions.single.autoApplied, isTrue);
      expect(quote.freeItems.single.qty, 1);

      // Verify PosCalculator deducts promoDiscountPaise cleanly without leaking into manual discount_paise
      final snack = PosItem.fromJson({
        'id': 'item-snack',
        'sku': 'CHP-1',
        'name': 'Masala Chips',
        'selling_price_paise': 5000,
        'mrp_paise': 5000,
        'gst_bps': 500,
        'on_hand': 50,
      });
      final totals = PosCalculator.compute(
        lines: [PosCartLine(item: snack, qty: 2, unitPricePaise: 5000)],
        manualDiscountPaise: 0,
        promoDiscountPaise: 5000,
        couponDiscountPaise: 0,
        loyaltyDiscountPaise: 0,
        taxInclusive: true,
        roundToRupee: true,
      );
      expect(totals.promoDiscountPaise, 5000);
      expect(totals.grandTotalPaise, 5000);
      final salePayload = PosSalePayloadBuilder.build(
        clientUuid: 'u-promo',
        provisionalNumber: 'OFF-2',
        rungUpAtIso: '2026-12-24T10:00:00Z',
        cashTenderPaise: 5000,
        totals: totals,
        lines: [PosCartLine(item: snack, qty: 2, unitPricePaise: 5000)],
        payments: [
          {'method': 'cash', 'amount_paise': 5000}
        ],
      );
      expect(salePayload['discount_paise'], 0);
    });
  });

  group('Phase 2 POS — Multi-Tier Price Lists (Channel & B2B/Bulk Only)', () {
    test('fetchPriceLists parses channel/B2B price lists, auto-selects customer price_list_id & passes to payload', () async {
      final api = _mockApi((opts) {
        if (opts.path == '/price-lists') {
          return Response(
            requestOptions: opts,
            statusCode: 200,
            data: {
              'data': [
                {
                  'id': 'pl-default',
                  'name': 'Retail POS',
                  'channel': 'pos',
                  'is_default': true,
                  'is_active': true,
                  'items_count': 40,
                },
                {
                  'id': 'pl-b2b',
                  'name': 'Kirana Wholesale B2B',
                  'channel': 'b2b',
                  'is_default': false,
                  'is_active': true,
                  'items_count': 25,
                },
              ],
            },
          );
        }
        return Response(requestOptions: opts, statusCode: 404, data: {});
      });

      final lists = await api.fetchPriceLists();
      expect(lists.length, 2);
      expect(lists[1].channel, 'b2b');
      expect(lists[1].channelLabel, 'B2B / Bulk');

      final customer = PosCustomer.fromJson({
        'id': 'cust-b2b-1',
        'name': 'Sharma Kirana Traders',
        'phone_e164': '+919876543210',
        'price_list_id': 'pl-b2b',
      });
      expect(customer.priceListId, 'pl-b2b');

      final controller = PosWorkspaceController(
        api: api,
        localStore: _MemStore(),
        session: _testSession(),
        printerConfig: const PosPrinterConfig(),
        onSessionUpdated: (_) {},
        onPrinterConfigUpdated: (_) {},
      );
      await controller.loadPriceListsQuietly();
      controller.setCustomer(customer);

      expect(controller.selectedPriceListId, 'pl-b2b');
      expect(controller.selectedPriceList?.name, 'Kirana Wholesale B2B');

      final item = PosItem.fromJson({
        'id': 'item-oil',
        'sku': 'OIL-5L',
        'name': 'Groundnut Oil 5L',
        'selling_price_paise': 90000,
        'mrp_paise': 95000,
        'gst_bps': 500,
        'on_hand': 10,
      });
      final payload = PosSalePayloadBuilder.build(
        clientUuid: 'uuid-pl',
        provisionalNumber: 'OFF-3',
        rungUpAtIso: '2026-12-24T10:00:00Z',
        cashTenderPaise: 90000,
        totals: const CartTotals(
          subtotalPaise: 90000,
          manualDiscountPaise: 0,
          couponDiscountPaise: 0,
          loyaltyDiscountPaise: 0,
          taxablePaise: 85714,
          taxPaise: 4286,
          roundOffPaise: 0,
          grandTotalPaise: 90000,
        ),
        lines: [PosCartLine(item: item, qty: 1, unitPricePaise: 90000)],
        payments: [
          {'method': 'cash', 'amount_paise': 90000}
        ],
        customerId: customer.id,
        priceListId: controller.selectedPriceListId,
      );
      expect(payload['price_list_id'], 'pl-b2b');
      controller.dispose();
    });
  });

  group('Phase 2 POS — Gift Card Lookup & Partial Split Redemption', () {
    testWidgets('Checkout modal verifies gift card balance, splits remaining due & sends gift_card_code + reference', (tester) async {
      await tester.binding.setSurfaceSize(const Size(1024, 800));
      addTearDown(() => tester.binding.setSurfaceSize(null));

      final api = _mockApi((opts) {
        if (opts.path == '/gift-cards/lookup') {
          return Response(
            requestOptions: opts,
            statusCode: 200,
            data: {
              'data': {
                'valid': true,
                'card': {
                  'id': 'gc-1',
                  'code': 'SXGC-1111-2222-3333',
                  'status': 'active',
                  'balance_paise': 30000, // ₹300 balance on ₹500 bill
                  'initial_amount_paise': 50000,
                  'expires_at': '2027-06-30',
                },
              },
            },
          );
        }
        return Response(requestOptions: opts, statusCode: 404, data: {});
      });

      CheckoutResult? result;
      await tester.pumpWidget(
        MaterialApp(
          theme: PosTheme.light(),
          home: Builder(
            builder: (ctx) => Scaffold(
              body: ElevatedButton(
                onPressed: () async {
                  result = await showDialog<CheckoutResult>(
                    context: ctx,
                    builder: (_) => Dialog(
                      child: PosCheckoutModal(
                        api: api,
                        session: _testSession(),
                        totals: const CartTotals(
                          subtotalPaise: 50000,
                          manualDiscountPaise: 0,
                          couponDiscountPaise: 0,
                          loyaltyDiscountPaise: 0,
                          taxablePaise: 47619,
                          taxPaise: 2381,
                          roundOffPaise: 0,
                          grandTotalPaise: 50000, // ₹500 due
                        ),
                        customer: null,
                        isOnline: true,
                        defaultAutoPrint: false,
                        activePaymentGateways: const [],
                        tenderFlags: const PosTenderFlags(giftVoucherEnabled: true),
                      ),
                    ),
                  );
                },
                child: const Text('Open Checkout'),
              ),
            ),
          ),
        ),
      );

      await tester.tap(find.text('Open Checkout'));
      await tester.pumpAndSettle();

      // Select Gift Card method
      await tester.tap(find.text('Gift Card'));
      await tester.pumpAndSettle();

      await tester.enterText(
        find.byKey(const ValueKey('checkout-gc-code-input')),
        'SXGC-1111-2222-3333',
      );
      await tester.enterText(
        find.byKey(const ValueKey('checkout-gc-pin-input')),
        '1234',
      );
      await tester.tap(find.byKey(const ValueKey('checkout-gc-lookup-btn')));
      await tester.pumpAndSettle();

      // Verified balance + expiry displayed & Split Remaining CTA offered for ₹200 remainder
      expect(find.byKey(const ValueKey('checkout-gc-verified-card')), findsOneWidget);
      expect(find.textContaining('300'), findsWidgets);
      expect(find.textContaining('Exp 30 Jun 2027'), findsOneWidget);

      final splitBtn = find.byKey(const ValueKey('checkout-gc-split-remaining-btn'));
      await tester.ensureVisible(splitBtn);
      await tester.pumpAndSettle();
      await tester.tap(splitBtn);
      await tester.pumpAndSettle();

      // Now in split tender: row 0 = gift_voucher ₹300, row 1 = cash ₹200
      final completeBtn = find.byKey(const ValueKey('checkout-complete-btn'));
      await tester.ensureVisible(completeBtn);
      await tester.pumpAndSettle();
      await tester.tap(completeBtn);
      await tester.pumpAndSettle();

      expect(result, isNotNull);
      expect(result!.payments.length, 2);
      expect(result!.payments[0]['method'], 'gift_voucher');
      expect(result!.payments[0]['amount_paise'], 30000);
      expect(result!.payments[0]['gift_card_code'], 'SXGC-1111-2222-3333');
      expect(result!.payments[0]['reference'], 'SXGC-1111-2222-3333');
      expect(result!.payments[0]['gift_card_pin'], '1234');
      expect(result!.payments[1]['method'], 'cash');
      expect(result!.payments[1]['amount_paise'], 20000);
    });

    testWidgets('Gift Card is enabled by default unless backend sets gift_voucher_enabled=false, and blocks empty gift_card_code in single & split tender', (tester) async {
      expect(const PosTenderFlags().giftVoucherEnabled, isTrue);
      expect(PosTenderFlags.fromJson(null).giftVoucherEnabled, isTrue);
      expect(PosTenderFlags.fromJson({}).giftVoucherEnabled, isTrue);
      expect(
        PosTenderFlags.fromJson({'gift_voucher_enabled': false}).giftVoucherEnabled,
        isFalse,
      );

      await tester.binding.setSurfaceSize(const Size(1280, 900));
      addTearDown(() => tester.binding.setSurfaceSize(null));

      final api = _mockApi((opts) => Response(requestOptions: opts, statusCode: 404, data: {}));

      await tester.pumpWidget(
        MaterialApp(
          theme: PosTheme.light(),
          home: Scaffold(
            body: PosCheckoutModal(
              api: api,
              session: _testSession(),
              totals: const CartTotals(
                subtotalPaise: 25000,
                manualDiscountPaise: 0,
                couponDiscountPaise: 0,
                loyaltyDiscountPaise: 0,
                taxablePaise: 23810,
                taxPaise: 1190,
                roundOffPaise: 0,
                grandTotalPaise: 25000,
              ),
              customer: null,
              isOnline: true,
              defaultAutoPrint: false,
              activePaymentGateways: const [],
              tenderFlags: PosTenderFlags.fromJson({}), // Default enabled!
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      // Gift Card tile visible by default
      expect(find.text('Gift Card'), findsOneWidget);
      await tester.tap(find.text('Gift Card'));
      await tester.pumpAndSettle();

      // Empty code blocks submission with crisp inline validation error
      expect(find.text('Enter a gift card code to redeem a Gift Card.'), findsOneWidget);
      final completeBtnFinder = find.byKey(const ValueKey('checkout-complete-btn'));
      expect(tester.widget<ElevatedButton>(completeBtnFinder).onPressed, isNull);

      // Switch to split tender, set row 0 to GIFT CARD with empty code -> blocked!
      await tester.tap(find.byKey(const ValueKey('checkout-split-toggle')));
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const ValueKey('split-method-0')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('GIFT CARD').last);
      await tester.pumpAndSettle();

      expect(
        find.text('Enter a gift card code for the Gift Card payment row.'),
        findsOneWidget,
      );
      expect(tester.widget<ElevatedButton>(completeBtnFinder).onPressed, isNull);

      // Entering a gift card code re-enables Complete payment
      await tester.enterText(
        find.byKey(const ValueKey('split-gc-code-0')),
        'SXGC-9999-8888',
      );
      await tester.pumpAndSettle();
      expect(tester.widget<ElevatedButton>(completeBtnFinder).onPressed, isNotNull);
    });
  });
}
