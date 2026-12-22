import 'dart:convert';
import '../core/models.dart';
import 'local_store_web.dart' if (dart.library.io) 'local_store_io.dart' as impl;

/// Queued raw ESC/POS print job persisted locally whenever direct USB / LAN /
/// Bluetooth printing fails (paper out, cable unplugged, Wi-Fi hiccup).
class OfflinePrintJob {
  final String id;
  final String storeId;
  final String jobType;
  final String? referenceId;
  final String payloadBase64;
  final int createdAt;
  final int attempts;
  final String? lastError;

  const OfflinePrintJob({
    required this.id,
    this.storeId = '',
    required this.jobType,
    this.referenceId,
    required this.payloadBase64,
    required this.createdAt,
    this.attempts = 0,
    this.lastError,
  });

  List<int> get payloadBytes => base64Decode(payloadBase64);

  OfflinePrintJob copyWith({
    String? storeId,
    int? attempts,
    String? lastError,
  }) =>
      OfflinePrintJob(
        id: id,
        storeId: storeId ?? this.storeId,
        jobType: jobType,
        referenceId: referenceId,
        payloadBase64: payloadBase64,
        createdAt: createdAt,
        attempts: attempts ?? this.attempts,
        lastError: lastError ?? this.lastError,
      );

  Map<String, dynamic> toRow() => {
        'id': id,
        'store_id': storeId,
        'job_type': jobType,
        'reference_id': referenceId,
        'payload_base64': payloadBase64,
        'created_at': createdAt,
        'attempts': attempts,
        'last_error': lastError,
      };

  factory OfflinePrintJob.fromRow(Map<String, dynamic> row) => OfflinePrintJob(
        id: (row['id'] ?? '').toString(),
        storeId: (row['store_id'] ?? '').toString(),
        jobType: (row['job_type'] ?? 'receipt').toString(),
        referenceId: row['reference_id']?.toString(),
        payloadBase64: (row['payload_base64'] ?? '').toString(),
        createdAt: (row['created_at'] as num?)?.toInt() ?? 0,
        attempts: (row['attempts'] as num?)?.toInt() ?? 0,
        lastError: row['last_error']?.toString(),
      );
}

/// Formats a sanitized monotonic offline invoice number:
/// `OFF-{TERMINAL}-{YYYYMMDD}-{SEQ}` (4-digit zero-padded sequence).
String formatOfflineInvoiceNumber({
  required String terminalCode,
  required DateTime date,
  required int sequence,
}) {
  final cleaned = terminalCode
      .trim()
      .toUpperCase()
      .replaceAll(RegExp(r'[^A-Z0-9]'), '');
  final term = cleaned.isEmpty ? 'POS' : cleaned;
  final y = date.year.toString().padLeft(4, '0');
  final m = date.month.toString().padLeft(2, '0');
  final d = date.day.toString().padLeft(2, '0');
  final seq = sequence.clamp(1, 999999).toString().padLeft(4, '0');
  return 'OFF-$term-$y$m$d-$seq';
}

/// Cross-platform offline-first local database abstraction:
/// - Android / iOS / macOS / Windows / Linux: real SQLite (sqflite / sqflite_common_ffi)
/// - Web: SharedPreferences structured JSON store
abstract class PosLocalStore {
  Future<void> init();
  Future<void> close() async {}

  Future<List<PosItem>> loadCatalog(String storeId);
  Future<void> upsertCatalog(String storeId, List<PosItem> items, {List<String> deletedIds = const []});
  Future<void> replaceCatalog(String storeId, List<PosItem> items);
  Future<void> decrementLocalStock(String storeId, Map<String, double> qtyByItemId);

  Future<List<OfflineSaleRecord>> listOfflineSales(String storeId);
  Future<void> enqueueOfflineSale(OfflineSaleRecord record);
  Future<void> markOfflineSaleError(String clientUuid, String status, String error);
  Future<void> removeOfflineSale(String clientUuid);

  Future<List<PosHeldCart>> listHeldCarts(String storeId);
  Future<void> saveHeldCart(String storeId, PosHeldCart cart);
  Future<void> deleteHeldCart(String storeId, String cartId);

  Future<String?> getSyncCursor(String storeId);
  Future<void> setSyncCursor(String storeId, String cursor);

  // Offline thermal print retry queue (store-scoped to prevent cross-store leaks)
  Future<void> enqueuePrintJob(OfflinePrintJob job);
  Future<List<OfflinePrintJob>> listPendingPrintJobs({String? storeId});
  Future<void> markPrintJobDone(String id);
  Future<void> markPrintJobFailed(String id, String error);
  Future<int> pendingPrintJobCount({String? storeId});

  // Crash-safe active cashier cart persistence
  Future<void> saveDraftCart(String storeId, Map<String, dynamic> draftJson);
  Future<Map<String, dynamic>?> loadDraftCart(String storeId);
  Future<void> clearDraftCart(String storeId);

  // Store-scoped cache wipe on sign-out (preserves unsynced offline sales outbox)
  Future<void> clearStoreCaches(String storeId);

  // Monotonic collision-free offline bill numbers: OFF-{TERMINAL}-{YYYYMMDD}-{SEQ}
  Future<String> allocateOfflineInvoiceNumber(String terminalCode, {DateTime? now});

  static PosLocalStore create({String? dbPathOverride}) =>
      impl.createLocalStore(dbPathOverride: dbPathOverride);
}
