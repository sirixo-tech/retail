import 'package:flutter/material.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/pos_modal.dart';
import '../../core/theme.dart';

/// Result wrapper distinguishing "Cancel" (null) from "FEFO Auto" (selectedBatch == null).
class PosBatchPickResult {
  final PosItemBatch? batch;
  const PosBatchPickResult({this.batch});
}

/// Optional Cashier Batch Picker for Batch/FEFO-tracked items.
/// Lists unexpired active batches ordered earliest-expiry first with FEFO Recommended badge.
class PosBatchPickerDialog extends StatelessWidget {
  final PosItem item;
  final String? selectedBatchId;

  const PosBatchPickerDialog({
    super.key,
    required this.item,
    this.selectedBatchId,
  });

  static Future<PosBatchPickResult?> show(
    BuildContext context, {
    required PosItem item,
    String? selectedBatchId,
  }) {
    return PosModal.show<PosBatchPickResult>(
      context: context,
      builder: (ctx) => PosBatchPickerDialog(
        item: item,
        selectedBatchId: selectedBatchId,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final dark = PosTheme.isDark(context);
    final batches = item.activeUnexpiredBatches;
    final isFefoAuto = selectedBatchId == null || selectedBatchId!.isEmpty;

    return PosGradientModal(
      eyebrow: 'BATCH / FEFO LOT',
      title: 'Select Stock Batch',
      subtitle: item.name,
      icon: Icons.inventory_2_outlined,
      maxWidth: 460,
      maxHeight: 560,
      body: ListView(
        shrinkWrap: true,
        padding: const EdgeInsets.all(16),
        children: [
          // FEFO Auto option
          InkWell(
            key: const ValueKey('batch-option-fefo-auto'),
            onTap: () => Navigator.of(context).pop(const PosBatchPickResult(batch: null)),
            borderRadius: BorderRadius.circular(14),
            child: Container(
              padding: const EdgeInsets.all(13),
              decoration: BoxDecoration(
                color: isFefoAuto
                    ? (dark
                        ? PosTheme.emerald.withValues(alpha: 0.16)
                        : PosTheme.emeraldBg)
                    : PosTheme.surfaceOf(context),
                borderRadius: BorderRadius.circular(14),
                border: Border.all(
                  color: isFefoAuto ? PosTheme.emerald : PosTheme.borderOf(context),
                  width: isFefoAuto ? 1.5 : 1,
                ),
              ),
              child: Row(
                children: [
                  Container(
                    width: 36,
                    height: 36,
                    decoration: BoxDecoration(
                      color: PosTheme.emerald.withValues(alpha: 0.14),
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: const Icon(
                      Icons.auto_awesome_rounded,
                      size: 18,
                      color: PosTheme.emerald,
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'FEFO Auto',
                          style: TextStyle(
                            fontSize: 13.5,
                            fontWeight: FontWeight.w800,
                            color: PosTheme.inkOf(context),
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          'Automatically deducts earliest-expiring unexpired lot',
                          style: TextStyle(
                            fontSize: 11.5,
                            color: PosTheme.mutedInkOf(context),
                          ),
                        ),
                      ],
                    ),
                  ),
                  if (isFefoAuto)
                    const Icon(
                      Icons.check_circle_rounded,
                      color: PosTheme.emerald,
                      size: 20,
                    ),
                ],
              ),
            ),
          ),

          const SizedBox(height: 12),

          if (batches.isEmpty)
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: PosTheme.amberBg,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: PosTheme.amberBorder),
              ),
              child: const Row(
                children: [
                  Icon(Icons.warning_amber_rounded, size: 18, color: PosTheme.amber),
                  SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      'No active unexpired batches found locally. Server FEFO validation will check live stock on checkout.',
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: PosTheme.amber,
                      ),
                    ),
                  ),
                ],
              ),
            )
          else ...[
            Text(
              'UNEXPIRED ACTIVE BATCHES (${batches.length})',
              style: TextStyle(
                fontSize: 10,
                fontWeight: FontWeight.w800,
                letterSpacing: 0.8,
                color: PosTheme.mutedInkOf(context),
              ),
            ),
            const SizedBox(height: 8),
            for (var i = 0; i < batches.length; i++) ...[
              _buildBatchRow(context, batches[i], isFefoRecommended: i == 0),
              if (i < batches.length - 1) const SizedBox(height: 8),
            ],
          ],
        ],
      ),
    );
  }

  Widget _buildBatchRow(
    BuildContext context,
    PosItemBatch batch, {
    required bool isFefoRecommended,
  }) {
    final dark = PosTheme.isDark(context);
    final selected = selectedBatchId == batch.id;
    final expLabel = batch.fullExpiryLabel ?? batch.expiryDate ?? 'No Expiry';

    return InkWell(
      key: ValueKey('batch-option-${batch.id}'),
      onTap: () => Navigator.of(context).pop(PosBatchPickResult(batch: batch)),
      borderRadius: BorderRadius.circular(14),
      child: Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: selected
              ? (dark
                  ? PosTheme.accentViolet.withValues(alpha: 0.18)
                  : PosTheme.accentFaint)
              : PosTheme.surfaceOf(context),
          borderRadius: BorderRadius.circular(14),
          border: Border.all(
            color: selected
                ? PosTheme.accentViolet
                : (isFefoRecommended
                    ? PosTheme.emeraldBorder
                    : PosTheme.borderOf(context)),
            width: selected ? 1.5 : 1,
          ),
        ),
        child: Row(
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Wrap(
                    spacing: 6,
                    runSpacing: 4,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      Text(
                        'Batch #${batch.batchNumber}',
                        style: TextStyle(
                          fontSize: 13.5,
                          fontWeight: FontWeight.w800,
                          color: PosTheme.inkOf(context),
                        ),
                      ),
                      if (isFefoRecommended)
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                          decoration: BoxDecoration(
                            color: PosTheme.emeraldBg,
                            borderRadius: BorderRadius.circular(999),
                            border: Border.all(color: PosTheme.emeraldBorder),
                          ),
                          child: const Text(
                            'FEFO Recommended',
                            style: TextStyle(
                              fontSize: 9.5,
                              fontWeight: FontWeight.w800,
                              color: PosTheme.emerald,
                            ),
                          ),
                        ),
                      if (batch.markdownPricePaise != null &&
                          batch.markdownPricePaise! > 0)
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                          decoration: BoxDecoration(
                            color: PosTheme.amberBg,
                            borderRadius: BorderRadius.circular(999),
                            border: Border.all(color: PosTheme.amberBorder),
                          ),
                          child: Text(
                            'Markdown ${PosFormat.inr(batch.markdownPricePaise!)}',
                            style: const TextStyle(
                              fontSize: 9.5,
                              fontWeight: FontWeight.w800,
                              color: PosTheme.amber,
                            ),
                          ),
                        ),
                    ],
                  ),
                  const SizedBox(height: 4),
                  Text(
                    'Exp: $expLabel · Qty Left: ${PosFormat.qty(batch.qtyRemaining)}${batch.manufacturingDate != null && batch.manufacturingDate!.isNotEmpty ? ' · Mfg ${batch.manufacturingDate}' : ''}',
                    style: TextStyle(
                      fontSize: 11.5,
                      color: PosTheme.mutedInkOf(context),
                    ),
                  ),
                ],
              ),
            ),
            if (selected)
              const Icon(
                Icons.check_circle_rounded,
                color: PosTheme.accentViolet,
                size: 20,
              ),
          ],
        ),
      ),
    );
  }
}

