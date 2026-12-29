import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:uuid/uuid.dart';
import '../../../core/formatters.dart';
import '../../../core/models.dart';
import '../../../data/local_store.dart';
import '../../../data/pos_api_client.dart';
import '../../../services/app_update_service.dart';
import '../../../services/cfd_service.dart';
import '../../../services/hardware_registry.dart';
import '../../../services/hardware_transport.dart';
import '../../../services/offline_sync_service.dart';
import '../../../services/printer_service.dart';
import '../../../services/scale_service.dart';
import '../../../services/sound_service.dart';
import '../barcode_scanner_sheet.dart';

/// UI-level modal & navigation callbacks owned by `PosWorkspaceScreen` and shared
/// across BOTH `PosMobileShell` (`<600 dp`) and Desktop (`>=600 dp`) shells.
class PosWorkspaceActions {
  final Future<void> Function(PosProductCardGroup group) onProductCardTapped;
  final void Function(String rawCode) onBarcodeSubmitted;
  final Future<void> Function() onOpenCameraScanner;
  final Future<void> Function() onOpenCustomerPicker;
  final Future<void> Function() onCheckout;
  final Future<void> Function() onHoldCart;
  final Future<void> Function(PosHeldCart held) onResumeHeldCart;
  final Future<void> Function(String heldId) onDeleteHeldCart;
  final Future<void> Function() onOpenShiftModal;
  final Future<void> Function() onOpenWeighDialog;
  final Future<void> Function(int index) onEditLineWeight;
  final Future<void> Function(int index, String tier) onChangeLinePriceTier;
  final Future<void> Function(int index)? onPickLineBatch;
  final Future<void> Function({int initialTab}) onOpenOrdersDrawer;
  final Future<void> Function() onOpenStoreDisplay;
  final Future<void> Function() onOpenProducts;
  final Future<void> Function()? onOpenInventory;
  final Future<void> Function() onOpenReports;
  final Future<void> Function() onOpenHardwareHub;
  final Future<void> Function() onOpenConnectedDevices;
  final Future<void> Function() onOpenSyncCenter;
  final Future<void> Function() onOpenCustomerDisplay;
  final Future<void> Function() onOpenAdministration;
  final Future<void> Function() onOpenNotifications;
  final Future<void> Function() onOpenAppearance;
  final Future<void> Function() onOpenSecurity;
  final Future<void> Function() onOpenSettings;
  final Future<void> Function() onOpenCategoryDrawer;
  final Future<void> Function() onOpenBrandDrawer;
  final Future<void> Function() onReprintLastReceipt;
  final Future<void> Function() onLockRegister;
  final VoidCallback onToggleTheme;
  final VoidCallback onToggleSound;
  final VoidCallback onOpenWorkspaceHome;
  final Future<void> Function() onSignOut;
  final Future<void> Function()? onUnpairTerminal;
  final Future<void> Function() onSeedDemoCatalog;
  final Future<void> Function({bool silent}) onFlushOfflineQueue;
  final Future<void> Function() onApplyPromoCode;
  final void Function({bool max}) onApplyLoyaltyPoints;
  final Future<void> Function(bool nextOpen) onToggleShopOpen;
  final void Function(String message, {bool error}) onToast;

  const PosWorkspaceActions({
    required this.onProductCardTapped,
    required this.onBarcodeSubmitted,
    required this.onOpenCameraScanner,
    required this.onOpenCustomerPicker,
    required this.onCheckout,
    required this.onHoldCart,
    required this.onResumeHeldCart,
    required this.onDeleteHeldCart,
    required this.onOpenShiftModal,
    required this.onOpenWeighDialog,
    required this.onEditLineWeight,
    required this.onChangeLinePriceTier,
    this.onPickLineBatch,
    required this.onOpenOrdersDrawer,
    required this.onOpenStoreDisplay,
    required this.onOpenProducts,
    this.onOpenInventory,
    required this.onOpenReports,
    required this.onOpenHardwareHub,
    required this.onOpenConnectedDevices,
    required this.onOpenSyncCenter,
    required this.onOpenCustomerDisplay,
    required this.onOpenAdministration,
    required this.onOpenNotifications,
    required this.onOpenAppearance,
    required this.onOpenSecurity,
    required this.onOpenSettings,
    required this.onOpenCategoryDrawer,
    required this.onOpenBrandDrawer,
    required this.onReprintLastReceipt,
    required this.onLockRegister,
    required this.onToggleTheme,
    required this.onToggleSound,
    required this.onOpenWorkspaceHome,
    required this.onSignOut,
    required this.onUnpairTerminal,
    required this.onSeedDemoCatalog,
    required this.onFlushOfflineQueue,
    required this.onApplyPromoCode,
    required this.onApplyLoyaltyPoints,
    required this.onToggleShopOpen,
    required this.onToast,
  });
}

/// Shared ChangeNotifier state controller owned above `LayoutBuilder` in
/// `PosWorkspaceScreen`, guaranteeing 100% state preservation (cart, customer,
/// coupon, order notes, discount, shipping, loyalty, held carts, offline queue,
/// shift, sync status, search & category filters) across `<600 dp` ↔ `>=600 dp`
/// phone rotation and Windows window resizes (`F-44`).
class PosWorkspaceController extends ChangeNotifier {
  static const _uuid = Uuid();

  PosApiClient _api;
  bool _ownsApi;
  final PosLocalStore local;
  final bool _ownsLocal;

  PosSession _session;
  late PosPrinterConfig _printerConfig;
  late PosAppearanceConfig _appearanceConfig;

  final ValueChanged<PosSession> onSessionUpdated;
  final ValueChanged<PosPrinterConfig> onPrinterConfigUpdated;
  final void Function(String storeId, bool isOpen)? onShopOpenChanged;
  final VoidCallback? onRequireHardLock;

  bool _disposed = false;

  // Catalog & store metadata (100% API-driven)
  bool _loading = true;
  Object? _bootstrapError;
  bool _isOnline = true;
  bool _syncing = false;
  bool _shopOpen = true;
  bool _loadingShopAvailability = false;
  PosStore? _store;
  List<PosCategory> _categories = [];
  List<PosBrand> _brands = [];
  List<PosUnit> _units = [];
  List<PosItem> _catalog = [];
  List<String> _paymentGateways = [];
  PosTenderFlags _tenderFlags = const PosTenderFlags();
  PosShift? _activeShift;
  int _activeOrdersCount = 0;
  int _prevActiveOrdersCount = -1;
  final Set<String> _knownOnlineOrderIds = <String>{};
  bool _onlineOrderBaselineSeeded = false;
  final DateTime _startedAt = DateTime.now();
  int _unreadNotificationsCount = 0;
  String? _lastSyncIso;
  String _appVersion = '2.0.0';
  bool _seedingDemo = false;

  // Sync pulse version tracking, timers, security & receipts
  String? _lastCatalogVer;
  String? _lastStockVer;
  String? _lastShiftVer;
  String? _lastSettingsVer;
  Timer? _pulseTimer;
  Timer? _heartbeatTimer;
  Timer? _cfdResetTimer;
  Timer? _autoLockTimer;
  bool _lockScreenOpen = false;
  PosSecurityConfig _securityConfig = const PosSecurityConfig();
  String? _lastCompletedSaleId;
  List<ServerPrintJob> _lastCompletedPrintJobs = const [];
  List<int>? _lastCompletedReceiptBytes;

  // Filters & Pagination (shared between Mobile & Desktop shells)
  final TextEditingController searchCtrl = TextEditingController();
  final FocusNode searchFocus = FocusNode();
  String? _selectedCategoryId;
  String? _selectedBrandId;
  bool _popularOnly = false;
  int _currentPage = 1;

  // Active mobile navigation tab (`0=Sell`, `1=Cart`, `2=Orders`, `3=More`)
  int _mobileTabIndex = 0;

  // Cart & Order State (100% preserved across resize/rotation)
  final List<PosCartLine> _cart = [];
  PosCustomer? _customer;
  PosCartQuote? _cartQuote;
  bool _quotingCart = false;
  Timer? _quoteDebounceTimer;
  int _quoteReqSeq = 0;
  PosAppliedCoupon? _appliedCoupon;
  final TextEditingController discountCtrl = TextEditingController(text: '0');
  String _discountMode = 'flat'; // flat (₹) | pct (%)
  final TextEditingController shippingCtrl = TextEditingController(text: '0');
  final TextEditingController loyaltyCtrl = TextEditingController(text: '0');
  int _loyaltyPointsApplied = 0;
  final TextEditingController promoCtrl = TextEditingController();
  bool _validatingPromo = false;
  final TextEditingController orderNotesCtrl = TextEditingController();

  // Held carts & offline queue
  List<PosHeldCart> _heldCarts = [];
  List<OfflineSaleRecord> _offlineQueue = [];

