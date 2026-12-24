import 'package:flutter/material.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/theme.dart';
import '../../core/user_toast.dart';
import '../../state/app_state.dart';
import '../../widgets/common_widgets.dart';

/// "My Subscriptions" Screen — Daily Essentials / Milk Subscriptions manager
/// with Store Wallet Balance, Wallet Top-Up flow, 1-tap Skip Tomorrow, Pause,
/// Resume, Qty Edit, and Cancel!
class SubscriptionsScreen extends StatefulWidget {
  const SubscriptionsScreen({
    super.key,
    this.storeSlug,
    this.openTopupOnLoad = false,
  });

  final String? storeSlug;
  final bool openTopupOnLoad;

  @override
  State<SubscriptionsScreen> createState() => _SubscriptionsScreenState();
}

class _SubscriptionsScreenState extends State<SubscriptionsScreen> {
  bool _loading = true;
  String? _error;
  int _walletBalancePaise = 0;
  List<CustomerSubscription> _subscriptions = const [];
  String? _busySubId;
  bool _initialized = false;

  String? _resolveStoreSlug(AppState state) {
    final explicit = widget.storeSlug?.trim();
    if (explicit != null && explicit.isNotEmpty) return explicit;
    final active = state.activeStoreDetail?.store.slug.trim();
    if (active != null && active.isNotEmpty) return active;
    final cart = state.cartStore?.slug.trim();
    if (cart != null && cart.isNotEmpty) return cart;
    final selected = state.activeStore?.slug.trim();
    if (selected != null && selected.isNotEmpty) return selected;
    final stores = state.rewards?.stores ?? const [];
    if (stores.isNotEmpty && stores.first.storeSlug.trim().isNotEmpty) {
      return stores.first.storeSlug.trim();
    }
    if (state.nearbyStores.isNotEmpty) {
      return state.nearbyStores.first.slug;
    }
    return null;
  }

