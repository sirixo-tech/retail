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

/// Module 13: Opening Stock — Strict 1:1 Web Console `products/opening/page.tsx`
/// Bulk Excel Importer parity: Single/Variant sheet tabs, `Download example (.xlsx)`,
/// Target Location selector, Error Policy, Owner override checkbox, File Picker,
/// `Preview & Validate`, `Import now`, `Reset`, `Expected file format` card,
/// full-width Preview & Import History `DataTable`s, and blank Reverse reason
/// requiring >= 3 characters.
class OpeningStockView extends StatefulWidget {
  final PosApiClient api;
  final PosUser user;
  final String storeId;
  final String storeName;
  final List<PosStore> locations;

  /// Optional test hook for picking a spreadsheet file without OS dialogs.
  final Future<PickedImportFile?> Function()? filePicker;

  const OpeningStockView({
    super.key,
    required this.api,
    required this.user,
    required this.storeId,
    required this.storeName,
    required this.locations,
    this.filePicker,
  });

  @override
  State<OpeningStockView> createState() => _OpeningStockViewState();
}

class _OpeningStockViewState extends State<OpeningStockView> {
  static const int _maxFileBytes = 20 * 1024 * 1024;

  bool _loading = true;
  Object? _error;

  String _importType = 'single'; // single | variant
  String _targetStoreId = '';
  String _policy = 'all_or_nothing'; // all_or_nothing | skip_invalid
  bool _allowOverride = false;
  bool _batchEnabled = false;

  List<Map<String, dynamic>> _locations = const [];
  List<Map<String, dynamic>> _history = const [];

  PickedImportFile? _selectedFile;
  Map<String, dynamic>? _preview;
  bool _previewing = false;
  bool _committing = false;

  @override
  void initState() {
    super.initState();
    _targetStoreId = widget.storeId;
    _load();
  }

  @override
  void didUpdateWidget(covariant OpeningStockView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.api != widget.api || oldWidget.storeId != widget.storeId) {
      _targetStoreId = widget.storeId;
      _load();
    }
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final impRes = await widget.api.fetchOpeningStockImports();
      if (!mounted) return;
      final apiLocs = invList(impRes['locations']);
      final locs = apiLocs.isNotEmpty
          ? apiLocs
          : widget.locations
              .map((l) => {
                    'id': l.id,
                    'name': l.name,
                    'code': l.code,
                    'location_role': l.locationRole,
                    'is_default': l.isDefault,
                  })
              .toList();

      String nextStore = _targetStoreId;
      if (nextStore.isEmpty ||
          !locs.any((l) => invStr(l['id'], fallback: '') == nextStore)) {
        nextStore = locs.isNotEmpty
            ? invStr(locs.first['id'], fallback: widget.storeId)
            : widget.storeId;
      }