  PosWorkspaceController({
    PosApiClient? api,
    PosLocalStore? localStore,
    required PosSession session,
    required PosPrinterConfig printerConfig,
    PosAppearanceConfig appearanceConfig = const PosAppearanceConfig(),
    bool? initialShopOpen,
    required this.onSessionUpdated,
    required this.onPrinterConfigUpdated,
    this.onShopOpenChanged,
    this.onRequireHardLock,
  })  : _session = session,
        _ownsApi = api == null,
        local = localStore ?? PosLocalStore.create(),
        _ownsLocal = localStore == null,
        _api = api ??
            PosApiClient(
              baseUrl: session.baseUrl,
              token: session.token,
              storeId: session.storeId,
              tokenExpiresAt: session.tokenExpiresAtDate,
              isPairedTerminal: session.isPairedTerminal,
            ) {
    _printerConfig = printerConfig;
    _appearanceConfig = appearanceConfig;
    if (initialShopOpen != null) {
      _shopOpen = initialShopOpen;
    }
    if (_ownsApi) {
      // Rebuild owned client with token-refresh callback wired to this controller
      _api.close();
      _api = PosApiClient(
        baseUrl: _session.baseUrl,
        token: _session.token,
        storeId: _session.storeId,
        tokenExpiresAt: _session.tokenExpiresAtDate,
        isPairedTerminal: _session.isPairedTerminal,
        onTokenRefreshed: (newToken, expiresAt) {
          final next = _session.copyWith(
            token: newToken,
            tokenExpiresAt: expiresAt?.toUtc().toIso8601String(),
          );
          _session = next;
          onSessionUpdated(next);
          _notify();
        },
      );
    }
  }

  // ==================== READ-ONLY STATE GETTERS ====================

  PosApiClient get api => _api;
  PosSession get session => _session;
  PosPrinterConfig get printerConfig => _printerConfig;
  PosAppearanceConfig get appearanceConfig => _appearanceConfig;

  bool get loading => _loading;
  bool get isOnline => _isOnline;
  bool get syncing => _syncing;
  bool get shopOpen => _shopOpen;
  bool get loadingShopAvailability => _loadingShopAvailability;
  bool get seedingDemo => _seedingDemo;

  PosStore? get store => _store;
  String get storeDisplayName => _store?.name ?? _session.storeName;
  List<PosCategory> get categories => _categories;
  List<PosBrand> get brands => _brands;
  List<PosUnit> get units => _units;
  List<PosItem> get catalog => _catalog;
  List<String> get paymentGateways => _paymentGateways;
  PosTenderFlags get tenderFlags => _tenderFlags;
  PosShift? get activeShift => _activeShift;
  int get activeOrdersCount => _activeOrdersCount;
  int get unreadNotificationsCount => _unreadNotificationsCount;
  String? get lastSyncIso => _lastSyncIso;
  String get appVersion => _appVersion;

  PosSecurityConfig get securityConfig => _securityConfig;
  bool get lockScreenOpen => _lockScreenOpen;
  String? get lastCompletedSaleId => _lastCompletedSaleId;
  List<ServerPrintJob> get lastCompletedPrintJobs => _lastCompletedPrintJobs;
  List<int>? get lastCompletedReceiptBytes => _lastCompletedReceiptBytes;
  bool get hasLastReceiptToReprint =>
      (_lastCompletedSaleId != null && _lastCompletedSaleId!.isNotEmpty) ||
      _lastCompletedPrintJobs.isNotEmpty ||
      (_lastCompletedReceiptBytes != null && _lastCompletedReceiptBytes!.isNotEmpty);

  String? get selectedCategoryId => _selectedCategoryId;
  Object? get bootstrapError => _bootstrapError;
  String? get selectedBrandId => _selectedBrandId;
  bool get popularOnly => _popularOnly;
  int get currentPage => _currentPage;
  int get mobileTabIndex => _mobileTabIndex;

  List<PosCartLine> get cart => _cart;
  PosCustomer? get customer => _customer;

  PosCartQuote? get cartQuote => _cartQuote;
  bool get quotingCart => _quotingCart;
  List<PosAppliedPromotion> get appliedPromotions =>
      _cartQuote?.appliedPromotions ?? const [];
  List<PosFreeItem> get freeItems {
    final map = <String, PosFreeItem>{};
    for (final fi in _cartQuote?.freeItems ?? const <PosFreeItem>[]) {
      map['${fi.storeItemId}:${fi.promotionId}'] = fi;
    }
    for (final fi in _appliedCoupon?.freeItems ?? const <PosFreeItem>[]) {
      map.putIfAbsent('${fi.storeItemId}:${fi.promotionId}', () => fi);
    }
    return map.values.toList();
  }

  int get promoDiscountPaise => _cartQuote?.promoDiscountPaise ?? 0;

  double freeQtyForItem(String storeItemId) {
    var total = 0.0;
    for (final fi in freeItems) {
      if (fi.storeItemId == storeItemId) {
        total += fi.qty;
      }
    }
    return total;
  }

  PosAppliedCoupon? get appliedCoupon => _appliedCoupon;
  String get discountMode => _discountMode;
  int get loyaltyPointsApplied => _loyaltyPointsApplied;
  bool get validatingPromo => _validatingPromo;
  String get orderNotes => orderNotesCtrl.text.trim();

  List<PosHeldCart> get heldCarts => _heldCarts;
  List<OfflineSaleRecord> get offlineQueue => _offlineQueue;

  bool get isPrinterReady {
    if (!_printerConfig.printingEnabled) return false;
    final driver = PosPrinterService.resolveDirectDriver(_printerConfig);
    if (driver == 'cloud_agent') return _isOnline;
    if (driver == 'lan_tcp') return _printerConfig.host.trim().isNotEmpty;
    if (driver == 'usb') {
      return _printerConfig.usbDeviceId.trim().isNotEmpty ||
          _printerConfig.usbDeviceName.trim().isNotEmpty ||
          PosHardwareTelemetry.instance.usbPrinters.any((d) => d.connected);
    }
    if (driver == 'bluetooth') {
      return _printerConfig.bluetoothAddress.trim().isNotEmpty ||
          _printerConfig.bluetoothName.trim().isNotEmpty;
    }
    return false;
  }

  List<PosProductCardGroup> get filteredGroups {
    final q = searchCtrl.text.trim().toLowerCase();
    final filteredItems = _catalog.where((item) {
      if (_popularOnly && !item.isPopular) return false;
      if (_selectedCategoryId != null &&
          item.categoryId != _selectedCategoryId) {
        return false;
      }
      if (_selectedBrandId != null && item.brandId != _selectedBrandId) {
        return false;
      }
      if (q.isEmpty) return true;
      return item.name.toLowerCase().contains(q) ||
          item.sku.toLowerCase().contains(q) ||
          (item.variantParentName?.toLowerCase().contains(q) ?? false) ||
          (item.barcode?.toLowerCase().contains(q) ?? false);
    }).toList();
    return groupPosItemsForGrid(filteredItems);
  }

  int get subtotalPaise => _cart.fold(0, (s, l) => s + l.lineTotalPaise);

  int get manualDiscountPaise {
    final raw = double.tryParse(discountCtrl.text.trim()) ?? 0;
    if (raw <= 0) return 0;
    if (_discountMode == 'pct') {
      return (subtotalPaise * (raw.clamp(0, 100) / 100.0)).round();
    }
    return (raw * 100).round();
  }

  int get shippingPaise =>
      (((double.tryParse(shippingCtrl.text.trim()) ?? 0).clamp(0, 999999)) *
              100)
          .round();

  int get loyaltyDiscountPaise {
    if (_loyaltyPointsApplied <= 0) return 0;
    final cfg = _store?.loyaltySettings ?? const {};
    final redeemValuePaise = (cfg['redeem_value_paise'] as num? ?? 100).round();
    return _loyaltyPointsApplied *
        (redeemValuePaise > 0 ? redeemValuePaise : 100);
  }

  CartTotals get totals => PosCalculator.compute(
        lines: _cart,
        manualDiscountPaise: manualDiscountPaise,
        promoDiscountPaise: promoDiscountPaise,
        couponDiscountPaise: _appliedCoupon?.discountPaise ?? 0,
        loyaltyDiscountPaise: loyaltyDiscountPaise,
        taxInclusive: (_store?.gstPricingMode ?? 'inclusive') == 'inclusive',
        roundToRupee: _store?.roundToRupee ?? true,
        shippingPaise: shippingPaise,
        taxEnabled: _store?.taxEnabled ?? true,
        taxScope: _store?.taxScope ?? 'per_product',
        globalTaxRates: _store?.globalTaxRates ?? const [],
        defaultGstBps: _store?.defaultGstBps ?? 0,
      );

  double get totalItemCount => _cart.fold<double>(0, (s, l) => s + l.qty);

