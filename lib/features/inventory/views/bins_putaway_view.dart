import 'package:flutter/material.dart';
import 'package:uuid/uuid.dart';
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

/// Module 7: Bins, Racks & Put-Away — Strict Web Console parity:
/// - Create Bin defaults: `ZONE-A`, `A1`, `R1`, `S1`, empty `Bin Code`
/// - Put-Away form in a clean modal (`Record Putaway` header button + per-bin `+ Putaway here`)
///   with `client_uuid` idempotency
/// - Zone filter chips + Search input + responsive 1/2/3-col bin grid
/// - Full-width 5-col Putaway history table (`Date/Time`, `Bin/Zone`, `Item & SKU`, `Qty`, `Barcode/Notes`)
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
  static const _uuid = Uuid();
  final TextEditingController _searchCtrl = TextEditingController();

  bool _loading = true;
  Object? _error;
  String _tab = 'bins'; // bins | putaways
  String _zoneFilter = '';

  List<Map<String, dynamic>> _bins = const [];
  List<Map<String, dynamic>> _putaways = const [];
  List<Map<String, dynamic>> _catalog = const [];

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
      _zoneFilter = '';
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
    // Web Console exact defaults: ZONE-A, A1, R1, S1, empty Bin Code
    final zoneCtrl = TextEditingController(text: 'ZONE-A');
    final aisleCtrl = TextEditingController(text: 'A1');
    final rackCtrl = TextEditingController(text: 'R1');
    final shelfCtrl = TextEditingController(text: 'S1');
    final codeCtrl = TextEditingController();
    bool saving = false;
    String? err;

    final done = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => InvModalScope(
        disposables: [zoneCtrl, aisleCtrl, rackCtrl, shelfCtrl, codeCtrl],
        child: StatefulBuilder(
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
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          key: const ValueKey('bin-zone-input'),
                          controller: zoneCtrl,
                          decoration: const InputDecoration(labelText: 'Zone *'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: aisleCtrl,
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
                          decoration: const InputDecoration(labelText: 'Rack'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: shelfCtrl,
                          decoration: const InputDecoration(labelText: 'Shelf'),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    key: const ValueKey('bin-code-input'),
                    controller: codeCtrl,
                    textCapitalization: TextCapitalization.characters,
                    decoration: const InputDecoration(
                      labelText: 'Unique Bin Code *',
                      hintText: 'e.g. ZONE-A-A1-R1-S1',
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
                          if (zoneCtrl.text.trim().isEmpty || codeCtrl.text.trim().isEmpty) {
                            setModal(() => err = 'Zone and Bin Code are required.');
                            return;
                          }
                          setModal(() {
                            saving = true;
                            err = null;
                          });
                          try {
                            await widget.api.createStoreBin(widget.storeId, {
                              'zone': zoneCtrl.text.trim(),
                              'aisle': aisleCtrl.text.trim().isEmpty ? null : aisleCtrl.text.trim(),
                              'rack': rackCtrl.text.trim().isEmpty ? null : rackCtrl.text.trim(),
                              'shelf': shelfCtrl.text.trim().isEmpty ? null : shelfCtrl.text.trim(),
                              'bin_code': codeCtrl.text.trim().toUpperCase(),
                              'status': 'active',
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
      ),
    );
    if (done == true) {
      PosToast.success('Storage bin created.');
      _load();
    }
  }

  Future<void> _openPutawayModal({String? preselectedBinId}) async {
    String selectedBinId = (preselectedBinId != null && preselectedBinId.isNotEmpty)
        ? preselectedBinId
        : (_bins.isNotEmpty ? invStr(_bins.first['id'], fallback: '') : '');
    String selectedItemId =
        _catalog.isNotEmpty ? invStr(_catalog.first['id'], fallback: '') : '';
    final scanCtrl = TextEditingController();
    final qtyCtrl = TextEditingController(text: '1');
    final notesCtrl = TextEditingController();
    final clientUuid = _uuid.v4();
    bool saving = false;
    String? err;

    bool applyScan(String rawCode, StateSetter setModal) {
      final q = rawCode.trim().toLowerCase();
      if (q.isEmpty) return false;
      final matchedBin = _bins
          .where((b) => invStr(b['bin_code'], fallback: '').toLowerCase() == q)
          .firstOrNull;
      if (matchedBin != null) {
        setModal(() => selectedBinId = invStr(matchedBin['id'], fallback: ''));
        return true;
      }
      final matchedItem = _catalog.where((i) {
        return invStr(i['barcode'], fallback: '').toLowerCase() == q ||
            invStr(i['sku'], fallback: '').toLowerCase() == q;
      }).firstOrNull;
      if (matchedItem != null) {
        setModal(() => selectedItemId = invStr(matchedItem['id'], fallback: ''));
        return true;
      }
      return false;
    }

    final done = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => InvModalScope(
        disposables: [scanCtrl, qtyCtrl, notesCtrl],
        child: StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'RECORD PUT-AWAY',
            title: 'Put-Away Stock to Bin',
            subtitle: widget.storeName,
            icon: Icons.move_to_inbox_rounded,
            maxWidth: 500,
            maxHeight: 590,
            onClose: saving ? null : () => Navigator.of(ctx).pop(false),
            body: SingleChildScrollView(
              padding: const EdgeInsets.all(18),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          key: const ValueKey('putaway-scan-input'),
                          controller: scanCtrl,
                          onSubmitted: (v) {
                            final ok = applyScan(v, setModal);
                            if (!ok) {
                              setModal(() => err = 'No bin or product matched "$v".');
                            } else {
                              setModal(() => err = null);
                            }
                          },
                          decoration: const InputDecoration(
                            labelText: 'Scanned Barcode (Optional)',
                            hintText: 'Scan bin code or product barcode...',
                            prefixIcon: Icon(Icons.barcode_reader, size: 18),
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      IconButton.filledTonal(
                        tooltip: 'Open camera scanner',
                        onPressed: () async {
                          await openInventoryBarcodeScanner(
                            context: ctx,
                            onCodeScanned: (code) async {
                              scanCtrl.text = code;
                              final ok = applyScan(code, setModal);
                              return PosBarcodeScanFeedback(
                                matched: ok,
                                message: ok ? 'Matched $code' : 'No match for $code',
                                closeSheet: ok,
                              );
                            },
                          );
                        },
                        icon: const Icon(Icons.qr_code_scanner_rounded, size: 18),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  DropdownButtonFormField<String>(
                    isExpanded: true,
                    initialValue: _bins.any((b) => invStr(b['id'], fallback: '') == selectedBinId)
                        ? selectedBinId
                        : null,
                    decoration: const InputDecoration(labelText: 'Target Bin *'),
                    items: _bins
                        .map((b) => DropdownMenuItem<String>(
                              value: invStr(b['id'], fallback: ''),
                              child: Text('${invStr(b['bin_code'])} (Zone ${invStr(b['zone'])})'),
                            ))
                        .toList(),
                    onChanged: (v) => setModal(() => selectedBinId = v ?? ''),
                  ),
                  const SizedBox(height: 12),
                  DropdownButtonFormField<String>(
                    isExpanded: true,
                    initialValue: _catalog.any((i) => invStr(i['id'], fallback: '') == selectedItemId)
                        ? selectedItemId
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
                    onChanged: (v) => setModal(() => selectedItemId = v ?? ''),
                  ),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      SizedBox(
                        width: 130,
                        child: TextField(
                          controller: qtyCtrl,
                          keyboardType: const TextInputType.numberWithOptions(decimal: true),
                          decoration: const InputDecoration(labelText: 'Quantity *'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: notesCtrl,
                          decoration: const InputDecoration(labelText: 'Notes (Optional)'),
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
                ElevatedButton.icon(
                  key: const ValueKey('putaway-submit-btn'),
                  style: invPrimaryButtonStyle(),
                  onPressed: saving
                      ? null
                      : () async {
                          final qty = double.tryParse(qtyCtrl.text.trim()) ?? 0;
                          if (selectedBinId.isEmpty || selectedItemId.isEmpty || qty <= 0) {
                            setModal(() => err = 'Select a bin, an item, and a positive quantity.');
                            return;
                          }
                          setModal(() {
                            saving = true;
                            err = null;
                          });
                          try {
                            await widget.api.createStorePutaway(widget.storeId, {
                              'client_uuid': clientUuid,
                              'bin_id': selectedBinId,
                              'store_item_id': selectedItemId,
                              'qty': qty,
                              if (scanCtrl.text.trim().isNotEmpty)
                                'scanned_barcode': scanCtrl.text.trim(),
                              if (notesCtrl.text.trim().isNotEmpty)
                                'notes': notesCtrl.text.trim(),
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
                  label: Text(saving ? 'Posting...' : 'Record Putaway'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
    if (done == true) {
      PosToast.success('Put-away posted successfully.');
      _load();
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

    final zones = _bins
        .map((b) => invStr(b['zone'], fallback: ''))
        .where((z) => z.isNotEmpty)
        .toSet()
        .toList()
      ..sort();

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
              subtitle:
                  'Organize zone/aisle/rack/shelf storage bins and execute guided barcode put-aways.',
              loading: _loading,
              onRefresh: _load,
              actions: [
                if (_canPutaway)
                  OutlinedButton.icon(
                    key: const ValueKey('bins-record-putaway-btn'),
                    onPressed: _bins.isEmpty ? null : () => _openPutawayModal(),
                    style: invOutlinedButtonStyle(),
                    icon: const Icon(Icons.move_to_inbox_rounded, size: 16),
                    label: const Text('Record Putaway'),
                  ),
                if (_canBins)
                  ElevatedButton.icon(
                    key: const ValueKey('bins-create-btn'),
                    onPressed: _openCreateBinModal,
                    style: invPrimaryButtonStyle(),
                    icon: const Icon(Icons.add_rounded, size: 16),
                    label: const Text('Add Bin'),
                  ),
              ],
              bottomStrip: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      if (_canBins)
                        InvTabChip(
                          key: const ValueKey('bins-tab-bins'),
                          label: 'Storage Bins',
                          count: _bins.length,
                          active: _tab == 'bins',
                          onTap: () => setState(() => _tab = 'bins'),
                        ),
                      if (_canPutaway)
                        InvTabChip(
                          key: const ValueKey('bins-tab-putaways'),
                          label: 'Putaway History',
                          count: _putaways.length,
                          active: _tab == 'putaways',
                          accent: PosTheme.emerald,
                          onTap: () => setState(() => _tab = 'putaways'),
                        ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  LayoutBuilder(
                    builder: (ctx, box) {
                      final searchW = box.maxWidth < 460 ? box.maxWidth : 260.0;
                      return Wrap(
                        spacing: 8,
                        runSpacing: 8,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: [
                          SizedBox(
                            width: searchW,
                            child: TextField(
                              controller: _searchCtrl,
                              onChanged: (_) => setState(() {}),
                              decoration: InputDecoration(
                                hintText: 'Search bin, zone, rack or SKU...',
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
                          if (_tab == 'bins' && zones.isNotEmpty) ...[
                            InvTabChip(
                              label: 'All Zones',
                              active: _zoneFilter.isEmpty,
                              onTap: () => setState(() => _zoneFilter = ''),
                            ),
                            ...zones.map(
                              (z) => InvTabChip(
                                label: z,
                                active: _zoneFilter == z,
                                accent: PosTheme.sky,
                                onTap: () => setState(() => _zoneFilter = z),
                              ),
                            ),
                          ],
                        ],
                      );
                    },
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
    final q = _searchCtrl.text.trim().toLowerCase();
    final filtered = _bins.where((b) {
      if (_zoneFilter.isNotEmpty && invStr(b['zone'], fallback: '') != _zoneFilter) {
        return false;
      }
      if (q.isEmpty) return true;
      final items = invList(b['items']);
      return invStr(b['bin_code']).toLowerCase().contains(q) ||
          invStr(b['zone']).toLowerCase().contains(q) ||
          invStr(b['aisle'], fallback: '').toLowerCase().contains(q) ||
          invStr(b['rack'], fallback: '').toLowerCase().contains(q) ||
          items.any((it) =>
              invStr(it['sku']).toLowerCase().contains(q) ||
              invStr(it['name_override'], fallback: '').toLowerCase().contains(q));
    }).toList();

    if (filtered.isEmpty) {
      return PosEmptyState(
        icon: Icons.grid_view_outlined,
        title: _bins.isEmpty
            ? 'No bins configured at ${widget.storeName}'
            : 'No bins match your filter',
        subtitle: 'Create zone/aisle/rack/shelf bin codes to track put-away locations.',
        action: _bins.isEmpty
            ? ElevatedButton.icon(
                onPressed: _openCreateBinModal,
                style: invPrimaryButtonStyle(),
                icon: const Icon(Icons.add_rounded, size: 16),
                label: const Text('Create First Bin'),
              )
            : null,
      );
    }

    return LayoutBuilder(
      builder: (ctx, box) {
        final cardW = invResponsiveCardWidth(box.maxWidth);
        return Wrap(
          spacing: 12,
          runSpacing: 12,
          children: filtered.map((b) {
            final bid = invStr(b['id'], fallback: '');
            final items = invList(b['items']);
            final path = [b['zone'], b['aisle'], b['rack'], b['shelf']]
                .where((e) => e != null && e.toString().trim().isNotEmpty)
                .join(' / ');
            return Container(
              width: cardW,
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: PosTheme.surfaceOf(ctx),
                borderRadius: BorderRadius.circular(15),
                border: Border.all(color: PosTheme.borderOf(ctx)),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          invStr(b['bin_code']),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w900),
                        ),
                      ),
                      const SizedBox(width: 6),
                      InvStatusPill(label: invStr(b['status'], fallback: 'active')),
                    ],
                  ),
                  const SizedBox(height: 3),
                  Text(
                    path.isEmpty ? 'General storage' : path,
                    style: TextStyle(fontSize: 11.5, color: PosTheme.mutedInkOf(ctx)),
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
                          style: TextStyle(fontSize: 11, color: PosTheme.mutedInkOf(ctx)),
                        )),
                  ],
                  if (_canPutaway) ...[
                    const SizedBox(height: 10),
                    Align(
                      alignment: Alignment.centerLeft,
                      child: OutlinedButton.icon(
                        onPressed: () => _openPutawayModal(preselectedBinId: bid),
                        style: invOutlinedButtonStyle(),
                        icon: const Icon(Icons.add_rounded, size: 14),
                        label: const Text('+ Putaway here'),
                      ),
                    ),
                  ],
                ],
              ),
            );
          }).toList(),
        );
      },
    );
  }

  Widget _buildPutawayTab(BuildContext context) {
    final q = _searchCtrl.text.trim().toLowerCase();
    final filtered = q.isEmpty
        ? _putaways
        : _putaways.where((p) {
            return invStr(p['bin_code']).toLowerCase().contains(q) ||
                invStr(p['zone']).toLowerCase().contains(q) ||
                invStr(p['item_name']).toLowerCase().contains(q) ||
                invStr(p['sku']).toLowerCase().contains(q) ||
                invStr(p['scanned_barcode'], fallback: '').toLowerCase().contains(q);
          }).toList();

    return InvSectionCard(
      title: 'Put-Away History (${filtered.length})',
      padding: EdgeInsets.zero,
      child: filtered.isEmpty
          ? const Padding(
              padding: EdgeInsets.all(16),
              child: PosEmptyState(
                compact: true,
                icon: Icons.move_to_inbox_outlined,
                title: 'No put-aways yet',
                subtitle: 'Click Record Putaway above or "+ Putaway here" on any storage bin.',
              ),
            )
          : InvFullWidthDataTable(
              minTableWidth: 740,
              columns: const [
                DataColumn(label: Text('DATE / TIME')),
                DataColumn(label: Text('BIN / ZONE')),
                DataColumn(label: Text('ITEM & SKU')),
                DataColumn(label: Text('QTY'), numeric: true),
                DataColumn(label: Text('BARCODE / NOTES')),
              ],
              rows: filtered.take(50).map((p) {
                final bc = invStr(p['scanned_barcode'], fallback: '');
                final note = invStr(p['notes'], fallback: '');
                final meta = [if (bc.isNotEmpty) 'BC: $bc', if (note.isNotEmpty) note].join(' · ');
                return DataRow(
                  cells: [
                    DataCell(Text(
                      invFormatDateTime(p['created_at']),
                      style: const TextStyle(fontSize: 12),
                    )),
                    DataCell(
                      Column(
                        mainAxisAlignment: MainAxisAlignment.center,
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            invStr(p['bin_code']),
                            style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800),
                          ),
                          Text(
                            'Zone ${invStr(p['zone'])}',
                            style: TextStyle(fontSize: 11, color: PosTheme.mutedInkOf(context)),
                          ),
                        ],
                      ),
                    ),
                    DataCell(
                      ConstrainedBox(
                        constraints: const BoxConstraints(maxWidth: 220),
                        child: Column(
                          mainAxisAlignment: MainAxisAlignment.center,
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              invStr(p['item_name']),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700),
                            ),
                            Text(
                              invStr(p['sku']),
                              style: TextStyle(
                                fontSize: 11,
                                fontFamily: 'monospace',
                                color: PosTheme.mutedInkOf(context),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                    DataCell(
                      Text(
                        '+${PosFormat.qty(invDouble(p['qty']))}',
                        style: const TextStyle(
                          fontWeight: FontWeight.w900,
                          color: PosTheme.emerald,
                        ),
                      ),
                    ),
                    DataCell(
                      ConstrainedBox(
                        constraints: const BoxConstraints(maxWidth: 200),
                        child: Text(
                          meta.isEmpty ? '—' : meta,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(fontSize: 11.5, color: PosTheme.mutedInkOf(context)),
                        ),
                      ),
                    ),
                  ],
                );
              }).toList(),
            ),
    );
  }
}
