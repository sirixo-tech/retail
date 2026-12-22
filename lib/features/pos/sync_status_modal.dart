import 'package:flutter/material.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/pos_modal.dart';
import '../../core/theme.dart';
import '../../services/printer_service.dart';

/// Production Offline-to-Online Sync Center inside canonical PosGradientModal
/// with 1-click "Sync Sales & Flush Prints" (replays both offline sales outbox
/// and local SQLite `offline_print_queue` jobs!).
class SyncStatusModal extends StatefulWidget {
  final bool isOnline;
  final bool syncing;
  final int cachedSkuCount;
  final int pendingPrintJobsCount;
  final String? lastSyncIso;
  final List<OfflineSaleRecord> queue;
  final Future<void> Function() onSyncNow;
  final Future<void> Function() onFullCatalogSync;
  final Future<void> Function(String clientUuid) onDiscardRecord;
  final Future<PrintQueueFlushResult> Function()? onFlushPrintQueue;

  const SyncStatusModal({
    super.key,
    required this.isOnline,
    required this.syncing,
    required this.cachedSkuCount,
    this.pendingPrintJobsCount = 0,
    this.lastSyncIso,
    required this.queue,
    required this.onSyncNow,
    required this.onFullCatalogSync,
    required this.onDiscardRecord,
    this.onFlushPrintQueue,
  });

  @override
  State<SyncStatusModal> createState() => _SyncStatusModalState();
}

class _SyncStatusModalState extends State<SyncStatusModal> {
  bool _busy = false;
  String? _flushNotice;
  bool _flushError = false;

