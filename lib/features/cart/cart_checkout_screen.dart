import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:uuid/uuid.dart';
import '../../core/error_humanizer.dart';
import '../../core/fly_to_cart.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/theme.dart';
import '../../core/user_toast.dart';
import '../../state/app_state.dart';
import '../../widgets/common_widgets.dart';
import '../../widgets/store_closed_banner.dart';
import '../../widgets/taza_error_view.dart';
import '../../widgets/taza_glass.dart';
import '../../widgets/taza_product_card.dart';
import '../address/address_book_screen.dart';
import '../orders/order_celebration_screen.dart';
import '../store/instamart_product_sheet.dart';
import 'in_app_upi_payment_sheet.dart';

/// Screen 7, 8 & 9 (Reference Images 7, 8 & 9): Clean 2-Step Taza Cart → Checkout Flow
/// (Doorstep Delivery Only).
class CartCheckoutScreen extends StatefulWidget {
  const CartCheckoutScreen({super.key, this.isStandalone = false});

  final bool isStandalone;

  @override
  State<CartCheckoutScreen> createState() => _CartCheckoutScreenState();
}

class _CartCheckoutScreenState extends State<CartCheckoutScreen> {
  static const Uuid _uuid = Uuid();
  final TextEditingController _couponCtrl = TextEditingController();
  final TextEditingController _giftCardCodeCtrl = TextEditingController();
  final TextEditingController _giftCardPinCtrl = TextEditingController();

  int _step = 0; // 0 = Your Cart, 1 = Checkout
  CartQuote? _quote;
  bool _quoting = false;
  bool _initialQuoteLoaded = false;
  String? _quoteError;
  bool _placingOrder = false;
  StorefrontDetail? _storeDetail;
  List<ProductItem> _crossSell = const [];
  List<CouponItem> _coupons = const [];
  List<DeliverySlot> _slots = const [];
  List<DeliverySlot> _tomorrowSlots = const [];
  List<PaymentGatewayOption> _gateways = [
    PaymentGatewayOption.fromProvider('cod'),
  ];
  LoyaltyProgramInfo? _storeLoyalty;

  String? _appliedCoupon;
  String? _appliedGiftCardCode;
  String? _appliedGiftCardPin;
  GiftCardLookupResult? _verifiedGiftCard;
  bool _lookingUpGiftCard = false;
  bool _giftCardExpanded = false;
  bool _giftCardRequiresPin = false;
  String? _giftCardLookupError;
  DeliverySlot? _selectedSlot;
  int _tipPaise = 0;
  Set<String> _selectedInstructions = <String>{};
  String _selectedPayment = 'cod';
  bool _redeemLoyalty = false;
  String? _loadedSlug;
  AppState? _loadedState;
  String _lastQuoteSignature = '';
  int _quoteSeq = 0;

  // Stable Idempotency-Key per checkout attempt (F-16): reused on network
  // retry and reset only when cart/options change or the attempt completes.
  String? _checkoutIdempotencyKey;
  String _checkoutAttemptSignature = '';

  static String _formatIsoDate(DateTime d) {
    final y = d.year.toString().padLeft(4, '0');
    final m = d.month.toString().padLeft(2, '0');
    final day = d.day.toString().padLeft(2, '0');
    return '$y-$m-$day';
  }

  @override
  void dispose() {
    _couponCtrl.dispose();
    _giftCardCodeCtrl.dispose();
    _giftCardPinCtrl.dispose();
    super.dispose();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final state = AppStateScope.of(context);
    final store = state.cartStore;
    if (store == null || state.cartItems.isEmpty) {
      _quote = null;
      _initialQuoteLoaded = false;
      _quoteError = null;
      _loadedSlug = null;
      _loadedState = null;
      _lastQuoteSignature = '';
      _checkoutIdempotencyKey = null;
      _checkoutAttemptSignature = '';
      _step = 0;
      return;
    }

    if (_loadedSlug != store.slug || _loadedState != state) {
      _loadedSlug = store.slug;
      _loadedState = state;
      _step = 0;
      _initialQuoteLoaded = false;
      _quoteError = null;
      _checkoutIdempotencyKey = null;
      _checkoutAttemptSignature = '';
      _storeDetail = state.activeStoreDetail?.store.slug == store.slug
          ? state.activeStoreDetail
          : null;
      WidgetsBinding.instance
          .addPostFrameCallback((_) => _loadStoreCheckoutData());
    }

    final sig = _buildQuoteSignature(state);
    if (sig != _lastQuoteSignature) {
      _lastQuoteSignature = sig;
      _checkoutIdempotencyKey = null;
      WidgetsBinding.instance
          .addPostFrameCallback((_) => _refreshServerQuote());
    }
  }

  String _buildQuoteSignature(AppState state) {
    final itemsSig =
        state.cartItems.map((c) => '${c.lineKey}:${c.qty}').join(',');
    final addr = state.activeAddress;
    return '$itemsSig|${_appliedCoupon ?? ''}|${_appliedGiftCardCode ?? ''}|${_appliedGiftCardPin ?? ''}|delivery|${_selectedSlot?.id ?? ''}|${_selectedSlot?.date ?? ''}|$_tipPaise|$_redeemLoyalty|$_selectedPayment|${addr?.pincode ?? ''}|${addr?.state ?? ''}';
  }

  String _buildCheckoutAttemptSignature(
    AppState state,
    MarketplaceStore store,
    ShopperAddress address,
  ) {
    final sortedInstructions = _selectedInstructions.toList()..sort();
    return '${store.slug}|${_buildQuoteSignature(state)}|${address.id}|$_selectedPayment|${sortedInstructions.join(',')}';
  }

  String? _composeDeliveryNote() {
    if (_selectedInstructions.isEmpty) return null;
    return _selectedInstructions.join(' · ');
  }

  Future<void> _loadStoreCheckoutData() async {
    final state = AppStateScope.of(context);
    final store = state.cartStore;
    if (store == null) return;

    final now = DateTime.now();
    final todayIso = _formatIsoDate(now);
    final tomorrowIso = _formatIsoDate(now.add(const Duration(days: 1)));

    final addr = state.activeAddress;
    final cleanPin = addr?.pincode.trim();
    final effectivePincode =
        (cleanPin != null && cleanPin.isNotEmpty) ? cleanPin : null;
    final results = await Future.wait([
      state.api.fetchRecommendations(
        store.slug,
        cartItemIds: state.cartItems.map((c) => c.item.id).toList(),
        storeName: store.name,
      ),
      state.api.fetchCoupons(store.slug),
      state.api.fetchDeliverySlots(store.slug, date: todayIso),
      state.api.fetchGateways(store.slug),
      state.isSignedIn
          ? state.api.fetchStoreLoyalty(store.slug)
          : Future<LoyaltyProgramInfo>.value(const LoyaltyProgramInfo()),
      state.api
          .fetchStorefront(
            store.slug,
            fallbackStore: store,
            pincode: effectivePincode,
            lat: addr?.lat,
            lng: addr?.lng,
          )
          .catchError((_) => StorefrontDetail(store: store)),
      state.api.fetchDeliverySlots(store.slug, date: tomorrowIso),
    ]);

    if (!mounted) return;
    final gateways = List<PaymentGatewayOption>.from(
      results[3] as List<PaymentGatewayOption>,
    )..removeWhere((g) => g.provider.toLowerCase() == 'wallet');
    final detail = results[5] as StorefrontDetail;

    // Ensure COD is available if gateways came back empty
    if (gateways.isEmpty) {
      gateways.add(PaymentGatewayOption.fromProvider('cod'));
    }

    final todaySlots = results[2] as List<DeliverySlot>;
    final tomorrowSlots = results[6] as List<DeliverySlot>;

    final previousPayment = _selectedPayment;
    final hadAppliedGiftCard =
        _appliedGiftCardCode != null || _appliedGiftCardPin != null;
    setState(() {
      _storeDetail = detail;
      if (!detail.giftCardsEnabled && hadAppliedGiftCard) {
        _clearGiftCardStateSilent();
      }
      _crossSell = results[0] as List<ProductItem>;
      _coupons = results[1] as List<CouponItem>;
      _slots = todaySlots;
      _tomorrowSlots = tomorrowSlots;
      _gateways = gateways;
      if (!_gateways.any((g) => g.provider == _selectedPayment)) {
        _selectedPayment = _gateways.first.provider;
      }
      _storeLoyalty = results[4] as LoyaltyProgramInfo;
    });
    if (_selectedPayment != previousPayment ||
        (!detail.giftCardsEnabled && hadAppliedGiftCard)) {
      _lastQuoteSignature = _buildQuoteSignature(state);
      _checkoutIdempotencyKey = null;
      _refreshServerQuote();
    }
  }

  bool _isGiftCardsEnabled(
    AppState state,
    MarketplaceStore store,
    CartQuote quote,
  ) {
    final stateDetailEnabled =
        state.activeStoreDetail?.store.slug == store.slug
            ? (state.activeStoreDetail?.giftCardsEnabled ?? true)
            : true;
    final localDetailEnabled = _storeDetail?.giftCardsEnabled ?? true;
    return stateDetailEnabled && localDetailEnabled && quote.giftCardsEnabled;
  }

  void _clearGiftCardStateSilent() {
    _appliedGiftCardCode = null;
    _appliedGiftCardPin = null;
    _verifiedGiftCard = null;
    _giftCardRequiresPin = false;
    _giftCardLookupError = null;
    _giftCardExpanded = false;
    _giftCardCodeCtrl.clear();
    _giftCardPinCtrl.clear();
  }

