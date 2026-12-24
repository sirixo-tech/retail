import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';
import 'package:sqflite_common_ffi/sqflite_common_ffi.dart';
import '../core/models.dart';
import '../core/observability.dart';
import 'local_store.dart';

PosLocalStore createLocalStore({String? dbPathOverride}) =>
    _SqlitePosLocalStore(dbPathOverride: dbPathOverride);

class _SqlitePosLocalStore implements PosLocalStore {
  final String? dbPathOverride;
  Database? _db;
  Completer<void>? _initCompleter;

  _SqlitePosLocalStore({this.dbPathOverride});

  static Future<void> _createV2Tables(Database db) async {
    await db.execute('''
      CREATE TABLE IF NOT EXISTS offline_print_queue (
        id TEXT PRIMARY KEY,
        store_id TEXT NOT NULL DEFAULT '',
        job_type TEXT NOT NULL,
        reference_id TEXT,
        payload_base64 TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT
      )
    ''');
    await db.execute('''
      CREATE TABLE IF NOT EXISTS draft_cart (
        store_id TEXT PRIMARY KEY,
        cart_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      )
    ''');
    await db.execute('''
      CREATE TABLE IF NOT EXISTS offline_invoice_sequence (
        seq_key TEXT PRIMARY KEY,
        last_seq INTEGER NOT NULL
      )
    ''');
  }

  static Future<void> _upgradeToV3(Database db) async {
    final cols = await db.rawQuery('PRAGMA table_info(offline_print_queue)');
    final hasStoreId = cols.any((c) => c['name']?.toString() == 'store_id');
    if (!hasStoreId) {
      await db.execute(
        "ALTER TABLE offline_print_queue ADD COLUMN store_id TEXT NOT NULL DEFAULT ''",
      );
    }
    await db.execute(
      'CREATE INDEX IF NOT EXISTS idx_print_queue_store_created ON offline_print_queue (store_id, created_at)',
    );
  }

