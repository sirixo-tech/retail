import 'package:flutter/material.dart';
import '../../../core/formatters.dart';
import '../../../core/models.dart';
import '../../../core/theme.dart';
import '../batch_picker_dialog.dart';
import '../state/pos_workspace_controller.dart';

/// Dedicated `< 600 dp` Mobile Cart View (`F-44`):
///  - Swipe-to-remove & `>= 48 dp` thumb-friendly stepper controls
///  - Line price tier / custom override & weight-edit support
///  - Customer picker chip with live Loyalty points balance
///  - Hold Cart & 1-tap Recall Held Carts sheet
///  - Collapsible Adjustments (Discount ₹/%, Promo Coupon, Loyalty Points, Shipping, Order Notes)
///  - Live Subtotal / GST / Cess / Round-Off summary
///  - Prominent sticky `Hold` + `Charge ₹X` bottom CTA bar
class PosMobileCartView extends StatefulWidget {
  final PosWorkspaceController controller;
  final PosWorkspaceActions actions;

  const PosMobileCartView({
    super.key,
    required this.controller,
    required this.actions,
  });

  @override
  State<PosMobileCartView> createState() => _PosMobileCartViewState();
}

class _PosMobileCartViewState extends State<PosMobileCartView> {
  bool _adjustmentsExpanded = false;

  PosWorkspaceController get c => widget.controller;
  PosWorkspaceActions get a => widget.actions;

  Future<void> _handlePickBatch(int idx) async {
    if (a.onPickLineBatch != null) {
      await a.onPickLineBatch!(idx);
      return;
    }
    if (idx < 0 || idx >= c.cart.length) return;
    final line = c.cart[idx];
    final res = await PosBatchPickerDialog.show(
      context,
      item: line.item,
      selectedBatchId: line.selectedBatchId,
    );
    if (res != null && mounted) {
      c.setLineBatch(idx, res.batch);
    }
  }

  Future<void> _handlePickPriceList() async {
    if (a.onOpenPriceListPicker != null) {
      await a.onOpenPriceListPicker!();
      return;
    }
    final res = await PosPriceListPickerDialog.show(
      context,
      priceLists: c.priceLists,
      selectedPriceListId: c.selectedPriceListId,
    );
    if (res != null && mounted) {
      c.setPriceList(res.priceListId);
    }
  }

