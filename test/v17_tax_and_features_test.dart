import 'dart:convert';
import 'dart:typed_data';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pos_app/core/formatters.dart';
import 'package:pos_app/core/models.dart';
import 'package:pos_app/core/theme.dart';
import 'package:pos_app/data/pos_api_client.dart';
import 'package:pos_app/features/admin/pos_administration_screen.dart';
import 'package:pos_app/features/display/customer_display_screen.dart';
import 'package:pos_app/features/orders/orders_sheet.dart';
import 'package:pos_app/features/pos/checkout_modal.dart';
import 'package:pos_app/services/cfd_service.dart';
import 'package:pos_app/services/printer_service.dart';

class _StubAdapter implements HttpClientAdapter {
  final ResponseBody Function(RequestOptions options) handler;
  _StubAdapter(this.handler);

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async =>
      handler(options);

  @override
  void close({bool force = false}) {}
}

PosApiClient _mockApi(
  ResponseBody Function(RequestOptions options) handler,
) {
  final dio = Dio(BaseOptions(
    baseUrl: 'http://127.0.0.1:8000/api/v1',
    headers: const {'Accept': 'application/json'},
  ));
  dio.httpClientAdapter = _StubAdapter(handler);
  return PosApiClient(
    baseUrl: 'http://127.0.0.1:8000',
    token: 'tok-v17',
    storeId: 'store-1',
    dio: dio,
  );
}

PosItem _item({
  String id = 'item-1',
  String sku = 'SKU-1',
  String name = 'Filter Coffee 250g',
  int pricePaise = 10000,
  int gstBps = 1800,
  int cessBps = 0,
}) =>
    PosItem(
      id: id,
      sku: sku,
      name: name,
      sellingPricePaise: pricePaise,
      mrpPaise: pricePaise,
      wholesalePaise: pricePaise,
      gstBps: gstBps,
      cessBps: cessBps,
      onHand: 50,
      trackStock: true,
      isAvailable: true,
    );

