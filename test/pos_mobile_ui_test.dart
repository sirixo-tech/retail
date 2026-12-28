import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:pos_app/core/models.dart';
import 'package:pos_app/core/pos_breakpoints.dart';
import 'package:pos_app/core/pos_modal.dart';
import 'package:pos_app/core/theme.dart';
import 'package:pos_app/data/local_store.dart';
import 'package:pos_app/data/pos_api_client.dart';
import 'package:pos_app/features/display/store_display_screen.dart';
import 'package:pos_app/features/pos/barcode_scanner_sheet.dart';
import 'package:pos_app/features/pos/checkout_modal.dart';
import 'package:pos_app/features/pos/pos_workspace_screen.dart';

/// Fast, deterministic in-memory [PosLocalStore] for FakeAsync widget tests.
class _InMemoryPosLocalStore extends PosLocalStore {
  final Map<String, List<PosItem>> _catalogByStore = {};
  final Map<String, List<OfflineSaleRecord>> _offlineByStore = {};
  final Map<String, List<PosHeldCart>> _heldByStore = {};
  final Map<String, String> _cursorByStore = {};
  final Map<String, Map<String, dynamic>> _draftByStore = {};
  final List<OfflinePrintJob> _printJobs = [];
  int _seq = 0;

  @override
  Future<void> init() async {}

  @override
  Future<List<PosItem>> loadCatalog(String storeId) async =>
      List<PosItem>.from(_catalogByStore[storeId] ?? const []);

  @override
  Future<void> upsertCatalog(
    String storeId,
    List<PosItem> items, {
    List<String> deletedIds = const [],
  }) async {
    final map = <String, PosItem>{
      for (final i in _catalogByStore[storeId] ?? const <PosItem>[]) i.id: i,
    };
    for (final id in deletedIds) {
      map.remove(id);
    }
    for (final i in items) {
      map[i.id] = i;
    }
    _catalogByStore[storeId] = map.values.toList();
  }

  @override
  Future<void> replaceCatalog(String storeId, List<PosItem> items) async {
    _catalogByStore[storeId] = List<PosItem>.from(items);
  }

  @override
  Future<void> decrementLocalStock(
    String storeId,
    Map<String, double> qtyByItemId,
  ) async {
    final list = _catalogByStore[storeId];
    if (list == null) return;
    _catalogByStore[storeId] = list.map((item) {
      final delta = qtyByItemId[item.id];
      if (delta == null) return item;
      return PosItem(
        id: item.id,
        sku: item.sku,
        barcode: item.barcode,
        name: item.name,
        sellingPricePaise: item.sellingPricePaise,
        mrpPaise: item.mrpPaise,
        wholesalePaise: item.wholesalePaise,
        gstBps: item.gstBps,
        onHand: (item.onHand - delta).clamp(0, double.infinity),
        trackStock: item.trackStock,
        isAvailable: item.isAvailable,
      );
    }).toList();
  }

  @override
  Future<List<OfflineSaleRecord>> listOfflineSales(String storeId) async =>
      List<OfflineSaleRecord>.from(_offlineByStore[storeId] ?? const []);

  @override
  Future<void> enqueueOfflineSale(OfflineSaleRecord record) async {
    _offlineByStore.putIfAbsent(record.storeId, () => []).add(record);
  }

  @override
  Future<void> markOfflineSaleError(
    String clientUuid,
    String status,
    String error,
  ) async {}

  @override
  Future<void> removeOfflineSale(String clientUuid) async {
    for (final list in _offlineByStore.values) {
      list.removeWhere((e) => e.clientUuid == clientUuid);
    }
  }

  @override
  Future<List<PosHeldCart>> listHeldCarts(String storeId) async =>
      List<PosHeldCart>.from(_heldByStore[storeId] ?? const []);

  @override
  Future<void> saveHeldCart(String storeId, PosHeldCart cart) async {
    final list = _heldByStore.putIfAbsent(storeId, () => []);
    list.removeWhere((h) => h.id == cart.id);
    list.add(cart);
  }

  @override
  Future<void> deleteHeldCart(String storeId, String cartId) async {
    _heldByStore[storeId]?.removeWhere((h) => h.id == cartId);
  }

  @override
  Future<String?> getSyncCursor(String storeId) async => _cursorByStore[storeId];

