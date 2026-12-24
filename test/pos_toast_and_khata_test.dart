import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pos_app/core/models.dart';
import 'package:pos_app/core/pos_toast.dart';
import 'package:pos_app/core/theme.dart';
import 'package:pos_app/data/pos_api_client.dart';
import 'package:pos_app/features/admin/pos_administration_screen.dart';

class _FakeCustomersAdminApiClient extends PosApiClient {
  _FakeCustomersAdminApiClient({
    required this.customers,
  }) : super(baseUrl: 'http://127.0.0.1:8000', token: 'tok-test');

  final List<PosCustomer> customers;
  final List<String> searchedQueries = [];

  @override
  Future<Map<String, dynamic>> fetchSubscription() async => <String, dynamic>{
        'plan': 'Growth',
        'status': 'active',
      };

  @override
  Future<List<PosCustomer>> searchCustomers(String query) async {
    searchedQueries.add(query);
    final q = query.trim().toLowerCase();
    if (q.isEmpty) return customers;
    return customers
        .where((c) =>
            c.name.toLowerCase().contains(q) ||
            c.phone.toLowerCase().contains(q))
        .toList();
  }
}

PosSession _ownerSession() {
  return const PosSession(
    baseUrl: 'http://127.0.0.1:8000',
    token: 'tok-owner',
    tenantId: 'ten-1',
    tenantName: 'SelfX Fresh Mart',
    storeId: 'store-1',
    storeName: 'Indiranagar Flagship',
    isPairedTerminal: false,
    user: PosUser(
      id: 'user-owner',
      name: 'Aarav Owner',
      email: 'owner@selfx.test',
      role: 'owner',
      isOwner: true,
      permissions: ['*'],
    ),
  );
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() {
    PosToast.clearAll();
    PosToast.clock = DateTime.now;
  });

  tearDown(() {
    PosToast.clearAll();
    PosToast.clock = DateTime.now;
  });

  group('Track S3-POS #5 — Global Top-Right PosToast & PosToastHost', () {
    test('headless controller enforces default durations, empty guard, 350ms dedupe & stack cap of 5', () {
      var fakeNow = DateTime(2026, 12, 18, 12, 0, 0);
      PosToast.clock = () => fakeNow;

      expect(PosToast.defaultDurationFor(PosToastTone.success), const Duration(milliseconds: 4500));
      expect(PosToast.defaultDurationFor(PosToastTone.info), const Duration(milliseconds: 4500));
      expect(PosToast.defaultDurationFor(PosToastTone.warning), const Duration(milliseconds: 5000));
      expect(PosToast.defaultDurationFor(PosToastTone.error), const Duration(milliseconds: 5500));

      // Whitespace-only message is ignored
      expect(PosToast.success('   '), isEmpty);
      expect(PosToast.activeToasts, isEmpty);

      // Deduplication within 350ms
      final id1 = PosToast.success('Saved item');
      expect(id1, isNotEmpty);
      expect(PosToast.success('Saved item'), isEmpty);

      fakeNow = fakeNow.add(const Duration(milliseconds: 349));
      expect(PosToast.success('Saved item'), isEmpty);

      // Different tone is not deduplicated
      final errId = PosToast.error('Saved item');
      expect(errId, isNotEmpty);

      // After 350ms window, identical toast is accepted again
      fakeNow = fakeNow.add(const Duration(milliseconds: 360));
      final id2 = PosToast.error('Saved item');
      expect(id2, isNotEmpty);
      expect(PosToast.activeToasts.length, 3);

      // Stack cap of 5 evicts oldest
      PosToast.clearAll();
      for (var i = 1; i <= 7; i++) {
        PosToast.info('Notice #$i');
      }
      expect(PosToast.activeToasts.length, PosToast.maxStack);
      expect(
        PosToast.activeToasts.map((t) => t.message).toList(),
        ['Notice #3', 'Notice #4', 'Notice #5', 'Notice #6', 'Notice #7'],
      );
    });

    testWidgets('renders success/error/warning/info at top-right with icons, title & max width <= 390px', (tester) async {
      tester.view.physicalSize = const Size(1280, 800);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(() => tester.view.resetPhysicalSize());

      await tester.pumpWidget(
        MaterialApp(
          theme: PosTheme.light(),
          builder: (context, child) => Stack(
            children: [
              ?child,
              const PosToastHost(),
            ],
          ),
          home: const Scaffold(body: Center(child: Text('POS Workspace'))),
        ),
      );

      PosToast.success('Order completed');
      PosToast.error('Printer disconnected', title: 'Hardware Error');
      PosToast.warning('Low thermal paper');
      PosToast.info('Catalog synced');

      await tester.pump();
      await tester.pump(const Duration(milliseconds: 250));

      expect(find.text('Order completed'), findsOneWidget);
      expect(find.text('Hardware Error'), findsOneWidget);
      expect(find.text('Printer disconnected'), findsOneWidget);
      expect(find.text('Low thermal paper'), findsOneWidget);
      expect(find.text('Catalog synced'), findsOneWidget);

      expect(find.byIcon(Icons.check_rounded), findsOneWidget);
      expect(find.byIcon(Icons.error_outline_rounded), findsOneWidget);
      expect(find.byIcon(Icons.warning_amber_rounded), findsOneWidget);
      expect(find.byIcon(Icons.info_outline_rounded), findsOneWidget);

      final stackRect = tester.getRect(find.byKey(const ValueKey('pos-toast-stack')));
      expect(stackRect.top, closeTo(16.0, 1.0));
      expect(stackRect.right, closeTo(1280.0 - 16.0, 1.0));
      expect(stackRect.width, lessThanOrEqualTo(390.0));
    });

    testWidgets('deduplicates within 350ms, caps stack at 5, dismisses via X, and auto-dismisses with shrinking bar', (tester) async {
      tester.view.physicalSize = const Size(1280, 800);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(() => tester.view.resetPhysicalSize());

      await tester.pumpWidget(
        MaterialApp(
          theme: PosTheme.light(),
          builder: (context, child) => Stack(
            children: [
              ?child,
              const PosToastHost(),
            ],
          ),
          home: const Scaffold(body: SizedBox.expand()),
        ),
      );

      // 1. 350ms dedupe window inside live FakeAsync host
      PosToast.success('Bill printed');
      PosToast.success('Bill printed');
      await tester.pump();
      expect(find.text('Bill printed'), findsOneWidget);
      expect(PosToast.activeToasts.length, 1);

      await tester.pump(const Duration(milliseconds: 360));
      PosToast.success('Bill printed');
      await tester.pump();
      expect(find.text('Bill printed'), findsNWidgets(2));

      // 2. Stack cap at 5 evicts oldest
      PosToast.clearAll();
      await tester.pump();
      for (var i = 1; i <= 7; i++) {
        PosToast.info('Event $i', duration: const Duration(seconds: 6));
      }
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 250));
      expect(find.text('Event 1'), findsNothing);
      expect(find.text('Event 2'), findsNothing);
      expect(find.text('Event 3'), findsOneWidget);
      expect(find.text('Event 7'), findsOneWidget);
      expect(PosToast.activeToasts.length, 5);

      // 3. Manual X dismiss + animated countdown bar shrinking + auto-dismiss
      PosToast.clearAll();
      await tester.pump();
      final firstId = PosToast.success(
        'Dismiss me manually',
        duration: const Duration(milliseconds: 1200),
      );
      final secondId = PosToast.warning(
        'Auto dismiss me',
        duration: const Duration(milliseconds: 1200),
      );
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 250));

      expect(find.text('Dismiss me manually'), findsOneWidget);
      expect(find.text('Auto dismiss me'), findsOneWidget);

      // Tap X on first toast
      await tester.tap(find.byKey(ValueKey('pos-toast-dismiss-$firstId')));
      await tester.pump();
      expect(find.text('Dismiss me manually'), findsNothing);
      expect(find.text('Auto dismiss me'), findsOneWidget);

      // Progress bar shrinks from ~0.79 at 250ms to ~0.37 at 750ms
      final barBefore = tester.widget<FractionallySizedBox>(
        find.byKey(ValueKey('pos-toast-progress-$secondId')),
      );
      await tester.pump(const Duration(milliseconds: 500));
      final barAfter = tester.widget<FractionallySizedBox>(
        find.byKey(ValueKey('pos-toast-progress-$secondId')),
      );
      expect(barAfter.widthFactor!, lessThan(barBefore.widthFactor!));

      // Auto-dismisses once duration completes (250 + 500 + 500 = 1250ms > 1200ms)
      await tester.pump(const Duration(milliseconds: 500));
      await tester.pump();
      expect(find.text('Auto dismiss me'), findsNothing);
      expect(PosToast.activeToasts, isEmpty);
    });

    testWidgets('floats above showDialog modal scrim in Dark mode without blocking taps', (tester) async {
      tester.view.physicalSize = const Size(1280, 800);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(() => tester.view.resetPhysicalSize());

      var dialogActionCount = 0;

      await tester.pumpWidget(
        MaterialApp(
          theme: PosTheme.light(),
          darkTheme: PosTheme.dark(),
          themeMode: ThemeMode.dark,
          builder: (context, child) => Stack(
            children: [
              ?child,
              const PosToastHost(),
            ],
          ),
          home: Builder(
            builder: (ctx) => Scaffold(
              body: Center(
                child: ElevatedButton(
                  onPressed: () {
                    showDialog<void>(
                      context: ctx,
                      builder: (dCtx) => AlertDialog(
                        title: const Text('Checkout Dialog'),
                        actions: [
                          TextButton(
                            onPressed: () => dialogActionCount++,
                            child: const Text('Confirm Modal Action'),
                          ),
                        ],
                      ),
                    );
                  },
                  child: const Text('Open Modal'),
                ),
              ),
            ),
          ),
        ),
      );

      await tester.tap(find.text('Open Modal'));
      await tester.pumpAndSettle();
      expect(find.text('Checkout Dialog'), findsOneWidget);

      // Fire toast while dialog is open
      final toastId = PosToast.error('Split total is short');
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 250));

      // Verify toast card uses dark theme surface color
      final cardContainer = tester.widget<Container>(
        find.byKey(ValueKey('pos-toast-card-$toastId')),
      );
      final decoration = cardContainer.decoration! as BoxDecoration;
      expect(decoration.color, PosTheme.surfaceDark);

      // Tapping dialog button while toast is visible still succeeds (non-blocking host!)
      await tester.tap(find.text('Confirm Modal Action'));
      await tester.pump();
      expect(dialogActionCount, 1);

      // Tapping toast X dismisses toast while keeping dialog open
      await tester.tap(find.byKey(ValueKey('pos-toast-dismiss-$toastId')));
      await tester.pump();
      expect(find.text('Split total is short'), findsNothing);
      expect(find.text('Checkout Dialog'), findsOneWidget);
    });
  });

  group('Administration — Customer Directory Modal', () {
    testWidgets('Customers modal lists customers with wallet & loyalty balances and supports search', (tester) async {
      tester.view.physicalSize = const Size(1280, 900);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(() => tester.view.resetPhysicalSize());

      const customers = [
        PosCustomer(
          id: 'cust-1',
          name: 'Ramesh Traders',
          phone: '+919800112233',
          email: 'ramesh@traders.test',
          walletBalancePaise: 5000,
          loyaltyPoints: 40,
        ),
        PosCustomer(
          id: 'cust-2',
          name: 'Anita Sharma',
          phone: '+919911223344',
          walletBalancePaise: 12500,
          loyaltyPoints: 120,
        ),
      ];

      final fakeApi = _FakeCustomersAdminApiClient(customers: customers);

      await tester.pumpWidget(
        MaterialApp(
          theme: PosTheme.light(),
          builder: (context, child) => Stack(
            children: [
              ?child,
              const PosToastHost(),
            ],
          ),
          home: PosAdministrationScreen(
            api: fakeApi,
            session: _ownerSession(),
            printerConfig: const PosPrinterConfig(),
            onCatalogUpdated: () async {},
            onRetryOfflineSync: () async {},
          ),
        ),
      );
      await tester.pumpAndSettle();

      // Open Customers modal
      await tester.scrollUntilVisible(
        find.text('Customers'),
        200,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.tap(find.text('Customers'));
      await tester.pumpAndSettle();

      // Verify clean Customer Directory header, entries, Wallet & Loyalty balances
      expect(find.text('CUSTOMER DIRECTORY'), findsOneWidget);
      expect(find.text('2 customer(s)'), findsOneWidget);
      expect(find.text('Ramesh Traders'), findsOneWidget);
      expect(find.text('+919800112233'), findsOneWidget);
      expect(find.text('ramesh@traders.test'), findsOneWidget);
      expect(find.text('Wallet ₹50.00'), findsOneWidget);
      expect(find.text('40 pts'), findsOneWidget);
      expect(find.text('Anita Sharma'), findsOneWidget);
      expect(find.text('Wallet ₹125.00'), findsOneWidget);
      expect(find.text('120 pts'), findsOneWidget);

      // Search filters directory via searchCustomers API
      final searchField = find.byKey(const ValueKey('customers-directory-search'));
      await tester.enterText(searchField, 'Anita');
      await tester.testTextInput.receiveAction(TextInputAction.done);
      await tester.pumpAndSettle();

      expect(fakeApi.searchedQueries, contains('Anita'));
      expect(find.text('Anita Sharma'), findsOneWidget);
      expect(find.text('Ramesh Traders'), findsNothing);
      expect(find.text('1 customer(s)'), findsOneWidget);
    });
  });
}
