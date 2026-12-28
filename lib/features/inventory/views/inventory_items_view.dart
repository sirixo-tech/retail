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

/// Module 8: Inventory Items & Meta — Strict Web Console parity:
/// - Full-width 8-col table on desktop (`Product & SKU`, `Unit`, `On Hand`, `Reorder Pt`,
///   `Unit Cost`, `Supplier`, `Status`, `Actions`) & full-width cards on mobile
/// - `All` / `Active` / `Inactive` filter tabs
/// - Assign SKU modal with `Assign Existing Product` vs `Quick-Create Product` switcher,
///   `Unit` dropdown, Reorder Point default `'0'`, plain `Opening Stock` (NO invented
///   disabled `Opening (Locked)` field!), and `Active` Switch (NO Status dropdown!)
class InventoryItemsView extends StatefulWidget {
  final PosApiClient api;
  final PosUser user;
  final String storeId;
  final String storeName;

  const InventoryItemsView({
    super.key,
    required this.api,
    required this.user,
    required this.storeId,
    required this.storeName,
  });

  @override
  State<InventoryItemsView> createState() => _InventoryItemsViewState();
}

class _InventoryItemsViewState extends State<InventoryItemsView> {
  final TextEditingController _searchCtrl = TextEditingController();
  bool _loading = true;
  Object? _error;
  String _statusFilter = 'all'; // all | active | inactive
  List<Map<String, dynamic>> _items = const [];
  List<Map<String, dynamic>> _suppliers = const [];
  List<Map<String, dynamic>> _units = const [];
  List<Map<String, dynamic>> _tenantCatalog = const [];