  void _scheduleClearGiftCardIfNeeded() {
    if (_appliedGiftCardCode == null && _appliedGiftCardPin == null) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      if (_appliedGiftCardCode == null && _appliedGiftCardPin == null) return;
      setState(_clearGiftCardStateSilent);
      _lastQuoteSignature = '';
      _checkoutIdempotencyKey = null;
    });
  }

  Future<void> _refreshServerQuote() async {
    final state = AppStateScope.of(context);
    final store = state.cartStore;
    if (store == null || state.cartItems.isEmpty) return;

    final storeAllowsGiftCards =
        (_storeDetail?.giftCardsEnabled ?? true) &&
        (state.activeStoreDetail?.store.slug == store.slug
            ? (state.activeStoreDetail?.giftCardsEnabled ?? true)
            : true);
    final effectiveGiftCardCode =
        storeAllowsGiftCards ? _appliedGiftCardCode : null;
    final effectiveGiftCardPin =
        storeAllowsGiftCards ? _appliedGiftCardPin : null;

    final seq = ++_quoteSeq;
    setState(() => _quoting = true);
    final pointsToRedeem =
        _redeemLoyalty && (_storeLoyalty?.pointsBalance ?? 0) > 0
            ? _storeLoyalty!.pointsBalance
            : 0;

    try {
      final serverQuote = await state.api.quoteCart(
        store.slug,
        items: state.cartItems,
        couponCode: _appliedCoupon,
        giftCardCode: effectiveGiftCardCode,
        giftCardPin: effectiveGiftCardPin,
        fulfillmentType: 'delivery',
        deliverySlotId: _selectedSlot?.id,
        deliverySlotDate: _selectedSlot?.date,
        deliverySlotLabel: _selectedSlot?.label,
        redeemPoints: pointsToRedeem,
        tipPaise: _tipPaise,
        address: state.activeAddress,
        paymentMethod: _selectedPayment,
      );
      if (!mounted || seq != _quoteSeq) return;
      setState(() {
        _quote = serverQuote;
        if ((!serverQuote.giftCardsEnabled || !storeAllowsGiftCards) &&
            (_appliedGiftCardCode != null || _appliedGiftCardPin != null)) {
          _clearGiftCardStateSilent();
        }
        _quoting = false;
        _initialQuoteLoaded = true;
        _quoteError = null;
      });
    } catch (e) {
      if (!mounted || seq != _quoteSeq) return;
      setState(() {
        _quote = CartQuote.localFallback(
          state.cartItems,
          deliveryFeePaise: _selectedSlot?.feePaise ?? store.deliveryFeePaise,
          tipPaise: _tipPaise,
          appliedCouponCode: _appliedCoupon,
          taxEnabled: _storeDetail?.taxEnabled ?? true,
          giftCardsEnabled: storeAllowsGiftCards,
        );
        _quoting = false;
        _initialQuoteLoaded = true;
        _quoteError = UserErrorHumanizer.humanize(e);
      });
    }
  }

  Future<void> _applyCoupon(String code) async {
    final cleaned = code.trim().toUpperCase();
    if (cleaned.isEmpty) return;
    setState(() {
      _appliedCoupon = cleaned;
      _couponCtrl.text = cleaned;
    });
    _lastQuoteSignature = '';
    _checkoutIdempotencyKey = null;
    await _refreshServerQuote();
    if (_quote?.couponError != null && _quote!.couponError!.isNotEmpty) {
      UserToast.warning(_quote!.couponError!);
    } else {
      UserToast.success('Coupon $cleaned applied');
    }
  }

  void _removeCoupon() {
    setState(() {
      _appliedCoupon = null;
      _couponCtrl.clear();
    });
    _lastQuoteSignature = '';
    _checkoutIdempotencyKey = null;
    _refreshServerQuote();
    UserToast.info('Coupon removed');
  }

  Future<void> _applyGiftCard() async {
    final state = AppStateScope.of(context);
    final store = state.cartStore;
    if (store == null) return;
    final code = _giftCardCodeCtrl.text.trim().toUpperCase();
    final pin = _giftCardPinCtrl.text.trim();
    if (code.isEmpty) {
      setState(() => _giftCardLookupError = 'Enter a gift card code.');
      return;
    }

    setState(() {
      _lookingUpGiftCard = true;
      _giftCardLookupError = null;
    });
    try {
      final res = await state.api.lookupGiftCard(
        store.slug,
        code,
        pin: pin.isNotEmpty ? pin : null,
      );
      if (!mounted) return;
      if (!res.valid) {
        setState(() {
          _lookingUpGiftCard = false;
          _giftCardRequiresPin = res.requiresPin || _giftCardRequiresPin;
          _giftCardLookupError = res.error ?? 'Invalid gift card code.';
        });
        return;
      }
      setState(() {
        _lookingUpGiftCard = false;
        _verifiedGiftCard = res;
        _appliedGiftCardCode = res.code;
        _appliedGiftCardPin = pin.isNotEmpty ? pin : null;
        _giftCardCodeCtrl.text = res.code;
        _giftCardLookupError = null;
        _giftCardExpanded = true;
      });
      _lastQuoteSignature = '';
      _checkoutIdempotencyKey = null;
      await _refreshServerQuote();
      if (!mounted) return;
      if (_quote?.giftCardError != null && _quote!.giftCardError!.isNotEmpty) {
        UserToast.warning(_quote!.giftCardError!);
      } else {
        UserToast.success(
          'Gift card ${res.code} verified (Bal ${formatPaise(res.balancePaise)})',
        );
      }
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _lookingUpGiftCard = false;
        _giftCardLookupError = UserErrorHumanizer.humanize(e);
      });
    }
  }

  void _removeGiftCard() {
    setState(() {
      _appliedGiftCardCode = null;
      _appliedGiftCardPin = null;
      _verifiedGiftCard = null;
      _giftCardRequiresPin = false;
      _giftCardLookupError = null;
      _giftCardCodeCtrl.clear();
      _giftCardPinCtrl.clear();
    });
    _lastQuoteSignature = '';
    _checkoutIdempotencyKey = null;
    _refreshServerQuote();
    UserToast.info('Gift card removed');
  }

  Future<void> _openDeliveryOptionsSheet(CartQuote currentQuote) async {
    final state = AppStateScope.of(context);
    final store = state.cartStore;
    if (store == null) return;

    final now = DateTime.now();
    final todayIso = _formatIsoDate(now);
    final tomorrowIso = _formatIsoDate(now.add(const Duration(days: 1)));

    final result = await showModalBottomSheet<_DeliveryOptionsResult>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _DeliveryOptionsSheet(
        store: store,
        storeDetail: _storeDetail,
        itemCount: state.cartItemCount,
        quote: currentQuote,
        todayIso: todayIso,
        tomorrowIso: tomorrowIso,
        todaySlots: _slots.where((s) => s.isAvailable).toList(),
        tomorrowSlots: _tomorrowSlots.where((s) => s.isAvailable).toList(),
        onFetchSlotsForDate: (dateIso) =>
            state.api.fetchDeliverySlots(store.slug, date: dateIso),
        initialSlot: _selectedSlot,
        initialInstructions: _selectedInstructions,
        initialTipPaise: _tipPaise,
      ),
    );

    if (result == null || !mounted) return;
    setState(() {
      _selectedSlot = result.selectedSlot;
      _selectedInstructions = result.instructions;
      _tipPaise = result.tipPaise;
    });
    _lastQuoteSignature = '';
    _checkoutIdempotencyKey = null;
    await _refreshServerQuote();
  }

  Future<void> _openCouponsSheet() async {
    final taza = context.taza;
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (ctx) => Container(
        padding: EdgeInsets.fromLTRB(
          20,
          12,
          20,
          MediaQuery.of(ctx).viewInsets.bottom + 24,
        ),
        decoration: BoxDecoration(
          color: taza.surface,
          borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
        ),
        child: SingleChildScrollView(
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
                'Apply Coupon',
                style: TazaType.sectionTitle(size: 18, color: taza.ink),
              ),
              const SizedBox(height: 12),
              Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: _couponCtrl,
                      textCapitalization: TextCapitalization.characters,
                      decoration: const InputDecoration(
                        hintText: 'Enter promo code (e.g. SAVE50)',
                        isDense: true,
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  FilledButton(
                    onPressed: () {
                      Navigator.of(ctx).pop();
                      _applyCoupon(_couponCtrl.text);
                    },
                    style: FilledButton.styleFrom(
                      minimumSize: const Size(0, 44),
                      padding: const EdgeInsets.symmetric(horizontal: 16),
                    ),
                    child: const Text('Apply'),
                  ),
                ],
              ),
              const SizedBox(height: 16),
              if (_coupons.isEmpty)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 12),
                  child: Text(
                    'No public coupons right now. You can enter a promo code above.',
                    style: TextStyle(color: taza.inkMuted, fontSize: 13),
                  ),
                )
              else
                ..._coupons.map(
                  (c) => Container(
                    margin: const EdgeInsets.only(bottom: 10),
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: taza.canvas,
                      borderRadius: BorderRadius.circular(14),
                      border: Border.all(color: taza.border),
                    ),
                    child: Row(
                      children: [
                        Container(
                          width: 38,
                          height: 38,
                          decoration: BoxDecoration(
                            color: taza.peachSoft,
                            borderRadius: BorderRadius.circular(10),
                          ),
                          child: Icon(
                            Icons.confirmation_number_outlined,
                            color: taza.brand,
                            size: 19,
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                children: [
                                  Text(
                                    c.code,
                                    style: TazaType.price(
                                      size: 13.5,
                                      color: taza.ink,
                                    ),
                                  ),
                                  if (c.discountLabel != null) ...[
                                    const SizedBox(width: 8),
                                    TazaMintBadge(
                                      label: c.discountLabel!,
                                      fontSize: 9.5,
                                    ),
                                  ],
                                ],
                              ),
                              if (c.description != null &&
                                  c.description!.isNotEmpty)
                                Text(
                                  c.description!,
                                  style: TextStyle(
                                    fontSize: 12,
                                    color: taza.inkMuted,
                                  ),
                                ),
                            ],
                          ),
                        ),
                        TextButton(
                          onPressed: () {
                            Navigator.of(ctx).pop();
                            _applyCoupon(c.code);
                          },
                          child: Text(
                            'APPLY',
                            style: TextStyle(
                              fontWeight: FontWeight.w800,
                              color: taza.brand,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }

  Future<({String name, String phone})?> _promptRecipientContact({
    required String initialName,
    required String initialPhone,
  }) async {
    final nameCtrl = TextEditingController(text: initialName);
    final phoneCtrl = TextEditingController(text: initialPhone);
    final result = await showDialog<({String name, String phone})>(
      context: context,
      builder: (ctx) {
        final taza = ctx.taza;
        return Dialog(
          backgroundColor: Colors.transparent,
          elevation: 0,
          insetPadding: const EdgeInsets.symmetric(horizontal: 24, vertical: 24),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 400),
            child: TazaGlassSurface(
              borderRadius: BorderRadius.circular(24),
              padding: const EdgeInsets.fromLTRB(20, 20, 20, 16),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Recipient contact',
                    style: TazaType.sectionTitle(size: 18, color: taza.ink),
                  ),
                  const SizedBox(height: 14),
                  TextField(
                    controller: nameCtrl,
                    textCapitalization: TextCapitalization.words,
                    textInputAction: TextInputAction.next,
                    decoration: const InputDecoration(
                      labelText: 'Full Name *',
                      prefixIcon: Icon(Icons.person_outline_rounded),
                    ),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: phoneCtrl,
                    keyboardType: TextInputType.phone,
                    textInputAction: TextInputAction.done,
                    decoration: const InputDecoration(
                      labelText: 'Mobile Number *',
                      prefixIcon: Icon(Icons.phone_outlined),
                    ),
                  ),
                  const SizedBox(height: 18),
                  Row(
                    children: [
                      Expanded(
                        child: OutlinedButton(
                          onPressed: () => Navigator.of(ctx).pop(),
                          child: const Text('Cancel'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: FilledButton(
                          onPressed: () {
                            final n = nameCtrl.text.trim();
                            final p = phoneCtrl.text.trim();
                            if (n.isEmpty || p.length < 7) {
                              UserToast.warning(
                                'Enter recipient name and valid mobile number',
                              );
                              return;
                            }
                            Navigator.of(ctx).pop((name: n, phone: p));
                          },
                          child: const Text('Continue'),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
        );
      },
    );
    nameCtrl.dispose();
    phoneCtrl.dispose();
    return result;
  }

  bool _effectiveIsOpen(MarketplaceStore store) =>
      _storeDetail?.isOpen ?? store.isOpen;

  bool _effectiveAllowScheduledWhenClosed(MarketplaceStore store) =>
      _storeDetail?.allowScheduledOrdersWhenClosed ??
      store.allowScheduledOrdersWhenClosed;

  String? _effectiveNextOpenLabel(MarketplaceStore store) =>
      _storeDetail?.nextOpenLabel ?? store.nextOpenLabel;

  bool _isCheckoutBlockedByClosedHours(MarketplaceStore store) {
    if (_effectiveIsOpen(store)) return false;
    if (_effectiveAllowScheduledWhenClosed(store) && _selectedSlot != null) {
      return false;
    }
    return true;
  }

  bool _isCheckoutBlockedByCod(CartQuote quote) {
    final isCoveredByGiftCard =
        quote.giftCardDiscountPaise > 0 && quote.effectivePayablePaise == 0;
    if (isCoveredByGiftCard) return false;
    return _selectedPayment.toLowerCase() == 'cod' && !quote.codEligible;
  }

  Future<void> _placeOrder(CartQuote quote) async {
    final state = AppStateScope.of(context);
    final store = state.cartStore;
    if (store == null || state.cartItems.isEmpty) return;

    final effectiveStore = _storeDetail?.store ?? store;
    if (_isCheckoutBlockedByClosedHours(effectiveStore)) {
      UserToast.warning(
        'Store is currently closed · ${_effectiveNextOpenLabel(effectiveStore) ?? 'Opens Soon'}',
      );
      return;
    }

    if (_isCheckoutBlockedByCod(quote)) {
      final hasOnlineGateway =
          _gateways.any((g) => g.provider.toLowerCase() != 'cod');
      final fallbackGuidance = hasOnlineGateway
          ? 'Cash on Delivery is unavailable for this order. Switch to online payment or adjust your cart.'
          : 'Cash on Delivery is unavailable for this order. Please adjust your cart.';
      UserToast.warning(
        quote.codReason?.trim().isNotEmpty == true
            ? quote.codReason!.trim()
            : fallbackGuidance,
      );
      return;
    }

    var address = state.activeAddress;
    if (address == null) {
      UserToast.warning('Please select or add a delivery address first.');
      final picked = await Navigator.of(context).push<ShopperAddress>(
        MaterialPageRoute<ShopperAddress>(
          builder: (_) => const AddressBookScreen(selectMode: true),
        ),
      );
      address = picked ?? state.activeAddress;
      if (address == null || !mounted) return;
    }

    var customerName = state.shopper?.name.trim() ?? '';
    if (customerName.isEmpty) {
      customerName = address.recipientName?.trim() ?? '';
    }
    var customerPhone = state.shopper?.phone?.trim() ?? '';
    if (customerPhone.isEmpty) {
      customerPhone = address.phone?.trim() ?? '';
    }
    if (customerName.isEmpty || customerPhone.length < 7) {
      final contact = await _promptRecipientContact(
        initialName: customerName,
        initialPhone: customerPhone,
      );
      if (contact == null || !mounted) return;
      customerName = contact.name;
      customerPhone = contact.phone;
    }

    // Hold a stable Idempotency-Key across retries of the same checkout attempt (F-16).
    final attemptSig = _buildCheckoutAttemptSignature(state, effectiveStore, address);
    if (_checkoutIdempotencyKey == null ||
        _checkoutAttemptSignature != attemptSig) {
      _checkoutIdempotencyKey = _uuid.v4();
      _checkoutAttemptSignature = attemptSig;
    }
    final idempotencyKey = _checkoutIdempotencyKey!;

    setState(() => _placingOrder = true);
    final giftCardsEnabled = _isGiftCardsEnabled(state, store, quote);
    try {
      final res = await state.api.checkout(
        effectiveStore.slug,
        items: state.cartItems,
        address: address,
        paymentMethod: _selectedPayment,
        customerName: customerName,
        customerPhone: customerPhone,
        customerEmail: state.shopper?.email,
        couponCode: _appliedCoupon,
        giftCardCode: giftCardsEnabled ? _appliedGiftCardCode : null,
        giftCardPin: giftCardsEnabled ? _appliedGiftCardPin : null,
        fulfillmentType: 'delivery',
        deliverySlot: _selectedSlot,
        redeemPoints: _redeemLoyalty ? (_storeLoyalty?.pointsBalance ?? 0) : 0,
        tipPaise: _tipPaise,
        note: _composeDeliveryNote(),
        idempotencyKey: idempotencyKey,
      );

      final methodLower = _selectedPayment.toLowerCase();
      final isOffline = methodLower == 'cod';
      final effectiveGcDisc = res.giftCardDiscountPaise > 0
          ? res.giftCardDiscountPaise
          : quote.giftCardDiscountPaise;
      final effectivePayablePaise = res.payableTotalPaise ??
          (effectiveGcDisc > 0
              ? (res.order.totalPaise - effectiveGcDisc).clamp(0, 1 << 30)
              : quote.effectivePayablePaise);
      final isFullyCoveredByGiftCard =
          effectiveGcDisc > 0 && effectivePayablePaise <= 0;
      final needsInAppPayment = !isOffline &&
          !isFullyCoveredByGiftCard &&
          (res.paymentRequired ||
              (res.payment != null && res.payment!.hasActionablePayment) ||
              (res.paymentUrl != null && res.paymentUrl!.trim().isNotEmpty) ||
              res.order.status.toLowerCase() == 'awaiting_payment');

      OrderSummary confirmedOrder = res.order;

      if (needsInAppPayment) {
        if (!mounted) return;
        final checkoutForSheet =
            (res.payableTotalPaise == null && effectiveGcDisc > 0)
                ? CheckoutResult(
                    order: res.order,
                    paymentRequired: res.paymentRequired,
                    paymentUrl: res.paymentUrl,
                    gatewayOrderId: res.gatewayOrderId,
                    payment: res.payment,
                    trackingToken: res.trackingToken,
                    giftCardDiscountPaise: effectiveGcDisc,
                    payableTotalPaise: effectivePayablePaise,
                  )
                : res;
        final paymentResult = await showInAppUpiPaymentSheet(
          context,
          api: state.api,
          store: effectiveStore,
          checkoutResult: checkoutForSheet,
          customerName: customerName,
          customerEmail: state.shopper?.email,
          customerPhone: customerPhone,
        );

        var verifiedPaid =
            paymentResult.outcome == InAppPaymentOutcome.paid &&
                (paymentResult.status?.isCapturedOrPaid ?? true);
        String? resolvedPaidStatus = paymentResult.status?.status;

        if (!verifiedPaid) {
          // CRITICAL: Inspect cancelOrderPayment response — if payment captured
          // concurrently (F-43 race), route to OrderCelebrationScreen instead!
          try {
            final cancelRes = await state.api.cancelOrderPayment(
              effectiveStore.slug,
              res.order.id,
              trackingToken: res.effectiveTrackingToken,
              reason: paymentResult.outcome == InAppPaymentOutcome.failed
                  ? (paymentResult.message ?? 'Payment failed')
                  : 'Payment cancelled by customer',
            );
            if (cancelRes.isCapturedOrPaid) {
              verifiedPaid = true;
              resolvedPaidStatus = cancelRes.status;
            }
          } catch (_) {
            // Keep cart intact regardless of cancel endpoint network error
          }
        }

        if (!verifiedPaid) {
          // Order was cancelled/unpaid: reset key so the next attempt creates a fresh order.
          _checkoutIdempotencyKey = null;
          _checkoutAttemptSignature = '';
          if (mounted) {
            UserToast.warning(
              'Payment cancelled — your cart is safe. Try again or switch to Cash on Delivery.',
            );
          }
          return;
        }

        confirmedOrder = res.order.copyWith(
          paymentStatus: resolvedPaidStatus ?? 'captured',
          status: res.order.status.toLowerCase() == 'awaiting_payment'
              ? 'placed'
              : res.order.status,
        );
      }

      _checkoutIdempotencyKey = null;
      _checkoutAttemptSignature = '';
      state.prependPlacedOrder(confirmedOrder);
      state.clearCart();
      if (!mounted) return;

      Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (_) => OrderCelebrationScreen(
            order: confirmedOrder,
            onContinueShopping: () {
              Navigator.of(context).popUntil((r) => r.isFirst);
              state.setTabIndex(0);
            },
          ),
        ),
      );
    } catch (e) {
      UserToast.error(e.toString());
    } finally {
      if (mounted) setState(() => _placingOrder = false);
    }
  }

  IconData _gatewayIcon(String provider) {
    return switch (provider.toLowerCase()) {
      'cod' => Icons.payments_outlined,
      'upi' || 'phonepe' || 'paytm' => Icons.qr_code_2_rounded,
      'stripe' => Icons.credit_card_rounded,
      _ => Icons.account_balance_outlined,
    };
  }

  @override
  Widget build(BuildContext context) {
    final state = AppStateScope.of(context);
    final taza = context.taza;
    final store = state.cartStore;
    final items = state.cartItems;
    final quote = _quote ??
        CartQuote.localFallback(
          items,
          deliveryFeePaise:
              _selectedSlot?.feePaise ?? (store?.deliveryFeePaise ?? 0),
          tipPaise: _tipPaise,
          appliedCouponCode: _appliedCoupon,
          taxEnabled: _storeDetail?.taxEnabled ?? true,
        );

    final displayGateways = List<PaymentGatewayOption>.from(_gateways)
      ..removeWhere((g) => g.provider.toLowerCase() == 'wallet');

    final etaText = formatEtaOrNull(
      store?.etaMinutes,
      fallbackLabel: store?.deliveryPromiseLabel,
    );

    // Image 2: Cart View Transition Loader with Taza Delivery House Icon & Address Skeleton
    if (items.isNotEmpty && store != null && !_initialQuoteLoaded) {
      return Scaffold(
        backgroundColor: taza.surface,
        body: _CartAddressSkeletonLoader(
          key: const Key('cart_address_skeleton_loader'),
          address: state.activeAddress,
          storeName: store.name,
          showBack: widget.isStandalone || Navigator.of(context).canPop(),
          onBack: () {
            if (Navigator.of(context).canPop()) {
              Navigator.of(context).pop();
            } else {
              state.setTabIndex(0);
            }
          },
        ),
      );
    }

    return Scaffold(
      backgroundColor: taza.canvas,
      appBar: AppBar(
        backgroundColor: taza.surface,
        elevation: 0,
        leading: _step == 1
            ? IconButton(
                icon: Icon(Icons.arrow_back_rounded, color: taza.ink),
                onPressed: () => setState(() => _step = 0),
              )
            : (widget.isStandalone
                ? IconButton(
                    icon: Icon(Icons.arrow_back_rounded, color: taza.ink),
                    onPressed: () => Navigator.of(context).pop(),
                  )
                : null),
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(1),
          child: Divider(height: 1, color: taza.border),
        ),
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              _step == 0 ? 'Your Cart' : 'Checkout',
              style: TazaType.sectionTitle(size: 18, color: taza.ink),
            ),
            if (store != null)
              Text(
                _step == 0
                    ? '${state.cartItemCount} ${state.cartItemCount == 1 ? 'item' : 'items'} · ${store.name}'
                    : [
                        '${state.cartItemCount} ${state.cartItemCount == 1 ? 'item' : 'items'}',
                        if (_selectedSlot != null)
                          _selectedSlot!.label
                        else if (etaText != null)
                          '${store.deliveryPromiseBadge ?? 'Express'} $etaText'
                        else
                          store.name,
                      ].join(' · '),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TazaType.eta(
                  size: 12,
                  color: taza.inkMuted,
                  weight: FontWeight.w500,
                ),
              ),
          ],
        ),
        actions: [
          if (_step == 0 && items.isNotEmpty)
            TextButton(
              onPressed: () {
                if (widget.isStandalone && Navigator.of(context).canPop()) {
                  Navigator.of(context).pop();
                } else {
                  state.setTabIndex(0);
                }
              },
              child: Text(
                '+ Add items',
                style: TextStyle(
                  fontFamily: AppTheme.fontFamily,
                  fontWeight: FontWeight.w700,
                  fontSize: 13,
                  color: taza.isDark ? taza.brand : taza.cocoa,
                ),
              ),
            ),
        ],
      ),
      body: items.isEmpty || store == null
          ? TazaErrorView(
              kind: TazaErrorKind.empty,
              title: 'Your cart is empty',
              message:
                  'Add items from ${state.activeStore?.name ?? 'a store'} to start your order.',
              retryLabel: 'Browse Store',
              onRetry: () {
                if (widget.isStandalone && Navigator.of(context).canPop()) {
                  Navigator.of(context).pop();
                } else {
                  state.setTabIndex(0);
                }
              },
            )
          : _step == 0
              ? _buildCartStep(state, store, items, quote, etaText)
              : _buildCheckoutStep(
                  state,
                  store,
                  quote,
                  etaText,
                  displayGateways,
                ),
      bottomNavigationBar: items.isEmpty || store == null
          ? null
          : _step == 0
              ? _buildCartBottomBar(state, quote)
              : _buildCheckoutBottomBar(_storeDetail?.store ?? store, quote),
    );
  }

  Widget _buildCartStep(
    AppState state,
    MarketplaceStore store,
    List<CartItem> items,
    CartQuote quote,
    String? etaText,
  ) {
    final taza = context.taza;
    final effectiveStore = _storeDetail?.store ?? store;
    final savings = quote.totalSavingsPaise;
    final bestCoupon = _coupons.isNotEmpty ? _coupons.first : null;
    final hasAnySlots = _slots.any((s) => s.isAvailable) ||
        _tomorrowSlots.any((s) => s.isAvailable);
    final deliveryHeading = _selectedSlot != null
        ? 'Scheduled · ${_selectedSlot!.label}'
        : (etaText != null
            ? (RegExp(r'^(est\.|delivery|arriving|expected)',
                    caseSensitive: false)
                .hasMatch(etaText)
                ? etaText
                : 'Delivery in $etaText')
            : (store.deliveryPromiseBadge ?? 'Standard Delivery'));
    final cartSubMeta = <String>[
      'Shipment of ${state.cartItemCount} ${state.cartItemCount == 1 ? 'item' : 'items'}',
      if (_tipPaise > 0) 'Rider tip ${formatPaise(_tipPaise)}',
    ].join(' · ');

    final showMrpStrike = _storeDetail?.showMrpStrike ?? state.showMrpStrike;
    final giftCardsEnabled = _isGiftCardsEnabled(state, store, quote);
    if (!giftCardsEnabled) {
      _scheduleClearGiftCardIfNeeded();
    }

    return RefreshIndicator(
      color: taza.brand,
      onRefresh: () async {
        await _loadStoreCheckoutData();
        await _refreshServerQuote();
      },
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(16, 14, 16, 28),
        children: [
        if (!_effectiveIsOpen(effectiveStore)) ...[
          StoreClosedBanner(
            key: const Key('cart_store_closed_banner'),
            store: effectiveStore,
            nextOpenLabel: _storeDetail?.nextOpenLabel,
            hoursLabel: _storeDetail?.hoursLabel,
            closedMessage: _storeDetail?.closedMessage,
            allowScheduledOrdersWhenClosed:
                _storeDetail?.allowScheduledOrdersWhenClosed,
            selectedSlotLabel: _selectedSlot?.label,
            onScheduleTap:
                _effectiveAllowScheduledWhenClosed(effectiveStore) && hasAnySlots
                    ? () => _openDeliveryOptionsSheet(quote)
                    : null,
          ),
          const SizedBox(height: 12),
        ],
        if (_quoteError != null) ...[
          TazaErrorView.fromError(
            _quoteError!,
            key: const Key('cart_quote_error_banner'),
            title: 'Live quote unavailable',
            retryLabel: 'Retry Quote',
            onRetry: _refreshServerQuote,
            compact: true,
          ),
          const SizedBox(height: 12),
        ],
        // 1. Delivery Options + Schedule / Tip + Mint Savings Banner Card (Image 7 -> Image 10)
        InkWell(
          onTap: () => _openDeliveryOptionsSheet(quote),
          borderRadius: BorderRadius.circular(16),
          child: Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              color: taza.surface,
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: taza.border),
            ),
            child: Column(
              children: [
                Row(
                  children: [
                    Container(
                      width: 42,
                      height: 42,
                      decoration: BoxDecoration(
                        color: taza.peachSoft,
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Icon(
                        _selectedSlot != null
                            ? Icons.schedule_rounded
                            : Icons.bolt_rounded,
                        color: taza.isDark ? taza.brand : taza.cocoa,
                        size: 22,
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            deliveryHeading,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TazaType.price(size: 15, color: taza.ink),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            cartSubMeta,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TazaType.eta(
                              size: 12,
                              color: taza.inkMuted,
                              weight: FontWeight.w500,
                            ),
                          ),
                        ],
                      ),
                    ),
                    TextButton(
                      key: const Key('cart_delivery_options_btn'),
                      onPressed: () => _openDeliveryOptionsSheet(quote),
                      child: Text(
                        'Schedule',
                        style: TextStyle(
                          fontFamily: AppTheme.fontFamily,
                          fontWeight: FontWeight.w700,
                          fontSize: 13,
                          color: taza.isDark ? taza.brand : taza.cocoa,
                        ),
                      ),
                    ),
                  ],
                ),
              if (savings > 0) ...[
                const SizedBox(height: 12),
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.symmetric(
                    horizontal: 12,
                    vertical: 9,
                  ),
                  decoration: BoxDecoration(
                    color: taza.mintBg,
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: taza.mintBorder),
                  ),
                  child: Row(
                    children: [
                      Icon(
                        Icons.local_offer_outlined,
                        color: taza.mintText,
                        size: 16,
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          'You saved ${formatPaise(savings)} on this order',
                          style: TazaType.badge(
                            size: 12.5,
                            color: taza.mintText,
                            weight: FontWeight.w700,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ] else if (quote.freeDeliveryRemainingPaise != null &&
                  quote.freeDeliveryRemainingPaise! > 0) ...[
                const SizedBox(height: 12),
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.symmetric(
                    horizontal: 12,
                    vertical: 9,
                  ),
                  decoration: BoxDecoration(
                    color: taza.peachSoft,
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: taza.brand.withValues(alpha: 0.35)),
                  ),
                  child: Text(
                    'Add ${formatPaise(quote.freeDeliveryRemainingPaise!)} more for FREE delivery',
                    style: TazaType.badge(
                      size: 12,
                      color: taza.isDark ? taza.brand : taza.cocoa,
                      weight: FontWeight.w700,
                    ),
                  ),
                ),
              ],
            ],
          ),
        ),
        ),

        const SizedBox(height: 14),

        // 1b. Crisp Mint-Green Auto-Applied BOGO / Slab Promotions Savings Banner
        if (quote.appliedPromotions.isNotEmpty || quote.promoDiscountPaise > 0) ...[
          Container(
            key: const Key('cart_auto_promo_banner'),
            padding: const EdgeInsets.all(13),
            decoration: BoxDecoration(
              color: taza.mintBg,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: taza.mintBorder),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Icon(
                      Icons.auto_awesome_rounded,
                      color: taza.mintText,
                      size: 18,
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        quote.appliedPromotions.isNotEmpty
                            ? quote.appliedPromotions.map((p) => p.name).join(' · ')
                            : 'Auto-Applied Promotion Savings',
                        style: TazaType.badge(
                          size: 13,
                          color: taza.mintText,
                          weight: FontWeight.w800,
                        ),
                      ),
                    ),
                    if (quote.promoDiscountPaise > 0)
                      Text(
                        '-${formatPaise(quote.promoDiscountPaise)}',
                        style: TazaType.price(
                          size: 13.5,
                          color: taza.mintText,
                        ),
                      ),
                  ],
                ),
                if (quote.freeItems.isNotEmpty) ...[
                  const SizedBox(height: 6),
                  Wrap(
                    spacing: 6,
                    runSpacing: 4,
                    children: quote.freeItems
                        .map(
                          (fi) => Container(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 8,
                              vertical: 3,
                            ),
                            decoration: BoxDecoration(
                              color: taza.mintText,
                              borderRadius: BorderRadius.circular(999),
                            ),
                            child: Text(
                              'FREE · ${fi.name}${fi.qty > 1 ? ' × ${fi.qty.toStringAsFixed(fi.qty.truncateToDouble() == fi.qty ? 0 : 1)}' : ''}',
                              style: const TextStyle(
                                fontSize: 10.5,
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
          const SizedBox(height: 12),
        ],

        // 2. Grouped Line-Item Card with smooth animated swipe-to-remove
        Container(
          decoration: BoxDecoration(
            color: taza.surface,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: taza.border),
          ),
          clipBehavior: Clip.antiAlias,
          child: AnimatedSize(
            duration: const Duration(milliseconds: 220),
            curve: Curves.easeOutCubic,
            child: Column(
              children: [
                for (var i = 0; i < items.length; i++) ...[
                  if (i > 0) Divider(height: 1, color: taza.border),
                  Dismissible(
                    key: ValueKey('cart_dismiss_${items[i].lineKey}'),
                    direction: DismissDirection.endToStart,
                    background: Container(
                      color: taza.dealRed.withValues(alpha: 0.12),
                      alignment: Alignment.centerRight,
                      padding: const EdgeInsets.symmetric(horizontal: 18),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Icon(
                            Icons.delete_outline_rounded,
                            color: taza.dealRed,
                            size: 18,
                          ),
                          const SizedBox(width: 4),
                          Text(
                            'Remove',
                            style: TextStyle(
                              fontFamily: AppTheme.fontFamily,
                              fontSize: 12,
                              fontWeight: FontWeight.w800,
                              color: taza.dealRed,
                            ),
                          ),
                        ],
                      ),
                    ),
                    onDismissed: (_) {
                      HapticFeedback.lightImpact();
                      state.updateCartQty(items[i].lineKey, 0);
                      UserToast.info('Removed ${items[i].item.name}');
                    },
                    child: Padding(
                      padding:
                          const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
                      child: Row(
                    children: [
                      NetworkProductImage(
                        imageUrl: items[i].item.imageUrl,
                        width: 52,
                        height: 52,
                        fit: BoxFit.cover,
                        padding: EdgeInsets.zero,
                        borderRadius: BorderRadius.circular(10),
                        backgroundColor: taza.pedestal,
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
                                  items[i].item.name,
                                  maxLines: 2,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(
                                    fontWeight: FontWeight.w700,
                                    fontSize: 13.5,
                                    color: taza.ink,
                                  ),
                                ),
                                if (quote.freeQtyForItem(items[i].item.id) > 0)
                                  TazaMintBadge(
                                    key: Key('cart_item_free_pill_${items[i].item.id}'),
                                    label: quote.freeQtyForItem(items[i].item.id) > 1
                                        ? '${quote.freeQtyForItem(items[i].item.id).round()} FREE'
                                        : 'FREE',
                                    fontSize: 9.5,
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 6,
                                      vertical: 2,
                                    ),
                                  ),
                              ],
                            ),
                            if ((quote.lineDiscounts[items[i].item.id] ?? 0) > 0) ...[
                              const SizedBox(height: 2),
                              Text(
                                'Promo savings -${formatPaise(quote.lineDiscounts[items[i].item.id]!)}',
                                style: TextStyle(
                                  fontSize: 11,
                                  fontWeight: FontWeight.w700,
                                  color: taza.mintText,
                                ),
                              ),
                            ],
                            if ([
                              if (items[i].item.packUnitLabel.isNotEmpty)
                                items[i].item.packUnitLabel,
                              if (items[i].selectedSize != null)
                                'Size ${items[i].selectedSize}',
                              if (items[i].selectedColor != null)
                                items[i].selectedColor!,
                            ].isNotEmpty) ...[
                              const SizedBox(height: 2),
                              Text(
                                [
                                  if (items[i].item.packUnitLabel.isNotEmpty)
                                    items[i].item.packUnitLabel,
                                  if (items[i].selectedSize != null)
                                    'Size ${items[i].selectedSize}',
                                  if (items[i].selectedColor != null)
                                    items[i].selectedColor!,
                                ].join(' · '),
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TazaType.unit(
                                  size: 12,
                                  color: taza.inkMuted,
                                ),
                              ),
                            ],
                          ],
                        ),
                      ),
                      const SizedBox(width: 8),
                      AnimatedAddStepper(
                        qty: items[i].qty,
                        compact: true,
                        onAdd: () {
                          final maxQty = items[i].item.maxOrderQty;
                          if (maxQty != null && items[i].qty >= maxQty) {
                            UserToast.warning('Only $maxQty available in stock');
                            return;
                          }
                          state.updateCartQty(
                            items[i].lineKey,
                            items[i].qty + 1,
                          );
                        },
                        onIncrement: () {
                          final maxQty = items[i].item.maxOrderQty;
                          if (maxQty != null && items[i].qty >= maxQty) {
                            UserToast.warning('Only $maxQty available in stock');
                            return;
                          }
                          state.updateCartQty(
                            items[i].lineKey,
                            items[i].qty + 1,
                          );
                        },
                        onDecrement: () => state.updateCartQty(
                          items[i].lineKey,
                          items[i].qty - 1,
                        ),
                      ),
                      const SizedBox(width: 10),
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.end,
                        children: [
                          Text(
                            formatPaise(items[i].lineTotalPaise),
                            style: TazaType.price(size: 13.5, color: taza.ink),
                          ),
                          if (showMrpStrike &&
                              items[i].lineMrpPaise > items[i].lineTotalPaise)
                            Text(
                              formatPaise(items[i].lineMrpPaise),
                              key: Key('cart_line_mrp_${items[i].item.id}'),
                              style: TazaType.mrp(
                                size: 11,
                                color: taza.inkMuted,
                              ),
                            ),
                        ],
                      ),
                    ],
                  ),
                ),
                  ),
                ],
              ],
            ),
          ),
        ),

        // 3. Before you checkout responsive Cross-Sell Strip
        if (_crossSell.isNotEmpty) ...[
          const SizedBox(height: 20),
          const SectionHeader(title: 'Before you checkout'),
          const SizedBox(height: 10),
          LayoutBuilder(
            builder: (ctx, c) {
              final cols =
                  c.maxWidth >= 720 ? 5 : (c.maxWidth >= 520 ? 4 : 3);
              final cellW =
                  ((c.maxWidth - (cols - 1) * 8) / cols).clamp(90.0, 220.0);
              final tileExtent =
                  TazaProductCard.gridExtent(cellW, showEta: false);
              final count =
                  _crossSell.length < cols ? _crossSell.length : cols;
              return GridView.builder(
                shrinkWrap: true,
                physics: const NeverScrollableScrollPhysics(),
                gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                  crossAxisCount: cols,
                  crossAxisSpacing: 8,
                  mainAxisSpacing: 8,
                  mainAxisExtent: tileExtent,
                ),
                itemCount: count,
                itemBuilder: (_, i) {
                  final rec = _crossSell[i];
                  return TazaProductCard(
                    item: rec,
                    store: store,
                    showEta: false,
                    heroTagPrefix: 'cart_cross_sell_',
                    onTap: () => showInstamartProductPopup(
                      context,
                      item: rec,
                      siblingItems: _crossSell,
                      store: store,
                      returnPolicy: _storeDetail?.returnPolicy ??
                          const ReturnPolicy(),
                    ),
                    onAdd: (k) {
                      if (rec.variants.length > 1) {
                        showTazaVariantPickerSheet(
                          context,
                          item: rec,
                          store: store,
                        );
                        return;
                      }
                      state.addToCart(rec, store);
                      FlyToCartAnimator.launch(
                        context,
                        sourceKey: k,
                        accentColor: TazaColors.emeraldCart,
                      );
                      UserToast.success('Added ${rec.name}');
                    },
                  );
                },
              );
            },
          ),
        ],

        const SizedBox(height: 16),

        // 4. Apply Coupon Card with spring savings celebration pop
        TweenAnimationBuilder<double>(
          key: ValueKey('coupon_pop_${_appliedCoupon ?? 'none'}_${quote.couponDiscountPaise}'),
          duration: const Duration(milliseconds: 280),
          curve: Curves.easeOutBack,
          tween: Tween(
            begin: (_appliedCoupon != null && quote.couponDiscountPaise > 0)
                ? 0.94
                : 1.0,
            end: 1.0,
          ),
          builder: (_, scale, child) =>
              Transform.scale(scale: scale, child: child),
          child: InkWell(
            onTap: _openCouponsSheet,
            borderRadius: BorderRadius.circular(16),
            child: Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: (_appliedCoupon != null && quote.couponDiscountPaise > 0)
                    ? taza.mintBg.withValues(alpha: 0.55)
                    : taza.surface,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(
                  color: _appliedCoupon != null ? taza.mintBorder : taza.border,
                ),
              ),
              child: Row(
              children: [
                Icon(
                  Icons.confirmation_number_outlined,
                  color: _appliedCoupon != null ? taza.mintText : taza.cocoa,
                  size: 22,
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        _appliedCoupon != null
                            ? 'Coupon $_appliedCoupon applied'
                            : 'Apply Coupon',
                        style: TextStyle(
                          fontWeight: FontWeight.w800,
                          fontSize: 14.5,
                          color: taza.ink,
                        ),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        _appliedCoupon != null
                            ? (quote.couponDiscountPaise > 0
                                ? 'Saving ${formatPaise(quote.couponDiscountPaise)}'
                                : (quote.couponError ?? 'Applied to your order'))
                            : (bestCoupon != null
                                ? '${bestCoupon.code} available${bestCoupon.discountLabel != null ? ' for ${bestCoupon.discountLabel}' : ''}'
                                : 'Tap to browse or enter a promo code'),
                        style: TextStyle(
                          fontSize: 12,
                          color: _appliedCoupon != null
                              ? taza.mintText
                              : taza.inkMuted,
                        ),
                      ),
                    ],
                  ),
                ),
                if (_appliedCoupon != null)
                  TextButton(
                    onPressed: _removeCoupon,
                    child: Text(
                      'Remove',
                      style: TextStyle(
                        color: taza.dealRed,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  )
                else
                  Icon(Icons.chevron_right_rounded, color: taza.inkMuted),
              ],
            ),
          ),
        ),
        ),

        // 4b. "Have a Gift Card?" Card (Lookup, Verified Balance, Discount & Remove)
        if (giftCardsEnabled) ...[
          const SizedBox(height: 12),
          _buildGiftCardCard(quote),
        ],

        // 5. Loyalty Points Redeem Card (if enabled)
        if (_storeLoyalty != null && _storeLoyalty!.enabled) ...[
          const SizedBox(height: 12),
          Material(
            color: taza.surface,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(16),
              side: BorderSide(color: taza.border),
            ),
            clipBehavior: Clip.antiAlias,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
              child: _storeLoyalty!.enrolled
                ? SwitchListTile.adaptive(
                    contentPadding: EdgeInsets.zero,
                    activeTrackColor: taza.brand,
                    value: _redeemLoyalty,
                    onChanged: _storeLoyalty!.pointsBalance > 0
                        ? (v) {
                            setState(() => _redeemLoyalty = v);
                            _lastQuoteSignature = '';
                            _refreshServerQuote();
                          }
                        : null,
                    title: Text(
                      'Redeem ${_storeLoyalty!.pointsBalance} ${_storeLoyalty!.programName} pts',
                      style: TextStyle(
                        fontWeight: FontWeight.w700,
                        fontSize: 13.5,
                        color: taza.ink,
                      ),
                    ),
                    subtitle: const Text('Apply loyalty savings to this cart'),
                  )
                : Row(
                    children: [
                      const Icon(Icons.stars_rounded, color: TazaColors.warmGold),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Text(
                          'Join ${_storeLoyalty!.programName} to earn points',
                          style: TextStyle(
                            fontWeight: FontWeight.w700,
                            fontSize: 13,
                            color: taza.ink,
                          ),
                        ),
                      ),
                      TextButton(
                        onPressed: () async {
                          try {
                            final joined =
                                await state.api.joinStoreLoyalty(store.slug);
                            if (!mounted) return;
                            setState(() => _storeLoyalty = joined);
                            UserToast.success('Enrolled in store rewards!');
                          } catch (e) {
                            UserToast.error(e.toString());
                          }
                        },
                        child: const Text('Join Free'),
                      ),
                    ],
                  ),
            ),
          ),
        ],

        const SizedBox(height: 16),

        // 6. Bill Details Card (Image 8)
        _BillDetailsCard(
          key: const Key('cart_bill_summary_card'),
          title: 'Bill Details',
          quote: quote,
          quoting: _quoting,
          totalLabel: 'Grand Total',
          showMrpStrike: showMrpStrike,
        ),
      ],
      ),
    );
  }

  Widget _buildCheckoutStep(
    AppState state,
    MarketplaceStore store,
    CartQuote quote,
    String? etaText,
    List<PaymentGatewayOption> gateways,
  ) {
    final taza = context.taza;
    final addr = state.activeAddress;
    final hasAnySlots = _slots.any((s) => s.isAvailable) ||
        _tomorrowSlots.any((s) => s.isAvailable);
    final timingLabel = _selectedSlot != null
        ? 'Scheduled · ${_selectedSlot!.label}'
        : (etaText != null
            ? '${store.deliveryPromiseBadge ?? 'Express'} · $etaText'
            : (store.deliveryPromiseBadge ?? 'Standard Delivery'));

    final deliverySummarySub = (() {
      final parts = <String>[
        ..._selectedInstructions,
        if (_tipPaise > 0) 'Rider tip ${formatPaise(_tipPaise)}',
      ];
      return parts.isNotEmpty
          ? parts.join(' · ')
          : 'Add delivery instructions or rider tip';
    })();

    final effectiveStore = _storeDetail?.store ?? store;
    final giftCardsEnabled = _isGiftCardsEnabled(state, store, quote);
    if (!giftCardsEnabled) {
      _scheduleClearGiftCardIfNeeded();
    }
    return RefreshIndicator(
      color: taza.brand,
      onRefresh: () async {
        await _loadStoreCheckoutData();
        await _refreshServerQuote();
      },
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(16, 14, 16, 28),
        children: [
        if (!_effectiveIsOpen(effectiveStore)) ...[
          StoreClosedBanner(
            key: const Key('checkout_store_closed_banner'),
            store: effectiveStore,
            nextOpenLabel: _storeDetail?.nextOpenLabel,
            hoursLabel: _storeDetail?.hoursLabel,
            closedMessage: _storeDetail?.closedMessage,
            allowScheduledOrdersWhenClosed:
                _storeDetail?.allowScheduledOrdersWhenClosed,
            selectedSlotLabel: _selectedSlot?.label,
            onScheduleTap:
                _effectiveAllowScheduledWhenClosed(effectiveStore) && hasAnySlots
                    ? () => _openDeliveryOptionsSheet(quote)
                    : null,
          ),
          const SizedBox(height: 12),
        ],
        // 1. Delivering to Address Card (Image 11)
        Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            color: taza.surface,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: taza.border),
          ),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Container(
                width: 42,
                height: 42,
                decoration: BoxDecoration(
                  color: taza.peachSoft,
                  shape: BoxShape.circle,
                ),
                child: Icon(
                  Icons.home_outlined,
                  color: taza.isDark ? taza.brand : taza.cocoa,
                  size: 20,
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      addr != null
                          ? 'Delivering to ${addr.label}'
                          : 'Add Delivery Address',
                      style: TazaType.sectionTitle(size: 15, color: taza.ink),
                    ),
                    const SizedBox(height: 3),
                    Text(
                      addr?.formattedLine ??
                          'Required for accurate delivery ETA',
                      style: TextStyle(
                        fontSize: 12.5,
                        color: taza.inkMuted,
                        height: 1.35,
                      ),
                    ),
                  ],
                ),
              ),
              TextButton(
                onPressed: () => Navigator.of(context).push(
                  MaterialPageRoute<void>(
                    builder: (_) => const AddressBookScreen(selectMode: true),
                  ),
                ),
                child: Text(
                  'Change',
                  style: TextStyle(
                    fontWeight: FontWeight.w700,
                    color: taza.isDark ? taza.brand : taza.cocoa,
                  ),
                ),
              ),
            ],
          ),
        ),

        const SizedBox(height: 12),

        // 2. Delivery Summary Card with Edit -> Image 10 DeliveryOptionsSheet (Image 11)
        InkWell(
          key: const Key('checkout_delivery_summary_card'),
          onTap: () => _openDeliveryOptionsSheet(quote),
          borderRadius: BorderRadius.circular(16),
          child: Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              color: taza.surface,
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: taza.border),
            ),
            child: Column(
              children: [
                Row(
                  children: [
                    Icon(
                      _selectedSlot != null
                          ? Icons.schedule_rounded
                          : Icons.bolt_rounded,
                      color: taza.isDark ? taza.brand : taza.cocoa,
                      size: 22,
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            timingLabel,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TazaType.price(size: 15, color: taza.ink),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            deliverySummarySub,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: TazaType.eta(
                              size: 12.5,
                              color: taza.inkMuted,
                              weight: FontWeight.w500,
                            ),
                          ),
                        ],
                      ),
                    ),
                    TextButton(
                      key: const Key('checkout_delivery_edit_btn'),
                      onPressed: () => _openDeliveryOptionsSheet(quote),
                      child: Text(
                        'Edit',
                        style: TextStyle(
                          fontWeight: FontWeight.w700,
                          color: taza.isDark ? taza.brand : taza.cocoa,
                        ),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),

        const SizedBox(height: 20),

        // 3. Payment Method Single Grouped Card (or 100% Gift Card coverage banner)
        Text(
          'Payment Method',
          style: TazaType.sectionTitle(size: 16.5, color: taza.ink),
        ),
        const SizedBox(height: 10),
        if (quote.giftCardDiscountPaise > 0 &&
            quote.effectivePayablePaise == 0) ...[
          Container(
            key: const Key('checkout_gift_card_full_coverage_banner'),
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              color: taza.mintBg,
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: taza.mintBorder),
            ),
            child: Row(
              children: [
                Icon(
                  Icons.card_giftcard_rounded,
                  color: taza.mintText,
                  size: 24,
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Covered 100% by Gift Card',
                        style: TextStyle(
                          fontFamily: AppTheme.fontFamily,
                          fontWeight: FontWeight.w800,
                          fontSize: 14.5,
                          color: taza.mintText,
                        ),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        'Your gift card covers the full ${formatPaise(quote.grandTotalPaise)} order. No additional payment required.',
                        style: TextStyle(
                          fontSize: 12,
                          color: taza.mintText,
                          fontWeight: FontWeight.w500,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ] else ...[
          if (quote.giftCardDiscountPaise > 0 &&
              quote.effectivePayablePaise > 0) ...[
            Container(
              key: const Key('checkout_gift_card_partial_banner'),
              margin: const EdgeInsets.only(bottom: 10),
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
              decoration: BoxDecoration(
                color: taza.mintBg,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: taza.mintBorder),
              ),
              child: Row(
                children: [
                  Icon(
                    Icons.card_giftcard_rounded,
                    color: taza.mintText,
                    size: 18,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      'Gift Card covers ${formatPaise(quote.giftCardDiscountPaise)} · Pay remaining ${formatPaise(quote.effectivePayablePaise)} below',
                      style: TextStyle(
                        fontFamily: AppTheme.fontFamily,
                        fontSize: 12,
                        fontWeight: FontWeight.w700,
                        color: taza.mintText,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],
          Container(
            decoration: BoxDecoration(
              color: taza.surface,
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: taza.border),
            ),
            clipBehavior: Clip.antiAlias,
            child: Column(
              children: [
                for (var i = 0; i < gateways.length; i++) ...[
                  if (i > 0) Divider(height: 1, color: taza.border),
                  Builder(
                    builder: (_) {
                      final gw = gateways[i];
                      final isCod = gw.provider.toLowerCase() == 'cod';
                      final codUnavailable = isCod && !quote.codEligible;
                      final selected = _selectedPayment == gw.provider;
                      final subtitleText = gw.subtitle ?? 'Instant checkout';
                      final codFeeBadgePaise = isCod
                          ? (quote.codFeeConfigPaise > 0
                              ? quote.codFeeConfigPaise
                              : quote.codFeePaise)
                          : 0;
                      final codReasonText =
                          quote.codReason?.trim().isNotEmpty == true
                              ? quote.codReason!.trim()
                              : 'Cash on Delivery is unavailable for this order.';
                      final codInstructionsText =
                          quote.codInstructions?.trim();

                      return InkWell(
                        key: Key('payment_option_${gw.provider}'),
                        onTap: () {
                          if (codUnavailable) {
                            UserToast.warning(codReasonText);
                            return;
                          }
                          if (_selectedPayment == gw.provider) return;
                          setState(() => _selectedPayment = gw.provider);
                          _lastQuoteSignature = _buildQuoteSignature(state);
                          _checkoutIdempotencyKey = null;
                          _refreshServerQuote();
                        },
                        child: AnimatedContainer(
                          duration: const Duration(milliseconds: 180),
                          color: codUnavailable
                              ? taza.canvas.withValues(alpha: 0.65)
                              : (selected ? taza.peachSoft : Colors.transparent),
                          padding: const EdgeInsets.symmetric(
                            horizontal: 14,
                            vertical: 14,
                          ),
                          child: Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Padding(
                                padding: const EdgeInsets.only(top: 1),
                                child: Icon(
                                  _gatewayIcon(gw.provider),
                                  size: 22,
                                  color: codUnavailable
                                      ? taza.inkMuted.withValues(alpha: 0.55)
                                      : (selected
                                          ? (taza.isDark
                                              ? taza.brand
                                              : taza.cocoa)
                                          : taza.inkMuted),
                                ),
                              ),
                              const SizedBox(width: 12),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Wrap(
                                      spacing: 6,
                                      runSpacing: 4,
                                      crossAxisAlignment:
                                          WrapCrossAlignment.center,
                                      children: [
                                        Text(
                                          gw.label,
                                          style: TextStyle(
                                            fontFamily: AppTheme.fontFamily,
                                            fontWeight: FontWeight.w800,
                                            fontSize: 14.5,
                                            color: codUnavailable
                                                ? taza.inkMuted
                                                : taza.ink,
                                          ),
                                        ),
                                        if (isCod && codFeeBadgePaise > 0)
                                          Container(
                                            key: const Key(
                                              'payment_cod_fee_badge',
                                            ),
                                            padding: const EdgeInsets.symmetric(
                                              horizontal: 7,
                                              vertical: 2,
                                            ),
                                            decoration: BoxDecoration(
                                              color: codUnavailable
                                                  ? taza.border
                                                      .withValues(alpha: 0.45)
                                                  : taza.peachSoft,
                                              borderRadius:
                                                  BorderRadius.circular(99),
                                              border: Border.all(
                                                color: codUnavailable
                                                    ? taza.border
                                                    : taza.brand
                                                        .withValues(alpha: 0.4),
                                              ),
                                            ),
                                            child: Text(
                                              '+${formatPaise(codFeeBadgePaise)} fee',
                                              style: TazaType.badge(
                                                size: 10.5,
                                                color: codUnavailable
                                                    ? taza.inkMuted
                                                    : (taza.isDark
                                                        ? taza.brand
                                                        : taza.cocoa),
                                                weight: FontWeight.w700,
                                              ),
                                            ),
                                          ),
                                        if (codUnavailable)
                                          Container(
                                            key: const Key(
                                              'payment_cod_unavailable_badge',
                                            ),
                                            padding: const EdgeInsets.symmetric(
                                              horizontal: 7,
                                              vertical: 2,
                                            ),
                                            decoration: BoxDecoration(
                                              color: taza.dealRed
                                                  .withValues(alpha: 0.12),
                                              borderRadius:
                                                  BorderRadius.circular(99),
                                              border: Border.all(
                                                color: taza.dealRed
                                                    .withValues(alpha: 0.35),
                                              ),
                                            ),
                                            child: Text(
                                              'Unavailable',
                                              style: TazaType.badge(
                                                size: 10,
                                                color: taza.dealRed,
                                                weight: FontWeight.w700,
                                              ),
                                            ),
                                          ),
                                      ],
                                    ),
                                    const SizedBox(height: 2),
                                    Text(
                                      subtitleText,
                                      style: TazaType.eta(
                                        size: 12,
                                        color: codUnavailable
                                            ? taza.inkMuted
                                                .withValues(alpha: 0.72)
                                            : taza.inkMuted,
                                        weight: FontWeight.w500,
                                      ),
                                    ),
                                    if (codUnavailable) ...[
                                      const SizedBox(height: 6),
                                      Row(
                                        crossAxisAlignment:
                                            CrossAxisAlignment.start,
                                        children: [
                                          Padding(
                                            padding:
                                                const EdgeInsets.only(top: 1),
                                            child: Icon(
                                              Icons.error_outline_rounded,
                                              size: 14,
                                              color: taza.dealRed,
                                            ),
                                          ),
                                          const SizedBox(width: 5),
                                          Expanded(
                                            child: Text(
                                              codReasonText,
                                              key: const Key(
                                                'payment_cod_reason',
                                              ),
                                              style: TextStyle(
                                                fontFamily: AppTheme.fontFamily,
                                                fontSize: 12,
                                                fontWeight: FontWeight.w600,
                                                color: taza.dealRed,
                                                height: 1.3,
                                              ),
                                            ),
                                          ),
                                        ],
                                      ),
                                    ] else if (isCod &&
                                        selected &&
                                        codInstructionsText != null &&
                                        codInstructionsText.isNotEmpty) ...[
                                      const SizedBox(height: 6),
                                      Container(
                                        key: const Key(
                                          'payment_cod_instructions',
                                        ),
                                        width: double.infinity,
                                        padding: const EdgeInsets.symmetric(
                                          horizontal: 10,
                                          vertical: 7,
                                        ),
                                        decoration: BoxDecoration(
                                          color: taza.surface
                                              .withValues(alpha: 0.85),
                                          borderRadius:
                                              BorderRadius.circular(10),
                                          border: Border.all(
                                            color: taza.border,
                                          ),
                                        ),
                                        child: Row(
                                          crossAxisAlignment:
                                              CrossAxisAlignment.start,
                                          children: [
                                            Padding(
                                              padding:
                                                  const EdgeInsets.only(top: 1),
                                              child: Icon(
                                                Icons.info_outline_rounded,
                                                size: 14,
                                                color: taza.inkMuted,
                                              ),
                                            ),
                                            const SizedBox(width: 6),
                                            Expanded(
                                              child: Text(
                                                codInstructionsText,
                                                style: TextStyle(
                                                  fontFamily:
                                                      AppTheme.fontFamily,
                                                  fontSize: 11.5,
                                                  fontWeight: FontWeight.w500,
                                                  color: taza.inkMuted,
                                                  height: 1.35,
                                                ),
                                              ),
                                            ),
                                          ],
                                        ),
                                      ),
                                    ],
                                  ],
                                ),
                              ),
                              const SizedBox(width: 8),
                              Padding(
                                padding: const EdgeInsets.only(top: 1),
                                child: codUnavailable
                                    ? Icon(
                                        Icons.block_rounded,
                                        size: 20,
                                        color: taza.dealRed
                                            .withValues(alpha: 0.75),
                                      )
                                    : Container(
                                        width: 22,
                                        height: 22,
                                        decoration: BoxDecoration(
                                          shape: BoxShape.circle,
                                          border: Border.all(
                                            color: selected
                                                ? (taza.isDark
                                                    ? taza.brand
                                                    : taza.cocoa)
                                                : taza.inkMuted,
                                            width: selected ? 2 : 1.5,
                                          ),
                                        ),
                                        alignment: Alignment.center,
                                        child: selected
                                            ? Container(
                                                width: 10,
                                                height: 10,
                                                decoration: BoxDecoration(
                                                  color: taza.isDark
                                                      ? taza.brand
                                                      : taza.cocoa,
                                                  shape: BoxShape.circle,
                                                ),
                                              )
                                            : null,
                                      ),
                              ),
                            ],
                          ),
                        ),
                      );
                    },
                  ),
                ],
              ],
            ),
          ),
          if (_isCheckoutBlockedByCod(quote)) ...[
            const SizedBox(height: 10),
            Container(
              key: const Key('checkout_cod_blocked_banner'),
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              decoration: BoxDecoration(
                color: taza.dealRed.withValues(alpha: 0.08),
                borderRadius: BorderRadius.circular(12),
                border: Border.all(
                  color: taza.dealRed.withValues(alpha: 0.3),
                ),
              ),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Padding(
                    padding: const EdgeInsets.only(top: 1),
                    child: Icon(
                      Icons.warning_amber_rounded,
                      size: 18,
                      color: taza.dealRed,
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      gateways.any((g) => g.provider.toLowerCase() != 'cod')
                          ? 'Cash on Delivery cannot be used for this order. Select an online payment option above or adjust your cart.'
                          : 'Cash on Delivery cannot be used for this order. Please adjust your cart to meet COD order limits.',
                      style: TextStyle(
                        fontFamily: AppTheme.fontFamily,
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: taza.dealRed,
                        height: 1.35,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ],

        // 3b. "Have a Gift Card?" Card at Checkout
        if (giftCardsEnabled) ...[
          const SizedBox(height: 16),
          _buildGiftCardCard(quote),
        ],
        const SizedBox(height: 14),

        // 4. Order Summary Card (Image 9)
        _BillDetailsCard(
          title: 'Order Summary',
          quote: quote,
          quoting: _quoting,
          totalLabel: 'Total Payable',
          showMrpStrike: _storeDetail?.showMrpStrike ?? state.showMrpStrike,
        ),
      ],
      ),
    );
  }

  Widget _buildGiftCardCard(CartQuote quote) {
    final taza = context.taza;
    final hasApplied = _appliedGiftCardCode != null &&
        _appliedGiftCardCode!.trim().isNotEmpty;
    final appliedBalancePaise = quote.appliedGiftCard?.balancePaise ??
        _verifiedGiftCard?.balancePaise ??
        0;
    final appliedDiscPaise = quote.giftCardDiscountPaise > 0
        ? quote.giftCardDiscountPaise
        : (quote.appliedGiftCard?.appliedPaise ?? 0);
    final errText = _giftCardLookupError ?? quote.giftCardError;

    return Container(
      key: const Key('cart_gift_card_section'),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: taza.surface,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(
          color: hasApplied ? taza.mintBorder : taza.border,
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          InkWell(
            key: const Key('cart_gc_toggle_btn'),
            onTap: hasApplied
                ? null
                : () => setState(() => _giftCardExpanded = !_giftCardExpanded),
            borderRadius: BorderRadius.circular(10),
            child: Row(
              children: [
                Icon(
                  Icons.card_giftcard_rounded,
                  color: hasApplied ? taza.mintText : taza.cocoa,
                  size: 22,
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        hasApplied
                            ? 'Gift Card $_appliedGiftCardCode applied'
                            : 'Have a Gift Card?',
                        style: TextStyle(
                          fontWeight: FontWeight.w800,
                          fontSize: 14.5,
                          color: taza.ink,
                        ),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        hasApplied
                            ? 'Verified balance ${formatPaise(appliedBalancePaise)}'
                                '${appliedDiscPaise > 0 ? ' · Saving ${formatPaise(appliedDiscPaise)}' : ''}'
                            : 'Redeem your store gift card or voucher code',
                        style: TextStyle(
                          fontSize: 12,
                          color: hasApplied ? taza.mintText : taza.inkMuted,
                        ),
                      ),
                    ],
                  ),
                ),
                if (hasApplied)
                  TextButton(
                    key: const Key('cart_gc_remove_btn'),
                    onPressed: _removeGiftCard,
                    child: Text(
                      'Remove',
                      style: TextStyle(
                        color: taza.dealRed,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  )
                else
                  Icon(
                    _giftCardExpanded
                        ? Icons.keyboard_arrow_up_rounded
                        : Icons.keyboard_arrow_down_rounded,
                    color: taza.inkMuted,
                  ),
              ],
            ),
          ),
          if (!hasApplied && _giftCardExpanded) ...[
            const SizedBox(height: 12),
            Row(
              children: [
                Expanded(
                  child: TextField(
                    key: const Key('cart_gc_code_input'),
                    controller: _giftCardCodeCtrl,
                    textCapitalization: TextCapitalization.characters,
                    onSubmitted: (_) => _applyGiftCard(),
                    decoration: const InputDecoration(
                      hintText: 'Enter code (e.g. SXGC-...)',
                      isDense: true,
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                SizedBox(
                  height: 44,
                  child: FilledButton(
                    key: const Key('cart_gc_apply_btn'),
                    onPressed: _lookingUpGiftCard ? null : _applyGiftCard,
                    style: FilledButton.styleFrom(
                      backgroundColor: taza.brand,
                      padding: const EdgeInsets.symmetric(horizontal: 14),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(10),
                      ),
                    ),
                    child: _lookingUpGiftCard
                        ? const SizedBox(
                            width: 16,
                            height: 16,
                            child: CircularProgressIndicator(
                              strokeWidth: 2,
                              color: Colors.white,
                            ),
                          )
                        : const Text(
                            'Apply',
                            style: TextStyle(
                              fontWeight: FontWeight.w800,
                              color: Colors.white,
                            ),
                          ),
                  ),
                ),
              ],
            ),
            if (_giftCardRequiresPin) ...[
              const SizedBox(height: 8),
              TextField(
                key: const Key('cart_gc_pin_input'),
                controller: _giftCardPinCtrl,
                obscureText: true,
                keyboardType: TextInputType.number,
                onSubmitted: (_) => _applyGiftCard(),
                decoration: const InputDecoration(
                  hintText: 'Enter 4-digit Gift Card PIN',
                  prefixIcon: Icon(Icons.pin_outlined, size: 18),
                  isDense: true,
                ),
              ),
            ],
            if (errText != null && errText.isNotEmpty) ...[
              const SizedBox(height: 8),
              Text(
                errText,
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  color: taza.dealRed,
                ),
              ),
            ],
          ],
        ],
      ),
    );
  }

  Widget _buildCartBottomBar(AppState state, CartQuote quote) {
    final taza = context.taza;
    final addr = state.activeAddress;
    return Container(
      decoration: BoxDecoration(
        color: taza.surface,
        border: Border(top: BorderSide(color: taza.border)),
      ),
      child: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 10, 16, 14),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              // Address Strip
              Row(
                children: [
                  Icon(Icons.home_outlined, size: 17, color: taza.ink),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      addr != null
                          ? addr.shortTitle
                          : 'Select delivery address',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 12.5,
                        fontWeight: FontWeight.w600,
                        color: taza.ink,
                      ),
                    ),
                  ),
                  TextButton(
                    onPressed: () => Navigator.of(context).push(
                      MaterialPageRoute<void>(
                        builder: (_) =>
                            const AddressBookScreen(selectMode: true),
                      ),
                    ),
                    style: TextButton.styleFrom(
                      padding: const EdgeInsets.symmetric(horizontal: 6),
                      minimumSize: Size.zero,
                      tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                    ),
                    child: Text(
                      'Change',
                      style: TextStyle(
                        fontWeight: FontWeight.w700,
                        fontSize: 13,
                        color: taza.isDark ? taza.brand : taza.cocoa,
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              // Burnt-Orange Proceed to Checkout CTA (Image 7 & 8)
              SizedBox(
                width: double.infinity,
                height: 54,
                child: FilledButton(
                  key: const Key('cart_proceed_checkout_btn'),
                  onPressed: () => setState(() => _step = 1),
                  style: FilledButton.styleFrom(
                    backgroundColor: taza.brand,
                    padding: const EdgeInsets.symmetric(horizontal: 18),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(14),
                    ),
                  ),
                  child: Row(
                    children: [
                      Flexible(
                        flex: 0,
                        child: Column(
                          mainAxisAlignment: MainAxisAlignment.center,
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            FittedBox(
                              fit: BoxFit.scaleDown,
                              alignment: Alignment.centerLeft,
                              child: Text(
                                formatPaise(quote.effectivePayablePaise),
                                maxLines: 1,
                                style: TazaType.price(
                                  size: 16,
                                  color: Colors.white,
                                ),
                              ),
                            ),
                            Text(
                              'TOTAL',
                              maxLines: 1,
                              style: TextStyle(
                                fontSize: 9.5,
                                fontWeight: FontWeight.w700,
                                letterSpacing: 0.6,
                                color: Colors.white.withValues(alpha: 0.85),
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Align(
                          alignment: Alignment.centerRight,
                          child: FittedBox(
                            fit: BoxFit.scaleDown,
                            alignment: Alignment.centerRight,
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Text(
                                  'Proceed to Checkout',
                                  maxLines: 1,
                                  style: TextStyle(
                                    fontFamily: AppTheme.fontFamily,
                                    fontSize: 15,
                                    fontWeight: FontWeight.w800,
                                    color: Colors.white,
                                  ),
                                ),
                                const SizedBox(width: 6),
                                const Icon(
                                  Icons.arrow_forward_rounded,
                                  color: Colors.white,
                                  size: 18,
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildCheckoutBottomBar(MarketplaceStore store, CartQuote quote) {
    final taza = context.taza;
    final blockedByClosed = _isCheckoutBlockedByClosedHours(store);
    final blockedByCod = !blockedByClosed && _isCheckoutBlockedByCod(quote);
    final hasOnlineGateway =
        _gateways.any((g) => g.provider.toLowerCase() != 'cod');
    final nextOpen = _effectiveNextOpenLabel(store);
    final isCoveredByGiftCard =
        quote.giftCardDiscountPaise > 0 && quote.effectivePayablePaise == 0;
    final isBlocked = blockedByClosed || blockedByCod;
    final ctaLabel = blockedByClosed
        ? 'Closed · ${(nextOpen != null && nextOpen.trim().isNotEmpty) ? nextOpen.trim() : 'Opens Soon'}'
        : blockedByCod
            ? 'COD Unavailable'
            : isCoveredByGiftCard
                ? 'Place Order · Covered 100% by Gift Card'
                : (_selectedPayment == 'cod'
                    ? 'Place Order · ${formatPaise(quote.effectivePayablePaise)}'
                    : 'Pay ${formatPaise(quote.effectivePayablePaise)}');

    return Container(
      decoration: BoxDecoration(
        color: taza.surface,
        border: Border(top: BorderSide(color: taza.border)),
      ),
      child: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 14),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              SizedBox(
                width: double.infinity,
                height: 54,
                child: FilledButton.icon(
                  key: const Key('cart_place_order_btn'),
                  onPressed: (_placingOrder || isBlocked)
                      ? null
                      : () => _placeOrder(quote),
                  icon: _placingOrder
                      ? const SizedBox(
                          width: 20,
                          height: 20,
                          child: CircularProgressIndicator(
                            strokeWidth: 2.3,
                            color: Colors.white,
                          ),
                        )
                      : Icon(
                          blockedByClosed
                              ? Icons.schedule_rounded
                              : blockedByCod
                                  ? Icons.block_rounded
                                  : Icons.lock_outline_rounded,
                          size: 19,
                        ),
                  label: Text(
                    ctaLabel,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TazaType.price(
                      size: isBlocked ? 14.5 : 16,
                      color: isBlocked ? taza.inkMuted : Colors.white,
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 8),
              Text(
                blockedByClosed
                    ? (_effectiveAllowScheduledWhenClosed(store)
                        ? 'Select a delivery slot above to schedule your order'
                        : 'Ordering resumes automatically when the store reopens')
                    : blockedByCod
                        ? (hasOnlineGateway
                            ? 'Switch to online payment above or adjust your cart'
                            : 'Adjust your cart to meet Cash on Delivery order limits')
                        : '100% encrypted & instant refund guarantee',
                style: TextStyle(
                  fontSize: 11.5,
                  color: blockedByCod ? taza.dealRed : taza.inkMuted,
                  fontWeight: FontWeight.w500,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _BillDetailsCard extends StatelessWidget {
  const _BillDetailsCard({
    super.key,
    required this.title,
    required this.quote,
    required this.quoting,
    required this.totalLabel,
    this.showMrpStrike = true,
  });

  final String title;
  final CartQuote quote;
  final bool quoting;
  final String totalLabel;
  final bool showMrpStrike;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    return Container(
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
              Text(
                title,
                style: TazaType.sectionTitle(size: 16, color: taza.ink),
              ),
              const Spacer(),
              if (quoting)
                const SizedBox(
                  width: 15,
                  height: 15,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              else if (quote.isServerQuoted)
                const TazaMintBadge(label: 'LIVE QUOTE', fontSize: 9.5),
            ],
          ),
          const SizedBox(height: 12),
          _BillLineRow(
            label: 'Item total',
            value: formatPaise(quote.subtotalPaise),
            strikeValue: showMrpStrike && quote.mrpTotalPaise > quote.subtotalPaise
                ? formatPaise(quote.mrpTotalPaise)
                : null,
          ),
          if (quote.itemSavingsPaise > 0)
            _BillLineRow(
              label: 'MRP savings',
              value: '-${formatPaise(quote.itemSavingsPaise)}',
              isMint: true,
            ),
          if (quote.promoDiscountPaise > 0)
            _BillLineRow(
              key: const Key('bill_auto_promo_row'),
              label: quote.appliedPromotions.length == 1
                  ? quote.appliedPromotions.first.name
                  : 'Auto Promotion',
              value: '-${formatPaise(quote.promoDiscountPaise)}',
              isMint: true,
            ),
          if (quote.couponDiscountPaise > 0)
            _BillLineRow(
              label: 'Coupon (${quote.appliedCouponCode ?? 'PROMO'})',
              value: '-${formatPaise(quote.couponDiscountPaise)}',
              isMint: true,
            ),
          if (quote.loyaltyDiscountPaise > 0)
            _BillLineRow(
              label: 'Loyalty discount',
              value: '-${formatPaise(quote.loyaltyDiscountPaise)}',
              isMint: true,
            ),
          if (quote.giftCardDiscountPaise > 0)
            _BillLineRow(
              key: const Key('bill_gift_card_row'),
              label:
                  'Gift Card${quote.appliedGiftCard != null ? ' (${quote.appliedGiftCard!.code})' : ''}',
              value: '-${formatPaise(quote.giftCardDiscountPaise)}',
              isMint: true,
            ),
          if (quote.packagingFeePaise > 0)
            _BillLineRow(
              label: 'Handling fee',
              value: formatPaise(quote.packagingFeePaise),
            ),
          if (quote.codFeePaise > 0)
            _BillLineRow(
              key: const Key('bill_cod_fee_row'),
              label: 'Cash on Delivery Fee',
              value: formatPaise(quote.codFeePaise),
            ),
          if (quote.taxEnabled && quote.taxPaise > 0)
            _BillLineRow(
              key: const Key('bill_tax_row'),
              label: 'Taxes & GST',
              value: formatPaise(quote.taxPaise),
            ),
          if (quote.tipPaise > 0)
            _BillLineRow(
              key: const Key('bill_rider_tip_row'),
              label: 'Rider tip',
              value: formatPaise(quote.tipPaise),
            ),
          // Delivery fee with strikeout + mint FREE badge (Image 11)
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: Row(
              children: [
                Text(
                  'Delivery fee',
                  style: TextStyle(fontSize: 13.5, color: taza.inkMuted),
                ),
                const Spacer(),
                if (quote.deliveryFeePaise == 0) ...[
                  if (quote.standardDeliveryFeePaise != null &&
                      quote.standardDeliveryFeePaise! > 0) ...[
                    Text(
                      formatPaise(quote.standardDeliveryFeePaise!),
                      style: TazaType.mrp(size: 12, color: taza.inkMuted),
                    ),
                    const SizedBox(width: 6),
                  ],
                  const TazaMintBadge(label: 'FREE', fontSize: 10.5),
                ] else
                  Text(
                    formatPaise(quote.deliveryFeePaise),
                    style: TazaType.price(
                      size: 13.5,
                      color: taza.ink,
                      weight: FontWeight.w600,
                    ),
                  ),
              ],
            ),
          ),
          Divider(height: 18, color: taza.border),
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      totalLabel,
                      style: TazaType.sectionTitle(size: 16, color: taza.ink),
                    ),
                    if (quote.giftCardDiscountPaise > 0 &&
                        quote.effectivePayablePaise == 0) ...[
                      const SizedBox(height: 3),
                      const TazaMintBadge(
                        label: 'Covered 100% by Gift Card',
                        fontSize: 10,
                      ),
                    ],
                  ],
                ),
              ),
              Text(
                formatPaise(quote.effectivePayablePaise),
                key: const Key('cart_grand_total_text'),
                style: TazaType.price(size: 19, color: taza.ink),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _BillLineRow extends StatelessWidget {
  const _BillLineRow({
    super.key,
    required this.label,
    required this.value,
    this.strikeValue,
    this.isMint = false,
  });

  final String label;
  final String value;
  final String? strikeValue;
  final bool isMint;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Row(
        children: [
          Expanded(
            child: Text(
              label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(fontSize: 13.5, color: taza.inkMuted),
            ),
          ),
          const SizedBox(width: 8),
          if (strikeValue != null) ...[
            Text(
              strikeValue!,
              style: TazaType.mrp(size: 12, color: taza.inkMuted),
            ),
            const SizedBox(width: 6),
          ],
          Text(
            value,
            style: TazaType.price(
              size: 13.5,
              color: isMint ? taza.mintText : taza.ink,
              weight: FontWeight.w600,
            ),
          ),
        ],
      ),
    );
  }
}

class _DeliveryOptionsResult {
  const _DeliveryOptionsResult({
    this.selectedSlot,
    required this.instructions,
    required this.tipPaise,
  });

  final DeliverySlot? selectedSlot;
  final Set<String> instructions;
  final int tipPaise;
}

/// Image 10 Reference: Dedicated `Delivery Options & Tip` Bottom Sheet
/// (Doorstep Delivery Only — Express or Scheduled Today/Tomorrow).
class _DeliveryOptionsSheet extends StatefulWidget {
  const _DeliveryOptionsSheet({
    required this.store,
    required this.storeDetail,
    required this.itemCount,
    required this.quote,
    required this.todayIso,
    required this.tomorrowIso,
    required this.todaySlots,
    required this.tomorrowSlots,
    required this.onFetchSlotsForDate,
    required this.initialSlot,
    required this.initialInstructions,
    required this.initialTipPaise,
  });

  final MarketplaceStore store;
  final StorefrontDetail? storeDetail;
  final int itemCount;
  final CartQuote quote;
  final String todayIso;
  final String tomorrowIso;
  final List<DeliverySlot> todaySlots;
  final List<DeliverySlot> tomorrowSlots;
  final Future<List<DeliverySlot>> Function(String dateIso) onFetchSlotsForDate;
  final DeliverySlot? initialSlot;
  final Set<String> initialInstructions;
  final int initialTipPaise;

  @override
  State<_DeliveryOptionsSheet> createState() => _DeliveryOptionsSheetState();
}

class _DeliveryOptionsSheetState extends State<_DeliveryOptionsSheet> {
  static const List<(String, IconData)> _instructionPresets = [
    ('Leave at door', Icons.door_front_door_outlined),
    ("Don't ring bell", Icons.notifications_off_outlined),
    ('Call on arrival', Icons.call_outlined),
    ('Leave with guard', Icons.verified_user_outlined),
  ];

  static const List<int> _tipOptionsPaise = [1000, 2000, 3000, 5000];

  DeliverySlot? _slot;
  late Set<String> _instructions;
  late int _tipPaise;
  late String _selectedDateIso;
  late List<DeliverySlot> _todaySlots;
  late List<DeliverySlot> _tomorrowSlots;
  bool _loadingSlotsForDate = false;

  @override
  void initState() {
    super.initState();
    _todaySlots = List<DeliverySlot>.from(widget.todaySlots);
    _tomorrowSlots = List<DeliverySlot>.from(widget.tomorrowSlots);
    _slot = widget.initialSlot;
    _instructions = Set<String>.from(widget.initialInstructions);
    _tipPaise = widget.initialTipPaise;
    if (_slot?.date == widget.tomorrowIso ||
        (_todaySlots.isEmpty && _tomorrowSlots.isNotEmpty)) {
      _selectedDateIso = widget.tomorrowIso;
    } else {
      _selectedDateIso = widget.todayIso;
    }
  }

  List<DeliverySlot> get _activeDateSlots =>
      _selectedDateIso == widget.tomorrowIso ? _tomorrowSlots : _todaySlots;

  bool get _hasAnySlots => _todaySlots.isNotEmpty || _tomorrowSlots.isNotEmpty;

  int get _baseWithoutTipAndDelivery =>
      (widget.quote.grandTotalPaise -
              widget.quote.tipPaise -
              widget.quote.deliveryFeePaise)
          .clamp(0, 1 << 30);

  int get _previewDeliveryFee {
    if (_slot != null) return _slot!.feePaise;
    return widget.quote.deliveryFeePaise;
  }

  int get _previewTotalPaise {
    return (_baseWithoutTipAndDelivery + _previewDeliveryFee + _tipPaise)
        .clamp(0, 1 << 30);
  }

  void _selectExpress() {
    HapticFeedback.selectionClick();
    setState(() {
      _slot = null;
    });
  }

  void _selectScheduled(DeliverySlot slot) {
    HapticFeedback.selectionClick();
    setState(() {
      _slot = slot;
    });
  }

  Future<void> _selectSlotDate(String dateIso) async {
    if (_selectedDateIso == dateIso) return;
    HapticFeedback.selectionClick();
    setState(() {
      _selectedDateIso = dateIso;
      _loadingSlotsForDate = true;
    });
    try {
      final fetched = (await widget.onFetchSlotsForDate(dateIso))
          .where((s) => s.isAvailable)
          .toList();
      if (!mounted) return;
      setState(() {
        if (dateIso == widget.tomorrowIso) {
          _tomorrowSlots = fetched;
        } else {
          _todaySlots = fetched;
        }
        if (fetched.isNotEmpty && _slot != null) {
          _slot = fetched.first;
        }
        _loadingSlotsForDate = false;
      });
    } catch (_) {
      if (mounted) setState(() => _loadingSlotsForDate = false);
    }
  }

  void _toggleInstruction(String label) {
    HapticFeedback.selectionClick();
    setState(() {
      if (!_instructions.remove(label)) {
        _instructions.add(label);
      }
    });
  }

  void _toggleTip(int paise) {
    HapticFeedback.selectionClick();
    setState(() {
      _tipPaise = _tipPaise == paise ? 0 : paise;
    });
  }

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final etaText = formatEtaOrNull(
      widget.store.etaMinutes,
      fallbackLabel: widget.storeDetail?.deliveryPromiseLabel ??
          widget.store.deliveryPromiseLabel,
    );
    final expressTitle = etaText != null
        ? '${widget.storeDetail?.deliveryPromiseBadge ?? widget.store.deliveryPromiseBadge ?? 'Express'} · $etaText'
        : (widget.storeDetail?.deliveryPromiseBadge ??
            widget.store.deliveryPromiseBadge ??
            'Standard Delivery');
    final isExpressSelected = _slot == null;
    final isScheduledSelected = _slot != null;
    final activeFg = taza.isDark ? taza.brand : taza.cocoa;
    final firstAvailableSlot = _activeDateSlots.isNotEmpty
        ? _activeDateSlots.first
        : (_todaySlots.isNotEmpty
            ? _todaySlots.first
            : (_tomorrowSlots.isNotEmpty ? _tomorrowSlots.first : null));

    return ConstrainedBox(
      constraints: BoxConstraints(
        maxHeight: MediaQuery.of(context).size.height * 0.90,
      ),
      child: Material(
        key: const Key('delivery_options_sheet'),
        color: taza.canvas,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
        clipBehavior: Clip.antiAlias,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            // Header Bar (Image 10)
            Container(
              color: taza.surface,
              padding: const EdgeInsets.fromLTRB(8, 10, 16, 12),
              child: Column(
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
                  const SizedBox(height: 8),
                  Row(
                    children: [
                      IconButton(
                        onPressed: () => Navigator.of(context).pop(),
                        icon: Icon(Icons.arrow_back_rounded, color: taza.ink),
                      ),
                      const SizedBox(width: 4),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'Delivery Options & Tip',
                              style: TazaType.sectionTitle(
                                size: 18,
                                color: taza.ink,
                              ),
                            ),
                            Text(
                              '${widget.store.name} · ${widget.itemCount} ${widget.itemCount == 1 ? 'item' : 'items'}',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TazaType.eta(
                                size: 12,
                                color: taza.inkMuted,
                                weight: FontWeight.w500,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
            Divider(height: 1, color: taza.border),

            // Body
            Flexible(
              child: SingleChildScrollView(
                padding: const EdgeInsets.fromLTRB(16, 16, 16, 20),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    // 1. Choose delivery speed (Doorstep Delivery Only — F-27)
                    Text(
                      'Choose delivery speed',
                      style: TazaType.sectionTitle(size: 16, color: taza.ink),
                    ),
                    const SizedBox(height: 12),

                    // Express / Standard Delivery card
                    _SpeedOptionCard(
                      key: const Key('delivery_speed_express'),
                      icon: Icons.bolt_rounded,
                      title: expressTitle,
                      subtitle: 'Fastest delivery to your door',
                      feePaise: widget.quote.deliveryFeePaise,
                      selected: isExpressSelected,
                      highlightFreeBadge: isExpressSelected,
                      onTap: _selectExpress,
                    ),

                    // Schedule for later card (Today & Tomorrow slots — F-32)
                    if (_hasAnySlots && firstAvailableSlot != null) ...[
                      const SizedBox(height: 10),
                      _SpeedOptionCard(
                        key: const Key('delivery_speed_schedule'),
                        icon: Icons.schedule_rounded,
                        title: 'Schedule for later',
                        subtitle: _slot != null
                            ? [
                                if (_slot!.date != null) _slot!.date!,
                                _slot!.label,
                              ].join(', ')
                            : firstAvailableSlot.label,
                        feePaise:
                            _slot?.feePaise ?? firstAvailableSlot.feePaise,
                        selected: isScheduledSelected,
                        highlightFreeBadge: isScheduledSelected,
                        onTap: () =>
                            _selectScheduled(_slot ?? firstAvailableSlot),
                      ),
                      if (isScheduledSelected) ...[
                        const SizedBox(height: 10),
                        Row(
                          children: [
                            ChoiceChip(
                              key: const Key('delivery_slot_date_today'),
                              label: const Text('Today'),
                              selected: _selectedDateIso == widget.todayIso,
                              selectedColor: taza.peachSoft,
                              side: BorderSide(
                                color: _selectedDateIso == widget.todayIso
                                    ? taza.brand
                                    : taza.border,
                              ),
                              onSelected: (_) =>
                                  _selectSlotDate(widget.todayIso),
                            ),
                            const SizedBox(width: 8),
                            ChoiceChip(
                              key: const Key('delivery_slot_date_tomorrow'),
                              label: const Text('Tomorrow'),
                              selected: _selectedDateIso == widget.tomorrowIso,
                              selectedColor: taza.peachSoft,
                              side: BorderSide(
                                color: _selectedDateIso == widget.tomorrowIso
                                    ? taza.brand
                                    : taza.border,
                              ),
                              onSelected: (_) =>
                                  _selectSlotDate(widget.tomorrowIso),
                            ),
                          ],
                        ),
                        const SizedBox(height: 10),
                        if (_loadingSlotsForDate)
                          const Padding(
                            padding: EdgeInsets.symmetric(vertical: 12),
                            child: Center(
                              child: SizedBox(
                                width: 20,
                                height: 20,
                                child: CircularProgressIndicator(strokeWidth: 2),
                              ),
                            ),
                          )
                        else if (_activeDateSlots.isEmpty)
                          Padding(
                            padding: const EdgeInsets.symmetric(vertical: 8),
                            child: Text(
                              'No slots available for this date. Try another day.',
                              style: TextStyle(
                                fontSize: 12.5,
                                color: taza.inkMuted,
                              ),
                            ),
                          )
                        else
                          Wrap(
                            spacing: 8,
                            runSpacing: 8,
                            children: _activeDateSlots.map((slot) {
                              final sel = _slot?.id == slot.id &&
                                  _slot?.date == slot.date;
                              return InkWell(
                                key: Key('delivery_slot_chip_${slot.id}'),
                                onTap: () => _selectScheduled(slot),
                                borderRadius: BorderRadius.circular(99),
                                child: Container(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 12,
                                    vertical: 8,
                                  ),
                                  decoration: BoxDecoration(
                                    color: sel ? taza.peachSoft : taza.surface,
                                    borderRadius: BorderRadius.circular(99),
                                    border: Border.all(
                                      color: sel ? taza.brand : taza.border,
                                      width: sel ? 1.5 : 1,
                                    ),
                                  ),
                                  child: Text(
                                    slot.feePaise > 0
                                        ? '${slot.label} (+${formatPaise(slot.feePaise)})'
                                        : slot.label,
                                    style: TazaType.eta(
                                      size: 12,
                                      color: sel ? activeFg : taza.ink,
                                      weight: sel
                                          ? FontWeight.w800
                                          : FontWeight.w600,
                                    ),
                                  ),
                                ),
                              );
                            }).toList(),
                          ),
                      ],
                    ],

                    // 2. Delivery instructions
                    const SizedBox(height: 22),
                    Text(
                      'Delivery instructions',
                      style: TazaType.sectionTitle(size: 16, color: taza.ink),
                    ),
                    const SizedBox(height: 12),
                    Wrap(
                      spacing: 8,
                      runSpacing: 10,
                      children: _instructionPresets.map((entry) {
                        final (label, icon) = entry;
                        final sel = _instructions.contains(label);
                        return InkWell(
                          key: Key('instruction_$label'),
                          onTap: () => _toggleInstruction(label),
                          borderRadius: BorderRadius.circular(99),
                          child: AnimatedContainer(
                            duration: const Duration(milliseconds: 160),
                            padding: const EdgeInsets.symmetric(
                              horizontal: 14,
                              vertical: 10,
                            ),
                            decoration: BoxDecoration(
                              color: sel ? taza.peachSoft : taza.surface,
                              borderRadius: BorderRadius.circular(99),
                              border: Border.all(
                                color: sel ? taza.brand : taza.border,
                                width: sel ? 1.5 : 1,
                              ),
                            ),
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Icon(
                                  icon,
                                  size: 16,
                                  color: sel ? activeFg : taza.ink,
                                ),
                                const SizedBox(width: 7),
                                Text(
                                  label,
                                  style: TextStyle(
                                    fontFamily: AppTheme.fontFamily,
                                    fontSize: 13,
                                    fontWeight: sel
                                        ? FontWeight.w800
                                        : FontWeight.w600,
                                    color: sel ? activeFg : taza.ink,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        );
                      }).toList(),
                    ),

                    // 3. Tip your delivery partner card (Image 10)
                    const SizedBox(height: 22),
                    Container(
                      key: const Key('tip_partner_card'),
                      padding: const EdgeInsets.all(16),
                      decoration: BoxDecoration(
                        color: taza.surface,
                        borderRadius: BorderRadius.circular(18),
                        border: Border.all(color: taza.border),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      'Tip your delivery partner',
                                      style: TazaType.sectionTitle(
                                        size: 16,
                                        color: taza.ink,
                                      ),
                                    ),
                                    const SizedBox(height: 3),
                                    Text(
                                      '100% of your tip goes directly to your rider',
                                      style: TextStyle(
                                        fontFamily: AppTheme.fontFamily,
                                        fontSize: 12.5,
                                        color: taza.inkMuted,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                              const SizedBox(width: 10),
                              Container(
                                width: 42,
                                height: 42,
                                decoration: BoxDecoration(
                                  color: taza.peachSoft,
                                  shape: BoxShape.circle,
                                ),
                                child: Icon(
                                  Icons.two_wheeler_rounded,
                                  color: activeFg,
                                  size: 21,
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 14),
                          Row(
                            children: List.generate(
                              _tipOptionsPaise.length,
                              (i) {
                                final paise = _tipOptionsPaise[i];
                                final sel = _tipPaise == paise;
                                return Expanded(
                                  child: Padding(
                                    padding: EdgeInsets.only(
                                      right: i < _tipOptionsPaise.length - 1
                                          ? 8
                                          : 0,
                                    ),
                                    child: InkWell(
                                      key: Key('tip_option_$paise'),
                                      onTap: () => _toggleTip(paise),
                                      borderRadius: BorderRadius.circular(12),
                                      child: AnimatedContainer(
                                        duration:
                                            const Duration(milliseconds: 160),
                                        height: 44,
                                        decoration: BoxDecoration(
                                          color: sel
                                              ? taza.peachSoft
                                              : taza.surface,
                                          borderRadius:
                                              BorderRadius.circular(12),
                                          border: Border.all(
                                            color: sel
                                                ? taza.brand
                                                : taza.border,
                                            width: sel ? 1.6 : 1,
                                          ),
                                        ),
                                        alignment: Alignment.center,
                                        child: Text(
                                          formatPaise(paise),
                                          style: TazaType.price(
                                            size: 14,
                                            color: sel ? activeFg : taza.ink,
                                            weight: FontWeight.w800,
                                          ),
                                        ),
                                      ),
                                    ),
                                  ),
                                );
                              },
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),

            // Sticky Bottom Bar (Image 10)
            Container(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 16),
              decoration: BoxDecoration(
                color: taza.surface,
                border: Border(top: BorderSide(color: taza.border)),
              ),
              child: SafeArea(
                top: false,
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            _tipPaise > 0
                                ? 'Total with ${formatPaise(_tipPaise)} tip'
                                : 'Estimated total',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TazaType.eta(
                              size: 12,
                              color: taza.inkMuted,
                              weight: FontWeight.w500,
                            ),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            formatPaise(_previewTotalPaise),
                            key: const Key('delivery_options_preview_total'),
                            style: TazaType.price(size: 20, color: taza.ink),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 14),
                    Expanded(
                      flex: 2,
                      child: SizedBox(
                        height: 52,
                        child: FilledButton(
                          key: const Key('delivery_options_save_btn'),
                          onPressed: () => Navigator.of(context).pop(
                            _DeliveryOptionsResult(
                              selectedSlot: _slot,
                              instructions: _instructions,
                              tipPaise: _tipPaise,
                            ),
                          ),
                          style: FilledButton.styleFrom(
                            backgroundColor: taza.brand,
                            shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(14),
                            ),
                          ),
                          child: const Text('Save & Continue'),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _SpeedOptionCard extends StatelessWidget {
  const _SpeedOptionCard({
    super.key,
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.feePaise,
    required this.selected,
    required this.highlightFreeBadge,
    required this.onTap,
  });

  final IconData icon;
  final String title;
  final String subtitle;
  final int feePaise;
  final bool selected;
  final bool highlightFreeBadge;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final activeFg = taza.isDark ? taza.brand : taza.cocoa;
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(16),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 160),
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: selected ? taza.peachSoft : taza.surface,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(
            color: selected ? taza.brand : taza.border,
            width: selected ? 1.6 : 1,
          ),
        ),
        child: Row(
          children: [
            Container(
              width: 42,
              height: 42,
              decoration: BoxDecoration(
                color: selected ? taza.surface : taza.highlightTile,
                borderRadius: BorderRadius.circular(12),
              ),
              child: Icon(
                icon,
                color: selected ? activeFg : taza.ink,
                size: 21,
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    title,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TazaType.price(
                      size: 15,
                      color: taza.ink,
                      weight: FontWeight.w800,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    subtitle,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontFamily: AppTheme.fontFamily,
                      fontSize: 12.5,
                      color: taza.inkMuted,
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(width: 8),
            if (feePaise == 0)
              (highlightFreeBadge
                  ? const TazaMintBadge(label: 'FREE', fontSize: 11)
                  : Text(
                      'FREE',
                      style: TazaType.badge(
                        size: 12,
                        color: taza.inkMuted,
                        weight: FontWeight.w700,
                      ),
                    ))
            else
              Text(
                formatPaise(feePaise),
                style: TazaType.price(
                  size: 13.5,
                  color: taza.ink,
                  weight: FontWeight.w700,
                ),
              ),
          ],
        ),
      ),
    );
  }
}

/// Image 2 Reference: Cart View Transition Loader with Taza Delivery House Icon
/// & warm-stone Address Skeleton — eliminates blank flash & raw spinners!
class _CartAddressSkeletonLoader extends StatefulWidget {
  const _CartAddressSkeletonLoader({
    super.key,
    required this.address,
    required this.storeName,
    required this.showBack,
    required this.onBack,
  });

  final ShopperAddress? address;
  final String? storeName;
  final bool showBack;
  final VoidCallback onBack;

  @override
  State<_CartAddressSkeletonLoader> createState() =>
      _CartAddressSkeletonLoaderState();
}

class _CartAddressSkeletonLoaderState extends State<_CartAddressSkeletonLoader>
    with SingleTickerProviderStateMixin {
  late final AnimationController _pulseCtrl;
  late final Animation<double> _pulseScale;

  @override
  void initState() {
    super.initState();
    _pulseCtrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1100),
    );
    _pulseScale = Tween<double>(begin: 0.96, end: 1.04).animate(
      _pulseCtrl.drive(CurveTween(curve: Curves.easeInOut)),
    );
    if (!tazaIsTestBinding()) {
      _pulseCtrl.repeat(reverse: true);
    }
  }

  @override
  void dispose() {
    _pulseCtrl.dispose();
    super.dispose();
  }

  Widget _warmBar({required double widthFactor, double height = 11}) {
    return FractionallySizedBox(
      alignment: Alignment.centerLeft,
      widthFactor: widthFactor,
      child: TazaShimmerBox(
        height: height,
        borderRadius: 6,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final addr = widget.address;
    final heading = addr != null
        ? 'Delivering to ${addr.label}'
        : 'Delivering to your address';
    final subline = (addr != null && addr.fullAddress.trim().isNotEmpty)
        ? addr.fullAddress
        : (widget.storeName != null
            ? 'Preparing your cart from ${widget.storeName} & checking live stock...'
            : 'Preparing your cart & checking live stock...');

    return SafeArea(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // Top Circular White Back Button (Image 2)
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 10, 14, 10),
            child: widget.showBack
                ? InkWell(
                    onTap: widget.onBack,
                    borderRadius: BorderRadius.circular(99),
                    child: Container(
                      width: 40,
                      height: 40,
                      decoration: BoxDecoration(
                        color: taza.surface,
                        shape: BoxShape.circle,
                        border: Border.all(color: taza.border),
                        boxShadow: [
                          BoxShadow(
                            color: Colors.black
                                .withValues(alpha: taza.isDark ? 0.25 : 0.05),
                            blurRadius: 8,
                            offset: const Offset(0, 2),
                          ),
                        ],
                      ),
                      child: Icon(
                        Icons.chevron_left_rounded,
                        color: taza.ink,
                        size: 24,
                      ),
                    ),
                  )
                : const SizedBox(height: 40),
          ),

          // Upper 2 Groups of Smooth Animated Warm-Stone Shimmer Bars (Image 2)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                _warmBar(widthFactor: 0.54, height: 14),
                const SizedBox(height: 10),
                _warmBar(widthFactor: 0.72, height: 9),
                const SizedBox(height: 8),
                _warmBar(widthFactor: 0.34, height: 9),
                const SizedBox(height: 28),
                _warmBar(widthFactor: 0.54, height: 14),
                const SizedBox(height: 10),
                _warmBar(widthFactor: 0.72, height: 9),
                const SizedBox(height: 8),
                _warmBar(widthFactor: 0.34, height: 9),
              ],
            ),
          ),

          // Center Hero Focus: Gently Pulsing Taza Delivery House Icon + Address (Image 2)
          Expanded(
            child: Center(
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 32),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    ScaleTransition(
                      scale: _pulseScale,
                      child: const _TazaDeliveryHouseIcon(
                        key: Key('cart_delivery_house_icon'),
                        size: 74,
                      ),
                    ),
                    const SizedBox(height: 16),
                    Text(
                      heading,
                      textAlign: TextAlign.center,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TazaType.sectionTitle(size: 18, color: taza.ink),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      subline,
                      textAlign: TextAlign.center,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontFamily: AppTheme.fontFamily,
                        fontSize: 13,
                        height: 1.4,
                        color: taza.inkMuted,
                        fontWeight: FontWeight.w500,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),

          // Bottom Shimmer Section mimicking Bottom Address Bar + Sticky CTA (Image 2)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
            child: Row(
              children: [
                const TazaShimmerBox(width: 34, height: 34, borderRadius: 10),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      _warmBar(widthFactor: 0.56, height: 12),
                      const SizedBox(height: 7),
                      _warmBar(widthFactor: 0.34, height: 9),
                    ],
                  ),
                ),
                const SizedBox(width: 12),
                const TazaShimmerBox(width: 48, height: 14, borderRadius: 6),
              ],
            ),
          ),
          Divider(height: 1, color: taza.border),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 14),
            child: Row(
              children: [
                SizedBox(
                  width: 92,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: const [
                      TazaShimmerBox(width: 78, height: 12, borderRadius: 6),
                      SizedBox(height: 7),
                      TazaShimmerBox(width: 56, height: 10, borderRadius: 6),
                    ],
                  ),
                ),
                const SizedBox(width: 14),
                const Expanded(
                  child: TazaShimmerBox(height: 48, borderRadius: 14),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// Custom vector Taza Delivery House illustration (warm amber-orange roof & door
/// with crisp `1.85px` deep espresso outline — matching Image 2 in Taza's palette).
class _TazaDeliveryHouseIcon extends StatelessWidget {
  const _TazaDeliveryHouseIcon({
    super.key,
    this.size = 72,
  });

  final double size;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    return SizedBox(
      width: size,
      height: size,
      child: CustomPaint(
        size: Size.square(size),
        painter: _TazaDeliveryHousePainter(
          wallFill: taza.isDark
              ? const Color(0xFFE09F3E)
              : const Color(0xFFF6C350),
          doorFill: taza.isDark
              ? TazaColors.brandDark.withValues(alpha: 0.85)
              : const Color(0xFFF29C38),
          strokeColor: taza.isDark
              ? const Color(0xFFF5EFE8)
              : const Color(0xFF4A2212),
        ),
      ),
    );
  }
}

class _TazaDeliveryHousePainter extends CustomPainter {
  const _TazaDeliveryHousePainter({
    required this.wallFill,
    required this.doorFill,
    required this.strokeColor,
  });

  final Color wallFill;
  final Color doorFill;
  final Color strokeColor;

  @override
  void paint(Canvas canvas, Size size) {
    final sx = size.width / 64.0;
    final sy = size.height / 64.0;
    canvas.scale(sx, sy);

    final fillPaint = Paint()
      ..color = wallFill
      ..style = PaintingStyle.fill;

    final doorPaint = Paint()
      ..color = doorFill
      ..style = PaintingStyle.fill;

    final stroke = Paint()
      ..color = strokeColor
      ..style = PaintingStyle.stroke
      ..strokeWidth = 3.2
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;

    // Chimney on right roof slope
    final chimney = RRect.fromRectAndCorners(
      const Rect.fromLTWH(42, 13, 8, 13),
      topLeft: const Radius.circular(1.5),
      topRight: const Radius.circular(1.5),
    );
    canvas.drawRRect(chimney, fillPaint);
    canvas.drawRRect(chimney, stroke);

    // Main house body + rounded gable roof
    final housePath = Path()
      ..moveTo(10, 29)
      ..lineTo(29.8, 12.2)
      ..quadraticBezierTo(32, 10.4, 34.2, 12.2)
      ..lineTo(54, 29)
      ..lineTo(54, 54)
      ..lineTo(10, 54)
      ..close();
    canvas.drawPath(housePath, fillPaint);
    canvas.drawPath(housePath, stroke);

    // Subtle attic window dash
    canvas.drawLine(const Offset(27, 26.5), const Offset(37, 26.5), stroke);

    // Arched front doorway
    final doorPath = Path()
      ..moveTo(23.5, 54)
      ..lineTo(23.5, 42)
      ..quadraticBezierTo(23.5, 34.5, 32, 34.5)
      ..quadraticBezierTo(40.5, 34.5, 40.5, 42)
      ..lineTo(40.5, 54)
      ..close();
    canvas.drawPath(doorPath, doorPaint);
    canvas.drawPath(doorPath, stroke);

    // Crisp ground baseline
    canvas.drawLine(const Offset(6, 54), const Offset(58, 54), stroke);
  }

  @override
  bool shouldRepaint(covariant _TazaDeliveryHousePainter oldDelegate) =>
      oldDelegate.wallFill != wallFill ||
      oldDelegate.doorFill != doorFill ||
      oldDelegate.strokeColor != strokeColor;
}