/// Result wrapper distinguishing "Cancel" (null) from "Default Price List" (priceListId == null).
class PosPriceListPickResult {
  final String? priceListId;
  const PosPriceListPickResult({this.priceListId});
}

/// Multi-Tier Price List selector modal (STRICTLY Channel & B2B/Bulk Only — NO VIP/Loyalty tiers).
class PosPriceListPickerDialog extends StatelessWidget {
  final List<PosPriceList> priceLists;
  final String? selectedPriceListId;

  const PosPriceListPickerDialog({
    super.key,
    required this.priceLists,
    this.selectedPriceListId,
  });

  static Future<PosPriceListPickResult?> show(
    BuildContext context, {
    required List<PosPriceList> priceLists,
    String? selectedPriceListId,
  }) {
    return PosModal.show<PosPriceListPickResult>(
      context: context,
      builder: (ctx) => PosPriceListPickerDialog(
        priceLists: priceLists,
        selectedPriceListId: selectedPriceListId,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final dark = PosTheme.isDark(context);
    final isAuto = selectedPriceListId == null || selectedPriceListId!.isEmpty;

    return PosGradientModal(
      eyebrow: 'PRICE LISTS',
      title: 'Select Channel / B2B Price List',
      subtitle: 'Channel & bulk quantity pricing tiers',
      icon: Icons.sell_outlined,
      maxWidth: 440,
      maxHeight: 540,
      body: ListView(
        shrinkWrap: true,
        padding: const EdgeInsets.all(16),
        children: [
          InkWell(
            key: const ValueKey('price-list-option-default'),
            onTap: () => Navigator.of(context)
                .pop(const PosPriceListPickResult(priceListId: null)),
            borderRadius: BorderRadius.circular(14),
            child: Container(
              padding: const EdgeInsets.all(13),
              decoration: BoxDecoration(
                color: isAuto
                    ? (dark
                        ? PosTheme.accentViolet.withValues(alpha: 0.16)
                        : PosTheme.accentFaint)
                    : PosTheme.surfaceOf(context),
                borderRadius: BorderRadius.circular(14),
                border: Border.all(
                  color: isAuto ? PosTheme.accentViolet : PosTheme.borderOf(context),
                  width: isAuto ? 1.5 : 1,
                ),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'Standard / Default POS Rate',
                          style: TextStyle(
                            fontSize: 13.5,
                            fontWeight: FontWeight.w800,
                            color: PosTheme.inkOf(context),
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          'Uses store default retail channel pricing',
                          style: TextStyle(
                            fontSize: 11.5,
                            color: PosTheme.mutedInkOf(context),
                          ),
                        ),
                      ],
                    ),
                  ),
                  if (isAuto)
                    const Icon(
                      Icons.check_circle_rounded,
                      color: PosTheme.accentViolet,
                      size: 20,
                    ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 10),
          for (final pl in priceLists) ...[
            InkWell(
              key: ValueKey('price-list-option-${pl.id}'),
              onTap: () => Navigator.of(context)
                  .pop(PosPriceListPickResult(priceListId: pl.id)),
              borderRadius: BorderRadius.circular(14),
              child: Container(
                padding: const EdgeInsets.all(13),
                margin: const EdgeInsets.only(bottom: 8),
                decoration: BoxDecoration(
                  color: selectedPriceListId == pl.id
                      ? (dark
                          ? PosTheme.accentViolet.withValues(alpha: 0.16)
                          : PosTheme.accentFaint)
                      : PosTheme.surfaceOf(context),
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(
                    color: selectedPriceListId == pl.id
                        ? PosTheme.accentViolet
                        : PosTheme.borderOf(context),
                    width: selectedPriceListId == pl.id ? 1.5 : 1,
                  ),
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Wrap(
                            spacing: 6,
                            runSpacing: 4,
                            crossAxisAlignment: WrapCrossAlignment.center,
                            children: [
                              Text(
                                pl.name,
                                style: TextStyle(
                                  fontSize: 13.5,
                                  fontWeight: FontWeight.w800,
                                  color: PosTheme.inkOf(context),
                                ),
                              ),
                              Container(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 7,
                                  vertical: 2,
                                ),
                                decoration: BoxDecoration(
                                  color: PosTheme.mutedSurfaceOf(context),
                                  borderRadius: BorderRadius.circular(999),
                                  border: Border.all(
                                    color: PosTheme.borderOf(context),
                                  ),
                                ),
                                child: Text(
                                  pl.channelLabel,
                                  style: TextStyle(
                                    fontSize: 10,
                                    fontWeight: FontWeight.w700,
                                    color: PosTheme.mutedInkOf(context),
                                  ),
                                ),
                              ),
                              if (pl.isDefault)
                                Container(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 6,
                                    vertical: 2,
                                  ),
                                  decoration: BoxDecoration(
                                    color: PosTheme.emeraldBg,
                                    borderRadius: BorderRadius.circular(999),
                                  ),
                                  child: const Text(
                                    'Default',
                                    style: TextStyle(
                                      fontSize: 9.5,
                                      fontWeight: FontWeight.w800,
                                      color: PosTheme.emerald,
                                    ),
                                  ),
                                ),
                            ],
                          ),
                          if (pl.description != null &&
                              pl.description!.trim().isNotEmpty) ...[
                            const SizedBox(height: 3),
                            Text(
                              pl.description!.trim(),
                              style: TextStyle(
                                fontSize: 11.5,
                                color: PosTheme.mutedInkOf(context),
                              ),
                            ),
                          ] else if (pl.itemsCount > 0) ...[
                            const SizedBox(height: 3),
                            Text(
                              '${pl.itemsCount} custom price rule(s)',
                              style: TextStyle(
                                fontSize: 11,
                                color: PosTheme.mutedInkOf(context),
                              ),
                            ),
                          ],
                        ],
                      ),
                    ),
                    if (selectedPriceListId == pl.id)
                      const Icon(
                        Icons.check_circle_rounded,
                        color: PosTheme.accentViolet,
                        size: 20,
                      ),
                  ],
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}
