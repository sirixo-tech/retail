import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pos_app/core/formatters.dart';
import 'package:pos_app/core/models.dart';
import 'package:pos_app/core/theme.dart';
import 'package:pos_app/data/pos_api_client.dart';
import 'package:pos_app/features/admin/pos_administration_screen.dart';
import 'package:pos_app/features/auth/pin_lock_dialog.dart';
import 'package:pos_app/features/pos/checkout_modal.dart';
import 'package:pos_app/features/printing/device_status_modal.dart';
import 'package:pos_app/features/printing/printers_sheet.dart';
import 'package:pos_app/features/reports/print_report_modal.dart';
import 'package:pos_app/features/settings/appearance_modal.dart';
import 'package:shared_preferences/shared_preferences.dart';

PosSession _mockSession({
  bool isPairedTerminal = false,
  bool isOwner = true,
  List<String> permissions = const ['*'],
}) {
  return PosSession(
    baseUrl: 'http://127.0.0.1:8000',
    token: 'tok-test-123',
    tenantId: 'ten-1',
    tenantName: 'SelfX Fresh Mart',
    storeId: 'store-1',
    storeName: 'Indiranagar Flagship',
    terminalId: isPairedTerminal ? 'term-1' : null,
    terminalName: isPairedTerminal ? 'Counter 1' : null,
    terminalCode: isPairedTerminal ? 'T1' : null,
    isPairedTerminal: isPairedTerminal,
    user: PosUser(
      id: 'user-1',
      name: isOwner ? 'Aarav Owner' : 'Counter Cashier',
      email: 'owner@selfx.test',
      role: isOwner ? 'owner' : 'cashier',
      isOwner: isOwner,
      permissions: permissions,
    ),
  );
}

