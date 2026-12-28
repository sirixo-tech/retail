import 'package:flutter/material.dart';
import '../../../core/formatters.dart';
import '../../../core/models.dart';
import '../../../core/pos_modal.dart';
import '../../../core/pos_toast.dart';
import '../../../core/theme.dart';
import '../../../data/pos_api_client.dart';
import '../../../widgets/pos_error_state.dart';
import '../../pos/barcode_scanner_sheet.dart';
import '../../reports/widgets/pos_report_shell.dart';
import '../pos_inventory_models.dart';
import '../widgets/pos_inventory_widgets.dart';

/// Module 2: Stock Levels & Adjustments — Strict Web Console parity:
/// - Full-width paginated stock table (`PRODUCT / SKU`, `ON HAND`, `REORDER PT`, `VALUE`, `STATUS`, `ACTIONS`)
/// - Hides `Negative` filter pill when `negativeCount == 0`
/// - Category filter when categories exist in loaded items
/// - Reactive search box (`onChanged` clears `X` immediately)
/// - `Adjust` button (crisp height) + `History` button navigating to Stock Movements filtered by item
/// - Update Stock Modal: Waste / Count / Manual Receive (completely HIDDEN when `!canManualReceive`),
///   mandatory non-empty Audit Note, reorder-only updates, `counted_qty >= reserved` validation!
class StockLevelsView extends StatefulWidget {
  final PosApiClient api;
  final PosUser user;
  final String storeId;
  final String storeName;
  final ValueChanged<Map<String, dynamic>>? onOpenItemHistory;

  const StockLevelsView({
    super.key,
    required this.api,
    required this.user,
    required this.storeId,
    required this.storeName,
    this.onOpenItemHistory,
  });

  @override
  State<StockLevelsView> createState() => _StockLevelsViewState();
}

class _StockLevelsViewState extends State<StockLevelsView> {
  final TextEditingController _searchCtrl = TextEditingController();
  bool _loading = true;
  Object? _error;
  List<Map<String, dynamic>> _items = const [];
  int _page = 1;
  int _lastPage = 1;
  int _total = 0;
  String _statusTab = 'all'; // all | in_stock | low | out | negative
  String _categoryFilter = 'all';
  String _sort = 'name_asc';

