import 'package:flutter/material.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/theme.dart';
import '../../core/user_toast.dart';
import '../../state/app_state.dart';
import '../../widgets/common_widgets.dart';

/// Crisp Subscribe & Save card rendered on subscribable Daily Essentials / Milk products
/// in both [ProductDetailScreen] and [InstamartProductSheet].
class ProductSubscribeCard extends StatelessWidget {
  const ProductSubscribeCard({
    super.key,
    required this.item,
    required this.store,
    this.compact = false,
  });

  final ProductItem item;
  final MarketplaceStore store;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    if (!item.isSubscribable) return const SizedBox.shrink();
    final taza = context.taza;
    final hasDiscount = item.subscriptionDiscountBps > 0;
    final pct = item.subscriptionDiscountPct;
    final pctLabel =
        pct.truncateToDouble() == pct ? '${pct.round()}%' : '${pct.toStringAsFixed(1)}%';

    return Container(
      key: const Key('product_subscribe_card'),
      padding: EdgeInsets.all(compact ? 11 : 14),
      decoration: BoxDecoration(
        color: taza.mintBg,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: taza.mintBorder),
      ),
      child: Row(
        children: [
          Container(
            width: compact ? 36 : 42,
            height: compact ? 36 : 42,
            decoration: BoxDecoration(
              color: taza.mintText.withValues(alpha: 0.14),
              borderRadius: BorderRadius.circular(10),
            ),
            child: Icon(
              Icons.autorenew_rounded,
              color: taza.mintText,
              size: compact ? 19 : 22,
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Wrap(
                  spacing: 6,
                  runSpacing: 3,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    Text(
                      hasDiscount ? 'Subscribe & Save $pctLabel' : 'Daily Subscription',
                      style: TextStyle(
                        fontFamily: AppTheme.fontFamily,
                        fontSize: compact ? 12.5 : 13.5,
                        fontWeight: FontWeight.w800,
                        color: taza.mintText,
                      ),
                    ),
                    if (hasDiscount)
                      TazaMintBadge(
                        label: formatPaise(item.subscriptionUnitPricePaise),
                        fontSize: 10,
                        padding: const EdgeInsets.symmetric(
                          horizontal: 6,
                          vertical: 2,
                        ),
                      ),
                  ],
                ),
                const SizedBox(height: 2),
                Text(
                  'Morning doorstep drop · Pause or skip anytime',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: compact ? 11 : 11.5,
                    color: taza.inkMuted,
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(width: 8),
          SizedBox(
            height: compact ? 34 : 38,
            child: FilledButton(
              key: const Key('product_subscribe_cta'),
              onPressed: () => showSubscribeAndSaveSheet(
                context,
                item: item,
                store: store,
              ),
              style: FilledButton.styleFrom(
                backgroundColor: taza.mintText,
                padding: EdgeInsets.symmetric(horizontal: compact ? 10 : 13),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(10),
                ),
              ),
              child: Text(
                'Subscribe',
                style: TextStyle(
                  fontSize: compact ? 11.5 : 12.5,
                  fontWeight: FontWeight.w800,
                  color: Colors.white,
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// Bottom sheet allowing shoppers to configure & create a recurring Daily Essentials /
/// Milk Subscription (`POST /public/stores/{slug}/subscriptions`).
Future<CustomerSubscription?> showSubscribeAndSaveSheet(
  BuildContext context, {
  required ProductItem item,
  required MarketplaceStore store,
}) {
  return showModalBottomSheet<CustomerSubscription>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    backgroundColor: Colors.transparent,
    builder: (ctx) => _SubscribeAndSaveSheet(item: item, store: store),
  );
}

class _SubscribeAndSaveSheet extends StatefulWidget {
  const _SubscribeAndSaveSheet({
    required this.item,
    required this.store,
  });

  final ProductItem item;
  final MarketplaceStore store;

  @override
  State<_SubscribeAndSaveSheet> createState() => _SubscribeAndSaveSheetState();
}

class _SubscribeAndSaveSheetState extends State<_SubscribeAndSaveSheet> {
  static const _morningSlots = ['05:30-07:00', '06:00-08:00', '07:00-09:00'];
  static const _freqLabels = <String, String>{
    'daily': 'Daily',
    'alternate_days': 'Alternate Days',
    'weekdays': 'Weekdays',
    'weekends': 'Weekends',
  };

  late String _frequency;
  int _qty = 1;
  String _slot = '06:00-08:00';
  late DateTime _startDate;
  bool _noRingDrop = true;
  bool _submitting = false;

  @override
  void initState() {
    super.initState();
    final allowed = widget.item.effectiveSubscriptionFrequencies;
    _frequency = allowed.isNotEmpty ? allowed.first : 'daily';
    final tomorrow = DateTime.now().add(const Duration(days: 1));
    _startDate = DateTime(tomorrow.year, tomorrow.month, tomorrow.day);
  }

  String _isoDate(DateTime d) {
    final y = d.year.toString().padLeft(4, '0');
    final m = d.month.toString().padLeft(2, '0');
    final day = d.day.toString().padLeft(2, '0');
    return '$y-$m-$day';
  }

  Future<void> _pickStartDate() async {
    final tomorrow = DateTime.now().add(const Duration(days: 1));
    final picked = await showDatePicker(
      context: context,
      initialDate: _startDate,
      firstDate: DateTime(tomorrow.year, tomorrow.month, tomorrow.day),
      lastDate: tomorrow.add(const Duration(days: 90)),
    );
    if (picked != null && mounted) {
      setState(() => _startDate = picked);
    }
  }

  Future<void> _submit() async {
    final state = AppStateScope.of(context);
    if (!state.isSignedIn) {
      UserToast.warning('Please sign in first to start a subscription.');
      return;
    }
    setState(() => _submitting = true);
    try {
      final addr = state.activeAddress;
      final sub = await state.api.createSubscription(
        widget.store.slug,
        storeItemId: widget.item.id,
        qty: _qty.toDouble(),
        frequency: _frequency,
        deliverySlot: _slot,
        startDate: _isoDate(_startDate),
        noRingDoorstepDrop: _noRingDrop,
        addressId: addr?.id,
        addressSnapshot: addr != null
            ? {
                'label': addr.label,
                'address': addr.formattedLine,
                'pincode': addr.pincode,
                'no_ring_doorstep_drop': _noRingDrop,
              }
            : null,
      );
      if (!mounted) return;
      UserToast.success(
        'Subscribed to ${widget.item.name} (${_freqLabels[_frequency] ?? _frequency})',
        title: 'Subscription Active',
      );
      Navigator.of(context).pop(sub);
    } catch (e) {
      if (!mounted) return;
      setState(() => _submitting = false);
      UserToast.error(e.toString());
    }
  }

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final freqs = widget.item.effectiveSubscriptionFrequencies
        .where((f) => _freqLabels.containsKey(f))
        .toList();
    final activeFreqs =
        freqs.isNotEmpty ? freqs : const ['daily', 'alternate_days', 'weekdays', 'weekends'];
    final unitPaise = widget.item.subscriptionUnitPricePaise;
    final totalPerDrop = unitPaise * _qty;

    return Material(
      key: const Key('subscribe_and_save_sheet'),
      color: taza.surface,
      borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
      clipBehavior: Clip.antiAlias,
      child: Padding(
        padding: EdgeInsets.fromLTRB(
          18,
          12,
          18,
          MediaQuery.of(context).viewInsets.bottom + 18,
        ),
        child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Center(
              child: Container(
                width: 40,
                height: 4,
                decoration: BoxDecoration(
                  color: taza.border,
                  borderRadius: BorderRadius.circular(999),
                ),
              ),
            ),
            const SizedBox(height: 14),
            Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Subscribe & Save',
                        style: TazaType.sectionTitle(size: 18, color: taza.ink),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        '${widget.item.name} · ${formatPaise(unitPaise)} / delivery',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(fontSize: 12.5, color: taza.inkMuted),
                      ),
                    ],
                  ),
                ),
                IconButton(
                  onPressed: () => Navigator.of(context).pop(),
                  icon: Icon(Icons.close_rounded, color: taza.inkMuted),
                ),
              ],
            ),
            const SizedBox(height: 14),

            // Frequency selector
            Text(
              'DELIVERY FREQUENCY',
              style: TazaType.badge(size: 10.5, color: taza.inkMuted),
            ),
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: activeFreqs.map((f) {
                final selected = _frequency == f;
                return ChoiceChip(
                  key: Key('subscribe_freq_$f'),
                  label: Text(_freqLabels[f] ?? f),
                  selected: selected,
                  onSelected: (_) => setState(() => _frequency = f),
                  selectedColor: taza.mintBg,
                  labelStyle: TextStyle(
                    fontWeight: FontWeight.w700,
                    fontSize: 12.5,
                    color: selected ? taza.mintText : taza.ink,
                  ),
                );
              }).toList(),
            ),
            const SizedBox(height: 14),

            // Quantity per drop
            Row(
              children: [
                Expanded(
                  child: Text(
                    'Quantity per delivery',
                    style: TextStyle(
                      fontWeight: FontWeight.w700,
                      fontSize: 13.5,
                      color: taza.ink,
                    ),
                  ),
                ),
                IconButton(
                  key: const Key('subscribe_qty_dec'),
                  onPressed: _qty > 1 ? () => setState(() => _qty--) : null,
                  icon: const Icon(Icons.remove_circle_outline_rounded),
                ),
                Text(
                  '$_qty',
                  key: const Key('subscribe_qty_val'),
                  style: TazaType.price(size: 16, color: taza.ink),
                ),
                IconButton(
                  key: const Key('subscribe_qty_inc'),
                  onPressed: _qty < 20 ? () => setState(() => _qty++) : null,
                  icon: const Icon(Icons.add_circle_outline_rounded),
                ),
              ],
            ),
            const SizedBox(height: 10),

            // Morning Slot selector
            Text(
              'MORNING DELIVERY SLOT',
              style: TazaType.badge(size: 10.5, color: taza.inkMuted),
            ),
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: _morningSlots.map((slot) {
                final selected = _slot == slot;
                return ChoiceChip(
                  key: Key('subscribe_slot_$slot'),
                  label: Text(slot),
                  selected: selected,
                  onSelected: (_) => setState(() => _slot = slot),
                  selectedColor: taza.peachSoft,
                  labelStyle: TextStyle(
                    fontWeight: FontWeight.w700,
                    fontSize: 12,
                    color: selected ? taza.brand : taza.ink,
                  ),
                );
              }).toList(),
            ),
            const SizedBox(height: 12),

            // Start Date picker row
            InkWell(
              key: const Key('subscribe_start_date_row'),
              onTap: _pickStartDate,
              borderRadius: BorderRadius.circular(12),
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 11),
                decoration: BoxDecoration(
                  color: taza.canvas,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: taza.border),
                ),
                child: Row(
                  children: [
                    Icon(Icons.calendar_today_outlined, size: 17, color: taza.brand),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        'Start Date',
                        style: TextStyle(
                          fontWeight: FontWeight.w700,
                          fontSize: 13,
                          color: taza.ink,
                        ),
                      ),
                    ),
                    Text(
                      _isoDate(_startDate),
                      style: TazaType.price(size: 13.5, color: taza.brand),
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 8),

