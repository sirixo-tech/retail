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

/// Module 5: Expiry & FEFO Batches — Strict Web Console parity:
/// - Full-width FEFO DataTable on desktop/tablet (`FEFO Rank`, `Product & SKU`, `Batch #`,
///   `Mfg Date`, `Expiry Date`, `Qty & Clearance`, `Status`, `Actions`), full-width cards on mobile
/// - Filters out depleted batches (`qty_remaining <= 0`) from active list
/// - Add Batch modal leaves Product, Mfg Date, and Expiry Date blank initially
/// - Write-Off ALWAYS calls `POST /stores/{wh}/adjustments` (`adjustment_type: 'waste', reason_code: 'expired'`)
/// - Markdown modal includes quick presets (`15%`, `25%`, `35%`, `50%`)
class ExpiryBatchesView extends StatefulWidget {
  final PosApiClient api;
  final PosUser user;
  final String storeId;
  final String storeName;

  const ExpiryBatchesView({
    super.key,
    required this.api,
    required this.user,
    required this.storeId,
    required this.storeName,
  });

  @override
  State<ExpiryBatchesView> createState() => _ExpiryBatchesViewState();
}

class _ExpiryBatchesViewState extends State<ExpiryBatchesView> {
  static const List<(String, String, Color)> _buckets = [
    ('all', 'All', PosTheme.accentViolet),
    ('expired', 'Expired', PosTheme.rose),
    ('critical_7d', '0–7d', PosTheme.rose),
    ('warning_30d', '8–30d', PosTheme.amber),
    ('upcoming_90d', '31–90d', PosTheme.sky),
    ('healthy', 'Healthy', PosTheme.emerald),
    ('recalled', 'Quarantined', PosTheme.rose),
  ];

  final TextEditingController _searchCtrl = TextEditingController();
  bool _loading = true;
  Object? _error;
  String _bucket = 'all';
  List<Map<String, dynamic>> _batches = const [];
  List<Map<String, dynamic>> _recalled = const [];
  List<Map<String, dynamic>> _catalog = const [];

