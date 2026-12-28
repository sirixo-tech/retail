import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:uuid/uuid.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/theme.dart';
import '../../core/user_toast.dart';
import '../../state/app_state.dart';
import '../../widgets/common_widgets.dart';
import '../../widgets/taza_animations.dart';
import '../cart/cart_checkout_screen.dart';
import '../profile/profile_screen.dart';

/// Screen 12 (Reference Image 12): Completed / Past Order Detail & Delivery Rating.
/// - For delivered orders: Mint `"Delivered!"` banner, interactive `"Rate your delivery"`
///   card, signed Invoice PDF download, itemized summary + Return CTA, and `"Reorder All"`.
/// - For cancelled / rejected / failed orders (F-28): Dedicated status banner WITHOUT
///   active Rating or Return CTAs.
class DeliveredOrderDetailScreen extends StatefulWidget {
  const DeliveredOrderDetailScreen({
    super.key,
    required this.order,
  });

  final OrderSummary order;

  @override
  State<DeliveredOrderDetailScreen> createState() =>
      _DeliveredOrderDetailScreenState();
}

class _DeliveredOrderDetailScreenState
    extends State<DeliveredOrderDetailScreen> {
  static const Uuid _uuid = Uuid();
  int _rating = 0;
  final Set<String> _selectedTags = {};
  bool _submittingFeedback = false;
  bool _feedbackSubmitted = false;
  String? _feedbackIdempotencyKey;

  static const _feedbackTags = [
    'On time',
    'Fresh items',
    'Polite rider',
    'Neat packing',
  ];

  Future<void> _submitRating() async {
    if (_rating <= 0 || _submittingFeedback) return;
    _feedbackIdempotencyKey ??= _uuid.v4();
    setState(() => _submittingFeedback = true);
    try {
      final state = AppStateScope.of(context);
      await state.api.submitDeliveryFeedback(
        storeSlug: widget.order.storeSlug,
        orderId: widget.order.id,
        rating: _rating,
        tags: _selectedTags.toList(),
        idempotencyKey: _feedbackIdempotencyKey,
      );
      if (!mounted) return;
      HapticFeedback.mediumImpact();
      setState(() {
        _feedbackSubmitted = true;
        _submittingFeedback = false;
        _feedbackIdempotencyKey = null;
      });
      UserToast.success('Thank you for rating your delivery!');
    } catch (e) {
      if (!mounted) return;
      setState(() => _submittingFeedback = false);
      UserToast.error(e.toString());
    }
  }

  Future<void> _openInvoice(OrderSummary order) async {
    final url = order.invoiceUrl?.trim();
    if (url == null || url.isEmpty) {
      UserToast.info('Invoice PDF will be available once billed.');
      return;
    }
    final uri = Uri.tryParse(url);
    if (uri != null && await canLaunchUrl(uri)) {
      await launchUrl(uri, mode: LaunchMode.externalApplication);
    } else {
      UserToast.info('Invoice link ready: $url');
    }
  }

  Future<void> _reorderAll() async {
    final state = AppStateScope.of(context);
    final order = widget.order;
    if (order.lines.isEmpty) {
      UserToast.info('No item lines available to reorder.');
      return;
    }

    final store = state.resolveStore(
      slug: order.storeSlug,
      name: order.storeName,
      id: order.storeId,
      logoUrl: order.storeLogoUrl,
    );

    if (state.wouldConflictStore(store.slug)) {
      final confirmed = await showStoreSwitchDialog(
        context,
        currentStoreName: state.cartStore?.name ?? 'another store',
        newStoreName: store.name,
      );
      if (!confirmed || !mounted) return;
      state.clearCart();
    }

    List<ProductItem>? storeCatalog;
    if (state.activeStore?.slug != store.slug ||
        state.activeStoreItems.isEmpty) {
      try {
        final page = await state.api.fetchStoreItemsPage(
          store.slug,
          storeName: store.name,
          perPage: 100,
        );
        storeCatalog = page.items;
      } catch (_) {}
    }

    var addedCount = 0;
    var skippedCount = 0;
    for (final line in order.lines) {
      final resolved = state.resolveLiveProductForReorder(
        line,
        store,
        storeCatalog: storeCatalog,
      );
      if (resolved == null || resolved.isOutOfStock) {
        skippedCount++;
        continue;
      }
      state.addToCart(
        resolved,
        store,
        qty: line.qty.ceil().clamp(1, 99),
        forceSwitch: true,
      );
      addedCount++;
    }

    if (!mounted) return;
    if (addedCount == 0) {
      UserToast.warning(
        'None of the items from this order are currently available in ${store.name}.',
      );
      return;
    }
    if (skippedCount > 0) {
      UserToast.info(
        'Added $addedCount ${addedCount == 1 ? 'item' : 'items'} ($skippedCount unavailable)',
      );
    } else {
      UserToast.success(
        'Added $addedCount ${addedCount == 1 ? 'item' : 'items'} to your cart',
      );
    }
    Navigator.of(context).push(
      TazaPageRoute<void>(
        builder: (_) => const CartCheckoutScreen(isStandalone: true),
      ),
    );
  }

  Future<void> _openReturnSheet() async {
    final state = AppStateScope.of(context);
    final submitted = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _ReturnRequestSheet(
        state: state,
        order: widget.order,
      ),
    );
    if (submitted == true && mounted) {
      await state.refreshOrders();
    }
  }

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final order = widget.order;
    final itemsSubtotalPaise = order.lines.isNotEmpty
        ? order.lines.fold<int>(0, (s, l) => s + l.totalPaise)
        : order.subtotalPaise;
    final isCancelledOrFailed = order.isCancelledOrFailed;
    final hasSignedInvoice =
        order.invoiceUrl != null && order.invoiceUrl!.trim().isNotEmpty;

    return Scaffold(
      backgroundColor: taza.canvas,
      appBar: AppBar(
        backgroundColor: taza.surface,
        elevation: 0,
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(1),
          child: Divider(height: 1, color: taza.border),
        ),
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'Order #${order.number}',
              style: TazaType.price(size: 16.5, color: taza.ink),
            ),
            Text(
              [
                order.displayStatus,
                formatOrderDate(order.deliveredAt ?? order.createdAt),
              ].where((s) => s.isNotEmpty).join(' · '),
              style: TextStyle(
                fontSize: 12,
                color: taza.inkMuted,
                fontWeight: FontWeight.w500,
              ),
            ),
          ],
        ),
        actions: [
          TextButton(
            key: const Key('delivered_need_help_btn'),
            onPressed: () => showStoreSupportSheet(
              context,
              storeSlug: order.storeSlug,
              initialOrderNumber: order.number,
              initialSubject: 'Help with Order #${order.number}',
            ),
            child: Text(
              'Need help?',
              style: TextStyle(
                fontFamily: AppTheme.fontFamily,
                fontWeight: FontWeight.w700,
                fontSize: 13.5,
                color: taza.isDark ? taza.brand : taza.cocoa,
              ),
            ),
          ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 112),
        children: [
          if (isCancelledOrFailed)
            Container(
              key: const Key('cancelled_order_banner'),
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: taza.dealRed.withValues(alpha: 0.09),
                borderRadius: BorderRadius.circular(16),
                border: Border.all(
                  color: taza.dealRed.withValues(alpha: 0.35),
                  width: 1.2,
                ),
              ),
              child: Row(
                children: [
                  Container(
                    width: 44,
                    height: 44,
                    decoration: BoxDecoration(
                      color: taza.surface,
                      shape: BoxShape.circle,
                      border: Border.all(
                        color: taza.dealRed.withValues(alpha: 0.45),
                        width: 1.4,
                      ),
                    ),
                    child: Icon(
                      Icons.cancel_outlined,
                      color: taza.dealRed,
                      size: 24,
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          order.displayStatus,
                          style: TazaType.sectionTitle(size: 16, color: taza.ink),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          'This order from ${order.storeName} was not delivered. If paid online, any eligible refund is processed automatically.',
                          style: TextStyle(
                            fontSize: 12.5,
                            color: taza.inkMuted,
                            fontWeight: FontWeight.w500,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            )
          else
            // Mint-bordered "Delivered!" Celebration Banner
            Container(
              key: const Key('delivered_order_banner'),
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: taza.mintBg,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: taza.mintBorder, width: 1.2),
              ),
              child: Row(
                children: [
                  Container(
                    width: 44,
                    height: 44,
                    decoration: BoxDecoration(
                      color: taza.surface,
                      shape: BoxShape.circle,
                      border: Border.all(color: taza.mintBorder, width: 1.4),
                    ),
                    child: Icon(
                      Icons.check_circle_rounded,
                      color: taza.ink,
                      size: 24,
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'Delivered!',
                          style: TazaType.sectionTitle(size: 16, color: taza.ink),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          order.driverName != null && order.driverName!.isNotEmpty
                              ? 'Delivered by ${order.driverName} from ${order.storeName}'
                              : 'Order fulfilled by ${order.storeName}',
                          style: TextStyle(
                            fontSize: 12.5,
                            color: taza.mintText,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),

          if (!isCancelledOrFailed) ...[
            const SizedBox(height: 16),

            // Interactive "Rate your delivery" Card
            Container(
              key: const Key('delivered_rating_card'),
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: taza.surface,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: taza.border),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Rate your delivery',
                    style: TazaType.sectionTitle(size: 16.5, color: taza.ink),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    'How was the freshness and rider experience?',
                    style: TextStyle(fontSize: 12.5, color: taza.inkMuted),
                  ),
                  const SizedBox(height: 14),
                  Row(
                    children: List.generate(5, (index) {
                      final star = index + 1;
                      final filled = star <= _rating;
                      return Padding(
                        padding: const EdgeInsets.only(right: 10),
                        child: InkWell(
                          key: Key('delivery_star_$star'),
                          onTap: _feedbackSubmitted
                              ? null
                              : () {
                                  HapticFeedback.selectionClick();
                                  setState(() {
                                    _rating = star;
                                    _feedbackIdempotencyKey = null;
                                  });
                                },
                          borderRadius: BorderRadius.circular(12),
                          child: AnimatedContainer(
                            duration: const Duration(milliseconds: 180),
                            width: 44,
                            height: 44,
                            decoration: BoxDecoration(
                              color: filled ? taza.peachSoft : taza.highlightTile,
                              borderRadius: BorderRadius.circular(12),
                              border: Border.all(
                                color: filled
                                    ? taza.brand.withValues(alpha: 0.45)
                                    : taza.border,
                              ),
                            ),
                            child: Icon(
                              filled
                                  ? Icons.star_rounded
                                  : Icons.star_border_rounded,
                              color: filled
                                  ? (taza.isDark ? taza.brand : taza.cocoa)
                                  : taza.inkMuted,
                              size: 24,
                            ),
                          ),
                        ),
                      );
                    }),
                  ),
                  const SizedBox(height: 14),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: _feedbackTags.map((tag) {
                      final selected = _selectedTags.contains(tag);
                      return GestureDetector(
                        key: Key('feedback_tag_$tag'),
                        onTap: _feedbackSubmitted
                            ? null
                            : () {
                                HapticFeedback.selectionClick();
                                setState(() {
                                  if (selected) {
                                    _selectedTags.remove(tag);
                                  } else {
                                    _selectedTags.add(tag);
                                  }
                                  _feedbackIdempotencyKey = null;
                                });
                              },
                        child: AnimatedContainer(
                          duration: const Duration(milliseconds: 180),
                          padding: const EdgeInsets.symmetric(
                            horizontal: 14,
                            vertical: 9,
                          ),
                          decoration: BoxDecoration(
                            color: selected ? taza.peachSoft : taza.surface,
                            borderRadius: BorderRadius.circular(99),
                            border: Border.all(
                              color: selected ? taza.brand : taza.border,
                              width: selected ? 1.4 : 1,
                            ),
                          ),
                          child: Text(
                            tag,
                            style: TextStyle(
                              fontFamily: AppTheme.fontFamily,
                              fontSize: 12.5,
                              fontWeight:
                                  selected ? FontWeight.w700 : FontWeight.w500,
                              color: selected
                                  ? (taza.isDark ? taza.brand : taza.cocoa)
                                  : taza.ink,
                            ),
                          ),
                        ),
                      );
                    }).toList(),
                  ),
                  const SizedBox(height: 14),
                  if (_feedbackSubmitted)
                    Container(
                      key: const Key('feedback_submitted_badge'),
                      width: double.infinity,
                      padding: const EdgeInsets.symmetric(
                        horizontal: 12,
                        vertical: 10,
                      ),
                      decoration: BoxDecoration(
                        color: taza.mintBg,
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: taza.mintBorder),
                      ),
                      child: Row(
                        children: [
                          Icon(
                            Icons.check_circle_rounded,
                            color: taza.mintText,
                            size: 18,
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              'Rated $_rating/5 · Thanks for your feedback!',
                              style: TazaType.badge(
                                size: 12.5,
                                color: taza.mintText,
                                weight: FontWeight.w700,
                              ),
                            ),
                          ),
                        ],
                      ),
                    )
                  else if (_rating > 0)
                    SizedBox(
                      width: double.infinity,
                      height: 44,
                      child: FilledButton(
                        key: const Key('submit_delivery_rating_btn'),
                        onPressed: _submittingFeedback ? null : _submitRating,
                        child: _submittingFeedback
                            ? const SizedBox(
                                width: 18,
                                height: 18,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2.2,
                                  color: Colors.white,
                                ),
                              )
                            : const Text('Submit Rating'),
                      ),
                    ),
                ],
              ),
            ),
          ],

          const SizedBox(height: 16),

          // Items Card
          Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: taza.surface,
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: taza.border),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        isCancelledOrFailed
                            ? '${order.itemCount} ${order.itemCount == 1 ? 'Item' : 'Items'} in Order'
                            : '${order.itemCount} ${order.itemCount == 1 ? 'Item' : 'Items'} Delivered',
                        style: TazaType.sectionTitle(size: 16, color: taza.ink),
                      ),
                    ),
                    Text(
                      '${formatPaise(order.totalPaise)} ${order.isPaid ? 'Paid' : ''}'
                          .trim(),
                      style: TazaType.price(size: 15, color: taza.ink),
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                Divider(height: 1, color: taza.border),
                const SizedBox(height: 12),
                if (order.lines.isEmpty)
                  Text(
                    'Itemized summary for ${order.storeName}',
                    style: TextStyle(fontSize: 13, color: taza.inkMuted),
                  )
                else
                  ...order.lines.map(
                    (line) => Padding(
                      padding: const EdgeInsets.only(bottom: 12),
                      child: Row(
                        children: [
                          NetworkProductImage(
                            imageUrl: line.imageUrl,
                            width: 48,
                            height: 48,
                            padding: const EdgeInsets.all(4),
                            borderRadius: BorderRadius.circular(10),
                            backgroundColor: taza.pedestal,
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  line.name,
                                  maxLines: 2,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(
                                    fontWeight: FontWeight.w700,
                                    fontSize: 13.5,
                                    color: taza.ink,
                                  ),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  '${line.unitShort ?? 'Qty'} × ${line.qty == line.qty.roundToDouble() ? line.qty.round() : line.qty}',
                                  style: TazaType.unit(
                                    size: 12,
                                    color: taza.inkMuted,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          Text(
                            formatPaise(line.totalPaise),
                            style: TazaType.price(size: 14, color: taza.ink),
                          ),
                        ],
                      ),
                    ),
                  ),
                if (hasSignedInvoice) ...[
                  const SizedBox(height: 4),
                  Divider(height: 1, color: taza.border),
                  const SizedBox(height: 12),
                  SizedBox(
                    width: double.infinity,
                    child: OutlinedButton.icon(
                      key: const Key('delivered_invoice_pdf_btn'),
                      onPressed: () => _openInvoice(order),
                      icon: const Icon(Icons.receipt_long_outlined, size: 17),
                      label: const Text('Download Invoice PDF'),
                    ),
                  ),
                ],
                if (!isCancelledOrFailed) ...[
                  const SizedBox(height: 4),
                  if (!hasSignedInvoice) Divider(height: 1, color: taza.border),
                  const SizedBox(height: 12),
                  SizedBox(
                    width: double.infinity,
                    child: OutlinedButton.icon(
                      key: const Key('delivered_request_return_btn'),
                      onPressed: order.hasReturn ? null : _openReturnSheet,
                      icon: const Icon(
                        Icons.assignment_return_outlined,
                        size: 17,
                      ),
                      label: Text(
                        order.hasReturn
                            ? 'Return ${order.returnStatus!.toUpperCase()}'
                            : 'Request Return / Refund',
                      ),
                    ),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
      bottomNavigationBar: Container(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 16),
        decoration: BoxDecoration(
          color: taza.surface,
          border: Border(top: BorderSide(color: taza.border)),
        ),
        child: SafeArea(
          top: false,
          child: SizedBox(
            width: double.infinity,
            height: 52,
            child: FilledButton.icon(
              key: const Key('delivered_reorder_all_btn'),
              onPressed: _reorderAll,
              icon: const Icon(Icons.replay_rounded, size: 20),
              label: Text(
                'Reorder All (${formatPaise(itemsSubtotalPaise > 0 ? itemsSubtotalPaise : order.totalPaise)})',
                style: TazaType.price(size: 15, color: Colors.white),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Return Request sheet holding a stable `Idempotency-Key` across retries (F-16),
/// properly disposing its controller (F-53), and avoiding post-pop context crashes (F-38).
class _ReturnRequestSheet extends StatefulWidget {
  const _ReturnRequestSheet({
    required this.state,
    required this.order,
  });

  final AppState state;
  final OrderSummary order;

  @override
  State<_ReturnRequestSheet> createState() => _ReturnRequestSheetState();
}

class _ReturnRequestSheetState extends State<_ReturnRequestSheet> {
  static const Uuid _uuid = Uuid();
  static const List<String> _reasons = [
    'Damaged or defective item',
    'Missing item in bag',
    'Wrong item delivered',
    'Expired or quality concern',
  ];

  final TextEditingController _notesCtrl = TextEditingController();
  String _selectedReason = _reasons.first;
  String? _idempotencyKey;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _notesCtrl.addListener(_resetKey);
  }

  void _resetKey() {
    _idempotencyKey = null;
  }

  @override
  void dispose() {
    _notesCtrl.removeListener(_resetKey);
    _notesCtrl.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final returnLines = widget.order.lines
        .map(
          (l) => <String, dynamic>{
            if (l.id.isNotEmpty) 'order_line_id': l.id,
            if (l.storeItemId != null && l.storeItemId!.isNotEmpty)
              'store_item_id': l.storeItemId,
            'qty': l.qty > 0 ? l.qty : 1,
          },
        )
        .toList();
    if (returnLines.isEmpty) {
      UserToast.warning(
        'No itemized order lines available for a return request.',
      );
      return;
    }

    _idempotencyKey ??= _uuid.v4();
    setState(() => _busy = true);
    try {
      await widget.state.api.requestReturn(
        slug: widget.order.storeSlug,
        orderId: widget.order.id.isNotEmpty
            ? widget.order.id
            : widget.order.number,
        reason: _selectedReason,
        notes: _notesCtrl.text.trim(),
        items: returnLines,
        trackingToken: widget.order.trackingToken,
        idempotencyKey: _idempotencyKey,
      );
      _idempotencyKey = null;
      if (!mounted) return;
      UserToast.success('Return request submitted for ${widget.order.number}');
      Navigator.of(context).pop(true);
    } catch (e) {
      UserToast.error(e.toString());
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    return Container(
      key: const Key('return_request_sheet'),
      padding: EdgeInsets.fromLTRB(
        20,
        14,
        20,
        MediaQuery.of(context).viewInsets.bottom + 24,
      ),
      decoration: BoxDecoration(
        color: taza.surface,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Center(
            child: Container(
              width: 40,
              height: 4,
              decoration: BoxDecoration(
                color: taza.border,
                borderRadius: BorderRadius.circular(99),
              ),
            ),
          ),
          const SizedBox(height: 16),
          Text(
            'Request Return / Refund',
            style: TazaType.sectionTitle(size: 18, color: taza.ink),
          ),
          const SizedBox(height: 4),
          Text(
            'Order #${widget.order.number} · ${widget.order.storeName}',
            style: TextStyle(fontSize: 12.5, color: taza.inkMuted),
          ),
          const SizedBox(height: 14),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: _reasons.map((r) {
              final sel = _selectedReason == r;
              return ChoiceChip(
                label: Text(r, style: const TextStyle(fontSize: 12)),
                selected: sel,
                selectedColor: taza.peachSoft,
                side: BorderSide(color: sel ? taza.brand : taza.border),
                onSelected: (_) => setState(() {
                  _selectedReason = r;
                  _idempotencyKey = null;
                }),
              );
            }).toList(),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _notesCtrl,
            maxLines: 2,
            decoration: const InputDecoration(
              labelText: 'Additional note (optional)',
              hintText: 'Tell us what went wrong...',
            ),
          ),
          const SizedBox(height: 16),
          SizedBox(
            width: double.infinity,
            height: 50,
            child: FilledButton(
              key: const Key('return_submit_btn'),
              onPressed: _busy ? null : _submit,
              child: const Text('Submit Return Request'),
            ),
          ),
        ],
      ),
    );
  }
}
