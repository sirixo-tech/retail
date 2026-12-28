import 'package:flutter/material.dart';
import '../../../core/formatters.dart';
import '../../../core/models.dart';
import '../../../core/pos_modal.dart';
import '../../../core/pos_toast.dart';
import '../../../core/theme.dart';
import '../../../data/pos_api_client.dart';
import '../../../services/report_export_service.dart';
import '../../../widgets/pos_error_state.dart';
import '../../pos/barcode_scanner_sheet.dart';
import '../../reports/widgets/pos_report_shell.dart';
import '../pos_inventory_models.dart';
import '../widgets/pos_inventory_widgets.dart';

/// Module 10: Purchase Orders & GRN — PO list + KPIs, Create/Edit PO modal
/// (with barcode lookup), Notify Supplier, Status Advance, Record Payment,
/// Receive Goods (GRN) modal (batch/mfg/expiry/received qty), QR-Scan GRN
/// lookup, PO & GRN PDF downloads, and 3-Way Match Invoices list/add.
class PurchaseOrdersView extends StatefulWidget {
  final PosApiClient api;
  final PosUser user;
  final String storeId;
  final String storeName;
  final List<PosStore> locations;

  const PurchaseOrdersView({
    super.key,
    required this.api,
    required this.user,
    required this.storeId,
    required this.storeName,
    required this.locations,
  });

  @override
  State<PurchaseOrdersView> createState() => _PurchaseOrdersViewState();
}

class _PurchaseOrdersViewState extends State<PurchaseOrdersView> {
  static const List<(String, String)> _statuses = [
    ('all', 'All'),
    ('draft', 'Draft'),
    ('ordered', 'Ordered'),
    ('sent', 'Sent'),
    ('partially_received', 'Partial GRN'),
    ('fully_received', 'Received'),
    ('closed', 'Closed'),
    ('cancelled', 'Cancelled'),
  ];

  final TextEditingController _searchCtrl = TextEditingController();
  bool _loading = true;
  Object? _error;
  String _status = 'all';
  List<Map<String, dynamic>> _purchases = const [];
  List<Map<String, dynamic>> _suppliers = const [];
  List<Map<String, dynamic>> _deliveryLocations = const [];

