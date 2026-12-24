import 'dart:convert';
import 'package:shared_preferences/shared_preferences.dart';
import '../core/models.dart';
import 'local_store.dart';

PosLocalStore createLocalStore({String? dbPathOverride}) => _WebPosLocalStore();

class _WebPosLocalStore implements PosLocalStore {
  SharedPreferences? _prefs;

  static const String _kPrintQueueKey = 'pos_offline_print_queue';

  @override
  Future<void> init() async {
    _prefs ??= await SharedPreferences.getInstance();
  }

  @override
  Future<void> close() async {}

  Future<SharedPreferences> get _p async {
    await init();
    return _prefs!;
  }

  List<dynamic> _safeDecodeList(String? raw) {
    if (raw == null || raw.isEmpty) return const [];
    try {
      final decoded = jsonDecode(raw);
      if (decoded is List) return decoded;
    } catch (_) {}
    return const [];
  }

  @override
  Future<List<PosItem>> loadCatalog(String storeId) async {
    final raw = (await _p).getString('pos_catalog_$storeId');
    final list = _safeDecodeList(raw);
    final items = <PosItem>[];
    for (final e in list) {
      if (e is Map) {
        try {
          items.add(PosItem.fromJson(Map<String, dynamic>.from(e)));
        } catch (_) {}
      }
    }
    return items;
  }

  @override
  Future<void> upsertCatalog(String storeId, List<PosItem> items, {List<String> deletedIds = const []}) async {
    final existing = await loadCatalog(storeId);
    final byId = {for (final i in existing) i.id: i};
    for (final item in items) {
      byId[item.id] = item;
    }
    for (final d in deletedIds) {
      byId.remove(d);
    }
    await replaceCatalog(storeId, byId.values.toList());
  }

  @override
  Future<void> replaceCatalog(String storeId, List<PosItem> items) async {
    await (await _p).setString(
      'pos_catalog_$storeId',
      jsonEncode(items.map((e) => e.toJson()).toList()),
    );
  }

  @override
  Future<void> decrementLocalStock(String storeId, Map<String, double> qtyByItemId) async {
    final existing = await loadCatalog(storeId);
    final next = existing.map((item) {
      final dec = qtyByItemId[item.id];
      if (dec == null || !item.trackStock) return item;
      final m = item.toJson()
        ..['on_hand'] = (item.onHand - dec).clamp(0.0, double.infinity);
      if (item.available != null) {
        m['available'] = (item.available! - dec).clamp(0.0, double.infinity);
      }
      return PosItem.fromJson(m);
    }).toList();
    await replaceCatalog(storeId, next);
  }

  @override
  Future<List<OfflineSaleRecord>> listOfflineSales(String storeId) async {
    final raw = (await _p).getString('pos_outbox_$storeId');
    final list = _safeDecodeList(raw);
    final out = <OfflineSaleRecord>[];
    for (final e in list) {
      if (e is Map) {
        try {
          out.add(OfflineSaleRecord.fromRow(Map<String, dynamic>.from(e)));
        } catch (_) {}
      }
    }
    return out;
  }

  Future<void> _saveOutbox(String storeId, List<OfflineSaleRecord> list) async {
    await (await _p).setString(
      'pos_outbox_$storeId',
      jsonEncode(list.map((e) => e.toRow()).toList()),
    );
  }

  @override
  Future<void> enqueueOfflineSale(OfflineSaleRecord record) async {
    final list = await listOfflineSales(record.storeId);
    list.removeWhere((e) => e.clientUuid == record.clientUuid);
    list.add(record);
    await _saveOutbox(record.storeId, list);
  }

  @override
  Future<void> markOfflineSaleError(String clientUuid, String status, String error) async {
    final p = await _p;
    for (final k in p.getKeys().where((k) => k.startsWith('pos_outbox_'))) {
      final storeId = k.substring('pos_outbox_'.length);
      final list = await listOfflineSales(storeId);
      var changed = false;
      final next = list.map((r) {
        if (r.clientUuid != clientUuid) return r;
        changed = true;
        return OfflineSaleRecord(
          clientUuid: r.clientUuid,
          storeId: r.storeId,
          provisionalNumber: r.provisionalNumber,
          rungUpAt: r.rungUpAt,
          totalPaise: r.totalPaise,
          status: status,
          lastError: error,
          payload: r.payload,
        );
      }).toList();
      if (changed) await _saveOutbox(storeId, next);
    }
  }

  @override
  Future<void> removeOfflineSale(String clientUuid) async {
    final p = await _p;
    for (final k in p.getKeys().where((k) => k.startsWith('pos_outbox_'))) {
      final storeId = k.substring('pos_outbox_'.length);
      final list = await listOfflineSales(storeId);
      final before = list.length;
      list.removeWhere((e) => e.clientUuid == clientUuid);
      if (list.length != before) await _saveOutbox(storeId, list);
    }
  }

  @override
  Future<List<PosHeldCart>> listHeldCarts(String storeId) async {
    final raw = (await _p).getString('pos_holds_$storeId');
    final list = _safeDecodeList(raw);
    final carts = <PosHeldCart>[];
    for (final e in list) {
      if (e is Map) {
        try {
          carts.add(PosHeldCart.fromJson(Map<String, dynamic>.from(e)));
        } catch (_) {}
      }
    }
    return carts;
  }

