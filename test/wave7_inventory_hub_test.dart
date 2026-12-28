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
import 'package:pos_app/features/inventory/views/damages_returns_view.dart';
import 'package:pos_app/features/inventory/views/expiry_batches_view.dart';
import 'package:pos_app/features/inventory/views/opening_stock_view.dart';
import 'package:pos_app/features/inventory/views/purchase_orders_view.dart';
import 'package:pos_app/features/inventory/views/stock_levels_view.dart';
import 'package:pos_app/features/inventory/views/stock_movements_view.dart';
import 'package:pos_app/features/inventory/views/stock_transfers_view.dart';
import 'package:pos_app/features/inventory/views/warehouses_view.dart';
import 'package:pos_app/features/settings/account_modals.dart';
import 'package:pos_app/services/app_update_service.dart';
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
    } else if (path.contains('/purchases/grn-by-qr/') && method == 'GET') {
      body = {
        'data': {
          'purchase_order': {
            'id': 'po-1',
            'number': 'PO-2026-0041',
            'status': 'sent',
            'store_id': 'wh-1',
            'supplier_id': 'sup-1',
          },
          'lines': [
            {
              'id': 'pol-1',
              'store_item_id': 'item-1',
              'product_name': 'Fresh Full Cream Milk 1L',
              'sku': 'MILK-1L',
              'qty': 20,
              'received_qty': 0,
              'remaining_qty': 20,
              'cost_paise': 5800,
            },
          ],
        },
      };
    } else if (path.endsWith('/procurement/return-replacements') &&
        method == 'GET') {
      body = {
        'data': [
          {
            'id': 'ret-1',
            'return_number': 'RET-2026-001',
            'request_type': 'return',
            'status': 'requested',
            'item_name': 'Fresh Full Cream Milk 1L',
            'sku': 'MILK-1L',
            'supplier_name': 'Amul Dairy Distributors',
            'qty': 2,
            'total_paise': 11600,
            'debit_note_number': 'DN-2026-01',
            'reason': 'Damaged pack',
            'created_at': '2026-12-26 10:00:00',
          },
          {
            'id': 'ret-2',
            'return_number': 'REP-2026-002',
            'request_type': 'replacement',
            'status': 'requested',
            'item_name': 'Chakki Fresh Atta 5kg',
            'sku': 'ATTA-5K',
            'supplier_name': 'Amul Dairy Distributors',
            'qty': 1,
            'total_paise': 22000,
            'reason': 'Torn bag',
            'created_at': '2026-12-26 11:00:00',
          },
        ],
      };
    } else if (path.endsWith('/opening-stock/imports') && method == 'GET') {
      body = {
        'data': {
          'locations': [
            {
              'id': 'wh-1',
              'name': 'Central Warehouse',
              'code': 'WH01',
              'location_role': 'warehouse',
            },
          ],
          'batch_tracking_enabled': true,
          'imports': [
            {
              'id': 'imp-1',
              'filename': 'opening-dec.xlsx',
              'store_name': 'Central Warehouse',
              'import_type': 'single',
              'policy': 'all_or_nothing',
              'total_rows': 10,
              'imported_rows': 10,
              'failed_rows': 0,
              'total_qty': 120,
              'status': 'completed',
              'actor_name': 'Owner',
              'created_at': '2026-12-26 09:00:00',
            },
          ],
        },
      };
    } else if (path.contains('/opening-stock/imports/') &&
        path.endsWith('/reverse') &&
        method == 'POST') {
      body = {'data': {'reversed_rows': 10}};
    } else if (path.contains('/warehouse/checklists') && method == 'GET') {
      body = {'data': []};
    } else if (path.contains('/warehouse/checklists') && method == 'POST') {
      body = {'data': {'id': 'chk-1'}};
    } else if (path.contains('/warehouse/departments') && method == 'GET') {
      body = {'data': []};
    } else if (path.contains('/warehouse/routing') && method == 'GET') {
      body = {'data': []};
    } else if (path.contains('/warehouse/buckets') && method == 'GET') {
      body = {'data': []};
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

      // Live dashboard loaded Smart Reorder Suggestions from mocked API with Web-exact labels
      expect(find.text('Fresh Full Cream Milk 1L'), findsAtLeastNWidgets(1));
      expect(find.text('Create Draft PO'), findsOneWidget);
      expect(find.text('PERISHABLE (CLASS 1)'), findsOneWidget);
      expect(find.text('Locations'), findsOneWidget);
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
      // Web Console parity: VALUE column shown, Negative filter hidden when 0 negative items
      expect(find.text('VALUE'), findsOneWidget);
      expect(find.text('UNIT COST'), findsNothing);
      expect(find.text('Negative'), findsNothing);

      await tester.tap(find.byKey(const ValueKey('stock-adjust-btn-MILK-1L')));
      await tester.pumpAndSettle();

      // Web Console parity: Receive mode is completely HIDDEN without inventory.manual_receive
      expect(find.byKey(const ValueKey('adjust-mode-receive')), findsNothing);
      expect(find.byKey(const ValueKey('manual-receive-locked-notice')), findsNothing);
      expect(find.text('Receive (Locked)'), findsNothing);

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

    testWidgets('ExpiryBatchesView Write-Off posts waste/expired to /adjustments and Add Batch starts blank', (tester) async {
      tester.view.physicalSize = const Size(1280, 900);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      final adapter = _MockInventoryHttpAdapter();
      final api = _makeApi(adapter);

      await tester.pumpWidget(
        MaterialApp(
          theme: PosTheme.light(),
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

      // Desktop renders full-width FEFO DataTable
      expect(find.byType(DataTable), findsOneWidget);
      expect(find.text('FEFO RANK'), findsOneWidget);

      // Write-Off posts to /stores/st-1/adjustments with waste + expired
      final writeOffBtn = find.byKey(const ValueKey('expiry-writeoff-btn-LOT-EXP-01'));
      expect(writeOffBtn, findsOneWidget);
      await tester.ensureVisible(writeOffBtn);
      await tester.tap(writeOffBtn);
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const ValueKey('writeoff-confirm-btn')));
      await tester.pumpAndSettle();

      final adjReq = adapter.requests.firstWhere(
        (r) => r.path.endsWith('/stores/st-1/adjustments') && r.method == 'POST',
      );
      final adjBody = adjReq.data as Map;
      expect(adjBody['adjustment_type'], 'waste');
      expect(adjBody['reason_code'], 'expired');
      expect(adjBody['batch_id'], 'b-exp-1');

      // Add Batch modal leaves Product, Mfg Date, and Expiry Date blank initially
      await tester.tap(find.byKey(const ValueKey('expiry-add-batch-btn')));
      await tester.pumpAndSettle();
      final mfgField = tester.widget<TextField>(find.byKey(const ValueKey('expiry-add-mfg-input')));
      final expField = tester.widget<TextField>(find.byKey(const ValueKey('expiry-add-exp-input')));
      expect(mfgField.controller?.text ?? '', isEmpty);
      expect(expField.controller?.text ?? '', isEmpty);
    });

    testWidgets('WarehousesView daily checklist submits checked key (never done) and excludes Cycle Count Check', (tester) async {
      tester.view.physicalSize = const Size(1280, 900);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      final adapter = _MockInventoryHttpAdapter();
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

      // Warehouse card does NOT show invented Bins stat (shows Departments / Routed / Orders)
      expect(find.text('Bins'), findsNothing);
      expect(find.text('Departments'), findsAtLeastNWidgets(1));

      // Open Checklists ops tab & submit checklist
      final tab = find.byKey(const ValueKey('wh-ops-tab-checklists'));
      await tester.ensureVisible(tab);
      await tester.tap(tab);
      await tester.pumpAndSettle();

      final logBtn = find.byKey(const ValueKey('wh-log-checklist-btn'));
      await tester.ensureVisible(logBtn);
      await tester.tap(logBtn);
      await tester.pumpAndSettle();

      // Cycle Count Check is removed
      expect(find.text('Cycle Count Check'), findsNothing);

      await tester.tap(find.byKey(const ValueKey('wh-checklist-submit-btn')));
      await tester.pumpAndSettle();

      final chkReq = adapter.requests.firstWhere(
        (r) => r.path.contains('/warehouse/checklists') && r.method == 'POST',
      );
      final items = ((chkReq.data as Map)['items'] as List).cast<Map>();
      expect(items, isNotEmpty);
      for (final item in items) {
        expect(item.containsKey('checked'), isTrue);
        expect(item.containsKey('done'), isFalse);
      }
    });

    testWidgets('PurchaseOrdersView enforces Web Console parity & single-call GRN post', (tester) async {
      tester.view.physicalSize = const Size(1280, 900);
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

      // Removed non-Web controls must not render
      expect(find.text('3-Way Invoices'), findsNothing);
      expect(find.text('Mark Sent'), findsNothing);
      expect(find.text('GRN PDF'), findsNothing);
      expect(find.text('PO PDF'), findsOneWidget);
      expect(find.text('Cancel PO'), findsOneWidget);

      // Receive GRN posts ONLY /goods-receipts ONCE (never calls /grn-by-qr/.../confirm)
      await tester.tap(find.byKey(const ValueKey('po-grn-btn-PO-2026-0041')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('po-grn-submit-btn')));
      await tester.pumpAndSettle();

      final grnPosts = adapter.requests
          .where((r) => r.path.contains('/purchases/po-1/goods-receipts') && r.method == 'POST')
          .toList();
      final qrConfirmPosts = adapter.requests
          .where((r) => r.path.contains('/grn-by-qr/') && r.method == 'POST')
          .toList();
      expect(grnPosts.length, 1);
      expect(qrConfirmPosts, isEmpty);
    });

    testWidgets('DamagesReturnsView strictly gates actions by request_type and hides Unit Cost input', (tester) async {
      tester.view.physicalSize = const Size(1280, 900);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      final adapter = _MockInventoryHttpAdapter();
      final api = _makeApi(adapter);

      await tester.pumpWidget(
        MaterialApp(
          theme: PosTheme.light(),
          home: Scaffold(
            body: DamagesReturnsView(
              api: api,
              user: owner,
              storeId: 'st-1',
              storeName: 'Main Retail Store',
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      // ret-1 is type=return -> ONLY Issue Debit Note (NOT Replacement Received), displays debit_note_number
      expect(find.byKey(const ValueKey('dmg-dn-ret-1')), findsOneWidget);
      expect(find.byKey(const ValueKey('dmg-repl-ret-1')), findsNothing);
      expect(find.textContaining('DN-2026-01'), findsOneWidget);

      // ret-2 is type=replacement -> ONLY Replacement Received (NOT Issue Debit Note)
      expect(find.byKey(const ValueKey('dmg-repl-ret-2')), findsOneWidget);
      expect(find.byKey(const ValueKey('dmg-dn-ret-2')), findsNothing);

      // Create Damage modal omits Unit Cost (₹) input
      await tester.tap(find.byKey(const ValueKey('damages-create-btn')));
      await tester.pumpAndSettle();
      expect(find.textContaining('Unit Cost'), findsNothing);
    });

    testWidgets('OpeningStockView matches Web Bulk Excel Importer with blank Reverse reason >= 3 chars', (tester) async {
      tester.view.physicalSize = const Size(1280, 900);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      final adapter = _MockInventoryHttpAdapter();
      final api = _makeApi(adapter);

      await tester.pumpWidget(
        MaterialApp(
          theme: PosTheme.light(),
          home: Scaffold(
            body: OpeningStockView(
              api: api,
              user: owner,
              storeId: 'wh-1',
              storeName: 'Central Warehouse',
              locations: locations,
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      // Invented manual editor / CSV paste / Example .csv MUST be absent
      expect(find.text('Opening Stock Editor'), findsNothing);
      expect(find.text('Example .csv'), findsNothing);
      expect(find.text('Dry-Run Pasted CSV'), findsNothing);

      // Web Console Bulk Excel Importer controls MUST exist
      expect(find.text('Download example (.xlsx)'), findsOneWidget);
      expect(find.text('Expected file format'), findsOneWidget);
      expect(find.text('Preview & Validate'), findsOneWidget);
      expect(find.text('Import now'), findsOneWidget);
      expect(find.text('Reset'), findsOneWidget);

      // Reverse modal starts with blank reason and blocks submission until >= 3 chars
      final revBtn = find.byKey(const ValueKey('opening-reverse-btn-imp-1'));
      await tester.ensureVisible(revBtn);
      await tester.tap(revBtn);
      await tester.pumpAndSettle();

      final reasonField = tester.widget<TextField>(
        find.byKey(const ValueKey('opening-reverse-reason-field')),
      );
      expect(reasonField.controller?.text ?? '', isEmpty);

      final confirmBtn0 = tester.widget<ElevatedButton>(
        find.byKey(const ValueKey('opening-reverse-confirm-btn')),
      );
      expect(confirmBtn0.onPressed, isNull);

      await tester.enterText(
        find.byKey(const ValueKey('opening-reverse-reason-field')),
        'ab',
      );
      await tester.pump();
      final confirmBtn2 = tester.widget<ElevatedButton>(
        find.byKey(const ValueKey('opening-reverse-confirm-btn')),
      );
      expect(confirmBtn2.onPressed, isNull);

      await tester.enterText(
        find.byKey(const ValueKey('opening-reverse-reason-field')),
        'Wrong warehouse upload',
      );
      await tester.pump();
      final confirmBtn3 = tester.widget<ElevatedButton>(
        find.byKey(const ValueKey('opening-reverse-confirm-btn')),
      );
      expect(confirmBtn3.onPressed, isNotNull);
    });
  });

  group('Track C — OTA Relative URL Resolution & Non-Dismissible Force Update Dialog', () {
    test('resolveUpdateUrl & isAllowedUpdateUrl resolve relative server download URLs cleanly', () {
      const apiBase = 'https://pos.selfx.in/api/v1';
      final resolved = resolveUpdateUrl(
        '/api/v1/app-updates/download/rel-123',
        baseUrl: apiBase,
      );
      expect(resolved, 'https://pos.selfx.in/api/v1/app-updates/download/rel-123');
      expect(
        isAllowedUpdateUrl(
          '/api/v1/app-updates/download/rel-123',
          baseUrl: apiBase,
        ),
        isTrue,
      );
      expect(
        isAllowedUpdateUrl('http://evil.example.com/app.apk', baseUrl: apiBase),
        isFalse,
      );

      final parsed = AppUpdateCheckResult.fromApiJson(
        {
          'update_available': true,
          'force_update': true,
          'latest_version': '2.1.0',
          'download_url': '/api/v1/app-updates/download/rel-123',
        },
        appKey: 'pos_app',
        platform: 'android',
        fallbackCurrentVersion: '2.0.0',
        baseUrl: apiBase,
      );
      expect(
        parsed.downloadUrl,
        'https://pos.selfx.in/api/v1/app-updates/download/rel-123',
      );
      expect(parsed.forceUpdate, isTrue);
    });

    testWidgets('PosCheckUpdateModal hides Later button & blocks barrier dismiss when forceUpdate == true', (tester) async {
      const forcedUpdate = AppUpdateCheckResult(
        appKey: 'pos_app',
        platform: 'android',
        currentVersion: '2.0.0',
        updateAvailable: true,
        forceUpdate: true,
        latestVersion: '2.2.0',
        downloadUrl: 'https://pos.selfx.in/api/v1/app-updates/download/99',
        baseUrl: 'https://pos.selfx.in/api/v1',
      );
      const installed = InstalledAppInfo(
        appName: 'SelfX POS',
        version: '2.0.0',
        buildNumber: '1',
        packageName: 'in.selfx.pos',
      );

      await tester.pumpWidget(
        MaterialApp(
          theme: PosTheme.light(),
          home: Builder(
            builder: (ctx) => Scaffold(
              body: ElevatedButton(
                onPressed: () => PosCheckUpdateModal.show(
                  context: ctx,
                  apiBaseUrl: 'https://pos.selfx.in/api/v1',
                  update: forcedUpdate,
                  installed: installed,
                ),
                child: const Text('Open Forced Update'),
              ),
            ),
          ),
        ),
      );

      await tester.tap(find.text('Open Forced Update'));
      await tester.pumpAndSettle();

      expect(find.text('Required Update Available'), findsOneWidget);
      expect(find.byKey(const ValueKey('update-later-btn')), findsNothing);

      // Tapping outside barrier MUST NOT dismiss a forceUpdate dialog
      await tester.tapAt(const Offset(10, 10));
      await tester.pumpAndSettle();
      expect(find.text('Required Update Available'), findsOneWidget);
    });

    testWidgets('PosCheckUpdateModal shows Later button when forceUpdate == false', (tester) async {
      const optionalUpdate = AppUpdateCheckResult(
        appKey: 'pos_app',
        platform: 'android',
        currentVersion: '2.0.0',
        updateAvailable: true,
        forceUpdate: false,
        latestVersion: '2.1.0',
        downloadUrl: 'https://pos.selfx.in/api/v1/app-updates/download/50',
        baseUrl: 'https://pos.selfx.in/api/v1',
      );
      const installed = InstalledAppInfo(
        appName: 'SelfX POS',
        version: '2.0.0',
        buildNumber: '1',
        packageName: 'in.selfx.pos',
      );

      await tester.pumpWidget(
        MaterialApp(
          theme: PosTheme.light(),
          home: Builder(
            builder: (ctx) => Scaffold(
              body: ElevatedButton(
                onPressed: () => PosCheckUpdateModal.show(
                  context: ctx,
                  apiBaseUrl: 'https://pos.selfx.in/api/v1',
                  update: optionalUpdate,
                  installed: installed,
                ),
                child: const Text('Open Optional Update'),
              ),
            ),
          ),
        ),
      );

      await tester.tap(find.text('Open Optional Update'));
      await tester.pumpAndSettle();

      expect(find.text('Version 2.1.0 is available'), findsOneWidget);
      expect(find.byKey(const ValueKey('update-later-btn')), findsOneWidget);

      await tester.tap(find.byKey(const ValueKey('update-later-btn')));
      await tester.pumpAndSettle();
      expect(find.text('Version 2.1.0 is available'), findsNothing);
    });
  });
}
