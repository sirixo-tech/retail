import 'dart:math' as math;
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
import '../../widgets/taza_animations.dart';
import '../../widgets/taza_error_view.dart';
import '../../widgets/taza_glass.dart';
import '../../widgets/taza_product_card.dart';
import '../address/address_book_screen.dart';
import '../orders/order_celebration_screen.dart';
import '../search/global_search_screen.dart';
import '../store/instamart_product_sheet.dart';
import 'in_app_upi_payment_sheet.dart';

/// Blinkit-grade unified single-screen Checkout (Reference Images 7, 8, 9 & 11)
/// in Taza's theme & colors (Doorstep Delivery Only):
/// - Cool neutral `#F4F6FB` canvas with crisp pure-white `16px` hairline cards
/// - Circular back, bold `Checkout`, circular search & `Share` pill top bar
/// - Conditional backend-only Special Deals card + Auto-Applied Promo banner
/// - Delivery ETA + Grouped Shipment Card with `Move to wishlist` & stacked stepper/price
/// - Backend-driven `"You might also like"` horizontal carousel (strictly hiding OOS & cart items)
/// - Coupons / Free Delivery card + Gift Card & Loyalty cards
/// - Icon-prefixed Bill Details card with wavy/scalloped total savings ribbon
/// - End-to-end wired Add GSTIN card (15-char Indian GSTIN validation)
/// - Interactive horizontal Delivery Instructions cards (+ Schedule & Tip sheet)
/// - Sticky Checkout Dock: Address strip + `PAY USING ▲` (opens Image 11 Select Payment Method sheet
///   showing ONLY backend-enabled gateways) + `₹TOTAL | Place Order ▸` with 5-second cancelable COD countdown
class CartCheckoutScreen extends StatefulWidget {
  const CartCheckoutScreen({super.key, this.isStandalone = false});

  final bool isStandalone;

  /// In widget tests, bypasses the 5-second COD countdown wait by default so
  /// unrelated checkout tests stay fast. Set to `false` in dedicated COD
  /// countdown tests to verify full 5s countdown, Cancel abort, and auto-submit!
  static bool bypassCodCountdownInTests = true;

  @override
  State<CartCheckoutScreen> createState() => _CartCheckoutScreenState();
}

class _CartCheckoutScreenState extends State<CartCheckoutScreen> {
  static const Uuid _uuid = Uuid();
  static final RegExp _gstinRegex = RegExp(
    r'^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$',
  );

  static const List<(String, IconData)> _quickInstructionCards = [
    ('Leave at door', Icons.door_front_door_outlined),
    ('Leave with security', Icons.verified_user_outlined),
    ('Avoid calling', Icons.phone_disabled_outlined),
    ("Don't ring bell", Icons.notifications_off_outlined),
  ];

  final TextEditingController _couponCtrl = TextEditingController();
  final TextEditingController _giftCardCodeCtrl = TextEditingController();
  final TextEditingController _giftCardPinCtrl = TextEditingController();

