import 'dart:convert';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import '../../../core/formatters.dart';
import '../../../core/models.dart';
import '../../../core/pos_modal.dart';
import '../../../core/pos_toast.dart';
import '../../../core/theme.dart';
import '../../../data/pos_api_client.dart';
import '../../../services/pos_file_reader.dart';
import '../../../services/report_export_service.dart';
import '../../../widgets/pos_error_state.dart';
import '../pos_inventory_models.dart';
import '../widgets/pos_inventory_widgets.dart';

/// Module 13: Opening Stock & Bulk Import — Per-location Opening Stock editor
/// + Bulk Excel/CSV Import tab (Download Example `.xlsx`/`.csv`, Pick or Paste
/// Dry-Run Preview, Commit, Reverse, Download Errors `.xlsx`).
class OpeningStockView extends StatefulWidget {
  final PosApiClient api;
  final PosUser user;
  final String storeId;
  final String storeName;
  final List<PosStore> locations;

  const OpeningStockView({
    super.key,
    required this.api,
    required this.user,
    required this.storeId,
    required this.storeName,
    required this.locations,
  });

  @override
  State<OpeningStockView> createState() => _OpeningStockViewState();
}

class _OpeningStockViewState extends State<OpeningStockView> {
  String _tab = 'editor'; // editor | import
  bool _loading = true;
  Object? _error;

  // Manual opening stock editor
  List<Map<String, dynamic>> _openingRows = const [];
  List<Map<String, dynamic>> _catalog = const [];
  final TextEditingController _skuCtrl = TextEditingController();
  final TextEditingController _qtyCtrl = TextEditingController();
  final TextEditingController _costCtrl = TextEditingController();
  final TextEditingController _binCtrl = TextEditingController();
  bool _savingManual = false;

  // Bulk import state
  String _importType = 'single'; // single | variant
  String _policy = 'all_or_nothing'; // all_or_nothing | skip_invalid
  bool _allowOverride = false;
  List<Map<String, dynamic>> _history = const [];
  Map<String, dynamic>? _preview;
  bool _previewing = false;
  bool _committing = false;
  final TextEditingController _pathCtrl = TextEditingController();
  final TextEditingController _csvPasteCtrl = TextEditingController();

  bool get _canOpening => widget.user.canAny(const [
        'inventory.opening_stock',
        'inventory.adjust',
      ]);
  bool get _canImport => widget.user.canAny(const [
        'opening_stock.import',
        'inventory.opening_stock',
      ]);

  @override
  void initState() {
    super.initState();
    _tab = _canOpening ? 'editor' : 'import';
    _load();
  }