  @override
  Future<void> setSyncCursor(String storeId, String cursor) async {
    _cursorByStore[storeId] = cursor;
  }

  @override
  Future<void> enqueuePrintJob(OfflinePrintJob job) async {
    _printJobs.add(job);
  }

  @override
  Future<List<OfflinePrintJob>> listPendingPrintJobs({String? storeId}) async {
    if (storeId == null || storeId.isEmpty) return List.of(_printJobs);
    return _printJobs.where((j) => j.storeId == storeId).toList();
  }

  @override
  Future<void> markPrintJobDone(String id) async {
    _printJobs.removeWhere((j) => j.id == id);
  }

  @override
  Future<void> markPrintJobFailed(String id, String error) async {}

  @override
  Future<int> pendingPrintJobCount({String? storeId}) async =>
      (await listPendingPrintJobs(storeId: storeId)).length;

  @override
  Future<void> saveDraftCart(
    String storeId,
    Map<String, dynamic> draftJson,
  ) async {
    _draftByStore[storeId] = Map<String, dynamic>.from(draftJson);
  }

  @override
  Future<Map<String, dynamic>?> loadDraftCart(String storeId) async =>
      _draftByStore[storeId];

  @override
  Future<void> clearDraftCart(String storeId) async {
    _draftByStore.remove(storeId);
  }

  @override
  Future<void> clearStoreCaches(String storeId) async {
    _catalogByStore.remove(storeId);
    _heldByStore.remove(storeId);
    _draftByStore.remove(storeId);
    _cursorByStore.remove(storeId);
  }

  @override
  Future<String> allocateOfflineInvoiceNumber(
    String terminalCode, {
    DateTime? now,
  }) async {
    _seq++;
    return formatOfflineInvoiceNumber(
      terminalCode: terminalCode,
      date: now ?? DateTime.now(),
      sequence: _seq,
    );
  }
}

class _StubPosHttpAdapter implements HttpClientAdapter {
  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    final path = options.path;
    if (path.contains('/pos-bootstrap')) {
      return _json({
        'data': {
          'store': {
            'id': 'store-1',
            'name': 'FreshMart Express Koramangala',
            'code': 'FM-01',
            'location_role': 'store',
            'gst_pricing_mode': 'inclusive',
            'round_to_rupee': true,
          },
          'tenant': {
            'id': 'tenant-1',
            'name': 'FreshMart',
            'show_store_name_with_logo': true,
          },
          'user': {
            'id': 'user-1',
            'name': 'Ananya Rao',
            'email': 'ananya@freshmart.test',
            'role': 'store_manager',
            'is_owner': false,
            'permissions': [
              'pos.sell',
              'pos.shift',
              'pos.discount',
              'pos.override_price',
              'orders.view',
              'orders.manage',
              'catalog.view',
              'catalog.manage',
              'reports.view',
              'settings.hours',
              'settings.printer',
            ],
          },
          'categories': [
            {'id': 'cat-dairy', 'name': 'Dairy & Milk'},
            {'id': 'cat-bakery', 'name': 'Bakery'},
            {'id': 'cat-produce', 'name': 'Fresh Produce'},
          ],
          'brands': [
            {'id': 'br-farm', 'name': 'FarmFresh'},
          ],
          'units': [
            {'id': 'u-pcs', 'name': 'Piece', 'code': 'pcs'},
            {'id': 'u-kg', 'name': 'Kilogram', 'code': 'kg'},
          ],
          'payment_gateways': ['razorpay'],
          'tender_flags': {
            'has_dynamic_qr': true,
            'has_manual_upi': true,
            'gift_voucher_enabled': false,
          },
          'active_shift': {
            'id': 'shift-1',
            'status': 'open',
            'opened_at': '2026-12-22T09:00:00Z',
            'opened_by_name': 'Ananya Rao',
            'opening_cash_paise': 100000,
            'expected_cash_paise': 100000,
            'paid_orders_count': 0,
            'unpaid_orders_count': 0,
            'sales_total_paise': 0,
          },
          'sync_pulse': {
            'catalog_ver': 'v1',
            'stock_ver': 's1',
            'shift_ver': 'sh1',
            'settings_ver': 'set1',
            'active_orders_count': 2,
          },
        },
      });
    }

