import 'package:flutter/material.dart';
import '../../../core/formatters.dart';
import '../../../core/models.dart';
import '../../../core/pos_toast.dart';
import '../../../core/theme.dart';
import '../../../data/pos_api_client.dart';
import '../../../widgets/pos_error_state.dart';
import '../../reports/widgets/pos_report_charts.dart';
import '../../reports/widgets/pos_report_shell.dart';
import '../pos_inventory_models.dart';
import '../widgets/pos_inventory_widgets.dart';

/// Module 1: Inventory Dashboard — Strict Web Console parity:
/// - 5 KPI cards: Items (SKUs), Low Stock, Out of Stock, Stock Value, Locations
/// - Stock Health Distribution & Stock Valuation by Category charts
/// - Needs Restocking + Recent Movements
/// - Smart Reorder Suggestions (All / Perishable (Class 1) / Non-Food (Class 2))
///   with Default Vendor dropdown & direct 1-click Create Draft PO (`status: 'draft'`)
class InventoryDashboardView extends StatefulWidget {
  final PosApiClient api;
  final PosUser user;
  final String storeId;
  final String storeName;
  final int locationCount;
  final ValueChanged<PosInventoryModule>? onNavigateModule;

  const InventoryDashboardView({
    super.key,
    required this.api,
    required this.user,
    required this.storeId,
    required this.storeName,
    this.locationCount = 1,
    this.onNavigateModule,
  });

  @override
  State<InventoryDashboardView> createState() => _InventoryDashboardViewState();
}

class _InventoryDashboardViewState extends State<InventoryDashboardView> {
  bool _loading = true;
  Object? _error;
  List<Map<String, dynamic>> _items = const [];
  int _totalSkus = 0;
  List<Map<String, dynamic>> _movements = const [];
  List<Map<String, dynamic>> _suggestions = const [];
  List<Map<String, dynamic>> _suppliers = const [];
  String _reorderClass = '';
  String _defaultVendorId = '';
  String? _creatingPoItemId;

