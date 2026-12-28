import 'package:flutter/material.dart';
import '../../../core/formatters.dart';
import '../../../core/models.dart';
import '../../../core/pos_modal.dart';
import '../../../core/pos_toast.dart';
import '../../../core/theme.dart';
import '../../../data/pos_api_client.dart';
import '../../../widgets/pos_error_state.dart';
import '../pos_inventory_models.dart';
import '../widgets/pos_inventory_widgets.dart';

/// Module 11: Damages / Wastage & Supplier Returns — Create `return`,
/// `replacement`, or `internal_spoilage` requests (with optional FEFO batch &
/// segregate-from-sellable flag) and drive workflow stage transitions.
class DamagesReturnsView extends StatefulWidget {
  final PosApiClient api;
  final PosUser user;
  final String storeId;
  final String storeName;

  const DamagesReturnsView({
    super.key,
    required this.api,
    required this.user,
    required this.storeId,
    required this.storeName,
  });

  @override
  State<DamagesReturnsView> createState() => _DamagesReturnsViewState();
}

class _DamagesReturnsViewState extends State<DamagesReturnsView> {
  bool _loading = true;
  Object? _error;
  String _typeFilter = 'all'; // all | return | replacement | internal_spoilage
  List<Map<String, dynamic>> _rows = const [];
  List<Map<String, dynamic>> _items = const [];
  List<Map<String, dynamic>> _suppliers = const [];

