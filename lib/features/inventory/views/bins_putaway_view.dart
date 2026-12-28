import 'package:flutter/material.dart';
import '../../../core/formatters.dart';
import '../../../core/models.dart';
import '../../../core/pos_modal.dart';
import '../../../core/pos_toast.dart';
import '../../../core/theme.dart';
import '../../../data/pos_api_client.dart';
import '../../../widgets/pos_error_state.dart';
import '../../pos/barcode_scanner_sheet.dart';
import '../pos_inventory_models.dart';
import '../widgets/pos_inventory_widgets.dart';

/// Module 9: Bins / Racks & Put-Away — Bins tab (zone/aisle/rack/shelf/bin creation)
/// + Put-Aways tab (barcode-scanned put-away form), strictly gated by `warehouse.bins`
/// and `warehouse.putaway`.
class BinsPutawayView extends StatefulWidget {
  final PosApiClient api;
  final PosUser user;
  final String storeId;
  final String storeName;

  const BinsPutawayView({
    super.key,
    required this.api,
    required this.user,
    required this.storeId,
    required this.storeName,
  });

  @override
  State<BinsPutawayView> createState() => _BinsPutawayViewState();
}

class _BinsPutawayViewState extends State<BinsPutawayView> {
  final TextEditingController _scanCtrl = TextEditingController();
  final TextEditingController _qtyCtrl = TextEditingController(text: '1');
  final TextEditingController _notesCtrl = TextEditingController();

  bool _loading = true;
  bool _submittingPutaway = false;
  Object? _error;
  String _tab = 'bins'; // bins | putaways

  List<Map<String, dynamic>> _bins = const [];
  List<Map<String, dynamic>> _putaways = const [];
  List<Map<String, dynamic>> _catalog = const [];

  String _selectedBinId = '';
  String _selectedItemId = '';

  bool get _canBins => widget.user.canAny(const ['warehouse.bins', 'warehouse.manage']);
  bool get _canPutaway => widget.user.canAny(const ['warehouse.putaway', 'warehouse.manage']);

  @override
  void initState() {
    super.initState();
    _tab = _canBins ? 'bins' : 'putaways';
    _load();
  }