    if (path.contains('/items')) {
      return _json({
        'data': [
          {
            'id': 'item-milk',
            'sku': 'MLK-001',
            'barcode': '8901234567890',
            'name': 'FarmFresh Milk 1L',
            'category_id': 'cat-dairy',
            'category': 'Dairy & Milk',
            'brand_id': 'br-farm',
            'brand': 'FarmFresh',
            'selling_price_paise': 3000,
            'mrp_paise': 3200,
            'wholesale_paise': 2800,
            'gst_bps': 0,
            'on_hand': 24,
            'track_stock': true,
            'is_available': true,
            'is_popular': true,
          },
          {
            'id': 'item-bread',
            'sku': 'BRD-001',
            'barcode': '8909876543210',
            'name': 'Whole Wheat Bread 400g',
            'category_id': 'cat-bakery',
            'category': 'Bakery',
            'selling_price_paise': 4500,
            'mrp_paise': 4500,
            'wholesale_paise': 4000,
            'gst_bps': 0,
            'on_hand': 12,
            'track_stock': true,
            'is_available': true,
            'is_popular': false,
          },
          {
            'id': 'item-apples',
            'sku': 'APL-KG',
            'plu': '00455',
            'name': 'Organic Shimla Apples',
            'category_id': 'cat-produce',
            'category': 'Fresh Produce',
            'selling_price_paise': 18000,
            'mrp_paise': 20000,
            'wholesale_paise': 16000,
            'gst_bps': 0,
            'on_hand': 15,
            'track_stock': true,
            'is_available': true,
            'sold_by': 'weight',
          },
          {
            'id': 'item-oos',
            'sku': 'EGG-006',
            'name': 'Free Range Eggs 6pk',
            'category_id': 'cat-dairy',
            'category': 'Dairy & Milk',
            'selling_price_paise': 6000,
            'mrp_paise': 6000,
            'wholesale_paise': 5500,
            'gst_bps': 0,
            'on_hand': 0,
            'track_stock': true,
            'is_available': false,
          },
        ],
        'meta': {
          'has_more': false,
          'sync_cursor': '2026-12-22T10:00:00Z',
        },
      });
    }

    if (path.contains('/availability')) {
      return _json({'data': {'is_open': true}});
    }

    if (path.contains('/notifications')) {
      return _json({'data': []});
    }

    if (path.contains('/orders') || path.contains('/pos/unified-orders')) {
      return _json({
        'data': [
          {
            'id': 'ord-101',
            'number': 'ORD-2026-101',
            'source': 'online',
            'channel': 'online',
            'fulfillment': 'delivery',
            'status': 'placed',
            'packing_status': 'pending',
            'payment_status': 'paid',
            'payment_method': 'upi',
            'customer_name': 'Ravi Kumar',
            'customer_phone': '9876543210',
            'subtotal_paise': 45000,
            'discount_paise': 0,
            'delivery_fee_paise': 0,
            'total_paise': 45000,
            'due_paise': 0,
            'token_number': '14',
            'created_at': DateTime.now().toUtc().toIso8601String(),
            'lines': [
              {
                'id': 'ln-1',
                'name': 'FarmFresh Milk 1L',
                'qty': 2,
                'total_paise': 6000,
              },
            ],
          },
        ],
      });
    }