  int get cartBadgeCount => _cart.fold<int>(
        0,
        (s, l) => s + (l.item.isWeighable ? 1 : l.qty.ceil()),
      );

  double qtyInCartForGroup(PosProductCardGroup group) {
    final ids = group.variants.map((v) => v.id).toSet();
    return _cart
        .where((l) => ids.contains(l.item.id))
        .fold(0.0, (s, l) => s + l.qty);
  }

  // ==================== LIFECYCLE & EXTERNAL UPDATES ====================

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  void updateFromWidget({
    PosApiClient? api,
    required PosPrinterConfig printerConfig,
    required PosAppearanceConfig appearanceConfig,
    bool? initialShopOpen,
    bool? previousInitialShopOpen,
  }) {
    var changed = false;
    if (api != null && !identical(api, _api)) {
      if (_ownsApi) _api.close();
      _api = api;
      _ownsApi = false;
      changed = true;
    }
    if (printerConfig != _printerConfig) {
      _printerConfig = printerConfig;
      changed = true;
    }
    if (appearanceConfig != _appearanceConfig) {
      _appearanceConfig = appearanceConfig;
      changed = true;
    }
    if (initialShopOpen != null &&
        initialShopOpen != previousInitialShopOpen &&
        initialShopOpen != _shopOpen) {
      _shopOpen = initialShopOpen;
      changed = true;
    }
    if (changed) _notify();
  }