  bool get _canAdjust => widget.user.can('inventory.adjust');

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant ExpiryBatchesView oldWidget) {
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

  Map<String, dynamic> _normalizeBatch(Map<String, dynamic> raw, {bool forceRecalled = false}) {
    final exp = raw['expiry_date']?.toString() ?? raw['expires_at']?.toString();
    final st = invStr(raw['status'], fallback: forceRecalled ? 'recalled' : 'active').toLowerCase();
    final calc = invExpiryBucket(
      expiryDate: exp,
      backendDays: raw['days_to_expiry'] ?? raw['days_left'],
      status: forceRecalled ? 'recalled' : st,
    );
    return {
      ...raw,
      'id': invStr(raw['id'], fallback: '${raw['store_item_id']}-${raw['batch_number']}'),
      'store_item_id': invStr(raw['store_item_id'] ?? raw['item_id'], fallback: ''),
      'product_name': invStr(raw['product_name'] ?? raw['item_name'] ?? raw['name'], fallback: 'Product'),
      'sku': invStr(raw['sku'], fallback: ''),
      'batch_number': invStr(raw['batch_number'] ?? raw['batch_code'], fallback: 'BATCH'),
      'expiry_date': exp,
      'manufacturing_date': raw['manufacturing_date'] ?? raw['mfg_date'],
      'qty_remaining': invDouble(raw['qty_remaining'] ?? raw['on_hand'] ?? raw['qty']),
      'cost_paise': invInt(raw['unit_cost_paise'] ?? raw['cost_paise']),
      'days_to_expiry': calc.days,
      'bucket': calc.bucket,
      'status': forceRecalled ? 'recalled' : st,
    };
  }

  Future<void> _load() async {
    if (widget.storeId.isEmpty) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final results = await Future.wait<dynamic>([
        widget.api.fetchV2Expiry(
          storeId: widget.storeId,
          includeRecalled: true,
        ),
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
      final expiryRes = results[0] as Map<String, dynamic>;
      final catRes = results[1] as ({
        List<Map<String, dynamic>> items,
        int total,
        int page,
        int lastPage,
        bool hasMore,
        Map<String, dynamic> meta,
      });

      final rawRows = invList(expiryRes['rows'] ?? expiryRes['batches'] ?? expiryRes['data']);
      final rawRec = [
        ...invList(expiryRes['recalled_batches']),
        ...invList(expiryRes['quarantined_batches']),
      ];
      final active = <Map<String, dynamic>>[];
      final recalledById = <String, Map<String, dynamic>>{};

      for (final r in rawRec) {
        final m = _normalizeBatch(r, forceRecalled: true);
        recalledById[invStr(m['id'], fallback: '')] = m;
      }
      for (final r in rawRows) {
        final m = _normalizeBatch(r);
        final st = invStr(m['status'], fallback: '');
        if (st == 'recalled' || st == 'quarantined') {
          recalledById[invStr(m['id'], fallback: '')] =
              _normalizeBatch(r, forceRecalled: true);
          continue;
        }
        if (st == 'depleted' || st == 'written_off') continue;
        if (invDouble(m['qty_remaining']) <= 0.0001) continue;
        active.add(m);
      }

      // Sort FEFO (First Expired, First Out)
      active.sort((a, b) {
        final da = (a['days_to_expiry'] as int?) ?? 99999;
        final db = (b['days_to_expiry'] as int?) ?? 99999;
        return da.compareTo(db);
      });

      setState(() {
        _batches = active;
        _recalled = recalledById.values.toList();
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

  Future<void> _openAddBatchModal() async {
    String selectedItemId = '';
    final batchCtrl = TextEditingController();
    final mfgCtrl = TextEditingController();
    final expCtrl = TextEditingController();
    final qtyCtrl = TextEditingController();
    final costCtrl = TextEditingController();
    bool saving = false;
    String? err;

    void recalcShelfLife(String itemId, String mfgIso) {
      if (itemId.isEmpty) return;
      final item = _catalog.where((i) => invStr(i['id'], fallback: '') == itemId).firstOrNull;
      if (item == null) return;
      if (mfgIso.trim().isNotEmpty) {
        final computed = invComputeExpiryIso(
          mfgIso,
          item['shelf_life_value'] as num?,
          item['shelf_life_unit']?.toString(),
        );
        if (computed != null) {
          expCtrl.text = computed;
        }
      }
      if (costCtrl.text.trim().isEmpty && invInt(item['cost_paise']) > 0) {
        costCtrl.text = invRupeesFromPaise(invInt(item['cost_paise']));
      }
    }

    final created = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => InvModalScope(
        disposables: [batchCtrl, mfgCtrl, expCtrl, qtyCtrl, costCtrl],
        child: StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'NEW FEFO STOCK BATCH',
            title: 'Add Batch / Lot',
            subtitle: '${widget.storeName} · Auto-calculates expiry when Mfg Date & shelf-life are set',
            icon: Icons.add_box_outlined,
            maxWidth: 500,
            maxHeight: 610,
            onClose: saving ? null : () => Navigator.of(ctx).pop(false),
            body: SingleChildScrollView(
              padding: const EdgeInsets.all(18),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  DropdownButtonFormField<String>(
                    key: const ValueKey('expiry-add-product-dropdown'),
                    isExpanded: true,
                    initialValue: selectedItemId.isEmpty ? null : selectedItemId,
                    hint: const Text('Select product...'),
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
                    onChanged: (v) {
                      setModal(() {
                        selectedItemId = v ?? '';
                        recalcShelfLife(selectedItemId, mfgCtrl.text);
                      });
                    },
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    key: const ValueKey('expiry-add-batch-input'),
                    controller: batchCtrl,
                    decoration: const InputDecoration(
                      labelText: 'Batch / Lot Number *',
                      hintText: 'e.g. LOT-2026-01',
                    ),
                  ),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          key: const ValueKey('expiry-add-mfg-input'),
                          controller: mfgCtrl,
                          readOnly: true,
                          onTap: () async {
                            final d = await pickInvDateIso(context, initialIso: mfgCtrl.text);
                            if (d != null) {
                              setModal(() {
                                mfgCtrl.text = d;
                                recalcShelfLife(selectedItemId, d);
                              });
                            }
                          },
                          decoration: const InputDecoration(
                            labelText: 'Mfg Date',
                            hintText: 'YYYY-MM-DD',
                            suffixIcon: Icon(Icons.calendar_today_outlined, size: 16),
                          ),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          key: const ValueKey('expiry-add-exp-input'),
                          controller: expCtrl,
                          readOnly: true,
                          onTap: () async {
                            final d = await pickInvDateIso(context, initialIso: expCtrl.text);
                            if (d != null) setModal(() => expCtrl.text = d);
                          },
                          decoration: const InputDecoration(
                            labelText: 'Expiry Date',
                            hintText: 'YYYY-MM-DD',
                            suffixIcon: Icon(Icons.event_busy_outlined, size: 16),
                          ),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: qtyCtrl,
                          keyboardType: const TextInputType.numberWithOptions(decimal: true),
                          decoration: const InputDecoration(labelText: 'Quantity *'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: costCtrl,
                          keyboardType: const TextInputType.numberWithOptions(decimal: true),
                          decoration: const InputDecoration(
                            labelText: 'Unit Cost (₹)',
                            prefixText: '₹ ',
                          ),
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
                          final qty = double.tryParse(qtyCtrl.text.trim()) ?? 0;
                          if (selectedItemId.isEmpty || batchCtrl.text.trim().isEmpty || qty <= 0) {
                            setModal(() => err = 'Select a product, batch number, and positive quantity.');
                            return;
                          }
                          setModal(() {
                            saving = true;
                            err = null;
                          });
                          try {
                            await widget.api.createItemBatch(selectedItemId, {
                              'batch_number': batchCtrl.text.trim(),
                              if (mfgCtrl.text.trim().isNotEmpty)
                                'manufacturing_date': mfgCtrl.text.trim(),
                              if (expCtrl.text.trim().isNotEmpty)
                                'expiry_date': expCtrl.text.trim(),
                              'qty': qty,
                              if (costCtrl.text.trim().isNotEmpty)
                                'cost_paise': invPaiseFromRupees(costCtrl.text),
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
                  child: Text(saving ? 'Adding...' : 'Create Batch'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
    if (created == true) {
      PosToast.success('Batch created and synced with stock ledger.');
      _load();
    }
  }

  Future<void> _openWriteOffModal(Map<String, dynamic> batch) async {
    final rem = invDouble(batch['qty_remaining']);
    final qtyCtrl = TextEditingController(text: PosFormat.qty(rem));
    final reasonCtrl = TextEditingController(text: 'Expired stock write-off');
    bool saving = false;
    String? err;

    final done = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => InvModalScope(
        disposables: [qtyCtrl, reasonCtrl],
        child: StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'WRITE OFF EXPIRED STOCK',
            title: '${invStr(batch['product_name'])} · ${invStr(batch['batch_number'])}',
            subtitle: 'Remaining batch qty: ${PosFormat.qty(rem)}',
            icon: Icons.delete_sweep_rounded,
            maxWidth: 440,
            maxHeight: 410,
            onClose: saving ? null : () => Navigator.of(ctx).pop(false),
            body: SingleChildScrollView(
              padding: const EdgeInsets.all(18),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  TextField(
                    key: const ValueKey('writeoff-qty-input'),
                    controller: qtyCtrl,
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                    decoration: const InputDecoration(labelText: 'Quantity to Write Off *'),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: reasonCtrl,
                    decoration: const InputDecoration(labelText: 'Reason *'),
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
                  key: const ValueKey('writeoff-confirm-btn'),
                  style: invPrimaryButtonStyle(backgroundColor: PosTheme.rose),
                  onPressed: saving
                      ? null
                      : () async {
                          final q = double.tryParse(qtyCtrl.text.trim()) ?? 0;
                          if (q <= 0 || q > rem + 0.0001) {
                            setModal(() => err = 'Enter a quantity between 0 and ${PosFormat.qty(rem)}.');
                            return;
                          }
                          final itemId = invStr(batch['store_item_id'], fallback: '');
                          if (itemId.isEmpty) {
                            setModal(() => err = 'Batch is missing linked store item ID. Refresh and try again.');
                            return;
                          }
                          setModal(() {
                            saving = true;
                            err = null;
                          });
                          try {
                            final batchId = invStr(batch['id'], fallback: '');
                            final reasonTxt = reasonCtrl.text.trim().isEmpty
                                ? 'Expired stock write-off'
                                : reasonCtrl.text.trim();
                            // Strictly matches Web Console: ALWAYS POST /stores/{wh}/adjustments (waste + expired)
                            await widget.api.createStockAdjustment(widget.storeId, {
                              'store_item_id': itemId,
                              'batch_id': batchId,
                              'adjustment_type': 'waste',
                              'reason_code': 'expired',
                              'qty_delta': -q.abs(),
                              'notes': reasonTxt,
                              'reason': 'Expiry write-off (${invStr(batch['batch_number'])}): $reasonTxt',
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
                  child: Text(saving ? 'Writing off...' : 'Confirm Write-Off'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
    if (done == true) {
      PosToast.success('Written off batch ${invStr(batch['batch_number'])}.');
      _load();
    }
  }

  Future<void> _openRecallModal(Map<String, dynamic> batch) async {
    final reasonCtrl = TextEditingController(text: 'Manufacturer safety recall');
    bool saving = false;
    String? err;
    final done = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => InvModalScope(
        disposables: [reasonCtrl],
        child: StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'SAFETY BATCH RECALL',
            title: 'Recall ${invStr(batch['batch_number'])}',
            subtitle: '${invStr(batch['product_name'])} · Immediately blocks POS checkout of this lot',
            icon: Icons.gpp_bad_outlined,
            maxWidth: 440,
            maxHeight: 360,
            onClose: saving ? null : () => Navigator.of(ctx).pop(false),
            body: Padding(
              padding: const EdgeInsets.all(18),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  TextField(
                    controller: reasonCtrl,
                    maxLines: 2,
                    decoration: const InputDecoration(labelText: 'Recall Reason *'),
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
                  style: invPrimaryButtonStyle(backgroundColor: PosTheme.rose),
                  onPressed: saving
                      ? null
                      : () async {
                          if (reasonCtrl.text.trim().isEmpty) {
                            setModal(() => err = 'Enter a recall reason.');
                            return;
                          }
                          setModal(() {
                            saving = true;
                            err = null;
                          });
                          try {
                            await widget.api.recallBatch(
                              invStr(batch['id'], fallback: ''),
                              {'reason': reasonCtrl.text.trim()},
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
                  child: Text(saving ? 'Recalling...' : 'Recall Batch'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
    if (done == true) {
      PosToast.warning('Batch ${invStr(batch['batch_number'])} recalled & blocked from sale.');
      _load();
    }
  }

  Future<void> _openMarkdownModal(Map<String, dynamic> batch) async {
    String mode = 'pct'; // pct | price
    final pctCtrl = TextEditingController(
      text: batch['markdown_pct'] != null ? invDouble(batch['markdown_pct']).toStringAsFixed(0) : '25',
    );
    final priceCtrl = TextEditingController(
      text: batch['markdown_price_paise'] != null
          ? invRupeesFromPaise(invInt(batch['markdown_price_paise']))
          : '',
    );
    bool saving = false;
    String? err;

    final done = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => InvModalScope(
        disposables: [pctCtrl, priceCtrl],
        child: StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'NEAR-EXPIRY CLEARANCE MARKDOWN',
            title: '${invStr(batch['product_name'])} · ${invStr(batch['batch_number'])}',
            subtitle: 'Apply a discount % or fixed clearance price on this batch',
            icon: Icons.percent_rounded,
            maxWidth: 440,
            maxHeight: 450,
            onClose: saving ? null : () => Navigator.of(ctx).pop(false),
            body: SingleChildScrollView(
              padding: const EdgeInsets.all(18),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      InvTabChip(
                        label: 'Discount %',
                        active: mode == 'pct',
                        onTap: () => setModal(() => mode = 'pct'),
                      ),
                      InvTabChip(
                        label: 'Fixed Price (₹)',
                        active: mode == 'price',
                        accent: PosTheme.emerald,
                        onTap: () => setModal(() => mode = 'price'),
                      ),
                    ],
                  ),
                  const SizedBox(height: 14),
                  if (mode == 'pct') ...[
                    Wrap(
                      spacing: 6,
                      runSpacing: 6,
                      children: const [15, 25, 35, 50].map((preset) {
                        return ChoiceChip(
                          label: Text('$preset%'),
                          selected: pctCtrl.text.trim() == '$preset',
                          onSelected: (_) => setModal(() => pctCtrl.text = '$preset'),
                        );
                      }).toList(),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: pctCtrl,
                      keyboardType: const TextInputType.numberWithOptions(decimal: true),
                      onChanged: (_) => setModal(() {}),
                      decoration: const InputDecoration(
                        labelText: 'Markdown Percentage (%) *',
                        suffixText: '%',
                      ),
                    ),
                  ] else
                    TextField(
                      controller: priceCtrl,
                      keyboardType: const TextInputType.numberWithOptions(decimal: true),
                      decoration: const InputDecoration(
                        labelText: 'Fixed Clearance Price (₹) *',
                        prefixText: '₹ ',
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
              alignment: WrapAlignment.spaceBetween,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                if (batch['markdown_price_paise'] != null || batch['markdown_pct'] != null)
                  TextButton(
                    style: invTextButtonStyle(foregroundColor: PosTheme.rose),
                    onPressed: saving
                        ? null
                        : () async {
                            setModal(() => saving = true);
                            try {
                              await widget.api.markdownBatch(
                                invStr(batch['id'], fallback: ''),
                                {'clear': true},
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
                    child: const Text('Clear Markdown'),
                  )
                else
                  const SizedBox.shrink(),
                Wrap(
                  spacing: 8,
                  children: [
                    TextButton(
                      onPressed: saving ? null : () => Navigator.of(ctx).pop(false),
                      style: invTextButtonStyle(),
                      child: const Text('Cancel'),
                    ),
                    ElevatedButton(
                      style: invPrimaryButtonStyle(),
                      onPressed: saving
                          ? null
                          : () async {
                              final payload = <String, dynamic>{};
                              if (mode == 'pct') {
                                final pct = double.tryParse(pctCtrl.text.trim()) ?? -1;
                                if (pct <= 0 || pct >= 100) {
                                  setModal(() => err = 'Enter a discount between 1% and 99%.');
                                  return;
                                }
                                payload['markdown_pct'] = pct;
                              } else {
                                final paise = invPaiseFromRupees(priceCtrl.text);
                                if (paise <= 0) {
                                  setModal(() => err = 'Enter a valid clearance price in ₹.');
                                  return;
                                }
                                payload['markdown_price_paise'] = paise;
                              }
                              setModal(() {
                                saving = true;
                                err = null;
                              });
                              try {
                                await widget.api.markdownBatch(
                                  invStr(batch['id'], fallback: ''),
                                  payload,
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
                      child: Text(saving ? 'Applying...' : 'Apply Markdown'),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
    if (done == true) {
      PosToast.success('Updated clearance markdown for ${invStr(batch['batch_number'])}.');
      _load();
    }
  }

  Future<void> _confirmMarkExpired(Map<String, dynamic> batch) async {
    final batchNo = invStr(batch['batch_number'], fallback: 'BATCH');
    final confirmed = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => PosGradientModal(
        eyebrow: 'MARK BATCH EXPIRED',
        title: 'Mark $batchNo as Expired?',
        subtitle: '${invStr(batch['product_name'])} · Immediately blocks POS sale of this lot',
        icon: Icons.event_busy_rounded,
        maxWidth: 420,
        maxHeight: 280,
        onClose: () => Navigator.of(ctx).pop(false),
        body: Padding(
          padding: const EdgeInsets.all(18),
          child: Text(
            'Mark batch $batchNo (${PosFormat.qty(invDouble(batch['qty_remaining']))} units) as expired? Cashiers will no longer be able to bill from this lot.',
            style: const TextStyle(fontSize: 13, height: 1.45),
          ),
        ),
        footer: Row(
          mainAxisAlignment: MainAxisAlignment.end,
          children: [
            TextButton(
              onPressed: () => Navigator.of(ctx).pop(false),
              style: invTextButtonStyle(),
              child: const Text('Cancel'),
            ),
            const SizedBox(width: 8),
            ElevatedButton(
              key: const ValueKey('mark-expired-confirm-btn'),
              style: invPrimaryButtonStyle(backgroundColor: PosTheme.rose),
              onPressed: () => Navigator.of(ctx).pop(true),
              child: const Text('Mark Expired'),
            ),
          ],
        ),
      ),
    );
    if (confirmed != true) return;
    try {
      await widget.api.markExpiredBatches(batchId: invStr(batch['id'], fallback: ''));
      PosToast.warning('Batch $batchNo marked as expired.');
      _load();
    } catch (e) {
      PosToast.error(humanizePosError(e));
    }
  }

  Future<void> _openEditBatchModal(Map<String, dynamic> batch) async {
    final batchCtrl = TextEditingController(text: invStr(batch['batch_number'], fallback: ''));
    final mfgRaw = invStr(batch['manufacturing_date'], fallback: '');
    final expRaw = invStr(batch['expiry_date'], fallback: '');
    final mfgCtrl = TextEditingController(
      text: mfgRaw.length >= 10 ? mfgRaw.substring(0, 10) : mfgRaw,
    );
    final expCtrl = TextEditingController(
      text: expRaw.length >= 10 ? expRaw.substring(0, 10) : expRaw,
    );
    final costPaise = invInt(batch['cost_paise'] ?? batch['unit_cost_paise']);
    final costCtrl = TextEditingController(
      text: costPaise > 0 ? invRupeesFromPaise(costPaise) : '',
    );
    final notesCtrl = TextEditingController(text: invStr(batch['notes'], fallback: ''));
    bool saving = false;
    String? err;

    final saved = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => InvModalScope(
        disposables: [batchCtrl, mfgCtrl, expCtrl, costCtrl, notesCtrl],
        child: StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'EDIT STOCK BATCH',
            title: invStr(batch['product_name'], fallback: 'Edit Batch'),
            subtitle: 'Batch ${invStr(batch['batch_number'])} · Qty ${PosFormat.qty(invDouble(batch['qty_remaining']))}',
            icon: Icons.edit_outlined,
            maxWidth: 480,
            maxHeight: 570,
            onClose: saving ? null : () => Navigator.of(ctx).pop(false),
            body: SingleChildScrollView(
              padding: const EdgeInsets.all(18),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  TextField(
                    key: const ValueKey('edit-batch-number-input'),
                    controller: batchCtrl,
                    decoration: const InputDecoration(labelText: 'Batch / Lot Number *'),
                  ),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          key: const ValueKey('edit-batch-mfg-input'),
                          controller: mfgCtrl,
                          readOnly: true,
                          onTap: () async {
                            final d = await pickInvDateIso(context, initialIso: mfgCtrl.text);
                            if (d != null) setModal(() => mfgCtrl.text = d);
                          },
                          decoration: const InputDecoration(
                            labelText: 'Mfg Date',
                            hintText: 'YYYY-MM-DD',
                            suffixIcon: Icon(Icons.calendar_today_outlined, size: 16),
                          ),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          key: const ValueKey('edit-batch-exp-input'),
                          controller: expCtrl,
                          readOnly: true,
                          onTap: () async {
                            final d = await pickInvDateIso(context, initialIso: expCtrl.text);
                            if (d != null) setModal(() => expCtrl.text = d);
                          },
                          decoration: const InputDecoration(
                            labelText: 'Expiry Date',
                            hintText: 'YYYY-MM-DD',
                            suffixIcon: Icon(Icons.event_busy_outlined, size: 16),
                          ),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    key: const ValueKey('edit-batch-cost-input'),
                    controller: costCtrl,
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                    decoration: const InputDecoration(
                      labelText: 'Unit Cost (₹)',
                      prefixText: '₹ ',
                    ),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    key: const ValueKey('edit-batch-notes-input'),
                    controller: notesCtrl,
                    maxLines: 2,
                    decoration: const InputDecoration(labelText: 'Notes (Optional)'),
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
                  key: const ValueKey('edit-batch-save-btn'),
                  style: invPrimaryButtonStyle(),
                  onPressed: saving
                      ? null
                      : () async {
                          if (batchCtrl.text.trim().isEmpty) {
                            setModal(() => err = 'Batch / Lot Number is required.');
                            return;
                          }
                          setModal(() {
                            saving = true;
                            err = null;
                          });
                          try {
                            await widget.api.updateBatch(
                              invStr(batch['id'], fallback: ''),
                              {
                                'batch_number': batchCtrl.text.trim(),
                                if (mfgCtrl.text.trim().isNotEmpty)
                                  'manufacturing_date': mfgCtrl.text.trim(),
                                if (expCtrl.text.trim().isNotEmpty)
                                  'expiry_date': expCtrl.text.trim(),
                                if (costCtrl.text.trim().isNotEmpty)
                                  'cost_paise': invPaiseFromRupees(costCtrl.text),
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
                  child: Text(saving ? 'Saving...' : 'Save Batch'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
    if (saved == true) {
      PosToast.success('Batch ${batchCtrl.text.trim()} updated.');
      _load();
    }
  }

  Future<void> _openUnrecallModal(Map<String, dynamic> batch) async {
    final reasonCtrl = TextEditingController(text: 'Cleared by QA inspection');
    bool saving = false;
    String? err;
    final done = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => InvModalScope(
        disposables: [reasonCtrl],
        child: StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'RELEASE QUARANTINE / UN-RECALL',
            title: 'Release ${invStr(batch['batch_number'])}',
            subtitle: '${invStr(batch['product_name'])} · Restores batch to active sellable FEFO stock',
            icon: Icons.verified_user_outlined,
            maxWidth: 440,
            maxHeight: 360,
            onClose: saving ? null : () => Navigator.of(ctx).pop(false),
            body: Padding(
              padding: const EdgeInsets.all(18),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  TextField(
                    key: const ValueKey('unrecall-reason-input'),
                    controller: reasonCtrl,
                    maxLines: 2,
                    decoration: const InputDecoration(labelText: 'Release Reason *'),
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
                  key: const ValueKey('unrecall-confirm-btn'),
                  style: invPrimaryButtonStyle(backgroundColor: PosTheme.emerald),
                  onPressed: saving
                      ? null
                      : () async {
                          if (reasonCtrl.text.trim().isEmpty) {
                            setModal(() => err = 'Enter a release reason.');
                            return;
                          }
                          setModal(() {
                            saving = true;
                            err = null;
                          });
                          try {
                            await widget.api.unrecallBatch(
                              invStr(batch['id'], fallback: ''),
                              reasonCtrl.text.trim(),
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
                  child: Text(saving ? 'Releasing...' : 'Release Quarantine'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
    if (done == true) {
      PosToast.success('Batch ${invStr(batch['batch_number'])} released from quarantine.');
      _load();
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_error != null && _batches.isEmpty && _recalled.isEmpty) {
      return PosErrorState(error: _error, onRetry: _load);
    }

    int countFor(String key) {
      if (key == 'all') return _batches.length;
      if (key == 'recalled') return _recalled.length;
      return _batches.where((b) => invStr(b['bucket'], fallback: '') == key).length;
    }

    final q = _searchCtrl.text.trim().toLowerCase();
    final source = _bucket == 'recalled' ? _recalled : _batches;
    final visible = source.where((b) {
      if (_bucket != 'all' && _bucket != 'recalled' && invStr(b['bucket']) != _bucket) {
        return false;
      }
      if (q.isEmpty) return true;
      return invStr(b['product_name']).toLowerCase().contains(q) ||
          invStr(b['sku']).toLowerCase().contains(q) ||
          invStr(b['batch_number']).toLowerCase().contains(q);
    }).toList();

    return RefreshIndicator(
      onRefresh: _load,
      child: SingleChildScrollView(
        key: const ValueKey('inv-expiry-batches-view'),
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            InvModuleHeader(
              eyebrow: 'STOCK & CONTROL / FEFO BATCHES',
              title: 'Expiry & FEFO Batches',
              subtitle:
                  'Monitor expiry buckets, apply near-expiry clearance markdowns, recall or write off lots.',
              loading: _loading,
              onRefresh: _load,
              actions: [
                if (_canAdjust)
                  ElevatedButton.icon(
                    key: const ValueKey('expiry-add-batch-btn'),
                    onPressed: _openAddBatchModal,
                    style: invPrimaryButtonStyle(),
                    icon: const Icon(Icons.add_rounded, size: 16),
                    label: const Text('Add Batch'),
                  ),
              ],
              bottomStrip: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  SingleChildScrollView(
                    scrollDirection: Axis.horizontal,
                    child: Row(
                      children: _buckets.map((b) {
                        return Padding(
                          padding: const EdgeInsets.only(right: 6),
                          child: InvTabChip(
                            key: ValueKey('expiry-bucket-${b.$1}'),
                            label: b.$2,
                            count: countFor(b.$1),
                            active: _bucket == b.$1,
                            accent: b.$3,
                            onTap: () => setState(() => _bucket = b.$1),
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
                        controller: _searchCtrl,
                        onChanged: (_) => setState(() {}),
                        decoration: InputDecoration(
                          hintText: 'Filter product, SKU or batch #...',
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
            PosKpiGrid(
              tiles: [
                PosKpiTile(
                  label: 'Expired Lots',
                  value: '${countFor('expired')}',
                  icon: Icons.dangerous_outlined,
                  tone: countFor('expired') > 0 ? PosKpiTone.rose : PosKpiTone.emerald,
                ),
                PosKpiTile(
                  label: 'Critical (0–7d)',
                  value: '${countFor('critical_7d')}',
                  icon: Icons.timer_outlined,
                  tone: countFor('critical_7d') > 0 ? PosKpiTone.amber : PosKpiTone.emerald,
                ),
                PosKpiTile(
                  label: 'Warning (8–30d)',
                  value: '${countFor('warning_30d')}',
                  icon: Icons.calendar_month_outlined,
                  tone: PosKpiTone.sky,
                ),
                PosKpiTile(
                  label: 'Quarantined Lots',
                  value: '${countFor('recalled')}',
                  icon: Icons.gpp_bad_outlined,
                  tone: countFor('recalled') > 0 ? PosKpiTone.rose : PosKpiTone.violet,
                ),
              ],
            ),
            const SizedBox(height: 14),
            if (_loading && visible.isEmpty)
              const Padding(
                padding: EdgeInsets.all(36),
                child: Center(child: CircularProgressIndicator()),
              )
            else if (visible.isEmpty)
              const PosEmptyState(
                icon: Icons.event_available_rounded,
                title: 'No batches in this bucket',
                subtitle: 'Batches added via GRN or Add Batch appear here sorted by FEFO expiry.',
              )
            else
              InvSectionCard(
                title: 'FEFO Batch Register (${visible.length})',
                padding: EdgeInsets.zero,
                child: LayoutBuilder(
                  builder: (ctx, box) {
                    if (box.maxWidth < 760) {
                      return Padding(
                        padding: const EdgeInsets.all(12),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: visible.asMap().entries.map((entry) {
                            return _buildMobileBatchCard(entry.key + 1, entry.value);
                          }).toList(),
                        ),
                      );
                    }
                    return InvFullWidthDataTable(
                      minTableWidth: 1180,
                      columns: const [
                        DataColumn(label: Text('FEFO RANK')),
                        DataColumn(label: Text('PRODUCT & SKU')),
                        DataColumn(label: Text('BATCH #')),
                        DataColumn(label: Text('MFG DATE')),
                        DataColumn(label: Text('EXPIRY DATE')),
                        DataColumn(label: Text('QTY & CLEARANCE'), numeric: true),
                        DataColumn(label: Text('STATUS')),
                        DataColumn(label: Text('ACTIONS')),
                      ],
                      rows: visible.asMap().entries.map((entry) {
                        return _buildDesktopBatchRow(entry.key + 1, entry.value);
                      }).toList(),
                    );
                  },
                ),
              ),
          ],
        ),
      ),
    );
  }

  DataRow _buildDesktopBatchRow(int rank, Map<String, dynamic> b) {
    final days = b['days_to_expiry'] as int?;
    final isRecalled = invStr(b['bucket']) == 'recalled';
    final mdPrice = b['markdown_price_paise'];
    final mdPct = b['markdown_pct'];

    return DataRow(
      cells: [
        DataCell(
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
            decoration: BoxDecoration(
              color: PosTheme.mutedSurfaceOf(context),
              borderRadius: BorderRadius.circular(8),
              border: Border.all(color: PosTheme.borderOf(context)),
            ),
            child: Text(
              '#$rank',
              style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800),
            ),
          ),
        ),
        DataCell(
          ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 210),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  invStr(b['product_name']),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700),
                ),
                Text(
                  invStr(b['sku']),
                  style: TextStyle(
                    fontSize: 10.5,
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
            invStr(b['batch_number']),
            style: const TextStyle(fontFamily: 'monospace', fontWeight: FontWeight.w700, fontSize: 12),
          ),
        ),
        DataCell(Text(invFormatDate(b['manufacturing_date']), style: const TextStyle(fontSize: 12))),
        DataCell(
          Column(
            mainAxisAlignment: MainAxisAlignment.center,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(invFormatDate(b['expiry_date']), style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600)),
              if (days != null)
                Text(
                  days < 0 ? '${days.abs()}d ago' : '${days}d left',
                  style: TextStyle(
                    fontSize: 10.5,
                    fontWeight: FontWeight.w700,
                    color: days <= 7 ? PosTheme.rose : PosTheme.mutedInkOf(context),
                  ),
                ),
            ],
          ),
        ),
        DataCell(
          Column(
            mainAxisAlignment: MainAxisAlignment.center,
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Text(
                PosFormat.qty(invDouble(b['qty_remaining'])),
                style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 12.5),
              ),
              if (mdPrice != null || mdPct != null)
                Text(
                  '${mdPrice != null ? PosFormat.inr(invInt(mdPrice)) : ''}${mdPct != null ? ' (${invDouble(mdPct).toStringAsFixed(0)}% off)' : ''}',
                  style: const TextStyle(fontSize: 10.5, fontWeight: FontWeight.w700, color: PosTheme.emerald),
                ),
            ],
          ),
        ),
        DataCell(InvStatusPill(label: invStr(b['bucket']))),
        DataCell(
          _canAdjust && !isRecalled
              ? Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    OutlinedButton(
                      key: ValueKey('expiry-edit-btn-${invStr(b['batch_number'])}'),
                      onPressed: () => _openEditBatchModal(b),
                      style: invOutlinedButtonStyle(),
                      child: const Text('Edit'),
                    ),
                    const SizedBox(width: 6),
                    OutlinedButton(
                      onPressed: () => _openMarkdownModal(b),
                      style: invOutlinedButtonStyle(),
                      child: const Text('Markdown'),
                    ),
                    if (invStr(b['status'], fallback: '').toLowerCase() != 'expired') ...[
                      const SizedBox(width: 6),
                      OutlinedButton(
                        key: ValueKey('expiry-mark-expired-btn-${invStr(b['batch_number'])}'),
                        onPressed: () => _confirmMarkExpired(b),
                        style: invOutlinedButtonStyle(foregroundColor: PosTheme.rose),
                        child: const Text('Mark Expired'),
                      ),
                    ],
                    const SizedBox(width: 6),
                    OutlinedButton(
                      onPressed: () => _openRecallModal(b),
                      style: invOutlinedButtonStyle(foregroundColor: PosTheme.amber),
                      child: const Text('Recall'),
                    ),
                    const SizedBox(width: 6),
                    ElevatedButton(
                      key: ValueKey('expiry-writeoff-btn-${invStr(b['batch_number'])}'),
                      onPressed: () => _openWriteOffModal(b),
                      style: invPrimaryButtonStyle(backgroundColor: PosTheme.rose),
                      child: const Text('Write Off'),
                    ),
                  ],
                )
              : (_canAdjust && isRecalled
                  ? Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        if (invStr(b['recall_reason'], fallback: '').isNotEmpty) ...[
                          ConstrainedBox(
                            constraints: const BoxConstraints(maxWidth: 160),
                            child: Text(
                              invStr(b['recall_reason']),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(fontSize: 11, color: PosTheme.rose),
                            ),
                          ),
                          const SizedBox(width: 8),
                        ],
                        ElevatedButton.icon(
                          key: ValueKey('expiry-unrecall-btn-${invStr(b['batch_number'])}'),
                          onPressed: () => _openUnrecallModal(b),
                          style: invPrimaryButtonStyle(backgroundColor: PosTheme.emerald),
                          icon: const Icon(Icons.lock_open_rounded, size: 14),
                          label: const Text('Release Quarantine'),
                        ),
                      ],
                    )
                  : Text(
                      isRecalled ? invStr(b['recall_reason'], fallback: 'Quarantined') : 'View only',
                      style: TextStyle(fontSize: 11.5, color: isRecalled ? PosTheme.rose : PosTheme.mutedInkOf(context)),
                    )),
        ),
      ],
    );
  }

  Widget _buildMobileBatchCard(int rank, Map<String, dynamic> b) {
    final days = b['days_to_expiry'] as int?;
    final isRecalled = invStr(b['bucket']) == 'recalled';
    final mdPrice = b['markdown_price_paise'];
    final mdPct = b['markdown_pct'];
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(13),
      decoration: BoxDecoration(
        color: PosTheme.mutedSurfaceOf(context),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: PosTheme.borderOf(context)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Text(
                '#$rank  ',
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w800,
                  color: PosTheme.mutedInkOf(context),
                ),
              ),
              Expanded(
                child: Text(
                  invStr(b['product_name']),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w800),
                ),
              ),
              const SizedBox(width: 8),
              InvStatusPill(label: invStr(b['bucket'])),
            ],
          ),
          const SizedBox(height: 4),
          Text(
            'Batch ${invStr(b['batch_number'])} · SKU ${invStr(b['sku'])} · Qty ${PosFormat.qty(invDouble(b['qty_remaining']))}',
            style: TextStyle(fontSize: 11.5, color: PosTheme.mutedInkOf(context)),
          ),
          Text(
            'Mfg ${invFormatDate(b['manufacturing_date'])} · Exp ${invFormatDate(b['expiry_date'])}${days != null ? ' (${days < 0 ? '${days.abs()}d ago' : '${days}d left'})' : ''}',
            style: TextStyle(fontSize: 11.5, color: PosTheme.mutedInkOf(context)),
          ),
          if (mdPrice != null || mdPct != null)
            Padding(
              padding: const EdgeInsets.only(top: 4),
              child: Align(
                alignment: Alignment.centerLeft,
                child: InvStatusPill(
                  label:
                      'Markdown: ${mdPrice != null ? PosFormat.inr(invInt(mdPrice)) : ''}${mdPct != null ? ' (${invDouble(mdPct).toStringAsFixed(0)}% off)' : ''}',
                  color: PosTheme.emerald,
                ),
              ),
            ),
          if (isRecalled && invStr(b['recall_reason'], fallback: '').isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 4),
              child: Text(
                'Recall reason: ${invStr(b['recall_reason'])}',
                style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: PosTheme.rose),
              ),
            ),
          if (_canAdjust && !isRecalled) ...[
            const SizedBox(height: 10),
            Wrap(
              spacing: 6,
              runSpacing: 6,
              children: [
                OutlinedButton.icon(
                  key: ValueKey('expiry-edit-btn-${invStr(b['batch_number'])}'),
                  onPressed: () => _openEditBatchModal(b),
                  style: invOutlinedButtonStyle(),
                  icon: const Icon(Icons.edit_outlined, size: 14),
                  label: const Text('Edit'),
                ),
                OutlinedButton.icon(
                  onPressed: () => _openMarkdownModal(b),
                  style: invOutlinedButtonStyle(),
                  icon: const Icon(Icons.percent_rounded, size: 14),
                  label: const Text('Markdown'),
                ),
                if (invStr(b['status'], fallback: '').toLowerCase() != 'expired')
                  OutlinedButton.icon(
                    key: ValueKey('expiry-mark-expired-btn-${invStr(b['batch_number'])}'),
                    onPressed: () => _confirmMarkExpired(b),
                    style: invOutlinedButtonStyle(foregroundColor: PosTheme.rose),
                    icon: const Icon(Icons.event_busy_outlined, size: 14, color: PosTheme.rose),
                    label: const Text('Mark Expired'),
                  ),
                OutlinedButton.icon(
                  onPressed: () => _openRecallModal(b),
                  style: invOutlinedButtonStyle(foregroundColor: PosTheme.amber),
                  icon: const Icon(Icons.gpp_bad_outlined, size: 14, color: PosTheme.amber),
                  label: const Text('Recall'),
                ),
                ElevatedButton.icon(
                  key: ValueKey('expiry-writeoff-btn-${invStr(b['batch_number'])}'),
                  style: invPrimaryButtonStyle(backgroundColor: PosTheme.rose),
                  onPressed: () => _openWriteOffModal(b),
                  icon: const Icon(Icons.delete_outline_rounded, size: 14),
                  label: const Text('Write Off'),
                ),
              ],
            ),
          ] else if (_canAdjust && isRecalled) ...[
            const SizedBox(height: 10),
            Align(
              alignment: Alignment.centerLeft,
              child: ElevatedButton.icon(
                key: ValueKey('expiry-unrecall-btn-${invStr(b['batch_number'])}'),
                style: invPrimaryButtonStyle(backgroundColor: PosTheme.emerald),
                onPressed: () => _openUnrecallModal(b),
                icon: const Icon(Icons.lock_open_rounded, size: 14),
                label: const Text('Release Quarantine'),
              ),
            ),
          ],
        ],
      ),
    );
  }
}
