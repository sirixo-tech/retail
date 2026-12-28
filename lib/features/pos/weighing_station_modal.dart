import 'dart:async';
import 'package:flutter/material.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/pos_modal.dart';
import '../../core/theme.dart';
import '../../data/pos_api_client.dart';
import '../../services/hardware_transport.dart';
import '../../services/printer_service.dart';
import '../../services/scale_service.dart';

class WeighStationSelection {
  final PosItem item;
  final double weightKg;

  const WeighStationSelection({required this.item, required this.weightKg});
}

/// Exact Image 1 Match + Real End-to-End Hardware Scale Connection (Web Serial / Android USB OTG / Windows COM):
///  - Left Column: Search by name or PLU + real backend weighable products (`soldBy == 'weight'`)
///    with PLU badge, emerald selected checkmark tile, and ₹rate /KG
///  - Right Column: Live Hardware Scale connection bar (`PosScaleService.instance`) + expandable Serial settings
///    (`baudRate`, `parity`, `dataBits`, `scaleUnit`, `weightRequestCommand`),
///    Dark Navy `#0F172A` digital weight readout (`0.000 kg`, `RATE / KG`, `TOTAL`),
///    and `Manual weight (kg)` override box
///  - Footer: `Close`, `Add to ticket`, and `Print label` (real GS1 EAN-13 ESC/POS / Browser thermal barcode label!)
class WeighingStationModal extends StatefulWidget {
  final PosApiClient api;
  final PosSession session;
  final List<PosItem> catalog;
  final PosPrinterConfig printerConfig;
  final ValueChanged<PosPrinterConfig> onConfigUpdated;

  const WeighingStationModal({
    super.key,
    required this.api,
    required this.session,
    required this.catalog,
    required this.printerConfig,
    required this.onConfigUpdated,
  });

  @override
  State<WeighingStationModal> createState() => _WeighingStationModalState();
}

class _WeighingStationModalState extends State<WeighingStationModal> {
  final _searchCtrl = TextEditingController();
  final _manualWeightCtrl = TextEditingController();
  final _cmdCtrl = TextEditingController();

  String? _selectedItemId;
  bool _showAllItems = false;
  bool _serialSettingsOpen = false;
  bool _printing = false;
  String? _notice;
  bool _noticeIsError = false;
  List<DiscoveredHardwareDevice> _serialPorts = [];
  String? _selectedPortId;

  late int _baudRate;
  late String _parity;
  late int _dataBits;
  late String _scaleUnit;

  @override
  void initState() {
    super.initState();
    _baudRate = widget.printerConfig.scaleBaudRate;
    _parity = widget.printerConfig.scaleParity;
    _dataBits = widget.printerConfig.scaleDataBits;
    _scaleUnit = widget.printerConfig.scaleUnit;

    final weighable = widget.catalog.where((i) => i.isWeighable).toList();
    if (weighable.isNotEmpty) {
      _selectedItemId = weighable.first.id;
    } else if (widget.catalog.isNotEmpty) {
      _showAllItems = true;
      _selectedItemId = widget.catalog.first.id;
    }
    _scanPorts();
  }

  @override
  void dispose() {
    unawaited(PosScaleService.instance.disconnect());
    _searchCtrl.dispose();
    _manualWeightCtrl.dispose();
    _cmdCtrl.dispose();
    super.dispose();
  }

  Future<void> _scanPorts() async {
    try {
      final list = await discoverSerialScalePorts();
      if (mounted) {
        setState(() {
          _serialPorts = list;
          if (_selectedPortId == null && list.isNotEmpty) {
            _selectedPortId = list.first.id;
          }
        });
      }
    } catch (_) {}
  }

  List<PosItem> get _filteredItems {
    final q = _searchCtrl.text.trim().toLowerCase();
    final source = _showAllItems
        ? widget.catalog
        : widget.catalog.where((i) => i.isWeighable).toList();
    if (q.isEmpty) return source;
    return source.where((i) {
      return i.name.toLowerCase().contains(q) ||
          (i.plu?.toLowerCase().contains(q) ?? false) ||
          i.sku.toLowerCase().contains(q);
    }).toList();
  }

