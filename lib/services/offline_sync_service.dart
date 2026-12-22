import '../core/models.dart';
import '../data/local_store.dart';
import '../data/pos_api_client.dart';

/// Result summary from syncing pending offline counter sales (`F-08`).
class OfflineSalesSyncResult {
  final int syncedCount;
  final int duplicateCount;
  final int rejectedCount;
  final int batchesSent;
  final List<OfflineSaleRecord> remaining;

  const OfflineSalesSyncResult({
    required this.syncedCount,
    required this.duplicateCount,
    required this.rejectedCount,
    required this.batchesSent,
    required this.remaining,
  });

  int get clearedCount => syncedCount + duplicateCount;
}

/// Shared offline POS outbox sync service (`F-08`):
/// - Uploads only non-rejected outbox sales (or all if [includeRejected] is true).
/// - Chunks requests strictly to `<= 50` sales per API call (matching backend `max:50`).
/// - Parses backend's canonical `{results: [{client_uuid, status, rejection_reason, ...}]}`
///   response (while retaining fallback support for legacy `{synced, rejected}` lists).
/// - Deletes `synced` and `duplicate` records from SQLite; marks `rejected` records
///   with `rejection_reason` so cashiers can inspect & resolve them in `SyncStatusModal`
///   without infinite retry loops.
class PosOfflineSyncService {
  static const int maxBatchSize = 50;

  static Future<OfflineSalesSyncResult> syncStoreOutbox({
    required PosApiClient api,
    required PosLocalStore local,
    required String storeId,
    bool includeRejected = false,
  }) async {
    final allPending = await local.listOfflineSales(storeId);
    final toUpload = includeRejected
        ? allPending
        : allPending.where((r) => r.status != 'rejected').toList();

    if (toUpload.isEmpty) {
      return OfflineSalesSyncResult(
        syncedCount: 0,
        duplicateCount: 0,
        rejectedCount: 0,
        batchesSent: 0,
        remaining: allPending,
      );
    }

    var syncedTotal = 0;
    var duplicateTotal = 0;
    var rejectedTotal = 0;
    var batchesSent = 0;

    for (var start = 0; start < toUpload.length; start += maxBatchSize) {
      final end = (start + maxBatchSize).clamp(0, toUpload.length);
      final chunk = toUpload.sublist(start, end);
      batchesSent++;

      final res = await api.syncOfflineSales(
        storeId,
        chunk.map((e) => e.payload).toList(),
      );

      final parsed = await applySyncResponse(local: local, response: res);
      syncedTotal += parsed.synced;
      duplicateTotal += parsed.duplicate;
      rejectedTotal += parsed.rejected;
    }

    final remaining = await local.listOfflineSales(storeId);
    return OfflineSalesSyncResult(
      syncedCount: syncedTotal,
      duplicateCount: duplicateTotal,
      rejectedCount: rejectedTotal,
      batchesSent: batchesSent,
      remaining: remaining,
    );
  }

  /// Applies a single `POST /api/v1/stores/{store}/sales/sync` response map to
  /// [local] SQLite outbox.
  static Future<({int synced, int duplicate, int rejected})> applySyncResponse({
    required PosLocalStore local,
    required Map<String, dynamic> response,
  }) async {
    var synced = 0;
    var duplicate = 0;
    var rejected = 0;

    final rawResults = response['results'];
    if (rawResults is List) {
      for (final entry in rawResults) {
        if (entry is! Map) continue;
        final uuid = entry['client_uuid']?.toString().trim() ?? '';
        if (uuid.isEmpty) continue;
        final status = (entry['status'] ?? '').toString().toLowerCase().trim();
        if (status == 'synced' || status == 'ok' || status == 'created') {
          await local.removeOfflineSale(uuid);
          synced++;
        } else if (status == 'duplicate' || status == 'already_synced') {
          await local.removeOfflineSale(uuid);
          duplicate++;
        } else if (status == 'rejected' || status == 'failed' || status == 'error') {
          final reason = (entry['rejection_reason'] ??
                  entry['error'] ??
                  entry['message'] ??
                  entry['rejection_code'] ??
                  'Rejected by server')
              .toString()
              .trim();
          await local.markOfflineSaleError(
            uuid,
            'rejected',
            reason.isEmpty ? 'Rejected by server' : reason,
          );
          rejected++;
        }
      }
      return (synced: synced, duplicate: duplicate, rejected: rejected);
    }

    // Legacy fallback shape `{ synced: [...], rejected: [...] }`.
    final legacySynced = response['synced'] as List? ?? const [];
    for (final s in legacySynced) {
      final id = (s is Map ? s['client_uuid'] : s)?.toString().trim();
      if (id != null && id.isNotEmpty) {
        await local.removeOfflineSale(id);
        synced++;
      }
    }
    final legacyRejected = response['rejected'] as List? ?? const [];
    for (final r in legacyRejected) {
      if (r is Map && r['client_uuid'] != null) {
        final reason = (r['rejection_reason'] ?? r['error'] ?? 'Rejected by server')
            .toString()
            .trim();
        await local.markOfflineSaleError(
          r['client_uuid'].toString().trim(),
          'rejected',
          reason.isEmpty ? 'Rejected by server' : reason,
        );
        rejected++;
      }
    }
    return (synced: synced, duplicate: duplicate, rejected: rejected);
  }
}