  bool get _canEdit => widget.user.canAny(const [
        'inventory.adjust',
        'warehouse.manage',
        'catalog.manage',
        'inventory.opening_stock',
      ]);

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant InventoryItemsView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.api != widget.api || oldWidget.storeId != widget.storeId) {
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
      final results = await Future.wait<dynamic>([
        widget.api.fetchStoreItemsPaginated(
          widget.storeId,
          page: 1,
          perPage: 100,
          q: _searchCtrl.text.trim(),
        ),
        widget.api.fetchSuppliers().catchError((_) => <Map<String, dynamic>>[]),
        widget.api.fetchCatalogUnits().catchError((_) => <Map<String, dynamic>>[]),
        widget.api.fetchPurchaseCatalog().catchError((_) => <Map<String, dynamic>>[]),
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
        _items = pageRes.items;
        _suppliers = results[1] as List<Map<String, dynamic>>;
        _units = results[2] as List<Map<String, dynamic>>;
        _tenantCatalog = results[3] as List<Map<String, dynamic>>;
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

  Future<void> _openAssignItemModal() async {
    String addMode = _tenantCatalog.isNotEmpty ? 'existing' : 'new'; // existing | new
    String sourceProductId = '';
    final nameCtrl = TextEditingController();
    final skuCtrl = TextEditingController();
    final costCtrl = TextEditingController();
    final reorderCtrl = TextEditingController(text: '0');
    final openQtyCtrl = TextEditingController(text: '0');
    final notesCtrl = TextEditingController();
    String unitId = _units.isNotEmpty ? invStr(_units.first['id'], fallback: '') : '';
    String supplierId = '';
    bool isActive = true;
    bool saving = false;
    String? err;

    final done = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => InvModalScope(
        disposables: [nameCtrl, skuCtrl, costCtrl, reorderCtrl, openQtyCtrl, notesCtrl],
        child: StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'ASSIGN SKU TO LOCATION',
            title: 'Add Inventory Item',
            subtitle: widget.storeName,
            icon: Icons.add_box_outlined,
            maxWidth: 500,
            maxHeight: 650,
            onClose: saving ? null : () => Navigator.of(ctx).pop(false),
            body: SingleChildScrollView(
              padding: const EdgeInsets.all(18),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      InvTabChip(
                        key: const ValueKey('assign-mode-existing'),
                        label: 'Assign Existing Product',
                        active: addMode == 'existing',
                        onTap: () => setModal(() {
                          addMode = 'existing';
                          err = null;
                        }),
                      ),
                      InvTabChip(
                        key: const ValueKey('assign-mode-new'),
                        label: 'Quick-Create Product',
                        active: addMode == 'new',
                        accent: PosTheme.emerald,
                        onTap: () => setModal(() {
                          addMode = 'new';
                          err = null;
                        }),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  if (addMode == 'existing') ...[
                    if (_tenantCatalog.isEmpty)
                      const PosErrorBanner(
                        tone: PosErrorTone.warning,
                        message:
                            'No existing tenant products available to pick. Switch to Quick-Create Product.',
                      )
                    else
                      DropdownButtonFormField<String>(
                        isExpanded: true,
                        initialValue: sourceProductId.isEmpty ? null : sourceProductId,
                        hint: const Text('Select an existing product...'),
                        decoration: const InputDecoration(labelText: 'Existing Product *'),
                        items: _tenantCatalog
                            .map((p) => DropdownMenuItem<String>(
                                  value: invStr(p['id'] ?? p['store_item_id'], fallback: ''),
                                  child: Text(
                                    '${invStr(p['name'])} (${invStr(p['sku'])})',
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                ))
                            .toList(),
                        onChanged: (v) {
                          setModal(() {
                            sourceProductId = v ?? '';
                            final match = _tenantCatalog
                                .where((p) =>
                                    invStr(p['id'] ?? p['store_item_id'], fallback: '') ==
                                    sourceProductId)
                                .firstOrNull;
                            if (match != null && costCtrl.text.trim().isEmpty) {
                              final c = invInt(match['cost_paise']);
                              if (c > 0) costCtrl.text = invRupeesFromPaise(c);
                            }
                          });
                        },
                      ),
                  ] else ...[
                    TextField(
                      controller: nameCtrl,
                      decoration: const InputDecoration(labelText: 'Product Name *'),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: skuCtrl,
                      decoration: const InputDecoration(labelText: 'SKU (Auto if blank)'),
                    ),
                  ],
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      if (_units.isNotEmpty) ...[
                        Expanded(
                          child: DropdownButtonFormField<String>(
                            isExpanded: true,
                            initialValue: _units.any((u) => invStr(u['id'], fallback: '') == unitId)
                                ? unitId
                                : '',
                            decoration: const InputDecoration(labelText: 'Unit'),
                            items: [
                              const DropdownMenuItem(value: '', child: Text('Default')),
                              ..._units.map((u) => DropdownMenuItem<String>(
                                    value: invStr(u['id'], fallback: ''),
                                    child: Text(
                                      invStr(u['short_name'], fallback: invStr(u['name'])),
                                      overflow: TextOverflow.ellipsis,
                                    ),
                                  )),
                            ],
                            onChanged: (v) => setModal(() => unitId = v ?? ''),
                          ),
                        ),
                        const SizedBox(width: 10),
                      ],
                      Expanded(
                        child: TextField(
                          controller: costCtrl,
                          keyboardType: const TextInputType.numberWithOptions(decimal: true),
                          decoration: const InputDecoration(labelText: 'Unit Cost (₹)', prefixText: '₹ '),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          key: const ValueKey('assign-reorder-input'),
                          controller: reorderCtrl,
                          keyboardType: const TextInputType.numberWithOptions(decimal: true),
                          decoration: const InputDecoration(labelText: 'Reorder Point'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          key: const ValueKey('assign-opening-input'),
                          controller: openQtyCtrl,
                          keyboardType: const TextInputType.numberWithOptions(decimal: true),
                          decoration: const InputDecoration(labelText: 'Opening Stock'),
                        ),
                      ),
                    ],
                  ),
                  if (_suppliers.isNotEmpty) ...[
                    const SizedBox(height: 10),
                    DropdownButtonFormField<String>(
                      isExpanded: true,
                      initialValue: supplierId,
                      decoration: const InputDecoration(labelText: 'Preferred Supplier'),
                      items: [
                        const DropdownMenuItem(value: '', child: Text('None')),
                        ..._suppliers.map((s) => DropdownMenuItem<String>(
                              value: invStr(s['id'], fallback: ''),
                              child: Text(invStr(s['name'])),
                            )),
                      ],
                      onChanged: (v) => setModal(() => supplierId = v ?? ''),
                    ),
                  ],
                  const SizedBox(height: 8),
                  SwitchListTile.adaptive(
                    contentPadding: EdgeInsets.zero,
                    title: const Text('Active', style: TextStyle(fontSize: 13, fontWeight: FontWeight.w700)),
                    value: isActive,
                    onChanged: (v) => setModal(() => isActive = v),
                  ),
                  const SizedBox(height: 6),
                  TextField(
                    controller: notesCtrl,
                    decoration: const InputDecoration(labelText: 'Inventory Notes'),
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
                          if (addMode == 'existing' && sourceProductId.isEmpty) {
                            setModal(() => err = 'Select an existing product to assign.');
                            return;
                          }
                          if (addMode == 'new' && nameCtrl.text.trim().isEmpty) {
                            setModal(() => err = 'Enter a product name.');
                            return;
                          }
                          setModal(() {
                            saving = true;
                            err = null;
                          });
                          try {
                            final openQty =
                                (double.tryParse(openQtyCtrl.text.trim()) ?? 0).clamp(0, 999999999);
                            final reorderPt =
                                (double.tryParse(reorderCtrl.text.trim()) ?? 0).clamp(0, 999999999);
                            await widget.api.assignWarehouseItems(widget.storeId, {
                              if (addMode == 'existing') 'source_store_item_id': sourceProductId,
                              if (addMode == 'new') 'name': nameCtrl.text.trim(),
                              if (addMode == 'new' && skuCtrl.text.trim().isNotEmpty)
                                'sku': skuCtrl.text.trim(),
                              if (unitId.isNotEmpty) 'unit_id': unitId,
                              'status': isActive ? 'active' : 'inactive',
                              'cost_paise': invPaiseFromRupees(costCtrl.text),
                              'reorder_point': reorderPt,
                              'opening_stock': openQty,
                              'preferred_supplier_id': supplierId.isEmpty ? null : supplierId,
                              if (notesCtrl.text.trim().isNotEmpty) 'notes': notesCtrl.text.trim(),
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
                  child: Text(saving ? 'Saving...' : 'Add Item'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
    if (done == true) {
      PosToast.success('SKU added to ${widget.storeName}.');
      _load();
    }
  }

  Future<void> _openEditMetaModal(Map<String, dynamic> item) async {
    final nameCtrl = TextEditingController(text: invStr(item['name'], fallback: ''));
    final skuCtrl = TextEditingController(text: invStr(item['sku'], fallback: ''));
    final costCtrl = TextEditingController(text: invRupeesFromPaise(invInt(item['cost_paise'])));
    final reorderCtrl = TextEditingController(text: PosFormat.qty(invDouble(item['reorder_point'])));
    final notesCtrl = TextEditingController(text: invStr(item['notes'], fallback: ''));
    String unitId = invStr(item['unit_id'], fallback: '');
    bool isActive = invStr(item['status'], fallback: 'active').toLowerCase() != 'inactive';
    String supplierId = invStr(item['preferred_supplier_id'], fallback: '');
    bool saving = false;
    String? err;

    final done = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => InvModalScope(
        disposables: [nameCtrl, skuCtrl, costCtrl, reorderCtrl, notesCtrl],
        child: StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'INVENTORY METADATA',
            title: invStr(item['name']),
            subtitle: 'Edit cost, reorder point, unit, default supplier & active status',
            icon: Icons.tune_rounded,
            maxWidth: 480,
            maxHeight: 610,
            onClose: saving ? null : () => Navigator.of(ctx).pop(false),
            body: SingleChildScrollView(
              padding: const EdgeInsets.all(18),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  TextField(controller: nameCtrl, decoration: const InputDecoration(labelText: 'Item Name')),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Expanded(child: TextField(controller: skuCtrl, decoration: const InputDecoration(labelText: 'SKU'))),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: costCtrl,
                          keyboardType: const TextInputType.numberWithOptions(decimal: true),
                          decoration: const InputDecoration(labelText: 'Unit Cost (₹)', prefixText: '₹ '),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: reorderCtrl,
                          keyboardType: const TextInputType.numberWithOptions(decimal: true),
                          decoration: const InputDecoration(labelText: 'Reorder Point'),
                        ),
                      ),
                      if (_units.isNotEmpty) ...[
                        const SizedBox(width: 10),
                        Expanded(
                          child: DropdownButtonFormField<String>(
                            isExpanded: true,
                            initialValue: _units.any((u) => invStr(u['id'], fallback: '') == unitId)
                                ? unitId
                                : '',
                            decoration: const InputDecoration(labelText: 'Unit'),
                            items: [
                              const DropdownMenuItem(value: '', child: Text('Default')),
                              ..._units.map((u) => DropdownMenuItem<String>(
                                    value: invStr(u['id'], fallback: ''),
                                    child: Text(invStr(u['short_name'], fallback: invStr(u['name']))),
                                  )),
                            ],
                            onChanged: (v) => setModal(() => unitId = v ?? ''),
                          ),
                        ),
                      ],
                    ],
                  ),
                  if (_suppliers.isNotEmpty) ...[
                    const SizedBox(height: 10),
                    DropdownButtonFormField<String>(
                      isExpanded: true,
                      initialValue: _suppliers.any((s) => invStr(s['id'], fallback: '') == supplierId)
                          ? supplierId
                          : '',
                      decoration: const InputDecoration(labelText: 'Preferred Supplier'),
                      items: [
                        const DropdownMenuItem(value: '', child: Text('Unassigned')),
                        ..._suppliers.map((s) => DropdownMenuItem<String>(
                              value: invStr(s['id'], fallback: ''),
                              child: Text(invStr(s['name'])),
                            )),
                      ],
                      onChanged: (v) => setModal(() => supplierId = v ?? ''),
                    ),
                  ],
                  const SizedBox(height: 8),
                  SwitchListTile.adaptive(
                    key: const ValueKey('item-meta-active-switch'),
                    contentPadding: EdgeInsets.zero,
                    title: const Text('Active', style: TextStyle(fontSize: 13, fontWeight: FontWeight.w700)),
                    value: isActive,
                    onChanged: (v) => setModal(() => isActive = v),
                  ),
                  const SizedBox(height: 6),
                  TextField(controller: notesCtrl, decoration: const InputDecoration(labelText: 'Notes')),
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
                          setModal(() => saving = true);
                          try {
                            await widget.api.updateItemInventoryMeta(
                              widget.storeId,
                              invStr(item['id'], fallback: ''),
                              {
                                'name': nameCtrl.text.trim(),
                                'sku': skuCtrl.text.trim(),
                                if (unitId.isNotEmpty) 'unit_id': unitId,
                                'cost_paise': invPaiseFromRupees(costCtrl.text),
                                if (double.tryParse(reorderCtrl.text.trim()) != null)
                                  'reorder_point': double.parse(reorderCtrl.text.trim()),
                                'status': isActive ? 'active' : 'inactive',
                                'preferred_supplier_id': supplierId.isEmpty ? null : supplierId,
                                'notes': notesCtrl.text.trim(),
                              },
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
                  child: Text(saving ? 'Saving...' : 'Save Metadata'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
    if (done == true) {
      PosToast.success('Updated inventory metadata.');
      _load();
    }
  }

  Future<void> _openActivityModal(Map<String, dynamic> item) async {
    final itemId = invStr(item['id'], fallback: '');
    await PosModal.show<void>(
      context: context,
      builder: (ctx) => _ItemActivityModal(
        api: widget.api,
        storeId: widget.storeId,
        itemId: itemId,
        fallbackName: invStr(item['name']),
      ),
    );
  }

  String _supplierNameFor(Map<String, dynamic> it) {
    final direct = invStr(it['preferred_supplier_name'] ?? it['supplier_name'], fallback: '');
    if (direct.isNotEmpty) return direct;
    final sid = invStr(it['preferred_supplier_id'], fallback: '');
    if (sid.isEmpty) return '—';
    final match = _suppliers.where((s) => invStr(s['id'], fallback: '') == sid).firstOrNull;
    return match != null ? invStr(match['name']) : '—';
  }

  @override
  Widget build(BuildContext context) {
    if (_error != null && _items.isEmpty) {
      return PosErrorState(error: _error, onRetry: _load);
    }

    final activeCount = _items
        .where((i) => invStr(i['status'], fallback: 'active').toLowerCase() != 'inactive')
        .length;
    final inactiveCount = _items.length - activeCount;

    final filtered = _items.where((it) {
      final st = invStr(it['status'], fallback: 'active').toLowerCase();
      if (_statusFilter == 'active') return st != 'inactive';
      if (_statusFilter == 'inactive') return st == 'inactive';
      return true;
    }).toList();

    return RefreshIndicator(
      onRefresh: _load,
      child: SingleChildScrollView(
        key: const ValueKey('inv-items-meta-view'),
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            InvModuleHeader(
              eyebrow: 'SETUP & ANALYTICS / LOCATION SKUs & METADATA',
              title: 'Inventory Items & Activity',
              subtitle:
                  'Assign SKUs to ${widget.storeName}, configure reorder/cost/supplier meta & inspect cross-branch activity.',
              loading: _loading,
              onRefresh: _load,
              actions: [
                if (_canEdit)
                  ElevatedButton.icon(
                    key: const ValueKey('inv-items-assign-btn'),
                    onPressed: _openAssignItemModal,
                    style: invPrimaryButtonStyle(),
                    icon: const Icon(Icons.add_rounded, size: 16),
                    label: const Text('Assign SKU'),
                  ),
              ],
              bottomStrip: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      InvTabChip(
                        label: 'All',
                        count: _items.length,
                        active: _statusFilter == 'all',
                        onTap: () => setState(() => _statusFilter = 'all'),
                      ),
                      InvTabChip(
                        label: 'Active',
                        count: activeCount,
                        active: _statusFilter == 'active',
                        accent: PosTheme.emerald,
                        onTap: () => setState(() => _statusFilter = 'active'),
                      ),
                      InvTabChip(
                        label: 'Inactive',
                        count: inactiveCount,
                        active: _statusFilter == 'inactive',
                        accent: PosTheme.amber,
                        onTap: () => setState(() => _statusFilter = 'inactive'),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  LayoutBuilder(
                    builder: (ctx, box) => SizedBox(
                      width: box.maxWidth < 460 ? box.maxWidth : 280.0,
                      child: TextField(
                        controller: _searchCtrl,
                        onChanged: (_) => setState(() {}),
                        onSubmitted: (_) => _load(),
                        decoration: InputDecoration(
                          hintText: 'Search SKU or product name...',
                          isDense: true,
                          prefixIcon: const Icon(Icons.search_rounded, size: 16),
                          suffixIcon: _searchCtrl.text.isNotEmpty
                              ? IconButton(
                                  icon: const Icon(Icons.close_rounded, size: 15),
                                  onPressed: () {
                                    _searchCtrl.clear();
                                    _load();
                                  },
                                )
                              : null,
                        ),
                      ),
                    ),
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
            else if (filtered.isEmpty)
              const PosEmptyState(
                icon: Icons.tune_rounded,
                title: 'No matching SKUs found',
                subtitle: 'Assign an existing SKU or quick-create a new product above.',
              )
            else
              InvSectionCard(
                title: 'Assigned SKUs (${filtered.length})',
                padding: EdgeInsets.zero,
                child: LayoutBuilder(
                  builder: (ctx, box) {
                    if (box.maxWidth < 800) {
                      return Padding(
                        padding: const EdgeInsets.all(12),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: filtered.map(_buildMobileItemCard).toList(),
                        ),
                      );
                    }
                    return InvFullWidthDataTable(
                      minTableWidth: 920,
                      columns: const [
                        DataColumn(label: Text('PRODUCT & SKU')),
                        DataColumn(label: Text('UNIT')),
                        DataColumn(label: Text('ON HAND'), numeric: true),
                        DataColumn(label: Text('REORDER PT'), numeric: true),
                        DataColumn(label: Text('UNIT COST'), numeric: true),
                        DataColumn(label: Text('SUPPLIER')),
                        DataColumn(label: Text('STATUS')),
                        DataColumn(label: Text('ACTIONS')),
                      ],
                      rows: filtered.map(_buildDesktopItemRow).toList(),
                    );
                  },
                ),
              ),
          ],
        ),
      ),
    );
  }

  DataRow _buildDesktopItemRow(Map<String, dynamic> it) {
    final unit = invStr(it['unit_short'], fallback: invStr(it['unit'], fallback: 'pcs'));
    final st = invStr(it['status'], fallback: 'active');
    return DataRow(
      cells: [
        DataCell(
          ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 220),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  invStr(it['name']),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700),
                ),
                Text(
                  invStr(it['sku']),
                  style: TextStyle(
                    fontSize: 10.5,
                    fontFamily: 'monospace',
                    color: PosTheme.mutedInkOf(context),
                  ),
                ),
              ],
            ),
          ),
        ),
        DataCell(Text(unit, style: const TextStyle(fontSize: 12))),
        DataCell(Text(
          PosFormat.qty(invDouble(it['on_hand'])),
          style: const TextStyle(fontWeight: FontWeight.w800),
        )),
        DataCell(Text(PosFormat.qty(invDouble(it['reorder_point'])))),
        DataCell(Text(PosFormat.inr(invInt(it['cost_paise'])))),
        DataCell(
          ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 140),
            child: Text(
              _supplierNameFor(it),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 12),
            ),
          ),
        ),
        DataCell(InvStatusPill(label: st)),
        DataCell(
          Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              OutlinedButton.icon(
                onPressed: () => _openActivityModal(it),
                style: invOutlinedButtonStyle(),
                icon: const Icon(Icons.timeline_rounded, size: 14),
                label: const Text('Activity'),
              ),
              if (_canEdit) ...[
                const SizedBox(width: 6),
                ElevatedButton.icon(
                  onPressed: () => _openEditMetaModal(it),
                  style: invPrimaryButtonStyle(),
                  icon: const Icon(Icons.edit_outlined, size: 14),
                  label: const Text('Meta'),
                ),
              ],
            ],
          ),
        ),
      ],
    );
  }

  Widget _buildMobileItemCard(Map<String, dynamic> it) {
    final unit = invStr(it['unit_short'], fallback: invStr(it['unit'], fallback: 'pcs'));
    final st = invStr(it['status'], fallback: 'active');
    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.all(12),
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
                  invStr(it['name']),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w800),
                ),
              ),
              const SizedBox(width: 8),
              InvStatusPill(label: st),
            ],
          ),
          const SizedBox(height: 4),
          Text(
            'SKU ${invStr(it['sku'])} · On hand: ${PosFormat.qty(invDouble(it['on_hand']))} $unit · Reorder: ${PosFormat.qty(invDouble(it['reorder_point']))} · Cost: ${PosFormat.inr(invInt(it['cost_paise']))}',
            style: TextStyle(fontSize: 11.5, color: PosTheme.mutedInkOf(context)),
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              OutlinedButton.icon(
                onPressed: () => _openActivityModal(it),
                style: invOutlinedButtonStyle(),
                icon: const Icon(Icons.timeline_rounded, size: 14),
                label: const Text('Activity'),
              ),
              if (_canEdit)
                ElevatedButton.icon(
                  onPressed: () => _openEditMetaModal(it),
                  style: invPrimaryButtonStyle(),
                  icon: const Icon(Icons.edit_outlined, size: 14),
                  label: const Text('Meta'),
                ),
            ],
          ),
        ],
      ),
    );
  }
}