  String _tomorrowIso() {
    final d = DateTime.now().add(const Duration(days: 1));
    final y = d.year.toString().padLeft(4, '0');
    final m = d.month.toString().padLeft(2, '0');
    final day = d.day.toString().padLeft(2, '0');
    return '$y-$m-$day';
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (!_initialized) {
      _initialized = true;
      _loadSubscriptions();
      if (widget.openTopupOnLoad) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted) _openWalletTopup();
        });
      }
    }
  }

  Future<void> _loadSubscriptions() async {
    final state = AppStateScope.of(context);
    if (!state.isSignedIn) {
      setState(() {
        _loading = false;
        _error = null;
        _subscriptions = const [];
      });
      return;
    }
    setState(() {
      _loading = true;
      _error = null;
    });
    final slug = _resolveStoreSlug(state);
    try {
      if (slug != null && slug.isNotEmpty) {
        final page = await state.api.fetchStoreSubscriptions(slug);
        if (!mounted) return;
        setState(() {
          _walletBalancePaise = page.walletBalancePaise;
          _subscriptions = page.subscriptions;
          _loading = false;
        });
      } else {
        final list = await state.api.fetchGlobalSubscriptions();
        if (!mounted) return;
        setState(() {
          _walletBalancePaise = state.displayWalletPaise;
          _subscriptions = list;
          _loading = false;
        });
      }
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = e.toString();
      });
    }
  }

  String? _slugForSub(AppState state, CustomerSubscription sub) {
    if (sub.storeSlug != null && sub.storeSlug!.trim().isNotEmpty) {
      return sub.storeSlug!.trim();
    }
    return _resolveStoreSlug(state);
  }

  Future<void> _skipTomorrow(CustomerSubscription sub) async {
    final state = AppStateScope.of(context);
    final slug = _slugForSub(state, sub);
    if (slug == null) {
      UserToast.warning('Store context unavailable for this subscription.');
      return;
    }
    final tomorrow = _tomorrowIso();
    setState(() => _busySubId = sub.id);
    try {
      await state.api.skipSubscriptionDate(
        slug,
        sub.id,
        skipDate: tomorrow,
        reason: 'Skipped from My Subscriptions',
      );
      if (!mounted) return;
      UserToast.success('Skipped delivery for $tomorrow');
      await _loadSubscriptions();
    } catch (e) {
      if (mounted) UserToast.error(e.toString());
    } finally {
      if (mounted) setState(() => _busySubId = null);
    }
  }

  Future<void> _togglePauseResume(CustomerSubscription sub) async {
    final state = AppStateScope.of(context);
    final slug = _slugForSub(state, sub);
    if (slug == null) return;
    setState(() => _busySubId = sub.id);
    try {
      if (sub.isPaused) {
        await state.api.resumeSubscription(slug, sub.id);
        if (!mounted) return;
        UserToast.success('Subscription resumed');
      } else {
        await state.api.pauseSubscription(slug, sub.id);
        if (!mounted) return;
        UserToast.info('Subscription paused');
      }
      await _loadSubscriptions();
    } catch (e) {
      if (mounted) UserToast.error(e.toString());
    } finally {
      if (mounted) setState(() => _busySubId = null);
    }
  }

  Future<void> _editQty(CustomerSubscription sub) async {
    final state = AppStateScope.of(context);
    final slug = _slugForSub(state, sub);
    if (slug == null) return;

    var draftQty = sub.qty.round().clamp(1, 20);
    final picked = await showDialog<int>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialogState) => AlertDialog(
          title: Text('Update Qty · ${sub.itemName ?? 'Item'}'),
          content: Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              IconButton(
                key: const Key('sub_edit_qty_dec'),
                onPressed: draftQty > 1
                    ? () => setDialogState(() => draftQty--)
                    : null,
                icon: const Icon(Icons.remove_circle_outline_rounded),
              ),
              const SizedBox(width: 12),
              Text(
                '$draftQty',
                key: const Key('sub_edit_qty_val'),
                style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w900),
              ),
              const SizedBox(width: 12),
              IconButton(
                key: const Key('sub_edit_qty_inc'),
                onPressed: draftQty < 20
                    ? () => setDialogState(() => draftQty++)
                    : null,
                icon: const Icon(Icons.add_circle_outline_rounded),
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(ctx).pop(),
              child: const Text('Cancel'),
            ),
            FilledButton(
              key: const Key('sub_edit_qty_save'),
              onPressed: () => Navigator.of(ctx).pop(draftQty),
              child: const Text('Save'),
            ),
          ],
        ),
      ),
    );
    if (picked == null || !mounted) return;

    setState(() => _busySubId = sub.id);
    try {
      await state.api.updateSubscription(slug, sub.id, qty: picked.toDouble());
      if (!mounted) return;
      UserToast.success('Updated daily quantity to $picked');
      await _loadSubscriptions();
    } catch (e) {
      if (mounted) UserToast.error(e.toString());
    } finally {
      if (mounted) setState(() => _busySubId = null);
    }
  }

  Future<void> _cancelSubscription(CustomerSubscription sub) async {
    final state = AppStateScope.of(context);
    final slug = _slugForSub(state, sub);
    if (slug == null) return;

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Cancel Subscription?'),
        content: Text(
          'Stop recurring deliveries for ${sub.itemName ?? 'this item'}?',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('Keep'),
          ),
          FilledButton(
            key: const Key('sub_cancel_confirm_btn'),
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('Cancel Subscription'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;

    setState(() => _busySubId = sub.id);
    try {
      await state.api.cancelSubscription(slug, sub.id);
      if (!mounted) return;
      UserToast.info('Subscription cancelled');
      await _loadSubscriptions();
    } catch (e) {
      if (mounted) UserToast.error(e.toString());
    } finally {
      if (mounted) setState(() => _busySubId = null);
    }
  }

  Future<void> _openWalletTopup() async {
    final state = AppStateScope.of(context);
    if (!state.isSignedIn) {
      UserToast.warning('Please sign in to top up your store wallet.');
      return;
    }
    final slug = _resolveStoreSlug(state);
    if (slug == null || slug.isEmpty) {
      UserToast.warning('Open a store first to top up its store wallet.');
      return;
    }
    final newBalance = await showWalletTopupSheet(context, storeSlug: slug);
    if (newBalance != null && mounted) {
      setState(() => _walletBalancePaise = newBalance);
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = AppStateScope.of(context);
    final taza = context.taza;

    return Scaffold(
      backgroundColor: taza.canvas,
      appBar: AppBar(
        backgroundColor: taza.surface,
        elevation: 0,
        title: Text(
          'My Subscriptions',
          style: TazaType.sectionTitle(size: 18, color: taza.ink),
        ),
        actions: [
          IconButton(
            tooltip: 'Refresh',
            onPressed: _loading ? null : _loadSubscriptions,
            icon: Icon(Icons.refresh_rounded, color: taza.ink),
          ),
        ],
      ),
      body: !state.isSignedIn
          ? Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(Icons.autorenew_rounded, size: 52, color: taza.inkMuted),
                    const SizedBox(height: 12),
                    Text(
                      'Sign in to manage Daily Subscriptions',
                      textAlign: TextAlign.center,
                      style: TazaType.sectionTitle(size: 17, color: taza.ink),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      'Schedule daily milk, curd, bread & essentials with 1-tap skip and morning doorstep drop.',
                      textAlign: TextAlign.center,
                      style: TextStyle(fontSize: 13, color: taza.inkMuted),
                    ),
                  ],
                ),
              ),
            )
          : RefreshIndicator(
              onRefresh: _loadSubscriptions,
              child: ListView(
                padding: const EdgeInsets.fromLTRB(16, 14, 16, 28),
                children: [
                  // 1. Store Wallet Balance & Top-Up Card
                  Container(
                    key: const Key('subscriptions_wallet_card'),
                    padding: const EdgeInsets.all(16),
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(18),
                      gradient: LinearGradient(
                        begin: Alignment.topLeft,
                        end: Alignment.bottomRight,
                        colors: [
                          taza.cocoa,
                          Color.lerp(taza.cocoa, taza.brand, 0.45)!,
                        ],
                      ),
                    ),
                    child: Row(
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              const Text(
                                'SUBSCRIPTION WALLET',
                                style: TextStyle(
                                  fontFamily: AppTheme.fontFamily,
                                  fontSize: 10.5,
                                  fontWeight: FontWeight.w800,
                                  letterSpacing: 0.8,
                                  color: Color(0xFFFDE2B8),
                                ),
                              ),
                              const SizedBox(height: 4),
                              Text(
                                formatPaise(_walletBalancePaise),
                                key: const Key('subscriptions_wallet_balance'),
                                style: TazaType.price(
                                  size: 24,
                                  color: const Color(0xFF7AE2A8),
                                ),
                              ),
                              const SizedBox(height: 2),
                              Text(
                                'Auto-debits for morning doorstep drops',
                                style: TextStyle(
                                  fontSize: 11.5,
                                  color: Colors.white.withValues(alpha: 0.8),
                                ),
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(width: 10),
                        FilledButton.icon(
                          key: const Key('wallet_topup_btn'),
                          onPressed: _openWalletTopup,
                          icon: const Icon(Icons.add_rounded, size: 17),
                          label: const Text(
                            'Top Up',
                            style: TextStyle(fontWeight: FontWeight.w800),
                          ),
                          style: FilledButton.styleFrom(
                            backgroundColor: Colors.white,
                            foregroundColor: taza.cocoa,
                            shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(12),
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 16),

                  if (_loading)
                    const Padding(
                      padding: EdgeInsets.symmetric(vertical: 42),
                      child: Center(child: CircularProgressIndicator()),
                    )
                  else if (_error != null)
                    Container(
                      padding: const EdgeInsets.all(16),
                      decoration: BoxDecoration(
                        color: taza.surface,
                        borderRadius: BorderRadius.circular(14),
                        border: Border.all(color: taza.border),
                      ),
                      child: Column(
                        children: [
                          Text(
                            _error!,
                            style: TextStyle(color: taza.dealRed, fontSize: 13),
                          ),
                          const SizedBox(height: 10),
                          OutlinedButton(
                            onPressed: _loadSubscriptions,
                            child: const Text('Try Again'),
                          ),
                        ],
                      ),
                    )
                  else if (_subscriptions.isEmpty)
                    Container(
                      padding: const EdgeInsets.all(24),
                      decoration: BoxDecoration(
                        color: taza.surface,
                        borderRadius: BorderRadius.circular(16),
                        border: Border.all(color: taza.border),
                      ),
                      child: Column(
                        children: [
                          Icon(
                            Icons.local_drink_outlined,
                            size: 44,
                            color: taza.inkMuted,
                          ),
                          const SizedBox(height: 10),
                          Text(
                            'No active subscriptions yet',
                            style: TazaType.sectionTitle(size: 16, color: taza.ink),
                          ),
                          const SizedBox(height: 4),
                          Text(
                            'Tap "Subscribe" on any daily essential like milk, bread, or eggs to start morning deliveries.',
                            textAlign: TextAlign.center,
                            style: TextStyle(fontSize: 12.5, color: taza.inkMuted),
                          ),
                        ],
                      ),
                    )
                  else ...[
                    for (final sub in _subscriptions) ...[
                      _buildSubscriptionCard(context, sub),
                      const SizedBox(height: 12),
                    ],
                  ],
                ],
              ),
            ),
    );
  }

  Widget _buildSubscriptionCard(
    BuildContext context,
    CustomerSubscription sub,
  ) {
    final taza = context.taza;
    final busy = _busySubId == sub.id;
    final tomorrow = _tomorrowIso();
    final alreadySkippedTomorrow = sub.upcomingSkips.contains(tomorrow);
    final unitPaise = sub.effectiveUnitPricePaise;
    final qtyText = sub.qty.truncateToDouble() == sub.qty
        ? '${sub.qty.round()}'
        : sub.qty.toStringAsFixed(1);

    final statusColor = sub.isActive
        ? taza.mintText
        : (sub.isPaused ? TazaColors.warmGold : taza.inkMuted);
    final statusBg = sub.isActive
        ? taza.mintBg
        : (sub.isPaused ? taza.peachSoft : taza.canvas);

    return Container(
      key: Key('subscription_card_${sub.id}'),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: taza.surface,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(
          color: sub.isActive ? taza.mintBorder : taza.border,
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      sub.itemName ?? 'Daily Essential',
                      style: TazaType.sectionTitle(size: 15.5, color: taza.ink),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      '${sub.frequencyLabel} · Qty $qtyText'
                      '${unitPaise != null ? ' · ${formatPaise(unitPaise)}/unit' : ''}',
                      style: TextStyle(
                        fontSize: 12.5,
                        fontWeight: FontWeight.w600,
                        color: taza.inkMuted,
                      ),
                    ),
                  ],
                ),
              ),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
                decoration: BoxDecoration(
                  color: statusBg,
                  borderRadius: BorderRadius.circular(999),
                ),
                child: Text(
                  sub.status.toUpperCase(),
                  style: TextStyle(
                    fontSize: 10,
                    fontWeight: FontWeight.w800,
                    color: statusColor,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: [
              TazaMintBadge(
                icon: Icons.wb_sunny_outlined,
                label: sub.deliverySlot,
                fontSize: 10.5,
              ),
              if (sub.noRingDoorstepDrop)
                const TazaMintBadge(
                  icon: Icons.notifications_off_outlined,
                  label: 'No-Ring Drop',
                  fontSize: 10.5,
                ),
              if (sub.nextDeliveryDate != null && sub.isActive)
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                  decoration: BoxDecoration(
                    color: taza.peachSoft,
                    borderRadius: BorderRadius.circular(999),
                  ),
                  child: Text(
                    'Next: ${sub.nextDeliveryDate}',
                    style: TextStyle(
                      fontSize: 10.5,
                      fontWeight: FontWeight.w700,
                      color: taza.isDark ? taza.brand : taza.cocoa,
                    ),
                  ),
                ),
              if (alreadySkippedTomorrow)
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                  decoration: BoxDecoration(
                    color: taza.canvas,
                    borderRadius: BorderRadius.circular(999),
                    border: Border.all(color: taza.border),
                  ),
                  child: Text(
                    'Skipped Tomorrow ($tomorrow)',
                    style: TextStyle(
                      fontSize: 10.5,
                      fontWeight: FontWeight.w700,
                      color: taza.inkMuted,
                    ),
                  ),
                ),
            ],
          ),
          if (!sub.isCancelled) ...[
            const SizedBox(height: 12),
            Divider(height: 1, color: taza.border),
            const SizedBox(height: 10),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                if (sub.isActive)
                  OutlinedButton.icon(
                    key: Key('sub_skip_btn_${sub.id}'),
                    onPressed:
                        busy || alreadySkippedTomorrow ? null : () => _skipTomorrow(sub),
                    icon: const Icon(Icons.skip_next_rounded, size: 16),
                    label: Text(
                      alreadySkippedTomorrow ? 'Skipped Tomorrow' : 'Skip Tomorrow',
                      style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
                    ),
                    style: OutlinedButton.styleFrom(
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                      minimumSize: Size.zero,
                    ),
                  ),
                OutlinedButton.icon(
                  key: Key(
                    sub.isPaused
                        ? 'sub_resume_btn_${sub.id}'
                        : 'sub_pause_btn_${sub.id}',
                  ),
                  onPressed: busy ? null : () => _togglePauseResume(sub),
                  icon: Icon(
                    sub.isPaused
                        ? Icons.play_arrow_rounded
                        : Icons.pause_rounded,
                    size: 16,
                  ),
                  label: Text(
                    sub.isPaused ? 'Resume' : 'Pause',
                    style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
                  ),
                  style: OutlinedButton.styleFrom(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                    minimumSize: Size.zero,
                  ),
                ),
                OutlinedButton.icon(
                  key: Key('sub_qty_btn_${sub.id}'),
                  onPressed: busy ? null : () => _editQty(sub),
                  icon: const Icon(Icons.edit_outlined, size: 15),
                  label: const Text(
                    'Qty',
                    style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
                  ),
                  style: OutlinedButton.styleFrom(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                    minimumSize: Size.zero,
                  ),
                ),
                TextButton(
                  key: Key('sub_cancel_btn_${sub.id}'),
                  onPressed: busy ? null : () => _cancelSubscription(sub),
                  style: TextButton.styleFrom(
                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
                    minimumSize: Size.zero,
                  ),
                  child: Text(
                    'Cancel',
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w700,
                      color: taza.dealRed,
                    ),
                  ),
                ),
              ],
            ),
          ],
        ],
      ),
    );
  }
}