            // No-Ring Doorstep Drop toggle
            SwitchListTile.adaptive(
              key: const Key('subscribe_no_ring_switch'),
              contentPadding: EdgeInsets.zero,
              activeTrackColor: taza.mintText,
              value: _noRingDrop,
              onChanged: (v) => setState(() => _noRingDrop = v),
              title: Text(
                'No-Ring Doorstep Drop',
                style: TextStyle(
                  fontWeight: FontWeight.w700,
                  fontSize: 13.5,
                  color: taza.ink,
                ),
              ),
              subtitle: Text(
                'Quietly leave at your doorstep before you wake up',
                style: TextStyle(fontSize: 11.5, color: taza.inkMuted),
              ),
            ),
            const SizedBox(height: 12),

            SizedBox(
              height: 50,
              child: FilledButton(
                key: const Key('subscribe_confirm_btn'),
                onPressed: _submitting ? null : _submit,
                style: FilledButton.styleFrom(
                  backgroundColor: taza.brand,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(14),
                  ),
                ),
                child: _submitting
                    ? const SizedBox(
                        width: 20,
                        height: 20,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: Colors.white,
                        ),
                      )
                    : Text(
                        'Start Subscription · ${formatPaise(totalPerDrop)}/drop',
                        style: const TextStyle(
                          fontWeight: FontWeight.w800,
                          fontSize: 14.5,
                          color: Colors.white,
                        ),
                      ),
              ),
            ),
          ],
        ),
      ),
      ),
    );
  }
}

