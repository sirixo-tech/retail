import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pos_app/core/models.dart';
import 'package:pos_app/core/pos_toast.dart';
import 'package:pos_app/core/theme.dart';
import 'package:pos_app/data/local_store.dart';
import 'package:pos_app/data/pos_api_client.dart';
import 'package:pos_app/features/display/store_display_screen.dart';
import 'package:pos_app/features/pos/state/pos_workspace_controller.dart';
import 'package:pos_app/features/printing/printers_sheet.dart';
import 'package:pos_app/services/hardware_registry.dart';
import 'package:pos_app/services/hardware_transport.dart';
import 'package:pos_app/services/printer_service.dart';

PosSession _testSession() => const PosSession(
      baseUrl: 'http://127.0.0.1:8000',
      token: 'tok-test',
      tenantId: 't1',
      tenantName: 'SelfX Retail',
      storeId: 'st-1',
      storeName: 'Flagship Mart',
      terminalId: 'term-1',
      terminalName: 'Counter 1',
      terminalCode: 'C1',
      isPairedTerminal: false,
      user: PosUser(
        id: 'u1',
        name: 'Asha',
        email: 'asha@retail.test',
        role: 'owner',
        isOwner: true,
        permissions: ['*'],
      ),
    );

PosUnifiedOrder _sampleOnlineOrder({
  String id = 'ord-online-1',
  String number = 'ORD-9001',
  String status = 'placed',
  String channel = 'online',
}) =>
    PosUnifiedOrder.fromJson({
      'id': id,
      'number': number,
      'token_display': '14',
      'store_id': 'st-1',
      'channel': channel,
      'fulfillment': 'delivery',
      'status': status,
      'payment_method': 'upi',
      'payment_status': 'paid',
      'customer_name': 'Kiran Rao',
      'customer_phone': '+919876543210',
      'address': '42 Indiranagar 100ft Rd',
      'subtotal_paise': 45000,
      'total_paise': 45000,
      'created_at': DateTime.now().toUtc().toIso8601String(),
      'lines': [
        {
          'id': 'line-1',
          'name': 'Organic Basmati Rice 5kg',
          'qty': 1,
          'unit_price_paise': 45000,
          'total_paise': 45000,
        },
      ],
    });

class _FakeOnlineOrdersApiClient extends PosApiClient {
  List<PosUnifiedOrder> storeDisplayOrders = const [];
  int pulseActiveOrdersCount = 0;
  final List<String> ackedJobIds = [];

  _FakeOnlineOrdersApiClient()
      : super(baseUrl: 'http://127.0.0.1:9', token: 'tok');

  @override
  Future<List<ServerPrintJob>> compilePrintJobs({
    required String storeId,
    String? saleId,
    String? orderId,
    String? printerId,
    String kind = 'receipt',
    String? purpose,
    String? copyType,
    String? departmentId,
    Map<String, dynamic>? payload,
    required String clientPrintMode,
    String? agentId,
    int? paperWidthMm,
  }) async {
    final matched = storeDisplayOrders.where((o) => o.id == orderId).firstOrNull;
    final numLabel = matched?.number ?? (orderId ?? 'ORD');
    final slipBytes = [
      ...PosPrinterService.escInit,
      ...ascii.encode('PACKING / PICK SLIP\nONLINE ORDER INVOICE\n$numLabel\n'),
      ...PosPrinterService.feedAndCut,
    ];
    return [
      ServerPrintJob(
        id: 'srv-job-${orderId ?? 'order'}',
        kind: kind,
        purpose: purpose ?? 'store_copy',
        sequence: 1,
        status: clientPrintMode == 'cloud_agent' ? 'queued' : 'claimed',
        commandPlanData: base64Encode(slipBytes),
      ),
    ];
  }

  @override
  Future<void> ackPrintJob(
    String jobId, {
    String status = 'printed',
    String? failureReason,
  }) async {
    ackedJobIds.add(jobId);
  }

  @override
  Future<Map<String, dynamic>> bootstrap(String storeId) async => {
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
        'categories': const [],
        'brands': const [],
        'units': const [],
        'payment_gateways': const ['cash', 'upi'],
        'sync_pulse': {
          'catalog_ver': '1',
          'stock_ver': '1',
          'shift_ver': '1',
          'settings_ver': '1',
          'active_orders_count': pulseActiveOrdersCount,
        },
      };