  CartQuote? _quote;
  bool _quoting = false;
  bool _initialQuoteLoaded = false;
  String? _quoteError;
  bool _placingOrder = false;
  StorefrontDetail? _storeDetail;
  List<ProductItem> _crossSell = const [];
  String? _recommendationsHeadline;
  List<StorePromotion> _storePromotions = const [];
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
  String? _customNote;
  String? _gstin;
  String _selectedPayment = 'cod';
  bool _redeemLoyalty = false;
  String? _loadedSlug;
  AppState? _loadedState;
  String _lastQuoteSignature = '';
  String _lastRecSignature = '';
  int _quoteSeq = 0;
  int _recSeq = 0;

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
      _lastRecSignature = '';
      _checkoutIdempotencyKey = null;
      _checkoutAttemptSignature = '';
      return;
    }

    if (_loadedSlug != store.slug || _loadedState != state) {
      _loadedSlug = store.slug;
      _loadedState = state;
      _initialQuoteLoaded = false;
      _quoteError = null;
      _checkoutIdempotencyKey = null;
      _checkoutAttemptSignature = '';
      _storeDetail = state.activeStoreDetail?.store.slug == store.slug
          ? state.activeStoreDetail
          : null;
      _storePromotions = state.activeStore?.slug == store.slug
          ? List<StorePromotion>.from(state.activeStorePromotions)
          : const [];
      _lastRecSignature = _buildRecSignature(state);
      WidgetsBinding.instance
          .addPostFrameCallback((_) => _loadStoreCheckoutData());
    } else {
      final recSig = _buildRecSignature(state);
      if (recSig != _lastRecSignature) {
        _lastRecSignature = recSig;
        WidgetsBinding.instance
            .addPostFrameCallback((_) => _refreshRecommendations());
      }
    }

    final sig = _buildQuoteSignature(state);
    if (sig != _lastQuoteSignature) {
      _lastQuoteSignature = sig;
      _checkoutIdempotencyKey = null;
      WidgetsBinding.instance
          .addPostFrameCallback((_) => _refreshServerQuote());
    }
  }

  String _buildRecSignature(AppState state) {
    final ids = state.cartItems.map((c) => c.item.id).toSet().toList()..sort();
    return '${ids.join(',')}|${state.cartSubtotalPaise}';
  }

  String _buildQuoteSignature(AppState state) {
    final itemsSig =
        state.cartItems.map((c) => '${c.lineKey}:${c.qty}').join(',');
    final addr = state.activeAddress;
    return '$itemsSig|${_appliedCoupon ?? ''}|${_appliedGiftCardCode ?? ''}|${_appliedGiftCardPin ?? ''}|delivery|${_selectedSlot?.id ?? ''}|${_selectedSlot?.date ?? ''}|$_tipPaise|$_redeemLoyalty|$_selectedPayment|${_gstin ?? ''}|${addr?.pincode ?? ''}|${addr?.state ?? ''}';
  }

  String _buildCheckoutAttemptSignature(
    AppState state,
    MarketplaceStore store,
    ShopperAddress address,
  ) {
    final sortedInstructions = _selectedInstructions.toList()..sort();
    return '${store.slug}|${_buildQuoteSignature(state)}|${address.id}|$_selectedPayment|${sortedInstructions.join(',')}|${_customNote ?? ''}|${_gstin ?? ''}';
  }

  String? _composeDeliveryNote() {
    final parts = <String>[
      ..._selectedInstructions,
      if (_customNote != null && _customNote!.trim().isNotEmpty)
        _customNote!.trim(),
    ];
    if (parts.isEmpty) return null;
    return parts.join(' · ');
  }

  Future<void> _refreshRecommendations() async {
    if (!mounted) return;
    final state = AppStateScope.of(context);
    final store = state.cartStore;
    if (store == null || state.cartItems.isEmpty) return;
    final seq = ++_recSeq;
    try {
      final res = await state.api.fetchRecommendationsWithMeta(
        store.slug,
        cartItemIds: state.cartItems.map((c) => c.item.id).toList(),
        cartSubtotalPaise: state.cartSubtotalPaise,
        storeName: store.name,
      );
      if (!mounted || seq != _recSeq) return;
      setState(() {
        _crossSell = res.items;
        _recommendationsHeadline = res.matchedHeadline;
      });
    } catch (_) {}
  }

  Future<void> _loadStoreCheckoutData() async {
    if (!mounted) return;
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
      state.api.fetchRecommendationsWithMeta(
        store.slug,
        cartItemIds: state.cartItems.map((c) => c.item.id).toList(),
        cartSubtotalPaise: state.cartSubtotalPaise,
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
      state.api
          .fetchStorePromotions(store.slug)
          .catchError((_) => const <StorePromotion>[]),
    ]);

    if (!mounted) return;
    final recResult = results[0] as RecommendationsResult;
    final gateways = List<PaymentGatewayOption>.from(
      results[3] as List<PaymentGatewayOption>,
    )..removeWhere((g) {
        final p = g.provider.toLowerCase();
        return p == 'wallet' || p == 'khata' || p == 'store_credit';
      });
    final detail = results[5] as StorefrontDetail;
    final loadedPromos = results[7] as List<StorePromotion>;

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
      _crossSell = recResult.items;
      _recommendationsHeadline = recResult.matchedHeadline;
      _coupons = results[1] as List<CouponItem>;
      _slots = todaySlots;
      _tomorrowSlots = tomorrowSlots;
      _gateways = gateways;
      if (!_gateways.any((g) => g.provider == _selectedPayment)) {
        _selectedPayment = _gateways.first.provider;
      }
      _storeLoyalty = results[4] as LoyaltyProgramInfo;
      _storePromotions = loadedPromos.isNotEmpty
          ? loadedPromos
          : (state.activeStore?.slug == store.slug
              ? List<StorePromotion>.from(state.activeStorePromotions)
              : const []);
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
    if (!mounted) return;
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
        gstin: _gstin,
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

  Future<void> _shareCart(
    MarketplaceStore store,
    List<CartItem> items,
    CartQuote quote,
  ) async {
    final buf = StringBuffer()..writeln('My Cart at ${store.name}:');
    for (final line in items) {
      final unit = line.item.packUnitLabel.isNotEmpty
          ? ' (${line.item.packUnitLabel})'
          : '';
      buf.writeln(
        '• ${line.qty} × ${line.item.name}$unit — ${formatPaise(line.lineTotalPaise)}',
      );
    }
    buf.writeln('Total: ${formatPaise(quote.effectivePayablePaise)}');
    try {
      await Clipboard.setData(ClipboardData(text: buf.toString().trim()));
    } catch (_) {}
    UserToast.success('Cart summary copied to share!');
  }

  Future<void> _moveToWishlist(
    AppState state,
    MarketplaceStore store,
    CartItem cartLine,
  ) async {
    HapticFeedback.lightImpact();
    try {
      if (!state.isFavourite(store.slug, cartLine.item.id)) {
        await state.toggleFavourite(store.slug, cartLine.item);
      }
    } catch (_) {
      // Keep local UX smooth even if remote favourite sync fails
    }
    state.updateCartQty(cartLine.lineKey, 0);
    UserToast.success('Moved ${cartLine.item.name} to wishlist');
  }

  Future<void> _openGstinSheet() async {
    final updated = await showModalBottomSheet<String?>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _GstinEntrySheet(
        initialGstin: _gstin,
        gstinRegex: _gstinRegex,
      ),
    );

    if (updated == null || !mounted) return;
    setState(() {
      _gstin = updated.isEmpty ? null : updated;
    });
    _lastQuoteSignature = '';
    _checkoutIdempotencyKey = null;
    await _refreshServerQuote();
    if (_gstin != null) {
      UserToast.success('GSTIN $_gstin added for tax invoice');
    } else {
      UserToast.info('GSTIN removed');
    }
  }

  Future<void> _openCustomNoteSheet() async {
    final result = await showModalBottomSheet<String?>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _CustomNoteSheet(initialNote: _customNote),
    );
    if (result == null || !mounted) return;
    setState(() {
      _customNote = result.isEmpty ? null : result;
      _checkoutIdempotencyKey = null;
    });
  }

  Future<void> _openPaymentMethodSheet(
    AppState state,
    CartQuote quote,
    List<PaymentGatewayOption> displayGateways,
  ) async {
    final picked = await showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _SelectPaymentMethodSheet(
        gateways: displayGateways,
        selectedProvider: _selectedPayment,
        quote: quote,
      ),
    );
    if (picked == null || !mounted) return;
    if (picked == _selectedPayment) return;
    setState(() => _selectedPayment = picked);
    _lastQuoteSignature = _buildQuoteSignature(state);
    _checkoutIdempotencyKey = null;
    await _refreshServerQuote();
  }

  Future<bool> _showCodCountdownSheet(int payablePaise) async {
    final result = await showModalBottomSheet<bool>(
      context: context,
      isDismissible: true,
      enableDrag: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _CodCountdownSheet(payablePaise: payablePaise),
    );
    return result == true;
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
                    style: TazaType.meta(size: 13, color: taza.inkMuted),
                  ),
                )
              else
                ..._coupons.map(
                  (c) => Container(
                    margin: const EdgeInsets.only(bottom: 10),
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: taza.checkoutCanvas,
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
                                  style: TazaType.meta(
                                    size: 12,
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
                            style: TazaType.button(
                              size: 13,
                              color: taza.brand,
                              weight: FontWeight.w800,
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

    // 5-second cancelable COD countdown right BEFORE calling checkout API (#6)
    final isCoveredByGiftCard =
        quote.giftCardDiscountPaise > 0 && quote.effectivePayablePaise == 0;
    final shouldShowCodCountdown =
        _selectedPayment.toLowerCase() == 'cod' &&
        !isCoveredByGiftCard &&
        !(tazaIsTestBinding() && CartCheckoutScreen.bypassCodCountdownInTests);
    if (shouldShowCodCountdown) {
      final confirmed =
          await _showCodCountdownSheet(quote.effectivePayablePaise);
      if (!confirmed || !mounted) {
        if (mounted) {
          UserToast.info('Order cancelled before placing');
        }
        return;
      }
    }

    // Hold a stable Idempotency-Key across retries of the same checkout attempt (F-16).
    final attemptSig =
        _buildCheckoutAttemptSignature(state, effectiveStore, address);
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
        gstin: _gstin,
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

  String _shortPaymentMethodLabel(
    String provider,
    List<PaymentGatewayOption> gateways,
    bool isCoveredByGiftCard,
  ) {
    if (isCoveredByGiftCard) return 'Gift Card';
    return switch (provider.toLowerCase()) {
      'cod' => 'Cash on Delivery',
      'upi' => 'UPI Instant Pay',
      'razorpay' => 'UPI / Razorpay',
      'phonepe' => 'PhonePe UPI',
      'paytm' => 'Paytm UPI',
      'stripe' => 'Card (Stripe)',
      _ => gateways
              .where((g) => g.provider == provider)
              .map((g) => g.label)
              .firstOrNull ??
          provider.toUpperCase(),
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
      ..removeWhere((g) {
        final p = g.provider.toLowerCase();
        return p == 'wallet' || p == 'khata' || p == 'store_credit';
      });
    if (displayGateways.isEmpty) {
      displayGateways.add(PaymentGatewayOption.fromProvider('cod'));
    }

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
      backgroundColor: taza.checkoutCanvas,
      appBar: AppBar(
        backgroundColor: taza.checkoutCanvas,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        toolbarHeight: 58,
        automaticallyImplyLeading: false,
        leadingWidth: 56,
        leading: Center(
          child: InkWell(
            key: const Key('checkout_back_btn'),
            onTap: () {
              if (Navigator.of(context).canPop()) {
                Navigator.of(context).pop();
              } else {
                state.setTabIndex(0);
              }
            },
            borderRadius: BorderRadius.circular(99),
            child: Container(
              width: 38,
              height: 38,
              decoration: BoxDecoration(
                color: taza.surface,
                shape: BoxShape.circle,
                border: Border.all(color: taza.border),
                boxShadow: [
                  BoxShadow(
                    color: Colors.black.withValues(
                      alpha: taza.isDark ? 0.22 : 0.04,
                    ),
                    blurRadius: 6,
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
          ),
        ),
        titleSpacing: 4,
        title: Text(
          'Checkout',
          style: TazaType.screenTitle(size: 17.5, color: taza.ink),
        ),
        actions: [
          if (items.isNotEmpty && store != null) ...[
            Center(
              child: InkWell(
                key: const Key('checkout_search_btn'),
                onTap: () => Navigator.of(context).push(
                  TazaPageRoute<void>(
                    builder: (_) => const GlobalSearchScreen(),
                  ),
                ),
                borderRadius: BorderRadius.circular(99),
                child: Container(
                  width: 38,
                  height: 38,
                  decoration: BoxDecoration(
                    color: taza.surface,
                    shape: BoxShape.circle,
                    border: Border.all(color: taza.border),
                    boxShadow: [
                      BoxShadow(
                        color: Colors.black.withValues(
                          alpha: taza.isDark ? 0.22 : 0.04,
                        ),
                        blurRadius: 6,
                        offset: const Offset(0, 2),
                      ),
                    ],
                  ),
                  child: Icon(
                    Icons.search_rounded,
                    color: taza.ink,
                    size: 19,
                  ),
                ),
              ),
            ),
            const SizedBox(width: 8),
            Center(
              child: Padding(
                padding: const EdgeInsets.only(right: 12),
                child: InkWell(
                  key: const Key('checkout_share_btn'),
                  onTap: () => _shareCart(store, items, quote),
                  borderRadius: BorderRadius.circular(99),
                  child: Container(
                    height: 38,
                    padding: const EdgeInsets.symmetric(horizontal: 12),
                    decoration: BoxDecoration(
                      color: taza.surface,
                      borderRadius: BorderRadius.circular(99),
                      border: Border.all(color: taza.border),
                      boxShadow: [
                        BoxShadow(
                          color: Colors.black.withValues(
                            alpha: taza.isDark ? 0.22 : 0.04,
                          ),
                          blurRadius: 6,
                          offset: const Offset(0, 2),
                        ),
                      ],
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(
                          Icons.shopping_cart_outlined,
                          color: taza.ink,
                          size: 16,
                        ),
                        const SizedBox(width: 5),
                        Text(
                          'Share',
                          style: TazaType.button(
                            size: 13,
                            color: taza.ink,
                            weight: FontWeight.w700,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ],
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
          : _buildUnifiedCheckoutBody(
              state,
              store,
              items,
              quote,
              etaText,
              displayGateways,
            ),
      bottomNavigationBar: items.isEmpty || store == null
          ? null
          : _buildStickyCheckoutDock(
              state,
              _storeDetail?.store ?? store,
              quote,
              displayGateways,
            ),
    );
  }

  Widget _buildUnifiedCheckoutBody(
    AppState state,
    MarketplaceStore store,
    List<CartItem> items,
    CartQuote quote,
    String? etaText,
    List<PaymentGatewayOption> displayGateways,
  ) {
    final taza = context.taza;
    final effectiveStore = _storeDetail?.store ?? store;
    final bestCoupon = _coupons.isNotEmpty ? _coupons.first : null;
    final hasAnySlots = _slots.any((s) => s.isAvailable) ||
        _tomorrowSlots.any((s) => s.isAvailable);
    final isFreeDelivery = quote.deliveryFeePaise == 0;
    final deliveryHeading = _selectedSlot != null
        ? 'Scheduled · ${_selectedSlot!.label}'
        : (etaText != null
            ? (RegExp(
                r'^(est\.|delivery|arriving|expected|free)',
                caseSensitive: false,
              ).hasMatch(etaText)
                ? etaText
                : (isFreeDelivery
                    ? 'Free delivery in $etaText'
                    : 'Delivery in $etaText'))
            : (isFreeDelivery
                ? 'Free standard delivery'
                : (store.deliveryPromiseBadge ?? 'Standard Delivery')));

    final shipmentSub = <String>[
      'Shipment of ${state.cartItemCount} ${state.cartItemCount == 1 ? 'item' : 'items'}',
      if (_tipPaise > 0) 'Rider tip ${formatPaise(_tipPaise)}',
    ].join(' · ');

    final showMrpStrike = _storeDetail?.showMrpStrike ?? state.showMrpStrike;
    final giftCardsEnabled = _isGiftCardsEnabled(state, store, quote);
    if (!giftCardsEnabled) {
      _scheduleClearGiftCardIfNeeded();
    }

    // Strict recommendation filter: exclude OOS items AND items already in cart (#4)
    final cartItemIds = items.map((c) => c.item.id).toSet();
    final visibleRecs = _crossSell
        .where((rec) => !rec.isOutOfStock && !cartItemIds.contains(rec.id))
        .toList();
    final recTitle = (_recommendationsHeadline != null &&
            _recommendationsHeadline!.trim().isNotEmpty)
        ? _recommendationsHeadline!.trim()
        : 'You might also like';

    // Conditional Special Deals strictly from live backend store promotions
    final livePromotions = _storePromotions.isNotEmpty
        ? _storePromotions
        : (state.activeStore?.slug == store.slug
            ? state.activeStorePromotions
            : const <StorePromotion>[]);

    final accentBlue =
        taza.isDark ? const Color(0xFF60A5FA) : AppColors.info;

    return RefreshIndicator(
      color: taza.brand,
      onRefresh: () async {
        await _loadStoreCheckoutData();
        await _refreshServerQuote();
      },
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(14, 6, 14, 28),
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
                  _effectiveAllowScheduledWhenClosed(effectiveStore) &&
                          hasAnySlots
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

          // 1. Conditional Special Deals Card (strictly backend live promotions — never mocked!)
          if (livePromotions.isNotEmpty) ...[
            _buildSpecialDealsCard(state, store, livePromotions),
            const SizedBox(height: 12),
          ],

          // 1b. Crisp Mint Auto-Applied BOGO / Slab Promotions Banner
          if (quote.appliedPromotions.isNotEmpty ||
              quote.promoDiscountPaise > 0) ...[
            Container(
              key: const Key('cart_auto_promo_banner'),
              padding: const EdgeInsets.all(13),
              decoration: BoxDecoration(
                color: taza.mintBg,
                borderRadius: BorderRadius.circular(16),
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
                              ? quote.appliedPromotions
                                  .map((p) => p.name)
                                  .join(' · ')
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
                                style: TazaType.badge(
                                  size: 10.5,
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

          // 2. Delivery ETA + Grouped Shipment Card (Image 7)
          Container(
            decoration: BoxDecoration(
              color: taza.surface,
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: taza.border),
            ),
            clipBehavior: Clip.antiAlias,
            child: Column(
              children: [
                // ETA Header Row
                InkWell(
                  onTap: () => _openDeliveryOptionsSheet(quote),
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(14, 14, 12, 12),
                    child: Row(
                      children: [
                        Container(
                          width: 40,
                          height: 40,
                          decoration: BoxDecoration(
                            color: isFreeDelivery
                                ? taza.mintBg
                                : taza.peachSoft,
                            borderRadius: BorderRadius.circular(12),
                          ),
                          child: Icon(
                            _selectedSlot != null
                                ? Icons.schedule_rounded
                                : (isFreeDelivery
                                    ? Icons.timer_outlined
                                    : Icons.bolt_rounded),
                            color: isFreeDelivery
                                ? TazaColors.emeraldCart
                                : taza.brand,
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
                                style: TazaType.cardHeader(
                                  size: 15.5,
                                  color: taza.ink,
                                  weight: FontWeight.w800,
                                ),
                              ),
                              const SizedBox(height: 2),
                              Text(
                                shipmentSub,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TazaType.meta(
                                  size: 12,
                                  color: taza.inkMuted,
                                ),
                              ),
                            ],
                          ),
                        ),
                        if (hasAnySlots || _selectedSlot != null)
                          TextButton(
                            key: const Key('cart_delivery_options_btn'),
                            onPressed: () => _openDeliveryOptionsSheet(quote),
                            style: TextButton.styleFrom(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 10,
                                vertical: 6,
                              ),
                              minimumSize: Size.zero,
                              tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                            ),
                            child: Text(
                              _selectedSlot != null ? 'Change' : 'Schedule',
                              style: TazaType.button(
                                size: 12.5,
                                color: taza.brand,
                              ),
                            ),
                          )
                        else
                          TextButton(
                            key: const Key('cart_delivery_options_btn'),
                            onPressed: () => _openDeliveryOptionsSheet(quote),
                            style: TextButton.styleFrom(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 8,
                                vertical: 6,
                              ),
                              minimumSize: Size.zero,
                              tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                            ),
                            child: Text(
                              'Options',
                              style: TazaType.button(
                                size: 12.5,
                                color: taza.brand,
                              ),
                            ),
                          ),
                      ],
                    ),
                  ),
                ),

                Divider(height: 1, color: taza.border),

                // Grouped Cart Items inside Shipment Card (Image 7)
                AnimatedSize(
                  duration: const Duration(milliseconds: 220),
                  curve: Curves.easeOutCubic,
                  child: Column(
                    children: [
                      for (var i = 0; i < items.length; i++) ...[
                        if (i > 0)
                          Divider(
                            height: 1,
                            indent: 14,
                            endIndent: 14,
                            color: taza.border,
                          ),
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
                                  style: TazaType.badge(
                                    size: 12,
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
                            padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
                            child: Row(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Container(
                                  width: 56,
                                  height: 56,
                                  decoration: BoxDecoration(
                                    color: taza.pedestal,
                                    borderRadius: BorderRadius.circular(12),
                                    border: Border.all(
                                      color: taza.border,
                                      width: 0.8,
                                    ),
                                  ),
                                  clipBehavior: Clip.antiAlias,
                                  child: NetworkProductImage(
                                    imageUrl: items[i].item.imageUrl,
                                    width: 56,
                                    height: 56,
                                    fit: BoxFit.cover,
                                    padding: EdgeInsets.zero,
                                    borderRadius: BorderRadius.circular(11),
                                    backgroundColor: taza.pedestal,
                                  ),
                                ),
                                const SizedBox(width: 11),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Wrap(
                                        spacing: 6,
                                        runSpacing: 3,
                                        crossAxisAlignment:
                                            WrapCrossAlignment.center,
                                        children: [
                                          Text(
                                            items[i].item.name,
                                            maxLines: 2,
                                            overflow: TextOverflow.ellipsis,
                                            style: TazaType.cardTitle(
                                              size: 13.5,
                                              color: taza.ink,
                                              weight: FontWeight.w600,
                                            ),
                                          ),
                                          if (quote.freeQtyForItem(
                                                  items[i].item.id) >
                                              0)
                                            TazaMintBadge(
                                              key: Key(
                                                'cart_item_free_pill_${items[i].item.id}',
                                              ),
                                              label: quote.freeQtyForItem(
                                                          items[i].item.id) >
                                                      1
                                                  ? '${quote.freeQtyForItem(items[i].item.id).round()} FREE'
                                                  : 'FREE',
                                              fontSize: 9.5,
                                              padding:
                                                  const EdgeInsets.symmetric(
                                                horizontal: 6,
                                                vertical: 2,
                                              ),
                                            ),
                                        ],
                                      ),
                                      if ((quote.lineDiscounts[
                                                  items[i].item.id] ??
                                              0) >
                                          0) ...[
                                        const SizedBox(height: 2),
                                        Text(
                                          'Promo savings -${formatPaise(quote.lineDiscounts[items[i].item.id]!)}',
                                          style: TazaType.badge(
                                            size: 11,
                                            color: taza.mintText,
                                            weight: FontWeight.w700,
                                          ),
                                        ),
                                      ],
                                      if ([
                                        if (items[i]
                                            .item
                                            .packUnitLabel
                                            .isNotEmpty)
                                          items[i].item.packUnitLabel,
                                        if (items[i].selectedSize != null)
                                          'Size ${items[i].selectedSize}',
                                        if (items[i].selectedColor != null)
                                          items[i].selectedColor!,
                                      ].isNotEmpty) ...[
                                        const SizedBox(height: 2),
                                        Text(
                                          [
                                            if (items[i]
                                                .item
                                                .packUnitLabel
                                                .isNotEmpty)
                                              items[i].item.packUnitLabel,
                                            if (items[i].selectedSize != null)
                                              'Size ${items[i].selectedSize}',
                                            if (items[i].selectedColor != null)
                                              items[i].selectedColor!,
                                          ].join(' · '),
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: TazaType.unit(
                                            size: 11.5,
                                            color: taza.inkMuted,
                                          ),
                                        ),
                                      ],
                                      const SizedBox(height: 5),
                                      GestureDetector(
                                        key: Key(
                                          'cart_move_to_wishlist_${items[i].item.id}',
                                        ),
                                        onTap: () => _moveToWishlist(
                                          state,
                                          store,
                                          items[i],
                                        ),
                                        child: _DottedUnderlineText(
                                          text: 'Move to wishlist',
                                          style: TazaType.meta(
                                            size: 11.5,
                                            color: taza.inkSecondary,
                                            weight: FontWeight.w500,
                                          ),
                                          dashColor: taza.inkMuted.withValues(
                                            alpha: 0.6,
                                          ),
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                                const SizedBox(width: 10),
                                // Right Column: Stepper stacked cleanly above MRP + Price (Image 7)
                                Column(
                                  crossAxisAlignment: CrossAxisAlignment.end,
                                  children: [
                                    AnimatedAddStepper(
                                      qty: items[i].qty,
                                      compact: true,
                                      onAdd: () {
                                        final maxQty =
                                            items[i].item.maxOrderQty;
                                        if (maxQty != null &&
                                            items[i].qty >= maxQty) {
                                          UserToast.warning(
                                            'Only $maxQty available in stock',
                                          );
                                          return;
                                        }
                                        state.updateCartQty(
                                          items[i].lineKey,
                                          items[i].qty + 1,
                                        );
                                      },
                                      onIncrement: () {
                                        final maxQty =
                                            items[i].item.maxOrderQty;
                                        if (maxQty != null &&
                                            items[i].qty >= maxQty) {
                                          UserToast.warning(
                                            'Only $maxQty available in stock',
                                          );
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
                                    const SizedBox(height: 7),
                                    Row(
                                      mainAxisSize: MainAxisSize.min,
                                      crossAxisAlignment:
                                          CrossAxisAlignment.baseline,
                                      textBaseline: TextBaseline.alphabetic,
                                      children: [
                                        if (showMrpStrike &&
                                            items[i].lineMrpPaise >
                                                items[i].lineTotalPaise) ...[
                                          Text(
                                            formatPaise(items[i].lineMrpPaise),
                                            key: Key(
                                              'cart_line_mrp_${items[i].item.id}',
                                            ),
                                            style: TazaType.mrp(
                                              size: 11,
                                              color: taza.inkMuted,
                                            ),
                                          ),
                                          const SizedBox(width: 4),
                                        ],
                                        Text(
                                          formatPaise(items[i].lineTotalPaise),
                                          style: TazaType.price(
                                            size: 13.5,
                                            color: taza.ink,
                                          ),
                                        ),
                                      ],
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
              ],
            ),
          ),

          // 3. Backend-Driven "You might also like" Horizontal Carousel Card (Images 7 & 8)
          if (visibleRecs.isNotEmpty) ...[
            const SizedBox(height: 12),
            Container(
              key: const Key('checkout_recommendations_card'),
              padding: const EdgeInsets.fromLTRB(14, 14, 14, 14),
              decoration: BoxDecoration(
                color: taza.surface,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: taza.border),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    recTitle,
                    key: const Key('checkout_recommendations_headline'),
                    style: TazaType.sectionTitle(size: 16, color: taza.ink),
                  ),
                  const SizedBox(height: 12),
                  SizedBox(
                    height: TazaProductCard.gridExtent(116, showEta: false),
                    child: ListView.separated(
                      scrollDirection: Axis.horizontal,
                      itemCount: visibleRecs.length,
                      separatorBuilder: (_, _) => const SizedBox(width: 10),
                      itemBuilder: (_, i) {
                        final rec = visibleRecs[i];
                        return SizedBox(
                          width: 116,
                          child: TazaProductCard(
                            item: rec,
                            store: store,
                            showEta: false,
                            heroTagPrefix: 'cart_cross_sell_',
                            onTap: () => showInstamartProductPopup(
                              context,
                              item: rec,
                              siblingItems: visibleRecs,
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
                          ),
                        );
                      },
                    ),
                  ),
                  const SizedBox(height: 12),
                  InkWell(
                    key: const Key('checkout_see_all_products_btn'),
                    onTap: () {
                      if (widget.isStandalone &&
                          Navigator.of(context).canPop()) {
                        Navigator.of(context).pop();
                      } else {
                        state.setTabIndex(0);
                      }
                    },
                    borderRadius: BorderRadius.circular(12),
                    child: Container(
                      width: double.infinity,
                      height: 44,
                      decoration: BoxDecoration(
                        color: taza.isDark
                            ? taza.highlightTile
                            : const Color(0xFFF6F7FA),
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: taza.border),
                      ),
                      child: Row(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          _MiniOverlappingThumbs(
                            items: visibleRecs.take(3).toList(),
                          ),
                          const SizedBox(width: 8),
                          Text(
                            'See all products',
                            style: TazaType.button(
                              size: 13.5,
                              color: taza.ink,
                              weight: FontWeight.w700,
                            ),
                          ),
                          const SizedBox(width: 2),
                          Icon(
                            Icons.arrow_right_rounded,
                            size: 18,
                            color: taza.ink,
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],

          const SizedBox(height: 12),

          // 4. Coupons / Free Delivery Card (Images 8 & 9)
          TweenAnimationBuilder<double>(
            key: ValueKey(
              'coupon_pop_${_appliedCoupon ?? 'none'}_${quote.couponDiscountPaise}',
            ),
            duration: const Duration(milliseconds: 260),
            curve: Curves.easeOutBack,
            tween: Tween(
              begin:
                  (_appliedCoupon != null && quote.couponDiscountPaise > 0)
                      ? 0.96
                      : 1.0,
              end: 1.0,
            ),
            builder: (_, scale, child) =>
                Transform.scale(scale: scale, child: child),
            child: Container(
              key: const Key('checkout_coupons_card'),
              decoration: BoxDecoration(
                color: taza.surface,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(
                  color: _appliedCoupon != null ? taza.mintBorder : taza.border,
                ),
              ),
              clipBehavior: Clip.antiAlias,
              child: Column(
                children: [
                  InkWell(
                    onTap: _openCouponsSheet,
                    child: Container(
                      margin: const EdgeInsets.all(10),
                      padding: const EdgeInsets.symmetric(
                        horizontal: 12,
                        vertical: 11,
                      ),
                      decoration: BoxDecoration(
                        color: _appliedCoupon != null
                            ? taza.mintBg.withValues(alpha: 0.6)
                            : (taza.isDark
                                ? const Color(0xFF152238)
                                : const Color(0xFFF3F7FF)),
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Row(
                        children: [
                          Container(
                            width: 32,
                            height: 32,
                            decoration: BoxDecoration(
                              color: _appliedCoupon != null
                                  ? TazaColors.emeraldCart
                                  : accentBlue,
                              shape: BoxShape.circle,
                            ),
                            child: Icon(
                              _appliedCoupon != null
                                  ? Icons.check_rounded
                                  : (isFreeDelivery
                                      ? Icons.check_rounded
                                      : Icons.local_offer_rounded),
                              color: Colors.white,
                              size: 18,
                            ),
                          ),
                          const SizedBox(width: 11),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  _appliedCoupon != null
                                      ? 'Coupon $_appliedCoupon applied'
                                      : (isFreeDelivery
                                          ? 'Yay! You got FREE Delivery'
                                          : (quote.freeDeliveryRemainingPaise !=
                                                      null &&
                                                  quote.freeDeliveryRemainingPaise! >
                                                      0
                                              ? 'Add ${formatPaise(quote.freeDeliveryRemainingPaise!)} for FREE Delivery'
                                              : 'Apply Coupon · Best offer available')),
                                  style: TazaType.cardHeader(
                                    size: 13.5,
                                    color: _appliedCoupon != null
                                        ? taza.mintText
                                        : accentBlue,
                                    weight: FontWeight.w800,
                                  ),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  _appliedCoupon != null
                                      ? (quote.couponDiscountPaise > 0
                                          ? 'Saving ${formatPaise(quote.couponDiscountPaise)} on this order'
                                          : (quote.couponError ??
                                              'Applied to your order'))
                                      : (isFreeDelivery
                                          ? (bestCoupon != null
                                              ? 'No coupon needed · ${bestCoupon.code} also available ▸'
                                              : 'No coupon needed ▸')
                                          : (bestCoupon != null
                                              ? '${bestCoupon.code} available${bestCoupon.discountLabel != null ? ' for ${bestCoupon.discountLabel}' : ''} ▸'
                                              : 'Tap to browse or enter a promo code ▸')),
                                  style: TazaType.meta(
                                    size: 12,
                                    color: taza.inkSecondary,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          if (_appliedCoupon != null)
                            TextButton(
                              onPressed: _removeCoupon,
                              style: TextButton.styleFrom(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 6,
                                ),
                                minimumSize: Size.zero,
                                tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                              ),
                              child: Text(
                                'Remove',
                                style: TazaType.button(
                                  size: 12.5,
                                  color: taza.dealRed,
                                ),
                              ),
                            ),
                        ],
                      ),
                    ),
                  ),
                  Divider(height: 1, color: taza.border),
                  InkWell(
                    key: const Key('checkout_see_all_coupons_btn'),
                    onTap: _openCouponsSheet,
                    child: Padding(
                      padding: const EdgeInsets.symmetric(vertical: 11),
                      child: Row(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          Text(
                            'See all coupons',
                            style: TazaType.button(
                              size: 13,
                              color: taza.ink,
                              weight: FontWeight.w700,
                            ),
                          ),
                          const SizedBox(width: 2),
                          Icon(
                            Icons.arrow_right_rounded,
                            size: 18,
                            color: taza.ink,
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),

          // 4b. Gift Card Card & Coverage Banners (when enabled)
          if (giftCardsEnabled) ...[
            const SizedBox(height: 12),
            _buildGiftCardCard(quote),
          ],
          if (quote.giftCardDiscountPaise > 0 &&
              quote.effectivePayablePaise == 0) ...[
            const SizedBox(height: 10),
            Container(
              key: const Key('checkout_gift_card_full_coverage_banner'),
              padding: const EdgeInsets.all(13),
              decoration: BoxDecoration(
                color: taza.mintBg,
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: taza.mintBorder),
              ),
              child: Row(
                children: [
                  Icon(
                    Icons.card_giftcard_rounded,
                    color: taza.mintText,
                    size: 22,
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'Covered 100% by Gift Card',
                          style: TazaType.cardHeader(
                            size: 14,
                            color: taza.mintText,
                            weight: FontWeight.w800,
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          'Your gift card covers the full ${formatPaise(quote.grandTotalPaise)} order. No additional payment required.',
                          style: TazaType.meta(
                            size: 12,
                            color: taza.mintText,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ] else if (quote.giftCardDiscountPaise > 0 &&
              quote.effectivePayablePaise > 0) ...[
            const SizedBox(height: 10),
            Container(
              key: const Key('checkout_gift_card_partial_banner'),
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
                      style: TazaType.badge(
                        size: 12,
                        color: taza.mintText,
                        weight: FontWeight.w700,
                      ),
                    ),
                  ),
                ],
              ),
            ),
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
                padding:
                    const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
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
                          style: TazaType.cardHeader(
                            size: 13.5,
                            color: taza.ink,
                          ),
                        ),
                        subtitle: Text(
                          'Apply loyalty savings to this order',
                          style: TazaType.meta(size: 12, color: taza.inkMuted),
                        ),
                      )
                    : Row(
                        children: [
                          const Icon(
                            Icons.stars_rounded,
                            color: TazaColors.warmGold,
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Text(
                              'Join ${_storeLoyalty!.programName} to earn points',
                              style: TazaType.cardHeader(
                                size: 13,
                                color: taza.ink,
                              ),
                            ),
                          ),
                          TextButton(
                            onPressed: () async {
                              try {
                                final joined = await state.api
                                    .joinStoreLoyalty(store.slug);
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

          const SizedBox(height: 12),

          // 6. Bill Details Card with Scalloped Bottom Savings Ribbon (Images 8 & 9)
          _BillDetailsCard(
            key: const Key('cart_bill_summary_card'),
            title: 'Bill details',
            quote: quote,
            quoting: _quoting,
            totalLabel: 'Grand total',
            showMrpStrike: showMrpStrike,
          ),

          const SizedBox(height: 12),

          // 7. Add GSTIN Card (Image 9 — Wired End-to-End!)
          InkWell(
            key: const Key('checkout_gstin_card'),
            onTap: _openGstinSheet,
            borderRadius: BorderRadius.circular(16),
            child: Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: taza.surface,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(
                  color: _gstin != null ? accentBlue : taza.border,
                ),
              ),
              child: Row(
                children: [
                  Container(
                    width: 40,
                    height: 40,
                    decoration: BoxDecoration(
                      color: taza.isDark
                          ? const Color(0xFF152238)
                          : const Color(0xFFEFF5FF),
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: Icon(
                      Icons.percent_rounded,
                      color: accentBlue,
                      size: 20,
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Wrap(
                          spacing: 8,
                          runSpacing: 4,
                          crossAxisAlignment: WrapCrossAlignment.center,
                          children: [
                            Text(
                              _gstin != null ? 'GSTIN added' : 'Add GSTIN',
                              style: TazaType.cardHeader(
                                size: 14.5,
                                color: taza.ink,
                                weight: FontWeight.w800,
                              ),
                            ),
                            if (_gstin != null)
                              Container(
                                key: const Key('checkout_gstin_active_badge'),
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 7,
                                  vertical: 2,
                                ),
                                decoration: BoxDecoration(
                                  color: taza.isDark
                                      ? const Color(0xFF152238)
                                      : const Color(0xFFEFF5FF),
                                  borderRadius: BorderRadius.circular(6),
                                ),
                                child: Text(
                                  _gstin!,
                                  style: TazaType.badge(
                                    size: 10.5,
                                    color: accentBlue,
                                    weight: FontWeight.w700,
                                  ),
                                ),
                              ),
                          ],
                        ),
                        const SizedBox(height: 2),
                        Text(
                          _gstin != null
                              ? 'Tax invoice will include your business GSTIN · Tap to edit'
                              : 'Claim GST input credit on your order',
                          style: TazaType.meta(size: 12, color: taza.inkMuted),
                        ),
                      ],
                    ),
                  ),
                  Icon(
                    Icons.chevron_right_rounded,
                    color: taza.inkMuted,
                    size: 22,
                  ),
                ],
              ),
            ),
          ),

          const SizedBox(height: 12),

          // 8. Delivery Instructions Card (Image 9)
          Container(
            key: const Key('checkout_delivery_instructions_card'),
            padding: const EdgeInsets.fromLTRB(14, 14, 14, 14),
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
                        'Delivery instructions',
                        style: TazaType.sectionTitle(size: 15.5, color: taza.ink),
                      ),
                    ),
                    TextButton(
                      key: const Key('checkout_delivery_edit_btn'),
                      onPressed: () => _openDeliveryOptionsSheet(quote),
                      style: TextButton.styleFrom(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 6,
                          vertical: 4,
                        ),
                        minimumSize: Size.zero,
                        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                      ),
                      child: Text(
                        _tipPaise > 0
                            ? 'Tip ${formatPaise(_tipPaise)} · Edit'
                            : 'Tip & Schedule',
                        style: TazaType.button(size: 12.5, color: taza.brand),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                SizedBox(
                  height: 82,
                  child: ListView(
                    scrollDirection: Axis.horizontal,
                    children: [
                      for (final (label, icon) in _quickInstructionCards) ...[
                        _DeliveryInstructionCard(
                          key: Key('checkout_instruction_card_$label'),
                          icon: icon,
                          label: label,
                          selected: _selectedInstructions.contains(label),
                          onTap: () {
                            HapticFeedback.selectionClick();
                            setState(() {
                              if (_selectedInstructions.contains(label)) {
                                _selectedInstructions.remove(label);
                              } else {
                                _selectedInstructions.add(label);
                              }
                              _checkoutIdempotencyKey = null;
                            });
                          },
                        ),
                        const SizedBox(width: 8),
                      ],
                      _DeliveryInstructionCard(
                        key: const Key('checkout_instruction_card_custom'),
                        icon: Icons.edit_note_rounded,
                        label: _customNote != null && _customNote!.isNotEmpty
                            ? 'Note added'
                            : 'Custom note',
                        selected:
                            _customNote != null && _customNote!.isNotEmpty,
                        onTap: _openCustomNoteSheet,
                      ),
                    ],
                  ),
                ),
                if (_composeDeliveryNote() != null || _tipPaise > 0) ...[
                  const SizedBox(height: 8),
                  Text(
                    [
                      if (_composeDeliveryNote() != null)
                        _composeDeliveryNote()!,
                      if (_tipPaise > 0) 'Rider tip ${formatPaise(_tipPaise)}',
                    ].join(' · '),
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: TazaType.meta(size: 12, color: taza.inkSecondary),
                  ),
                ],
              ],
            ),
          ),

          // 9. COD Ineligible Warning Banner (when COD selected & blocked)
          if (_isCheckoutBlockedByCod(quote)) ...[
            const SizedBox(height: 12),
            Container(
              key: const Key('checkout_cod_blocked_banner'),
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: taza.dealRed.withValues(alpha: 0.08),
                borderRadius: BorderRadius.circular(14),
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
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          quote.codReason?.trim().isNotEmpty == true
                              ? quote.codReason!.trim()
                              : (displayGateways.any(
                                      (g) => g.provider.toLowerCase() != 'cod')
                                  ? 'Cash on Delivery cannot be used for this order. Select an online payment option below or adjust your cart.'
                                  : 'Cash on Delivery cannot be used for this order. Please adjust your cart to meet COD order limits.'),
                          style: TazaType.body(
                            size: 12,
                            color: taza.dealRed,
                            weight: FontWeight.w600,
                          ),
                        ),
                        if (displayGateways.any(
                            (g) => g.provider.toLowerCase() != 'cod')) ...[
                          const SizedBox(height: 6),
                          GestureDetector(
                            onTap: () => _openPaymentMethodSheet(
                              state,
                              quote,
                              displayGateways,
                            ),
                            child: Text(
                              'Change payment method ▸',
                              style: TazaType.button(
                                size: 12,
                                color: taza.brand,
                              ),
                            ),
                          ),
                        ],
                      ],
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

  Widget _buildSpecialDealsCard(
    AppState state,
    MarketplaceStore store,
    List<StorePromotion> promotions,
  ) {
    final taza = context.taza;
    final catalogById = <String, ProductItem>{
      for (final p in state.activeStoreItems) p.id: p,
    };

    return Container(
      key: const Key('checkout_special_deals_card'),
      padding: const EdgeInsets.fromLTRB(14, 14, 14, 14),
      decoration: BoxDecoration(
        color: taza.surface,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: taza.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'Special deals for you!',
            style: TazaType.sectionTitle(size: 16, color: taza.ink),
          ),
          const SizedBox(height: 10),
          SizedBox(
            height: 124,
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              itemCount: promotions.length,
              separatorBuilder: (_, _) => const SizedBox(width: 10),
              itemBuilder: (_, i) {
                final promo = promotions[i];
                ProductItem? targetItem;
                for (final tid in promo.buyTargetIds) {
                  final found = catalogById[tid];
                  if (found != null && !found.isOutOfStock) {
                    targetItem = found;
                    break;
                  }
                }
                final unlocked = state.cartSubtotalPaise >= promo.minCartPaise;
                final remaining =
                    (promo.minCartPaise - state.cartSubtotalPaise).clamp(0, 1 << 30);

                return Container(
                  width: 268,
                  decoration: BoxDecoration(
                    color: taza.isDark
                        ? taza.highlightTile
                        : const Color(0xFFF6F4FF),
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(
                      color: taza.isDark
                          ? taza.border
                          : const Color(0xFFE7E2FF),
                    ),
                  ),
                  clipBehavior: Clip.antiAlias,
                  child: Column(
                    children: [
                      Expanded(
                        child: Container(
                          color: taza.surface,
                          padding: const EdgeInsets.symmetric(
                            horizontal: 10,
                            vertical: 8,
                          ),
                          child: Row(
                            children: [
                              if (targetItem != null)
                                NetworkProductImage(
                                  imageUrl: targetItem.imageUrl,
                                  width: 48,
                                  height: 48,
                                  fit: BoxFit.cover,
                                  borderRadius: BorderRadius.circular(10),
                                  backgroundColor: taza.pedestal,
                                )
                              else
                                Container(
                                  width: 44,
                                  height: 44,
                                  decoration: BoxDecoration(
                                    color: taza.peachSoft,
                                    borderRadius: BorderRadius.circular(10),
                                  ),
                                  child: Icon(
                                    Icons.local_offer_rounded,
                                    color: taza.brand,
                                    size: 20,
                                  ),
                                ),
                              const SizedBox(width: 10),
                              Expanded(
                                child: Column(
                                  mainAxisAlignment: MainAxisAlignment.center,
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      targetItem?.name ?? promo.name,
                                      maxLines: 2,
                                      overflow: TextOverflow.ellipsis,
                                      style: TazaType.cardTitle(
                                        size: 12.5,
                                        color: taza.ink,
                                        weight: FontWeight.w700,
                                      ),
                                    ),
                                    if (targetItem != null) ...[
                                      const SizedBox(height: 2),
                                      Text(
                                        formatPaise(
                                          targetItem.sellingPricePaise,
                                        ),
                                        style: TazaType.price(
                                          size: 13,
                                          color: taza.ink,
                                        ),
                                      ),
                                    ],
                                  ],
                                ),
                              ),
                              if (targetItem != null) ...[
                                const SizedBox(width: 6),
                                OutlinedButton(
                                  onPressed: () {
                                    state.addToCart(targetItem!, store);
                                    UserToast.success(
                                      'Added ${targetItem.name}',
                                    );
                                  },
                                  style: OutlinedButton.styleFrom(
                                    foregroundColor: taza.brand,
                                    side: BorderSide(
                                      color: taza.brand,
                                      width: 1.3,
                                    ),
                                    minimumSize: const Size(52, 30),
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 10,
                                    ),
                                    shape: RoundedRectangleBorder(
                                      borderRadius: BorderRadius.circular(8),
                                    ),
                                  ),
                                  child: Text(
                                    'ADD',
                                    style: TazaType.badge(
                                      size: 11,
                                      color: taza.brand,
                                    ),
                                  ),
                                ),
                              ],
                            ],
                          ),
                        ),
                      ),
                      Padding(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 10,
                          vertical: 7,
                        ),
                        child: Row(
                          children: [
                            Icon(
                              unlocked
                                  ? Icons.lock_open_rounded
                                  : Icons.lock_outline_rounded,
                              size: 14,
                              color: taza.isDark
                                  ? const Color(0xFFA78BFA)
                                  : const Color(0xFF5B21B6),
                            ),
                            const SizedBox(width: 6),
                            Expanded(
                              child: Text(
                                unlocked
                                    ? (promo.description?.trim().isNotEmpty ==
                                            true
                                        ? promo.description!.trim()
                                        : 'Special deal unlocked: ${promo.name}')
                                    : 'Add ${formatPaise(remaining)} more to unlock ${promo.name}',
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TazaType.meta(
                                  size: 11,
                                  color: taza.isDark
                                      ? const Color(0xFFD8B4FE)
                                      : const Color(0xFF4C1D95),
                                  weight: FontWeight.w600,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                );
              },
            ),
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
                Container(
                  width: 38,
                  height: 38,
                  decoration: BoxDecoration(
                    color: hasApplied ? taza.mintBg : taza.peachSoft,
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: Icon(
                    Icons.card_giftcard_rounded,
                    color: hasApplied ? taza.mintText : taza.brand,
                    size: 20,
                  ),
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
                        style: TazaType.cardHeader(
                          size: 14.5,
                          color: taza.ink,
                          weight: FontWeight.w800,
                        ),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        hasApplied
                            ? 'Verified balance ${formatPaise(appliedBalancePaise)}'
                                '${appliedDiscPaise > 0 ? ' · Saving ${formatPaise(appliedDiscPaise)}' : ''}'
                            : 'Redeem your store gift card or voucher code',
                        style: TazaType.meta(
                          size: 12,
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
                      style: TazaType.button(size: 12.5, color: taza.dealRed),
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
                        : Text(
                            'Apply',
                            style: TazaType.button(
                              size: 13.5,
                              color: Colors.white,
                              weight: FontWeight.w800,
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
                style: TazaType.meta(
                  size: 12,
                  color: taza.dealRed,
                  weight: FontWeight.w600,
                ),
              ),
            ],
          ],
        ],
      ),
    );
  }

  Widget _buildStickyCheckoutDock(
    AppState state,
    MarketplaceStore store,
    CartQuote quote,
    List<PaymentGatewayOption> displayGateways,
  ) {
    final taza = context.taza;
    final addr = state.activeAddress;
    final blockedByClosed = _isCheckoutBlockedByClosedHours(store);
    final blockedByCod = !blockedByClosed && _isCheckoutBlockedByCod(quote);
    final nextOpen = _effectiveNextOpenLabel(store);
    final isCoveredByGiftCard =
        quote.giftCardDiscountPaise > 0 && quote.effectivePayablePaise == 0;
    final isBlocked = blockedByClosed || blockedByCod;
    final methodName = _shortPaymentMethodLabel(
      _selectedPayment,
      displayGateways,
      isCoveredByGiftCard,
    );
    final isWorkAddr =
        (addr?.label ?? '').trim().toLowerCase().contains('work') ||
            (addr?.label ?? '').trim().toLowerCase().contains('office');

    return Container(
      decoration: BoxDecoration(
        color: taza.surface,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(18)),
        border: Border(top: BorderSide(color: taza.border)),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: taza.isDark ? 0.35 : 0.08),
            blurRadius: 18,
            offset: const Offset(0, -4),
          ),
        ],
      ),
      child: SafeArea(
        top: false,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            // 1. Address Strip (Images 7, 8, 9)
            Padding(
              padding: const EdgeInsets.fromLTRB(14, 11, 12, 10),
              child: Row(
                children: [
                  Container(
                    width: 34,
                    height: 34,
                    decoration: BoxDecoration(
                      color: taza.isDark
                          ? const Color(0xFF2B2416)
                          : const Color(0xFFFEF3C7),
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(
                        color: taza.isDark
                            ? const Color(0xFF4B3D1F)
                            : const Color(0xFFFDE68A),
                      ),
                    ),
                    child: Icon(
                      isWorkAddr
                          ? Icons.work_outline_rounded
                          : Icons.home_rounded,
                      size: 18,
                      color: taza.isDark
                          ? const Color(0xFFFBBF24)
                          : const Color(0xFFB45309),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text.rich(
                          TextSpan(
                            style: TazaType.body(
                              size: 13,
                              color: taza.ink,
                              weight: FontWeight.w500,
                            ),
                            children: [
                              const TextSpan(text: 'Delivering to '),
                              TextSpan(
                                text: addr != null
                                    ? addr.label
                                    : 'select address',
                                style: const TextStyle(
                                  fontWeight: FontWeight.w800,
                                ),
                              ),
                            ],
                          ),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                        const SizedBox(height: 1),
                        Text(
                          addr?.formattedLine ??
                              'Tap Change to choose your delivery location',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TazaType.meta(size: 11.5, color: taza.inkMuted),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(width: 6),
                  TextButton(
                    key: const Key('checkout_change_address_btn'),
                    onPressed: () => Navigator.of(context).push(
                      MaterialPageRoute<void>(
                        builder: (_) =>
                            const AddressBookScreen(selectMode: true),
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
                    child: Text(
                      'Change',
                      style: TazaType.button(
                        size: 13,
                        color: taza.brand,
                        weight: FontWeight.w700,
                      ),
                    ),
                  ),
                ],
              ),
            ),

            Divider(height: 1, color: taza.border),

            // 2. Split Action Row: PAY USING ▲ (left) + ₹TOTAL | Place Order ▸ (right)
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 10, 14, 12),
              child: Row(
                children: [
                  // Left: Inline PAY USING ▲ Selector
                  InkWell(
                    key: const Key('cart_payment_selector_btn'),
                    onTap: isCoveredByGiftCard
                        ? null
                        : () => _openPaymentMethodSheet(
                              state,
                              quote,
                              displayGateways,
                            ),
                    borderRadius: BorderRadius.circular(10),
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(
                        minWidth: 108,
                        maxWidth: 138,
                      ),
                      child: Padding(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 6,
                          vertical: 4,
                        ),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                _PaymentProviderMiniBadge(
                                  provider: isCoveredByGiftCard
                                      ? 'gift_card'
                                      : _selectedPayment,
                                ),
                                const SizedBox(width: 5),
                                Flexible(
                                  child: Text(
                                    'PAY USING',
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: TazaType.badge(
                                      size: 10,
                                      color: taza.inkMuted,
                                      weight: FontWeight.w700,
                                    ).copyWith(letterSpacing: 0.4),
                                  ),
                                ),
                                Icon(
                                  Icons.arrow_drop_up_rounded,
                                  size: 16,
                                  color: taza.ink,
                                ),
                              ],
                            ),
                            const SizedBox(height: 2),
                            Text(
                              methodName,
                              key: const Key('cart_selected_payment_label'),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TazaType.cardHeader(
                                size: 12.5,
                                color: taza.ink,
                                weight: FontWeight.w700,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),

                  const SizedBox(width: 10),

                  // Right: Bold Primary Place Order CTA (`₹TOTAL / TOTAL  |  Place Order ▸`)
                  Expanded(
                    child: SizedBox(
                      height: 52,
                      child: FilledButton(
                        key: const Key('cart_place_order_btn'),
                        onPressed: (_placingOrder || isBlocked)
                            ? null
                            : () => _placeOrder(quote),
                        style: FilledButton.styleFrom(
                          backgroundColor: taza.brand,
                          disabledBackgroundColor: taza.border,
                          padding: const EdgeInsets.symmetric(horizontal: 14),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(12),
                          ),
                        ),
                        child: _placingOrder
                            ? const Row(
                                mainAxisAlignment: MainAxisAlignment.center,
                                children: [
                                  SizedBox(
                                    width: 18,
                                    height: 18,
                                    child: CircularProgressIndicator(
                                      strokeWidth: 2.2,
                                      color: Colors.white,
                                    ),
                                  ),
                                  SizedBox(width: 10),
                                  Text(
                                    'Placing...',
                                    style: TextStyle(
                                      color: Colors.white,
                                      fontWeight: FontWeight.w800,
                                      fontSize: 14.5,
                                    ),
                                  ),
                                ],
                              )
                            : isBlocked
                                ? Row(
                                    mainAxisAlignment: MainAxisAlignment.center,
                                    children: [
                                      Icon(
                                        blockedByClosed
                                            ? Icons.schedule_rounded
                                            : Icons.block_rounded,
                                        size: 17,
                                        color: taza.inkMuted,
                                      ),
                                      const SizedBox(width: 6),
                                      Flexible(
                                        child: Text(
                                          blockedByClosed
                                              ? 'Closed · ${(nextOpen != null && nextOpen.trim().isNotEmpty) ? nextOpen.trim() : 'Opens Soon'}'
                                              : 'COD Unavailable',
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: TazaType.price(
                                            size: 13.5,
                                            color: taza.inkMuted,
                                          ),
                                        ),
                                      ),
                                    ],
                                  )
                                : Row(
                                    children: [
                                      Column(
                                        mainAxisAlignment:
                                            MainAxisAlignment.center,
                                        crossAxisAlignment:
                                            CrossAxisAlignment.start,
                                        children: [
                                          FittedBox(
                                            fit: BoxFit.scaleDown,
                                            alignment: Alignment.centerLeft,
                                            child: Text(
                                              formatPaise(
                                                quote.effectivePayablePaise,
                                              ),
                                              maxLines: 1,
                                              style: TazaType.price(
                                                size: 15,
                                                color: Colors.white,
                                              ),
                                            ),
                                          ),
                                          Text(
                                            'TOTAL',
                                            maxLines: 1,
                                            style: TazaType.badge(
                                              size: 9,
                                              color: Colors.white
                                                  .withValues(alpha: 0.86),
                                              weight: FontWeight.w700,
                                            ).copyWith(letterSpacing: 0.5),
                                          ),
                                        ],
                                      ),
                                      const Spacer(),
                                      Flexible(
                                        flex: 2,
                                        child: FittedBox(
                                          fit: BoxFit.scaleDown,
                                          alignment: Alignment.centerRight,
                                          child: Row(
                                            mainAxisSize: MainAxisSize.min,
                                            children: [
                                              Text(
                                                'Place Order',
                                                maxLines: 1,
                                                style: TazaType.button(
                                                  size: 14.5,
                                                  color: Colors.white,
                                                  weight: FontWeight.w800,
                                                ),
                                              ),
                                              const SizedBox(width: 2),
                                              const Icon(
                                                Icons.arrow_right_rounded,
                                                color: Colors.white,
                                                size: 20,
                                              ),
                                            ],
                                          ),
                                        ),
                                      ),
                                    ],
                                  ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Image 11: "Select Payment Method" Modal Bottom Sheet — renders ONLY the
/// store's backend-enabled payment methods grouped into clean white 16px cards
/// (`UPI & Online Gateways`, `Cards`, `Pay on Delivery`) with zero hardcoded
/// disabled gateways and zero wallets/khata!
class _SelectPaymentMethodSheet extends StatelessWidget {
  const _SelectPaymentMethodSheet({
    required this.gateways,
    required this.selectedProvider,
    required this.quote,
  });

  final List<PaymentGatewayOption> gateways;
  final String selectedProvider;
  final CartQuote quote;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;

    final recommended = <PaymentGatewayOption>[];
    final cards = <PaymentGatewayOption>[];
    final payOnDelivery = <PaymentGatewayOption>[];

    for (final gw in gateways) {
      final p = gw.provider.toLowerCase();
      if (p == 'wallet' || p == 'khata' || p == 'store_credit') continue;
      if (p == 'cod') {
        payOnDelivery.add(gw);
      } else if (p == 'stripe') {
        cards.add(gw);
      } else {
        recommended.add(gw);
      }
    }

    return Container(
      key: const Key('select_payment_method_sheet'),
      constraints: BoxConstraints(
        maxHeight: MediaQuery.of(context).size.height * 0.85,
      ),
      decoration: BoxDecoration(
        color: taza.checkoutCanvas,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
      ),
      child: SafeArea(
        top: false,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            // Header: circular `v` dismiss button + `Select Payment Method` (Image 11)
            Padding(
              padding: const EdgeInsets.fromLTRB(14, 14, 14, 10),
              child: Row(
                children: [
                  InkWell(
                    key: const Key('payment_sheet_dismiss_btn'),
                    onTap: () => Navigator.of(context).pop(),
                    borderRadius: BorderRadius.circular(99),
                    child: Container(
                      width: 36,
                      height: 36,
                      decoration: BoxDecoration(
                        color: taza.surface,
                        shape: BoxShape.circle,
                        border: Border.all(color: taza.border),
                      ),
                      child: Icon(
                        Icons.keyboard_arrow_down_rounded,
                        color: taza.ink,
                        size: 22,
                      ),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Text(
                      'Select Payment Method',
                      style: TazaType.screenTitle(size: 17, color: taza.ink),
                    ),
                  ),
                  Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 10,
                      vertical: 5,
                    ),
                    decoration: BoxDecoration(
                      color: taza.surface,
                      borderRadius: BorderRadius.circular(99),
                      border: Border.all(color: taza.border),
                    ),
                    child: Text(
                      formatPaise(quote.effectivePayablePaise),
                      style: TazaType.price(size: 13, color: taza.ink),
                    ),
                  ),
                ],
              ),
            ),

            Flexible(
              child: SingleChildScrollView(
                padding: const EdgeInsets.fromLTRB(14, 4, 14, 20),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (recommended.isNotEmpty) ...[
                      _buildGroupCard(
                        context,
                        title: 'Recommended · UPI & Online Gateways',
                        options: recommended,
                      ),
                      const SizedBox(height: 12),
                    ],
                    if (cards.isNotEmpty) ...[
                      _buildGroupCard(
                        context,
                        title: 'Cards',
                        options: cards,
                      ),
                      const SizedBox(height: 12),
                    ],
                    if (payOnDelivery.isNotEmpty) ...[
                      _buildGroupCard(
                        context,
                        title: 'Pay on Delivery',
                        options: payOnDelivery,
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildGroupCard(
    BuildContext context, {
    required String title,
    required List<PaymentGatewayOption> options,
  }) {
    final taza = context.taza;
    return Container(
      decoration: BoxDecoration(
        color: taza.surface,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: taza.border),
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 14, 14, 6),
            child: Text(
              title,
              style: TazaType.cardHeader(
                size: 14.5,
                color: taza.ink,
                weight: FontWeight.w800,
              ),
            ),
          ),
          for (var i = 0; i < options.length; i++) ...[
            if (i > 0)
              Divider(
                height: 1,
                indent: 14,
                endIndent: 14,
                color: taza.border,
              ),
            _buildOptionRow(context, options[i]),
          ],
        ],
      ),
    );
  }

  Widget _buildOptionRow(BuildContext context, PaymentGatewayOption gw) {
    final taza = context.taza;
    final isCod = gw.provider.toLowerCase() == 'cod';
    final codUnavailable = isCod && !quote.codEligible;
    final selected = selectedProvider == gw.provider;
    final subtitleText = gw.subtitle ?? 'Instant checkout';
    final codFeeBadgePaise = isCod
        ? (quote.codFeeConfigPaise > 0
            ? quote.codFeeConfigPaise
            : quote.codFeePaise)
        : 0;
    final codReasonText = quote.codReason?.trim().isNotEmpty == true
        ? quote.codReason!.trim()
        : 'Cash on Delivery is unavailable for this order.';
    final codInstructionsText = quote.codInstructions?.trim();

    return InkWell(
      key: Key('payment_option_${gw.provider}'),
      onTap: () {
        if (codUnavailable) {
          UserToast.warning(codReasonText);
          return;
        }
        HapticFeedback.selectionClick();
        Navigator.of(context).pop(gw.provider);
      },
      child: Container(
        color: codUnavailable
            ? taza.checkoutCanvas.withValues(alpha: 0.55)
            : (selected ? taza.peachSoft.withValues(alpha: 0.55) : null),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            _PaymentProviderTileIcon(
              provider: gw.provider,
              muted: codUnavailable,
            ),
            const SizedBox(width: 12),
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
                        gw.label,
                        style: TazaType.cardHeader(
                          size: 14,
                          color: codUnavailable ? taza.inkMuted : taza.ink,
                          weight: FontWeight.w700,
                        ),
                      ),
                      if (isCod && codFeeBadgePaise > 0)
                        Container(
                          key: const Key('payment_cod_fee_badge'),
                          padding: const EdgeInsets.symmetric(
                            horizontal: 7,
                            vertical: 2,
                          ),
                          decoration: BoxDecoration(
                            color: codUnavailable
                                ? taza.border.withValues(alpha: 0.5)
                                : taza.peachSoft,
                            borderRadius: BorderRadius.circular(99),
                            border: Border.all(
                              color: codUnavailable
                                  ? taza.border
                                  : taza.brand.withValues(alpha: 0.4),
                            ),
                          ),
                          child: Text(
                            '+${formatPaise(codFeeBadgePaise)} fee',
                            style: TazaType.badge(
                              size: 10.5,
                              color: codUnavailable
                                  ? taza.inkMuted
                                  : (taza.isDark ? taza.brand : taza.cocoa),
                              weight: FontWeight.w700,
                            ),
                          ),
                        ),
                      if (codUnavailable)
                        Container(
                          key: const Key('payment_cod_unavailable_badge'),
                          padding: const EdgeInsets.symmetric(
                            horizontal: 7,
                            vertical: 2,
                          ),
                          decoration: BoxDecoration(
                            color: taza.dealRed.withValues(alpha: 0.12),
                            borderRadius: BorderRadius.circular(99),
                            border: Border.all(
                              color: taza.dealRed.withValues(alpha: 0.35),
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
                    style: TazaType.meta(
                      size: 12,
                      color: codUnavailable
                          ? taza.inkMuted.withValues(alpha: 0.72)
                          : taza.inkMuted,
                    ),
                  ),
                  if (codUnavailable) ...[
                    const SizedBox(height: 6),
                    Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Padding(
                          padding: const EdgeInsets.only(top: 1),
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
                            key: const Key('payment_cod_reason'),
                            style: TazaType.meta(
                              size: 12,
                              color: taza.dealRed,
                              weight: FontWeight.w600,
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
                      key: const Key('payment_cod_instructions'),
                      width: double.infinity,
                      padding: const EdgeInsets.symmetric(
                        horizontal: 10,
                        vertical: 7,
                      ),
                      decoration: BoxDecoration(
                        color: taza.surface.withValues(alpha: 0.9),
                        borderRadius: BorderRadius.circular(10),
                        border: Border.all(color: taza.border),
                      ),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Padding(
                            padding: const EdgeInsets.only(top: 1),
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
                              style: TazaType.meta(
                                size: 11.5,
                                color: taza.inkMuted,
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
              padding: const EdgeInsets.only(top: 4),
              child: codUnavailable
                  ? Icon(
                      Icons.block_rounded,
                      size: 19,
                      color: taza.dealRed.withValues(alpha: 0.75),
                    )
                  : selected
                      ? Container(
                          width: 22,
                          height: 22,
                          decoration: BoxDecoration(
                            color: taza.brand,
                            shape: BoxShape.circle,
                          ),
                          child: const Icon(
                            Icons.check_rounded,
                            size: 14,
                            color: Colors.white,
                          ),
                        )
                      : Icon(
                          Icons.chevron_right_rounded,
                          size: 20,
                          color: taza.inkMuted,
                        ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Sleek 5-Second Cancelable COD Countdown Overlay Sheet (#6).
/// Counts smoothly `5s → 4s → 3s → 2s → 1s`; tapping Cancel or dismissing returns
/// `false` so `checkout(...)` is NEVER fired!
class _CodCountdownSheet extends StatefulWidget {
  const _CodCountdownSheet({required this.payablePaise});

  final int payablePaise;

  @override
  State<_CodCountdownSheet> createState() => _CodCountdownSheetState();
}

class _CodCountdownSheetState extends State<_CodCountdownSheet>
    with SingleTickerProviderStateMixin {
  static const int _kCountdownSeconds = 5;
  late final AnimationController _ctrl;
  bool _completed = false;

  @override
  void initState() {
    super.initState();
    _ctrl = AnimationController(
      vsync: this,
      duration: const Duration(seconds: _kCountdownSeconds),
    )
      ..addStatusListener((status) {
        if (status == AnimationStatus.completed && !_completed && mounted) {
          _completed = true;
          Navigator.of(context).pop(true);
        }
      })
      ..forward();
  }

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  void _cancel() {
    if (_completed) return;
    _completed = true;
    _ctrl.stop();
    Navigator.of(context).pop(false);
  }

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;

    return Container(
      key: const Key('cod_countdown_sheet'),
      decoration: BoxDecoration(
        color: taza.surface,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
      ),
      child: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(22, 12, 22, 22),
          child: AnimatedBuilder(
            animation: _ctrl,
            builder: (context, _) {
              final remainingFrac = (1.0 - _ctrl.value).clamp(0.0, 1.0);
              final secondsLeft =
                  (remainingFrac * _kCountdownSeconds).ceil().clamp(1, 5);

              return Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Container(
                    width: 40,
                    height: 4,
                    decoration: BoxDecoration(
                      color: taza.border,
                      borderRadius: BorderRadius.circular(99),
                    ),
                  ),
                  const SizedBox(height: 22),

                  // Smooth Circular Progress Ring with Bold Tabular Countdown
                  SizedBox(
                    width: 82,
                    height: 82,
                    child: Stack(
                      alignment: Alignment.center,
                      children: [
                        SizedBox.expand(
                          child: CircularProgressIndicator(
                            value: remainingFrac,
                            strokeWidth: 5.5,
                            strokeCap: StrokeCap.round,
                            backgroundColor: taza.border,
                            valueColor:
                                AlwaysStoppedAnimation<Color>(taza.brand),
                          ),
                        ),
                        Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(
                              '${secondsLeft}s',
                              key: const Key('cod_countdown_seconds_text'),
                              style: TazaType.price(
                                size: 24,
                                color: taza.ink,
                                weight: FontWeight.w800,
                              ),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),

                  const SizedBox(height: 18),

                  Text(
                    'Placing COD Order...',
                    style: TazaType.sectionTitle(size: 18.5, color: taza.ink),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    'Order total ${formatPaise(widget.payablePaise)} · Pay cash/UPI on delivery',
                    textAlign: TextAlign.center,
                    style: TazaType.body(
                      size: 13.5,
                      color: taza.ink,
                      weight: FontWeight.w600,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    'Tap Cancel within 5 seconds if you changed your mind',
                    textAlign: TextAlign.center,
                    style: TazaType.meta(size: 12.5, color: taza.inkMuted),
                  ),

                  const SizedBox(height: 16),

                  // Smooth linear countdown progress bar
                  ClipRRect(
                    borderRadius: BorderRadius.circular(99),
                    child: LinearProgressIndicator(
                      value: remainingFrac,
                      minHeight: 5,
                      backgroundColor: taza.border,
                      valueColor: AlwaysStoppedAnimation<Color>(taza.brand),
                    ),
                  ),

                  const SizedBox(height: 20),

                  SizedBox(
                    width: double.infinity,
                    height: 48,
                    child: OutlinedButton(
                      key: const Key('cod_countdown_cancel_btn'),
                      onPressed: _cancel,
                      style: OutlinedButton.styleFrom(
                        foregroundColor: taza.dealRed,
                        side: BorderSide(
                          color: taza.dealRed.withValues(alpha: 0.55),
                          width: 1.4,
                        ),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(12),
                        ),
                      ),
                      child: Text(
                        'Cancel',
                        style: TazaType.button(
                          size: 15,
                          color: taza.dealRed,
                          weight: FontWeight.w800,
                        ),
                      ),
                    ),
                  ),
                ],
              );
            },
          ),
        ),
      ),
    );
  }
}

class _PaymentProviderMiniBadge extends StatelessWidget {
  const _PaymentProviderMiniBadge({required this.provider});

  final String provider;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final p = provider.toLowerCase();
    final (IconData icon, Color fg) = switch (p) {
      'cod' => (Icons.payments_outlined, TazaColors.emeraldCart),
      'phonepe' => (Icons.qr_code_2_rounded, const Color(0xFF5F259F)),
      'paytm' => (Icons.account_balance_wallet_outlined, AppColors.info),
      'stripe' => (Icons.credit_card_rounded, const Color(0xFF635BFF)),
      'gift_card' => (Icons.card_giftcard_rounded, TazaColors.emeraldCart),
      _ => (Icons.bolt_rounded, taza.brand),
    };
    return Container(
      width: 22,
      height: 18,
      decoration: BoxDecoration(
        color: taza.surface,
        borderRadius: BorderRadius.circular(4),
        border: Border.all(color: taza.border, width: 0.9),
      ),
      alignment: Alignment.center,
      child: Icon(icon, size: 12, color: fg),
    );
  }
}

class _PaymentProviderTileIcon extends StatelessWidget {
  const _PaymentProviderTileIcon({
    required this.provider,
    this.muted = false,
  });

  final String provider;
  final bool muted;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final p = provider.toLowerCase();
    final (IconData icon, Color fg) = switch (p) {
      'cod' => (Icons.payments_outlined, TazaColors.emeraldCart),
      'phonepe' => (Icons.qr_code_2_rounded, const Color(0xFF5F259F)),
      'paytm' => (Icons.account_balance_wallet_outlined, AppColors.info),
      'razorpay' => (Icons.account_balance_outlined, const Color(0xFF0C2451)),
      'stripe' => (Icons.credit_card_rounded, const Color(0xFF635BFF)),
      _ => (Icons.qr_code_2_rounded, taza.brand),
    };
    return Container(
      width: 44,
      height: 34,
      decoration: BoxDecoration(
        color: taza.surface,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: taza.border),
      ),
      alignment: Alignment.center,
      child: Icon(
        icon,
        size: 19,
        color: muted ? taza.inkMuted.withValues(alpha: 0.55) : fg,
      ),
    );
  }
}

class _DeliveryInstructionCard extends StatelessWidget {
  const _DeliveryInstructionCard({
    super.key,
    required this.icon,
    required this.label,
    required this.selected,
    required this.onTap,
  });

  final IconData icon;
  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(12),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 160),
        width: 108,
        padding: const EdgeInsets.all(10),
        decoration: BoxDecoration(
          color: selected
              ? taza.peachSoft
              : (taza.isDark ? taza.highlightTile : const Color(0xFFF7F8FA)),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(
            color: selected ? taza.brand : taza.border,
            width: selected ? 1.4 : 1,
          ),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(
                  icon,
                  size: 18,
                  color: selected ? taza.brand : taza.ink,
                ),
                const Spacer(),
                Container(
                  width: 17,
                  height: 17,
                  decoration: BoxDecoration(
                    color: selected ? taza.brand : taza.surface,
                    borderRadius: BorderRadius.circular(4.5),
                    border: Border.all(
                      color: selected
                          ? taza.brand
                          : taza.inkMuted.withValues(alpha: 0.5),
                      width: 1.3,
                    ),
                  ),
                  child: selected
                      ? const Icon(
                          Icons.check_rounded,
                          size: 12,
                          color: Colors.white,
                        )
                      : null,
                ),
              ],
            ),
            const Spacer(),
            Text(
              label,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: TazaType.cardTitle(
                size: 11.5,
                color: selected
                    ? (taza.isDark ? taza.brand : taza.ink)
                    : taza.ink,
                weight: selected ? FontWeight.w700 : FontWeight.w600,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _MiniOverlappingThumbs extends StatelessWidget {
  const _MiniOverlappingThumbs({required this.items});

  final List<ProductItem> items;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    if (items.isEmpty) return const SizedBox.shrink();
    const size = 24.0;
    const step = 14.0;
    final totalW = size + (items.length - 1) * step;
    return SizedBox(
      width: totalW,
      height: size,
      child: Stack(
        children: [
          for (var i = 0; i < items.length; i++)
            Positioned(
              left: i * step,
              child: Container(
                width: size,
                height: size,
                decoration: BoxDecoration(
                  color: taza.surface,
                  shape: BoxShape.circle,
                  border: Border.all(color: taza.border, width: 1.2),
                ),
                clipBehavior: Clip.antiAlias,
                child: NetworkProductImage(
                  imageUrl: items[i].imageUrl,
                  fit: BoxFit.cover,
                  borderRadius: BorderRadius.circular(99),
                  backgroundColor: taza.pedestal,
                ),
              ),
            ),
        ],
      ),
    );
  }
}

class _DottedUnderlineText extends StatelessWidget {
  const _DottedUnderlineText({
    required this.text,
    required this.style,
    required this.dashColor,
  });

  final String text;
  final TextStyle style;
  final Color dashColor;

  @override
  Widget build(BuildContext context) {
    return CustomPaint(
      painter: _DottedUnderlinePainter(color: dashColor),
      child: Padding(
        padding: const EdgeInsets.only(bottom: 2),
        child: Text(
          text,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: style,
        ),
      ),
    );
  }
}

class _DottedUnderlinePainter extends CustomPainter {
  const _DottedUnderlinePainter({required this.color});

  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = color
      ..strokeWidth = 1.0;
    const dash = 2.5;
    const gap = 2.5;
    double x = 0;
    final y = size.height - 0.5;
    while (x < size.width) {
      canvas.drawLine(
        Offset(x, y),
        Offset(math.min(x + dash, size.width), y),
        paint,
      );
      x += dash + gap;
    }
  }

  @override
  bool shouldRepaint(covariant _DottedUnderlinePainter oldDelegate) =>
      oldDelegate.color != color;
}

class _ScallopedTopClipper extends CustomClipper<Path> {
  const _ScallopedTopClipper();

  static const double _waveWidth = 14.0;
  static const double _waveHeight = 5.0;

  @override
  Path getClip(Size size) {
    final path = Path()..moveTo(0, _waveHeight);
    double x = 0;
    while (x < size.width) {
      final mid = x + _waveWidth / 2;
      final end = x + _waveWidth;
      path.quadraticBezierTo(mid, -_waveHeight * 0.4, end, _waveHeight);
      x = end;
    }
    path
      ..lineTo(size.width, size.height)
      ..lineTo(0, size.height)
      ..close();
    return path;
  }

  @override
  bool shouldReclip(covariant _ScallopedTopClipper oldClipper) => false;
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
    final accentBlue =
        taza.isDark ? const Color(0xFF60A5FA) : AppColors.info;
    final freeDeliverySavedPaise = (quote.deliveryFeePaise == 0 &&
            (quote.standardDeliveryFeePaise ?? 0) > 0)
        ? quote.standardDeliveryFeePaise!
        : 0;
    final combinedSavingsPaise = quote.totalSavingsPaise + freeDeliverySavedPaise;

    return Container(
      decoration: BoxDecoration(
        color: taza.surface,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: taza.border),
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 15, 16, 12),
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

                // Items total + Saved pill + Strikeout MRP
                _BillLineRow(
                  icon: Icons.receipt_long_outlined,
                  label: 'Items total',
                  badgeLabel: quote.itemSavingsPaise > 0
                      ? 'Saved ${formatPaise(quote.itemSavingsPaise)}'
                      : null,
                  value: formatPaise(quote.subtotalPaise),
                  strikeValue: showMrpStrike &&
                          quote.mrpTotalPaise > quote.subtotalPaise
                      ? formatPaise(quote.mrpTotalPaise)
                      : null,
                ),

                if (quote.promoDiscountPaise > 0)
                  _BillLineRow(
                    key: const Key('bill_auto_promo_row'),
                    icon: Icons.auto_awesome_outlined,
                    label: quote.appliedPromotions.length == 1
                        ? quote.appliedPromotions.first.name
                        : 'Auto Promotion',
                    value: '-${formatPaise(quote.promoDiscountPaise)}',
                    isMint: true,
                  ),
                if (quote.couponDiscountPaise > 0)
                  _BillLineRow(
                    icon: Icons.confirmation_number_outlined,
                    label: 'Coupon (${quote.appliedCouponCode ?? 'PROMO'})',
                    value: '-${formatPaise(quote.couponDiscountPaise)}',
                    isMint: true,
                  ),
                if (quote.loyaltyDiscountPaise > 0)
                  _BillLineRow(
                    icon: Icons.stars_outlined,
                    label: 'Loyalty discount',
                    value: '-${formatPaise(quote.loyaltyDiscountPaise)}',
                    isMint: true,
                  ),
                if (quote.giftCardDiscountPaise > 0)
                  _BillLineRow(
                    key: const Key('bill_gift_card_row'),
                    icon: Icons.card_giftcard_outlined,
                    label:
                        'Gift Card${quote.appliedGiftCard != null ? ' (${quote.appliedGiftCard!.code})' : ''}',
                    value: '-${formatPaise(quote.giftCardDiscountPaise)}',
                    isMint: true,
                  ),

                // Delivery charge with dotted underline + strikeout & FREE
                Padding(
                  padding: const EdgeInsets.only(bottom: 9),
                  child: Row(
                    children: [
                      Icon(
                        Icons.delivery_dining_outlined,
                        size: 16,
                        color: taza.inkSecondary,
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Align(
                          alignment: Alignment.centerLeft,
                          child: _DottedUnderlineText(
                            text: 'Delivery charge',
                            style: TazaType.body(
                              size: 13.5,
                              color: taza.inkSecondary,
                            ),
                            dashColor: taza.inkMuted.withValues(alpha: 0.45),
                          ),
                        ),
                      ),
                      if (quote.deliveryFeePaise == 0) ...[
                        if (quote.standardDeliveryFeePaise != null &&
                            quote.standardDeliveryFeePaise! > 0) ...[
                          Text(
                            formatPaise(quote.standardDeliveryFeePaise!),
                            style: TazaType.mrp(size: 12, color: taza.inkMuted),
                          ),
                          const SizedBox(width: 6),
                        ],
                        Text(
                          'FREE',
                          style: TazaType.badge(
                            size: 12.5,
                            color: accentBlue,
                            weight: FontWeight.w800,
                          ),
                        ),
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

                if (quote.packagingFeePaise > 0)
                  _BillLineRow(
                    icon: Icons.shopping_bag_outlined,
                    label: 'Handling charge',
                    dottedUnderline: true,
                    value: formatPaise(quote.packagingFeePaise),
                  ),
                if (quote.codFeePaise > 0)
                  _BillLineRow(
                    key: const Key('bill_cod_fee_row'),
                    icon: Icons.payments_outlined,
                    label: 'Cash on Delivery Fee',
                    value: formatPaise(quote.codFeePaise),
                  ),
                if (quote.taxEnabled && quote.taxPaise > 0)
                  _BillLineRow(
                    key: const Key('bill_tax_row'),
                    icon: Icons.account_balance_outlined,
                    label: 'Taxes & GST',
                    value: formatPaise(quote.taxPaise),
                  ),
                if (quote.tipPaise > 0)
                  _BillLineRow(
                    key: const Key('bill_rider_tip_row'),
                    icon: Icons.volunteer_activism_outlined,
                    label: 'Rider tip',
                    value: formatPaise(quote.tipPaise),
                  ),

                Divider(height: 18, color: taza.border),

                Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          _DottedUnderlineText(
                            text: totalLabel,
                            style: TazaType.sectionTitle(
                              size: 15.5,
                              color: taza.ink,
                            ),
                            dashColor: taza.inkMuted.withValues(alpha: 0.45),
                          ),
                          if (quote.giftCardDiscountPaise > 0 &&
                              quote.effectivePayablePaise == 0) ...[
                            const SizedBox(height: 4),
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
                      style: TazaType.price(size: 17.5, color: taza.ink),
                    ),
                  ],
                ),
              ],
            ),
          ),

          // Wavy / Scalloped Bottom Savings Ribbon (Image 9)
          if (combinedSavingsPaise > 0)
            ClipPath(
              key: const Key('bill_total_savings_ribbon'),
              clipper: const _ScallopedTopClipper(),
              child: Container(
                width: double.infinity,
                color: taza.isDark
                    ? const Color(0xFF152238)
                    : const Color(0xFFEFF5FF),
                padding: const EdgeInsets.fromLTRB(16, 14, 16, 13),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            'Your total savings',
                            style: TazaType.cardHeader(
                              size: 13.5,
                              color: accentBlue,
                              weight: FontWeight.w700,
                            ),
                          ),
                        ),
                        Text(
                          formatPaise(combinedSavingsPaise),
                          style: TazaType.price(
                            size: 14,
                            color: accentBlue,
                            weight: FontWeight.w800,
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 3),
                    Text(
                      freeDeliverySavedPaise > 0
                          ? 'Includes ${formatPaise(freeDeliverySavedPaise)} savings through free delivery'
                          : 'You saved ${formatPaise(combinedSavingsPaise)} on this order',
                      style: TazaType.meta(
                        size: 11.5,
                        color: taza.inkSecondary,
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

class _BillLineRow extends StatelessWidget {
  const _BillLineRow({
    super.key,
    required this.icon,
    required this.label,
    required this.value,
    this.badgeLabel,
    this.strikeValue,
    this.dottedUnderline = false,
    this.isMint = false,
  });

  final IconData icon;
  final String label;
  final String value;
  final String? badgeLabel;
  final String? strikeValue;
  final bool dottedUnderline;
  final bool isMint;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final accentBlue =
        taza.isDark ? const Color(0xFF60A5FA) : AppColors.info;

    return Padding(
      padding: const EdgeInsets.only(bottom: 9),
      child: Row(
        children: [
          Icon(
            icon,
            size: 16,
            color: isMint ? taza.mintText : taza.inkSecondary,
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Row(
              children: [
                Flexible(
                  child: dottedUnderline
                      ? _DottedUnderlineText(
                          text: label,
                          style: TazaType.body(
                            size: 13.5,
                            color: taza.inkSecondary,
                          ),
                          dashColor: taza.inkMuted.withValues(alpha: 0.45),
                        )
                      : Text(
                          label,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TazaType.body(
                            size: 13.5,
                            color: taza.inkSecondary,
                          ),
                        ),
                ),
                if (badgeLabel != null) ...[
                  const SizedBox(width: 6),
                  Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 6,
                      vertical: 2,
                    ),
                    decoration: BoxDecoration(
                      color: taza.isDark
                          ? const Color(0xFF152238)
                          : const Color(0xFFEFF5FF),
                      borderRadius: BorderRadius.circular(5),
                    ),
                    child: Text(
                      badgeLabel!,
                      style: TazaType.badge(
                        size: 10,
                        color: accentBlue,
                        weight: FontWeight.w700,
                      ),
                    ),
                  ),
                ],
              ],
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

/// Dedicated `Delivery Options & Tip` Bottom Sheet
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

  int get _previewTotalPaise {
    final baseWithoutOldTip =
        (widget.quote.effectivePayablePaise - widget.quote.tipPaise)
            .clamp(0, 1 << 30);
    return baseWithoutOldTip + _tipPaise;
  }

  Future<void> _selectSlotDate(String dateIso) async {
    if (_selectedDateIso == dateIso) return;
    setState(() {
      _selectedDateIso = dateIso;
      _loadingSlotsForDate = true;
    });
    try {
      final fetched = await widget.onFetchSlotsForDate(dateIso);
      final available = fetched.where((s) => s.isAvailable).toList();
      if (!mounted) return;
      setState(() {
        if (dateIso == widget.tomorrowIso) {
          _tomorrowSlots = available;
        } else {
          _todaySlots = available;
        }
        if (available.isNotEmpty) {
          _slot = available.first;
        }
        _loadingSlotsForDate = false;
      });
    } catch (_) {
      if (mounted) setState(() => _loadingSlotsForDate = false);
    }
  }

  void _selectExpress() {
    HapticFeedback.selectionClick();
    setState(() => _slot = null);
  }

  void _selectScheduled(DeliverySlot slot) {
    HapticFeedback.selectionClick();
    setState(() => _slot = slot);
  }

  void _toggleInstruction(String label) {
    HapticFeedback.selectionClick();
    setState(() {
      if (_instructions.contains(label)) {
        _instructions.remove(label);
      } else {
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
    final activeFg = taza.isDark ? taza.brand : taza.cocoa;
    final isScheduledSelected = _slot != null;
    final firstAvailableSlot = _activeDateSlots.isNotEmpty
        ? _activeDateSlots.first
        : (_todaySlots.isNotEmpty
            ? _todaySlots.first
            : (_tomorrowSlots.isNotEmpty ? _tomorrowSlots.first : null));
    final etaText = formatEtaOrNull(
      widget.store.etaMinutes,
      fallbackLabel: widget.storeDetail?.deliveryPromiseLabel ??
          widget.store.deliveryPromiseLabel,
    );

    return Container(
      key: const Key('delivery_options_sheet'),
      constraints: BoxConstraints(
        maxHeight: MediaQuery.of(context).size.height * 0.88,
      ),
      decoration: BoxDecoration(
        color: taza.canvas,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const SizedBox(height: 10),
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
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 8, 8),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Delivery Options & Tip',
                        style: TazaType.sectionTitle(size: 18, color: taza.ink),
                      ),
                      Text(
                        '${widget.itemCount} ${widget.itemCount == 1 ? 'item' : 'items'} · ${widget.store.name}',
                        style: TazaType.meta(size: 12, color: taza.inkMuted),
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
          ),
          Divider(height: 1, color: taza.border),
          Flexible(
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(16, 16, 16, 20),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Delivery speed',
                    style: TazaType.sectionTitle(size: 16, color: taza.ink),
                  ),
                  const SizedBox(height: 10),
                  _SpeedOptionCard(
                    key: const Key('delivery_speed_express'),
                    icon: Icons.bolt_rounded,
                    title: widget.store.deliveryPromiseBadge ??
                        'Express Delivery',
                    subtitle: etaText != null
                        ? 'Estimated arrival in $etaText'
                        : 'Fastest available doorstep delivery',
                    feePaise: widget.quote.deliveryFeePaise,
                    selected: !isScheduledSelected,
                    highlightFreeBadge: !isScheduledSelected,
                    onTap: _selectExpress,
                  ),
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
                      feePaise: _slot?.feePaise ?? firstAvailableSlot.feePaise,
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
                            style: TazaType.meta(
                              size: 12.5,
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
                                style: TazaType.body(
                                  size: 13,
                                  color: sel ? activeFg : taza.ink,
                                  weight:
                                      sel ? FontWeight.w800 : FontWeight.w600,
                                ),
                              ),
                            ],
                          ),
                        ),
                      );
                    }).toList(),
                  ),

                  // 3. Tip your delivery partner card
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
                                    style: TazaType.meta(
                                      size: 12.5,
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
                                        borderRadius: BorderRadius.circular(12),
                                        border: Border.all(
                                          color: sel ? taza.brand : taza.border,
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

          // Sticky Bottom Bar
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
                    style: TazaType.meta(size: 12.5, color: taza.inkMuted),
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
                            color: Colors.black.withValues(
                              alpha: taza.isDark ? 0.25 : 0.05,
                            ),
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
                      style: TazaType.body(size: 13, color: taza.inkMuted),
                    ),
                  ],
                ),
              ),
            ),
          ),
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
          const Padding(
            padding: EdgeInsets.fromLTRB(16, 12, 16, 14),
            child: Row(
              children: [
                SizedBox(
                  width: 92,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      TazaShimmerBox(width: 78, height: 12, borderRadius: 6),
                      SizedBox(height: 7),
                      TazaShimmerBox(width: 56, height: 10, borderRadius: 6),
                    ],
                  ),
                ),
                SizedBox(width: 14),
                Expanded(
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

/// Custom vector Taza Delivery House illustration.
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

    final chimney = RRect.fromRectAndCorners(
      const Rect.fromLTWH(42, 13, 8, 13),
      topLeft: const Radius.circular(1.5),
      topRight: const Radius.circular(1.5),
    );
    canvas.drawRRect(chimney, fillPaint);
    canvas.drawRRect(chimney, stroke);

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

    canvas.drawLine(const Offset(27, 26.5), const Offset(37, 26.5), stroke);

    final doorPath = Path()
      ..moveTo(23.5, 54)
      ..lineTo(23.5, 42)
      ..quadraticBezierTo(23.5, 34.5, 32, 34.5)
      ..quadraticBezierTo(40.5, 34.5, 40.5, 42)
      ..lineTo(40.5, 54)
      ..close();
    canvas.drawPath(doorPath, doorPaint);
    canvas.drawPath(doorPath, stroke);

    canvas.drawLine(const Offset(6, 54), const Offset(58, 54), stroke);
  }

  @override
  bool shouldRepaint(covariant _TazaDeliveryHousePainter oldDelegate) =>
      oldDelegate.wallFill != wallFill ||
      oldDelegate.doorFill != doorFill ||
      oldDelegate.strokeColor != strokeColor;
}

class _GstinEntrySheet extends StatefulWidget {
  const _GstinEntrySheet({
    required this.initialGstin,
    required this.gstinRegex,
  });

  final String? initialGstin;
  final RegExp gstinRegex;

  @override
  State<_GstinEntrySheet> createState() => _GstinEntrySheetState();
}

class _GstinEntrySheetState extends State<_GstinEntrySheet> {
  late final TextEditingController _ctrl;
  String? _errorText;

  @override
  void initState() {
    super.initState();
    _ctrl = TextEditingController(text: widget.initialGstin ?? '');
  }

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    return Container(
      key: const Key('checkout_gstin_sheet'),
      padding: EdgeInsets.fromLTRB(
        20,
        12,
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
          Row(
            children: [
              Container(
                width: 38,
                height: 38,
                decoration: BoxDecoration(
                  color: taza.isDark
                      ? const Color(0xFF152238)
                      : const Color(0xFFEFF5FF),
                  borderRadius: BorderRadius.circular(10),
                ),
                child: const Icon(
                  Icons.percent_rounded,
                  color: AppColors.info,
                  size: 20,
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Add GSTIN',
                      style: TazaType.sectionTitle(size: 17.5, color: taza.ink),
                    ),
                    Text(
                      'Claim GST input credit on your tax invoice',
                      style: TazaType.meta(size: 12, color: taza.inkMuted),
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
          const SizedBox(height: 16),
          TextField(
            key: const Key('checkout_gstin_input'),
            controller: _ctrl,
            textCapitalization: TextCapitalization.characters,
            maxLength: 15,
            inputFormatters: [
              FilteringTextInputFormatter.allow(RegExp(r'[a-zA-Z0-9]')),
            ],
            onChanged: (_) {
              if (_errorText != null) {
                setState(() => _errorText = null);
              }
            },
            decoration: InputDecoration(
              labelText: '15-character GSTIN',
              hintText: 'e.g. 29ABCDE1234F1Z5',
              errorText: _errorText,
              counterText: '',
            ),
          ),
          const SizedBox(height: 16),
          Row(
            children: [
              if (widget.initialGstin != null &&
                  widget.initialGstin!.isNotEmpty) ...[
                Expanded(
                  child: OutlinedButton(
                    key: const Key('checkout_gstin_clear_btn'),
                    onPressed: () => Navigator.of(context).pop(''),
                    child: const Text('Remove'),
                  ),
                ),
                const SizedBox(width: 10),
              ],
              Expanded(
                flex: 2,
                child: FilledButton(
                  key: const Key('checkout_gstin_save_btn'),
                  onPressed: () {
                    final cleaned = _ctrl.text.trim().toUpperCase();
                    if (!widget.gstinRegex.hasMatch(cleaned)) {
                      setState(() {
                        _errorText =
                            'Enter a valid 15-character GSTIN (e.g. 29ABCDE1234F1Z5).';
                      });
                      return;
                    }
                    Navigator.of(context).pop(cleaned);
                  },
                  child: const Text('Save GSTIN'),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _CustomNoteSheet extends StatefulWidget {
  const _CustomNoteSheet({required this.initialNote});

  final String? initialNote;

  @override
  State<_CustomNoteSheet> createState() => _CustomNoteSheetState();
}

class _CustomNoteSheetState extends State<_CustomNoteSheet> {
  late final TextEditingController _ctrl;

  @override
  void initState() {
    super.initState();
    _ctrl = TextEditingController(text: widget.initialNote ?? '');
  }

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    return Container(
      padding: EdgeInsets.fromLTRB(
        20,
        12,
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
            'Custom delivery note',
            style: TazaType.sectionTitle(size: 17, color: taza.ink),
          ),
          const SizedBox(height: 12),
          TextField(
            key: const Key('checkout_custom_note_input'),
            controller: _ctrl,
            maxLines: 3,
            maxLength: 200,
            autofocus: true,
            decoration: const InputDecoration(
              hintText: 'e.g. Call at gate intercom #402, fragile glass items',
            ),
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              if (widget.initialNote != null &&
                  widget.initialNote!.isNotEmpty) ...[
                Expanded(
                  child: OutlinedButton(
                    onPressed: () => Navigator.of(context).pop(''),
                    child: const Text('Clear'),
                  ),
                ),
                const SizedBox(width: 10),
              ],
              Expanded(
                flex: 2,
                child: FilledButton(
                  key: const Key('checkout_custom_note_save_btn'),
                  onPressed: () => Navigator.of(context).pop(_ctrl.text.trim()),
                  child: const Text('Save Note'),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
