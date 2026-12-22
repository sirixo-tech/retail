import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:path/path.dart' as p;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:sqflite_common_ffi/sqflite_common_ffi.dart';

import 'package:pos_app/core/brand_config.dart';
import 'package:pos_app/core/formatters.dart';
import 'package:pos_app/core/models.dart';
import 'package:pos_app/data/local_store.dart';
import 'package:pos_app/data/pos_api_client.dart';
import 'package:pos_app/data/secure_session_store.dart';
import 'package:pos_app/services/app_update_service.dart';
import 'package:pos_app/services/offline_sync_service.dart';
import 'package:pos_app/services/printer_service.dart';
import 'package:pos_app/services/scale_service.dart';

class _InMemorySecureKv implements PosSecureKvBackend {
  final Map<String, String> data = <String, String>{};

  @override
  Future<String?> read(String key) async => data[key];

  @override
  Future<void> write(String key, String value) async {
    data[key] = value;
  }

  @override
  Future<void> delete(String key) async {
    data.remove(key);
  }
}

class _RecordedRequest {
  final String method;
  final String path;
  final Map<String, dynamic> headers;
  final dynamic body;

  _RecordedRequest({
    required this.method,
    required this.path,
    required this.headers,
    required this.body,
  });
}

class _StubHttpAdapter implements HttpClientAdapter {
  final Future<ResponseBody> Function(RequestOptions options) handler;
  final List<_RecordedRequest> requests = <_RecordedRequest>[];

  _StubHttpAdapter(this.handler);

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    requests.add(_RecordedRequest(
      method: options.method,
      path: options.path,
      headers: Map<String, dynamic>.from(options.headers),
      body: options.data,
    ));
    return handler(options);
  }

  @override
  void close({bool force = false}) {}
}

ResponseBody _jsonResponse(Map<String, dynamic> body, {int statusCode = 200}) {
  return ResponseBody.fromString(
    jsonEncode(body),
    statusCode,
    headers: {
      Headers.contentTypeHeader: ['application/json'],
    },
  );
}