  Future<void> initAll({bool enableBackgroundTimers = true}) async {
    if (enableBackgroundTimers) {
      _startTerminalHeartbeat();
    }
    await local.init();
    PosPrinterService.configureOfflineQueue(local);
    if (enableBackgroundTimers) {
      PosHardwareTelemetry.instance.startHardwareMonitoring(
        configProvider: () => _printerConfig,
        localStore: local,
        storeId: _session.storeId,
      );
      unawaited(
        AppUpdateService.getInstalledAppInfo().then((info) {
          if (!_disposed && info.version.isNotEmpty) {
            _appVersion = info.version;
          }
        }).catchError((_) {}),
      );
    }

    final cached = await local.loadCatalog(_session.storeId);
    final holds = await local.listHeldCarts(_session.storeId);
    final queued = await local.listOfflineSales(_session.storeId);
    final savedSec =
        await PosSecurityStore.load(_session.storeId, _session.terminalId);
    final wasHardLocked =
        await PosSecurityStore.isHardLocked(_session.storeId, _session.terminalId);
    final pendingPrints =
        await local.pendingPrintJobCount(storeId: _session.storeId);
    PosHardwareTelemetry.instance.updatePendingPrintJobsCount(pendingPrints);

    if (!_disposed) {
      if (cached.isNotEmpty) {
        _catalog = cached;
        _loading = false;
      }
      _heldCarts = holds;
      _offlineQueue = queued;
      _securityConfig = savedSec;
      _notify();

      if (wasHardLocked) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (!_disposed) onRequireHardLock?.call();
        });
      } else if (enableBackgroundTimers) {
        resetAutoLockTimer();
      }
    }

    await restoreDraftCart();
    await syncBootstrapAndCatalog(fullReload: true);
    if (_disposed) return;

    unawaited(_syncTerminalSecurityQuietly());
    unawaited(refreshNotificationsCountQuietly());
    unawaited(refreshShopAvailabilityQuietly());

    if (enableBackgroundTimers) {
      _pulseTimer?.cancel();
      _pulseTimer =
          Timer.periodic(const Duration(seconds: 6), (_) => pollSyncPulse());
    }
  }

  @override
  void dispose() {
    _disposed = true;
    PosHardwareTelemetry.instance.stopHardwareMonitoring();
    unawaited(PosScaleService.instance.disconnect());
    if (_ownsLocal) {
      unawaited(local.close());
    }
    if (_ownsApi) {
      _api.close();
    }
    _pulseTimer?.cancel();
    _heartbeatTimer?.cancel();
    _cfdResetTimer?.cancel();
    _autoLockTimer?.cancel();
    _quoteDebounceTimer?.cancel();
    searchCtrl.dispose();
    searchFocus.dispose();
    discountCtrl.dispose();
    shippingCtrl.dispose();
    loyaltyCtrl.dispose();
    promoCtrl.dispose();
    orderNotesCtrl.dispose();
    super.dispose();
  }

  // ==================== SECURITY & TIMERS ====================

  void recordUserActivity() {
    if (_securityConfig.autoLockEnabled && !_lockScreenOpen) {
      resetAutoLockTimer();
    }
  }

  void resetAutoLockTimer() {
    _autoLockTimer?.cancel();
    _autoLockTimer = null;
    if (!_securityConfig.autoLockEnabled || _lockScreenOpen || _disposed) {
      return;
    }
    final mins = _securityConfig.autoLockMinutes.clamp(1, 240);
    _autoLockTimer = Timer(Duration(minutes: mins), () {
      if (!_disposed && !_lockScreenOpen && _securityConfig.autoLockEnabled) {
        onRequireHardLock?.call();
      }
    });
  }

  void setLockScreenOpen(bool open) {
    _lockScreenOpen = open;
    if (open) {
      _autoLockTimer?.cancel();
      _autoLockTimer = null;
    }
  }

  void updateSecurityConfig(PosSecurityConfig next) {
    _securityConfig = next;
    _notify();
    resetAutoLockTimer();
  }

  void updateSession(PosSession next) {
    _session = next;
    onSessionUpdated(next);
    _notify();
  }

  void setUnreadNotificationsCount(int count) {
    _unreadNotificationsCount = count;
    _notify();
  }

  void setShopOpenLocal(bool isOpen) {
    if (_shopOpen == isOpen) return;
    _shopOpen = isOpen;
    _notify();
  }

  void setLastCompletedReceipt({
    String? saleId,
    List<ServerPrintJob> printJobs = const [],
    List<int>? fallbackBytes,
  }) {
    _lastCompletedSaleId = (saleId != null && saleId.trim().isNotEmpty)
        ? saleId.trim()
        : null;
    _lastCompletedPrintJobs = List<ServerPrintJob>.unmodifiable(printJobs);
    if (fallbackBytes != null && fallbackBytes.isNotEmpty) {
      _lastCompletedReceiptBytes = fallbackBytes;
    } else {
      final firstWithBytes = printJobs.where((j) => j.hasCommandData).firstOrNull;
      _lastCompletedReceiptBytes = firstWithBytes?.escPosBytes?.toList();
    }
    _notify();
  }

  void setLastCompletedReceiptBytes(List<int> bytes) {
    _lastCompletedReceiptBytes = bytes;
    _notify();
  }

  void cancelHeartbeat() {
    _heartbeatTimer?.cancel();
    _heartbeatTimer = null;
  }

  void _startTerminalHeartbeat() {
    _heartbeatTimer?.cancel();
    final terminalId = _session.terminalId;
    if (terminalId == null || terminalId.isEmpty) return;
    unawaited(_sendTerminalHeartbeat());
    _heartbeatTimer = Timer.periodic(
      const Duration(seconds: 45),
      (_) => unawaited(_sendTerminalHeartbeat()),
    );
  }

  Future<void> _sendTerminalHeartbeat() async {
    final terminalId = _session.terminalId;
    if (terminalId == null || terminalId.isEmpty) return;
    try {
      await _api.sendTerminalHeartbeat(
        terminalId,
        appVersion: _appVersion,
        platform: currentPlatformName,
        printerOnline: isPrinterReady,
      );
    } catch (_) {}
  }

  Future<void> _syncTerminalSecurityQuietly() async {
    final terminalId = _session.terminalId;
    if (terminalId == null || terminalId.isEmpty) return;
    try {
      final data = await _api.fetchTerminalSecurity(terminalId);
      final synced = _securityConfig.copyWith(
        autoLockEnabled: data['auto_lock_enabled'] is bool
            ? data['auto_lock_enabled'] as bool
            : _securityConfig.autoLockEnabled,
        autoLockMinutes: (data['auto_lock_minutes'] as num?)?.toInt() ??
            _securityConfig.autoLockMinutes,
        hasPin: data['has_pin'] == true || _securityConfig.hasPin,
      );
      await PosSecurityStore.save(_session.storeId, _session.terminalId, synced);
      if (!_disposed) {
        _securityConfig = synced;
        _notify();
        resetAutoLockTimer();
      }
    } catch (_) {}
  }

  // ==================== SYNC, CATALOG & AVAILABILITY ====================

  Future<void> refreshNotificationsCountQuietly() async {
    try {
      final list = await _api.fetchNotifications(limit: 50);
      if (!_disposed) {
        _unreadNotificationsCount = list.length;
        _notify();
      }
    } catch (_) {}
  }

  Future<void> refreshShopAvailabilityQuietly() async {
    if (_session.storeId.isEmpty) return;
    _loadingShopAvailability = true;
    _notify();
    try {
      final data = await _api.fetchStoreAvailability(_session.storeId);
      final isOpen = data['is_open'] != false;
      if (!_disposed) {
        _shopOpen = isOpen;
        _loadingShopAvailability = false;
        _notify();
      }
      onShopOpenChanged?.call(_session.storeId, isOpen);
    } catch (_) {
      if (!_disposed) {
        _loadingShopAvailability = false;
        _notify();
      }
    }
  }

  Future<void> handleShopOpenToggle(bool nextOpen) async {
    final res = await _api.setStoreOpenStatus(_session.storeId, nextOpen);
    final confirmed =
        res['is_open'] is bool ? res['is_open'] as bool : nextOpen;
    if (!_disposed) {
      _shopOpen = confirmed;
      _notify();
    }
    onShopOpenChanged?.call(_session.storeId, confirmed);
  }

  Future<String> seedDemoCatalog() async {
    if (_seedingDemo) return '';
    _seedingDemo = true;
    _notify();
    try {
      final res = await _api.seedDemoCatalog(_session.storeId);
      await syncBootstrapAndCatalog(fullReload: true);
      final count = (res['seeded_demo_count'] as num? ??
              res['total_demo_products'] as num? ??
              0)
          .round();
      return res['message']?.toString() ??
          (count > 0
              ? 'Loaded $count demo retail products! Tap any item to start billing.'
              : 'Demo retail products loaded! Tap any item to start billing.');
    } finally {
      if (!_disposed) {
        _seedingDemo = false;
        _notify();
      }
    }
  }

  Future<void> syncBootstrapAndCatalog({bool fullReload = false}) async {
    if (_syncing) return;
    _syncing = true;
    _bootstrapError = null;
    _notify();
    try {
      final boot = await _api.bootstrap(_session.storeId);
      final storeJson = Map<String, dynamic>.from(boot['store'] as Map);
      final tenantJson = boot['tenant'] is Map
          ? Map<String, dynamic>.from(boot['tenant'] as Map)
          : const <String, dynamic>{};
      final userJson = Map<String, dynamic>.from(boot['user'] as Map);
      final cats = (boot['categories'] as List? ?? const [])
          .map((e) => PosCategory.fromJson(Map<String, dynamic>.from(e as Map)))
          .toList();
      final brands = (boot['brands'] as List? ?? const [])
          .map((e) => PosBrand.fromJson(Map<String, dynamic>.from(e as Map)))
          .toList();
      final units = (boot['units'] as List? ?? const [])
          .map((e) => PosUnit.fromJson(Map<String, dynamic>.from(e as Map)))
          .toList();
      final gateways = (boot['payment_gateways'] as List? ?? const [])
          .map((e) => e.toString())
          .toList();
      final tenderFlags = PosTenderFlags.fromJson(
        boot['tender_flags'] is Map
            ? Map<String, dynamic>.from(boot['tender_flags'] as Map)
            : null,
        gateways: gateways,
      );
      final shift = boot['active_shift'] is Map
          ? PosShift.fromJson(Map<String, dynamic>.from(boot['active_shift'] as Map))
          : null;
      final pulse = boot['sync_pulse'] is Map
          ? Map<String, dynamic>.from(boot['sync_pulse'] as Map)
          : const <String, dynamic>{};

      final latestLogo = tenantJson['logo_url']?.toString();
      final latestDarkLogo = tenantJson['logo_dark_url']?.toString();
      final showNameWithLogo = tenantJson['show_store_name_with_logo'] != false;
      final parsedStore = PosStore.fromJson(storeJson);
      final updatedUser = PosUser.fromJson(userJson);
      final parsedFeatures = boot['business_features'] is Map
          ? parseBusinessFeatures(boot['business_features'])
          : null;
      final updatedSession = _session.copyWith(
        user: updatedUser,
        locationRole: parsedStore.locationRole,
        tenantLogoUrl: latestLogo ?? _session.tenantLogoUrl,
        tenantDarkLogoUrl: latestDarkLogo ?? _session.tenantDarkLogoUrl,
        showStoreNameWithLogo: showNameWithLogo,
        businessFeatures: parsedFeatures ?? _session.businessFeatures,
      );
      _session = updatedSession;
      onSessionUpdated(updatedSession);
      _syncPrinterConfigFromBootstrap(boot);

      // Load full catalog pages until `hasMore == false` and only persist cursor once complete (`F-40`).
      final allItems = <PosItem>[];
      var page = 1;
      var hasMore = true;
      String? cursor;
      while (hasMore && page <= 500) {
        final res = await _api.fetchCatalogPage(
          _session.storeId,
          page: page,
          perPage: 250,
        );
        allItems.addAll(res.items);
        hasMore = res.hasMore;
        if (res.syncCursor != null) cursor = res.syncCursor;
        if (res.items.isEmpty) {
          hasMore = false;
          break;
        }
        page++;
      }

      if (allItems.isNotEmpty || fullReload) {
        await local.replaceCatalog(_session.storeId, allItems);
        if (!hasMore && cursor != null) {
          await local.setSyncCursor(_session.storeId, cursor);
        }
      }

      final activeOrders = (pulse['active_orders_count'] as num? ?? 0).round();
      if (!_disposed) {
        _isOnline = true;
        _bootstrapError = null;
        _loading = false;
        _syncing = false;
        _store = parsedStore;
        _categories = cats;
        _brands = brands;
        _units = units;
        _reconcileActiveCatalogFilters();
        _paymentGateways = gateways;
        _tenderFlags = tenderFlags;
        _activeShift = shift;
        _catalog = allItems;
        _lastCatalogVer = pulse['catalog_ver']?.toString();
        _lastStockVer = pulse['stock_ver']?.toString();
        _lastShiftVer = pulse['shift_ver']?.toString();
        _lastSettingsVer = pulse['settings_ver']?.toString();
        _activeOrdersCount = activeOrders;
        if (_prevActiveOrdersCount < 0) {
          _prevActiveOrdersCount = activeOrders;
          if (activeOrders == 0) {
            _onlineOrderBaselineSeeded = true;
          } else if (!_onlineOrderBaselineSeeded) {
            unawaited(_seedKnownOnlineOrderIdsQuietly());
          }
        }
        _lastSyncIso = DateTime.now().toUtc().toIso8601String();
        _notify();
        broadcastCfd();
      }

      if (_offlineQueue.isNotEmpty) {
        await flushOfflineQueue();
      }
    } catch (err) {
      if (!_disposed) {
        _isOnline = false;
        _bootstrapError = err;
        _loading = false;
        _syncing = false;
        _notify();
      }
    }
  }

  void _syncPrinterConfigFromBootstrap(Map<String, dynamic> boot) {
    final synced = _printerConfig.syncFromBootstrap(
      boot,
      terminalId: _session.terminalId,
    );
    if (jsonEncode(synced.toJson()) != jsonEncode(_printerConfig.toJson())) {
      _printerConfig = synced;
      onPrinterConfigUpdated(synced);
    }
  }

  void _reconcileActiveCatalogFilters() {
    if (_selectedCategoryId != null &&
        !_categories.any((c) => c.id == _selectedCategoryId)) {
      _selectedCategoryId = null;
      _currentPage = 1;
    }
    if (_selectedBrandId != null &&
        !_brands.any((b) => b.id == _selectedBrandId)) {
      _selectedBrandId = null;
      _currentPage = 1;
    }
  }

  List<PosItem> _pruneItemsForRemovedCatalogEntities(
    List<PosItem> items, {
    Set<String> removedCategoryIds = const {},
    Set<String> removedBrandIds = const {},
  }) {
    if (removedCategoryIds.isEmpty && removedBrandIds.isEmpty) {
      return items;
    }
    return items.where((item) {
      if (item.categoryId != null &&
          removedCategoryIds.contains(item.categoryId)) {
        return false;
      }
      if (item.brandId != null && removedBrandIds.contains(item.brandId)) {
        return false;
      }
      return true;
    }).toList();
  }

  Future<({Set<String> removedCategoryIds, Set<String> removedBrandIds})>
      _refreshCategoriesAndBrandsQuietly() async {
    try {
      final prevCatIds = _categories.map((c) => c.id).toSet();
      final prevBrandIds = _brands.map((b) => b.id).toSet();
      final boot = await _api.bootstrap(_session.storeId);
      final hasCats = boot['categories'] is List;
      final hasBrands = boot['brands'] is List;
      final hasUnits = boot['units'] is List;
      final cats = hasCats
          ? (boot['categories'] as List)
              .whereType<Map>()
              .map((e) => PosCategory.fromJson(Map<String, dynamic>.from(e)))
              .toList()
          : _categories;
      final brands = hasBrands
          ? (boot['brands'] as List)
              .whereType<Map>()
              .map((e) => PosBrand.fromJson(Map<String, dynamic>.from(e)))
              .toList()
          : _brands;
      final units = hasUnits
          ? (boot['units'] as List)
              .whereType<Map>()
              .map((e) => PosUnit.fromJson(Map<String, dynamic>.from(e)))
              .toList()
          : _units;

      final nextCatIds = cats.map((c) => c.id).toSet();
      final nextBrandIds = brands.map((b) => b.id).toSet();
      final removedCatIds =
          hasCats ? prevCatIds.difference(nextCatIds) : const <String>{};
      final removedBrandIds =
          hasBrands ? prevBrandIds.difference(nextBrandIds) : const <String>{};

      if (!_disposed) {
        if (hasCats) _categories = cats;
        if (hasBrands) _brands = brands;
        if (hasUnits) _units = units;
        _reconcileActiveCatalogFilters();
        if (removedCatIds.isNotEmpty || removedBrandIds.isNotEmpty) {
          _catalog = _pruneItemsForRemovedCatalogEntities(
            _catalog,
            removedCategoryIds: removedCatIds,
            removedBrandIds: removedBrandIds,
          );
        }
        _notify();
      }
      return (
        removedCategoryIds: removedCatIds,
        removedBrandIds: removedBrandIds,
      );
    } catch (_) {
      return (
        removedCategoryIds: const <String>{},
        removedBrandIds: const <String>{},
      );
    }
  }

  Future<void> _refreshSettingsAndPrintersQuietly() async {
    try {
      final prevCatIds = _categories.map((c) => c.id).toSet();
      final prevBrandIds = _brands.map((b) => b.id).toSet();
      final boot = await _api.bootstrap(_session.storeId);
      final storeJson = boot['store'] is Map
          ? Map<String, dynamic>.from(boot['store'] as Map)
          : const <String, dynamic>{};
      final tenantJson = boot['tenant'] is Map
          ? Map<String, dynamic>.from(boot['tenant'] as Map)
          : const <String, dynamic>{};
      final userJson = boot['user'] is Map
          ? Map<String, dynamic>.from(boot['user'] as Map)
          : null;
      final hasCats = boot['categories'] is List;
      final hasBrands = boot['brands'] is List;
      final hasUnits = boot['units'] is List;
      final cats = hasCats
          ? (boot['categories'] as List)
              .whereType<Map>()
              .map((e) => PosCategory.fromJson(Map<String, dynamic>.from(e)))
              .toList()
          : _categories;
      final brands = hasBrands
          ? (boot['brands'] as List)
              .whereType<Map>()
              .map((e) => PosBrand.fromJson(Map<String, dynamic>.from(e)))
              .toList()
          : _brands;
      final units = hasUnits
          ? (boot['units'] as List)
              .whereType<Map>()
              .map((e) => PosUnit.fromJson(Map<String, dynamic>.from(e)))
              .toList()
          : _units;
      final gateways = (boot['payment_gateways'] as List? ?? const [])
          .map((e) => e.toString())
          .toList();
      final tenderFlags = PosTenderFlags.fromJson(
        boot['tender_flags'] is Map
            ? Map<String, dynamic>.from(boot['tender_flags'] as Map)
            : null,
        gateways: gateways,
      );
      final pulse = boot['sync_pulse'] is Map
          ? Map<String, dynamic>.from(boot['sync_pulse'] as Map)
          : const <String, dynamic>{};

      final parsedStore =
          storeJson.isNotEmpty ? PosStore.fromJson(storeJson) : _store;
      final parsedFeatures = boot['business_features'] is Map
          ? parseBusinessFeatures(boot['business_features'])
          : null;
      if (userJson != null ||
          tenantJson.isNotEmpty ||
          parsedStore != null ||
          parsedFeatures != null) {
        final updatedSession = _session.copyWith(
          user: userJson != null ? PosUser.fromJson(userJson) : _session.user,
          locationRole: parsedStore?.locationRole ?? _session.locationRole,
          tenantLogoUrl:
              tenantJson['logo_url']?.toString() ?? _session.tenantLogoUrl,
          tenantDarkLogoUrl: tenantJson['logo_dark_url']?.toString() ??
              _session.tenantDarkLogoUrl,
          showStoreNameWithLogo:
              tenantJson.containsKey('show_store_name_with_logo')
                  ? tenantJson['show_store_name_with_logo'] != false
                  : _session.showStoreNameWithLogo,
          businessFeatures: parsedFeatures ?? _session.businessFeatures,
        );
        _session = updatedSession;
        onSessionUpdated(updatedSession);
      }

      _syncPrinterConfigFromBootstrap(boot);

      final nextCatIds = cats.map((c) => c.id).toSet();
      final nextBrandIds = brands.map((b) => b.id).toSet();
      final removedCatIds =
          hasCats ? prevCatIds.difference(nextCatIds) : const <String>{};
      final removedBrandIds =
          hasBrands ? prevBrandIds.difference(nextBrandIds) : const <String>{};
      final nextCatVer = pulse['catalog_ver']?.toString();
      final shouldReloadCatalog = removedCatIds.isNotEmpty ||
          removedBrandIds.isNotEmpty ||
          (nextCatVer != null &&
              _lastCatalogVer != null &&
              nextCatVer != _lastCatalogVer);

      if (!_disposed) {
        if (parsedStore != null) _store = parsedStore;
        if (hasCats) _categories = cats;
        if (hasBrands) _brands = brands;
        if (hasUnits) _units = units;
        _reconcileActiveCatalogFilters();
        if (removedCatIds.isNotEmpty || removedBrandIds.isNotEmpty) {
          _catalog = _pruneItemsForRemovedCatalogEntities(
            _catalog,
            removedCategoryIds: removedCatIds,
            removedBrandIds: removedBrandIds,
          );
        }
        _paymentGateways = gateways;
        _tenderFlags = tenderFlags;
        final nextVer = pulse['settings_ver']?.toString();
        if (nextVer != null) _lastSettingsVer = nextVer;
        if (nextCatVer != null) _lastCatalogVer = nextCatVer;
        _lastSyncIso = DateTime.now().toUtc().toIso8601String();
        _notify();
        broadcastCfd();
      }
      if (shouldReloadCatalog) {
        await _refreshCatalogQuietly(
          forceFullReload: true,
          removedCategoryIds: removedCatIds,
          removedBrandIds: removedBrandIds,
        );
      }
      unawaited(refreshShopAvailabilityQuietly());
    } catch (_) {}
  }

  Future<void> pollSyncPulse() async {
    if (_syncing || _disposed) return;
    try {
      final pulse = await _api.syncPulse(_session.storeId);
      final catVer = pulse['catalog_ver']?.toString();
      final stockVer = pulse['stock_ver']?.toString();
      final shiftVer = pulse['shift_ver']?.toString();
      final settingsVer = pulse['settings_ver']?.toString();
      final activeOrders = (pulse['active_orders_count'] as num? ?? 0).round();

      if (!_isOnline && _offlineQueue.isNotEmpty) {
        await flushOfflineQueue();
      }

      if (_prevActiveOrdersCount >= 0 &&
          activeOrders > _prevActiveOrdersCount) {
        unawaited(
          PosSoundService.play(PosSoundEffect.newOrderChime, _printerConfig),
        );
        if (_printerConfig.printingEnabled &&
            _printerConfig.autoPrintOnlineOrders) {
          unawaited(_autoPrintNewlyArrivedOnlineOrders());
        }
      }
      _prevActiveOrdersCount = activeOrders;

      if (!_disposed) {
        _isOnline = true;
        _activeOrdersCount = activeOrders;
        _lastSyncIso = DateTime.now().toUtc().toIso8601String();
        _notify();
      }

      final catalogChanged = catVer != _lastCatalogVer;
      final stockChanged = stockVer != _lastStockVer;
      if (catalogChanged || stockChanged) {
        _lastCatalogVer = catVer;
        _lastStockVer = stockVer;
        if (catalogChanged) {
          final diff = await _refreshCategoriesAndBrandsQuietly();
          await _refreshCatalogQuietly(
            forceFullReload: true,
            removedCategoryIds: diff.removedCategoryIds,
            removedBrandIds: diff.removedBrandIds,
          );
        } else {
          await _refreshCatalogQuietly();
        }
      }
      if (shiftVer != _lastShiftVer) {
        _lastShiftVer = shiftVer;
        final sh = await _api.currentShift(_session.storeId);
        if (!_disposed) {
          _activeShift = sh;
          _notify();
        }
      }
      if (settingsVer != null && settingsVer != _lastSettingsVer) {
        final shouldRefresh = _lastSettingsVer != null;
        _lastSettingsVer = settingsVer;
        if (shouldRefresh) {
          await _refreshSettingsAndPrintersQuietly();
        }
      }
    } catch (_) {
      if (!_disposed && _isOnline) {
        _isOnline = false;
        _notify();
      }
    }
  }

  Future<void> _seedKnownOnlineOrderIdsQuietly() async {
    if (_disposed || _onlineOrderBaselineSeeded) return;
    try {
      final orders = await _api.fetchStoreDisplayOrders(_session.storeId);
      if (_disposed) return;
      for (final o in orders) {
        if (!o.isCounter) _knownOnlineOrderIds.add(o.id);
      }
      _onlineOrderBaselineSeeded = true;
    } catch (_) {
      // Non-blocking: baseline will guard via createdAt cutoff if needed.
    }
  }

  Future<void> _autoPrintNewlyArrivedOnlineOrders() async {
    if (_disposed ||
        !_printerConfig.printingEnabled ||
        !_printerConfig.autoPrintOnlineOrders) {
      return;
    }
    try {
      final orders = await _api.fetchStoreDisplayOrders(_session.storeId);
      if (_disposed) return;
      final wasSeeded = _onlineOrderBaselineSeeded;
      final cutoff = _startedAt.subtract(const Duration(seconds: 90));
      final newIncoming = <PosUnifiedOrder>[];
      for (final o in orders) {
        if (o.isCounter) continue;
        final isNewId = _knownOnlineOrderIds.add(o.id);
        if (!isNewId) continue;
        final st = o.status.toLowerCase().trim();
        final isIncoming = st == 'placed' || st == 'accepted';
        if (!isIncoming) continue;
        if (!wasSeeded) {
          final created = parseServerDateTime(o.createdAt);
          if (created == null || created.isBefore(cutoff)) continue;
        }
        newIncoming.add(o);
      }
      _onlineOrderBaselineSeeded = true;

      for (final order in newIncoming) {
        if (_disposed) return;
        await PosPrinterService.autoPrintOnlineOrder(
          config: _printerConfig,
          storeName: storeDisplayName,
          order: order,
          api: _api,
          storeId: _session.storeId,
          printerSettings: _store?.printerSettings,
          localStore: local,
        );
      }
    } catch (_) {
      // Non-blocking: never disrupt sync pulse if order fetch fails.
    }
  }

  Future<void> _refreshCatalogQuietly({
    bool forceFullReload = false,
    Set<String> removedCategoryIds = const {},
    Set<String> removedBrandIds = const {},
  }) async {
    try {
      final since = forceFullReload
          ? null
          : await local.getSyncCursor(_session.storeId);
      if (since != null && since.isNotEmpty) {
        final deltaItems = <PosItem>[];
        final deletedIds = <String>[];
        var page = 1;
        var hasMore = true;
        String? nextCursor;
        while (hasMore && page <= 500) {
          final res = await _api.fetchCatalogPage(
            _session.storeId,
            page: page,
            perPage: 250,
            updatedSince: since,
          );
          deltaItems.addAll(res.items);
          deletedIds.addAll(res.deletedIds);
          hasMore = res.hasMore;
          if (res.syncCursor != null) nextCursor = res.syncCursor;
          if (res.items.isEmpty && res.deletedIds.isEmpty) {
            hasMore = false;
            break;
          }
          page++;
        }
        await local.upsertCatalog(
          _session.storeId,
          deltaItems,
          deletedIds: deletedIds,
        );
        if (!hasMore && nextCursor != null && nextCursor.isNotEmpty) {
          await local.setSyncCursor(_session.storeId, nextCursor);
        }
        final merged = await local.loadCatalog(_session.storeId);
        if (!_disposed) {
          _catalog = merged;
          _lastSyncIso = DateTime.now().toUtc().toIso8601String();
          _notify();
        }
        return;
      }

      final allItems = <PosItem>[];
      var page = 1;
      var hasMore = true;
      String? cursor;
      while (hasMore && page <= 500) {
        final res = await _api.fetchCatalogPage(
          _session.storeId,
          page: page,
          perPage: 250,
        );
        allItems.addAll(res.items);
        hasMore = res.hasMore;
        if (res.syncCursor != null) cursor = res.syncCursor;
        if (res.items.isEmpty) {
          hasMore = false;
          break;
        }
        page++;
      }
      final pruned = _pruneItemsForRemovedCatalogEntities(
        allItems,
        removedCategoryIds: removedCategoryIds,
        removedBrandIds: removedBrandIds,
      );
      await local.replaceCatalog(_session.storeId, pruned);
      if (!hasMore && cursor != null && cursor.isNotEmpty) {
        await local.setSyncCursor(_session.storeId, cursor);
      }
      if (!_disposed) {
        _catalog = pruned;
        _reconcileActiveCatalogFilters();
        _lastSyncIso = DateTime.now().toUtc().toIso8601String();
        _notify();
      }
    } catch (_) {}
  }

  // ==================== FILTERS & NAVIGATION ====================

  void setMobileTab(int index) {
    final clamped = index.clamp(0, 3);
    if (_mobileTabIndex == clamped) return;
    _mobileTabIndex = clamped;
    _notify();
  }

  void setSelectedCategory(String? categoryId, {bool resetPopular = false}) {
    _selectedCategoryId = categoryId;
    if (resetPopular) _popularOnly = false;
    _currentPage = 1;
    _notify();
  }

  void toggleCategory(String categoryId) {
    _selectedCategoryId = _selectedCategoryId == categoryId ? null : categoryId;
    _popularOnly = false;
    _currentPage = 1;
    _notify();
  }

  void setSelectedBrand(String? brandId) {
    _selectedBrandId = brandId;
    _currentPage = 1;
    _notify();
  }

  void togglePopularOnly({bool clearCategoryWhenActive = false}) {
    _popularOnly = !_popularOnly;
    if (_popularOnly && clearCategoryWhenActive) {
      _selectedCategoryId = null;
    }
    _currentPage = 1;
    _notify();
  }

  void selectAllCategories() {
    _selectedCategoryId = null;
    _popularOnly = false;
    _currentPage = 1;
    _notify();
  }

  void clearFilters() {
    _selectedCategoryId = null;
    _selectedBrandId = null;
    _popularOnly = false;
    searchCtrl.clear();
    _currentPage = 1;
    _notify();
  }

  void onSearchChanged() {
    _currentPage = 1;
    _notify();
  }

  void clearSearch() {
    searchCtrl.clear();
    _currentPage = 1;
    _notify();
  }

  void setCurrentPage(int page) {
    if (_currentPage == page) return;
    _currentPage = page;
    _notify();
  }

  // ==================== CART MUTATIONS ====================

  void playEffect(PosSoundEffect effect) {
    unawaited(PosSoundService.play(effect, _printerConfig));
  }

  ({bool added, String? errorMessage}) addItem(
    PosItem item, {
    double qtyDelta = 1,
    bool fromScanner = false,
  }) {
    if (item.isOutOfStock) {
      return (
        added: false,
        errorMessage: '${item.name} is out of stock (no overselling allowed).',
      );
    }
    final idx = _cart.indexWhere((l) => l.item.id == item.id);
    final currentQty = idx >= 0 ? _cart[idx].qty : 0.0;
    final nextQty = currentQty + qtyDelta;

    if (item.trackStock && nextQty > item.effectiveAvailableStock + 0.0001) {
      return (
        added: false,
        errorMessage: item.reserved > 0.0001
            ? 'Only ${PosFormat.qty(item.effectiveAvailableStock)} available for ${item.name} (${PosFormat.qty(item.reserved)} reserved).'
            : 'Only ${PosFormat.qty(item.effectiveAvailableStock)} in stock for ${item.name}.',
      );
    }

    playEffect(fromScanner ? PosSoundEffect.scanBeep : PosSoundEffect.cartAdd);
    _cfdResetTimer?.cancel();
    if (idx >= 0) {
      _cart[idx] = _cart[idx].copyWith(qty: nextQty);
    } else {
      _cart.add(
        PosCartLine(
          item: item,
          qty: qtyDelta,
          unitPricePaise: item.sellingPricePaise,
        ),
      );
    }
    _notify();
    persistDraftCart();
    broadcastCfd();
    scheduleCartQuote();
    return (added: true, errorMessage: null);
  }

  String? setLineQty(int index, double nextQty) {
    if (index < 0 || index >= _cart.length) return null;
    final line = _cart[index];
    if (nextQty <= 0) {
      _cart.removeAt(index);
      if (_cart.isEmpty) {
        _cartQuote = null;
      }
      _notify();
      persistDraftCart();
      broadcastCfd();
      scheduleCartQuote();
      return null;
    }
    if (line.item.trackStock &&
        nextQty > line.item.effectiveAvailableStock + 0.0001) {
      return line.item.reserved > 0.0001
          ? 'Only ${PosFormat.qty(line.item.effectiveAvailableStock)} available for ${line.item.name} (${PosFormat.qty(line.item.reserved)} reserved).'
          : 'Only ${PosFormat.qty(line.item.effectiveAvailableStock)} available for ${line.item.name}.';
    }
    _cart[index] = line.copyWith(qty: nextQty);
    _notify();
    persistDraftCart();
    broadcastCfd();
    scheduleCartQuote();
    return null;
  }

  /// Sets an explicit unexpired batch lot on a cart line, or clears back to
  /// `FEFO Auto` when [batch] is null.
  void setLineBatch(int index, PosItemBatch? batch) {
    if (index < 0 || index >= _cart.length) return;
    final line = _cart[index];
    if (batch == null) {
      _cart[index] = line.copyWith(clearBatch: true);
    } else {
      _cart[index] = line.copyWith(
        selectedBatchId: batch.id,
        selectedBatchNumber: batch.batchNumber,
        selectedBatchExpiry: batch.shortExpiryLabel ?? batch.expiryDate,
      );
    }
    _notify();
    persistDraftCart();
  }

  void applyLinePriceTier(
    int index, {
    required String tier,
    int? customPaise,
    String? reason,
  }) {
    if (index < 0 || index >= _cart.length) return;
    final line = _cart[index];
    if (tier == 'retail') {
      _cart[index] = line.copyWith(
        priceTier: 'retail',
        unitPricePaise: line.item.sellingPricePaise,
        priceReason: null,
      );
    } else if (tier == 'wholesale') {
      final wp = line.item.wholesalePaise > 0
          ? line.item.wholesalePaise
          : line.item.sellingPricePaise;
      _cart[index] = line.copyWith(
        priceTier: 'wholesale',
        unitPricePaise: wp,
        priceReason: 'Wholesale price tier',
      );
    } else if (tier == 'custom' && customPaise != null && customPaise > 0) {
      _cart[index] = line.copyWith(
        priceTier: 'custom',
        unitPricePaise: customPaise,
        priceReason: reason,
      );
    } else {
      return;
    }
    _notify();
    persistDraftCart();
    broadcastCfd();
    scheduleCartQuote();
  }

  void setCustomer(PosCustomer? next) {
    _customer = next;
    _loyaltyPointsApplied = 0;
    loyaltyCtrl.text = '0';
    _notify();
    persistDraftCart();
    broadcastCfd();
    scheduleCartQuote();
  }

  void toggleDiscountMode() {
    _discountMode = _discountMode == 'flat' ? 'pct' : 'flat';
    _notify();
    persistDraftCart();
    broadcastCfd();
    scheduleCartQuote();
  }

  void notifyCartInputsChanged() {
    _notify();
    persistDraftCart();
    broadcastCfd();
    scheduleCartQuote();
  }

  void removeCoupon() {
    _appliedCoupon = null;
    _notify();
    persistDraftCart();
    broadcastCfd();
    scheduleCartQuote();
  }

  void scheduleCartQuote({Duration delay = const Duration(milliseconds: 220)}) {
    _quoteDebounceTimer?.cancel();
    if (_cart.isEmpty) {
      if (_cartQuote != null) {
        _cartQuote = null;
        _notify();
        broadcastCfd();
      }
      return;
    }
    if (!_isOnline) return;
    _quoteDebounceTimer = Timer(delay, () {
      if (!_disposed) {
        unawaited(refreshCartQuote());
      }
    });
  }

  Future<PosCartQuote?> refreshCartQuote() async {
    if (_cart.isEmpty) {
      _cartQuote = null;
      _quotingCart = false;
      _notify();
      return null;
    }
    final seq = ++_quoteReqSeq;
    _quotingCart = true;
    final quoteLines = _cart
        .map((l) => <String, dynamic>{
              'store_item_id': l.item.id,
              'qty': l.qty,
              'unit_price_paise': l.unitPricePaise,
            })
        .toList();
    final rawDisc = double.tryParse(discountCtrl.text.trim()) ?? 0;
    try {
      final quote = await _api.quotePosCart(
        _session.storeId,
        lines: quoteLines,
        customerId: _customer?.id,
        discountPaise: _discountMode == 'flat' && rawDisc > 0
            ? (rawDisc * 100).round()
            : null,
        discountPercent: _discountMode == 'pct' && rawDisc > 0
            ? rawDisc.clamp(0, 100).toDouble()
            : null,
        couponCode: _appliedCoupon?.code,
        loyaltyPoints: _loyaltyPointsApplied > 0 ? _loyaltyPointsApplied : null,
        shippingPaise: shippingPaise > 0 ? shippingPaise : null,
      );
      if (!_disposed && seq == _quoteReqSeq) {
        _cartQuote = quote;
        _quotingCart = false;
        _notify();
        broadcastCfd();
      }
      return quote;
    } catch (_) {
      if (!_disposed && seq == _quoteReqSeq) {
        _quotingCart = false;
      }
      return null;
    }
  }

  Future<({bool ok, String message})> applyPromoCode() async {
    final code = promoCtrl.text.trim();
    if (code.isEmpty) {
      return (ok: false, message: '');
    }
    if (_cart.isEmpty) {
      return (
        ok: false,
        message: 'Add items to cart before applying a promo code.',
      );
    }
    _validatingPromo = true;
    _notify();
    try {
      final linePayloads = _cart
          .map((l) => <String, dynamic>{
                'store_item_id': l.item.id,
                'qty': l.qty,
                'unit_price_paise': l.unitPricePaise,
              })
          .toList();
      final applied = await _api.validateCoupon(
        _session.storeId,
        code: code,
        subtotalPaise: subtotalPaise,
        customerId: _customer?.id,
        lines: linePayloads,
      );
      if (!_disposed) {
        _appliedCoupon = applied;
        _validatingPromo = false;
        _notify();
        persistDraftCart();
        broadcastCfd();
        scheduleCartQuote(delay: Duration.zero);
      }
      return (
        ok: true,
        message:
            'Promo ${applied.code} applied (-${PosFormat.inr(applied.discountPaise)}).',
      );
    } catch (e) {
      if (!_disposed) {
        _validatingPromo = false;
        _notify();
      }
      return (ok: false, message: e.toString());
    }
  }

  ({bool applied, String? message}) applyLoyaltyPoints({bool max = false}) {
    final available = _customer?.loyaltyPoints ?? 0;
    if (available <= 0) {
      return (
        applied: false,
        message: _customer == null
            ? 'Attach a customer first to redeem loyalty points.'
            : 'Customer has 0 available loyalty points.',
      );
    }
    final requested = max
        ? available
        : (int.tryParse(loyaltyCtrl.text.trim()) ?? 0).clamp(0, available);
    _loyaltyPointsApplied = requested;
    loyaltyCtrl.text = '$requested';
    _notify();
    persistDraftCart();
    broadcastCfd();
    return (
      applied: requested > 0,
      message: requested > 0 ? 'Applied $requested loyalty point(s).' : null,
    );
  }

  Future<bool> holdCart() async {
    if (_cart.isEmpty) return false;
    final held = PosHeldCart(
      id: _uuid.v4(),
      label: _customer?.name ??
          'Held #${_heldCarts.length + 1} · ${DateFormat.jm().format(DateTime.now())}',
      createdAt: DateTime.now().toUtc().toIso8601String(),
      customerName: _customer?.name,
      lines: List<PosCartLine>.from(_cart),
    );
    await local.saveHeldCart(_session.storeId, held);
    final updated = await local.listHeldCarts(_session.storeId);
    if (!_disposed) {
      _heldCarts = updated;
      clearCartOnly();
    }
    return true;
  }

  Future<void> resumeHeldCart(PosHeldCart held) async {
    await local.deleteHeldCart(_session.storeId, held.id);
    final updated = await local.listHeldCarts(_session.storeId);
    if (!_disposed) {
      _heldCarts = updated;
      _cart
        ..clear()
        ..addAll(held.lines);
      _notify();
      persistDraftCart();
      broadcastCfd();
      scheduleCartQuote();
    }
  }

  Future<void> deleteHeldCart(String id) async {
    await local.deleteHeldCart(_session.storeId, id);
    final updated = await local.listHeldCarts(_session.storeId);
    if (!_disposed) {
      _heldCarts = updated;
      _notify();
    }
  }

  void clearCartOnly() {
    _quoteDebounceTimer?.cancel();
    _cart.clear();
    _customer = null;
    _cartQuote = null;
    _appliedCoupon = null;
    discountCtrl.text = '0';
    shippingCtrl.text = '0';
    loyaltyCtrl.text = '0';
    _loyaltyPointsApplied = 0;
    promoCtrl.clear();
    orderNotesCtrl.clear();
    _notify();
    unawaited(local.clearDraftCart(_session.storeId));
    broadcastCfd();
  }

  void resetCartAndFilters() {
    _quoteDebounceTimer?.cancel();
    _cart.clear();
    _customer = null;
    _cartQuote = null;
    _appliedCoupon = null;
    discountCtrl.text = '0';
    shippingCtrl.text = '0';
    loyaltyCtrl.text = '0';
    _loyaltyPointsApplied = 0;
    promoCtrl.clear();
    orderNotesCtrl.clear();
    searchCtrl.clear();
    _selectedCategoryId = null;
    _selectedBrandId = null;
    _popularOnly = false;
    _currentPage = 1;
    _notify();
    unawaited(local.clearDraftCart(_session.storeId));
    broadcastCfd();
  }

  PosBarcodeLookupResult resolveBarcode(String rawCode) {
    return PosBarcodeLookup.resolve(
      rawCode: rawCode,
      catalog: _catalog,
      scaleEnabled: _printerConfig.scaleEnabled,
      scalePrefix: _printerConfig.scalePrefix,
    );
  }

  // ==================== OFFLINE QUEUE & DRAFT CART ====================

  Future<OfflineSalesSyncResult> flushOfflineQueue() async {
    final result = await PosOfflineSyncService.syncStoreOutbox(
      api: _api,
      local: local,
      storeId: _session.storeId,
    );
    if (!_disposed) {
      _offlineQueue = result.remaining;
      _notify();
    }
    return result;
  }

  Future<void> discardOfflineRecord(String clientUuid) async {
    await local.removeOfflineSale(clientUuid);
    final remaining = await local.listOfflineSales(_session.storeId);
    if (!_disposed) {
      _offlineQueue = remaining;
      _notify();
    }
  }

  Future<void> recordOfflineFallbackSale({
    required String clientUuid,
    required String provisional,
    required Map<String, dynamic> payload,
    required List<PosCartLine> linesSnap,
    required CartTotals totalsSnap,
  }) async {
    await local.enqueueOfflineSale(
      OfflineSaleRecord(
        clientUuid: clientUuid,
        storeId: _session.storeId,
        provisionalNumber: provisional,
        rungUpAt: payload['rung_up_at'].toString(),
        totalPaise: totalsSnap.grandTotalPaise,
        status: 'queued',
        payload: payload,
      ),
    );
    final qtyByItemId = <String, double>{};
    for (final l in linesSnap) {
      qtyByItemId[l.item.id] = (qtyByItemId[l.item.id] ?? 0) + l.qty;
    }
    await local.decrementLocalStock(_session.storeId, qtyByItemId);
    final updatedCatalog = await local.loadCatalog(_session.storeId);
    final q = await local.listOfflineSales(_session.storeId);
    if (!_disposed) {
      _isOnline = false;
      _offlineQueue = q;
      if (updatedCatalog.isNotEmpty) _catalog = updatedCatalog;
      _notify();
    }
  }

  void persistDraftCart() {
    final isEmptyDraft = _cart.isEmpty &&
        _customer == null &&
        _appliedCoupon == null &&
        (discountCtrl.text.trim().isEmpty || discountCtrl.text.trim() == '0') &&
        (shippingCtrl.text.trim().isEmpty || shippingCtrl.text.trim() == '0') &&
        _loyaltyPointsApplied == 0 &&
        orderNotesCtrl.text.trim().isEmpty;
    if (isEmptyDraft) {
      unawaited(local.clearDraftCart(_session.storeId));
      return;
    }
    final payload = <String, dynamic>{
      'lines': _cart.map((l) => l.toJson()).toList(),
      'customer': _customer?.toJson(),
      'discount_text': discountCtrl.text,
      'discount_mode': _discountMode,
      'shipping_text': shippingCtrl.text,
      'loyalty_points': _loyaltyPointsApplied,
      'order_notes': orderNotesCtrl.text,
      'coupon': _appliedCoupon == null
          ? null
          : {
              'coupon_id': _appliedCoupon!.couponId,
              'code': _appliedCoupon!.code,
              'discount_paise': _appliedCoupon!.discountPaise,
              'description': _appliedCoupon!.description,
            },
      'saved_at': DateTime.now().toUtc().toIso8601String(),
    };
    unawaited(local.saveDraftCart(_session.storeId, payload));
  }

  Future<void> restoreDraftCart() async {
    try {
      final draft = await local.loadDraftCart(_session.storeId);
      if (draft == null || _disposed) return;
      final rawLines = (draft['lines'] as List? ?? const [])
          .whereType<Map>()
          .map((m) => PosCartLine.fromJson(Map<String, dynamic>.from(m)))
          .toList();
      final customerMap = draft['customer'] is Map
          ? Map<String, dynamic>.from(draft['customer'] as Map)
          : null;
      final couponMap = draft['coupon'] is Map
          ? Map<String, dynamic>.from(draft['coupon'] as Map)
          : null;
      final restoredCustomer =
          customerMap != null ? PosCustomer.fromJson(customerMap) : null;
      final restoredCoupon = couponMap != null
          ? PosAppliedCoupon(
              couponId: (couponMap['coupon_id'] ?? '').toString(),
              code: (couponMap['code'] ?? '').toString(),
              discountPaise: (couponMap['discount_paise'] as num? ?? 0).round(),
              description: (couponMap['description'] ?? '').toString(),
            )
          : null;
      final discountText = (draft['discount_text'] ?? '0').toString();
      final discountMode =
          draft['discount_mode']?.toString() == 'pct' ? 'pct' : 'flat';
      final shippingText = (draft['shipping_text'] ?? '0').toString();
      final loyaltyPts = (draft['loyalty_points'] as num? ?? 0).round();
      final notesText = (draft['order_notes'] ?? '').toString();

      if (rawLines.isEmpty &&
          restoredCustomer == null &&
          restoredCoupon == null &&
          notesText.trim().isEmpty) {
        return;
      }

      _cart
        ..clear()
        ..addAll(rawLines);
      _customer = restoredCustomer;
      _appliedCoupon = restoredCoupon;
      discountCtrl.text = discountText;
      _discountMode = discountMode;
      shippingCtrl.text = shippingText;
      _loyaltyPointsApplied = loyaltyPts;
      loyaltyCtrl.text = '$loyaltyPts';
      orderNotesCtrl.text = notesText;
      _notify();
      broadcastCfd();
    } catch (_) {
      // Corrupted draft never blocks startup
    }
  }

  void scheduleCfdResetAfterCompletion() {
    _cfdResetTimer?.cancel();
    _cfdResetTimer = Timer(const Duration(seconds: 6), () {
      if (!_disposed && _cart.isEmpty) broadcastCfd();
    });
  }

  void broadcastCfd({
    String? statusOverride,
    String? qrString,
    String? qrProvider,
    String? paymentMethod,
    String? invoiceNumber,
    int changeDuePaise = 0,
    List<PosCartLine>? linesOverride,
    CartTotals? totalsOverride,
  }) {
    final activeLines = linesOverride ?? _cart;
    final activeTotals = totalsOverride ?? totals;
    final logoUrl = resolveMediaUrl(_session.baseUrl, _session.tenantLogoUrl);
    final status =
        statusOverride ?? (activeLines.isEmpty ? 'idle' : 'scanning');

    PosCfdService.instance.publish(
      CfdPayload(
        storeName: _store?.name ?? _session.storeName,
        storeLogoUrl: logoUrl,
        storeTagline: 'Customer Display Terminal',
        customerName: _customer?.name,
        items: activeLines
            .map(
              (l) => CfdLineItem(
                id: l.item.id,
                name: l.item.name,
                sku: l.item.sku,
                unitPricePaise: l.unitPricePaise,
                qty: l.qty,
                lineTotalPaise: l.lineTotalPaise,
              ),
            )
            .toList(),
        subtotalPaise: activeTotals.subtotalPaise,
        taxPaise: activeTotals.taxPaise,
        discountPaise: activeTotals.totalDiscountPaise,
        tipPaise: 0,
        totalPaise: activeTotals.grandTotalPaise,
        status: status,
        paymentMethod: paymentMethod,
        invoiceNumber: invoiceNumber,
        qrString: qrString,
        qrProvider: qrProvider,
        changeDuePaise: changeDuePaise,
        taxEnabled: activeTotals.taxEnabled,
        taxScope: activeTotals.taxScope,
        taxBreakdown: activeTotals.taxBreakdown,
      ),
    );
  }
}

/// Inherited scope exposing the shared [PosWorkspaceController] to both
/// `PosMobileShell` (`<600 dp`) and desktop/tablet presentation subtrees.
class PosWorkspaceScope extends InheritedNotifier<PosWorkspaceController> {
  const PosWorkspaceScope({
    super.key,
    required PosWorkspaceController controller,
    required super.child,
  }) : super(notifier: controller);

  static PosWorkspaceController of(BuildContext context) {
    final scope =
        context.dependOnInheritedWidgetOfExactType<PosWorkspaceScope>();
    assert(scope != null, 'No PosWorkspaceScope found in widget tree');
    return scope!.notifier!;
  }
}
