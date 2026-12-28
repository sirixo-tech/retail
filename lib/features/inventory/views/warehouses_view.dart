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

/// Module 9: Warehouses & Hubs — Strict Web Console parity:
/// - Type filter tabs (`All`, `In-Store Backroom (Hub)`, `Standalone / Central`)
/// - Responsive 1/2/3-col grid cards with exact Web stats (`Departments | Routed | Orders`, NO `Bins`)
/// - Create/Edit Warehouse: NO invented GSTIN input (derived from Legal Entity), optional Location Code
/// - Quick Restock strictly restricted to `in_store_hub` with a linked store (NO Target Retail Store dropdown!)
/// - Delete confirmation modal, Edit Department support
/// - Checklists: NO `Cycle Count Check`, payload key strictly `'checked'` (NOT `'done'`)!
class WarehousesView extends StatefulWidget {
  final PosApiClient api;
  final PosUser user;
  final VoidCallback? onLocationsChanged;

  const WarehousesView({
    super.key,
    required this.api,
    required this.user,
    this.onLocationsChanged,
  });

  @override
  State<WarehousesView> createState() => _WarehousesViewState();
}

class _WarehousesViewState extends State<WarehousesView> {
  bool _loading = true;
  Object? _error;
  String _typeFilter = 'all'; // all | in_store_hub | warehouse
  List<Map<String, dynamic>> _warehouses = const [];
  List<Map<String, dynamic>> _retailStores = const [];
  List<Map<String, dynamic>> _legalEntities = const [];

