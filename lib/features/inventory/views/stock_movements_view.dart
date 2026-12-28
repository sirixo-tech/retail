import 'package:flutter/material.dart';
import '../../../core/formatters.dart';
import '../../../core/models.dart';
import '../../../core/pos_modal.dart';
import '../../../core/theme.dart';
import '../../../data/pos_api_client.dart';
import '../../../widgets/pos_error_state.dart';
import '../../reports/widgets/pos_report_shell.dart';
import '../pos_inventory_models.dart';
import '../widgets/pos_inventory_widgets.dart';

/// Module 4: Stock Movements Ledger — Tenant-wide immutable stock ledger with
/// 8 movement type tabs, location/date/search filters, and Deep Movement Detail Modal.
class StockMovementsView extends StatefulWidget {
  final PosApiClient api;
  final List<PosStore> locations;
  final String initialStoreId;

  const StockMovementsView({
    super.key,
    required this.api,
    required this.locations,
    this.initialStoreId = 'ALL',
  });

  @override
  State<StockMovementsView> createState() => _StockMovementsViewState();
}

class _StockMovementsViewState extends State<StockMovementsView> {
  static const List<(String, String)> _typeTabs = [
    ('all', 'All'),
    ('opening', 'Opening'),
    ('purchase', 'Purchase'),
    ('sale', 'Sale'),
    ('transfer', 'Transfer'),
    ('waste', 'Waste'),
    ('count', 'Count'),
    ('adjustment', 'Adjustment'),
  ];

  final TextEditingController _searchCtrl = TextEditingController();
  bool _loading = true;
  Object? _error;
  List<Map<String, dynamic>> _items = const [];
  int _total = 0;
  int _page = 1;
  String _type = 'all';
  String _storeFilter = 'ALL';
  String _fromIso = '';
  String _toIso = '';

  @override
  void initState() {
    super.initState();
    _storeFilter = widget.initialStoreId;
    _load();
  }

