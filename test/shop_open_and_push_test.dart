import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pos_app/core/models.dart';
import 'package:pos_app/core/pos_toast.dart';
import 'package:pos_app/core/theme.dart';
import 'package:pos_app/data/pos_api_client.dart';
import 'package:pos_app/features/display/store_display_screen.dart';
import 'package:pos_app/services/pos_push_service.dart';
import 'package:pos_app/widgets/shop_open_status_pill.dart';

class _FakeShopAvailabilityApiClient extends PosApiClient {
  _FakeShopAvailabilityApiClient()
      : super(baseUrl: 'http://127.0.0.1:8000', token: 'tok');

  bool currentOpen = true;
  final List<({String storeId, bool isOpen})> setCalls = [];
  final List<String> registeredTokens = [];
  final List<String> unregisteredTokens = [];

  @override
  Future<Map<String, dynamic>> fetchStoreAvailability(String storeId) async {
    return {'is_open': currentOpen, 'open_now': currentOpen};
  }

  @override
  Future<Map<String, dynamic>> setStoreOpenStatus(
    String storeId,
    bool isOpen,
  ) async {
    setCalls.add((storeId: storeId, isOpen: isOpen));
    currentOpen = isOpen;
    return {'is_open': isOpen, 'open_now': isOpen};
  }

  @override
  Future<void> registerPushToken({
    required String token,
    required String platform,
    String? storeId,
    String? deviceName,
  }) async {
    registeredTokens.add('$token:$platform:${storeId ?? ''}');
  }

  @override
  Future<void> unregisterPushToken(String token) async {
    unregisteredTokens.add(token);
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() async {
    PosToast.clearAll();
    await PosPushService.instance.resetForTesting();
  });

  tearDown(() async {
    PosToast.clearAll();
    await PosPushService.instance.resetForTesting();
  });