  bool get _canManage => widget.user.canAny(const ['purchases.manage', 'warehouse.manage']);

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant DamagesReturnsView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.api != widget.api || oldWidget.storeId != widget.storeId) {
      _load();
    }
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final results = await Future.wait<dynamic>([
        widget.api.fetchReturnReplacements(requestType: _typeFilter),
        widget.api
            .fetchStoreItemsPaginated(widget.storeId, page: 1, perPage: 120)
            .catchError((_) => (
                  items: <Map<String, dynamic>>[],
                  total: 0,
                  page: 1,
                  lastPage: 1,
                  hasMore: false,
                  meta: <String, dynamic>{},
                )),
        widget.api.fetchSuppliers().catchError((_) => <Map<String, dynamic>>[]),
      ]);
      if (!mounted) return;
      final itemPage = results[1] as ({
        List<Map<String, dynamic>> items,
        int total,
        int page,
        int lastPage,
        bool hasMore,
        Map<String, dynamic> meta,
      });
      setState(() {
        _rows = results[0] as List<Map<String, dynamic>>;
        _items = itemPage.items;
        _suppliers = results[2] as List<Map<String, dynamic>>;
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

  Future<void> _openCreateModal() async {
    String requestType = 'return';
    String itemId = _items.isNotEmpty ? invStr(_items.first['id'], fallback: '') : '';
    String supplierId = _suppliers.isNotEmpty ? invStr(_suppliers.first['id'], fallback: '') : '';
    String batchId = '';
    List<Map<String, dynamic>> batches = const [];
    bool segregate = true;
    final qtyCtrl = TextEditingController(text: '1');
    final costCtrl = TextEditingController(
      text: _items.isNotEmpty ? invRupeesFromPaise(invInt(_items.first['cost_paise'])) : '',
    );
    final reasonCtrl = TextEditingController();
    bool saving = false;
    String? err;

    Future<void> loadBatches(String iid, StateSetter setModal) async {
      if (iid.isEmpty) return;
      try {
        final b = await widget.api.fetchItemBatches(iid);
        setModal(() {
          batches = b.where((x) => invDouble(x['qty_remaining']) > 0).toList();
          batchId = '';
        });
      } catch (_) {}
    }

    try {
      final done = await PosModal.show<bool>(
        context: context,
        builder: (ctx) => StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'DAMAGES / SUPPLIER RETURN',
            title: 'Log Damage, Spoilage or Return',
            subtitle: widget.storeName,
            icon: Icons.assignment_return_rounded,
            maxWidth: 520,
            maxHeight: 620,
            onClose: saving ? null : () => Navigator.of(ctx).pop(false),
            body: SingleChildScrollView(
              padding: const EdgeInsets.all(18),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  DropdownButtonFormField<String>(
                    isExpanded: true,
                    initialValue: requestType,
                    decoration: const InputDecoration(labelText: 'Request Type *'),
                    items: const [
                      DropdownMenuItem(value: 'return', child: Text('Supplier Return (Debit Note)')),
                      DropdownMenuItem(value: 'replacement', child: Text('Supplier Replacement')),
                      DropdownMenuItem(value: 'internal_spoilage', child: Text('Internal Spoilage / Wastage')),
                    ],
                    onChanged: (v) => setModal(() => requestType = v ?? 'return'),
                  ),
                  const SizedBox(height: 12),
                  DropdownButtonFormField<String>(
                    isExpanded: true,
                    initialValue: itemId.isEmpty ? null : itemId,
                    decoration: const InputDecoration(labelText: 'Product *'),
                    items: _items
                        .map((i) => DropdownMenuItem<String>(
                              value: invStr(i['id'], fallback: ''),
                              child: Text('${invStr(i['name'])} (${invStr(i['sku'])})', overflow: TextOverflow.ellipsis),
                            ))
                        .toList(),
                    onChanged: (v) {
                      setModal(() {
                        itemId = v ?? '';
                        final m = _items.where((i) => invStr(i['id'], fallback: '') == itemId).firstOrNull;
                        if (m != null) costCtrl.text = invRupeesFromPaise(invInt(m['cost_paise']));
                      });
                      loadBatches(itemId, setModal);
                    },
                  ),
                  if (batches.isNotEmpty) ...[
                    const SizedBox(height: 12),
                    DropdownButtonFormField<String>(
                      isExpanded: true,
                      initialValue: batchId,
                      decoration: const InputDecoration(labelText: 'Batch (Optional)'),
                      items: [
                        const DropdownMenuItem(value: '', child: Text('No specific batch')),
                        ...batches.map((b) => DropdownMenuItem<String>(
                              value: invStr(b['id'], fallback: ''),
                              child: Text('${invStr(b['batch_number'])} (Qty ${PosFormat.qty(invDouble(b['qty_remaining']))})'),
                            )),
                      ],
                      onChanged: (v) => setModal(() => batchId = v ?? ''),
                    ),
                  ],
                  if (requestType != 'internal_spoilage') ...[
                    const SizedBox(height: 12),
                    DropdownButtonFormField<String>(
                      isExpanded: true,
                      initialValue: supplierId.isEmpty ? null : supplierId,
                      decoration: const InputDecoration(labelText: 'Supplier *'),
                      items: _suppliers
                          .map((s) => DropdownMenuItem<String>(
                                value: invStr(s['id'], fallback: ''),
                                child: Text(invStr(s['name'])),
                              ))
                          .toList(),
                      onChanged: (v) => setModal(() => supplierId = v ?? ''),
                    ),
                  ],
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: qtyCtrl,
                          keyboardType: const TextInputType.numberWithOptions(decimal: true),
                          decoration: const InputDecoration(labelText: 'Quantity *'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: costCtrl,
                          keyboardType: const TextInputType.numberWithOptions(decimal: true),
                          decoration: const InputDecoration(labelText: 'Unit Cost (₹) *', prefixText: '₹ '),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  SwitchListTile.adaptive(
                    contentPadding: EdgeInsets.zero,
                    title: const Text('Deduct from sellable stock now', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700)),
                    subtitle: const Text('Turn off if units are already in the damaged condition bucket', style: TextStyle(fontSize: 11)),
                    value: segregate,
                    onChanged: (v) => setModal(() => segregate = v),
                  ),
                  const SizedBox(height: 8),
                  TextField(
                    controller: reasonCtrl,
                    maxLines: 2,
                    decoration: const InputDecoration(labelText: 'Damage / Return Reason *'),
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
                TextButton(onPressed: saving ? null : () => Navigator.of(ctx).pop(false), child: const Text('Cancel')),
                const SizedBox(width: 8),
                ElevatedButton(
                  onPressed: saving
                      ? null
                      : () async {
                          final q = double.tryParse(qtyCtrl.text.trim()) ?? 0;
                          if (itemId.isEmpty || q <= 0 || reasonCtrl.text.trim().isEmpty) {
                            setModal(() => err = 'Fill item, positive quantity, and reason.');
                            return;
                          }
                          if (requestType != 'internal_spoilage' && supplierId.isEmpty) {
                            setModal(() => err = 'Select a supplier for return/replacement claims.');
                            return;
                          }
                          setModal(() => saving = true);
                          try {
                            await widget.api.createReturnReplacement({
                              'store_id': widget.storeId,
                              'store_item_id': itemId,
                              'request_type': requestType,
                              if (requestType != 'internal_spoilage') 'supplier_id': supplierId,
                              if (batchId.isNotEmpty) 'batch_id': batchId,
                              'qty': q,
                              'unit_cost_paise': invPaiseFromRupees(costCtrl.text),
                              'segregate_from_sellable': segregate,
                              'reason': reasonCtrl.text.trim(),
                            });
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
                  child: Text(saving ? 'Saving...' : 'Submit Claim'),
                ),
              ],
            ),
          ),
        ),
      );
      if (done == true) {
        PosToast.success('Damage / return record created.');
        _load();
      }
    } finally {
      qtyCtrl.dispose();
      costCtrl.dispose();
      reasonCtrl.dispose();
    }
  }

  Future<void> _transition(String id, String nextStatus) async {
    try {
      await widget.api.transitionReturnReplacement(id, {'status': nextStatus});
      PosToast.success('Updated status to ${nextStatus.replaceAll('_', ' ')}.');
      _load();
    } catch (e) {
      PosToast.error(humanizePosError(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_error != null && _rows.isEmpty) {
      return PosErrorState(error: _error, onRetry: _load);
    }

    return RefreshIndicator(
      onRefresh: _load,
      child: SingleChildScrollView(
        key: const ValueKey('inv-damages-returns-view'),
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            InvModuleHeader(
              eyebrow: 'PROCUREMENT & SUPPLIERS / DAMAGES & RETURNS',
              title: 'Damages, Wastage & Supplier Returns',
              subtitle: 'Manage damaged stock claims, replacements, debit notes & internal spoilage write-offs',
              loading: _loading,
              onRefresh: _load,
              actions: [
                if (_canManage)
                  ElevatedButton.icon(
                    key: const ValueKey('damages-create-btn'),
                    onPressed: _openCreateModal,
                    icon: const Icon(Icons.add_rounded, size: 16),
                    label: const Text('Log Damage / Return', style: TextStyle(fontSize: 12.5)),
                  ),
              ],
              bottomStrip: Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  InvTabChip(
                    label: 'All',
                    active: _typeFilter == 'all',
                    onTap: () {
                      setState(() => _typeFilter = 'all');
                      _load();
                    },
                  ),
                  InvTabChip(
                    label: 'Supplier Return',
                    active: _typeFilter == 'return',
                    accent: PosTheme.amber,
                    onTap: () {
                      setState(() => _typeFilter = 'return');
                      _load();
                    },
                  ),
                  InvTabChip(
                    label: 'Replacement',
                    active: _typeFilter == 'replacement',
                    accent: PosTheme.sky,
                    onTap: () {
                      setState(() => _typeFilter = 'replacement');
                      _load();
                    },
                  ),
                  InvTabChip(
                    label: 'Internal Spoilage',
                    active: _typeFilter == 'internal_spoilage',
                    accent: PosTheme.rose,
                    onTap: () {
                      setState(() => _typeFilter = 'internal_spoilage');
                      _load();
                    },
                  ),
                ],
              ),
            ),
            const SizedBox(height: 14),
            if (_loading && _rows.isEmpty)
              const Padding(
                padding: EdgeInsets.all(36),
                child: Center(child: CircularProgressIndicator()),
              )
            else if (_rows.isEmpty)
              const PosEmptyState(
                icon: Icons.assignment_return_outlined,
                title: 'No damage or return records',
                subtitle: 'Log internal spoilage or raise a supplier return/replacement claim above.',
              )
            else
              Column(
                children: _rows.map((r) {
                  final id = invStr(r['id'], fallback: '');
                  final status = invStr(r['status'], fallback: 'requested').toLowerCase();
                  final isTerminal = ['resolved', 'rejected', 'written_off'].contains(status);
                  return Container(
                    margin: const EdgeInsets.only(bottom: 10),
                    padding: const EdgeInsets.all(14),
                    decoration: BoxDecoration(
                      color: PosTheme.surfaceOf(context),
                      borderRadius: BorderRadius.circular(15),
                      border: Border.all(color: PosTheme.borderOf(context)),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Row(
                          children: [
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Row(
                                    children: [
                                      Text(
                                        invStr(r['return_number'], fallback: 'RET'),
                                        style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w900),
                                      ),
                                      const SizedBox(width: 8),
                                      InvStatusPill(label: invStr(r['request_type'])),
                                      const SizedBox(width: 6),
                                      InvStatusPill(label: status),
                                    ],
                                  ),
                                  const SizedBox(height: 4),
                                  Text(
                                    '${invStr(r['item_name'])} (${invStr(r['sku'])}) · Qty ${PosFormat.qty(invDouble(r['qty']))} · ${PosFormat.inr(invInt(r['total_paise']))}',
                                    style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700),
                                  ),
                                  Text(
                                    'Supplier: ${invStr(r['supplier_name'], fallback: 'Internal')} · ${invStr(r['reason'])}',
                                    style: TextStyle(fontSize: 11.5, color: PosTheme.mutedInkOf(context)),
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                        if (_canManage && !isTerminal) ...[
                          const SizedBox(height: 10),
                          Wrap(
                            spacing: 8,
                            runSpacing: 6,
                            children: [
                              if (['requested', 'supplier_acknowledged', 'pickup_scheduled'].contains(status))
                                OutlinedButton(
                                  onPressed: () => _transition(id, 'dispatched_back'),
                                  child: const Text('Mark Dispatched Back', style: TextStyle(fontSize: 11.5)),
                                ),
                              if (status != 'replacement_received' && status != 'debit_note_issued') ...[
                                ElevatedButton(
                                  onPressed: () => _transition(id, 'replacement_received'),
                                  child: const Text('Replacement Received', style: TextStyle(fontSize: 11.5)),
                                ),
                                OutlinedButton(
                                  onPressed: () => _transition(id, 'debit_note_issued'),
                                  child: const Text('Issue Debit Note', style: TextStyle(fontSize: 11.5)),
                                ),
                              ],
                              if (status == 'replacement_received' || status == 'debit_note_issued')
                                ElevatedButton(
                                  onPressed: () => _transition(id, 'resolved'),
                                  child: const Text('Mark Resolved', style: TextStyle(fontSize: 11.5)),
                                ),
                              OutlinedButton(
                                onPressed: () => _transition(id, 'rejected'),
                                child: const Text('Reject', style: TextStyle(fontSize: 11.5, color: PosTheme.rose)),
                              ),
                            ],
                          ),
                        ],
                      ],
                    ),
                  );
                }).toList(),
              ),
          ],
        ),
      ),
    );
  }
}