  PosItem? get _selectedItem =>
      widget.catalog.where((i) => i.id == _selectedItemId).firstOrNull;

  Future<void> _toggleScaleConnection() async {
    _saveSerialConfig();
    final service = PosScaleService.instance;
    if (service.state.value.connected) {
      await service.disconnect();
      return;
    }
    await service.connect(
      widget.printerConfig.copyWith(
        scaleBaudRate: _baudRate,
        scaleParity: _parity,
        scaleDataBits: _dataBits,
        scaleUnit: _scaleUnit,
      ),
      portId: _selectedPortId,
      weightRequestCommand: _cmdCtrl.text.trim(),
    );
    await _scanPorts();
  }

  void _saveSerialConfig() {
    widget.onConfigUpdated(widget.printerConfig.copyWith(
      scaleBaudRate: _baudRate,
      scaleParity: _parity,
      scaleDataBits: _dataBits,
      scaleUnit: _scaleUnit,
    ));
  }

  Future<void> _printWeightLabel(double kg) async {
    final item = _selectedItem;
    if (item == null || kg <= 0) return;

    setState(() {
      _printing = true;
      _notice = null;
    });
    try {
      final totalPaise = (item.sellingPricePaise * kg).round();
      final plu = (item.plu != null && item.plu!.trim().isNotEmpty)
          ? item.plu!.trim()
          : item.sku.replaceAll(RegExp(r'\D'), '').padLeft(4, '0');
      final ean13 = PosPrinterService.buildWeightEan13(plu: plu, weightKg: kg);
      final bytes = await widget.api.compileWeightLabelEscPos(
        storeId: widget.session.storeId,
        name: item.name,
        sku: item.sku,
        barcode: ean13,
        plu: plu,
        weightKg: kg,
        ratePerKgPaise: item.sellingPricePaise,
        sellingPricePaise: item.sellingPricePaise,
        totalPaise: totalPaise,
        paperWidthMm: 58,
        copies: 1,
      );
      final msg = await PosPrinterService.printRawBytes(
        config: widget.printerConfig,
        escPosBytes: bytes,
        api: widget.api,
        storeId: widget.session.storeId,
        copiesOverride: 1,
        kind: 'label',
        purpose: 'label',
      );
      if (mounted) {
        setState(() {
          _printing = false;
          _noticeIsError = false;
          _notice = 'Printed label (EAN-13: $ean13) — $msg';
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _printing = false;
          _noticeIsError = true;
          _notice = 'Label print notice: $e';
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final items = _filteredItems;
    final selected = _selectedItem;
    final hasWeighable = widget.catalog.any((i) => i.isWeighable);

    return ValueListenableBuilder<PosScaleState>(
      valueListenable: PosScaleService.instance.state,
      builder: (context, scaleState, _) {
        final typed = double.tryParse(_manualWeightCtrl.text.trim());
        final hasManual = typed != null && typed > 0;
        final kg = hasManual ? typed : scaleState.liveWeightKg;
        final totalPaise = selected != null ? (selected.sellingPricePaise * kg).round() : 0;
        final canAct = selected != null && kg > 0;

        return PosGradientModal(
          eyebrow: 'WEIGHING STATION',
          title: 'Weighing station',
          subtitle: 'Select an item, place it on the scale, and print a barcode label to scan at billing.',
          icon: Icons.scale_rounded,
          maxWidth: 780,
          maxHeight: 690,
          body: LayoutBuilder(
            builder: (ctx, box) {
              final wide = box.maxWidth >= 620;
              final leftPane = _buildLeftItemList(items, hasWeighable);
              final rightPane = _buildRightScalePanel(selected, scaleState, kg, hasManual, totalPaise);
              return SingleChildScrollView(
                padding: const EdgeInsets.all(20),
                child: wide
                    ? Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          SizedBox(width: 268, child: leftPane),
                          const SizedBox(width: 18),
                          Expanded(child: rightPane),
                        ],
                      )
                    : Column(
                        children: [
                          leftPane,
                          const SizedBox(height: 16),
                          rightPane,
                        ],
                      ),
              );
            },
          ),
          footer: Row(
            children: [
              if (_notice != null)
                Expanded(
                  child: Text(
                    _notice!,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontSize: 11.5,
                      fontWeight: FontWeight.w600,
                      color: _noticeIsError ? PosTheme.rose : PosTheme.emerald,
                    ),
                  ),
                )
              else
                const Spacer(),
              const SizedBox(width: 10),
              TextButton(
                onPressed: () => Navigator.of(context).pop(),
                child: const Text('Close', style: TextStyle(fontWeight: FontWeight.w700)),
              ),
              const SizedBox(width: 8),
              OutlinedButton.icon(
                onPressed: canAct
                    ? () => Navigator.of(context).pop(
                          WeighStationSelection(item: selected, weightKg: kg),
                        )
                    : null,
                icon: const Icon(Icons.add_shopping_cart_rounded, size: 16),
                label: const Text('Add to ticket'),
              ),
              const SizedBox(width: 8),
              ElevatedButton.icon(
                onPressed: (canAct && !_printing) ? () => _printWeightLabel(kg) : null,
                icon: _printing
                    ? const SizedBox(
                        width: 14,
                        height: 14,
                        child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                      )
                    : const Icon(Icons.print_outlined, size: 16),
                label: const Text('Print label'),
              ),
            ],
          ),
        );
      },
    );
  }

  Widget _buildLeftItemList(List<PosItem> items, bool hasWeighable) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        TextField(
          controller: _searchCtrl,
          onChanged: (_) => setState(() {}),
          decoration: InputDecoration(
            hintText: 'Search by name or PLU',
            isDense: true,
            prefixIcon: Icon(Icons.search_rounded, size: 17, color: PosTheme.mutedInkOf(context)),
          ),
        ),
        if (hasWeighable)
          Padding(
            padding: const EdgeInsets.only(top: 6),
            child: Row(
              children: [
                Expanded(
                  child: Text(
                    _showAllItems ? 'Showing all products' : 'Weighed items only',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(fontSize: 11, color: PosTheme.mutedInkOf(context)),
                  ),
                ),
                const SizedBox(width: 8),
                InkWell(
                  onTap: () => setState(() => _showAllItems = !_showAllItems),
                  child: Text(
                    _showAllItems ? 'Weighed only' : 'Show all',
                    style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: PosTheme.accentViolet),
                  ),
                ),
              ],
            ),
          ),
        const SizedBox(height: 10),
        ConstrainedBox(
          constraints: const BoxConstraints(maxHeight: 370),
          child: items.isEmpty
              ? Container(
                  padding: const EdgeInsets.all(20),
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(color: PosTheme.borderOf(context)),
                  ),
                  child: Text(
                    'No weighed items found. Mark a product Sold by Weight in Products.',
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 12, color: PosTheme.mutedInkOf(context)),
                  ),
                )
              : ListView.separated(
                  shrinkWrap: true,
                  itemCount: items.length,
                  separatorBuilder: (_, _) => const SizedBox(height: 8),
                  itemBuilder: (ctx, i) {
                    final item = items[i];
                    final selected = item.id == _selectedItemId;
                    return InkWell(
                      onTap: () => setState(() => _selectedItemId = item.id),
                      borderRadius: BorderRadius.circular(14),
                      child: Container(
                        padding: const EdgeInsets.all(10),
                        decoration: BoxDecoration(
                          color: PosTheme.surfaceOf(context),
                          borderRadius: BorderRadius.circular(14),
                          border: Border.all(
                            color: selected ? PosTheme.emerald : PosTheme.borderOf(context),
                            width: selected ? 1.6 : 1,
                          ),
                        ),
                        child: Row(
                          children: [
                            Container(
                              width: 34,
                              height: 34,
                              decoration: BoxDecoration(
                                color: selected ? PosTheme.emerald : PosTheme.mutedSurfaceOf(context),
                                borderRadius: BorderRadius.circular(9),
                              ),
                              child: Icon(
                                selected ? Icons.check_rounded : Icons.scale_outlined,
                                size: 17,
                                color: selected ? Colors.white : PosTheme.mutedInkOf(context),
                              ),
                            ),
                            const SizedBox(width: 10),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    item.name,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: PosTheme.inkOf(context)),
                                  ),
                                  const SizedBox(height: 3),
                                  Container(
                                    padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                                    decoration: BoxDecoration(
                                      color: PosTheme.mutedSurfaceOf(context),
                                      borderRadius: BorderRadius.circular(6),
                                    ),
                                    child: Text(
                                      'PLU ${item.plu?.isNotEmpty == true ? item.plu : item.sku}',
                                      style: TextStyle(
                                        fontSize: 10,
                                        fontWeight: FontWeight.w700,
                                        fontFamily: 'monospace',
                                        color: PosTheme.mutedInkOf(context),
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            const SizedBox(width: 6),
                            Column(
                              crossAxisAlignment: CrossAxisAlignment.end,
                              children: [
                                Text(
                                  PosFormat.inr(item.sellingPricePaise),
                                  style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800, color: PosTheme.inkOf(context)),
                                ),
                                Text(
                                  '/KG',
                                  style: TextStyle(fontSize: 9.5, fontWeight: FontWeight.w700, color: PosTheme.mutedInkOf(context)),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                    );
                  },
                ),
        ),
      ],
    );
  }

  Widget _buildRightScalePanel(
    PosItem? selected,
    PosScaleState scaleState,
    double kg,
    bool hasManual,
    int totalPaise,
  ) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        // Connection Status Bar + Settings + Connect Scale CTA (Live Real Serial Bridge!)
        Row(
          children: [
            Expanded(
              child: Container(
                height: 38,
                padding: const EdgeInsets.symmetric(horizontal: 12),
                decoration: BoxDecoration(
                  color: PosTheme.mutedSurfaceOf(context),
                  borderRadius: BorderRadius.circular(11),
                  border: Border.all(color: PosTheme.borderOf(context)),
                ),
                child: Row(
                  children: [
                    Container(
                      width: 8,
                      height: 8,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: scaleState.connected ? PosTheme.emerald : PosTheme.mutedInkOf(context),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        scaleState.statusText,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: PosTheme.inkOf(context)),
                      ),
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(width: 8),
            Tooltip(
              message: 'Serial port & baud rate settings',
              child: InkWell(
                onTap: () => setState(() => _serialSettingsOpen = !_serialSettingsOpen),
                borderRadius: BorderRadius.circular(11),
                child: Container(
                  width: 38,
                  height: 38,
                  decoration: BoxDecoration(
                    color: _serialSettingsOpen ? PosTheme.accentFaint : PosTheme.surfaceOf(context),
                    borderRadius: BorderRadius.circular(11),
                    border: Border.all(color: _serialSettingsOpen ? PosTheme.accentViolet : PosTheme.borderOf(context)),
                  ),
                  child: Icon(
                    Icons.tune_rounded,
                    size: 16,
                    color: _serialSettingsOpen ? PosTheme.accentViolet : PosTheme.inkOf(context),
                  ),
                ),
              ),
            ),
            const SizedBox(width: 8),
            SizedBox(
              height: 38,
              child: ElevatedButton.icon(
                onPressed: _toggleScaleConnection,
                style: ElevatedButton.styleFrom(
                  backgroundColor: scaleState.connected ? PosTheme.rose : PosTheme.accent,
                  padding: const EdgeInsets.symmetric(horizontal: 14),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(11)),
                ),
                icon: Icon(scaleState.connected ? Icons.link_off_rounded : Icons.power_rounded, size: 15),
                label: Text(
                  scaleState.connected ? 'Disconnect' : 'Connect scale',
                  style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
                ),
              ),
            ),
          ],
        ),

        if (_serialSettingsOpen) ...[
          const SizedBox(height: 10),
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: PosTheme.mutedSurfaceOf(context),
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: PosTheme.borderOf(context)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (_serialPorts.isNotEmpty) ...[
                  DropdownButtonFormField<String>(
                    initialValue: _selectedPortId,
                    isDense: true,
                    dropdownColor: PosTheme.surfaceOf(context),
                    borderRadius: BorderRadius.circular(12),
                    decoration: const InputDecoration(labelText: 'Detected Serial / COM Port'),
                    items: _serialPorts
                        .map((p) => DropdownMenuItem(value: p.id, child: Text('${p.name} (${p.id})')))
                        .toList(),
                    onChanged: (v) => setState(() => _selectedPortId = v),
                  ),
                  const SizedBox(height: 8),
                ],
                Row(
                  children: [
                    Expanded(
                      child: DropdownButtonFormField<int>(
                        initialValue: _baudRate,
                        isDense: true,
                        dropdownColor: PosTheme.surfaceOf(context),
                        borderRadius: BorderRadius.circular(12),
                        decoration: const InputDecoration(labelText: 'Baud rate'),
                        items: const [2400, 4800, 9600, 19200, 38400, 57600, 115200]
                            .map((r) => DropdownMenuItem(value: r, child: Text('$r')))
                            .toList(),
                        onChanged: (v) {
                          if (v != null) {
                            setState(() => _baudRate = v);
                            _saveSerialConfig();
                          }
                        },
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: DropdownButtonFormField<String>(
                        initialValue: _parity,
                        isDense: true,
                        dropdownColor: PosTheme.surfaceOf(context),
                        borderRadius: BorderRadius.circular(12),
                        decoration: const InputDecoration(labelText: 'Parity'),
                        items: const ['none', 'even', 'odd']
                            .map((p) => DropdownMenuItem(value: p, child: Text(p)))
                            .toList(),
                        onChanged: (v) {
                          if (v != null) {
                            setState(() => _parity = v);
                            _saveSerialConfig();
                          }
                        },
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                Row(
                  children: [
                    Expanded(
                      child: DropdownButtonFormField<int>(
                        initialValue: _dataBits,
                        isDense: true,
                        dropdownColor: PosTheme.surfaceOf(context),
                        borderRadius: BorderRadius.circular(12),
                        decoration: const InputDecoration(labelText: 'Data bits'),
                        items: const [8, 7].map((d) => DropdownMenuItem(value: d, child: Text('$d'))).toList(),
                        onChanged: (v) {
                          if (v != null) {
                            setState(() => _dataBits = v);
                            _saveSerialConfig();
                          }
                        },
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: DropdownButtonFormField<String>(
                        initialValue: _scaleUnit,
                        isDense: true,
                        dropdownColor: PosTheme.surfaceOf(context),
                        borderRadius: BorderRadius.circular(12),
                        decoration: const InputDecoration(labelText: 'Scale unit'),
                        items: const [
                          DropdownMenuItem(value: 'auto', child: Text('Auto-detect')),
                          DropdownMenuItem(value: 'kg', child: Text('Kilograms (kg)')),
                          DropdownMenuItem(value: 'g', child: Text('Grams (g)')),
                        ],
                        onChanged: (v) {
                          if (v != null) {
                            setState(() => _scaleUnit = v);
                            _saveSerialConfig();
                          }
                        },
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: _cmdCtrl,
                  decoration: const InputDecoration(
                    labelText: 'Weight request command (optional)',
                    hintText: r'W\r\n (leave empty for continuous stream)',
                    isDense: true,
                  ),
                ),
              ],
            ),
          ),
        ],

        const SizedBox(height: 12),

        // Dark Navy #0F172A Digital Scale Readout
        Container(
          padding: const EdgeInsets.all(20),
          decoration: BoxDecoration(
            color: const Color(0xFF0F172A),
            borderRadius: BorderRadius.circular(18),
          ),
          child: Column(
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      selected?.name ?? 'Select an item',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(color: Color(0xFFE2E8F0), fontSize: 13, fontWeight: FontWeight.w700),
                    ),
                  ),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                    decoration: BoxDecoration(
                      color: const Color(0xFF1E293B),
                      borderRadius: BorderRadius.circular(999),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Container(
                          width: 6,
                          height: 6,
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            color: scaleState.connected ? PosTheme.emerald : const Color(0xFF94A3B8),
                          ),
                        ),
                        const SizedBox(width: 6),
                        Text(
                          scaleState.connected ? 'Live scale' : 'Scale not connected',
                          style: const TextStyle(color: Color(0xFFCBD5E1), fontSize: 10.5, fontWeight: FontWeight.w600),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 18),
              Row(
                mainAxisAlignment: MainAxisAlignment.center,
                crossAxisAlignment: CrossAxisAlignment.baseline,
                textBaseline: TextBaseline.alphabetic,
                children: [
                  Text(
                    kg.toStringAsFixed(3),
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 42,
                      fontWeight: FontWeight.w800,
                      fontFamily: 'monospace',
                      height: 1.0,
                    ),
                  ),
                  const SizedBox(width: 8),
                  const Text(
                    'kg',
                    style: TextStyle(color: Color(0xFF94A3B8), fontSize: 18, fontWeight: FontWeight.w600),
                  ),
                ],
              ),
              const SizedBox(height: 6),
              Text(
                hasManual
                    ? 'Using manual weight override'
                    : (scaleState.connected
                        ? (scaleState.lastRawLine != null ? 'Raw: ${scaleState.lastRawLine}' : 'Place the item on the connected scale')
                        : 'Place the item on the scale or type manual weight below'),
                style: const TextStyle(color: Color(0xFF94A3B8), fontSize: 11.5),
              ),
              const SizedBox(height: 16),
              const Divider(color: Color(0xFF1E293B), height: 1),
              const SizedBox(height: 12),
              Row(
                children: [
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text(
                        'RATE / KG',
                        style: TextStyle(color: Color(0xFF94A3B8), fontSize: 10, fontWeight: FontWeight.w700, letterSpacing: 0.7),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        selected != null ? PosFormat.inr(selected.sellingPricePaise) : '₹0.00',
                        style: const TextStyle(color: Colors.white, fontSize: 16, fontWeight: FontWeight.w800),
                      ),
                    ],
                  ),
                  const Spacer(),
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      const Text(
                        'TOTAL',
                        style: TextStyle(color: Color(0xFF94A3B8), fontSize: 10, fontWeight: FontWeight.w700, letterSpacing: 0.7),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        PosFormat.inr(totalPaise),
                        style: const TextStyle(color: Colors.white, fontSize: 16, fontWeight: FontWeight.w800),
                      ),
                    ],
                  ),
                ],
              ),
            ],
          ),
        ),

        const SizedBox(height: 12),

        // Manual weight (kg) box
        Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            color: PosTheme.surfaceOf(context),
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: PosTheme.borderOf(context)),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'Manual weight (kg)',
                style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: PosTheme.inkOf(context)),
              ),
              const SizedBox(height: 8),
              TextField(
                controller: _manualWeightCtrl,
                onChanged: (_) => setState(() {}),
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                decoration: const InputDecoration(
                  hintText: '0.750',
                  suffixText: 'kg',
                  isDense: true,
                ),
              ),
              const SizedBox(height: 6),
              Text(
                'Leave empty to use the live scale reading.',
                style: TextStyle(fontSize: 11, color: PosTheme.mutedInkOf(context)),
              ),
            ],
          ),
        ),
      ],
    );
  }
}