  group('ShopOpenStatusPill', () {
    test('canToggleFor enforces RBAC permissions and manager roles', () {
      const cashier = PosUser(
        id: 'u-cashier',
        name: 'Asha Cashier',
        email: 'asha@store.test',
        role: 'cashier',
        isOwner: false,
        permissions: ['pos.sell', 'pos.shift'],
      );
      const hoursStaff = PosUser(
        id: 'u-hours',
        name: 'Hours Lead',
        email: 'hours@store.test',
        role: 'cashier',
        isOwner: false,
        permissions: ['pos.sell', 'settings.hours'],
      );
      const storeManager = PosUser(
        id: 'u-sm',
        name: 'Store Mgr',
        email: 'sm@store.test',
        role: 'store_manager',
        isOwner: false,
        permissions: ['orders.view'],
      );
      const warehouseManager = PosUser(
        id: 'u-wm',
        name: 'Dark Store Lead',
        email: 'wm@store.test',
        role: 'warehouse_manager',
        isOwner: false,
        permissions: ['orders.view', 'orders.manage'],
      );
      const admin = PosUser(
        id: 'u-admin',
        name: 'Admin',
        email: 'admin@store.test',
        role: 'admin',
        isOwner: false,
        permissions: [],
      );
      const owner = PosUser(
        id: 'u-owner',
        name: 'Owner',
        email: 'owner@store.test',
        role: 'owner',
        isOwner: true,
        permissions: ['*'],
      );

      expect(ShopOpenStatusPill.canToggleFor(cashier), isFalse);
      expect(ShopOpenStatusPill.canToggleFor(hoursStaff), isTrue);
      expect(ShopOpenStatusPill.canToggleFor(storeManager), isTrue);
      expect(ShopOpenStatusPill.canToggleFor(warehouseManager), isTrue);
      expect(ShopOpenStatusPill.canToggleFor(admin), isTrue);
      expect(ShopOpenStatusPill.canToggleFor(owner), isTrue);
    });

    testWidgets(
      'Open -> Close requires 1-step confirmation; Closed -> Open toggles immediately with spinner & PosToast',
      (tester) async {
        var isOpen = true;
        final toggleCalls = <bool>[];
        Completer<void>? pendingToggle;

        await tester.pumpWidget(
          MaterialApp(
            theme: PosTheme.light(),
            builder: (context, child) => Stack(
              children: [
                ?child,
                const PosToastHost(),
              ],
            ),
            home: StatefulBuilder(
              builder: (context, setState) => Scaffold(
                body: Center(
                  child: ShopOpenStatusPill(
                    isOpen: isOpen,
                    canToggle: true,
                    storeName: 'Indiranagar Dark Store',
                    onToggle: (next) async {
                      toggleCalls.add(next);
                      final completer = pendingToggle;
                      if (completer != null) {
                        await completer.future;
                      }
                      setState(() => isOpen = next);
                    },
                  ),
                ),
              ),
            ),
          ),
        );

        expect(find.text('Shop Open'), findsOneWidget);

        // Tap Shop Open -> opens confirmation dialog
        await tester.tap(find.byKey(const Key('shop-open-status-pill')));
        await tester.pumpAndSettle();

        expect(find.byKey(const Key('shop-close-confirm-dialog')), findsOneWidget);
        expect(
          find.text(
            'Close online & kiosk orders now? Walk-in counter POS billing will continue working.',
          ),
          findsOneWidget,
        );

        // Cancel keeps shop open without invoking onToggle
        await tester.tap(find.byKey(const Key('shop-close-cancel-btn')));
        await tester.pumpAndSettle();
        expect(toggleCalls, isEmpty);
        expect(find.text('Shop Open'), findsOneWidget);

        // Tap again & confirm Close Shop
        await tester.tap(find.byKey(const Key('shop-open-status-pill')));
        await tester.pumpAndSettle();
        await tester.tap(find.byKey(const Key('shop-close-confirm-btn')));
        await tester.pump(const Duration(milliseconds: 250));

        expect(toggleCalls, [false]);
        expect(
          find.descendant(
            of: find.byKey(const Key('shop-open-status-pill')),
            matching: find.text('Shop Closed'),
          ),
          findsOneWidget,
        );
        expect(
          PosToast.activeToasts.any((t) => t.tone == PosToastTone.warning),
          isTrue,
        );

        // Tap Shop Closed -> toggles OPEN immediately (no dialog) with loading spinner while in-flight
        PosToast.clearAll();
        await tester.pumpAndSettle();
        pendingToggle = Completer<void>();

        await tester.tap(find.byKey(const Key('shop-open-status-pill')));
        await tester.pump();

        expect(find.byKey(const Key('shop-close-confirm-dialog')), findsNothing);
        expect(find.byKey(const Key('shop-open-status-spinner')), findsOneWidget);

        pendingToggle.complete();
        pendingToggle = null;
        await tester.pump(const Duration(milliseconds: 250));

        expect(toggleCalls, [false, true]);
        expect(find.text('Shop Open'), findsOneWidget);
        expect(
          PosToast.activeToasts.any(
            (t) =>
                t.tone == PosToastTone.success &&
                t.message == 'Shop is now OPEN for online orders!',
          ),
          isTrue,
        );
        PosToast.clearAll();
        await tester.pumpAndSettle();
      },
    );

    testWidgets('read-only indicator pill for plain cashiers ignores taps', (tester) async {
      var called = false;
      await tester.pumpWidget(
        MaterialApp(
          theme: PosTheme.light(),
          home: Scaffold(
            body: Center(
              child: ShopOpenStatusPill(
                isOpen: true,
                canToggle: false,
                onToggle: (_) async {
                  called = true;
                },
              ),
            ),
          ),
        ),
      );

      expect(find.text('Shop Open'), findsOneWidget);
      await tester.tap(find.byKey(const Key('shop-open-status-pill')));
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('shop-close-confirm-dialog')), findsNothing);
      expect(called, isFalse);
    });

    testWidgets(
      'StoreDisplayScreen header ShopOpenStatusPill toggles via API and syncs callback',
      (tester) async {
        tester.view.physicalSize = const Size(1280, 820);
        tester.view.devicePixelRatio = 1.0;
        addTearDown(() => tester.view.resetPhysicalSize());

        final fakeApi = _FakeShopAvailabilityApiClient();
        final syncedEvents = <({String storeId, bool isOpen})>[];

        const whSession = PosSession(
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
            id: 'u-wm',
            name: 'Dark Store Mgr',
            email: 'wm@selfx.test',
            role: 'warehouse_manager',
            isOwner: false,
            permissions: ['orders.view', 'orders.manage', 'catalog.view'],
          ),
        );

        await tester.pumpWidget(
          MaterialApp(
            theme: PosTheme.light(),
            builder: (context, child) => Stack(
              children: [
                ?child,
                const PosToastHost(),
              ],
            ),
            home: StoreDisplayScreen(
              api: fakeApi,
              session: whSession,
              printerConfig: const PosPrinterConfig(soundEnabled: false),
              onBackToWorkspaces: () {},
              onToggleTheme: () {},
              initialOrders: const [],
              initialShopOpen: true,
              onShopOpenChanged: (storeId, isOpen) {
                syncedEvents.add((storeId: storeId, isOpen: isOpen));
              },
              autoLoad: false,
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(find.byKey(const Key('shop-open-status-pill')), findsOneWidget);
        expect(find.text('Shop Open'), findsOneWidget);
        expect(find.byKey(const ValueKey('sds-products-btn')), findsOneWidget);

        await tester.tap(find.byKey(const Key('shop-open-status-pill')));
        await tester.pumpAndSettle();
        await tester.tap(find.byKey(const Key('shop-close-confirm-btn')));
        await tester.pumpAndSettle();

        expect(fakeApi.setCalls.length, 1);
        expect(fakeApi.setCalls.first.storeId, 'wh-1');
        expect(fakeApi.setCalls.first.isOpen, isFalse);
        expect(syncedEvents, [(storeId: 'wh-1', isOpen: false)]);
        expect(find.text('Shop Closed'), findsOneWidget);
      },
    );
  });