/// Reusable Store Wallet Top-Up bottom sheet calling
/// `POST /public/stores/{slug}/wallet/topup/initiate` & `.../verify`.
Future<int?> showWalletTopupSheet(
  BuildContext context, {
  required String storeSlug,
}) {
  return showModalBottomSheet<int>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    backgroundColor: Colors.transparent,
    builder: (_) => _WalletTopupSheet(storeSlug: storeSlug),
  );
}

class _WalletTopupSheet extends StatefulWidget {
  const _WalletTopupSheet({required this.storeSlug});

  final String storeSlug;

  @override
  State<_WalletTopupSheet> createState() => _WalletTopupSheetState();
}

class _WalletTopupSheetState extends State<_WalletTopupSheet> {
  static const _presetsRupees = [200, 500, 1000, 2000];
  static const _providers = ['upi', 'razorpay', 'phonepe', 'paytm'];

  final _amountCtrl = TextEditingController(text: '500');
  final _paymentIdCtrl = TextEditingController();
  String _provider = 'upi';
  WalletTopupIntent? _intent;
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _amountCtrl.dispose();
    _paymentIdCtrl.dispose();
    super.dispose();
  }

  Future<void> _initiate() async {
    final rupees = double.tryParse(_amountCtrl.text.trim()) ?? 0;
    final paise = (rupees * 100).round();
    if (paise < 1000) {
      setState(() => _error = 'Minimum top-up amount is ₹10.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    final state = AppStateScope.of(context);
    try {
      final intent = await state.api.initiateWalletTopup(
        widget.storeSlug,
        amountPaise: paise,
        provider: _provider,
      );
      if (!mounted) return;
      setState(() {
        _intent = intent;
        _paymentIdCtrl.text = 'pay_${intent.gatewayOrderId}';
        _busy = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = e.toString();
      });
    }
  }

  Future<void> _verify() async {
    final intent = _intent;
    if (intent == null) return;
    final payId = _paymentIdCtrl.text.trim();
    if (payId.isEmpty) {
      setState(() => _error = 'Enter payment reference ID to confirm top-up.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    final state = AppStateScope.of(context);
    try {
      final res = await state.api.verifyWalletTopup(
        widget.storeSlug,
        intentId: intent.intentId,
        gatewayPaymentId: payId,
      );
      if (!mounted) return;
      UserToast.success(
        'Wallet credited! New balance: ${formatPaise(res.balancePaise)}',
      );
      Navigator.of(context).pop(res.balancePaise);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = e.toString();
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    return Material(
      key: const Key('wallet_topup_sheet'),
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
              'Top Up Store Wallet',
              style: TazaType.sectionTitle(size: 18, color: taza.ink),
            ),
            const SizedBox(height: 4),
            Text(
              'Instant wallet credit for seamless daily milk & essentials drops',
              style: TextStyle(fontSize: 12.5, color: taza.inkMuted),
            ),
            const SizedBox(height: 14),
            if (_intent == null) ...[
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: _presetsRupees.map((amt) {
                  return ChoiceChip(
                    key: Key('topup_preset_$amt'),
                    label: Text('₹$amt'),
                    selected: _amountCtrl.text.trim() == '$amt',
                    onSelected: (_) => setState(() => _amountCtrl.text = '$amt'),
                  );
                }).toList(),
              ),
              const SizedBox(height: 12),
              TextField(
                key: const Key('wallet_topup_amount_input'),
                controller: _amountCtrl,
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                decoration: const InputDecoration(
                  labelText: 'Top-up Amount (₹)',
                  prefixText: '₹ ',
                ),
              ),
              const SizedBox(height: 12),
              Wrap(
                spacing: 8,
                children: _providers.map((p) {
                  return ChoiceChip(
                    label: Text(p.toUpperCase()),
                    selected: _provider == p,
                    onSelected: (_) => setState(() => _provider = p),
                  );
                }).toList(),
              ),
            ] else ...[
              Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: taza.mintBg,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: taza.mintBorder),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Top-Up Order ${_intent!.gatewayOrderId}',
                      style: TextStyle(
                        fontWeight: FontWeight.w800,
                        fontSize: 13.5,
                        color: taza.mintText,
                      ),
                    ),
                    const SizedBox(height: 3),
                    Text(
                      'Amount: ${formatPaise(_intent!.amountPaise)} via ${_intent!.provider.toUpperCase()}',
                      style: TextStyle(fontSize: 12.5, color: taza.ink),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 12),
              TextField(
                key: const Key('wallet_topup_payid_input'),
                controller: _paymentIdCtrl,
                decoration: const InputDecoration(
                  labelText: 'UPI / Gateway Payment Reference',
                ),
              ),
            ],
            if (_error != null) ...[
              const SizedBox(height: 10),
              Text(
                _error!,
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  color: taza.dealRed,
                ),
              ),
            ],
            const SizedBox(height: 16),
            SizedBox(
              height: 48,
              child: FilledButton(
                key: Key(
                  _intent == null
                      ? 'wallet_topup_initiate_btn'
                      : 'wallet_topup_verify_btn',
                ),
                onPressed: _busy ? null : (_intent == null ? _initiate : _verify),
                style: FilledButton.styleFrom(
                  backgroundColor: taza.brand,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(14),
                  ),
                ),
                child: _busy
                    ? const SizedBox(
                        width: 20,
                        height: 20,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: Colors.white,
                        ),
                      )
                    : Text(
                        _intent == null
                            ? 'Proceed to Top Up'
                            : 'Confirm & Credit Wallet',
                        style: const TextStyle(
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