  @override
  void didUpdateWidget(covariant OpeningStockView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.api != widget.api || oldWidget.storeId != widget.storeId) {
      _load();
    }
  }

  @override
  void dispose() {
    _skuCtrl.dispose();
    _qtyCtrl.dispose();
    _costCtrl.dispose();
    _binCtrl.dispose();
    _pathCtrl.dispose();
    _csvPasteCtrl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final results = await Future.wait<dynamic>([
        widget.api
            .fetchOpeningStock(storeId: widget.storeId)
            .catchError((_) => <String, dynamic>{}),
        widget.api
            .fetchOpeningStockImports()
            .catchError((_) => <String, dynamic>{}),
        widget.api
            .fetchStoreItemsPaginated(widget.storeId, page: 1, perPage: 120)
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
      final openRes = results[0] as Map<String, dynamic>;
      final impRes = results[1] as Map<String, dynamic>;
      final catRes = results[2] as ({
        List<Map<String, dynamic>> items,
        int total,
        int page,
        int lastPage,
        bool hasMore,
        Map<String, dynamic> meta,
      });

      setState(() {
        _openingRows = invList(openRes['items'] ?? openRes['rows'] ?? openRes['entries']);
        _history = invList(impRes['imports']);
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

  Future<void> _saveManualOpeningLine() async {
    final sku = _skuCtrl.text.trim();
    final qty = double.tryParse(_qtyCtrl.text.trim()) ?? 0;
    if (sku.isEmpty || qty <= 0) {
      PosToast.error('Enter a valid SKU and positive opening quantity.');
      return;
    }
    setState(() => _savingManual = true);
    try {
      await widget.api.saveOpeningStock({
        'store_id': widget.storeId,
        'lines': [
          {
            'sku': sku,
            'qty': qty,
            if (_costCtrl.text.trim().isNotEmpty)
              'unit_cost_paise': invPaiseFromRupees(_costCtrl.text),
            if (_binCtrl.text.trim().isNotEmpty) 'bin_code': _binCtrl.text.trim(),
          },
        ],
      });
      if (!mounted) return;
      PosToast.success('Posted opening stock for SKU $sku.');
      _skuCtrl.clear();
      _qtyCtrl.clear();
      _costCtrl.clear();
      _binCtrl.clear();
      setState(() => _savingManual = false);
      _load();
    } catch (e) {
      if (!mounted) return;
      setState(() => _savingManual = false);
      PosToast.error(humanizePosError(e));
    }
  }

  Future<void> _downloadExample({String format = 'xlsx'}) async {
    try {
      final dl = await widget.api.downloadOpeningStockExample(
        type: _importType,
        format: format,
      );
      final saved = await ReportExportService.saveBytes(
        bytes: dl.bytes,
        filename: dl.filename,
        mimeType: dl.contentType,
      );
      PosToast.success('Saved ${saved.filename}', title: 'Template Ready');
    } catch (e) {
      PosToast.error(humanizePosError(e));
    }
  }

  Future<void> _runPreviewBytes(Uint8List bytes, String filename) async {
    setState(() => _previewing = true);
    try {
      final res = await widget.api.previewOpeningStockImport(
        bytes,
        filename,
        storeId: widget.storeId,
        importType: _importType,
        policy: _policy,
        allowOverrideExisting: _allowOverride,
      );
      if (!mounted) return;
      setState(() {
        _preview = res;
        _previewing = false;
      });
      PosToast.info(
        'Dry-run complete: ${invInt(res['valid_rows'])} valid, ${invInt(res['failed_rows'])} failed.',
      );
    } catch (e) {
      if (!mounted) return;
      setState(() => _previewing = false);
      PosToast.error(humanizePosError(e));
    }
  }

  Future<void> _pickAndPreviewFile() async {
    try {
      final picked = await PosFileReader.pickSpreadsheetFile();
      if (picked == null) return;
      _pathCtrl.text = picked.sourcePath ?? picked.filename;
      await _runPreviewBytes(picked.bytes, picked.filename);
    } catch (e) {
      PosToast.error(humanizePosError(e));
    }
  }

  Future<void> _previewFromPath() async {
    try {
      final picked = await PosFileReader.readFileFromPath(_pathCtrl.text);
      await _runPreviewBytes(picked.bytes, picked.filename);
    } catch (e) {
      PosToast.error(humanizePosError(e));
    }
  }

  Future<void> _previewPastedCsv() async {
    final text = _csvPasteCtrl.text.trim();
    if (text.isEmpty) {
      PosToast.error('Paste CSV rows with header (product_code,qty,unit_cost) first.');
      return;
    }
    final bytes = Uint8List.fromList(utf8.encode(text));
    await _runPreviewBytes(bytes, 'opening-stock-$_importType.csv');
  }

  Future<void> _commitPreview() async {
    final impId = invStr(_preview?['import_id'], fallback: '');
    if (impId.isEmpty || _committing) return;
    setState(() => _committing = true);
    try {
      await widget.api.commitOpeningStockImport(impId, policy: _policy);
      if (!mounted) return;
      PosToast.success('Opening stock import committed!');
      setState(() {
        _preview = null;
        _committing = false;
      });
      _load();
    } catch (e) {
      if (!mounted) return;
      setState(() => _committing = false);
      PosToast.error(humanizePosError(e));
    }
  }

  Future<void> _openReverseModal(Map<String, dynamic> imp) async {
    final reasonCtrl = TextEditingController(text: 'Incorrect opening balance sheet');
    bool saving = false;
    String? err;
    try {
      final done = await PosModal.show<bool>(
        context: context,
        builder: (ctx) => StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'COMPENSATING LEDGER REVERSAL',
            title: 'Reverse ${invStr(imp['filename'], fallback: 'Import')}',
            subtitle: 'Posts offsetting negative opening_reversal ledger entries cleanly',
            icon: Icons.undo_rounded,
            maxWidth: 440,
            maxHeight: 350,
            onClose: saving ? null : () => Navigator.of(ctx).pop(false),
            body: Padding(
              padding: const EdgeInsets.all(18),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  TextField(
                    controller: reasonCtrl,
                    decoration: const InputDecoration(labelText: 'Reversal Reason *'),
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
                  style: ElevatedButton.styleFrom(backgroundColor: PosTheme.rose),
                  onPressed: saving
                      ? null
                      : () async {
                          setModal(() => saving = true);
                          try {
                            await widget.api.reverseOpeningStockImport(
                              invStr(imp['id'], fallback: ''),
                              reason: reasonCtrl.text.trim(),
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
                  child: Text(saving ? 'Reversing...' : 'Confirm Reversal'),
                ),
              ],
            ),
          ),
        ),
      );
      if (done == true) {
        PosToast.warning('Opening stock import reversed.');
        _load();
      }
    } finally {
      reasonCtrl.dispose();
    }
  }

  Future<void> _downloadErrors(String importId) async {
    try {
      final dl = await widget.api.downloadOpeningStockErrors(importId);
      final saved = await ReportExportService.saveBytes(
        bytes: dl.bytes,
        filename: dl.filename,
        mimeType: dl.contentType,
      );
      PosToast.success('Saved ${saved.filename}', title: 'Error Report Ready');
    } catch (e) {
      PosToast.error(humanizePosError(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_error != null && _openingRows.isEmpty && _history.isEmpty) {
      return PosErrorState(error: _error, onRetry: _load);
    }

    return RefreshIndicator(
      onRefresh: _load,
      child: SingleChildScrollView(
        key: const ValueKey('inv-opening-stock-view'),
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            InvModuleHeader(
              eyebrow: 'SETUP & ANALYTICS / OPENING BALANCES',
              title: 'Opening Stock & Bulk Import',
              subtitle: 'Post initial stock balances for ${widget.storeName} or dry-run Excel/CSV workbooks',
              loading: _loading,
              onRefresh: _load,
              bottomStrip: Row(
                children: [
                  if (_canOpening) ...[
                    InvTabChip(
                      label: 'Opening Stock Editor',
                      active: _tab == 'editor',
                      onTap: () => setState(() => _tab = 'editor'),
                    ),
                    const SizedBox(width: 8),
                  ],
                  if (_canImport)
                    InvTabChip(
                      label: 'Bulk Excel / CSV Import',
                      count: _history.length,
                      active: _tab == 'import',
                      accent: PosTheme.amber,
                      onTap: () => setState(() => _tab = 'import'),
                    ),
                ],
              ),
            ),
            const SizedBox(height: 14),
            if (_tab == 'editor' && _canOpening)
              _buildManualEditor(context)
            else
              _buildBulkImport(context),
          ],
        ),
      ),
    );
  }

  Widget _buildManualEditor(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        InvSectionCard(
          title: 'Post Opening Balance (${widget.storeName})',
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (_catalog.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: DropdownButtonFormField<String>(
                    isExpanded: true,
                    initialValue: null,
                    decoration: const InputDecoration(isDense: true, labelText: 'Quick-fill SKU from catalog'),
                    items: _catalog
                        .take(80)
                        .map((i) => DropdownMenuItem<String>(
                              value: invStr(i['sku'], fallback: ''),
                              child: Text('${invStr(i['name'])} (${invStr(i['sku'])})', overflow: TextOverflow.ellipsis),
                            ))
                        .toList(),
                    onChanged: (sku) {
                      if (sku != null) _skuCtrl.text = sku;
                    },
                  ),
                ),
              Wrap(
                spacing: 10,
                runSpacing: 10,
                children: [
                  SizedBox(
                    width: 170,
                    child: TextField(
                      controller: _skuCtrl,
                      decoration: const InputDecoration(isDense: true, labelText: 'SKU *'),
                    ),
                  ),
                  SizedBox(
                    width: 110,
                    child: TextField(
                      controller: _qtyCtrl,
                      keyboardType: const TextInputType.numberWithOptions(decimal: true),
                      decoration: const InputDecoration(isDense: true, labelText: 'Opening Qty *'),
                    ),
                  ),
                  SizedBox(
                    width: 120,
                    child: TextField(
                      controller: _costCtrl,
                      keyboardType: const TextInputType.numberWithOptions(decimal: true),
                      decoration: const InputDecoration(isDense: true, labelText: 'Unit Cost ₹'),
                    ),
                  ),
                  SizedBox(
                    width: 120,
                    child: TextField(
                      controller: _binCtrl,
                      decoration: const InputDecoration(isDense: true, labelText: 'Bin (Optional)'),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 12),
              Align(
                alignment: Alignment.centerRight,
                child: ElevatedButton.icon(
                  onPressed: _savingManual ? null : _saveManualOpeningLine,
                  icon: const Icon(Icons.save_outlined, size: 16),
                  label: Text(_savingManual ? 'Posting...' : 'Post Opening Stock'),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 14),
        InvSectionCard(
          title: 'Posted Opening Entries (${_openingRows.length})',
          child: _openingRows.isEmpty
              ? const PosEmptyState(
                  compact: true,
                  icon: Icons.inventory_outlined,
                  title: 'No opening stock entries yet',
                  subtitle: 'Post opening stock above or switch to Bulk Excel / CSV Import.',
                )
              : Column(
                  children: _openingRows.take(30).map((r) => ListTile(
                        dense: true,
                        contentPadding: EdgeInsets.zero,
                        title: Text(
                          '${invStr(r['name'] ?? r['item_name'], fallback: invStr(r['sku']))} (${invStr(r['sku'])})',
                          style: const TextStyle(fontWeight: FontWeight.w700),
                        ),
                        subtitle: Text('Cost: ${PosFormat.inr(invInt(r['unit_cost_paise'] ?? r['cost_paise']))}'),
                        trailing: Text(
                          PosFormat.qty(invDouble(r['opening_qty'] ?? r['qty'] ?? r['on_hand'])),
                          style: const TextStyle(fontWeight: FontWeight.w900),
                        ),
                      )).toList(),
                ),
        ),
      ],
    );
  }

  Widget _buildBulkImport(BuildContext context) {
    final previewRows = _preview != null ? invList(_preview!['rows']) : const <Map<String, dynamic>>[];

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        InvSectionCard(
          title: 'Dry-Run Bulk Opening Stock Import',
          subtitle: 'Download template, validate before committing, and reverse cleanly if needed',
          trailing: Wrap(
            spacing: 8,
            children: [
              OutlinedButton.icon(
                onPressed: () => _downloadExample(format: 'xlsx'),
                icon: const Icon(Icons.download_rounded, size: 15),
                label: const Text('Example .xlsx', style: TextStyle(fontSize: 12)),
              ),
              OutlinedButton.icon(
                onPressed: () => _downloadExample(format: 'csv'),
                icon: const Icon(Icons.download_rounded, size: 15),
                label: const Text('Example .csv', style: TextStyle(fontSize: 12)),
              ),
            ],
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Wrap(
                spacing: 12,
                runSpacing: 10,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  SizedBox(
                    width: 190,
                    child: DropdownButtonFormField<String>(
                      isExpanded: true,
                      initialValue: _importType,
                      decoration: const InputDecoration(isDense: true, labelText: 'Sheet Type'),
                      items: const [
                        DropdownMenuItem(value: 'single', child: Text('Single Products')),
                        DropdownMenuItem(value: 'variant', child: Text('Variants')),
                      ],
                      onChanged: (v) => setState(() => _importType = v ?? 'single'),
                    ),
                  ),
                  SizedBox(
                    width: 210,
                    child: DropdownButtonFormField<String>(
                      isExpanded: true,
                      initialValue: _policy,
                      decoration: const InputDecoration(isDense: true, labelText: 'Error Policy'),
                      items: const [
                        DropdownMenuItem(value: 'all_or_nothing', child: Text('All or Nothing')),
                        DropdownMenuItem(value: 'skip_invalid', child: Text('Skip Invalid Rows')),
                      ],
                      onChanged: (v) => setState(() => _policy = v ?? 'all_or_nothing'),
                    ),
                  ),
                  if (widget.user.isOwner)
                    SizedBox(
                      width: 250,
                      child: CheckboxListTile(
                        dense: true,
                        contentPadding: EdgeInsets.zero,
                        title: const Text('Owner: Override existing opening', style: TextStyle(fontSize: 12)),
                        value: _allowOverride,
                        onChanged: (v) => setState(() => _allowOverride = v ?? false),
                      ),
                    ),
                ],
              ),
              const SizedBox(height: 12),
              Wrap(
                spacing: 10,
                runSpacing: 8,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  if (PosFileReader.supportsNativePicker)
                    ElevatedButton.icon(
                      onPressed: _previewing ? null : _pickAndPreviewFile,
                      icon: const Icon(Icons.upload_file_rounded, size: 16),
                      label: Text(_previewing ? 'Validating...' : 'Choose .xlsx / .csv File'),
                    ),
                  SizedBox(
                    width: 260,
                    child: TextField(
                      controller: _pathCtrl,
                      decoration: const InputDecoration(
                        isDense: true,
                        hintText: 'Or paste local .xlsx/.csv path...',
                      ),
                    ),
                  ),
                  OutlinedButton(
                    onPressed: _previewing || _pathCtrl.text.trim().isEmpty
                        ? null
                        : _previewFromPath,
                    child: const Text('Preview Path'),
                  ),
                ],
              ),
              const SizedBox(height: 12),
              TextField(
                controller: _csvPasteCtrl,
                maxLines: 3,
                decoration: const InputDecoration(
                  labelText: 'Or Paste CSV Rows Directly (Works on Mobile & Web)',
                  hintText: 'product_code,qty,unit_cost,batch_number,expiry_date,bin_code\nSKU-1001,25,120.00,LOT-1,2027-06-30,A-01',
                ),
              ),
              const SizedBox(height: 8),
              Align(
                alignment: Alignment.centerRight,
                child: OutlinedButton.icon(
                  onPressed: _previewing ? null : _previewPastedCsv,
                  icon: const Icon(Icons.preview_rounded, size: 15),
                  label: const Text('Dry-Run Pasted CSV'),
                ),
              ),
              if (_preview != null) ...[
                const Divider(height: 24),
                Container(
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: PosTheme.mutedSurfaceOf(context),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: PosTheme.borderOf(context)),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Wrap(
                        spacing: 12,
                        runSpacing: 8,
                        alignment: WrapAlignment.spaceBetween,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: [
                          Text(
                            'Preview: ${invInt(_preview!['valid_rows'])} Valid · ${invInt(_preview!['failed_rows'])} Failed · Total Qty ${PosFormat.qty(invDouble(_preview!['total_qty']))} (${PosFormat.inr(invInt(_preview!['total_value_paise']))})',
                            style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800),
                          ),
                          Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              if (invInt(_preview!['failed_rows']) > 0)
                                OutlinedButton(
                                  onPressed: () => _downloadErrors(invStr(_preview!['import_id'], fallback: '')),
                                  child: const Text('Download Errors'),
                                ),
                              const SizedBox(width: 8),
                              ElevatedButton.icon(
                                onPressed: _committing || _preview!['can_commit'] == false
                                    ? null
                                    : _commitPreview,
                                icon: const Icon(Icons.check_circle_outline_rounded, size: 15),
                                label: Text(_committing ? 'Committing...' : 'Commit Import'),
                              ),
                            ],
                          ),
                        ],
                      ),
                      if (previewRows.isNotEmpty) ...[
                        const SizedBox(height: 8),
                        ...previewRows.take(8).map((r) => Padding(
                              padding: const EdgeInsets.symmetric(vertical: 2),
                              child: Row(
                                children: [
                                  InvStatusPill(label: invStr(r['status'])),
                                  const SizedBox(width: 8),
                                  Expanded(
                                    child: Text(
                                      'Row ${r['row_number']}: ${invStr(r['product_code'] ?? r['variant_code'])} · Qty ${PosFormat.qty(invDouble(r['qty']))}${invStr(r['error_message'], fallback: '').isNotEmpty ? ' — ${invStr(r['error_message'])}' : ''}',
                                      maxLines: 2,
                                      overflow: TextOverflow.ellipsis,
                                      style: const TextStyle(fontSize: 11.5),
                                    ),
                                  ),
                                ],
                              ),
                            )),
                      ],
                    ],
                  ),
                ),
              ],
            ],
          ),
        ),
        const SizedBox(height: 14),
        InvSectionCard(
          title: 'Import History (${_history.length})',
          child: _history.isEmpty
              ? const PosEmptyState(
                  compact: true,
                  icon: Icons.history_rounded,
                  title: 'No bulk imports yet',
                  subtitle: 'Committed and reversed opening stock imports appear here.',
                )
              : Column(
                  children: _history.take(20).map((h) {
                    final id = invStr(h['id'], fallback: '');
                    final status = invStr(h['status'], fallback: 'preview').toLowerCase();
                    return ListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      title: Text(invStr(h['filename'], fallback: 'Import'), style: const TextStyle(fontWeight: FontWeight.w700)),
                      subtitle: Text(
                        '${invStr(h['store_name'])} · ${invInt(h['imported_rows'])}/${invInt(h['total_rows'])} rows · ${invFormatDateTime(h['created_at'])}',
                      ),
                      trailing: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          InvStatusPill(label: status),
                          if (invInt(h['failed_rows']) > 0)
                            IconButton(
                              tooltip: 'Download Errors .xlsx',
                              onPressed: () => _downloadErrors(id),
                              icon: const Icon(Icons.error_outline_rounded, size: 18, color: PosTheme.amber),
                            ),
                          if (status == 'completed')
                            IconButton(
                              tooltip: 'Reverse Import',
                              onPressed: () => _openReverseModal(h),
                              icon: const Icon(Icons.undo_rounded, size: 18, color: PosTheme.rose),
                            ),
                        ],
                      ),
                    );
                  }).toList(),
                ),
        ),
      ],
    );
  }
}