      setState(() {
        _locations = locs;
        _targetStoreId = nextStore;
        _history = invList(impRes['imports']);
        _batchEnabled = impRes['batch_tracking_enabled'] == true;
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

  void _handleReset() {
    setState(() {
      _selectedFile = null;
      _preview = null;
      _policy = 'all_or_nothing';
      _allowOverride = false;
    });
  }

  Future<void> _downloadExampleXlsx() async {
    try {
      final dl = await widget.api.downloadOpeningStockExample(
        type: _importType,
        format: 'xlsx',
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

  Future<void> _pickFile() async {
    try {
      final picker = widget.filePicker ?? PosFileReader.pickSpreadsheetFile;
      if (widget.filePicker == null && !PosFileReader.supportsNativePicker) {
        PosToast.info(
          'Native file picker is available on desktop builds. Use Web Console on mobile or browser.',
        );
        return;
      }
      final picked = await picker();
      if (picked == null) return;
      if (picked.bytes.length > _maxFileBytes) {
        PosToast.error('File exceeds the 20 MB maximum upload size.');
        return;
      }
      if (!mounted) return;
      setState(() {
        _selectedFile = picked;
        _preview = null;
      });
    } catch (e) {
      PosToast.error(humanizePosError(e));
    }
  }

  Future<void> _handlePreview() async {
    if (_targetStoreId.isEmpty) {
      PosToast.error('Select a target warehouse or store location first.');
      return;
    }
    final file = _selectedFile;
    if (file == null) {
      PosToast.error('Upload an .xlsx or .csv spreadsheet first.');
      return;
    }

    setState(() => _previewing = true);
    try {
      final res = await widget.api.previewOpeningStockImport(
        file.bytes,
        file.filename,
        storeId: _targetStoreId,
        importType: _importType,
        policy: _policy,
        allowOverrideExisting: widget.user.isOwner && _allowOverride,
      );
      if (!mounted) return;
      setState(() {
        _preview = res;
        _previewing = false;
      });
      final validRows = invInt(res['valid_rows']);
      final failedRows = invInt(res['failed_rows']);
      if (failedRows > 0) {
        PosToast.warning(
          'Dry-run complete: $validRows valid, $failedRows invalid row(s). Review errors before committing.',
        );
      } else {
        PosToast.success(
          'All $validRows row(s) validated cleanly. Ready to import.',
        );
      }
    } catch (e) {
      if (!mounted) return;
      setState(() => _previewing = false);
      PosToast.error(humanizePosError(e));
    }
  }

  Future<void> _handleCommit() async {
    final preview = _preview;
    if (preview == null || _committing) return;
    final impId = invStr(preview['import_id'], fallback: '');
    if (impId.isEmpty) return;

    setState(() => _committing = true);
    try {
      final res =
          await widget.api.commitOpeningStockImport(impId, policy: _policy);
      if (!mounted) return;
      if (res['queued'] == true) {
        PosToast.info(
          'Opening stock import queued — processing in the background',
        );
      } else {
        PosToast.success(
          'Posted opening stock for ${invInt(res['imported_rows'])} item(s) (${PosFormat.qty(invDouble(res['total_qty']))} total units).',
        );
      }
      _handleReset();
      setState(() => _committing = false);
      _load();
    } catch (e) {
      if (!mounted) return;
      setState(() => _committing = false);
      PosToast.error(humanizePosError(e));
    }
  }

  Future<void> _openReverseModal(Map<String, dynamic> imp) async {
    // Strictly blank initially — user must enter a reason >= 3 characters
    final reasonCtrl = TextEditingController();
    bool saving = false;
    String? err;
    final done = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => InvModalScope(
        disposables: [reasonCtrl],
        child: StatefulBuilder(
          builder: (ctx, setModal) {
            final validReason = reasonCtrl.text.trim().length >= 3;
            return PosGradientModal(
              eyebrow: 'COMPENSATING LEDGER REVERSAL',
              title: 'Reverse Opening Stock Import',
              subtitle:
                  'Posts offsetting negative opening_reversal ledger entries for all ${invInt(imp['imported_rows'])} row(s) in ${invStr(imp['filename'], fallback: 'Import')}',
              icon: Icons.undo_rounded,
              maxWidth: 460,
              maxHeight: 390,
              onClose: saving ? null : () => Navigator.of(ctx).pop(false),
              body: Padding(
                padding: const EdgeInsets.all(18),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    TextField(
                      key: const ValueKey('opening-reverse-reason-field'),
                      controller: reasonCtrl,
                      maxLines: 3,
                      onChanged: (_) => setModal(() => err = null),
                      decoration: const InputDecoration(
                        labelText: 'Reversal Reason *',
                        hintText: 'e.g., Uploaded wrong warehouse sheet',
                        helperText: 'Minimum 3 characters required',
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
                    onPressed:
                        saving ? null : () => Navigator.of(ctx).pop(false),
                    child: const Text('Cancel'),
                  ),
                  ElevatedButton(
                    key: const ValueKey('opening-reverse-confirm-btn'),
                    style: invPrimaryButtonStyle(backgroundColor: PosTheme.rose),
                    onPressed: saving || !validReason
                        ? null
                        : () async {
                            final reason = reasonCtrl.text.trim();
                            if (reason.length < 3) {
                              setModal(
                                () => err =
                                    'Enter a clear reversal reason (minimum 3 characters).',
                              );
                              return;
                            }
                            setModal(() {
                              saving = true;
                              err = null;
                            });
                            try {
                              await widget.api.reverseOpeningStockImport(
                                invStr(imp['id'], fallback: ''),
                                reason: reason,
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
            );
          },
        ),
      ),
    );
    if (done == true) {
      PosToast.warning('Opening stock import reversed.');
      _load();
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

  String _formatRoleLabel(Map<String, dynamic> loc) {
    final whType = invStr(loc['warehouse_type'], fallback: '').toLowerCase();
    final role = invStr(loc['location_role'], fallback: '').toLowerCase();
    if (whType == 'in_store_hub') return 'In-store hub';
    if (role == 'warehouse' || whType == 'warehouse') return 'Warehouse';
    return loc['is_default'] == true ? 'Default Store' : 'Store Branch';
  }

  @override
  Widget build(BuildContext context) {
    if (_error != null && _history.isEmpty) {
      return PosErrorState(error: _error, onRetry: _load);
    }

    final preview = _preview;
    final previewRows =
        preview != null ? invList(preview['rows']) : const <Map<String, dynamic>>[];
    final canCommit = preview != null &&
        !_committing &&
        invInt(preview['valid_rows']) > 0 &&
        preview['can_commit'] != false &&
        !(_policy == 'all_or_nothing' && invInt(preview['failed_rows']) > 0);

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
              eyebrow: 'SETUP & ANALYTICS / OPENING STOCK',
              title: 'Opening Stock',
              subtitle:
                  'Import initial opening stock quantities for existing products into a chosen warehouse or store via Excel',
              loading: _loading,
              onRefresh: _load,
              actions: [
                OutlinedButton.icon(
                  key: const ValueKey('opening-download-xlsx-btn'),
                  style: invOutlinedButtonStyle(),
                  onPressed: _downloadExampleXlsx,
                  icon: const Icon(Icons.download_rounded, size: 16),
                  label: const Text('Download example (.xlsx)'),
                ),
              ],
              bottomStrip: Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  InvTabChip(
                    label: 'Single Products',
                    active: _importType == 'single',
                    onTap: () => setState(() {
                      _importType = 'single';
                      _preview = null;
                    }),
                  ),
                  InvTabChip(
                    label: 'Variant Products',
                    active: _importType == 'variant',
                    onTap: () => setState(() {
                      _importType = 'variant';
                      _preview = null;
                    }),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 12),

            // Info Banner (matches Web Console)
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: PosTheme.accent.withValues(alpha: 0.08),
                borderRadius: BorderRadius.circular(14),
                border: Border.all(
                  color: PosTheme.accent.withValues(alpha: 0.25),
                ),
              ),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Padding(
                    padding: EdgeInsets.only(top: 1),
                    child: Icon(
                      Icons.info_outline_rounded,
                      size: 18,
                      color: PosTheme.accent,
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text(
                          'Codes must match products already in the system',
                          style: TextStyle(
                            fontSize: 13,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          'Use this Excel importer to load initial balances in bulk into any warehouse or in-store hub. Every row writes an immutable opening stock-ledger entry and can be reversed with compensating entries if needed.',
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
            ),
            const SizedBox(height: 14),

            // Upload + Expected Format (2-col on wide, stacked on narrow)
            LayoutBuilder(
              builder: (ctx, box) {
                final wide = box.maxWidth >= 860;
                final uploaderCard = _buildUploaderCard(ctx, canCommit);
                final formatCard = _buildExpectedFormatCard(ctx);
                if (wide) {
                  return Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Expanded(flex: 7, child: uploaderCard),
                      const SizedBox(width: 14),
                      Expanded(flex: 5, child: formatCard),
                    ],
                  );
                }
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    uploaderCard,
                    const SizedBox(height: 14),
                    formatCard,
                  ],
                );
              },
            ),

            // Full-Width Dry-Run Preview Table
            if (preview != null) ...[
              const SizedBox(height: 14),
              InvSectionCard(
                title:
                    'Dry-run Validation Preview — ${invStr(preview['filename'], fallback: _selectedFile?.filename ?? 'Import')}',
                subtitle:
                    'Target: ${invStr(preview['store_name'], fallback: widget.storeName)} · Total: ${invInt(preview['total_rows'])} · Valid: ${invInt(preview['valid_rows'])} · Invalid: ${invInt(preview['failed_rows'])} · Total qty: ${PosFormat.qty(invDouble(preview['total_qty']))}',
                trailing: invInt(preview['failed_rows']) > 0
                    ? OutlinedButton.icon(
                        style: invOutlinedButtonStyle(
                          foregroundColor: PosTheme.rose,
                          borderColor: PosTheme.rose.withValues(alpha: 0.4),
                        ),
                        onPressed: () => _downloadErrors(
                          invStr(preview['import_id'], fallback: ''),
                        ),
                        icon: const Icon(Icons.download_rounded, size: 15),
                        label: const Text('Download Error Report (.xlsx)'),
                      )
                    : null,
                child: previewRows.isEmpty
                    ? const PosEmptyState(
                        compact: true,
                        icon: Icons.table_rows_outlined,
                        title: 'No preview rows returned',
                        subtitle:
                            'The spreadsheet had no readable data rows to validate.',
                      )
                    : InvFullWidthDataTable(
                        minTableWidth: 680,
                        columns: const [
                          DataColumn(label: Text('ROW')),
                          DataColumn(label: Text('CODE')),
                          DataColumn(label: Text('QTY'), numeric: true),
                          DataColumn(label: Text('BATCH / EXPIRY')),
                          DataColumn(label: Text('STATUS')),
                          DataColumn(label: Text('DETAILS')),
                        ],
                        rows: previewRows.map((r) {
                          final st =
                              invStr(r['status'], fallback: 'valid').toLowerCase();
                          final batch = invStr(r['batch_number'], fallback: '');
                          final exp = invStr(r['expiry_date'], fallback: '');
                          final batchLabel = batch.isEmpty
                              ? '—'
                              : (exp.isNotEmpty ? '$batch ($exp)' : batch);
                          return DataRow(
                            cells: [
                              DataCell(Text('#${r['row_number'] ?? '—'}')),
                              DataCell(
                                Text(
                                  invStr(r['product_code'] ?? r['variant_code']),
                                  style: const TextStyle(
                                    fontWeight: FontWeight.w700,
                                  ),
                                ),
                              ),
                              DataCell(Text(PosFormat.qty(invDouble(r['qty'])))),
                              DataCell(Text(batchLabel)),
                              DataCell(
                                InvStatusPill(
                                  label: st == 'valid' ? 'Valid' : 'Invalid',
                                  color: st == 'valid'
                                      ? PosTheme.emerald
                                      : PosTheme.rose,
                                ),
                              ),
                              DataCell(
                                Text(
                                  invStr(
                                    r['error_message'],
                                    fallback: 'Ready to post',
                                  ),
                                ),
                              ),
                            ],
                          );
                        }).toList(),
                      ),
              ),
            ],

            const SizedBox(height: 14),

            // Full-Width Import History Table
            InvSectionCard(
              title: 'Import History & Ledger Reversals (${_history.length})',
              subtitle:
                  'Audit trail of Excel opening stock batches posted to warehouses',
              child: _history.isEmpty
                  ? const PosEmptyState(
                      compact: true,
                      icon: Icons.history_rounded,
                      title: 'No Excel opening stock imports recorded yet',
                      subtitle: 'Upload a sheet above to begin.',
                    )
                  : InvFullWidthDataTable(
                      minTableWidth: 820,
                      columns: const [
                        DataColumn(label: Text('FILE & TYPE')),
                        DataColumn(label: Text('WAREHOUSE')),
                        DataColumn(label: Text('ROWS')),
                        DataColumn(label: Text('TOTAL QTY'), numeric: true),
                        DataColumn(label: Text('STATUS')),
                        DataColumn(label: Text('UPLOADED BY')),
                        DataColumn(label: Text('ACTIONS')),
                      ],
                      rows: _history.map((h) {
                        final id = invStr(h['id'], fallback: '');
                        final status = invStr(h['status'], fallback: 'preview')
                            .toLowerCase();
                        final failed = invInt(h['failed_rows']);
                        return DataRow(
                          cells: [
                            DataCell(
                              Column(
                                mainAxisAlignment: MainAxisAlignment.center,
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    invStr(h['filename'], fallback: 'Import'),
                                    style: const TextStyle(
                                      fontWeight: FontWeight.w700,
                                    ),
                                  ),
                                  Text(
                                    '${invStr(h['import_type'], fallback: 'single')} · ${invStr(h['policy'], fallback: 'all_or_nothing').replaceAll('_', ' ')}',
                                    style: TextStyle(
                                      fontSize: 11,
                                      color: PosTheme.mutedInkOf(context),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            DataCell(Text(invStr(h['store_name']))),
                            DataCell(
                              Text(
                                '${invInt(h['imported_rows'])}/${invInt(h['total_rows'])}${failed > 0 ? ' ($failed err)' : ''}',
                              ),
                            ),
                            DataCell(
                              Text(
                                PosFormat.qty(invDouble(h['total_qty'])),
                                style: const TextStyle(
                                  fontWeight: FontWeight.w800,
                                ),
                              ),
                            ),
                            DataCell(InvStatusPill(label: status)),
                            DataCell(
                              Column(
                                mainAxisAlignment: MainAxisAlignment.center,
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    invStr(h['actor_name'], fallback: 'System'),
                                    style: const TextStyle(fontSize: 12),
                                  ),
                                  Text(
                                    invFormatDateTime(h['created_at']),
                                    style: TextStyle(
                                      fontSize: 10.5,
                                      color: PosTheme.mutedInkOf(context),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            DataCell(
                              Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  if (failed > 0)
                                    OutlinedButton(
                                      style: invOutlinedButtonStyle(),
                                      onPressed: () => _downloadErrors(id),
                                      child: const Text('Errors'),
                                    ),
                                  if (failed > 0 && status == 'completed')
                                    const SizedBox(width: 6),
                                  if (status == 'completed')
                                    OutlinedButton(
                                      key: ValueKey('opening-reverse-btn-$id'),
                                      style: invOutlinedButtonStyle(
                                        foregroundColor: PosTheme.rose,
                                        borderColor: PosTheme.rose
                                            .withValues(alpha: 0.4),
                                      ),
                                      onPressed: () => _openReverseModal(h),
                                      child: const Text('Reverse'),
                                    ),
                                ],
                              ),
                            ),
                          ],
                        );
                      }).toList(),
                    ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildUploaderCard(BuildContext context, bool canCommit) {
    final file = _selectedFile;
    return InvSectionCard(
      title: 'Upload & Validate Spreadsheet',
      subtitle: 'Stock will be added to the selected warehouse or store',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          DropdownButtonFormField<String>(
            isExpanded: true,
            initialValue: _locations.any(
                    (l) => invStr(l['id'], fallback: '') == _targetStoreId)
                ? _targetStoreId
                : null,
            decoration: const InputDecoration(
              isDense: true,
              labelText: 'Target Warehouse / Location *',
            ),
            items: _locations
                .map((loc) => DropdownMenuItem<String>(
                      value: invStr(loc['id'], fallback: ''),
                      child: Text(
                        '${invStr(loc['name'])}${invStr(loc['code'], fallback: '').isNotEmpty ? ' (${invStr(loc['code'])})' : ''} — ${_formatRoleLabel(loc)}',
                        overflow: TextOverflow.ellipsis,
                      ),
                    ))
                .toList(),
            onChanged: _loading
                ? null
                : (v) => setState(() {
                      _targetStoreId = v ?? '';
                      _preview = null;
                    }),
          ),
          const SizedBox(height: 12),
          LayoutBuilder(
            builder: (ctx, box) {
              final narrow = box.maxWidth < 460;
              final policyField = DropdownButtonFormField<String>(
                isExpanded: true,
                initialValue: _policy,
                decoration: const InputDecoration(
                  isDense: true,
                  labelText: 'Error Policy',
                ),
                items: const [
                  DropdownMenuItem(
                    value: 'all_or_nothing',
                    child: Text('All-or-nothing (strict — recommended)'),
                  ),
                  DropdownMenuItem(
                    value: 'skip_invalid',
                    child: Text('Skip invalid rows & download error sheet'),
                  ),
                ],
                onChanged: (v) =>
                    setState(() => _policy = v ?? 'all_or_nothing'),
              );
              final ownerBox = widget.user.isOwner
                  ? CheckboxListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      title: const Text(
                        'Allow Owner override',
                        style: TextStyle(
                          fontSize: 12.5,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      subtitle: const Text(
                        'Permit adding opening stock to SKUs that already have opening entries at this warehouse',
                        style: TextStyle(fontSize: 11),
                      ),
                      value: _allowOverride,
                      onChanged: (v) => setState(() {
                        _allowOverride = v ?? false;
                        _preview = null;
                      }),
                    )
                  : null;

              if (ownerBox == null) return policyField;
              if (narrow) {
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    policyField,
                    const SizedBox(height: 8),
                    ownerBox,
                  ],
                );
              }
              return Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(child: policyField),
                  const SizedBox(width: 12),
                  Expanded(child: ownerBox),
                ],
              );
            },
          ),
          const SizedBox(height: 14),
          InkWell(
            key: const ValueKey('opening-pick-file-zone'),
            borderRadius: BorderRadius.circular(14),
            onTap: _previewing ? null : _pickFile,
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 24),
              decoration: BoxDecoration(
                color: file != null
                    ? PosTheme.emerald.withValues(alpha: 0.06)
                    : PosTheme.mutedSurfaceOf(context),
                borderRadius: BorderRadius.circular(14),
                border: Border.all(
                  color: file != null
                      ? PosTheme.emerald.withValues(alpha: 0.45)
                      : PosTheme.borderOf(context),
                  width: 1.4,
                ),
              ),
              child: Column(
                children: [
                  Container(
                    width: 44,
                    height: 44,
                    decoration: BoxDecoration(
                      color: PosTheme.accent.withValues(alpha: 0.12),
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: Icon(
                      file != null
                          ? Icons.table_view_rounded
                          : Icons.upload_file_rounded,
                      color: PosTheme.accent,
                      size: 22,
                    ),
                  ),
                  const SizedBox(height: 10),
                  Text(
                    file != null
                        ? file.filename
                        : 'Click to browse your Excel or CSV spreadsheet',
                    textAlign: TextAlign.center,
                    style: const TextStyle(
                      fontSize: 13.5,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    file != null
                        ? '${(file.bytes.length / 1024).toStringAsFixed(1)} KB · Click to choose another file'
                        : 'Supports .xlsx / .csv · Max 20 MB · Up to 10,000 rows',
                    textAlign: TextAlign.center,
                    style: TextStyle(
                      fontSize: 11.5,
                      color: PosTheme.mutedInkOf(context),
                    ),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 14),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              OutlinedButton.icon(
                key: const ValueKey('opening-preview-btn'),
                style: invOutlinedButtonStyle(),
                onPressed: _selectedFile == null ||
                        _targetStoreId.isEmpty ||
                        _previewing
                    ? null
                    : _handlePreview,
                icon: const Icon(Icons.fact_check_outlined, size: 15),
                label: Text(
                  _previewing ? 'Validating...' : 'Preview & Validate',
                ),
              ),
              ElevatedButton.icon(
                key: const ValueKey('opening-import-btn'),
                style: invPrimaryButtonStyle(),
                onPressed: canCommit ? _handleCommit : null,
                icon: const Icon(Icons.check_circle_outline_rounded, size: 15),
                label: Text(_committing ? 'Importing...' : 'Import now'),
              ),
              OutlinedButton.icon(
                key: const ValueKey('opening-reset-btn'),
                style: invOutlinedButtonStyle(),
                onPressed: _handleReset,
                icon: const Icon(Icons.rotate_left_rounded, size: 15),
                label: const Text('Reset'),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _buildExpectedFormatCard(BuildContext context) {
    final isSingle = _importType == 'single';
    return InvSectionCard(
      title: 'Expected file format',
      subtitle: isSingle
          ? 'Standard SKU rows for single products (required marked *)'
          : 'Variant SKU rows for size/color matrix items (required marked *)',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          InvFullWidthDataTable(
            minTableWidth: _batchEnabled ? 460 : 300,
            columns: [
              DataColumn(
                label: Text(isSingle ? 'product_code*' : 'variant_code*'),
              ),
              const DataColumn(label: Text('qty*')),
              const DataColumn(label: Text('unit_cost')),
              if (_batchEnabled) const DataColumn(label: Text('batch_number')),
              if (_batchEnabled) const DataColumn(label: Text('expiry_date')),
            ],
            rows: [
              DataRow(
                cells: [
                  DataCell(Text(isSingle ? 'SKU-1001' : 'TEE-BLK-M')),
                  const DataCell(Text('25')),
                  const DataCell(Text('140.00')),
                  if (_batchEnabled) const DataCell(Text('B-2026-01')),
                  if (_batchEnabled) const DataCell(Text('2027-06-30')),
                ],
              ),
              DataRow(
                cells: [
                  DataCell(Text(isSingle ? 'SKU-1002' : 'TEE-BLK-L')),
                  const DataCell(Text('40')),
                  const DataCell(Text('145.50')),
                  if (_batchEnabled) const DataCell(Text('B-2026-02')),
                  if (_batchEnabled) const DataCell(Text('2027-09-15')),
                ],
              ),
            ],
          ),
          const SizedBox(height: 12),
          ...[
            'Duplicate product codes inside the same sheet are automatically flagged and rejected.',
            'Products that already have opening stock in the chosen warehouse are protected against double-import.',
            'Optional columns supported: unit_cost, batch_number, expiry_date (YYYY-MM-DD), bin_code.',
          ].map(
            (tip) => Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Padding(
                    padding: EdgeInsets.only(top: 1),
                    child: Icon(
                      Icons.check_circle_outline_rounded,
                      size: 14,
                      color: PosTheme.emerald,
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      tip,
                      style: TextStyle(
                        fontSize: 11.5,
                        color: PosTheme.mutedInkOf(context),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}