  String? _selectedWhId;
  String _opsTab = 'departments'; // departments | routing | buckets | checklists
  bool _opsLoading = false;
  List<WarehouseDepartmentDto> _departments = const [];
  Map<String, dynamic> _routing = const {};
  List<Map<String, dynamic>> _buckets = const [];
  List<Map<String, dynamic>> _checklists = const [];
  List<Map<String, dynamic>> _whItems = const [];

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant WarehousesView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.api != widget.api) _load();
  }

  List<Map<String, dynamic>> _linkedStoresFor(Map<String, dynamic> w) {
    final raw = w['linked_stores'];
    if (raw is List && raw.isNotEmpty) {
      return raw.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
    }
    final ids = <String>[];
    if (w['linked_store_ids'] is List) {
      for (final x in w['linked_store_ids'] as List) {
        final s = x?.toString().trim() ?? '';
        if (s.isNotEmpty) ids.add(s);
      }
    } else if (w['linked_store_id'] != null && w['linked_store_id'].toString().trim().isNotEmpty) {
      ids.add(w['linked_store_id'].toString().trim());
    }
    final out = <Map<String, dynamic>>[];
    for (final id in ids) {
      final found = _retailStores.where((s) => invStr(s['id'], fallback: '') == id).firstOrNull;
      if (found != null) {
        out.add({'id': id, 'name': invStr(found['name'])});
      } else if (invStr(w['linked_store_name'], fallback: '').isNotEmpty) {
        out.add({'id': id, 'name': invStr(w['linked_store_name'])});
      } else {
        out.add({'id': id, 'name': 'Linked Store'});
      }
    }
    return out;
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      // Strictly checks warehouse entitlement first so 403 entitlement.required surfaces cleanly!
      await widget.api.fetchWarehousesStrict();
      final results = await Future.wait<dynamic>([
        widget.api.fetchStoresRaw(),
        widget.api.fetchLegalEntities(),
      ]);
      if (!mounted) return;
      final allStores = results[0] as List<Map<String, dynamic>>;
      final whs = allStores.where((s) {
        final r = invStr(s['location_role'], fallback: 'store').toLowerCase();
        return r == 'warehouse' || r == 'dark_store';
      }).toList();
      final retail = allStores.where((s) {
        final r = invStr(s['location_role'], fallback: 'store').toLowerCase();
        return r != 'warehouse' && r != 'dark_store';
      }).toList();

      final nextSelected = (_selectedWhId != null &&
              whs.any((w) => invStr(w['id'], fallback: '') == _selectedWhId))
          ? _selectedWhId
          : (whs.isNotEmpty ? invStr(whs.first['id'], fallback: '') : null);

      setState(() {
        _warehouses = whs;
        _retailStores = retail;
        _legalEntities = results[1] as List<Map<String, dynamic>>;
        _selectedWhId = nextSelected;
        _loading = false;
      });
      if (nextSelected != null && nextSelected.isNotEmpty) {
        await _loadWarehouseOps(nextSelected);
      }
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e;
        _loading = false;
      });
    }
  }

  Future<void> _loadWarehouseOps(String whId) async {
    setState(() => _opsLoading = true);
    try {
      final results = await Future.wait<dynamic>([
        widget.api
            .fetchWarehouseDepartments(whId)
            .catchError((_) => <WarehouseDepartmentDto>[]),
        widget.api
            .fetchWarehouseRouting(whId)
            .catchError((_) => <String, dynamic>{}),
        widget.api
            .fetchConditionBuckets(whId)
            .catchError((_) => <Map<String, dynamic>>[]),
        widget.api
            .fetchWarehouseChecklists(whId)
            .catchError((_) => <Map<String, dynamic>>[]),
        widget.api
            .fetchStoreItemsPaginated(whId, page: 1, perPage: 100)
            .catchError((_) => (
                  items: <Map<String, dynamic>>[],
                  total: 0,
                  page: 1,
                  lastPage: 1,
                  hasMore: false,
                  meta: <String, dynamic>{},
                )),
      ]);
      if (!mounted) return;
      final itemPage = results[4] as ({
        List<Map<String, dynamic>> items,
        int total,
        int page,
        int lastPage,
        bool hasMore,
        Map<String, dynamic> meta,
      });
      setState(() {
        _departments = results[0] as List<WarehouseDepartmentDto>;
        _routing = results[1] as Map<String, dynamic>;
        _buckets = results[2] as List<Map<String, dynamic>>;
        _checklists = results[3] as List<Map<String, dynamic>>;
        _whItems = itemPage.items;
        _opsLoading = false;
      });
    } catch (_) {
      if (mounted) setState(() => _opsLoading = false);
    }
  }

  Future<void> _openCreateOrEditWarehouseModal({Map<String, dynamic>? existing}) async {
    final isEdit = existing != null;
    final nameCtrl = TextEditingController(text: invStr(existing?['name'], fallback: ''));
    final codeCtrl = TextEditingController(text: invStr(existing?['code'], fallback: ''));
    final cityCtrl = TextEditingController(text: invStr(existing?['city'], fallback: ''));
    String whType = invStr(existing?['warehouse_type'], fallback: 'warehouse');
    String legalEntityId = invStr(existing?['legal_entity_id'], fallback: '');
    bool autoApprove = existing?['auto_approve_transfers'] == true;
    bool acceptsOnline = existing?['accepts_online_orders'] == true;
    bool saving = false;
    String? err;

    final done = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => InvModalScope(
        disposables: [nameCtrl, codeCtrl, cityCtrl],
        child: StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: isEdit ? 'EDIT WAREHOUSE / HUB' : 'NEW WAREHOUSE / HUB',
            title: isEdit ? invStr(existing['name']) : 'Create Warehouse or In-Store Hub',
            icon: Icons.warehouse_rounded,
            maxWidth: 500,
            maxHeight: 580,
            onClose: saving ? null : () => Navigator.of(ctx).pop(false),
            body: SingleChildScrollView(
              padding: const EdgeInsets.all(18),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  TextField(
                    controller: nameCtrl,
                    decoration: const InputDecoration(labelText: 'Warehouse / Hub Name *'),
                  ),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: codeCtrl,
                          decoration: const InputDecoration(
                            labelText: 'Location Code (Auto if blank)',
                          ),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: cityCtrl,
                          decoration: const InputDecoration(labelText: 'City'),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  DropdownButtonFormField<String>(
                    isExpanded: true,
                    initialValue: whType == 'in_store_hub' ? 'in_store_hub' : 'warehouse',
                    decoration: const InputDecoration(labelText: 'Facility Type'),
                    items: const [
                      DropdownMenuItem(value: 'warehouse', child: Text('Standalone / Central Warehouse')),
                      DropdownMenuItem(value: 'in_store_hub', child: Text('In-Store Backroom (Hub)')),
                    ],
                    onChanged: (v) => setModal(() => whType = v ?? 'warehouse'),
                  ),
                  if (_legalEntities.isNotEmpty) ...[
                    const SizedBox(height: 12),
                    DropdownButtonFormField<String>(
                      isExpanded: true,
                      initialValue: _legalEntities.any((e) => invStr(e['id'], fallback: '') == legalEntityId)
                          ? legalEntityId
                          : '',
                      decoration: const InputDecoration(
                        labelText: 'Legal Entity',
                        helperText: 'GSTIN is derived automatically from the selected Legal Entity.',
                      ),
                      items: [
                        const DropdownMenuItem(value: '', child: Text('Default Business Entity')),
                        ..._legalEntities.map((e) => DropdownMenuItem<String>(
                              value: invStr(e['id'], fallback: ''),
                              child: Text(invStr(e['name'])),
                            )),
                      ],
                      onChanged: (v) => setModal(() => legalEntityId = v ?? ''),
                    ),
                  ],
                  const SizedBox(height: 10),
                  SwitchListTile.adaptive(
                    contentPadding: EdgeInsets.zero,
                    title: const Text('Auto-Approve Transfers', style: TextStyle(fontSize: 13, fontWeight: FontWeight.w700)),
                    subtitle: const Text('Skip approval wait when dispatching to retail branches', style: TextStyle(fontSize: 11.5)),
                    value: autoApprove,
                    onChanged: (v) => setModal(() => autoApprove = v),
                  ),
                  SwitchListTile.adaptive(
                    contentPadding: EdgeInsets.zero,
                    title: const Text('Accepts Online Fulfillment Orders', style: TextStyle(fontSize: 13, fontWeight: FontWeight.w700)),
                    value: acceptsOnline,
                    onChanged: (v) => setModal(() => acceptsOnline = v),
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
                  style: invTextButtonStyle(),
                  child: const Text('Cancel'),
                ),
                const SizedBox(width: 8),
                ElevatedButton(
                  style: invPrimaryButtonStyle(),
                  onPressed: saving
                      ? null
                      : () async {
                          if (nameCtrl.text.trim().isEmpty) {
                            setModal(() => err = 'Enter a warehouse or hub name.');
                            return;
                          }
                          setModal(() {
                            saving = true;
                            err = null;
                          });
                          try {
                            final payload = <String, dynamic>{
                              'name': nameCtrl.text.trim(),
                              if (codeCtrl.text.trim().isNotEmpty)
                                'code': codeCtrl.text.trim().toUpperCase(),
                              'city': cityCtrl.text.trim(),
                              'location_role': 'warehouse',
                              'warehouse_type': whType,
                              'auto_approve_transfers': autoApprove,
                              'accepts_online_orders': acceptsOnline,
                              if (legalEntityId.isNotEmpty) 'legal_entity_id': legalEntityId,
                            };
                            if (isEdit) {
                              await widget.api.updateStoreOrWarehouse(
                                invStr(existing['id'], fallback: ''),
                                payload,
                              );
                            } else {
                              await widget.api.createStoreOrWarehouse(payload);
                            }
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
                  child: Text(saving ? 'Saving...' : (isEdit ? 'Save Changes' : 'Create Warehouse')),
                ),
              ],
            ),
          ),
        ),
      ),
    );
    if (done == true) {
      PosToast.success(isEdit ? 'Warehouse updated.' : 'Warehouse created.');
      widget.onLocationsChanged?.call();
      _load();
    }
  }

  Future<void> _confirmDeleteWarehouse(Map<String, dynamic> w) async {
    final wid = invStr(w['id'], fallback: '');
    final name = invStr(w['name'], fallback: 'this warehouse');
    final confirmed = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => PosGradientModal(
        eyebrow: 'DELETE WAREHOUSE',
        title: 'Delete $name?',
        subtitle: 'This removes the warehouse location if it has no active stock or open orders',
        icon: Icons.delete_forever_outlined,
        maxWidth: 420,
        maxHeight: 280,
        onClose: () => Navigator.of(ctx).pop(false),
        body: Padding(
          padding: const EdgeInsets.all(18),
          child: Text(
            'Are you sure you want to delete "$name"? This action cannot be undone.',
            style: TextStyle(fontSize: 13, height: 1.45, color: PosTheme.inkOf(ctx)),
          ),
        ),
        footer: Row(
          mainAxisAlignment: MainAxisAlignment.end,
          children: [
            TextButton(
              onPressed: () => Navigator.of(ctx).pop(false),
              style: invTextButtonStyle(),
              child: const Text('Cancel'),
            ),
            const SizedBox(width: 8),
            ElevatedButton(
              style: invPrimaryButtonStyle(backgroundColor: PosTheme.rose),
              onPressed: () => Navigator.of(ctx).pop(true),
              child: const Text('Delete Warehouse'),
            ),
          ],
        ),
      ),
    );
    if (confirmed != true) return;
    try {
      await widget.api.deleteStoreOrWarehouse(wid);
      PosToast.warning('Warehouse deleted.');
      widget.onLocationsChanged?.call();
      _load();
    } catch (e) {
      PosToast.error(humanizePosError(e));
    }
  }

  Future<void> _openCreateOrEditDepartmentModal(
    String whId, {
    WarehouseDepartmentDto? existing,
  }) async {
    final isEdit = existing != null;
    final nameCtrl = TextEditingController(text: existing?.name ?? '');
    final counterCtrl = TextEditingController(text: existing?.counterName ?? '');
    final codeCtrl = TextEditingController(text: existing?.code ?? '');
    bool saving = false;
    String? err;
    final done = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => InvModalScope(
        disposables: [nameCtrl, counterCtrl, codeCtrl],
        child: StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'WAREHOUSE DEPARTMENT',
            title: isEdit ? 'Edit Department' : 'Add Packing / Dispatch Department',
            icon: Icons.workspaces_outlined,
            maxWidth: 440,
            maxHeight: 410,
            onClose: saving ? null : () => Navigator.of(ctx).pop(false),
            body: Padding(
              padding: const EdgeInsets.all(18),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  TextField(
                    controller: nameCtrl,
                    decoration: const InputDecoration(labelText: 'Department Name * (e.g. Cold Storage)'),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: counterCtrl,
                    decoration: const InputDecoration(labelText: 'Counter / Bay Name * (e.g. Bay A)'),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: codeCtrl,
                    decoration: const InputDecoration(labelText: 'Code (Optional)'),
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
                  style: invTextButtonStyle(),
                  child: const Text('Cancel'),
                ),
                const SizedBox(width: 8),
                ElevatedButton(
                  style: invPrimaryButtonStyle(),
                  onPressed: saving
                      ? null
                      : () async {
                          if (nameCtrl.text.trim().isEmpty || counterCtrl.text.trim().isEmpty) {
                            setModal(() => err = 'Department name and counter name are required.');
                            return;
                          }
                          setModal(() => saving = true);
                          try {
                            final payload = <String, dynamic>{
                              'name': nameCtrl.text.trim(),
                              'counter_name': counterCtrl.text.trim(),
                              if (codeCtrl.text.trim().isNotEmpty) 'code': codeCtrl.text.trim(),
                            };
                            if (isEdit) {
                              await widget.api.updateWarehouseDepartment(whId, existing.id, payload);
                            } else {
                              await widget.api.createWarehouseDepartment(whId, payload);
                            }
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
                  child: Text(saving ? 'Saving...' : (isEdit ? 'Save Department' : 'Create Department')),
                ),
              ],
            ),
          ),
        ),
      ),
    );
    if (done == true) {
      PosToast.success(isEdit ? 'Department updated.' : 'Department added.');
      _loadWarehouseOps(whId);
    }
  }

  Future<void> _openQuickRestockModal(
    Map<String, dynamic> hub,
    Map<String, dynamic> linkedStore,
  ) async {
    final whId = invStr(hub['id'], fallback: '');
    final targetStoreId = invStr(linkedStore['id'], fallback: '');
    final targetStoreName = invStr(linkedStore['name'], fallback: 'Linked Store');
    if (whId != _selectedWhId) {
      await _loadWarehouseOps(whId);
    }
    if (!mounted) return;
    String itemId = _whItems.isNotEmpty ? invStr(_whItems.first['id'], fallback: '') : '';
    final qtyCtrl = TextEditingController(text: '10');
    final notesCtrl = TextEditingController();
    bool saving = false;
    String? err;

    final done = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => InvModalScope(
        disposables: [qtyCtrl, notesCtrl],
        child: StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'QUICK RESTOCK · IN-STORE HUB',
            title: 'Restock $targetStoreName',
            subtitle: 'Move backroom stock from ${invStr(hub['name'])} directly to $targetStoreName',
            icon: Icons.bolt_rounded,
            maxWidth: 460,
            maxHeight: 440,
            onClose: saving ? null : () => Navigator.of(ctx).pop(false),
            body: SingleChildScrollView(
              padding: const EdgeInsets.all(18),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  DropdownButtonFormField<String>(
                    isExpanded: true,
                    initialValue: itemId.isEmpty ? null : itemId,
                    decoration: const InputDecoration(labelText: 'Hub Item *'),
                    items: _whItems
                        .map((i) => DropdownMenuItem<String>(
                              value: invStr(i['id'], fallback: ''),
                              child: Text(
                                '${invStr(i['name'])} (${PosFormat.qty(invDouble(i['on_hand']))} avail)',
                                overflow: TextOverflow.ellipsis,
                              ),
                            ))
                        .toList(),
                    onChanged: (v) => setModal(() => itemId = v ?? ''),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: qtyCtrl,
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                    decoration: const InputDecoration(labelText: 'Quantity to Move *'),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: notesCtrl,
                    decoration: const InputDecoration(labelText: 'Notes (Optional)'),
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
                  style: invTextButtonStyle(),
                  child: const Text('Cancel'),
                ),
                const SizedBox(width: 8),
                ElevatedButton(
                  style: invPrimaryButtonStyle(),
                  onPressed: saving
                      ? null
                      : () async {
                          final q = double.tryParse(qtyCtrl.text.trim()) ?? 0;
                          if (itemId.isEmpty || q <= 0) {
                            setModal(() => err = 'Select an item and enter positive quantity.');
                            return;
                          }
                          setModal(() => saving = true);
                          try {
                            await widget.api.warehouseQuickRestock(whId, {
                              'target_store_id': targetStoreId,
                              if (notesCtrl.text.trim().isNotEmpty) 'notes': notesCtrl.text.trim(),
                              'lines': [
                                {'store_item_id': itemId, 'qty': q},
                              ],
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
                  child: Text(saving ? 'Moving...' : 'Restock Now'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
    if (done == true) {
      PosToast.success('Quick restock completed for $targetStoreName.');
      _loadWarehouseOps(whId);
    }
  }

  Future<void> _openConditionBucketModal(String whId) async {
    String itemId = _whItems.isNotEmpty ? invStr(_whItems.first['id'], fallback: '') : '';
    String condition = 'damaged';
    final qtyCtrl = TextEditingController(text: '1');
    final reasonCtrl = TextEditingController();
    bool saving = false;
    String? err;
    final done = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => InvModalScope(
        disposables: [qtyCtrl, reasonCtrl],
        child: StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'SEGREGATE CONDITION BUCKET',
            title: 'Record Stock Condition',
            icon: Icons.warning_amber_rounded,
            maxWidth: 450,
            maxHeight: 460,
            onClose: saving ? null : () => Navigator.of(ctx).pop(false),
            body: SingleChildScrollView(
              padding: const EdgeInsets.all(18),
              child: Column(
                children: [
                  DropdownButtonFormField<String>(
                    isExpanded: true,
                    initialValue: itemId.isEmpty ? null : itemId,
                    decoration: const InputDecoration(labelText: 'Item *'),
                    items: _whItems
                        .map((i) => DropdownMenuItem<String>(
                              value: invStr(i['id'], fallback: ''),
                              child: Text(invStr(i['name']), overflow: TextOverflow.ellipsis),
                            ))
                        .toList(),
                    onChanged: (v) => setModal(() => itemId = v ?? ''),
                  ),
                  const SizedBox(height: 10),
                  DropdownButtonFormField<String>(
                    isExpanded: true,
                    initialValue: condition,
                    decoration: const InputDecoration(labelText: 'Condition *'),
                    items: const [
                      DropdownMenuItem(value: 'damaged', child: Text('Damaged')),
                      DropdownMenuItem(value: 'expired', child: Text('Expired')),
                      DropdownMenuItem(value: 'near_expiry', child: Text('Near Expiry (Sellable)')),
                      DropdownMenuItem(value: 'quarantined', child: Text('Quarantined')),
                      DropdownMenuItem(value: 'write_off', child: Text('Write-Off')),
                    ],
                    onChanged: (v) => setModal(() => condition = v ?? 'damaged'),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: qtyCtrl,
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                    decoration: const InputDecoration(labelText: 'Quantity *'),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: reasonCtrl,
                    decoration: const InputDecoration(labelText: 'Reason *'),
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
                  style: invTextButtonStyle(),
                  child: const Text('Cancel'),
                ),
                const SizedBox(width: 8),
                ElevatedButton(
                  style: invPrimaryButtonStyle(),
                  onPressed: saving
                      ? null
                      : () async {
                          final q = double.tryParse(qtyCtrl.text.trim()) ?? 0;
                          if (itemId.isEmpty || q <= 0 || reasonCtrl.text.trim().isEmpty) {
                            setModal(() => err = 'Fill item, positive quantity, and reason.');
                            return;
                          }
                          setModal(() => saving = true);
                          try {
                            await widget.api.createConditionBucket(whId, {
                              'store_item_id': itemId,
                              'condition': condition,
                              'qty': q,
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
                  child: Text(saving ? 'Saving...' : 'Log Condition'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
    if (done == true) {
      PosToast.success('Condition bucket logged.');
      _loadWarehouseOps(whId);
    }
  }

  Future<void> _openChecklistModal(String whId) async {
    String type = 'opening';
    final shiftCtrl = TextEditingController(text: 'Morning Shift');
    final notesCtrl = TextEditingController();
    final checks = <String, bool>{
      'Cold storage temperature verified': true,
      'Receiving dock cleared & sanitized': true,
      'Scanner & thermal printers online': true,
      'Near-expiry items checked': false,
    };
    bool saving = false;
    String? err;
    final done = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => InvModalScope(
        disposables: [shiftCtrl, notesCtrl],
        child: StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'WAREHOUSE OPS CHECKLIST',
            title: 'Log Warehouse Checklist',
            icon: Icons.checklist_rounded,
            maxWidth: 460,
            maxHeight: 540,
            onClose: saving ? null : () => Navigator.of(ctx).pop(false),
            body: SingleChildScrollView(
              padding: const EdgeInsets.all(18),
              child: Column(
                children: [
                  DropdownButtonFormField<String>(
                    isExpanded: true,
                    initialValue: type,
                    decoration: const InputDecoration(labelText: 'Checklist Type'),
                    items: const [
                      DropdownMenuItem(value: 'opening', child: Text('Opening Checklist')),
                      DropdownMenuItem(value: 'closing', child: Text('Closing Checklist')),
                      DropdownMenuItem(value: 'shift_handover', child: Text('Shift Handover')),
                    ],
                    onChanged: (v) => setModal(() => type = v ?? 'opening'),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: shiftCtrl,
                    decoration: const InputDecoration(labelText: 'Shift Label'),
                  ),
                  const SizedBox(height: 8),
                  ...checks.entries.map((e) => CheckboxListTile(
                        dense: true,
                        contentPadding: EdgeInsets.zero,
                        title: Text(e.key, style: const TextStyle(fontSize: 12.5)),
                        value: e.value,
                        onChanged: (v) => setModal(() => checks[e.key] = v ?? false),
                      )),
                  TextField(
                    controller: notesCtrl,
                    decoration: const InputDecoration(labelText: 'Supervisor Notes'),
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
                  style: invTextButtonStyle(),
                  child: const Text('Cancel'),
                ),
                const SizedBox(width: 8),
                ElevatedButton(
                  key: const ValueKey('wh-checklist-submit-btn'),
                  style: invPrimaryButtonStyle(),
                  onPressed: saving
                      ? null
                      : () async {
                          setModal(() => saving = true);
                          try {
                            await widget.api.createWarehouseChecklist(whId, {
                              'checklist_type': type,
                              'shift_label': shiftCtrl.text.trim(),
                              'status': 'completed',
                              'notes': notesCtrl.text.trim(),
                              // Backend strictly expects 'checked' (NOT 'done')!
                              'items': checks.entries
                                  .map((e) => {'label': e.key, 'checked': e.value})
                                  .toList(),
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
                  child: Text(saving ? 'Saving...' : 'Submit Checklist'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
    if (done == true) {
      PosToast.success('Warehouse checklist submitted.');
      _loadWarehouseOps(whId);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_error != null) {
      final isEnt = _error is PosApiException &&
          ((_error as PosApiException).isEntitlementRequired ||
              (_error as PosApiException).isModuleDisabled);
      return PosErrorState(
        error: _error,
        tone: isEnt ? PosErrorTone.entitlement : null,
        title: isEnt ? 'Warehouse Module Upgrade Required' : null,
        message: isEnt
            ? 'Multi-warehouse management, departments, routing, bins, and hub operations require the Warehouse module on your plan.'
            : null,
        onRetry: _load,
      );
    }

    final hubCount = _warehouses.where((w) => invStr(w['warehouse_type']) == 'in_store_hub').length;
    final standaloneCount = _warehouses.length - hubCount;
    final filteredWhs = _warehouses.where((w) {
      final isHub = invStr(w['warehouse_type']) == 'in_store_hub';
      if (_typeFilter == 'in_store_hub') return isHub;
      if (_typeFilter == 'warehouse') return !isHub;
      return true;
    }).toList();

    final selectedWh = filteredWhs
            .where((w) => invStr(w['id'], fallback: '') == _selectedWhId)
            .firstOrNull ??
        _warehouses.where((w) => invStr(w['id'], fallback: '') == _selectedWhId).firstOrNull;

    return RefreshIndicator(
      onRefresh: _load,
      child: SingleChildScrollView(
        key: const ValueKey('inv-warehouses-view'),
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            InvModuleHeader(
              eyebrow: 'TRANSFERS & FULFILLMENT / WAREHOUSE NETWORK',
              title: 'Warehouses & Hubs',
              subtitle:
                  'Manage central warehouses, in-store backroom hubs, packing departments, category routing & checklists.',
              loading: _loading,
              onRefresh: _load,
              actions: [
                ElevatedButton.icon(
                  key: const ValueKey('warehouse-create-btn'),
                  onPressed: () => _openCreateOrEditWarehouseModal(),
                  style: invPrimaryButtonStyle(),
                  icon: const Icon(Icons.add_business_outlined, size: 16),
                  label: const Text('New Warehouse'),
                ),
              ],
              bottomStrip: Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  InvTabChip(
                    label: 'All',
                    count: _warehouses.length,
                    active: _typeFilter == 'all',
                    onTap: () => setState(() => _typeFilter = 'all'),
                  ),
                  InvTabChip(
                    label: 'In-Store Backroom (Hub)',
                    count: hubCount,
                    active: _typeFilter == 'in_store_hub',
                    accent: PosTheme.sky,
                    onTap: () => setState(() => _typeFilter = 'in_store_hub'),
                  ),
                  InvTabChip(
                    label: 'Standalone / Central',
                    count: standaloneCount,
                    active: _typeFilter == 'warehouse',
                    accent: PosTheme.accentPurple,
                    onTap: () => setState(() => _typeFilter = 'warehouse'),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 14),
            if (_loading && _warehouses.isEmpty)
              const Padding(
                padding: EdgeInsets.all(36),
                child: Center(child: CircularProgressIndicator()),
              )
            else if (filteredWhs.isEmpty)
              PosEmptyState(
                icon: Icons.warehouse_outlined,
                title: _warehouses.isEmpty
                    ? 'No warehouses configured yet'
                    : 'No warehouses in this filter',
                subtitle:
                    'Create a central warehouse or in-store hub to enable replenishment & bin ops.',
                action: _warehouses.isEmpty
                    ? ElevatedButton.icon(
                        onPressed: () => _openCreateOrEditWarehouseModal(),
                        style: invPrimaryButtonStyle(),
                        icon: const Icon(Icons.add_rounded, size: 16),
                        label: const Text('Create Warehouse'),
                      )
                    : null,
              )
            else ...[
              LayoutBuilder(
                builder: (ctx, box) {
                  final cardW = invResponsiveCardWidth(box.maxWidth);
                  return Wrap(
                    spacing: 12,
                    runSpacing: 12,
                    children: filteredWhs.map((w) {
                      final wid = invStr(w['id'], fallback: '');
                      final isSel = wid == _selectedWhId;
                      final isHub = invStr(w['warehouse_type']) == 'in_store_hub';
                      final linkedStores = _linkedStoresFor(w);
                      final canQuickRestock = isHub && linkedStores.isNotEmpty;
                      final routedCount = invInt(
                        w['routed_count'] ??
                            w['routed_categories_count'] ??
                            w['routes_count'],
                      );

                      return InkWell(
                        onTap: () {
                          setState(() => _selectedWhId = wid);
                          _loadWarehouseOps(wid);
                        },
                        borderRadius: BorderRadius.circular(16),
                        child: Container(
                          width: cardW,
                          padding: const EdgeInsets.all(14),
                          decoration: BoxDecoration(
                            color: PosTheme.surfaceOf(ctx),
                            borderRadius: BorderRadius.circular(16),
                            border: Border.all(
                              color: isSel ? PosTheme.accentViolet : PosTheme.borderOf(ctx),
                              width: isSel ? 1.8 : 1,
                            ),
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              Row(
                                children: [
                                  Expanded(
                                    child: Text(
                                      invStr(w['name']),
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: const TextStyle(
                                        fontSize: 14,
                                        fontWeight: FontWeight.w800,
                                      ),
                                    ),
                                  ),
                                  const SizedBox(width: 6),
                                  InvStatusPill(
                                    label: isHub ? 'In-Store Hub' : 'Warehouse',
                                    color: isHub ? PosTheme.sky : PosTheme.accentPurple,
                                  ),
                                ],
                              ),
                              const SizedBox(height: 4),
                              Text(
                                'Code ${invStr(w['code'])} · ${invStr(w['city'], fallback: 'Main Hub')}',
                                style: TextStyle(fontSize: 12, color: PosTheme.mutedInkOf(ctx)),
                              ),
                              const SizedBox(height: 8),
                              Text(
                                '${invInt(w['departments_count'])} Departments · $routedCount Routed · ${invInt(w['open_orders_count'])} Orders',
                                style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700),
                              ),
                              const SizedBox(height: 10),
                              Wrap(
                                spacing: 8,
                                runSpacing: 8,
                                crossAxisAlignment: WrapCrossAlignment.center,
                                children: [
                                  if (canQuickRestock)
                                    OutlinedButton(
                                      key: ValueKey('wh-quick-restock-$wid'),
                                      onPressed: () =>
                                          _openQuickRestockModal(w, linkedStores.first),
                                      style: invOutlinedButtonStyle(),
                                      child: const Text('Quick Restock'),
                                    ),
                                  OutlinedButton(
                                    onPressed: () => _openCreateOrEditWarehouseModal(existing: w),
                                    style: invOutlinedButtonStyle(),
                                    child: const Text('Edit'),
                                  ),
                                  IconButton(
                                    tooltip: 'Delete warehouse',
                                    onPressed: () => _confirmDeleteWarehouse(w),
                                    icon: const Icon(
                                      Icons.delete_outline_rounded,
                                      size: 18,
                                      color: PosTheme.rose,
                                    ),
                                  ),
                                ],
                              ),
                            ],
                          ),
                        ),
                      );
                    }).toList(),
                  );
                },
              ),
              if (selectedWh != null) ...[
                const SizedBox(height: 16),
                InvSectionCard(
                  title: '${invStr(selectedWh['name'])} Operations',
                  trailing: _opsLoading
                      ? const SizedBox(
                          width: 18,
                          height: 18,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : null,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Wrap(
                        spacing: 8,
                        runSpacing: 8,
                        children: [
                          InvTabChip(
                            label: 'Departments',
                            count: _departments.length,
                            active: _opsTab == 'departments',
                            onTap: () => setState(() => _opsTab = 'departments'),
                          ),
                          InvTabChip(
                            label: 'Category Routing',
                            active: _opsTab == 'routing',
                            accent: PosTheme.sky,
                            onTap: () => setState(() => _opsTab = 'routing'),
                          ),
                          InvTabChip(
                            label: 'Condition Buckets',
                            count: _buckets.length,
                            active: _opsTab == 'buckets',
                            accent: PosTheme.amber,
                            onTap: () => setState(() => _opsTab = 'buckets'),
                          ),
                          InvTabChip(
                            key: const ValueKey('wh-ops-tab-checklists'),
                            label: 'Checklists',
                            count: _checklists.length,
                            active: _opsTab == 'checklists',
                            accent: PosTheme.emerald,
                            onTap: () => setState(() => _opsTab = 'checklists'),
                          ),
                        ],
                      ),
                      const SizedBox(height: 14),
                      if (_opsTab == 'departments')
                        _buildDepartmentsTab(invStr(selectedWh['id'], fallback: ''))
                      else if (_opsTab == 'routing')
                        _buildRoutingTab(invStr(selectedWh['id'], fallback: ''))
                      else if (_opsTab == 'buckets')
                        _buildBucketsTab(invStr(selectedWh['id'], fallback: ''))
                      else
                        _buildChecklistsTab(invStr(selectedWh['id'], fallback: '')),
                    ],
                  ),
                ),
              ],
            ],
          ],
        ),
      ),
    );
  }

  Widget _buildDepartmentsTab(String whId) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Align(
          alignment: Alignment.centerRight,
          child: ElevatedButton.icon(
            onPressed: () => _openCreateOrEditDepartmentModal(whId),
            style: invPrimaryButtonStyle(),
            icon: const Icon(Icons.add_rounded, size: 15),
            label: const Text('Add Department'),
          ),
        ),
        const SizedBox(height: 10),
        if (_departments.isEmpty)
          const PosEmptyState(
            compact: true,
            icon: Icons.workspaces_outlined,
            title: 'No packing departments',
            subtitle: 'Add departments like Dry Grocery, Chilled, or Pharmacy to route pick tickets.',
          )
        else
          ..._departments.map((d) => ListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                title: Text(
                  '${d.name}${d.code != null && d.code!.isNotEmpty ? ' (${d.code})' : ''}',
                  style: const TextStyle(fontWeight: FontWeight.w700),
                ),
                subtitle: Text(
                  'Counter: ${d.counterName}${d.isDefault ? ' · Default' : ''}',
                ),
                trailing: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    IconButton(
                      tooltip: 'Edit department',
                      onPressed: () => _openCreateOrEditDepartmentModal(whId, existing: d),
                      icon: const Icon(Icons.edit_outlined, size: 18),
                    ),
                    IconButton(
                      tooltip: 'Delete department',
                      onPressed: () async {
                        try {
                          await widget.api.deleteWarehouseDepartment(whId, d.id);
                          PosToast.info('Department removed.');
                          _loadWarehouseOps(whId);
                        } catch (e) {
                          PosToast.error(humanizePosError(e));
                        }
                      },
                      icon: const Icon(Icons.delete_outline_rounded, size: 18, color: PosTheme.rose),
                    ),
                  ],
                ),
              )),
      ],
    );
  }

  Widget _buildRoutingTab(String whId) {
    final categories = invList(_routing['categories']);
    if (categories.isEmpty || _departments.isEmpty) {
      return const PosEmptyState(
        compact: true,
        icon: Icons.alt_route_rounded,
        title: 'Routing ready once departments & categories exist',
        subtitle: 'Create at least one warehouse department to map categories to packing stations.',
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: categories.take(25).map((cat) {
        final catId = invStr(cat['id'], fallback: '');
        final currentDept = invStr(cat['department_id'], fallback: '');
        return Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: LayoutBuilder(
            builder: (ctx, box) {
              final drop = DropdownButtonFormField<String>(
                isExpanded: true,
                initialValue: _departments.any((d) => d.id == currentDept) ? currentDept : '',
                isDense: true,
                decoration: const InputDecoration(
                  contentPadding: EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                ),
                items: [
                  const DropdownMenuItem(value: '', child: Text('Default Department')),
                  ..._departments.map((d) => DropdownMenuItem(value: d.id, child: Text(d.name))),
                ],
                onChanged: (deptId) async {
                  try {
                    await widget.api.updateWarehouseRouting(whId, {
                      'category_routes': [
                        {
                          'category_id': catId,
                          'department_id': (deptId == null || deptId.isEmpty) ? null : deptId,
                        },
                      ],
                    });
                    PosToast.success('Saved routing for ${invStr(cat['name'])}.');
                    _loadWarehouseOps(whId);
                  } catch (e) {
                    PosToast.error(humanizePosError(e));
                  }
                },
              );
              if (box.maxWidth < 420) {
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      invStr(cat['name']),
                      style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700),
                    ),
                    const SizedBox(height: 6),
                    drop,
                  ],
                );
              }
              return Row(
                children: [
                  Expanded(
                    child: Text(
                      invStr(cat['name']),
                      style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700),
                    ),
                  ),
                  SizedBox(width: 210, child: drop),
                ],
              );
            },
          ),
        );
      }).toList(),
    );
  }

  Widget _buildBucketsTab(String whId) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Align(
          alignment: Alignment.centerRight,
          child: ElevatedButton.icon(
            onPressed: () => _openConditionBucketModal(whId),
            style: invPrimaryButtonStyle(),
            icon: const Icon(Icons.add_rounded, size: 15),
            label: const Text('Segregate Stock'),
          ),
        ),
        const SizedBox(height: 10),
        if (_buckets.isEmpty)
          const PosEmptyState(
            compact: true,
            icon: Icons.inventory_outlined,
            title: 'No condition buckets logged',
            subtitle: 'Track damaged, quarantined, near-expiry, or written-off stock here.',
          )
        else
          ..._buckets.take(20).map((b) => ListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                title: Text(
                  '${invStr(b['item_name'])} (${invStr(b['sku'])})',
                  style: const TextStyle(fontWeight: FontWeight.w700),
                ),
                subtitle: Text('${invStr(b['reason'])} · ${invFormatDateTime(b['created_at'])}'),
                trailing: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    InvStatusPill(label: invStr(b['condition'])),
                    const SizedBox(width: 8),
                    Text(
                      PosFormat.qty(invDouble(b['qty'])),
                      style: const TextStyle(fontWeight: FontWeight.w900),
                    ),
                  ],
                ),
              )),
      ],
    );
  }

  Widget _buildChecklistsTab(String whId) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Align(
          alignment: Alignment.centerRight,
          child: ElevatedButton.icon(
            key: const ValueKey('wh-log-checklist-btn'),
            onPressed: () => _openChecklistModal(whId),
            style: invPrimaryButtonStyle(),
            icon: const Icon(Icons.checklist_rounded, size: 15),
            label: const Text('Log Checklist'),
          ),
        ),
        const SizedBox(height: 10),
        if (_checklists.isEmpty)
          const PosEmptyState(
            compact: true,
            icon: Icons.checklist_rtl_rounded,
            title: 'No checklists submitted',
            subtitle: 'Log opening, closing, or shift handover checklists for warehouse compliance.',
          )
        else
          ..._checklists.take(15).map((c) => ListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                title: Text(
                  '${invStr(c['checklist_type']).replaceAll('_', ' ').toUpperCase()} · ${invStr(c['shift_label'], fallback: 'Shift')}',
                  style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12.5),
                ),
                subtitle: Text(
                  '${invStr(c['completed_by_name'], fallback: 'Staff')} · ${invFormatDateTime(c['created_at'])}${invStr(c['notes'], fallback: '').isNotEmpty ? ' · ${invStr(c['notes'])}' : ''}',
                ),
                trailing: InvStatusPill(label: invStr(c['status'], fallback: 'completed')),
              )),
      ],
    );
  }
}