  @override
  Future<({List<PosItem> items, bool hasMore, String? syncCursor, List<String> deletedIds})>
      fetchCatalogPage(
    String storeId, {
    int page = 1,
    int perPage = 250,
    String? updatedSince,
  }) async =>
      (items: const <PosItem>[], hasMore: false, syncCursor: null, deletedIds: const <String>[]);

  @override
  Future<Map<String, dynamic>> syncPulse(String storeId) async => {
        'catalog_ver': '1',
        'stock_ver': '1',
        'shift_ver': '1',
        'settings_ver': '1',
        'active_orders_count': pulseActiveOrdersCount,
      };

  @override
  Future<List<PosUnifiedOrder>> fetchStoreDisplayOrders(
    String storeId, {
    bool includeOlder = false,
  }) async =>
      List<PosUnifiedOrder>.from(storeDisplayOrders);

  @override
  Future<List<WarehouseDepartmentDto>> fetchWarehouseDepartments(
          String storeId) async =>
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

class _InMemoryPosLocalStore implements PosLocalStore {
  @override
  Future<void> init() async {}
  @override
  Future<void> close() async {}
  @override
  Future<void> replaceCatalog(String storeId, List<PosItem> items) async {}
  @override
  Future<void> upsertCatalog(String storeId, List<PosItem> items,
      {List<String> deletedIds = const []}) async {}
  @override
  Future<List<PosItem>> loadCatalog(String storeId) async => const [];
  @override
  Future<void> decrementLocalStock(
      String storeId, Map<String, double> qtyByItemId) async {}
  @override
  Future<void> saveDraftCart(String storeId, Map<String, dynamic> draft) async {}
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
  Future<List<OfflineSaleRecord>> listOfflineSales(String storeId) async => const [];
  @override
  Future<void> markOfflineSaleError(
      String clientUuid, String status, String error) async {}
  @override
  Future<void> removeOfflineSale(String clientUuid) async {}
  @override
  Future<String> allocateOfflineInvoiceNumber(String terminalCode,
          {DateTime? now}) async =>
      'OFF-1';
  @override
  Future<void> setSyncCursor(String storeId, String iso) async {}
  @override
  Future<String?> getSyncCursor(String storeId) async => null;
  @override
  Future<void> enqueuePrintJob(OfflinePrintJob job) async {}
  @override
  Future<List<OfflinePrintJob>> listPendingPrintJobs({String? storeId}) async => const [];
  @override
  Future<int> pendingPrintJobCount({String? storeId}) async => 0;
  @override
  Future<void> markPrintJobDone(String jobId) async {}
  @override
  Future<void> markPrintJobFailed(String jobId, String error) async {}
  @override
  Future<void> clearStoreCaches(String storeId) async {}
}

void main() {
  setUp(() {
    PosPrinterService.resetAutoPrintedOnlineOrdersForTesting();
    PosHardwareTelemetry.instance.setUsbPrintersForTesting(const []);
  });

  tearDown(() {
    PosPrinterService.resetAutoPrintedOnlineOrdersForTesting();
    PosHardwareTelemetry.instance.setUsbPrintersForTesting(const []);
  });

  group('Track 3: Auto-Print Defaults & 192.168.1.100 Trap Fix', () {
    test('Fresh PosPrinterConfig defaults autoPrint=true, autoPrintOnlineOrders=true, host=""', () {
      const fresh = PosPrinterConfig();
      expect(fresh.driver, 'usb');
      expect(fresh.printingEnabled, isTrue);
      expect(fresh.autoPrint, isTrue);
      expect(fresh.autoPrintOnlineOrders, isTrue);
      expect(fresh.host, '');
    });

    test('PosPrinterConfig.fromJson defaults autoPrint & autoPrintOnlineOrders ON while honoring explicit false', () {
      final fromEmpty = PosPrinterConfig.fromJson(const {});
      expect(fromEmpty.autoPrint, isTrue);
      expect(fromEmpty.autoPrintOnlineOrders, isTrue);
      expect(fromEmpty.host, '');

      final explicitOff = PosPrinterConfig.fromJson(const {
        'auto_print': false,
        'auto_print_online_orders': false,
      });
      expect(explicitOff.autoPrint, isFalse);
      expect(explicitOff.autoPrintOnlineOrders, isFalse);

      // Round-trip preserves explicit OFF
      final roundTripped = PosPrinterConfig.fromJson(explicitOff.toJson());
      expect(roundTripped.autoPrint, isFalse);
      expect(roundTripped.autoPrintOnlineOrders, isFalse);
    });

    test('PosPrinterConfig.fromJson strips legacy dummy host 192.168.1.100 for non-LAN drivers but preserves it for lan_tcp', () {
      final upgradedUsb = PosPrinterConfig.fromJson(const {
        'driver': 'usb',
        'host': '192.168.1.100',
      });
      expect(upgradedUsb.host, '');

      final upgradedLegacyAgent = PosPrinterConfig.fromJson(const {
        'driver': 'print_agent',
        'host': '192.168.1.100',
      });
      expect(upgradedLegacyAgent.host, '');

      final realLanDummyIp = PosPrinterConfig.fromJson(const {
        'driver': 'lan_tcp',
        'host': '192.168.1.100',
      });
      expect(realLanDummyIp.host, '192.168.1.100');

      final usbWithRealSavedLan = PosPrinterConfig.fromJson(const {
        'driver': 'usb',
        'host': '192.168.1.55',
      });
      expect(usbWithRealSavedLan.host, '192.168.1.55');
    });

    test('PosPrinterService.resolveDirectDriver never misroutes legacy drivers with empty or dummy 192.168.1.100 host to lan_tcp', () {
      const legacyEmpty = PosPrinterConfig(driver: 'print_agent', host: '');
      expect(PosPrinterService.resolveDirectDriver(legacyEmpty), 'usb');

      const legacyDummyHost = PosPrinterConfig(
        driver: 'print_agent',
        host: '192.168.1.100',
      );
      expect(PosPrinterService.resolveDirectDriver(legacyDummyHost), 'usb');

      const legacyDummyWithBt = PosPrinterConfig(
        driver: 'cloud_queue',
        host: '192.168.1.100',
        bluetoothAddress: '00:11:22:33:44:55',
      );
      expect(PosPrinterService.resolveDirectDriver(legacyDummyWithBt), 'bluetooth');

      const legacyRealLan = PosPrinterConfig(
        driver: 'print_agent',
        host: '192.168.10.22',
      );
      expect(PosPrinterService.resolveDirectDriver(legacyRealLan), 'lan_tcp');

      const explicitLanOn100 = PosPrinterConfig(
        driver: 'lan_tcp',
        host: '192.168.1.100',
      );
      expect(PosPrinterService.resolveDirectDriver(explicitLanOn100), 'lan_tcp');
    });

    test('syncFromBootstrap defaults autoPrint & autoPrintOnlineOrders ON, syncs online channel, and preserves explicit false & manual override', () {
      // 1. Bootstrap with no channel flags keeps ON defaults
      final syncedDefault = const PosPrinterConfig().syncFromBootstrap(const {
        'store': {
          'id': 'st-1',
          'printer_settings': {'channels': {}},
        },
      });
      expect(syncedDefault.autoPrint, isTrue);
      expect(syncedDefault.autoPrintOnlineOrders, isTrue);

      // 2. Bootstrap with explicit false on pos & online channels honors false
      final syncedServerOff = const PosPrinterConfig().syncFromBootstrap(const {
        'store': {
          'id': 'st-1',
          'printer_settings': {
            'channels': {
              'pos': {'auto_print': false},
              'online': {'auto_print': false},
            },
          },
        },
      });
      expect(syncedServerOff.autoPrint, isFalse);
      expect(syncedServerOff.autoPrintOnlineOrders, isFalse);

      // 3. Local device manualDriverOverride preserves user OFF settings even if server sends true
      const localOff = PosPrinterConfig(
        driver: 'usb',
        manualDriverOverride: true,
        autoPrint: false,
        autoPrintOnlineOrders: false,
      );
      final syncedManual = localOff.syncFromBootstrap(const {
        'store': {
          'id': 'st-1',
          'printer_settings': {
            'channels': {
              'pos': {'auto_print': true},
              'online': {'auto_print': true},
            },
          },
        },
      });
      expect(syncedManual.autoPrint, isFalse);
      expect(syncedManual.autoPrintOnlineOrders, isFalse);
    });
  });

  group('Track 3: Online Order Auto-Print Handler & Deduplication', () {
    test('PosPrinterService.autoPrintOnlineOrder prints packing slip + invoice once and deduplicates repeat triggers', () async {
      final printedPayloads = <({String driver, List<int> bytes})>[];
      PosPrinterService.onlineOrderAutoPrintTransportOverride =
          (driver, _, bytes) async {
        printedPayloads.add((driver: driver, bytes: bytes));
      };

      const cfg = PosPrinterConfig(); // default: usb, autoPrintOnlineOrders=true
      final order = _sampleOnlineOrder(id: 'ord-dup-1', number: 'ORD-5501');
      final fakeApi = _FakeOnlineOrdersApiClient()..storeDisplayOrders = [order];

      final first = await PosPrinterService.autoPrintOnlineOrder(
        config: cfg,
        storeName: 'Flagship Mart',
        order: order,
        api: fakeApi,
        storeId: 'st-1',
      );
      expect(first, isTrue);
      expect(printedPayloads.length, 1);
      expect(printedPayloads.single.driver, 'usb');

      final decoded = utf8.decode(printedPayloads.single.bytes, allowMalformed: true);
      expect(decoded, contains('PACKING / PICK SLIP'));
      expect(decoded, contains('ONLINE ORDER INVOICE'));
      expect(decoded, contains('ORD-5501'));

      // Duplicate call for same order -> no-op (zero double printing)
      final second = await PosPrinterService.autoPrintOnlineOrder(
        config: cfg,
        storeName: 'Flagship Mart',
        order: order,
        api: fakeApi,
        storeId: 'st-1',
      );
      expect(second, isFalse);
      expect(printedPayloads.length, 1);
    });

    test('PosPrinterService.autoPrintOnlineOrder respects autoPrintOnlineOrders=false, printingEnabled=false, counter bills, and swallows errors', () async {
      var printCalls = 0;
      PosPrinterService.onlineOrderAutoPrintTransportOverride = (_, _, _) async {
        printCalls++;
      };

      final order = _sampleOnlineOrder(id: 'ord-skip-1');
      final counterBill = _sampleOnlineOrder(id: 'bill-1', channel: 'counter');
      final fakeApi = _FakeOnlineOrdersApiClient()..storeDisplayOrders = [order];

      expect(
        await PosPrinterService.autoPrintOnlineOrder(
          config: const PosPrinterConfig(autoPrintOnlineOrders: false),
          storeName: 'Flagship Mart',
          order: order,
          api: fakeApi,
          storeId: 'st-1',
        ),
        isFalse,
      );
      expect(
        await PosPrinterService.autoPrintOnlineOrder(
          config: const PosPrinterConfig(printingEnabled: false),
          storeName: 'Flagship Mart',
          order: order,
          api: fakeApi,
          storeId: 'st-1',
        ),
        isFalse,
      );
      expect(
        await PosPrinterService.autoPrintOnlineOrder(
          config: const PosPrinterConfig(),
          storeName: 'Flagship Mart',
          order: counterBill,
          api: fakeApi,
          storeId: 'st-1',
        ),
        isFalse,
      );
      expect(printCalls, 0);

      // Transport errors are swallowed cleanly (never uncaught)
      PosPrinterService.onlineOrderAutoPrintTransportOverride = (_, _, _) async {
        throw Exception('No physical thermal printer found');
      };
      final failedResult = await PosPrinterService.autoPrintOnlineOrder(
        config: const PosPrinterConfig(),
        storeName: 'Flagship Mart',
        order: _sampleOnlineOrder(id: 'ord-err-1'),
        api: fakeApi,
        storeId: 'st-1',
      );
      expect(failedResult, isFalse);
    });

    testWidgets('StoreDisplayScreen auto-prints newly arrived incoming online order from 0 baseline without double printing', (tester) async {
      tester.view.physicalSize = const Size(1280, 900);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);

      final printedTexts = <String>[];
      PosPrinterService.onlineOrderAutoPrintTransportOverride = (_, _, bytes) async {
        printedTexts.add(utf8.decode(bytes, allowMalformed: true));
      };

      final fakeApi = _FakeOnlineOrdersApiClient()..storeDisplayOrders = const [];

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
            session: _testSession(),
            printerConfig: const PosPrinterConfig(soundEnabled: false),
            onBackToWorkspaces: () {},
            onToggleTheme: () {},
            initialOrders: const [],
            autoLoad: false,
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(printedTexts, isEmpty);

      // New incoming online order arrives; tap Refresh to trigger _loadBoardData
      fakeApi.storeDisplayOrders = [
        _sampleOnlineOrder(id: 'ord-live-1', number: 'ORD-7701'),
      ];
      await tester.tap(find.byIcon(Icons.refresh_rounded).first);
      await tester.pumpAndSettle();

      expect(printedTexts.length, 1);
      expect(printedTexts.single, contains('ORD-7701'));

      // Refresh again with the same order -> must NOT double-print
      await tester.tap(find.byIcon(Icons.refresh_rounded).first);
      await tester.pumpAndSettle();
      expect(printedTexts.length, 1);
    });

    test('PosWorkspaceController pollSyncPulse auto-prints newly arrived online order once', () async {
      final printedTexts = <String>[];
      PosPrinterService.onlineOrderAutoPrintTransportOverride = (_, _, bytes) async {
        printedTexts.add(utf8.decode(bytes, allowMalformed: true));
      };

      final fakeApi = _FakeOnlineOrdersApiClient()
        ..pulseActiveOrdersCount = 0
        ..storeDisplayOrders = const [];
      final controller = PosWorkspaceController(
        api: fakeApi,
        localStore: _InMemoryPosLocalStore(),
        session: _testSession(),
        printerConfig: const PosPrinterConfig(soundEnabled: false),
        onSessionUpdated: (_) {},
        onPrinterConfigUpdated: (_) {},
      );
      addTearDown(controller.dispose);

      await controller.syncBootstrapAndCatalog(fullReload: true);
      expect(printedTexts, isEmpty);

      // Simulate new online order arriving while cashier is at POS Counter
      fakeApi.pulseActiveOrdersCount = 1;
      fakeApi.storeDisplayOrders = [
        _sampleOnlineOrder(id: 'ord-pos-pulse-1', number: 'ORD-8801'),
      ];
      await controller.pollSyncPulse();
      await Future<void>.delayed(const Duration(milliseconds: 50));

      expect(printedTexts.length, 1);
      expect(printedTexts.single, contains('ORD-8801'));

      // Another pulse with no new order -> no double print
      await controller.pollSyncPulse();
      await Future<void>.delayed(const Duration(milliseconds: 50));
      expect(printedTexts.length, 1);
    });
  });