    return _json({'data': {}});
  }

  ResponseBody _json(Map<String, dynamic> body, {int statusCode = 200}) {
    return ResponseBody.fromString(
      jsonEncode(body),
      statusCode,
      headers: {
        Headers.contentTypeHeader: ['application/json'],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

PosSession _buildTestSession() => const PosSession(
      baseUrl: 'https://api.freshmart.test',
      token: 'test-token',
      tenantId: 'tenant-1',
      tenantName: 'FreshMart',
      storeId: 'store-1',
      storeName: 'FreshMart Express Koramangala',
      isPairedTerminal: false,
      user: PosUser(
        id: 'user-1',
        name: 'Ananya Rao',
        email: 'ananya@freshmart.test',
        role: 'store_manager',
        isOwner: false,
        permissions: [
          'pos.sell',
          'pos.shift',
          'pos.discount',
          'pos.override_price',
          'orders.view',
          'orders.manage',
          'catalog.view',
          'catalog.manage',
          'reports.view',
          'settings.hours',
          'settings.printer',
        ],
      ),
    );

void main() {
  group('F-44 & F-47 Responsive POS Mobile UI & Zero-Loss Resize Suite', () {
    late _InMemoryPosLocalStore localStore;
    late PosApiClient api;

    setUp(() {
      SharedPreferences.setMockInitialValues({});
      PosBreakpoints.cameraScannerAvailableOverride = null;
      localStore = _InMemoryPosLocalStore();
      final dio = Dio()..httpClientAdapter = _StubPosHttpAdapter();
      api = PosApiClient(
        baseUrl: 'https://api.freshmart.test',
        token: 'test-token',
        storeId: 'store-1',
        dio: dio,
      );
    });

    tearDown(() async {
      PosBreakpoints.cameraScannerAvailableOverride = null;
      api.close();
      await localStore.close();
    });

    Future<void> pumpWorkspace(
      WidgetTester tester, {
      required Size size,
      double textScale = 1.0,
    }) async {
      tester.view.physicalSize = size;
      tester.view.devicePixelRatio = 1.0;
      addTearDown(() {
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
      });

      await tester.pumpWidget(
        MaterialApp(
          theme: PosTheme.light(),
          builder: (ctx, child) => MediaQuery(
            data: MediaQuery.of(ctx).copyWith(
              textScaler: TextScaler.linear(textScale),
            ),
            child: child!,
          ),
          home: PosWorkspaceScreen(
            api: api,
            localStore: localStore,
            enableBackgroundTimers: false,
            session: _buildTestSession(),
            printerConfig: const PosPrinterConfig(soundEnabled: false),
            onSessionUpdated: (_) {},
            onPrinterConfigUpdated: (_) {},
            onToggleTheme: () {},
            onOpenWorkspaceHome: () {},
            onSignOut: () {},
            scannerCameraPreviewOverride: const ColoredBox(
              color: Colors.black87,
              child: Center(
                child: Text(
                  'Mock Camera Preview',
                  style: TextStyle(color: Colors.white),
                ),
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
    }

    testWidgets(
      '360x780 small Android phone renders PosMobileShell with zero overflows, >=48dp controls, cart flow & mobile Checkout sheet',
      (tester) async {
        PosBreakpoints.cameraScannerAvailableOverride = true;
        await pumpWorkspace(tester, size: const Size(360, 780));

        expect(find.byKey(const Key('pos-mobile-shell')), findsOneWidget);
        expect(find.byKey(const Key('pos-desktop-shell')), findsNothing);
        expect(find.byKey(const Key('mobile-camera-scan-btn')), findsOneWidget);

        // Verify camera scan button meets >= 48x48 dp touch target
        final camSize = tester.getSize(
          find.byKey(const Key('mobile-camera-scan-btn')),
        );
        expect(camSize.width, greaterThanOrEqualTo(48));
        expect(camSize.height, greaterThanOrEqualTo(48));

        // Add Milk (₹30) and Bread (₹45) -> ₹75.00
        await tester.tap(
          find.byKey(const ValueKey('mobile-product-card-item-milk')),
        );
        await tester.pumpAndSettle();
        await tester.tap(
          find.byKey(const ValueKey('mobile-product-card-item-bread')),
        );
        await tester.pumpAndSettle();

        // Sticky Bottom Cart Pill & in-card quantity badge appear cleanly
        expect(find.byKey(const Key('mobile-sticky-cart-pill')), findsOneWidget);
        expect(
          find.byKey(const ValueKey('mobile-card-qty-badge-item-milk')),
          findsOneWidget,
        );
        expect(find.text('₹75.00'), findsWidgets);

        // Open Cart tab
        await tester.tap(find.byKey(const Key('mobile-nav-cart')));
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('pos-mobile-cart-view')), findsOneWidget);

        // Verify >= 48x48 dp touch targets on cart steppers & Charge CTA
        final incFinder =
            find.byKey(const ValueKey('mobile-cart-inc-item-milk'));
        final decFinder =
            find.byKey(const ValueKey('mobile-cart-dec-item-milk'));
        final chargeFinder = find.byKey(const Key('mobile-cart-charge-btn'));
        expect(tester.getSize(incFinder).width, greaterThanOrEqualTo(48));
        expect(tester.getSize(incFinder).height, greaterThanOrEqualTo(48));
        expect(tester.getSize(decFinder).width, greaterThanOrEqualTo(48));
        expect(tester.getSize(decFinder).height, greaterThanOrEqualTo(48));
        expect(tester.getSize(chargeFinder).height, greaterThanOrEqualTo(48));

        // Increment Milk qty: 1 -> 2, total ₹75.00 -> ₹105.00
        await tester.tap(incFinder);
        await tester.pumpAndSettle();
        expect(
          find.descendant(
            of: find.byKey(const ValueKey('mobile-cart-qty-item-milk')),
            matching: find.text('2'),
          ),
          findsOneWidget,
        );
        expect(
          tester
              .widget<Text>(find.byKey(const Key('mobile-cart-grand-total')))
              .data,
          '₹105.00',
        );

        // Open Checkout modal cleanly as an adaptive mobile bottom sheet
        await tester.tap(chargeFinder);
        await tester.pumpAndSettle();
        expect(find.byType(PosCheckoutModal), findsOneWidget);
        expect(find.byType(PosModalScope), findsOneWidget);
        expect(
          find.byKey(const ValueKey('checkout-complete-btn')),
          findsOneWidget,
        );

        // Dismiss Checkout modal
        await tester.tap(find.text('Cancel'));
        await tester.pumpAndSettle();
        expect(find.byType(PosCheckoutModal), findsNothing);
      },
    );

    testWidgets(
      'Camera scan button hides gracefully when camera scanner is unavailable (Windows/Web)',
      (tester) async {
        PosBreakpoints.cameraScannerAvailableOverride = false;
        await pumpWorkspace(tester, size: const Size(360, 780));

        expect(find.byKey(const Key('pos-mobile-shell')), findsOneWidget);
        expect(find.byKey(const Key('mobile-camera-scan-btn')), findsNothing);
      },
    );

    testWidgets(
      '412x915 standard Android phone handles category switching, Orders tab & More menu cleanly',
      (tester) async {
        PosBreakpoints.cameraScannerAvailableOverride = true;
        await pumpWorkspace(tester, size: const Size(412, 915));

        expect(find.byKey(const Key('pos-mobile-shell')), findsOneWidget);
        expect(find.text('FarmFresh Milk 1L'), findsOneWidget);
        expect(find.text('Whole Wheat Bread 400g'), findsOneWidget);

        // Filter to Bakery category (scroll horizontal chip rail into view first)
        final bakeryChip = find.byKey(const ValueKey('mobile-cat-cat-bakery'));
        await tester.scrollUntilVisible(
          bakeryChip,
          120,
          scrollable: find.descendant(
            of: find.byKey(const Key('mobile-category-chips')),
            matching: find.byType(Scrollable),
          ),
        );
        await tester.ensureVisible(bakeryChip);
        await tester.pumpAndSettle();
        await tester.tap(bakeryChip);
        await tester.pumpAndSettle();
        expect(find.text('Whole Wheat Bread 400g'), findsOneWidget);
        expect(find.text('FarmFresh Milk 1L'), findsNothing);

        // Reset to All categories
        final allChip = find.byKey(const Key('mobile-cat-all'));
        await tester.scrollUntilVisible(
          allChip,
          -120,
          scrollable: find.descendant(
            of: find.byKey(const Key('mobile-category-chips')),
            matching: find.byType(Scrollable),
          ),
        );
        await tester.ensureVisible(allChip);
        await tester.pumpAndSettle();
        await tester.tap(allChip);
        await tester.pumpAndSettle();
        expect(find.text('FarmFresh Milk 1L'), findsOneWidget);

        // Switch to Orders tab
        await tester.tap(find.byKey(const Key('mobile-nav-orders')));
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('mobile-orders-tab')), findsOneWidget);
        expect(find.text('ORD-2026-101'), findsOneWidget);

        // Switch to More tab and verify operational menu items
        await tester.tap(find.byKey(const Key('mobile-nav-more')));
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('pos-mobile-more-tab')), findsOneWidget);
        expect(find.byKey(const Key('mobile-more-shift-card')), findsOneWidget);
        expect(find.text('Store Display & Fulfillment'), findsOneWidget);
        expect(find.text('Products & Catalog'), findsOneWidget);
        expect(find.text('Reports & Analytics'), findsOneWidget);
        expect(find.byKey(const Key('mobile-more-inventory')), findsNothing);

        await tester.scrollUntilVisible(
          find.byKey(const Key('mobile-more-signout')),
          240,
          scrollable: find.descendant(
            of: find.byKey(const Key('pos-mobile-more-tab')),
            matching: find.byType(Scrollable),
          ),
        );
        expect(find.byKey(const Key('mobile-more-lock')), findsOneWidget);
        expect(find.byKey(const Key('mobile-more-signout')), findsOneWidget);
      },
    );

    testWidgets(
      '768x1024 tablet & 1280x800 desktop render desktop shell cleanly with zero overflows',
      (tester) async {
        await pumpWorkspace(tester, size: const Size(768, 1024));
        expect(find.byKey(const Key('pos-desktop-shell')), findsOneWidget);
        expect(find.byKey(const Key('pos-mobile-shell')), findsNothing);

        // Resize to 1280x800 wide desktop split layout
        tester.view.physicalSize = const Size(1280, 800);
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('pos-desktop-shell')), findsOneWidget);
        expect(find.text('Current Cart'), findsOneWidget);
      },
    );

    testWidgets(
      'Live resize / rotation 360x780 -> 1280x800 -> 360x780 preserves 100% of cart lines, quantities, total & notes',
      (tester) async {
        await pumpWorkspace(tester, size: const Size(360, 780));
        expect(find.byKey(const Key('pos-mobile-shell')), findsOneWidget);

        // Add Milk x2 (₹60) + Bread x1 (₹45) = ₹105.00
        await tester.tap(
          find.byKey(const ValueKey('mobile-product-card-item-milk')),
        );
        await tester.pumpAndSettle();
        await tester.tap(
          find.byKey(const ValueKey('mobile-product-card-item-milk')),
        );
        await tester.pumpAndSettle();
        await tester.tap(
          find.byKey(const ValueKey('mobile-product-card-item-bread')),
        );
        await tester.pumpAndSettle();

        // Open Cart tab and enter an order note
        await tester.tap(find.byKey(const Key('mobile-nav-cart')));
        await tester.pumpAndSettle();
        await tester.tap(find.byKey(const Key('mobile-cart-adjustments-toggle')));
        await tester.pumpAndSettle();
        await tester.enterText(
          find.byKey(const Key('mobile-cart-order-notes')),
          'Ring bell twice',
        );
        await tester.pumpAndSettle();
        await tester.tap(find.byKey(const Key('mobile-cart-adjustments-toggle')));
        await tester.pumpAndSettle();
        expect(
          tester
              .widget<Text>(find.byKey(const Key('mobile-cart-grand-total')))
              .data,
          '₹105.00',
        );

        // Dynamically resize surface to 1280x800 (Desktop split workspace)
        tester.view.physicalSize = const Size(1280, 800);
        await tester.pumpAndSettle();

        expect(find.byKey(const Key('pos-desktop-shell')), findsOneWidget);
        expect(find.byKey(const Key('pos-mobile-shell')), findsNothing);
        expect(
          tester
              .widget<Text>(find.byKey(const Key('desktop-cart-grand-total')))
              .data,
          '₹105.00',
        );
        expect(find.text('3 items'), findsOneWidget);

        // Dynamically resize back to 360x780 (Mobile shell)
        tester.view.physicalSize = const Size(360, 780);
        await tester.pumpAndSettle();

        expect(find.byKey(const Key('pos-mobile-shell')), findsOneWidget);
        expect(find.byKey(const Key('pos-mobile-cart-view')), findsOneWidget);
        expect(
          tester
              .widget<Text>(find.byKey(const Key('mobile-cart-grand-total')))
              .data,
          '₹105.00',
        );
        expect(
          find.descendant(
            of: find.byKey(const ValueKey('mobile-cart-qty-item-milk')),
            matching: find.text('2'),
          ),
          findsOneWidget,
        );
        expect(
          find.descendant(
            of: find.byKey(const ValueKey('mobile-cart-qty-item-bread')),
            matching: find.text('1'),
          ),
          findsOneWidget,
        );

        // Verify order note also survived round-trip resize
        await tester.tap(find.byKey(const Key('mobile-cart-adjustments-toggle')));
        await tester.pumpAndSettle();
        final noteField = tester.widget<TextField>(
          find.byKey(const Key('mobile-cart-order-notes')),
        );
        expect(noteField.controller?.text, 'Ring bell twice');
      },
    );

    testWidgets(
      '1.3x textScaler accessibility test at 360x780 confirms zero overflow across Sell, Cart, Checkout, Orders & More',
      (tester) async {
        PosBreakpoints.cameraScannerAvailableOverride = true;
        await pumpWorkspace(
          tester,
          size: const Size(360, 780),
          textScale: 1.3,
        );

        expect(find.byKey(const Key('pos-mobile-shell')), findsOneWidget);

        // Add product on Sell tab
        await tester.tap(
          find.byKey(const ValueKey('mobile-product-card-item-milk')),
        );
        await tester.pumpAndSettle();

        // Cart tab + adjustments
        await tester.tap(find.byKey(const Key('mobile-nav-cart')));
        await tester.pumpAndSettle();
        await tester.tap(find.byKey(const Key('mobile-cart-adjustments-toggle')));
        await tester.pumpAndSettle();

        // Checkout bottom sheet at 1.3x scale
        await tester.tap(find.byKey(const Key('mobile-cart-charge-btn')));
        await tester.pumpAndSettle();
        expect(find.byType(PosCheckoutModal), findsOneWidget);
        await tester.tap(find.text('Cancel'));
        await tester.pumpAndSettle();

        // Orders tab at 1.3x scale
        await tester.tap(find.byKey(const Key('mobile-nav-orders')));
        await tester.pumpAndSettle();

        // More tab at 1.3x scale
        await tester.tap(find.byKey(const Key('mobile-nav-more')));
        await tester.pumpAndSettle();
      },
    );

    testWidgets(
      'Camera Barcode Scanner Sheet opens on 360x780 and adds item via manual barcode fallback',
      (tester) async {
        PosBreakpoints.cameraScannerAvailableOverride = true;
        await pumpWorkspace(tester, size: const Size(360, 780));

        await tester.tap(find.byKey(const Key('mobile-camera-scan-btn')));
        await tester.pumpAndSettle();
        expect(find.byType(PosBarcodeScannerSheet), findsOneWidget);

        // Enter Milk barcode via manual fallback
        await tester.enterText(
          find.byKey(const Key('scanner-manual-input')),
          '8901234567890',
        );
        await tester.tap(find.byKey(const Key('scanner-manual-submit-btn')));
        await tester.pumpAndSettle();

        expect(find.byKey(const Key('scanner-feedback-banner')), findsOneWidget);
        expect(find.textContaining('Added FarmFresh Milk 1L'), findsOneWidget);

        // Close scanner sheet and verify item is in cart
        await tester.tap(find.byKey(const Key('scanner-close-btn')));
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('mobile-sticky-cart-pill')), findsOneWidget);
      },
    );

    testWidgets(
      'StoreDisplayScreen renders cleanly on 360x780 with 1.3x textScaler and zero overflows',
      (tester) async {
        tester.view.physicalSize = const Size(360, 780);
        tester.view.devicePixelRatio = 1.0;
        addTearDown(() {
          tester.view.resetPhysicalSize();
          tester.view.resetDevicePixelRatio();
        });

        await tester.pumpWidget(
          MaterialApp(
            theme: PosTheme.light(),
            builder: (ctx, child) => MediaQuery(
              data: MediaQuery.of(ctx).copyWith(
                textScaler: const TextScaler.linear(1.3),
              ),
              child: child!,
            ),
            home: StoreDisplayScreen(
              api: api,
              session: _buildTestSession(),
              printerConfig: const PosPrinterConfig(soundEnabled: false),
              onBackToWorkspaces: () {},
              onToggleTheme: () {},
              autoLoad: false,
              initialOrders: [
                PosUnifiedOrder(
                  id: 'ord-1',
                  number: 'ORD-9001',
                  tokenDisplay: '14',
                  channel: 'online',
                  source: 'online',
                  fulfillment: 'delivery',
                  status: 'placed',
                  packingStatus: 'pending',
                  paymentStatus: 'paid',
                  paymentMethod: 'upi',
                  customerName: 'Kavya Nair',
                  subtotalPaise: 32500,
                  discountPaise: 0,
                  deliveryFeePaise: 0,
                  totalPaise: 32500,
                  duePaise: 0,
                  createdAt: DateTime.now().toUtc().toIso8601String(),
                  lines: const [],
                ),
              ],
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(find.text('ORD-9001'), findsOneWidget);
      },
    );
  });

  group('F-37 Barcode Lookup & Debounce Unit Tests', () {
    const milk = PosItem(
      id: 'i-milk',
      sku: 'MLK-001',
      barcode: '8901234567890',
      name: 'FarmFresh Milk 1L',
      sellingPricePaise: 3000,
      mrpPaise: 3200,
      wholesalePaise: 2800,
      gstBps: 0,
      onHand: 10,
      trackStock: true,
      isAvailable: true,
    );
    const apples = PosItem(
      id: 'i-apples',
      sku: 'APL-KG',
      plu: '00455',
      name: 'Organic Apples',
      sellingPricePaise: 18000,
      mrpPaise: 20000,
      wholesalePaise: 16000,
      gstBps: 0,
      onHand: 15,
      trackStock: true,
      isAvailable: true,
      soldBy: 'weight',
    );
    const catalog = [milk, apples];

    test(
      'resolves exact barcode, case-insensitive SKU, Kiosk QR, GS1 EAN-13 weight barcode & unknown',
      () {
        final byBarcode = PosBarcodeLookup.resolve(
          rawCode: '8901234567890',
          catalog: catalog,
        );
        expect(byBarcode.kind, PosBarcodeMatchKind.catalogItem);
        expect(byBarcode.item?.id, 'i-milk');

        final bySku = PosBarcodeLookup.resolve(
          rawCode: '  mlk-001 ',
          catalog: catalog,
        );
        expect(bySku.kind, PosBarcodeMatchKind.catalogItem);
        expect(bySku.item?.id, 'i-milk');

        final kiosk = PosBarcodeLookup.resolve(
          rawCode: 'ksk-99812',
          catalog: catalog,
        );
        expect(kiosk.kind, PosBarcodeMatchKind.kioskQr);
        expect(kiosk.normalizedCode, 'KSK-99812');

        // Prefix 20 + PLU 00455 + 00750 grams (0.750 kg) + check digit 4
        final weighed = PosBarcodeLookup.resolve(
          rawCode: '2000455007504',
          catalog: catalog,
          scaleEnabled: true,
          scalePrefix: '20,21,22',
        );
        expect(weighed.kind, PosBarcodeMatchKind.weightedEan13);
        expect(weighed.item?.id, 'i-apples');
        expect(weighed.weightKg, closeTo(0.750, 1e-6));

        final missing = PosBarcodeLookup.resolve(
          rawCode: 'UNKNOWN-999',
          catalog: catalog,
        );
        expect(missing.kind, PosBarcodeMatchKind.notFound);
        expect(missing.isFound, isFalse);
      },
    );

    test(
      'BarcodeScanDebouncer suppresses duplicates within 1.2s and allows distinct or later scans',
      () {
        var now = DateTime.utc(2026, 12, 22, 10, 0, 0);
        final debouncer = BarcodeScanDebouncer(
          window: const Duration(milliseconds: 1200),
          clock: () => now,
        );

        expect(debouncer.shouldAccept('8901234567890'), isTrue);

        // Same barcode 500ms later -> suppressed
        now = now.add(const Duration(milliseconds: 500));
        expect(debouncer.shouldAccept('8901234567890'), isFalse);

        // Same barcode at 1199ms -> still suppressed
        now = now.add(const Duration(milliseconds: 699));
        expect(debouncer.shouldAccept('8901234567890'), isFalse);

        // At 1200ms -> accepted again!
        now = now.add(const Duration(milliseconds: 1));
        expect(debouncer.shouldAccept('8901234567890'), isTrue);

        // Different barcode immediately 50ms later -> accepted immediately!
        now = now.add(const Duration(milliseconds: 50));
        expect(debouncer.shouldAccept('8909876543210'), isTrue);

        // Empty/whitespace code -> always rejected
        expect(debouncer.shouldAccept('   '), isFalse);
      },
    );
  });
}