  bool get _canManagePo => widget.user.can('purchases.manage');

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant InventoryDashboardView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.api != widget.api || oldWidget.storeId != widget.storeId) {
      _load();
    }
  }

  Future<void> _load() async {
    if (widget.storeId.isEmpty) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final results = await Future.wait<dynamic>([
        widget.api.fetchStoreItemsPaginated(widget.storeId, page: 1, perPage: 100),
        widget.api
            .fetchStoreStockMovements(widget.storeId, limit: 12)
            .catchError((_) => <Map<String, dynamic>>[]),
        widget.api
            .fetchReorderSuggestions(storeId: widget.storeId)
            .catchError((_) => <String, dynamic>{}),
        widget.api.fetchSuppliers().catchError((_) => <Map<String, dynamic>>[]),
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
      final movs = results[1] as List<Map<String, dynamic>>;
      final reorderMap = results[2] as Map<String, dynamic>;
      final sups = results[3] as List<Map<String, dynamic>>;

      setState(() {
        _items = pageRes.items;
        _totalSkus = pageRes.total > 0 ? pageRes.total : pageRes.items.length;
        _movements = movs;
        _suggestions = invList(reorderMap['suggestions']);
        _suppliers = sups;
        if (_defaultVendorId.isEmpty && sups.isNotEmpty) {
          _defaultVendorId = invStr(sups.first['id'], fallback: '');
        } else if (_defaultVendorId.isNotEmpty &&
            !sups.any((s) => invStr(s['id'], fallback: '') == _defaultVendorId)) {
          _defaultVendorId = sups.isNotEmpty ? invStr(sups.first['id'], fallback: '') : '';
        }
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

  Future<void> _createDraftPoDirect(Map<String, dynamic> sug) async {
    if (!_canManagePo) {
      PosToast.warning('You need purchases.manage permission to create Draft Purchase Orders.');
      return;
    }
    final storeItemId = invStr(sug['store_item_id'], fallback: '');
    final preferredVendor = invStr(sug['supplier_id'], fallback: '');
    final resolvedSupplier = preferredVendor.isNotEmpty ? preferredVendor : _defaultVendorId;
    if (resolvedSupplier.isEmpty) {
      PosToast.error(
        'Assign a preferred supplier or select a Default Vendor to generate a Draft PO.',
      );
      return;
    }
    final suggestedQty = invDouble(sug['suggested_qty']);
    if (suggestedQty <= 0) {
      PosToast.error('Suggested quantity is 0 (already at max stock cap).');
      return;
    }
    final isPerishable =
        invStr(sug['inventory_classification'], fallback: '') == 'company_perishable';

    setState(() => _creatingPoItemId = storeItemId);
    try {
      final res = await widget.api.createPurchaseOrder({
        'store_id': invStr(sug['store_id'], fallback: widget.storeId),
        'supplier_id': resolvedSupplier,
        'status': 'draft',
        'notes':
            'Auto-generated from Smart Reorder Suggestion (${isPerishable ? 'Perishable Shelf-Life Capped' : 'Min/Max Non-Food'})',
        'lines': [
          {
            'store_item_id': storeItemId,
            'qty': suggestedQty,
            'cost_paise': invInt(sug['estimated_unit_cost_paise']).clamp(0, 999999999),
          },
        ],
      });
      if (!mounted) return;
      final poNum = invStr(res['number'], fallback: '');
      PosToast.success(
        'Draft PO ${poNum.isNotEmpty ? '$poNum ' : ''}created for ${invStr(sug['name'])} (${PosFormat.qty(suggestedQty)} units).',
      );
      _load();
    } catch (e) {
      if (!mounted) return;
      PosToast.error(humanizePosError(e));
    } finally {
      if (mounted) setState(() => _creatingPoItemId = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_error != null && _items.isEmpty) {
      return PosErrorState(error: _error, onRetry: _load);
    }

    int healthyCount = 0;
    int lowCount = 0;
    int outCount = 0;
    int negativeCount = 0;
    int zeroCostCount = 0;
    int stockValuePaise = 0;
    final categoryValue = <String, int>{};
    final alertItems = <Map<String, dynamic>>[];

    for (final it in _items) {
      final onHand = invDouble(it['on_hand']);
      final reorder = invDouble(it['reorder_point']);
      final cost = invInt(it['cost_paise']);
      if (cost <= 0) zeroCostCount++;
      final linePaise = (onHand * cost).round();
      stockValuePaise += linePaise;

      if (onHand < -0.0001) {
        negativeCount++;
        outCount++;
        alertItems.add(it);
      } else if (onHand <= 0.0001) {
        outCount++;
        alertItems.add(it);
      } else if (reorder > 0 && onHand <= reorder) {
        lowCount++;
        alertItems.add(it);
      } else {
        healthyCount++;
      }

      final cat = invStr(it['category'], fallback: 'Uncategorized');
      categoryValue[cat] = (categoryValue[cat] ?? 0) + linePaise;
    }

    alertItems.sort((a, b) => invDouble(a['on_hand']).compareTo(invDouble(b['on_hand'])));
    final topCategories = categoryValue.entries.toList()
      ..sort((a, b) => b.value.compareTo(a.value));
    final categoryChartItems = topCategories
        .take(7)
        .map((e) => PosChartItem(label: e.key, value: e.value.toDouble()))
        .toList();

    final healthItems = <PosChartItem>[
      if (healthyCount > 0)
        PosChartItem(label: 'In Stock', value: healthyCount.toDouble(), color: PosTheme.emerald),
      if (lowCount > 0)
        PosChartItem(label: 'Low Stock', value: lowCount.toDouble(), color: PosTheme.amber),
      if (outCount > 0)
        PosChartItem(label: 'Out of Stock', value: outCount.toDouble(), color: PosTheme.rose),
    ];

    final filteredSuggestions = _reorderClass.isEmpty
        ? _suggestions
        : _suggestions
            .where((s) => invStr(s['inventory_classification'], fallback: '') == _reorderClass)
            .toList();

    final validVendorId = _suppliers.any((s) => invStr(s['id'], fallback: '') == _defaultVendorId)
        ? _defaultVendorId
        : (_suppliers.isNotEmpty ? invStr(_suppliers.first['id'], fallback: '') : '');

    return RefreshIndicator(
      onRefresh: _load,
      child: SingleChildScrollView(
        key: const ValueKey('inv-dashboard-view'),
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            InvModuleHeader(
              eyebrow: 'INVENTORY & PROCUREMENT / DASHBOARD',
              title: 'Inventory',
              subtitle:
                  'Stock health, cost-based valuation analytics, restock alerts, and real-time movements for ${widget.storeName}.',
              loading: _loading,
              onRefresh: _load,
              actions: [
                if (widget.onNavigateModule != null)
                  ElevatedButton.icon(
                    onPressed: () => widget.onNavigateModule!(PosInventoryModule.stockLevels),
                    icon: const Icon(Icons.inventory_2_outlined, size: 15),
                    label: const Text('Manage Stock'),
                    style: invPrimaryButtonStyle(),
                  ),
              ],
            ),
            const SizedBox(height: 14),

            // 5 Web Console KPI Cards
            PosKpiGrid(
              tiles: [
                PosKpiTile(
                  label: 'Items (SKUs)',
                  value: '$_totalSkus',
                  subtitle: widget.storeName,
                  icon: Icons.inventory_2_outlined,
                  tone: PosKpiTone.sky,
                ),
                PosKpiTile(
                  label: 'Low Stock',
                  value: '$lowCount',
                  subtitle: 'At or below reorder pt',
                  icon: Icons.warning_amber_rounded,
                  tone: lowCount > 0 ? PosKpiTone.amber : PosKpiTone.emerald,
                ),
                PosKpiTile(
                  label: 'Out of Stock',
                  value: '$outCount',
                  subtitle: negativeCount > 0
                      ? '$negativeCount negative — reconcile'
                      : '${_suggestions.length} reorder suggestions',
                  icon: Icons.remove_shopping_cart_outlined,
                  tone: outCount > 0 ? PosKpiTone.rose : PosKpiTone.emerald,
                ),
                PosKpiTile(
                  label: 'Stock Value',
                  value: PosFormat.inr(stockValuePaise),
                  subtitle: zeroCostCount > 0
                      ? '$zeroCostCount item(s) at ₹0 unit cost'
                      : 'Based on unit cost price',
                  icon: Icons.account_balance_wallet_outlined,
                  tone: stockValuePaise < 0 ? PosKpiTone.rose : PosKpiTone.emerald,
                ),
                PosKpiTile(
                  label: 'Locations',
                  value: '${widget.locationCount}',
                  subtitle: 'Stores & warehouses',
                  icon: Icons.warehouse_outlined,
                  tone: PosKpiTone.violet,
                ),
              ],
            ),
            const SizedBox(height: 14),

            // Stock Health Distribution + Stock Valuation by Category
            PosReportTwoCol(
              leftFlex: 5,
              rightFlex: 7,
              left: PosDonutChart(
                title: 'Stock Health Distribution',
                subtitle: 'Live breakdown of healthy, low-stock, and out-of-stock SKUs',
                items: healthItems,
                formatValue: (v) => '${v.round()} SKUs',
                emptyLabel: 'No tracked SKUs for this location yet.',
              ),
              right: PosBarChart(
                title: 'Stock Valuation by Category',
                subtitle: 'Top retail categories ranked by cost-price inventory value (₹)',
                items: categoryChartItems,
                emptyLabel: 'Add opening stock or receive a PO to visualize category valuation.',
              ),
            ),
            const SizedBox(height: 14),

            // Smart Reorder Suggestions (Web-exact table on desktop/tablet, full-width cards on mobile)
            InvSectionCard(
              title: 'Smart Reorder Suggestions (${filteredSuggestions.length})',
              subtitle:
                  'Shelf-life safety-capped for Perishables (Class 1) and Min/Max stock-capped for Non-Food (Class 2).',
              trailing: Wrap(
                spacing: 6,
                runSpacing: 6,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  InvTabChip(
                    label: 'All',
                    count: _suggestions.length,
                    active: _reorderClass.isEmpty,
                    onTap: () => setState(() => _reorderClass = ''),
                  ),
                  InvTabChip(
                    label: 'Perishable (Class 1)',
                    active: _reorderClass == 'company_perishable',
                    accent: PosTheme.emerald,
                    onTap: () => setState(() => _reorderClass = 'company_perishable'),
                  ),
                  InvTabChip(
                    label: 'Non-Food (Class 2)',
                    active: _reorderClass == 'company_non_food',
                    accent: PosTheme.sky,
                    onTap: () => setState(() => _reorderClass = 'company_non_food'),
                  ),
                  if (_suppliers.isNotEmpty)
                    PosReportFilterDropdown<String>(
                      value: validVendorId,
                      items: _suppliers
                          .map((sup) => DropdownMenuItem<String>(
                                value: invStr(sup['id'], fallback: ''),
                                child: Text(
                                  'Default Vendor: ${invStr(sup['name'])}',
                                  overflow: TextOverflow.ellipsis,
                                ),
                              ))
                          .toList(),
                      onChanged: (v) {
                        if (v != null) setState(() => _defaultVendorId = v);
                      },
                    ),
                ],
              ),
              padding: EdgeInsets.zero,
              child: _loading && _suggestions.isEmpty
                  ? const Padding(
                      padding: EdgeInsets.all(24),
                      child: Center(child: CircularProgressIndicator()),
                    )
                  : filteredSuggestions.isEmpty
                      ? const Padding(
                          padding: EdgeInsets.all(16),
                          child: PosEmptyState(
                            compact: true,
                            icon: Icons.check_circle_outline_rounded,
                            title: 'All stocked up',
                            subtitle: 'No items currently below their Min / Reorder level in this view.',
                          ),
                        )
                      : LayoutBuilder(
                          builder: (ctx, box) {
                            final visible = filteredSuggestions.take(12).toList();
                            if (box.maxWidth < 680) {
                              return Padding(
                                padding: const EdgeInsets.all(14),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.stretch,
                                  children: visible.map(_buildMobileSuggestionCard).toList(),
                                ),
                              );
                            }
                            return InvFullWidthDataTable(
                              minTableWidth: 780,
                              columns: const [
                                DataColumn(label: Text('PRODUCT')),
                                DataColumn(label: Text('ON HAND'), numeric: true),
                                DataColumn(label: Text('MIN / MAX'), numeric: true),
                                DataColumn(label: Text('SUGGESTED QTY'), numeric: true),
                                DataColumn(label: Text('EST. COST'), numeric: true),
                                DataColumn(label: Text('ACTION')),
                              ],
                              rows: visible.map(_buildDesktopSuggestionRow).toList(),
                            );
                          },
                        ),
            ),
            const SizedBox(height: 14),

            // Needs Restocking + Recent Movements
            PosReportTwoCol(
              left: InvSectionCard(
                title: 'Needs Restocking (${alertItems.length})',
                trailing: widget.onNavigateModule != null
                    ? TextButton(
                        onPressed: () =>
                            widget.onNavigateModule!(PosInventoryModule.stockLevels),
                        style: invTextButtonStyle(),
                        child: const Text('View all'),
                      )
                    : null,
                child: alertItems.isEmpty
                    ? const PosEmptyState(
                        compact: true,
                        icon: Icons.verified_outlined,
                        title: 'Everything is above its reorder level',
                        subtitle: 'All tracked inventory is healthy.',
                      )
                    : Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: alertItems.take(6).map((it) {
                          final onHand = invDouble(it['on_hand']);
                          final reorder = invDouble(it['reorder_point']);
                          final isOut = onHand <= 0.0001;
                          final unit = invStr(it['unit_short'], fallback: 'pcs');
                          return ListTile(
                            dense: true,
                            contentPadding: EdgeInsets.zero,
                            title: Text(
                              invStr(it['name']),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700),
                            ),
                            subtitle: Text(
                              'SKU ${invStr(it['sku'])} · Reorder at ${PosFormat.qty(reorder)} $unit',
                              style: TextStyle(fontSize: 11.5, color: PosTheme.mutedInkOf(context)),
                            ),
                            trailing: InvStatusPill(
                              label: isOut
                                  ? (onHand < 0 ? 'Negative (${PosFormat.qty(onHand)})' : 'Out of Stock')
                                  : '${PosFormat.qty(onHand)} $unit',
                              color: isOut ? PosTheme.rose : PosTheme.amber,
                            ),
                          );
                        }).toList(),
                      ),
              ),
              right: InvSectionCard(
                title: 'Recent Movements (${_movements.length})',
                trailing: widget.onNavigateModule != null
                    ? TextButton(
                        onPressed: () =>
                            widget.onNavigateModule!(PosInventoryModule.stockMovements),
                        style: invTextButtonStyle(),
                        child: const Text('View all'),
                      )
                    : null,
                child: _movements.isEmpty
                    ? const PosEmptyState(
                        compact: true,
                        icon: Icons.swap_vert_rounded,
                        title: 'No recent movements',
                        subtitle: 'Sales, GRNs, transfers and adjustments appear here.',
                      )
                    : Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: _movements.take(6).map((m) {
                          final delta = invDouble(m['qty_delta']);
                          final pos = delta >= 0;
                          return ListTile(
                            dense: true,
                            contentPadding: EdgeInsets.zero,
                            title: Text(
                              invStr(m['item_name'], fallback: invStr(m['sku'])),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700),
                            ),
                            subtitle: Text(
                              '${invStr(m['kind'], fallback: invStr(m['reason']))} · ${invFormatDateTime(m['occurred_at'] ?? m['created_at'])}',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(fontSize: 11, color: PosTheme.mutedInkOf(context)),
                            ),
                            trailing: Text(
                              '${pos ? '+' : ''}${PosFormat.qty(delta)}',
                              style: TextStyle(
                                fontSize: 13,
                                fontWeight: FontWeight.w900,
                                color: pos ? PosTheme.emerald : PosTheme.rose,
                              ),
                            ),
                          );
                        }).toList(),
                      ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  DataRow _buildDesktopSuggestionRow(Map<String, dynamic> s) {
    final isPerishable =
        invStr(s['inventory_classification'], fallback: '') == 'company_perishable';
    final capApplied = s['shelf_life_cap_applied'] == true;
    final storeItemId = invStr(s['store_item_id'], fallback: '');
    final creating = _creatingPoItemId == storeItemId;
    final suggestedQty = invDouble(s['suggested_qty']);
    final minVal = invDouble(s['reorder_point']);
    final maxVal = s['max_stock'] != null ? invDouble(s['max_stock']) : null;
    final onHandVal = s['available'] != null ? invDouble(s['available']) : invDouble(s['on_hand']);

    return DataRow(
      cells: [
        DataCell(
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 6),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 280),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                mainAxisAlignment: MainAxisAlignment.center,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                Text(
                  invStr(s['name']),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 2),
                Wrap(
                  spacing: 6,
                  runSpacing: 2,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    Text(
                      invStr(s['sku']),
                      style: TextStyle(
                        fontSize: 10.5,
                        fontFamily: 'monospace',
                        color: PosTheme.mutedInkOf(context),
                      ),
                    ),
                    InvStatusPill(
                      label: isPerishable ? 'Perishable (Class 1)' : 'Non-Food (Class 2)',
                      color: isPerishable ? PosTheme.emerald : PosTheme.sky,
                    ),
                    if (capApplied)
                      const Text(
                        'Shelf-life capped',
                        style: TextStyle(
                          fontSize: 10,
                          fontWeight: FontWeight.w700,
                          color: PosTheme.amber,
                        ),
                      ),
                  ],
                ),
              ],
            ),
          ),
        ),
        ),
        DataCell(
          Text(
            PosFormat.qty(onHandVal),
            style: TextStyle(
              fontWeight: FontWeight.w800,
              color: onHandVal <= 0 ? PosTheme.rose : PosTheme.inkOf(context),
            ),
          ),
        ),
        DataCell(
          Text(
            '${PosFormat.qty(minVal)} / ${maxVal != null && maxVal > 0 ? PosFormat.qty(maxVal) : '—'}',
            style: TextStyle(fontSize: 12, color: PosTheme.mutedInkOf(context)),
          ),
        ),
        DataCell(
          Text(
            PosFormat.qty(suggestedQty),
            style: const TextStyle(fontWeight: FontWeight.w900),
          ),
        ),
        DataCell(
          Column(
            mainAxisAlignment: MainAxisAlignment.center,
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Text(
                PosFormat.inr(invInt(s['estimated_total_paise'])),
                style: const TextStyle(fontWeight: FontWeight.w800),
              ),
              Text(
                invStr(s['supplier_name'], fallback: 'Default vendor'),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: 10.5, color: PosTheme.mutedInkOf(context)),
              ),
            ],
          ),
        ),
        DataCell(
          _canManagePo
              ? ElevatedButton.icon(
                  key: ValueKey('reorder-create-po-${invStr(s['sku'], fallback: '')}'),
                  onPressed: creating || suggestedQty <= 0 ? null : () => _createDraftPoDirect(s),
                  icon: creating
                      ? const SizedBox(
                          width: 13,
                          height: 13,
                          child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                        )
                      : const Icon(Icons.add_shopping_cart_rounded, size: 14),
                  label: Text(creating ? 'Creating...' : 'Create Draft PO'),
                  style: invPrimaryButtonStyle(),
                )
              : Text(
                  'View only',
                  style: TextStyle(fontSize: 11, color: PosTheme.mutedInkOf(context)),
                ),
        ),
      ],
    );
  }

  Widget _buildMobileSuggestionCard(Map<String, dynamic> s) {
    final isPerishable =
        invStr(s['inventory_classification'], fallback: '') == 'company_perishable';
    final capApplied = s['shelf_life_cap_applied'] == true;
    final storeItemId = invStr(s['store_item_id'], fallback: '');
    final creating = _creatingPoItemId == storeItemId;
    final suggestedQty = invDouble(s['suggested_qty']);
    final minVal = invDouble(s['reorder_point']);
    final maxVal = s['max_stock'] != null ? invDouble(s['max_stock']) : null;
    final onHandVal = s['available'] != null ? invDouble(s['available']) : invDouble(s['on_hand']);

    return Container(
      margin: const EdgeInsets.only(bottom: 10),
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
                  invStr(s['name']),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 13.5,
                    fontWeight: FontWeight.w800,
                    color: PosTheme.inkOf(context),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              InvStatusPill(
                label: isPerishable ? 'Perishable (Class 1)' : 'Non-Food (Class 2)',
                color: isPerishable ? PosTheme.emerald : PosTheme.sky,
              ),
            ],
          ),
          const SizedBox(height: 4),
          Text(
            'SKU ${invStr(s['sku'])} · On hand: ${PosFormat.qty(onHandVal)} · Min/Max: ${PosFormat.qty(minVal)} / ${maxVal != null && maxVal > 0 ? PosFormat.qty(maxVal) : '—'}',
            style: TextStyle(fontSize: 11.5, color: PosTheme.mutedInkOf(context)),
          ),
          if (capApplied)
            const Padding(
              padding: EdgeInsets.only(top: 3),
              child: Text(
                'Shelf-life safety cap applied to prevent perishable spoilage.',
                style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: PosTheme.amber),
              ),
            ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 10,
            runSpacing: 8,
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Order ${PosFormat.qty(suggestedQty)} units · ${PosFormat.inr(invInt(s['estimated_total_paise']))}',
                    style: TextStyle(
                      fontSize: 12.5,
                      fontWeight: FontWeight.w800,
                      color: PosTheme.inkOf(context),
                    ),
                  ),
                  Text(
                    'Vendor: ${invStr(s['supplier_name'], fallback: 'Default vendor')}',
                    style: TextStyle(fontSize: 11, color: PosTheme.mutedInkOf(context)),
                  ),
                ],
              ),
              if (_canManagePo)
                ElevatedButton.icon(
                  key: ValueKey('reorder-create-po-${invStr(s['sku'], fallback: '')}'),
                  onPressed: creating || suggestedQty <= 0 ? null : () => _createDraftPoDirect(s),
                  icon: creating
                      ? const SizedBox(
                          width: 13,
                          height: 13,
                          child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                        )
                      : const Icon(Icons.add_shopping_cart_rounded, size: 14),
                  label: Text(creating ? 'Creating...' : 'Create Draft PO'),
                  style: invPrimaryButtonStyle(),
                ),
            ],
          ),
        ],
      ),
    );
  }
}
