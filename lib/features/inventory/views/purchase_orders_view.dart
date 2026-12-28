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

/// Module 10: Purchase Orders & GRN — Strict 1:1 Web Console parity.
/// Stage tabs (All Stages / Quote Requested / Quote Received / Ordered /
/// Dispatched / Delivered & GRN / Paid / Cancelled), Supplier & Payment
/// filters, Create/Edit PO (strictly quotation_requested / pending / ordered),
/// Notify Supplier, Receive Goods (GRN) + QR-Scan GRN (single-call GRN post),
/// Record Payment (default UPI), Cancel PO, Delete PO, and PO PDF download.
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
  static const List<(String, String)> _stageTabs = [
    ('all', 'All Stages'),
    ('quote_requested', 'Quote Requested'),
    ('quote_received', 'Quote Received'),
    ('ordered', 'Ordered'),
    ('dispatched', 'Dispatched'),
    ('delivered_grn', 'Delivered / GRN'),
    ('paid', 'Paid'),
    ('cancelled', 'Cancelled'),
  ];

  final TextEditingController _searchCtrl = TextEditingController();
  bool _loading = true;
  Object? _error;
  String _stageTab = 'all';
  String _supplierFilter = '';
  String _paymentFilter = '';
  List<Map<String, dynamic>> _purchases = const [];
  List<Map<String, dynamic>> _suppliers = const [];
  List<Map<String, dynamic>> _deliveryLocations = const [];

  bool get _canManage => widget.user.can('purchases.manage');
  bool get _canGrn =>
      widget.user.canAny(const ['purchases.create_grn', 'purchases.manage']);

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

  /// Mirrors Web Console `resolveRetailerStage` in `po-status.ts`.
  String _resolveStage(Map<String, dynamic> po) {
    final ls = invStr(po['lifecycle_stage'], fallback: '').toLowerCase();
    final st = invStr(po['status'], fallback: '').toLowerCase();
    final qs = invStr(po['quotation_status'], fallback: '').toLowerCase();
    final ss = invStr(po['supplier_stage'], fallback: '').toLowerCase();

    if (ls == 'cancelled' || st == 'cancelled') return 'cancelled';
    if (ls == 'payment_clearance' ||
        st == 'received' ||
        st == 'fully_received' ||
        st == 'closed') {
      return 'received';
    }
    if (ls == 'order_delivered' ||
        ss == 'delivered' ||
        st == 'partially_received') {
      return 'delivered_grn';
    }
    if (ls == 'delivery_date_set' || ss == 'dispatched' || st == 'sent') {
      return 'dispatched';
    }
    if (ls == 'order_confirmed' ||
        ls == 'quotation_accepted' ||
        ss == 'accepted' ||
        ss == 'preparing' ||
        st == 'approved' ||
        st == 'ordered' ||
        qs == 'accepted') {
      return 'ordered';
    }
    if (ls == 'quotation_sent' || qs == 'submitted' || ss == 'quoted') {
      return 'quote_received';
    }
    return 'quote_requested';
  }

  String _stageLabel(Map<String, dynamic> po) {
    final stage = _resolveStage(po);
    switch (stage) {
      case 'quote_requested':
        return invStr(po['quotation_status'], fallback: '').toLowerCase() ==
                'requested'
            ? 'Quote Requested'
            : 'Pending';
      case 'quote_received':
        return 'Quote Received';
      case 'ordered':
        return 'Ordered';
      case 'dispatched':
        return 'Dispatched';
      case 'delivered_grn':
        return 'Delivered';
      case 'received':
        return 'Received';
      case 'cancelled':
        return 'Cancelled';
      default:
        return stage;
    }
  }

  List<Map<String, dynamic>> get _baseFiltered {
    final q = _searchCtrl.text.trim().toLowerCase();
    return _purchases.where((po) {
      if (_supplierFilter.isNotEmpty &&
          invStr(po['supplier_id'], fallback: '') != _supplierFilter) {
        return false;
      }
      if (_paymentFilter.isNotEmpty) {
        final ps =
            invStr(po['payment_status'], fallback: 'unpaid').toLowerCase();
        if (ps != _paymentFilter) return false;
      }
      if (q.isNotEmpty) {
        final hay =
            '${invStr(po['number'], fallback: '')} ${invStr(po['order_reference'], fallback: '')} ${invStr(po['supplier_name'], fallback: '')} ${invStr(po['store_name'], fallback: '')}'
                .toLowerCase();
        if (!hay.contains(q)) return false;
      }
      return true;
    }).toList();
  }

  Map<String, int> _stageCounts(List<Map<String, dynamic>> base) {
    final counts = <String, int>{
      'all': base.length,
      'quote_requested': 0,
      'quote_received': 0,
      'ordered': 0,
      'dispatched': 0,
      'delivered_grn': 0,
      'paid': 0,
      'cancelled': 0,
    };
    for (final po in base) {
      final st = _resolveStage(po);
      if (st == 'received' || st == 'delivered_grn') {
        counts['delivered_grn'] = (counts['delivered_grn'] ?? 0) + 1;
      } else if (counts.containsKey(st)) {
        counts[st] = (counts[st] ?? 0) + 1;
      }
      if (invStr(po['payment_status'], fallback: '').toLowerCase() == 'paid') {
        counts['paid'] = (counts['paid'] ?? 0) + 1;
      }
    }
    return counts;
  }

  List<Map<String, dynamic>> _applyStageFilter(
    List<Map<String, dynamic>> base,
  ) {
    if (_stageTab == 'all') return base;
    if (_stageTab == 'paid') {
      return base
          .where((po) =>
              invStr(po['payment_status'], fallback: '').toLowerCase() ==
              'paid')
          .toList();
    }
    if (_stageTab == 'delivered_grn') {
      return base.where((po) {
        final s = _resolveStage(po);
        return s == 'delivered_grn' || s == 'received';
      }).toList();
    }
    return base.where((po) => _resolveStage(po) == _stageTab).toList();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final results = await Future.wait<dynamic>([
        widget.api.fetchPurchases(perPage: 100),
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
                .map((l) => {
                      'id': l.id,
                      'name': l.name,
                      'location_role': l.locationRole,
                    })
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
        !_deliveryLocations
            .any((l) => invStr(l['id'], fallback: '') == storeId)) {
      storeId = _deliveryLocations.isNotEmpty
          ? invStr(_deliveryLocations.first['id'], fallback: widget.storeId)
          : widget.storeId;
    }
    String supplierId = invStr(existing?['supplier_id'], fallback: '');
    if (supplierId.isEmpty && _suppliers.isNotEmpty) {
      supplierId = invStr(_suppliers.first['id'], fallback: '');
    }

    // Strictly Web Console's 3 Create/Edit PO status options
    final rawStatus =
        invStr(existing?['status'], fallback: 'quotation_requested')
            .toLowerCase();
    String status;
    if (rawStatus == 'sent' ||
        rawStatus == 'ordered' ||
        rawStatus == 'approved') {
      status = 'ordered';
    } else if (rawStatus == 'submitted' ||
        rawStatus == 'pending' ||
        rawStatus == 'draft') {
      status = 'pending';
    } else {
      status = 'quotation_requested';
    }

    final notesCtrl =
        TextEditingController(text: invStr(existing?['notes'], fallback: ''));
    final refCtrl = TextEditingController(
      text: invStr(existing?['order_reference'], fallback: ''),
    );
    final lines = <Map<String, dynamic>>[];

    if (isEdit) {
      for (final ln in invList(existing['lines'])) {
        lines.add({
          'store_item_id': invStr(ln['store_item_id'], fallback: ''),
          'name': invStr(
            ln['product_name'] ?? ln['item_name'] ?? ln['name'],
            fallback: invStr(ln['sku']),
          ),
          'sku': invStr(ln['sku'], fallback: ''),
          'qty': invDouble(ln['qty']) > 0 ? invDouble(ln['qty']) : 1.0,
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
          final page = await widget.api
              .fetchStoreItemsPaginated(locId, page: 1, perPage: 100);
          setModal(() {
            catalog = page.items;
            loadingCat = false;
          });
        } catch (_) {
          setModal(() => loadingCat = false);
        }
      }
    }

    final done = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => InvModalScope(
        disposables: [notesCtrl, refCtrl],
        child: StatefulBuilder(
          builder: (ctx, setModal) {
            if (loadingCat && catalog.isEmpty && storeId.isNotEmpty) {
              Future.microtask(() => loadCatalog(storeId, setModal));
            }
            final grandTotalPaise = lines.fold<int>(0, (sum, l) {
              final base =
                  (invDouble(l['qty']) * invInt(l['cost_paise'])).round();
              final tax = (base * (invInt(l['tax_bps']) / 10000.0)).round();
              return sum + base + tax;
            });

            return PosGradientModal(
              eyebrow: isEdit ? 'EDIT PURCHASE ORDER' : 'CREATE PURCHASE ORDER',
              title: isEdit
                  ? invStr(existing['number'], fallback: 'Purchase Order')
                  : 'New Purchase Order',
              subtitle:
                  'Estimated Total: ${PosFormat.inr(grandTotalPaise)} (${lines.length} line${lines.length == 1 ? '' : 's'})',
              icon: Icons.receipt_long_rounded,
              maxWidth: 640,
              maxHeight: 690,
              onClose: saving ? null : () => Navigator.of(ctx).pop(false),
              body: SingleChildScrollView(
                padding: const EdgeInsets.all(18),
                child: LayoutBuilder(
                  builder: (ctx, box) {
                    final narrow = box.maxWidth < 460;
                    final locDropdown = DropdownButtonFormField<String>(
                      isExpanded: true,
                      initialValue: _deliveryLocations.any(
                              (l) => invStr(l['id'], fallback: '') == storeId)
                          ? storeId
                          : null,
                      decoration: const InputDecoration(
                        labelText: 'Delivery Location *',
                      ),
                      items: _deliveryLocations
                          .map((l) => DropdownMenuItem<String>(
                                value: invStr(l['id'], fallback: ''),
                                child: Text(
                                  invStr(l['name']),
                                  overflow: TextOverflow.ellipsis,
                                ),
                              ))
                          .toList(),
                      onChanged: (v) {
                        if (v == null) return;
                        setModal(() => storeId = v);
                        loadCatalog(v, setModal);
                      },
                    );
                    final supDropdown = DropdownButtonFormField<String>(
                      isExpanded: true,
                      initialValue: _suppliers.any(
                              (s) => invStr(s['id'], fallback: '') == supplierId)
                          ? supplierId
                          : null,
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
                    );
                    final statusDropdown = DropdownButtonFormField<String>(
                      key: const ValueKey('po-status-dropdown'),
                      isExpanded: true,
                      initialValue: status,
                      decoration: const InputDecoration(labelText: 'Status'),
                      items: const [
                        DropdownMenuItem(
                          value: 'quotation_requested',
                          child: Text(
                            'Request Quotation (Send PO to Supplier)',
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                        DropdownMenuItem(
                          value: 'pending',
                          child: Text(
                            'Pending Supplier Confirmation',
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                        DropdownMenuItem(
                          value: 'ordered',
                          child: Text('Ordered'),
                        ),
                      ],
                      onChanged: (v) =>
                          setModal(() => status = v ?? 'quotation_requested'),
                    );
                    final refField = TextField(
                      controller: refCtrl,
                      decoration: const InputDecoration(
                        labelText: 'Order Reference (Optional)',
                      ),
                    );

                    return Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        if (narrow) ...[
                          locDropdown,
                          const SizedBox(height: 10),
                          supDropdown,
                        ] else
                          Row(
                            children: [
                              Expanded(child: locDropdown),
                              const SizedBox(width: 10),
                              Expanded(child: supDropdown),
                            ],
                          ),
                        const SizedBox(height: 12),
                        if (narrow) ...[
                          statusDropdown,
                          const SizedBox(height: 10),
                          refField,
                        ] else
                          Row(
                            children: [
                              Expanded(child: statusDropdown),
                              const SizedBox(width: 10),
                              Expanded(child: refField),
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
                                          value: invStr(
                                            c['id'] ?? c['store_item_id'],
                                            fallback: '',
                                          ),
                                          child: Text(
                                            '${invStr(c['name'])} (${invStr(c['sku'])}) · ${PosFormat.inr(invInt(c['cost_paise']))}',
                                            overflow: TextOverflow.ellipsis,
                                          ),
                                        ))
                                    .toList(),
                                onChanged: (id) {
                                  if (id == null) return;
                                  final item = catalog
                                      .where((c) =>
                                          invStr(c['id'] ?? c['store_item_id'],
                                              fallback: '') ==
                                          id)
                                      .firstOrNull;
                                  if (item == null) return;
                                  if (lines
                                      .any((l) => l['store_item_id'] == id)) {
                                    setModal(() {
                                      final ex = lines.firstWhere(
                                        (l) => l['store_item_id'] == id,
                                      );
                                      ex['qty'] = invDouble(ex['qty']) + 1.0;
                                    });
                                    return;
                                  }
                                  setModal(() {
                                    lines.add({
                                      'store_item_id': id,
                                      'name': invStr(item['name']),
                                      'sku': invStr(item['sku']),
                                      'qty': 1.0,
                                      'cost_paise': invInt(item['cost_paise']),
                                      'tax_bps': invInt(
                                        item['gst_bps'] ?? item['tax_bps'],
                                      ),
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
                                      return invStr(c['barcode'], fallback: '')
                                                  .toLowerCase() ==
                                              q ||
                                          invStr(c['sku'], fallback: '')
                                                  .toLowerCase() ==
                                              q;
                                    }).firstOrNull;
                                    if (item == null) {
                                      return PosBarcodeScanFeedback(
                                        matched: false,
                                        message: 'Not found in catalog: $code',
                                      );
                                    }
                                    final id = invStr(
                                      item['id'] ?? item['store_item_id'],
                                      fallback: '',
                                    );
                                    setModal(() {
                                      final ex = lines
                                          .where(
                                              (l) => l['store_item_id'] == id)
                                          .firstOrNull;
                                      if (ex != null) {
                                        ex['qty'] = invDouble(ex['qty']) + 1.0;
                                      } else {
                                        lines.add({
                                          'store_item_id': id,
                                          'name': invStr(item['name']),
                                          'sku': invStr(item['sku']),
                                          'qty': 1.0,
                                          'cost_paise':
                                              invInt(item['cost_paise']),
                                          'tax_bps': invInt(item['gst_bps'] ??
                                              item['tax_bps']),
                                        });
                                      }
                                    });
                                    return PosBarcodeScanFeedback(
                                      matched: true,
                                      message:
                                          'Added ${invStr(item['name'])} to PO',
                                    );
                                  },
                                );
                              },
                              icon: const Icon(Icons.qr_code_scanner_rounded,
                                  size: 18),
                            ),
                          ],
                        ),
                        const SizedBox(height: 10),
                        ...lines.asMap().entries.map((e) {
                          final i = e.key;
                          final ln = e.value;
                          final qtyInput = TextFormField(
                            key: ValueKey(
                              'po-line-qty-${ln['store_item_id']}-${ln['qty']}',
                            ),
                            initialValue: PosFormat.qty(invDouble(ln['qty'])),
                            keyboardType: const TextInputType.numberWithOptions(
                                decimal: true),
                            decoration: const InputDecoration(
                              isDense: true,
                              labelText: 'Qty',
                            ),
                            onChanged: (v) => setModal(
                              () => ln['qty'] = double.tryParse(v.trim()) ?? 0,
                            ),
                          );
                          final costInput = TextFormField(
                            initialValue: (invInt(ln['cost_paise']) / 100.0)
                                .toStringAsFixed(2),
                            keyboardType: const TextInputType.numberWithOptions(
                                decimal: true),
                            decoration: const InputDecoration(
                              isDense: true,
                              labelText: 'Cost ₹',
                            ),
                            onChanged: (v) => setModal(
                              () => ln['cost_paise'] = invPaiseFromRupees(v),
                            ),
                          );

                          return Container(
                            margin: const EdgeInsets.only(bottom: 8),
                            padding: const EdgeInsets.all(10),
                            decoration: BoxDecoration(
                              color: PosTheme.mutedSurfaceOf(ctx),
                              borderRadius: BorderRadius.circular(11),
                            ),
                            child: narrow
                                ? Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.stretch,
                                    children: [
                                      Row(
                                        children: [
                                          Expanded(
                                            child: Column(
                                              crossAxisAlignment:
                                                  CrossAxisAlignment.start,
                                              children: [
                                                Text(
                                                  invStr(ln['name']),
                                                  maxLines: 1,
                                                  overflow:
                                                      TextOverflow.ellipsis,
                                                  style: const TextStyle(
                                                    fontSize: 12.5,
                                                    fontWeight: FontWeight.w700,
                                                  ),
                                                ),
                                                Text(
                                                  'SKU ${invStr(ln['sku'])}',
                                                  style: TextStyle(
                                                    fontSize: 11,
                                                    color: PosTheme.mutedInkOf(
                                                        ctx),
                                                  ),
                                                ),
                                              ],
                                            ),
                                          ),
                                          IconButton(
                                            onPressed: () => setModal(
                                                () => lines.removeAt(i)),
                                            icon: const Icon(
                                                Icons.close_rounded,
                                                size: 16),
                                          ),
                                        ],
                                      ),
                                      const SizedBox(height: 8),
                                      Row(
                                        children: [
                                          Expanded(child: qtyInput),
                                          const SizedBox(width: 8),
                                          Expanded(child: costInput),
                                        ],
                                      ),
                                    ],
                                  )
                                : Row(
                                    children: [
                                      Expanded(
                                        child: Column(
                                          crossAxisAlignment:
                                              CrossAxisAlignment.start,
                                          children: [
                                            Text(
                                              invStr(ln['name']),
                                              maxLines: 1,
                                              overflow: TextOverflow.ellipsis,
                                              style: const TextStyle(
                                                fontSize: 12.5,
                                                fontWeight: FontWeight.w700,
                                              ),
                                            ),
                                            Text(
                                              'SKU ${invStr(ln['sku'])}',
                                              style: TextStyle(
                                                fontSize: 11,
                                                color:
                                                    PosTheme.mutedInkOf(ctx),
                                              ),
                                            ),
                                          ],
                                        ),
                                      ),
                                      SizedBox(width: 72, child: qtyInput),
                                      const SizedBox(width: 6),
                                      SizedBox(width: 92, child: costInput),
                                      IconButton(
                                        onPressed: () =>
                                            setModal(() => lines.removeAt(i)),
                                        icon: const Icon(Icons.close_rounded,
                                            size: 16),
                                      ),
                                    ],
                                  ),
                          );
                        }),
                        const SizedBox(height: 8),
                        TextField(
                          controller: notesCtrl,
                          maxLines: 2,
                          decoration: const InputDecoration(labelText: 'Note'),
                        ),
                        if (err != null) ...[
                          const SizedBox(height: 10),
                          PosErrorBanner(message: err!),
                        ],
                      ],
                    );
                  },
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
                  ElevatedButton.icon(
                    style: invPrimaryButtonStyle(),
                    onPressed: saving
                        ? null
                        : () async {
                            if (storeId.isEmpty ||
                                supplierId.isEmpty ||
                                lines.isEmpty) {
                              setModal(() => err =
                                  'Select delivery location, supplier, and at least one item.');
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
                                if (refCtrl.text.trim().isNotEmpty)
                                  'order_reference': refCtrl.text.trim(),
                                if (notesCtrl.text.trim().isNotEmpty)
                                  'notes': notesCtrl.text.trim(),
                                'lines': lines
                                    .map((l) => {
                                          'store_item_id': l['store_item_id'],
                                          'qty': invDouble(l['qty'])
                                              .clamp(0.001, 999999),
                                          'cost_paise': invInt(l['cost_paise']),
                                          'unit_cost_paise':
                                              invInt(l['cost_paise']),
                                          'tax_bps': invInt(l['tax_bps']),
                                        })
                                    .toList(),
                              };
                              if (isEdit) {
                                await widget.api.updatePurchaseOrder(
                                  invStr(existing['id'], fallback: ''),
                                  payload,
                                );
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
                    label: Text(
                      saving ? 'Saving...' : (isEdit ? 'Update PO' : 'Create PO'),
                    ),
                  ),
                ],
              ),
            );
          },
        ),
      ),
    );
    if (done == true) {
      PosToast.success(
        isEdit ? 'Purchase Order updated.' : 'Purchase Order created.',
      );
      _load();
    }
  }

  Future<void> _openReceiveGrnModal(
    Map<String, dynamic> poSummary, {
    String? qrToken,
  }) async {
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
      qtyCtrls[i] = TextEditingController(
        text: PosFormat.qty(remaining > 0 ? remaining : invDouble(ln['qty'])),
      );
      batchCtrls[i] =
          TextEditingController(text: invStr(ln['batch_number'], fallback: ''));
      mfgCtrls[i] = TextEditingController(
        text: invStr(ln['manufacturing_date'], fallback: ''),
      );
      expCtrls[i] = TextEditingController(
        text: invStr(ln['expires_on'] ?? ln['expiry_date'], fallback: ''),
      );
    }

    bool updateCosts = true;
    bool saving = false;
    String? err;

    final done = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => InvModalScope(
        disposables: [
          ...qtyCtrls.values,
          ...batchCtrls.values,
          ...mfgCtrls.values,
          ...expCtrls.values,
        ],
        child: StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: qrToken != null
                ? 'QR-VERIFIED GOODS RECEIPT (GRN)'
                : 'RECEIVE GOODS (GRN)',
            title: invStr(fullPo['number'], fallback: 'Purchase Order'),
            subtitle:
                'Enter received quantities + optional batch, mfg & expiry dates',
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
                      subtitle:
                          'All items on this purchase order have already been received.',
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
                              '${invStr(ln['product_name'] ?? ln['item_name'] ?? ln['name'], fallback: invStr(ln['sku']))} · Ordered ${PosFormat.qty(invDouble(ln['qty']))}',
                              style: const TextStyle(
                                fontSize: 13,
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                            const SizedBox(height: 8),
                            Row(
                              children: [
                                SizedBox(
                                  width: 96,
                                  child: TextField(
                                    controller: qtyCtrls[idx],
                                    keyboardType:
                                        const TextInputType.numberWithOptions(
                                      decimal: true,
                                    ),
                                    decoration: const InputDecoration(
                                      isDense: true,
                                      labelText: 'Recv Qty *',
                                    ),
                                  ),
                                ),
                                const SizedBox(width: 8),
                                Expanded(
                                  child: TextField(
                                    controller: batchCtrls[idx],
                                    decoration: const InputDecoration(
                                      isDense: true,
                                      labelText: 'Batch #',
                                    ),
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
                                      final d = await pickInvDateIso(
                                        ctx,
                                        initialIso: mfgCtrls[idx]!.text,
                                      );
                                      if (d != null) {
                                        setModal(() => mfgCtrls[idx]!.text = d);
                                      }
                                    },
                                    decoration: const InputDecoration(
                                      isDense: true,
                                      labelText: 'Mfg Date',
                                    ),
                                  ),
                                ),
                                const SizedBox(width: 8),
                                Expanded(
                                  child: TextField(
                                    controller: expCtrls[idx],
                                    readOnly: true,
                                    onTap: () async {
                                      final d = await pickInvDateIso(
                                        ctx,
                                        initialIso: expCtrls[idx]!.text,
                                      );
                                      if (d != null) {
                                        setModal(() => expCtrls[idx]!.text = d);
                                      }
                                    },
                                    decoration: const InputDecoration(
                                      isDense: true,
                                      labelText: 'Expiry Date',
                                    ),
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
                    title: const Text(
                      'Update item cost prices from this GRN',
                      style: TextStyle(
                        fontSize: 12.5,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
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
            footer: Wrap(
              spacing: 8,
              runSpacing: 8,
              alignment: WrapAlignment.end,
              children: [
                TextButton(
                  style: invTextButtonStyle(),
                  onPressed: saving ? null : () => Navigator.of(ctx).pop(false),
                  child: const Text('Cancel'),
                ),
                ElevatedButton.icon(
                  key: const ValueKey('po-grn-submit-btn'),
                  style: invPrimaryButtonStyle(),
                  onPressed: saving || poLines.isEmpty
                      ? null
                      : () async {
                          setModal(() {
                            saving = true;
                            err = null;
                          });
                          try {
                            final grnLines = <Map<String, dynamic>>[];
                            for (var i = 0; i < poLines.length; i++) {
                              final ln = poLines[i];
                              final rq =
                                  double.tryParse(qtyCtrls[i]!.text.trim()) ??
                                      0;
                              grnLines.add({
                                if (invStr(ln['id'], fallback: '').isNotEmpty)
                                  'line_id': ln['id'],
                                if (invStr(ln['store_item_id'], fallback: '')
                                    .isNotEmpty)
                                  'store_item_id': ln['store_item_id'],
                                'received_qty': rq,
                                if (batchCtrls[i]!.text.trim().isNotEmpty)
                                  'batch_number': batchCtrls[i]!.text.trim(),
                                if (mfgCtrls[i]!.text.trim().isNotEmpty)
                                  'manufacturing_date':
                                      mfgCtrls[i]!.text.trim(),
                                if (expCtrls[i]!.text.trim().isNotEmpty)
                                  'expiry_date': expCtrls[i]!.text.trim(),
                              });
                            }
                            // Matches Web Console GrnQrPopupModal: single call to
                            // POST /purchases/{poId}/goods-receipts (never double-call
                            // postGrnByQr + postGoodsReceipt!).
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
      ),
    );
    if (done == true) {
      PosToast.success('GRN posted and inventory credited.');
      _load();
    }
  }

  Future<void> _openQrGrnScanner() async {
    await openInventoryBarcodeScanner(
      context: context,
      onCodeScanned: (code) async {
        try {
          final res = await widget.api.lookupGrnByQr(code);
          final po = invMap(res['purchase_order']).isNotEmpty
              ? Map<String, dynamic>.from(invMap(res['purchase_order']))
              : Map<String, dynamic>.from(res);
          final qrLines = invList(res['lines']);
          if (qrLines.isNotEmpty) {
            po['lines'] = qrLines;
          }
          if (!mounted) {
            return const PosBarcodeScanFeedback(
              matched: true,
              message: 'Loaded PO',
              closeSheet: true,
            );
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
    final due = invInt(
      po['due_paise'] ?? (invInt(po['total_paise']) - invInt(po['paid_paise'])),
    );
    final amtCtrl = TextEditingController(
      text: invRupeesFromPaise(due > 0 ? due : invInt(po['total_paise'])),
    );
    final refCtrl = TextEditingController();
    // Matches Web Console default payment mode (`upi`)
    String mode = 'upi';
    bool saving = false;
    String? err;
    final done = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => InvModalScope(
        disposables: [amtCtrl, refCtrl],
        child: StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'PURCHASE ORDER PAYMENT',
            title: invStr(po['number'], fallback: 'PO'),
            subtitle: 'Pending Due: ${PosFormat.inr(due)}',
            icon: Icons.payments_outlined,
            maxWidth: 430,
            maxHeight: 430,
            onClose: saving ? null : () => Navigator.of(ctx).pop(false),
            body: Padding(
              padding: const EdgeInsets.all(18),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  TextField(
                    controller: amtCtrl,
                    keyboardType:
                        const TextInputType.numberWithOptions(decimal: true),
                    decoration: const InputDecoration(
                      labelText: 'Payment Amount (₹) *',
                      prefixText: '₹ ',
                    ),
                  ),
                  const SizedBox(height: 10),
                  DropdownButtonFormField<String>(
                    isExpanded: true,
                    initialValue: mode,
                    decoration: const InputDecoration(labelText: 'Payment Mode'),
                    items: const [
                      DropdownMenuItem(value: 'upi', child: Text('UPI')),
                      DropdownMenuItem(
                        value: 'bank_transfer',
                        child: Text('Bank Transfer (NEFT / IMPS / RTGS)'),
                      ),
                      DropdownMenuItem(value: 'cash', child: Text('Cash')),
                      DropdownMenuItem(value: 'cheque', child: Text('Cheque')),
                      DropdownMenuItem(value: 'card', child: Text('Card')),
                    ],
                    onChanged: (v) => setModal(() => mode = v ?? 'upi'),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: refCtrl,
                    decoration: const InputDecoration(
                      labelText: 'Reference / Note (optional)',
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
                  onPressed: saving ? null : () => Navigator.of(ctx).pop(false),
                  child: const Text('Cancel'),
                ),
                ElevatedButton(
                  style: invPrimaryButtonStyle(),
                  onPressed: saving
                      ? null
                      : () async {
                          final paise = invPaiseFromRupees(amtCtrl.text);
                          if (paise <= 0) {
                            setModal(
                              () => err = 'Enter a valid amount greater than ₹0.',
                            );
                            return;
                          }
                          setModal(() => saving = true);
                          try {
                            await widget.api.recordPurchasePayment(
                              invStr(po['id'], fallback: ''),
                              {
                                'amount_paise': paise,
                                'payment_method': mode,
                                if (refCtrl.text.trim().isNotEmpty)
                                  'note': refCtrl.text.trim(),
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
      ),
    );
    if (done == true) {
      PosToast.success('PO payment recorded.');
      _load();
    }
  }

  Future<void> _confirmCancelPo(Map<String, dynamic> po) async {
    final id = invStr(po['id'], fallback: '');
    final number = invStr(po['number'], fallback: 'PO');
    bool busy = false;
    final confirmed = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModal) => PosGradientModal(
          eyebrow: 'CANCEL PURCHASE ORDER',
          title: 'Cancel $number?',
          subtitle:
              'Suppliers will no longer be able to fulfill this purchase order.',
          icon: Icons.block_rounded,
          maxWidth: 420,
          maxHeight: 280,
          onClose: busy ? null : () => Navigator.of(ctx).pop(false),
          body: Padding(
            padding: const EdgeInsets.all(18),
            child: Text(
              'Cancel purchase order $number? This marks the order as cancelled and stops fulfillment.',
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
                onPressed: busy ? null : () => Navigator.of(ctx).pop(false),
                child: const Text('Keep PO'),
              ),
              ElevatedButton(
                style: invPrimaryButtonStyle(backgroundColor: PosTheme.rose),
                onPressed: busy
                    ? null
                    : () async {
                        setModal(() => busy = true);
                        try {
                          await widget.api.transitionPurchaseStatus(id, const {
                            'status': 'cancelled',
                            'reason': 'Cancelled by operator',
                          });
                          if (ctx.mounted) Navigator.of(ctx).pop(true);
                        } catch (e) {
                          if (ctx.mounted) {
                            setModal(() => busy = false);
                            PosToast.error(humanizePosError(e));
                          }
                        }
                      },
                child: Text(busy ? 'Cancelling...' : 'Cancel PO'),
              ),
            ],
          ),
        ),
      ),
    );
    if (confirmed == true) {
      PosToast.warning('Purchase order $number cancelled.');
      _load();
    }
  }

  Future<void> _confirmDeletePo(Map<String, dynamic> po) async {
    final id = invStr(po['id'], fallback: '');
    final number = invStr(po['number'], fallback: 'PO');
    bool busy = false;
    final confirmed = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModal) => PosGradientModal(
          eyebrow: 'DELETE PURCHASE ORDER',
          title: 'Delete $number?',
          subtitle: 'This action cannot be undone.',
          icon: Icons.delete_outline_rounded,
          maxWidth: 420,
          maxHeight: 260,
          onClose: busy ? null : () => Navigator.of(ctx).pop(false),
          body: Padding(
            padding: const EdgeInsets.all(18),
            child: Text(
              'Delete purchase order $number? This action cannot be undone.',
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
                onPressed: busy ? null : () => Navigator.of(ctx).pop(false),
                child: const Text('Cancel'),
              ),
              ElevatedButton(
                style: invPrimaryButtonStyle(backgroundColor: PosTheme.rose),
                onPressed: busy
                    ? null
                    : () async {
                        setModal(() => busy = true);
                        try {
                          await widget.api.deletePurchaseOrder(id);
                          if (ctx.mounted) Navigator.of(ctx).pop(true);
                        } catch (e) {
                          if (ctx.mounted) {
                            setModal(() => busy = false);
                            PosToast.error(humanizePosError(e));
                          }
                        }
                      },
                child: Text(busy ? 'Deleting...' : 'Delete'),
              ),
            ],
          ),
        ),
      ),
    );
    if (confirmed == true) {
      PosToast.warning('Purchase order $number deleted.');
      _load();
    }
  }

  Future<void> _downloadPoPdf(String id) async {
    try {
      final dl = await widget.api.downloadPurchasePdf(id);
      final saved = await ReportExportService.saveBytes(
        bytes: dl.bytes,
        filename: dl.filename,
        mimeType: dl.contentType,
      );
      PosToast.success('Saved ${saved.filename}', title: 'PO PDF Ready');
    } catch (e) {
      PosToast.error(humanizePosError(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_error != null && _purchases.isEmpty) {
      return PosErrorState(error: _error, onRetry: _load);
    }

    final base = _baseFiltered;
    final counts = _stageCounts(base);
    final visible = _applyStageFilter(base);

    final totalValue =
        visible.fold<int>(0, (s, p) => s + invInt(p['total_paise']));
    final totalPaid =
        visible.fold<int>(0, (s, p) => s + invInt(p['paid_paise']));
    final totalDue =
        visible.fold<int>(0, (s, p) => s + invInt(p['due_paise']));

    final hasFilters = _stageTab != 'all' ||
        _supplierFilter.isNotEmpty ||
        _paymentFilter.isNotEmpty ||
        _searchCtrl.text.trim().isNotEmpty;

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
              title: 'Purchase Orders',
              subtitle:
                  'Draft, order, receive stock via GRN, and settle payables against registered suppliers',
              loading: _loading,
              onRefresh: _load,
              actions: [
                if (_canGrn)
                  OutlinedButton.icon(
                    key: const ValueKey('po-qr-grn-btn'),
                    style: invOutlinedButtonStyle(),
                    onPressed: _openQrGrnScanner,
                    icon: const Icon(Icons.qr_code_scanner_rounded, size: 16),
                    label: const Text('Scan Delivery QR'),
                  ),
                if (_canManage)
                  ElevatedButton.icon(
                    key: const ValueKey('po-create-btn'),
                    style: invPrimaryButtonStyle(),
                    onPressed: () => _openCreateOrEditPoModal(),
                    icon: const Icon(Icons.add_rounded, size: 16),
                    label: const Text('New Purchase Order'),
                  ),
              ],
              bottomStrip: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  SingleChildScrollView(
                    scrollDirection: Axis.horizontal,
                    child: Row(
                      children: _stageTabs.map((s) {
                        return Padding(
                          padding: const EdgeInsets.only(right: 6),
                          child: InvTabChip(
                            label: s.$2,
                            count: counts[s.$1] ?? 0,
                            active: _stageTab == s.$1,
                            onTap: () => setState(() => _stageTab = s.$1),
                          ),
                        );
                      }).toList(),
                    ),
                  ),
                  const SizedBox(height: 10),
                  LayoutBuilder(
                    builder: (ctx, box) {
                      final narrow = box.maxWidth < 680;
                      final searchBox = TextField(
                        controller: _searchCtrl,
                        onChanged: (_) => setState(() {}),
                        decoration: InputDecoration(
                          hintText: 'Search PO #, supplier, or reference...',
                          isDense: true,
                          prefixIcon: const Icon(Icons.search_rounded, size: 16),
                          suffixIcon: _searchCtrl.text.isEmpty
                              ? null
                              : IconButton(
                                  onPressed: () =>
                                      setState(() => _searchCtrl.clear()),
                                  icon: const Icon(Icons.close_rounded,
                                      size: 16),
                                ),
                        ),
                      );
                      final supplierDropdown = DropdownButtonFormField<String>(
                        isExpanded: true,
                        initialValue: _suppliers.any((s) =>
                                invStr(s['id'], fallback: '') ==
                                _supplierFilter)
                            ? _supplierFilter
                            : '',
                        decoration: const InputDecoration(
                          isDense: true,
                          labelText: 'Supplier',
                        ),
                        items: [
                          const DropdownMenuItem(
                            value: '',
                            child: Text('All Suppliers'),
                          ),
                          ..._suppliers.map((s) => DropdownMenuItem<String>(
                                value: invStr(s['id'], fallback: ''),
                                child: Text(
                                  invStr(s['name']),
                                  overflow: TextOverflow.ellipsis,
                                ),
                              )),
                        ],
                        onChanged: (v) =>
                            setState(() => _supplierFilter = v ?? ''),
                      );
                      final paymentDropdown = DropdownButtonFormField<String>(
                        isExpanded: true,
                        initialValue: _paymentFilter,
                        decoration: const InputDecoration(
                          isDense: true,
                          labelText: 'Payment Status',
                        ),
                        items: const [
                          DropdownMenuItem(value: '', child: Text('All')),
                          DropdownMenuItem(value: 'paid', child: Text('Paid')),
                          DropdownMenuItem(
                            value: 'partial',
                            child: Text('Partial'),
                          ),
                          DropdownMenuItem(
                            value: 'unpaid',
                            child: Text('Unpaid'),
                          ),
                        ],
                        onChanged: (v) =>
                            setState(() => _paymentFilter = v ?? ''),
                      );
                      final resetBtn = hasFilters
                          ? OutlinedButton.icon(
                              style: invOutlinedButtonStyle(),
                              onPressed: () => setState(() {
                                _stageTab = 'all';
                                _supplierFilter = '';
                                _paymentFilter = '';
                                _searchCtrl.clear();
                              }),
                              icon: const Icon(Icons.close_rounded, size: 14),
                              label: const Text('Reset'),
                            )
                          : null;

                      if (narrow) {
                        return Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            searchBox,
                            const SizedBox(height: 8),
                            Row(
                              children: [
                                Expanded(child: supplierDropdown),
                                const SizedBox(width: 8),
                                Expanded(child: paymentDropdown),
                              ],
                            ),
                            if (resetBtn != null) ...[
                              const SizedBox(height: 8),
                              Align(
                                alignment: Alignment.centerRight,
                                child: resetBtn,
                              ),
                            ],
                          ],
                        );
                      }

                      return Row(
                        children: [
                          Expanded(flex: 3, child: searchBox),
                          const SizedBox(width: 10),
                          Expanded(flex: 2, child: supplierDropdown),
                          const SizedBox(width: 10),
                          SizedBox(width: 160, child: paymentDropdown),
                          if (resetBtn != null) ...[
                            const SizedBox(width: 8),
                            resetBtn,
                          ],
                        ],
                      );
                    },
                  ),
                ],
              ),
            ),
            const SizedBox(height: 14),
            PosKpiGrid(
              tiles: [
                PosKpiTile(
                  label: 'Purchase Orders',
                  value: '${visible.length}',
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
            else if (visible.isEmpty)
              const PosEmptyState(
                icon: Icons.receipt_long_outlined,
                title: 'No purchase orders match your filters',
                subtitle:
                    'Create a purchase order or scan a supplier delivery QR to post a GRN.',
              )
            else
              Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: visible.map((po) {
                  final id = invStr(po['id'], fallback: '');
                  final stage = _resolveStage(po);
                  final isTerminal =
                      stage == 'received' || stage == 'cancelled';
                  final canReceive = !isTerminal;
                  final canEdit = stage == 'quote_requested' ||
                      stage == 'quote_received';
                  final paidPaise = invInt(po['paid_paise']);
                  final duePaise = invInt(po['due_paise']);
                  final canCancel = !isTerminal && paidPaise <= 0;
                  final payStatus = invStr(
                    po['payment_status'],
                    fallback: duePaise > 0 ? 'unpaid' : 'paid',
                  ).toLowerCase();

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
                        LayoutBuilder(
                          builder: (ctx, box) {
                            final compact = box.maxWidth < 460;
                            final titleBlock = Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Wrap(
                                  spacing: 6,
                                  runSpacing: 4,
                                  crossAxisAlignment: WrapCrossAlignment.center,
                                  children: [
                                    Text(
                                      invStr(po['number'], fallback: 'PO'),
                                      style: const TextStyle(
                                        fontSize: 14.5,
                                        fontWeight: FontWeight.w900,
                                      ),
                                    ),
                                    InvStatusPill(label: _stageLabel(po)),
                                    InvStatusPill(
                                      label: payStatus,
                                      color: payStatus == 'paid'
                                          ? PosTheme.emerald
                                          : (payStatus == 'partial'
                                              ? PosTheme.amber
                                              : PosTheme.rose),
                                    ),
                                  ],
                                ),
                                const SizedBox(height: 4),
                                Text(
                                  '${invStr(po['supplier_name'], fallback: 'Supplier')} · ${invStr(po['store_name'], fallback: widget.storeName)} · ${invFormatDate(po['date'] ?? po['created_at'])}${invStr(po['order_reference'], fallback: '').isNotEmpty ? ' · Ref ${invStr(po['order_reference'])}' : ''}',
                                  style: TextStyle(
                                    fontSize: 12,
                                    color: PosTheme.mutedInkOf(context),
                                  ),
                                ),
                              ],
                            );
                            final amountBlock = Column(
                              crossAxisAlignment: compact
                                  ? CrossAxisAlignment.start
                                  : CrossAxisAlignment.end,
                              children: [
                                Text(
                                  PosFormat.inr(invInt(po['total_paise'])),
                                  style: const TextStyle(
                                    fontSize: 15,
                                    fontWeight: FontWeight.w900,
                                  ),
                                ),
                                Text(
                                  duePaise > 0
                                      ? 'Due ${PosFormat.inr(duePaise)}'
                                      : 'Settled',
                                  style: TextStyle(
                                    fontSize: 11.5,
                                    fontWeight: FontWeight.w700,
                                    color: duePaise > 0
                                        ? PosTheme.rose
                                        : PosTheme.emerald,
                                  ),
                                ),
                              ],
                            );

                            if (compact) {
                              return Column(
                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                children: [
                                  titleBlock,
                                  const SizedBox(height: 8),
                                  amountBlock,
                                ],
                              );
                            }
                            return Row(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Expanded(child: titleBlock),
                                const SizedBox(width: 12),
                                amountBlock,
                              ],
                            );
                          },
                        ),
                        const SizedBox(height: 10),
                        Wrap(
                          spacing: 8,
                          runSpacing: 8,
                          children: [
                            if (_canGrn && canReceive)
                              ElevatedButton.icon(
                                key: ValueKey(
                                  'po-grn-btn-${invStr(po['number'], fallback: id)}',
                                ),
                                style: invPrimaryButtonStyle(),
                                onPressed: () => _openReceiveGrnModal(po),
                                icon:
                                    const Icon(Icons.inventory_rounded, size: 15),
                                label: const Text('Receive GRN'),
                              ),
                            if (_canManage && stage != 'cancelled')
                              OutlinedButton.icon(
                                style: invOutlinedButtonStyle(),
                                onPressed: () async {
                                  try {
                                    await widget.api.notifyPurchaseSupplier(id);
                                    PosToast.success(
                                      'Supplier notification dispatched.',
                                    );
                                  } catch (e) {
                                    PosToast.error(humanizePosError(e));
                                  }
                                },
                                icon: const Icon(Icons.notifications_outlined,
                                    size: 15),
                                label: const Text('Notify'),
                              ),
                            if (_canManage &&
                                duePaise > 0 &&
                                stage != 'cancelled')
                              OutlinedButton.icon(
                                style: invOutlinedButtonStyle(),
                                onPressed: () => _openRecordPaymentModal(po),
                                icon: const Icon(Icons.payments_outlined,
                                    size: 15),
                                label: const Text('Record Payment'),
                              ),
                            OutlinedButton.icon(
                              style: invOutlinedButtonStyle(),
                              onPressed: () => _downloadPoPdf(id),
                              icon: const Icon(Icons.picture_as_pdf_outlined,
                                  size: 15),
                              label: const Text('PO PDF'),
                            ),
                            if (_canManage && canEdit)
                              OutlinedButton(
                                style: invOutlinedButtonStyle(),
                                onPressed: () =>
                                    _openCreateOrEditPoModal(existing: po),
                                child: const Text('Edit'),
                              ),
                            if (_canManage && canCancel)
                              OutlinedButton.icon(
                                key: ValueKey(
                                  'po-cancel-btn-${invStr(po['number'], fallback: id)}',
                                ),
                                style: invOutlinedButtonStyle(
                                  foregroundColor: PosTheme.rose,
                                  borderColor: PosTheme.rose
                                      .withValues(alpha: 0.4),
                                ),
                                onPressed: () => _confirmCancelPo(po),
                                icon: const Icon(Icons.block_rounded, size: 15),
                                label: const Text('Cancel PO'),
                              ),
                            if (_canManage)
                              IconButton(
                                tooltip: 'Delete purchase order',
                                onPressed: () => _confirmDeletePo(po),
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
                  );
                }).toList(),
              ),
          ],
        ),
      ),
    );
  }
}