void main() {
  setUpAll(() {
    sqfliteFfiInit();
    databaseFactory = databaseFactoryFfi;
  });

  group('F-12 Weighing Scale 1000x Unit Regex Fix', () {
    test('parses gram suffixes accurately into kilograms (500.0g -> 0.500 kg)', () {
      expect(parseWeightFromSerialLine('500.0g', 'auto'), closeTo(0.500, 1e-6));
      expect(parseWeightFromSerialLine('500g', 'auto'), closeTo(0.500, 1e-6));
      expect(parseWeightFromSerialLine('500 gm', 'auto'), closeTo(0.500, 1e-6));
      expect(parseWeightFromSerialLine('500.0gms', 'auto'), closeTo(0.500, 1e-6));
      expect(parseWeightFromSerialLine('250g', 'auto'), closeTo(0.250, 1e-6));
      expect(parseWeightFromSerialLine('ST,GS,+00500.0g', 'auto'), closeTo(0.500, 1e-6));
      expect(parseWeightFromSerialLine('US,NT,+  750 g', 'auto'), closeTo(0.750, 1e-6));
    });

    test('parses kg suffixes and header prefixes without false gram conversion', () {
      expect(parseWeightFromSerialLine('1.250kg', 'auto'), closeTo(1.250, 1e-6));
      expect(parseWeightFromSerialLine('ST,GS,+001.250kg', 'auto'), closeTo(1.250, 1e-6));
      // CAS/Mettler header "ST,G," has "G" for Gross before the weight — MUST stay kg!
      expect(parseWeightFromSerialLine('ST,G,+1.250', 'auto'), closeTo(1.250, 1e-6));
      expect(parseWeightFromSerialLine('500', 'g'), closeTo(0.500, 1e-6));
      expect(parseWeightFromSerialLine('1.5', 'kg'), closeTo(1.500, 1e-6));
    });
  });

  group('F-08 Offline POS Sync <=50 Chunking & results[] Parsing', () {
    late Directory tmpDir;
    late PosLocalStore store;

    setUp(() async {
      tmpDir = await Directory.systemTemp.createTemp('selfx_pos_sync_test_');
      store = PosLocalStore.create(dbPathOverride: p.join(tmpDir.path, 'sync.db'));
      await store.init();
    });

    tearDown(() async {
      await store.close();
      if (await tmpDir.exists()) {
        await tmpDir.delete(recursive: true);
      }
    });

    test('chunks 120 sales into 50/50/20, deletes synced+duplicate, marks rejected without retry loop', () async {
      const storeId = 'store-sync-1';
      for (var i = 0; i < 120; i++) {
        final uuid = 'sale-${i.toString().padLeft(3, '0')}';
        final rungUp = DateTime.utc(2026, 12, 22, 10, 0, i % 60).toIso8601String();
        await store.enqueueOfflineSale(OfflineSaleRecord(
          clientUuid: uuid,
          storeId: storeId,
          provisionalNumber: 'OFF-POS-20261222-${(i + 1).toString().padLeft(4, '0')}',
          totalPaise: 1000 + i,
          rungUpAt: rungUp,
          status: 'pending',
          payload: {
            'client_uuid': uuid,
            'total_paise': 1000 + i,
            'items': const [],
            'payments': const [],
            'rung_up_at': rungUp,
          },
        ));
      }

      final batchSizes = <int>[];
      final adapter = _StubHttpAdapter((options) async {
        final data = Map<String, dynamic>.from(options.data as Map);
        final sales = List<Map<String, dynamic>>.from(
          (data['sales'] as List).map((e) => Map<String, dynamic>.from(e as Map)),
        );
        batchSizes.add(sales.length);

        final results = <Map<String, dynamic>>[];
        for (final s in sales) {
          final uuid = s['client_uuid'].toString();
          if (uuid == 'sale-010') {
            results.add({'client_uuid': uuid, 'status': 'duplicate'});
          } else if (uuid == 'sale-025') {
            results.add({
              'client_uuid': uuid,
              'status': 'rejected',
              'rejection_code': 'INSUFFICIENT_STOCK',
              'rejection_reason': 'Insufficient stock for SKU-25',
            });
          } else {
            results.add({'client_uuid': uuid, 'status': 'synced'});
          }
        }
        return _jsonResponse({'data': {'results': results}});
      });

      final dio = Dio()..httpClientAdapter = adapter;
      final api = PosApiClient(baseUrl: 'https://api.selfx.in', token: 'tok', dio: dio);

      final res = await PosOfflineSyncService.syncStoreOutbox(
        api: api,
        local: store,
        storeId: storeId,
      );

      expect(batchSizes, [50, 50, 20]);
      expect(res.batchesSent, 3);
      expect(res.syncedCount, 118);
      expect(res.duplicateCount, 1);
      expect(res.rejectedCount, 1);
      expect(res.remaining.length, 1);
      expect(res.remaining.first.clientUuid, 'sale-025');
      expect(res.remaining.first.status, 'rejected');
      expect(res.remaining.first.lastError, 'Insufficient stock for SKU-25');

      // Auto-sync (includeRejected: false) MUST NOT loop on rejected rows!
      final secondPass = await PosOfflineSyncService.syncStoreOutbox(
        api: api,
        local: store,
        storeId: storeId,
        includeRejected: false,
      );
      expect(secondPass.batchesSent, 0);
      expect(batchSizes.length, 3);
      api.close();
    });
  });

  group('F-10 Shift Close Empty Denominations Omitted', () {
    test('omits denominations key when empty and includes when non-empty', () async {
      final adapter = _StubHttpAdapter((options) async {
        return _jsonResponse({'data': {'id': 'shift-1', 'status': 'closed'}});
      });
      final dio = Dio()..httpClientAdapter = adapter;
      final api = PosApiClient(baseUrl: 'https://api.selfx.in', token: 'tok', dio: dio);

      await api.closeShift(
        'store-1',
        actualCashPaise: 50000,
        denominations: const [],
      );
      final emptyBody = Map<String, dynamic>.from(adapter.requests.last.body as Map);
      expect(emptyBody.containsKey('denominations'), isFalse);
      expect(emptyBody['actual_cash_paise'], 50000);

      await api.closeShift(
        'store-1',
        actualCashPaise: 50000,
        denominations: const [
          {'denomination_paise': 50000, 'count': 1},
        ],
      );
      final populatedBody = Map<String, dynamic>.from(adapter.requests.last.body as Map);
      expect(populatedBody.containsKey('denominations'), isTrue);
      expect((populatedBody['denominations'] as List).length, 1);
      api.close();
    });
  });

  group('F-25 & F-34 Print Queue Mutex, Store Scoping, Copies/CutMode & Sanitization', () {
    late Directory tmpDir;
    late PosLocalStore store;

    setUp(() async {
      tmpDir = await Directory.systemTemp.createTemp('selfx_pos_print_test_');
      store = PosLocalStore.create(dbPathOverride: p.join(tmpDir.path, 'print.db'));
      await store.init();
      PosPrinterService.configureOfflineQueue(store);
    });

    tearDown(() async {
      PosPrinterService.configureOfflineQueue(null);
      await store.close();
      if (await tmpDir.exists()) {
        await tmpDir.delete(recursive: true);
      }
    });

    test('scopes offline_print_queue by storeId and prevents concurrent double-printing via mutex', () async {
      await store.enqueuePrintJob(OfflinePrintJob(
        id: 'job-a1',
        storeId: 'store-a',
        jobType: 'receipt',
        referenceId: 'INV-A1',
        payloadBase64: base64Encode([0x1B, 0x40, 0x41]),
        createdAt: 1000,
      ));
      await store.enqueuePrintJob(OfflinePrintJob(
        id: 'job-b1',
        storeId: 'store-b',
        jobType: 'receipt',
        referenceId: 'INV-B1',
        payloadBase64: base64Encode([0x1B, 0x40, 0x42]),
        createdAt: 1001,
      ));

      expect(await store.pendingPrintJobCount(storeId: 'store-a'), 1);
      expect(await store.pendingPrintJobCount(storeId: 'store-b'), 1);
      expect((await store.listPendingPrintJobs(storeId: 'store-a')).single.id, 'job-a1');

      var printCalls = 0;
      final gate = Completer<void>();
      final transportStarted = Completer<void>();
      const cfg = PosPrinterConfig(driver: 'usb', usbDeviceName: 'Thermal-80');

      final firstFlush = PosPrinterService.flushOfflinePrintQueue(
        config: cfg,
        localStore: store,
        storeId: 'store-a',
        transportOverride: (driver, config, bytes) async {
          printCalls++;
          if (!transportStarted.isCompleted) transportStarted.complete();
          await gate.future;
        },
      );

      await transportStarted.future;
      // Second concurrent call MUST return immediately without double-printing.
      final secondFlush = await PosPrinterService.flushOfflinePrintQueue(
        config: cfg,
        localStore: store,
        storeId: 'store-a',
        transportOverride: (driver, config, bytes) async {
          printCalls++;
        },
      );
      expect(secondFlush.printedCount, 0);

      gate.complete();
      final firstResult = await firstFlush;
      expect(firstResult.printedCount, 1);
      expect(printCalls, 1);

      // store-a flushed cleanly; store-b remains untouched!
      expect(await store.pendingPrintJobCount(storeId: 'store-a'), 0);
      expect(await store.pendingPrintJobCount(storeId: 'store-b'), 1);
    });

    test('printRawBytes honors copies and cutMode and sanitizeEscPosText outputs clean ASCII', () async {
      final captured = <List<int>>[];
      final basePayload = [
        ...PosPrinterService.escInit,
        ...utf8.encode('TEST'),
        ...PosPrinterService.feedAndCut,
      ];

      await PosPrinterService.printRawBytes(
        config: const PosPrinterConfig(driver: 'usb', usbDeviceName: 'T80', copies: 2),
        escPosBytes: basePayload,
        cutMode: 'full',
        enqueueOnFailure: false,
        transportOverride: (_, _, bytes) async => captured.add(bytes),
      );

      expect(captured.length, 1);
      final expectedSingleFullCut = [
        ...PosPrinterService.escInit,
        ...utf8.encode('TEST'),
        ...PosPrinterService.feedAndFullCut,
      ];
      expect(captured.single, [...expectedSingleFullCut, ...expectedSingleFullCut]);

      final sanitized = PosPrinterService.sanitizeEscPosText('Milk · ₹50 — Fresh × 2');
      expect(sanitized, 'Milk - Rs.50 - Fresh x 2');
      for (final unit in sanitized.codeUnits) {
        expect(unit >= 0x20 && unit <= 0x7E, isTrue);
      }
    });
  });

  group('F-30 parseServerDateTime UTC Normalization', () {
    test('normalizes offset-less UTC server timestamps to the exact UTC instant', () {
      final expectedUtc = DateTime.utc(2026, 12, 22, 10, 30, 0);
      final fromSpace = parseServerDateTime('2026-12-22 10:30:00');
      final fromIsoNoTz = parseServerDateTime('2026-12-22T10:30:00');
      final fromIsoZ = parseServerDateTime('2026-12-22T10:30:00Z');
      final fromOffset = parseServerDateTime('2026-12-22T16:00:00+05:30');

      expect(fromSpace?.toUtc(), expectedUtc);
      expect(fromIsoNoTz?.toUtc(), expectedUtc);
      expect(fromIsoZ?.toUtc(), expectedUtc);
      expect(fromOffset?.toUtc(), expectedUtc);

      final dateOnly = parseServerDateTime('2026-12-22');
      expect(dateOnly, isNotNull);
      expect(dateOnly!.year, 2026);
      expect(dateOnly.month, 12);
      expect(dateOnly.day, 22);

      expect(parseServerDateTime(null), isNull);
      expect(parseServerDateTime(''), isNull);
      expect(parseServerDateTime('not-a-date'), isNull);
    });
  });

  group('F-06 & F-36 Secure Session Migration, Salted PBKDF2 PIN & Persistent Hard Lock', () {
    test('migrates legacy plaintext SharedPreferences session into secure storage and deletes plaintext', () async {
      final legacySession = PosSession(
        baseUrl: 'https://api.selfx.in',
        token: 'secret-bearer-token-123',
        tenantId: 't-1',
        tenantName: 'SelfX Mart',
        storeId: 'store-1',
        storeName: 'Main Store',
        isPairedTerminal: false,
        user: const PosUser(
          id: 'u-1',
          name: 'Asha',
          email: 'asha@selfx.in',
          role: 'store_manager',
          isOwner: false,
          permissions: ['pos.sell'],
        ),
      );
      SharedPreferences.setMockInitialValues({
        PosSecureSessionStore.legacyPlaintextSessionKey: jsonEncode(legacySession.toJson()),
      });
      final prefs = await SharedPreferences.getInstance();
      final kv = _InMemorySecureKv();
      final secureStore = PosSecureSessionStore(backend: kv);

      final loaded = await secureStore.loadSession(prefsOverride: prefs);
      expect(loaded, isNotNull);
      expect(loaded!.token, 'secret-bearer-token-123');

      // Migrated to secure storage & deleted from plaintext SharedPreferences!
      expect(kv.data[PosSecureSessionStore.secureSessionKey], isNotNull);
      expect(prefs.getString(PosSecureSessionStore.legacyPlaintextSessionKey), isNull);

      await secureStore.clearSession(prefsOverride: prefs);
      expect(kv.data[PosSecureSessionStore.secureSessionKey], isNull);
      expect(await secureStore.loadSession(prefsOverride: prefs), isNull);
    });

    test('hashes offline PIN with salted PBKDF2-SHA256 and persists Hard Lock across restarts', () async {
      SharedPreferences.setMockInitialValues({});
      final h1 = PosSecurityConfig.hashPin('2468');
      final h2 = PosSecurityConfig.hashPin('2468');

      expect(h1.startsWith('pbkdf2_sha256\$'), isTrue);
      expect(h2.startsWith('pbkdf2_sha256\$'), isTrue);
      expect(h1, isNot(equals(h2))); // unique random salt per hash

      final cfg = PosSecurityConfig(localPinHash: h1);
      expect(cfg.matchesLocalPin('2468'), isTrue);
      expect(cfg.matchesLocalPin('1111'), isFalse);

      // Persistent register Hard Lock (`F-36`)
      expect(await PosSecurityStore.isHardLocked('store-lock-1', 'term-1'), isFalse);
      await PosSecurityStore.setHardLocked('store-lock-1', 'term-1', true);
      expect(await PosSecurityStore.isHardLocked('store-lock-1', 'term-1'), isTrue);
      await PosSecurityStore.clearAllForRegister('store-lock-1', 'term-1');
      expect(await PosSecurityStore.isHardLocked('store-lock-1', 'term-1'), isFalse);
    });
  });

  group('F-07, F-11, F-16, F-20 & F-25 Security & API Regressions', () {
    test('enforces HTTPS for server switch & OTA updates in release mode', () {
      expect(BrandConfig.validateServerUrl('https://api.selfx.in', isRelease: true), isNull);
      expect(BrandConfig.validateServerUrl('http://api.selfx.in', isRelease: true), isNotNull);
      expect(BrandConfig.validateServerUrl('http://127.0.0.1:8000', isRelease: false), isNull);

      expect(isAllowedUpdateUrl('https://cdn.selfx.in/SelfX-POS-Setup-2.0.0.exe', allowDebugLocalHttp: false), isTrue);
      expect(isAllowedUpdateUrl('http://cdn.selfx.in/SelfX-POS-Setup-2.0.0.exe', allowDebugLocalHttp: false), isFalse);
      expect(verifySha256Bytes(utf8.encode('payload'), ''), isFalse);
      final validDigest = computeSha256Hex(utf8.encode('payload'));
      expect(verifySha256Bytes(utf8.encode('payload'), validDigest), isTrue);
    });

    test('cancelOrder sends target_status=rejected, returnSale/voidSale keep stable Idempotency-Key, and paired terminal refreshes on 401', () async {
      var refreshCalls = 0;
      var protectedCalls = 0;
      String? refreshedTokenReceived;

      final adapter = _StubHttpAdapter((options) async {
        if (options.path.endsWith('/orders/ord-9/cancel')) {
          return _jsonResponse({'data': {'id': 'ord-9', 'status': 'rejected'}});
        }
        if (options.path.endsWith('/sales/sale-5/returns') ||
            options.path.endsWith('/sales/sale-5/void')) {
          return _jsonResponse({'data': {'id': 'sale-5'}});
        }
        if (options.path.endsWith('/pos/terminal/token/refresh')) {
          refreshCalls++;
          return _jsonResponse({
            'data': {
              'token': 'fresh-terminal-token',
              'expires_at': DateTime.now().toUtc().add(const Duration(hours: 8)).toIso8601String(),
            },
          });
        }
        if (options.path.endsWith('/stores/store-1/shifts/current')) {
          protectedCalls++;
          if (options.headers['Authorization'] == 'Bearer expired-terminal-token') {
            return _jsonResponse({'message': 'Unauthenticated'}, statusCode: 401);
          }
          return _jsonResponse({'data': null});
        }
        if (options.path.endsWith('/auth/logout')) {
          return _jsonResponse({'message': 'Not Found'}, statusCode: 404);
        }
        if (options.path.endsWith('/auth/staff/logout')) {
          return _jsonResponse({'message': 'Logged out'});
        }
        return _jsonResponse({'data': {}});
      });

      final dio = Dio()..httpClientAdapter = adapter;
      final api = PosApiClient(
        baseUrl: 'https://api.selfx.in',
        token: 'expired-terminal-token',
        isPairedTerminal: true,
        dio: dio,
        onTokenRefreshed: (tok, _) => refreshedTokenReceived = tok,
      );

      // F-11: Store Display Reject calls /orders/{id}/cancel with target_status=rejected
      await api.cancelOrder('ord-9', reason: 'Item unavailable', targetStatus: 'rejected');
      final cancelReq = adapter.requests.firstWhere((r) => r.path.endsWith('/orders/ord-9/cancel'));
      expect((cancelReq.body as Map)['target_status'], 'rejected');

      // F-16: Stable caller-provided Idempotency-Key across retries on return & void
      await api.returnSale(
        saleId: 'sale-5',
        reason: 'Damaged item',
        lines: const [{'sale_item_id': 'si-1', 'qty': 1}],
        idempotencyKey: 'stable-ret-key',
      );
      await api.voidSale('sale-5', reason: 'Mistake', idempotencyKey: 'stable-void-key');
      final retReq = adapter.requests.firstWhere((r) => r.path.endsWith('/sales/sale-5/returns'));
      final voidReq = adapter.requests.firstWhere((r) => r.path.endsWith('/sales/sale-5/void'));
      expect(retReq.headers['Idempotency-Key'], 'stable-ret-key');
      expect(voidReq.headers['Idempotency-Key'], 'stable-void-key');

      // F-20: Paired terminal 401 calls /pos/terminal/token/refresh and retries cleanly
      await api.currentShift('store-1');
      expect(refreshCalls, 1);
      expect(protectedCalls, 2);
      expect(refreshedTokenReceived, 'fresh-terminal-token');

      // F-36: Logout calls /auth/logout and falls back to /auth/staff/logout on 404
      await api.logout();
      expect(adapter.requests.any((r) => r.path.endsWith('/auth/logout')), isTrue);
      expect(adapter.requests.any((r) => r.path.endsWith('/auth/staff/logout')), isTrue);
      api.close();
    });
  });
}
