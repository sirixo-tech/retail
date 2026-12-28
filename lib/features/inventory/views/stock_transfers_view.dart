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
import '../pos_inventory_models.dart';
import '../widgets/pos_inventory_widgets.dart';

/// Module 3: Stock Transfers — Full 6-stage transfer list, Create Transfer Request
/// modal (destination, fleet vehicle, barcode-scannable line items), Stage Advance,
/// Receive Quantities, Discrepancy Resolve, Cancel, Challan PDF download, and
/// E-Way Bill JSON download & update.
class StockTransfersView extends StatefulWidget {
  final PosApiClient api;
  final PosUser user;
  final String storeId;
  final String storeName;
  final List<PosStore> locations;

  const StockTransfersView({
    super.key,
    required this.api,
    required this.user,
    required this.storeId,
    required this.storeName,
    required this.locations,
  });

  @override
  State<StockTransfersView> createState() => _StockTransfersViewState();
}

class _StockTransfersViewState extends State<StockTransfersView> {
  static const List<(String, String)> _stages = [
    ('all', 'All'),
    ('draft', 'Draft'),
    ('requested', 'Requested'),
    ('approved', 'Approved'),
    ('picking', 'Picking'),
    ('in_transit', 'In Transit'),
    ('received', 'Received'),
    ('discrepancy_open', 'Discrepancy'),
    ('cancelled', 'Cancelled'),
  ];

  bool _loading = true;
  Object? _error;
  String _stageFilter = 'all';
  List<Map<String, dynamic>> _transfers = const [];
  List<Map<String, dynamic>> _destinations = const [];
  List<Map<String, dynamic>> _vehicles = const [];

