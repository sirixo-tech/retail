import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pos_app/core/brand_config.dart';
import 'package:pos_app/core/formatters.dart';
import 'package:pos_app/core/models.dart';
import 'package:pos_app/core/pos_modal.dart';
import 'package:pos_app/core/theme.dart';
import 'package:pos_app/data/pos_api_client.dart';
import 'package:pos_app/features/auth/auth_screen.dart';
import 'package:pos_app/features/auth/pin_lock_dialog.dart';
import 'package:pos_app/features/display/customer_display_screen.dart';
import 'package:pos_app/features/display/store_display_screen.dart';
import 'package:pos_app/features/pos/checkout_modal.dart';
import 'package:pos_app/features/pos/sync_status_modal.dart';
import 'package:pos_app/features/pos/weighing_station_modal.dart';
import 'package:pos_app/features/pos/weight_entry_modal.dart';
import 'package:pos_app/features/settings/pos_settings_screen.dart';
import 'package:pos_app/services/cfd_service.dart';
import 'package:pos_app/services/printer_service.dart';
import 'package:pos_app/services/scale_service.dart';

void main() {
  test('BrandConfig preserves localhost and LAN URLs without rewriting', () {
    expect(BrandConfig.normalizeBaseUrl('http://127.0.0.1:8000/'), 'http://127.0.0.1:8000');
    expect(BrandConfig.normalizeBaseUrl('localhost:8000/api/v1'), 'http://localhost:8000');
    expect(BrandConfig.normalizeBaseUrl('retail.sirixo.com/'), 'https://retail.sirixo.com');
  });

  test('resolveMediaUrl proxies /storage, /media, and /branding via CORS-safe public asset route', () {
    expect(
      resolveMediaUrl('http://localhost:8000', '/storage/products/bread.jpg'),
      'http://localhost:8000/api/v1/public/asset/storage/products/bread.jpg',
    );
    expect(
      resolveMediaUrl('https://retail.sirixo.com/', 'branding/logo.png'),
      'https://retail.sirixo.com/api/v1/public/asset/branding/logo.png',
    );
    expect(
      resolveMediaUrl('http://localhost:8000', 'http://localhost:8000/media/tenants/t1/bread.png'),
      'http://localhost:8000/api/v1/public/asset/media/tenants/t1/bread.png',
    );
    expect(
      resolveMediaUrl('http://localhost:8000', 'https://cdn.example.com/coffee.jpg'),
      'https://cdn.example.com/coffee.jpg',
    );
    expect(resolveMediaUrl('http://localhost:8000', ''), isNull);
  });

  test('groupPosItemsForGrid combines sibling variants into one multi-option card', () {
    const items = [
      PosItem(
        id: 'v1',
        sku: 'WHEAT-5K',
        name: 'wheat (5 kg)',
        sellingPricePaise: 10000,
        mrpPaise: 10000,
        wholesalePaise: 9000,
        gstBps: 0,
        onHand: 10,
        trackStock: true,
        isAvailable: true,
        variantGroupId: 'grp-wheat',
        variantParentName: 'wheat',
        variantLabel: '5 kg',
      ),
      PosItem(
        id: 'v2',
        sku: 'WHEAT-20K',
        name: 'wheat (20 kg)',
        sellingPricePaise: 40000,
        mrpPaise: 40000,
        wholesalePaise: 36000,
        gstBps: 0,
        onHand: 4,
        trackStock: true,
        isAvailable: true,
        variantGroupId: 'grp-wheat',
        variantParentName: 'wheat',
        variantLabel: '20 kg',
      ),
      PosItem(
        id: 's1',
        sku: 'COF-1',
        name: 'Coffee',
        sellingPricePaise: 100000,
        mrpPaise: 100000,
        wholesalePaise: 90000,
        gstBps: 500,
        onHand: 102,
        trackStock: true,
        isAvailable: true,
      ),
    ];

    final groups = groupPosItemsForGrid(items);
    expect(groups.length, 2);
    expect(groups.first.displayName, 'wheat');
    expect(groups.first.hasMultipleVariants, isTrue);
    expect(groups.first.minPricePaise, 10000);
    expect(groups.first.maxPricePaise, 40000);
    expect(groups.first.totalOnHand, 14.0);
  });

  test('allowedWorkspacesFor enforces staff RBAC permissions from Web roles', () {
    const catalogOnlyStaff = PosUser(
      id: 'u1',
      name: 'Meera',
      email: 'meera@store.test',
      role: 'merchandiser',
      isOwner: false,
      permissions: ['catalog.view', 'catalog.manage'],
    );
    final allowed = allowedWorkspacesFor(catalogOnlyStaff);
    expect(allowed.map((w) => w.kind).toList(), [PosWorkspaceKind.catalogProducts]);

    const owner = PosUser(
      id: 'u2',
      name: 'Owner',
      email: 'owner@store.test',
      role: 'owner',
      isOwner: true,
      permissions: ['*'],
    );
    expect(allowedWorkspacesFor(owner).length, kAllPosWorkspaces.length);
  });

  test('PosCalculator computes inclusive GST, discounts, extra tax & shipping accurately', () {
    const coffee = PosItem(
      id: 'item-1',
      sku: 'COF-250',
      name: 'Filter Coffee 250g',
      sellingPricePaise: 21000,
      mrpPaise: 25000,
      wholesalePaise: 18000,
      gstBps: 500,
      onHand: 10,
      trackStock: true,
      isAvailable: true,
    );

    final totals = PosCalculator.compute(
      lines: const [PosCartLine(item: coffee, qty: 1, unitPricePaise: 21000)],
      manualDiscountPaise: 0,
      couponDiscountPaise: 0,
      loyaltyDiscountPaise: 0,
      taxInclusive: true,
      roundToRupee: true,
      shippingPaise: 5000,
    );

    expect(totals.subtotalPaise, 21000);
    expect(totals.taxPaise, 1000);
    expect(totals.grandTotalPaise, 26000);
  });

  test('ServerPrintJob parses data.print_jobs[], data.jobs[], command_plan.data, sequence, cut & drawer cleanly', () {
    final slip1Bytes = [...PosPrinterService.escInit, ...ascii.encode('SLIP 1\n'), ...PosPrinterService.feedAndCut];
    final slip2Bytes = [...PosPrinterService.escInit, ...ascii.encode('SLIP 2\n'), ...PosPrinterService.feedAndFullCut];
    final b64One = base64Encode(slip1Bytes);
    final b64Two = base64Encode(slip2Bytes);

    final fromPrintJobs = ServerPrintJob.listFromResponse({
      'print_jobs': [
        {
          'id': 'job-2',
          'kind': 'receipt',
          'purpose': 'store_copy',
          'sequence': 2,
          'status': 'claimed',
          'cut': 'full',
          'drawer': false,
          'printer_id': 'pr-main',
          'command_plan': {
            'format': 'escpos',
            'data': b64Two,
            'metadata': {'copy_type': 'store_copy'},
          },
        },
        {
          'id': 'job-1',
          'kind': 'receipt',
          'purpose': 'customer_receipt',
          'sequence': 1,
          'status': 'claimed',
          'cut': 'partial',
          'drawer': true,
          'command_plan': {
            'format': 'escpos',
            'data': b64One,
            'printer_id': 'pr-counter',
            'metadata': {'copy_type': 'customer_receipt'},
          },
        },
      ],
    });

    expect(fromPrintJobs.length, 2);
    expect(fromPrintJobs[0].id, 'job-2');
    expect(fromPrintJobs[0].sequence, 2);
    expect(fromPrintJobs[0].cut, 'full');
    expect(fromPrintJobs[0].drawer, isFalse);
    expect(fromPrintJobs[0].printerId, 'pr-main');
    expect(fromPrintJobs[0].hasCommandData, isTrue);
    expect(fromPrintJobs[0].escPosBytes, slip2Bytes);

    expect(fromPrintJobs[1].id, 'job-1');
    expect(fromPrintJobs[1].sequence, 1);
    expect(fromPrintJobs[1].cut, 'partial');
    expect(fromPrintJobs[1].drawer, isTrue);
    expect(fromPrintJobs[1].printerId, 'pr-counter');
    expect(fromPrintJobs[1].escPosBytes, slip1Bytes);

    // Also parses `data.jobs[]` and single `job` wrapper shapes
    final fromJobsKey = ServerPrintJob.listFromResponse({
      'jobs': [
        {
          'id': 'job-single',
          'kind': 'receipt',
          'purpose': 'reprint',
          'sequence': 3,
          'cut': 'none',
          'drawer': false,
          'command_plan': {'format': 'escpos', 'data': b64One},
        },
      ],
    });
    expect(fromJobsKey.length, 1);
    expect(fromJobsKey.single.id, 'job-single');
    expect(fromJobsKey.single.sequence, 3);
    expect(fromJobsKey.single.cut, 'none');
    expect(fromJobsKey.single.escPosBytes, slip1Bytes);

    // Round-trip via toJson() / fromJson()
    final roundTripped = ServerPrintJob.fromJson(fromPrintJobs[1].toJson());
    expect(roundTripped.id, 'job-1');
    expect(roundTripped.sequence, 1);
    expect(roundTripped.drawer, isTrue);
    expect(roundTripped.escPosBytes, slip1Bytes);

    // Invalid base64 degrades gracefully without throwing
    final malformed = ServerPrintJob.fromJson(const {
      'id': 'job-bad',
      'command_plan': {'format': 'escpos', 'data': '%%%NOT_BASE64%%%'},
    });
    expect(malformed.escPosBytes, isNull);
    expect(malformed.hasCommandData, isFalse);
  });

  testWidgets('PosAuthScreen renders split-screen Sign In & RBAC Workspace Selector cleanly', (tester) async {
    tester.view.physicalSize = const Size(1280, 800);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(() => tester.view.resetPhysicalSize());

    await tester.pumpWidget(MaterialApp(
      theme: PosTheme.light(),
      home: PosAuthScreen(
        initialBaseUrl: 'http://127.0.0.1:8000',
        onAuthenticated: (_) {},
        onToggleTheme: () {},
      ),
    ));

    expect(find.text('Welcome back!'), findsOneWidget);
    expect(find.text('Sign In'), findsWidgets);
    expect(find.text('Pair Terminal'), findsOneWidget);
    expect(find.text('Server Setup'), findsOneWidget);

    // Render RBAC Workspace Selection directly for an existing session
    const session = PosSession(
      baseUrl: 'http://127.0.0.1:8000',
      token: 'tok',
      tenantId: 't1',
      tenantName: 'Metro Mart',
      storeId: 's1',
      storeName: 'Main Branch',
      isPairedTerminal: false,
      user: PosUser(
        id: 'u1',
        name: 'Riya',
        email: 'riya@metro.test',
        role: 'cashier',
        isOwner: false,
        permissions: ['pos.sell', 'orders.view'],
      ),
    );

    await tester.pumpWidget(MaterialApp(
      theme: PosTheme.light(),
      home: PosAuthScreen(
        key: const ValueKey('workspace-picker'),
        initialBaseUrl: 'http://127.0.0.1:8000',
        existingSession: session,
        startAtWorkspace: true,
        onAuthenticated: (_) {},
        onToggleTheme: () {},
      ),
    ));
    await tester.pumpAndSettle();

    expect(find.text('Select Workspace'), findsOneWidget);
    expect(find.text('POS Billing Counter'), findsOneWidget);
    expect(find.text('Orders & Dispatch'), findsOneWidget);
    // Catalog Products should NOT appear for a cashier without catalog permissions!
    expect(find.text('Products & Pricing'), findsNothing);
  });

  test('PosPrinterService generates valid GS1 EAN-13 weight barcodes and PosShift parses shift payload cleanly', () {
    final ean13 = PosPrinterService.buildWeightEan13(plu: '999', weightKg: 0.750);
    expect(ean13.length, 13);
    expect(ean13.startsWith('200099900750'), isTrue);
    // Verify EAN-13 check digit mathematically
    var sum = 0;
    for (var i = 0; i < 12; i++) {
      final d = int.parse(ean13[i]);
      sum += i.isEven ? d : d * 3;
    }
    final expectedCheck = (10 - (sum % 10)) % 10;
    expect(int.parse(ean13[12]), expectedCheck);

    final shift = PosShift.fromJson({
      'id': 'sh-1',
      'status': 'open',
      'opened_at': '2026-12-14T09:00:00Z',
      'opened_by_name': 'Surya',
      'opening_cash_paise': 100000,
      'expected_cash_paise': 200000,
      'paid_orders_count': 2,
      'unpaid_orders_count': 0,
      'sales_total_paise': 100000,
      'by_payment_method': [
        {'method': 'cash', 'label': 'Cash', 'amount_paise': 100000, 'count': 2},
      ],
      'breakdown': {
        'discount_paise': 0,
        'tax_paise': 4762,
        'service_charge_paise': 0,
        'delivery_paise': 0,
        'refunds_paise': 0,
      },
      'cash_drawer': {
        'opening_balance_paise': 100000,
        'cash_sales_paise': 100000,
        'paid_in_paise': 0,
        'paid_out_paise': 0,
        'expected_in_drawer_paise': 200000,
      },
    });
    expect(shift.openedByName, 'Surya');
    expect(shift.byPaymentMethod.length, 1);
    expect(shift.expectedCashPaise, 200000);
    expect(shift.toJson()['expected_cash_paise'], 200000);
  });

  test('PosPrinterConfig round-trips audio & serial scale settings cleanly', () {
    const cfg = PosPrinterConfig(
      driver: 'usb',
      soundEnabled: true,
      soundVolume: 0.65,
      soundOnCartAdd: true,
      soundOnPaymentSuccess: true,
      soundOnNewOrder: false,
      soundOnError: true,
      scaleBaudRate: 19200,
      scaleParity: 'even',
      scaleDataBits: 7,
      scaleUnit: 'g',
    );
    final restored = PosPrinterConfig.fromJson(cfg.toJson());
    expect(restored.soundVolume, 0.65);
    expect(restored.soundOnNewOrder, isFalse);
    expect(restored.scaleBaudRate, 19200);
    expect(restored.scaleParity, 'even');
    expect(restored.scaleDataBits, 7);
    expect(restored.scaleUnit, 'g');
  });

  testWidgets('WeighingStationModal computes live weight total inside PosGradientModal', (tester) async {
    tester.view.physicalSize = const Size(1280, 860);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(() => tester.view.resetPhysicalSize());

    const session = PosSession(
      baseUrl: 'http://127.0.0.1:8000',
      token: 'tok',
      tenantId: 't1',
      tenantName: 'Pachaari',
      storeId: 's1',
      storeName: 'surya',
      isPairedTerminal: false,
      user: PosUser(
        id: 'u1',
        name: 'Surya',
        email: 's@test.com',
        role: 'owner',
        isOwner: true,
        permissions: ['*'],
      ),
    );
    const bread = PosItem(
      id: 'i1',
      sku: '18960777',
      name: 'bread',
      sellingPricePaise: 10000,
      mrpPaise: 10000,
      wholesalePaise: 9000,
      gstBps: 0,
      onHand: 10,
      trackStock: true,
      isAvailable: true,
      soldBy: 'weight',
      plu: '999',
    );

    await tester.pumpWidget(MaterialApp(
      theme: PosTheme.light(),
      home: Scaffold(
        body: WeighingStationModal(
          api: PosApiClient(baseUrl: session.baseUrl, token: session.token),
          session: session,
          catalog: const [bread],
          printerConfig: const PosPrinterConfig(),
          onConfigUpdated: (_) {},
        ),
      ),
    ));
    await tester.pumpAndSettle();

    expect(find.byType(PosGradientModal), findsOneWidget);
    expect(find.text('Weighing station'), findsOneWidget);
    expect(find.text('PLU 999'), findsOneWidget);

    await tester.enterText(find.byType(TextField).last, '0.750');
    await tester.pumpAndSettle();
    expect(find.text('0.750'), findsWidgets);
    expect(find.text('₹75.00'), findsOneWidget);
  });

  testWidgets('SyncStatusModal & PosSettingsScreen render cleanly with RBAC inspection', (tester) async {
    tester.view.physicalSize = const Size(1280, 900);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(() => tester.view.resetPhysicalSize());

    await tester.pumpWidget(MaterialApp(
      theme: PosTheme.light(),
      home: Scaffold(
        body: SyncStatusModal(
          isOnline: true,
          syncing: false,
          cachedSkuCount: 42,
          lastSyncIso: '2026-12-14T10:30:00Z',
          queue: const [],
          onSyncNow: () async {},
          onFullCatalogSync: () async {},
          onDiscardRecord: (_) async {},
        ),
      ),
    ));
    await tester.pumpAndSettle();
    expect(find.text('Sync & Offline Queue'), findsOneWidget);
    expect(find.text('All sales are synced'), findsOneWidget);

    const session = PosSession(
      baseUrl: 'http://127.0.0.1:8000',
      token: 'tok',
      tenantId: 't1',
      tenantName: 'Pachaari',
      storeId: 's1',
      storeName: 'surya',
      isPairedTerminal: false,
      user: PosUser(
        id: 'u2',
        name: 'Custom Auditor',
        email: 'auditor@test.com',
        role: 'reports_auditor',
        isOwner: false,
        permissions: ['reports.view', 'pos.sell'],
      ),
    );

    await tester.pumpWidget(MaterialApp(
      theme: PosTheme.light(),
      home: Scaffold(
        body: Align(
          alignment: Alignment.centerRight,
          child: PosSettingsScreen(
            session: session,
            config: const PosPrinterConfig(),
            isOnline: true,
            cachedSkuCount: 42,
            pendingOfflineCount: 0,
            onConfigUpdated: (_) {},
            onToggleTheme: () {},
            onOpenPrinterSetup: () {},
            onOpenConnectedDevices: () {},
            onOpenCustomerDisplay: () {},
            onSwitchWorkspace: () {},
            onSignOut: () {},
          ),
        ),
      ),
    ));
    await tester.pumpAndSettle();
    expect(find.text('POS Settings & Preferences'), findsOneWidget);
    expect(find.text('Sounds, Audio & Alerts'), findsOneWidget);
    expect(find.text('Customer Screen'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('reports.view'), 300);
    expect(find.text('reports.view'), findsOneWidget);
  });

  test('PosCustomer.fromJson parses backend phone_e164 and serial scale parser reads kg/g/lb lines', () {
    final c1 = PosCustomer.fromJson({
      'id': 'c1',
      'name': 'Surya',
      'phone_e164': '+919898888890',
      'loyalty_points': 120,
    });
    expect(c1.phone, '+919898888890');
    expect(c1.loyaltyPoints, 120);

    final c2 = PosCustomer.fromJson({
      'id': 'c2',
      'name': 'Asha',
      'phone': '9876543210',
    });
    expect(c2.phone, '9876543210');

    expect(parseWeightFromSerialLine('ST,GS,+ 0.750 kg', 'auto'), closeTo(0.750, 0.0001));
    expect(parseWeightFromSerialLine('750 g', 'auto'), closeTo(0.750, 0.0001));
    expect(parseWeightFromSerialLine('1.250', 'auto'), closeTo(1.250, 0.0001));
    expect(parseWeightFromSerialLine('1000', 'g'), closeTo(1.0, 0.0001));
    expect(parseWeightFromSerialLine('ERR', 'auto'), isNull);
  });

  testWidgets('WeightEntryModal (Image 1) computes kg/g weight and returns kg on Add to ticket', (tester) async {
    tester.view.physicalSize = const Size(1280, 900);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(() => tester.view.resetPhysicalSize());

    const bread = PosItem(
      id: 'i1',
      sku: '18960777',
      name: 'bread',
      sellingPricePaise: 10000,
      mrpPaise: 10000,
      wholesalePaise: 9000,
      gstBps: 0,
      onHand: 10,
      trackStock: true,
      isAvailable: true,
      soldBy: 'weight',
      plu: '999',
    );

    double? returnedKg;
    await tester.pumpWidget(MaterialApp(
      theme: PosTheme.light(),
      home: Builder(
        builder: (ctx) => Scaffold(
          body: ElevatedButton(
            onPressed: () async {
              returnedKg = await showDialog<double>(
                context: ctx,
                builder: (_) => const WeightEntryModal(item: bread),
              );
            },
            child: const Text('Open Weight'),
          ),
        ),
      ),
    ));

    await tester.tap(find.text('Open Weight'));
    await tester.pumpAndSettle();

    expect(find.text('bread'), findsOneWidget);
    expect(find.text('Enter the weight. Rate is ₹100.00 per kg.'), findsOneWidget);

    await tester.tap(find.text('7'));
    await tester.pump();
    await tester.tap(find.text('5'));
    await tester.pump();
    await tester.tap(find.text('0'));
    await tester.pump();
    await tester.tap(find.text('g'));
    await tester.pumpAndSettle();

    expect(find.text('0.750 kg × ₹100.00'), findsOneWidget);
    expect(find.text('₹75.00'), findsOneWidget);

    await tester.tap(find.text('Add to ticket'));
    await tester.pumpAndSettle();
    expect(returnedKg, closeTo(0.75, 0.001));
  });

  testWidgets('PosCheckoutModal (Image 2) strictly gates UPI QR on backend payment_gateways', (tester) async {
    tester.view.physicalSize = const Size(1280, 900);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(() => tester.view.resetPhysicalSize());

    const session = PosSession(
      baseUrl: 'http://127.0.0.1:8000',
      token: 'tok',
      tenantId: 't1',
      tenantName: 'Pachaari',
      storeId: 's1',
      storeName: 'surya',
      isPairedTerminal: false,
      user: PosUser(
        id: 'u1',
        name: 'Surya',
        email: 's@test.com',
        role: 'owner',
        isOwner: true,
        permissions: ['*'],
      ),
    );
    const totals = CartTotals(
      subtotalPaise: 80000,
      manualDiscountPaise: 0,
      couponDiscountPaise: 0,
      loyaltyDiscountPaise: 0,
      taxablePaise: 80000,
      taxPaise: 0,
      roundOffPaise: 0,
      grandTotalPaise: 80000,
    );

    // 1. No backend gateways enabled -> UPI QR MUST NOT appear
    await tester.pumpWidget(MaterialApp(
      theme: PosTheme.light(),
      home: Scaffold(
        body: PosCheckoutModal(
          api: PosApiClient(baseUrl: session.baseUrl, token: session.token),
          session: session,
          totals: totals,
          customer: null,
          isOnline: true,
          defaultAutoPrint: false,
          activePaymentGateways: const [],
          tenderFlags: PosTenderFlags.fromJson(null, gateways: const []),
        ),
      ),
    ));
    await tester.pumpAndSettle();

    expect(find.text('Take payment'), findsOneWidget);
    expect(find.text('Cash'), findsOneWidget);
    expect(find.text('Card'), findsOneWidget);
    expect(find.text('Other'), findsOneWidget);
    expect(find.text('UPI QR'), findsNothing);

    // 2. Backend returns active PhonePe gateway -> UPI QR MUST appear
    await tester.pumpWidget(MaterialApp(
      theme: PosTheme.light(),
      home: Scaffold(
        body: PosCheckoutModal(
          key: const ValueKey('with-phonepe'),
          api: PosApiClient(baseUrl: session.baseUrl, token: session.token),
          session: session,
          totals: totals,
          customer: null,
          isOnline: true,
          defaultAutoPrint: false,
          activePaymentGateways: const ['phonepe'],
          tenderFlags: PosTenderFlags.fromJson(null, gateways: const ['phonepe']),
        ),
      ),
    ));
    await tester.pumpAndSettle();

    expect(find.text('UPI QR'), findsOneWidget);
  });

  testWidgets('CustomerDisplayScreen renders live synced cart and completion receipt', (tester) async {
    tester.view.physicalSize = const Size(1280, 800);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(() => tester.view.resetPhysicalSize());

    PosCfdService.instance.publish(const CfdPayload(
      storeName: 'Pachaari Mart',
      customerName: 'Surya',
      status: 'scanning',
      subtotalPaise: 20000,
      taxPaise: 1000,
      totalPaise: 21000,
      items: [
        CfdLineItem(
          id: 'l1',
          name: 'Filter Coffee',
          sku: 'COF-1',
          unitPricePaise: 10000,
          qty: 2,
          lineTotalPaise: 20000,
        ),
      ],
    ));

    await tester.pumpWidget(MaterialApp(
      theme: PosTheme.light(),
      home: const CustomerDisplayScreen(standalone: true),
    ));
    await tester.pumpAndSettle();

    expect(find.text('Pachaari Mart'), findsOneWidget);
    expect(find.text('Filter Coffee'), findsOneWidget);
    expect(find.text('₹210.00'), findsWidgets);

    // Push completed payment payload live
    PosCfdService.instance.publish(const CfdPayload(
      storeName: 'Pachaari Mart',
      status: 'completed',
      invoiceNumber: 'INV-2026-009',
      changeDuePaise: 9000,
      totalPaise: 21000,
    ));
    await tester.pumpAndSettle();

    expect(find.text('Payment Successful!'), findsOneWidget);
    expect(find.textContaining('INV-2026-009'), findsOneWidget);
  });

  testWidgets('PosAuthScreen shows Email/Password, Mobile OTP, Register, and Pair Terminal options', (tester) async {
    tester.view.physicalSize = const Size(1280, 900);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(() => tester.view.resetPhysicalSize());

    await tester.pumpWidget(MaterialApp(
      theme: PosTheme.light(),
      home: PosAuthScreen(
        initialBaseUrl: 'http://127.0.0.1:8000',
        onAuthenticated: (_) {},
        onToggleTheme: () {},
      ),
    ));
    await tester.pumpAndSettle();

    expect(find.text('Email / Password'), findsOneWidget);
    expect(find.text('Mobile OTP'), findsOneWidget);
    expect(find.text('Register'), findsOneWidget);
    expect(find.text('Create Store Account'), findsOneWidget);
    expect(find.text('Pair Terminal'), findsOneWidget);
    expect(find.text('Server Setup'), findsOneWidget);

    // Switch to Mobile OTP tab and confirm phone field + Send OTP CTA appear
    await tester.tap(find.text('Mobile OTP'));
    await tester.pumpAndSettle();
    expect(find.text('Mobile Number'), findsOneWidget);
    expect(find.text('Send OTP'), findsOneWidget);

    // Invalid phone validation (< 10 digits)
    await tester.tap(find.text('Send OTP'));
    await tester.pumpAndSettle();
    expect(find.text('Enter a valid 10-digit mobile number.'), findsOneWidget);
  });

  testWidgets('PosAuthScreen Register form renders all fields, auto-generates slug, defaults Demo Products ON & validates', (tester) async {
    tester.view.physicalSize = const Size(1280, 1080);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(() => tester.view.resetPhysicalSize());

    await tester.pumpWidget(MaterialApp(
      theme: PosTheme.light(),
      home: PosAuthScreen(
        initialBaseUrl: 'http://127.0.0.1:8000',
        onAuthenticated: (_) {},
        onToggleTheme: () {},
      ),
    ));
    await tester.pumpAndSettle();

    // Open Register form via Register tab
    await tester.tap(find.text('Register'));
    await tester.pumpAndSettle();

    expect(find.text('Create Store Account'), findsWidgets);
    expect(find.text('Business / Store Name *'), findsOneWidget);
    expect(find.text('Store URL Slug'), findsOneWidget);
    expect(find.text('Owner Full Name *'), findsOneWidget);
    expect(find.text('Email Address *'), findsOneWidget);
    expect(find.text('Mobile Number (Optional)'), findsOneWidget);
    expect(find.text('Verify via OTP'), findsOneWidget);
    expect(find.text('Password *'), findsOneWidget);
    expect(find.text('Store Category / Sector'), findsOneWidget);
    expect(find.text('Load Demo Products so I can test POS immediately'), findsOneWidget);

    // Load Demo Products switch MUST default to ON
    final demoSwitch = tester.widget<Switch>(find.byKey(const ValueKey('reg-seed-demo-switch')));
    expect(demoSwitch.value, isTrue);

    // Entering Business Name auto-generates Store URL Slug
    await tester.enterText(find.byKey(const ValueKey('reg-business-name')), 'Apex Fresh Mart');
    await tester.pumpAndSettle();
    final slugField = tester.widget<TextField>(find.byKey(const ValueKey('reg-slug')));
    expect(slugField.controller?.text, 'apex-fresh-mart');

    // Validation: missing owner name
    final createBtn = find.widgetWithText(ElevatedButton, 'Create Store Account');
    await tester.ensureVisible(createBtn);
    await tester.tap(createBtn);
    await tester.pumpAndSettle();
    expect(find.text('Enter the store owner full name.'), findsOneWidget);

    // Fill owner + invalid email -> email validation error
    await tester.enterText(find.byKey(const ValueKey('reg-owner-name')), 'Ananya Shah');
    await tester.enterText(find.byKey(const ValueKey('reg-email')), 'not-an-email');
    await tester.ensureVisible(createBtn);
    await tester.tap(createBtn);
    await tester.pumpAndSettle();
    expect(find.text('Enter a valid email address.'), findsOneWidget);

    // Valid email + short password (< 8 chars) -> password validation error
    await tester.enterText(find.byKey(const ValueKey('reg-email')), 'ananya@apexmart.in');
    await tester.enterText(find.byKey(const ValueKey('reg-password')), 'short');
    await tester.ensureVisible(createBtn);
    await tester.tap(createBtn);
    await tester.pumpAndSettle();
    expect(find.text('Password must be at least 8 characters long.'), findsOneWidget);
  });

  testWidgets('CashierPinLockDialog renders strictly 4 PIN dots (not 6) and auto-submits on 4th digit', (tester) async {
    tester.view.physicalSize = const Size(1280, 900);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(() => tester.view.resetPhysicalSize());

    final fakeApi = _FakePinApiClient();
    String? switchedToken;
    PosUser? switchedUser;

    const session = PosSession(
      baseUrl: 'http://127.0.0.1:8000',
      token: 'old-tok',
      tenantId: 't1',
      tenantName: 'Metro Mart',
      storeId: 's1',
      storeName: 'Main Branch',
      terminalId: 'term-1',
      terminalName: 'Counter 1',
      terminalCode: 'T1',
      isPairedTerminal: true,
      user: PosUser(
        id: 'u1',
        name: 'Riya',
        email: 'riya@metro.test',
        role: 'cashier',
        isOwner: false,
        permissions: ['pos.sell'],
      ),
    );

    await tester.pumpWidget(MaterialApp(
      theme: PosTheme.light(),
      home: Builder(
        builder: (ctx) => Scaffold(
          body: ElevatedButton(
            onPressed: () {
              showDialog<void>(
                context: ctx,
                builder: (_) => CashierPinLockDialog(
                  api: fakeApi,
                  session: session,
                  onSwitched: (tok, user) {
                    switchedToken = tok;
                    switchedUser = user;
                  },
                ),
              );
            },
            child: const Text('Open PIN Lock'),
          ),
        ),
      ),
    ));

    await tester.tap(find.text('Open PIN Lock'));
    await tester.pumpAndSettle();

    expect(find.text('Enter your 4-digit cashier PIN'), findsOneWidget);

    // Strictly 4 PIN dot slots — NOT 6!
    final dotsRow = tester.widget<Row>(find.byKey(const ValueKey('cashier-pin-dots-row')));
    expect(dotsRow.children.length, 4);
    for (var i = 0; i < 4; i++) {
      expect(find.byKey(ValueKey('cashier-pin-dot-$i')), findsOneWidget);
    }
    expect(find.byKey(const ValueKey('cashier-pin-dot-4')), findsNothing);
    expect(find.byKey(const ValueKey('cashier-pin-dot-5')), findsNothing);

    // Tap 4 digits -> auto-submits cleanly without needing to tap check button!
    await tester.tap(find.widgetWithText(OutlinedButton, '1'));
    await tester.pump();
    await tester.tap(find.widgetWithText(OutlinedButton, '2'));
    await tester.pump();
    await tester.tap(find.widgetWithText(OutlinedButton, '3'));
    await tester.pump();
    expect(fakeApi.lastSubmittedPin, isNull);

    await tester.tap(find.widgetWithText(OutlinedButton, '4'));
    await tester.pumpAndSettle();

    expect(fakeApi.lastSubmittedPin, '1234');
    expect(switchedToken, 'new-cashier-token');
    expect(switchedUser?.name, 'Arjun');
  });

  testWidgets('PosSettingsScreen exposes Unpair Terminal action for paired terminals', (tester) async {
    tester.view.physicalSize = const Size(1280, 900);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(() => tester.view.resetPhysicalSize());

    var unpaired = false;
    const pairedSession = PosSession(
      baseUrl: 'http://127.0.0.1:8000',
      token: 'tok',
      tenantId: 't1',
      tenantName: 'Metro Mart',
      storeId: 's1',
      storeName: 'Main Branch',
      terminalId: 'term-1',
      terminalName: 'Counter 1',
      terminalCode: 'T1',
      isPairedTerminal: true,
      user: PosUser(
        id: 'u1',
        name: 'Owner',
        email: 'owner@metro.test',
        role: 'owner',
        isOwner: true,
        permissions: ['*'],
      ),
    );

    await tester.pumpWidget(MaterialApp(
      theme: PosTheme.light(),
      home: Scaffold(
        body: Align(
          alignment: Alignment.centerRight,
          child: PosSettingsScreen(
            session: pairedSession,
            config: const PosPrinterConfig(),
            isOnline: true,
            cachedSkuCount: 10,
            pendingOfflineCount: 0,
            onConfigUpdated: (_) {},
            onToggleTheme: () {},
            onOpenPrinterSetup: () {},
            onOpenConnectedDevices: () {},
            onOpenCustomerDisplay: () {},
            onSwitchWorkspace: () {},
            onSignOut: () {},
            onUnpairTerminal: () async {
              unpaired = true;
            },
          ),
        ),
      ),
    ));
    await tester.pumpAndSettle();

    final unpairBtn = find.byKey(const ValueKey('settings-unpair-terminal-btn'));
    await tester.scrollUntilVisible(unpairBtn, 300);
    expect(unpairBtn, findsOneWidget);
    await tester.tap(unpairBtn);
    await tester.pumpAndSettle();

    expect(find.text('Unpair Terminal?'), findsOneWidget);
    await tester.tap(find.widgetWithText(ElevatedButton, 'Unpair Terminal'));
    await tester.pumpAndSettle();
    expect(unpaired, isTrue);
  });

  test('PosPrinterService.executeServerPrintJobs sorts by sequence, decodes base64, pauses on raster, acks, skips cloud_agent & handles disconnect errors', () async {
    final textJobBytes = [
      ...PosPrinterService.escInit,
      ...ascii.encode('STORE COPY #2\n'),
      ...PosPrinterService.feedAndCut,
    ];
    final rasterJobBytes = [
      ...PosPrinterService.escInit,
      0x1D, 0x76, 0x30, 0x00, 0x01, 0x00, 0x01, 0x00, 0xFF, // GS v 0 raster logo
      ...ascii.encode('CUSTOMER RECEIPT #1\n'),
      ...PosPrinterService.feedAndCut,
    ];
    expect(PosPrinterService.containsRasterEscPos(rasterJobBytes), isTrue);
    expect(PosPrinterService.containsRasterEscPos(textJobBytes), isFalse);
    expect(
      PosPrinterService.containsRasterEscPos([0x1B, 0x40, 0x1B, 0x2A, 0x21]),
      isTrue,
    );

    final outOfOrderJobs = [
      ServerPrintJob(
        id: 'job-seq-2',
        kind: 'receipt',
        purpose: 'store_copy',
        sequence: 2,
        drawer: false,
        commandPlanData: base64Encode(textJobBytes),
      ),
      ServerPrintJob(
        id: 'job-seq-1',
        kind: 'receipt',
        purpose: 'customer_receipt',
        sequence: 1,
        drawer: true,
        commandPlanData: base64Encode(rasterJobBytes),
      ),
    ];

    final ackApi = _FakeAckApiClient();
    final dispatched = <({String driver, List<int> bytes})>[];
    final recordedDelays = <Duration>[];

    const usbConfig = PosPrinterConfig(
      driver: 'usb',
      usbDeviceId: 'USB-THERMAL-1',
      usbDeviceName: 'TVS RP-3200',
    );

    final msg = await PosPrinterService.executeServerPrintJobs(
      config: usbConfig,
      jobs: outOfOrderJobs,
      api: ackApi,
      storeId: 'store-1',
      transportOverride: (driver, _, bytes) async {
        dispatched.add((driver: driver, bytes: List<int>.from(bytes)));
      },
      delayOverride: (delay) async {
        recordedDelays.add(delay);
      },
    );
    await Future<void>.delayed(Duration.zero);

    expect(msg, contains('(2 slips)'));
    expect(dispatched.length, 2);
    expect(dispatched[0].driver, 'usb');
    expect(dispatched[1].driver, 'usb');
    // Sequence 1 (raster + drawer) must be dispatched before sequence 2 (text only)
    expect(
      dispatched[0].bytes,
      [...rasterJobBytes, ...PosPrinterService.cashDrawerKick],
    );
    expect(dispatched[1].bytes, textJobBytes);
    // 250ms raster settle pause fired EXACTLY ONCE (for job-seq-1 only)
    expect(recordedDelays, [const Duration(milliseconds: 250)]);
    // Both jobs acknowledged as printed in sequence order
    expect(ackApi.acks, [
      (jobId: 'job-seq-1', status: 'printed', failureReason: null),
      (jobId: 'job-seq-2', status: 'printed', failureReason: null),
    ]);

    // Cloud Print Agent mode skips ALL local writes and returns clean cloud message
    var cloudLocalWrites = 0;
    const cloudConfig = PosPrinterConfig(
      driver: 'cloud_agent',
      cloudPrinterId: 'pr-cloud-1',
    );
    final cloudMsg = await PosPrinterService.executeServerPrintJobs(
      config: cloudConfig,
      jobs: outOfOrderJobs,
      api: ackApi,
      storeId: 'store-1',
      transportOverride: (_, _, _) async {
        cloudLocalWrites++;
      },
    );
    expect(cloudLocalWrites, 0);
    expect(cloudMsg, 'Sent 2 slip(s) to Store Print Agent');

    // Printer disconnected error -> acks job as failed and rethrows cleanly when enqueueOnFailure=false
    final errAckApi = _FakeAckApiClient();
    await expectLater(
      PosPrinterService.executeServerPrintJobs(
        config: usbConfig,
        jobs: [outOfOrderJobs[1]],
        api: errAckApi,
        storeId: 'store-1',
        enqueueOnFailure: false,
        transportOverride: (_, _, _) async {
          throw Exception('USB thermal printer disconnected');
        },
      ),
      throwsA(
        isA<Exception>().having(
          (e) => e.toString(),
          'message',
          contains('USB thermal printer disconnected'),
        ),
      ),
    );
    await Future<void>.delayed(Duration.zero);
    expect(errAckApi.acks.length, 1);
    expect(errAckApi.acks.single.jobId, 'job-seq-1');
    expect(errAckApi.acks.single.status, 'failed');
    expect(
      errAckApi.acks.single.failureReason,
      contains('USB thermal printer disconnected'),
    );
  });

  test('PosPrinterService offline provisional slip, single drawer kick multi-copy, and PosPrinterConfig cloud_agent serialization', () {
    int countOccurrences(List<int> haystack, List<int> needle) {
      var count = 0;
      for (var i = 0; i <= haystack.length - needle.length; i++) {
        var match = true;
        for (var j = 0; j < needle.length; j++) {
          if (haystack[i + j] != needle[j]) {
            match = false;
            break;
          }
        }
        if (match) count++;
      }
      return count;
    }

    const item = PosItem(
      id: 'i1',
      sku: 'SKU-1',
      name: 'Milk 1L',
      sellingPricePaise: 6000,
      mrpPaise: 6000,
      wholesalePaise: 5500,
      gstBps: 0,
      onHand: 10,
      trackStock: true,
      isAvailable: true,
    );
    // Offline-only provisional slip clearly labels OFFLINE PROVISIONAL SLIP, uses ASCII Rs., and cuts cleanly
    final singleWithKick = PosPrinterService.buildOfflineProvisionalSlipEscPos(
      storeName: 'Annapurna Fresh',
      provisionalNumber: 'OFF-C1-0001',
      dateTimeLabel: '14 Dec 10:30',
      cashierName: 'Riya',
      customerName: 'Aarav',
      lines: const [PosCartLine(item: item, qty: 2, unitPricePaise: 6000)],
      totals: const CartTotals(
        subtotalPaise: 12000,
        manualDiscountPaise: 1000,
        couponDiscountPaise: 0,
        loyaltyDiscountPaise: 0,
        taxablePaise: 11000,
        taxPaise: 0,
        roundOffPaise: 0,
        grandTotalPaise: 11000,
      ),
      paymentSummary: 'CASH',
      kickDrawer: true,
    );

    final slipText = ascii.decode(singleWithKick, allowInvalid: true);
    expect(singleWithKick.sublist(0, 2), PosPrinterService.escInit);
    expect(slipText, contains('ANNAPURNA FRESH'));
    expect(slipText, contains('OFFLINE PROVISIONAL SLIP'));
    expect(slipText, contains('PROVISIONAL - NOT A TAX INVOICE'));
    expect(slipText, contains('Ref: OFF-C1-0001'));
    expect(slipText, contains('Rs.110.00'));
    expect(slipText.contains('₹'), isFalse);
    final withoutKick = singleWithKick.sublist(
      0,
      singleWithKick.length - PosPrinterService.cashDrawerKick.length,
    );
    expect(
      withoutKick.sublist(withoutKick.length - PosPrinterService.feedAndCut.length),
      PosPrinterService.feedAndCut,
    );

    final multi3 = PosPrinterService.assembleMultiCopyPayload(
      escPosBytes: singleWithKick,
      copies: 3,
      kickDrawer: true,
    );
    expect(multi3.hasDrawerKick, isTrue);
    expect(countOccurrences(multi3.bytes, PosPrinterService.escInit), 3);
    expect(countOccurrences(multi3.bytes, PosPrinterService.cashDrawerKick), 1);
    expect(
      multi3.bytes.sublist(multi3.bytes.length - PosPrinterService.cashDrawerKick.length),
      PosPrinterService.cashDrawerKick,
    );

    // PosPrinterConfig cloud_agent serialization & clientPrintMode parity
    const cloudCfg = PosPrinterConfig(
      driver: 'cloud_agent',
      cloudPrinterId: 'pr-counter-99',
      paperMm: 80,
      manualDriverOverride: true,
    );
    expect(cloudCfg.isCloudAgentDriver, isTrue);
    expect(cloudCfg.isLocalDirectDriver, isFalse);
    expect(cloudCfg.isConfigured, isTrue);
    expect(cloudCfg.clientPrintMode, 'cloud_agent');
    expect(PosPrinterService.resolveDirectDriver(cloudCfg), 'cloud_agent');

    final restoredCloud = PosPrinterConfig.fromJson(cloudCfg.toJson());
    expect(restoredCloud.driver, 'cloud_agent');
    expect(restoredCloud.cloudPrinterId, 'pr-counter-99');
    expect(restoredCloud.clientPrintMode, 'cloud_agent');
    expect(restoredCloud.isCloudAgentDriver, isTrue);

    const directUsb = PosPrinterConfig(
      driver: 'usb',
      usbDeviceId: 'USB-1',
      usbDeviceName: 'TVS RP-3200',
    );
    expect(directUsb.isLocalDirectDriver, isTrue);
    expect(directUsb.isCloudAgentDriver, isFalse);
    expect(directUsb.clientPrintMode, 'direct_local');

    // Legacy Print Agent / Cloud Queue / Browser Print configs map cleanly to direct physical transports
    const legacyUsbConfig = PosPrinterConfig(
      driver: 'print_agent',
      name: 'Counter Epson TM-T82',
      host: '192.168.1.55',
      port: 9100,
      usbDeviceName: 'EPSON_TM_T82',
    );
    expect(PosPrinterService.resolveDirectDriver(legacyUsbConfig), 'usb');

    const legacyLanConfig = PosPrinterConfig(
      driver: 'cloud_queue',
      name: 'Kitchen LAN Printer',
      host: '192.168.1.55',
      port: 9100,
    );
    expect(PosPrinterService.resolveDirectDriver(legacyLanConfig), 'lan_tcp');

    const legacyBtConfig = PosPrinterConfig(
      driver: 'browser_print',
      host: '',
      bluetoothAddress: 'AA:BB:CC:DD:EE:FF',
    );
    expect(PosPrinterService.resolveDirectDriver(legacyBtConfig), 'bluetooth');
  });

  test('allowedWorkspacesFor never falls back to posCounter and filters billing on warehouses', () {
    const unauthorizedRole = PosUser(
      id: 'u-no-pos',
      name: 'Marketing Only',
      email: 'mkt@store.test',
      role: 'marketer',
      isOwner: false,
      permissions: ['crm.campaigns'],
    );
    expect(allowedWorkspacesFor(unauthorizedRole), isEmpty);

    const inventoryClerk = PosUser(
      id: 'u-inv-clerk',
      name: 'Inventory Clerk',
      email: 'inv@store.test',
      role: 'inventory_clerk',
      isOwner: false,
      permissions: ['inventory.view', 'inventory.adjust'],
    );
    expect(
      allowedWorkspacesFor(inventoryClerk).map((w) => w.kind).toList(),
      [PosWorkspaceKind.inventory],
    );

    const whManager = PosUser(
      id: 'u-wh-mgr',
      name: 'Ravi',
      email: 'ravi@store.test',
      role: 'warehouse_manager',
      isOwner: false,
      permissions: ['orders.view', 'orders.pick', 'settings.printer'],
    );
    final whWorkspaces = allowedWorkspacesFor(whManager, locationRole: 'warehouse');
    expect(
      whWorkspaces.map((w) => w.kind).toList(),
      [
        PosWorkspaceKind.ordersFulfillment,
        PosWorkspaceKind.storeDisplay,
        PosWorkspaceKind.hardwareDevices,
      ],
    );
    expect(whWorkspaces.any((w) => w.kind == PosWorkspaceKind.posCounter), isFalse);

    // Even an owner on a warehouse location must NOT see posCounter retail billing
    const owner = PosUser(
      id: 'u-owner',
      name: 'Owner',
      email: 'owner@store.test',
      role: 'owner',
      isOwner: true,
      permissions: ['*'],
    );
    final whStore = PosStore.fromJson({
      'id': 'wh-1',
      'name': 'Central Warehouse',
      'code': 'WH01',
      'location_role': 'warehouse',
    });
    expect(whStore.isWarehouse, isTrue);
    final ownerWhWorkspaces = allowedWorkspacesFor(owner, store: whStore);
    expect(ownerWhWorkspaces.any((w) => w.kind == PosWorkspaceKind.posCounter), isFalse);
    expect(ownerWhWorkspaces.any((w) => w.kind == PosWorkspaceKind.storeDisplay), isTrue);
    expect(ownerWhWorkspaces.any((w) => w.kind == PosWorkspaceKind.hardwareDevices), isTrue);
    expect(ownerWhWorkspaces.any((w) => w.kind == PosWorkspaceKind.ordersFulfillment), isTrue);
  });

  testWidgets('PosAuthScreen shows empty-role card instead of Cashier billing and hides counter on warehouse', (tester) async {
    tester.view.physicalSize = const Size(1280, 860);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(() => tester.view.resetPhysicalSize());

    const noPosSession = PosSession(
      baseUrl: 'http://127.0.0.1:8000',
      token: 'tok',
      tenantId: 't1',
      tenantName: 'Metro Mart',
      storeId: 's1',
      storeName: 'Main Branch',
      isPairedTerminal: false,
      user: PosUser(
        id: 'u-empty',
        name: 'Supplier User',
        email: 'sup@metro.test',
        role: 'supplier',
        isOwner: false,
        permissions: ['supplier.dashboard'],
      ),
    );

    await tester.pumpWidget(MaterialApp(
      theme: PosTheme.light(),
      home: PosAuthScreen(
        key: const ValueKey('empty-role-launcher'),
        initialBaseUrl: 'http://127.0.0.1:8000',
        existingSession: noPosSession,
        startAtWorkspace: true,
        onAuthenticated: (_) {},
        onToggleTheme: () {},
      ),
    ));
    await tester.pumpAndSettle();

    expect(find.byKey(const ValueKey('no-pos-workspaces-card')), findsOneWidget);
    expect(find.text('No POS workspaces assigned to this role'), findsOneWidget);
    expect(find.text('POS Billing Counter'), findsNothing);

    const whSession = PosSession(
      baseUrl: 'http://127.0.0.1:8000',
      token: 'tok',
      tenantId: 't1',
      tenantName: 'Metro Mart',
      storeId: 'wh-1',
      storeName: 'Central Hub',
      locationRole: 'warehouse',
      isPairedTerminal: false,
      user: PosUser(
        id: 'u-wh',
        name: 'Warehouse Mgr',
        email: 'wh@metro.test',
        role: 'warehouse_manager',
        isOwner: false,
        permissions: ['orders.view', 'orders.manage', 'settings.printer'],
      ),
    );

    await tester.pumpWidget(MaterialApp(
      theme: PosTheme.light(),
      home: PosAuthScreen(
        key: const ValueKey('warehouse-launcher'),
        initialBaseUrl: 'http://127.0.0.1:8000',
        existingSession: whSession,
        startAtWorkspace: true,
        onAuthenticated: (_) {},
        onToggleTheme: () {},
      ),
    ));
    await tester.pumpAndSettle();

    expect(find.text('POS Billing Counter'), findsNothing);
    expect(find.text('Store Display & Packing'), findsOneWidget);
    expect(find.text('Orders & Dispatch'), findsOneWidget);
    expect(find.text('Printers, Scanners & Hardware'), findsOneWidget);
  });

  test('PosPrinterConfig.syncFromBootstrap syncs bound printer, paper widths (56/58/80/112), token flag & overrides', () {
    expect(normalizePosPaperWidthMm('56mm'), 56);
    expect(normalizePosPaperWidthMm(58), 58);
    expect(normalizePosPaperWidthMm('80mm'), 80);
    expect(normalizePosPaperWidthMm('112mm'), 112);

    final boot = <String, dynamic>{
      'store': {
        'id': 's1',
        'name': 'Metro Mart',
        'printer_settings': {
          'headerStoreName': 'Metro Flagship',
          'headerTagline': 'Fresh Daily',
          'headerAddress': '101 MG Road, Bengaluru',
          'headerPhone': '+919876543210',
          'headerGstin': '29ABCDE1234F1Z5',
          'returnPolicyText': 'Exchange within 7 days with bill.',
          'footerThankYou': 'Visit again soon!',
          'channels': {
            'pos': {
              'print_queue_token': false,
              'copies': 2,
              'auto_print': true,
            },
          },
        },
      },
      'terminals': [
        {
          'id': 'term-2',
          'name': 'Counter 2',
          'code': 'C2',
          'receipt_printer_id': 'pr-112',
        },
      ],
      'printers': [
        {
          'id': 'pr-56',
          'name': 'Pocket 56',
          'transport': 'usb',
          'spooler_name': 'POS-56-USB',
          'paper_mm': 56,
          'connection_params': {'paper_width': '56mm', 'spooler_name': 'POS-56-USB'},
        },
        {
          'id': 'pr-112',
          'name': 'Wide Counter LAN',
          'transport': 'network',
          'ip': '192.168.10.44',
          'port': 9100,
          'paper_mm': 80,
          'connection_params': {'ip': '192.168.10.44', 'port': 9100, 'paper_width': '112mm'},
        },
      ],
    };

    final synced = const PosPrinterConfig().syncFromBootstrap(boot, terminalId: 'term-2');
    expect(synced.boundReceiptPrinterId, 'pr-112');
    expect(synced.driver, 'lan_tcp');
    expect(synced.host, '192.168.10.44');
    expect(synced.port, 9100);
    expect(synced.paperMm, 112);
    expect(synced.paperWidthMm, 112);
    expect(synced.copies, 2);
    expect(synced.autoPrint, isTrue);
    expect(synced.printQueueToken, isFalse);
    expect(synced.receiptOverrides['headerStoreName'], 'Metro Flagship');
    expect(synced.receiptOverrides['returnPolicyText'], 'Exchange within 7 days with bill.');
    expect(synced.receiptOverrides['footerThankYou'], 'Visit again soon!');

    // Manual driver override preserves local USB target while still updating branding & print_queue_token
    const manualLocal = PosPrinterConfig(
      driver: 'usb',
      usbDeviceId: 'EPSON-TM-LOCAL',
      usbDeviceName: 'EPSON-TM-LOCAL',
      paperMm: 56,
      manualDriverOverride: true,
    );
    final syncedManual = manualLocal.syncFromBootstrap(boot, terminalId: 'term-2');
    expect(syncedManual.driver, 'usb');
    expect(syncedManual.usbDeviceId, 'EPSON-TM-LOCAL');
    expect(syncedManual.paperMm, 56);
    expect(syncedManual.printQueueToken, isFalse);
    expect(syncedManual.receiptOverrides['headerTagline'], 'Fresh Daily');
  });

  test('PosPrinterService uses dynamic 32/48/64 columns and word-boundary wrap on offline provisional slips', () {
    expect(PosPrinterService.columnsForPaperMm(56), 32);
    expect(PosPrinterService.columnsForPaperMm(58), 32);
    expect(PosPrinterService.columnsForPaperMm(80), 48);
    expect(PosPrinterService.columnsForPaperMm(112), 64);

    // Word-boundary wrapping: "Exchange within 7 days with bill." (33 chars) must NEVER split "bill." as "bil"/"l."
    final wrapped32 = PosPrinterService.wrapText('Exchange within 7 days with bill.', 32);
    expect(wrapped32, ['Exchange within 7 days with', 'bill.']);
    expect(wrapped32.every((l) => l.length <= 32), isTrue);

    const item = PosItem(
      id: 'i1',
      sku: 'SKU-1',
      name: 'Basmati Rice 5kg',
      sellingPricePaise: 50000,
      mrpPaise: 55000,
      wholesalePaise: 45000,
      gstBps: 500,
      onHand: 10,
      trackStock: true,
      isAvailable: true,
    );
    const totals = CartTotals(
      subtotalPaise: 50000,
      manualDiscountPaise: 0,
      couponDiscountPaise: 0,
      loyaltyDiscountPaise: 0,
      taxablePaise: 47619,
      taxPaise: 2381,
      roundOffPaise: 0,
      grandTotalPaise: 50000,
    );

    // 56mm (32 cols) provisional slip uses 32-char separators
    final bytes56 = PosPrinterService.buildOfflineProvisionalSlipEscPos(
      storeName: 'Metro Mart',
      provisionalNumber: 'OFF-56',
      dateTimeLabel: '15 Dec',
      cashierName: 'Riya',
      lines: const [PosCartLine(item: item, qty: 1, unitPricePaise: 50000)],
      totals: totals,
      paymentSummary: 'UPI',
      paperMm: 56,
    );
    final text56 = utf8.decode(bytes56, allowMalformed: true);
    expect(text56, contains('-' * 32));
    expect(text56, isNot(contains('-' * 33)));
    expect(text56, contains('OFFLINE PROVISIONAL SLIP'));
    expect(text56, contains('Rs.500.00'));

    // 112mm (64 cols) provisional slip uses 64-char separators
    final bytes112 = PosPrinterService.buildOfflineProvisionalSlipEscPos(
      storeName: 'Metro Mart',
      provisionalNumber: 'OFF-112',
      dateTimeLabel: '15 Dec',
      cashierName: 'Riya',
      lines: const [PosCartLine(item: item, qty: 1, unitPricePaise: 50000)],
      totals: totals,
      paymentSummary: 'CASH',
      paperMm: 112,
    );
    final text112 = utf8.decode(bytes112, allowMalformed: true);
    expect(text112, contains('-' * 64));
    expect(text112, contains('PROVISIONAL - NOT A TAX INVOICE'));
    expect(
      bytes112.sublist(bytes112.length - PosPrinterService.feedAndCut.length),
      PosPrinterService.feedAndCut,
    );
  });

  test('Store Display DTOs parse extended PosOrderLine, PosUnifiedOrder, CloudPrinterDto, PrintJobDto & DeliveryDriverDto', () {
    final line = PosOrderLine.fromJson({
      'id': 'line-101',
      'store_item_id': 'item-1',
      'sku': 'MLK-1L',
      'bin_code': 'A-04-B',
      'name': 'Organic Whole Milk 1L',
      'qty': 2,
      'unit_price_paise': 9000,
      'total_paise': 18000,
      'pick_result': 'substituted',
      'picked_qty': 2,
      'substitute_item_id': 'item-2',
      'substitute_name': 'A2 Farm Milk 1L',
      'pick_note': 'Approved by customer',
      'department_id': 'dept-cold',
      'department_name': 'Cold Storage',
      'counter_name': 'Cold Room',
    });
    expect(line.id, 'line-101');
    expect(line.storeItemId, 'item-1');
    expect(line.sku, 'MLK-1L');
    expect(line.binCode, 'A-04-B');
    expect(line.pickResult, 'substituted');
    expect(line.isSubstituted, isTrue);
    expect(line.pickedQty, 2.0);
    expect(line.substituteItemId, 'item-2');
    expect(line.substituteName, 'A2 Farm Milk 1L');
    expect(line.pickNote, 'Approved by customer');
    expect(line.departmentId, 'dept-cold');
    expect(line.counterName, 'Cold Room');

    final order = PosUnifiedOrder.fromJson({
      'id': 'ord-901',
      'number': 'ORD-2026-901',
      'token_display': '0042',
      'store_id': 'store-retail',
      'allocated_store_id': 'wh-central',
      'selling_store_name': 'Indiranagar Retail',
      'channel': 'online',
      'source': 'web',
      'show_kiosk_pickup': true,
      'fulfillment': 'delivery',
      'status': 'partner_assigned',
      'packing_status': 'ready',
      'payment_method': 'upi',
      'payment_status': 'paid',
      'customer_name': 'Priya Nair',
      'customer_phone': '+919800012345',
      'address_snapshot': {
        'address': '42 MG Road',
        'landmark': 'Near Metro',
        'city': 'Bengaluru',
        'pincode': '560001',
      },
      'delivery_status': 'assigned',
      'delivery_staff_id': 'drv-1',
      'delivery_staff_name': 'Rohan Kumar',
      'delivery_staff_phone': '+919811122233',
      'delivery_slot_label': '5 PM – 7 PM',
      'order_notes': 'Ring bell twice',
      'estimated_delivery_date': '2026-12-16',
      'estimated_delivery_label': 'Est: 16 Dec',
      'estimated_delivery_note': 'Fragile glass bottle',
      'dispatched_at': '2026-12-15T14:00:00Z',
      'delivered_at': null,
      'updated_at': '2026-12-15T14:05:00Z',
      'created_at': '2026-12-15T13:30:00Z',
      'total_paise': 18000,
      'departments': [
        {'id': 'dept-cold', 'name': 'Cold Storage', 'counter_name': 'Cold Room'},
      ],
      'lines': [
        {
          'id': 'line-101',
          'name': 'Organic Whole Milk 1L',
          'qty': 2,
          'unit_price_paise': 9000,
          'total_paise': 18000,
          'department_id': 'dept-cold',
        },
      ],
    });
    expect(order.tokenDisplay, '42');
    expect(order.storeId, 'store-retail');
    expect(order.allocatedStoreId, 'wh-central');
    expect(order.sellingStoreName, 'Indiranagar Retail');
    expect(order.source, 'web');
    expect(order.showKioskPickup, isTrue);
    expect(order.isPrepaidPaid, isTrue);
    expect(order.isCod, isFalse);
    expect(order.deliveryStatus, 'assigned');
    expect(order.deliveryStaffId, 'drv-1');
    expect(order.deliveryStaffName, 'Rohan Kumar');
    expect(order.deliveryStaffPhone, '+919811122233');
    expect(order.deliverySlotLabel, '5 PM – 7 PM');
    expect(order.orderNotes, 'Ring bell twice');
    expect(order.estimatedDeliveryDate, '2026-12-16');
    expect(order.estimatedDeliveryLabel, 'Est: 16 Dec');
    expect(order.estimatedDeliveryNote, 'Fragile glass bottle');
    expect(order.dispatchedAt, '2026-12-15T14:00:00Z');
    expect(order.updatedAt, '2026-12-15T14:05:00Z');
    expect(order.fullAddress, '42 MG Road, Near Metro, Bengaluru, 560001');
    expect(order.departments.length, 1);

    final dept = WarehouseDepartmentDto.fromJson({
      'id': 'dept-dry',
      'name': 'Dry Goods',
      'counter_name': 'Dry Counter',
      'code': 'DRY',
      'sort_order': 1,
      'is_active': true,
      'is_default': true,
    });
    expect(dept.displayName, 'Dry Counter');

    final printerOnline = CloudPrinterDto.fromJson({
      'id': 'pr-1',
      'name': 'Cold Storage Thermal',
      'transport': 'agent',
      'driver': 'escpos',
      'status': 'online',
      'last_heartbeat_at': '2026-12-15T14:10:00Z',
      'assigned_departments': [
        {'id': 'dept-cold', 'name': 'Cold Storage', 'counter_name': 'Cold Room'},
      ],
      'backup_departments': [
        {'id': 'dept-dry', 'name': 'Dry Goods', 'counter_name': 'Dry Counter'},
      ],
    });
    expect(printerOnline.isOnline, isTrue);
    expect(printerOnline.assignedDepartments.length, 1);
    expect(printerOnline.backupDepartments.length, 1);
    expect(printerOnline.backupDepartments.first.displayName, 'Dry Counter');

    // Never-heartbeated agent printer must be treated as offline (USER-05 parity)
    final printerNeverConnected = CloudPrinterDto.fromJson({
      'id': 'pr-2',
      'name': 'Unpaired Agent Printer',
      'transport': 'agent',
      'driver': 'escpos',
      'status': 'online',
      'last_heartbeat_at': null,
    });
    expect(printerNeverConnected.isOnline, isFalse);

    final job = PrintJobDto.fromJson({
      'id': 'pj-1',
      'kind': 'receipt',
      'order_id': 'ord-901',
      'printer_id': 'pr-1',
      'status': 'failed',
      'purpose': 'store_copy',
      'failure_reason': 'USB cable disconnected',
      'created_at': '2026-12-15T14:12:00Z',
      'command_plan': {
        'metadata': {
          'copy_type': 'store_copy',
          'sds_alert': 'Department printer offline — rerouted to backup printer',
          'failover_from_printer_name': 'Dry Primary',
        },
      },
    });
    expect(job.isFailed, isTrue);
    expect(job.copyType, 'store_copy');
    expect(job.formattedPurpose, 'Packing Slip');
    expect(job.errorMessage, 'USB cable disconnected');
    expect(job.hasSdsAlert, isTrue);
    expect(job.sdsAlert, contains('rerouted to backup printer'));
    expect(job.failoverFromPrinterName, 'Dry Primary');

    final driver = DeliveryDriverDto.fromJson({
      'id': 'drv-1',
      'display_name': 'Rohan Kumar',
      'phone': '+919811122233',
      'vehicle_type': 'Scooter',
      'vehicle_number': 'KA-01-AB-1234',
      'is_online': true,
      'active_orders_count': 2,
    });
    expect(driver.name, 'Rohan Kumar');
    expect(driver.initials, 'RK');
    expect(driver.activeOrdersCount, 2);
  });

  test('StoreDisplayLogic handles stages, online-only filtering, 12h window, department IDs & line scoping', () {
    final now = DateTime(2026, 12, 15, 16, 0);
    final recent20m = now.subtract(const Duration(minutes: 20)).toUtc().toIso8601String();
    final recent5m = now.subtract(const Duration(minutes: 5)).toUtc().toIso8601String();
    final old15h = now.subtract(const Duration(hours: 15)).toUtc().toIso8601String();

    PosUnifiedOrder mk({
      required String id,
      required String status,
      String channel = 'online',
      String fulfillment = 'delivery',
      String paymentMethod = 'upi',
      String paymentStatus = 'paid',
      String? createdAt,
      List<PosOrderLine> lines = const [],
    }) =>
        PosUnifiedOrder(
          id: id,
          number: 'ORD-$id',
          tokenDisplay: id,
          channel: channel,
          fulfillment: fulfillment,
          status: status,
          packingStatus: 'new',
          paymentMethod: paymentMethod,
          paymentStatus: paymentStatus,
          customerName: 'Customer $id',
          subtotalPaise: 10000,
          discountPaise: 0,
          deliveryFeePaise: 0,
          totalPaise: 10000,
          duePaise: 0,
          createdAt: createdAt ?? recent5m,
          lines: lines,
        );

    final depts = const [
      WarehouseDepartmentDto(id: 'd-dry', name: 'Dry', counterName: 'Dry Goods'),
      WarehouseDepartmentDto(id: 'd-cold', name: 'Cold', counterName: 'Cold Room'),
    ];

    final counterOrder = mk(id: 'c1', status: 'placed', channel: 'counter', fulfillment: 'counter');
    final kioskOrder = mk(id: 'k1', status: 'placed', channel: 'kiosk', fulfillment: 'pickup');
    final incomingCodUrgent = mk(
      id: 'o1',
      status: 'placed',
      paymentMethod: 'cod',
      paymentStatus: 'unpaid',
      createdAt: recent20m,
      lines: const [
        PosOrderLine(
          id: 'l1',
          name: 'Basmati Rice',
          sku: 'RICE-5K',
          binCode: 'B1',
          qty: 1,
          unitPricePaise: 5000,
          totalPaise: 5000,
          departmentId: 'd-dry',
        ),
        PosOrderLine(
          id: 'l2',
          name: 'Butter 500g',
          sku: 'BUT-500',
          binCode: 'C2',
          qty: 1,
          unitPricePaise: 5000,
          totalPaise: 5000,
          departmentId: 'd-cold',
        ),
      ],
    );
    final packingPrepaid = mk(
      id: 'o2',
      status: 'packing',
      lines: const [
        PosOrderLine(
          id: 'l3',
          name: 'Paneer 200g',
          qty: 2,
          unitPricePaise: 5000,
          totalPaise: 10000,
          departmentId: 'd-cold',
        ),
      ],
    );
    final readyAssigned = mk(id: 'o3', status: 'partner_assigned');
    final dispatchedRecent = mk(id: 'o4', status: 'out_for_delivery');
    final dispatchedOld = mk(id: 'o5', status: 'delivered', createdAt: old15h);
    final cancelled = mk(id: 'o6', status: 'cancelled');

    final all = [
      counterOrder,
      kioskOrder,
      incomingCodUrgent,
      packingPrepaid,
      readyAssigned,
      dispatchedRecent,
      dispatchedOld,
      cancelled,
    ];

    // Stage resolution
    expect(StoreDisplayLogic.resolveStage(incomingCodUrgent), StoreDisplayStage.incoming);
    expect(StoreDisplayLogic.resolveStage(packingPrepaid), StoreDisplayStage.packing);
    expect(StoreDisplayLogic.resolveStage(readyAssigned), StoreDisplayStage.ready);
    expect(StoreDisplayLogic.resolveStage(dispatchedRecent), StoreDisplayStage.dispatched);
    expect(StoreDisplayLogic.resolveStage(cancelled), StoreDisplayStage.ignored);

    // Online-only stripping: counter & cancelled ALWAYS stripped; kiosk hidden when flag off
    final onlineOnly = StoreDisplayLogic.filterChannelScoped(
      all,
      kioskPickupEnabled: false,
      channelScope: StoreDisplayChannelScope.all,
    );
    expect(onlineOnly.map((o) => o.id), ['o1', 'o2', 'o3', 'o4', 'o5']);

    // When kioskPickupEnabled is true, kiosk scope returns only kiosk orders
    final kioskOnly = StoreDisplayLogic.filterChannelScoped(
      all,
      kioskPickupEnabled: true,
      channelScope: StoreDisplayChannelScope.kiosk,
    );
    expect(kioskOnly.map((o) => o.id), ['k1']);

    // 12h window hides o5 (15h old) until showOlder=true
    final within12h = StoreDisplayLogic.filterTimeScoped(onlineOnly, showOlder: false, now: now);
    expect(within12h.map((o) => o.id), ['o1', 'o2', 'o3', 'o4']);
    final withOlder = StoreDisplayLogic.filterTimeScoped(onlineOnly, showOlder: true, now: now);
    expect(withOlder.map((o) => o.id), ['o1', 'o2', 'o3', 'o4', 'o5']);

    // Department counts by departmentId & line scoping
    final counts = StoreDisplayLogic.computeDepartmentCounts(within12h, depts);
    expect(counts['all'], 4);
    expect(counts['d-dry'], 1);
    expect(counts['d-cold'], 2);
    expect(StoreDisplayLogic.scopedLines(incomingCodUrgent, 'd-cold').map((l) => l.name), ['Butter 500g']);

    // Quick filters & search by SKU / Bin
    final urgentOnly = StoreDisplayLogic.filterVisible(
      within12h,
      departmentId: 'all',
      quickFilter: StoreDisplayQuickFilter.urgent,
      searchQuery: '',
      now: now,
    );
    expect(urgentOnly.map((o) => o.id), ['o1']);

    final binMatch = StoreDisplayLogic.filterVisible(
      within12h,
      departmentId: 'all',
      quickFilter: StoreDisplayQuickFilter.all,
      searchQuery: 'C2',
      now: now,
    );
    expect(binMatch.map((o) => o.id), ['o1']);
  });

  testWidgets('StoreDisplayScreen renders 4-col Warehouse board, dept scoping, optimistic pick rollback, driver assign & Printer EndDrawer', (tester) async {
    tester.view.physicalSize = const Size(1440, 920);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(() => tester.view.resetPhysicalSize());

    final fakeApi = _FakeStoreDisplayApiClient();
    final nowIso = DateTime.now().subtract(const Duration(minutes: 6)).toIso8601String();

    const warehouseSession = PosSession(
      baseUrl: 'http://127.0.0.1:8000',
      token: 'tok',
      tenantId: 't1',
      tenantName: 'SelfX Fresh',
      storeId: 'wh-1',
      storeName: 'Central Hub',
      locationRole: 'warehouse',
      isPairedTerminal: false,
      activeWorkspace: 'storeDisplay',
      user: PosUser(
        id: 'u1',
        name: 'Warehouse Mgr',
        email: 'wh@selfx.test',
        role: 'warehouse_manager',
        isOwner: false,
        permissions: ['orders.view', 'orders.manage', 'orders.pick', 'delivery.dispatch'],
      ),
    );

    final seededOrders = [
      PosUnifiedOrder(
        id: 'ord-inc',
        number: 'ORD-1001',
        tokenDisplay: '11',
        storeId: 'store-retail',
        allocatedStoreId: 'wh-1',
        sellingStoreName: 'Downtown Retail',
        channel: 'online',
        fulfillment: 'delivery',
        status: 'placed',
        packingStatus: 'new',
        paymentMethod: 'cod',
        paymentStatus: 'unpaid',
        customerName: 'Aarav Sharma',
        subtotalPaise: 25000,
        discountPaise: 0,
        deliveryFeePaise: 0,
        totalPaise: 25000,
        duePaise: 25000,
        createdAt: nowIso,
        lines: const [
          PosOrderLine(
            id: 'ln-1',
            name: 'Atta 5kg',
            sku: 'ATTA-5K',
            qty: 1,
            unitPricePaise: 25000,
            totalPaise: 25000,
            departmentId: 'dept-dry',
            counterName: 'Dry Goods',
          ),
        ],
      ),
      PosUnifiedOrder(
        id: 'ord-pack',
        number: 'ORD-1002',
        tokenDisplay: '12',
        channel: 'online',
        fulfillment: 'delivery',
        status: 'packing',
        packingStatus: 'packing',
        paymentMethod: 'upi',
        paymentStatus: 'paid',
        customerName: 'Neha Verma',
        subtotalPaise: 18000,
        discountPaise: 0,
        deliveryFeePaise: 0,
        totalPaise: 18000,
        duePaise: 0,
        createdAt: nowIso,
        lines: const [
          PosOrderLine(
            id: 'ln-2',
            name: 'Fresh Milk 1L',
            sku: 'MLK-1L',
            binCode: 'COLD-02',
            qty: 2,
            unitPricePaise: 9000,
            totalPaise: 18000,
            pickResult: 'pending',
            departmentId: 'dept-cold',
            counterName: 'Cold Storage',
          ),
        ],
      ),
      PosUnifiedOrder(
        id: 'ord-ready',
        number: 'ORD-1003',
        tokenDisplay: '13',
        channel: 'online',
        fulfillment: 'delivery',
        status: 'ready',
        packingStatus: 'ready',
        paymentMethod: 'upi',
        paymentStatus: 'paid',
        customerName: 'Kiran Rao',
        subtotalPaise: 32000,
        discountPaise: 0,
        deliveryFeePaise: 0,
        totalPaise: 32000,
        duePaise: 0,
        createdAt: nowIso,
        lines: const [
          PosOrderLine(
            id: 'ln-3',
            name: 'Olive Oil 1L',
            qty: 1,
            unitPricePaise: 32000,
            totalPaise: 32000,
            pickResult: 'picked',
            departmentId: 'dept-dry',
            counterName: 'Dry Goods',
          ),
        ],
      ),
      PosUnifiedOrder(
        id: 'ord-disp',
        number: 'ORD-1004',
        tokenDisplay: '14',
        channel: 'online',
        fulfillment: 'delivery',
        status: 'out_for_delivery',
        packingStatus: 'completed',
        paymentMethod: 'upi',
        paymentStatus: 'paid',
        customerName: 'Meera Iyer',
        deliveryStaffName: 'Vikram Rider',
        subtotalPaise: 15000,
        discountPaise: 0,
        deliveryFeePaise: 0,
        totalPaise: 15000,
        duePaise: 0,
        createdAt: nowIso,
        dispatchedAt: nowIso,
        lines: const [
          PosOrderLine(
            id: 'ln-4',
            name: 'Coffee Beans',
            qty: 1,
            unitPricePaise: 15000,
            totalPaise: 15000,
            departmentId: 'dept-dry',
          ),
        ],
      ),
    ];

    const seededDepts = [
      WarehouseDepartmentDto(id: 'dept-dry', name: 'Dry', counterName: 'Dry Goods'),
      WarehouseDepartmentDto(id: 'dept-cold', name: 'Cold', counterName: 'Cold Storage'),
    ];

    final seededPrinters = [
      CloudPrinterDto.fromJson({
        'id': 'pr-1',
        'name': 'Central Thermal 1',
        'transport': 'agent',
        'driver': 'escpos',
        'status': 'online',
        'last_heartbeat_at': nowIso,
        'assigned_departments': [
          {'id': 'dept-dry', 'name': 'Dry', 'counter_name': 'Dry Goods'},
        ],
        'backup_departments': [
          {'id': 'dept-cold', 'name': 'Cold', 'counter_name': 'Cold Storage'},
        ],
      }),
    ];

    final seededJobs = [
      PrintJobDto.fromJson({
        'id': 'job-fail-1',
        'kind': 'receipt',
        'order_id': 'ord-ready',
        'printer_id': 'pr-1',
        'status': 'failed',
        'purpose': 'store_copy',
        'failure_reason': 'Paper out',
        'created_at': nowIso,
        'command_plan': {
          'metadata': {
            'sds_alert': 'Department printer offline — rerouted to backup printer',
          },
        },
      }),
    ];

    fakeApi
      ..orders = List.of(seededOrders)
      ..departments = List.of(seededDepts)
      ..printers = List.of(seededPrinters)
      ..printJobs = List.of(seededJobs);

    await tester.pumpWidget(MaterialApp(
      theme: PosTheme.light(),
      home: StoreDisplayScreen(
        api: fakeApi,
        session: warehouseSession,
        printerConfig: const PosPrinterConfig(soundEnabled: false),
        onBackToWorkspaces: () {},
        onToggleTheme: () {},
        initialOrders: seededOrders,
        initialDepartments: seededDepts,
        initialPrinters: seededPrinters,
        initialPrintJobs: seededJobs,
        initialIsLocationScoped: true,
        autoLoad: false,
      ),
    ));
    await tester.pumpAndSettle();

    // Header: WAREHOUSE pill, locked warehouse badge, ZERO "POS Terminal" button, NO kiosk toggle on warehouse
    expect(find.text('WAREHOUSE'), findsOneWidget);
    expect(find.byKey(const ValueKey('sds-locked-location-badge')), findsOneWidget);
    expect(find.text('POS Terminal'), findsNothing);
    expect(find.byKey(const ValueKey('sds-kiosk-segmented')), findsNothing);

    // 4 Kanban Columns + cross-store badge + Packing SKU/Bin + Ready 3-btn print bar + Dispatched Recall
    expect(find.text('Incoming'), findsOneWidget);
    expect(find.text('Packing'), findsOneWidget);
    expect(find.text('Ready for Dispatch'), findsOneWidget);
    expect(find.text('Dispatched (Last 12h)'), findsOneWidget);
    expect(find.text('Sold by: Downtown Retail'), findsOneWidget);
    expect(find.text('COLD-02'), findsOneWidget);
    expect(find.text('0 / 1 items picked'), findsOneWidget);
    expect(find.text('Pack Slip'), findsOneWidget);
    expect(find.text('Invoice'), findsOneWidget);
    expect(find.text('Local Slip'), findsOneWidget);
    expect(find.text('Recall'), findsOneWidget);

    // Department tab scoping: tap Cold Storage -> only ORD-1002 remains visible!
    await tester.tap(find.byKey(const ValueKey('sds-dept-tab-dept-cold')));
    await tester.pumpAndSettle();
    expect(find.text('ORD-1002'), findsOneWidget);
    expect(find.text('ORD-1001'), findsNothing);

    // Switch back to All Depts
    await tester.tap(find.byKey(const ValueKey('sds-dept-tab-all')));
    await tester.pumpAndSettle();
    expect(find.text('ORD-1001'), findsOneWidget);

    // Optimistic line pick + rollback when pickOrderLine throws
    fakeApi.failNextPick = true;
    await tester.tap(find.text('Fresh Milk 1L'));
    await tester.pumpAndSettle();
    expect(fakeApi.pickCalls.length, 1);
    expect(find.text('0 / 1 items picked'), findsOneWidget); // rolled back cleanly

    // Succeeding line pick persists 1 / 1 items picked
    fakeApi.failNextPick = false;
    await tester.tap(find.text('Fresh Milk 1L'));
    await tester.pumpAndSettle();
    expect(fakeApi.pickCalls.length, 2);
    expect(find.text('1 / 1 items picked'), findsOneWidget);

    // OOS / Sub modal opens cleanly from Packing card
    await tester.tap(find.text('OOS / Sub'));
    await tester.pumpAndSettle();
    expect(find.text('Item Pick Exception'), findsOneWidget);
    expect(find.text('Out of Stock'), findsOneWidget);
    expect(find.text('Substitute'), findsOneWidget);
    expect(find.text('Damaged'), findsOneWidget);
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();

    // Est. Delivery modal opens cleanly from Delivery card
    await tester.tap(find.text('Est. Delivery').first);
    await tester.pumpAndSettle();
    expect(find.text('Estimated Delivery Date'), findsOneWidget);
    expect(find.text('Save Estimate'), findsOneWidget);
    await tester.tap(find.text('Save Estimate'));
    await tester.pumpAndSettle();
    expect(fakeApi.estDeliveryUpdates.length, 1);

    // Reject presets modal opens cleanly from Incoming card
    await tester.tap(find.text('Reject'));
    await tester.pumpAndSettle();
    expect(find.text('Items out of stock'), findsWidgets);
    expect(find.text('Duplicate order'), findsOneWidget);
    expect(find.text('Keep Order'), findsOneWidget);
    await tester.tap(find.text('Keep Order'));
    await tester.pumpAndSettle();

    // Assign Driver flow on Col 3 Ready card -> transitions to partner_assigned with Driver badge
    await tester.tap(find.text('Assign Driver'));
    await tester.pumpAndSettle();
    expect(find.text('Assign Delivery Driver'), findsOneWidget);
    expect(find.text('Suresh Rider'), findsOneWidget);
    await tester.tap(find.text('Suresh Rider'));
    await tester.pumpAndSettle();
    expect(fakeApi.assignedDriverIds, ['drv-99']);
    expect(find.text('Hand Over to Driver'), findsOneWidget);
    expect(find.text('Change Driver'), findsOneWidget);

    // Grid View Toggle shows stage filter pills
    await tester.tap(find.byKey(const ValueKey('sds-view-toggle')));
    await tester.pumpAndSettle();
    expect(find.textContaining('New ('), findsOneWidget);
    expect(find.textContaining('Done ('), findsOneWidget);

    // Open Printer Status EndDrawer -> verify failover banner, primary + backup depts, Test Print & Retry
    await tester.tap(find.byKey(const ValueKey('sds-printer-status-pill')));
    await tester.pumpAndSettle();
    expect(find.text('Warehouse Printers & Queue'), findsOneWidget);
    expect(find.byKey(const ValueKey('sds-failover-banner')), findsOneWidget);
    expect(find.text('Backup: Cold Storage'), findsOneWidget);
    await tester.tap(find.text('Test Print'));
    await tester.pumpAndSettle();
    expect(fakeApi.testPrintedIds, ['pr-1']);
    await tester.tap(find.text('Retry'));
    await tester.pumpAndSettle();
    expect(fakeApi.retriedJobIds, ['job-fail-1']);
  });

  testWidgets('StoreDisplayScreen shows Retail Kiosk segmented pill ONLY when !isWarehouse && showKioskPickup', (tester) async {
    tester.view.physicalSize = const Size(1280, 820);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(() => tester.view.resetPhysicalSize());

    final fakeApi = _FakeStoreDisplayApiClient();
    final nowIso = DateTime.now().subtract(const Duration(minutes: 4)).toIso8601String();

    const retailSession = PosSession(
      baseUrl: 'http://127.0.0.1:8000',
      token: 'tok',
      tenantId: 't1',
      tenantName: 'SelfX Fresh',
      storeId: 'st-1',
      storeName: 'MG Road Store',
      locationRole: 'store',
      isPairedTerminal: false,
      activeWorkspace: 'storeDisplay',
      user: PosUser(
        id: 'u2',
        name: 'Store Lead',
        email: 'lead@selfx.test',
        role: 'manager',
        isOwner: true,
        permissions: ['*'],
      ),
    );

    final retailOrders = [
      PosUnifiedOrder(
        id: 'k-ord-1',
        number: 'KSK-501',
        tokenDisplay: '5',
        channel: 'kiosk',
        source: 'kiosk',
        showKioskPickup: true,
        fulfillment: 'pickup',
        status: 'placed',
        packingStatus: 'new',
        paymentMethod: 'upi',
        paymentStatus: 'paid',
        customerName: 'Kiosk Guest',
        subtotalPaise: 12000,
        discountPaise: 0,
        deliveryFeePaise: 0,
        totalPaise: 12000,
        duePaise: 0,
        createdAt: nowIso,
        lines: const [
          PosOrderLine(id: 'kl-1', name: 'Cold Brew', qty: 1, unitPricePaise: 12000, totalPaise: 12000),
        ],
      ),
    ];

    await tester.pumpWidget(MaterialApp(
      theme: PosTheme.light(),
      home: StoreDisplayScreen(
        api: fakeApi,
        session: retailSession,
        printerConfig: const PosPrinterConfig(soundEnabled: false),
        onBackToWorkspaces: () {},
        onToggleTheme: () {},
        initialOrders: retailOrders,
        initialStores: const [
          PosStore(id: 'st-1', name: 'MG Road Store', code: 'MGR', showKioskPickup: true),
          PosStore(id: 'wh-1', name: 'Central Hub', code: 'WH1', locationRole: 'warehouse'),
        ],
        autoLoad: false,
      ),
    ));
    await tester.pumpAndSettle();

    expect(find.text('RETAIL STORE'), findsOneWidget);
    expect(find.byKey(const ValueKey('sds-location-switcher')), findsOneWidget);
    expect(find.byKey(const ValueKey('sds-kiosk-segmented')), findsOneWidget);
    expect(find.text('KSK-501'), findsOneWidget);
  });
}

class _FakeStoreDisplayApiClient extends PosApiClient {
  _FakeStoreDisplayApiClient() : super(baseUrl: 'http://127.0.0.1:8000', token: 'tok');

  bool failNextPick = false;
  List<PosUnifiedOrder> orders = [];
  List<WarehouseDepartmentDto> departments = [];
  List<CloudPrinterDto> printers = [];
  List<PrintJobDto> printJobs = [];

  final List<String> pickCalls = [];
  final List<String> assignedDriverIds = [];
  final List<String> testPrintedIds = [];
  final List<String> retriedJobIds = [];
  final List<String> estDeliveryUpdates = [];

  @override
  Future<Map<String, dynamic>> pickOrderLine(
    String orderId,
    String lineId, {
    required String status,
    double? pickedQty,
    String? substituteItemId,
    String? substituteName,
    String? note,
  }) async {
    pickCalls.add('$orderId:$lineId:$status');
    if (failNextPick) {
      throw const PosApiException('Simulated pick error');
    }
    orders = orders.map((o) {
      if (o.id != orderId) return o;
      return o.copyWith(
        lines: o.lines
            .map((l) => l.id == lineId
                ? l.copyWith(pickResult: status, pickedQty: pickedQty ?? l.qty)
                : l)
            .toList(),
      );
    }).toList();
    return {'id': lineId, 'pick_result': status};
  }

  @override
  Future<Map<String, dynamic>> updateEstimatedDelivery(
    String orderId, {
    required String date,
    String? note,
    bool notifyCustomer = true,
  }) async {
    estDeliveryUpdates.add('$orderId:$date');
    return {
      'id': orderId,
      'estimated_delivery_date': date,
      'estimated_delivery_label': 'Est: $date',
    };
  }

  @override
  Future<List<DeliveryDriverDto>> fetchDeliveryDrivers() async => const [
        DeliveryDriverDto(
          id: 'drv-99',
          name: 'Suresh Rider',
          phone: '+919900011223',
          vehicleType: 'Bike',
          vehicleNumber: 'KA-05-XY-9876',
          isOnline: true,
          activeOrdersCount: 1,
        ),
      ];

  @override
  Future<Map<String, dynamic>> assignDeliveryDriver(
    String orderId, {
    required String staffId,
    String? staffName,
    String? staffPhone,
  }) async {
    assignedDriverIds.add(staffId);
    orders = orders
        .map((o) => o.id == orderId
            ? o.copyWith(
                status: 'partner_assigned',
                deliveryStatus: 'assigned',
                deliveryStaffId: staffId,
                deliveryStaffName: staffName,
                deliveryStaffPhone: staffPhone,
              )
            : o)
        .toList();
    return {'order_id': orderId, 'staff_id': staffId};
  }

  @override
  Future<void> testPrint(String printerId, {String? storeId}) async {
    testPrintedIds.add(printerId);
  }

  @override
  Future<void> retryPrintJob(
    String jobId, {
    String? storeId,
    PrintJobDto? fallbackJob,
  }) async {
    retriedJobIds.add(jobId);
  }

  @override
  Future<List<PrintJobDto>> fetchPrintJobs(String storeId, {int limit = 10}) async =>
      List.of(printJobs);

  @override
  Future<List<PosUnifiedOrder>> fetchStoreDisplayOrders(
    String storeId, {
    bool includeOlder = false,
  }) async =>
      List.of(orders);

  @override
  Future<List<WarehouseDepartmentDto>> fetchWarehouseDepartments(String storeId) async =>
      List.of(departments);

  @override
  Future<List<CloudPrinterDto>> fetchPrinters(String storeId) async => List.of(printers);
}

class _FakeAckApiClient extends PosApiClient {
  _FakeAckApiClient() : super(baseUrl: 'http://127.0.0.1:8000', token: 'tok');

  final List<({String jobId, String status, String? failureReason})> acks = [];

  @override
  Future<void> ackPrintJob(
    String jobId, {
    String status = 'printed',
    String? failureReason,
  }) async {
    acks.add((jobId: jobId, status: status, failureReason: failureReason));
  }
}

class _FakePinApiClient extends PosApiClient {
  _FakePinApiClient() : super(baseUrl: 'http://127.0.0.1:8000', token: 'old-tok');

  String? lastSubmittedPin;

  @override
  Future<Map<String, dynamic>> staffPinLogin({
    required String pin,
    String? storeId,
    String? terminalId,
  }) async {
    lastSubmittedPin = pin;
    return {
      'token': 'new-cashier-token',
      'user': {
        'id': 'u2',
        'name': 'Arjun',
        'email': 'arjun@metro.test',
        'role': 'cashier',
        'is_owner': false,
        'permissions': ['pos.sell'],
      },
    };
  }
}