PosItem _sampleItem({
  String id = 'item-1',
  String sku = 'SKU-001',
  String name = 'Basmati Rice 5kg',
  int sellingPricePaise = 100000,
  int gstBps = 1800,
  int cessBps = 0,
  double onHand = 10,
  bool trackStock = true,
  bool isAvailable = true,
}) {
  return PosItem(
    id: id,
    sku: sku,
    name: name,
    sellingPricePaise: sellingPricePaise,
    mrpPaise: sellingPricePaise,
    wholesalePaise: sellingPricePaise,
    gstBps: gstBps,
    cessBps: cessBps,
    onHand: onHand,
    trackStock: trackStock,
    isAvailable: isAvailable,
  );
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('Track P4-C — Financial & Cart Integrity', () {
    test('No double-discount: discount_paise sends manual discount ONLY (never coupon or loyalty) & wires shipping_paise without tip_paise', () {
      final line = PosCartLine(
        item: _sampleItem(sellingPricePaise: 100000, gstBps: 500),
        qty: 1,
        unitPricePaise: 100000,
      );
      final totals = PosCalculator.compute(
        lines: [line],
        manualDiscountPaise: 5000, // ₹50 manual cashier discount
        couponDiscountPaise: 10000, // ₹100 promo coupon
        loyaltyDiscountPaise: 2000, // ₹20 loyalty redemption (20 pts)
        taxInclusive: true,
        roundToRupee: true,
        shippingPaise: 4000, // ₹40 delivery fee
      );

      final payload = PosSalePayloadBuilder.build(
        clientUuid: 'uuid-1',
        provisionalNumber: 'OFF-T1-20261218-0001',
        rungUpAtIso: '2026-12-18T10:00:00Z',
        cashTenderPaise: totals.grandTotalPaise,
        totals: totals,
        lines: [line],
        payments: [
          {'method': 'cash', 'amount_paise': totals.grandTotalPaise},
        ],
        terminalId: 'term-1',
        customerId: 'cust-1',
        appliedCoupon: const PosAppliedCoupon(
          couponId: 'cpn-1',
          code: 'SAVE100',
          discountPaise: 10000,
          description: 'Flat ₹100 off',
        ),
        loyaltyPointsApplied: 20,
      );

      // CRITICAL: discount_paise MUST strictly equal manualDiscountPaise (₹50 = 5000),
      // NEVER totalDiscountPaise (17000) which would double-count coupon & loyalty on backend!
      expect(payload['discount_paise'], 5000);
      expect(payload['discount_reason'], 'Counter discount');
      expect(payload['coupon_code'], 'SAVE100');
      expect(payload['loyalty_points'], 20);
      expect(payload['shipping_paise'], 4000);
      expect(payload.containsKey('tip_paise'), isFalse);

      // When manual discount is 0 but coupon + loyalty are active, discount_paise MUST be 0
      final couponOnlyTotals = PosCalculator.compute(
        lines: [line],
        manualDiscountPaise: 0,
        couponDiscountPaise: 10000,
        loyaltyDiscountPaise: 2000,
        taxInclusive: true,
        roundToRupee: true,
        shippingPaise: 0,
      );
      final couponOnlyPayload = PosSalePayloadBuilder.build(
        clientUuid: 'uuid-2',
        provisionalNumber: 'OFF-T1-20261218-0002',
        rungUpAtIso: '2026-12-18T10:05:00Z',
        cashTenderPaise: couponOnlyTotals.grandTotalPaise,
        totals: couponOnlyTotals,
        lines: [line],
        payments: [
          {'method': 'cash', 'amount_paise': couponOnlyTotals.grandTotalPaise},
        ],
        appliedCoupon: const PosAppliedCoupon(
          couponId: 'cpn-1',
          code: 'SAVE100',
          discountPaise: 10000,
          description: 'Flat ₹100 off',
        ),
        loyaltyPointsApplied: 20,
      );
      expect(couponOnlyPayload['discount_paise'], 0);
      expect(couponOnlyPayload.containsKey('discount_reason'), isFalse);
      expect(couponOnlyPayload['coupon_code'], 'SAVE100');
      expect(couponOnlyPayload['loyalty_points'], 20);
    });

    test('Shipping wired, Tax % removed, GST cess & FLOW-18 post-tax loyalty match CompleteCashSale.php', () {
      // Exclusive GST 18% + Cess 12% item priced at ₹1,000 (100000 paise)
      // Commercial discount = ₹100 manual + ₹100 coupon = ₹200 pre-tax => taxable = ₹800 (80000)
      // GST = 18% of 80000 = 14400
      // Cess = 12% of 80000 = 9600
      // Post-tax total = 80000 + 14400 + 9600 = 104000
      // Loyalty (post-tax credit!) = ₹40 (4000) => net after loyalty = 100000
      // Shipping = ₹50 (5000) => grandTotal = 105000 (₹1,050)
      final line = PosCartLine(
        item: _sampleItem(sellingPricePaise: 100000, gstBps: 1800, cessBps: 1200),
        qty: 1,
        unitPricePaise: 100000,
      );
      final totals = PosCalculator.compute(
        lines: [line],
        manualDiscountPaise: 10000,
        couponDiscountPaise: 10000,
        loyaltyDiscountPaise: 4000,
        taxInclusive: false,
        roundToRupee: true,
        shippingPaise: 5000,
      );

      expect(totals.subtotalPaise, 100000);
      expect(totals.commercialDiscountPaise, 20000);
      expect(totals.taxablePaise, 80000);
      expect(totals.taxPaise, 14400);
      expect(totals.cessPaise, 9600);
      expect(totals.loyaltyDiscountPaise, 4000);
      expect(totals.shippingPaise, 5000);
      expect(totals.grandTotalPaise, 105000);
    });

    test('Inclusive GST + Cess extracts BOTH GST and Cess inside MRP matching OrderTaxCalculator::splitAmount()', () {
      // Inclusive MRP ₹130 (13000 paise) with 18% GST (1800 bps) + 12% Cess (1200 bps) = 30% combined
      // Taxable = round(13000 * 10000 / 13000) = 10000 (₹100.00)
      // Cess = round(10000 * 1200 / 10000) = 1200 (₹12.00)
      // GST = 13000 - 10000 - 1200 = 1800 (₹18.00)
      // Grand total MUST remain ₹130.00 (13000 paise), never stacking Cess on top of MRP!
      final line = PosCartLine(
        item: _sampleItem(sellingPricePaise: 13000, gstBps: 1800, cessBps: 1200),
        qty: 1,
        unitPricePaise: 13000,
      );
      final totals = PosCalculator.compute(
        lines: [line],
        manualDiscountPaise: 0,
        couponDiscountPaise: 0,
        loyaltyDiscountPaise: 0,
        taxInclusive: true,
        roundToRupee: false,
      );

      expect(totals.taxablePaise, 10000);
      expect(totals.cessPaise, 1200);
      expect(totals.taxPaise, 1800);
      expect(totals.grandTotalPaise, 13000);
    });

    test('Negative stock display formatting never renders raw "-13 in stock"', () {
      final neg = PosFormat.stockDisplay(-13, trackStock: true, isAvailable: true);
      expect(neg.isOutOfStock, isTrue);
      expect(neg.isNegative, isTrue);
      expect(neg.label, 'Out of stock');
      expect(neg.label.contains('-13'), isFalse);
      expect(neg.negativeHint, '(-13)');
      expect(neg.managerTooltip, contains('-13'));

      final zero = PosFormat.stockDisplay(0, trackStock: true, isAvailable: true);
      expect(zero.isOutOfStock, isTrue);
      expect(zero.isNegative, isFalse);
      expect(zero.label, 'Out of stock');
      expect(zero.negativeHint, isNull);

      final positive = PosFormat.stockDisplay(25, trackStock: true, isAvailable: true);
      expect(positive.isOutOfStock, isFalse);
      expect(positive.label, '25 in stock');

      final untracked = PosFormat.stockDisplay(-5, trackStock: false, isAvailable: true);
      expect(untracked.isOutOfStock, isFalse);
      expect(untracked.label, 'In stock');
    });
  });

  group('Track P4-C — Checkout Safety & Balances', () {
    testWidgets('Checkout blocks short-cash tender, blocks non-cash split overpayment, handles empty gateways & shows loyalty points balance', (tester) async {
      tester.view.physicalSize = const Size(1280, 900);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);

      const totals = CartTotals(
        subtotalPaise: 20000,
        manualDiscountPaise: 0,
        couponDiscountPaise: 0,
        loyaltyDiscountPaise: 0,
        taxablePaise: 19048,
        taxPaise: 952,
        shippingPaise: 0,
        roundOffPaise: 0,
        grandTotalPaise: 20000,
      );
      const customer = PosCustomer(
        id: 'cust-1',
        name: 'Meera Iyer',
        phone: '+919876543210',
        loyaltyPoints: 85,
      );

      final api = PosApiClient(baseUrl: 'http://127.0.0.1:8000', token: 'tok');
      await tester.pumpWidget(MaterialApp(
        theme: PosTheme.light(),
        home: Scaffold(
          body: PosCheckoutModal(
            api: api,
            session: _mockSession(),
            totals: totals,
            customer: customer,
            isOnline: false, // Offline!
            defaultAutoPrint: false,
            activePaymentGateways: const [], // Empty gateways — must NOT crash!
            tenderFlags: const PosTenderFlags(),
          ),
        ),
      ));
      await tester.pumpAndSettle();

      // Zero restaurant Tip UI, no pay-later credit card, no Customer Wallet
      expect(find.textContaining('Tip'), findsNothing);
      expect(find.textContaining('Pay later'), findsNothing);
      expect(find.text('Wallet'), findsNothing);

      // Customer live loyalty points visible
      expect(find.byKey(const ValueKey('checkout-customer-balances')), findsOneWidget);
      expect(find.text('Meera Iyer'), findsOneWidget);
      expect(find.text('Points'), findsOneWidget);
      expect(find.text('85 pts'), findsOneWidget);

      // Short cash: enter ₹50 on ₹200 due -> shortfall error + Complete button disabled
      final completeBtnFinder = find.byKey(const ValueKey('checkout-complete-btn'));
      expect(completeBtnFinder, findsOneWidget);
      expect(tester.widget<ElevatedButton>(completeBtnFinder).onPressed, isNotNull);

      final receivedField = find.byType(TextField).first;
      await tester.enterText(receivedField, '50');
      await tester.pumpAndSettle();

      expect(find.textContaining('short by'), findsOneWidget);
      expect(tester.widget<ElevatedButton>(completeBtnFinder).onPressed, isNull);

      // Enter exact ₹200 -> button re-enabled
      await tester.enterText(receivedField, '200');
      await tester.pumpAndSettle();
      expect(tester.widget<ElevatedButton>(completeBtnFinder).onPressed, isNotNull);

      // Switch to Split Tender and test non-cash overpayment blocking
      await tester.tap(find.text('Split Tender (Multi-Pay)'));
      await tester.pumpAndSettle();

      // Row 0 is cash, Row 1 is upi. Switch Row 0 dropdown to card so both are non-cash.
      final dropdowns = find.byType(DropdownButton<String>);
      expect(dropdowns, findsNWidgets(2));
      await tester.tap(dropdowns.first);
      await tester.pumpAndSettle();
      await tester.tap(find.text('CARD').last);
      await tester.pumpAndSettle();

      final splitFields = find.byType(TextField);
      await tester.enterText(splitFields.at(0), '150');
      await tester.enterText(splitFields.at(1), '100'); // Total ₹250 non-cash > ₹200 due
      await tester.pumpAndSettle();

      expect(find.textContaining('exceeds Amount Due'), findsOneWidget);
      expect(tester.widget<ElevatedButton>(completeBtnFinder).onPressed, isNull);
    });
  });

  group('Track P4-C — Hard Lock Screen, Security & Appearance', () {
    testWidgets('Hard-Lock CashierPinLockDialog is non-dismissible and unlocks with matching local PIN', (tester) async {
      SharedPreferences.setMockInitialValues({});
      final sec = PosSecurityConfig(
        autoLockEnabled: true,
        autoLockMinutes: 3,
        hasPin: true,
        localPinHash: PosSecurityConfig.hashPin('2468'),
      );
      await PosSecurityStore.save('store-1', 'term-1', sec);
      final restored = await PosSecurityStore.load('store-1', 'term-1');
      expect(restored.autoLockEnabled, isTrue);
      expect(restored.autoLockMinutes, 3);
      expect(restored.matchesLocalPin('2468'), isTrue);
      expect(restored.matchesLocalPin('1111'), isFalse);

      var unlocked = false;
      final api = PosApiClient(baseUrl: 'http://127.0.0.1:9', token: 'tok');

      await tester.pumpWidget(MaterialApp(
        theme: PosTheme.light(),
        home: Builder(
          builder: (ctx) => Scaffold(
            body: ElevatedButton(
              onPressed: () {
                CashierPinLockDialog.showHardLock(
                  context: ctx,
                  api: api,
                  session: _mockSession(isPairedTerminal: true),
                  securityConfig: restored,
                  onSwitched: (_, _) {},
                  onUnlockedSameUser: () => unlocked = true,
                );
              },
              child: const Text('Lock Now'),
            ),
          ),
        ),
      ));

      await tester.tap(find.text('Lock Now'));
      await tester.pumpAndSettle();

      expect(find.text('Terminal Locked'), findsOneWidget);
      // Close button MUST be hidden on hard lock
      expect(find.byIcon(Icons.close_rounded), findsNothing);
      // PopScope must block back navigation
      final popScope = tester.widget<PopScope>(find.byType(PopScope));
      expect(popScope.canPop, isFalse);

      // Tapping outside barrier must NOT dismiss hard lock
      await tester.tapAt(const Offset(5, 5));
      await tester.pumpAndSettle();
      expect(find.text('Terminal Locked'), findsOneWidget);

      // Enter the 4-digit local PIN -> falls back to local SHA-256 hash when offline and unlocks cleanly
      for (final d in ['2', '4', '6', '8']) {
        await tester.tap(find.text(d));
        await tester.pump();
      }
      await tester.pumpAndSettle();
      expect(unlocked, isTrue);
      expect(find.text('Terminal Locked'), findsNothing);
    });

    test('PosApiException.isPinRequired accurately detects HTTP 401 auth.pin_required for auto-retry', () {
      const pinReq = PosApiException(
        'Supervisor PIN required for high discount',
        statusCode: 401,
        code: 'auth.pin_required',
      );
      const expiredTok = PosApiException(
        'Unauthenticated',
        statusCode: 401,
        code: 'auth.unauthenticated',
      );
      expect(pinReq.isPinRequired, isTrue);
      expect(expiredTok.isPinRequired, isFalse);
    });

    testWidgets('Appearance preferences (Theme + Left/Top Category Layout + 4 Product Card Styles) persist & emit live changes', (tester) async {
      SharedPreferences.setMockInitialValues({});
      tester.view.physicalSize = const Size(1280, 900);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);

      // 1. Round-trip persistence check for all enum combinations
      for (final style in PosProductCardStyle.values) {
        final cfg = PosAppearanceConfig(
          themePreference: PosThemePreference.dark,
          categoryLayout: PosCategoryLayout.top,
          productCardStyle: style,
        );
        await PosAppearanceStore.save(cfg);
        final loaded = await PosAppearanceStore.load();
        expect(loaded.themePreference, PosThemePreference.dark);
        expect(loaded.categoryLayout, PosCategoryLayout.top);
        expect(loaded.productCardStyle, style);
      }

      // 2. Interactive Appearance Modal UI test
      PosAppearanceConfig latest = const PosAppearanceConfig();
      await tester.pumpWidget(MaterialApp(
        theme: PosTheme.light(),
        home: Scaffold(
          body: PosAppearanceModal(
            initialConfig: latest,
            onChanged: (next) => latest = next,
          ),
        ),
      ));
      await tester.pumpAndSettle();

      expect(find.text('Appearance'), findsOneWidget);
      expect(find.text('Left'), findsOneWidget);
      expect(find.text('Top'), findsOneWidget);
      expect(find.text('Images'), findsOneWidget);
      expect(find.text('Color cards · no images'), findsOneWidget);
      expect(find.text('Compact color cards'), findsOneWidget);
      expect(find.text('Category images · color cards'), findsOneWidget);

      await tester.tap(find.byKey(const ValueKey('appearance-cat-layout-top')));
      await tester.pumpAndSettle();
      expect(latest.categoryLayout, PosCategoryLayout.top);

      await tester.ensureVisible(find.byKey(const ValueKey('appearance-card-style-compactColorCards')));
      await tester.tap(find.byKey(const ValueKey('appearance-card-style-compactColorCards')));
      await tester.pumpAndSettle();
      expect(latest.productCardStyle, PosProductCardStyle.compactColorCards);
    });
  });

  group('Track P4-C — Clean Printer Setup, System Status, Inline Calendar & Retail Administration', () {
    testWidgets('Printer Setup Popup shows USB / LAN / Bluetooth / Print Agent tabs with zero legacy bloat', (tester) async {
      tester.view.physicalSize = const Size(1280, 900);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);

      PosPrinterConfig? saved;
      final api = PosApiClient(baseUrl: 'http://127.0.0.1:9', token: 'tok');
      await tester.pumpWidget(MaterialApp(
        theme: PosTheme.light(),
        home: Scaffold(
          body: PrintersSettingsSheet(
            api: api,
            session: _mockSession(),
            config: const PosPrinterConfig(driver: 'usb'),
            onSaved: (cfg) => saved = cfg,
          ),
        ),
      ));
      await tester.pumpAndSettle();

      expect(find.text('Receipt printer'), findsWidgets);
      expect(find.text('USB / System'), findsOneWidget);
      expect(find.text('LAN'), findsOneWidget);
      expect(find.text('Bluetooth'), findsOneWidget);
      expect(find.text('Print Agent'), findsOneWidget);

      // STRICTLY ZERO legacy bloat
      expect(find.textContaining('Cloud Queue'), findsNothing);
      expect(find.textContaining('Browser Print'), findsNothing);
      expect(find.textContaining('Receipt Copies'), findsNothing);

      // Clean Retail Printing option cards
      expect(find.text('Printing on this device'), findsOneWidget);
      expect(find.text('Auto-print receipt on checkout'), findsOneWidget);
      expect(find.text('Auto-print on new online orders'), findsOneWidget);
      expect(find.text('Scan to print'), findsOneWidget);

      // Switching to the 4th Print Agent tab persists cloud_agent driver cleanly
      await tester.tap(find.byKey(const ValueKey('printer-tab-cloud_agent')));
      await tester.pumpAndSettle();
      expect(saved?.driver, 'cloud_agent');
      expect(saved?.clientPrintMode, 'cloud_agent');
    });

    testWidgets('System Status Popup (Image 5) & Print Report Inline Dropdown Calendar render cleanly', (tester) async {
      tester.view.physicalSize = const Size(1280, 900);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);

      final api = PosApiClient(baseUrl: 'http://127.0.0.1:8000', token: 'tok');

      await tester.pumpWidget(MaterialApp(
        theme: PosTheme.light(),
        home: Scaffold(
          body: DeviceStatusModal(
            api: api,
            session: _mockSession(),
            config: const PosPrinterConfig(driver: 'usb'),
            isOnline: true,
            tenderFlags: const PosTenderFlags(),
            onOpenPrinterSetup: () {},
            onOpenWeighingStation: () {},
            onOpenCustomerDisplay: () {},
          ),
        ),
      ));
      await tester.pumpAndSettle();

      expect(find.text('System Status'), findsOneWidget);
      expect(find.text('Internet'), findsOneWidget);
      expect(find.text('Printer'), findsOneWidget);
      expect(find.text('QR Display / Customer Screen'), findsOneWidget);
      expect(find.text('Barcode Scanner'), findsOneWidget);
      expect(find.text('Weighing Scale'), findsOneWidget);
      expect(find.text('Cash Drawer'), findsOneWidget);

      // PrintReportModal inline dropdown calendar popover
      await tester.pumpWidget(MaterialApp(
        theme: PosTheme.light(),
        home: Scaffold(
          body: PrintReportModal(
            api: api,
            session: _mockSession(),
            printerConfig: const PosPrinterConfig(driver: 'usb'),
          ),
        ),
      ));
      await tester.pumpAndSettle();

      expect(find.byKey(const ValueKey('report-inline-calendar-popover')), findsNothing);
      await tester.tap(find.byKey(const ValueKey('report-custom-range-chip')));
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('report-inline-calendar-popover')), findsOneWidget);
    });

    testWidgets('Retail Administration Screen (Image 6, Q4 = Option A) renders Store Hero, Manager Elevation & Retail Groups', (tester) async {
      tester.view.physicalSize = const Size(1280, 900);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);

      final api = PosApiClient(baseUrl: 'http://127.0.0.1:9', token: 'tok');
      await tester.pumpWidget(MaterialApp(
        theme: PosTheme.light(),
        home: PosAdministrationScreen(
          api: api,
          session: _mockSession(isPairedTerminal: true, isOwner: false, permissions: const ['pos.sell', 'catalog.view', 'orders.view', 'reports.view']),
          printerConfig: const PosPrinterConfig(driver: 'usb'),
          onCatalogUpdated: () async {},
          onRetryOfflineSync: () async {},
        ),
      ));
      await tester.pumpAndSettle();

      expect(find.text('Administration'), findsOneWidget);
      expect(find.textContaining('Indiranagar Flagship'), findsWidgets);
      expect(find.text('Unlock Manager Access'), findsWidgets);
      expect(find.text('STORE'), findsOneWidget);
      expect(find.text('CATALOG'), findsOneWidget);
      expect(find.text('OPERATIONS'), findsOneWidget);
      expect(find.text('Hours & Availability'), findsOneWidget);
      expect(find.text('Billing & Subscription'), findsOneWidget);
      expect(find.text('Discounts & Coupons'), findsOneWidget);
      expect(find.text('Products'), findsOneWidget);
      expect(find.text('Orders & Returns'), findsOneWidget);
      expect(find.text('Customers'), findsOneWidget);
    });

    test('extractSubscriptionPlanName safely handles String plan, nested Map plan, and plan_code', () {
      // Exact BillingController::present() payload where `plan` is a String
      expect(
        extractSubscriptionPlanName({
          'id': 'sub-1',
          'plan': 'Growth',
          'plan_code': 'growth',
          'status': 'active',
        }),
        'Growth',
      );
      expect(
        extractSubscriptionPlanName({
          'plan': {'name': 'Enterprise'},
        }),
        'Enterprise',
      );
      expect(
        extractSubscriptionPlanName({
          'plan_name': 'Starter Plus',
          'plan': 'Starter',
        }),
        'Starter Plus',
      );
      expect(extractSubscriptionPlanName({'plan_code': 'pro'}), 'pro');
      expect(extractSubscriptionPlanName(null), '');
    });
  });
}