  bool get _canTransfer => widget.user.canAny(const [
        'inventory.transfer',
        'inventory.adjust',
        'warehouse.manage',
      ]);

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant StockTransfersView oldWidget) {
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
        widget.api.fetchTransfers(status: _stageFilter),
        widget.api
            .fetchTransferDestinations()
            .catchError((_) => <Map<String, dynamic>>[]),
        widget.api.fetchFleetVehicles().catchError((_) => <Map<String, dynamic>>[]),
      ]);
      if (!mounted) return;
      final trRes = results[0] as Map<String, dynamic>;
      setState(() {
        _transfers = invList(trRes['items']);
        _destinations = results[1] as List<Map<String, dynamic>>;
        _vehicles = results[2] as List<Map<String, dynamic>>;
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

  Future<void> _openCreateTransferModal() async {
    String sourceId = widget.storeId;
    final destOptions = _destinations.isNotEmpty
        ? _destinations
        : widget.locations
            .map((l) => {'id': l.id, 'name': l.name, 'location_role': l.locationRole})
            .toList();
    String destId = destOptions
            .where((d) => invStr(d['id'], fallback: '') != sourceId)
            .map((d) => invStr(d['id'], fallback: ''))
            .firstOrNull ??
        '';
    String transferType = 'replenishment';
    String vehicleId = '';
    final driverCtrl = TextEditingController();
    final notesCtrl = TextEditingController();
    final lines = <Map<String, dynamic>>[];
    List<Map<String, dynamic>> sourceItems = const [];
    bool loadingItems = true;
    bool saving = false;
    String? err;

    Future<void> loadSourceItems(String sid, StateSetter setModal) async {
      setModal(() => loadingItems = true);
      try {
        final res = await widget.api.fetchStoreItemsPaginated(sid, page: 1, perPage: 120);
        setModal(() {
          sourceItems = res.items;
          loadingItems = false;
        });
      } catch (_) {
        setModal(() => loadingItems = false);
      }
    }

    try {
      final created = await PosModal.show<bool>(
        context: context,
        builder: (ctx) => StatefulBuilder(
          builder: (ctx, setModal) {
            if (loadingItems && sourceItems.isEmpty && sourceId.isNotEmpty) {
              Future.microtask(() => loadSourceItems(sourceId, setModal));
            }
            return PosGradientModal(
              eyebrow: 'NEW INTER-LOCATION TRANSFER',
              title: 'Create Stock Transfer Request',
              subtitle: 'Move inventory between warehouses & retail stores with full audit trail',
              icon: Icons.local_shipping_outlined,
              maxWidth: 600,
              maxHeight: 680,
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
                            initialValue: widget.locations.any((l) => l.id == sourceId)
                                ? sourceId
                                : null,
                            decoration: const InputDecoration(labelText: 'Source Location *'),
                            items: widget.locations
                                .map((l) => DropdownMenuItem(
                                      value: l.id,
                                      child: Text(l.name, overflow: TextOverflow.ellipsis),
                                    ))
                                .toList(),
                            onChanged: (v) {
                              if (v == null) return;
                              setModal(() {
                                sourceId = v;
                                lines.clear();
                              });
                              loadSourceItems(v, setModal);
                            },
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: DropdownButtonFormField<String>(
                            isExpanded: true,
                            initialValue: destOptions.any((d) => invStr(d['id'], fallback: '') == destId)
                                ? destId
                                : null,
                            decoration: const InputDecoration(labelText: 'Destination *'),
                            items: destOptions
                                .where((d) => invStr(d['id'], fallback: '') != sourceId)
                                .map((d) => DropdownMenuItem<String>(
                                      value: invStr(d['id'], fallback: ''),
                                      child: Text(
                                        invStr(d['name']),
                                        overflow: TextOverflow.ellipsis,
                                      ),
                                    ))
                                .toList(),
                            onChanged: (v) => setModal(() => destId = v ?? ''),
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
                            initialValue: transferType,
                            decoration: const InputDecoration(labelText: 'Transfer Type'),
                            items: const [
                              DropdownMenuItem(value: 'replenishment', child: Text('Replenishment')),
                              DropdownMenuItem(value: 'inter_store', child: Text('Inter-Store')),
                              DropdownMenuItem(value: 'reverse_return', child: Text('Reverse Return')),
                              DropdownMenuItem(value: 'emergency', child: Text('Emergency')),
                            ],
                            onChanged: (v) => setModal(() => transferType = v ?? 'replenishment'),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: DropdownButtonFormField<String>(
                            isExpanded: true,
                            initialValue: vehicleId,
                            decoration: const InputDecoration(labelText: 'Fleet Vehicle (Optional)'),
                            items: [
                              const DropdownMenuItem(value: '', child: Text('Unassigned')),
                              ..._vehicles.map((v) => DropdownMenuItem<String>(
                                    value: invStr(v['id'], fallback: ''),
                                    child: Text(
                                      '${invStr(v['registration_number'], fallback: invStr(v['name']))} (${invStr(v['vehicle_type'], fallback: 'Van')})',
                                      overflow: TextOverflow.ellipsis,
                                    ),
                                  )),
                            ],
                            onChanged: (v) => setModal(() => vehicleId = v ?? ''),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 12),
                    Row(
                      children: [
                        Expanded(
                          child: TextField(
                            controller: driverCtrl,
                            decoration: const InputDecoration(labelText: 'Driver Name (Optional)'),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: TextField(
                            controller: notesCtrl,
                            decoration: const InputDecoration(labelText: 'Transfer Notes'),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 14),
                    Row(
                      children: [
                        Expanded(
                          child: DropdownButtonFormField<String>(
                            isExpanded: true,
                            initialValue: null,
                            decoration: const InputDecoration(
                              labelText: 'Add Item to Transfer',
                              isDense: true,
                            ),
                            items: sourceItems
                                .map((it) => DropdownMenuItem<String>(
                                      value: invStr(it['id'], fallback: ''),
                                      child: Text(
                                        '${invStr(it['name'])} (${PosFormat.qty(invDouble(it['on_hand']))} avail)',
                                        overflow: TextOverflow.ellipsis,
                                      ),
                                    ))
                                .toList(),
                            onChanged: (id) {
                              if (id == null) return;
                              final found = sourceItems
                                  .where((i) => invStr(i['id'], fallback: '') == id)
                                  .firstOrNull;
                              if (found == null) return;
                              if (lines.any((l) => l['store_item_id'] == id)) return;
                              setModal(() {
                                lines.add({
                                  'store_item_id': id,
                                  'name': invStr(found['name']),
                                  'sku': invStr(found['sku']),
                                  'available': invDouble(found['on_hand']),
                                  'qty': 1.0,
                                });
                              });
                            },
                          ),
                        ),
                        const SizedBox(width: 8),
                        IconButton.filledTonal(
                          tooltip: 'Scan barcode to add item',
                          onPressed: () async {
                            await openInventoryBarcodeScanner(
                              context: ctx,
                              onCodeScanned: (code) async {
                                final q = code.toLowerCase();
                                final match = sourceItems.where((i) {
                                  return invStr(i['barcode'], fallback: '').toLowerCase() == q ||
                                      invStr(i['sku'], fallback: '').toLowerCase() == q;
                                }).firstOrNull;
                                if (match == null) {
                                  return PosBarcodeScanFeedback(
                                    matched: false,
                                    message: 'Not found in source stock: $code',
                                  );
                                }
                                final id = invStr(match['id'], fallback: '');
                                setModal(() {
                                  final ex = lines.where((l) => l['store_item_id'] == id).firstOrNull;
                                  if (ex != null) {
                                    ex['qty'] = invDouble(ex['qty']) + 1;
                                  } else {
                                    lines.add({
                                      'store_item_id': id,
                                      'name': invStr(match['name']),
                                      'sku': invStr(match['sku']),
                                      'available': invDouble(match['on_hand']),
                                      'qty': 1.0,
                                    });
                                  }
                                });
                                return PosBarcodeScanFeedback(
                                  matched: true,
                                  message: 'Added ${invStr(match['name'])}',
                                );
                              },
                            );
                          },
                          icon: const Icon(Icons.qr_code_scanner_rounded, size: 18),
                        ),
                      ],
                    ),
                    const SizedBox(height: 10),
                    ...lines.asMap().entries.map((entry) {
                      final i = entry.key;
                      final ln = entry.value;
                      return Container(
                        margin: const EdgeInsets.only(bottom: 6),
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                        decoration: BoxDecoration(
                          color: PosTheme.mutedSurfaceOf(ctx),
                          borderRadius: BorderRadius.circular(10),
                        ),
                        child: Row(
                          children: [
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    invStr(ln['name']),
                                    style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700),
                                  ),
                                  Text(
                                    'Avail: ${PosFormat.qty(invDouble(ln['available']))}',
                                    style: TextStyle(fontSize: 11, color: PosTheme.mutedInkOf(ctx)),
                                  ),
                                ],
                              ),
                            ),
                            SizedBox(
                              width: 82,
                              child: TextFormField(
                                initialValue: PosFormat.qty(invDouble(ln['qty'])),
                                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                                textAlign: TextAlign.center,
                                decoration: const InputDecoration(
                                  isDense: true,
                                  labelText: 'Qty',
                                  contentPadding: EdgeInsets.symmetric(horizontal: 6, vertical: 6),
                                ),
                                onChanged: (v) {
                                  ln['qty'] = double.tryParse(v.trim()) ?? 0;
                                },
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
                    onPressed: saving
                        ? null
                        : () async {
                            if (sourceId.isEmpty || destId.isEmpty || lines.isEmpty) {
                              setModal(() => err = 'Select source, destination, and at least one item.');
                              return;
                            }
                            setModal(() {
                              saving = true;
                              err = null;
                            });
                            try {
                              await widget.api.createTransferRequest(sourceId, {
                                'to_store_id': destId,
                                'transfer_type': transferType,
                                if (vehicleId.isNotEmpty) 'fleet_vehicle_id': vehicleId,
                                if (driverCtrl.text.trim().isNotEmpty)
                                  'driver_name': driverCtrl.text.trim(),
                                if (notesCtrl.text.trim().isNotEmpty)
                                  'notes': notesCtrl.text.trim(),
                                'lines': lines
                                    .map((l) => {
                                          'store_item_id': l['store_item_id'],
                                          'requested_qty': invDouble(l['qty']).clamp(0.001, 999999),
                                        })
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
                    icon: const Icon(Icons.send_rounded, size: 15),
                    label: Text(saving ? 'Creating...' : 'Create Transfer'),
                  ),
                ],
              ),
            );
          },
        ),
      );
      if (created == true) {
        PosToast.success('Stock transfer request created.');
        _load();
      }
    } finally {
      driverCtrl.dispose();
      notesCtrl.dispose();
    }
  }

  Future<void> _advanceStage(Map<String, dynamic> tr, String nextStage) async {
    final storeId = invStr(tr['from_store_id'], fallback: widget.storeId);
    final id = invStr(tr['id'], fallback: '');
    try {
      await widget.api.advanceTransferStage(storeId, id, {'stage': nextStage});
      PosToast.success('Transfer moved to ${nextStage.replaceAll('_', ' ')}.');
      _load();
    } catch (e) {
      PosToast.error(humanizePosError(e));
    }
  }

  Future<void> _openReceiveModal(Map<String, dynamic> tr) async {
    final trId = invStr(tr['id'], fallback: '');
    final destStoreId = invStr(tr['to_store_id'], fallback: widget.storeId);
    final rawLines = invList(tr['lines']);
    final qtyCtrls = <String, TextEditingController>{};
    final dmgCtrls = <String, TextEditingController>{};
    for (final ln in rawLines) {
      final lid = invStr(ln['id'], fallback: '');
      final dispatched = invDouble(ln['dispatched_qty'] ?? ln['approved_qty'] ?? ln['qty'] ?? ln['requested_qty']);
      qtyCtrls[lid] = TextEditingController(text: PosFormat.qty(dispatched));
      dmgCtrls[lid] = TextEditingController(text: '0');
    }
    final notesCtrl = TextEditingController();
    bool saving = false;
    String? err;

    try {
      final done = await PosModal.show<bool>(
        context: context,
        builder: (ctx) => StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'RECEIVE TRANSFER',
            title: invStr(tr['transfer_number'], fallback: 'Transfer'),
            subtitle: '${invStr(tr['from_store_name'])} → ${invStr(tr['to_store_name'])}',
            icon: Icons.move_to_inbox_rounded,
            maxWidth: 540,
            maxHeight: 600,
            onClose: saving ? null : () => Navigator.of(ctx).pop(false),
            body: SingleChildScrollView(
              padding: const EdgeInsets.all(18),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  ...rawLines.map((ln) {
                    final lid = invStr(ln['id'], fallback: '');
                    final exp = invDouble(ln['dispatched_qty'] ?? ln['qty'] ?? ln['requested_qty']);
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
                                  invStr(ln['item_name'], fallback: invStr(ln['sku'])),
                                  style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700),
                                ),
                                Text(
                                  'Dispatched: ${PosFormat.qty(exp)}',
                                  style: TextStyle(fontSize: 11, color: PosTheme.mutedInkOf(ctx)),
                                ),
                              ],
                            ),
                          ),
                          SizedBox(
                            width: 78,
                            child: TextField(
                              controller: qtyCtrls[lid],
                              keyboardType: const TextInputType.numberWithOptions(decimal: true),
                              decoration: const InputDecoration(isDense: true, labelText: 'Recv'),
                            ),
                          ),
                          const SizedBox(width: 8),
                          SizedBox(
                            width: 72,
                            child: TextField(
                              controller: dmgCtrls[lid],
                              keyboardType: const TextInputType.numberWithOptions(decimal: true),
                              decoration: const InputDecoration(isDense: true, labelText: 'Dmg'),
                            ),
                          ),
                        ],
                      ),
                    );
                  }),
                  const SizedBox(height: 8),
                  TextField(
                    controller: notesCtrl,
                    decoration: const InputDecoration(labelText: 'Receiving / Variance Notes'),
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
                          setModal(() {
                            saving = true;
                            err = null;
                          });
                          try {
                            await widget.api.receiveTransfer(destStoreId, trId, {
                              'lines': rawLines.map((ln) {
                                final lid = invStr(ln['id'], fallback: '');
                                return {
                                  'line_id': lid,
                                  'received_qty': double.tryParse(qtyCtrls[lid]!.text.trim()) ?? 0,
                                  'damaged_qty': double.tryParse(dmgCtrls[lid]!.text.trim()) ?? 0,
                                };
                              }).toList(),
                              if (notesCtrl.text.trim().isNotEmpty)
                                'variance_notes': notesCtrl.text.trim(),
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
                  child: Text(saving ? 'Receiving...' : 'Post Receipt'),
                ),
              ],
            ),
          ),
        ),
      );
      if (done == true) {
        PosToast.success('Transfer received & stock credited.');
        _load();
      }
    } finally {
      for (final c in qtyCtrls.values) {
        c.dispose();
      }
      for (final c in dmgCtrls.values) {
        c.dispose();
      }
      notesCtrl.dispose();
    }
  }

  Future<void> _openResolveDiscrepancyModal(Map<String, dynamic> tr) async {
    String resolution = 'accept_short';
    final notesCtrl = TextEditingController();
    bool saving = false;
    String? err;
    try {
      final done = await PosModal.show<bool>(
        context: context,
        builder: (ctx) => StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'RESOLVE TRANSFER DISCREPANCY',
            title: invStr(tr['transfer_number'], fallback: 'Transfer'),
            icon: Icons.rule_rounded,
            maxWidth: 440,
            maxHeight: 400,
            onClose: saving ? null : () => Navigator.of(ctx).pop(false),
            body: Padding(
              padding: const EdgeInsets.all(18),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  DropdownButtonFormField<String>(
                    isExpanded: true,
                    initialValue: resolution,
                    decoration: const InputDecoration(labelText: 'Resolution Action *'),
                    items: const [
                      DropdownMenuItem(value: 'accept_short', child: Text('Accept Short Delivery')),
                      DropdownMenuItem(value: 'restock_source', child: Text('Restock Missing Qty to Source')),
                      DropdownMenuItem(value: 'write_off', child: Text('Write Off Transit Loss')),
                      DropdownMenuItem(value: 'close', child: Text('Close Discrepancy')),
                    ],
                    onChanged: (v) => setModal(() => resolution = v ?? 'accept_short'),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: notesCtrl,
                    decoration: const InputDecoration(labelText: 'Resolution Notes'),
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
                          setModal(() => saving = true);
                          try {
                            await widget.api.resolveTransferDiscrepancy(
                              invStr(tr['from_store_id'], fallback: widget.storeId),
                              invStr(tr['id'], fallback: ''),
                              {
                                'resolution': resolution,
                                if (notesCtrl.text.trim().isNotEmpty)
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
                  child: Text(saving ? 'Resolving...' : 'Resolve'),
                ),
              ],
            ),
          ),
        ),
      );
      if (done == true) {
        PosToast.success('Transfer discrepancy resolved.');
        _load();
      }
    } finally {
      notesCtrl.dispose();
    }
  }

  Future<void> _openCancelModal(Map<String, dynamic> tr) async {
    final ctrl = TextEditingController(text: 'Cancelled from POS');
    bool saving = false;
    String? err;
    try {
      final done = await PosModal.show<bool>(
        context: context,
        builder: (ctx) => StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'CANCEL TRANSFER',
            title: invStr(tr['transfer_number'], fallback: 'Transfer'),
            subtitle: 'In-transit stock returns atomically to the source warehouse',
            icon: Icons.cancel_outlined,
            maxWidth: 420,
            maxHeight: 330,
            onClose: saving ? null : () => Navigator.of(ctx).pop(false),
            body: Padding(
              padding: const EdgeInsets.all(18),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  TextField(
                    controller: ctrl,
                    decoration: const InputDecoration(labelText: 'Cancellation Reason *'),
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
                  child: const Text('Back'),
                ),
                const SizedBox(width: 8),
                ElevatedButton(
                  style: ElevatedButton.styleFrom(backgroundColor: PosTheme.rose),
                  onPressed: saving
                      ? null
                      : () async {
                          setModal(() => saving = true);
                          try {
                            await widget.api.cancelTransfer(
                              invStr(tr['from_store_id'], fallback: widget.storeId),
                              invStr(tr['id'], fallback: ''),
                              reason: ctrl.text.trim(),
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
                  child: Text(saving ? 'Cancelling...' : 'Cancel Transfer'),
                ),
              ],
            ),
          ),
        ),
      );
      if (done == true) {
        PosToast.warning('Stock transfer cancelled.');
        _load();
      }
    } finally {
      ctrl.dispose();
    }
  }

  Future<void> _openEwayBillModal(Map<String, dynamic> tr) async {
    final ewbCtrl = TextEditingController(text: invStr(tr['eway_bill_no'], fallback: ''));
    final vehCtrl = TextEditingController(text: invStr(tr['vehicle_number'], fallback: ''));
    final transCtrl = TextEditingController(text: invStr(tr['transporter_name'], fallback: ''));
    final distCtrl = TextEditingController(
      text: tr['approx_distance_km'] != null ? '${tr['approx_distance_km']}' : '',
    );
    String mode = 'road';
    bool saving = false;
    String? err;
    try {
      final done = await PosModal.show<bool>(
        context: context,
        builder: (ctx) => StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'GST E-WAY BILL DETAILS',
            title: invStr(tr['transfer_number'], fallback: 'Transfer'),
            icon: Icons.description_outlined,
            maxWidth: 460,
            maxHeight: 500,
            onClose: saving ? null : () => Navigator.of(ctx).pop(false),
            body: SingleChildScrollView(
              padding: const EdgeInsets.all(18),
              child: Column(
                children: [
                  TextField(
                    controller: ewbCtrl,
                    decoration: const InputDecoration(labelText: 'E-Way Bill Number (12-digit)'),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: vehCtrl,
                    decoration: const InputDecoration(labelText: 'Vehicle Number'),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: transCtrl,
                    decoration: const InputDecoration(labelText: 'Transporter Name'),
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Expanded(
                        child: DropdownButtonFormField<String>(
                          isExpanded: true,
                          initialValue: mode,
                          decoration: const InputDecoration(labelText: 'Mode'),
                          items: const [
                            DropdownMenuItem(value: 'road', child: Text('Road')),
                            DropdownMenuItem(value: 'rail', child: Text('Rail')),
                            DropdownMenuItem(value: 'air', child: Text('Air')),
                            DropdownMenuItem(value: 'ship', child: Text('Ship')),
                          ],
                          onChanged: (v) => setModal(() => mode = v ?? 'road'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: distCtrl,
                          keyboardType: TextInputType.number,
                          decoration: const InputDecoration(labelText: 'Distance (km)'),
                        ),
                      ),
                    ],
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
                          setModal(() => saving = true);
                          try {
                            await widget.api.updateTransferEwayBill(
                              invStr(tr['id'], fallback: ''),
                              {
                                'eway_bill_no': ewbCtrl.text.trim(),
                                'vehicle_number': vehCtrl.text.trim(),
                                'transporter_name': transCtrl.text.trim(),
                                'transport_mode': mode,
                                if (int.tryParse(distCtrl.text.trim()) != null)
                                  'approx_distance_km': int.parse(distCtrl.text.trim()),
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
                  child: Text(saving ? 'Saving...' : 'Save E-Way Bill'),
                ),
              ],
            ),
          ),
        ),
      );
      if (done == true) {
        PosToast.success('Updated E-Way Bill details.');
        _load();
      }
    } finally {
      ewbCtrl.dispose();
      vehCtrl.dispose();
      transCtrl.dispose();
      distCtrl.dispose();
    }
  }

  Future<void> _downloadChallan(String id) async {
    try {
      final dl = await widget.api.downloadTransferChallanPdf(id);
      final saved = await ReportExportService.saveBytes(
        bytes: dl.bytes,
        filename: dl.filename,
        mimeType: dl.contentType,
      );
      PosToast.success('Saved ${saved.filename}', title: 'Challan PDF Ready');
    } catch (e) {
      PosToast.error(humanizePosError(e));
    }
  }

  Future<void> _downloadEwayJson(String id) async {
    try {
      final dl = await widget.api.downloadTransferEwayBillJson(id);
      final saved = await ReportExportService.saveBytes(
        bytes: dl.bytes,
        filename: dl.filename,
        mimeType: 'application/json',
      );
      PosToast.success('Saved ${saved.filename}', title: 'E-Way Bill JSON Ready');
    } catch (e) {
      PosToast.error(humanizePosError(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_error != null && _transfers.isEmpty) {
      return PosErrorState(error: _error, onRetry: _load);
    }

    return RefreshIndicator(
      onRefresh: _load,
      child: SingleChildScrollView(
        key: const ValueKey('inv-stock-transfers-view'),
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            InvModuleHeader(
              eyebrow: 'TRANSFERS & FULFILLMENT / 6-STAGE WORKFLOW',
              title: 'Stock Transfers',
              subtitle: 'Draft → Requested → Approved → Picking → In Transit → Received · Challan & E-Way Bill',
              loading: _loading,
              onRefresh: _load,
              actions: [
                if (_canTransfer)
                  ElevatedButton.icon(
                    key: const ValueKey('transfer-create-btn'),
                    onPressed: _openCreateTransferModal,
                    icon: const Icon(Icons.add_rounded, size: 16),
                    label: const Text('New Transfer', style: TextStyle(fontSize: 12.5)),
                  ),
              ],
              bottomStrip: SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                child: Row(
                  children: _stages.map((s) {
                    return Padding(
                      padding: const EdgeInsets.only(right: 6),
                      child: InvTabChip(
                        key: ValueKey('transfer-stage-${s.$1}'),
                        label: s.$2,
                        active: _stageFilter == s.$1,
                        onTap: () {
                          setState(() => _stageFilter = s.$1);
                          _load();
                        },
                      ),
                    );
                  }).toList(),
                ),
              ),
            ),
            const SizedBox(height: 14),
            if (_loading && _transfers.isEmpty)
              const Padding(
                padding: EdgeInsets.all(36),
                child: Center(child: CircularProgressIndicator()),
              )
            else if (_transfers.isEmpty)
              const PosEmptyState(
                icon: Icons.local_shipping_outlined,
                title: 'No stock transfers found',
                subtitle: 'Create a transfer request to replenish retail branches from your warehouse.',
              )
            else
              Column(
                children: _transfers.map((tr) {
                  final id = invStr(tr['id'], fallback: '');
                  final status = invStr(tr['status'], fallback: 'draft').toLowerCase();
                  final lines = invList(tr['lines']);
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
                                        invStr(tr['transfer_number'], fallback: 'TRF'),
                                        style: const TextStyle(
                                          fontSize: 14,
                                          fontWeight: FontWeight.w900,
                                        ),
                                      ),
                                      const SizedBox(width: 8),
                                      InvStatusPill(label: status),
                                    ],
                                  ),
                                  const SizedBox(height: 3),
                                  Text(
                                    '${invStr(tr['from_store_name'], fallback: 'Source')} → ${invStr(tr['to_store_name'], fallback: 'Destination')} · ${lines.length} line(s) · ${invFormatDateTime(tr['created_at'])}',
                                    style: TextStyle(
                                      fontSize: 12,
                                      color: PosTheme.mutedInkOf(context),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                        if (invStr(tr['eway_bill_no'], fallback: '').isNotEmpty ||
                            invStr(tr['vehicle_number'], fallback: '').isNotEmpty) ...[
                          const SizedBox(height: 6),
                          Text(
                            'Vehicle: ${invStr(tr['vehicle_number'])} · E-Way Bill: ${invStr(tr['eway_bill_no'])}',
                            style: TextStyle(fontSize: 11.5, color: PosTheme.mutedInkOf(context)),
                          ),
                        ],
                        const SizedBox(height: 10),
                        Wrap(
                          spacing: 8,
                          runSpacing: 8,
                          children: [
                            if (_canTransfer && status == 'draft')
                              ElevatedButton(
                                onPressed: () => _advanceStage(tr, 'requested'),
                                child: const Text('Submit Request', style: TextStyle(fontSize: 12)),
                              ),
                            if (_canTransfer && status == 'requested')
                              ElevatedButton(
                                onPressed: () => _advanceStage(tr, 'approved'),
                                child: const Text('Approve', style: TextStyle(fontSize: 12)),
                              ),
                            if (_canTransfer && status == 'approved')
                              ElevatedButton(
                                onPressed: () => _advanceStage(tr, 'picking'),
                                child: const Text('Start Picking', style: TextStyle(fontSize: 12)),
                              ),
                            if (_canTransfer && status == 'picking')
                              ElevatedButton(
                                onPressed: () => _advanceStage(tr, 'in_transit'),
                                child: const Text('Dispatch (In Transit)', style: TextStyle(fontSize: 12)),
                              ),
                            if (_canTransfer && status == 'in_transit')
                              ElevatedButton.icon(
                                onPressed: () => _openReceiveModal(tr),
                                icon: const Icon(Icons.move_to_inbox_rounded, size: 15),
                                label: const Text('Receive Goods', style: TextStyle(fontSize: 12)),
                              ),
                            if (_canTransfer &&
                                (status == 'discrepancy_open' || status == 'partially_received'))
                              ElevatedButton(
                                style: ElevatedButton.styleFrom(backgroundColor: PosTheme.amber),
                                onPressed: () => _openResolveDiscrepancyModal(tr),
                                child: const Text('Resolve Discrepancy', style: TextStyle(fontSize: 12)),
                              ),
                            if (_canTransfer &&
                                !['received', 'cancelled', 'closed', 'rejected'].contains(status))
                              OutlinedButton(
                                onPressed: () => _openCancelModal(tr),
                                child: const Text('Cancel', style: TextStyle(fontSize: 12, color: PosTheme.rose)),
                              ),
                            OutlinedButton.icon(
                              onPressed: () => _downloadChallan(id),
                              icon: const Icon(Icons.picture_as_pdf_outlined, size: 15),
                              label: const Text('Challan PDF', style: TextStyle(fontSize: 12)),
                            ),
                            OutlinedButton.icon(
                              onPressed: () => _downloadEwayJson(id),
                              icon: const Icon(Icons.download_rounded, size: 15),
                              label: const Text('E-Way JSON', style: TextStyle(fontSize: 12)),
                            ),
                            if (_canTransfer)
                              OutlinedButton.icon(
                                onPressed: () => _openEwayBillModal(tr),
                                icon: const Icon(Icons.edit_note_rounded, size: 15),
                                label: const Text('Edit E-Way Bill', style: TextStyle(fontSize: 12)),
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