class _ItemActivityModal extends StatefulWidget {
  final PosApiClient api;
  final String storeId;
  final String itemId;
  final String fallbackName;

  const _ItemActivityModal({
    required this.api,
    required this.storeId,
    required this.itemId,
    required this.fallbackName,
  });

  @override
  State<_ItemActivityModal> createState() => _ItemActivityModalState();
}

class _ItemActivityModalState extends State<_ItemActivityModal> {
  bool _loading = true;
  Object? _error;
  Map<String, dynamic> _data = const {};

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
      final res = await widget.api.fetchItemActivity(widget.storeId, widget.itemId);
      if (!mounted) return;
      setState(() {
        _data = res;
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
    final across = invList(_data['stock_across_locations']);
    final recent = invList(_data['recent_movements']);

    return PosGradientModal(
      eyebrow: 'ITEM ACTIVITY & CROSS-BRANCH STOCK',
      title: invStr(invMap(_data['item'])['name'], fallback: widget.fallbackName),
      subtitle:
          'On hand: ${PosFormat.qty(invDouble(_data['on_hand']))} · Cost value: ${PosFormat.inr(invInt(_data['cost_value_paise']))}',
      icon: Icons.timeline_rounded,
      maxWidth: 560,
      maxHeight: 620,
      body: _loading
          ? const Padding(padding: EdgeInsets.all(36), child: Center(child: CircularProgressIndicator()))
          : _error != null
              ? PosErrorState(compact: true, error: _error, onRetry: _load)
              : SingleChildScrollView(
                  padding: const EdgeInsets.all(18),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      const Text('STOCK ACROSS LOCATIONS', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800)),
                      const SizedBox(height: 8),
                      ...across.map((loc) => ListTile(
                            dense: true,
                            contentPadding: EdgeInsets.zero,
                            title: Text(invStr(loc['store_name']), style: const TextStyle(fontWeight: FontWeight.w700)),
                            subtitle: Text(invStr(loc['location_role'])),
                            trailing: Text(
                              '${PosFormat.qty(invDouble(loc['on_hand']))} on hand',
                              style: const TextStyle(fontWeight: FontWeight.w800),
                            ),
                          )),
                      const Divider(height: 22),
                      const Text('RECENT MOVEMENTS', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800)),
                      const SizedBox(height: 8),
                      if (recent.isEmpty)
                        const Text('No recent stock ledger entries for this SKU.')
                      else
                        ...recent.map((m) {
                          final d = invDouble(m['qty_delta']);
                          return ListTile(
                            dense: true,
                            contentPadding: EdgeInsets.zero,
                            title: Text(invStr(m['kind'], fallback: invStr(m['reason'])), style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700)),
                            subtitle: Text(invFormatDateTime(m['occurred_at'] ?? m['created_at']), style: const TextStyle(fontSize: 11)),
                            trailing: Text(
                              '${d >= 0 ? '+' : ''}${PosFormat.qty(d)}',
                              style: TextStyle(
                                fontWeight: FontWeight.w900,
                                color: d >= 0 ? PosTheme.emerald : PosTheme.rose,
                              ),
                            ),
                          );
                        }),
                    ],
                  ),
                ),
      footer: Row(
        mainAxisAlignment: MainAxisAlignment.end,
        children: [
          ElevatedButton(
            onPressed: () => Navigator.of(context).pop(),
            style: invPrimaryButtonStyle(),
            child: const Text('Close'),
          ),
        ],
      ),
    );
  }
}