  @override
  void didUpdateWidget(covariant BinsPutawayView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.api != widget.api || oldWidget.storeId != widget.storeId) {
      _load();
    }
  }

  @override
  void dispose() {
    _scanCtrl.dispose();
    _qtyCtrl.dispose();
    _notesCtrl.dispose();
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
        widget.api.fetchStoreBins(widget.storeId),
        widget.api.fetchStorePutaways(widget.storeId),
        widget.api
            .fetchStoreItemsPaginated(widget.storeId, page: 1, perPage: 150)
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
      final bins = results[0] as List<Map<String, dynamic>>;
      final putaways = results[1] as List<Map<String, dynamic>>;
      final catRes = results[2] as ({
        List<Map<String, dynamic>> items,
        int total,
        int page,
        int lastPage,
        bool hasMore,
        Map<String, dynamic> meta,
      });

      setState(() {
        _bins = bins;
        _putaways = putaways;
        _catalog = catRes.items;
        if (_selectedBinId.isEmpty && bins.isNotEmpty) {
          _selectedBinId = invStr(bins.first['id'], fallback: '');
        }
        if (_selectedItemId.isEmpty && catRes.items.isNotEmpty) {
          _selectedItemId = invStr(catRes.items.first['id'], fallback: '');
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

  Future<void> _openCreateBinModal() async {
    final zoneCtrl = TextEditingController(text: 'A');
    final aisleCtrl = TextEditingController(text: '01');
    final rackCtrl = TextEditingController(text: 'R1');
    final shelfCtrl = TextEditingController(text: 'S1');
    final codeCtrl = TextEditingController(text: 'A-01-R1-S1');
    bool saving = false;
    String? err;

    void syncCode() {
      final parts = [
        zoneCtrl.text.trim(),
        aisleCtrl.text.trim(),
        rackCtrl.text.trim(),
        shelfCtrl.text.trim(),
      ].where((s) => s.isNotEmpty).toList();
      if (parts.isNotEmpty) {
        codeCtrl.text = parts.join('-').toUpperCase();
      }
    }

    try {
      final done = await PosModal.show<bool>(
        context: context,
        builder: (ctx) => StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'STORAGE BIN / RACK',
            title: 'Create Storage Bin',
            subtitle: widget.storeName,
            icon: Icons.grid_view_rounded,
            maxWidth: 460,
            maxHeight: 490,
            onClose: saving ? null : () => Navigator.of(ctx).pop(false),
            body: SingleChildScrollView(
              padding: const EdgeInsets.all(18),
              child: Column(
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: zoneCtrl,
                          onChanged: (_) => syncCode(),
                          decoration: const InputDecoration(labelText: 'Zone *'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: aisleCtrl,
                          onChanged: (_) => syncCode(),
                          decoration: const InputDecoration(labelText: 'Aisle'),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: rackCtrl,
                          onChanged: (_) => syncCode(),
                          decoration: const InputDecoration(labelText: 'Rack'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: shelfCtrl,
                          onChanged: (_) => syncCode(),
                          decoration: const InputDecoration(labelText: 'Shelf'),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: codeCtrl,
                    decoration: const InputDecoration(
                      labelText: 'Unique Bin Code *',
                      hintText: 'e.g. A-01-R1-S1',
                    ),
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
                          if (zoneCtrl.text.trim().isEmpty || codeCtrl.text.trim().isEmpty) {
                            setModal(() => err = 'Zone and Bin Code are required.');
                            return;
                          }
                          setModal(() => saving = true);
                          try {
                            await widget.api.createStoreBin(widget.storeId, {
                              'zone': zoneCtrl.text.trim(),
                              'aisle': aisleCtrl.text.trim().isEmpty ? null : aisleCtrl.text.trim(),
                              'rack': rackCtrl.text.trim().isEmpty ? null : rackCtrl.text.trim(),
                              'shelf': shelfCtrl.text.trim().isEmpty ? null : shelfCtrl.text.trim(),
                              'bin_code': codeCtrl.text.trim().toUpperCase(),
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
                  child: Text(saving ? 'Creating...' : 'Create Bin'),
                ),
              ],
            ),
          ),
        ),
      );
      if (done == true) {
        PosToast.success('Storage bin created.');
        _load();
      }
    } finally {
      zoneCtrl.dispose();
      aisleCtrl.dispose();
      rackCtrl.dispose();
      shelfCtrl.dispose();
      codeCtrl.dispose();
    }
  }

  bool _applyBarcodeToPutaway(String rawCode) {
    final q = rawCode.trim().toLowerCase();
    if (q.isEmpty) return false;

    final matchedBin = _bins
        .where((b) => invStr(b['bin_code'], fallback: '').toLowerCase() == q)
        .firstOrNull;
    if (matchedBin != null) {
      setState(() => _selectedBinId = invStr(matchedBin['id'], fallback: ''));
      PosToast.info('Selected bin ${invStr(matchedBin['bin_code'])}');
      return true;
    }

    final matchedItem = _catalog.where((i) {
      return invStr(i['barcode'], fallback: '').toLowerCase() == q ||
          invStr(i['sku'], fallback: '').toLowerCase() == q;
    }).firstOrNull;
    if (matchedItem != null) {
      setState(() => _selectedItemId = invStr(matchedItem['id'], fallback: ''));
      PosToast.info('Selected item ${invStr(matchedItem['name'])}');
      return true;
    }
    PosToast.warning('No bin or product matched "$rawCode".');
    return false;
  }

  Future<void> _submitPutaway() async {
    final qty = double.tryParse(_qtyCtrl.text.trim()) ?? 0;
    if (_selectedBinId.isEmpty || _selectedItemId.isEmpty || qty <= 0) {
      PosToast.error('Select a bin, an item, and a positive quantity.');
      return;
    }
    setState(() => _submittingPutaway = true);
    try {
      await widget.api.createStorePutaway(widget.storeId, {
        'bin_id': _selectedBinId,
        'store_item_id': _selectedItemId,
        'qty': qty,
        if (_scanCtrl.text.trim().isNotEmpty) 'scanned_barcode': _scanCtrl.text.trim(),
        if (_notesCtrl.text.trim().isNotEmpty) 'notes': _notesCtrl.text.trim(),
      });
      if (!mounted) return;
      PosToast.success('Put-away posted successfully.');
      _scanCtrl.clear();
      _notesCtrl.clear();
      _qtyCtrl.text = '1';
      setState(() => _submittingPutaway = false);
      _load();
    } catch (e) {
      if (!mounted) return;
      setState(() => _submittingPutaway = false);
      PosToast.error(humanizePosError(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_error != null && _bins.isEmpty && _putaways.isEmpty) {
      final isEnt = _error is PosApiException &&
          ((_error as PosApiException).isEntitlementRequired ||
              (_error as PosApiException).isModuleDisabled);
      return PosErrorState(
        error: _error,
        tone: isEnt ? PosErrorTone.entitlement : null,
        title: isEnt ? 'Warehouse Bins Upgrade Required' : null,
        onRetry: _load,
      );
    }

    return RefreshIndicator(
      onRefresh: _load,
      child: SingleChildScrollView(
        key: const ValueKey('inv-bins-putaway-view'),
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            InvModuleHeader(
              eyebrow: 'TRANSFERS & FULFILLMENT / STORAGE & PUT-AWAY',
              title: 'Bins, Racks & Put-Away',
              subtitle: 'Organize zone/aisle/rack/shelf storage bins and execute barcode-scanned put-aways',
              loading: _loading,
              onRefresh: _load,
              actions: [
                if (_canBins)
                  ElevatedButton.icon(
                    key: const ValueKey('bins-create-btn'),
                    onPressed: _openCreateBinModal,
                    icon: const Icon(Icons.add_rounded, size: 16),
                    label: const Text('Add Bin', style: TextStyle(fontSize: 12.5)),
                  ),
              ],
              bottomStrip: Row(
                children: [
                  if (_canBins) ...[
                    InvTabChip(
                      key: const ValueKey('bins-tab-bins'),
                      label: 'Storage Bins',
                      count: _bins.length,
                      active: _tab == 'bins',
                      onTap: () => setState(() => _tab = 'bins'),
                    ),
                    const SizedBox(width: 8),
                  ],
                  if (_canPutaway)
                    InvTabChip(
                      key: const ValueKey('bins-tab-putaways'),
                      label: 'Put-Aways',
                      count: _putaways.length,
                      active: _tab == 'putaways',
                      accent: PosTheme.emerald,
                      onTap: () => setState(() => _tab = 'putaways'),
                    ),
                ],
              ),
            ),
            const SizedBox(height: 14),
            if (_tab == 'bins' && _canBins)
              _buildBinsTab(context)
            else if (_canPutaway)
              _buildPutawayTab(context),
          ],
        ),
      ),
    );
  }

  Widget _buildBinsTab(BuildContext context) {
    if (_loading && _bins.isEmpty) {
      return const Padding(
        padding: EdgeInsets.all(36),
        child: Center(child: CircularProgressIndicator()),
      );
    }
    if (_bins.isEmpty) {
      return PosEmptyState(
        icon: Icons.grid_view_outlined,
        title: 'No bins configured at ${widget.storeName}',
        subtitle: 'Create zone/aisle/rack/shelf bin codes to track put-away locations.',
        action: ElevatedButton.icon(
          onPressed: _openCreateBinModal,
          icon: const Icon(Icons.add_rounded, size: 16),
          label: const Text('Create First Bin'),
        ),
      );
    }
    return Wrap(
      spacing: 12,
      runSpacing: 12,
      children: _bins.map((b) {
        final items = invList(b['items']);
        final path = [b['zone'], b['aisle'], b['rack'], b['shelf']]
            .where((e) => e != null && e.toString().trim().isNotEmpty)
            .join(' / ');
        return Container(
          width: 270,
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            color: PosTheme.surfaceOf(context),
            borderRadius: BorderRadius.circular(15),
            border: Border.all(color: PosTheme.borderOf(context)),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      invStr(b['bin_code']),
                      style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w900),
                    ),
                  ),
                  InvStatusPill(label: invStr(b['status'], fallback: 'active')),
                ],
              ),
              const SizedBox(height: 3),
              Text(
                path.isEmpty ? 'General storage' : path,
                style: TextStyle(fontSize: 11.5, color: PosTheme.mutedInkOf(context)),
              ),
              const SizedBox(height: 8),
              Text(
                '${PosFormat.qty(invDouble(b['total_qty']))} units · ${items.length} SKU(s)',
                style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800),
              ),
              if (items.isNotEmpty) ...[
                const SizedBox(height: 6),
                ...items.take(3).map((it) => Text(
                      '• ${invStr(it['name_override'], fallback: invStr(it['sku']))}: ${PosFormat.qty(invDouble(it['qty']))}',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(fontSize: 11, color: PosTheme.mutedInkOf(context)),
                    )),
              ],
            ],
          ),
        );
      }).toList(),
    );
  }

  Widget _buildPutawayTab(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        InvSectionCard(
          title: 'Barcode-Scanned Put-Away',
          subtitle: 'Scan a bin label or item barcode to auto-select, then post quantity',
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Expanded(
                    child: TextField(
                      key: const ValueKey('putaway-scan-input'),
                      controller: _scanCtrl,
                      onSubmitted: (v) => _applyBarcodeToPutaway(v),
                      decoration: const InputDecoration(
                        hintText: 'Scan bin code or product barcode...',
                        prefixIcon: Icon(Icons.barcode_reader, size: 18),
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  ElevatedButton.icon(
                    onPressed: () async {
                      await openInventoryBarcodeScanner(
                        context: context,
                        onCodeScanned: (code) async {
                          final ok = _applyBarcodeToPutaway(code);
                          return PosBarcodeScanFeedback(
                            matched: ok,
                            message: ok ? 'Matched $code' : 'No match for $code',
                            closeSheet: ok,
                          );
                        },
                      );
                    },
                    icon: const Icon(Icons.qr_code_scanner_rounded, size: 16),
                    label: const Text('Scan'),
                  ),
                ],
              ),
              const SizedBox(height: 12),
              Row(
                children: [
                  Expanded(
                    child: DropdownButtonFormField<String>(
                      isExpanded: true,
                      initialValue: _bins.any((b) => invStr(b['id'], fallback: '') == _selectedBinId)
                          ? _selectedBinId
                          : null,
                      decoration: const InputDecoration(labelText: 'Target Bin *'),
                      items: _bins
                          .map((b) => DropdownMenuItem<String>(
                                value: invStr(b['id'], fallback: ''),
                                child: Text('${invStr(b['bin_code'])} (Zone ${invStr(b['zone'])})'),
                              ))
                          .toList(),
                      onChanged: (v) => setState(() => _selectedBinId = v ?? ''),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: DropdownButtonFormField<String>(
                      isExpanded: true,
                      initialValue: _catalog.any((i) => invStr(i['id'], fallback: '') == _selectedItemId)
                          ? _selectedItemId
                          : null,
                      decoration: const InputDecoration(labelText: 'Product *'),
                      items: _catalog
                          .map((i) => DropdownMenuItem<String>(
                                value: invStr(i['id'], fallback: ''),
                                child: Text(
                                  '${invStr(i['name'])} (${invStr(i['sku'])})',
                                  overflow: TextOverflow.ellipsis,
                                ),
                              ))
                          .toList(),
                      onChanged: (v) => setState(() => _selectedItemId = v ?? ''),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 12),
              Row(
                children: [
                  SizedBox(
                    width: 130,
                    child: TextField(
                      controller: _qtyCtrl,
                      keyboardType: const TextInputType.numberWithOptions(decimal: true),
                      decoration: const InputDecoration(labelText: 'Quantity *'),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: TextField(
                      controller: _notesCtrl,
                      decoration: const InputDecoration(labelText: 'Notes (Optional)'),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 12),
              Align(
                alignment: Alignment.centerRight,
                child: ElevatedButton.icon(
                  key: const ValueKey('putaway-submit-btn'),
                  onPressed: _submittingPutaway ? null : _submitPutaway,
                  icon: _submittingPutaway
                      ? const SizedBox(
                          width: 14,
                          height: 14,
                          child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                        )
                      : const Icon(Icons.check_rounded, size: 16),
                  label: Text(_submittingPutaway ? 'Posting...' : 'Complete Put-Away'),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 14),
        InvSectionCard(
          title: 'Recent Put-Away Movements (${_putaways.length})',
          child: _putaways.isEmpty
              ? const PosEmptyState(
                  compact: true,
                  icon: Icons.move_to_inbox_outlined,
                  title: 'No put-aways yet',
                  subtitle: 'Completed bin put-aways for this location appear here.',
                )
              : Column(
                  children: _putaways.take(20).map((p) => ListTile(
                        dense: true,
                        contentPadding: EdgeInsets.zero,
                        title: Text(
                          '${invStr(p['item_name'])} → Bin ${invStr(p['bin_code'])}',
                          style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13),
                        ),
                        subtitle: Text(
                          'SKU ${invStr(p['sku'])} · Zone ${invStr(p['zone'])} · ${invFormatDateTime(p['created_at'])}',
                        ),
                        trailing: Text(
                          '+${PosFormat.qty(invDouble(p['qty']))}',
                          style: const TextStyle(
                            fontWeight: FontWeight.w900,
                            color: PosTheme.emerald,
                          ),
                        ),
                      )).toList(),
                ),
        ),
      ],
    );
  }
}