/// Live Verified Product Reviews section rendered inside both [ProductDetailScreen]
/// and [InstamartProductSheet] with aggregate ★ rating, review count, Verified Buyer
/// badge, merchant reply, and "Write a Review" bottom sheet!
class ProductReviewsSection extends StatefulWidget {
  const ProductReviewsSection({
    super.key,
    required this.store,
    required this.item,
    this.compact = false,
    this.initiallyExpanded = false,
    this.onSummaryUpdated,
  });

  final MarketplaceStore store;
  final ProductItem item;
  final bool compact;
  final bool initiallyExpanded;
  final void Function(double avgRating, int reviewCount)? onSummaryUpdated;

  @override
  State<ProductReviewsSection> createState() => _ProductReviewsSectionState();
}

class _ProductReviewsSectionState extends State<ProductReviewsSection> {
  ProductReviewsPage? _page;
  bool _loading = false;
  late bool _expanded;
  String? _loadedKey;

  @override
  void initState() {
    super.initState();
    _expanded = widget.initiallyExpanded;
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final key = '${widget.store.slug}:${widget.item.id}';
    if (_loadedKey != key) {
      _loadedKey = key;
      _loadReviews(notifyStart: false);
    }
  }

  @override
  void didUpdateWidget(covariant ProductReviewsSection oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.item.id != widget.item.id ||
        oldWidget.store.slug != widget.store.slug) {
      _loadedKey = '${widget.store.slug}:${widget.item.id}';
      _loadReviews();
    }
  }

  Future<void> _loadReviews({bool notifyStart = true}) async {
    final state = AppStateScope.of(context);
    if (notifyStart) {
      setState(() => _loading = true);
    } else {
      _loading = true;
    }
    try {
      final page = await state.api.fetchProductReviews(
        widget.store.slug,
        widget.item.id,
      );
      if (!mounted) return;
      setState(() {
        _page = page;
        _loading = false;
      });
      widget.onSummaryUpdated?.call(page.avgRating, page.reviewCount);
    } catch (_) {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _openWriteReview() async {
    final state = AppStateScope.of(context);
    if (!state.isSignedIn) {
      UserToast.warning('Please sign in to write a product review.');
      return;
    }
    final submitted = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _WriteReviewSheet(
        storeSlug: widget.store.slug,
        item: widget.item,
      ),
    );
    if (submitted == true && mounted) {
      setState(() => _expanded = true);
      await _loadReviews();
    }
  }

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final avgRating = _page != null && _page!.reviewCount > 0
        ? _page!.avgRating
        : (widget.item.rating ?? 0.0);
    final count = _page != null ? _page!.reviewCount : (widget.item.reviewCount ?? 0);
    final reviews = _page?.reviews ?? const <ProductReviewItem>[];

    return Material(
      key: const Key('product_reviews_section'),
      color: taza.surface,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(14),
        side: BorderSide(color: taza.border),
      ),
      clipBehavior: Clip.antiAlias,
      child: Padding(
        padding: EdgeInsets.all(widget.compact ? 12 : 14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Expanded(
                  child: InkWell(
                    key: const Key('product_reviews_toggle'),
                    onTap: () => setState(() => _expanded = !_expanded),
                    borderRadius: BorderRadius.circular(10),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(vertical: 4),
                      child: Row(
                        children: [
                          Icon(
                            count > 0
                                ? Icons.star_rounded
                                : Icons.rate_review_outlined,
                            color: count > 0
                                ? TazaColors.warmGold
                                : taza.inkMuted,
                            size: 20,
                          ),
                          const SizedBox(width: 6),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  'Ratings & Reviews',
                                  style: TextStyle(
                                    fontFamily: AppTheme.fontFamily,
                                    fontSize: widget.compact ? 13.5 : 15,
                                    fontWeight: FontWeight.w800,
                                    color: taza.ink,
                                  ),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  count > 0
                                      ? '★ ${avgRating.toStringAsFixed(1)} · $count verified review${count == 1 ? '' : 's'}'
                                      : 'No reviews yet · Be the first to rate',
                                  style: TextStyle(
                                    fontSize: 12,
                                    fontWeight: FontWeight.w600,
                                    color: taza.inkMuted,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          Icon(
                            _expanded
                                ? Icons.keyboard_arrow_up_rounded
                                : Icons.keyboard_arrow_down_rounded,
                            color: taza.inkMuted,
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 4),
                TextButton.icon(
                  key: const Key('write_review_btn'),
                  onPressed: _openWriteReview,
                  icon: Icon(
                    Icons.rate_review_outlined,
                    size: 15,
                    color: taza.brand,
                  ),
                  label: Text(
                    'Write a Review',
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w700,
                      color: taza.brand,
                    ),
                  ),
                  style: TextButton.styleFrom(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 8,
                      vertical: 4,
                    ),
                    minimumSize: Size.zero,
                    tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                  ),
                ),
              ],
            ),
            if (_expanded) ...[
              const SizedBox(height: 10),
              Divider(height: 1, color: taza.border),
              const SizedBox(height: 10),
              if (_loading && reviews.isEmpty)
                const Padding(
                  padding: EdgeInsets.symmetric(vertical: 14),
                  child: Center(
                    child: SizedBox(
                      width: 20,
                      height: 20,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    ),
                  ),
                )
              else if (reviews.isEmpty)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 8),
                  child: Text(
                    'No shopper reviews yet. Share your experience with this product!',
                    style: TextStyle(fontSize: 12.5, color: taza.inkMuted),
                  ),
                )
              else
                Column(
                  children: [
                    for (var i = 0; i < reviews.length; i++) ...[
                      if (i > 0) Divider(height: 16, color: taza.border),
                      _buildReviewTile(context, reviews[i]),
                    ],
                  ],
                ),
            ],
          ],
        ),
      ),
    );
  }

  Widget _buildReviewTile(BuildContext context, ProductReviewItem r) {
    final taza = context.taza;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            TazaMintBadge(
              icon: Icons.star_rounded,
              label: '${r.rating}',
              fontSize: 10.5,
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                r.reviewerName,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w700,
                  color: taza.ink,
                ),
              ),
            ),
            if (r.isVerifiedPurchase)
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                decoration: BoxDecoration(
                  color: taza.mintBg,
                  borderRadius: BorderRadius.circular(999),
                  border: Border.all(color: taza.mintBorder),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(Icons.verified_rounded, size: 11, color: taza.mintText),
                    const SizedBox(width: 3),
                    Text(
                      'Verified Buyer',
                      style: TextStyle(
                        fontSize: 10,
                        fontWeight: FontWeight.w800,
                        color: taza.mintText,
                      ),
                    ),
                  ],
                ),
              ),
          ],
        ),
        if (r.title != null && r.title!.trim().isNotEmpty) ...[
          const SizedBox(height: 5),
          Text(
            r.title!.trim(),
            style: TextStyle(
              fontSize: 13,
              fontWeight: FontWeight.w700,
              color: taza.ink,
            ),
          ),
        ],
        if (r.body != null && r.body!.trim().isNotEmpty) ...[
          const SizedBox(height: 3),
          Text(
            r.body!.trim(),
            style: TextStyle(
              fontSize: 12.5,
              color: taza.inkMuted,
              height: 1.38,
            ),
          ),
        ],
        if (r.merchantReply != null && r.merchantReply!.trim().isNotEmpty) ...[
          const SizedBox(height: 8),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(
              color: taza.peachSoft.withValues(alpha: 0.65),
              borderRadius: BorderRadius.circular(10),
              border: Border.all(color: taza.border),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Store Reply',
                  style: TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w800,
                    color: taza.isDark ? taza.brand : taza.cocoa,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  r.merchantReply!.trim(),
                  style: TextStyle(
                    fontSize: 12,
                    color: taza.ink,
                    height: 1.35,
                  ),
                ),
              ],
            ),
          ),
        ],
      ],
    );
  }
}

