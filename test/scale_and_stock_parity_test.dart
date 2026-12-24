import 'package:flutter_test/flutter_test.dart';
import 'package:pos_app/core/models.dart';
import 'package:pos_app/data/local_store.dart';
import 'package:pos_app/data/pos_api_client.dart';
import 'package:pos_app/features/pos/barcode_scanner_sheet.dart';
import 'package:pos_app/features/pos/state/pos_workspace_controller.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _InMemoryLocalStore extends PosLocalStore {
  @override
  Future<void> init() async {}
  @override
  Future<List<PosItem>> loadCatalog(String storeId) async => const [];
  @override
  Future<void> upsertCatalog(
    String storeId,
    List<PosItem> items, {
    List<String> deletedIds = const [],
  }) async {}
  @override
  Future<void> replaceCatalog(String storeId, List<PosItem> items) async {}
  @override
  Future<void> decrementLocalStock(
    String storeId,
    Map<String, double> qtyByItemId,
  ) async {}
  @override
  Future<List<OfflineSaleRecord>> listOfflineSales(String storeId) async =>
      const [];
  @override
  Future<void> enqueueOfflineSale(OfflineSaleRecord record) async {}
  @override
  Future<void> markOfflineSaleError(
    String clientUuid,
    String status,
    String error,
  ) async {}
  @override
  Future<void> removeOfflineSale(String clientUuid) async {}
  @override
  Future<List<PosHeldCart>> listHeldCarts(String storeId) async => const [];
  @override
  Future<void> saveHeldCart(String storeId, PosHeldCart cart) async {}
  @override
  Future<void> deleteHeldCart(String storeId, String cartId) async {}
  @override
  Future<String?> getSyncCursor(String storeId) async => null;
  @override
  Future<void> setSyncCursor(String storeId, String cursor) async {}
  @override
  Future<void> enqueuePrintJob(OfflinePrintJob job) async {}
  @override
  Future<List<OfflinePrintJob>> listPendingPrintJobs({String? storeId}) async =>
      const [];
  @override
  Future<void> markPrintJobDone(String id) async {}
  @override
  Future<void> markPrintJobFailed(String id, String error) async {}
  @override
  Future<int> pendingPrintJobCount({String? storeId}) async => 0;
  @override
  Future<void> saveDraftCart(
    String storeId,
    Map<String, dynamic> draftJson,
  ) async {}
  @override
  Future<Map<String, dynamic>?> loadDraftCart(String storeId) async => null;
  @override
  Future<void> clearDraftCart(String storeId) async {}
  @override
  Future<void> clearStoreCaches(String storeId) async {}
  @override
  Future<String> allocateOfflineInvoiceNumber(
    String terminalCode, {
    DateTime? now,
  }) async =>
      'OFF-POS-20261224-0001';
}

