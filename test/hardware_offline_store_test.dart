import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:path/path.dart' as p;
import 'package:sqflite_common_ffi/sqflite_common_ffi.dart';

import 'package:pos_app/core/models.dart';
import 'package:pos_app/data/local_store.dart';
import 'package:pos_app/services/app_update_service.dart';
import 'package:pos_app/services/hardware_registry.dart';
import 'package:pos_app/services/lan_discovery_service.dart';
import 'package:pos_app/services/printer_service.dart';
import 'package:pos_app/services/sound_service.dart';

void main() {
  setUpAll(() {
    sqfliteFfiInit();
    databaseFactory = databaseFactoryFfi;
  });

  group('SQLite offline_print_queue, draft_cart & offline_invoice_sequence', () {
    late Directory tmpDir;
    late String dbPath;
    late PosLocalStore store;

    setUp(() async {
      tmpDir = await Directory.systemTemp.createTemp('selfx_pos_store_test_');
      dbPath = p.join(tmpDir.path, 'pos_test.db');
      store = PosLocalStore.create(dbPathOverride: dbPath);
      await store.init();
      PosPrinterService.configureOfflineQueue(store);
    });

    tearDown(() async {
      PosHardwareTelemetry.instance.stopHardwareMonitoring();
      PosPrinterService.configureOfflineQueue(null);
      await store.close();
      if (await tmpDir.exists()) {
        await tmpDir.delete(recursive: true);
      }
    });

    test('offline_print_queue persists FIFO jobs, increments attempts on failure, and removes on done', () async {
      expect(await store.pendingPrintJobCount(), 0);

      final job1 = OfflinePrintJob(
        id: 'job-1',
        jobType: 'receipt',
        referenceId: 'INV-1001',
        payloadBase64: base64Encode([0x1B, 0x40, 0x41]),
        createdAt: 1000,
      );
      final job2 = OfflinePrintJob(
        id: 'job-2',
        jobType: 'handover',
        referenceId: 'KSK-2002',
        payloadBase64: base64Encode([0x1B, 0x40, 0x42]),
        createdAt: 2000,
      );

      await store.enqueuePrintJob(job2);
      await store.enqueuePrintJob(job1);

      expect(await store.pendingPrintJobCount(), 2);
      final list = await store.listPendingPrintJobs();
      expect(list.map((j) => j.id).toList(), ['job-1', 'job-2']);
      expect(list.first.payloadBytes, [0x1B, 0x40, 0x41]);

      await store.markPrintJobFailed('job-1', 'USB cable unplugged');
      await store.markPrintJobFailed('job-1', 'Paper cover open');
      final afterFail = await store.listPendingPrintJobs();
      expect(afterFail.first.attempts, 2);
      expect(afterFail.first.lastError, 'Paper cover open');

      await store.markPrintJobDone('job-1');
      expect(await store.pendingPrintJobCount(), 1);
      expect((await store.listPendingPrintJobs()).single.id, 'job-2');
    });

    test('PosPrinterService auto-enqueues failed physical print and flushes cleanly when printer recovers', () async {
      const cfg = PosPrinterConfig(
        driver: 'usb',
        usbDeviceId: 'EPSON_TM_T82',
        usbDeviceName: 'EPSON_TM_T82',
      );
      final receiptBytes = [...PosPrinterService.escInit, ...utf8.encode('BILL #101\n')];

      // 1. Physical print fails -> auto-enqueued in offline_print_queue
      await expectLater(
        () => PosPrinterService.printRawBytes(
          config: cfg,
          escPosBytes: receiptBytes,
          localStore: store,
          referenceId: 'BILL-101',
          kind: 'receipt',
          transportOverride: (_, _, _) async => throw Exception('USB offline'),
        ),
        throwsA(isA<PrintQueuedOfflineException>()),
      );

      expect(await store.pendingPrintJobCount(), 1);
      expect(PosHardwareTelemetry.instance.pendingPrintJobsCount, 1);

      // 2. Hardware test print failure does NOT pollute the offline print queue
      await expectLater(
        () => PosPrinterService.printRawBytes(
          config: cfg,
          escPosBytes: receiptBytes,
          localStore: store,
          kind: 'test',
          transportOverride: (_, _, _) async => throw Exception('USB offline'),
        ),
        throwsA(isA<Exception>()),
      );
      expect(await store.pendingPrintJobCount(), 1);

      // 3. Printer comes back online -> flushOfflinePrintQueue replays exact bytes
      final replayed = <List<int>>[];
      final flush = await PosPrinterService.flushOfflinePrintQueue(
        config: cfg,
        localStore: store,
        transportOverride: (driver, _, bytes) async {
          expect(driver, 'usb');
          replayed.add(bytes);
        },
      );

      expect(flush.printedCount, 1);
      expect(flush.failedCount, 0);
      expect(flush.remainingCount, 0);
      expect(replayed.length, 1);
      expect(replayed.single, receiptBytes);
      expect(await store.pendingPrintJobCount(), 0);
      expect(PosHardwareTelemetry.instance.pendingPrintJobsCount, 0);
    });

    test('PosHardwareTelemetry hot-plug event triggers automatic offline print queue flush', () async {
      const cfg = PosPrinterConfig(driver: 'usb', usbDeviceName: 'Thermal-80');
      await store.enqueuePrintJob(OfflinePrintJob(
        id: 'hotplug-job-1',
        jobType: 'receipt',
        referenceId: 'OFF-T1-20261218-0001',
        payloadBase64: base64Encode([0x1B, 0x40, 0x4F, 0x4B]),
        createdAt: DateTime.now().millisecondsSinceEpoch,
      ));

      final controller = StreamController<Map<String, dynamic>>();
      final flushedCompleter = Completer<int>();

      PosHardwareTelemetry.instance.startHardwareMonitoring(
        configProvider: () => cfg,
        localStore: store,
        eventStreamOverride: controller.stream,
        debounce: const Duration(milliseconds: 30),
        flushOverride: (config, local) async {
          final res = await PosPrinterService.flushOfflinePrintQueue(
            config: config,
            localStore: local,
            transportOverride: (_, _, _) async {},
          );
          if (!flushedCompleter.isCompleted) {
            flushedCompleter.complete(res.printedCount);
          }
          return res;
        },
      );

      controller.add({
        'type': 'hardware_changed',
        'event': 'attached',
        'platform': 'windows',
      });

      final printed = await flushedCompleter.future.timeout(const Duration(seconds: 3));
      expect(printed, 1);
      expect(await store.pendingPrintJobCount(), 0);
      expect(PosHardwareTelemetry.instance.lastHardwareEvent, 'attached');

      PosHardwareTelemetry.instance.stopHardwareMonitoring();
      await controller.close();
    });

    test('draft_cart survives DB close/reopen (simulated power loss) and clears cleanly', () async {
      final draft = {
        'customer_name': 'Aarav Sharma',
        'manual_discount_paise': 500,
        'lines': [
          {'item_id': 'item-1', 'name': 'Basmati Rice 5kg', 'qty': 2.0, 'unit_price_paise': 45000},
        ],
      };

      await store.saveDraftCart('store-1', draft);
      await store.saveDraftCart('store-2', {'lines': []});

      // Simulate sudden power loss by closing and reopening the SQLite file
      await store.close();
      final reopened = PosLocalStore.create(dbPathOverride: dbPath);
      await reopened.init();
      store = reopened;

      final loaded1 = await store.loadDraftCart('store-1');
      expect(loaded1, isNotNull);
      expect(loaded1!['customer_name'], 'Aarav Sharma');
      expect((loaded1['lines'] as List).length, 1);
      expect(await store.loadDraftCart('store-unknown'), isNull);

      await store.clearDraftCart('store-1');
      expect(await store.loadDraftCart('store-1'), isNull);
      expect(await store.loadDraftCart('store-2'), isNotNull);
    });

    test('allocateOfflineInvoiceNumber generates monotonic collision-free OFF-{TERMINAL}-{YYYYMMDD}-{SEQ}', () async {
      final day1 = DateTime(2026, 12, 18, 9, 30);
      final day2 = DateTime(2026, 12, 19, 8, 0);

      final n1 = await store.allocateOfflineInvoiceNumber('t1', now: day1);
      final n2 = await store.allocateOfflineInvoiceNumber('T-1!', now: day1);
      final n3 = await store.allocateOfflineInvoiceNumber('T2', now: day1);
      final n4 = await store.allocateOfflineInvoiceNumber('', now: day1);

      expect(n1, 'OFF-T1-20261218-0001');
      expect(n2, 'OFF-T1-20261218-0002');
      expect(n3, 'OFF-T2-20261218-0001');
      expect(n4, 'OFF-POS-20261218-0001');

      // Reopen DB to verify sequence survives restart without collisions
      await store.close();
      final reopened = PosLocalStore.create(dbPathOverride: dbPath);
      await reopened.init();
      store = reopened;

      final n5 = await store.allocateOfflineInvoiceNumber('T1', now: day1);
      final nextDay = await store.allocateOfflineInvoiceNumber('T1', now: day2);
      expect(n5, 'OFF-T1-20261218-0003');
      expect(nextDay, 'OFF-T1-20261219-0001');
    });

    test('SQLite upgrades seamlessly from v1 schema to v2 without losing existing sync_meta', () async {
      final upgradePath = p.join(tmpDir.path, 'legacy_v1.db');
      final legacyDb = await openDatabase(
        upgradePath,
        version: 1,
        onCreate: (db, _) async {
          await db.execute('''
            CREATE TABLE catalog_cache (
              store_id TEXT NOT NULL,
              item_id TEXT NOT NULL,
              sku TEXT NOT NULL,
              name TEXT NOT NULL,
              item_json TEXT NOT NULL,
              updated_at INTEGER NOT NULL,
              PRIMARY KEY (store_id, item_id)
            )
          ''');
          await db.execute('''
            CREATE TABLE offline_sales_outbox (
              client_uuid TEXT PRIMARY KEY,
              store_id TEXT NOT NULL,
              provisional_number TEXT NOT NULL,
              rung_up_at TEXT NOT NULL,
              total_paise INTEGER NOT NULL,
              status TEXT NOT NULL,
              last_error TEXT,
              payload_json TEXT NOT NULL
            )
          ''');
          await db.execute('''
            CREATE TABLE held_carts (
              cart_id TEXT PRIMARY KEY,
              store_id TEXT NOT NULL,
              cart_json TEXT NOT NULL,
              created_at INTEGER NOT NULL
            )
          ''');
          await db.execute('''
            CREATE TABLE sync_meta (
              meta_key TEXT PRIMARY KEY,
              meta_val TEXT NOT NULL
            )
          ''');
        },
      );
      await legacyDb.insert('sync_meta', {
        'meta_key': 'cursor:store-9',
        'meta_val': '2026-12-17T00:00:00Z',
      });
      await legacyDb.close();

      final upgraded = PosLocalStore.create(dbPathOverride: upgradePath);
      await upgraded.init();
      try {
        expect(await upgraded.getSyncCursor('store-9'), '2026-12-17T00:00:00Z');
        expect(await upgraded.pendingPrintJobCount(), 0);
        final inv = await upgraded.allocateOfflineInvoiceNumber(
          'C1',
          now: DateTime(2026, 12, 18),
        );
        expect(inv, 'OFF-C1-20261218-0001');
      } finally {
        await upgraded.close();
      }
    });
  });

  group('LAN /24 Discovery & ESC/POS DLE EOT 1/2/4 Status Parser', () {
    test('extractSubnet24Prefix and buildSubnet24Hosts handle IPs, CIDRs, and invalid inputs', () {
      expect(extractSubnet24Prefix('192.168.1.42'), '192.168.1');
      expect(extractSubnet24Prefix('10.20.30.0/24'), '10.20.30');
      expect(extractSubnet24Prefix('172.16.4'), '172.16.4');
      expect(extractSubnet24Prefix('999.1.1.1'), isNull);
      expect(extractSubnet24Prefix('not-an-ip'), isNull);
      expect(extractSubnet24Prefix(''), isNull);

      final all254 = buildSubnet24Hosts('192.168.1.0/24');
      expect(all254.length, 254);
      expect(all254.first, '192.168.1.1');
      expect(all254.last, '192.168.1.254');

      final excluded = buildSubnet24Hosts('192.168.1.42', excludeHost: '192.168.1.42');
      expect(excluded.length, 253);
      expect(excluded.contains('192.168.1.42'), isFalse);
    });

    test('EscPosPrinterStatus.parse accurately decodes Online, Offline, Cover Open, Paper Out & Paper Low', () {
      final ready = EscPosPrinterStatus.parse(
        reachable: true,
        status1: 0x12,
        status2: 0x12,
        status4: 0x12,
      );
      expect(ready.isReady, isTrue);
      expect(ready.online, isTrue);
      expect(ready.paperOut, isFalse);
      expect(ready.coverOpen, isFalse);
      expect(ready.statusLabel, 'Online (Ready)');

      final offline = EscPosPrinterStatus.parse(reachable: true, status1: 0x1A);
      expect(offline.online, isFalse);
      expect(offline.isReady, isFalse);
      expect(offline.statusLabel, 'Offline');

      final coverOpen = EscPosPrinterStatus.parse(
        reachable: true,
        status1: 0x1A,
        status2: 0x16,
      );
      expect(coverOpen.coverOpen, isTrue);
      expect(coverOpen.isReady, isFalse);
      expect(coverOpen.statusLabel, 'Cover Open');

      final paperOut = EscPosPrinterStatus.parse(
        reachable: true,
        status1: 0x1A,
        status2: 0x32,
        status4: 0x72,
      );
      expect(paperOut.paperOut, isTrue);
      expect(paperOut.isReady, isFalse);
      expect(paperOut.statusLabel, 'Paper Out');

      final paperLow = EscPosPrinterStatus.parse(
        reachable: true,
        status1: 0x12,
        status2: 0x12,
        status4: 0x1E,
      );
      expect(paperLow.paperNearEnd, isTrue);
      expect(paperLow.isReady, isTrue);
      expect(paperLow.statusLabel, 'Online (Paper Low)');

      final tcpOnly = EscPosPrinterStatus.parse(reachable: true);
      expect(tcpOnly.isReady, isTrue);
      expect(tcpOnly.statusLabel, 'Online (TCP 9100)');

      final unreachable = EscPosPrinterStatus.parse(reachable: false);
      expect(unreachable.isReady, isFalse);
      expect(unreachable.statusLabel, 'Offline / Unreachable');
    });

    test('LanDiscoveryService.probePrinterStatus queries live TCP ESC/POS responder via DLE EOT 1/2/4', () async {
      final server = await ServerSocket.bind(InternetAddress.loopbackIPv4, 0);
      final receivedCommands = <List<int>>[];

      server.listen((client) {
        client.listen((data) {
          receivedCommands.add(List<int>.from(data));
          if (data.length >= 3 && data[0] == 0x10 && data[1] == 0x04) {
            if (data[2] == 0x01) {
              client.add([0x12]); // Online
            } else if (data[2] == 0x02) {
              client.add([0x12]); // Cover closed, paper OK
            } else if (data[2] == 0x04) {
              client.add([0x1E]); // Paper near-end
            }
          }
        });
      });

      try {
        final status = await LanDiscoveryService.probePrinterStatus(
          '127.0.0.1',
          port: server.port,
        );
        expect(status.reachable, isTrue);
        expect(status.hasEscPosResponse, isTrue);
        expect(status.online, isTrue);
        expect(status.paperNearEnd, isTrue);
        expect(status.paperOut, isFalse);
        expect(status.statusLabel, 'Online (Paper Low)');
        expect(receivedCommands.first, EscPosStatusCommands.printerStatus);
      } finally {
        await server.close();
      }
    });
  });

  group('OTA Update Service & Sound Service Settings', () {
    test('AppUpdateService resolves canonical platform app keys, semver, and SHA-256 verification', () {
      expect(AppUpdateService.appKeyForPlatform('windows'), 'selfx-desktop-pos');
      expect(AppUpdateService.appKeyForPlatform('android'), 'selfx-android-pos');

      expect(compareSemver('2.0.0', '2.1.0'), lessThan(0));
      expect(compareSemver('v2.1.0+4', '2.1.0'), 0);
      expect(compareSemver('3.0.0', '2.9.9'), greaterThan(0));

      final sampleBytes = utf8.encode('selfx-pos-installer-payload');
      final digest = computeSha256Hex(sampleBytes);
      expect(digest.length, 64);
      expect(verifySha256Bytes(sampleBytes, digest), isTrue);
      expect(verifySha256Bytes(sampleBytes, digest.toUpperCase()), isTrue);
      expect(verifySha256Bytes(sampleBytes, '0' * 64), isFalse);

      final parsed = AppUpdateCheckResult.fromApiJson(
        {
          'data': {
            'update_available': true,
            'force_update': false,
            'current_version': '2.0.0',
            'latest_version': '2.2.0',
            'min_version': '1.9.0',
            'rollout_pct': 100,
            'notes': 'Direct USB & offline print queue',
            'download_url': 'https://pos.selfx.in/downloads/selfx-pos-2.2.0.exe',
            'sha256': digest,
          },
        },
        appKey: 'selfx-desktop-pos',
        platform: 'windows',
        fallbackCurrentVersion: '2.0.0',
      );
      expect(parsed.updateAvailable, isTrue);
      expect(parsed.latestVersion, '2.2.0');
      expect(parsed.hasInstallTarget, isTrue);
      expect(parsed.sha256, digest);
    });

    test('PosSoundSettings gates individual sound toggles and PosSoundService scales pitch cleanly', () {
      const settings = PosSoundSettings(
        enabled: true,
        tapSound: true,
        scanSound: false,
        checkoutSound: true,
        errorSound: false,
        newOrderAlertSound: true,
        pitchMultiplier: 1.25,
      );
      expect(settings.allows(PosSoundEffect.cartAdd), isTrue);
      expect(settings.allows(PosSoundEffect.scanBeep), isFalse);
      expect(settings.allows(PosSoundEffect.paymentSuccess), isTrue);
      expect(settings.allows(PosSoundEffect.errorBuzz), isFalse);
      expect(settings.allows(PosSoundEffect.newOrderChime), isTrue);

      final baseSpec = PosSoundService.toneSpecFor(PosSoundEffect.scanBeep, pitchMultiplier: 1.0);
      final highSpec = PosSoundService.toneSpecFor(PosSoundEffect.scanBeep, pitchMultiplier: 1.25);
      expect(highSpec.freqHz, greaterThan(baseSpec.freqHz));
      expect(highSpec.durationMs, baseSpec.durationMs);
    });
  });
}
