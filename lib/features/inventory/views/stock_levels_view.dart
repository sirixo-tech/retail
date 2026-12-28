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

/// Module 2: Stock Levels & Adjustments — Paginated stock table (All/In Stock/
/// Low/Out/Negative tabs, Search, Sort), Reorder Point quick edit, and
/// Update Stock Modal (3 modes: `waste`, `count`, `receive` strictly gated by
/// `inventory.manual_receive` + FEFO batch selector).
class StockLevelsView extends StatefulWidget {
  final PosApiClient api;
  final PosUser user;
  final String storeId;
  final String storeName;

  const StockLevelsView({
    super.key,
    required this.api,
    required this.user,
    required this.storeId,
    required this.storeName,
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

  List<Map<String, dynamic>> get _filteredItems {
    final list = _items.where((it) {
      final onHand = invDouble(it['on_hand']);
      final reorder = invDouble(it['reorder_point']);
      return switch (_statusTab) {
        'in_stock' => onHand > 0.0001 && (reorder <= 0 || onHand > reorder),
        'low' => onHand > 0.0001 && reorder > 0 && onHand <= reorder,
        'out' => onHand <= 0.0001 && onHand >= -0.0001,
        'negative' => onHand < -0.0001,
        _ => true,
      };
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

  Future<void> _openQuickReorderModal(Map<String, dynamic> item) async {
    final ctrl = TextEditingController(text: PosFormat.qty(invDouble(item['reorder_point'])));
    bool saving = false;
    String? err;
    try {
      final saved = await PosModal.show<bool>(
        context: context,
        builder: (ctx) => StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'REORDER THRESHOLD',
            title: invStr(item['name']),
            subtitle: 'SKU ${invStr(item['sku'])} · ${widget.storeName}',
            icon: Icons.notifications_active_outlined,
            maxWidth: 400,
            maxHeight: 330,
            onClose: saving ? null : () => Navigator.of(ctx).pop(false),
            body: Padding(
              padding: const EdgeInsets.all(18),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  TextField(
                    key: const ValueKey('reorder-point-input'),
                    controller: ctrl,
                    autofocus: true,
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                    decoration: const InputDecoration(
                      labelText: 'Reorder Point Quantity *',
                      helperText: 'Low-stock & PO reorder alerts trigger at or below this quantity.',
                    ),
                  ),
                  if (err != null) ...[
                    const SizedBox(height: 10),
                    PosErrorBanner(message: err!),
                  ],
                ],
              ),
            ),
            footer: Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                TextButton(
                  onPressed: saving ? null : () => Navigator.of(ctx).pop(false),
                  child: const Text('Cancel'),
                ),
                const SizedBox(width: 8),
                ElevatedButton(
                  onPressed: saving
                      ? null
                      : () async {
                          final val = double.tryParse(ctrl.text.trim());
                          if (val == null || val < 0) {
                            setModal(() => err = 'Enter a non-negative reorder threshold.');
                            return;
                          }
                          setModal(() {
                            saving = true;
                            err = null;
                          });
                          try {
                            await widget.api.updateItemReorder(
                              widget.storeId,
                              invStr(item['id'], fallback: ''),
                              {'reorder_point': val},
                            );
                            if (ctx.mounted) Navigator.of(ctx).pop(true);
                          } catch (e) {
                            if (ctx.mounted) {
                              setModal(() {
                                saving = false;
                                err = humanizePosError(e);
                              });
                            }
                          }
                        },
                  child: Text(saving ? 'Saving...' : 'Save Reorder Point'),
                ),
              ],
            ),
          ),
        ),
      );
      if (saved == true) {
        PosToast.success('Updated reorder point for ${invStr(item['name'])}.');
        _load();
      }
    } finally {
      ctrl.dispose();
    }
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
      } else if (onHand <= 0.0001) {
        out++;
      } else if (reorder > 0 && onHand <= reorder) {
        low++;
      } else {
        inStock++;
      }
    }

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
                  Wrap(
                    spacing: 10,
                    runSpacing: 8,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      SizedBox(
                        width: 280,
                        child: TextField(
                          key: const ValueKey('stock-levels-search'),
                          controller: _searchCtrl,
                          textInputAction: TextInputAction.search,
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
                                      _page = 1;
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
                  children: [
                    SingleChildScrollView(
                      scrollDirection: Axis.horizontal,
                      child: DataTable(
                        headingRowHeight: 40,
                        dataRowMinHeight: 48,
                        dataRowMaxHeight: 60,
                        headingRowColor: WidgetStatePropertyAll<Color>(
                          PosTheme.mutedSurfaceOf(context),
                        ),
                        columns: const [
                          DataColumn(label: Text('PRODUCT / SKU')),
                          DataColumn(label: Text('ON HAND'), numeric: true),
                          DataColumn(label: Text('REORDER PT'), numeric: true),
                          DataColumn(label: Text('UNIT COST'), numeric: true),
                          DataColumn(label: Text('STATUS')),
                          DataColumn(label: Text('ACTIONS')),
                        ],
                        rows: rows.map((it) {
                          final onHand = invDouble(it['on_hand']);
                          final reorder = invDouble(it['reorder_point']);
                          final costPaise = invInt(it['cost_paise']);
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
                                  constraints: const BoxConstraints(maxWidth: 230),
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
                              DataCell(
                                InkWell(
                                  onTap: _canAdjust ? () => _openQuickReorderModal(it) : null,
                                  child: Row(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Text(PosFormat.qty(reorder)),
                                      if (_canAdjust) ...[
                                        const SizedBox(width: 4),
                                        Icon(
                                          Icons.edit_outlined,
                                          size: 13,
                                          color: PosTheme.mutedInkOf(context),
                                        ),
                                      ],
                                    ],
                                  ),
                                ),
                              ),
                              DataCell(Text(PosFormat.inr(costPaise))),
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
                                        label: const Text('Adjust', style: TextStyle(fontSize: 11.5)),
                                        style: ElevatedButton.styleFrom(
                                          padding: const EdgeInsets.symmetric(
                                            horizontal: 10,
                                            vertical: 6,
                                          ),
                                          minimumSize: Size.zero,
                                        ),
                                      )
                                    else
                                      Text(
                                        'View only',
                                        style: TextStyle(
                                          fontSize: 11,
                                          color: PosTheme.mutedInkOf(context),
                                        ),
                                      ),
                                  ],
                                ),
                              ),
                            ],
                          );
                        }).toList(),
                      ),
                    ),
                    if (_lastPage > 1)
                      Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                        child: Row(
                          children: [
                            Text(
                              'Page $_page of $_lastPage ($_total items)',
                              style: TextStyle(
                                fontSize: 12,
                                color: PosTheme.mutedInkOf(context),
                              ),
                            ),
                            const Spacer(),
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

/// Reusable 3-mode Update Stock Modal (`waste`, `count`, `receive` strictly
/// gated by `inventory.manual_receive` + FEFO batch selector).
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
  String get _unit => invStr(widget.item['unit_short'], fallback: 'pcs');

  @override
  void initState() {
    super.initState();
    _reorderCtrl.text = PosFormat.qty(invDouble(widget.item['reorder_point']));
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
    if (next == 'receive' && !widget.canManualReceive) {
      setState(() {
        _error =
            'Manual Receive requires inventory.manual_receive permission. Use a verified PO/GRN or transfer instead.';
      });
      return;
    }
    setState(() {
      _mode = next;
      _reasonCode = _reasonsByMode[next]!.first.$1;
      _error = null;
    });
  }

  double? _computedDelta() {
    final v = double.tryParse(_qtyCtrl.text.trim());
    if (v == null) return null;
    if (_mode == 'waste') return -v.abs();
    if (_mode == 'receive') return v.abs();
    // count mode: exact counted quantity
    return v - _currentOnHand;
  }

  Future<void> _submit() async {
    final rawQty = double.tryParse(_qtyCtrl.text.trim());
    if (rawQty == null || (_mode != 'count' && rawQty <= 0) || (_mode == 'count' && rawQty < 0)) {
      setState(() => _error = 'Enter a valid quantity.');
      return;
    }
    final delta = _computedDelta() ?? 0;
    if (delta > 0.0001 && !widget.canManualReceive) {
      setState(() {
        _error =
            'Positive stock increases require inventory.manual_receive approval.';
      });
      return;
    }
    final reasonText = _noteCtrl.text.trim().isNotEmpty
        ? _noteCtrl.text.trim()
        : _reasonsByMode[_mode]!
            .firstWhere((r) => r.$1 == _reasonCode, orElse: () => ('other', 'Adjustment'))
            .$2;

    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final payload = <String, dynamic>{
        'store_item_id': invStr(widget.item['id'], fallback: ''),
        'adjustment_type': _mode,
        'reason_code': _reasonCode,
        'reason': reasonText,
        'notes': reasonText,
        if (_mode == 'count') 'counted_qty': rawQty else 'qty_delta': delta,
        if (_selectedBatchId.isNotEmpty) 'batch_id': _selectedBatchId,
      };
      final parsedReorder = double.tryParse(_reorderCtrl.text.trim());
      if (parsedReorder != null &&
          (parsedReorder - invDouble(widget.item['reorder_point'])).abs() > 0.0001) {
        payload['reorder_point'] = parsedReorder;
      }

      await widget.api.createStockAdjustment(widget.storeId, payload);
      if (!mounted) return;
      PosToast.success('Stock updated for ${invStr(widget.item['name'])}.');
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
    final delta = _computedDelta();
    final projected = delta == null ? null : _currentOnHand + delta;
    final positiveBlocked = delta != null && delta > 0.0001 && !widget.canManualReceive;
    final reasons = _reasonsByMode[_mode]!;

    return PosGradientModal(
      eyebrow: 'STOCK ADJUSTMENT · ${widget.storeName.toUpperCase()}',
      title: invStr(widget.item['name']),
      subtitle: 'SKU ${invStr(widget.item['sku'])} · On hand: ${PosFormat.qty(_currentOnHand)} $_unit',
      icon: Icons.tune_rounded,
      maxWidth: 520,
      maxHeight: 640,
      onClose: _saving ? null : () => Navigator.of(context).pop(false),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(18),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            // 3 Mode Selector Cards
            Row(
              children: [
                _modeTile(
                  key: const ValueKey('adjust-mode-waste'),
                  mode: 'waste',
                  label: 'Waste / Deduct',
                  icon: Icons.delete_sweep_outlined,
                  tone: PosTheme.rose,
                  enabled: true,
                ),
                const SizedBox(width: 8),
                _modeTile(
                  key: const ValueKey('adjust-mode-count'),
                  mode: 'count',
                  label: 'Set Count',
                  icon: Icons.fact_check_outlined,
                  tone: PosTheme.sky,
                  enabled: true,
                ),
                const SizedBox(width: 8),
                _modeTile(
                  key: const ValueKey('adjust-mode-receive'),
                  mode: 'receive',
                  label: widget.canManualReceive ? 'Manual Receive' : 'Receive (Locked)',
                  icon: widget.canManualReceive
                      ? Icons.add_box_outlined
                      : Icons.lock_outline_rounded,
                  tone: PosTheme.emerald,
                  enabled: widget.canManualReceive,
                ),
              ],
            ),
            if (!widget.canManualReceive) ...[
              const SizedBox(height: 10),
              Container(
                key: const ValueKey('manual-receive-locked-notice'),
                padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 8),
                decoration: BoxDecoration(
                  color: PosTheme.amberBgOf(context),
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: PosTheme.amberBorderOf(context)),
                ),
                child: const Row(
                  children: [
                    Icon(Icons.lock_outline_rounded, size: 15, color: PosTheme.amber),
                    SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        'Positive stock additions require inventory.manual_receive permission. Use a verified PO/GRN or transfer.',
                        style: TextStyle(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w600,
                          color: PosTheme.amber,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ],
            const SizedBox(height: 14),
            TextField(
              key: const ValueKey('adjust-qty-input'),
              controller: _qtyCtrl,
              autofocus: true,
              keyboardType: const TextInputType.numberWithOptions(decimal: true),
              onChanged: (_) => setState(() {}),
              decoration: InputDecoration(
                labelText: _mode == 'count'
                    ? 'Exact Counted Qty ($_unit) *'
                    : _mode == 'receive'
                        ? 'Quantity to Add ($_unit) *'
                        : 'Quantity to Deduct ($_unit) *',
              ),
            ),
            if (projected != null) ...[
              const SizedBox(height: 8),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                decoration: BoxDecoration(
                  color: PosTheme.mutedSurfaceOf(context),
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: PosTheme.borderOf(context)),
                ),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Text(
                      'Delta: ${delta! >= 0 ? '+' : ''}${PosFormat.qty(delta)} $_unit',
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w800,
                        color: delta >= 0 ? PosTheme.emerald : PosTheme.rose,
                      ),
                    ),
                    Text(
                      'New On-Hand: ${PosFormat.qty(projected)} $_unit',
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w800,
                        color: PosTheme.inkOf(context),
                      ),
                    ),
                  ],
                ),
              ),
            ],
            const SizedBox(height: 12),
            DropdownButtonFormField<String>(
              isExpanded: true,
              initialValue: _reasonCode,
              decoration: const InputDecoration(labelText: 'Reason Code *'),
              items: reasons
                  .map((r) => DropdownMenuItem(value: r.$1, child: Text(r.$2)))
                  .toList(),
              onChanged: (v) {
                if (v != null) setState(() => _reasonCode = v);
              },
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
                    labelText: 'FEFO Batch (Optional)',
                    helperText: 'Select a batch to deduct directly from its lot balance.',
                  ),
                  items: [
                    const DropdownMenuItem(value: '', child: Text('No specific batch (general stock)')),
                    ..._batches.map((b) => DropdownMenuItem<String>(
                          value: invStr(b['id'], fallback: ''),
                          child: Text(
                            '${invStr(b['batch_number'])} · Qty ${PosFormat.qty(invDouble(b['qty_remaining']))} · Exp ${invFormatDate(b['expiry_date'])}',
                            overflow: TextOverflow.ellipsis,
                          ),
                        )),
                  ],
                  onChanged: (v) => setState(() => _selectedBatchId = v ?? ''),
                ),
            ],
            const SizedBox(height: 12),
            TextField(
              key: const ValueKey('adjust-note-input'),
              controller: _noteCtrl,
              decoration: const InputDecoration(
                labelText: 'Audit Note / Reason *',
                hintText: 'e.g. Broken glass bottle in aisle 3',
              ),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _reorderCtrl,
              keyboardType: const TextInputType.numberWithOptions(decimal: true),
              decoration: const InputDecoration(
                labelText: 'Reorder Point (Optional update)',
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
            child: const Text('Cancel'),
          ),
          const SizedBox(width: 8),
          ElevatedButton.icon(
            key: const ValueKey('adjust-submit-btn'),
            onPressed: _saving || positiveBlocked ? null : _submit,
            icon: _saving
                ? const SizedBox(
                    width: 14,
                    height: 14,
                    child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                  )
                : const Icon(Icons.check_rounded, size: 16),
            label: Text(_saving ? 'Saving...' : 'Apply Adjustment'),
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
    required bool enabled,
  }) {
    final active = _mode == mode;
    return Expanded(
      child: InkWell(
        key: key,
        onTap: () => _switchMode(mode),
        borderRadius: BorderRadius.circular(12),
        child: Opacity(
          opacity: enabled ? 1.0 : 0.55,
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
                    fontSize: 11,
                    fontWeight: FontWeight.w800,
                    color: active ? tone : PosTheme.inkOf(context),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
