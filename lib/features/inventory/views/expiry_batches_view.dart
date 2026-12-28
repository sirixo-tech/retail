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

/// Module 6: Expiry & FEFO Batches — Bucket tabs (`all|expired|critical_7d|
/// warning_30d|upcoming_90d|healthy|recalled`), Add Batch modal (auto shelf-life
/// calc), Write-Off Expired, Recall Batch, and Near-Expiry Markdown (% or fixed ₹).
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
    ('recalled', 'Recalled', PosTheme.rose),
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
      final rawRec = invList(expiryRes['recalled_batches']);
      final active = <Map<String, dynamic>>[];
      final recalledById = <String, Map<String, dynamic>>{};

      for (final r in rawRec) {
        final m = _normalizeBatch(r, forceRecalled: true);
        recalledById[invStr(m['id'], fallback: '')] = m;
      }
      for (final r in rawRows) {
        final m = _normalizeBatch(r);
        final st = invStr(m['status'], fallback: '');
        if (st == 'recalled') {
          recalledById[invStr(m['id'], fallback: '')] = m;
        } else if (st != 'depleted' && st != 'written_off' && st != 'quarantined') {
          active.add(m);
        }
      }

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
    String selectedItemId =
        _catalog.isNotEmpty ? invStr(_catalog.first['id'], fallback: '') : '';
    final batchCtrl = TextEditingController();
    final mfgCtrl = TextEditingController(text: invIsoToday());
    final expCtrl = TextEditingController();
    final qtyCtrl = TextEditingController();
    final costCtrl = TextEditingController();
    bool saving = false;
    String? err;

    void recalcShelfLife(String itemId, String mfgIso) {
      final item = _catalog.where((i) => invStr(i['id'], fallback: '') == itemId).firstOrNull;
      if (item == null) return;
      final computed = invComputeExpiryIso(
        mfgIso,
        item['shelf_life_value'] as num?,
        item['shelf_life_unit']?.toString(),
      );
      if (computed != null) {
        expCtrl.text = computed;
      }
      if (costCtrl.text.trim().isEmpty && invInt(item['cost_paise']) > 0) {
        costCtrl.text = invRupeesFromPaise(invInt(item['cost_paise']));
      }
    }

    if (selectedItemId.isNotEmpty) {
      recalcShelfLife(selectedItemId, mfgCtrl.text);
    }

    try {
      final created = await PosModal.show<bool>(
        context: context,
        builder: (ctx) => StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'NEW FEFO STOCK BATCH',
            title: 'Add Batch / Lot',
            subtitle: '${widget.storeName} · Auto-calculates expiry when shelf-life is set',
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
                    isExpanded: true,
                    initialValue: selectedItemId.isEmpty ? null : selectedItemId,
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
                            suffixIcon: Icon(Icons.calendar_today_outlined, size: 16),
                          ),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: expCtrl,
                          readOnly: true,
                          onTap: () async {
                            final d = await pickInvDateIso(context, initialIso: expCtrl.text);
                            if (d != null) setModal(() => expCtrl.text = d);
                          },
                          decoration: const InputDecoration(
                            labelText: 'Expiry Date',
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
                  child: const Text('Cancel'),
                ),
                const SizedBox(width: 8),
                ElevatedButton(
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
      );
      if (created == true) {
        PosToast.success('Batch created and synced with stock ledger.');
        _load();
      }
    } finally {
      batchCtrl.dispose();
      mfgCtrl.dispose();
      expCtrl.dispose();
      qtyCtrl.dispose();
      costCtrl.dispose();
    }
  }

  Future<void> _openWriteOffModal(Map<String, dynamic> batch) async {
    final rem = invDouble(batch['qty_remaining']);
    final qtyCtrl = TextEditingController(text: PosFormat.qty(rem));
    final reasonCtrl = TextEditingController(text: 'Expired stock write-off');
    bool saving = false;
    String? err;

    try {
      final done = await PosModal.show<bool>(
        context: context,
        builder: (ctx) => StatefulBuilder(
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
                  child: const Text('Cancel'),
                ),
                const SizedBox(width: 8),
                ElevatedButton(
                  style: ElevatedButton.styleFrom(backgroundColor: PosTheme.rose),
                  onPressed: saving
                      ? null
                      : () async {
                          final q = double.tryParse(qtyCtrl.text.trim()) ?? 0;
                          if (q <= 0 || q > rem + 0.0001) {
                            setModal(() => err = 'Enter a quantity between 0 and ${PosFormat.qty(rem)}.');
                            return;
                          }
                          setModal(() {
                            saving = true;
                            err = null;
                          });
                          try {
                            final batchId = invStr(batch['id'], fallback: '');
                            if ((q - rem).abs() < 0.0001 && invStr(batch['bucket']) == 'expired') {
                              await widget.api.markExpiredBatches(batchId: batchId);
                            } else {
                              await widget.api.createStockAdjustment(widget.storeId, {
                                'store_item_id': invStr(batch['store_item_id'], fallback: ''),
                                'batch_id': batchId,
                                'adjustment_type': 'waste',
                                'reason_code': 'expired',
                                'qty_delta': -q,
                                'reason': reasonCtrl.text.trim().isEmpty
                                    ? 'Expired stock write-off'
                                    : reasonCtrl.text.trim(),
                              });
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
                  child: Text(saving ? 'Writing off...' : 'Confirm Write-Off'),
                ),
              ],
            ),
          ),
        ),
      );
      if (done == true) {
        PosToast.success('Written off expired batch ${invStr(batch['batch_number'])}.');
        _load();
      }
    } finally {
      qtyCtrl.dispose();
      reasonCtrl.dispose();
    }
  }

  Future<void> _openRecallModal(Map<String, dynamic> batch) async {
    final reasonCtrl = TextEditingController(text: 'Manufacturer safety recall');
    bool saving = false;
    String? err;
    try {
      final done = await PosModal.show<bool>(
        context: context,
        builder: (ctx) => StatefulBuilder(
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
                  child: const Text('Cancel'),
                ),
                const SizedBox(width: 8),
                ElevatedButton(
                  style: ElevatedButton.styleFrom(backgroundColor: PosTheme.rose),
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
      );
      if (done == true) {
        PosToast.warning('Batch ${invStr(batch['batch_number'])} recalled & blocked from sale.');
        _load();
      }
    } finally {
      reasonCtrl.dispose();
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

    try {
      final done = await PosModal.show<bool>(
        context: context,
        builder: (ctx) => StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'NEAR-EXPIRY CLEARANCE MARKDOWN',
            title: '${invStr(batch['product_name'])} · ${invStr(batch['batch_number'])}',
            subtitle: 'Apply a discount % or fixed clearance price on this batch',
            icon: Icons.percent_rounded,
            maxWidth: 440,
            maxHeight: 420,
            onClose: saving ? null : () => Navigator.of(ctx).pop(false),
            body: SingleChildScrollView(
              padding: const EdgeInsets.all(18),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      InvTabChip(
                        label: 'Discount %',
                        active: mode == 'pct',
                        onTap: () => setModal(() => mode = 'pct'),
                      ),
                      const SizedBox(width: 8),
                      InvTabChip(
                        label: 'Fixed Price (₹)',
                        active: mode == 'price',
                        accent: PosTheme.emerald,
                        onTap: () => setModal(() => mode = 'price'),
                      ),
                    ],
                  ),
                  const SizedBox(height: 14),
                  if (mode == 'pct')
                    TextField(
                      controller: pctCtrl,
                      keyboardType: const TextInputType.numberWithOptions(decimal: true),
                      decoration: const InputDecoration(
                        labelText: 'Markdown Percentage (%) *',
                        suffixText: '%',
                      ),
                    )
                  else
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
            footer: Row(
              children: [
                if (batch['markdown_price_paise'] != null || batch['markdown_pct'] != null)
                  TextButton(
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
                  ),
                const Spacer(),
                TextButton(
                  onPressed: saving ? null : () => Navigator.of(ctx).pop(false),
                  child: const Text('Cancel'),
                ),
                const SizedBox(width: 8),
                ElevatedButton(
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
          ),
        ),
      );
      if (done == true) {
        PosToast.success('Updated clearance markdown for ${invStr(batch['batch_number'])}.');
        _load();
      }
    } finally {
      pctCtrl.dispose();
      priceCtrl.dispose();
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
              subtitle: 'Monitor expiry buckets, apply near-expiry clearance markdowns, recall or write off lots',
              loading: _loading,
              onRefresh: _load,
              actions: [
                if (_canAdjust)
                  ElevatedButton.icon(
                    key: const ValueKey('expiry-add-batch-btn'),
                    onPressed: _openAddBatchModal,
                    icon: const Icon(Icons.add_rounded, size: 16),
                    label: const Text('Add Batch', style: TextStyle(fontSize: 12.5)),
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
                  SizedBox(
                    width: 280,
                    child: TextField(
                      controller: _searchCtrl,
                      onChanged: (_) => setState(() {}),
                      decoration: const InputDecoration(
                        hintText: 'Filter product, SKU or batch #...',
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
                  label: 'Recalled Lots',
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
                title: 'Batch Register (${visible.length})',
                padding: const EdgeInsets.all(12),
                child: Column(
                  children: visible.map((b) {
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
                      child: Wrap(
                        spacing: 12,
                        runSpacing: 10,
                        alignment: WrapAlignment.spaceBetween,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: [
                          ConstrainedBox(
                            constraints: const BoxConstraints(maxWidth: 420),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  children: [
                                    Flexible(
                                      child: Text(
                                        invStr(b['product_name']),
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: const TextStyle(
                                          fontSize: 13.5,
                                          fontWeight: FontWeight.w800,
                                        ),
                                      ),
                                    ),
                                    const SizedBox(width: 8),
                                    InvStatusPill(label: invStr(b['bucket'])),
                                  ],
                                ),
                                const SizedBox(height: 3),
                                Text(
                                  'Lot ${invStr(b['batch_number'])} · SKU ${invStr(b['sku'])} · Qty ${PosFormat.qty(invDouble(b['qty_remaining']))} · Exp ${invFormatDate(b['expiry_date'])}${days != null ? ' (${days < 0 ? '${days.abs()}d ago' : '${days}d left'})' : ''}',
                                  style: TextStyle(
                                    fontSize: 11.5,
                                    color: PosTheme.mutedInkOf(context),
                                  ),
                                ),
                                if (mdPrice != null || mdPct != null)
                                  Padding(
                                    padding: const EdgeInsets.only(top: 4),
                                    child: InvStatusPill(
                                      label:
                                          'Markdown: ${mdPrice != null ? PosFormat.inr(invInt(mdPrice)) : ''}${mdPct != null ? ' (${invDouble(mdPct).toStringAsFixed(0)}% off)' : ''}',
                                      color: PosTheme.emerald,
                                    ),
                                  ),
                                if (isRecalled && invStr(b['recall_reason'], fallback: '').isNotEmpty)
                                  Padding(
                                    padding: const EdgeInsets.only(top: 4),
                                    child: Text(
                                      'Recall reason: ${invStr(b['recall_reason'])}',
                                      style: const TextStyle(
                                        fontSize: 11.5,
                                        fontWeight: FontWeight.w700,
                                        color: PosTheme.rose,
                                      ),
                                    ),
                                  ),
                              ],
                            ),
                          ),
                          if (_canAdjust && !isRecalled)
                            Wrap(
                              spacing: 6,
                              runSpacing: 6,
                              children: [
                                OutlinedButton.icon(
                                  onPressed: () => _openMarkdownModal(b),
                                  icon: const Icon(Icons.percent_rounded, size: 14),
                                  label: const Text('Markdown', style: TextStyle(fontSize: 11.5)),
                                ),
                                OutlinedButton.icon(
                                  onPressed: () => _openRecallModal(b),
                                  icon: const Icon(Icons.gpp_bad_outlined, size: 14, color: PosTheme.amber),
                                  label: const Text('Recall', style: TextStyle(fontSize: 11.5)),
                                ),
                                ElevatedButton.icon(
                                  style: ElevatedButton.styleFrom(backgroundColor: PosTheme.rose),
                                  onPressed: () => _openWriteOffModal(b),
                                  icon: const Icon(Icons.delete_outline_rounded, size: 14),
                                  label: const Text('Write Off', style: TextStyle(fontSize: 11.5)),
                                ),
                              ],
                            ),
                        ],
                      ),
                    );
                  }).toList(),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
