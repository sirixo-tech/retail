import 'package:flutter/material.dart';
import '../../../core/formatters.dart';
import '../../../core/models.dart';
import '../../../core/pos_toast.dart';
import '../../../core/theme.dart';
import '../../../data/pos_api_client.dart';
import '../../../widgets/pos_error_state.dart';
import '../../pos/barcode_scanner_sheet.dart';
import '../pos_inventory_models.dart';
import '../widgets/pos_inventory_widgets.dart';

class _CycleCountEntry {
  final String storeItemId;
  final String sku;
  final String name;
  final double expectedQty;
  final TextEditingController countedCtrl;

  _CycleCountEntry({
    required this.storeItemId,
    required this.sku,
    required this.name,
    required this.expectedQty,
    double? initialCount,
  }) : countedCtrl = TextEditingController(
          text: PosFormat.qty(initialCount ?? expectedQty),
        );

  double get countedQty => double.tryParse(countedCtrl.text.trim()) ?? 0;
  double get variance => countedQty - expectedQty;

  void dispose() => countedCtrl.dispose();
}

/// Module 5: Cycle Counts — Barcode-scanner-first New Count tab (HID barcode
/// input + camera scan button + live expected vs counted variance preview + Submit)
/// and Count History tab.
class CycleCountsView extends StatefulWidget {
  final PosApiClient api;
  final PosUser user;
  final String storeId;
  final String storeName;

  const CycleCountsView({
    super.key,
    required this.api,
    required this.user,
    required this.storeId,
    required this.storeName,
  });

  @override
  State<CycleCountsView> createState() => _CycleCountsViewState();
}

class _CycleCountsViewState extends State<CycleCountsView> {
  final TextEditingController _barcodeCtrl = TextEditingController();
  final TextEditingController _notesCtrl = TextEditingController();
  final FocusNode _barcodeFocus = FocusNode();

  String _tab = 'new'; // new | history
  bool _loading = true;
  bool _submitting = false;
  Object? _error;

  List<Map<String, dynamic>> _catalog = const [];
  List<Map<String, dynamic>> _history = const [];
  final List<_CycleCountEntry> _entries = [];