  Future<void> _openHeldCartsSheet() async {
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      backgroundColor: Colors.transparent,
      builder: (ctx) => Container(
        constraints: BoxConstraints(
          maxHeight: MediaQuery.sizeOf(ctx).height * 0.72,
        ),
        decoration: BoxDecoration(
          color: PosTheme.surfaceOf(ctx),
          borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
        ),
        child: SafeArea(
          top: false,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Container(
                width: 38,
                height: 4,
                margin: const EdgeInsets.only(top: 10, bottom: 10),
                decoration: BoxDecoration(
                  color: PosTheme.borderOf(ctx),
                  borderRadius: BorderRadius.circular(999),
                ),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 2, 10, 10),
                child: Row(
                  children: [
                    const Icon(
                      Icons.pause_circle_outline_rounded,
                      color: PosTheme.amber,
                      size: 20,
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        'Held Carts (${c.heldCarts.length})',
                        style: TextStyle(
                          fontSize: 15.5,
                          fontWeight: FontWeight.w800,
                          color: PosTheme.inkOf(ctx),
                        ),
                      ),
                    ),
                    IconButton(
                      constraints: const BoxConstraints(
                        minWidth: 48,
                        minHeight: 48,
                      ),
                      onPressed: () => Navigator.of(ctx).pop(),
                      icon: const Icon(Icons.close_rounded),
                    ),
                  ],
                ),
              ),
              const Divider(height: 1),
              Flexible(
                child: ListView.separated(
                  shrinkWrap: true,
                  padding: const EdgeInsets.all(14),
                  itemCount: c.heldCarts.length,
                  separatorBuilder: (_, _) => const SizedBox(height: 10),
                  itemBuilder: (ctx, i) {
                    final h = c.heldCarts[i];
                    return Container(
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: PosTheme.mutedSurfaceOf(ctx),
                        borderRadius: BorderRadius.circular(14),
                        border: Border.all(color: PosTheme.borderOf(ctx)),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Row(
                            children: [
                              Expanded(
                                child: Text(
                                  h.label,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(
                                    fontSize: 13.5,
                                    fontWeight: FontWeight.w800,
                                    color: PosTheme.inkOf(ctx),
                                  ),
                                ),
                              ),
                              Text(
                                PosFormat.inr(h.totalPaise),
                                style: const TextStyle(
                                  fontSize: 14,
                                  fontWeight: FontWeight.w900,
                                  color: PosTheme.accentViolet,
                                  fontFeatures: [FontFeature.tabularFigures()],
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 2),
                          Text(
                            '${h.lines.length} item(s)',
                            style: TextStyle(
                              fontSize: 11.5,
                              color: PosTheme.mutedInkOf(ctx),
                            ),
                          ),
                          const SizedBox(height: 10),
                          Row(
                            children: [
                              Expanded(
                                child: SizedBox(
                                  height: 44,
                                  child: ElevatedButton.icon(
                                    onPressed: () async {
                                      Navigator.of(ctx).pop();
                                      await a.onResumeHeldCart(h);
                                    },
                                    icon: const Icon(
                                      Icons.play_arrow_rounded,
                                      size: 18,
                                    ),
                                    label: const Text('Recall Cart'),
                                  ),
                                ),
                              ),
                              const SizedBox(width: 8),
                              SizedBox(
                                width: 48,
                                height: 44,
                                child: OutlinedButton(
                                  onPressed: () async {
                                    await a.onDeleteHeldCart(h.id);
                                    if (ctx.mounted && c.heldCarts.isEmpty) {
                                      Navigator.of(ctx).pop();
                                    }
                                  },
                                  style: OutlinedButton.styleFrom(
                                    padding: EdgeInsets.zero,
                                    side: const BorderSide(
                                      color: PosTheme.roseBorder,
                                    ),
                                  ),
                                  child: const Icon(
                                    Icons.delete_outline_rounded,
                                    color: PosTheme.rose,
                                    size: 19,
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ],
                      ),
                    );
                  },
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final totals = c.totals;
    final dark = PosTheme.isDark(context);
    final hasItems = c.cart.isNotEmpty;

    return Column(
      key: const Key('pos-mobile-cart-view'),
      children: [
        // Customer Picker + Clear Strip
        Container(
          padding: const EdgeInsets.fromLTRB(12, 8, 8, 8),
          decoration: BoxDecoration(
            color: PosTheme.surfaceOf(context),
            border: Border(bottom: BorderSide(color: PosTheme.borderOf(context))),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Material(
                      color: Colors.transparent,
                      child: InkWell(
                        key: const Key('mobile-cart-customer-chip'),
                        onTap: a.onOpenCustomerPicker,
                        borderRadius: BorderRadius.circular(12),
                        child: Container(
                          constraints: const BoxConstraints(minHeight: 48),
                          padding: const EdgeInsets.symmetric(
                            horizontal: 12,
                            vertical: 8,
                          ),
                          decoration: BoxDecoration(
                            color: c.customer != null
                                ? (dark
                                    ? PosTheme.accentViolet
                                        .withValues(alpha: 0.16)
                                    : PosTheme.accentFaint)
                                : PosTheme.mutedSurfaceOf(context),
                            borderRadius: BorderRadius.circular(12),
                            border: Border.all(
                              color: c.customer != null
                                  ? PosTheme.accentViolet.withValues(alpha: 0.4)
                                  : PosTheme.borderOf(context),
                            ),
                          ),
                          child: Row(
                            children: [
                              Icon(
                                c.customer != null
                                    ? Icons.person_rounded
                                    : Icons.person_add_alt_1_outlined,
                                size: 18,
                                color: c.customer != null
                                    ? PosTheme.accentViolet
                                    : PosTheme.mutedInkOf(context),
                              ),
                              const SizedBox(width: 8),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Text(
                                      c.customer?.name ?? 'Walk-in Customer',
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: TextStyle(
                                        fontSize: 13,
                                        fontWeight: FontWeight.w800,
                                        color: PosTheme.inkOf(context),
                                      ),
                                    ),
                                    Text(
                                      c.customer != null
                                          ? (c.customer!.phone.isNotEmpty
                                              ? c.customer!.phone
                                              : 'Tap to change customer')
                                          : 'Tap to attach customer',
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: TextStyle(
                                        fontSize: 11,
                                        color: PosTheme.mutedInkOf(context),
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                              Icon(
                                Icons.chevron_right_rounded,
                                size: 18,
                                color: PosTheme.mutedInkOf(context),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 4),
                  IconButton(
                    key: const Key('mobile-cart-clear-btn'),
                    tooltip: 'Clear Cart',
                    constraints: const BoxConstraints(
                      minWidth: 48,
                      minHeight: 48,
                    ),
                    onPressed: hasItems ? c.clearCartOnly : null,
                    icon: Icon(
                      Icons.delete_outline_rounded,
                      color: hasItems
                          ? PosTheme.rose
                          : PosTheme.mutedInkOf(context).withValues(alpha: 0.4),
                    ),
                  ),
                ],
              ),
              if (c.customer != null) ...[
                const SizedBox(height: 8),
                Wrap(
                  spacing: 6,
                  runSpacing: 6,
                  children: [
                    _balanceChip(
                      context,
                      'Points',
                      '${c.customer!.loyaltyPoints}',
                      PosTheme.accentViolet,
                    ),
                  ],
                ),
              ],
              if (c.priceLists.isNotEmpty) ...[
                const SizedBox(height: 8),
                InkWell(
                  key: const ValueKey('mobile-price-list-selector'),
                  onTap: _handlePickPriceList,
                  borderRadius: BorderRadius.circular(10),
                  child: Container(
                    constraints: const BoxConstraints(minHeight: 38),
                    padding: const EdgeInsets.symmetric(
                      horizontal: 10,
                      vertical: 6,
                    ),
                    decoration: BoxDecoration(
                      color: c.selectedPriceList != null
                          ? (dark
                              ? PosTheme.accentViolet.withValues(alpha: 0.18)
                              : PosTheme.accentFaint)
                          : PosTheme.mutedSurfaceOf(context),
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(
                        color: c.selectedPriceList != null
                            ? PosTheme.accentViolet.withValues(alpha: 0.45)
                            : PosTheme.borderOf(context),
                      ),
                    ),
                    child: Row(
                      children: [
                        const Icon(
                          Icons.sell_outlined,
                          size: 15,
                          color: PosTheme.accentViolet,
                        ),
                        const SizedBox(width: 6),
                        Expanded(
                          child: Text(
                            c.selectedPriceList != null
                                ? '${c.selectedPriceList!.name} · ${c.selectedPriceList!.channelLabel}'
                                : 'Price List: Standard / Default',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w700,
                              color: c.selectedPriceList != null
                                  ? PosTheme.accentViolet
                                  : PosTheme.inkOf(context),
                            ),
                          ),
                        ),
                        Icon(
                          Icons.keyboard_arrow_down_rounded,
                          size: 16,
                          color: PosTheme.mutedInkOf(context),
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            ],
          ),
        ),

        // Held Carts Quick Recall Banner
        if (c.heldCarts.isNotEmpty)
          Material(
            color: dark
                ? PosTheme.amber.withValues(alpha: 0.14)
                : PosTheme.amberBg,
            child: InkWell(
              key: const Key('mobile-recall-held-bar'),
              onTap: _openHeldCartsSheet,
              child: Container(
                constraints: const BoxConstraints(minHeight: 44),
                padding: const EdgeInsets.symmetric(
                  horizontal: 14,
                  vertical: 8,
                ),
                decoration: BoxDecoration(
                  border: Border(
                    bottom: BorderSide(
                      color: dark
                          ? PosTheme.amber.withValues(alpha: 0.35)
                          : PosTheme.amberBorder,
                    ),
                  ),
                ),
                child: Row(
                  children: [
                    const Icon(
                      Icons.pause_circle_outline_rounded,
                      size: 16,
                      color: PosTheme.amber,
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        '${c.heldCarts.length} held cart(s) available',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w700,
                          color: PosTheme.amber,
                        ),
                      ),
                    ),
                    const Text(
                      'Recall →',
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w800,
                        color: PosTheme.amber,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),

        // Main Scrollable Cart Body
        Expanded(
          child: !hasItems
              ? _buildEmptyCart(context)
              : ListView(
                  keyboardDismissBehavior:
                      ScrollViewKeyboardDismissBehavior.onDrag,
                  padding: const EdgeInsets.fromLTRB(12, 12, 12, 18),
                  children: [
                    if (c.appliedPromotions.isNotEmpty || c.promoDiscountPaise > 0) ...[
                      Container(
                        key: const ValueKey('mobile-auto-promo-banner'),
                        padding: const EdgeInsets.all(11),
                        margin: const EdgeInsets.only(bottom: 10),
                        decoration: BoxDecoration(
                          color: PosTheme.emeraldBg,
                          borderRadius: BorderRadius.circular(14),
                          border: Border.all(color: PosTheme.emeraldBorder),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                const Icon(
                                  Icons.auto_awesome_rounded,
                                  size: 15,
                                  color: PosTheme.emerald,
                                ),
                                const SizedBox(width: 6),
                                Expanded(
                                  child: Text(
                                    c.appliedPromotions.isNotEmpty
                                        ? c.appliedPromotions.map((p) => p.name).join(' · ')
                                        : 'Auto Promotion Applied',
                                    maxLines: 2,
                                    overflow: TextOverflow.ellipsis,
                                    style: const TextStyle(
                                      fontSize: 12,
                                      fontWeight: FontWeight.w800,
                                      color: PosTheme.emerald,
                                    ),
                                  ),
                                ),
                                if (c.promoDiscountPaise > 0)
                                  Text(
                                    '-${PosFormat.inr(c.promoDiscountPaise)}',
                                    style: const TextStyle(
                                      fontSize: 12.5,
                                      fontWeight: FontWeight.w900,
                                      color: PosTheme.emerald,
                                    ),
                                  ),
                              ],
                            ),
                            if (c.freeItems.isNotEmpty) ...[
                              const SizedBox(height: 5),
                              Wrap(
                                spacing: 5,
                                runSpacing: 4,
                                children: c.freeItems
                                    .map(
                                      (fi) => Container(
                                        padding: const EdgeInsets.symmetric(
                                          horizontal: 7,
                                          vertical: 2,
                                        ),
                                        decoration: BoxDecoration(
                                          color: PosTheme.emerald,
                                          borderRadius: BorderRadius.circular(999),
                                        ),
                                        child: Text(
                                          'FREE · ${fi.name} × ${PosFormat.qty(fi.qty)}',
                                          style: const TextStyle(
                                            fontSize: 10,
                                            fontWeight: FontWeight.w800,
                                            color: Colors.white,
                                          ),
                                        ),
                                      ),
                                    )
                                    .toList(),
                              ),
                            ],
                          ],
                        ),
                      ),
                    ],
                    for (var i = 0; i < c.cart.length; i++) ...[
                      _buildCartLineCard(context, i, c.cart[i]),
                      const SizedBox(height: 10),
                    ],
                    const SizedBox(height: 2),
                    _buildAdjustmentsCard(context),
                    const SizedBox(height: 12),
                    _buildTotalsSummaryCard(context, totals),
                  ],
                ),
        ),

        // Sticky Bottom CTA Bar: Hold + Charge ₹X
        if (hasItems)
          Container(
            padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
            decoration: BoxDecoration(
              color: PosTheme.surfaceOf(context),
              border: Border(top: BorderSide(color: PosTheme.borderOf(context))),
              boxShadow: [
                BoxShadow(
                  color: Colors.black.withValues(alpha: dark ? 0.28 : 0.06),
                  blurRadius: 14,
                  offset: const Offset(0, -4),
                ),
              ],
            ),
            child: Row(
              children: [
                SizedBox(
                  height: 50,
                  child: OutlinedButton.icon(
                    key: const Key('mobile-cart-hold-btn'),
                    onPressed: a.onHoldCart,
                    icon: const Icon(
                      Icons.pause_rounded,
                      size: 18,
                      color: PosTheme.amber,
                    ),
                    label: const Text(
                      'Hold',
                      style: TextStyle(
                        fontWeight: FontWeight.w800,
                        color: PosTheme.amber,
                      ),
                    ),
                    style: OutlinedButton.styleFrom(
                      backgroundColor: dark
                          ? PosTheme.amber.withValues(alpha: 0.14)
                          : PosTheme.amberBg,
                      side: const BorderSide(color: PosTheme.amberBorder),
                      padding: const EdgeInsets.symmetric(horizontal: 14),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(14),
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: SizedBox(
                    height: 50,
                    child: DecoratedBox(
                      decoration: BoxDecoration(
                        gradient: PosTheme.payGradient,
                        borderRadius: BorderRadius.circular(14),
                        boxShadow: [
                          BoxShadow(
                            color: PosTheme.accentViolet.withValues(
                              alpha: 0.30,
                            ),
                            blurRadius: 12,
                            offset: const Offset(0, 4),
                          ),
                        ],
                      ),
                      child: ElevatedButton(
                        key: const Key('mobile-cart-charge-btn'),
                        onPressed: a.onCheckout,
                        style: ElevatedButton.styleFrom(
                          backgroundColor: Colors.transparent,
                          shadowColor: Colors.transparent,
                          padding: const EdgeInsets.symmetric(horizontal: 16),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(14),
                          ),
                        ),
                        child: Row(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            Flexible(
                              child: Text(
                                'Charge ${PosFormat.inr(totals.grandTotalPaise)}',
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(
                                  fontSize: 15,
                                  fontWeight: FontWeight.w900,
                                  color: Colors.white,
                                  fontFeatures: [FontFeature.tabularFigures()],
                                ),
                              ),
                            ),
                            const SizedBox(width: 6),
                            const Icon(
                              Icons.arrow_forward_rounded,
                              size: 18,
                              color: Colors.white,
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
      ],
    );
  }

  Widget _buildEmptyCart(BuildContext context) {
    return Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 64,
              height: 64,
              decoration: BoxDecoration(
                color: PosTheme.accentFaint,
                shape: BoxShape.circle,
              ),
              child: const Icon(
                Icons.shopping_cart_outlined,
                size: 30,
                color: PosTheme.accentViolet,
              ),
            ),
            const SizedBox(height: 14),
            Text(
              'Your cart is empty',
              style: TextStyle(
                fontSize: 16,
                fontWeight: FontWeight.w800,
                color: PosTheme.inkOf(context),
              ),
            ),
            const SizedBox(height: 4),
            Text(
              'Tap products or scan a barcode on the Sell tab to start billing.',
              textAlign: TextAlign.center,
              style: TextStyle(
                fontSize: 12.5,
                color: PosTheme.mutedInkOf(context),
              ),
            ),
            const SizedBox(height: 18),
            SizedBox(
              height: 48,
              child: ElevatedButton.icon(
                key: const Key('mobile-empty-browse-btn'),
                onPressed: () => c.setMobileTab(0),
                icon: const Icon(Icons.storefront_outlined, size: 18),
                label: const Text('Browse Products'),
              ),
            ),
            if (c.heldCarts.isNotEmpty) ...[
              const SizedBox(height: 10),
              SizedBox(
                height: 48,
                child: OutlinedButton.icon(
                  onPressed: _openHeldCartsSheet,
                  icon: const Icon(
                    Icons.pause_circle_outline_rounded,
                    size: 18,
                    color: PosTheme.amber,
                  ),
                  label: Text('Recall Held Carts (${c.heldCarts.length})'),
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }

  Widget _buildCartLineCard(BuildContext context, int idx, PosCartLine line) {
    final dark = PosTheme.isDark(context);
    final freeQty = c.freeQtyForItem(line.item.id);
    final tierLabel = switch (line.priceTier) {
      'wholesale' => 'Wholesale',
      'custom' => 'Custom',
      _ => 'Retail',
    };

    return Dismissible(
      key: ValueKey('mobile-cart-line-${line.item.id}-$idx'),
      direction: DismissDirection.endToStart,
      onDismissed: (_) => c.setLineQty(idx, 0),
      background: Container(
        alignment: Alignment.centerRight,
        padding: const EdgeInsets.only(right: 20),
        decoration: BoxDecoration(
          color: PosTheme.rose,
          borderRadius: BorderRadius.circular(16),
        ),
        child: const Icon(Icons.delete_outline_rounded, color: Colors.white),
      ),
      child: Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: PosTheme.surfaceOf(context),
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: PosTheme.borderOf(context)),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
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
                            line.item.name,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              fontSize: 13.5,
                              fontWeight: FontWeight.w800,
                              color: PosTheme.inkOf(context),
                            ),
                          ),
                          if (freeQty > 0)
                            Container(
                              key: ValueKey('mobile-cart-free-tag-${line.item.id}'),
                              padding: const EdgeInsets.symmetric(
                                horizontal: 6,
                                vertical: 2,
                              ),
                              decoration: BoxDecoration(
                                color: PosTheme.emerald,
                                borderRadius: BorderRadius.circular(999),
                              ),
                              child: Text(
                                freeQty == 1 ? 'FREE' : '${PosFormat.qty(freeQty)} FREE',
                                style: const TextStyle(
                                  fontSize: 9.5,
                                  fontWeight: FontWeight.w900,
                                  color: Colors.white,
                                ),
                              ),
                            ),
                        ],
                      ),
                      const SizedBox(height: 2),
                      Text(
                        '${PosFormat.inr(line.unitPricePaise)}${line.item.isWeighable ? '/kg' : ''} · SKU ${line.item.sku}',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w600,
                          color: PosTheme.mutedInkOf(context),
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 10),
                Text(
                  PosFormat.inr(line.lineTotalPaise),
                  style: TextStyle(
                    fontSize: 14.5,
                    fontWeight: FontWeight.w900,
                    color: PosTheme.inkOf(context),
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ],
            ),
            if (line.item.isBatchTracked) ...[
              const SizedBox(height: 8),
              Align(
                alignment: Alignment.centerLeft,
                child: InkWell(
                  key: ValueKey('mobile-cart-batch-chip-${line.item.id}'),
                  onTap: () => _handlePickBatch(idx),
                  borderRadius: BorderRadius.circular(8),
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 5),
                    decoration: BoxDecoration(
                      color: line.selectedBatchId != null
                          ? PosTheme.accentFaint
                          : PosTheme.emeraldBg,
                      borderRadius: BorderRadius.circular(8),
                      border: Border.all(
                        color: line.selectedBatchId != null
                            ? PosTheme.accentSoft
                            : PosTheme.emeraldBorder,
                      ),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(
                          Icons.inventory_2_outlined,
                          size: 13,
                          color: line.selectedBatchId != null
                              ? PosTheme.accentViolet
                              : PosTheme.emerald,
                        ),
                        const SizedBox(width: 5),
                        Flexible(
                          child: Text(
                            line.batchChipLabel,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              fontSize: 11,
                              fontWeight: FontWeight.w800,
                              color: line.selectedBatchId != null
                                  ? PosTheme.accentViolet
                                  : PosTheme.emerald,
                            ),
                          ),
                        ),
                        const SizedBox(width: 3),
                        Icon(
                          Icons.keyboard_arrow_down_rounded,
                          size: 15,
                          color: line.selectedBatchId != null
                              ? PosTheme.accentViolet
                              : PosTheme.emerald,
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ],
            const SizedBox(height: 10),
            Row(
              children: [
                // Price Tier / Override Menu Chip
                PopupMenuButton<String>(
                  tooltip: 'Price tier / override',
                  onSelected: (tier) => a.onChangeLinePriceTier(idx, tier),
                  itemBuilder: (_) => const [
                    PopupMenuItem(value: 'retail', child: Text('Retail Price')),
                    PopupMenuItem(
                      value: 'wholesale',
                      child: Text('Wholesale Price'),
                    ),
                    PopupMenuItem(
                      value: 'custom',
                      child: Text('Custom Price Override...'),
                    ),
                  ],
                  child: Container(
                    constraints: const BoxConstraints(minHeight: 40),
                    padding: const EdgeInsets.symmetric(
                      horizontal: 10,
                      vertical: 6,
                    ),
                    decoration: BoxDecoration(
                      color: line.priceTier != 'retail'
                          ? (dark
                              ? PosTheme.accentViolet.withValues(alpha: 0.18)
                              : PosTheme.accentFaint)
                          : PosTheme.mutedSurfaceOf(context),
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(
                        color: line.priceTier != 'retail'
                            ? PosTheme.accentViolet.withValues(alpha: 0.45)
                            : PosTheme.borderOf(context),
                      ),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(
                          tierLabel,
                          style: TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w700,
                            color: line.priceTier != 'retail'
                                ? PosTheme.accentViolet
                                : PosTheme.inkOf(context),
                          ),
                        ),
                        const SizedBox(width: 2),
                        Icon(
                          Icons.keyboard_arrow_down_rounded,
                          size: 16,
                          color: PosTheme.mutedInkOf(context),
                        ),
                      ],
                    ),
                  ),
                ),
                const Spacer(),
                // >= 48 dp Quantity Stepper or Weight Editor
                if (line.item.isWeighable) ...[
                  SizedBox(
                    height: 44,
                    child: OutlinedButton.icon(
                      key: ValueKey('mobile-cart-weight-${line.item.id}'),
                      onPressed: () => a.onEditLineWeight(idx),
                      icon: const Icon(
                        Icons.scale_outlined,
                        size: 16,
                        color: PosTheme.accentViolet,
                      ),
                      label: Text(
                        '${line.qty.toStringAsFixed(3)} kg',
                        style: const TextStyle(
                          fontWeight: FontWeight.w800,
                          color: PosTheme.accentViolet,
                          fontFeatures: [FontFeature.tabularFigures()],
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 6),
                  _stepperButton(
                    context,
                    key: ValueKey('mobile-cart-remove-${line.item.id}'),
                    icon: Icons.close_rounded,
                    color: PosTheme.rose,
                    onTap: () => c.setLineQty(idx, 0),
                  ),
                ] else ...[
                  _stepperButton(
                    context,
                    key: ValueKey('mobile-cart-dec-${line.item.id}'),
                    icon: line.qty <= 1
                        ? Icons.delete_outline_rounded
                        : Icons.remove_rounded,
                    color: line.qty <= 1 ? PosTheme.rose : PosTheme.inkOf(context),
                    onTap: () {
                      final err = c.setLineQty(idx, line.qty - 1);
                      if (err != null) a.onToast(err, error: true);
                    },
                  ),
                  Container(
                    key: ValueKey('mobile-cart-qty-${line.item.id}'),
                    constraints: const BoxConstraints(minWidth: 38),
                    alignment: Alignment.center,
                    padding: const EdgeInsets.symmetric(horizontal: 6),
                    child: Text(
                      PosFormat.qty(line.qty),
                      style: TextStyle(
                        fontSize: 15,
                        fontWeight: FontWeight.w900,
                        color: PosTheme.inkOf(context),
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                  ),
                  _stepperButton(
                    context,
                    key: ValueKey('mobile-cart-inc-${line.item.id}'),
                    icon: Icons.add_rounded,
                    color: PosTheme.accentViolet,
                    highlighted: true,
                    onTap: () {
                      final err = c.setLineQty(idx, line.qty + 1);
                      if (err != null) a.onToast(err, error: true);
                    },
                  ),
                ],
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget _stepperButton(
    BuildContext context, {
    Key? key,
    required IconData icon,
    required Color color,
    bool highlighted = false,
    required VoidCallback onTap,
  }) {
    final dark = PosTheme.isDark(context);
    return Material(
      color: Colors.transparent,
      child: InkWell(
        key: key,
        onTap: onTap,
        borderRadius: BorderRadius.circular(12),
        child: Container(
          width: 48,
          height: 48,
          alignment: Alignment.center,
          decoration: BoxDecoration(
            color: highlighted
                ? (dark
                    ? PosTheme.accentViolet.withValues(alpha: 0.22)
                    : PosTheme.accentFaint)
                : PosTheme.mutedSurfaceOf(context),
            borderRadius: BorderRadius.circular(12),
            border: Border.all(
              color: highlighted
                  ? PosTheme.accentViolet.withValues(alpha: 0.4)
                  : PosTheme.borderOf(context),
            ),
          ),
          child: Icon(icon, size: 20, color: color),
        ),
      ),
    );
  }

  Widget _buildAdjustmentsCard(BuildContext context) {
    final activeBadges = <String>[
      if (c.manualDiscountPaise > 0)
        'Disc -${PosFormat.inr(c.manualDiscountPaise)}',
      if (c.appliedCoupon != null) 'Coupon ${c.appliedCoupon!.code}',
      if (c.loyaltyPointsApplied > 0) '${c.loyaltyPointsApplied} pts',
      if (c.shippingPaise > 0) 'Ship +${PosFormat.inr(c.shippingPaise)}',
      if (c.orderNotes.isNotEmpty) 'Note',
    ];

    return Container(
      decoration: BoxDecoration(
        color: PosTheme.surfaceOf(context),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: PosTheme.borderOf(context)),
      ),
      child: Column(
        children: [
          InkWell(
            key: const Key('mobile-cart-adjustments-toggle'),
            onTap: () =>
                setState(() => _adjustmentsExpanded = !_adjustmentsExpanded),
            borderRadius: BorderRadius.circular(16),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
              child: Row(
                children: [
                  const Icon(
                    Icons.tune_rounded,
                    size: 18,
                    color: PosTheme.accentViolet,
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'Discount, Coupon, Loyalty & Note',
                          style: TextStyle(
                            fontSize: 13,
                            fontWeight: FontWeight.w800,
                            color: PosTheme.inkOf(context),
                          ),
                        ),
                        if (activeBadges.isNotEmpty) ...[
                          const SizedBox(height: 2),
                          Text(
                            activeBadges.join(' · '),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              fontSize: 11.5,
                              fontWeight: FontWeight.w700,
                              color: PosTheme.emerald,
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                  Icon(
                    _adjustmentsExpanded
                        ? Icons.expand_less_rounded
                        : Icons.expand_more_rounded,
                    color: PosTheme.mutedInkOf(context),
                  ),
                ],
              ),
            ),
          ),
          if (_adjustmentsExpanded) ...[
            const Divider(height: 1),
            Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  // Discount & Shipping row
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    'Discount',
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: TextStyle(
                                      fontSize: 11.5,
                                      fontWeight: FontWeight.w700,
                                      color: PosTheme.mutedInkOf(context),
                                    ),
                                  ),
                                ),
                                InkWell(
                                  onTap: c.toggleDiscountMode,
                                  borderRadius: BorderRadius.circular(6),
                                  child: Padding(
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 4,
                                      vertical: 2,
                                    ),
                                    child: Text(
                                      c.discountMode == 'flat' ? '₹/%' : '%/₹',
                                      style: const TextStyle(
                                        fontSize: 11,
                                        fontWeight: FontWeight.w800,
                                        color: PosTheme.accentViolet,
                                      ),
                                    ),
                                  ),
                                ),
                              ],
                            ),
                            const SizedBox(height: 4),
                            TextField(
                              controller: c.discountCtrl,
                              enabled: c.session.user
                                  .canAny(const ['pos.discount', 'pos.sell']),
                              onChanged: (_) => c.notifyCartInputsChanged(),
                              keyboardType:
                                  const TextInputType.numberWithOptions(
                                decimal: true,
                              ),
                              decoration: InputDecoration(
                                prefixText:
                                    c.discountMode == 'flat' ? '₹ ' : '% ',
                                isDense: true,
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'Delivery / Shipping',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontSize: 11.5,
                                fontWeight: FontWeight.w700,
                                color: PosTheme.mutedInkOf(context),
                              ),
                            ),
                            const SizedBox(height: 4),
                            TextField(
                              key: const Key('mobile-cart-shipping-input'),
                              controller: c.shippingCtrl,
                              onChanged: (_) => c.notifyCartInputsChanged(),
                              keyboardType:
                                  const TextInputType.numberWithOptions(
                                decimal: true,
                              ),
                              decoration: const InputDecoration(
                                prefixText: '₹ ',
                                isDense: true,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),

                  // Coupon / Promo Code
                  Text(
                    'PROMO COUPON',
                    style: TextStyle(
                      fontSize: 10,
                      fontWeight: FontWeight.w800,
                      letterSpacing: 0.6,
                      color: PosTheme.mutedInkOf(context),
                    ),
                  ),
                  const SizedBox(height: 4),
                  if (c.appliedCoupon != null)
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 12,
                        vertical: 10,
                      ),
                      decoration: BoxDecoration(
                        color: PosTheme.emeraldBg,
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: PosTheme.emeraldBorder),
                      ),
                      child: Row(
                        children: [
                          const Icon(
                            Icons.local_offer_rounded,
                            size: 16,
                            color: PosTheme.emerald,
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              '${c.appliedCoupon!.code} (-${PosFormat.inr(c.appliedCoupon!.discountPaise)})',
                              style: const TextStyle(
                                fontSize: 12.5,
                                fontWeight: FontWeight.w800,
                                color: PosTheme.emerald,
                              ),
                            ),
                          ),
                          IconButton(
                            constraints: const BoxConstraints(
                              minWidth: 40,
                              minHeight: 40,
                            ),
                            onPressed: c.removeCoupon,
                            icon: const Icon(
                              Icons.close_rounded,
                              size: 18,
                              color: PosTheme.emerald,
                            ),
                          ),
                        ],
                      ),
                    )
                  else
                    Row(
                      children: [
                        Expanded(
                          child: TextField(
                            controller: c.promoCtrl,
                            textCapitalization: TextCapitalization.characters,
                            onSubmitted: (_) => a.onApplyPromoCode(),
                            decoration: const InputDecoration(
                              hintText: 'Enter promo code',
                              isDense: true,
                            ),
                          ),
                        ),
                        const SizedBox(width: 8),
                        SizedBox(
                          height: 48,
                          child: ElevatedButton(
                            onPressed:
                                c.validatingPromo ? null : a.onApplyPromoCode,
                            child: Text(c.validatingPromo ? '...' : 'Apply'),
                          ),
                        ),
                      ],
                    ),

                  const SizedBox(height: 12),

                  // Loyalty Points
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          'Loyalty Points (${c.customer?.loyaltyPoints ?? 0} avail)',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w700,
                            color: PosTheme.mutedInkOf(context),
                          ),
                        ),
                      ),
                      SizedBox(
                        width: 64,
                        child: TextField(
                          controller: c.loyaltyCtrl,
                          keyboardType: TextInputType.number,
                          textAlign: TextAlign.center,
                          decoration: const InputDecoration(isDense: true),
                        ),
                      ),
                      const SizedBox(width: 6),
                      SizedBox(
                        height: 44,
                        child: ElevatedButton(
                          onPressed: () => a.onApplyLoyaltyPoints(max: false),
                          style: ElevatedButton.styleFrom(
                            padding: const EdgeInsets.symmetric(horizontal: 12),
                          ),
                          child: const Text('Apply'),
                        ),
                      ),
                    ],
                  ),

                  const SizedBox(height: 12),

                  // Order Note
                  TextField(
                    key: const Key('mobile-cart-order-notes'),
                    controller: c.orderNotesCtrl,
                    onChanged: (_) => c.notifyCartInputsChanged(),
                    maxLines: 2,
                    decoration: const InputDecoration(
                      labelText: 'Order Note (Optional)',
                      hintText: 'Delivery instructions or bill note...',
                      isDense: true,
                    ),
                  ),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildTotalsSummaryCard(BuildContext context, CartTotals totals) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: PosTheme.surfaceOf(context),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: PosTheme.borderOf(context)),
      ),
      child: Column(
        children: [
          _summaryRow(context, 'Subtotal', PosFormat.inr(totals.subtotalPaise)),
          if (totals.promoDiscountPaise > 0)
            _summaryRow(
              context,
              'Auto Promo',
              '-${PosFormat.inr(totals.promoDiscountPaise)}',
              accent: PosTheme.emerald,
            ),
          if (totals.totalDiscountPaise - totals.promoDiscountPaise > 0)
            _summaryRow(
              context,
              'Discount',
              '-${PosFormat.inr(totals.totalDiscountPaise - totals.promoDiscountPaise)}',
              accent: PosTheme.emerald,
            ),
          if (totals.taxEnabled || totals.taxPaise > 0 || totals.cessPaise > 0) ...[
            if (totals.taxScope == 'global' && totals.taxBreakdown.isNotEmpty)
              for (final line in totals.taxBreakdown)
                _summaryRow(
                  context,
                  '${line.name} (${line.formattedRatePercent}%) · Global',
                  PosFormat.inr(line.amountPaise),
                )
            else ...[
              _summaryRow(
                context,
                totals.taxScope == 'global' ? 'Tax (Global)' : 'Tax (GST)',
                PosFormat.inr(totals.taxPaise),
              ),
              if (totals.cessPaise > 0)
                _summaryRow(context, 'GST Cess', PosFormat.inr(totals.cessPaise)),
            ],
          ],
          if (totals.shippingPaise > 0)
            _summaryRow(
              context,
              'Delivery / Shipping',
              PosFormat.inr(totals.shippingPaise),
            ),
          if (totals.roundOffPaise != 0)
            _summaryRow(
              context,
              'Round Off',
              '${totals.roundOffPaise > 0 ? '+' : ''}${PosFormat.inr(totals.roundOffPaise)}',
            ),
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 8),
            child: Divider(height: 1, color: PosTheme.borderOf(context)),
          ),
          Row(
            children: [
              Expanded(
                child: Text(
                  'Grand Total',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w800,
                    color: PosTheme.inkOf(context),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Flexible(
                flex: 0,
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  alignment: Alignment.centerRight,
                  child: Text(
                    PosFormat.inr(totals.grandTotalPaise),
                    key: const Key('mobile-cart-grand-total'),
                    style: TextStyle(
                      fontSize: 19,
                      fontWeight: FontWeight.w900,
                      color: PosTheme.inkOf(context),
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
                  ),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _summaryRow(
    BuildContext context,
    String label,
    String value, {
    Color? accent,
  }) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(
        children: [
          Expanded(
            child: Text(
              label,
              style: TextStyle(
                fontSize: 12.5,
                color: PosTheme.mutedInkOf(context),
              ),
            ),
          ),
          Text(
            value,
            style: TextStyle(
              fontSize: 13,
              fontWeight: FontWeight.w700,
              color: accent ?? PosTheme.inkOf(context),
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
        ],
      ),
    );
  }

  Widget _balanceChip(
    BuildContext context,
    String label,
    String val,
    Color color,
  ) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: PosTheme.mutedSurfaceOf(context),
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: PosTheme.borderOf(context)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(
            '$label: ',
            style: TextStyle(
              fontSize: 10.5,
              fontWeight: FontWeight.w600,
              color: PosTheme.mutedInkOf(context),
            ),
          ),
          Text(
            val,
            style: TextStyle(
              fontSize: 10.5,
              fontWeight: FontWeight.w800,
              color: color,
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
        ],
      ),
    );
  }
}
