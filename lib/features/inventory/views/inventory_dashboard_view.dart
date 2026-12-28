import 'package:flutter/material.dart';
import '../../../core/formatters.dart';
import '../../../core/models.dart';
import '../../../core/pos_modal.dart';
import '../../../core/pos_toast.dart';
import '../../../core/theme.dart';
import '../../../data/pos_api_client.dart';
import '../../../widgets/pos_error_state.dart';
import '../../reports/widgets/pos_report_shell.dart';
import '../pos_inventory_models.dart';
import '../widgets/pos_inventory_widgets.dart';

/// Module 1: Inventory Dashboard — Stock KPIs, Low/Out-of-Stock summary,
/// Recent Movements preview, and Perishable & Non-Food Reorder Suggestions
/// with 1-click Create PO modal (`purchases.manage`).
class InventoryDashboardView extends StatefulWidget {
  final PosApiClient api;
  final PosUser user;
  final String storeId;
  final String storeName;
  final ValueChanged<PosInventoryModule>? onNavigateModule;

  const InventoryDashboardView({
    super.key,
    required this.api,
    required this.user,
    required this.storeId,
    required this.storeName,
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
            .fetchStoreStockMovements(widget.storeId, limit: 10)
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

  Future<void> _openCreatePoFromSuggestion(Map<String, dynamic> sug) async {
    if (!_canManagePo) {
      PosToast.warning('You need purchases.manage permission to create Purchase Orders.');
      return;
    }
    final suggestedSupplierId = invStr(sug['supplier_id'], fallback: '');
    String selectedSupplierId = _suppliers.any((s) => invStr(s['id'], fallback: '') == suggestedSupplierId)
        ? suggestedSupplierId
        : (_suppliers.isNotEmpty ? invStr(_suppliers.first['id'], fallback: '') : '');

    final qtyCtrl = TextEditingController(
      text: PosFormat.qty(invDouble(sug['suggested_qty']).clamp(1, 999999)),
    );
    final costCtrl = TextEditingController(
      text: (invInt(sug['estimated_unit_cost_paise']) / 100.0).toStringAsFixed(2),
    );
    final notesCtrl = TextEditingController(
      text: 'Auto-reorder from Inventory Dashboard (${invStr(sug['sku'])})',
    );
    String status = 'ordered';
    bool saving = false;
    String? err;

    try {
      final created = await PosModal.show<bool>(
        context: context,
        builder: (ctx) => StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: '1-CLICK REORDER PURCHASE ORDER',
            title: invStr(sug['name']),
            subtitle: 'SKU ${invStr(sug['sku'])} · Deliver to ${widget.storeName}',
            icon: Icons.shopping_cart_checkout_rounded,
            maxWidth: 480,
            maxHeight: 540,
            onClose: saving ? null : () => Navigator.of(ctx).pop(false),
            body: SingleChildScrollView(
              padding: const EdgeInsets.all(18),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (_suppliers.isEmpty)
                    const PosErrorBanner(
                      tone: PosErrorTone.warning,
                      message: 'No suppliers found yet. Add a supplier first in Suppliers Directory.',
                    )
                  else
                    DropdownButtonFormField<String>(
                      isExpanded: true,
                      initialValue: selectedSupplierId.isEmpty ? null : selectedSupplierId,
                      decoration: const InputDecoration(labelText: 'Supplier *'),
                      items: _suppliers
                          .map((s) => DropdownMenuItem<String>(
                                value: invStr(s['id'], fallback: ''),
                                child: Text(invStr(s['name'])),
                              ))
                          .toList(),
                      onChanged: (v) => setModal(() => selectedSupplierId = v ?? ''),
                    ),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: qtyCtrl,
                          keyboardType: const TextInputType.numberWithOptions(decimal: true),
                          decoration: const InputDecoration(labelText: 'Order Qty *'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: costCtrl,
                          keyboardType: const TextInputType.numberWithOptions(decimal: true),
                          decoration: const InputDecoration(
                            labelText: 'Unit Cost (₹) *',
                            prefixText: '₹ ',
                          ),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  DropdownButtonFormField<String>(
                    isExpanded: true,
                    initialValue: status,
                    decoration: const InputDecoration(labelText: 'Initial PO Status'),
                    items: const [
                      DropdownMenuItem(value: 'draft', child: Text('Draft')),
                      DropdownMenuItem(value: 'ordered', child: Text('Ordered')),
                      DropdownMenuItem(value: 'sent', child: Text('Sent to Supplier')),
                    ],
                    onChanged: (v) => setModal(() => status = v ?? 'ordered'),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: notesCtrl,
                    maxLines: 2,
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
                TextButton(
                  onPressed: saving ? null : () => Navigator.of(ctx).pop(false),
                  child: const Text('Cancel'),
                ),
                const SizedBox(width: 8),
                ElevatedButton.icon(
                  onPressed: saving || selectedSupplierId.isEmpty
                      ? null
                      : () async {
                          final qty = double.tryParse(qtyCtrl.text.trim()) ?? 0;
                          if (qty <= 0) {
                            setModal(() => err = 'Enter a valid order quantity greater than 0.');
                            return;
                          }
                          final costPaise = invPaiseFromRupees(costCtrl.text);
                          setModal(() {
                            saving = true;
                            err = null;
                          });
                          try {
                            await widget.api.createPurchaseOrder({
                              'store_id': invStr(sug['store_id'], fallback: widget.storeId),
                              'supplier_id': selectedSupplierId,
                              'status': status,
                              'notes': notesCtrl.text.trim(),
                              'lines': [
                                {
                                  'store_item_id': invStr(sug['store_item_id'], fallback: ''),
                                  'qty': qty,
                                  'cost_paise': costPaise,
                                },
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
                  icon: saving
                      ? const SizedBox(
                          width: 14,
                          height: 14,
                          child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                        )
                      : const Icon(Icons.check_rounded, size: 16),
                  label: Text(saving ? 'Creating...' : 'Create PO'),
                ),
              ],
            ),
          ),
        ),
      );
      if (created == true) {
        PosToast.success('Purchase Order created for ${invStr(sug['name'])}.');
        _load();
      }
    } finally {
      qtyCtrl.dispose();
      costCtrl.dispose();
      notesCtrl.dispose();
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_error != null && _items.isEmpty) {
      return PosErrorState(error: _error, onRetry: _load);
    }

    int lowCount = 0;
    int outCount = 0;
    int stockValuePaise = 0;
    final alertItems = <Map<String, dynamic>>[];

    for (final it in _items) {
      final onHand = invDouble(it['on_hand']);
      final reorder = invDouble(it['reorder_point']);
      final cost = invInt(it['cost_paise']);
      if (onHand > 0) {
        stockValuePaise += (onHand * cost).round();
      }
      if (onHand <= 0.0001) {
        outCount++;
        alertItems.add(it);
      } else if (reorder > 0 && onHand <= reorder) {
        lowCount++;
        alertItems.add(it);
      }
    }

    final filteredSuggestions = _reorderClass.isEmpty
        ? _suggestions
        : _suggestions
            .where((s) => invStr(s['inventory_classification'], fallback: '') == _reorderClass)
            .toList();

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
              title: 'Inventory Overview',
              subtitle: 'Live stock health, movements & smart reorder queue for ${widget.storeName}',
              loading: _loading,
              onRefresh: _load,
              actions: [
                if (widget.onNavigateModule != null) ...[
                  OutlinedButton.icon(
                    onPressed: () => widget.onNavigateModule!(PosInventoryModule.stockLevels),
                    icon: const Icon(Icons.inventory_2_outlined, size: 15),
                    label: const Text('Stock Levels', style: TextStyle(fontSize: 12)),
                  ),
                  if (widget.user.can('inventory.adjust'))
                    ElevatedButton.icon(
                      onPressed: () => widget.onNavigateModule!(PosInventoryModule.cycleCounts),
                      icon: const Icon(Icons.qr_code_scanner_rounded, size: 15),
                      label: const Text('Cycle Count', style: TextStyle(fontSize: 12)),
                    ),
                ],
              ],
            ),
            const SizedBox(height: 14),
            PosKpiGrid(
              tiles: [
                PosKpiTile(
                  label: 'Active SKUs',
                  value: '$_totalSkus',
                  subtitle: widget.storeName,
                  icon: Icons.inventory_2_outlined,
                  tone: PosKpiTone.violet,
                ),
                PosKpiTile(
                  label: 'Stock Cost Value',
                  value: PosFormat.inr(stockValuePaise),
                  subtitle: 'Sampled ${_items.length} SKUs',
                  icon: Icons.account_balance_wallet_outlined,
                  tone: PosKpiTone.emerald,
                ),
                PosKpiTile(
                  label: 'Low Stock Alerts',
                  value: '$lowCount',
                  subtitle: 'At or below reorder pt',
                  icon: Icons.trending_down_rounded,
                  tone: lowCount > 0 ? PosKpiTone.amber : PosKpiTone.emerald,
                ),
                PosKpiTile(
                  label: 'Out / Negative Stock',
                  value: '$outCount',
                  subtitle: '${_suggestions.length} reorder suggestions',
                  icon: Icons.warning_amber_rounded,
                  tone: outCount > 0 ? PosKpiTone.rose : PosKpiTone.sky,
                ),
              ],
            ),
            const SizedBox(height: 14),

            // Reorder Suggestions (Perishable + Non-Food) with 1-Click Create PO
            InvSectionCard(
              title: 'Smart Reorder Suggestions (${filteredSuggestions.length})',
              subtitle: 'Auto-calculated using reorder point, max stock & perishable shelf-life caps',
              trailing: Wrap(
                spacing: 6,
                runSpacing: 6,
                children: [
                  InvTabChip(
                    label: 'All',
                    count: _suggestions.length,
                    active: _reorderClass.isEmpty,
                    onTap: () => setState(() => _reorderClass = ''),
                  ),
                  InvTabChip(
                    label: 'Perishable',
                    active: _reorderClass == 'company_perishable',
                    accent: PosTheme.emerald,
                    onTap: () => setState(() => _reorderClass = 'company_perishable'),
                  ),
                  InvTabChip(
                    label: 'Non-Food',
                    active: _reorderClass == 'company_non_food',
                    accent: PosTheme.sky,
                    onTap: () => setState(() => _reorderClass = 'company_non_food'),
                  ),
                ],
              ),
              child: _loading && _suggestions.isEmpty
                  ? const Padding(
                      padding: EdgeInsets.all(24),
                      child: Center(child: CircularProgressIndicator()),
                    )
                  : filteredSuggestions.isEmpty
                      ? const PosEmptyState(
                          compact: true,
                          icon: Icons.check_circle_outline_rounded,
                          title: 'All stocked up',
                          subtitle: 'No SKUs currently breach their reorder point in this class.',
                        )
                      : Column(
                          children: filteredSuggestions.take(12).map((s) {
                            final isPerishable =
                                invStr(s['inventory_classification'], fallback: '') ==
                                    'company_perishable';
                            final capApplied = s['shelf_life_cap_applied'] == true;
                            return Container(
                              margin: const EdgeInsets.only(bottom: 8),
                              padding: const EdgeInsets.all(12),
                              decoration: BoxDecoration(
                                color: PosTheme.mutedSurfaceOf(context),
                                borderRadius: BorderRadius.circular(13),
                                border: Border.all(color: PosTheme.borderOf(context)),
                              ),
                              child: Wrap(
                                spacing: 12,
                                runSpacing: 8,
                                alignment: WrapAlignment.spaceBetween,
                                crossAxisAlignment: WrapCrossAlignment.center,
                                children: [
                                  ConstrainedBox(
                                    constraints: const BoxConstraints(maxWidth: 420),
                                    child: Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Row(
                                          children: [
                                            Flexible(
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
                                              label: isPerishable ? 'Perishable' : 'Non-Food',
                                              color: isPerishable ? PosTheme.emerald : PosTheme.sky,
                                            ),
                                          ],
                                        ),
                                        const SizedBox(height: 3),
                                        Text(
                                          'SKU ${invStr(s['sku'])} · On hand: ${PosFormat.qty(invDouble(s['on_hand']))} · Reorder pt: ${PosFormat.qty(invDouble(s['reorder_point']))} · Supplier: ${invStr(s['supplier_name'], fallback: 'Unassigned')}',
                                          style: TextStyle(
                                            fontSize: 11.5,
                                            color: PosTheme.mutedInkOf(context),
                                          ),
                                        ),
                                        if (capApplied)
                                          const Padding(
                                            padding: EdgeInsets.only(top: 3),
                                            child: Text(
                                              'Shelf-life safety cap applied to prevent perishable spoilage.',
                                              style: TextStyle(
                                                fontSize: 11,
                                                fontWeight: FontWeight.w700,
                                                color: PosTheme.emerald,
                                              ),
                                            ),
                                          ),
                                      ],
                                    ),
                                  ),
                                  Row(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Column(
                                        crossAxisAlignment: CrossAxisAlignment.end,
                                        children: [
                                          Text(
                                            'Order ${PosFormat.qty(invDouble(s['suggested_qty']))} units',
                                            style: TextStyle(
                                              fontSize: 12.5,
                                              fontWeight: FontWeight.w800,
                                              color: PosTheme.inkOf(context),
                                            ),
                                          ),
                                          Text(
                                            'Est. ${PosFormat.inr(invInt(s['estimated_total_paise']))}',
                                            style: TextStyle(
                                              fontSize: 11,
                                              color: PosTheme.mutedInkOf(context),
                                            ),
                                          ),
                                        ],
                                      ),
                                      if (_canManagePo) ...[
                                        const SizedBox(width: 10),
                                        ElevatedButton.icon(
                                          key: ValueKey('reorder-create-po-${invStr(s['sku'], fallback: '')}'),
                                          onPressed: () => _openCreatePoFromSuggestion(s),
                                          icon: const Icon(Icons.add_shopping_cart_rounded, size: 15),
                                          label: const Text('Create PO', style: TextStyle(fontSize: 12)),
                                          style: ElevatedButton.styleFrom(
                                            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                                          ),
                                        ),
                                      ],
                                    ],
                                  ),
                                ],
                              ),
                            );
                          }).toList(),
                        ),
            ),
            const SizedBox(height: 14),

            // Low/Out Watchlist + Recent Movements
            LayoutBuilder(
              builder: (ctx, box) {
                final wide = box.maxWidth >= 820;
                final watchlistCard = InvSectionCard(
                  title: 'Low & Out-of-Stock Watchlist (${alertItems.length})',
                  trailing: widget.onNavigateModule != null
                      ? TextButton(
                          onPressed: () => widget.onNavigateModule!(PosInventoryModule.stockLevels),
                          child: const Text('View all'),
                        )
                      : null,
                  child: alertItems.isEmpty
                      ? const PosEmptyState(
                          compact: true,
                          icon: Icons.verified_outlined,
                          title: 'No low or out-of-stock SKUs',
                          subtitle: 'All tracked inventory is healthy.',
                        )
                      : Column(
                          children: alertItems.take(8).map((it) {
                            final onHand = invDouble(it['on_hand']);
                            final reorder = invDouble(it['reorder_point']);
                            final isOut = onHand <= 0.0001;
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
                                'SKU ${invStr(it['sku'])} · Reorder at ${PosFormat.qty(reorder)}',
                                style: TextStyle(fontSize: 11.5, color: PosTheme.mutedInkOf(context)),
                              ),
                              trailing: InvStatusPill(
                                label: isOut
                                    ? (onHand < 0 ? 'Neg (${PosFormat.qty(onHand)})' : 'Out of Stock')
                                    : '${PosFormat.qty(onHand)} left',
                                color: isOut ? PosTheme.rose : PosTheme.amber,
                              ),
                            );
                          }).toList(),
                        ),
                );

                final movementsCard = InvSectionCard(
                  title: 'Recent Stock Movements (${_movements.length})',
                  trailing: widget.onNavigateModule != null
                      ? TextButton(
                          onPressed: () => widget.onNavigateModule!(PosInventoryModule.stockMovements),
                          child: const Text('Full ledger'),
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
                          children: _movements.take(8).map((m) {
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
                );

                if (!wide) {
                  return Column(
                    children: [
                      watchlistCard,
                      const SizedBox(height: 14),
                      movementsCard,
                    ],
                  );
                }
                return Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(child: watchlistCard),
                    const SizedBox(width: 14),
                    Expanded(child: movementsCard),
                  ],
                );
              },
            ),
          ],
        ),
      ),
    );
  }
}