class _WriteReviewSheet extends StatefulWidget {
  const _WriteReviewSheet({
    required this.storeSlug,
    required this.item,
  });

  final String storeSlug;
  final ProductItem item;

  @override
  State<_WriteReviewSheet> createState() => _WriteReviewSheetState();
}

class _WriteReviewSheetState extends State<_WriteReviewSheet> {
  int _rating = 5;
  final _titleCtrl = TextEditingController();
  final _bodyCtrl = TextEditingController();
  bool _submitting = false;

  @override
  void dispose() {
    _titleCtrl.dispose();
    _bodyCtrl.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final state = AppStateScope.of(context);
    setState(() => _submitting = true);
    try {
      await state.api.submitProductReview(
        widget.storeSlug,
        widget.item.id,
        rating: _rating,
        title: _titleCtrl.text.trim(),
        body: _bodyCtrl.text.trim(),
      );
      if (!mounted) return;
      UserToast.success('Thank you! Your review has been published.');
      Navigator.of(context).pop(true);
    } catch (e) {
      if (!mounted) return;
      setState(() => _submitting = false);
      UserToast.error(e.toString());
    }
  }

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    return Material(
      key: const Key('write_review_sheet'),
      color: taza.surface,
      borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
      clipBehavior: Clip.antiAlias,
      child: Padding(
        padding: EdgeInsets.fromLTRB(
          18,
          12,
          18,
          MediaQuery.of(context).viewInsets.bottom + 18,
        ),
        child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Center(
              child: Container(
                width: 40,
                height: 4,
                decoration: BoxDecoration(
                  color: taza.border,
                  borderRadius: BorderRadius.circular(999),
                ),
              ),
            ),
            const SizedBox(height: 14),
            Text(
              'Write a Review',
              style: TazaType.sectionTitle(size: 18, color: taza.ink),
            ),
            const SizedBox(height: 2),
            Text(
              widget.item.name,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(fontSize: 12.5, color: taza.inkMuted),
            ),
            const SizedBox(height: 14),
            Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: List.generate(5, (idx) {
                final star = idx + 1;
                return IconButton(
                  key: Key('review_star_$star'),
                  onPressed: () => setState(() => _rating = star),
                  icon: Icon(
                    star <= _rating
                        ? Icons.star_rounded
                        : Icons.star_border_rounded,
                    size: 34,
                    color: TazaColors.warmGold,
                  ),
                );
              }),
            ),
            const SizedBox(height: 10),
            TextField(
              key: const Key('review_title_input'),
              controller: _titleCtrl,
              decoration: const InputDecoration(
                labelText: 'Headline (optional)',
                hintText: 'Fresh quality & quick delivery!',
              ),
            ),
            const SizedBox(height: 10),
            TextField(
              key: const Key('review_body_input'),
              controller: _bodyCtrl,
              maxLines: 3,
              decoration: const InputDecoration(
                labelText: 'Your review (optional)',
                hintText: 'Share freshness, taste, packaging, or value...',
              ),
            ),
            const SizedBox(height: 16),
            SizedBox(
              height: 48,
              child: FilledButton(
                key: const Key('submit_review_btn'),
                onPressed: _submitting ? null : _submit,
                style: FilledButton.styleFrom(
                  backgroundColor: taza.brand,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(14),
                  ),
                ),
                child: _submitting
                    ? const SizedBox(
                        width: 20,
                        height: 20,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: Colors.white,
                        ),
                      )
                    : const Text(
                        'Submit Review',
                        style: TextStyle(
                          fontWeight: FontWeight.w800,
                          color: Colors.white,
                        ),
                      ),
              ),
            ),
          ],
        ),
      ),
      ),
    );
  }
}
