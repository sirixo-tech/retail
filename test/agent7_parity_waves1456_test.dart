import 'dart:convert';
import 'dart:typed_data';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pos_app/core/models.dart';
import 'package:pos_app/core/theme.dart';
import 'package:pos_app/data/local_store.dart';
import 'package:pos_app/data/pos_api_client.dart';
import 'package:pos_app/features/inventory/views/bins_putaway_view.dart';
import 'package:pos_app/features/inventory/views/cycle_counts_view.dart';
import 'package:pos_app/features/inventory/views/damages_returns_view.dart';
import 'package:pos_app/features/inventory/views/expiry_batches_view.dart';
import 'package:pos_app/features/inventory/views/stock_transfers_view.dart';
import 'package:pos_app/features/pos/state/pos_workspace_controller.dart';

class _RecordingAdapter implements HttpClientAdapter {
  _RecordingAdapter(this._responder);

  final ({int statusCode, Map<String, dynamic> body}) Function(
    RequestOptions options,
  ) _responder;
  final List<RequestOptions> requests = [];

  @override
  void close({bool force = false}) {}

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    requests.add(options);
    final res = _responder(options);
    return ResponseBody.fromString(
      jsonEncode(res.body),
      res.statusCode,
      headers: {
        Headers.contentTypeHeader: ['application/json'],
      },
    );
  }
}

class _InMemoryPosLocalStore implements PosLocalStore {
  List<PosItem> savedCatalog = const [];
  int replaceCatalogCalls = 0;
  String? cursor;

  @override
  Future<void> init() async {}
  @override
  Future<void> close() async {}
  @override
  Future<void> replaceCatalog(String storeId, List<PosItem> items) async {
    replaceCatalogCalls++;
    savedCatalog = List<PosItem>.from(items);
  }

  @override
  Future<void> upsertCatalog(
    String storeId,
    List<PosItem> items, {
    List<String> deletedIds = const [],
  }) async {
    final map = {for (final i in savedCatalog) i.id: i};
    for (final d in deletedIds) {
      map.remove(d);
    }
    for (final i in items) {
      map[i.id] = i;
    }
    savedCatalog = map.values.toList();
  }

  @override
  Future<List<PosItem>> loadCatalog(String storeId) async =>
      List<PosItem>.from(savedCatalog);
  @override
  Future<void> decrementLocalStock(
    String storeId,
    Map<String, double> qtyByItemId,
  ) async {}
  @override
  Future<void> saveDraftCart(
    String storeId,
    Map<String, dynamic> draft,
  ) async {}
  @override
  Future<Map<String, dynamic>?> loadDraftCart(String storeId) async => null;
  @override
  Future<void> clearDraftCart(String storeId) async {}
  @override
  Future<void> saveHeldCart(String storeId, PosHeldCart held) async {}
  @override
  Future<List<PosHeldCart>> listHeldCarts(String storeId) async => const [];
  @override
  Future<void> deleteHeldCart(String storeId, String id) async {}
  @override
  Future<void> enqueueOfflineSale(OfflineSaleRecord record) async {}
  @override
  Future<List<OfflineSaleRecord>> listOfflineSales(String storeId) async =>
      const [];
  @override
  Future<void> markOfflineSaleError(
    String clientUuid,
    String status,
    String error,
  ) async {}
  @override
  Future<void> removeOfflineSale(String clientUuid) async {}
  @override
  Future<String> allocateOfflineInvoiceNumber(
    String terminalCode, {
    DateTime? now,
  }) async =>
      'OFF-1';
  @override
  Future<void> setSyncCursor(String storeId, String iso) async {
    cursor = iso;
  }

  @override
  Future<String?> getSyncCursor(String storeId) async => cursor;
  @override
  Future<void> enqueuePrintJob(OfflinePrintJob job) async {}
  @override
  Future<List<OfflinePrintJob>> listPendingPrintJobs({String? storeId}) async =>
      const [];
  @override
  Future<int> pendingPrintJobCount({String? storeId}) async => 0;
  @override
  Future<void> markPrintJobDone(String jobId) async {}
  @override
  Future<void> markPrintJobFailed(String jobId, String error) async {}
  @override
  Future<void> clearStoreCaches(String storeId) async {}
}

class _LiveCatalogPruneApiClient extends PosApiClient {
  _LiveCatalogPruneApiClient()
      : super(baseUrl: 'http://127.0.0.1:9', token: 'tok');

  String catalogVer = '1';
  String settingsVer = '1';
  bool snacksCategoryTurnedOff = false;
  int bootstrapCalls = 0;
  final List<String?> fetchCatalogUpdatedSinceHistory = [];