PosSession _session({
  Map<String, bool> businessFeatures = const {},
  bool isPairedTerminal = false,
  bool isOwner = true,
  List<String> permissions = const ['*'],
}) =>
    PosSession(
      baseUrl: 'http://127.0.0.1:8000',
      token: 'tok-v17',
      tenantId: 'ten-1',
      tenantName: 'SelfX Retail',
      storeId: 'store-1',
      storeName: 'Main Branch',
      isPairedTerminal: isPairedTerminal,
      user: PosUser(
        id: 'u-1',
        name: 'Store Manager',
        email: 'mgr@selfx.test',
        role: isOwner ? 'owner' : 'manager',
        isOwner: isOwner,
        permissions: permissions,
      ),
      businessFeatures: businessFeatures,
    );

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('v17 Gap 1 — PosStore & GlobalTaxRate parsing', () {
    test('PosStore.fromJson parses top-level and nested tax_config fields with backward-compatible defaults', () {
      // 1. Default behavior when fields are absent
      final defaultStore = PosStore.fromJson(const {
        'id': 's-default',
        'name': 'Default Branch',
        'code': 'DEF',
      });
      expect(defaultStore.taxEnabled, isTrue);
      expect(defaultStore.taxScope, 'per_product');
      expect(defaultStore.globalTaxRates, isEmpty);
      expect(defaultStore.defaultGstBps, 0);

      // 2. Top-level pos-bootstrap shape
      final bootstrapStore = PosStore.fromJson(const {
        'id': 's-global',
        'name': 'Global Tax Store',
        'code': 'GLB',
        'gst_pricing_mode': 'exclusive',
        'tax_enabled': true,
        'tax_scope': 'global',
        'default_gst_bps': 500,
        'global_tax_rates': [
          {'name': 'CGST', 'rate_bps': 900, 'rate_percent': 9.0, 'mode': 'exclusive'},
          {'name': 'SGST', 'rate_percent': 9.0, 'mode': 'inherit'},
        ],
      });
      expect(bootstrapStore.taxEnabled, isTrue);
      expect(bootstrapStore.taxScope, 'global');
      expect(bootstrapStore.defaultGstBps, 500);
      expect(bootstrapStore.globalTaxRates.length, 2);
      expect(bootstrapStore.globalTaxRates[0].name, 'CGST');
      expect(bootstrapStore.globalTaxRates[0].rateBps, 900);
      expect(bootstrapStore.globalTaxRates[0].ratePercent, 9.0);
      expect(bootstrapStore.globalTaxRates[0].mode, 'exclusive');
      expect(bootstrapStore.globalTaxRates[1].name, 'SGST');
      expect(bootstrapStore.globalTaxRates[1].rateBps, 900);
      expect(bootstrapStore.globalTaxRates[1].mode, 'inherit');

      // Round-trip toJson & copyWith
      final roundTripped = PosStore.fromJson(bootstrapStore.toJson());
      expect(roundTripped.taxEnabled, isTrue);
      expect(roundTripped.taxScope, 'global');
      expect(roundTripped.defaultGstBps, 500);
      expect(roundTripped.globalTaxRates.length, 2);

      final taxDisabledCopy = roundTripped.copyWith(taxEnabled: false);
      expect(taxDisabledCopy.taxEnabled, isFalse);
      expect(taxDisabledCopy.taxScope, 'global');

      // 3. Nested tax_config shape
      final nestedStore = PosStore.fromJson(const {
        'id': 's-nested',
        'name': 'Tax Free Store',
        'code': 'TF',
        'tax_config': {
          'tax_enabled': false,
          'tax_scope': 'global',
          'global_tax_rates': [
            {'name': 'VAT', 'rate_bps': 500, 'mode': 'included'},
          ],
        },
      });
      expect(nestedStore.taxEnabled, isFalse);
      expect(nestedStore.taxScope, 'global');
      expect(nestedStore.globalTaxRates.length, 1);
      expect(nestedStore.globalTaxRates.first.isIncluded, isTrue);
    });
  });

  group('v17 Gap 1 — PosCalculator.compute tax parity', () {
    test('taxEnabled=false zeroes all taxes, clears breakdown, and applies optional rounding', () {
      final line = PosCartLine(
        item: _item(pricePaise: 12345, gstBps: 1800, cessBps: 500),
        qty: 1,
        unitPricePaise: 12345,
      );

      final exact = PosCalculator.compute(
        lines: [line],
        manualDiscountPaise: 345, // discounted subtotal = 12000
        couponDiscountPaise: 0,
        loyaltyDiscountPaise: 0,
        taxInclusive: false,
        roundToRupee: false,
        taxEnabled: false,
        taxScope: 'global',
        globalTaxRates: const [
          GlobalTaxRate(name: 'CGST', rateBps: 900, mode: 'exclusive'),
          GlobalTaxRate(name: 'SGST', rateBps: 900, mode: 'exclusive'),
        ],
      );

      expect(exact.taxEnabled, isFalse);
      expect(exact.taxPaise, 0);
      expect(exact.cgstPaise, 0);
      expect(exact.sgstPaise, 0);
      expect(exact.igstPaise, 0);
      expect(exact.cessPaise, 0);
      expect(exact.taxBreakdown, isEmpty);
      expect(exact.taxablePaise, 12000);
      expect(exact.grandTotalPaise, 12000);

      // Verify roundToRupee still applies cleanly when taxEnabled=false
      final rounded = PosCalculator.compute(
        lines: [line],
        manualDiscountPaise: 0,
        couponDiscountPaise: 0,
        loyaltyDiscountPaise: 0,
        taxInclusive: true,
        roundToRupee: true,
        taxEnabled: false,
      );
      expect(rounded.taxPaise, 0);
      expect(rounded.grandTotalPaise, 12300);
      expect(rounded.roundOffPaise, -45);
    });

    test('taxScope=global inclusive CGST+SGST extracts tax symmetrically & populates breakdown', () {
      // Exact divisible MRP: ₹118.00 with 9% CGST + 9% SGST included -> ₹100 taxable + ₹9 + ₹9
      final lineExact = PosCartLine(
        item: _item(pricePaise: 11800, gstBps: 0), // product 0% overridden by global rates!
        qty: 1,
        unitPricePaise: 11800,
      );
      final totalsExact = PosCalculator.compute(
        lines: [lineExact],
        manualDiscountPaise: 0,
        couponDiscountPaise: 0,
        loyaltyDiscountPaise: 0,
        taxInclusive: true,
        roundToRupee: false,
        taxEnabled: true,
        taxScope: 'global',
        globalTaxRates: const [
          GlobalTaxRate(name: 'CGST', rateBps: 900, mode: 'included'),
          GlobalTaxRate(name: 'SGST', rateBps: 900, mode: 'included'),
        ],
      );

      expect(totalsExact.taxEnabled, isTrue);
      expect(totalsExact.taxScope, 'global');
      expect(totalsExact.taxablePaise, 10000);
      expect(totalsExact.cgstPaise, 900);
      expect(totalsExact.sgstPaise, 900);
      expect(totalsExact.taxPaise, 1800);
      expect(totalsExact.grandTotalPaise, 11800);
      expect(totalsExact.taxBreakdown.length, 2);
      expect(totalsExact.taxBreakdown[0].name, 'CGST');
      expect(totalsExact.taxBreakdown[0].amountPaise, 900);
      expect(totalsExact.taxBreakdown[1].name, 'SGST');
      expect(totalsExact.taxBreakdown[1].amountPaise, 900);

      // Odd-paise MRP ₹100.00 -> Decision D5 symmetric CGST == SGST and taxable + tax == 10000
      final lineOdd = PosCartLine(
        item: _item(pricePaise: 10000, gstBps: 500),
        qty: 1,
        unitPricePaise: 10000,
      );
      final totalsOdd = PosCalculator.compute(
        lines: [lineOdd],
        manualDiscountPaise: 0,
        couponDiscountPaise: 0,
        loyaltyDiscountPaise: 0,
        taxInclusive: true,
        roundToRupee: false,
        taxEnabled: true,
        taxScope: 'global',
        globalTaxRates: const [
          GlobalTaxRate(name: 'CGST', rateBps: 900, mode: 'inclusive'),
          GlobalTaxRate(name: 'SGST', rateBps: 900, mode: 'inclusive'),
        ],
      );

      expect(totalsOdd.cgstPaise, totalsOdd.sgstPaise);
      expect(totalsOdd.cgstPaise, 763);
      expect(totalsOdd.sgstPaise, 763);
      expect(totalsOdd.taxPaise, 1526);
      expect(totalsOdd.taxablePaise + totalsOdd.taxPaise, 10000);
      expect(totalsOdd.grandTotalPaise, 10000);
    });

    test('taxScope=global exclusive CGST+SGST + Cess & inherit mode adds tax on top of taxable', () {
      final line = PosCartLine(
        item: _item(pricePaise: 10000, gstBps: 500),
        qty: 2,
        unitPricePaise: 10000,
      );

      final totals = PosCalculator.compute(
        lines: [line],
        manualDiscountPaise: 0,
        couponDiscountPaise: 0,
        loyaltyDiscountPaise: 0,
        taxInclusive: false,
        roundToRupee: false,
        taxEnabled: true,
        taxScope: 'global',
        globalTaxRates: const [
          GlobalTaxRate(name: 'CGST', rateBps: 900, mode: 'inherit'),
          GlobalTaxRate(name: 'SGST', rateBps: 900, mode: 'exclusive'),
          GlobalTaxRate(name: 'Cess', rateBps: 100, mode: 'exclusive'),
        ],
      );

      expect(totals.taxablePaise, 20000);
      expect(totals.cgstPaise, 1800);
      expect(totals.sgstPaise, 1800);
      expect(totals.taxPaise, 3600);
      expect(totals.cessPaise, 200);
      expect(totals.grandTotalPaise, 23800);
      expect(totals.taxBreakdown.length, 3);
      expect(totals.taxBreakdown.map((b) => '${b.name}:${b.amountPaise}:${b.mode}').toList(), [
        'CGST:1800:exclusive',
        'SGST:1800:exclusive',
        'Cess:200:exclusive',
      ]);
    });

    test('taxScope=per_product preserves exact per-item gstBps and cessBps logic', () {
      final lineA = PosCartLine(
        item: _item(id: 'a', pricePaise: 10500, gstBps: 500),
        qty: 1,
        unitPricePaise: 10500,
      );
      final lineB = PosCartLine(
        item: _item(id: 'b', pricePaise: 10000, gstBps: 1800, cessBps: 200),
        qty: 1,
        unitPricePaise: 10000,
      );

      final totals = PosCalculator.compute(
        lines: [lineA, lineB],
        manualDiscountPaise: 0,
        couponDiscountPaise: 0,
        loyaltyDiscountPaise: 0,
        taxInclusive: false,
        roundToRupee: false,
        taxEnabled: true,
        taxScope: 'per_product',
        globalTaxRates: const [
          GlobalTaxRate(name: 'CGST', rateBps: 900, mode: 'exclusive'),
        ],
      );

      expect(totals.taxScope, 'per_product');
      expect(totals.taxablePaise, 20500);
      // 5% of 10500 = 525; 18% of 10000 = 1800 -> total GST = 2325; 2% cess of 10000 = 200
      expect(totals.taxPaise, 2325);
      expect(totals.cessPaise, 200);
      expect(totals.grandTotalPaise, 23025);
      expect(totals.taxBreakdown, isEmpty);
    });
  });

  group('v17 Gap 1 — Server-compiled ESC/POS & offline provisional slip printing', () {
    test('buildOfflineProvisionalSlipEscPos produces valid ASCII Rs. provisional slip with cut', () {
      final line = PosCartLine(item: _item(pricePaise: 10000), qty: 1, unitPricePaise: 10000);

      final slipBytes = PosPrinterService.buildOfflineProvisionalSlipEscPos(
        storeName: 'SelfX Retail',
        provisionalNumber: 'OFF-C1-0042',
        dateTimeLabel: '25 Dec 10:15',
        cashierName: 'Riya',
        customerName: 'Aarav',
        lines: [line],
        totals: const CartTotals(
          subtotalPaise: 10000,
          manualDiscountPaise: 500,
          couponDiscountPaise: 0,
          loyaltyDiscountPaise: 0,
          taxablePaise: 9500,
          taxPaise: 0,
          roundOffPaise: 0,
          grandTotalPaise: 9500,
          taxEnabled: false,
        ),
        paymentSummary: 'CASH',
        paperMm: 80,
      );
      final slipText = ascii.decode(slipBytes, allowInvalid: true);
      expect(slipBytes.sublist(0, 2), PosPrinterService.escInit);
      expect(
        slipBytes.sublist(slipBytes.length - PosPrinterService.feedAndCut.length),
        PosPrinterService.feedAndCut,
      );
      expect(slipText, contains('OFFLINE PROVISIONAL SLIP'));
      expect(slipText, contains('PROVISIONAL - NOT A TAX INVOICE'));
      expect(slipText, contains('Ref: OFF-C1-0042'));
      expect(slipText, contains('Discount'));
      expect(slipText, contains('-Rs.5.00'));
      expect(slipText, contains('Rs.95.00'));
      expect(slipText.contains('₹'), isFalse);
    });

    test('completeSale, compilePrintJobs & ackPrintJob use unified client_print_mode without legacy skip flag', () async {
      final captured = <({String path, Map<String, dynamic> body})>[];
      final sampleSlipB64 = base64Encode([
        ...PosPrinterService.escInit,
        ...ascii.encode('TAX INVOICE\n'),
        ...PosPrinterService.feedAndCut,
      ]);

      final api = _mockApi((opts) {
        final body = opts.data is Map
            ? Map<String, dynamic>.from(opts.data as Map)
            : <String, dynamic>{};
        captured.add((path: opts.path, body: body));
        if (opts.path.endsWith('/sales')) {
          return ResponseBody.fromString(
            jsonEncode({
              'data': {
                'id': 'sale-99',
                'number': 'INV-99',
                'print_jobs': [
                  {
                    'id': 'pj-1',
                    'kind': 'receipt',
                    'purpose': 'customer_receipt',
                    'sequence': 1,
                    'status': 'claimed',
                    'cut': 'partial',
                    'drawer': true,
                    'command_plan': {
                      'format': 'escpos',
                      'data': sampleSlipB64,
                    },
                  },
                ],
              },
            }),
            201,
            headers: {
              Headers.contentTypeHeader: ['application/json'],
            },
          );
        }
        if (opts.path.endsWith('/print-jobs')) {
          return ResponseBody.fromString(
            jsonEncode({
              'data': {
                'jobs': [
                  {
                    'id': 'pj-2',
                    'kind': 'receipt',
                    'purpose': 'reprint',
                    'sequence': 1,
                    'cut': 'partial',
                    'drawer': false,
                    'command_plan': {
                      'format': 'escpos',
                      'data': sampleSlipB64,
                    },
                  },
                ],
              },
            }),
            201,
            headers: {
              Headers.contentTypeHeader: ['application/json'],
            },
          );
        }
        return ResponseBody.fromString(
          jsonEncode({'data': {'id': 'pj-1', 'status': 'printed'}}),
          200,
          headers: {
            Headers.contentTypeHeader: ['application/json'],
          },
        );
      });

      final saleRes = await api.completeSale(
        'store-1',
        {'client_uuid': 'uuid-99'},
        clientPrintMode: 'direct_local',
        agentId: 'pos-app-android',
        paperWidthMm: 80,
      );
      final saleJobs = ServerPrintJob.listFromResponse(saleRes['print_jobs']);
      expect(saleJobs.length, 1);
      expect(saleJobs.single.id, 'pj-1');
      expect(saleJobs.single.drawer, isTrue);
      expect(captured[0].body['client_print_mode'], 'direct_local');
      expect(captured[0].body['agent_id'], 'pos-app-android');
      expect(captured[0].body['paper_width_mm'], 80);
      expect(captured[0].body.containsKey('skip_cloud_customer_receipt'), isFalse);

      final compiled = await api.compilePrintJobs(
        storeId: 'store-1',
        saleId: 'sale-99',
        copyType: 'all',
        purpose: 'reprint',
        clientPrintMode: 'cloud_agent',
        agentId: 'pos-app-android',
        paperWidthMm: 58,
      );
      expect(compiled.length, 1);
      expect(compiled.single.id, 'pj-2');
      expect(captured[1].body['client_print_mode'], 'cloud_agent');
      expect(captured[1].body['paper_width_mm'], 58);

      await api.ackPrintJob('pj-1', status: 'printed');
      expect(captured[2].path, '/print-jobs/pj-1/ack');
      expect(captured[2].body['status'], 'printed');
    });
  });

  group('v17 Gap 2 — business_features, workspaces & 403 feature.disabled', () {
    test('PosSession parses business_features and defaults missing keys to true', () {
      final s = PosSession.fromJson(const {
        'base_url': 'http://127.0.0.1:8000',
        'token': 'tok-1',
        'tenant_id': 't1',
        'tenant_name': 'SelfX',
        'store_id': 's1',
        'store_name': 'Main',
        'is_paired_terminal': false,
        'user': {
          'id': 'u1',
          'name': 'Owner',
          'email': 'o@t.com',
          'role': 'owner',
          'is_owner': true,
          'permissions': ['*'],
        },
        'business_features': {
          'pos.offline_sales': false,
          'orders.store_display': false,
          'orders.returns': true,
        },
      });

      expect(s.isFeatureEnabled('pos.offline_sales'), isFalse);
      expect(s.isFeatureEnabled('orders.store_display'), isFalse);
      expect(s.isFeatureEnabled('orders.returns'), isTrue);
      expect(s.isFeatureEnabled('unmentioned.feature'), isTrue);

      final roundTripped = PosSession.fromJson(s.toJson());
      expect(roundTripped.isFeatureEnabled('pos.offline_sales'), isFalse);
      expect(roundTripped.isFeatureEnabled('orders.store_display'), isFalse);
    });

    test('allowedWorkspacesFor excludes storeDisplay when orders.store_display is disabled', () {
      const owner = PosUser(
        id: 'u1',
        name: 'Owner',
        email: 'o@t.com',
        role: 'owner',
        isOwner: true,
        permissions: ['*'],
      );

      final withFeature = allowedWorkspacesFor(
        owner,
        businessFeatures: const {'orders.store_display': true},
      );
      expect(
        withFeature.any((w) => w.kind == PosWorkspaceKind.storeDisplay),
        isTrue,
      );

      final withoutFeature = allowedWorkspacesFor(
        owner,
        businessFeatures: const {'orders.store_display': false},
      );
      expect(
        withoutFeature.any((w) => w.kind == PosWorkspaceKind.storeDisplay),
        isFalse,
      );
    });

    test('PosApiException.isFeatureDisabled matches ONLY 403 + feature.disabled', () {
      const disabled = PosApiException(
        'Disabled by admin',
        code: 'feature.disabled',
        statusCode: 403,
      );
      const other403 = PosApiException(
        'Forbidden',
        code: 'auth.forbidden',
        statusCode: 403,
      );
      const wrongStatus = PosApiException(
        'Disabled',
        code: 'feature.disabled',
        statusCode: 400,
      );

      expect(disabled.isFeatureDisabled, isTrue);
      expect(other403.isFeatureDisabled, isFalse);
      expect(wrongStatus.isFeatureDisabled, isFalse);
    });

    testWidgets('CustomerDisplayScreen hides tax row when taxEnabled=false and labels Global tax', (tester) async {
      tester.view.physicalSize = const Size(1280, 800);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(() => tester.view.resetPhysicalSize());

      PosCfdService.instance.payload.value = const CfdPayload(
        storeName: 'Tax-Free Mart',
        subtotalPaise: 10000,
        taxPaise: 0,
        totalPaise: 10000,
        status: 'scanning',
        taxEnabled: false,
        items: [
          CfdLineItem(
            id: '1',
            name: 'Notebook',
            sku: 'NB-1',
            unitPricePaise: 10000,
            qty: 1,
            lineTotalPaise: 10000,
          ),
        ],
      );

      await tester.pumpWidget(MaterialApp(
        theme: PosTheme.light(),
        home: const CustomerDisplayScreen(),
      ));
      await tester.pumpAndSettle();

      expect(find.text('Taxes (GST)'), findsNothing);
      expect(find.text('Taxes (Global)'), findsNothing);

      // Now switch to Global tax with breakdown
      PosCfdService.instance.payload.value = const CfdPayload(
        storeName: 'Global Tax Mart',
        subtotalPaise: 10000,
        taxPaise: 1800,
        totalPaise: 11800,
        status: 'scanning',
        taxEnabled: true,
        taxScope: 'global',
        taxBreakdown: [
          PosTaxBreakdownLine(
            name: 'CGST',
            rateBps: 900,
            amountPaise: 900,
            mode: 'exclusive',
          ),
          PosTaxBreakdownLine(
            name: 'SGST',
            rateBps: 900,
            amountPaise: 900,
            mode: 'exclusive',
          ),
        ],
      );
      await tester.pumpAndSettle();

      expect(find.text('CGST (9%) · Global'), findsOneWidget);
      expect(find.text('SGST (9%) · Global'), findsOneWidget);
    });

    testWidgets('OrdersAndSalesSheet hides Return & Credit Note button when orders.returns=false', (tester) async {
      final api = _mockApi((opts) {
        return ResponseBody.fromString(
          jsonEncode({
            'data': [
              {
                'id': 'ord-1',
                'sale_id': 'sale-1',
                'number': 'POS-1001',
                'channel': 'counter',
                'fulfillment': 'counter',
                'status': 'completed',
                'packing_status': 'packed',
                'payment_method': 'cash',
                'payment_status': 'paid',
                'customer_name': 'Walk-in',
                'subtotal_paise': 10000,
                'discount_paise': 0,
                'delivery_fee_paise': 0,
                'total_paise': 10000,
                'due_paise': 0,
                'created_at': '2026-12-25T10:00:00Z',
                'lines': [],
              },
            ],
          }),
          200,
          headers: {Headers.contentTypeHeader: ['application/json']},
        );
      });

      await tester.pumpWidget(MaterialApp(
        theme: PosTheme.light(),
        home: OrdersAndSalesSheet(
          api: api,
          session: _session(businessFeatures: const {'orders.returns': false}),
          printerConfig: const PosPrinterConfig(),
          heldCarts: const [],
          offlineQueue: const [],
          onResumeHeldCart: (_) {},
          onDeleteHeldCart: (_) {},
          onRetryOfflineSync: () async {},
          asDrawer: false,
        ),
      ));
      await tester.pumpAndSettle();

      expect(find.byIcon(Icons.assignment_return_outlined), findsNothing);
    });

    testWidgets('PosAdministrationScreen does not mislabel 403 feature.disabled as paired-terminal auth error and hides Returns label', (tester) async {
      final api = _mockApi((opts) {
        if (opts.path.contains('/billing/subscription')) {
          return ResponseBody.fromString(
            jsonEncode({
              'error': {
                'code': 'feature.disabled',
                'message': 'Subscription billing is disabled for this workspace.',
              },
            }),
            403,
            headers: {Headers.contentTypeHeader: ['application/json']},
          );
        }
        return ResponseBody.fromString(
          jsonEncode({'data': {}}),
          200,
          headers: {Headers.contentTypeHeader: ['application/json']},
        );
      });

      await tester.pumpWidget(MaterialApp(
        theme: PosTheme.light(),
        home: PosAdministrationScreen(
          api: api,
          session: _session(
            isPairedTerminal: false,
            businessFeatures: const {'orders.returns': false},
          ),
          printerConfig: const PosPrinterConfig(),
          onCatalogUpdated: () async {},
          onRetryOfflineSync: () async {},
        ),
      ));
      await tester.pumpAndSettle();

      // Must NOT mislabel feature.disabled as a paired-terminal auth elevation prompt!
      expect(find.byKey(const ValueKey('admin-elevation-banner')), findsNothing);
      expect(find.text('Subscription billing is disabled for this workspace.'), findsOneWidget);
      // Tile title reflects orders.returns=false
      expect(find.text('Orders & Returns'), findsNothing);
      expect(find.text('Orders'), findsOneWidget);
    });

    testWidgets('PosCheckoutModal surfaces 403 feature.disabled cleanly on gift card lookup', (tester) async {
      tester.view.physicalSize = const Size(1024, 768);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(() => tester.view.resetPhysicalSize());

      final api = _mockApi((opts) {
        if (opts.path.contains('/gift-cards/lookup')) {
          return ResponseBody.fromString(
            jsonEncode({
              'error': {
                'code': 'feature.disabled',
                'message': 'Gift cards are disabled by platform administration.',
              },
            }),
            403,
            headers: {Headers.contentTypeHeader: ['application/json']},
          );
        }
        return ResponseBody.fromString(
          jsonEncode({'data': {}}),
          200,
          headers: {Headers.contentTypeHeader: ['application/json']},
        );
      });

      await tester.pumpWidget(MaterialApp(
        theme: PosTheme.light(),
        home: Scaffold(
          body: PosCheckoutModal(
            api: api,
            session: _session(),
            totals: const CartTotals(
              subtotalPaise: 10000,
              manualDiscountPaise: 0,
              couponDiscountPaise: 0,
              loyaltyDiscountPaise: 0,
              taxablePaise: 10000,
              taxPaise: 0,
              roundOffPaise: 0,
              grandTotalPaise: 10000,
            ),
            customer: null,
            isOnline: true,
            defaultAutoPrint: false,
            activePaymentGateways: const [],
            tenderFlags: const PosTenderFlags(giftVoucherEnabled: true),
          ),
        ),
      ));
      await tester.pumpAndSettle();

      // Tap Gift Card tender card, enter code, tap Check
      await tester.tap(find.text('Gift Card'));
      await tester.pumpAndSettle();

      await tester.enterText(
        find.byKey(const ValueKey('checkout-gc-code-input')),
        'GIFT-123',
      );
      await tester.tap(find.byKey(const ValueKey('checkout-gc-lookup-btn')));
      await tester.pumpAndSettle();

      expect(
        find.text('Gift cards are disabled by platform administration.'),
        findsOneWidget,
      );
    });
  });
}
