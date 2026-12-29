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
  final String unit;
  final double expectedQty;
  final double reservedQty;
  final int unitCostPaise;
  final TextEditingController countedCtrl;

  _CycleCountEntry({
    required this.storeItemId,
    required this.sku,
    required this.name,
    required this.unit,
    required this.expectedQty,
    required this.reservedQty,
    this.unitCostPaise = 0,
    double? initialCount,
    bool startBlank = false,
  }) : countedCtrl = TextEditingController(
          text: startBlank ? '' : PosFormat.qty(initialCount ?? expectedQty),
        );

  double get countedQty => double.tryParse(countedCtrl.text.trim()) ?? 0;
  double get variance => countedQty - expectedQty;
  int get varianceValuePaise => (variance * unitCostPaise).round();
  bool get isBelowReserved => countedQty + 0.0001 < reservedQty;

  void dispose() => countedCtrl.dispose();
}

/// Module 4: Cycle Counts — Strict Web Console parity:
/// - Unified barcode scan + catalog autocomplete search input (removed separate catalog dropdown)
/// - `Load Store Catalog` button (up to 100 SKUs)
/// - `counted >= reserved` validation guard (removed invented client-side positive-variance lock & Clear All)
/// - Full-width responsive rows & Posted Count History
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
  bool _blindCount = false;
  bool _loading = true;
  bool _submitting = false;
  Object? _error;

  List<Map<String, dynamic>> _catalog = const [];
  List<Map<String, dynamic>> _history = const [];
  final List<_CycleCountEntry> _entries = [];

  bool get _canAdjust => widget.user.can('inventory.adjust');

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

  List<Map<String, dynamic>> get _autocompleteMatches {
    final q = _barcodeCtrl.text.trim().toLowerCase();
    if (q.isEmpty) return const [];
    return _catalog
        .where((it) {
          final bc = invStr(it['barcode'], fallback: '').toLowerCase();
          final sku = invStr(it['sku'], fallback: '').toLowerCase();
          final name = invStr(it['name'], fallback: '').toLowerCase();
          return bc.contains(q) || sku.contains(q) || name.contains(q);
        })
        .take(8)
        .toList();
  }

  void _addCatalogItem(Map<String, dynamic> item, {required bool incrementIfExists}) {
    final itemId = invStr(item['id'], fallback: '');
    if (itemId.isEmpty) return;
    final existing = _entries.where((e) => e.storeItemId == itemId).firstOrNull;
    setState(() {
      if (existing != null) {
        if (incrementIfExists) {
          existing.countedCtrl.text = PosFormat.qty(existing.countedQty + 1);
        }
      } else {
        _entries.insert(
          0,
          _CycleCountEntry(
            storeItemId: itemId,
            sku: invStr(item['sku']),
            name: invStr(item['name']),
            unit: invStr(item['unit_short'], fallback: 'units'),
            expectedQty: invDouble(item['on_hand']),
            reservedQty: invDouble(item['reserved']).clamp(0, double.infinity),
            unitCostPaise: invInt(item['cost_paise'] ?? item['unit_cost_paise']),
            initialCount: incrementIfExists ? 1 : invDouble(item['on_hand']),
            startBlank: _blindCount && !incrementIfExists,
          ),
        );
      }
      _barcodeCtrl.clear();
    });
  }

  bool _handleBarcodeLookup(String rawCode) {
    final q = rawCode.trim().toLowerCase();
    if (q.isEmpty) return false;
    final exact = _catalog.where((it) {
      final bc = invStr(it['barcode'], fallback: '').toLowerCase();
      final sku = invStr(it['sku'], fallback: '').toLowerCase();
      final name = invStr(it['name'], fallback: '').toLowerCase();
      return bc == q || sku == q || name == q;
    }).firstOrNull;
    final match = exact ??
        (_autocompleteMatches.length == 1
            ? _autocompleteMatches.first
            : _catalog
                .where((it) =>
                    invStr(it['name'], fallback: '').toLowerCase().contains(q) ||
                    invStr(it['sku'], fallback: '').toLowerCase().contains(q))
                .firstOrNull);

    if (match == null) {
      PosToast.warning('No item found for "$rawCode" at ${widget.storeName}.');
      return false;
    }
    _addCatalogItem(match, incrementIfExists: true);
    return true;
  }

  void _loadStoreCatalog() {
    if (_catalog.isEmpty) return;
    final existingIds = _entries.map((e) => e.storeItemId).toSet();
    final additions = _catalog
        .where((it) => !existingIds.contains(invStr(it['id'], fallback: '')))
        .take(100)
        .toList();
    if (additions.isEmpty) {
      PosToast.info('All available catalog items are already loaded in this count sheet.');
      return;
    }
    setState(() {
      for (final it in additions) {
        _entries.add(
          _CycleCountEntry(
            storeItemId: invStr(it['id'], fallback: ''),
            sku: invStr(it['sku']),
            name: invStr(it['name']),
            unit: invStr(it['unit_short'], fallback: 'units'),
            expectedQty: invDouble(it['on_hand']),
            reservedQty: invDouble(it['reserved']).clamp(0, double.infinity),
            unitCostPaise: invInt(it['cost_paise'] ?? it['unit_cost_paise']),
            startBlank: _blindCount,
          ),
        );
      }
    });
    PosToast.success('Loaded ${additions.length} items into cycle count sheet.');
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
    final belowReserved = _entries.where((e) => e.isBelowReserved).firstOrNull;
    if (belowReserved != null) {
      PosToast.error(
        '${belowReserved.name}: counted qty (${PosFormat.qty(belowReserved.countedQty)}) cannot be below reserved stock (${PosFormat.qty(belowReserved.reservedQty)} ${belowReserved.unit}).',
      );
      return;
    }
    setState(() => _submitting = true);
    try {
      await widget.api.submitCycleCount(widget.storeId, {
        'notes': _notesCtrl.text.trim().isEmpty
            ? 'Cycle count posted (${_entries.length} SKUs)'
            : _notesCtrl.text.trim(),
        'lines': _entries
            .map((e) => {
                  'store_item_id': e.storeItemId,
                  'counted_qty': e.countedQty.clamp(0, 999999999),
                })
            .toList(),
      });
      if (!mounted) return;
      PosToast.success('Cycle count approved & ${_entries.length} stock adjustments posted.');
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
    final totalFinancialVariancePaise =
        _entries.fold<int>(0, (s, e) => s + e.varianceValuePaise);
    final hasReservedViolation = _entries.any((e) => e.isBelowReserved);
    final matches = _autocompleteMatches;

    String formatSignedInr(int paise) {
      if (paise == 0) return PosFormat.inr(0);
      return '${paise > 0 ? '+' : '-'}${PosFormat.inr(paise.abs())}';
    }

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
              title: 'Store Cycle Counts & Variance Approval',
              subtitle:
                  'Scan barcodes or search SKUs to audit physical counts and post atomic stock adjustments.',
              loading: _loading,
              onRefresh: _load,
              actions: [
                if (_canAdjust && _tab == 'new')
                  FilterChip(
                    key: const ValueKey('cycle-blind-mode-toggle'),
                    avatar: Icon(
                      _blindCount
                          ? Icons.visibility_off_rounded
                          : Icons.visibility_outlined,
                      size: 15,
                    ),
                    label: const Text(
                      'Blind Count',
                      style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
                    ),
                    selected: _blindCount,
                    onSelected: (v) => setState(() => _blindCount = v),
                  ),
              ],
              bottomStrip: Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  InvTabChip(
                    key: const ValueKey('cycle-tab-new'),
                    label: 'Active Cycle Count',
                    count: _entries.length,
                    active: _tab == 'new',
                    onTap: () => setState(() => _tab = 'new'),
                  ),
                  InvTabChip(
                    key: const ValueKey('cycle-tab-history'),
                    label: 'Posted Count History',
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
                  message:
                      'View-only mode. You need inventory.adjust permission to submit physical cycle counts.',
                )
              else ...[
                InvSectionCard(
                  title: 'Barcode Scan & Catalog Search',
                  subtitle: 'Press Enter on exact barcode/SKU to increment +1, or tap a match below',
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      LayoutBuilder(
                        builder: (ctx, box) {
                          final searchInput = TextField(
                            key: const ValueKey('cycle-count-barcode-input'),
                            controller: _barcodeCtrl,
                            focusNode: _barcodeFocus,
                            textInputAction: TextInputAction.done,
                            onChanged: (_) => setState(() {}),
                            onSubmitted: (val) {
                              _handleBarcodeLookup(val);
                              _barcodeFocus.requestFocus();
                            },
                            decoration: InputDecoration(
                              hintText: 'Scan barcode or search SKU / product name...',
                              prefixIcon: const Icon(Icons.barcode_reader, size: 19),
                              suffixIcon: _barcodeCtrl.text.isNotEmpty
                                  ? IconButton(
                                      icon: const Icon(Icons.close_rounded, size: 16),
                                      onPressed: () {
                                        _barcodeCtrl.clear();
                                        setState(() {});
                                      },
                                    )
                                  : null,
                            ),
                          );
                          final actionRow = Wrap(
                            spacing: 8,
                            runSpacing: 8,
                            children: [
                              ElevatedButton.icon(
                                key: const ValueKey('cycle-count-camera-btn'),
                                onPressed: _openCameraScanner,
                                style: invPrimaryButtonStyle(),
                                icon: const Icon(Icons.qr_code_scanner_rounded, size: 16),
                                label: const Text('Scan'),
                              ),
                              OutlinedButton.icon(
                                key: const ValueKey('cycle-load-catalog-btn'),
                                onPressed: _catalog.isEmpty ? null : _loadStoreCatalog,
                                style: invOutlinedButtonStyle(),
                                icon: const Icon(Icons.search_rounded, size: 15),
                                label: Text(
                                  'Load Store Catalog (${_catalog.length > 100 ? 100 : _catalog.length})',
                                ),
                              ),
                            ],
                          );
                          if (box.maxWidth < 620) {
                            return Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                searchInput,
                                const SizedBox(height: 10),
                                actionRow,
                              ],
                            );
                          }
                          return Row(
                            children: [
                              Expanded(child: searchInput),
                              const SizedBox(width: 8),
                              actionRow,
                            ],
                          );
                        },
                      ),
                      if (matches.isNotEmpty) ...[
                        const SizedBox(height: 8),
                        Container(
                          decoration: BoxDecoration(
                            color: PosTheme.mutedSurfaceOf(context),
                            borderRadius: BorderRadius.circular(12),
                            border: Border.all(color: PosTheme.borderOf(context)),
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: matches.map((it) {
                              return InkWell(
                                onTap: () => _addCatalogItem(it, incrementIfExists: false),
                                child: Padding(
                                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                                  child: Row(
                                    children: [
                                      Expanded(
                                        child: Text(
                                          '${invStr(it['name'])} (${invStr(it['sku'])})',
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: const TextStyle(
                                            fontSize: 12.5,
                                            fontWeight: FontWeight.w700,
                                          ),
                                        ),
                                      ),
                                      const SizedBox(width: 8),
                                      Text(
                                        _blindCount
                                            ? 'Blind count'
                                            : 'Expected: ${PosFormat.qty(invDouble(it['on_hand']))} ${invStr(it['unit_short'], fallback: '')}',
                                        style: TextStyle(
                                          fontSize: 11.5,
                                          color: PosTheme.mutedInkOf(context),
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              );
                            }).toList(),
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
                const SizedBox(height: 14),
                InvSectionCard(
                  title: _blindCount
                      ? 'Blind Count Sheet (${_entries.length} SKUs)'
                      : 'Live Variance Preview (${_entries.length} SKUs)',
                  trailing: _entries.isNotEmpty
                      ? (_blindCount
                          ? const InvStatusPill(
                              key: ValueKey('cycle-blind-active-pill'),
                              label: 'Blind Count',
                              color: PosTheme.amber,
                            )
                          : Wrap(
                              spacing: 6,
                              runSpacing: 4,
                              crossAxisAlignment: WrapCrossAlignment.center,
                              children: [
                                InvStatusPill(
                                  label:
                                      'Net ${totalVariance >= 0 ? '+' : ''}${PosFormat.qty(totalVariance)}',
                                  color: totalVariance.abs() < 0.0001
                                      ? PosTheme.emerald
                                      : (totalVariance > 0
                                          ? PosTheme.sky
                                          : PosTheme.rose),
                                ),
                                InvStatusPill(
                                  key: const ValueKey(
                                    'cycle-financial-variance-chip',
                                  ),
                                  label:
                                      'Value ${formatSignedInr(totalFinancialVariancePaise)}',
                                  color: totalFinancialVariancePaise == 0
                                      ? PosTheme.emerald
                                      : (totalFinancialVariancePaise > 0
                                          ? PosTheme.sky
                                          : PosTheme.rose),
                                ),
                              ],
                            ))
                      : null,
                  child: _entries.isEmpty
                      ? const PosEmptyState(
                          compact: true,
                          icon: Icons.fact_check_outlined,
                          title: 'Ready to count',
                          subtitle:
                              'Scan a barcode, search above, or tap Load Store Catalog to begin counting.',
                        )
                      : Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            if (hasReservedViolation)
                              const Padding(
                                padding: EdgeInsets.only(bottom: 10),
                                child: PosErrorBanner(
                                  message:
                                      'One or more items have counted quantity below reserved stock. Adjust counted quantity before submitting.',
                                ),
                              ),
                            ..._entries.map((e) {
                              final v = e.variance;
                              final vColor = e.isBelowReserved
                                  ? PosTheme.rose
                                  : v.abs() < 0.0001
                                      ? PosTheme.emerald
                                      : (v > 0 ? PosTheme.sky : PosTheme.rose);
                              return Container(
                                key: ValueKey('cycle-line-${e.sku}'),
                                margin: const EdgeInsets.only(bottom: 8),
                                padding: const EdgeInsets.all(11),
                                decoration: BoxDecoration(
                                  color: PosTheme.mutedSurfaceOf(context),
                                  borderRadius: BorderRadius.circular(12),
                                  border: Border.all(
                                    color: e.isBelowReserved
                                        ? PosTheme.rose
                                        : PosTheme.borderOf(context),
                                  ),
                                ),
                                child: LayoutBuilder(
                                  builder: (ctx, rowBox) {
                                    final infoCol = Column(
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
                                          _blindCount
                                              ? 'SKU ${e.sku} · Blind count (${e.unit})'
                                              : 'SKU ${e.sku} · Expected: ${PosFormat.qty(e.expectedQty)} ${e.unit}${e.reservedQty > 0 ? ' · Reserved: ${PosFormat.qty(e.reservedQty)}' : ''}',
                                          style: TextStyle(
                                            fontSize: 11.5,
                                            color: PosTheme.mutedInkOf(ctx),
                                          ),
                                        ),
                                        if (e.isBelowReserved)
                                          Text(
                                            'Below reserved stock (${PosFormat.qty(e.reservedQty)} ${e.unit})',
                                            style: const TextStyle(
                                              fontSize: 11,
                                              fontWeight: FontWeight.w700,
                                              color: PosTheme.rose,
                                            ),
                                          ),
                                      ],
                                    );
                                    final controls = Row(
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        SizedBox(
                                          width: 88,
                                          child: TextField(
                                            key: ValueKey('cycle-counted-${e.sku}'),
                                            controller: e.countedCtrl,
                                            keyboardType: const TextInputType.numberWithOptions(
                                              decimal: true,
                                            ),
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
                                          width: 78,
                                          child: _blindCount
                                              ? Text(
                                                  'Blind',
                                                  textAlign: TextAlign.right,
                                                  style: TextStyle(
                                                    fontSize: 11.5,
                                                    fontWeight: FontWeight.w700,
                                                    color: PosTheme.mutedInkOf(ctx),
                                                  ),
                                                )
                                              : Column(
                                                  crossAxisAlignment:
                                                      CrossAxisAlignment.end,
                                                  children: [
                                                    Text(
                                                      '${v >= 0 ? '+' : ''}${PosFormat.qty(v)}',
                                                      key: ValueKey(
                                                        'cycle-variance-${e.sku}',
                                                      ),
                                                      textAlign: TextAlign.right,
                                                      style: TextStyle(
                                                        fontSize: 13,
                                                        fontWeight: FontWeight.w900,
                                                        color: vColor,
                                                      ),
                                                    ),
                                                    if (e.unitCostPaise > 0 &&
                                                        v.abs() > 0.0001)
                                                      Text(
                                                        formatSignedInr(
                                                          e.varianceValuePaise,
                                                        ),
                                                        textAlign: TextAlign.right,
                                                        style: TextStyle(
                                                          fontSize: 10.5,
                                                          fontWeight:
                                                              FontWeight.w700,
                                                          color: vColor,
                                                        ),
                                                      ),
                                                  ],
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
                                    );
                                    if (rowBox.maxWidth < 500) {
                                      return Column(
                                        crossAxisAlignment: CrossAxisAlignment.stretch,
                                        children: [
                                          infoCol,
                                          const SizedBox(height: 8),
                                          Align(alignment: Alignment.centerRight, child: controls),
                                        ],
                                      );
                                    }
                                    return Row(
                                      children: [
                                        Expanded(child: infoCol),
                                        const SizedBox(width: 8),
                                        controls,
                                      ],
                                    );
                                  },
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
                                ElevatedButton.icon(
                                  key: const ValueKey('cycle-submit-btn'),
                                  onPressed: _submitting || hasReservedViolation ? null : _submitCount,
                                  style: invPrimaryButtonStyle(),
                                  icon: _submitting
                                      ? const SizedBox(
                                          width: 14,
                                          height: 14,
                                          child: CircularProgressIndicator(
                                            strokeWidth: 2,
                                            color: Colors.white,
                                          ),
                                        )
                                      : const Icon(Icons.check_circle_outline_rounded, size: 16),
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
                title: 'Posted Count History (${_history.length})',
                child: _history.isEmpty
                    ? PosEmptyState(
                        compact: true,
                        icon: Icons.history_rounded,
                        title: 'No past cycle counts',
                        subtitle: 'Submitted physical counts for ${widget.storeName} appear here.',
                      )
                    : Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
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
                              crossAxisAlignment: CrossAxisAlignment.stretch,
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
                                    const SizedBox(width: 8),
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
                                    final expected = invDouble(
                                      ln['on_hand_qty'] ?? ln['expected_qty'],
                                    );
                                    final counted = invDouble(ln['counted_qty']);
                                    final rawDelta = ln['delta_qty'] ??
                                        ln['variance_qty'] ??
                                        ln['variance'];
                                    final diff = rawDelta != null
                                        ? invDouble(rawDelta)
                                        : (counted - expected);
                                    return Padding(
                                      padding: const EdgeInsets.symmetric(vertical: 2),
                                      child: Wrap(
                                        spacing: 8,
                                        runSpacing: 2,
                                        alignment: WrapAlignment.spaceBetween,
                                        children: [
                                          Text(
                                            '${invStr(ln['item_name'])} (${invStr(ln['sku'])})',
                                            style: const TextStyle(fontSize: 12),
                                          ),
                                          Text(
                                            'Exp ${PosFormat.qty(expected)} → Cnt ${PosFormat.qty(counted)} (${diff >= 0 ? '+' : ''}${PosFormat.qty(diff)})',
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