  group('Dark Store Smart Default Landing', () {
    test('warehouse_manager and warehouse locations default to storeDisplay', () {
      const warehouseMgr = PosUser(
        id: 'u1',
        name: 'Vikram',
        email: 'vikram@store.test',
        role: 'warehouse_manager',
        isOwner: false,
        permissions: ['orders.view', 'orders.manage', 'pos.sell'],
      );
      const regularOwner = PosUser(
        id: 'u2',
        name: 'Priya',
        email: 'priya@store.test',
        role: 'owner',
        isOwner: true,
        permissions: ['*'],
      );
      const retailStore = PosStore(
        id: 'st-1',
        name: 'MG Road Retail',
        code: 'MGR',
        locationRole: 'store',
      );
      const darkStore = PosStore(
        id: 'wh-1',
        name: 'HSR Dark Store',
        code: 'HSR',
        locationRole: 'warehouse',
      );

      expect(
        isDarkStoreOrWarehouseStaff(warehouseMgr, store: retailStore),
        isTrue,
      );
      expect(
        defaultWorkspaceFor(warehouseMgr, store: retailStore)?.kind,
        PosWorkspaceKind.storeDisplay,
      );
      expect(
        defaultWorkspaceFor(regularOwner, store: darkStore)?.kind,
        PosWorkspaceKind.storeDisplay,
      );
      expect(
        defaultWorkspaceFor(regularOwner, store: retailStore)?.kind,
        PosWorkspaceKind.posCounter,
      );

      final hydratedWh = PosSession.fromJson({
        'base_url': 'http://127.0.0.1:8000',
        'token': 'tok',
        'tenant_id': 't1',
        'tenant_name': 'SelfX',
        'store_id': 'wh-1',
        'store_name': 'HSR Dark Store',
        'location_role': 'warehouse',
        'user': warehouseMgr.toJson(),
      });
      expect(hydratedWh.workspaceKind, PosWorkspaceKind.storeDisplay);
    });
  });

  group('PosPushService (Crash-Safe FCM)', () {
    test('initializes safely in no-op mode without crashing when Firebase is unconfigured', () async {
      final ready = await PosPushService.instance.initialize();
      expect(ready, isFalse);
      expect(PosPushService.instance.isInitialized, isTrue);
      expect(PosPushService.instance.isFirebaseReady, isFalse);
      expect(PosPushService.newOrdersChannel.id, 'selfx_new_orders');
      expect(PosPushService.newOrdersChannel.importance, Importance.high);
      expect(PosPushService.newOrdersChannel.playSound, isTrue);

      // Sync & unregister remain crash-free no-ops in unconfigured mode
      final fakeApi = _FakeShopAvailabilityApiClient();
      await PosPushService.instance.syncRegistration(
        api: fakeApi,
        storeId: 'st-1',
      );
      await PosPushService.instance.unregister(api: fakeApi);
      expect(fakeApi.registeredTokens, isEmpty);
      expect(fakeApi.unregisteredTokens, isEmpty);
    });

    test('foreground new_online_order triggers toast/callback and tap routes to Store Display', () async {
      final receivedOrders = <Map<String, dynamic>>[];
      final openedStoreDisplay = <Map<String, dynamic>>[];

      // Tap arriving before callback attaches is buffered and replayed once attached
      PosPushService.instance.handleNotificationTap({
        'type': 'new_online_order',
        'order_id': 'ord-99',
        'store_id': 'st-1',
      });

      PosPushService.instance.attachCallbacks(
        printerConfigProvider: () => const PosPrinterConfig(soundEnabled: false),
        onNewOrderReceived: receivedOrders.add,
        onOpenStoreDisplay: openedStoreDisplay.add,
      );

      expect(openedStoreDisplay.length, 1);
      expect(openedStoreDisplay.first['order_id'], 'ord-99');

      await PosPushService.instance.handleForegroundPayload(
        data: const {'type': 'new_online_order', 'order_id': 'ord-100'},
        title: 'New Online Order #100',
        body: '2 items · ₹450',
        showLocalNotification: false,
      );

      expect(receivedOrders.length, 1);
      expect(receivedOrders.first['order_id'], 'ord-100');
      expect(
        PosToast.activeToasts.any((t) => t.title == 'New Online Order #100'),
        isTrue,
      );
    });
  });
}
