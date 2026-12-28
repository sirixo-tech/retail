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

/// Module 7: Warehouses & Hubs — Warehouse & In-Store Hub cards, Create/Edit/Delete
/// Warehouse modal, Departments CRUD, Product/Category Routing, Quick Restock,
/// Condition Buckets & Checklists (gracefully renders Entitlement upgrade notice
/// on 403 `entitlement.required` / `module.warehouse` disabled).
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
    final gstinCtrl = TextEditingController(text: invStr(existing?['gstin'], fallback: ''));
    String whType = invStr(existing?['warehouse_type'], fallback: 'warehouse');
    String legalEntityId = invStr(existing?['legal_entity_id'], fallback: '');
    bool autoApprove = existing?['auto_approve_transfers'] == true;
    bool acceptsOnline = existing?['accepts_online_orders'] == true;
    bool saving = false;
    String? err;

    try {
      final done = await PosModal.show<bool>(
        context: context,
        builder: (ctx) => StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: isEdit ? 'EDIT WAREHOUSE / HUB' : 'NEW WAREHOUSE / HUB',
            title: isEdit ? invStr(existing['name']) : 'Create Warehouse or In-Store Hub',
            icon: Icons.warehouse_rounded,
            maxWidth: 500,
            maxHeight: 610,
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
                          decoration: const InputDecoration(labelText: 'Location Code *'),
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
                      DropdownMenuItem(value: 'warehouse', child: Text('Standalone Warehouse / Dark Store')),
                      DropdownMenuItem(value: 'in_store_hub', child: Text('In-Store Backroom Hub')),
                    ],
                    onChanged: (v) => setModal(() => whType = v ?? 'warehouse'),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: gstinCtrl,
                    decoration: const InputDecoration(labelText: 'GSTIN (Optional)'),
                  ),
                  if (_legalEntities.isNotEmpty) ...[
                    const SizedBox(height: 12),
                    DropdownButtonFormField<String>(
                      isExpanded: true,
                      initialValue: _legalEntities.any((e) => invStr(e['id'], fallback: '') == legalEntityId)
                          ? legalEntityId
                          : '',
                      decoration: const InputDecoration(labelText: 'Legal Entity'),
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
                  child: const Text('Cancel'),
                ),
                const SizedBox(width: 8),
                ElevatedButton(
                  onPressed: saving
                      ? null
                      : () async {
                          if (nameCtrl.text.trim().isEmpty || codeCtrl.text.trim().isEmpty) {
                            setModal(() => err = 'Enter both name and location code.');
                            return;
                          }
                          setModal(() {
                            saving = true;
                            err = null;
                          });
                          try {
                            final payload = <String, dynamic>{
                              'name': nameCtrl.text.trim(),
                              'code': codeCtrl.text.trim().toUpperCase(),
                              'city': cityCtrl.text.trim(),
                              'gstin': gstinCtrl.text.trim().isEmpty ? null : gstinCtrl.text.trim(),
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
      );
      if (done == true) {
        PosToast.success(isEdit ? 'Warehouse updated.' : 'Warehouse created.');
        widget.onLocationsChanged?.call();
        _load();
      }
    } finally {
      nameCtrl.dispose();
      codeCtrl.dispose();
      cityCtrl.dispose();
      gstinCtrl.dispose();
    }
  }

  Future<void> _openCreateDepartmentModal(String whId) async {
    final nameCtrl = TextEditingController();
    final counterCtrl = TextEditingController();
    final zoneCtrl = TextEditingController();
    bool saving = false;
    String? err;
    try {
      final done = await PosModal.show<bool>(
        context: context,
        builder: (ctx) => StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'WAREHOUSE DEPARTMENT',
            title: 'Add Packing / Dispatch Department',
            icon: Icons.workspaces_outlined,
            maxWidth: 440,
            maxHeight: 400,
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
                    controller: zoneCtrl,
                    decoration: const InputDecoration(labelText: 'Zone (Optional)'),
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
                          if (nameCtrl.text.trim().isEmpty || counterCtrl.text.trim().isEmpty) {
                            setModal(() => err = 'Department name and counter name are required.');
                            return;
                          }
                          setModal(() => saving = true);
                          try {
                            await widget.api.createWarehouseDepartment(whId, {
                              'name': nameCtrl.text.trim(),
                              'counter_name': counterCtrl.text.trim(),
                              if (zoneCtrl.text.trim().isNotEmpty) 'zone': zoneCtrl.text.trim(),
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
                  child: Text(saving ? 'Saving...' : 'Create Department'),
                ),
              ],
            ),
          ),
        ),
      );
      if (done == true) {
        PosToast.success('Department added.');
        _loadWarehouseOps(whId);
      }
    } finally {
      nameCtrl.dispose();
      counterCtrl.dispose();
      zoneCtrl.dispose();
    }
  }

  Future<void> _openQuickRestockModal(String whId) async {
    String targetStoreId = _retailStores.isNotEmpty
        ? invStr(_retailStores.first['id'], fallback: '')
        : '';
    String itemId = _whItems.isNotEmpty ? invStr(_whItems.first['id'], fallback: '') : '';
    final qtyCtrl = TextEditingController(text: '10');
    final notesCtrl = TextEditingController(text: 'Quick restock from warehouse');
    bool saving = false;
    String? err;

    try {
      final done = await PosModal.show<bool>(
        context: context,
        builder: (ctx) => StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'QUICK RESTOCK',
            title: 'Instant Branch Restock',
            subtitle: 'Transfers warehouse stock directly to a linked retail store',
            icon: Icons.bolt_rounded,
            maxWidth: 460,
            maxHeight: 470,
            onClose: saving ? null : () => Navigator.of(ctx).pop(false),
            body: SingleChildScrollView(
              padding: const EdgeInsets.all(18),
              child: Column(
                children: [
                  DropdownButtonFormField<String>(
                    isExpanded: true,
                    initialValue: targetStoreId.isEmpty ? null : targetStoreId,
                    decoration: const InputDecoration(labelText: 'Target Retail Store *'),
                    items: _retailStores
                        .map((s) => DropdownMenuItem<String>(
                              value: invStr(s['id'], fallback: ''),
                              child: Text(invStr(s['name'])),
                            ))
                        .toList(),
                    onChanged: (v) => setModal(() => targetStoreId = v ?? ''),
                  ),
                  const SizedBox(height: 12),
                  DropdownButtonFormField<String>(
                    isExpanded: true,
                    initialValue: itemId.isEmpty ? null : itemId,
                    decoration: const InputDecoration(labelText: 'Warehouse Item *'),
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
                    decoration: const InputDecoration(labelText: 'Notes'),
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
                          if (itemId.isEmpty || q <= 0) {
                            setModal(() => err = 'Select an item and enter positive quantity.');
                            return;
                          }
                          setModal(() => saving = true);
                          try {
                            await widget.api.warehouseQuickRestock(whId, {
                              if (targetStoreId.isNotEmpty) 'target_store_id': targetStoreId,
                              'notes': notesCtrl.text.trim(),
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
      );
      if (done == true) {
        PosToast.success('Quick restock completed.');
        _loadWarehouseOps(whId);
      }
    } finally {
      qtyCtrl.dispose();
      notesCtrl.dispose();
    }
  }

  Future<void> _openConditionBucketModal(String whId) async {
    String itemId = _whItems.isNotEmpty ? invStr(_whItems.first['id'], fallback: '') : '';
    String condition = 'damaged';
    final qtyCtrl = TextEditingController(text: '1');
    final reasonCtrl = TextEditingController();
    bool saving = false;
    String? err;
    try {
      final done = await PosModal.show<bool>(
        context: context,
        builder: (ctx) => StatefulBuilder(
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
      );
      if (done == true) {
        PosToast.success('Condition bucket logged.');
        _loadWarehouseOps(whId);
      }
    } finally {
      qtyCtrl.dispose();
      reasonCtrl.dispose();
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
    try {
      final done = await PosModal.show<bool>(
        context: context,
        builder: (ctx) => StatefulBuilder(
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
                      DropdownMenuItem(value: 'cycle_count', child: Text('Cycle Count Check')),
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
                TextButton(onPressed: saving ? null : () => Navigator.of(ctx).pop(false), child: const Text('Cancel')),
                const SizedBox(width: 8),
                ElevatedButton(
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
                              'items': checks.entries
                                  .map((e) => {'label': e.key, 'done': e.value})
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
      );
      if (done == true) {
        PosToast.success('Warehouse checklist submitted.');
        _loadWarehouseOps(whId);
      }
    } finally {
      shiftCtrl.dispose();
      notesCtrl.dispose();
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

    final selectedWh = _warehouses
        .where((w) => invStr(w['id'], fallback: '') == _selectedWhId)
        .firstOrNull;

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
              subtitle: 'Manage dark stores, backroom hubs, packing departments, category routing & checklists',
              loading: _loading,
              onRefresh: _load,
              actions: [
                ElevatedButton.icon(
                  key: const ValueKey('warehouse-create-btn'),
                  onPressed: () => _openCreateOrEditWarehouseModal(),
                  icon: const Icon(Icons.add_business_outlined, size: 16),
                  label: const Text('New Warehouse', style: TextStyle(fontSize: 12.5)),
                ),
              ],
            ),
            const SizedBox(height: 14),
            if (_loading && _warehouses.isEmpty)
              const Padding(
                padding: EdgeInsets.all(36),
                child: Center(child: CircularProgressIndicator()),
              )
            else if (_warehouses.isEmpty)
              PosEmptyState(
                icon: Icons.warehouse_outlined,
                title: 'No warehouses configured yet',
                subtitle: 'Create a central warehouse or in-store hub to enable replenishment & bin ops.',
                action: ElevatedButton.icon(
                  onPressed: () => _openCreateOrEditWarehouseModal(),
                  icon: const Icon(Icons.add_rounded, size: 16),
                  label: const Text('Create Warehouse'),
                ),
              )
            else ...[
              Wrap(
                spacing: 12,
                runSpacing: 12,
                children: _warehouses.map((w) {
                  final wid = invStr(w['id'], fallback: '');
                  final isSel = wid == _selectedWhId;
                  final isHub = invStr(w['warehouse_type']) == 'in_store_hub';
                  return InkWell(
                    onTap: () {
                      setState(() => _selectedWhId = wid);
                      _loadWarehouseOps(wid);
                    },
                    borderRadius: BorderRadius.circular(16),
                    child: Container(
                      width: 295,
                      padding: const EdgeInsets.all(14),
                      decoration: BoxDecoration(
                        color: PosTheme.surfaceOf(context),
                        borderRadius: BorderRadius.circular(16),
                        border: Border.all(
                          color: isSel ? PosTheme.accentViolet : PosTheme.borderOf(context),
                          width: isSel ? 1.8 : 1,
                        ),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              Expanded(
                                child: Text(
                                  invStr(w['name']),
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w800),
                                ),
                              ),
                              InvStatusPill(
                                label: isHub ? 'In-Store Hub' : 'Warehouse',
                                color: isHub ? PosTheme.sky : PosTheme.accentPurple,
                              ),
                            ],
                          ),
                          const SizedBox(height: 4),
                          Text(
                            'Code ${invStr(w['code'])} · ${invStr(w['city'], fallback: 'Main Hub')}',
                            style: TextStyle(fontSize: 12, color: PosTheme.mutedInkOf(context)),
                          ),
                          const SizedBox(height: 8),
                          Text(
                            '${invInt(w['departments_count'])} Depts · ${invInt(w['bins_count'])} Bins · ${invInt(w['open_orders_count'])} Open Orders',
                            style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700),
                          ),
                          const SizedBox(height: 10),
                          Wrap(
                            spacing: 6,
                            runSpacing: 6,
                            children: [
                              OutlinedButton(
                                onPressed: () => _openQuickRestockModal(wid),
                                style: OutlinedButton.styleFrom(
                                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                                  minimumSize: Size.zero,
                                ),
                                child: const Text('Quick Restock', style: TextStyle(fontSize: 11.5)),
                              ),
                              OutlinedButton(
                                onPressed: () => _openCreateOrEditWarehouseModal(existing: w),
                                style: OutlinedButton.styleFrom(
                                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                                  minimumSize: Size.zero,
                                ),
                                child: const Text('Edit', style: TextStyle(fontSize: 11.5)),
                              ),
                              IconButton(
                                tooltip: 'Delete warehouse',
                                visualDensity: VisualDensity.compact,
                                onPressed: () async {
                                  try {
                                    await widget.api.deleteStoreOrWarehouse(wid);
                                    PosToast.warning('Warehouse deletion submitted.');
                                    widget.onLocationsChanged?.call();
                                    _load();
                                  } catch (e) {
                                    PosToast.error(humanizePosError(e));
                                  }
                                },
                                icon: const Icon(Icons.delete_outline_rounded, size: 17, color: PosTheme.rose),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                  );
                }).toList(),
              ),
              if (selectedWh != null) ...[
                const SizedBox(height: 16),
                InvSectionCard(
                  title: '${invStr(selectedWh['name'])} Operations',
                  trailing: _opsLoading
                      ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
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
            onPressed: () => _openCreateDepartmentModal(whId),
            icon: const Icon(Icons.add_rounded, size: 15),
            label: const Text('Add Department', style: TextStyle(fontSize: 12)),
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
                trailing: IconButton(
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
      children: categories.take(25).map((cat) {
        final catId = invStr(cat['id'], fallback: '');
        final currentDept = invStr(cat['department_id'], fallback: '');
        return Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: Row(
            children: [
              Expanded(
                child: Text(
                  invStr(cat['name']),
                  style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700),
                ),
              ),
              SizedBox(
                width: 210,
                child: DropdownButtonFormField<String>(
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
                ),
              ),
            ],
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
            icon: const Icon(Icons.add_rounded, size: 15),
            label: const Text('Segregate Stock', style: TextStyle(fontSize: 12)),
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
            onPressed: () => _openChecklistModal(whId),
            icon: const Icon(Icons.checklist_rounded, size: 15),
            label: const Text('Log Checklist', style: TextStyle(fontSize: 12)),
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
