import 'dart:convert';
import 'dart:typed_data';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pos_app/core/formatters.dart';
import 'package:pos_app/core/models.dart';
import 'package:pos_app/core/theme.dart';
import 'package:pos_app/data/pos_api_client.dart';
import 'package:pos_app/features/display/store_display_screen.dart';
import 'package:pos_app/features/reports/pos_reports_hub_screen.dart';
import 'package:pos_app/features/reports/pos_reports_models.dart';
import 'package:pos_app/features/reports/widgets/pos_report_charts.dart';
import 'package:pos_app/features/reports/widgets/pos_report_shell.dart';
import 'package:pos_app/services/report_export_service.dart';
import 'package:pos_app/widgets/pos_error_state.dart';

class _MockReportHttpAdapter implements HttpClientAdapter {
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
    final path = options.path;

    Map<String, dynamic> body = {'data': {}};
    if (path.endsWith('/stores')) {
      body = {
        'data': [
          {'id': 'st-1', 'name': 'Main Retail Store', 'code': 'ST01', 'location_role': 'store'},
          {'id': 'st-2', 'name': 'City Branch', 'code': 'ST02', 'location_role': 'store'},
        ],
      };
    } else if (path.endsWith('/warehouses')) {
      body = {
        'data': [
          {'id': 'wh-1', 'name': 'Central Warehouse', 'code': 'WH01', 'location_role': 'warehouse'},
        ],
      };
    } else if (path.contains('/reports/v2/sales')) {
      body = {
        'data': {
          'kpis': {
            'total_billed_paise': 1540000,
            'net_taxable_paise': 1420000,
            'bills': 42,
            'avg_basket_paise': 36667,
            'total_tax_paise': 71000,
            'total_discount_paise': 49000,
          },
          'daily_trend': [
            {'date': '2026-12-20', 'total_paise': 620000, 'bills': 18},
            {'date': '2026-12-21', 'total_paise': 920000, 'bills': 24},
          ],
          'by_channel': [
            {'channel': 'pos', 'total_paise': 1140000, 'bills': 30},
            {'channel': 'online', 'total_paise': 400000, 'bills': 12},
          ],
          'breakdown': [
            {
              'group': '2026-12-21',
              'bills': 24,
              'discount_paise': 40000,
              'tax_paise': 40000,
              'total_paise': 920000,
            },
          ],
          'invoices': [
            {
              'number': 'INV-2026-0042',
              'created_at': '2026-12-21 09:30:00',
              'channel': 'pos',
              'location_name': 'Main Retail Store',
              'customer_name': 'Aarav Sharma',
              'cashier_name': 'Neha',
              'total_paise': 24500,
            },
          ],
        },
      };
    } else if (path.contains('/customers')) {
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

void main() {
  group('Wave 6 — RBAC Gating for Reports Hub & Inventory Workspace', () {
    const cashier = PosUser(
      id: 'u-cashier',
      name: 'Neha Cashier',
      email: 'neha@store.test',
      role: 'cashier',
      isOwner: false,
      permissions: ['pos.sell', 'pos.shift'],
    );

    const inventoryClerk = PosUser(
      id: 'u-inv',
      name: 'Kiran Stock',
      email: 'kiran@store.test',
      role: 'inventory_clerk',
      isOwner: false,
      permissions: ['inventory.view', 'inventory.adjust'],
    );

    const manager = PosUser(
      id: 'u-mgr',
      name: 'Priya Manager',
      email: 'priya@store.test',
      role: 'store_manager',
      isOwner: false,
      permissions: [
        'pos.sell',
        'pos.shift',
        'reports.view',
        'reports.export',
        'reports.manage',
        'inventory.view',
        'purchases.view',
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

    test('Cashier only accesses POS Thermal Reports and has no Inventory workspace', () {
      final reports = allowedReportsFor(cashier);
      expect(reports.map((r) => r.kind).toList(), [PosReportKind.posThermal]);

      final workspaces = allowedWorkspacesFor(cashier);
      expect(workspaces.any((w) => w.kind == PosWorkspaceKind.posCounter), isTrue);
      expect(workspaces.any((w) => w.kind == PosWorkspaceKind.posReports), isTrue);
      expect(workspaces.any((w) => w.kind == PosWorkspaceKind.inventory), isFalse);
    });

    test('Inventory Clerk sees Expiry + Inventory Analytics reports and Inventory workspace', () {
      final reports = allowedReportsFor(inventoryClerk);
      expect(
        reports.map((r) => r.kind).toList(),
        [PosReportKind.expiry, PosReportKind.inventoryAnalytics],
      );

      final workspaces = allowedWorkspacesFor(inventoryClerk);
      expect(workspaces.map((w) => w.kind).toList(), [PosWorkspaceKind.inventory]);
    });

    test('Manager and Owner unlock all 20 report views across all 6 groups', () {
      final mgrReports = allowedReportsFor(manager);
      final ownerReports = allowedReportsFor(owner);

      expect(mgrReports.length, kAllPosReports.length);
      expect(ownerReports.length, kAllPosReports.length);
      expect(mgrReports.length, 20);

      expect(
        allowedWorkspacesFor(manager).any((w) => w.kind == PosWorkspaceKind.inventory),
        isTrue,
      );
      expect(
        allowedWorkspacesFor(owner, locationRole: 'warehouse')
            .any((w) => w.kind == PosWorkspaceKind.inventory),
        isTrue,
      );
    });
  });

  group('Wave 6 — PosApiException Classification & Error Humanization', () {
    test('Classifies 403 permission, token scope, branch, module, entitlement, feature, 401, network & 5xx', () {
      const permDenied = PosApiException(
        'Forbidden',
        statusCode: 403,
        code: 'permission.denied',
      );
      expect(permDenied.isPermissionDenied, isTrue);
      expect(permDenied.cashierDisplayMessage, contains('permission'));
      expect(classifyPosErrorTone(permDenied), PosErrorTone.permission);

      const tokenScope = PosApiException(
        'Scope denied',
        statusCode: 403,
        code: 'permission.token_scope_denied',
      );
      expect(tokenScope.isTokenScopeDenied, isTrue);
      expect(tokenScope.cashierDisplayMessage, contains('Manager'));
      expect(classifyPosErrorTone(tokenScope), PosErrorTone.permission);

      const branchDenied = PosApiException(
        'Branch denied',
        statusCode: 403,
        code: 'permission.branch_denied',
      );
      expect(branchDenied.isBranchDenied, isTrue);
      expect(branchDenied.cashierDisplayMessage.toLowerCase(), contains('branch'));

      const moduleDisabled = PosApiException(
        'AI module disabled',
        statusCode: 403,
        code: 'module.disabled',
      );
      expect(moduleDisabled.isModuleDisabled, isTrue);
      expect(classifyPosErrorTone(moduleDisabled), PosErrorTone.entitlement);

      const entitlementReq = PosApiException(
        'Upgrade plan',
        statusCode: 403,
        code: 'entitlement.required',
      );
      expect(entitlementReq.isEntitlementRequired, isTrue);
      expect(classifyPosErrorTone(entitlementReq), PosErrorTone.entitlement);

      const featureDisabled = PosApiException(
        'GST export disabled',
        statusCode: 403,
        code: 'feature.disabled',
      );
      expect(featureDisabled.isFeatureDisabled, isTrue);
      expect(classifyPosErrorTone(featureDisabled), PosErrorTone.entitlement);

      const unauthorized = PosApiException(
        'Unauthenticated',
        statusCode: 401,
        code: 'auth.unauthorized',
      );
      expect(unauthorized.isUnauthorized, isTrue);
      expect(unauthorized.cashierDisplayMessage, contains('session has expired'));

      const networkErr = PosApiException(
        'Connection timed out',
        isNetworkError: true,
      );
      expect(networkErr.isNetworkError, isTrue);
      expect(classifyPosErrorTone(networkErr), PosErrorTone.network);
      expect(networkErr.cashierDisplayMessage, contains('internet connection'));

      const serverErr = PosApiException(
        'Internal server error',
        statusCode: 502,
      );
      expect(serverErr.isServerError, isTrue);
      expect(serverErr.cashierDisplayMessage, contains('temporarily unavailable'));

      // Raw exception cleanup strips Exception: prefix
      expect(
        humanizePosError(Exception('Printer socket closed')),
        'Printer socket closed',
      );
    });
  });

  group('Wave 6 — IST Date/Time Parsing & CSV/Excel Export Hardening', () {
    test('parseServerDateTime treats offset-less SQL UTC timestamps identically to explicit Z', () {
      final fromSql = parseServerDateTime('2026-12-15 10:30:00');
      final fromIsoZ = parseServerDateTime('2026-12-15T10:30:00Z');
      expect(fromSql, isNotNull);
      expect(fromIsoZ, isNotNull);
      expect(
        fromSql!.toUtc().millisecondsSinceEpoch,
        fromIsoZ!.toUtc().millisecondsSinceEpoch,
      );

      // Date-only strings stay on that exact local calendar date
      final dateOnly = parseServerDateTime('2026-12-31');
      expect(dateOnly, isNotNull);
      expect(dateOnly!.year, 2026);
      expect(dateOnly.month, 12);
      expect(dateOnly.day, 31);
    });

    test('StoreDisplayLogic.elapsedMinutes parses offset-less UTC timestamps without +5h30m shift', () {
      final nowUtc = DateTime.utc(2026, 12, 15, 10, 45, 0);
      final elapsed = StoreDisplayLogic.elapsedMinutes(
        '2026-12-15 10:30:00',
        now: nowUtc.toLocal(),
      );
      expect(elapsed, 15);
    });

    test('PosItemBatch & PosGiftCardLookupResult parse server expiry cleanly', () {
      final batch = PosItemBatch.fromJson({
        'id': 'b-1',
        'batch_no': 'LOT-99',
        'expiry_date': '2027-01-15',
        'qty_on_hand': 12,
      });
      expect(batch.expiryDateTime, isNotNull);
      expect(batch.expiryDateTime!.year, 2027);
      expect(batch.expiryDateTime!.month, 1);
      expect(batch.expiryDateTime!.day, 15);

      final card = PosGiftCardLookupResult.fromJson({
        'id': 'gc-1',
        'code': 'SELFX-100',
        'status': 'active',
        'balance_paise': 50000,
        'initial_paise': 50000,
        'expires_at': '2027-06-30T18:00:00Z',
      });
      expect(card.formattedExpiry, isNotNull);
      expect(card.formattedExpiry, contains('2027'));
    });

    test('ReportExportService escapes CSV formula injection and writes UTF-8 BOM + Excel HTML', () {
      const bundle = ReportExportBundle(
        title: 'Sales Report',
        slug: 'sales_report',
        dateRangeLabel: 'Last 30 Days',
        kpis: [ReportExportKpi(label: 'Net Sales', value: '₹14,200.00')],
        sections: [
          ReportExportSection(
            heading: 'Invoices',
            headers: ['Invoice', 'Customer', 'Total'],
            rows: [
              ['INV-1', '=CMD|evil', '₹500.00'],
            ],
          ),
        ],
      );

      final csvBytes = ReportExportService.buildCsvBytes(bundle);
      // UTF-8 BOM (EF BB BF) ensures Microsoft Excel renders ₹ properly on Windows
      expect(csvBytes.sublist(0, 3), [0xEF, 0xBB, 0xBF]);
      final csv = utf8.decode(csvBytes);
      expect(csv, contains('"\'=CMD|evil"'));
      expect(csv, contains('₹14,200.00'));

      final html = utf8.decode(ReportExportService.buildExcelBytes(bundle));
      expect(html, contains('<table>'));
      expect(html, contains('Sales Report'));
      expect(html, contains('₹14,200.00'));
    });
  });

  group('Wave 6 — Theme, Error Recovery, PosReportShell & PosReportsHubScreen Widgets', () {
    testWidgets('Light & Dark themes configure Material 3 dialog/popup/dropdown/snackbar themes & dark-safe banners', (tester) async {
      final light = PosTheme.light();
      final dark = PosTheme.dark();

      expect(light.dialogTheme.backgroundColor, PosTheme.surfaceLight);
      expect(dark.dialogTheme.backgroundColor, PosTheme.surfaceDark);
      expect(light.popupMenuTheme.color, PosTheme.surfaceLight);
      expect(dark.popupMenuTheme.color, PosTheme.surfaceDark);
      expect(light.bottomSheetTheme.backgroundColor, PosTheme.surfaceLight);
      expect(dark.bottomSheetTheme.backgroundColor, PosTheme.surfaceDark);
      expect(light.snackBarTheme.behavior, SnackBarBehavior.floating);
      expect(dark.snackBarTheme.behavior, SnackBarBehavior.floating);

      late Color darkRoseBg;
      late Color lightRoseBg;
      await tester.pumpWidget(
        MaterialApp(
          key: const ValueKey('theme-dark-app'),
          theme: dark,
          home: Builder(
            builder: (ctx) {
              darkRoseBg = PosTheme.roseBgOf(ctx);
              return const SizedBox.shrink();
            },
          ),
        ),
      );
      await tester.pumpWidget(
        MaterialApp(
          key: const ValueKey('theme-light-app'),
          theme: light,
          home: Builder(
            builder: (ctx) {
              lightRoseBg = PosTheme.roseBgOf(ctx);
              return const SizedBox.shrink();
            },
          ),
        ),
      );
      expect(darkRoseBg, isNot(equals(lightRoseBg)));
    });

    testWidgets('PosCrashRecoveryCard renders branded recovery UI with Reload Screen button', (tester) async {
      var reloaded = false;
      await tester.pumpWidget(
        PosCrashRecoveryCard(
          details: FlutterErrorDetails(exception: StateError('Test crash')),
          onReload: () => reloaded = true,
        ),
      );
      expect(find.text('Reload Screen'), findsOneWidget);
      await tester.tap(find.text('Reload Screen'));
      expect(reloaded, isTrue);
    });

    testWidgets('PosReportShell renders presets, location filter, charts, table & PosErrorState retry in dark mode', (tester) async {
      var retryCount = 0;
      PosReportFilterState currentFilter = const PosReportFilterState(preset: '30d');

      await tester.pumpWidget(
        MaterialApp(
          theme: PosTheme.dark(),
          home: Scaffold(
            body: PosReportShell(
              title: 'Sales Report',
              breadcrumb: 'Sales',
              slug: 'sales',
              filter: currentFilter,
              onFilterChanged: (f) => currentFilter = f,
              locations: const [
                PosStore(id: 'st-1', name: 'Main Store', code: 'ST01'),
              ],
              loading: false,
              error: null,
              onRefresh: () => retryCount++,
              child: const Column(
                children: [
                  PosKpiGrid(
                    tiles: [
                      PosKpiTile(
                        label: 'Net Sales',
                        value: '₹14,200.00',
                        icon: Icons.trending_up_rounded,
                        tone: PosKpiTone.violet,
                      ),
                    ],
                  ),
                  SizedBox(height: 12),
                  PosBarChart(
                    title: 'Daily Revenue',
                    items: [
                      PosChartItem(label: 'Mon', value: 620000),
                      PosChartItem(label: 'Tue', value: 800000),
                    ],
                  ),
                  SizedBox(height: 12),
                  PosDonutChart(
                    title: 'By Channel',
                    items: [
                      PosChartItem(label: 'POS', value: 1020000),
                      PosChartItem(label: 'Online', value: 400000),
                    ],
                  ),
                ],
              ),
            ),
          ),
        ),
      );

      expect(find.text('Sales Report'), findsOneWidget);
      expect(find.text('Net Sales'), findsOneWidget);
      // Shown in both PosKpiTile and PosDonutChart center total
      expect(find.text('₹14,200.00'), findsAtLeastNWidgets(2));
      expect(find.text('Daily Revenue'), findsOneWidget);
      expect(find.text('By Channel'), findsOneWidget);

      await tester.tap(find.byKey(const ValueKey('report-preset-7d')));
      expect(currentFilter.preset, '7d');

      // Now verify error state renders PosErrorState with retry button
      await tester.pumpWidget(
        MaterialApp(
          theme: PosTheme.dark(),
          home: Scaffold(
            body: PosReportShell(
              title: 'Sales Report',
              breadcrumb: 'Sales',
              slug: 'sales',
              filter: currentFilter,
              onFilterChanged: (_) {},
              locations: const [],
              loading: false,
              error: const PosApiException('Forbidden', statusCode: 403, code: 'permission.denied'),
              onRefresh: () => retryCount++,
              child: const SizedBox.shrink(),
            ),
          ),
        ),
      );
      expect(find.byType(PosErrorState), findsOneWidget);
      await tester.tap(find.text('Try Again'));
      expect(retryCount, 1);
    });

    testWidgets('PosReportsHubScreen Desktop renders all 18+ reports for Manager and omits X-Store-Id for All Locations', (tester) async {
      tester.view.physicalSize = const Size(1280, 860);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      final adapter = _MockReportHttpAdapter();
      final dio = Dio(BaseOptions(baseUrl: 'https://pos.selfx.test/api/v1'))
        ..httpClientAdapter = adapter;
      final api = PosApiClient(
        baseUrl: 'https://pos.selfx.test',
        token: 'mgr-token',
        storeId: 'st-1',
        dio: dio,
      );

      final session = _makeSession(
        user: const PosUser(
          id: 'u-mgr',
          name: 'Priya Manager',
          email: 'priya@store.test',
          role: 'store_manager',
          isOwner: false,
          permissions: ['reports.view', 'reports.export', 'reports.manage', 'inventory.view'],
        ),
        isPairedTerminal: true,
      );

      await tester.pumpWidget(
        MaterialApp(
          theme: PosTheme.light(),
          home: PosReportsHubScreen(
            api: api,
            session: session,
            printerConfig: const PosPrinterConfig(),
          ),
        ),
      );
      await tester.pumpAndSettle();

      // Paired terminal displays Manager Elevation banner
      expect(find.byKey(const ValueKey('manager-elevation-banner')), findsOneWidget);
      expect(find.text('Unlock Manager Access'), findsOneWidget);

      // Sidebar shows all 20 report entries including Sales, P&L, Stock, GST & AI
      expect(find.text('20 Reports Unlocked'), findsOneWidget);
      expect(find.byKey(const ValueKey('report-nav-sales')), findsOneWidget);
      expect(find.byKey(const ValueKey('report-nav-profitLoss')), findsOneWidget);

      final sidebarScrollable = find.descendant(
        of: find.byKey(const ValueKey('reports-hub-sidebar-list')),
        matching: find.byType(Scrollable),
      );
      await tester.scrollUntilVisible(
        find.byKey(const ValueKey('report-nav-settings')),
        200,
        scrollable: sidebarScrollable,
      );
      expect(find.byKey(const ValueKey('report-nav-gstTally')), findsOneWidget);
      expect(find.byKey(const ValueKey('report-nav-aiReports')), findsOneWidget);
      expect(find.byKey(const ValueKey('report-nav-settings')), findsOneWidget);

      // Verify Sales Report loaded live KPI data from mock adapter
      expect(find.text('INV-2026-0042'), findsOneWidget);

      // Verify All Locations omitted X-Store-Id header on /reports/v2/sales
      final salesReq = adapter.requests.firstWhere(
        (r) => r.path.contains('/reports/v2/sales'),
      );
      expect(salesReq.headers.containsKey('X-Store-Id'), isFalse);
    });

    testWidgets('PosReportsHubScreen restricts Cashier to ONLY POS Thermal Reports', (tester) async {
      tester.view.physicalSize = const Size(1280, 860);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      final adapter = _MockReportHttpAdapter();
      final dio = Dio(BaseOptions(baseUrl: 'https://pos.selfx.test/api/v1'))
        ..httpClientAdapter = adapter;
      final api = PosApiClient(
        baseUrl: 'https://pos.selfx.test',
        token: 'cashier-token',
        storeId: 'st-1',
        dio: dio,
      );

      final session = _makeSession(
        user: const PosUser(
          id: 'u-cashier',
          name: 'Neha Cashier',
          email: 'neha@store.test',
          role: 'cashier',
          isOwner: false,
          permissions: ['pos.sell', 'pos.shift'],
        ),
      );

      await tester.pumpWidget(
        MaterialApp(
          theme: PosTheme.light(),
          home: PosReportsHubScreen(
            api: api,
            session: session,
            printerConfig: const PosPrinterConfig(),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.byKey(const ValueKey('report-nav-posThermal')), findsOneWidget);
      expect(find.byKey(const ValueKey('report-nav-sales')), findsNothing);
      expect(find.byKey(const ValueKey('report-nav-profitLoss')), findsNothing);
      expect(find.byKey(const ValueKey('report-nav-gstTally')), findsNothing);
      expect(find.byKey(const ValueKey('report-nav-aiReports')), findsNothing);
      expect(find.text('1 Reports Unlocked'), findsOneWidget);
    });
  });
}
