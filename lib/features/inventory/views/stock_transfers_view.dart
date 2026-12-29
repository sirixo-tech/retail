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

/// Module 6: Stock Transfers — Strict Web Console parity:
/// - Stage filter tabs including `Partial` (`partially_received`) & `Closed` + Search bar
/// - Create Transfer modal: auto-derived transfer type + `Mark urgent` checkbox +
///   `Save as Draft first` toggle (NO invented Transfer Type dropdown, NO Driver Name input!)
/// - Receive Goods enabled on both `in_transit` AND `partially_received` (NO invented Receiving/Variance Notes!)
/// - Crisp 1-click confirmation dialog on Cancel (NO free-text Cancel reason modal!)
/// - E-Way Bill modal includes `EWB Valid Until` (`eway_bill_valid_until`) & `Transporter GSTIN` (`transporter_id`)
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
    ('partially_received', 'Partial'),
    ('discrepancy_open', 'Discrepancy'),
    ('received', 'Received'),
    ('closed', 'Closed'),
    ('cancelled', 'Cancelled'),
  ];

  final TextEditingController _searchCtrl = TextEditingController();
  bool _loading = true;
  Object? _error;
  String _stageFilter = 'all';
  List<Map<String, dynamic>> _transfers = const [];
  List<Map<String, dynamic>> _destinations = const [];
  List<Map<String, dynamic>> _vehicles = const [];
  List<Map<String, dynamic>> _drivers = const [];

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
        widget.api.fetchTransfers(status: _stageFilter),
        widget.api
            .fetchTransferDestinations()
            .catchError((_) => <Map<String, dynamic>>[]),
        widget.api.fetchFleetVehicles().catchError((_) => <Map<String, dynamic>>[]),
        widget.api.fetchFleetDrivers().catchError((_) => <Map<String, dynamic>>[]),
      ]);
      if (!mounted) return;
      final trRes = results[0] as Map<String, dynamic>;
      setState(() {
        _transfers = invList(trRes['items']);
        _destinations = results[1] as List<Map<String, dynamic>>;
        _vehicles = results[2] as List<Map<String, dynamic>>;
        _drivers = results[3] as List<Map<String, dynamic>>;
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

  String _deriveTransferType({
    required String sourceId,
    required String destId,
    required List<Map<String, dynamic>> destOptions,
    required bool isUrgent,
  }) {
    if (isUrgent) return 'emergency';
    final fromLoc = widget.locations.where((l) => l.id == sourceId).firstOrNull;
    final fromIsWh = fromLoc?.isWarehouse ?? false;
    final destMatch = destOptions.where((d) => invStr(d['id'], fallback: '') == destId).firstOrNull;
    final destRole = invStr(destMatch?['location_role'], fallback: 'store').toLowerCase();
    final destIsWh = destRole == 'warehouse' || destRole == 'dark_store';
    if (fromIsWh && !destIsWh) return 'replenishment';
    if (!fromIsWh && destIsWh) return 'reverse_return';
    return 'inter_store';
  }

  String _driverIdOf(Map<String, dynamic> d) =>
      invStr(d['id'] ?? d['staff_id'] ?? d['driver_id'], fallback: '');

  String _driverLabelOf(Map<String, dynamic> d) {
    final name = invStr(d['name'] ?? d['staff_name'], fallback: 'Driver');
    final phone = invStr(d['phone'] ?? d['staff_phone'], fallback: '');
    return phone.isNotEmpty ? '$name ($phone)' : name;
  }

  Widget _buildTransportSection(
    BuildContext ctx, {
    required String transportMode,
    required ValueChanged<String> onModeChanged,
    required String vehicleId,
    required ValueChanged<String> onVehicleChanged,
    required String driverId,
    required ValueChanged<String> onDriverChanged,
    required bool createFleetTrip,
    required ValueChanged<bool> onCreateFleetTripChanged,
    required TextEditingController vehicleNumCtrl,
    required TextEditingController driverNameCtrl,
    required TextEditingController driverPhoneCtrl,
    required TextEditingController carrierNameCtrl,
    required TextEditingController routeNameCtrl,
  }) {
    final validVehicleId = _vehicles.any(
      (v) => invStr(v['id'], fallback: '') == vehicleId,
    )
        ? vehicleId
        : '';
    final validDriverId = _drivers.any((d) => _driverIdOf(d) == driverId)
        ? driverId
        : '';

    return Container(
      key: const ValueKey('transfer-transport-section'),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: PosTheme.mutedSurfaceOf(ctx),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: PosTheme.borderOf(ctx)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              const Icon(Icons.local_shipping_outlined, size: 15),
              const SizedBox(width: 6),
              const Expanded(
                child: Text(
                  'Transport & Live Fleet Tracking',
                  style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800),
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            runSpacing: 6,
            children: [
              InvTabChip(
                key: const ValueKey('transfer-transport-fleet'),
                label: 'In-House Fleet',
                active: transportMode == 'fleet',
                accent: PosTheme.emerald,
                onTap: () => onModeChanged('fleet'),
              ),
              InvTabChip(
                key: const ValueKey('transfer-transport-manual'),
                label: 'Manual / External Carrier',
                active: transportMode == 'manual',
                accent: PosTheme.sky,
                onTap: () => onModeChanged('manual'),
              ),
            ],
          ),
          const SizedBox(height: 10),
          if (transportMode == 'fleet') ...[
            DropdownButtonFormField<String>(
              key: const ValueKey('transfer-fleet-vehicle-dropdown'),
              isExpanded: true,
              initialValue: validVehicleId,
              decoration:
                  const InputDecoration(labelText: 'Fleet Vehicle (Optional)'),
              items: [
                const DropdownMenuItem(value: '', child: Text('Unassigned')),
                ..._vehicles.map((v) => DropdownMenuItem<String>(
                      value: invStr(v['id'], fallback: ''),
                      child: Text(
                        '${invStr(v['registration_number'] ?? v['plate_number'], fallback: invStr(v['name']))} (${invStr(v['vehicle_type'], fallback: 'Van')})',
                        overflow: TextOverflow.ellipsis,
                      ),
                    )),
              ],
              onChanged: (v) => onVehicleChanged(v ?? ''),
            ),
            const SizedBox(height: 10),
            DropdownButtonFormField<String>(
              key: const ValueKey('transfer-fleet-driver-dropdown'),
              isExpanded: true,
              initialValue: validDriverId,
              decoration:
                  const InputDecoration(labelText: 'Fleet Driver (Optional)'),
              items: [
                const DropdownMenuItem(value: '', child: Text('Unassigned')),
                ..._drivers.map((d) => DropdownMenuItem<String>(
                      value: _driverIdOf(d),
                      child: Text(
                        _driverLabelOf(d),
                        overflow: TextOverflow.ellipsis,
                      ),
                    )),
              ],
              onChanged: (v) => onDriverChanged(v ?? ''),
            ),
            const SizedBox(height: 10),
            TextField(
              key: const ValueKey('transfer-route-name-input'),
              controller: routeNameCtrl,
              decoration: const InputDecoration(
                labelText: 'Route Name (Optional)',
                hintText: 'e.g. Morning North-Hub Replenishment',
              ),
            ),
            const SizedBox(height: 4),
            Material(
              type: MaterialType.transparency,
              child: SwitchListTile.adaptive(
                key: const ValueKey('transfer-create-fleet-trip-switch'),
                dense: true,
                contentPadding: EdgeInsets.zero,
                title: const Text(
                  'Create Tracked Fleet Trip',
                  style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700),
                ),
                subtitle: const Text(
                  'Auto-dispatches a live branch replenishment trip to the Driver App.',
                  style: TextStyle(fontSize: 11),
                ),
                value: createFleetTrip,
                onChanged: onCreateFleetTripChanged,
              ),
            ),
          ] else ...[
            Row(
              children: [
                Expanded(
                  child: TextField(
                    key: const ValueKey('transfer-vehicle-number-input'),
                    controller: vehicleNumCtrl,
                    textCapitalization: TextCapitalization.characters,
                    decoration: const InputDecoration(
                      labelText: 'Vehicle #',
                      hintText: 'e.g. KA01AB1234',
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: TextField(
                    key: const ValueKey('transfer-carrier-name-input'),
                    controller: carrierNameCtrl,
                    decoration: const InputDecoration(
                      labelText: 'Carrier Name',
                      hintText: 'e.g. Porter / BlueDart',
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 10),
            Row(
              children: [
                Expanded(
                  child: TextField(
                    key: const ValueKey('transfer-driver-name-input'),
                    controller: driverNameCtrl,
                    decoration: const InputDecoration(labelText: 'Driver Name'),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: TextField(
                    key: const ValueKey('transfer-driver-phone-input'),
                    controller: driverPhoneCtrl,
                    keyboardType: TextInputType.phone,
                    decoration:
                        const InputDecoration(labelText: 'Driver Phone'),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 10),
            TextField(
              key: const ValueKey('transfer-route-name-input'),
              controller: routeNameCtrl,
              decoration: const InputDecoration(
                labelText: 'Route Name (Optional)',
                hintText: 'e.g. NH-48 Express Run',
              ),
            ),
          ],
        ],
      ),
    );
  }

  Map<String, dynamic> _collectTransportPayload({
    required String transportMode,
    required String vehicleId,
    required String driverId,
    required bool createFleetTrip,
    required TextEditingController vehicleNumCtrl,
    required TextEditingController driverNameCtrl,
    required TextEditingController driverPhoneCtrl,
    required TextEditingController carrierNameCtrl,
    required TextEditingController routeNameCtrl,
  }) {
    final routeName = routeNameCtrl.text.trim();
    if (transportMode == 'fleet') {
      final selectedVeh = _vehicles
          .where((v) => invStr(v['id'], fallback: '') == vehicleId)
          .firstOrNull;
      final selectedDriver = _drivers
          .where((d) => _driverIdOf(d) == driverId)
          .firstOrNull;
      final vehReg = invStr(
        selectedVeh?['registration_number'] ?? selectedVeh?['plate_number'],
        fallback: '',
      );
      final drvName = invStr(
        selectedDriver?['name'] ??
            selectedDriver?['staff_name'] ??
            selectedVeh?['assigned_driver_name'],
        fallback: '',
      );
      final drvPhone = invStr(
        selectedDriver?['phone'] ??
            selectedDriver?['staff_phone'] ??
            selectedVeh?['assigned_driver_phone'],
        fallback: '',
      );
      return {
        if (vehicleId.isNotEmpty) 'fleet_vehicle_id': vehicleId,
        if (driverId.isNotEmpty) 'driver_id': driverId,
        if (vehReg.isNotEmpty) 'vehicle_number': vehReg,
        if (drvName.isNotEmpty) 'driver_name': drvName,
        if (drvPhone.isNotEmpty) 'driver_phone': drvPhone,
        if (routeName.isNotEmpty) 'route_name': routeName,
        'create_fleet_trip': createFleetTrip,
      };
    }

    final vehNum = vehicleNumCtrl.text.trim();
    final drvName = driverNameCtrl.text.trim();
    final drvPhone = driverPhoneCtrl.text.trim();
    final carrier = carrierNameCtrl.text.trim();
    return {
      if (vehNum.isNotEmpty) 'vehicle_number': vehNum,
      if (drvName.isNotEmpty) 'driver_name': drvName,
      if (drvPhone.isNotEmpty) 'driver_phone': drvPhone,
      if (carrier.isNotEmpty) 'carrier_name': carrier,
      if (routeName.isNotEmpty) 'route_name': routeName,
      'create_fleet_trip': false,
    };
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
    bool isUrgent = false;
    bool asDraft = false;
    String transportMode = 'fleet';
    String vehicleId = '';
    String driverId = '';
    bool createFleetTrip = false;
    final vehicleNumCtrl = TextEditingController();
    final driverNameCtrl = TextEditingController();
    final driverPhoneCtrl = TextEditingController();
    final carrierNameCtrl = TextEditingController();
    final routeNameCtrl = TextEditingController();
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

    final created = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => InvModalScope(
        disposables: [
          notesCtrl,
          vehicleNumCtrl,
          driverNameCtrl,
          driverPhoneCtrl,
          carrierNameCtrl,
          routeNameCtrl,
        ],
        child: StatefulBuilder(
          builder: (ctx, setModal) {
            if (loadingItems && sourceItems.isEmpty && sourceId.isNotEmpty) {
              Future.microtask(() => loadSourceItems(sourceId, setModal));
            }
            final derivedType = _deriveTransferType(
              sourceId: sourceId,
              destId: destId,
              destOptions: destOptions,
              isUrgent: isUrgent,
            );
            return PosGradientModal(
              eyebrow: 'NEW INTER-LOCATION TRANSFER',
              title: 'Create Stock Transfer Request',
              subtitle: 'Auto-type: ${derivedType.replaceAll('_', ' ').toUpperCase()}',
              icon: Icons.local_shipping_outlined,
              maxWidth: 620,
              maxHeight: 720,
              onClose: saving ? null : () => Navigator.of(ctx).pop(false),
              body: SingleChildScrollView(
                padding: const EdgeInsets.all(18),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    LayoutBuilder(
                      builder: (c, box) {
                        final srcDrop = DropdownButtonFormField<String>(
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
                        );
                        final dstDrop = DropdownButtonFormField<String>(
                          isExpanded: true,
                          initialValue:
                              destOptions.any((d) => invStr(d['id'], fallback: '') == destId)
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
                        );
                        if (box.maxWidth < 420) {
                          return Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [srcDrop, const SizedBox(height: 10), dstDrop],
                          );
                        }
                        return Row(
                          children: [
                            Expanded(child: srcDrop),
                            const SizedBox(width: 10),
                            Expanded(child: dstDrop),
                          ],
                        );
                      },
                    ),
                    const SizedBox(height: 12),
                    _buildTransportSection(
                      ctx,
                      transportMode: transportMode,
                      onModeChanged: (m) => setModal(() => transportMode = m),
                      vehicleId: vehicleId,
                      onVehicleChanged: (v) {
                        setModal(() {
                          vehicleId = v;
                          final matched = _vehicles
                              .where((x) => invStr(x['id'], fallback: '') == v)
                              .firstOrNull;
                          final assignedDrv = invStr(
                            matched?['assigned_driver_id'] ?? matched?['driver_id'],
                            fallback: '',
                          );
                          if (assignedDrv.isNotEmpty &&
                              _drivers.any((d) => _driverIdOf(d) == assignedDrv)) {
                            driverId = assignedDrv;
                          }
                        });
                      },
                      driverId: driverId,
                      onDriverChanged: (d) => setModal(() => driverId = d),
                      createFleetTrip: createFleetTrip,
                      onCreateFleetTripChanged: (v) =>
                          setModal(() => createFleetTrip = v),
                      vehicleNumCtrl: vehicleNumCtrl,
                      driverNameCtrl: driverNameCtrl,
                      driverPhoneCtrl: driverPhoneCtrl,
                      carrierNameCtrl: carrierNameCtrl,
                      routeNameCtrl: routeNameCtrl,
                    ),
                    const SizedBox(height: 10),
                    CheckboxListTile(
                      key: const ValueKey('transfer-mark-urgent-chk'),
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      controlAffinity: ListTileControlAffinity.leading,
                      title: const Text(
                        'Mark urgent (Emergency transfer)',
                        style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
                      ),
                      value: isUrgent,
                      onChanged: (v) => setModal(() => isUrgent = v ?? false),
                    ),
                    SwitchListTile(
                      key: const ValueKey('transfer-as-draft-switch'),
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      title: const Text(
                        'Save as Draft first',
                        style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
                      ),
                      subtitle: const Text(
                        'Edit lines later before queuing for approval.',
                        style: TextStyle(fontSize: 11),
                      ),
                      value: asDraft,
                      onChanged: (v) => setModal(() => asDraft = v),
                    ),
                    const SizedBox(height: 8),
                    TextField(
                      controller: notesCtrl,
                      decoration: const InputDecoration(labelText: 'Transfer Notes (Optional)'),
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
                    style: invTextButtonStyle(),
                    child: const Text('Cancel'),
                  ),
                  const SizedBox(width: 8),
                  ElevatedButton.icon(
                    key: const ValueKey('transfer-create-submit-btn'),
                    style: invPrimaryButtonStyle(),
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
                            final transport = _collectTransportPayload(
                              transportMode: transportMode,
                              vehicleId: vehicleId,
                              driverId: driverId,
                              createFleetTrip: createFleetTrip,
                              vehicleNumCtrl: vehicleNumCtrl,
                              driverNameCtrl: driverNameCtrl,
                              driverPhoneCtrl: driverPhoneCtrl,
                              carrierNameCtrl: carrierNameCtrl,
                              routeNameCtrl: routeNameCtrl,
                            );
                            final noteStr = notesCtrl.text.trim();
                            try {
                              await widget.api.createTransferRequest(sourceId, {
                                'to_store_id': destId,
                                'transfer_type': derivedType,
                                'as_draft': asDraft,
                                ...transport,
                                if (noteStr.isNotEmpty) 'notes': noteStr,
                                if (derivedType == 'reverse_return' && noteStr.isNotEmpty)
                                  'return_reason': noteStr,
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
                    label: Text(
                      saving
                          ? 'Creating...'
                          : (asDraft ? 'Save as Draft' : 'Create Transfer'),
                    ),
                  ),
                ],
              ),
            );
          },
        ),
      ),
    );
    if (created == true) {
      PosToast.success(asDraft ? 'Transfer saved as Draft.' : 'Stock transfer request created.');
      _load();
    }
  }

  Future<void> _openDispatchModal(Map<String, dynamic> tr) async {
    final storeId = invStr(tr['from_store_id'], fallback: widget.storeId);
    final id = invStr(tr['id'], fallback: '');
    final existingVehId = invStr(tr['fleet_vehicle_id'], fallback: '');
    final existingDrvId = invStr(tr['driver_id'], fallback: '');
    final existingCarrier = invStr(tr['carrier_name'], fallback: '');
    String transportMode =
        (existingVehId.isEmpty && existingDrvId.isEmpty && existingCarrier.isNotEmpty)
            ? 'manual'
            : 'fleet';
    String vehicleId = existingVehId;
    String driverId = existingDrvId;
    bool createFleetTrip = transportMode == 'fleet' &&
        (existingVehId.isNotEmpty || existingDrvId.isNotEmpty || _vehicles.isNotEmpty);
    final vehicleNumCtrl = TextEditingController(
      text: invStr(tr['vehicle_number'], fallback: ''),
    );
    final driverNameCtrl = TextEditingController(
      text: invStr(tr['driver_name'], fallback: ''),
    );
    final driverPhoneCtrl = TextEditingController(
      text: invStr(tr['driver_phone'], fallback: ''),
    );
    final carrierNameCtrl = TextEditingController(text: existingCarrier);
    final routeNameCtrl = TextEditingController(
      text: invStr(tr['route_name'], fallback: ''),
    );
    bool saving = false;
    String? err;

    final dispatched = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => InvModalScope(
        disposables: [
          vehicleNumCtrl,
          driverNameCtrl,
          driverPhoneCtrl,
          carrierNameCtrl,
          routeNameCtrl,
        ],
        child: StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'DISPATCH TRANSFER (IN TRANSIT)',
            title: invStr(tr['transfer_number'], fallback: 'Dispatch Transfer'),
            subtitle:
                '${invStr(tr['from_store_name'], fallback: 'Source')} → ${invStr(tr['to_store_name'], fallback: 'Destination')}',
            icon: Icons.local_shipping_rounded,
            maxWidth: 540,
            maxHeight: 620,
            onClose: saving ? null : () => Navigator.of(ctx).pop(false),
            body: SingleChildScrollView(
              padding: const EdgeInsets.all(18),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  _buildTransportSection(
                    ctx,
                    transportMode: transportMode,
                    onModeChanged: (m) => setModal(() => transportMode = m),
                    vehicleId: vehicleId,
                    onVehicleChanged: (v) {
                      setModal(() {
                        vehicleId = v;
                        final matched = _vehicles
                            .where((x) => invStr(x['id'], fallback: '') == v)
                            .firstOrNull;
                        final assignedDrv = invStr(
                          matched?['assigned_driver_id'] ?? matched?['driver_id'],
                          fallback: '',
                        );
                        if (assignedDrv.isNotEmpty &&
                            _drivers.any((d) => _driverIdOf(d) == assignedDrv)) {
                          driverId = assignedDrv;
                        }
                      });
                    },
                    driverId: driverId,
                    onDriverChanged: (d) => setModal(() => driverId = d),
                    createFleetTrip: createFleetTrip,
                    onCreateFleetTripChanged: (v) =>
                        setModal(() => createFleetTrip = v),
                    vehicleNumCtrl: vehicleNumCtrl,
                    driverNameCtrl: driverNameCtrl,
                    driverPhoneCtrl: driverPhoneCtrl,
                    carrierNameCtrl: carrierNameCtrl,
                    routeNameCtrl: routeNameCtrl,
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
                ElevatedButton.icon(
                  key: const ValueKey('transfer-dispatch-confirm-btn'),
                  style: invPrimaryButtonStyle(),
                  onPressed: saving
                      ? null
                      : () async {
                          setModal(() {
                            saving = true;
                            err = null;
                          });
                          final transport = _collectTransportPayload(
                            transportMode: transportMode,
                            vehicleId: vehicleId,
                            driverId: driverId,
                            createFleetTrip: createFleetTrip,
                            vehicleNumCtrl: vehicleNumCtrl,
                            driverNameCtrl: driverNameCtrl,
                            driverPhoneCtrl: driverPhoneCtrl,
                            carrierNameCtrl: carrierNameCtrl,
                            routeNameCtrl: routeNameCtrl,
                          );
                          try {
                            await widget.api.advanceTransferStage(storeId, id, {
                              'stage': 'in_transit',
                              ...transport,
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
                  icon: const Icon(Icons.local_shipping_rounded, size: 15),
                  label: Text(saving ? 'Dispatching...' : 'Dispatch Transfer'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
    if (dispatched == true) {
      PosToast.success('Transfer dispatched (In Transit).');
      _load();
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
      final dispatched =
          invDouble(ln['dispatched_qty'] ?? ln['approved_qty'] ?? ln['qty'] ?? ln['requested_qty']);
      final alreadyRec = invDouble(ln['received_qty']);
      final remaining = (dispatched - alreadyRec).clamp(0.0, dispatched);
      qtyCtrls[lid] = TextEditingController(
        text: PosFormat.qty(remaining > 0 ? remaining : dispatched),
      );
      dmgCtrls[lid] = TextEditingController(text: '0');
    }
    bool saving = false;
    String? err;

    final done = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => InvModalScope(
        disposables: [...qtyCtrls.values, ...dmgCtrls.values],
        child: StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'RECEIVE TRANSFER',
            title: invStr(tr['transfer_number'], fallback: 'Transfer'),
            subtitle: '${invStr(tr['from_store_name'])} → ${invStr(tr['to_store_name'])}',
            icon: Icons.move_to_inbox_rounded,
            maxWidth: 540,
            maxHeight: 580,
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
                      child: LayoutBuilder(
                        builder: (c, rowBox) {
                          final info = Column(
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
                          );
                          final inputs = Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              SizedBox(
                                width: 80,
                                child: TextField(
                                  controller: qtyCtrls[lid],
                                  keyboardType:
                                      const TextInputType.numberWithOptions(decimal: true),
                                  decoration: const InputDecoration(isDense: true, labelText: 'Recv'),
                                ),
                              ),
                              const SizedBox(width: 8),
                              SizedBox(
                                width: 74,
                                child: TextField(
                                  controller: dmgCtrls[lid],
                                  keyboardType:
                                      const TextInputType.numberWithOptions(decimal: true),
                                  decoration: const InputDecoration(isDense: true, labelText: 'Dmg'),
                                ),
                              ),
                            ],
                          );
                          if (rowBox.maxWidth < 380) {
                            return Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                info,
                                const SizedBox(height: 8),
                                Align(alignment: Alignment.centerRight, child: inputs),
                              ],
                            );
                          }
                          return Row(
                            children: [
                              Expanded(child: info),
                              const SizedBox(width: 8),
                              inputs,
                            ],
                          );
                        },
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
                  style: invTextButtonStyle(),
                  child: const Text('Cancel'),
                ),
                const SizedBox(width: 8),
                ElevatedButton(
                  style: invPrimaryButtonStyle(),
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
      ),
    );
    if (done == true) {
      PosToast.success('Transfer received & stock credited.');
      _load();
    }
  }

  Future<void> _openResolveDiscrepancyModal(Map<String, dynamic> tr) async {
    String resolution = 'accept_short';
    final notesCtrl = TextEditingController();
    bool saving = false;
    String? err;
    final done = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => InvModalScope(
        disposables: [notesCtrl],
        child: StatefulBuilder(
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
      ),
    );
    if (done == true) {
      PosToast.success('Transfer discrepancy resolved.');
      _load();
    }
  }

  Future<void> _confirmCancelTransfer(Map<String, dynamic> tr) async {
    final number = invStr(tr['transfer_number'], fallback: 'this transfer');
    final confirmed = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => PosGradientModal(
        eyebrow: 'CANCEL TRANSFER',
        title: 'Cancel $number?',
        subtitle: 'In-transit stock returns atomically to the source location',
        icon: Icons.cancel_outlined,
        maxWidth: 420,
        maxHeight: 290,
        onClose: () => Navigator.of(ctx).pop(false),
        body: Padding(
          padding: const EdgeInsets.all(18),
          child: Text(
            'Are you sure you want to cancel $number? Any reserved or in-transit stock will be restored to ${invStr(tr['from_store_name'], fallback: 'the source location')}.',
            style: TextStyle(fontSize: 13, height: 1.45, color: PosTheme.inkOf(ctx)),
          ),
        ),
        footer: Row(
          mainAxisAlignment: MainAxisAlignment.end,
          children: [
            TextButton(
              onPressed: () => Navigator.of(ctx).pop(false),
              style: invTextButtonStyle(),
              child: const Text('Keep Transfer'),
            ),
            const SizedBox(width: 8),
            ElevatedButton(
              style: invPrimaryButtonStyle(backgroundColor: PosTheme.rose),
              onPressed: () => Navigator.of(ctx).pop(true),
              child: const Text('Cancel Transfer'),
            ),
          ],
        ),
      ),
    );
    if (confirmed != true) return;
    try {
      await widget.api.cancelTransfer(
        invStr(tr['from_store_id'], fallback: widget.storeId),
        invStr(tr['id'], fallback: ''),
      );
      PosToast.warning('Stock transfer cancelled.');
      _load();
    } catch (e) {
      PosToast.error(humanizePosError(e));
    }
  }

  Future<void> _openEwayBillModal(Map<String, dynamic> tr) async {
    final ewbCtrl = TextEditingController(text: invStr(tr['eway_bill_no'], fallback: ''));
    final validUntilRaw = invStr(tr['eway_bill_valid_until'], fallback: '');
    final validUntilCtrl = TextEditingController(
      text: validUntilRaw.length >= 10 ? validUntilRaw.substring(0, 10) : validUntilRaw,
    );
    final vehCtrl = TextEditingController(text: invStr(tr['vehicle_number'], fallback: ''));
    final transCtrl = TextEditingController(text: invStr(tr['transporter_name'], fallback: ''));
    final transGstinCtrl = TextEditingController(
      text: invStr(tr['transporter_id'] ?? tr['transporter_gstin'], fallback: ''),
    );
    final distCtrl = TextEditingController(
      text: tr['approx_distance_km'] != null ? '${tr['approx_distance_km']}' : '',
    );
    String mode = invStr(tr['transport_mode'], fallback: 'road');
    if (!const ['road', 'rail', 'air', 'ship'].contains(mode)) mode = 'road';
    bool saving = false;
    String? err;
    final done = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => InvModalScope(
        disposables: [
          ewbCtrl,
          validUntilCtrl,
          vehCtrl,
          transCtrl,
          transGstinCtrl,
          distCtrl,
        ],
        child: StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'GST E-WAY BILL DETAILS',
            title: invStr(tr['transfer_number'], fallback: 'Transfer'),
            icon: Icons.description_outlined,
            maxWidth: 480,
            maxHeight: 590,
            onClose: saving ? null : () => Navigator.of(ctx).pop(false),
            body: SingleChildScrollView(
              padding: const EdgeInsets.all(18),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  TextField(
                    controller: ewbCtrl,
                    decoration: const InputDecoration(labelText: 'E-Way Bill Number (12-digit)'),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    key: const ValueKey('ewb-valid-until-input'),
                    controller: validUntilCtrl,
                    readOnly: true,
                    onTap: () async {
                      final d = await pickInvDateIso(context, initialIso: validUntilCtrl.text);
                      if (d != null) setModal(() => validUntilCtrl.text = d);
                    },
                    decoration: const InputDecoration(
                      labelText: 'EWB Valid Until',
                      hintText: 'YYYY-MM-DD',
                      suffixIcon: Icon(Icons.calendar_today_outlined, size: 16),
                    ),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: transCtrl,
                    decoration: const InputDecoration(labelText: 'Transporter Name'),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    key: const ValueKey('ewb-transporter-gstin-input'),
                    controller: transGstinCtrl,
                    textCapitalization: TextCapitalization.characters,
                    decoration: const InputDecoration(
                      labelText: 'Transporter GSTIN / ID',
                      hintText: 'e.g. 27AAAAA0000A1Z5',
                    ),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: vehCtrl,
                    textCapitalization: TextCapitalization.characters,
                    decoration: const InputDecoration(labelText: 'Vehicle Number'),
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
                            await widget.api.updateTransferEwayBill(
                              invStr(tr['id'], fallback: ''),
                              {
                                'eway_bill_no': ewbCtrl.text.trim(),
                                if (validUntilCtrl.text.trim().isNotEmpty)
                                  'eway_bill_valid_until': validUntilCtrl.text.trim(),
                                'vehicle_number': vehCtrl.text.trim(),
                                'transporter_name': transCtrl.text.trim(),
                                if (transGstinCtrl.text.trim().isNotEmpty)
                                  'transporter_id': transGstinCtrl.text.trim().toUpperCase(),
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
      ),
    );
    if (done == true) {
      PosToast.success('Updated E-Way Bill details.');
      _load();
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

    final q = _searchCtrl.text.trim().toLowerCase();
    final visible = q.isEmpty
        ? _transfers
        : _transfers.where((tr) {
            return invStr(tr['transfer_number']).toLowerCase().contains(q) ||
                invStr(tr['from_store_name']).toLowerCase().contains(q) ||
                invStr(tr['to_store_name']).toLowerCase().contains(q) ||
                invStr(tr['vehicle_number']).toLowerCase().contains(q) ||
                invStr(tr['status']).toLowerCase().contains(q);
          }).toList();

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
              subtitle:
                  'Draft → Requested → Approved → Picking → In Transit → Received · Challan & E-Way Bill',
              loading: _loading,
              onRefresh: _load,
              actions: [
                if (_canTransfer)
                  ElevatedButton.icon(
                    key: const ValueKey('transfer-create-btn'),
                    onPressed: _openCreateTransferModal,
                    style: invPrimaryButtonStyle(),
                    icon: const Icon(Icons.add_rounded, size: 16),
                    label: const Text('New Transfer'),
                  ),
              ],
              bottomStrip: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  SingleChildScrollView(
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
                  const SizedBox(height: 10),
                  LayoutBuilder(
                    builder: (ctx, box) => SizedBox(
                      width: box.maxWidth < 460 ? box.maxWidth : 280.0,
                      child: TextField(
                        key: const ValueKey('transfer-search-input'),
                        controller: _searchCtrl,
                        onChanged: (_) => setState(() {}),
                        decoration: InputDecoration(
                          hintText: 'Search transfer #, branch, vehicle...',
                          isDense: true,
                          prefixIcon: const Icon(Icons.search_rounded, size: 16),
                          suffixIcon: _searchCtrl.text.isNotEmpty
                              ? IconButton(
                                  icon: const Icon(Icons.close_rounded, size: 15),
                                  onPressed: () {
                                    _searchCtrl.clear();
                                    setState(() {});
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
            if (_loading && visible.isEmpty)
              const Padding(
                padding: EdgeInsets.all(36),
                child: Center(child: CircularProgressIndicator()),
              )
            else if (visible.isEmpty)
              const PosEmptyState(
                icon: Icons.local_shipping_outlined,
                title: 'No stock transfers found',
                subtitle: 'Create a transfer request to replenish retail branches from your warehouse.',
              )
            else
              Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: visible.map((tr) {
                  final id = invStr(tr['id'], fallback: '');
                  final status = invStr(tr['status'], fallback: 'draft').toLowerCase();
                  final lines = invList(tr['lines']);
                  final fleetTripId = invStr(tr['fleet_trip_id'], fallback: '');
                  final fleetTripNo = invStr(tr['fleet_trip_number'], fallback: '');
                  final vehNum = invStr(tr['vehicle_number'], fallback: '');
                  final drvName = invStr(tr['driver_name'], fallback: '');
                  final carrierName = invStr(tr['carrier_name'], fallback: '');
                  final routeName = invStr(tr['route_name'], fallback: '');
                  final ewbNo = invStr(tr['eway_bill_no'], fallback: '');
                  final transportParts = <String>[
                    if (vehNum.isNotEmpty) 'Vehicle: $vehNum',
                    if (drvName.isNotEmpty) 'Driver: $drvName',
                    if (carrierName.isNotEmpty) 'Carrier: $carrierName',
                    if (routeName.isNotEmpty) 'Route: $routeName',
                    if (ewbNo.isNotEmpty) 'E-Way Bill: $ewbNo',
                  ];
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
                        Wrap(
                          spacing: 8,
                          runSpacing: 4,
                          crossAxisAlignment: WrapCrossAlignment.center,
                          children: [
                            Text(
                              invStr(tr['transfer_number'], fallback: 'TRF'),
                              style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w900),
                            ),
                            InvStatusPill(label: status),
                            if (fleetTripId.isNotEmpty)
                              InvStatusPill(
                                key: ValueKey('transfer-fleet-trip-badge-$id'),
                                label: fleetTripNo.isNotEmpty
                                    ? 'Fleet Trip · $fleetTripNo'
                                    : 'Fleet Trip',
                                color: PosTheme.emerald,
                              ),
                          ],
                        ),
                        const SizedBox(height: 4),
                        Text(
                          '${invStr(tr['from_store_name'], fallback: 'Source')} → ${invStr(tr['to_store_name'], fallback: 'Destination')} · ${lines.length} line(s) · ${invFormatDateTime(tr['created_at'])}',
                          style: TextStyle(fontSize: 12, color: PosTheme.mutedInkOf(context)),
                        ),
                        if (transportParts.isNotEmpty) ...[
                          const SizedBox(height: 6),
                          Text(
                            transportParts.join(' · '),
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
                                style: invPrimaryButtonStyle(),
                                child: const Text('Submit Request'),
                              ),
                            if (_canTransfer && status == 'requested')
                              ElevatedButton(
                                onPressed: () => _advanceStage(tr, 'approved'),
                                style: invPrimaryButtonStyle(),
                                child: const Text('Approve'),
                              ),
                            if (_canTransfer && status == 'approved')
                              ElevatedButton(
                                onPressed: () => _advanceStage(tr, 'picking'),
                                style: invPrimaryButtonStyle(),
                                child: const Text('Start Picking'),
                              ),
                            if (_canTransfer && status == 'picking')
                              ElevatedButton(
                                key: ValueKey('transfer-dispatch-btn-$id'),
                                onPressed: () => _openDispatchModal(tr),
                                style: invPrimaryButtonStyle(),
                                child: const Text('Dispatch (In Transit)'),
                              ),
                            if (_canTransfer &&
                                (status == 'in_transit' || status == 'partially_received'))
                              ElevatedButton.icon(
                                onPressed: () => _openReceiveModal(tr),
                                style: invPrimaryButtonStyle(),
                                icon: const Icon(Icons.move_to_inbox_rounded, size: 15),
                                label: const Text('Receive Goods'),
                              ),
                            if (_canTransfer &&
                                (status == 'discrepancy_open' || status == 'partially_received'))
                              ElevatedButton(
                                style: invPrimaryButtonStyle(backgroundColor: PosTheme.amber),
                                onPressed: () => _openResolveDiscrepancyModal(tr),
                                child: const Text('Resolve Discrepancy'),
                              ),
                            if (_canTransfer &&
                                !['received', 'cancelled', 'closed', 'rejected'].contains(status))
                              OutlinedButton(
                                onPressed: () => _confirmCancelTransfer(tr),
                                style: invOutlinedButtonStyle(foregroundColor: PosTheme.rose),
                                child: const Text('Cancel'),
                              ),
                            OutlinedButton.icon(
                              onPressed: () => _downloadChallan(id),
                              style: invOutlinedButtonStyle(),
                              icon: const Icon(Icons.picture_as_pdf_outlined, size: 15),
                              label: const Text('Challan PDF'),
                            ),
                            OutlinedButton.icon(
                              onPressed: () => _downloadEwayJson(id),
                              style: invOutlinedButtonStyle(),
                              icon: const Icon(Icons.download_rounded, size: 15),
                              label: const Text('E-Way JSON'),
                            ),
                            if (_canTransfer)
                              OutlinedButton.icon(
                                onPressed: () => _openEwayBillModal(tr),
                                style: invOutlinedButtonStyle(),
                                icon: const Icon(Icons.edit_note_rounded, size: 15),
                                label: const Text('Edit E-Way Bill'),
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