  @override
  Future<Map<String, dynamic>> bootstrap(String storeId) async {
    bootstrapCalls++;
    return {
      'store': {
        'id': storeId,
        'name': 'Flagship Mart',
        'code': 'FM01',
        'location_role': 'store',
      },
      'user': {
        'id': 'u1',
        'name': 'Asha',
        'email': 'asha@retail.test',
        'role': 'owner',
        'is_owner': true,
        'permissions': ['*'],
      },
      'categories': [
        {'id': 'cat-dairy', 'name': 'Dairy', 'parent_id': null},
        if (!snacksCategoryTurnedOff)
          {'id': 'cat-snacks', 'name': 'Snacks', 'parent_id': null},
        if (!snacksCategoryTurnedOff)
          {'id': 'cat-chips', 'name': 'Chips', 'parent_id': 'cat-snacks'},
      ],
      'brands': [
        {'id': 'br-amul', 'name': 'Amul'},
        if (!snacksCategoryTurnedOff) {'id': 'br-lays', 'name': 'Lays'},
      ],
      'units': const [],
      'payment_gateways': const ['cash', 'upi'],
      'sync_pulse': {
        'catalog_ver': catalogVer,
        'stock_ver': '1',
        'shift_ver': '1',
        'settings_ver': settingsVer,
        'active_orders_count': 0,
      },
    };
  }

  @override
  Future<
      ({
        List<PosItem> items,
        bool hasMore,
        String? syncCursor,
        List<String> deletedIds,
      })> fetchCatalogPage(
    String storeId, {
    int page = 1,
    int perPage = 250,
    String? updatedSince,
  }) async {
    fetchCatalogUpdatedSinceHistory.add(updatedSince);
    final items = <PosItem>[
      PosItem.fromJson(const {
        'id': 'item-milk',
        'sku': 'MILK-1L',
        'name': 'Amul Full Cream Milk 1L',
        'price_paise': 6400,
        'on_hand': 20,
        'category_id': 'cat-dairy',
        'brand_id': 'br-amul',
      }),
      if (!snacksCategoryTurnedOff)
        PosItem.fromJson(const {
          'id': 'item-chips',
          'sku': 'LAYS-50G',
          'name': 'Lays Classic Salted 50g',
          'price_paise': 2000,
          'on_hand': 30,
          'category_id': 'cat-chips',
          'brand_id': 'br-lays',
        }),
    ];
    return (
      items: items,
      hasMore: false,
      syncCursor: '2026-12-29T10:00:00Z',
      deletedIds: const <String>[],
    );
  }

  @override
  Future<Map<String, dynamic>> syncPulse(String storeId) async => {
        'catalog_ver': catalogVer,
        'stock_ver': '1',
        'shift_ver': '1',
        'settings_ver': settingsVer,
        'active_orders_count': 0,
      };

  @override
  Future<List<PosUnifiedOrder>> fetchStoreDisplayOrders(
    String storeId, {
    bool includeOlder = false,
  }) async =>
      const [];

  @override
  Future<List<WarehouseDepartmentDto>> fetchWarehouseDepartments(
    String storeId,
  ) async =>
      const [];

  @override
  Future<List<CloudPrinterDto>> fetchPrinters(String storeId) async => const [];

  @override
  Future<List<PrintJobDto>> fetchPrintJobs(
    String storeId, {
    int limit = 25,
  }) async =>
      const [];

  @override
  Future<Map<String, dynamic>> fetchStoreAvailability(String storeId) async =>
      {'is_open': true};

  @override
  Future<Map<String, dynamic>> fetchStaffProfile() async => {
        'role': 'owner',
        'is_owner': true,
        'permissions': ['*'],
      };
}

const _ownerUser = PosUser(
  id: 'u1',
  name: 'Asha',
  email: 'asha@retail.test',
  role: 'owner',
  isOwner: true,
  permissions: ['*'],
);

PosSession _session() => const PosSession(
      baseUrl: 'http://127.0.0.1:8000',
      token: 'tok-test',
      tenantId: 't1',
      tenantName: 'SelfX Retail',
      storeId: 'st-1',
      storeName: 'Main Retail Store',
      terminalId: 'term-1',
      terminalName: 'Counter 1',
      terminalCode: 'C1',
      isPairedTerminal: false,
      user: _ownerUser,
    );

PosApiClient _makeApi(_RecordingAdapter adapter) {
  final dio = Dio(BaseOptions(baseUrl: 'https://pos.selfx.test/api/v1'))
    ..httpClientAdapter = adapter;
  return PosApiClient(
    baseUrl: 'https://pos.selfx.test',
    token: 'tok-test',
    storeId: 'st-1',
    dio: dio,
  );
}

Widget _wrapWide(Widget child) => MaterialApp(
      theme: PosTheme.light(),
      home: Scaffold(body: child),
    );

