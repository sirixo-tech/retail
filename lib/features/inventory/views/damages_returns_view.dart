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

/// Module 11: Damages / Wastage & Supplier Returns — Strict 1:1 Web Console parity.
/// Create `return`, `replacement`, or `internal_spoilage` claims (auto-deriving
/// unit_cost_paise from the selected item, optional note, optional FEFO batch &
/// segregate-from-sellable flag), strictly gate row actions by `request_type`,
/// confirm Reject, and display Date + Debit Note #.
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

  bool get _canManage =>
      widget.user.canAny(const ['purchases.manage', 'warehouse.manage']);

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

  String _normalizeRequestType(Map<String, dynamic> row) {
    final raw = invStr(
      row['request_type'] ?? row['resolution_type'],
      fallback: 'return',
    ).toLowerCase();
    if (raw == 'internal_spoilage') return 'internal_spoilage';
    return raw == 'replacement' ? 'replacement' : 'return';
  }

  String _resolutionLabel(String reqType) {
    switch (reqType) {
      case 'replacement':
        return 'Replacement';
      case 'internal_spoilage':
        return 'Internal Spoilage';
      default:
        return 'Return (Debit Note)';
    }
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final results = await Future.wait<dynamic>([
        widget.api.fetchReturnReplacements(requestType: 'all'),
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
    String itemId =
        _items.isNotEmpty ? invStr(_items.first['id'], fallback: '') : '';
    String supplierId = _suppliers.isNotEmpty
        ? invStr(_suppliers.first['id'], fallback: '')
        : '';
    String batchId = '';
    List<Map<String, dynamic>> batches = const [];
    bool loadedInitialBatches = false;
    bool segregate = true;
    final qtyCtrl = TextEditingController(text: '1');
    final noteCtrl = TextEditingController();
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

    final done = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => InvModalScope(
        disposables: [qtyCtrl, noteCtrl],
        child: StatefulBuilder(
          builder: (ctx, setModal) {
            if (!loadedInitialBatches && itemId.isNotEmpty) {
              loadedInitialBatches = true;
              Future.microtask(() => loadBatches(itemId, setModal));
            }
            final selectedItem = _items
                .where((i) => invStr(i['id'], fallback: '') == itemId)
                .firstOrNull;
            final unitCostPaise = invInt(selectedItem?['cost_paise']);

            return PosGradientModal(
              eyebrow: 'DAMAGES / SUPPLIER RETURN',
              title: 'Create Damage Claim',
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
                      decoration:
                          const InputDecoration(labelText: 'Resolution *'),
                      items: const [
                        DropdownMenuItem(
                          value: 'return',
                          child: Text('Return to Supplier (Debit Note)'),
                        ),
                        DropdownMenuItem(
                          value: 'replacement',
                          child: Text('Request Replacement'),
                        ),
                        DropdownMenuItem(
                          value: 'internal_spoilage',
                          child: Text(
                            'Internal Store Spoilage / Damage (No Supplier)',
                          ),
                        ),
                      ],
                      onChanged: (v) =>
                          setModal(() => requestType = v ?? 'return'),
                    ),
                    const SizedBox(height: 12),
                    DropdownButtonFormField<String>(
                      isExpanded: true,
                      initialValue: itemId.isEmpty ? null : itemId,
                      decoration: const InputDecoration(labelText: 'Product *'),
                      items: _items
                          .map((i) => DropdownMenuItem<String>(
                                value: invStr(i['id'], fallback: ''),
                                child: Text(
                                  '${invStr(i['name'])} (${invStr(i['sku'])}) · Stock ${PosFormat.qty(invDouble(i['on_hand'] ?? i['stock']))}',
                                  overflow: TextOverflow.ellipsis,
                                ),
                              ))
                          .toList(),
                      onChanged: (v) {
                        setModal(() => itemId = v ?? '');
                        loadBatches(itemId, setModal);
                      },
                    ),
                    if (batches.isNotEmpty) ...[
                      const SizedBox(height: 12),
                      DropdownButtonFormField<String>(
                        isExpanded: true,
                        initialValue: batchId,
                        decoration: const InputDecoration(
                          labelText: 'Batch # (Optional)',
                        ),
                        items: [
                          const DropdownMenuItem(
                            value: '',
                            child: Text('Auto / None'),
                          ),
                          ...batches.map((b) => DropdownMenuItem<String>(
                                value: invStr(b['id'], fallback: ''),
                                child: Text(
                                  '${invStr(b['batch_number'])} (Qty ${PosFormat.qty(invDouble(b['qty_remaining']))})',
                                  overflow: TextOverflow.ellipsis,
                                ),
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
                        decoration:
                            const InputDecoration(labelText: 'Supplier *'),
                        items: _suppliers
                            .map((s) => DropdownMenuItem<String>(
                                  value: invStr(s['id'], fallback: ''),
                                  child: Text(
                                    invStr(s['name']),
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                ))
                            .toList(),
                        onChanged: (v) => setModal(() => supplierId = v ?? ''),
                      ),
                    ],
                    const SizedBox(height: 12),
                    TextField(
                      controller: qtyCtrl,
                      keyboardType:
                          const TextInputType.numberWithOptions(decimal: true),
                      decoration: const InputDecoration(labelText: 'Quantity *'),
                    ),
                    if (selectedItem != null) ...[
                      const SizedBox(height: 6),
                      Text(
                        'Uses item cost automatically: ${PosFormat.inr(unitCostPaise)} / unit',
                        style: TextStyle(
                          fontSize: 11.5,
                          color: PosTheme.mutedInkOf(ctx),
                        ),
                      ),
                    ],
                    const SizedBox(height: 10),
                    SwitchListTile.adaptive(
                      contentPadding: EdgeInsets.zero,
                      title: const Text(
                        'Segregate damaged stock now',
                        style: TextStyle(
                          fontSize: 12.5,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      subtitle: const Text(
                        'Move damaged units out of sellable stock into the damaged condition bucket',
                        style: TextStyle(fontSize: 11),
                      ),
                      value: segregate,
                      onChanged: (v) => setModal(() => segregate = v),
                    ),
                    const SizedBox(height: 8),
                    TextField(
                      controller: noteCtrl,
                      maxLines: 2,
                      decoration: const InputDecoration(
                        labelText: 'Note (Optional)',
                        hintText:
                            'A few words describing the damage or transit issue...',
                      ),
                    ),
                    if (err != null) ...[
                      const SizedBox(height: 10),
                      PosErrorBanner(message: err!),
                    ],
                  ],
                ),
              ),
              footer: Wrap(
                spacing: 8,
                runSpacing: 8,
                alignment: WrapAlignment.end,
                children: [
                  TextButton(
                    style: invTextButtonStyle(),
                    onPressed:
                        saving ? null : () => Navigator.of(ctx).pop(false),
                    child: const Text('Cancel'),
                  ),
                  ElevatedButton(
                    style: invPrimaryButtonStyle(),
                    onPressed: saving
                        ? null
                        : () async {
                            final q = double.tryParse(qtyCtrl.text.trim()) ?? 0;
                            if (itemId.isEmpty || q <= 0) {
                              setModal(
                                () => err =
                                    'Select a product and enter a positive quantity.',
                              );
                              return;
                            }
                            if (requestType != 'internal_spoilage' &&
                                supplierId.isEmpty) {
                              setModal(
                                () => err =
                                    'Select a supplier for return/replacement claims.',
                              );
                              return;
                            }
                            final isInternal =
                                requestType == 'internal_spoilage';
                            final reasonText = noteCtrl.text.trim().isNotEmpty
                                ? noteCtrl.text.trim()
                                : '${isInternal ? 'Internal store spoilage' : 'Damaged stock'} reported on ${invIsoToday()}';
                            setModal(() {
                              saving = true;
                              err = null;
                            });
                            try {
                              await widget.api.createReturnReplacement({
                                'store_id': widget.storeId,
                                'store_item_id': itemId,
                                'request_type': requestType,
                                'supplier_id': isInternal ? null : supplierId,
                                if (batchId.isNotEmpty) 'batch_id': batchId,
                                'qty': q,
                                'unit_cost_paise': unitCostPaise,
                                'segregate_from_sellable': segregate,
                                'reason': reasonText,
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
                    child: Text(saving ? 'Submitting...' : 'Submit Claim'),
                  ),
                ],
              ),
            );
          },
        ),
      ),
    );
    if (done == true) {
      PosToast.success('Damage / return record created.');
      _load();
    }
  }

  Future<void> _transition(
    Map<String, dynamic> row,
    String nextStatus,
  ) async {
    final id = invStr(row['id'], fallback: '');
    if (nextStatus == 'rejected') {
      final ref = invStr(
        row['return_number'] ?? row['reference_no'],
        fallback: id.length >= 8 ? id.substring(0, 8).toUpperCase() : 'CLAIM',
      );
      final item = invStr(row['item_name'] ?? row['sku'], fallback: 'this item');
      final confirmed = await PosModal.show<bool>(
        context: context,
        builder: (ctx) => PosGradientModal(
          eyebrow: 'REJECT DAMAGE CLAIM',
          title: 'Reject $ref?',
          subtitle: 'This action cannot be undone.',
          icon: Icons.block_rounded,
          maxWidth: 420,
          maxHeight: 260,
          onClose: () => Navigator.of(ctx).pop(false),
          body: Padding(
            padding: const EdgeInsets.all(18),
            child: Text(
              'Reject claim $ref for $item? This cannot be undone.',
              style: const TextStyle(fontSize: 13),
            ),
          ),
          footer: Wrap(
            spacing: 8,
            runSpacing: 8,
            alignment: WrapAlignment.end,
            children: [
              TextButton(
                style: invTextButtonStyle(),
                onPressed: () => Navigator.of(ctx).pop(false),
                child: const Text('Cancel'),
              ),
              ElevatedButton(
                style: invPrimaryButtonStyle(backgroundColor: PosTheme.rose),
                onPressed: () => Navigator.of(ctx).pop(true),
                child: const Text('Reject Claim'),
              ),
            ],
          ),
        ),
      );
      if (confirmed != true) return;
    }

    try {
      await widget.api.transitionReturnReplacement(id, {'status': nextStatus});
      PosToast.success(
        'Updated status to ${nextStatus.replaceAll('_', ' ')}.',
      );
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

    int returnCount = 0;
    int replacementCount = 0;
    int spoilageCount = 0;
    for (final r in _rows) {
      final kind = _normalizeRequestType(r);
      if (kind == 'replacement') {
        replacementCount++;
      } else if (kind == 'internal_spoilage') {
        spoilageCount++;
      } else {
        returnCount++;
      }
    }

    final visibleRows = _typeFilter == 'all'
        ? _rows
        : _rows.where((r) => _normalizeRequestType(r) == _typeFilter).toList();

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
              title: 'Damages & Returns',
              subtitle:
                  'Manage damaged stock claims, replacements, debit notes & internal spoilage write-offs',
              loading: _loading,
              onRefresh: _load,
              actions: [
                if (_canManage)
                  ElevatedButton.icon(
                    key: const ValueKey('damages-create-btn'),
                    style: invPrimaryButtonStyle(),
                    onPressed: _openCreateModal,
                    icon: const Icon(Icons.add_rounded, size: 16),
                    label: const Text('Create Damage'),
                  ),
              ],
              bottomStrip: Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  InvTabChip(
                    label: 'All Claims',
                    count: _rows.length,
                    active: _typeFilter == 'all',
                    onTap: () => setState(() => _typeFilter = 'all'),
                  ),
                  InvTabChip(
                    label: 'Return (Debit Note)',
                    count: returnCount,
                    active: _typeFilter == 'return',
                    accent: PosTheme.amber,
                    onTap: () => setState(() => _typeFilter = 'return'),
                  ),
                  InvTabChip(
                    label: 'Replacement',
                    count: replacementCount,
                    active: _typeFilter == 'replacement',
                    accent: PosTheme.sky,
                    onTap: () => setState(() => _typeFilter = 'replacement'),
                  ),
                  InvTabChip(
                    label: 'Internal Spoilage',
                    count: spoilageCount,
                    active: _typeFilter == 'internal_spoilage',
                    accent: PosTheme.rose,
                    onTap: () =>
                        setState(() => _typeFilter = 'internal_spoilage'),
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
            else if (visibleRows.isEmpty)
              const PosEmptyState(
                icon: Icons.assignment_return_outlined,
                title: 'No damaged purchase items recorded',
                subtitle:
                    'Log internal spoilage or raise a supplier return/replacement claim above.',
              )
            else
              Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: visibleRows.map((r) {
                  final id = invStr(r['id'], fallback: '');
                  final reqType = _normalizeRequestType(r);
                  final status =
                      invStr(r['status'], fallback: 'requested').toLowerCase();
                  final claimNo = invStr(
                    r['return_number'] ?? r['reference_no'],
                    fallback: id.length >= 8
                        ? id.substring(0, 8).toUpperCase()
                        : 'RET',
                  );
                  final debitNoteNo =
                      invStr(r['debit_note_number'], fallback: '');
                  final isInternal = reqType == 'internal_spoilage';
                  final isTerminal = isInternal ||
                      ['resolved', 'rejected', 'written_off'].contains(status);
                  final canDispatchBack = !isTerminal &&
                      [
                        'requested',
                        'supplier_acknowledged',
                        'pickup_scheduled',
                      ].contains(status);
                  final canSettle = !isTerminal &&
                      (canDispatchBack ||
                          status == 'dispatched_back' ||
                          status == 'replacement_dispatched');
                  final canResolve = !isTerminal &&
                      (status == 'replacement_received' ||
                          status == 'debit_note_issued');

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
                        LayoutBuilder(
                          builder: (ctx, box) {
                            final compact = box.maxWidth < 460;
                            final left = Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Wrap(
                                  spacing: 6,
                                  runSpacing: 4,
                                  crossAxisAlignment: WrapCrossAlignment.center,
                                  children: [
                                    Text(
                                      claimNo,
                                      style: const TextStyle(
                                        fontSize: 14,
                                        fontWeight: FontWeight.w900,
                                      ),
                                    ),
                                    InvStatusPill(
                                      label: _resolutionLabel(reqType),
                                    ),
                                    InvStatusPill(label: status),
                                    if (debitNoteNo.isNotEmpty)
                                      InvStatusPill(
                                        label: 'DN $debitNoteNo',
                                        color: PosTheme.accentViolet,
                                      ),
                                  ],
                                ),
                                const SizedBox(height: 5),
                                Text(
                                  '${invStr(r['item_name'] ?? r['sku'], fallback: 'Item')}${invStr(r['sku'], fallback: '').isNotEmpty ? ' (${invStr(r['sku'])})' : ''} · Qty ${PosFormat.qty(invDouble(r['qty']))}',
                                  style: const TextStyle(
                                    fontSize: 12.5,
                                    fontWeight: FontWeight.w700,
                                  ),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  '${invFormatDate(r['created_at'])} · ${isInternal ? 'Internal Store Write-Off' : 'Supplier: ${invStr(r['supplier_name'])}'}${invStr(r['reason'], fallback: '').isNotEmpty ? ' · ${invStr(r['reason'])}' : ''}',
                                  style: TextStyle(
                                    fontSize: 11.5,
                                    color: PosTheme.mutedInkOf(context),
                                  ),
                                ),
                              ],
                            );
                            final valueText = Text(
                              PosFormat.inr(invInt(r['total_paise'])),
                              style: const TextStyle(
                                fontSize: 14.5,
                                fontWeight: FontWeight.w900,
                              ),
                            );

                            if (compact) {
                              return Column(
                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                children: [
                                  left,
                                  const SizedBox(height: 6),
                                  valueText,
                                ],
                              );
                            }
                            return Row(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Expanded(child: left),
                                const SizedBox(width: 12),
                                valueText,
                              ],
                            );
                          },
                        ),
                        if (_canManage && !isTerminal) ...[
                          const SizedBox(height: 10),
                          Wrap(
                            spacing: 8,
                            runSpacing: 8,
                            children: [
                              if (canDispatchBack)
                                OutlinedButton.icon(
                                  style: invOutlinedButtonStyle(),
                                  onPressed: () =>
                                      _transition(r, 'dispatched_back'),
                                  icon: const Icon(
                                    Icons.local_shipping_outlined,
                                    size: 15,
                                  ),
                                  label: const Text('Dispatch Back'),
                                ),
                              if (canSettle && reqType == 'replacement')
                                ElevatedButton.icon(
                                  key: ValueKey('dmg-repl-$id'),
                                  style: invPrimaryButtonStyle(
                                    backgroundColor: PosTheme.emerald,
                                  ),
                                  onPressed: () =>
                                      _transition(r, 'replacement_received'),
                                  icon: const Icon(
                                    Icons.sync_rounded,
                                    size: 15,
                                  ),
                                  label: const Text('Replacement Received'),
                                ),
                              if (canSettle && reqType == 'return')
                                ElevatedButton.icon(
                                  key: ValueKey('dmg-dn-$id'),
                                  style: invPrimaryButtonStyle(
                                    backgroundColor: PosTheme.emerald,
                                  ),
                                  onPressed: () =>
                                      _transition(r, 'debit_note_issued'),
                                  icon: const Icon(
                                    Icons.receipt_long_outlined,
                                    size: 15,
                                  ),
                                  label: const Text('Issue Debit Note'),
                                ),
                              if (canResolve)
                                ElevatedButton.icon(
                                  style: invPrimaryButtonStyle(),
                                  onPressed: () => _transition(r, 'resolved'),
                                  icon: const Icon(
                                    Icons.check_rounded,
                                    size: 15,
                                  ),
                                  label: const Text('Resolve Claim'),
                                ),
                              if (canSettle)
                                OutlinedButton.icon(
                                  key: ValueKey('dmg-reject-$id'),
                                  style: invOutlinedButtonStyle(
                                    foregroundColor: PosTheme.rose,
                                    borderColor: PosTheme.rose
                                        .withValues(alpha: 0.4),
                                  ),
                                  onPressed: () => _transition(r, 'rejected'),
                                  icon:
                                      const Icon(Icons.block_rounded, size: 15),
                                  label: const Text('Reject'),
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