  bool get _canAdjust => widget.user.can('inventory.adjust');
  bool get _canManualReceive => widget.user.can('inventory.manual_receive');

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant CycleCountsView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.api != widget.api || oldWidget.storeId != widget.storeId) {
      _clearEntries();
      _load();
    }
  }

  @override
  void dispose() {
    _clearEntries();
    _barcodeCtrl.dispose();
    _notesCtrl.dispose();
    _barcodeFocus.dispose();
    super.dispose();
  }

  void _clearEntries() {
    for (final e in _entries) {
      e.dispose();
    }
    _entries.clear();
  }

  Future<void> _load() async {
    if (widget.storeId.isEmpty) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final results = await Future.wait<dynamic>([
        widget.api.fetchStoreItemsPaginated(widget.storeId, page: 1, perPage: 200),
        widget.api.fetchCycleCounts(widget.storeId).catchError((_) => <Map<String, dynamic>>[]),
      ]);
      if (!mounted) return;
      final pageRes = results[0] as ({
        List<Map<String, dynamic>> items,
        int total,
        int page,
        int lastPage,
        bool hasMore,
        Map<String, dynamic> meta,
      });
      setState(() {
        _catalog = pageRes.items;
        _history = results[1] as List<Map<String, dynamic>>;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e;
        _loading = false;
      });
    }
  }

  bool _handleBarcodeLookup(String rawCode) {
    final q = rawCode.trim().toLowerCase();
    if (q.isEmpty) return false;
    final match = _catalog.where((it) {
      final bc = invStr(it['barcode'], fallback: '').toLowerCase();
      final sku = invStr(it['sku'], fallback: '').toLowerCase();
      final name = invStr(it['name'], fallback: '').toLowerCase();
      return bc == q || sku == q || name == q;
    }).firstOrNull ??
        _catalog
            .where((it) =>
                invStr(it['name'], fallback: '').toLowerCase().contains(q) ||
                invStr(it['sku'], fallback: '').toLowerCase().contains(q))
            .firstOrNull;

    if (match == null) {
      PosToast.warning('No item found for "$rawCode" at ${widget.storeName}.');
      return false;
    }

    final itemId = invStr(match['id'], fallback: '');
    final existing = _entries.where((e) => e.storeItemId == itemId).firstOrNull;
    setState(() {
      if (existing != null) {
        final next = existing.countedQty + 1;
        existing.countedCtrl.text = PosFormat.qty(next);
      } else {
        _entries.insert(
          0,
          _CycleCountEntry(
            storeItemId: itemId,
            sku: invStr(match['sku']),
            name: invStr(match['name']),
            expectedQty: invDouble(match['on_hand']),
            initialCount: 1,
          ),
        );
      }
    });
    return true;
  }

  void _addCatalogItem(Map<String, dynamic> item) {
    final itemId = invStr(item['id'], fallback: '');
    if (itemId.isEmpty) return;
    if (_entries.any((e) => e.storeItemId == itemId)) {
      PosToast.info('${invStr(item['name'])} is already in this count sheet.');
      return;
    }
    setState(() {
      _entries.insert(
        0,
        _CycleCountEntry(
          storeItemId: itemId,
          sku: invStr(item['sku']),
          name: invStr(item['name']),
          expectedQty: invDouble(item['on_hand']),
        ),
      );
    });
  }

  Future<void> _openCameraScanner() async {
    await openInventoryBarcodeScanner(
      context: context,
      onCodeScanned: (code) async {
        final ok = _handleBarcodeLookup(code);
        return PosBarcodeScanFeedback(
          matched: ok,
          message: ok ? 'Counted scan: $code (+1)' : 'SKU/barcode "$code" not found',
        );
      },
    );
  }

  Future<void> _submitCount() async {
    if (_entries.isEmpty || _submitting) return;
    final hasPositive = _entries.any((e) => e.variance > 0.0001);
    if (hasPositive && !_canManualReceive) {
      PosToast.error(
        'Positive stock count increases require inventory.manual_receive permission.',
      );
      return;
    }
    setState(() => _submitting = true);
    try {
      await widget.api.submitCycleCount(widget.storeId, {
        'notes': _notesCtrl.text.trim().isEmpty
            ? 'POS Cycle Count (${_entries.length} SKUs)'
            : _notesCtrl.text.trim(),
        'lines': _entries
            .map((e) => {
                  'store_item_id': e.storeItemId,
                  'counted_qty': e.countedQty,
                })
            .toList(),
      });
      if (!mounted) return;
      PosToast.success('Cycle count submitted (${_entries.length} items reconciled).');
      setState(() {
        _clearEntries();
        _notesCtrl.clear();
        _submitting = false;
        _tab = 'history';
      });
      await _load();
    } catch (e) {
      if (!mounted) return;
      setState(() => _submitting = false);
      PosToast.error(humanizePosError(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_error != null && _catalog.isEmpty) {
      return PosErrorState(error: _error, onRetry: _load);
    }

    final totalVariance = _entries.fold<double>(0, (s, e) => s + e.variance);
    final hasPositiveVariance = _entries.any((e) => e.variance > 0.0001);

    return RefreshIndicator(
      onRefresh: _load,
      child: SingleChildScrollView(
        key: const ValueKey('inv-cycle-counts-view'),
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            InvModuleHeader(
              eyebrow: 'STOCK & CONTROL / CYCLE COUNTS',
              title: 'Barcode Cycle Counts',
              subtitle: 'Scan shelves with HID or camera scanner and preview variance before posting',
              loading: _loading,
              onRefresh: _load,
              bottomStrip: Row(
                children: [
                  InvTabChip(
                    key: const ValueKey('cycle-tab-new'),
                    label: 'New Count',
                    count: _entries.length,
                    active: _tab == 'new',
                    onTap: () => setState(() => _tab = 'new'),
                  ),
                  const SizedBox(width: 8),
                  InvTabChip(
                    key: const ValueKey('cycle-tab-history'),
                    label: 'Count History',
                    count: _history.length,
                    active: _tab == 'history',
                    accent: PosTheme.sky,
                    onTap: () => setState(() => _tab = 'history'),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 14),
            if (_tab == 'new') ...[
              if (!_canAdjust)
                const PosErrorBanner(
                  tone: PosErrorTone.permission,
                  message: 'View-only mode. You need inventory.adjust permission to submit physical cycle counts.',
                )
              else ...[
                InvSectionCard(
                  title: 'Scan Barcode or Pick SKU',
                  subtitle: 'Scanning the same barcode increments counted quantity by +1',
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: TextField(
                              key: const ValueKey('cycle-count-barcode-input'),
                              controller: _barcodeCtrl,
                              focusNode: _barcodeFocus,
                              textInputAction: TextInputAction.done,
                              onSubmitted: (val) {
                                _handleBarcodeLookup(val);
                                _barcodeCtrl.clear();
                                _barcodeFocus.requestFocus();
                              },
                              decoration: const InputDecoration(
                                hintText: 'Scan barcode or type SKU and press Enter...',
                                prefixIcon: Icon(Icons.barcode_reader, size: 19),
                              ),
                            ),
                          ),
                          const SizedBox(width: 8),
                          ElevatedButton.icon(
                            key: const ValueKey('cycle-count-camera-btn'),
                            onPressed: _openCameraScanner,
                            icon: const Icon(Icons.qr_code_scanner_rounded, size: 17),
                            label: const Text('Scan'),
                          ),
                        ],
                      ),
                      if (_catalog.isNotEmpty) ...[
                        const SizedBox(height: 10),
                        DropdownButtonFormField<String>(
                          isExpanded: true,
                          key: const ValueKey('cycle-count-item-picker'),
                          initialValue: null,
                          decoration: const InputDecoration(
                            labelText: 'Or add SKU manually from location catalog',
                            isDense: true,
                          ),
                          items: _catalog
                              .take(80)
                              .map((it) => DropdownMenuItem<String>(
                                    value: invStr(it['id'], fallback: ''),
                                    child: Text(
                                      '${invStr(it['name'])} (${invStr(it['sku'])}) · Exp ${PosFormat.qty(invDouble(it['on_hand']))}',
                                      overflow: TextOverflow.ellipsis,
                                    ),
                                  ))
                              .toList(),
                          onChanged: (id) {
                            if (id == null) return;
                            final found = _catalog
                                .where((i) => invStr(i['id'], fallback: '') == id)
                                .firstOrNull;
                            if (found != null) _addCatalogItem(found);
                          },
                        ),
                      ],
                    ],
                  ),
                ),
                const SizedBox(height: 14),
                InvSectionCard(
                  title: 'Live Variance Preview (${_entries.length} SKUs)',
                  trailing: _entries.isNotEmpty
                      ? InvStatusPill(
                          label: 'Net ${totalVariance >= 0 ? '+' : ''}${PosFormat.qty(totalVariance)}',
                          color: totalVariance.abs() < 0.0001
                              ? PosTheme.emerald
                              : (totalVariance > 0 ? PosTheme.sky : PosTheme.rose),
                        )
                      : null,
                  child: _entries.isEmpty
                      ? const PosEmptyState(
                          compact: true,
                          icon: Icons.fact_check_outlined,
                          title: 'Ready to count',
                          subtitle: 'Scan a barcode or select an item above to start counting.',
                        )
                      : Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            if (hasPositiveVariance && !_canManualReceive)
                              const Padding(
                                padding: EdgeInsets.only(bottom: 10),
                                child: PosErrorBanner(
                                  tone: PosErrorTone.warning,
                                  message:
                                      'One or more lines have a positive surplus variance which requires inventory.manual_receive approval.',
                                ),
                              ),
                            ..._entries.map((e) {
                              final v = e.variance;
                              final vColor = v.abs() < 0.0001
                                  ? PosTheme.emerald
                                  : (v > 0 ? PosTheme.sky : PosTheme.rose);
                              return Container(
                                key: ValueKey('cycle-line-${e.sku}'),
                                margin: const EdgeInsets.only(bottom: 8),
                                padding: const EdgeInsets.all(11),
                                decoration: BoxDecoration(
                                  color: PosTheme.mutedSurfaceOf(context),
                                  borderRadius: BorderRadius.circular(12),
                                  border: Border.all(color: PosTheme.borderOf(context)),
                                ),
                                child: Row(
                                  children: [
                                    Expanded(
                                      child: Column(
                                        crossAxisAlignment: CrossAxisAlignment.start,
                                        children: [
                                          Text(
                                            e.name,
                                            style: const TextStyle(
                                              fontSize: 13,
                                              fontWeight: FontWeight.w800,
                                            ),
                                          ),
                                          Text(
                                            'SKU ${e.sku} · Expected: ${PosFormat.qty(e.expectedQty)}',
                                            style: TextStyle(
                                              fontSize: 11.5,
                                              color: PosTheme.mutedInkOf(context),
                                            ),
                                          ),
                                        ],
                                      ),
                                    ),
                                    SizedBox(
                                      width: 88,
                                      child: TextField(
                                        key: ValueKey('cycle-counted-${e.sku}'),
                                        controller: e.countedCtrl,
                                        keyboardType: const TextInputType.numberWithOptions(decimal: true),
                                        textAlign: TextAlign.center,
                                        onChanged: (_) => setState(() {}),
                                        decoration: const InputDecoration(
                                          labelText: 'Counted',
                                          isDense: true,
                                          contentPadding: EdgeInsets.symmetric(
                                            horizontal: 8,
                                            vertical: 8,
                                          ),
                                        ),
                                      ),
                                    ),
                                    const SizedBox(width: 10),
                                    SizedBox(
                                      width: 68,
                                      child: Text(
                                        '${v >= 0 ? '+' : ''}${PosFormat.qty(v)}',
                                        key: ValueKey('cycle-variance-${e.sku}'),
                                        textAlign: TextAlign.right,
                                        style: TextStyle(
                                          fontSize: 13,
                                          fontWeight: FontWeight.w900,
                                          color: vColor,
                                        ),
                                      ),
                                    ),
                                    IconButton(
                                      tooltip: 'Remove line',
                                      onPressed: () {
                                        setState(() {
                                          _entries.remove(e);
                                          e.dispose();
                                        });
                                      },
                                      icon: const Icon(Icons.close_rounded, size: 17),
                                    ),
                                  ],
                                ),
                              );
                            }),
                            const SizedBox(height: 10),
                            TextField(
                              controller: _notesCtrl,
                              decoration: const InputDecoration(
                                labelText: 'Count Session Notes (Optional)',
                                hintText: 'e.g. Morning dairy aisle cycle count',
                              ),
                            ),
                            const SizedBox(height: 12),
                            Row(
                              mainAxisAlignment: MainAxisAlignment.end,
                              children: [
                                OutlinedButton(
                                  onPressed: _submitting
                                      ? null
                                      : () => setState(_clearEntries),
                                  child: const Text('Clear All'),
                                ),
                                const SizedBox(width: 10),
                                ElevatedButton.icon(
                                  key: const ValueKey('cycle-submit-btn'),
                                  onPressed: _submitting ? null : _submitCount,
                                  icon: _submitting
                                      ? const SizedBox(
                                          width: 14,
                                          height: 14,
                                          child: CircularProgressIndicator(
                                            strokeWidth: 2,
                                            color: Colors.white,
                                          ),
                                        )
                                      : const Icon(Icons.check_circle_outline_rounded, size: 17),
                                  label: Text(_submitting ? 'Submitting...' : 'Submit Cycle Count'),
                                ),
                              ],
                            ),
                          ],
                        ),
                ),
              ],
            ] else ...[
              InvSectionCard(
                title: 'Cycle Count History (${_history.length})',
                child: _history.isEmpty
                    ? PosEmptyState(
                        compact: true,
                        icon: Icons.history_rounded,
                        title: 'No past cycle counts',
                        subtitle: 'Submitted physical counts for ${widget.storeName} appear here.',
                      )
                    : Column(
                        children: _history.map((c) {
                          final lines = invList(c['lines']);
                          return Container(
                            margin: const EdgeInsets.only(bottom: 10),
                            padding: const EdgeInsets.all(13),
                            decoration: BoxDecoration(
                              color: PosTheme.mutedSurfaceOf(context),
                              borderRadius: BorderRadius.circular(13),
                              border: Border.all(color: PosTheme.borderOf(context)),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  children: [
                                    Expanded(
                                      child: Text(
                                        invStr(c['notes'], fallback: 'Cycle Count'),
                                        style: const TextStyle(
                                          fontSize: 13.5,
                                          fontWeight: FontWeight.w800,
                                        ),
                                      ),
                                    ),
                                    InvStatusPill(label: invStr(c['status'], fallback: 'completed')),
                                  ],
                                ),
                                const SizedBox(height: 3),
                                Text(
                                  '${invFormatDateTime(c['created_at'])} · ${lines.length} SKU(s)',
                                  style: TextStyle(
                                    fontSize: 11.5,
                                    color: PosTheme.mutedInkOf(context),
                                  ),
                                ),
                                if (lines.isNotEmpty) ...[
                                  const SizedBox(height: 8),
                                  ...lines.take(5).map((ln) {
                                    final diff = invDouble(ln['variance'] ??
                                        (invDouble(ln['counted_qty']) -
                                            invDouble(ln['expected_qty'])));
                                    return Padding(
                                      padding: const EdgeInsets.symmetric(vertical: 2),
                                      child: Row(
                                        children: [
                                          Expanded(
                                            child: Text(
                                              '${invStr(ln['item_name'])} (${invStr(ln['sku'])})',
                                              maxLines: 1,
                                              overflow: TextOverflow.ellipsis,
                                              style: const TextStyle(fontSize: 12),
                                            ),
                                          ),
                                          Text(
                                            'Exp ${PosFormat.qty(invDouble(ln['expected_qty']))} → Cnt ${PosFormat.qty(invDouble(ln['counted_qty']))} (${diff >= 0 ? '+' : ''}${PosFormat.qty(diff)})',
                                            style: TextStyle(
                                              fontSize: 11.5,
                                              fontWeight: FontWeight.w700,
                                              color: diff.abs() < 0.0001
                                                  ? PosTheme.emerald
                                                  : (diff > 0 ? PosTheme.sky : PosTheme.rose),
                                            ),
                                          ),
                                        ],
                                      ),
                                    );
                                  }),
                                ],
                              ],
                            ),
                          );
                        }).toList(),
                      ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