  @override
  Future<void> init() async {
    if (_db != null && _db!.isOpen) return;
    final inFlight = _initCompleter;
    if (inFlight != null) {
      return inFlight.future;
    }

    final completer = Completer<void>();
    _initCompleter = completer;

    try {
      if (Platform.isWindows || Platform.isLinux || Platform.isMacOS) {
        sqfliteFfiInit();
        databaseFactory = databaseFactoryFfi;
      }
      late final String dbPath;
      if (dbPathOverride != null && dbPathOverride!.trim().isNotEmpty) {
        dbPath = dbPathOverride!.trim();
        if (dbPath != inMemoryDatabasePath) {
          final parent = Directory(p.dirname(dbPath));
          if (!await parent.exists()) {
            await parent.create(recursive: true);
          }
        }
      } else {
        final dir = await getApplicationSupportDirectory();
        await dir.create(recursive: true);
        dbPath = p.join(dir.path, 'selfx_pos_v2.db');
      }
      _db = await openDatabase(
        dbPath,
        version: 3,
        onConfigure: (db) async {
          try {
            await db.rawQuery('PRAGMA busy_timeout = 5000');
          } catch (_) {}
          if (dbPath != inMemoryDatabasePath) {
            try {
              await db.rawQuery('PRAGMA journal_mode = WAL');
            } catch (_) {}
          }
        },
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
          await _createV2Tables(db);
          await _upgradeToV3(db);
        },
        onUpgrade: (db, oldVersion, newVersion) async {
          if (oldVersion < 2) {
            await _createV2Tables(db);
          }
          if (oldVersion < 3) {
            await _upgradeToV3(db);
          }
        },
      );
      completer.complete();
    } catch (err, st) {
      completer.completeError(err, st);
      rethrow;
    } finally {
      if (identical(_initCompleter, completer)) {
        _initCompleter = null;
      }
    }
  }

  @override
  Future<void> close() async {
    final pending = _initCompleter;
    if (pending != null) {
      try {
        await pending.future;
      } catch (_) {}
    }
    final db = _db;
    _db = null;
    if (db != null && db.isOpen) {
      await db.close();
    }
  }

  Database get _requireDb {
    final db = _db;
    if (db == null || !db.isOpen) {
      throw StateError('PosLocalStore.init() must be called first');
    }
    return db;
  }

  Map<String, dynamic>? _safeDecodeMap(String? raw, String context) {
    if (raw == null || raw.isEmpty) return null;
    try {
      final decoded = jsonDecode(raw);
      if (decoded is Map) {
        return Map<String, dynamic>.from(decoded);
      }
    } catch (err) {
      Observability.addBreadcrumb(
        'sqlite',
        'Skipped corrupted JSON row in $context: $err',
        level: 'warning',
      );
    }
    return null;
  }

  @override
  Future<List<PosItem>> loadCatalog(String storeId) async {
    await init();
    final rows = await _requireDb.query(
      'catalog_cache',
      where: 'store_id = ?',
      whereArgs: [storeId],
      orderBy: 'name ASC',
    );
    final items = <PosItem>[];
    for (final r in rows) {
      final map = _safeDecodeMap(r['item_json'] as String?, 'catalog_cache');
      if (map != null) {
        try {
          items.add(PosItem.fromJson(map));
        } catch (err) {
          Observability.addBreadcrumb(
            'sqlite',
            'Skipped unparseable catalog row: $err',
            level: 'warning',
          );
        }
      }
    }
    return items;
  }

  @override
  Future<void> upsertCatalog(
    String storeId,
    List<PosItem> items, {
    List<String> deletedIds = const [],
  }) async {
    await init();
    final now = DateTime.now().millisecondsSinceEpoch;
    await _requireDb.transaction((txn) async {
      final batch = txn.batch();
      for (final item in items) {
        batch.insert(
          'catalog_cache',
          {
            'store_id': storeId,
            'item_id': item.id,
            'sku': item.sku,
            'name': item.name,
            'item_json': jsonEncode(item.toJson()),
            'updated_at': now,
          },
          conflictAlgorithm: ConflictAlgorithm.replace,
        );
      }
      for (final delId in deletedIds) {
        batch.delete(
          'catalog_cache',
          where: 'store_id = ? AND item_id = ?',
          whereArgs: [storeId, delId],
        );
      }
      await batch.commit(noResult: true);
    });
  }

  @override
  Future<void> replaceCatalog(String storeId, List<PosItem> items) async {
    await init();
    final now = DateTime.now().millisecondsSinceEpoch;
    await _requireDb.transaction((txn) async {
      await txn.delete('catalog_cache', where: 'store_id = ?', whereArgs: [storeId]);
      final batch = txn.batch();
      for (final item in items) {
        batch.insert(
          'catalog_cache',
          {
            'store_id': storeId,
            'item_id': item.id,
            'sku': item.sku,
            'name': item.name,
            'item_json': jsonEncode(item.toJson()),
            'updated_at': now,
          },
          conflictAlgorithm: ConflictAlgorithm.replace,
        );
      }
      await batch.commit(noResult: true);
    });
  }

  @override
  Future<void> decrementLocalStock(String storeId, Map<String, double> qtyByItemId) async {
    if (qtyByItemId.isEmpty) return;
    await init();
    final now = DateTime.now().millisecondsSinceEpoch;
    await _requireDb.transaction((txn) async {
      for (final entry in qtyByItemId.entries) {
        if (entry.value <= 0) continue;
        final rows = await txn.query(
          'catalog_cache',
          where: 'store_id = ? AND item_id = ?',
          whereArgs: [storeId, entry.key],
          limit: 1,
        );
        if (rows.isEmpty) continue;
        final map = _safeDecodeMap(rows.first['item_json'] as String?, 'decrementLocalStock');
        if (map == null) continue;
        final item = PosItem.fromJson(map);
        if (!item.trackStock) continue;
        final next = (item.onHand - entry.value).clamp(0.0, double.infinity);
        final updatedMap = item.toJson()..['on_hand'] = next;
        if (item.available != null) {
          updatedMap['available'] =
              (item.available! - entry.value).clamp(0.0, double.infinity);
        }
        await txn.update(
          'catalog_cache',
          {
            'item_json': jsonEncode(updatedMap),
            'updated_at': now,
          },
          where: 'store_id = ? AND item_id = ?',
          whereArgs: [storeId, entry.key],
        );
      }
    });
  }

  @override
  Future<List<OfflineSaleRecord>> listOfflineSales(String storeId) async {
    await init();
    final rows = await _requireDb.query(
      'offline_sales_outbox',
      where: 'store_id = ?',
      whereArgs: [storeId],
      orderBy: 'rung_up_at ASC',
    );
    final records = <OfflineSaleRecord>[];
    for (final r in rows) {
      try {
        records.add(OfflineSaleRecord.fromRow(r));
      } catch (err) {
        Observability.addBreadcrumb(
          'sqlite',
          'Skipped corrupted offline_sales_outbox row: $err',
          level: 'warning',
        );
      }
    }
    return records;
  }

  @override
  Future<void> enqueueOfflineSale(OfflineSaleRecord record) async {
    await init();
    await _requireDb.insert(
      'offline_sales_outbox',
      record.toRow(),
      conflictAlgorithm: ConflictAlgorithm.replace,
    );
  }

  @override
  Future<void> markOfflineSaleError(String clientUuid, String status, String error) async {
    await init();
    await _requireDb.update(
      'offline_sales_outbox',
      {'status': status, 'last_error': error},
      where: 'client_uuid = ?',
      whereArgs: [clientUuid],
    );
  }

  @override
  Future<void> removeOfflineSale(String clientUuid) async {
    await init();
    await _requireDb.delete(
      'offline_sales_outbox',
      where: 'client_uuid = ?',
      whereArgs: [clientUuid],
    );
  }

  @override
  Future<List<PosHeldCart>> listHeldCarts(String storeId) async {
    await init();
    final rows = await _requireDb.query(
      'held_carts',
      where: 'store_id = ?',
      whereArgs: [storeId],
      orderBy: 'created_at DESC',
    );
    final carts = <PosHeldCart>[];
    for (final r in rows) {
      final map = _safeDecodeMap(r['cart_json'] as String?, 'held_carts');
      if (map != null) {
        try {
          carts.add(PosHeldCart.fromJson(map));
        } catch (err) {
          Observability.addBreadcrumb(
            'sqlite',
            'Skipped corrupted held_carts row: $err',
            level: 'warning',
          );
        }
      }
    }
    return carts;
  }

  @override
  Future<void> saveHeldCart(String storeId, PosHeldCart cart) async {
    await init();
    await _requireDb.insert(
      'held_carts',
      {
        'cart_id': cart.id,
        'store_id': storeId,
        'cart_json': jsonEncode(cart.toJson()),
        'created_at': DateTime.now().millisecondsSinceEpoch,
      },
      conflictAlgorithm: ConflictAlgorithm.replace,
    );
  }

  @override
  Future<void> deleteHeldCart(String storeId, String cartId) async {
    await init();
    await _requireDb.delete(
      'held_carts',
      where: 'store_id = ? AND cart_id = ?',
      whereArgs: [storeId, cartId],
    );
  }

  @override
  Future<String?> getSyncCursor(String storeId) async {
    await init();
    final rows = await _requireDb.query(
      'sync_meta',
      where: 'meta_key = ?',
      whereArgs: ['cursor:$storeId'],
    );
    if (rows.isEmpty) return null;
    return rows.first['meta_val'] as String?;
  }

  @override
  Future<void> setSyncCursor(String storeId, String cursor) async {
    await init();
    await _requireDb.insert(
      'sync_meta',
      {'meta_key': 'cursor:$storeId', 'meta_val': cursor},
      conflictAlgorithm: ConflictAlgorithm.replace,
    );
  }

  // ==================== OFFLINE PRINT QUEUE ====================

  @override
  Future<void> enqueuePrintJob(OfflinePrintJob job) async {
    await init();
    await _requireDb.insert(
      'offline_print_queue',
      job.toRow(),
      conflictAlgorithm: ConflictAlgorithm.replace,
    );
  }

  @override
  Future<List<OfflinePrintJob>> listPendingPrintJobs({String? storeId}) async {
    await init();
    final filterStore = storeId?.trim() ?? '';
    final rows = filterStore.isNotEmpty
        ? await _requireDb.query(
            'offline_print_queue',
            where: 'store_id = ?',
            whereArgs: [filterStore],
            orderBy: 'created_at ASC',
          )
        : await _requireDb.query(
            'offline_print_queue',
            orderBy: 'created_at ASC',
          );
    return rows.map(OfflinePrintJob.fromRow).toList();
  }

  @override
  Future<void> markPrintJobDone(String id) async {
    await init();
    await _requireDb.delete(
      'offline_print_queue',
      where: 'id = ?',
      whereArgs: [id],
    );
  }

  @override
  Future<void> markPrintJobFailed(String id, String error) async {
    await init();
    await _requireDb.rawUpdate(
      '''
      UPDATE offline_print_queue
      SET attempts = attempts + 1, last_error = ?
      WHERE id = ?
      ''',
      [error, id],
    );
  }

  @override
  Future<int> pendingPrintJobCount({String? storeId}) async {
    await init();
    final filterStore = storeId?.trim() ?? '';
    final rows = filterStore.isNotEmpty
        ? await _requireDb.rawQuery(
            'SELECT COUNT(*) AS cnt FROM offline_print_queue WHERE store_id = ?',
            [filterStore],
          )
        : await _requireDb.rawQuery(
            'SELECT COUNT(*) AS cnt FROM offline_print_queue',
          );
    if (rows.isEmpty) return 0;
    return (rows.first['cnt'] as num?)?.toInt() ?? 0;
  }

  // ==================== CRASH-SAFE DRAFT CART ====================

  @override
  Future<void> saveDraftCart(String storeId, Map<String, dynamic> draftJson) async {
    await init();
    await _requireDb.insert(
      'draft_cart',
      {
        'store_id': storeId,
        'cart_json': jsonEncode(draftJson),
        'updated_at': DateTime.now().millisecondsSinceEpoch,
      },
      conflictAlgorithm: ConflictAlgorithm.replace,
    );
  }

  @override
  Future<Map<String, dynamic>?> loadDraftCart(String storeId) async {
    await init();
    final rows = await _requireDb.query(
      'draft_cart',
      where: 'store_id = ?',
      whereArgs: [storeId],
    );
    if (rows.isEmpty) return null;
    return _safeDecodeMap(rows.first['cart_json'] as String?, 'draft_cart');
  }

  @override
  Future<void> clearDraftCart(String storeId) async {
    await init();
    await _requireDb.delete(
      'draft_cart',
      where: 'store_id = ?',
      whereArgs: [storeId],
    );
  }

  @override
  Future<void> clearStoreCaches(String storeId) async {
    if (storeId.trim().isEmpty) return;
    await init();
    await _requireDb.transaction((txn) async {
      await txn.delete('catalog_cache', where: 'store_id = ?', whereArgs: [storeId]);
      await txn.delete('draft_cart', where: 'store_id = ?', whereArgs: [storeId]);
      await txn.delete('held_carts', where: 'store_id = ?', whereArgs: [storeId]);
      await txn.delete('sync_meta', where: 'meta_key = ?', whereArgs: ['cursor:$storeId']);
      await txn.delete('offline_print_queue', where: 'store_id = ?', whereArgs: [storeId]);
    });
  }

  // ==================== OFFLINE INVOICE SEQUENCE ====================

  @override
  Future<String> allocateOfflineInvoiceNumber(
    String terminalCode, {
    DateTime? now,
  }) async {
    await init();
    final dt = now ?? DateTime.now();
    final cleanedTerm = terminalCode
        .trim()
        .toUpperCase()
        .replaceAll(RegExp(r'[^A-Z0-9]'), '');
    final term = cleanedTerm.isEmpty ? 'POS' : cleanedTerm;
    final dayKey =
        '${dt.year.toString().padLeft(4, '0')}${dt.month.toString().padLeft(2, '0')}${dt.day.toString().padLeft(2, '0')}';
    final seqKey = '$term:$dayKey';

    final nextSeq = await _requireDb.transaction<int>((txn) async {
      final rows = await txn.query(
        'offline_invoice_sequence',
        where: 'seq_key = ?',
        whereArgs: [seqKey],
      );
      final next = rows.isEmpty ? 1 : (((rows.first['last_seq'] as num?)?.toInt() ?? 0) + 1);
      await txn.insert(
        'offline_invoice_sequence',
        {'seq_key': seqKey, 'last_seq': next},
        conflictAlgorithm: ConflictAlgorithm.replace,
      );
      return next;
    });

    return formatOfflineInvoiceNumber(
      terminalCode: term,
      date: dt,
      sequence: nextSeq,
    );
  }
}
