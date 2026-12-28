import 'dart:convert';
import 'dart:typed_data';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pos_app/core/models.dart';
import 'package:pos_app/core/theme.dart';
import 'package:pos_app/data/pos_api_client.dart';
import 'package:pos_app/features/inventory/pos_inventory_hub_screen.dart';
import 'package:pos_app/features/inventory/pos_inventory_models.dart';
import 'package:pos_app/features/inventory/views/cycle_counts_view.dart';
import 'package:pos_app/features/inventory/views/expiry_batches_view.dart';
import 'package:pos_app/features/inventory/views/purchase_orders_view.dart';
import 'package:pos_app/features/inventory/views/stock_levels_view.dart';
import 'package:pos_app/features/inventory/views/stock_movements_view.dart';
import 'package:pos_app/features/inventory/views/stock_transfers_view.dart';
import 'package:pos_app/features/inventory/views/warehouses_view.dart';
import 'package:pos_app/widgets/pos_error_state.dart';

class _MockInventoryHttpAdapter implements HttpClientAdapter {
  final List<RequestOptions> requests = [];
  bool warehouseEntitlementBlocked = false;

  @override
  void close({bool force = false}) {}

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    requests.add(options);
    final path = options.path;
    final method = options.method.toUpperCase();

    if (warehouseEntitlementBlocked && path.endsWith('/warehouses')) {
      return ResponseBody.fromString(
        jsonEncode({
          'error': {
            'code': 'entitlement.required',
            'message': 'Upgrade your plan to unlock Warehouses.',
          },
        }),
        403,
        headers: {
          Headers.contentTypeHeader: ['application/json'],
        },
      );
    }

    Map<String, dynamic> body = {'data': {}};