  group('Track 3: PrintersSettingsSheet UX & Empty Host Save', () {
    testWidgets('saves empty host when non-LAN and shows auto-selected default pill when USB printer is not explicitly picked', (tester) async {
      tester.view.physicalSize = const Size(1280, 900);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);

      PosPrinterConfig? saved;
      final api = PosApiClient(baseUrl: 'http://127.0.0.1:9', token: 'tok');

      await tester.pumpWidget(
        MaterialApp(
          theme: PosTheme.light(),
          home: Scaffold(
            body: PrintersSettingsSheet(
              api: api,
              session: _testSession(),
              config: const PosPrinterConfig(),
              onSaved: (cfg) => saved = cfg,
              asFullScreen: true,
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      // Inject a discovered default USB thermal printer into live telemetry
      PosHardwareTelemetry.instance.setUsbPrintersForTesting(const [
        DiscoveredHardwareDevice(
          name: 'EPSON TM-T82 Receipt',
          id: 'EPSON TM-T82 Receipt',
          detail: 'USB001 - EPSON Advanced Printer Driver',
          transport: 'usb',
          connected: true,
          isDefault: true,
        ),
      ]);
      await tester.pumpAndSettle();

      expect(find.text('EPSON TM-T82 Receipt'), findsOneWidget);
      expect(find.textContaining('Auto-selected if none picked'), findsOneWidget);

      // Save without typing any LAN IP -> host must remain '' (NOT 192.168.1.100)
      await tester.tap(find.text('Save Printer'));
      await tester.pumpAndSettle();

      expect(saved, isNotNull);
      expect(saved!.driver, 'usb');
      expect(saved!.host, '');
      expect(saved!.autoPrint, isTrue);
      expect(saved!.autoPrintOnlineOrders, isTrue);

      // Operator can toggle both auto-print switches OFF on their device cleanly
      final checkoutRow = find.ancestor(
        of: find.text('Auto-print receipt on checkout'),
        matching: find.byType(Row),
      );
      final onlineRow = find.ancestor(
        of: find.text('Auto-print on new online orders'),
        matching: find.byType(Row),
      );
      final checkoutSwitch = find.descendant(
        of: checkoutRow.first,
        matching: find.byType(Switch),
      );
      final onlineSwitch = find.descendant(
        of: onlineRow.first,
        matching: find.byType(Switch),
      );

      await tester.ensureVisible(checkoutSwitch);
      await tester.tap(checkoutSwitch);
      await tester.pumpAndSettle();
      await tester.ensureVisible(onlineSwitch);
      await tester.tap(onlineSwitch);
      await tester.pumpAndSettle();

      expect(saved!.autoPrint, isFalse);
      expect(saved!.autoPrintOnlineOrders, isFalse);
      expect(saved!.manualDriverOverride, isTrue);
      expect(saved!.host, '');
    });
  });
}