  Future<void> _triggerSyncAndFlush() async {
    setState(() {
      _busy = true;
      _flushNotice = null;
    });
    try {
      if (widget.isOnline) {
        await widget.onSyncNow();
      }
      if (widget.onFlushPrintQueue != null && widget.pendingPrintJobsCount > 0) {
        final res = await widget.onFlushPrintQueue!();
        if (mounted) {
          setState(() {
            _flushError = res.failedCount > 0 && res.printedCount == 0;
            _flushNotice = res.printedCount > 0
                ? 'Flushed ${res.printedCount} queued print(s)${res.remainingCount > 0 ? ' · ${res.remainingCount} remaining' : ''}.'
                : (res.lastError ?? 'No queued prints flushed.');
          });
        }
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _triggerFullCatalog() async {
    setState(() => _busy = true);
    try {
      await widget.onFullCatalogSync();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final waiting = widget.queue.where((r) => r.status != 'rejected').toList();
    final rejected = widget.queue.where((r) => r.status == 'rejected').toList();
    final pendingPrints = widget.pendingPrintJobsCount;
    final hasAnyPending = widget.queue.isNotEmpty || pendingPrints > 0;

    final (bannerBg, bannerIconBg, bannerColor, bannerIcon, headline, sub) = !widget.isOnline
        ? (
            PosTheme.roseBg,
            Colors.white,
            PosTheme.rose,
            Icons.cloud_off_rounded,
            "You're offline",
            'Bills & receipts are saved safely to local SQLite and sync automatically when reconnected.',
          )
        : hasAnyPending
            ? (
                PosTheme.amberBg,
                Colors.white,
                PosTheme.amber,
                Icons.cloud_upload_rounded,
                'Pending offline sync',
                '${waiting.length} sale(s) waiting · $pendingPrints queued print(s)${rejected.isNotEmpty ? ' · ${rejected.length} need attention' : ''}.',
              )
            : (
                PosTheme.emeraldBg,
                Colors.white,
                PosTheme.emerald,
                Icons.cloud_done_rounded,
                'All sales are synced',
                'Nothing is waiting on this device · ${widget.cachedSkuCount} SKUs cached locally.',
              );

    final canRunAction = !_busy && !widget.syncing && (widget.isOnline || pendingPrints > 0);

    return PosGradientModal(
      eyebrow: 'OFFLINE-TO-ONLINE SYNC',
      title: 'Sync & Offline Queue',
      subtitle: widget.lastSyncIso != null
          ? 'Last synced ${PosFormat.timeShort(widget.lastSyncIso)}'
          : (widget.isOnline ? 'Live connection active' : 'Operating offline'),
      icon: widget.isOnline ? Icons.cloud_done_rounded : Icons.cloud_off_rounded,
      maxWidth: 540,
      maxHeight: 660,
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            // Status Banner
            Container(
              padding: const EdgeInsets.all(13),
              decoration: BoxDecoration(
                color: bannerBg,
                borderRadius: BorderRadius.circular(15),
              ),
              child: Row(
                children: [
                  Container(
                    width: 40,
                    height: 40,
                    decoration: BoxDecoration(
                      color: bannerIconBg,
                      borderRadius: BorderRadius.circular(11),
                    ),
                    child: Icon(bannerIcon, color: bannerColor, size: 20),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          headline,
                          style: TextStyle(
                            fontSize: 14,
                            fontWeight: FontWeight.w800,
                            color: bannerColor,
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          sub,
                          style: TextStyle(
                            fontSize: 12,
                            color: bannerColor.withValues(alpha: 0.88),
                            height: 1.3,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),

            const SizedBox(height: 12),

            // 3 KPI Counters (Sales Waiting | Queued Prints | Rejected)
            Row(
              children: [
                Expanded(
                  child: _counterBox('${waiting.length}', 'Offline Sales', PosTheme.amber),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: _counterBox(
                    '$pendingPrints',
                    'Queued Prints',
                    pendingPrints > 0 ? PosTheme.accentViolet : PosTheme.emerald,
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: _counterBox('${rejected.length}', 'Rejected', PosTheme.rose),
                ),
              ],
            ),

            if (_flushNotice != null) ...[
              const SizedBox(height: 10),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                decoration: BoxDecoration(
                  color: _flushError ? PosTheme.roseBg : PosTheme.emeraldBg,
                  borderRadius: BorderRadius.circular(11),
                  border: Border.all(
                    color: _flushError ? PosTheme.roseBorder : PosTheme.emeraldBorder,
                  ),
                ),
                child: Text(
                  _flushNotice!,
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                    color: _flushError ? PosTheme.rose : PosTheme.emerald,
                  ),
                ),
              ),
            ],

            if (widget.queue.isNotEmpty) ...[
              const SizedBox(height: 14),
              Text(
                'LOCAL OFFLINE QUEUE (${widget.queue.length})',
                style: TextStyle(
                  fontSize: 10.5,
                  fontWeight: FontWeight.w800,
                  letterSpacing: 0.6,
                  color: PosTheme.mutedInkOf(context),
                ),
              ),
              const SizedBox(height: 8),
              ...widget.queue.map((rec) {
                final isRej = rec.status == 'rejected';
                return Container(
                  margin: const EdgeInsets.only(bottom: 8),
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: PosTheme.mutedSurfaceOf(context),
                    borderRadius: BorderRadius.circular(13),
                    border: Border.all(
                      color: isRej ? PosTheme.roseBorder : PosTheme.borderOf(context),
                    ),
                  ),
                  child: Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Text(
                                  rec.provisionalNumber,
                                  style: TextStyle(
                                    fontSize: 13,
                                    fontWeight: FontWeight.w800,
                                    color: PosTheme.inkOf(context),
                                  ),
                                ),
                                const SizedBox(width: 6),
                                Container(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 6,
                                    vertical: 1.5,
                                  ),
                                  decoration: BoxDecoration(
                                    color: isRej ? PosTheme.roseBg : PosTheme.amberBg,
                                    borderRadius: BorderRadius.circular(6),
                                  ),
                                  child: Text(
                                    rec.status.toUpperCase(),
                                    style: TextStyle(
                                      fontSize: 9.5,
                                      fontWeight: FontWeight.w800,
                                      color: isRej ? PosTheme.rose : PosTheme.amber,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                            Text(
                              '${PosFormat.inr(rec.totalPaise)} · ${PosFormat.timeShort(rec.rungUpAt)}',
                              style: TextStyle(
                                fontSize: 11.5,
                                color: PosTheme.mutedInkOf(context),
                              ),
                            ),
                            if (rec.lastError != null && rec.lastError!.isNotEmpty)
                              Padding(
                                padding: const EdgeInsets.only(top: 3),
                                child: Text(
                                  rec.lastError!,
                                  style: const TextStyle(
                                    fontSize: 11,
                                    color: PosTheme.rose,
                                  ),
                                ),
                              ),
                          ],
                        ),
                      ),
                      if (isRej)
                        IconButton(
                          tooltip: 'Discard rejected offline bill',
                          icon: const Icon(
                            Icons.delete_outline_rounded,
                            color: PosTheme.rose,
                            size: 18,
                          ),
                          onPressed: () async {
                            await widget.onDiscardRecord(rec.clientUuid);
                            if (context.mounted) Navigator.of(context).pop();
                          },
                        ),
                    ],
                  ),
                );
              }),
            ],
          ],
        ),
      ),
      footer: SizedBox(
        width: double.infinity,
        child: Wrap(
          alignment: WrapAlignment.spaceBetween,
          crossAxisAlignment: WrapCrossAlignment.center,
          spacing: 8,
          runSpacing: 8,
          children: [
            OutlinedButton.icon(
              onPressed:
                  (!widget.isOnline || _busy || widget.syncing) ? null : _triggerFullCatalog,
              style: OutlinedButton.styleFrom(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              ),
              icon: const Icon(Icons.download_rounded, size: 15),
              label: const Text('Refresh Catalog', style: TextStyle(fontSize: 12)),
            ),
            ElevatedButton.icon(
              onPressed: canRunAction ? _triggerSyncAndFlush : null,
              style: ElevatedButton.styleFrom(
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
              ),
              icon: (_busy || widget.syncing)
                  ? const SizedBox(
                      width: 14,
                      height: 14,
                      child: CircularProgressIndicator(
                        strokeWidth: 2,
                        color: Colors.white,
                      ),
                    )
                  : const Icon(Icons.sync_rounded, size: 15),
              label: Text(
                (_busy || widget.syncing) ? 'Syncing...' : 'Sync Sales & Flush Prints',
                style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _counterBox(String value, String label, Color accent) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: PosTheme.surfaceOf(context),
        borderRadius: BorderRadius.circular(13),
        border: Border.all(color: PosTheme.borderOf(context)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            value,
            style: TextStyle(
              fontSize: 19,
              fontWeight: FontWeight.w800,
              color: accent,
            ),
          ),
          Text(
            label,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              fontSize: 11,
              color: PosTheme.mutedInkOf(context),
            ),
          ),
        ],
      ),
    );
  }
}