  @override
  void didUpdateWidget(covariant StockMovementsView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.api != widget.api) {
      _load();
    }
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await widget.api.fetchStockMovements(
        storeId: _storeFilter,
        type: _type,
        q: _searchCtrl.text.trim(),
        from: _fromIso.isNotEmpty ? _fromIso : null,
        to: _toIso.isNotEmpty ? _toIso : null,
        page: _page,
        perPage: 40,
      );
      if (!mounted) return;
      final list = invList(res['items'].runtimeType == List ? res['items'] : res['data']);
      setState(() {
        _items = list;
        _total = invInt(res['total']) > 0 ? invInt(res['total']) : list.length;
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

  Future<void> _openDetail(Map<String, dynamic> row) async {
    final id = invStr(row['id'], fallback: '');
    if (id.isEmpty) return;

    await PosModal.show<void>(
      context: context,
      builder: (ctx) => _MovementDetailModal(
        api: widget.api,
        movementId: id,
        summaryRow: row,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    if (_error != null && _items.isEmpty) {
      return PosErrorState(error: _error, onRetry: _load);
    }

    final validStore = _storeFilter == 'ALL' ||
            widget.locations.any((l) => l.id == _storeFilter)
        ? _storeFilter
        : 'ALL';

    return RefreshIndicator(
      onRefresh: _load,
      child: SingleChildScrollView(
        key: const ValueKey('inv-stock-movements-view'),
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            InvModuleHeader(
              eyebrow: 'STOCK & CONTROL / IMMUTABLE LEDGER',
              title: 'Stock Movements Ledger',
              subtitle: 'Every unit in & out with running balance, unit cost & source audit trail',
              loading: _loading,
              onRefresh: _load,
              bottomStrip: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  SingleChildScrollView(
                    scrollDirection: Axis.horizontal,
                    child: Row(
                      children: _typeTabs.map((t) {
                        return Padding(
                          padding: const EdgeInsets.only(right: 6),
                          child: InvTabChip(
                            key: ValueKey('mov-type-${t.$1}'),
                            label: t.$2,
                            active: _type == t.$1,
                            onTap: () {
                              setState(() {
                                _type = t.$1;
                                _page = 1;
                              });
                              _load();
                            },
                          ),
                        );
                      }).toList(),
                    ),
                  ),
                  const SizedBox(height: 10),
                  Wrap(
                    spacing: 10,
                    runSpacing: 8,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      PosReportFilterDropdown<String>(
                        value: validStore,
                        items: [
                          const DropdownMenuItem(value: 'ALL', child: Text('All Locations')),
                          ...widget.locations.map((l) => DropdownMenuItem(
                                value: l.id,
                                child: Text('${l.isWarehouse ? 'WH · ' : ''}${l.name}'),
                              )),
                        ],
                        onChanged: (v) {
                          if (v == null) return;
                          setState(() {
                            _storeFilter = v;
                            _page = 1;
                          });
                          _load();
                        },
                      ),
                      OutlinedButton.icon(
                        onPressed: () async {
                          final picked = await pickInvDateIso(context, initialIso: _fromIso);
                          if (picked != null) {
                            setState(() {
                              _fromIso = picked;
                              _page = 1;
                            });
                            _load();
                          }
                        },
                        icon: const Icon(Icons.calendar_today_outlined, size: 14),
                        label: Text(
                          _fromIso.isEmpty ? 'From Date' : 'From: $_fromIso',
                          style: const TextStyle(fontSize: 12),
                        ),
                      ),
                      OutlinedButton.icon(
                        onPressed: () async {
                          final picked = await pickInvDateIso(context, initialIso: _toIso);
                          if (picked != null) {
                            setState(() {
                              _toIso = picked;
                              _page = 1;
                            });
                            _load();
                          }
                        },
                        icon: const Icon(Icons.event_outlined, size: 14),
                        label: Text(
                          _toIso.isEmpty ? 'To Date' : 'To: $_toIso',
                          style: const TextStyle(fontSize: 12),
                        ),
                      ),
                      if (_fromIso.isNotEmpty || _toIso.isNotEmpty)
                        TextButton(
                          onPressed: () {
                            setState(() {
                              _fromIso = '';
                              _toIso = '';
                              _page = 1;
                            });
                            _load();
                          },
                          child: const Text('Clear dates'),
                        ),
                      SizedBox(
                        width: 220,
                        child: TextField(
                          controller: _searchCtrl,
                          onSubmitted: (_) {
                            _page = 1;
                            _load();
                          },
                          decoration: const InputDecoration(
                            hintText: 'Search item, SKU, ref...',
                            isDense: true,
                            prefixIcon: Icon(Icons.search_rounded, size: 16),
                          ),
                        ),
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
            else if (_items.isEmpty)
              const PosEmptyState(
                icon: Icons.swap_vert_rounded,
                title: 'No stock movements found',
                subtitle: 'Adjust filters or date range to inspect ledger entries.',
              )
            else
              InvSectionCard(
                title: 'Ledger Entries ($_total)',
                subtitle: 'Tap any movement row to inspect before/after balance, unit cost & source document',
                padding: EdgeInsets.zero,
                child: Column(
                  children: [
                    SingleChildScrollView(
                      scrollDirection: Axis.horizontal,
                      child: DataTable(
                        showCheckboxColumn: false,
                        headingRowHeight: 40,
                        dataRowMinHeight: 46,
                        dataRowMaxHeight: 58,
                        headingRowColor: WidgetStatePropertyAll<Color>(
                          PosTheme.mutedSurfaceOf(context),
                        ),
                        columns: const [
                          DataColumn(label: Text('TIME (IST)')),
                          DataColumn(label: Text('PRODUCT / SKU')),
                          DataColumn(label: Text('LOCATION')),
                          DataColumn(label: Text('TYPE')),
                          DataColumn(label: Text('DELTA'), numeric: true),
                          DataColumn(label: Text('UNIT COST'), numeric: true),
                          DataColumn(label: Text('ACTOR / REASON')),
                        ],
                        rows: _items.map((m) {
                          final delta = invDouble(m['qty_delta']);
                          final pos = delta >= 0;
                          return DataRow(
                            onSelectChanged: (_) => _openDetail(m),
                            cells: [
                              DataCell(Text(
                                invFormatDateTime(m['occurred_at'] ?? m['created_at']),
                                style: const TextStyle(fontSize: 12),
                              )),
                              DataCell(
                                ConstrainedBox(
                                  constraints: const BoxConstraints(maxWidth: 200),
                                  child: Column(
                                    mainAxisAlignment: MainAxisAlignment.center,
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        invStr(m['item_name']),
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: const TextStyle(
                                          fontSize: 12.5,
                                          fontWeight: FontWeight.w700,
                                        ),
                                      ),
                                      Text(
                                        invStr(m['sku']),
                                        style: TextStyle(
                                          fontSize: 11,
                                          color: PosTheme.mutedInkOf(context),
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              ),
                              DataCell(Text(invStr(m['store_name']))),
                              DataCell(InvStatusPill(label: invStr(m['kind'], fallback: invStr(m['type'])))),
                              DataCell(
                                Text(
                                  '${pos ? '+' : ''}${PosFormat.qty(delta)}',
                                  style: TextStyle(
                                    fontWeight: FontWeight.w900,
                                    color: pos ? PosTheme.emerald : PosTheme.rose,
                                  ),
                                ),
                              ),
                              DataCell(Text(
                                m['unit_cost_paise'] != null
                                    ? PosFormat.inr(invInt(m['unit_cost_paise']))
                                    : '—',
                              )),
                              DataCell(
                                ConstrainedBox(
                                  constraints: const BoxConstraints(maxWidth: 200),
                                  child: Text(
                                    '${invStr(m['actor_name'], fallback: 'System')} · ${invStr(m['reason'])}',
                                    maxLines: 2,
                                    overflow: TextOverflow.ellipsis,
                                    style: const TextStyle(fontSize: 11.5),
                                  ),
                                ),
                              ),
                            ],
                          );
                        }).toList(),
                      ),
                    ),
                    Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                      child: Row(
                        children: [
                          Text(
                            'Page $_page · Showing ${_items.length} of $_total',
                            style: TextStyle(fontSize: 12, color: PosTheme.mutedInkOf(context)),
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
                            onPressed: (_page * 40) < _total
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

class _MovementDetailModal extends StatefulWidget {
  final PosApiClient api;
  final String movementId;
  final Map<String, dynamic> summaryRow;

  const _MovementDetailModal({
    required this.api,
    required this.movementId,
    required this.summaryRow,
  });

  @override
  State<_MovementDetailModal> createState() => _MovementDetailModalState();
}

class _MovementDetailModalState extends State<_MovementDetailModal> {
  bool _loading = true;
  Object? _error;
  Map<String, dynamic> _detail = const {};

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await widget.api.fetchStockMovementDetail(widget.movementId);
      if (!mounted) return;
      setState(() {
        _detail = res;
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

  @override
  Widget build(BuildContext context) {
    final mov = invMap(_detail['movement']).isNotEmpty ? invMap(_detail['movement']) : _detail;
    final item = invMap(_detail['item']);
    final loc = invMap(_detail['location']);
    final doc = invMap(_detail['source_document']);

    final before = invDouble(mov['balance_before'] ?? _detail['balance_before']);
    final delta = invDouble(mov['qty_delta'] ?? widget.summaryRow['qty_delta']);
    final after = invDouble(mov['balance_after'] ?? _detail['balance_after'] ?? (before + delta));
    final unitCost = invInt(mov['unit_cost_paise'] ?? widget.summaryRow['unit_cost_paise']);
    final totalImpact = (delta.abs() * unitCost).round();

    return PosGradientModal(
      eyebrow: 'STOCK MOVEMENT AUDIT DETAIL',
      title: invStr(item['name'], fallback: invStr(widget.summaryRow['item_name'])),
      subtitle: 'SKU ${invStr(item['sku'], fallback: invStr(widget.summaryRow['sku']))} · ${invFormatDateTime(mov['occurred_at'] ?? widget.summaryRow['occurred_at'])}',
      icon: Icons.receipt_long_outlined,
      maxWidth: 540,
      maxHeight: 620,
      body: _loading
          ? const Padding(
              padding: EdgeInsets.all(36),
              child: Center(child: CircularProgressIndicator()),
            )
          : _error != null
              ? PosErrorState(compact: true, error: _error, onRetry: _load)
              : SingleChildScrollView(
                  padding: const EdgeInsets.all(18),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      // Before -> Delta -> After Strip
                      Container(
                        padding: const EdgeInsets.all(14),
                        decoration: BoxDecoration(
                          color: PosTheme.mutedSurfaceOf(context),
                          borderRadius: BorderRadius.circular(14),
                          border: Border.all(color: PosTheme.borderOf(context)),
                        ),
                        child: Row(
                          children: [
                            _balanceCol(context, 'BEFORE', PosFormat.qty(before), PosTheme.inkOf(context)),
                            const Icon(Icons.arrow_forward_rounded, size: 16),
                            _balanceCol(
                              context,
                              'DELTA',
                              '${delta >= 0 ? '+' : ''}${PosFormat.qty(delta)}',
                              delta >= 0 ? PosTheme.emerald : PosTheme.rose,
                            ),
                            const Icon(Icons.arrow_forward_rounded, size: 16),
                            _balanceCol(context, 'AFTER', PosFormat.qty(after), PosTheme.accentViolet),
                          ],
                        ),
                      ),
                      const SizedBox(height: 14),
                      _kv(context, 'Movement Type', invStr(mov['kind'], fallback: invStr(widget.summaryRow['kind']))),
                      _kv(context, 'Location', invStr(loc['name'], fallback: invStr(widget.summaryRow['store_name']))),
                      _kv(context, 'Unit Cost', PosFormat.inr(unitCost)),
                      _kv(context, 'Total Value Impact', PosFormat.inr(totalImpact)),
                      _kv(context, 'Reason / Notes', invStr(mov['notes'], fallback: invStr(mov['reason'], fallback: invStr(widget.summaryRow['reason'])))),
                      _kv(context, 'Recorded By', invStr(mov['actor_name'], fallback: invStr(widget.summaryRow['actor_name'], fallback: 'System'))),
                      _kv(context, 'Timestamp (IST)', invFormatDateTime(mov['occurred_at'] ?? widget.summaryRow['occurred_at'])),
                      if (doc.isNotEmpty || mov['reference_type'] != null) ...[
                        const Divider(height: 22),
                        Text(
                          'SOURCE DOCUMENT',
                          style: TextStyle(
                            fontSize: 10.5,
                            fontWeight: FontWeight.w800,
                            letterSpacing: 0.6,
                            color: PosTheme.mutedInkOf(context),
                          ),
                        ),
                        const SizedBox(height: 6),
                        _kv(
                          context,
                          'Reference Type',
                          invStr(doc['type'], fallback: invStr(mov['reference_type'])),
                        ),
                        _kv(
                          context,
                          'Document Number',
                          invStr(doc['number'], fallback: invStr(doc['label'], fallback: invStr(mov['reference_id']))),
                        ),
                      ],
                    ],
                  ),
                ),
      footer: Row(
        mainAxisAlignment: MainAxisAlignment.end,
        children: [
          ElevatedButton(
            onPressed: () => Navigator.of(context).pop(),
            child: const Text('Close'),
          ),
        ],
      ),
    );
  }

  Widget _balanceCol(BuildContext context, String label, String val, Color color) {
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
          const SizedBox(height: 4),
          Text(
            val,
            style: TextStyle(fontSize: 17, fontWeight: FontWeight.w900, color: color),
          ),
        ],
      ),
    );
  }

  Widget _kv(BuildContext context, String k, String v) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 5),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 135,
            child: Text(
              k,
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w600,
                color: PosTheme.mutedInkOf(context),
              ),
            ),
          ),
          Expanded(
            child: Text(
              v,
              style: TextStyle(
                fontSize: 12.5,
                fontWeight: FontWeight.w700,
                color: PosTheme.inkOf(context),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