    if (path.endsWith('/stores')) {
      body = {
        'data': [
          {
            'id': 'st-1',
            'name': 'Main Retail Store',
            'code': 'ST01',
            'location_role': 'store',
          },
          {
            'id': 'wh-1',
            'name': 'Central Warehouse',
            'code': 'WH01',
            'location_role': 'warehouse',
            'warehouse_type': 'warehouse',
            'departments_count': 2,
            'bins_count': 14,
          },
        ],
      };
    } else if (path.endsWith('/warehouses')) {
      body = {
        'data': [
          {
            'id': 'wh-1',
            'name': 'Central Warehouse',
            'code': 'WH01',
            'location_role': 'warehouse',
          },
        ],
      };
    } else if (path.endsWith('/items') && method == 'GET') {
      body = {
        'data': [
          {
            'id': 'item-1',
            'sku': 'MILK-1L',
            'barcode': '8901234567890',
            'name': 'Fresh Full Cream Milk 1L',
            'on_hand': 10,
            'reorder_point': 15,
            'cost_paise': 5800,
            'unit_short': 'pkt',
            'shelf_life_value': 7,
            'shelf_life_unit': 'days',
          },
          {
            'id': 'item-2',
            'sku': 'ATTA-5K',
            'barcode': '8901234567891',
            'name': 'Chakki Fresh Atta 5kg',
            'on_hand': 0,
            'reorder_point': 5,
            'cost_paise': 22000,
            'unit_short': 'bag',
          },
        ],
        'meta': {'total': 2, 'current_page': 1, 'last_page': 1, 'has_more': false},
      };
    } else if (path.endsWith('/stock/movements')) {
      body = {
        'data': [
          {
            'id': 'mov-1',
            'item_name': 'Fresh Full Cream Milk 1L',
            'sku': 'MILK-1L',
            'kind': 'Purchase receipt',
            'qty_delta': 24,
            'reason': 'GRN-00012',
            'actor_name': 'Priya Manager',
            'occurred_at': '2026-12-26 10:00:00',
          },
        ],
      };
    } else if (path.endsWith('/purchases/reorder-suggestions')) {
      body = {
        'data': {
          'count': 1,
          'suggestions': [
            {
              'store_item_id': 'item-1',
              'store_id': 'st-1',
              'sku': 'MILK-1L',
              'name': 'Fresh Full Cream Milk 1L',
              'inventory_classification': 'company_perishable',
              'shelf_life_cap_applied': true,
              'on_hand': 10,
              'reorder_point': 15,
              'suggested_qty': 20,
              'estimated_unit_cost_paise': 5800,
              'estimated_total_paise': 116000,
              'supplier_id': 'sup-1',
              'supplier_name': 'Amul Dairy Distributors',
            },
          ],
        },
      };
    } else if (path.endsWith('/suppliers')) {
      body = {
        'data': [
          {
            'id': 'sup-1',
            'name': 'Amul Dairy Distributors',
            'supplier_code': 'SUP-0001',
            'status': 'active',
            'gstin': '27AAACA1234A1Z5',
            'phone': '9876543210',
          },
        ],
      };
    } else if (path.contains('/inventory/items/') && path.endsWith('/batches')) {
      body = {
        'data': [
          {
            'id': 'batch-1',
            'batch_number': 'LOT-MILK-01',
            'expiry_date': '2026-12-30',
            'qty_remaining': 10,
            'status': 'active',
          },
        ],
      };
    } else if (path.endsWith('/adjustments') && method == 'POST') {
      body = {
        'data': {
          'store_item_id': 'item-1',
          'on_hand': '8',
          'reorder_point': '15',
        },
      };
    } else if (path.endsWith('/counts') && method == 'GET') {
      body = {
        'data': [
          {
            'id': 'cnt-1',
            'status': 'completed',
            'notes': 'Morning Dairy Count',
            'created_at': '2026-12-26 07:00:00',
            'lines': [
              {
                'item_name': 'Fresh Full Cream Milk 1L',
                'sku': 'MILK-1L',
                'expected_qty': 10,
                'counted_qty': 9,
                'variance': -1,
              },
            ],
          },
        ],
      };
    } else if (path.endsWith('/counts') && method == 'POST') {
      body = {'data': {'id': 'cnt-2', 'status': 'completed'}};
    } else if (path.endsWith('/transfers') && method == 'GET') {
      body = {
        'data': [
          {
            'id': 'trf-1',
            'transfer_number': 'TRF-2026-0009',
            'status': 'in_transit',
            'from_store_id': 'wh-1',
            'from_store_name': 'Central Warehouse',
            'to_store_id': 'st-1',
            'to_store_name': 'Main Retail Store',
            'vehicle_number': 'MH12AB1234',
            'eway_bill_no': '181000234567',
            'created_at': '2026-12-26 08:30:00',
            'lines': [
              {
                'id': 'trf-ln-1',
                'sku': 'MILK-1L',
                'item_name': 'Fresh Full Cream Milk 1L',
                'dispatched_qty': 25,
              },
            ],
          },
        ],
      };
    } else if (path.endsWith('/transfer-destinations')) {
      body = {
        'data': [
          {'id': 'st-1', 'name': 'Main Retail Store', 'location_role': 'store'},
          {'id': 'wh-1', 'name': 'Central Warehouse', 'location_role': 'warehouse'},
        ],
      };
    } else if (path.endsWith('/fleet/vehicles')) {
      body = {
        'data': [
          {'id': 'veh-1', 'registration_number': 'MH12AB1234', 'vehicle_type': 'Chilled Van'},
        ],
      };
    } else if (path.endsWith('/inventory/movements')) {
      body = {
        'data': {
          'total': 1,
          'items': [
            {
              'id': 'mov-101',
              'item_name': 'Fresh Full Cream Milk 1L',
              'sku': 'MILK-1L',
              'store_name': 'Main Retail Store',
              'kind': 'Waste / Damage',
              'type': 'waste',
              'qty_delta': -2,
              'unit_cost_paise': 5800,
              'actor_name': 'Kiran Stock',
              'reason': 'Leaking pouch',
              'occurred_at': '2026-12-26 11:15:00',
            },
          ],
        },
      };
    } else if (path.contains('/inventory/movements/mov-101')) {
      body = {
        'data': {
          'movement': {
            'id': 'mov-101',
            'kind': 'Waste / Damage',
            'qty_delta': -2,
            'balance_before': 12,
            'balance_after': 10,
            'unit_cost_paise': 5800,
            'actor_name': 'Kiran Stock',
            'notes': 'Leaking pouch in dairy chiller',
            'reference_type': 'adjustment',
            'occurred_at': '2026-12-26 11:15:00',
          },
          'item': {'name': 'Fresh Full Cream Milk 1L', 'sku': 'MILK-1L'},
          'location': {'name': 'Main Retail Store'},
          'source_document': {'type': 'Stock Adjustment', 'number': 'ADJ-2026-77'},
        },
      };
    } else if (path.contains('/reports/v2/expiry')) {
      body = {
        'data': {
          'rows': [
            {
              'id': 'b-exp-1',
              'store_item_id': 'item-1',
              'product_name': 'Fresh Full Cream Milk 1L',
              'sku': 'MILK-1L',
              'batch_number': 'LOT-EXP-01',
              'expiry_date': '2026-12-20',
              'days_to_expiry': -7,
              'qty_remaining': 4,
              'status': 'active',
            },
            {
              'id': 'b-ok-2',
              'store_item_id': 'item-2',
              'product_name': 'Chakki Fresh Atta 5kg',
              'sku': 'ATTA-5K',
              'batch_number': 'LOT-OK-02',
              'expiry_date': '2027-06-30',
              'days_to_expiry': 185,
              'qty_remaining': 20,
              'status': 'active',
            },
          ],
          'recalled_batches': [],
        },
      };
    } else if (path.endsWith('/purchases') && method == 'GET') {
      body = {
        'data': {
          'purchases': [
            {
              'id': 'po-1',
              'number': 'PO-2026-0041',
              'status': 'sent',
              'supplier_id': 'sup-1',
              'supplier_name': 'Amul Dairy Distributors',
              'store_id': 'wh-1',
              'store_name': 'Central Warehouse',
              'total_paise': 116000,
              'paid_paise': 0,
              'due_paise': 116000,
              'date': '2026-12-26',
              'lines': [
                {
                  'id': 'pol-1',
                  'store_item_id': 'item-1',
                  'sku': 'MILK-1L',
                  'item_name': 'Fresh Full Cream Milk 1L',
                  'qty': 20,
                  'received_qty': 0,
                  'cost_paise': 5800,
                },
              ],
            },
          ],
        },
      };
    } else if (path.endsWith('/procurement/delivery-locations')) {
      body = {
        'data': {
          'direct_store_purchasing': true,
          'locations': [
            {'id': 'wh-1', 'name': 'Central Warehouse', 'location_role': 'warehouse'},
            {'id': 'st-1', 'name': 'Main Retail Store', 'location_role': 'store'},
          ],
        },
      };
    } else if (path.endsWith('/goods-receipts') && method == 'POST') {
      body = {'data': {'grn_id': 'grn-99', 'status': 'fully_received'}};
    }