void main() {
  group('Wave 1 (TC-03.1): channel=pos & live turned-off category/brand prune', () {
    test('fetchCatalogPage and lookupBarcode send channel=pos & available_only=1', () async {
      final adapter = _RecordingAdapter((opts) {
        if (opts.path.endsWith('/pos/lookup')) {
          if (opts.queryParameters['code'] == 'MISSING-404') {
            return (statusCode: 404, body: {'error': {'message': 'Not found'}});
          }
          return (
            statusCode: 200,
            body: {
              'data': {
                'id': 'item-1',
                'sku': 'MILK-1L',
                'name': 'Fresh Milk 1L',
                'price_paise': 6400,
                'on_hand': 10,
              },
            },
          );
        }
        return (
          statusCode: 200,
          body: {
            'data': [
              {
                'id': 'item-1',
                'sku': 'MILK-1L',
                'name': 'Fresh Milk 1L',
                'price_paise': 6400,
                'on_hand': 10,
              },
            ],
            'meta': {'has_more': false, 'sync_cursor': '2026-12-29T10:00:00Z'},
          },
        );
      });

      final api = _makeApi(adapter);

      await api.fetchCatalogPage('st-1');
      final found = await api.lookupBarcode('st-1', '8901234567890');
      final missing = await api.lookupBarcode('st-1', 'MISSING-404');

      expect(found?.sku, 'MILK-1L');
      expect(missing, isNull);

      final itemsReq = adapter.requests.firstWhere((r) => r.path.endsWith('/items'));
      expect(itemsReq.queryParameters['channel'], 'pos');
      expect(itemsReq.queryParameters['available_only'], '1');

      final lookupReq = adapter.requests.firstWhere((r) => r.path.endsWith('/pos/lookup'));
      expect(lookupReq.queryParameters['code'], '8901234567890');
      expect(lookupReq.queryParameters['channel'], 'pos');
      expect(lookupReq.queryParameters['available_only'], '1');
    });

    test('pollSyncPulse live-prunes turned-off categories, subcategories, brands & products and resets active filters', () async {
      final api = _LiveCatalogPruneApiClient();
      final local = _InMemoryPosLocalStore();
      final ctrl = PosWorkspaceController(
        session: _session(),
        api: api,
        localStore: local,
        printerConfig: const PosPrinterConfig(soundEnabled: false),
        onSessionUpdated: (_) {},
        onPrinterConfigUpdated: (_) {},
      );
      addTearDown(ctrl.dispose);

      await ctrl.syncBootstrapAndCatalog(fullReload: true);
      expect(ctrl.categories.map((c) => c.id), containsAll(['cat-dairy', 'cat-snacks', 'cat-chips']));
      expect(ctrl.brands.map((b) => b.id), containsAll(['br-amul', 'br-lays']));
      expect(ctrl.catalog.map((i) => i.id), containsAll(['item-milk', 'item-chips']));

      // Cashier selects Snacks subcategory + Lays brand
      ctrl.setSelectedCategory('cat-chips');
      ctrl.setSelectedBrand('br-lays');
      expect(ctrl.selectedCategoryId, 'cat-chips');
      expect(ctrl.selectedBrandId, 'br-lays');

      // Admin turns off Snacks category + Lays brand -> catalog_ver bumps
      api.snacksCategoryTurnedOff = true;
      api.catalogVer = '2';

      await ctrl.pollSyncPulse();

      // Bootstrap re-fetched + full catalog reload (updatedSince == null) triggered!
      expect(api.bootstrapCalls, greaterThanOrEqualTo(2));
      expect(api.fetchCatalogUpdatedSinceHistory.last, isNull);
      expect(local.replaceCatalogCalls, greaterThanOrEqualTo(2));

      // Turned-off category, child subcategory, brand, and item vanished immediately!
      expect(ctrl.categories.map((c) => c.id), ['cat-dairy']);
      expect(ctrl.brands.map((b) => b.id), ['br-amul']);
      expect(ctrl.catalog.map((i) => i.id), ['item-milk']);

      // Disappeared active filters reset cleanly to null ("All")!
      expect(ctrl.selectedCategoryId, isNull);
      expect(ctrl.selectedBrandId, isNull);
    });
  });

  group('Wave 4: PO-Driven Damages in pos_app', () {
    testWidgets('Mode 1 loads delivered PO lines, auto-fills supplier, submits purchase_order_id & goods_receipt_id, and renders PO # pill', (tester) async {
      tester.view.physicalSize = const Size(1440, 960);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);

      final adapter = _RecordingAdapter((opts) {
        final path = opts.path;
        final method = opts.method.toUpperCase();
        if (path.endsWith('/procurement/return-replacements') && method == 'GET') {
          return (
            statusCode: 200,
            body: {
              'data': [
                {
                  'id': 'dmg-1',
                  'claim_number': 'DMG-2026-0008',
                  'status': 'reported',
                  'request_type': 'return',
                  'supplier_name': 'Amul Dairy Distributors',
                  'po_number': 'PO-2026-0042',
                  'item_name': 'Fresh Full Cream Milk 1L',
                  'sku': 'MILK-1L',
                  'qty': 3,
                  'total_claim_paise': 17400,
                },
              ],
            },
          );
        }
        if (path.endsWith('/procurement/return-replacements') && method == 'POST') {
          return (statusCode: 200, body: {'data': {'id': 'dmg-2'}});
        }
        if (path.endsWith('/purchases') && method == 'GET') {
          return (
            statusCode: 200,
            body: {
              'data': [
                {
                  'id': 'po-del-1',
                  'po_number': 'PO-2026-0042',
                  'status': 'received',
                  'supplier_id': 'sup-1',
                  'supplier_name': 'Amul Dairy Distributors',
                  'lines': [
                    {'store_item_id': 'item-1', 'received_qty': 12},
                  ],
                },
              ],
            },
          );
        }
        if (path.endsWith('/purchases/po-del-1/delivered-lines')) {
          return (
            statusCode: 200,
            body: {
              'data': {
                'purchase_order_id': 'po-del-1',
                'po_number': 'PO-2026-0042',
                'goods_receipt_id': 'grn-77',
                'supplier_id': 'sup-1',
                'supplier_name': 'Amul Dairy Distributors',
                'lines': [
                  {
                    'store_item_id': 'item-1',
                    'sku': 'MILK-1L',
                    'name': 'Fresh Full Cream Milk 1L',
                    'received_qty': 12,
                    'claimable_qty': 10,
                    'goods_receipt_id': 'grn-77',
                    'batch_id': 'batch-milk-1',
                    'batch_number': 'LOT-01',
                  },
                ],
              },
            },
          );
        }
        if (path.endsWith('/items') && method == 'GET') {
          return (
            statusCode: 200,
            body: {
              'data': [
                {
                  'id': 'item-1',
                  'sku': 'MILK-1L',
                  'name': 'Fresh Full Cream Milk 1L',
                  'on_hand': 12,
                  'cost_paise': 5800,
                },
              ],
            },
          );
        }
        if (path.endsWith('/suppliers')) {
          return (
            statusCode: 200,
            body: {
              'data': [
                {'id': 'sup-1', 'name': 'Amul Dairy Distributors'},
              ],
            },
          );
        }
        return (statusCode: 200, body: {'data': []});
      });

      final api = _makeApi(adapter);

      await tester.pumpWidget(
        _wrapWide(
          DamagesReturnsView(
            api: api,
            storeId: 'st-1',
            storeName: 'Main Retail Store',
            user: _ownerUser,
          ),
        ),
      );
      await tester.pumpAndSettle();

      // PO # pill rendered on existing damage row
      expect(find.byKey(const ValueKey('dmg-po-pill-dmg-1')), findsOneWidget);
      expect(find.text('PO #PO-2026-0042'), findsOneWidget);

      // Open Create Damage modal (defaults to Mode 1: From Purchase Order since delivered PO exists)
      await tester.tap(find.byKey(const ValueKey('damages-create-btn')));
      await tester.pumpAndSettle();

      expect(find.byKey(const ValueKey('damage-mode-po')), findsOneWidget);
      expect(find.byKey(const ValueKey('damage-mode-non-po')), findsOneWidget);
      expect(find.byKey(const ValueKey('damage-po-supplier-banner')), findsOneWidget);
      expect(find.textContaining('Amul Dairy Distributors'), findsWidgets);
      expect(find.textContaining('Unit Cost'), findsNothing);

      // Verify GET /purchases/po-del-1/delivered-lines was called
      expect(
        adapter.requests.any((r) => r.path.endsWith('/purchases/po-del-1/delivered-lines')),
        isTrue,
      );

      // Enter Damaged Qty = 3 inline and submit
      final qtyField = find.byKey(const ValueKey('damage-po-line-qty-item-1'));
      expect(qtyField, findsOneWidget);
      await tester.enterText(qtyField, '3');
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const ValueKey('damages-submit-claim-btn')));
      await tester.pumpAndSettle();

      final postReq = adapter.requests.lastWhere(
        (r) =>
            r.path.endsWith('/procurement/return-replacements') &&
            r.method.toUpperCase() == 'POST',
      );
      final payload = postReq.data as Map<String, dynamic>;
      expect(payload['purchase_order_id'], 'po-del-1');
      expect(payload['goods_receipt_id'], 'grn-77');
      expect(payload['supplier_id'], 'sup-1');
      expect(payload['store_item_id'], 'item-1');
      expect(payload['qty'], 3);
      expect(payload['batch_id'], 'batch-milk-1');
    });
  });

  group('Wave 5: Stock Transfers Fleet Vehicle/Driver & Live Tracking', () {
    testWidgets('Create & Dispatch dialogs expose always-visible Transport section, create_fleet_trip toggle & Fleet Trip badge', (tester) async {
      tester.view.physicalSize = const Size(1440, 960);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);

      final adapter = _RecordingAdapter((opts) {
        final path = opts.path;
        final method = opts.method.toUpperCase();
        if (path.endsWith('/transfers') && method == 'GET') {
          return (
            statusCode: 200,
            body: {
              'data': [
                {
                  'id': 'trf-fleet',
                  'transfer_number': 'TRF-2026-0100',
                  'status': 'in_transit',
                  'from_store_id': 'wh-1',
                  'from_store_name': 'Central Warehouse',
                  'to_store_id': 'st-1',
                  'to_store_name': 'Main Retail Store',
                  'fleet_trip_id': 'trip-99',
                  'fleet_trip_number': 'TRP-0099',
                  'vehicle_number': 'MH12AB1234',
                  'driver_name': 'Ramesh Driver',
                  'lines': [
                    {'sku': 'MILK-1L', 'item_name': 'Fresh Milk 1L', 'dispatched_qty': 20},
                  ],
                },
                {
                  'id': 'trf-approved',
                  'transfer_number': 'TRF-2026-0101',
                  'status': 'picking',
                  'from_store_id': 'st-1',
                  'from_store_name': 'Main Retail Store',
                  'to_store_id': 'wh-1',
                  'to_store_name': 'Central Warehouse',
                  'lines': [
                    {'sku': 'MILK-1L', 'item_name': 'Fresh Milk 1L', 'requested_qty': 10},
                  ],
                },
              ],
            },
          );
        }
        if (path.endsWith('/transfer-requests') && method == 'POST') {
          return (statusCode: 200, body: {'data': {'id': 'trf-new'}});
        }
        if (path.endsWith('/transfers/trf-approved/stage') && method == 'POST') {
          return (statusCode: 200, body: {'data': {'id': 'trf-approved', 'status': 'in_transit'}});
        }
        if (path.endsWith('/transfer-destinations')) {
          return (
            statusCode: 200,
            body: {
              'data': [
                {'id': 'st-1', 'name': 'Main Retail Store', 'location_role': 'store'},
                {'id': 'wh-1', 'name': 'Central Warehouse', 'location_role': 'warehouse'},
              ],
            },
          );
        }
        if (path.endsWith('/items') && method == 'GET') {
          return (
            statusCode: 200,
            body: {
              'data': [
                {'id': 'item-1', 'sku': 'MILK-1L', 'name': 'Fresh Milk 1L', 'on_hand': 50},
              ],
            },
          );
        }
        if (path.endsWith('/fleet/vehicles')) {
          return (
            statusCode: 200,
            body: {
              'data': [
                {'id': 'veh-1', 'registration_number': 'MH12AB1234', 'vehicle_type': 'Chilled Van'},
              ],
            },
          );
        }
        if (path.endsWith('/fleet/drivers')) {
          return (
            statusCode: 200,
            body: {
              'data': [
                {'id': 'drv-1', 'name': 'Ramesh Driver', 'phone': '+919900112233'},
              ],
            },
          );
        }
        return (statusCode: 200, body: {'data': []});
      });

      final api = _makeApi(adapter);

      await tester.pumpWidget(
        _wrapWide(
          StockTransfersView(
            api: api,
            storeId: 'st-1',
            storeName: 'Main Retail Store',
            user: _ownerUser,
            locations: const [
              PosStore(id: 'st-1', name: 'Main Retail Store', code: 'ST01'),
              PosStore(
                id: 'wh-1',
                name: 'Central Warehouse',
                code: 'WH01',
                locationRole: 'warehouse',
              ),
            ],
          ),
        ),
      );
      await tester.pumpAndSettle();

      // Fleet Trip badge rendered on transfer row with fleet_trip_id
      expect(find.byKey(const ValueKey('transfer-fleet-trip-badge-trf-fleet')), findsOneWidget);
      expect(find.textContaining('TRP-0099'), findsOneWidget);

      // Open Create Transfer dialog -> Transport section always visible
      await tester.tap(find.byKey(const ValueKey('transfer-create-btn')));
      await tester.pumpAndSettle();

      expect(find.byKey(const ValueKey('transfer-transport-section')), findsOneWidget);
      expect(find.byKey(const ValueKey('transfer-fleet-vehicle-dropdown')), findsOneWidget);
      expect(find.byKey(const ValueKey('transfer-fleet-driver-dropdown')), findsOneWidget);
      expect(find.byKey(const ValueKey('transfer-create-fleet-trip-switch')), findsOneWidget);

      // Select Vehicle + Driver + Toggle Create Tracked Fleet Trip ON
      await tester.ensureVisible(find.byKey(const ValueKey('transfer-fleet-vehicle-dropdown')));
      await tester.tap(find.byKey(const ValueKey('transfer-fleet-vehicle-dropdown')));
      await tester.pumpAndSettle();
      await tester.tap(find.textContaining('MH12AB1234').last);
      await tester.pumpAndSettle();

      await tester.ensureVisible(find.byKey(const ValueKey('transfer-fleet-driver-dropdown')));
      await tester.tap(find.byKey(const ValueKey('transfer-fleet-driver-dropdown')));
      await tester.pumpAndSettle();
      await tester.tap(find.textContaining('Ramesh Driver').last);
      await tester.pumpAndSettle();

      await tester.ensureVisible(find.byKey(const ValueKey('transfer-create-fleet-trip-switch')));
      await tester.tap(find.byKey(const ValueKey('transfer-create-fleet-trip-switch')));
      await tester.pumpAndSettle();

      // Add a transfer item line so validation passes
      await tester.ensureVisible(find.text('Add Item to Transfer'));
      await tester.tap(find.text('Add Item to Transfer'));
      await tester.pumpAndSettle();
      await tester.tap(find.textContaining('Fresh Milk 1L').last);
      await tester.pumpAndSettle();

      // Submit transfer
      await tester.tap(find.byKey(const ValueKey('transfer-create-submit-btn')));
      await tester.pumpAndSettle();

      final createReq = adapter.requests.lastWhere(
        (r) =>
            r.path.endsWith('/transfer-requests') &&
            r.method.toUpperCase() == 'POST',
      );
      final createBody = createReq.data as Map<String, dynamic>;
      expect(createBody['fleet_vehicle_id'], 'veh-1');
      expect(createBody['driver_id'], 'drv-1');
      expect(createBody['create_fleet_trip'], isTrue);

      // Dispatch modal on approved transfer -> switch to Manual / External Carrier & dispatch
      await tester.ensureVisible(find.byKey(const ValueKey('transfer-dispatch-btn-trf-approved')));
      await tester.tap(find.byKey(const ValueKey('transfer-dispatch-btn-trf-approved')));
      await tester.pumpAndSettle();

      expect(find.byKey(const ValueKey('transfer-transport-section')), findsOneWidget);
      await tester.tap(find.byKey(const ValueKey('transfer-transport-manual')));
      await tester.pumpAndSettle();

      await tester.enterText(find.byKey(const ValueKey('transfer-vehicle-number-input')), 'KA01ZZ9999');
      await tester.enterText(find.byKey(const ValueKey('transfer-carrier-name-input')), 'BlueDart Cold');
      await tester.enterText(find.byKey(const ValueKey('transfer-driver-name-input')), 'Suresh');
      await tester.enterText(find.byKey(const ValueKey('transfer-driver-phone-input')), '9876543210');
      await tester.enterText(find.byKey(const ValueKey('transfer-route-name-input')), 'North Corridor');
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const ValueKey('transfer-dispatch-confirm-btn')));
      await tester.pumpAndSettle();

      final stageReq = adapter.requests.lastWhere(
        (r) => r.path.endsWith('/transfers/trf-approved/stage'),
      );
      final stageBody = stageReq.data as Map<String, dynamic>;
      expect(stageBody['stage'], 'in_transit');
      expect(stageBody['vehicle_number'], 'KA01ZZ9999');
      expect(stageBody['carrier_name'], 'BlueDart Cold');
      expect(stageBody['driver_name'], 'Suresh');
      expect(stageBody['driver_phone'], '9876543210');
      expect(stageBody['route_name'], 'North Corridor');
    });
  });

  group('Wave 6A: Cycle Counts History Fix, Blind Count & Financial Variance ₹', () {
    testWidgets('Posted history reads on_hand_qty & delta_qty, live Financial Variance ₹ chip computes, and Blind Count hides expected/variance', (tester) async {
      tester.view.physicalSize = const Size(1440, 960);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);

      final adapter = _RecordingAdapter((opts) {
        final path = opts.path;
        if (path.endsWith('/items')) {
          return (
            statusCode: 200,
            body: {
              'data': [
                {
                  'id': 'item-1',
                  'sku': 'MILK-1L',
                  'barcode': '8901234567890',
                  'name': 'Fresh Full Cream Milk 1L',
                  'on_hand': 10,
                  'cost_paise': 5800,
                },
              ],
            },
          );
        }
        if (path.endsWith('/counts')) {
          return (
            statusCode: 200,
            body: {
              'data': [
                {
                  'id': 'cnt-101',
                  'status': 'completed',
                  'notes': 'Evening Dairy Audit',
                  'created_at': '2026-12-28 19:00:00',
                  'lines': [
                    {
                      'item_name': 'Fresh Full Cream Milk 1L',
                      'sku': 'MILK-1L',
                      // Backend schema columns (no expected_qty / variance_qty!)
                      'on_hand_qty': 10,
                      'counted_qty': 8,
                      'delta_qty': -2,
                    },
                  ],
                },
              ],
            },
          );
        }
        return (statusCode: 200, body: {'data': []});
      });

      final api = _makeApi(adapter);

      await tester.pumpWidget(
        _wrapWide(
          CycleCountsView(
            api: api,
            storeId: 'st-1',
            storeName: 'Main Retail Store',
            user: _ownerUser,
          ),
        ),
      );
      await tester.pumpAndSettle();

      // Load catalog -> enter counted = 8 (expected 10, delta -2 @ ₹58 = -₹116.00)
      await tester.tap(find.byKey(const ValueKey('cycle-load-catalog-btn')));
      await tester.pumpAndSettle();

      await tester.enterText(find.byKey(const ValueKey('cycle-counted-MILK-1L')), '8');
      await tester.pumpAndSettle();

      expect(find.byKey(const ValueKey('cycle-financial-variance-chip')), findsOneWidget);
      expect(find.textContaining('₹116.00'), findsWidgets);

      // Toggle Blind Count ON -> expected & financial variance chip hidden!
      await tester.tap(find.byKey(const ValueKey('cycle-blind-mode-toggle')));
      await tester.pumpAndSettle();

      expect(find.byKey(const ValueKey('cycle-blind-active-pill')), findsOneWidget);
      expect(find.byKey(const ValueKey('cycle-financial-variance-chip')), findsNothing);

      // Switch to Posted History tab -> verify on_hand_qty (10) & delta_qty (-2) rendered!
      await tester.tap(find.byKey(const ValueKey('cycle-tab-history')));
      await tester.pumpAndSettle();

      expect(find.text('Evening Dairy Audit'), findsOneWidget);
      expect(find.text('Exp 10 → Cnt 8 (-2)'), findsOneWidget);
    });
  });

  group('Wave 6B: Racks & Storage Bins CRUD, Capacity Bar, Unbinned Stock & Re-Slot', () {
    testWidgets('Renders Racks & Storage Bins, capacity bar, Unbinned Stock + Putaway, Edit Bin, Move/Re-Slot & Delete Bin', (tester) async {
      tester.view.physicalSize = const Size(1440, 960);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);

      final adapter = _RecordingAdapter((opts) {
        final path = opts.path;
        final method = opts.method.toUpperCase();
        if (path.endsWith('/bins') && method == 'GET') {
          return (
            statusCode: 200,
            body: {
              'data': {
                'bins': [
                  {
                    'id': 'bin-1',
                    'bin_code': 'A-01-01',
                    'zone': 'Chilled',
                    'aisle': '01',
                    'rack': 'R1',
                    'shelf': 'S1',
                    'max_capacity_units': 100,
                    'total_qty': 40,
                    'status': 'active',
                    'items': [
                      {
                        'store_item_id': 'item-1',
                        'sku': 'MILK-1L',
                        'item_name': 'Fresh Milk 1L',
                        'qty': 40,
                      },
                    ],
                  },
                  {
                    'id': 'bin-2',
                    'bin_code': 'B-02-01',
                    'zone': 'Dry',
                    'max_capacity_units': 50,
                    'total_qty': 0,
                    'status': 'active',
                    'items': [],
                  },
                ],
                'unbinned_items': [
                  {
                    'store_item_id': 'item-2',
                    'sku': 'ATTA-5K',
                    'item_name': 'Chakki Fresh Atta 5kg',
                    'on_hand': 18,
                    'binned_qty': 0,
                    'unbinned_qty': 18,
                  },
                ],
              },
            },
          );
        }
        if (path.endsWith('/bins/bin-1') && method == 'PUT') {
          return (statusCode: 200, body: {'data': {'id': 'bin-1'}});
        }
        if (path.endsWith('/bins/bin-2') && method == 'DELETE') {
          return (statusCode: 200, body: {'data': {'deleted': true}});
        }
        if (path.endsWith('/bins/transfer') && method == 'POST') {
          return (statusCode: 200, body: {'data': {'ok': true}});
        }
        if (path.endsWith('/putaways')) {
          return (statusCode: 200, body: {'data': []});
        }
        if (path.endsWith('/items')) {
          return (
            statusCode: 200,
            body: {
              'data': [
                {'id': 'item-1', 'sku': 'MILK-1L', 'name': 'Fresh Milk 1L', 'on_hand': 40},
                {'id': 'item-2', 'sku': 'ATTA-5K', 'name': 'Chakki Fresh Atta 5kg', 'on_hand': 18},
              ],
            },
          );
        }
        return (statusCode: 200, body: {'data': []});
      });

      final api = _makeApi(adapter);

      await tester.pumpWidget(
        _wrapWide(
          BinsPutawayView(
            api: api,
            storeId: 'st-1',
            storeName: 'Main Retail Store',
            user: _ownerUser,
          ),
        ),
      );
      await tester.pumpAndSettle();

      // Title, Capacity bar & Unbinned Stock section
      expect(find.text('Racks & Storage Bins'), findsOneWidget);
      expect(find.byKey(const ValueKey('bin-capacity-bar-bin-1')), findsOneWidget);
      expect(find.byKey(const ValueKey('unbinned-stock-section')), findsOneWidget);
      expect(find.byKey(const ValueKey('unbinned-putaway-btn-item-2')), findsOneWidget);

      // 1-click + Putaway on unbinned stock opens Putaway modal pre-filled
      await tester.tap(find.byKey(const ValueKey('unbinned-putaway-btn-item-2')));
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('putaway-submit-btn')), findsOneWidget);
      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();

      // Edit Bin -> PUT /stores/st-1/bins/bin-1
      await tester.ensureVisible(find.byKey(const ValueKey('bin-edit-btn-bin-1')));
      await tester.tap(find.byKey(const ValueKey('bin-edit-btn-bin-1')));
      await tester.pumpAndSettle();
      await tester.enterText(find.byKey(const ValueKey('edit-bin-capacity-input')), '150');
      await tester.tap(find.byKey(const ValueKey('edit-bin-save-btn')));
      await tester.pumpAndSettle();

      final putReq = adapter.requests.lastWhere(
        (r) => r.path.endsWith('/bins/bin-1') && r.method.toUpperCase() == 'PUT',
      );
      expect((putReq.data as Map)['max_capacity_units'], 150);

      // Move / Re-Slot -> POST /stores/st-1/bins/transfer
      await tester.ensureVisible(find.byKey(const ValueKey('bin-transfer-btn-bin-1')));
      await tester.tap(find.byKey(const ValueKey('bin-transfer-btn-bin-1')));
      await tester.pumpAndSettle();
      await tester.enterText(find.byKey(const ValueKey('reslot-qty-input')), '15');
      await tester.tap(find.byKey(const ValueKey('reslot-submit-btn')));
      await tester.pumpAndSettle();

      final transferReq = adapter.requests.lastWhere(
        (r) => r.path.endsWith('/bins/transfer') && r.method.toUpperCase() == 'POST',
      );
      final tBody = transferReq.data as Map<String, dynamic>;
      expect(tBody['from_bin_id'], 'bin-1');
      expect(tBody['to_bin_id'], 'bin-2');
      expect(tBody['store_item_id'], 'item-1');
      expect(tBody['qty'], 15);

      // Delete empty bin -> DELETE /stores/st-1/bins/bin-2
      await tester.ensureVisible(find.byKey(const ValueKey('bin-delete-btn-bin-2')));
      await tester.tap(find.byKey(const ValueKey('bin-delete-btn-bin-2')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('delete-bin-confirm-btn')));
      await tester.pumpAndSettle();

      expect(
        adapter.requests.any(
          (r) => r.path.endsWith('/bins/bin-2') && r.method.toUpperCase() == 'DELETE',
        ),
        isTrue,
      );
    });
  });

  group('Wave 6C: Expiry Batches Mark Expired, Edit Batch & Release Quarantine', () {
    testWidgets('Supports Mark Expired, Edit Batch (PATCH) and Release Quarantine (POST unrecall)', (tester) async {
      tester.view.physicalSize = const Size(1800, 960);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);

      final adapter = _RecordingAdapter((opts) {
        final path = opts.path;
        final method = opts.method.toUpperCase();
        if (path.endsWith('/reports/v2/expiry')) {
          return (
            statusCode: 200,
            body: {
              'data': {
                'summary': {
                  'expired': 1,
                  'expiring_7d': 0,
                  'expiring_30d': 0,
                  'recalled': 1,
                },
                'batches': [
                  {
                    'id': 'b-exp',
                    'store_item_id': 'item-1',
                    'batch_number': 'LOT-EXP-01',
                    'item_name': 'Fresh Milk 1L',
                    'sku': 'MILK-1L',
                    'expiry_date': '2026-12-20',
                    'days_to_expiry': -9,
                    'qty_remaining': 6,
                    'unit_cost_paise': 5800,
                    'status': 'active',
                  },
                ],
                'recalled_batches': [
                  {
                    'id': 'b-q',
                    'store_item_id': 'item-2',
                    'batch_number': 'LOT-Q-01',
                    'item_name': 'Greek Yogurt 400g',
                    'sku': 'YOG-400',
                    'expiry_date': '2027-01-15',
                    'days_to_expiry': 17,
                    'qty_remaining': 12,
                    'status': 'quarantined',
                  },
                ],
              },
            },
          );
        }
        if (path.endsWith('/inventory/batches/b-exp/mark-expired') && method == 'POST') {
          return (statusCode: 200, body: {'data': {'status': 'expired'}});
        }
        if (path.endsWith('/inventory/batches/b-exp') && method == 'PATCH') {
          return (statusCode: 200, body: {'data': {'id': 'b-exp'}});
        }
        if (path.endsWith('/inventory/batches/b-q/unrecall') && method == 'POST') {
          return (statusCode: 200, body: {'data': {'status': 'active'}});
        }
        if (path.endsWith('/items')) {
          return (statusCode: 200, body: {'data': []});
        }
        return (statusCode: 200, body: {'data': []});
      });

      final api = _makeApi(adapter);

      await tester.pumpWidget(
        _wrapWide(
          ExpiryBatchesView(
            api: api,
            storeId: 'st-1',
            storeName: 'Main Retail Store',
            user: _ownerUser,
          ),
        ),
      );
      await tester.pumpAndSettle();

      // 1) Mark Expired on LOT-EXP-01
      await tester.tap(find.byKey(const ValueKey('expiry-mark-expired-btn-LOT-EXP-01')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('mark-expired-confirm-btn')));
      await tester.pumpAndSettle();

      expect(
        adapter.requests.any(
          (r) =>
              r.path.endsWith('/inventory/batches/b-exp/mark-expired') &&
              r.method.toUpperCase() == 'POST',
        ),
        isTrue,
      );

      // 2) Edit Batch on LOT-EXP-01 -> PATCH /inventory/batches/b-exp
      await tester.tap(find.byKey(const ValueKey('expiry-edit-btn-LOT-EXP-01')));
      await tester.pumpAndSettle();
      await tester.enterText(find.byKey(const ValueKey('edit-batch-notes-input')), 'QA verified');
      await tester.tap(find.byKey(const ValueKey('edit-batch-save-btn')));
      await tester.pumpAndSettle();

      final patchReq = adapter.requests.lastWhere(
        (r) => r.path.endsWith('/inventory/batches/b-exp') && r.method.toUpperCase() == 'PATCH',
      );
      expect((patchReq.data as Map)['notes'], 'QA verified');

      // 3) Switch to Quarantined tab -> Release Quarantine (POST unrecall)
      await tester.tap(find.byKey(const ValueKey('expiry-bucket-recalled')));
      await tester.pumpAndSettle();

      expect(find.byKey(const ValueKey('expiry-unrecall-btn-LOT-Q-01')), findsOneWidget);
      await tester.tap(find.byKey(const ValueKey('expiry-unrecall-btn-LOT-Q-01')));
      await tester.pumpAndSettle();

      await tester.enterText(
        find.byKey(const ValueKey('unrecall-reason-input')),
        'Lab test passed',
      );
      await tester.tap(find.byKey(const ValueKey('unrecall-confirm-btn')));
      await tester.pumpAndSettle();

      final unrecallReq = adapter.requests.lastWhere(
        (r) => r.path.endsWith('/inventory/batches/b-q/unrecall') && r.method.toUpperCase() == 'POST',
      );
      expect((unrecallReq.data as Map)['reason'], 'Lab test passed');
    });
  });
}
