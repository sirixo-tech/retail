import 'dart:convert';
import 'dart:math';
import 'package:shared_preferences/shared_preferences.dart';
import 'models.dart';

/// Generates an RFC 4122 UUIDv4 using a cryptographically secure RNG.
/// Used as stable action IDs and `Idempotency-Key` headers across offline replays.
String generateUuidV4() {
  final rng = Random.secure();
  final bytes = List<int>.generate(16, (_) => rng.nextInt(256));
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant 10xx
  final hex = bytes.map((b) => b.toRadixString(16).padLeft(2, '0')).join();
  return '${hex.substring(0, 8)}-'
      '${hex.substring(8, 12)}-'
      '${hex.substring(12, 16)}-'
      '${hex.substring(16, 20)}-'
      '${hex.substring(20, 32)}';
}

/// Persistent local queue for offline GPS heartbeats and status transitions.
/// Automatically survives app restarts and flushes in FIFO order when online.
///
/// Mutations during flush strictly target individual action IDs so any new
/// actions enqueued concurrently mid-flush are never overwritten or dropped.
class OfflineQueueStore {
  OfflineQueueStore({String storageKey = _defaultKey}) : _key = storageKey;

  static const String _defaultKey = 'selfx_driver_offline_queue_v1';
  static const int maxLocationBacklog = 15;

  final String _key;
  List<QueuedAction> _items = const [];

  List<QueuedAction> get items => List.unmodifiable(_items);
  int get length => _items.length;
  bool get isEmpty => _items.isEmpty;

  Future<List<QueuedAction>> load() async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(_key);
    if (raw == null || raw.isEmpty) {
      _items = const [];
      return _items;
    }
    try {
      final decoded = jsonDecode(raw);
      if (decoded is List) {
        _items = decoded
            .whereType<Map>()
            .map((e) => QueuedAction.fromJson(
                  e.map((k, v) => MapEntry(k.toString(), v)),
                ))
            .toList();
      } else {
        _items = const [];
      }
    } catch (_) {
      _items = const [];
    }
    return items;
  }

  Future<void> enqueue(QueuedAction action) async {
    final next = List<QueuedAction>.from(_items)..add(action);

    // Trim oldest location breadcrumbs if offline for an extended period while preserving all status updates.
    final locationIndices = <int>[];
    for (var i = 0; i < next.length; i++) {
      if (next[i].kind == 'location') locationIndices.add(i);
    }
    if (locationIndices.length > maxLocationBacklog) {
      final dropCount = locationIndices.length - maxLocationBacklog;
      final toDrop = locationIndices.take(dropCount).toSet();
      final filtered = <QueuedAction>[];
      for (var i = 0; i < next.length; i++) {
        if (!toDrop.contains(i)) filtered.add(next[i]);
      }
      _items = filtered;
    } else {
      _items = next;
    }
    await _persist();
  }

  /// Atomically removes specific completed/permanent-error action IDs and
  /// increments retry counts on specific retriable IDs without disturbing
  /// any newly enqueued actions added concurrently.
  Future<void> applyFlushOutcomes({
    Set<String> removeIds = const {},
    Set<String> incrementRetryIds = const {},
  }) async {
    if (removeIds.isEmpty && incrementRetryIds.isEmpty) return;
    final next = <QueuedAction>[];
    for (final item in _items) {
      if (removeIds.contains(item.id)) continue;
      if (incrementRetryIds.contains(item.id)) {
        next.add(item.incrementRetry());
      } else {
        next.add(item);
      }
    }
    _items = next;
    await _persist();
  }

  Future<void> removeByIds(Set<String> ids) async {
    if (ids.isEmpty) return;
    _items = _items.where((e) => !ids.contains(e.id)).toList();
    await _persist();
  }

  Future<void> incrementRetry(String id) async {
    _items = _items
        .map((e) => e.id == id ? e.incrementRetry() : e)
        .toList();
    await _persist();
  }

  Future<void> remove(String id) async {
    _items = _items.where((e) => e.id != id).toList();
    await _persist();
  }

  Future<void> clear() async {
    _items = const [];
    await _persist();
  }

  Future<void> _persist() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(
      _key,
      jsonEncode(_items.map((e) => e.toJson()).toList()),
    );
  }
}