    return ResponseBody.fromString(
      jsonEncode(body),
      200,
      headers: {
        Headers.contentTypeHeader: ['application/json'],
      },
    );
  }
}

PosSession _makeSession({
  required PosUser user,
  bool isPairedTerminal = false,
}) =>
    PosSession(
      baseUrl: 'https://pos.selfx.test',
      token: 'test-token',
      tenantId: 'ten-1',
      tenantName: 'SelfX Retail',
      storeId: 'st-1',
      storeName: 'Main Retail Store',
      isPairedTerminal: isPairedTerminal,
      user: user,
    );

PosApiClient _makeApi(_MockInventoryHttpAdapter adapter) {
  final dio = Dio(BaseOptions(baseUrl: 'https://pos.selfx.test/api/v1'))
    ..httpClientAdapter = adapter;
  return PosApiClient(
    baseUrl: 'https://pos.selfx.test',
    token: 'test-token',
    storeId: 'st-1',
    dio: dio,
  );
}

void main() {
  group('Wave 7 — RBAC Gating across All 14 Inventory & Procurement Modules', () {
    const cashier = PosUser(
      id: 'u-cashier',
      name: 'Neha Cashier',
      email: 'neha@store.test',
      role: 'cashier',
      isOwner: false,
      permissions: ['pos.sell', 'pos.shift'],
    );

    const inventoryClerk = PosUser(
      id: 'u-clerk',
      name: 'Kiran Clerk',
      email: 'kiran@store.test',
      role: 'inventory_clerk',
      isOwner: false,
      permissions: [
        'inventory.view',
        'inventory.adjust',
        'purchases.view',
        'purchases.create_grn',
      ],
    );

    const warehouseManager = PosUser(
      id: 'u-whmgr',
      name: 'Vikram WH',
      email: 'vikram@store.test',
      role: 'warehouse_manager',
      isOwner: false,
      permissions: [
        'warehouse.manage',
        'warehouse.bins',
        'warehouse.putaway',
        'inventory.transfer',
      ],
    );

    const owner = PosUser(
      id: 'u-owner',
      name: 'Surya Owner',
      email: 'owner@store.test',
      role: 'owner',
      isOwner: true,
      permissions: ['*'],
    );

    const fullManager = PosUser(
      id: 'u-mgr',
      name: 'Priya Manager',
      email: 'priya@store.test',
      role: 'store_manager',
      isOwner: false,
      permissions: [
        'inventory.view',
        'inventory.adjust',
        'inventory.manual_receive',
        'inventory.transfer',
        'inventory.opening_stock',
        'opening_stock.import',
        'purchases.view',
        'purchases.create_grn',
        'purchases.manage',
        'warehouse.manage',
        'warehouse.bins',
        'warehouse.putaway',
        'reports.view',
      ],
    );

    test('Cashier gets 0 modules, Clerk gets core inventory + PO/GRN without warehouse/bins, WH Manager gets warehouse/bins/transfers, Owner & Manager get all 14', () {
      expect(allowedInventoryModulesFor(cashier), isEmpty);

      final clerkMods = allowedInventoryModulesFor(inventoryClerk).map((m) => m.module).toSet();
      expect(clerkMods, contains(PosInventoryModule.dashboard));
      expect(clerkMods, contains(PosInventoryModule.stockLevels));
      expect(clerkMods, contains(PosInventoryModule.stockMovements));
      expect(clerkMods, contains(PosInventoryModule.cycleCounts));
      expect(clerkMods, contains(PosInventoryModule.expiryBatches));
      expect(clerkMods, contains(PosInventoryModule.purchaseOrders));
      expect(clerkMods, isNot(contains(PosInventoryModule.warehouses)));
      expect(clerkMods, isNot(contains(PosInventoryModule.binsPutaway)));

      final whMods = allowedInventoryModulesFor(warehouseManager).map((m) => m.module).toSet();
      expect(whMods, contains(PosInventoryModule.warehouses));
      expect(whMods, contains(PosInventoryModule.binsPutaway));
      expect(whMods, contains(PosInventoryModule.stockTransfers));
      expect(whMods, contains(PosInventoryModule.damagesReturns));
      expect(whMods, isNot(contains(PosInventoryModule.purchaseOrders)));
      expect(whMods, isNot(contains(PosInventoryModule.suppliers)));
      expect(whMods, isNot(contains(PosInventoryModule.openingStock)));

      expect(allowedInventoryModulesFor(owner).length, 14);
      expect(allowedInventoryModulesFor(fullManager).length, 14);
      expect(kAllInventoryModules.length, 14);
    });

    test('Shelf-life expiry calculation computes accurate ISO expiry dates', () {
      expect(invComputeExpiryIso('2026-12-01', 10, 'days'), '2026-12-11');
      expect(invComputeExpiryIso('2026-12-01', 2, 'weeks'), '2026-12-15');
      expect(invComputeExpiryIso('2026-01-15', 6, 'months'), '2026-07-15');
      expect(invComputeExpiryIso('2026-01-15', 1, 'years'), '2027-01-15');
    });
  });

  group('Wave 7 — PosInventoryHubScreen Responsive Desktop, Mobile & Manager Elevation', () {
    const owner = PosUser(
      id: 'u-owner',
      name: 'Surya Owner',
      email: 'owner@store.test',
      role: 'owner',
      isOwner: true,
      permissions: ['*'],
    );

    const cashier = PosUser(
      id: 'u-cashier',
      name: 'Neha Cashier',
      email: 'neha@store.test',
      role: 'cashier',
      isOwner: false,
      permissions: ['pos.sell', 'pos.shift'],
    );

    testWidgets('Desktop (>= 900dp) shows all 14 modules, Paired-Terminal Elevation Banner & live Dashboard', (tester) async {
      tester.view.physicalSize = const Size(1280, 860);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      final adapter = _MockInventoryHttpAdapter();
      final api = _makeApi(adapter);
      final session = _makeSession(user: owner, isPairedTerminal: true);

      await tester.pumpWidget(
        MaterialApp(
          theme: PosTheme.light(),
          home: PosInventoryHubScreen(api: api, session: session),
        ),
      );
      await tester.pumpAndSettle();

      // Paired terminal Manager Elevation banner renders
      expect(find.byKey(const ValueKey('manager-elevation-banner')), findsOneWidget);
      expect(find.text('14 Modules Unlocked'), findsOneWidget);
      expect(find.byKey(const ValueKey('inv-nav-dashboard')), findsOneWidget);
      expect(find.byKey(const ValueKey('inv-nav-stockLevels')), findsOneWidget);

      // Scroll sidebar to bottom to confirm Setup & Analytics modules render
      final sidebarScroll = find.descendant(
        of: find.byKey(const ValueKey('inv-hub-sidebar-list')),
        matching: find.byType(Scrollable),
      );
      await tester.scrollUntilVisible(
        find.byKey(const ValueKey('inv-nav-inventoryAnalytics')),
        200,
        scrollable: sidebarScroll,
      );
      expect(find.byKey(const ValueKey('inv-nav-openingStock')), findsOneWidget);
      expect(find.byKey(const ValueKey('inv-nav-inventoryAnalytics')), findsOneWidget);

      // Live dashboard loaded Smart Reorder Suggestions from mocked API
      expect(find.text('Fresh Full Cream Milk 1L'), findsAtLeastNWidgets(1));
      expect(find.text('Create PO'), findsOneWidget);
    });

    testWidgets('Mobile (< 900dp) shows categorized hub cards and navigates into focused module view', (tester) async {
      tester.view.physicalSize = const Size(390, 844);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      final adapter = _MockInventoryHttpAdapter();
      final api = _makeApi(adapter);
      final session = _makeSession(user: owner);

      await tester.pumpWidget(
        MaterialApp(
          theme: PosTheme.dark(),
          home: PosInventoryHubScreen(api: api, session: session),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.byKey(const ValueKey('inv-card-dashboard')), findsOneWidget);
      expect(find.byKey(const ValueKey('inv-card-stockLevels')), findsOneWidget);

      await tester.tap(find.byKey(const ValueKey('inv-card-stockLevels')));
      await tester.pumpAndSettle();

      expect(find.byKey(const ValueKey('inv-stock-levels-view')), findsOneWidget);
      expect(find.byKey(const ValueKey('inv-mobile-back-to-hub-btn')), findsOneWidget);

      // Return to mobile hub cards
      await tester.tap(find.byKey(const ValueKey('inv-mobile-back-to-hub-btn')));
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('inv-card-dashboard')), findsOneWidget);
    });

    testWidgets('Cashier sees Inventory Access Restricted with Manager Unlock CTA on paired terminals', (tester) async {
      tester.view.physicalSize = const Size(1280, 860);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      final adapter = _MockInventoryHttpAdapter();
      final api = _makeApi(adapter);
      final session = _makeSession(user: cashier, isPairedTerminal: true);

      await tester.pumpWidget(
        MaterialApp(
          theme: PosTheme.light(),
          home: PosInventoryHubScreen(api: api, session: session),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('Inventory Access Restricted'), findsOneWidget);
      expect(find.text('Unlock with Manager Login'), findsOneWidget);
    });
  });

  group('Wave 7 — Stock Adjustments, Cycle Counts, Transfers, Movements, Expiry, Warehouses & POs', () {
    testWidgets('Update Stock Modal gates Manual Receive behind inventory.manual_receive and posts Idempotency-Key', (tester) async {
      tester.view.physicalSize = const Size(1200, 860);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      final adapter = _MockInventoryHttpAdapter();
      final api = _makeApi(adapter);
      const clerkNoReceive = PosUser(
        id: 'u-clerk',
        name: 'Kiran Clerk',
        email: 'kiran@store.test',
        role: 'inventory_clerk',
        isOwner: false,
        permissions: ['inventory.view', 'inventory.adjust'],
      );

      await tester.pumpWidget(
        MaterialApp(
          theme: PosTheme.light(),
          home: Scaffold(
            body: StockLevelsView(
              api: api,
              user: clerkNoReceive,
              storeId: 'st-1',
              storeName: 'Main Retail Store',
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('Fresh Full Cream Milk 1L'), findsOneWidget);
      await tester.tap(find.byKey(const ValueKey('stock-adjust-btn-MILK-1L')));
      await tester.pumpAndSettle();

      // Receive mode is locked without inventory.manual_receive
      expect(find.byKey(const ValueKey('manual-receive-locked-notice')), findsOneWidget);
      expect(find.text('Receive (Locked)'), findsOneWidget);

      await tester.tap(find.byKey(const ValueKey('adjust-mode-receive')));
      await tester.pumpAndSettle();
      expect(find.textContaining('inventory.manual_receive'), findsAtLeastNWidgets(1));

      // Waste deduction works and sends Idempotency-Key header
      await tester.tap(find.byKey(const ValueKey('adjust-mode-waste')));
      await tester.pumpAndSettle();
      await tester.enterText(find.byKey(const ValueKey('adjust-qty-input')), '2');
      await tester.enterText(find.byKey(const ValueKey('adjust-note-input')), 'Damaged carton');
      await tester.tap(find.byKey(const ValueKey('adjust-submit-btn')));
      await tester.pumpAndSettle();

      final adjReq = adapter.requests.firstWhere(
        (r) => r.path.endsWith('/stores/st-1/adjustments') && r.method == 'POST',
      );
      expect(adjReq.headers['Idempotency-Key']?.toString(), isNotEmpty);
      expect((adjReq.data as Map)['qty_delta'], -2.0);
    });

    testWidgets('CycleCountsView scans barcode, displays live expected vs counted variance, and submits', (tester) async {
      tester.view.physicalSize = const Size(1200, 860);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      final adapter = _MockInventoryHttpAdapter();
      final api = _makeApi(adapter);
      const mgr = PosUser(
        id: 'u-mgr',
        name: 'Priya',
        email: 'p@test.com',
        role: 'store_manager',
        isOwner: false,
        permissions: ['inventory.view', 'inventory.adjust', 'inventory.manual_receive'],
      );

      await tester.pumpWidget(
        MaterialApp(
          theme: PosTheme.light(),
          home: Scaffold(
            body: CycleCountsView(
              api: api,
              user: mgr,
              storeId: 'st-1',
              storeName: 'Main Retail Store',
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      // Simulate HID barcode scan
      await tester.enterText(
        find.byKey(const ValueKey('cycle-count-barcode-input')),
        '8901234567890',
      );
      await tester.testTextInput.receiveAction(TextInputAction.done);
      await tester.pumpAndSettle();

      // Expected 10, initial scanned count 1 -> variance -9
      expect(find.byKey(const ValueKey('cycle-line-MILK-1L')), findsOneWidget);
      expect(find.text('-9'), findsOneWidget);

      // Update counted qty to 8 -> variance -2
      await tester.enterText(find.byKey(const ValueKey('cycle-counted-MILK-1L')), '8');
      await tester.pumpAndSettle();
      expect(find.text('-2'), findsOneWidget);

      // Submit cycle count
      await tester.tap(find.byKey(const ValueKey('cycle-submit-btn')));
      await tester.pumpAndSettle();

      final countReq = adapter.requests.firstWhere(
        (r) => r.path.endsWith('/stores/st-1/counts') && r.method == 'POST',
      );
      expect(((countReq.data as Map)['lines'] as List).first['counted_qty'], 8.0);
    });

    const owner = PosUser(
      id: 'u-owner',
      name: 'Owner',
      email: 'o@test.com',
      role: 'owner',
      isOwner: true,
      permissions: ['*'],
    );
    const locations = [
      PosStore(id: 'st-1', name: 'Main Retail Store', code: 'ST01'),
      PosStore(id: 'wh-1', name: 'Central Warehouse', code: 'WH01', locationRole: 'warehouse'),
    ];

    testWidgets('StockTransfersView renders transfers, Receive Goods & Challan PDF cleanly', (tester) async {
      tester.view.physicalSize = const Size(1200, 860);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      final adapter = _MockInventoryHttpAdapter();
      final api = _makeApi(adapter);

      await tester.pumpWidget(
        MaterialApp(
          theme: PosTheme.light(),
          home: Scaffold(
            body: StockTransfersView(
              api: api,
              user: owner,
              storeId: 'st-1',
              storeName: 'Main Retail Store',
              locations: locations,
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('TRF-2026-0009'), findsOneWidget);
      expect(find.text('Receive Goods'), findsOneWidget);
      expect(find.text('Challan PDF'), findsOneWidget);
    });

    testWidgets('StockMovementsView omits X-Store-Id and opens Deep Movement Audit Detail', (tester) async {
      tester.view.physicalSize = const Size(1200, 860);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      final adapter = _MockInventoryHttpAdapter();
      final api = _makeApi(adapter);

      await tester.pumpWidget(
        MaterialApp(
          theme: PosTheme.light(),
          home: Scaffold(
            body: StockMovementsView(api: api, locations: locations),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('Fresh Full Cream Milk 1L'), findsOneWidget);
      final movReq = adapter.requests.firstWhere((r) => r.path.endsWith('/inventory/movements'));
      expect(movReq.headers.containsKey('X-Store-Id'), isFalse);

      await tester.tap(find.text('Fresh Full Cream Milk 1L'));
      await tester.pumpAndSettle();
      expect(find.text('STOCK MOVEMENT AUDIT DETAIL'), findsOneWidget);
      expect(find.text('ADJ-2026-77'), findsOneWidget);
      await tester.tap(find.text('Close'));
      await tester.pumpAndSettle();
    });

    testWidgets('ExpiryBatchesView renders expired and healthy FEFO lots cleanly in dark mode', (tester) async {
      tester.view.physicalSize = const Size(1200, 860);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      final adapter = _MockInventoryHttpAdapter();
      final api = _makeApi(adapter);

      await tester.pumpWidget(
        MaterialApp(
          theme: PosTheme.dark(),
          home: Scaffold(
            body: ExpiryBatchesView(
              api: api,
              user: owner,
              storeId: 'st-1',
              storeName: 'Main Retail Store',
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.textContaining('LOT-EXP-01'), findsOneWidget);
      expect(find.textContaining('LOT-OK-02'), findsOneWidget);
    });

    testWidgets('PurchaseOrdersView renders PO list, QR GRN button and posts GRN with Idempotency-Key', (tester) async {
      tester.view.physicalSize = const Size(1200, 860);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      final adapter = _MockInventoryHttpAdapter();
      final api = _makeApi(adapter);

      await tester.pumpWidget(
        MaterialApp(
          theme: PosTheme.light(),
          home: Scaffold(
            body: PurchaseOrdersView(
              api: api,
              user: owner,
              storeId: 'st-1',
              storeName: 'Main Retail Store',
              locations: locations,
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('PO-2026-0041'), findsOneWidget);
      expect(find.byKey(const ValueKey('po-qr-grn-btn')), findsOneWidget);

      await tester.runAsync(() async {
        await api.postGoodsReceipt('po-1', {
          'lines': [
            {'line_id': 'pol-1', 'store_item_id': 'item-1', 'received_qty': 20},
          ],
        });
      });
      final grnReq = adapter.requests.firstWhere(
        (r) => r.path.contains('/purchases/po-1/goods-receipts'),
      );
      expect(grnReq.headers['Idempotency-Key']?.toString(), isNotEmpty);
      expect((grnReq.data as Map)['client_uuid']?.toString(), isNotEmpty);
    });

    testWidgets('WarehousesView surfaces clean upgrade notice on 403 entitlement.required', (tester) async {
      tester.view.physicalSize = const Size(1200, 860);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      final adapter = _MockInventoryHttpAdapter()..warehouseEntitlementBlocked = true;
      final api = _makeApi(adapter);

      await tester.pumpWidget(
        MaterialApp(
          theme: PosTheme.light(),
          home: Scaffold(
            body: WarehousesView(api: api, user: owner),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byType(PosErrorState), findsOneWidget);
      expect(find.text('Warehouse Module Upgrade Required'), findsOneWidget);
    });
  });
}