  bool get _canManage => widget.user.can('purchases.manage');
  bool get _canGrn => widget.user.canAny(const ['purchases.create_grn', 'purchases.manage']);

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant PurchaseOrdersView oldWidget) {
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
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final results = await Future.wait<dynamic>([
        widget.api.fetchPurchases(
          status: _status,
          q: _searchCtrl.text.trim(),
        ),
        widget.api.fetchSuppliers().catchError((_) => <Map<String, dynamic>>[]),
        widget.api
            .fetchProcurementDeliveryLocations()
            .catchError((_) => <String, dynamic>{}),
      ]);
      if (!mounted) return;
      final poRes = results[0] as Map<String, dynamic>;
      final sups = results[1] as List<Map<String, dynamic>>;
      final deliv = results[2] as Map<String, dynamic>;
      final delivLocs = invList(deliv['locations']);
      setState(() {
        _purchases = invList(poRes['items']);
        _suppliers = sups;
        _deliveryLocations = delivLocs.isNotEmpty
            ? delivLocs
            : widget.locations
                .map((l) => {'id': l.id, 'name': l.name, 'location_role': l.locationRole})
                .toList();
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

  Future<void> _openCreateOrEditPoModal({Map<String, dynamic>? existing}) async {
    final isEdit = existing != null;
    String storeId = invStr(existing?['store_id'], fallback: '');
    if (storeId.isEmpty ||
        !_deliveryLocations.any((l) => invStr(l['id'], fallback: '') == storeId)) {
      storeId = _deliveryLocations.isNotEmpty
          ? invStr(_deliveryLocations.first['id'], fallback: widget.storeId)
          : widget.storeId;
    }
    String supplierId = invStr(existing?['supplier_id'], fallback: '');
    if (supplierId.isEmpty && _suppliers.isNotEmpty) {
      supplierId = invStr(_suppliers.first['id'], fallback: '');
    }
    String status = invStr(existing?['status'], fallback: 'ordered');
    if (!['draft', 'ordered', 'sent', 'pending'].contains(status)) {
      status = 'ordered';
    }
    final notesCtrl = TextEditingController(text: invStr(existing?['notes'], fallback: ''));
    final refCtrl = TextEditingController(text: invStr(existing?['order_reference'], fallback: ''));
    final lines = <Map<String, dynamic>>[];

    if (isEdit) {
      for (final ln in invList(existing['lines'])) {
        lines.add({
          'store_item_id': invStr(ln['store_item_id'], fallback: ''),
          'name': invStr(ln['item_name'], fallback: invStr(ln['sku'])),
          'sku': invStr(ln['sku'], fallback: ''),
          'qty': invDouble(ln['qty']),
          'cost_paise': invInt(ln['cost_paise'] ?? ln['unit_cost_paise']),
          'tax_bps': invInt(ln['tax_bps']),
        });
      }
    }

    List<Map<String, dynamic>> catalog = const [];
    bool loadingCat = true;
    bool saving = false;
    String? err;

    Future<void> loadCatalog(String locId, StateSetter setModal) async {
      setModal(() => loadingCat = true);
      try {
        final rows = await widget.api.fetchPurchaseCatalog(storeId: locId);
        setModal(() {
          catalog = rows;
          loadingCat = false;
        });
      } catch (_) {
        try {
          final page = await widget.api.fetchStoreItemsPaginated(locId, page: 1, perPage: 100);
          setModal(() {
            catalog = page.items;
            loadingCat = false;
          });
        } catch (_) {
          setModal(() => loadingCat = false);
        }
      }
    }

    try {
      final done = await PosModal.show<bool>(
        context: context,
        builder: (ctx) => StatefulBuilder(
          builder: (ctx, setModal) {
            if (loadingCat && catalog.isEmpty && storeId.isNotEmpty) {
              Future.microtask(() => loadCatalog(storeId, setModal));
            }
            final grandTotalPaise = lines.fold<int>(0, (sum, l) {
              final base = (invDouble(l['qty']) * invInt(l['cost_paise'])).round();
              final tax = (base * (invInt(l['tax_bps']) / 10000.0)).round();
              return sum + base + tax;
            });

            return PosGradientModal(
              eyebrow: isEdit ? 'EDIT PURCHASE ORDER' : 'CREATE PURCHASE ORDER',
              title: isEdit ? invStr(existing['number'], fallback: 'Purchase Order') : 'New Purchase Order',
              subtitle: 'Estimated Total: ${PosFormat.inr(grandTotalPaise)} (${lines.length} line${lines.length == 1 ? '' : 's'})',
              icon: Icons.receipt_long_rounded,
              maxWidth: 640,
              maxHeight: 690,
              onClose: saving ? null : () => Navigator.of(ctx).pop(false),
              body: SingleChildScrollView(
                padding: const EdgeInsets.all(18),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: DropdownButtonFormField<String>(
                            isExpanded: true,
                            initialValue: _deliveryLocations.any((l) => invStr(l['id'], fallback: '') == storeId)
                                ? storeId
                                : null,
                            decoration: const InputDecoration(labelText: 'Delivery Location *'),
                            items: _deliveryLocations
                                .map((l) => DropdownMenuItem<String>(
                                      value: invStr(l['id'], fallback: ''),
                                      child: Text(invStr(l['name']), overflow: TextOverflow.ellipsis),
                                    ))
                                .toList(),
                            onChanged: (v) {
                              if (v == null) return;
                              setModal(() => storeId = v);
                              loadCatalog(v, setModal);
                            },
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: DropdownButtonFormField<String>(
                            isExpanded: true,
                            initialValue: _suppliers.any((s) => invStr(s['id'], fallback: '') == supplierId)
                                ? supplierId
                                : null,
                            decoration: const InputDecoration(labelText: 'Supplier *'),
                            items: _suppliers
                                .map((s) => DropdownMenuItem<String>(
                                      value: invStr(s['id'], fallback: ''),
                                      child: Text(invStr(s['name']), overflow: TextOverflow.ellipsis),
                                    ))
                                .toList(),
                            onChanged: (v) => setModal(() => supplierId = v ?? ''),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 12),
                    Row(
                      children: [
                        Expanded(
                          child: DropdownButtonFormField<String>(
                            isExpanded: true,
                            initialValue: status,
                            decoration: const InputDecoration(labelText: 'PO Status'),
                            items: const [
                              DropdownMenuItem(value: 'draft', child: Text('Draft')),
                              DropdownMenuItem(value: 'ordered', child: Text('Ordered')),
                              DropdownMenuItem(value: 'sent', child: Text('Sent')),
                              DropdownMenuItem(value: 'pending', child: Text('Pending')),
                            ],
                            onChanged: (v) => setModal(() => status = v ?? 'ordered'),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: TextField(
                            controller: refCtrl,
                            decoration: const InputDecoration(labelText: 'Reference # (Optional)'),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 12),
                    Row(
                      children: [
                        Expanded(
                          child: DropdownButtonFormField<String>(
                            isExpanded: true,
                            initialValue: null,
                            decoration: const InputDecoration(
                              labelText: 'Add Catalog Item to PO',
                              isDense: true,
                            ),
                            items: catalog
                                .take(100)
                                .map((c) => DropdownMenuItem<String>(
                                      value: invStr(c['id'] ?? c['store_item_id'], fallback: ''),
                                      child: Text(
                                        '${invStr(c['name'])} (${invStr(c['sku'])}) · ${PosFormat.inr(invInt(c['cost_paise']))}',
                                        overflow: TextOverflow.ellipsis,
                                      ),
                                    ))
                                .toList(),
                            onChanged: (id) {
                              if (id == null) return;
                              final item = catalog
                                  .where((c) => invStr(c['id'] ?? c['store_item_id'], fallback: '') == id)
                                  .firstOrNull;
                              if (item == null) return;
                              if (lines.any((l) => l['store_item_id'] == id)) return;
                              setModal(() {
                                lines.add({
                                  'store_item_id': id,
                                  'name': invStr(item['name']),
                                  'sku': invStr(item['sku']),
                                  'qty': 10.0,
                                  'cost_paise': invInt(item['cost_paise']),
                                  'tax_bps': invInt(item['gst_bps'] ?? item['tax_bps']),
                                });
                              });
                            },
                          ),
                        ),
                        const SizedBox(width: 8),
                        IconButton.filledTonal(
                          tooltip: 'Scan barcode to add PO item',
                          onPressed: () async {
                            await openInventoryBarcodeScanner(
                              context: ctx,
                              onCodeScanned: (code) async {
                                final q = code.toLowerCase();
                                final item = catalog.where((c) {
                                  return invStr(c['barcode'], fallback: '').toLowerCase() == q ||
                                      invStr(c['sku'], fallback: '').toLowerCase() == q;
                                }).firstOrNull;
                                if (item == null) {
                                  return PosBarcodeScanFeedback(
                                    matched: false,
                                    message: 'Not found in catalog: $code',
                                  );
                                }
                                final id = invStr(item['id'] ?? item['store_item_id'], fallback: '');
                                setModal(() {
                                  final ex = lines.where((l) => l['store_item_id'] == id).firstOrNull;
                                  if (ex != null) {
                                    ex['qty'] = invDouble(ex['qty']) + 1;
                                  } else {
                                    lines.add({
                                      'store_item_id': id,
                                      'name': invStr(item['name']),
                                      'sku': invStr(item['sku']),
                                      'qty': 1.0,
                                      'cost_paise': invInt(item['cost_paise']),
                                      'tax_bps': invInt(item['gst_bps'] ?? item['tax_bps']),
                                    });
                                  }
                                });
                                return PosBarcodeScanFeedback(
                                  matched: true,
                                  message: 'Added ${invStr(item['name'])} to PO',
                                );
                              },
                            );
                          },
                          icon: const Icon(Icons.qr_code_scanner_rounded, size: 18),
                        ),
                      ],
                    ),
                    const SizedBox(height: 10),
                    ...lines.asMap().entries.map((e) {
                      final i = e.key;
                      final ln = e.value;
                      return Container(
                        margin: const EdgeInsets.only(bottom: 8),
                        padding: const EdgeInsets.all(10),
                        decoration: BoxDecoration(
                          color: PosTheme.mutedSurfaceOf(ctx),
                          borderRadius: BorderRadius.circular(11),
                        ),
                        child: Row(
                          children: [
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    invStr(ln['name']),
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700),
                                  ),
                                  Text(
                                    'SKU ${invStr(ln['sku'])}',
                                    style: TextStyle(fontSize: 11, color: PosTheme.mutedInkOf(ctx)),
                                  ),
                                ],
                              ),
                            ),
                            SizedBox(
                              width: 72,
                              child: TextFormField(
                                initialValue: PosFormat.qty(invDouble(ln['qty'])),
                                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                                decoration: const InputDecoration(isDense: true, labelText: 'Qty'),
                                onChanged: (v) => setModal(() => ln['qty'] = double.tryParse(v.trim()) ?? 0),
                              ),
                            ),
                            const SizedBox(width: 6),
                            SizedBox(
                              width: 88,
                              child: TextFormField(
                                initialValue: (invInt(ln['cost_paise']) / 100.0).toStringAsFixed(2),
                                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                                decoration: const InputDecoration(isDense: true, labelText: 'Cost ₹'),
                                onChanged: (v) => setModal(() => ln['cost_paise'] = invPaiseFromRupees(v)),
                              ),
                            ),
                            IconButton(
                              onPressed: () => setModal(() => lines.removeAt(i)),
                              icon: const Icon(Icons.close_rounded, size: 16),
                            ),
                          ],
                        ),
                      );
                    }),
                    const SizedBox(height: 8),
                    TextField(
                      controller: notesCtrl,
                      decoration: const InputDecoration(labelText: 'Order Notes'),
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
                  ElevatedButton.icon(
                    onPressed: saving
                        ? null
                        : () async {
                            if (storeId.isEmpty || supplierId.isEmpty || lines.isEmpty) {
                              setModal(() => err = 'Select delivery location, supplier, and at least one item.');
                              return;
                            }
                            setModal(() {
                              saving = true;
                              err = null;
                            });
                            try {
                              final payload = <String, dynamic>{
                                'store_id': storeId,
                                'supplier_id': supplierId,
                                'status': status,
                                if (refCtrl.text.trim().isNotEmpty) 'order_reference': refCtrl.text.trim(),
                                if (notesCtrl.text.trim().isNotEmpty) 'notes': notesCtrl.text.trim(),
                                'lines': lines
                                    .map((l) => {
                                          'store_item_id': l['store_item_id'],
                                          'qty': invDouble(l['qty']).clamp(0.001, 999999),
                                          'cost_paise': invInt(l['cost_paise']),
                                          'tax_bps': invInt(l['tax_bps']),
                                        })
                                    .toList(),
                              };
                              if (isEdit) {
                                await widget.api.updatePurchaseOrder(invStr(existing['id'], fallback: ''), payload);
                              } else {
                                await widget.api.createPurchaseOrder(payload);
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
                    icon: const Icon(Icons.check_rounded, size: 16),
                    label: Text(saving ? 'Saving...' : (isEdit ? 'Update PO' : 'Create PO')),
                  ),
                ],
              ),
            );
          },
        ),
      );
      if (done == true) {
        PosToast.success(isEdit ? 'Purchase Order updated.' : 'Purchase Order created.');
        _load();
      }
    } finally {
      notesCtrl.dispose();
      refCtrl.dispose();
    }
  }

  Future<void> _openReceiveGrnModal(Map<String, dynamic> poSummary, {String? qrToken}) async {
    final poId = invStr(poSummary['id'], fallback: '');
    Map<String, dynamic> fullPo = poSummary;
    if (invList(poSummary['lines']).isEmpty && poId.isNotEmpty) {
      try {
        fullPo = await widget.api.fetchPurchaseDetail(poId);
      } catch (_) {}
    }
    if (!mounted) return;
    final poLines = invList(fullPo['lines']);
    final qtyCtrls = <int, TextEditingController>{};
    final batchCtrls = <int, TextEditingController>{};
    final mfgCtrls = <int, TextEditingController>{};
    final expCtrls = <int, TextEditingController>{};

    for (var i = 0; i < poLines.length; i++) {
      final ln = poLines[i];
      final remaining = invDouble(ln['remaining_qty'] ??
          (invDouble(ln['qty']) - invDouble(ln['received_qty'])));
      qtyCtrls[i] = TextEditingController(text: PosFormat.qty(remaining > 0 ? remaining : invDouble(ln['qty'])));
      batchCtrls[i] = TextEditingController(text: invStr(ln['batch_number'], fallback: ''));
      mfgCtrls[i] = TextEditingController(text: invStr(ln['manufacturing_date'], fallback: ''));
      expCtrls[i] = TextEditingController(text: invStr(ln['expires_on'] ?? ln['expiry_date'], fallback: ''));
    }

    bool updateCosts = true;
    bool saving = false;
    String? err;

    try {
      final done = await PosModal.show<bool>(
        context: context,
        builder: (ctx) => StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: qrToken != null ? 'QR-VERIFIED GOODS RECEIPT (GRN)' : 'RECEIVE GOODS (GRN)',
            title: invStr(fullPo['number'], fallback: 'Purchase Order'),
            subtitle: 'Enter received quantities + optional batch, mfg & expiry dates',
            icon: Icons.inventory_rounded,
            maxWidth: 640,
            maxHeight: 680,
            onClose: saving ? null : () => Navigator.of(ctx).pop(false),
            body: SingleChildScrollView(
              padding: const EdgeInsets.all(18),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (poLines.isEmpty)
                    const PosEmptyState(
                      compact: true,
                      icon: Icons.inventory_2_outlined,
                      title: 'No open lines found',
                      subtitle: 'All items on this purchase order have already been received.',
                    )
                  else
                    ...poLines.asMap().entries.map((entry) {
                      final idx = entry.key;
                      final ln = entry.value;
                      return Container(
                        margin: const EdgeInsets.only(bottom: 10),
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: PosTheme.mutedSurfaceOf(ctx),
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(color: PosTheme.borderOf(ctx)),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              '${invStr(ln['item_name'] ?? ln['name'], fallback: invStr(ln['sku']))} · Ordered ${PosFormat.qty(invDouble(ln['qty']))}',
                              style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w800),
                            ),
                            const SizedBox(height: 8),
                            Row(
                              children: [
                                SizedBox(
                                  width: 90,
                                  child: TextField(
                                    controller: qtyCtrls[idx],
                                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                                    decoration: const InputDecoration(isDense: true, labelText: 'Recv Qty *'),
                                  ),
                                ),
                                const SizedBox(width: 8),
                                Expanded(
                                  child: TextField(
                                    controller: batchCtrls[idx],
                                    decoration: const InputDecoration(isDense: true, labelText: 'Batch #'),
                                  ),
                                ),
                              ],
                            ),
                            const SizedBox(height: 8),
                            Row(
                              children: [
                                Expanded(
                                  child: TextField(
                                    controller: mfgCtrls[idx],
                                    readOnly: true,
                                    onTap: () async {
                                      final d = await pickInvDateIso(ctx, initialIso: mfgCtrls[idx]!.text);
                                      if (d != null) setModal(() => mfgCtrls[idx]!.text = d);
                                    },
                                    decoration: const InputDecoration(isDense: true, labelText: 'Mfg Date'),
                                  ),
                                ),
                                const SizedBox(width: 8),
                                Expanded(
                                  child: TextField(
                                    controller: expCtrls[idx],
                                    readOnly: true,
                                    onTap: () async {
                                      final d = await pickInvDateIso(ctx, initialIso: expCtrls[idx]!.text);
                                      if (d != null) setModal(() => expCtrls[idx]!.text = d);
                                    },
                                    decoration: const InputDecoration(isDense: true, labelText: 'Expiry Date'),
                                  ),
                                ),
                              ],
                            ),
                          ],
                        ),
                      );
                    }),
                  SwitchListTile.adaptive(
                    contentPadding: EdgeInsets.zero,
                    title: const Text('Update item cost prices from this GRN', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700)),
                    value: updateCosts,
                    onChanged: (v) => setModal(() => updateCosts = v),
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
                ElevatedButton.icon(
                  onPressed: saving || poLines.isEmpty
                      ? null
                      : () async {
                          setModal(() {
                            saving = true;
                            err = null;
                          });
                          try {
                            if (qrToken != null && qrToken.isNotEmpty) {
                              await widget.api.postGrnByQr(qrToken, const {});
                            }
                            final grnLines = <Map<String, dynamic>>[];
                            for (var i = 0; i < poLines.length; i++) {
                              final ln = poLines[i];
                              final rq = double.tryParse(qtyCtrls[i]!.text.trim()) ?? 0;
                              grnLines.add({
                                if (invStr(ln['id'], fallback: '').isNotEmpty) 'line_id': ln['id'],
                                if (invStr(ln['store_item_id'], fallback: '').isNotEmpty)
                                  'store_item_id': ln['store_item_id'],
                                'received_qty': rq,
                                if (batchCtrls[i]!.text.trim().isNotEmpty)
                                  'batch_number': batchCtrls[i]!.text.trim(),
                                if (mfgCtrls[i]!.text.trim().isNotEmpty)
                                  'manufacturing_date': mfgCtrls[i]!.text.trim(),
                                if (expCtrls[i]!.text.trim().isNotEmpty)
                                  'expiry_date': expCtrls[i]!.text.trim(),
                              });
                            }
                            await widget.api.postGoodsReceipt(poId, {
                              'update_item_costs': updateCosts,
                              'lines': grnLines,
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
                  icon: const Icon(Icons.check_circle_outline_rounded, size: 16),
                  label: Text(saving ? 'Posting GRN...' : 'Post Goods Receipt'),
                ),
              ],
            ),
          ),
        ),
      );
      if (done == true) {
        PosToast.success('GRN posted and inventory credited.');
        _load();
      }
    } finally {
      for (final c in qtyCtrls.values) {
        c.dispose();
      }
      for (final c in batchCtrls.values) {
        c.dispose();
      }
      for (final c in mfgCtrls.values) {
        c.dispose();
      }
      for (final c in expCtrls.values) {
        c.dispose();
      }
    }
  }

  Future<void> _openQrGrnScanner() async {
    await openInventoryBarcodeScanner(
      context: context,
      onCodeScanned: (code) async {
        try {
          final res = await widget.api.lookupGrnByQr(code);
          final po = invMap(res['purchase_order']).isNotEmpty ? invMap(res['purchase_order']) : res;
          if (!mounted) {
            return const PosBarcodeScanFeedback(matched: true, message: 'Loaded PO', closeSheet: true);
          }
          Future.microtask(() {
            if (mounted) _openReceiveGrnModal(po, qrToken: code);
          });
          return PosBarcodeScanFeedback(
            matched: true,
            message: 'Opened GRN for ${invStr(po['number'], fallback: code)}',
            closeSheet: true,
          );
        } catch (e) {
          return PosBarcodeScanFeedback(
            matched: false,
            message: humanizePosError(e),
          );
        }
      },
    );
  }

  Future<void> _openRecordPaymentModal(Map<String, dynamic> po) async {
    final due = invInt(po['due_paise'] ?? (invInt(po['total_paise']) - invInt(po['paid_paise'])));
    final amtCtrl = TextEditingController(text: invRupeesFromPaise(due > 0 ? due : invInt(po['total_paise'])));
    final refCtrl = TextEditingController();
    String mode = 'bank_transfer';
    bool saving = false;
    String? err;
    try {
      final done = await PosModal.show<bool>(
        context: context,
        builder: (ctx) => StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'PURCHASE ORDER PAYMENT',
            title: invStr(po['number'], fallback: 'PO'),
            subtitle: 'Pending Due: ${PosFormat.inr(due)}',
            icon: Icons.payments_outlined,
            maxWidth: 430,
            maxHeight: 420,
            onClose: saving ? null : () => Navigator.of(ctx).pop(false),
            body: Padding(
              padding: const EdgeInsets.all(18),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  TextField(
                    controller: amtCtrl,
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                    decoration: const InputDecoration(labelText: 'Payment Amount (₹) *', prefixText: '₹ '),
                  ),
                  const SizedBox(height: 10),
                  DropdownButtonFormField<String>(
                    isExpanded: true,
                    initialValue: mode,
                    decoration: const InputDecoration(labelText: 'Payment Mode'),
                    items: const [
                      DropdownMenuItem(value: 'bank_transfer', child: Text('Bank Transfer')),
                      DropdownMenuItem(value: 'upi', child: Text('UPI')),
                      DropdownMenuItem(value: 'cash', child: Text('Cash')),
                      DropdownMenuItem(value: 'cheque', child: Text('Cheque')),
                      DropdownMenuItem(value: 'card', child: Text('Card')),
                    ],
                    onChanged: (v) => setModal(() => mode = v ?? 'bank_transfer'),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: refCtrl,
                    decoration: const InputDecoration(labelText: 'Reference / UTR / Note'),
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
                          final paise = invPaiseFromRupees(amtCtrl.text);
                          if (paise <= 0) {
                            setModal(() => err = 'Enter a valid amount greater than ₹0.');
                            return;
                          }
                          setModal(() => saving = true);
                          try {
                            await widget.api.recordPurchasePayment(
                              invStr(po['id'], fallback: ''),
                              {
                                'amount_paise': paise,
                                'payment_method': mode,
                                if (refCtrl.text.trim().isNotEmpty) 'note': refCtrl.text.trim(),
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
                  child: Text(saving ? 'Recording...' : 'Record Payment'),
                ),
              ],
            ),
          ),
        ),
      );
      if (done == true) {
        PosToast.success('PO payment recorded.');
        _load();
      }
    } finally {
      amtCtrl.dispose();
      refCtrl.dispose();
    }
  }

  Future<void> _openThreeWayInvoicesModal(Map<String, dynamic> po) async {
    final poId = invStr(po['id'], fallback: '');
    List<Map<String, dynamic>> invoices = const [];
    bool loading = true;
    final numCtrl = TextEditingController();
    final dateCtrl = TextEditingController(text: invIsoToday());
    final subCtrl = TextEditingController();
    final taxCtrl = TextEditingController(text: '0');
    bool saving = false;
    String? err;

    Future<void> loadInvoices(StateSetter setModal) async {
      setModal(() => loading = true);
      try {
        final list = await widget.api.fetchPurchaseInvoices(poId);
        setModal(() {
          invoices = list;
          loading = false;
        });
      } catch (_) {
        setModal(() => loading = false);
      }
    }

    try {
      await PosModal.show<void>(
        context: context,
        builder: (ctx) => StatefulBuilder(
          builder: (ctx, setModal) {
            if (loading && invoices.isEmpty) {
              Future.microtask(() => loadInvoices(setModal));
            }
            return PosGradientModal(
              eyebrow: '3-WAY MATCH SUPPLIER INVOICES',
              title: invStr(po['number'], fallback: 'PO'),
              subtitle: 'Compare PO expected vs GRN received vs Supplier GST Invoice',
              icon: Icons.verified_outlined,
              maxWidth: 560,
              maxHeight: 620,
              body: SingleChildScrollView(
                padding: const EdgeInsets.all(18),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (loading)
                      const Center(child: Padding(padding: EdgeInsets.all(16), child: CircularProgressIndicator()))
                    else if (invoices.isEmpty)
                      const PosEmptyState(
                        compact: true,
                        icon: Icons.receipt_outlined,
                        title: 'No supplier invoices matched yet',
                        subtitle: 'Add the supplier GST invoice below to run automated 3-way matching.',
                      )
                    else
                      ...invoices.map((inv) => Container(
                            margin: const EdgeInsets.only(bottom: 8),
                            padding: const EdgeInsets.all(10),
                            decoration: BoxDecoration(
                              color: PosTheme.mutedSurfaceOf(ctx),
                              borderRadius: BorderRadius.circular(11),
                            ),
                            child: Row(
                              children: [
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        invStr(inv['invoice_number']),
                                        style: const TextStyle(fontWeight: FontWeight.w800),
                                      ),
                                      Text(
                                        'Date: ${invFormatDate(inv['invoice_date'])} · Total ${PosFormat.inr(invInt(inv['billed_total_paise']))}',
                                        style: TextStyle(fontSize: 11.5, color: PosTheme.mutedInkOf(ctx)),
                                      ),
                                    ],
                                  ),
                                ),
                                InvStatusPill(label: invStr(inv['match_status'], fallback: 'recorded')),
                              ],
                            ),
                          )),
                    if (_canGrn) ...[
                      const Divider(height: 22),
                      const Text(
                        'RECORD SUPPLIER GST INVOICE',
                        style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800),
                      ),
                      const SizedBox(height: 8),
                      Row(
                        children: [
                          Expanded(
                            child: TextField(
                              controller: numCtrl,
                              decoration: const InputDecoration(isDense: true, labelText: 'Invoice Number *'),
                            ),
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: TextField(
                              controller: dateCtrl,
                              readOnly: true,
                              onTap: () async {
                                final d = await pickInvDateIso(ctx, initialIso: dateCtrl.text);
                                if (d != null) setModal(() => dateCtrl.text = d);
                              },
                              decoration: const InputDecoration(isDense: true, labelText: 'Invoice Date *'),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 8),
                      Row(
                        children: [
                          Expanded(
                            child: TextField(
                              controller: subCtrl,
                              keyboardType: const TextInputType.numberWithOptions(decimal: true),
                              decoration: const InputDecoration(isDense: true, labelText: 'Subtotal (₹) *'),
                            ),
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: TextField(
                              controller: taxCtrl,
                              keyboardType: const TextInputType.numberWithOptions(decimal: true),
                              decoration: const InputDecoration(isDense: true, labelText: 'GST Tax (₹)'),
                            ),
                          ),
                        ],
                      ),
                      if (err != null) ...[
                        const SizedBox(height: 8),
                        PosErrorBanner(message: err!),
                      ],
                      const SizedBox(height: 10),
                      Align(
                        alignment: Alignment.centerRight,
                        child: ElevatedButton.icon(
                          onPressed: saving
                              ? null
                              : () async {
                                  final sub = invPaiseFromRupees(subCtrl.text);
                                  final tax = invPaiseFromRupees(taxCtrl.text);
                                  if (numCtrl.text.trim().isEmpty || sub <= 0) {
                                    setModal(() => err = 'Enter invoice number and subtotal.');
                                    return;
                                  }
                                  setModal(() {
                                    saving = true;
                                    err = null;
                                  });
                                  try {
                                    await widget.api.createPurchaseInvoice(poId, {
                                      'invoice_number': numCtrl.text.trim(),
                                      'invoice_date': dateCtrl.text.trim(),
                                      'billed_subtotal_paise': sub,
                                      'billed_tax_paise': tax,
                                      'billed_total_paise': sub + tax,
                                    });
                                    numCtrl.clear();
                                    subCtrl.clear();
                                    taxCtrl.text = '0';
                                    setModal(() => saving = false);
                                    PosToast.success('Supplier invoice recorded & 3-way matched.');
                                    await loadInvoices(setModal);
                                  } catch (e) {
                                    setModal(() {
                                      saving = false;
                                      err = humanizePosError(e);
                                    });
                                  }
                                },
                          icon: const Icon(Icons.add_rounded, size: 15),
                          label: Text(saving ? 'Matching...' : 'Add & Match Invoice'),
                        ),
                      ),
                    ],
                  ],
                ),
              ),
              footer: Row(
                mainAxisAlignment: MainAxisAlignment.end,
                children: [
                  ElevatedButton(onPressed: () => Navigator.of(ctx).pop(), child: const Text('Done')),
                ],
              ),
            );
          },
        ),
      );
    } finally {
      numCtrl.dispose();
      dateCtrl.dispose();
      subCtrl.dispose();
      taxCtrl.dispose();
    }
  }

  Future<void> _downloadPdf(String id, {required bool isGrn}) async {
    try {
      final dl = isGrn
          ? await widget.api.downloadPurchaseGrnPdf(id)
          : await widget.api.downloadPurchasePdf(id);
      final saved = await ReportExportService.saveBytes(
        bytes: dl.bytes,
        filename: dl.filename,
        mimeType: dl.contentType,
      );
      PosToast.success('Saved ${saved.filename}', title: isGrn ? 'GRN PDF Ready' : 'PO PDF Ready');
    } catch (e) {
      PosToast.error(humanizePosError(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_error != null && _purchases.isEmpty) {
      return PosErrorState(error: _error, onRetry: _load);
    }

    final totalValue = _purchases.fold<int>(0, (s, p) => s + invInt(p['total_paise']));
    final totalPaid = _purchases.fold<int>(0, (s, p) => s + invInt(p['paid_paise']));
    final totalDue = _purchases.fold<int>(0, (s, p) => s + invInt(p['due_paise']));

    return RefreshIndicator(
      onRefresh: _load,
      child: SingleChildScrollView(
        key: const ValueKey('inv-purchase-orders-view'),
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            InvModuleHeader(
              eyebrow: 'PROCUREMENT & SUPPLIERS / PURCHASE ORDERS & GRN',
              title: 'Purchase Orders & Goods Receipts',
              subtitle: 'Issue POs, scan delivery QR codes, post FEFO GRNs, record payments & 3-way match invoices',
              loading: _loading,
              onRefresh: _load,
              actions: [
                if (_canGrn)
                  OutlinedButton.icon(
                    key: const ValueKey('po-qr-grn-btn'),
                    onPressed: _openQrGrnScanner,
                    icon: const Icon(Icons.qr_code_scanner_rounded, size: 16),
                    label: const Text('QR-Scan GRN', style: TextStyle(fontSize: 12.5)),
                  ),
                if (_canManage)
                  ElevatedButton.icon(
                    key: const ValueKey('po-create-btn'),
                    onPressed: () => _openCreateOrEditPoModal(),
                    icon: const Icon(Icons.add_rounded, size: 16),
                    label: const Text('New PO', style: TextStyle(fontSize: 12.5)),
                  ),
              ],
              bottomStrip: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  SingleChildScrollView(
                    scrollDirection: Axis.horizontal,
                    child: Row(
                      children: _statuses.map((s) {
                        return Padding(
                          padding: const EdgeInsets.only(right: 6),
                          child: InvTabChip(
                            label: s.$2,
                            active: _status == s.$1,
                            onTap: () {
                              setState(() => _status = s.$1);
                              _load();
                            },
                          ),
                        );
                      }).toList(),
                    ),
                  ),
                  const SizedBox(height: 10),
                  SizedBox(
                    width: 280,
                    child: TextField(
                      controller: _searchCtrl,
                      onSubmitted: (_) => _load(),
                      decoration: const InputDecoration(
                        hintText: 'Search PO #, supplier, reference...',
                        isDense: true,
                        prefixIcon: Icon(Icons.search_rounded, size: 16),
                      ),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 14),
            PosKpiGrid(
              tiles: [
                PosKpiTile(
                  label: 'Purchase Orders',
                  value: '${_purchases.length}',
                  icon: Icons.receipt_long_outlined,
                  tone: PosKpiTone.violet,
                ),
                PosKpiTile(
                  label: 'Total PO Value',
                  value: PosFormat.inr(totalValue),
                  icon: Icons.shopping_bag_outlined,
                  tone: PosKpiTone.sky,
                ),
                PosKpiTile(
                  label: 'Paid to Suppliers',
                  value: PosFormat.inr(totalPaid),
                  icon: Icons.check_circle_outline_rounded,
                  tone: PosKpiTone.emerald,
                ),
                PosKpiTile(
                  label: 'Pending Payable',
                  value: PosFormat.inr(totalDue),
                  icon: Icons.pending_actions_rounded,
                  tone: totalDue > 0 ? PosKpiTone.amber : PosKpiTone.emerald,
                ),
              ],
            ),
            const SizedBox(height: 14),
            if (_loading && _purchases.isEmpty)
              const Padding(
                padding: EdgeInsets.all(36),
                child: Center(child: CircularProgressIndicator()),
              )
            else if (_purchases.isEmpty)
              const PosEmptyState(
                icon: Icons.receipt_long_outlined,
                title: 'No purchase orders found',
                subtitle: 'Create a purchase order or scan a supplier delivery QR to post a GRN.',
              )
            else
              Column(
                children: _purchases.map((po) {
                  final id = invStr(po['id'], fallback: '');
                  final st = invStr(po['status'], fallback: 'draft').toLowerCase();
                  final canReceive = !['fully_received', 'received', 'closed', 'cancelled'].contains(st);
                  final duePaise = invInt(po['due_paise']);
                  return Container(
                    margin: const EdgeInsets.only(bottom: 10),
                    padding: const EdgeInsets.all(14),
                    decoration: BoxDecoration(
                      color: PosTheme.surfaceOf(context),
                      borderRadius: BorderRadius.circular(16),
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
                                        invStr(po['number'], fallback: 'PO'),
                                        style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w900),
                                      ),
                                      const SizedBox(width: 8),
                                      InvStatusPill(label: st),
                                    ],
                                  ),
                                  const SizedBox(height: 3),
                                  Text(
                                    '${invStr(po['supplier_name'], fallback: 'Supplier')} · ${invStr(po['store_name'], fallback: widget.storeName)} · ${invFormatDate(po['date'] ?? po['created_at'])}',
                                    style: TextStyle(fontSize: 12, color: PosTheme.mutedInkOf(context)),
                                  ),
                                ],
                              ),
                            ),
                            Column(
                              crossAxisAlignment: CrossAxisAlignment.end,
                              children: [
                                Text(
                                  PosFormat.inr(invInt(po['total_paise'])),
                                  style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w900),
                                ),
                                Text(
                                  duePaise > 0 ? 'Due ${PosFormat.inr(duePaise)}' : 'Settled',
                                  style: TextStyle(
                                    fontSize: 11,
                                    fontWeight: FontWeight.w700,
                                    color: duePaise > 0 ? PosTheme.amber : PosTheme.emerald,
                                  ),
                                ),
                              ],
                            ),
                          ],
                        ),
                        const SizedBox(height: 10),
                        Wrap(
                          spacing: 8,
                          runSpacing: 8,
                          children: [
                            if (_canGrn && canReceive)
                              ElevatedButton.icon(
                                key: ValueKey('po-grn-btn-${invStr(po['number'], fallback: id)}'),
                                onPressed: () => _openReceiveGrnModal(po),
                                icon: const Icon(Icons.inventory_rounded, size: 14),
                                label: const Text('Receive GRN', style: TextStyle(fontSize: 12)),
                              ),
                            if (_canManage && (st == 'draft' || st == 'submitted' || st == 'approved'))
                              OutlinedButton(
                                onPressed: () async {
                                  try {
                                    await widget.api.transitionPurchaseStatus(id, {'status': 'sent'});
                                    PosToast.success('PO marked as Sent.');
                                    _load();
                                  } catch (e) {
                                    PosToast.error(humanizePosError(e));
                                  }
                                },
                                child: const Text('Mark Sent', style: TextStyle(fontSize: 12)),
                              ),
                            if (_canManage)
                              OutlinedButton.icon(
                                onPressed: () async {
                                  try {
                                    await widget.api.notifyPurchaseSupplier(id);
                                    PosToast.success('Supplier notification dispatched.');
                                  } catch (e) {
                                    PosToast.error(humanizePosError(e));
                                  }
                                },
                                icon: const Icon(Icons.notifications_outlined, size: 14),
                                label: const Text('Notify', style: TextStyle(fontSize: 12)),
                              ),
                            if (_canManage && duePaise > 0)
                              OutlinedButton.icon(
                                onPressed: () => _openRecordPaymentModal(po),
                                icon: const Icon(Icons.payments_outlined, size: 14),
                                label: const Text('Pay', style: TextStyle(fontSize: 12)),
                              ),
                            OutlinedButton.icon(
                              onPressed: () => _openThreeWayInvoicesModal(po),
                              icon: const Icon(Icons.verified_outlined, size: 14),
                              label: const Text('3-Way Invoices', style: TextStyle(fontSize: 12)),
                            ),
                            OutlinedButton.icon(
                              onPressed: () => _downloadPdf(id, isGrn: false),
                              icon: const Icon(Icons.picture_as_pdf_outlined, size: 14),
                              label: const Text('PO PDF', style: TextStyle(fontSize: 12)),
                            ),
                            OutlinedButton.icon(
                              onPressed: () => _downloadPdf(id, isGrn: true),
                              icon: const Icon(Icons.description_outlined, size: 14),
                              label: const Text('GRN PDF', style: TextStyle(fontSize: 12)),
                            ),
                            if (_canManage && (st == 'draft' || st == 'pending' || st == 'ordered'))
                              OutlinedButton(
                                onPressed: () => _openCreateOrEditPoModal(existing: po),
                                child: const Text('Edit', style: TextStyle(fontSize: 12)),
                              ),
                            if (_canManage && st == 'draft')
                              IconButton(
                                tooltip: 'Delete draft PO',
                                onPressed: () async {
                                  try {
                                    await widget.api.deletePurchaseOrder(id);
                                    PosToast.warning('Draft PO deleted.');
                                    _load();
                                  } catch (e) {
                                    PosToast.error(humanizePosError(e));
                                  }
                                },
                                icon: const Icon(Icons.delete_outline_rounded, size: 18, color: PosTheme.rose),
                              ),
                          ],
                        ),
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