PosSession _testSession() => const PosSession(
      baseUrl: 'http://127.0.0.1:8000',
      token: 'tok-test',
      tenantId: 'ten-1',
      tenantName: 'SelfX Retail',
      storeId: 'store-1',
      storeName: 'Main Branch',
      isPairedTerminal: false,
      user: PosUser(
        id: 'u-1',
        name: 'Cashier',
        email: 'cashier@selfx.test',
        role: 'cashier',
        isOwner: false,
        permissions: ['pos.sell'],
      ),
    );

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() {
    SharedPreferences.setMockInitialValues({});
  });

  group('PosItem PLU & Reserved/Available Stock Parity', () {
    test('parses top-level plu_code first before plu and details fallbacks', () {
      final fromTopPluCode = PosItem.fromJson({
        'id': 'item-1',
        'sku': 'APL-01',
        'name': 'Apples',
        'selling_price_paise': 18000,
        'on_hand': '12.000',
        'plu_code': '00455',
        'plu': '00999',
        'details': {'plu': '00888', 'plu_code': '00777'},
      });
      expect(fromTopPluCode.plu, '00455');

      final fallbackToTopPlu = PosItem.fromJson({
        'id': 'item-2',
        'sku': 'BAN-01',
        'name': 'Bananas',
        'selling_price_paise': 6000,
        'on_hand': 8,
        'plu_code': '   ',
        'plu': '00321',
        'details': {'plu': '00888'},
      });
      expect(fallbackToTopPlu.plu, '00321');

      final fallbackToDetailsPluCode = PosItem.fromJson({
        'id': 'item-3',
        'sku': 'ORG-01',
        'name': 'Oranges',
        'selling_price_paise': 9000,
        'on_hand': 5,
        'details': {'plu_code': '00654', 'plu': '00111'},
      });
      expect(fallbackToDetailsPluCode.plu, '00654');

      final fallbackToDetailsPlu = PosItem.fromJson({
        'id': 'item-4',
        'sku': 'GRP-01',
        'name': 'Grapes',
        'selling_price_paise': 12000,
        'on_hand': 5,
        'details': {'plu': '00111'},
      });
      expect(fallbackToDetailsPlu.plu, '00111');

      // toJson preserves both plu and plu_code
      final encoded = fromTopPluCode.toJson();
      expect(encoded['plu_code'], '00455');
      expect(encoded['plu'], '00455');
    });

    test('computes effectiveAvailableStock from available or max(0, onHand - reserved)', () {
      // Explicit server available overrides onHand - reserved
      final withExplicitAvailable = PosItem.fromJson({
        'id': 'i-explicit',
        'sku': 'SKU-1',
        'name': 'Rice 5kg',
        'selling_price_paise': 45000,
        'on_hand': '10.000',
        'reserved': '4.000',
        'available': '3.000',
        'track_stock': true,
        'is_available': true,
      });
      expect(withExplicitAvailable.onHand, 10.0);
      expect(withExplicitAvailable.reserved, 4.0);
      expect(withExplicitAvailable.available, 3.0);
      expect(withExplicitAvailable.effectiveAvailableStock, 3.0);
      expect(withExplicitAvailable.isOutOfStock, isFalse);

      // When available is omitted, falls back to max(0, onHand - reserved)
      final computedFromReserved = PosItem.fromJson({
        'id': 'i-reserved',
        'sku': 'SKU-2',
        'name': 'Sugar 1kg',
        'selling_price_paise': 5000,
        'on_hand': 10,
        'reserved': 7,
        'track_stock': true,
        'is_available': true,
      });
      expect(computedFromReserved.available, isNull);
      expect(computedFromReserved.effectiveAvailableStock, 3.0);
      expect(computedFromReserved.isOutOfStock, isFalse);

      // All stock reserved -> out of stock at counter
      final fullyReserved = PosItem.fromJson({
        'id': 'i-full-res',
        'sku': 'SKU-3',
        'name': 'Oil 1L',
        'selling_price_paise': 18000,
        'on_hand': 5,
        'reserved': 5,
        'track_stock': true,
        'is_available': true,
      });
      expect(fullyReserved.effectiveAvailableStock, 0.0);
      expect(fullyReserved.isOutOfStock, isTrue);

      // Over-reserved clamps effectiveAvailableStock to 0
      final overReserved = PosItem.fromJson({
        'id': 'i-over-res',
        'sku': 'SKU-4',
        'name': 'Tea 500g',
        'selling_price_paise': 22000,
        'on_hand': 2,
        'reserved': 6,
        'track_stock': true,
        'is_available': true,
      });
      expect(overReserved.effectiveAvailableStock, 0.0);
      expect(overReserved.isOutOfStock, isTrue);

      // Explicit available: 0 marks out of stock even when on_hand > 0
      final explicitZero = PosItem.fromJson({
        'id': 'i-zero-avail',
        'sku': 'SKU-5',
        'name': 'Ghee 500ml',
        'selling_price_paise': 35000,
        'on_hand': 4,
        'reserved': 0,
        'available': 0,
        'track_stock': true,
        'is_available': true,
      });
      expect(explicitZero.effectiveAvailableStock, 0.0);
      expect(explicitZero.isOutOfStock, isTrue);

      // Untracked stock is never out of stock even when reserved >= onHand
      final untracked = PosItem.fromJson({
        'id': 'i-untracked',
        'sku': 'SKU-6',
        'name': 'Carry Bag',
        'selling_price_paise': 1000,
        'on_hand': 0,
        'reserved': 5,
        'available': 0,
        'track_stock': false,
        'is_available': true,
      });
      expect(untracked.isOutOfStock, isFalse);

      // Round-trip serialization preserves reserved & available
      final roundTrip = PosItem.fromJson(withExplicitAvailable.toJson());
      expect(roundTrip.reserved, 4.0);
      expect(roundTrip.available, 3.0);
      expect(roundTrip.effectiveAvailableStock, 3.0);
    });

    test('PosWorkspaceController blocks overselling reserved online stock in addItem and setLineQty', () {
      final api = PosApiClient(baseUrl: 'http://127.0.0.1:8000', token: 'tok');
      final controller = PosWorkspaceController(
        api: api,
        localStore: _InMemoryLocalStore(),
        session: _testSession(),
        printerConfig: const PosPrinterConfig(soundEnabled: false),
        onSessionUpdated: (_) {},
        onPrinterConfigUpdated: (_) {},
      );
      addTearDown(controller.dispose);

      // 10 on hand, 7 reserved for online orders -> only 3 sellable at counter
      const partiallyReserved = PosItem(
        id: 'p-1',
        sku: 'MILK-1L',
        name: 'Fresh Milk 1L',
        sellingPricePaise: 6000,
        mrpPaise: 6500,
        wholesalePaise: 5500,
        gstBps: 0,
        onHand: 10,
        reserved: 7,
        trackStock: true,
        isAvailable: true,
      );

      // 4 on hand, 4 reserved -> completely unavailable at counter
      const fullyReserved = PosItem(
        id: 'p-2',
        sku: 'CURD-500',
        name: 'Farm Curd 500g',
        sellingPricePaise: 4500,
        mrpPaise: 4800,
        wholesalePaise: 4000,
        gstBps: 0,
        onHand: 4,
        reserved: 4,
        trackStock: true,
        isAvailable: true,
      );

      // Fully reserved item is rejected as out of stock
      final resFull = controller.addItem(fullyReserved);
      expect(resFull.added, isFalse);
      expect(resFull.errorMessage, contains('out of stock'));

      // Adding 3 units succeeds
      final res3 = controller.addItem(partiallyReserved, qtyDelta: 3);
      expect(res3.added, isTrue);
      expect(controller.cart.single.qty, 3.0);

      // Adding 1 more unit (total 4 > 3 available) is blocked
      final res4 = controller.addItem(partiallyReserved, qtyDelta: 1);
      expect(res4.added, isFalse);
      expect(res4.errorMessage, contains('Only 3 available'));
      expect(res4.errorMessage, contains('7 reserved'));

      // Direct setLineQty to 5 is also blocked
      final qtyErr = controller.setLineQty(0, 5);
      expect(qtyErr, isNotNull);
      expect(qtyErr, contains('Only 3 available'));
      expect(controller.cart.single.qty, 3.0);

      // Setting qty to 2 succeeds
      expect(controller.setLineQty(0, 2), isNull);
      expect(controller.cart.single.qty, 2.0);
    });
  });

  group('GS1 EAN-13 Weighing Scale Barcodes (Weight & Price Embedded)', () {
    final apples = PosItem.fromJson({
      'id': 'i-apples',
      'sku': 'APL-KG',
      'plu_code': '00455',
      'name': 'Organic Apples',
      'selling_price_paise': 18000, // ₹180.00 / kg
      'mrp_paise': 20000,
      'on_hand': 20,
      'track_stock': true,
      'is_available': true,
      'sold_by': 'weight',
      'unit_short': 'kg',
    });

    final grapes = PosItem.fromJson({
      'id': 'i-grapes',
      'sku': 'GRP-KG',
      'plu_code': '456', // Unpadded PLU matching 00456 in barcode
      'name': 'Green Grapes',
      'selling_price_paise': 15000, // ₹150.00 / kg
      'mrp_paise': 16000,
      'on_hand': 12,
      'track_stock': true,
      'is_available': true,
      'sold_by': 'weight',
      'unit_short': 'kg',
    });

    const zeroPriceItem = PosItem(
      id: 'i-zero-price',
      sku: 'ZPR-KG',
      plu: '00777',
      name: 'Sample Bulk Grain',
      sellingPricePaise: 0,
      mrpPaise: 0,
      wholesalePaise: 0,
      gstBps: 0,
      onHand: 10,
      trackStock: true,
      isAvailable: true,
      soldBy: 'weight',
    );

    const exactPrefixBarcodeItem = PosItem(
      id: 'i-exact-20',
      sku: 'EX-20',
      barcode: '2000999005001',
      name: 'Exact 13-Digit Barcode Item',
      sellingPricePaise: 5000,
      mrpPaise: 5000,
      wholesalePaise: 4500,
      gstBps: 0,
      onHand: 10,
      trackStock: true,
      isAvailable: true,
    );

    final catalog = [apples, grapes, zeroPriceItem, exactPrefixBarcodeItem];

    test('parses weight-embedded prefix 20 and 02 GS1 EAN-13 scale barcodes', () {
      // Prefix 20 + PLU 00455 + 00750g (0.750 kg) + check digit
      final res20 = PosBarcodeLookup.resolve(
        rawCode: '2000455007508',
        catalog: catalog,
      );
      expect(res20.kind, PosBarcodeMatchKind.weightedEan13);
      expect(res20.item?.id, 'i-apples');
      expect(res20.weightKg, closeTo(0.750, 1e-6));
      expect(res20.isPriceEmbedded, isFalse);
      expect(res20.embeddedPricePaise, isNull);

      // Prefix 02 + PLU 00456 + 01250g (1.250 kg) — works even with legacy scalePrefix '20,21,22'
      final res02 = PosBarcodeLookup.resolve(
        rawCode: '0200456012501',
        catalog: catalog,
        scalePrefix: '20,21,22',
      );
      expect(res02.kind, PosBarcodeMatchKind.weightedEan13);
      expect(res02.item?.id, 'i-grapes');
      expect(res02.weightKg, closeTo(1.250, 1e-6));
      expect(res02.isPriceEmbedded, isFalse);
    });

    test('parses price-embedded prefix 21 and 22 GS1 EAN-13 scale barcodes and computes qty', () {
      // Prefix 21 + PLU 00455 + 09000 paise (₹90.00) on ₹180.00/kg -> 0.500 kg
      final res21 = PosBarcodeLookup.resolve(
        rawCode: '2100455090007',
        catalog: catalog,
      );
      expect(res21.kind, PosBarcodeMatchKind.weightedEan13);
      expect(res21.item?.id, 'i-apples');
      expect(res21.isPriceEmbedded, isTrue);
      expect(res21.embeddedPricePaise, 9000);
      expect(res21.weightKg, closeTo(0.500, 1e-6));

      // Prefix 22 + PLU 00455 + 04500 paise (₹45.00) on ₹180.00/kg -> 0.250 kg
      final res22 = PosBarcodeLookup.resolve(
        rawCode: '2200455045005',
        catalog: catalog,
      );
      expect(res22.kind, PosBarcodeMatchKind.weightedEan13);
      expect(res22.item?.id, 'i-apples');
      expect(res22.isPriceEmbedded, isTrue);
      expect(res22.embeddedPricePaise, 4500);
      expect(res22.weightKg, closeTo(0.250, 1e-6));

      // Non-terminating division: ₹50.00 (5000 paise) / ₹150.00 (15000 paise) -> 0.333 kg
      final resThird = PosBarcodeLookup.resolve(
        rawCode: '2100456050002',
        catalog: catalog,
      );
      expect(resThird.kind, PosBarcodeMatchKind.weightedEan13);
      expect(resThird.item?.id, 'i-grapes');
      expect(resThird.embeddedPricePaise, 5000);
      expect(resThird.weightKg, closeTo(0.333, 1e-6));
    });

    test('handles zero unit price, zero embedded value, exact barcode precedence, non-scale prefix 25 & scaleEnabled=false', () {
      // Unit price 0 -> safe fallback qty 1.0 (no division by zero)
      final zeroUnitPrice = PosBarcodeLookup.resolve(
        rawCode: '2100777050009',
        catalog: catalog,
      );
      expect(zeroUnitPrice.kind, PosBarcodeMatchKind.weightedEan13);
      expect(zeroUnitPrice.item?.id, 'i-zero-price');
      expect(zeroUnitPrice.weightKg, 1.0);
      expect(zeroUnitPrice.embeddedPricePaise, 5000);

      // Zero embedded price -> ignored (notFound)
      final zeroEmbedded = PosBarcodeLookup.resolve(
        rawCode: '2100455000001',
        catalog: catalog,
      );
      expect(zeroEmbedded.kind, PosBarcodeMatchKind.notFound);

      // Exact catalog barcode takes precedence over scale prefix
      final exact = PosBarcodeLookup.resolve(
        rawCode: '2000999005001',
        catalog: catalog,
      );
      expect(exact.kind, PosBarcodeMatchKind.catalogItem);
      expect(exact.item?.id, 'i-exact-20');

      // Internal store EAN-13 prefix 25 is NOT treated as scale barcode
      final internal25 = PosBarcodeLookup.resolve(
        rawCode: '2500455007503',
        catalog: catalog,
      );
      expect(internal25.kind, PosBarcodeMatchKind.notFound);

      // scaleEnabled: false disables scale barcode parsing
      final disabled = PosBarcodeLookup.resolve(
        rawCode: '2100455090007',
        catalog: catalog,
        scaleEnabled: false,
      );
      expect(disabled.kind, PosBarcodeMatchKind.notFound);
    });
  });
}