  bool get _canAdjust => widget.user.can('inventory.adjust');
  bool get _canManualReceive => widget.user.can('inventory.manual_receive');

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant StockLevelsView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.api != widget.api || oldWidget.storeId != widget.storeId) {
      _page = 1;
      _categoryFilter = 'all';
      _load();
    }
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    if (widget.storeId.isEmpty) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await widget.api.fetchStoreItemsPaginated(
        widget.storeId,
        page: _page,
        perPage: 50,
        q: _searchCtrl.text.trim(),
      );
      if (!mounted) return;
      setState(() {
        _items = res.items;
        _total = res.total;
        _page = res.page;
        _lastPage = res.lastPage;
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

  List<String> get _categories {
    final set = <String>{};
    for (final it in _items) {
      final cat = invStr(it['category'] ?? it['category_name'], fallback: '');
      if (cat.isNotEmpty) set.add(cat);
    }
    final list = set.toList()..sort();
    return list;
  }

  List<Map<String, dynamic>> get _filteredItems {
    final list = _items.where((it) {
      final onHand = invDouble(it['on_hand']);
      final reorder = invDouble(it['reorder_point']);
      final statusOk = switch (_statusTab) {
        'in_stock' => onHand > 0.0001 && (reorder <= 0 || onHand > reorder),
        'low' => onHand > 0.0001 && reorder > 0 && onHand <= reorder,
        'out' => onHand <= 0.0001,
        'negative' => onHand < -0.0001,
        _ => true,
      };
      if (!statusOk) return false;
      if (_categoryFilter != 'all') {
        final cat = invStr(it['category'] ?? it['category_name'], fallback: '');
        if (cat != _categoryFilter) return false;
      }
      return true;
    }).toList();

    list.sort((a, b) {
      switch (_sort) {
        case 'stock_asc':
          return invDouble(a['on_hand']).compareTo(invDouble(b['on_hand']));
        case 'stock_desc':
          return invDouble(b['on_hand']).compareTo(invDouble(a['on_hand']));
        case 'value_desc':
          final va = invDouble(a['on_hand']) * invInt(a['cost_paise']);
          final vb = invDouble(b['on_hand']) * invInt(b['cost_paise']);
          return vb.compareTo(va);
        default:
          return invStr(a['name']).toLowerCase().compareTo(invStr(b['name']).toLowerCase());
      }
    });
    return list;
  }

  Future<void> _scanToFilter() async {
    await openInventoryBarcodeScanner(
      context: context,
      onCodeScanned: (code) async {
        _searchCtrl.text = code;
        _page = 1;
        await _load();
        return PosBarcodeScanFeedback(
          matched: true,
          message: 'Filtered stock for $code',
          closeSheet: true,
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    if (_error != null && _items.isEmpty) {
      return PosErrorState(error: _error, onRetry: _load);
    }

    int inStock = 0, low = 0, out = 0, neg = 0;
    for (final it in _items) {
      final onHand = invDouble(it['on_hand']);
      final reorder = invDouble(it['reorder_point']);
      if (onHand < -0.0001) {
        neg++;
        out++;
      } else if (onHand <= 0.0001) {
        out++;
      } else if (reorder > 0 && onHand <= reorder) {
        low++;
      } else {
        inStock++;
      }
    }

    if (neg == 0 && _statusTab == 'negative') {
      _statusTab = 'all';
    }
    final cats = _categories;
    final effectiveCategory =
        _categoryFilter == 'all' || cats.contains(_categoryFilter) ? _categoryFilter : 'all';
    final rows = _filteredItems;

    return RefreshIndicator(
      onRefresh: _load,
      child: SingleChildScrollView(
        key: const ValueKey('inv-stock-levels-view'),
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            InvModuleHeader(
              eyebrow: 'STOCK & CONTROL / LEVELS & ADJUSTMENTS',
              title: 'Stock Levels & Adjustments',
              subtitle: '$_total SKUs tracked at ${widget.storeName}',
              loading: _loading,
              onRefresh: _load,
              bottomStrip: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      InvTabChip(
                        key: const ValueKey('stock-tab-all'),
                        label: 'All',
                        count: _items.length,
                        active: _statusTab == 'all',
                        onTap: () => setState(() => _statusTab = 'all'),
                      ),
                      InvTabChip(
                        key: const ValueKey('stock-tab-in-stock'),
                        label: 'In Stock',
                        count: inStock,
                        active: _statusTab == 'in_stock',
                        accent: PosTheme.emerald,
                        onTap: () => setState(() => _statusTab = 'in_stock'),
                      ),
                      InvTabChip(
                        key: const ValueKey('stock-tab-low'),
                        label: 'Low Stock',
                        count: low,
                        active: _statusTab == 'low',
                        accent: PosTheme.amber,
                        onTap: () => setState(() => _statusTab = 'low'),
                      ),
                      InvTabChip(
                        key: const ValueKey('stock-tab-out'),
                        label: 'Out of Stock',
                        count: out,
                        active: _statusTab == 'out',
                        accent: PosTheme.rose,
                        onTap: () => setState(() => _statusTab = 'out'),
                      ),
                      if (neg > 0)
                        InvTabChip(
                          key: const ValueKey('stock-tab-negative'),
                          label: 'Negative',
                          count: neg,
                          active: _statusTab == 'negative',
                          accent: PosTheme.rose,
                          onTap: () => setState(() => _statusTab = 'negative'),
                        ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  LayoutBuilder(
                    builder: (ctx, box) {
                      final searchW = box.maxWidth < 460 ? box.maxWidth : 280.0;
                      return Wrap(
                        spacing: 10,
                        runSpacing: 8,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: [
                          SizedBox(
                            width: searchW,
                            child: TextField(
                              key: const ValueKey('stock-levels-search'),
                              controller: _searchCtrl,
                              textInputAction: TextInputAction.search,
                              onChanged: (_) => setState(() {}),
                              onSubmitted: (_) {
                                _page = 1;
                                _load();
                              },
                              decoration: InputDecoration(
                                hintText: 'Search name, SKU or barcode...',
                                isDense: true,
                                prefixIcon: const Icon(Icons.search_rounded, size: 17),
                                suffixIcon: Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    if (_searchCtrl.text.isNotEmpty)
                                      IconButton(
                                        icon: const Icon(Icons.close_rounded, size: 16),
                                        onPressed: () {
                                          _searchCtrl.clear();
                                          setState(() => _page = 1);
                                          _load();
                                        },
                                      ),
                                    IconButton(
                                      tooltip: 'Scan barcode',
                                      icon: const Icon(Icons.qr_code_scanner_rounded, size: 17),
                                      onPressed: _scanToFilter,
                                    ),
                                  ],
                                ),
                              ),
                            ),
                          ),
                          if (cats.isNotEmpty)
                            PosReportFilterDropdown<String>(
                              value: effectiveCategory,
                              items: [
                                const DropdownMenuItem(value: 'all', child: Text('All Categories')),
                                ...cats.map(
                                  (c) => DropdownMenuItem(
                                    value: c,
                                    child: Text(c, overflow: TextOverflow.ellipsis),
                                  ),
                                ),
                              ],
                              onChanged: (v) {
                                if (v != null) setState(() => _categoryFilter = v);
                              },
                            ),
                          PosReportFilterDropdown<String>(
                            value: _sort,
                            items: const [
                              DropdownMenuItem(value: 'name_asc', child: Text('Sort: Name A–Z')),
                              DropdownMenuItem(value: 'stock_asc', child: Text('Sort: Stock Low→High')),
                              DropdownMenuItem(value: 'stock_desc', child: Text('Sort: Stock High→Low')),
                              DropdownMenuItem(value: 'value_desc', child: Text('Sort: Value High→Low')),
                            ],
                            onChanged: (v) {
                              if (v != null) setState(() => _sort = v);
                            },
                          ),
                        ],
                      );
                    },
                  ),
                ],
              ),
            ),
            const SizedBox(height: 14),
            if (_loading && _items.isEmpty)
              const Padding(
                padding: EdgeInsets.all(36),
                child: Center(child: CircularProgressIndicator()),
              )
            else if (rows.isEmpty)
              const PosEmptyState(
                icon: Icons.inventory_2_outlined,
                title: 'No matching stock items',
                subtitle: 'Try clearing the search query or switching tabs.',
              )
            else
              InvSectionCard(
                title: 'Inventory Stock Sheet (${rows.length})',
                padding: EdgeInsets.zero,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    InvFullWidthDataTable(
                      minTableWidth: 780,
                      columns: const [
                        DataColumn(label: Text('PRODUCT / SKU')),
                        DataColumn(label: Text('ON HAND'), numeric: true),
                        DataColumn(label: Text('REORDER PT'), numeric: true),
                        DataColumn(label: Text('VALUE'), numeric: true),
                        DataColumn(label: Text('STATUS')),
                        DataColumn(label: Text('ACTIONS')),
                      ],
                      rows: rows.map((it) {
                        final onHand = invDouble(it['on_hand']);
                        final reorder = invDouble(it['reorder_point']);
                        final costPaise = invInt(it['cost_paise']);
                        final valuePaise = (onHand * costPaise).round();
                        final unit = invStr(it['unit_short'], fallback: 'pcs');
                        final statusLabel = onHand < -0.0001
                            ? 'Negative'
                            : onHand <= 0.0001
                                ? 'Out of Stock'
                                : (reorder > 0 && onHand <= reorder)
                                    ? 'Low Stock'
                                    : 'In Stock';
                        return DataRow(
                          cells: [
                            DataCell(
                              ConstrainedBox(
                                constraints: const BoxConstraints(maxWidth: 240),
                                child: Column(
                                  mainAxisAlignment: MainAxisAlignment.center,
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      invStr(it['name']),
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: const TextStyle(
                                        fontSize: 12.5,
                                        fontWeight: FontWeight.w700,
                                      ),
                                    ),
                                    Text(
                                      invStr(it['sku']),
                                      style: TextStyle(
                                        fontSize: 11,
                                        fontFamily: 'monospace',
                                        color: PosTheme.mutedInkOf(context),
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ),
                            DataCell(
                              Text(
                                '${PosFormat.qty(onHand)} $unit',
                                style: TextStyle(
                                  fontWeight: FontWeight.w800,
                                  color: onHand <= 0
                                      ? PosTheme.rose
                                      : PosTheme.inkOf(context),
                                ),
                              ),
                            ),
                            DataCell(Text('${PosFormat.qty(reorder)} $unit')),
                            DataCell(
                              Text(
                                PosFormat.inr(valuePaise),
                                style: TextStyle(
                                  fontWeight: FontWeight.w700,
                                  color: valuePaise < 0 ? PosTheme.rose : PosTheme.inkOf(context),
                                ),
                              ),
                            ),
                            DataCell(InvStatusPill(label: statusLabel)),
                            DataCell(
                              Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  if (_canAdjust)
                                    ElevatedButton.icon(
                                      key: ValueKey('stock-adjust-btn-${invStr(it['sku'], fallback: '')}'),
                                      onPressed: () async {
                                        final updated = await showUpdateStockModal(
                                          context: context,
                                          api: widget.api,
                                          storeId: widget.storeId,
                                          storeName: widget.storeName,
                                          item: it,
                                          canManualReceive: _canManualReceive,
                                        );
                                        if (updated == true) _load();
                                      },
                                      icon: const Icon(Icons.tune_rounded, size: 14),
                                      label: const Text('Adjust'),
                                      style: invPrimaryButtonStyle(),
                                    )
                                  else
                                    Text(
                                      'View only',
                                      style: TextStyle(
                                        fontSize: 11.5,
                                        color: PosTheme.mutedInkOf(context),
                                      ),
                                    ),
                                  if (widget.onOpenItemHistory != null) ...[
                                    const SizedBox(width: 4),
                                    IconButton(
                                      key: ValueKey('stock-history-btn-${invStr(it['sku'], fallback: '')}'),
                                      tooltip: 'View Stock Movements History',
                                      icon: const Icon(Icons.history_rounded, size: 18),
                                      onPressed: () => widget.onOpenItemHistory!(it),
                                    ),
                                  ],
                                ],
                              ),
                            ),
                          ],
                        );
                      }).toList(),
                    ),
                    if (_lastPage > 1)
                      Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                        child: Row(
                          children: [
                            Expanded(
                              child: Text(
                                'Page $_page of $_lastPage ($_total items)',
                                style: TextStyle(
                                  fontSize: 12,
                                  color: PosTheme.mutedInkOf(context),
                                ),
                              ),
                            ),
                            IconButton(
                              onPressed: _page > 1
                                  ? () {
                                      setState(() => _page--);
                                      _load();
                                    }
                                  : null,
                              icon: const Icon(Icons.chevron_left_rounded),
                            ),
                            IconButton(
                              onPressed: _page < _lastPage
                                  ? () {
                                      setState(() => _page++);
                                      _load();
                                    }
                                  : null,
                              icon: const Icon(Icons.chevron_right_rounded),
                            ),
                          ],
                        ),
                      ),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }
}

/// Web-exact Update Stock Modal (`waste`, `count`, and `receive` completely hidden
/// when `!canManualReceive`; mandatory Audit Note; reorder-only updates; `counted >= reserved`).
Future<bool?> showUpdateStockModal({
  required BuildContext context,
  required PosApiClient api,
  required String storeId,
  required String storeName,
  required Map<String, dynamic> item,
  required bool canManualReceive,
}) {
  return PosModal.show<bool>(
    context: context,
    builder: (ctx) => _UpdateStockModalContent(
      api: api,
      storeId: storeId,
      storeName: storeName,
      item: item,
      canManualReceive: canManualReceive,
    ),
  );
}

class _UpdateStockModalContent extends StatefulWidget {
  final PosApiClient api;
  final String storeId;
  final String storeName;
  final Map<String, dynamic> item;
  final bool canManualReceive;

  const _UpdateStockModalContent({
    required this.api,
    required this.storeId,
    required this.storeName,
    required this.item,
    required this.canManualReceive,
  });

  @override
  State<_UpdateStockModalContent> createState() => _UpdateStockModalContentState();
}

class _UpdateStockModalContentState extends State<_UpdateStockModalContent> {
  static const Map<String, List<(String, String)>> _reasonsByMode = {
    'waste': [
      ('damaged', 'Damaged'),
      ('expired', 'Expired'),
      ('lost', 'Lost / Missing'),
      ('theft', 'Theft / Shrinkage'),
      ('internal_use', 'Internal Use'),
      ('other', 'Other'),
    ],
    'count': [
      ('count_correction', 'Physical Count Correction'),
      ('found', 'Found Stock'),
      ('lost', 'Missing / Shrinkage'),
      ('other', 'Other'),
    ],
    'receive': [
      ('manual_receive', 'Manual Audited Receipt'),
      ('found', 'Found Stock'),
      ('other', 'Other'),
    ],
  };

  String _mode = 'waste';
  String _reasonCode = 'damaged';
  String _selectedBatchId = '';
  List<Map<String, dynamic>> _batches = const [];
  bool _loadingBatches = true;
  bool _saving = false;
  String? _error;

  final TextEditingController _qtyCtrl = TextEditingController();
  final TextEditingController _noteCtrl = TextEditingController();
  final TextEditingController _reorderCtrl = TextEditingController();

  double get _currentOnHand => invDouble(widget.item['on_hand']);
  double get _currentReserved => invDouble(widget.item['reserved']).clamp(0, double.infinity);
  double get _currentReorder => invDouble(widget.item['reorder_point']);
  String get _unit => invStr(widget.item['unit_short'], fallback: 'pcs');

  @override
  void initState() {
    super.initState();
    _loadBatches();
  }

  @override
  void dispose() {
    _qtyCtrl.dispose();
    _noteCtrl.dispose();
    _reorderCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadBatches() async {
    final itemId = invStr(widget.item['id'], fallback: '');
    if (itemId.isEmpty) {
      setState(() => _loadingBatches = false);
      return;
    }
    try {
      final rows = await widget.api.fetchItemBatches(itemId);
      if (!mounted) return;
      final active = rows
          .where((b) =>
              invStr(b['status'], fallback: 'active').toLowerCase() == 'active' &&
              invDouble(b['qty_remaining']) > 0)
          .toList();
      setState(() {
        _batches = active;
        _loadingBatches = false;
      });
    } catch (_) {
      if (mounted) setState(() => _loadingBatches = false);
    }
  }

  void _switchMode(String next) {
    if (next == 'receive' && !widget.canManualReceive) return;
    setState(() {
      _mode = next;
      _reasonCode = _reasonsByMode[next]!.first.$1;
      _error = null;
    });
  }

  ({double delta, double newOnHand}) _computePreview() {
    final rawText = _qtyCtrl.text.trim();
    if (rawText.isEmpty) {
      return (delta: 0.0, newOnHand: _currentOnHand);
    }
    final v = double.tryParse(rawText);
    if (v == null || v < 0) {
      return (delta: 0.0, newOnHand: _currentOnHand);
    }
    if (_mode == 'waste') {
      final d = -v.abs();
      return (delta: d, newOnHand: _currentOnHand + d);
    }
    if (_mode == 'receive') {
      final d = v.abs();
      return (delta: d, newOnHand: _currentOnHand + d);
    }
    return (delta: v - _currentOnHand, newOnHand: v);
  }

  Future<void> _submit() async {
    final qtyText = _qtyCtrl.text.trim();
    final parsedQty = qtyText.isEmpty ? null : double.tryParse(qtyText);
    final reorderText = _reorderCtrl.text.trim();
    final parsedReorder = reorderText.isEmpty ? null : double.tryParse(reorderText);
    final reorderChanged = parsedReorder != null &&
        parsedReorder >= 0 &&
        (parsedReorder - _currentReorder).abs() > 0.0001;

    if (qtyText.isNotEmpty && (parsedQty == null || parsedQty < 0)) {
      setState(() => _error = 'Enter a valid non-negative quantity.');
      return;
    }
    if (reorderText.isNotEmpty && (parsedReorder == null || parsedReorder < 0)) {
      setState(() => _error = 'Enter a valid non-negative reorder level.');
      return;
    }

    final preview = _computePreview();
    if (_mode == 'count' &&
        qtyText.isNotEmpty &&
        preview.newOnHand + 0.0001 < _currentReserved) {
      setState(() {
        _error =
            'Counted quantity cannot be below reserved stock (${PosFormat.qty(_currentReserved)} $_unit).';
      });
      return;
    }
    if (preview.delta > 0.0001 && !widget.canManualReceive) {
      setState(() {
        _error = 'Positive stock adjustments require inventory.manual_receive permission.';
      });
      return;
    }
    if (preview.delta.abs() <= 0.0001 && !reorderChanged) {
      setState(() => _error = 'Enter a quantity change or update the reorder level.');
      return;
    }

    final trimmedNote = _noteCtrl.text.trim();
    if (trimmedNote.isEmpty) {
      setState(() {
        _error = _mode == 'receive'
            ? 'Invoice / reference reason is required for audited manual stock receipt.'
            : 'A short reason note is required for the stock ledger audit trail.';
      });
      return;
    }

    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final payload = <String, dynamic>{
        'store_item_id': invStr(widget.item['id'], fallback: ''),
        'adjustment_type': _mode,
        'reason_code': _reasonCode,
        'reason': trimmedNote,
        'notes': trimmedNote,
        'qty_delta': preview.delta,
        if (_mode == 'count' && parsedQty != null) 'counted_qty': parsedQty,
        if (_selectedBatchId.isNotEmpty) 'batch_id': _selectedBatchId,
        if (reorderChanged) 'reorder_point': parsedReorder,
      };

      await widget.api.createStockAdjustment(widget.storeId, payload);
      if (!mounted) return;
      PosToast.success('Updated stock for ${invStr(widget.item['name'])}.');
      Navigator.of(context).pop(true);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _error = humanizePosError(e);
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final preview = _computePreview();
    final positiveBlocked = preview.delta > 0.0001 && !widget.canManualReceive;
    final reasons = _reasonsByMode[_mode]!;

    return PosGradientModal(
      eyebrow: 'UPDATE STOCK · ${widget.storeName.toUpperCase()}',
      title: invStr(widget.item['name']),
      subtitle:
          'Currently ${PosFormat.qty(_currentOnHand)} $_unit${_currentReserved > 0 ? ' · ${PosFormat.qty(_currentReserved)} $_unit reserved' : ''}',
      icon: Icons.tune_rounded,
      maxWidth: 520,
      maxHeight: 650,
      onClose: _saving ? null : () => Navigator.of(context).pop(false),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(18),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            // Mode Tiles — Manual Receive is completely HIDDEN when !canManualReceive
            Row(
              children: [
                _modeTile(
                  key: const ValueKey('adjust-mode-waste'),
                  mode: 'waste',
                  label: 'Waste / Damage',
                  icon: Icons.delete_sweep_outlined,
                  tone: PosTheme.rose,
                ),
                const SizedBox(width: 8),
                _modeTile(
                  key: const ValueKey('adjust-mode-count'),
                  mode: 'count',
                  label: 'Count',
                  icon: Icons.fact_check_outlined,
                  tone: PosTheme.sky,
                ),
                if (widget.canManualReceive) ...[
                  const SizedBox(width: 8),
                  _modeTile(
                    key: const ValueKey('adjust-mode-receive'),
                    mode: 'receive',
                    label: 'Manual Receive',
                    icon: Icons.add_box_outlined,
                    tone: PosTheme.emerald,
                  ),
                ],
              ],
            ),
            const SizedBox(height: 14),
            LayoutBuilder(
              builder: (ctx, box) {
                final qtyField = TextField(
                  key: const ValueKey('adjust-qty-input'),
                  controller: _qtyCtrl,
                  autofocus: true,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  onChanged: (_) => setState(() => _error = null),
                  decoration: InputDecoration(
                    labelText: _mode == 'count'
                        ? 'Counted quantity ($_unit)'
                        : _mode == 'receive'
                            ? 'Quantity received ($_unit)'
                            : 'Quantity removed ($_unit)',
                    hintText: '0',
                  ),
                );
                final reorderField = TextField(
                  key: const ValueKey('adjust-reorder-input'),
                  controller: _reorderCtrl,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  onChanged: (_) => setState(() => _error = null),
                  decoration: InputDecoration(
                    labelText: 'Reorder level ($_unit)',
                    hintText: PosFormat.qty(_currentReorder),
                  ),
                );
                if (box.maxWidth < 400) {
                  return Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      qtyField,
                      const SizedBox(height: 10),
                      reorderField,
                    ],
                  );
                }
                return Row(
                  children: [
                    Expanded(child: qtyField),
                    const SizedBox(width: 10),
                    Expanded(child: reorderField),
                  ],
                );
              },
            ),
            const SizedBox(height: 12),
            // Live Summary Strip (ON HAND / CHANGE / NEW ON HAND)
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 10),
              decoration: BoxDecoration(
                color: PosTheme.mutedSurfaceOf(context),
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: PosTheme.borderOf(context)),
              ),
              child: Row(
                children: [
                  _summaryCell(
                    context,
                    'ON HAND',
                    '${PosFormat.qty(_currentOnHand)} $_unit',
                    _currentOnHand < 0 ? PosTheme.rose : PosTheme.inkOf(context),
                  ),
                  _summaryCell(
                    context,
                    'CHANGE',
                    '${preview.delta > 0 ? '+' : ''}${PosFormat.qty(preview.delta)} $_unit',
                    preview.delta > 0
                        ? PosTheme.emerald
                        : preview.delta < 0
                            ? PosTheme.rose
                            : PosTheme.mutedInkOf(context),
                  ),
                  _summaryCell(
                    context,
                    'NEW ON HAND',
                    '${PosFormat.qty(preview.newOnHand)} $_unit',
                    preview.newOnHand < 0 ? PosTheme.rose : PosTheme.inkOf(context),
                  ),
                ],
              ),
            ),
            if (_batches.isNotEmpty || _loadingBatches) ...[
              const SizedBox(height: 12),
              if (_loadingBatches)
                const LinearProgressIndicator(minHeight: 2)
              else
                DropdownButtonFormField<String>(
                  isExpanded: true,
                  key: const ValueKey('adjust-batch-dropdown'),
                  initialValue: _selectedBatchId,
                  decoration: const InputDecoration(
                    labelText: 'Batch # (Optional)',
                    helperText: 'Keeps batch ledger in sync.',
                  ),
                  items: [
                    const DropdownMenuItem(value: '', child: Text('Auto / FEFO (No specific batch)')),
                    ..._batches.map((b) => DropdownMenuItem<String>(
                          value: invStr(b['id'], fallback: ''),
                          child: Text(
                            '${invStr(b['batch_number'])} — ${PosFormat.qty(invDouble(b['qty_remaining']))} $_unit left${b['expiry_date'] != null ? ' · Exp ${invFormatDate(b['expiry_date'])}' : ''}',
                            overflow: TextOverflow.ellipsis,
                          ),
                        )),
                  ],
                  onChanged: (v) => setState(() => _selectedBatchId = v ?? ''),
                ),
            ],
            const SizedBox(height: 12),
            DropdownButtonFormField<String>(
              isExpanded: true,
              initialValue: _reasonCode,
              decoration: const InputDecoration(labelText: 'Reason category'),
              items: reasons
                  .map((r) => DropdownMenuItem(value: r.$1, child: Text(r.$2)))
                  .toList(),
              onChanged: (v) {
                if (v != null) setState(() => _reasonCode = v);
              },
            ),
            const SizedBox(height: 12),
            TextField(
              key: const ValueKey('adjust-note-input'),
              controller: _noteCtrl,
              onChanged: (_) => setState(() => _error = null),
              decoration: InputDecoration(
                labelText: 'Reason / Note *',
                hintText: _mode == 'receive'
                    ? 'Invoice number, supplier ref, or correction...'
                    : 'Reason, damage note, or who counted...',
              ),
            ),
            if (_error != null) ...[
              const SizedBox(height: 10),
              PosErrorBanner(message: _error!),
            ],
          ],
        ),
      ),
      footer: Row(
        mainAxisAlignment: MainAxisAlignment.end,
        children: [
          TextButton(
            onPressed: _saving ? null : () => Navigator.of(context).pop(false),
            style: invTextButtonStyle(),
            child: const Text('Cancel'),
          ),
          const SizedBox(width: 8),
          ElevatedButton.icon(
            key: const ValueKey('adjust-submit-btn'),
            onPressed: _saving || positiveBlocked ? null : _submit,
            style: invPrimaryButtonStyle(),
            icon: _saving
                ? const SizedBox(
                    width: 14,
                    height: 14,
                    child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                  )
                : const Icon(Icons.check_rounded, size: 16),
            label: Text(_saving ? 'Saving...' : 'Save'),
          ),
        ],
      ),
    );
  }

  Widget _summaryCell(BuildContext context, String label, String val, Color tone) {
    return Expanded(
      child: Column(
        children: [
          Text(
            label,
            style: TextStyle(
              fontSize: 10,
              fontWeight: FontWeight.w800,
              color: PosTheme.mutedInkOf(context),
            ),
          ),
          const SizedBox(height: 3),
          Text(
            val,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800, color: tone),
          ),
        ],
      ),
    );
  }

  Widget _modeTile({
    required Key key,
    required String mode,
    required String label,
    required IconData icon,
    required Color tone,
  }) {
    final active = _mode == mode;
    return Expanded(
      child: InkWell(
        key: key,
        onTap: () => _switchMode(mode),
        borderRadius: BorderRadius.circular(12),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 10),
          decoration: BoxDecoration(
            color: active
                ? tone.withValues(alpha: PosTheme.isDark(context) ? 0.25 : 0.14)
                : PosTheme.mutedSurfaceOf(context),
            borderRadius: BorderRadius.circular(12),
            border: Border.all(
              color: active ? tone : PosTheme.borderOf(context),
              width: active ? 1.5 : 1,
            ),
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(icon, size: 18, color: active ? tone : PosTheme.mutedInkOf(context)),
              const SizedBox(height: 4),
              Text(
                label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: 11.5,
                  fontWeight: FontWeight.w800,
                  color: active ? tone : PosTheme.inkOf(context),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