  @override
  Future<void> saveHeldCart(String storeId, PosHeldCart cart) async {
    final list = await listHeldCarts(storeId);
    list.removeWhere((e) => e.id == cart.id);
    list.insert(0, cart);
    await (await _p).setString(
      'pos_holds_$storeId',
      jsonEncode(list.map((e) => e.toJson()).toList()),
    );
  }

  @override
  Future<void> deleteHeldCart(String storeId, String cartId) async {
    final list = await listHeldCarts(storeId);
    list.removeWhere((e) => e.id == cartId);
    await (await _p).setString(
      'pos_holds_$storeId',
      jsonEncode(list.map((e) => e.toJson()).toList()),
    );
  }

  @override
  Future<String?> getSyncCursor(String storeId) async =>
      (await _p).getString('pos_cursor_$storeId');

  @override
  Future<void> setSyncCursor(String storeId, String cursor) async =>
      (await _p).setString('pos_cursor_$storeId', cursor);

  // ==================== OFFLINE PRINT QUEUE ====================

  Future<void> _savePrintQueue(List<OfflinePrintJob> jobs) async {
    await (await _p).setString(
      _kPrintQueueKey,
      jsonEncode(jobs.map((j) => j.toRow()).toList()),
    );
  }

  Future<List<OfflinePrintJob>> _loadAllPrintJobs() async {
    final raw = (await _p).getString(_kPrintQueueKey);
    final list = _safeDecodeList(raw);
    final jobs = <OfflinePrintJob>[];
    for (final e in list) {
      if (e is Map) {
        try {
          jobs.add(OfflinePrintJob.fromRow(Map<String, dynamic>.from(e)));
        } catch (_) {}
      }
    }
    jobs.sort((a, b) => a.createdAt.compareTo(b.createdAt));
    return jobs;
  }

  @override
  Future<void> enqueuePrintJob(OfflinePrintJob job) async {
    final list = await _loadAllPrintJobs();
    list.removeWhere((j) => j.id == job.id);
    list.add(job);
    list.sort((a, b) => a.createdAt.compareTo(b.createdAt));
    await _savePrintQueue(list);
  }

  @override
  Future<List<OfflinePrintJob>> listPendingPrintJobs({String? storeId}) async {
    final all = await _loadAllPrintJobs();
    final filter = storeId?.trim() ?? '';
    if (filter.isEmpty) return all;
    return all.where((j) => j.storeId == filter).toList();
  }

  @override
  Future<void> markPrintJobDone(String id) async {
    final list = await _loadAllPrintJobs();
    final before = list.length;
    list.removeWhere((j) => j.id == id);
    if (list.length != before) {
      await _savePrintQueue(list);
    }
  }

  @override
  Future<void> markPrintJobFailed(String id, String error) async {
    final list = await _loadAllPrintJobs();
    var changed = false;
    final updated = list.map((j) {
      if (j.id != id) return j;
      changed = true;
      return j.copyWith(attempts: j.attempts + 1, lastError: error);
    }).toList();
    if (changed) {
      await _savePrintQueue(updated);
    }
  }

  @override
  Future<int> pendingPrintJobCount({String? storeId}) async =>
      (await listPendingPrintJobs(storeId: storeId)).length;

  // ==================== CRASH-SAFE DRAFT CART ====================

  @override
  Future<void> saveDraftCart(String storeId, Map<String, dynamic> draftJson) async {
    await (await _p).setString('pos_draft_cart_$storeId', jsonEncode(draftJson));
  }

  @override
  Future<Map<String, dynamic>?> loadDraftCart(String storeId) async {
    final raw = (await _p).getString('pos_draft_cart_$storeId');
    if (raw == null || raw.isEmpty) return null;
    try {
      final decoded = jsonDecode(raw);
      if (decoded is Map) {
        return Map<String, dynamic>.from(decoded);
      }
    } catch (_) {}
    return null;
  }

  @override
  Future<void> clearDraftCart(String storeId) async {
    await (await _p).remove('pos_draft_cart_$storeId');
  }

  @override
  Future<void> clearStoreCaches(String storeId) async {
    if (storeId.trim().isEmpty) return;
    final p = await _p;
    await p.remove('pos_catalog_$storeId');
    await p.remove('pos_draft_cart_$storeId');
    await p.remove('pos_holds_$storeId');
    await p.remove('pos_cursor_$storeId');
    final remainingPrints =
        (await _loadAllPrintJobs()).where((j) => j.storeId != storeId).toList();
    await _savePrintQueue(remainingPrints);
  }

  // ==================== OFFLINE INVOICE SEQUENCE ====================

  @override
  Future<String> allocateOfflineInvoiceNumber(
    String terminalCode, {
    DateTime? now,
  }) async {
    final p = await _p;
    final dt = now ?? DateTime.now();
    final cleanedTerm = terminalCode
        .trim()
        .toUpperCase()
        .replaceAll(RegExp(r'[^A-Z0-9]'), '');
    final term = cleanedTerm.isEmpty ? 'POS' : cleanedTerm;
    final dayKey =
        '${dt.year.toString().padLeft(4, '0')}${dt.month.toString().padLeft(2, '0')}${dt.day.toString().padLeft(2, '0')}';
    final prefKey = 'pos_off_inv_seq_${term}_$dayKey';
    final nextSeq = (p.getInt(prefKey) ?? 0) + 1;
    await p.setInt(prefKey, nextSeq);
    return formatOfflineInvoiceNumber(
      terminalCode: term,
      date: dt,
      sequence: nextSeq,
    );
  }
}
