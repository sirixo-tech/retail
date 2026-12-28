import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:intl/intl.dart';
import 'package:uuid/uuid.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/pos_breakpoints.dart';
import '../../core/pos_modal.dart';
import '../../core/pos_toast.dart';
import '../../core/theme.dart';
import '../../data/local_store.dart';
import '../../data/pos_api_client.dart';
import '../../services/cfd_service.dart';
import '../../services/hardware_registry.dart';
import '../../services/hardware_transport.dart';
import '../../services/printer_service.dart';
import '../../services/scale_service.dart';
import '../../services/sound_service.dart';
import '../../widgets/pos_error_state.dart';
import '../../widgets/shop_open_status_pill.dart';
import '../admin/pos_administration_screen.dart';
import '../auth/pin_lock_dialog.dart';
import '../display/customer_display_screen.dart';
import '../display/store_display_screen.dart';
import '../inventory/pos_inventory_hub_screen.dart';
import '../notifications/notifications_drawer.dart';
import '../orders/orders_sheet.dart';
import '../printing/device_status_modal.dart';
import '../printing/printers_sheet.dart';
import '../products/products_sheet.dart';
import '../reports/pos_reports_hub_screen.dart';
import '../reports/print_report_modal.dart';
import '../settings/appearance_modal.dart';
import '../settings/pos_settings_screen.dart';
import '../settings/security_settings_modal.dart';
import '../shifts/shift_modal.dart';
import 'barcode_scanner_sheet.dart';
import 'batch_picker_dialog.dart';
import 'checkout_modal.dart';
import 'customer_picker_dialog.dart';
import 'mobile/pos_mobile_shell.dart';
import 'picker_drawer.dart';
import 'state/pos_workspace_controller.dart';
import 'sync_status_modal.dart';
import 'weighing_station_modal.dart';
import 'weight_entry_modal.dart';

/// 100% Backend API-Driven Production SelfX POS Counter Workspace:
///  - Top Header Bar: Store Logo, Shift Pill, Catalog Filters, Live `Status` Pill (Image 5),
///    Header `Offline Sync` Pill (pending offline sales + queued prints), Orders/Products/Reports,
///    Appearance Quick Trigger, Notification Bell Drawer, Sound/Theme/Hard-Lock & Restructured Settings
///  - Crash-Safe SQLite Draft Cart + Monotonic Offline Invoice Numbering (`OFF-{TERM}-{DATE}-{SEQ}`)
///  - Live Appearance Controls: Left Vertical Category Rail vs Top Chips + 4 Distinct Product Card Styles
///  - Desktop Cashier Shortcuts: F1 Search, F2 Hold, F3 Pay Now, F4 Customer, F8 Weigh, F9 Reprint Last, Ctrl+L Lock
class PosWorkspaceScreen extends StatefulWidget {
  final PosApiClient? api;
  final PosSession session;
  final PosPrinterConfig printerConfig;
  final PosAppearanceConfig appearanceConfig;
  final ValueChanged<PosSession> onSessionUpdated;
  final ValueChanged<PosPrinterConfig> onPrinterConfigUpdated;
  final ValueChanged<PosAppearanceConfig>? onAppearanceUpdated;
  final VoidCallback onToggleTheme;
  final VoidCallback onOpenWorkspaceHome;
  final VoidCallback onSignOut;
  final bool? initialShopOpen;
  final void Function(String storeId, bool isOpen)? onShopOpenChanged;

  /// Optional test/DI hooks (defaulting to full production behavior).
  final PosLocalStore? localStore;
  final bool enableBackgroundTimers;
  final Widget? scannerCameraPreviewOverride;

  const PosWorkspaceScreen({
    super.key,
    this.api,
    required this.session,
    required this.printerConfig,
    this.appearanceConfig = const PosAppearanceConfig(),
    required this.onSessionUpdated,
    required this.onPrinterConfigUpdated,
    this.onAppearanceUpdated,
    required this.onToggleTheme,
    required this.onOpenWorkspaceHome,
    required this.onSignOut,
    this.initialShopOpen,
    this.onShopOpenChanged,
    this.localStore,
    this.enableBackgroundTimers = true,
    this.scannerCameraPreviewOverride,
  });

  @override
  State<PosWorkspaceScreen> createState() => _PosWorkspaceScreenState();
}

class _PosWorkspaceScreenState extends State<PosWorkspaceScreen> {
  static const _uuid = Uuid();
  static const int _pageSize = 24;

  late final PosWorkspaceController _controller;
  late final PosWorkspaceActions _actions;
  String _hidBuffer = '';
  DateTime? _hidLastKeyAt;

  // Forwarding accessors backed 100% by the single shared PosWorkspaceController
  PosApiClient get _api => _controller.api;
  PosSession get _session => _controller.session;
  PosLocalStore get _local => _controller.local;
  bool get _loading => _controller.loading;
  bool get _isOnline => _controller.isOnline;
  bool get _syncing => _controller.syncing;
  bool get _shopOpen => _controller.shopOpen;
  bool get _loadingShopAvailability => _controller.loadingShopAvailability;
  PosStore? get _store => _controller.store;
  List<PosCategory> get _categories => _controller.categories;
  List<PosBrand> get _brands => _controller.brands;
  List<PosUnit> get _units => _controller.units;
  List<PosItem> get _catalog => _controller.catalog;
  List<String> get _paymentGateways => _controller.paymentGateways;
  PosTenderFlags get _tenderFlags => _controller.tenderFlags;
  PosShift? get _activeShift => _controller.activeShift;
  int get _activeOrdersCount => _controller.activeOrdersCount;
  int get _unreadNotificationsCount => _controller.unreadNotificationsCount;
  String? get _lastSyncIso => _controller.lastSyncIso;
  String get _appVersion => _controller.appVersion;
  PosSecurityConfig get _securityConfig => _controller.securityConfig;
  bool get _seedingDemo => _controller.seedingDemo;
  TextEditingController get _searchCtrl => _controller.searchCtrl;
  FocusNode get _searchFocus => _controller.searchFocus;
  String? get _selectedCategoryId => _controller.selectedCategoryId;
  String? get _selectedBrandId => _controller.selectedBrandId;
  bool get _popularOnly => _controller.popularOnly;
  int get _currentPage => _controller.currentPage;
  List<PosCartLine> get _cart => _controller.cart;
  PosCustomer? get _customer => _controller.customer;
  PosAppliedCoupon? get _appliedCoupon => _controller.appliedCoupon;
  TextEditingController get _discountCtrl => _controller.discountCtrl;
  String get _discountMode => _controller.discountMode;
  TextEditingController get _shippingCtrl => _controller.shippingCtrl;
  TextEditingController get _loyaltyCtrl => _controller.loyaltyCtrl;
  int get _loyaltyPointsApplied => _controller.loyaltyPointsApplied;
  TextEditingController get _promoCtrl => _controller.promoCtrl;
  bool get _validatingPromo => _controller.validatingPromo;
  List<PosHeldCart> get _heldCarts => _controller.heldCarts;
  List<OfflineSaleRecord> get _offlineQueue => _controller.offlineQueue;
  bool get _isPrinterReady => _controller.isPrinterReady;
  List<PosProductCardGroup> get _filteredGroups => _controller.filteredGroups;
  CartTotals get _totals => _controller.totals;

  @override
  void initState() {
    super.initState();
    _controller = PosWorkspaceController(
      api: widget.api,
      localStore: widget.localStore,
      session: widget.session,
      printerConfig: widget.printerConfig,
      appearanceConfig: widget.appearanceConfig,
      initialShopOpen: widget.initialShopOpen,
      onSessionUpdated: widget.onSessionUpdated,
      onPrinterConfigUpdated: widget.onPrinterConfigUpdated,
      onShopOpenChanged: widget.onShopOpenChanged,
      onRequireHardLock: () => unawaited(_lockRegisterHard()),
    );
    _actions = PosWorkspaceActions(
      onProductCardTapped: _onProductCardTapped,
      onBarcodeSubmitted: _handleBarcodeSubmitted,
      onOpenCameraScanner: _openCameraScanner,
      onOpenCustomerPicker: _openCustomerPicker,
      onCheckout: _checkout,
      onHoldCart: _holdCart,
      onResumeHeldCart: _controller.resumeHeldCart,
      onDeleteHeldCart: _controller.deleteHeldCart,
      onOpenShiftModal: _openShiftModal,
      onOpenWeighDialog: _openWeighDialog,
      onEditLineWeight: _editLineWeight,
      onChangeLinePriceTier: _changeLinePriceTier,
      onPickLineBatch: _openBatchPicker,
      onOpenOrdersDrawer: _openOrdersDrawer,
      onOpenStoreDisplay: _openStoreDisplayModal,
      onOpenProducts: _openProductsSheet,
      onOpenReports: _openReportsModal,
      onOpenInventory: _openInventoryHub,
      onOpenHardwareHub: _openHardwareHub,
      onOpenConnectedDevices: _openConnectedDevices,
      onOpenSyncCenter: _openSyncCenter,
      onOpenCustomerDisplay: _openCustomerDisplay,
      onOpenAdministration: _openAdministrationScreen,
      onOpenNotifications: _openNotificationsDrawer,
      onOpenAppearance: _openAppearanceModal,
      onOpenSecurity: _openSecurityModal,
      onOpenSettings: _openSettingsScreen,
      onOpenCategoryDrawer: _openCategoryDrawer,
      onOpenBrandDrawer: _openBrandDrawer,
      onReprintLastReceipt: _reprintLastReceipt,
      onLockRegister: _lockRegisterHard,
      onToggleTheme: widget.onToggleTheme,
      onToggleSound: _toggleSound,
      onOpenWorkspaceHome: widget.onOpenWorkspaceHome,
      onSignOut: _handleSignOut,
      onUnpairTerminal:
          _session.terminalId != null && _session.terminalId!.isNotEmpty
              ? _handleUnpairTerminal
              : null,
      onSeedDemoCatalog: _handleSeedDemoCatalog,
      onFlushOfflineQueue: _flushOfflineQueue,
      onApplyPromoCode: _applyPromoCode,
      onApplyLoyaltyPoints: _applyLoyaltyPoints,
      onToggleShopOpen: _handleShopOpenToggle,
      onToast: (msg, {error = false}) => _toast(msg, error: error),
    );
    HardwareKeyboard.instance.addHandler(_onGlobalKeyEvent);
    unawaited(
      _controller.initAll(enableBackgroundTimers: widget.enableBackgroundTimers),
    );
  }

  @override
  void didUpdateWidget(covariant PosWorkspaceScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    _controller.updateFromWidget(
      api: widget.api,
      printerConfig: widget.printerConfig,
      appearanceConfig: widget.appearanceConfig,
      initialShopOpen: widget.initialShopOpen,
      previousInitialShopOpen: oldWidget.initialShopOpen,
    );
  }

  @override
  void dispose() {
    HardwareKeyboard.instance.removeHandler(_onGlobalKeyEvent);
    _controller.dispose();
    super.dispose();
  }

  void _recordUserActivity() => _controller.recordUserActivity();

  void _toggleSound() {
    final next = widget.printerConfig.copyWith(
      soundEnabled: !widget.printerConfig.soundEnabled,
    );
    widget.onPrinterConfigUpdated(next);
    if (next.soundEnabled) {
      unawaited(PosSoundService.play(PosSoundEffect.cartAdd, next));
    }
  }

  Future<void> _handleShopOpenToggle(bool nextOpen) =>
      _controller.handleShopOpenToggle(nextOpen);

  Future<void> _handleUnpairTerminal() async {
    final terminalId = _session.terminalId;
    _controller.cancelHeartbeat();
    if (terminalId != null && terminalId.isNotEmpty) {
      try {
        await _api.unpairTerminalFromDevice(
          terminalId,
          platform: currentPlatformName,
          appVersion: _appVersion,
          reason: 'Unpaired from POS Settings',
        );
      } catch (_) {}
    }
    if (mounted) {
      Navigator.of(context).popUntil((route) => route.isFirst);
    }
    widget.onSignOut();
  }

  Future<void> _handleSignOut() async {
    final terminalId = _session.terminalId;
    _controller.cancelHeartbeat();
    if (_session.isPairedTerminal && terminalId != null && terminalId.isNotEmpty) {
      try {
        await _api.unpairTerminalFromDevice(
          terminalId,
          platform: currentPlatformName,
          appVersion: _appVersion,
          reason: 'Signed out from POS App',
        );
      } catch (_) {}
    }
    if (mounted) {
      Navigator.of(context).popUntil((route) => route.isFirst);
    }
    widget.onSignOut();
  }

  Future<void> _handleSeedDemoCatalog() async {
    try {
      final msg = await _controller.seedDemoCatalog();
      if (mounted && msg.isNotEmpty) _toast(msg);
    } catch (e) {
      if (mounted) _toast(humanizePosError(e), error: true);
    }
  }

  /// Global desktop cashier keyboard shortcuts + USB/Bluetooth HID keyboard-wedge barcode capture
  /// (remains 100% active on BOTH `<600 dp` mobile and `>=600 dp` desktop shells!):
  ///  - `Ctrl+L` / `Cmd+L`: Hard Lock Register
  ///  - `F1`: Focus Search / Barcode Input
  ///  - `F2`: Hold Current Cart
  ///  - `F3`: Pay Now (Open Checkout)
  ///  - `F4`: Attach / Pick Customer
  ///  - `F8`: Open Weighing Station
  ///  - `F9`: Reprint Last Receipt
  bool _onGlobalKeyEvent(KeyEvent event) {
    if (!mounted) return false;
    if (event is! KeyDownEvent) return false;
    _recordUserActivity();

    if (_controller.lockScreenOpen) return false;
    final route = ModalRoute.of(context);
    if (route != null && !route.isCurrent) return false;

    final key = event.logicalKey;
    final ctrlOrMeta = HardwareKeyboard.instance.isControlPressed ||
        HardwareKeyboard.instance.isMetaPressed;

    if (ctrlOrMeta && key == LogicalKeyboardKey.keyL) {
      unawaited(_lockRegisterHard());
      return true;
    }
    if (key == LogicalKeyboardKey.f1) {
      _searchFocus.requestFocus();
      return true;
    }
    if (key == LogicalKeyboardKey.f2) {
      if (_cart.isNotEmpty) unawaited(_holdCart());
      return true;
    }
    if (key == LogicalKeyboardKey.f3) {
      if (_cart.isNotEmpty) unawaited(_checkout());
      return true;
    }
    if (key == LogicalKeyboardKey.f4) {
      unawaited(_openCustomerPicker());
      return true;
    }
    if (key == LogicalKeyboardKey.f8) {
      unawaited(_openWeighDialog());
      return true;
    }
    if (key == LogicalKeyboardKey.f9) {
      unawaited(_reprintLastReceipt());
      return true;
    }

    if (!widget.printerConfig.scannerHidEnabled) return false;

    final primaryFocus = FocusManager.instance.primaryFocus;
    if (primaryFocus != null && primaryFocus.context != null) {
      final widgetAtFocus = primaryFocus.context!.widget;
      if (widgetAtFocus is EditableText) return false;
      if (primaryFocus.context!.findAncestorWidgetOfExactType<EditableText>() != null) {
        return false;
      }
    }

    final now = DateTime.now();
    if (_hidLastKeyAt != null && now.difference(_hidLastKeyAt!).inMilliseconds > 120) {
      _hidBuffer = '';
    }
    _hidLastKeyAt = now;

    if (key == LogicalKeyboardKey.enter || key == LogicalKeyboardKey.numpadEnter) {
      final scanned = _hidBuffer.trim();
      _hidBuffer = '';
      if (scanned.length >= 3) {
        _handleBarcodeSubmitted(scanned);
        return true;
      }
      return false;
    }

    final ch = event.character;
    if (ch != null && ch.length == 1 && ch.codeUnitAt(0) >= 32 && ch.codeUnitAt(0) <= 126) {
      _hidBuffer += ch;
    }
    return false;
  }

  Future<void> _reprintLastReceipt() async {
    if (!_controller.hasLastReceiptToReprint) {
      _toast('No completed receipt from this session to reprint yet.');
      return;
    }
    if (!widget.printerConfig.printingEnabled) {
      _toast('Printing is disabled on this device. Enable it in Printer Setup.', error: true);
      return;
    }
    try {
      final lastSaleId = _controller.lastCompletedSaleId;
      if (lastSaleId != null && lastSaleId.isNotEmpty && _isOnline) {
        final jobs = await _api.compilePrintJobs(
          storeId: _session.storeId,
          saleId: lastSaleId,
          copyType: 'all',
          kind: 'receipt',
          purpose: 'reprint',
          clientPrintMode: widget.printerConfig.clientPrintMode,
          agentId: PosPrinterService.defaultAgentId,
          paperWidthMm: widget.printerConfig.paperMm,
        );
        final msg = await PosPrinterService.executeServerPrintJobs(
          config: widget.printerConfig,
          jobs: jobs,
          api: _api,
          storeId: _session.storeId,
          localStore: _local,
        );
        _toast('Reprinted last receipt ($msg)');
        return;
      }

      final cachedJobs = _controller.lastCompletedPrintJobs;
      if (cachedJobs.isNotEmpty && !widget.printerConfig.isCloudAgentDriver) {
        final msg = await PosPrinterService.executeServerPrintJobs(
          config: widget.printerConfig,
          jobs: cachedJobs,
          storeId: _session.storeId,
          localStore: _local,
        );
        _toast('Reprinted last receipt ($msg)');
        return;
      }

      final bytes = _controller.lastCompletedReceiptBytes;
      if (bytes != null && bytes.isNotEmpty) {
        final msg = await PosPrinterService.printRawBytes(
          config: widget.printerConfig,
          escPosBytes: bytes,
          api: _api,
          storeId: _session.storeId,
          kind: 'receipt',
          localStore: _local,
          purpose: 'reprint',
        );
        _toast('Reprinted last receipt ($msg)');
        return;
      }
      _toast('Reconnect to the server to reprint this receipt.', error: true);
    } on PrintQueuedOfflineException catch (qErr) {
      _toast(qErr.toString());
    } catch (e) {
      _toast('Reprint failed: $e', error: true);
    }
  }

  void _broadcastCfd({
    String? statusOverride,
    String? qrString,
    String? qrProvider,
    String? paymentMethod,
    String? invoiceNumber,
    int changeDuePaise = 0,
    List<PosCartLine>? linesOverride,
    CartTotals? totalsOverride,
  }) {
    _controller.broadcastCfd(
      statusOverride: statusOverride,
      qrString: qrString,
      qrProvider: qrProvider,
      paymentMethod: paymentMethod,
      invoiceNumber: invoiceNumber,
      changeDuePaise: changeDuePaise,
      linesOverride: linesOverride,
      totalsOverride: totalsOverride,
    );
  }

  Future<void> _openCustomerDisplay() async {
    _broadcastCfd();
    if (PosCfdService.instance.supportsSecondaryBrowserWindow) {
      final opened = PosCfdService.instance.openSecondaryWindow();
      if (opened) {
        _toast('Customer Secondary Display opened — move it onto your 2nd screen.');
        return;
      }
    }
    // Android HDMI / USB-C Presentation & Windows Monitor #2 native CFD (`F-34`).
    final nativeShown = await PosCfdService.instance.showOnNativeSecondaryDisplay();
    if (nativeShown) {
      _toast('Customer Secondary Display active on external screen.');
      return;
    }
    if (!mounted) return;
    if (!kIsWeb && defaultTargetPlatform == TargetPlatform.windows) {
      // Never hijack the primary cashier window on Windows (`F-34`).
      _toast(
        'No secondary monitor detected. Connect a 2nd display to launch Customer Screen.',
        tone: PosToastTone.warning,
      );
      return;
    }
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (ctx) => CustomerDisplayScreen(
          onClose: () => Navigator.of(ctx).pop(),
        ),
      ),
    );
  }

  // ==================== CART & SCANNER ACTIONS ====================

  void _playEffect(PosSoundEffect effect) => _controller.playEffect(effect);

  double _qtyInCartForGroup(PosProductCardGroup group) =>
      _controller.qtyInCartForGroup(group);

  Future<void> _onProductCardTapped(PosProductCardGroup group) async {
    if (group.allOutOfStock) {
      _toast('${group.displayName} is out of stock.', error: true);
      return;
    }
    if (group.hasMultipleVariants) {
      await _openVariantPicker(group);
      return;
    }
    await _addItemOrPromptWeight(group.primary);
  }

  /// Opens the exact Web POS Weighted Item Keypad (Image 1) whenever a `sold_by == 'weight'` item is tapped.
  Future<void> _addItemOrPromptWeight(PosItem item, {bool fromScanner = false}) async {
    if (item.isOutOfStock) {
      _toast('${item.name} is out of stock (no overselling allowed).', error: true);
      return;
    }
    if (item.isWeighable) {
      final kg = await PosModal.show<double>(
        context: context,
        builder: (ctx) => WeightEntryModal(item: item),
      );
      if (kg != null && kg > 0 && mounted) {
        _addItem(item, qtyDelta: kg, fromScanner: fromScanner);
        _toast('Added ${kg.toStringAsFixed(3)} kg ${item.name} to ticket.');
      }
      return;
    }
    _addItem(item, fromScanner: fromScanner);
  }

  Future<void> _editLineWeight(int idx) async {
    if (idx < 0 || idx >= _cart.length) return;
    final line = _cart[idx];
    final updatedKg = await PosModal.show<double>(
      context: context,
      builder: (ctx) => WeightEntryModal(item: line.item),
    );
    if (updatedKg != null && updatedKg > 0 && mounted) {
      _setLineQty(idx, updatedKg);
    }
  }

  Future<void> _openVariantPicker(PosProductCardGroup group) async {
    await PosModal.show<void>(
      context: context,
      builder: (ctx) => PosGradientModal(
        eyebrow: 'PRODUCT VARIANTS',
        title: group.displayName,
        subtitle: '${group.variants.length} options available · Select variant to add',
        icon: Icons.style_outlined,
        maxWidth: 440,
        maxHeight: 520,
        body: ListView.separated(
          padding: const EdgeInsets.all(18),
          shrinkWrap: true,
          itemCount: group.variants.length,
          separatorBuilder: (_, _) => const SizedBox(height: 8),
          itemBuilder: (ctx, i) {
            final v = group.variants[i];
            final oos = v.isOutOfStock;
            final stockQty =
                v.onHand < -0.0001 ? v.onHand : v.effectiveAvailableStock;
            final stockInfo = PosFormat.stockDisplay(
              stockQty,
              trackStock: v.trackStock,
              isAvailable: !oos,
            );
            final label = v.variantLabel?.isNotEmpty == true ? v.variantLabel! : v.name;
            return InkWell(
              onTap: oos
                  ? null
                  : () {
                      Navigator.pop(ctx);
                      unawaited(_addItemOrPromptWeight(v));
                    },
              borderRadius: BorderRadius.circular(14),
              child: Opacity(
                opacity: oos ? 0.55 : 1,
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                  decoration: BoxDecoration(
                    color: PosTheme.mutedSurfaceOf(ctx),
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(color: PosTheme.borderOf(ctx)),
                  ),
                  child: Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(label, style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w700)),
                            Tooltip(
                              message: stockInfo.managerTooltip ?? stockInfo.label,
                              child: Text(
                                'SKU ${v.sku} · ${stockInfo.label}',
                                style: TextStyle(
                                  fontSize: 11.5,
                                  fontWeight: stockInfo.isOutOfStock ? FontWeight.w700 : FontWeight.w500,
                                  color: stockInfo.isOutOfStock
                                      ? PosTheme.rose
                                      : PosTheme.mutedInkOf(ctx),
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                      Text(
                        PosFormat.inr(v.sellingPricePaise),
                        style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w800, color: PosTheme.accentViolet),
                      ),
                      const SizedBox(width: 10),
                      Container(
                        width: 30,
                        height: 30,
                        decoration: BoxDecoration(
                          color: oos ? PosTheme.roseBgOf(ctx) : PosTheme.accentSoftOf(ctx),
                          borderRadius: BorderRadius.circular(9),
                        ),
                        child: Icon(
                          oos ? Icons.block_rounded : Icons.add_rounded,
                          size: 17,
                          color: oos ? PosTheme.rose : PosTheme.accentViolet,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            );
          },
        ),
      ),
    );
  }

  void _addItem(PosItem item, {double qtyDelta = 1, bool fromScanner = false}) {
    final res = _controller.addItem(
      item,
      qtyDelta: qtyDelta,
      fromScanner: fromScanner,
    );
    if (!res.added && res.errorMessage != null) {
      _toast(res.errorMessage!, error: true);
    }
  }

  void _setLineQty(int index, double nextQty) {
    final err = _controller.setLineQty(index, nextQty);
    if (err != null) {
      _toast(err, error: true);
    }
  }

  Future<void> _changeLinePriceTier(int index, String tier) async {
    if (index < 0 || index >= _cart.length) return;
    final line = _cart[index];
    if (tier == 'retail' || tier == 'wholesale') {
      _controller.applyLinePriceTier(index, tier: tier);
      return;
    }
    if (!_session.user.canAny(const ['pos.discount', 'pos.override_price'])) {
      _toast('Your role does not have permission to override item prices.', error: true);
      return;
    }
    // Custom price override (strict Image 3 PosGradientModal)
    final ctrl = TextEditingController(text: (line.unitPricePaise / 100.0).toStringAsFixed(2));
    final reasonCtrl = TextEditingController(text: line.priceReason ?? 'Counter negotiation');
    bool? saved;
    try {
      saved = await PosModal.show<bool>(
        context: context,
        builder: (ctx) => PosGradientModal(
          eyebrow: 'PRICE OVERRIDE',
          title: 'Custom Price · ${line.item.name}',
          subtitle: 'Standard rate: ${PosFormat.inr(line.item.sellingPricePaise)} · Audited on invoice',
          icon: Icons.sell_outlined,
          maxWidth: 400,
          maxHeight: 390,
          onClose: () => Navigator.pop(ctx, false),
          body: Padding(
            padding: const EdgeInsets.all(20),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  controller: ctrl,
                  autofocus: true,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  decoration: const InputDecoration(labelText: 'Unit Price (₹)'),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: reasonCtrl,
                  decoration: const InputDecoration(labelText: 'Override Reason'),
                ),
              ],
            ),
          ),
          footer: Row(
            mainAxisAlignment: MainAxisAlignment.end,
            children: [
              TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
              const SizedBox(width: 8),
              ElevatedButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Apply Price')),
            ],
          ),
        ),
      );
      if (saved == true && mounted) {
        final paise = ((double.tryParse(ctrl.text.trim()) ?? 0) * 100).round();
        if (paise > 0) {
          _controller.applyLinePriceTier(
            index,
            tier: 'custom',
            customPaise: paise,
            reason: reasonCtrl.text.trim(),
          );
        }
      }
    } finally {
      ctrl.dispose();
      reasonCtrl.dispose();
    }
  }

  void _handleBarcodeSubmitted(String rawCode) {
    final code = rawCode.trim();
    if (code.isEmpty) return;
    PosHardwareTelemetry.instance.recordBarcodeScan(code);

    final match = _controller.resolveBarcode(code);
    switch (match.kind) {
      case PosBarcodeMatchKind.kioskQr:
        _controller.clearSearch();
        unawaited(_handleKioskQrScan(match.normalizedCode));
      case PosBarcodeMatchKind.weightedEan13:
        final item = match.item!;
        final kg = match.weightKg!;
        _addItem(item, qtyDelta: kg, fromScanner: true);
        _controller.clearSearch();
        _toast(
          match.isPriceEmbedded
              ? 'Weighed: ${item.name} · ${kg.toStringAsFixed(3)} ${item.unitShort ?? 'kg'} (${PosFormat.inr(match.embeddedPricePaise!)})'
              : 'Weighed: ${item.name} · ${kg.toStringAsFixed(3)} kg',
        );
      case PosBarcodeMatchKind.catalogItem:
        unawaited(_addItemOrPromptWeight(match.item!, fromScanner: true));
        _controller.clearSearch();
      case PosBarcodeMatchKind.notFound:
        _toast('No exact barcode/SKU match for "$code".', error: true);
    }
  }

  Future<void> _openCameraScanner() async {
    PosItem? pendingWeightedItem;
    String? pendingKioskQr;

    await PosBarcodeScannerSheet.show(
      context: context,
      cameraPreviewOverride: widget.scannerCameraPreviewOverride,
      onCodeScanned: (code) async {
        PosHardwareTelemetry.instance.recordBarcodeScan(code);
        final match = _controller.resolveBarcode(code);
        switch (match.kind) {
          case PosBarcodeMatchKind.kioskQr:
            pendingKioskQr = match.normalizedCode;
            return PosBarcodeScanFeedback(
              matched: true,
              message: 'Kiosk QR ${match.normalizedCode} detected',
              closeSheet: true,
            );
          case PosBarcodeMatchKind.weightedEan13:
            final item = match.item!;
            final kg = match.weightKg!;
            final res = _controller.addItem(
              item,
              qtyDelta: kg,
              fromScanner: true,
            );
            if (!res.added) {
              _playEffect(PosSoundEffect.errorBuzz);
              return PosBarcodeScanFeedback(
                matched: false,
                message: res.errorMessage ?? 'Unable to add ${item.name}',
              );
            }
            return PosBarcodeScanFeedback(
              matched: true,
              message: match.isPriceEmbedded
                  ? 'Added ${item.name} · ${kg.toStringAsFixed(3)} ${item.unitShort ?? 'kg'} (${PosFormat.inr(match.embeddedPricePaise!)})'
                  : 'Added ${item.name} · ${kg.toStringAsFixed(3)} kg',
            );
          case PosBarcodeMatchKind.catalogItem:
            final item = match.item!;
            if (item.isOutOfStock) {
              _playEffect(PosSoundEffect.errorBuzz);
              return PosBarcodeScanFeedback(
                matched: false,
                message: '${item.name} is out of stock.',
              );
            }
            if (item.isWeighable) {
              pendingWeightedItem = item;
              return PosBarcodeScanFeedback(
                matched: true,
                message: 'Enter weight for ${item.name}',
                closeSheet: true,
              );
            }
            final res = _controller.addItem(item, fromScanner: true);
            if (!res.added) {
              _playEffect(PosSoundEffect.errorBuzz);
              return PosBarcodeScanFeedback(
                matched: false,
                message: res.errorMessage ?? 'Unable to add ${item.name}',
              );
            }
            return PosBarcodeScanFeedback(
              matched: true,
              message:
                  'Added ${item.name} · ${PosFormat.inr(item.sellingPricePaise)}',
            );
          case PosBarcodeMatchKind.notFound:
            _playEffect(PosSoundEffect.errorBuzz);
            return PosBarcodeScanFeedback(
              matched: false,
              message: 'No exact barcode/SKU match for "$code".',
            );
        }
      },
    );

    if (!mounted) return;
    if (pendingKioskQr != null) {
      await _handleKioskQrScan(pendingKioskQr!);
    } else if (pendingWeightedItem != null) {
      await _addItemOrPromptWeight(pendingWeightedItem!, fromScanner: true);
    }
  }

  Future<void> _handleKioskQrScan(
    String rawCode, {
    bool reprint = false,
    bool collectPayment = false,
  }) async {
    final qrCode = rawCode.trim();
    if (qrCode.isEmpty) return;

    try {
      final res = await _api.validateKioskQr(
        storeId: _session.storeId,
        qrCode: qrCode,
        reprint: reprint,
        localPrintHandled: false,
        collectPayment: collectPayment,
        clientPrintMode: widget.printerConfig.clientPrintMode,
        agentId: PosPrinterService.defaultAgentId,
        paperWidthMm: widget.printerConfig.paperMm,
      );
      if (!mounted) return;
      _playEffect(PosSoundEffect.paymentSuccess);

      final order = res['order'] is Map
          ? Map<String, dynamic>.from(res['order'] as Map)
          : const <String, dynamic>{};
      final receipt = res['receipt'] is Map
          ? Map<String, dynamic>.from(res['receipt'] as Map)
          : const <String, dynamic>{};
      final orderId = (order['id'] ?? receipt['order_id'])?.toString().trim();
      var serverJobs = ServerPrintJob.listFromResponse(
        res['print_jobs'] ?? res['jobs'],
      );

      final tokenRaw = (receipt['token_number'] ??
              order['token_number'] ??
              order['token_display'] ??
              '—')
          .toString()
          .trim();
      final tokenDisplay = tokenRaw.isEmpty ? '—' : tokenRaw;
      final orderNumber =
          (receipt['order_number'] ?? order['number'] ?? qrCode).toString();
      final stampText = (receipt['stamp_text'] ??
              'QR VERIFIED AT COUNTER — READY TO SERVE')
          .toString();
      final customerName =
          (receipt['customer_name'] ?? order['customer_name'] ?? 'Kiosk Guest')
              .toString();
      final customerPhone =
          (receipt['customer_phone'] ?? order['customer_phone'])?.toString();
      final paymentBadge =
          (receipt['payment_status'] ?? 'PAID & VERIFIED').toString();
      final totalPaise =
          (receipt['total_paise'] as num? ?? order['total_paise'] as num? ?? 0)
              .round();
      final lines = (receipt['lines'] as List? ?? const [])
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
      final printChecklist = receipt['print_serving_checklist'] != false;
      final autoPrint = receipt['auto_print'] != false;
      final openDrawer = receipt['open_drawer'] == true;

      String? printStatus;
      bool printFailed = false;
      final canAutoScanPrint =
          widget.printerConfig.printingEnabled && widget.printerConfig.scanToPrint;
      if (autoPrint && canAutoScanPrint) {
        try {
          if (serverJobs.isEmpty &&
              !widget.printerConfig.isCloudAgentDriver &&
              orderId != null &&
              orderId.isNotEmpty) {
            serverJobs = await _api.compilePrintJobs(
              storeId: _session.storeId,
              orderId: orderId,
              copyType: 'all',
              kind: 'receipt',
              purpose: reprint ? 'reprint' : 'store_copy',
              clientPrintMode: widget.printerConfig.clientPrintMode,
              agentId: PosPrinterService.defaultAgentId,
              paperWidthMm: widget.printerConfig.paperMm,
            );
          }
          if (serverJobs.isNotEmpty || widget.printerConfig.isCloudAgentDriver) {
            printStatus = await PosPrinterService.executeServerPrintJobs(
              config: widget.printerConfig,
              jobs: serverJobs,
              api: _api,
              storeId: _session.storeId,
              localStore: _local,
              kickDrawerOverride: openDrawer,
            );
          } else {
            printStatus = 'No print slips returned by server.';
          }
        } on PrintQueuedOfflineException catch (qErr) {
          printFailed = true;
          printStatus = qErr.toString();
        } catch (printErr) {
          printFailed = true;
          printStatus = 'Local print notice: $printErr';
        }
      } else if (!widget.printerConfig.printingEnabled) {
        printStatus = 'Printing disabled on this register (enable in Printer Setup).';
      } else if (widget.printerConfig.isCloudAgentDriver && autoPrint) {
        printStatus = 'Handover slip dispatched via Store Print Agent.';
      }

      if (!mounted) return;
      unawaited(_controller.pollSyncPulse());

      await PosModal.show<void>(
        context: context,
        builder: (ctx) => PosGradientModal(
          eyebrow: reprint ? 'DUPLICATE STORE COPY' : 'KIOSK QR VERIFIED',
          title: 'Token #$tokenDisplay · $orderNumber',
          subtitle: stampText,
          icon: Icons.verified_rounded,
          maxWidth: 480,
          maxHeight: 600,
          body: SingleChildScrollView(
            padding: const EdgeInsets.all(18),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Container(
                  padding: const EdgeInsets.all(14),
                  decoration: BoxDecoration(
                    color: PosTheme.emeraldBgOf(ctx),
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(color: PosTheme.emeraldBorderOf(ctx)),
                  ),
                  child: Row(
                    children: [
                      const Icon(Icons.check_circle_rounded, color: PosTheme.emerald, size: 22),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              reprint ? 'DUPLICATE · $paymentBadge' : paymentBadge,
                              style: const TextStyle(
                                fontSize: 12.5,
                                fontWeight: FontWeight.w800,
                                color: PosTheme.emerald,
                              ),
                            ),
                            Text(
                              '$customerName${customerPhone != null && customerPhone.isNotEmpty ? ' · $customerPhone' : ''}',
                              style: TextStyle(fontSize: 12, color: PosTheme.inkOf(ctx)),
                            ),
                          ],
                        ),
                      ),
                      Text(
                        PosFormat.inr(totalPaise),
                        style: const TextStyle(
                          fontSize: 16,
                          fontWeight: FontWeight.w900,
                          color: PosTheme.emerald,
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 12),
                Text(
                  printChecklist ? 'SERVING CHECKLIST' : 'ORDER ITEMS',
                  style: TextStyle(
                    fontSize: 10.5,
                    fontWeight: FontWeight.w800,
                    letterSpacing: 0.7,
                    color: PosTheme.mutedInkOf(ctx),
                  ),
                ),
                const SizedBox(height: 6),
                Container(
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: PosTheme.mutedSurfaceOf(ctx),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: PosTheme.borderOf(ctx)),
                  ),
                  child: Column(
                    children: lines.map((l) {
                      final qty = l['qty'] is num
                          ? (l['qty'] as num).toDouble()
                          : double.tryParse('${l['qty']}') ?? 1.0;
                      final name = (l['name'] ?? 'Item').toString();
                      final lineTotal = (l['total'] as num? ?? l['total_paise'] as num? ?? 0).round();
                      return Padding(
                        padding: const EdgeInsets.symmetric(vertical: 4),
                        child: Row(
                          children: [
                            Icon(
                              printChecklist
                                  ? Icons.check_box_outline_blank_rounded
                                  : Icons.inventory_2_outlined,
                              size: 16,
                              color: PosTheme.accentViolet,
                            ),
                            const SizedBox(width: 8),
                            Expanded(
                              child: Text(
                                '${PosFormat.qty(qty)} × $name',
                                style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700),
                              ),
                            ),
                            if (lineTotal > 0)
                              Text(
                                PosFormat.inr(lineTotal),
                                style: TextStyle(fontSize: 12, color: PosTheme.mutedInkOf(ctx)),
                              ),
                          ],
                        ),
                      );
                    }).toList(),
                  ),
                ),
                if (printStatus != null) ...[
                  const SizedBox(height: 12),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                    decoration: BoxDecoration(
                      color: printFailed ? PosTheme.amberBgOf(ctx) : PosTheme.skyBgOf(ctx),
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(color: printFailed ? PosTheme.amberBorderOf(ctx) : PosTheme.borderOf(ctx)),
                    ),
                    child: Text(
                      printStatus,
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: printFailed ? PosTheme.amber : PosTheme.sky,
                      ),
                    ),
                  ),
                ],
              ],
            ),
          ),
          footer: Row(
            children: [
              OutlinedButton.icon(
                onPressed: () async {
                  if (!widget.printerConfig.printingEnabled) {
                    _toast(
                      'Printing is disabled on this device. Enable it in Printer Setup.',
                      error: true,
                    );
                    return;
                  }
                  try {
                    List<ServerPrintJob> reprintJobs = const [];
                    if (orderId != null && orderId.isNotEmpty) {
                      reprintJobs = await _api.compilePrintJobs(
                        storeId: _session.storeId,
                        orderId: orderId,
                        copyType: 'all',
                        kind: 'receipt',
                        purpose: 'reprint',
                        clientPrintMode: widget.printerConfig.clientPrintMode,
                        agentId: PosPrinterService.defaultAgentId,
                        paperWidthMm: widget.printerConfig.paperMm,
                      );
                    }
                    if (reprintJobs.isEmpty &&
                        !widget.printerConfig.isCloudAgentDriver &&
                        serverJobs.isNotEmpty) {
                      reprintJobs = serverJobs;
                    }
                    final msg = await PosPrinterService.executeServerPrintJobs(
                      config: widget.printerConfig,
                      jobs: reprintJobs,
                      api: _api,
                      storeId: _session.storeId,
                      localStore: _local,
                    );
                    _toast(msg);
                  } on PrintQueuedOfflineException catch (qErr) {
                    _toast(qErr.toString());
                  } catch (e) {
                    _toast('Print failed: $e', error: true);
                  }
                },
                icon: const Icon(Icons.print_outlined, size: 15),
                label: const Text('Print Handover Slip'),
              ),
              const Spacer(),
              ElevatedButton(
                onPressed: () => Navigator.pop(ctx),
                child: const Text('Done'),
              ),
            ],
          ),
        ),
      );
    } on PosApiException catch (e) {
      if (!mounted) return;
      if (e.statusCode == 409) {
        final validatedAt = e.details['validated_at']?.toString();
        final validatedBy = e.details['validated_by']?.toString();
        final whoWhenParts = <String>[
          if (validatedBy != null && validatedBy.trim().isNotEmpty) 'By: $validatedBy',
          if (validatedAt != null && validatedAt.trim().isNotEmpty)
            'At: ${PosFormat.timeShort(validatedAt)}',
        ];
        final wantReprint = await PosModal.show<bool>(
          context: context,
          builder: (ctx) => PosGradientModal(
            eyebrow: 'ALREADY REDEEMED (409)',
            title: 'Kiosk QR Already Scanned',
            subtitle: qrCode,
            icon: Icons.warning_amber_rounded,
            maxWidth: 440,
            maxHeight: 320,
            onClose: () => Navigator.pop(ctx, false),
            body: Padding(
              padding: const EdgeInsets.all(20),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(e.message, style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600)),
                  if (whoWhenParts.isNotEmpty) ...[
                    const SizedBox(height: 10),
                    Container(
                      padding: const EdgeInsets.all(10),
                      decoration: BoxDecoration(
                        color: PosTheme.amberBgOf(ctx),
                        borderRadius: BorderRadius.circular(10),
                        border: Border.all(color: PosTheme.amberBorderOf(ctx)),
                      ),
                      child: Text(
                        whoWhenParts.join(' · '),
                        style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: PosTheme.amber),
                      ),
                    ),
                  ],
                ],
              ),
            ),
            footer: Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Close')),
                const SizedBox(width: 8),
                ElevatedButton.icon(
                  style: ElevatedButton.styleFrom(backgroundColor: PosTheme.amber),
                  onPressed: () => Navigator.pop(ctx, true),
                  icon: const Icon(Icons.print_outlined, size: 15),
                  label: const Text('Reprint Store Copy (DUPLICATE)'),
                ),
              ],
            ),
          ),
        );
        if (wantReprint == true && mounted) {
          await _handleKioskQrScan(qrCode, reprint: true);
        }
        return;
      }
      if (e.statusCode == 402 && !collectPayment) {
        final collectNow = await PosModal.show<bool>(
          context: context,
          builder: (ctx) => PosGradientModal(
            eyebrow: 'PAYMENT REQUIRED',
            title: 'Unpaid Kiosk Order',
            subtitle: qrCode,
            icon: Icons.payments_outlined,
            maxWidth: 420,
            maxHeight: 280,
            onClose: () => Navigator.pop(ctx, false),
            body: Padding(
              padding: const EdgeInsets.all(20),
              child: Text(e.message, style: const TextStyle(fontSize: 13.5)),
            ),
            footer: Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
                const SizedBox(width: 8),
                ElevatedButton(
                  onPressed: () => Navigator.pop(ctx, true),
                  child: const Text('Collect & Validate'),
                ),
              ],
            ),
          ),
        );
        if (collectNow == true && mounted) {
          await _handleKioskQrScan(qrCode, collectPayment: true);
        }
        return;
      }
      _toast(e.message, error: true);
    } catch (e) {
      if (mounted) _toast('Kiosk QR validation failed: $e', error: true);
    }
  }

  Future<void> _openWeighDialog() async {
    final selection = await PosModal.show<WeighStationSelection>(
      context: context,
      builder: (ctx) => WeighingStationModal(
        api: _api,
        session: _session,
        catalog: _catalog,
        printerConfig: widget.printerConfig,
        onConfigUpdated: widget.onPrinterConfigUpdated,
      ),
    );
    if (selection != null && selection.weightKg > 0 && mounted) {
      _addItem(selection.item, qtyDelta: double.parse(selection.weightKg.toStringAsFixed(3)));
      _toast('Added ${selection.item.name} · ${selection.weightKg.toStringAsFixed(3)} kg');
    }
  }

  void _resetCartAndFilters() => _controller.resetCartAndFilters();

  void _clearCartOnly() => _controller.clearCartOnly();

  Future<void> _applyPromoCode() async {
    final res = await _controller.applyPromoCode();
    if (mounted && res.message.isNotEmpty) {
      _toast(res.message, error: !res.ok);
    }
  }

  void _applyLoyaltyPoints({bool max = false}) {
    final res = _controller.applyLoyaltyPoints(max: max);
    if (mounted && res.message != null && res.message!.isNotEmpty) {
      _toast(res.message!);
    }
  }

  Future<void> _holdCart() async {
    final held = await _controller.holdCart();
    if (held && mounted) {
      _toast('Cart held under Recent Drafts / Held Orders.');
    }
  }

  Future<void> _checkout() async {
    if (_cart.isEmpty) return;
    if (_activeShift == null && _isOnline) {
      final openNow = await PosModal.show<bool>(
        context: context,
        builder: (ctx) => PosGradientModal(
          eyebrow: 'REGISTER SHIFT REQUIRED',
          title: 'Register Shift Closed',
          subtitle: 'Open a counter shift with your opening cash float before billing.',
          icon: Icons.point_of_sale_rounded,
          maxWidth: 420,
          maxHeight: 280,
          onClose: () => Navigator.pop(ctx, false),
          body: const Padding(
            padding: EdgeInsets.all(20),
            child: Text(
              'Every POS sale is linked to an active register shift for accurate cash drawer reconciliation and X/Z shift reporting.',
              style: TextStyle(fontSize: 13.5, height: 1.45),
            ),
          ),
          footer: Row(
            mainAxisAlignment: MainAxisAlignment.end,
            children: [
              TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
              const SizedBox(width: 8),
              ElevatedButton.icon(
                onPressed: () => Navigator.pop(ctx, true),
                icon: const Icon(Icons.play_arrow_rounded, size: 17),
                label: const Text('Open Shift'),
              ),
            ],
          ),
        ),
      );
      if (openNow == true) await _openShiftModal();
      return;
    }

    _broadcastCfd(statusOverride: 'payment');
    final result = await PosModal.show<CheckoutResult>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => PosCheckoutModal(
        api: _api,
        session: _session,
        totals: _totals,
        customer: _customer,
        isOnline: _isOnline,
        defaultAutoPrint: widget.printerConfig.autoPrint,
        activePaymentGateways: _paymentGateways,
        tenderFlags: _tenderFlags,
        onNeedCustomer: _openCustomerPicker,
        onPaymentStateChanged: ({qrString, provider}) {
          _broadcastCfd(
            statusOverride: 'payment',
            qrString: qrString,
            qrProvider: provider,
          );
        },
      ),
    );
    if (result == null) {
      _broadcastCfd();
      return;
    }

    final clientUuid = _uuid.v4();
    final provisional = await _local.allocateOfflineInvoiceNumber(
      _session.terminalCode ?? 'POS',
    );
    final payload = PosSalePayloadBuilder.build(
      clientUuid: clientUuid,
      provisionalNumber: provisional,
      rungUpAtIso: DateTime.now().toUtc().toIso8601String(),
      cashTenderPaise: result.cashTenderPaise,
      totals: _totals,
      lines: _cart,
      payments: result.payments,
      terminalId: _session.terminalId,
      customerId: _customer?.id,
      appliedCoupon: _appliedCoupon,
      loyaltyPointsApplied: _loyaltyPointsApplied,
    );
    if (_controller.orderNotes.isNotEmpty) {
      payload['notes'] = _controller.orderNotes;
    }

    final linesSnap = List<PosCartLine>.from(_cart);
    final totalsSnap = _totals;
    final customerSnap = _customer;
    final paySummary = result.payments.map((p) => (p['method'] ?? 'cash').toString().toUpperCase()).join(' + ');
    final paidCash = result.payments.any((p) => p['method'] == 'cash');

    String invoiceNum = provisional;
    String? saleId;
    var queuedOffline = false;
    List<ServerPrintJob> serverPrintJobs = const [];

    Future<void> saveOfflineFallback() async {
      queuedOffline = true;
      await _controller.recordOfflineFallbackSale(
        clientUuid: clientUuid,
        provisional: provisional,
        payload: payload,
        linesSnap: linesSnap,
        totalsSnap: totalsSnap,
      );
      _playEffect(PosSoundEffect.paymentSuccess);
      _toast('Saved offline ($provisional). Stock deducted locally & queued for auto-sync.');
    }

    try {
      Map<String, dynamic> res;
      try {
        res = await _api.completeSale(
          _session.storeId,
          payload,
          clientPrintMode: widget.printerConfig.clientPrintMode,
          agentId: PosPrinterService.defaultAgentId,
          paperWidthMm: widget.printerConfig.paperMm,
          idempotencyKey: clientUuid,
        );
      } on PosApiException catch (pinErr) {
        if (pinErr.isPinRequired && mounted) {
          final pin = await SupervisorPinDialog.prompt(
            context,
            title: 'Supervisor PIN Required',
            subtitle: pinErr.message,
          );
          if (pin == null || pin.isEmpty) {
            _toast('Sale cancelled — Supervisor PIN required.', error: true);
            return;
          }
          res = await _api.completeSale(
            _session.storeId,
            payload,
            clientPrintMode: widget.printerConfig.clientPrintMode,
            agentId: PosPrinterService.defaultAgentId,
            paperWidthMm: widget.printerConfig.paperMm,
            cashierPin: pin,
            idempotencyKey: clientUuid,
          );
        } else {
          rethrow;
        }
      }
      invoiceNum = (res['number'] ?? res['invoice_number'] ?? provisional).toString();
      saleId = res['id']?.toString();
      serverPrintJobs = ServerPrintJob.listFromResponse(
        res['print_jobs'] ?? res['jobs'],
      );
      _playEffect(PosSoundEffect.paymentSuccess);
      _toast('Sale $invoiceNum completed (${PosFormat.inr(totalsSnap.grandTotalPaise)})!');
    } on PosApiException catch (e) {
      if (e.isNetworkError) {
        if (!_session.isFeatureEnabled('pos.offline_sales')) {
          _playEffect(PosSoundEffect.errorBuzz);
          _toast(
            'Offline sales are disabled for this workspace. Reconnect to complete this bill.',
            error: true,
          );
          return;
        }
        await saveOfflineFallback();
      } else {
        _playEffect(PosSoundEffect.errorBuzz);
        _toast(e.cashierDisplayMessage, error: true);
        return;
      }
    }

    _clearCartOnly();

    // Show Payment Successful + Invoice # + Change Due on Customer Secondary Screen for 6s
    _broadcastCfd(
      statusOverride: 'completed',
      paymentMethod: paySummary,
      invoiceNumber: invoiceNum,
      changeDuePaise: result.changeDuePaise,
      linesOverride: linesSnap,
      totalsOverride: totalsSnap,
    );
    _controller.scheduleCfdResetAfterCompletion();

    final shouldKickDrawer = paidCash && widget.printerConfig.openDrawerOnCash;
    if (!queuedOffline) {
      // Cache server saleId + print jobs so F9 (Reprint Last) replays server-compiled templates
      _controller.setLastCompletedReceipt(
        saleId: saleId,
        printJobs: serverPrintJobs,
      );

      if (result.printReceipt && widget.printerConfig.printingEnabled) {
        try {
          var jobsToPrint = serverPrintJobs;
          if (jobsToPrint.isEmpty &&
              !widget.printerConfig.isCloudAgentDriver &&
              saleId != null &&
              saleId.isNotEmpty) {
            jobsToPrint = await _api.compilePrintJobs(
              storeId: _session.storeId,
              saleId: saleId,
              copyType: 'all',
              kind: 'receipt',
              purpose: 'sale',
              clientPrintMode: widget.printerConfig.clientPrintMode,
              agentId: PosPrinterService.defaultAgentId,
              paperWidthMm: widget.printerConfig.paperMm,
            );
            if (jobsToPrint.isNotEmpty) {
              _controller.setLastCompletedReceipt(
                saleId: saleId,
                printJobs: jobsToPrint,
              );
            }
          }
          final msg = await PosPrinterService.executeServerPrintJobs(
            config: widget.printerConfig,
            jobs: jobsToPrint,
            api: _api,
            storeId: _session.storeId,
            localStore: _local,
            kickDrawerOverride: shouldKickDrawer,
          );
          _toast(msg);
        } on PrintQueuedOfflineException catch (qErr) {
          _toast(qErr.toString());
        } catch (e) {
          _toast('Sale saved, printer notice: $e', error: true);
        }
      } else if (shouldKickDrawer && widget.printerConfig.printingEnabled) {
        try {
          await PosPrinterService.kickCashDrawer(
            config: widget.printerConfig,
            api: _api,
            storeId: _session.storeId,
          );
        } catch (_) {}
      }
    } else {
      // True offline-queued sale (no internet): print clearly marked provisional slip only
      final provisionalBytes = PosPrinterService.buildOfflineProvisionalSlipEscPos(
        storeName: _store?.name ?? _session.storeName,
        provisionalNumber: invoiceNum,
        dateTimeLabel: DateFormat('dd MMM yy HH:mm').format(DateTime.now()),
        cashierName: _session.user.name,
        customerName: customerSnap?.name,
        lines: linesSnap,
        totals: totalsSnap,
        paymentSummary: paySummary,
        paperMm: widget.printerConfig.paperMm,
        kickDrawer: false,
      );
      _controller.setLastCompletedReceipt(fallbackBytes: provisionalBytes);

      if (result.printReceipt && widget.printerConfig.printingEnabled) {
        try {
          final msg = await PosPrinterService.printRawBytes(
            config: widget.printerConfig,
            escPosBytes: provisionalBytes,
            api: _api,
            storeId: _session.storeId,
            copiesOverride: 1,
            kickDrawer: shouldKickDrawer,
            purpose: 'sale',
            kind: 'receipt',
            localStore: _local,
            referenceId: invoiceNum,
          );
          _toast(msg);
        } on PrintQueuedOfflineException catch (qErr) {
          _toast(qErr.toString());
        } catch (e) {
          _toast('Sale saved offline, printer notice: $e', error: true);
        }
      } else if (shouldKickDrawer && widget.printerConfig.printingEnabled) {
        try {
          await PosPrinterService.kickCashDrawer(
            config: widget.printerConfig,
            api: _api,
            storeId: _session.storeId,
          );
        } catch (_) {}
      }
    }

    if (!queuedOffline) {
      unawaited(_controller.syncBootstrapAndCatalog());
    }
  }

  Future<void> _flushOfflineQueue({bool silent = false}) async {
    try {
      final result = await _controller.flushOfflineQueue();
      if (!silent && (result.batchesSent > 0 || result.remaining.isNotEmpty)) {
        final parts = <String>[
          'Synced ${result.clearedCount} offline bill(s)',
          if (result.rejectedCount > 0) '${result.rejectedCount} rejected',
          if (result.remaining.isNotEmpty) '${result.remaining.length} remaining',
        ];
        _toast(
          '${parts.join(' · ')}.',
          tone: result.rejectedCount > 0 ? PosToastTone.warning : PosToastTone.success,
        );
      }
    } catch (e) {
      if (!silent) _toast('Sync failed: $e', error: true);
    }
  }

  // ==================== DRAWERS & MODALS ====================

  Future<void> _openCategoryDrawer() async {
    final counts = <String, int>{};
    for (final item in _catalog) {
      if (item.categoryId != null) {
        counts[item.categoryId!] = (counts[item.categoryId!] ?? 0) + 1;
      }
    }
    final res = await showPosLeftPickerDrawer(
      context: context,
      title: 'Category',
      allLabel: 'All Categories',
      searchPlaceholder: 'Search Categories',
      headerIcon: Icons.folder_open_rounded,
      items: _categories
          .map((c) => PickerDrawerItem(id: c.id, name: c.name, count: counts[c.id]))
          .toList(),
      selectedId: _selectedCategoryId,
    );
    if (res == null || !mounted) return;
    _controller.setSelectedCategory(res == kPosPickerAllSentinel ? null : res);
  }

  Future<void> _openBrandDrawer() async {
    final counts = <String, int>{};
    for (final item in _catalog) {
      if (item.brandId != null) {
        counts[item.brandId!] = (counts[item.brandId!] ?? 0) + 1;
      }
    }
    final res = await showPosLeftPickerDrawer(
      context: context,
      title: 'Brand',
      allLabel: 'All Brands',
      searchPlaceholder: 'Search Brands',
      headerIcon: Icons.sell_outlined,
      items: _brands
          .map((b) => PickerDrawerItem(id: b.id, name: b.name, count: counts[b.id]))
          .toList(),
      selectedId: _selectedBrandId,
    );
    if (res == null || !mounted) return;
    _controller.setSelectedBrand(res == kPosPickerAllSentinel ? null : res);
  }

  Future<void> _openOrdersDrawer({int initialTab = 0}) async {
    await showPosOrdersDrawer(
      context: context,
      api: _api,
      session: _session,
      printerConfig: widget.printerConfig,
      store: _store,
      heldCarts: _heldCarts,
      offlineQueue: _offlineQueue,
      initialTab: initialTab,
      onResumeHeldCart: (held) => unawaited(_controller.resumeHeldCart(held)),
      onDeleteHeldCart: (id) => unawaited(_controller.deleteHeldCart(id)),
      onRetryOfflineSync: _flushOfflineQueue,
      onOrdersMutated: () => unawaited(_controller.pollSyncPulse()),
    );
  }

  Future<void> _openReportsModal() async {
    if (_session.user.can('reports.view')) {
      await Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (ctx) => PosReportsHubScreen(
            api: _api,
            session: _session,
            printerConfig: widget.printerConfig,
            asFullScreen: true,
            onBackToWorkspaces: () => Navigator.of(ctx).pop(),
          ),
        ),
      );
      return;
    }
    await PosModal.show<void>(
      context: context,
      builder: (ctx) => PrintReportModal(
        api: _api,
        session: _session,
        printerConfig: widget.printerConfig,
      ),
    );
  }

  Future<void> _openInventoryHub() async {
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (ctx) => PosInventoryHubScreen(
          api: _api,
          session: _session,
          asFullScreen: true,
          onBackToWorkspaces: () => Navigator.of(ctx).pop(),
        ),
      ),
    );
  }

  Future<void> _openHardwareHub() async {
    await PosModal.show<void>(
      context: context,
      builder: (ctx) => PrintersSettingsSheet(
        api: _api,
        session: _session,
        config: widget.printerConfig,
        localStore: _local,
        onSaved: widget.onPrinterConfigUpdated,
      ),
    );
  }

  Future<void> _openShiftModal() async {
    final msg = await PosModal.show<String>(
      context: context,
      builder: (ctx) => ShiftManagementModal(
        api: _api,
        session: _session,
        activeShift: _activeShift,
        printerConfig: widget.printerConfig,
        store: _store,
        onShiftChanged: () => unawaited(_controller.syncBootstrapAndCatalog()),
      ),
    );
    if (msg != null) _toast(msg);
  }

  Future<void> _openCustomerPicker() async {
    final picked = await PosModal.show<CustomerSelectionResult>(
      context: context,
      builder: (ctx) => CustomerPickerDialog(
        api: _api,
        currentCustomer: _customer,
      ),
    );
    if (picked == null || !mounted) return;
    _controller.setCustomer(picked.cleared ? null : picked.customer);
  }

  Future<void> _openBatchPicker(int idx) async {
    if (idx < 0 || idx >= _cart.length) return;
    final line = _cart[idx];
    final res = await PosBatchPickerDialog.show(
      context,
      item: line.item,
      selectedBatchId: line.selectedBatchId,
    );
    if (res == null || !mounted) return;
    _controller.setLineBatch(idx, res.batch);
  }

  Future<void> _openProductsSheet() async {
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (ctx) => ProductsManagementSheet(
          api: _api,
          session: _session,
          items: _catalog,
          categories: _categories,
          brands: _brands,
          units: _units,
          asFullScreen: true,
          onBackToWorkspaces: () => Navigator.of(ctx).pop(),
          onCatalogUpdated: () =>
              _controller.syncBootstrapAndCatalog(fullReload: true),
        ),
      ),
    );
  }

  Future<void> _openStoreDisplayModal() async {
    if (!_session.isFeatureEnabled('orders.store_display')) {
      _toast(
        'Store Display is currently disabled for this workspace.',
        error: true,
      );
      return;
    }
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (ctx) => StoreDisplayScreen(
          api: _api,
          session: _session,
          printerConfig: widget.printerConfig,
          onBackToWorkspaces: () => Navigator.of(ctx).pop(),
          onToggleTheme: widget.onToggleTheme,
          initialShopOpen: _shopOpen,
          onSessionUpdated: _controller.updateSession,
          onShopOpenChanged: (storeId, isOpen) {
            if (storeId == _session.storeId && mounted) {
              _controller.setShopOpenLocal(isOpen);
            }
            widget.onShopOpenChanged?.call(storeId, isOpen);
          },
        ),
      ),
    );
  }

  Future<void> _openConnectedDevices() async {
    await PosModal.show<void>(
      context: context,
      builder: (ctx) => DeviceStatusModal(
        api: _api,
        session: _session,
        config: widget.printerConfig,
        isOnline: _isOnline,
        tenderFlags: _tenderFlags,
        onOpenPrinterSetup: _openHardwareHub,
        onOpenWeighingStation: _openWeighDialog,
        onOpenCustomerDisplay: _openCustomerDisplay,
      ),
    );
  }

  Future<void> _openSyncCenter() async {
    final pendingPrints =
        await _local.pendingPrintJobCount(storeId: _session.storeId);
    PosHardwareTelemetry.instance.updatePendingPrintJobsCount(pendingPrints);
    if (!mounted) return;
    await PosModal.show<void>(
      context: context,
      builder: (ctx) => SyncStatusModal(
        isOnline: _isOnline,
        syncing: _syncing,
        cachedSkuCount: _catalog.length,
        pendingPrintJobsCount: pendingPrints,
        lastSyncIso: _lastSyncIso,
        queue: _offlineQueue,
        onSyncNow: () async {
          await _flushOfflineQueue(silent: false);
          await _controller.pollSyncPulse();
        },
        onFlushPrintQueue: () => PosPrinterService.flushOfflinePrintQueue(
          config: widget.printerConfig,
          localStore: _local,
          storeId: _session.storeId,
        ),
        onFullCatalogSync: () =>
            _controller.syncBootstrapAndCatalog(fullReload: true),
        onDiscardRecord: (clientUuid) async {
          await _controller.discardOfflineRecord(clientUuid);
          _toast('Discarded offline record from local outbox.');
        },
      ),
    );
  }

  Future<void> _openAppearanceModal() async {
    await PosModal.show<void>(
      context: context,
      builder: (ctx) => PosAppearanceModal(
        initialConfig: widget.appearanceConfig,
        onChanged: (next) {
          widget.onAppearanceUpdated?.call(next);
        },
      ),
    );
  }

  Future<void> _openSecurityModal() async {
    await PosModal.show<void>(
      context: context,
      builder: (ctx) => PosSecuritySettingsModal(
        api: _api,
        session: _session,
        initialConfig: _securityConfig,
        onConfigUpdated: _controller.updateSecurityConfig,
        onLockRegisterNow: () => unawaited(_lockRegisterHard()),
      ),
    );
  }

  Future<void> _openAdministrationScreen() async {
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (ctx) => PosAdministrationScreen(
          api: _api,
          session: _session,
          store: _store,
          printerConfig: widget.printerConfig,
          catalog: _catalog,
          categories: _categories,
          brands: _brands,
          units: _units,
          heldCarts: _heldCarts,
          offlineQueue: _offlineQueue,
          onCatalogUpdated: () =>
              _controller.syncBootstrapAndCatalog(fullReload: true),
          onRetryOfflineSync: () => _flushOfflineQueue(silent: false),
          onResumeHeldCart: (held) =>
              unawaited(_controller.resumeHeldCart(held)),
          onDeleteHeldCart: (id) => unawaited(_controller.deleteHeldCart(id)),
        ),
      ),
    );
  }

  Future<void> _openNotificationsDrawer() async {
    await showPosNotificationsDrawer(
      context: context,
      api: _api,
      onCountChanged: _controller.setUnreadNotificationsCount,
    );
  }

  Future<void> _openSettingsScreen() async {
    final hasTerminal = _session.terminalId != null && _session.terminalId!.isNotEmpty;
    await showPosSettingsDrawer(
      context: context,
      session: _session,
      config: widget.printerConfig,
      isOnline: _isOnline,
      cachedSkuCount: _catalog.length,
      pendingOfflineCount: _offlineQueue.length,
      lastSyncIso: _lastSyncIso,
      appearanceConfig: widget.appearanceConfig,
      securityConfig: _securityConfig,
      onConfigUpdated: widget.onPrinterConfigUpdated,
      onToggleTheme: widget.onToggleTheme,
      onOpenPrinterSetup: _openHardwareHub,
      onOpenConnectedDevices: _openConnectedDevices,
      onOpenCustomerDisplay: _openCustomerDisplay,
      onOpenAppearance: _openAppearanceModal,
      onOpenSecurity: _openSecurityModal,
      onOpenAdministration: _openAdministrationScreen,
      onSwitchWorkspace: () {
        Navigator.of(context).pop();
        widget.onOpenWorkspaceHome();
      },
      onSignOut: () => unawaited(_handleSignOut()),
      onUnpairTerminal: hasTerminal ? _handleUnpairTerminal : null,
    );
  }

  /// Strictly NON-DISMISSIBLE Register Lock (`barrierDismissible: false`, `PopScope(canPop: false)`).
  /// Persists the lock flag across app restarts so killing/relaunching cannot bypass PIN lock (`F-36`).
  Future<void> _lockRegisterHard() async {
    if (_controller.lockScreenOpen || !mounted) return;
    _controller.setLockScreenOpen(true);
    await PosSecurityStore.setHardLocked(_session.storeId, _session.terminalId, true);
    String? pendingExpiry;
    var unlocked = false;
    try {
      if (!mounted) return;
      await CashierPinLockDialog.showHardLock(
        context: context,
        api: _api,
        session: _session,
        securityConfig: _securityConfig,
        onTokenExpiry: (exp) => pendingExpiry = exp,
        onSwitched: (newToken, newUser) {
          unlocked = true;
          unawaited(
            PosSecurityStore.setHardLocked(_session.storeId, _session.terminalId, false),
          );
          final parsedExp = parseServerDateTime(pendingExpiry, toLocal: false);
          final nextSession = _session.copyWith(
            token: newToken,
            user: newUser,
            isPairedTerminal: false,
            tokenExpiresAt: parsedExp?.toUtc().toIso8601String(),
          );
          _api.setToken(
            nextSession.token,
            expiresAt: parsedExp,
            isPairedTerminal: false,
          );
          _controller.updateSession(nextSession);
          _toast('Switched cashier to ${newUser.name}');
        },
        onUnlockedSameUser: () {
          unlocked = true;
          unawaited(
            PosSecurityStore.setHardLocked(_session.storeId, _session.terminalId, false),
          );
          _toast('Register unlocked.');
        },
      );
    } finally {
      _controller.setLockScreenOpen(false);
      if (unlocked) {
        _controller.resetAutoLockTimer();
      }
    }
  }

  void _toast(String msg, {bool error = false, PosToastTone? tone}) {
    if (!mounted) return;
    if (error) _playEffect(PosSoundEffect.errorBuzz);
    PosToast.show(
      msg,
      tone: tone ?? (error ? PosToastTone.error : PosToastTone.success),
    );
  }

  // ==================== BUILD (ADAPTIVE <600 MOBILE vs >=600 DESKTOP) ====================

  @override
  Widget build(BuildContext context) {
    return Listener(
      behavior: HitTestBehavior.translucent,
      onPointerDown: (_) => _recordUserActivity(),
      onPointerMove: (_) => _recordUserActivity(),
      onPointerSignal: (_) => _recordUserActivity(),
      child: PosWorkspaceScope(
        controller: _controller,
        child: ListenableBuilder(
          listenable: _controller,
          builder: (context, _) {
            return LayoutBuilder(
              builder: (context, constraints) {
                if (PosBreakpoints.isCompact(constraints.maxWidth)) {
                  return PosMobileShell(
                    controller: _controller,
                    actions: _actions,
                  );
                }
                return _buildDesktopScaffold(
                  isWide: PosBreakpoints.isExpanded(constraints.maxWidth),
                );
              },
            );
          },
        ),
      ),
    );
  }

  Widget _buildDesktopScaffold({required bool isWide}) {
    return Scaffold(
      key: const Key('pos-desktop-shell'),
      backgroundColor: PosTheme.canvasOf(context),
      body: SafeArea(
        child: Column(
          children: [
            _buildTopHeaderBar(),
            Expanded(
              child: isWide
                  ? Row(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Expanded(child: _buildProductStage()),
                        SizedBox(width: 410, child: _buildCartPanel()),
                      ],
                    )
                  : _buildProductStage(),
            ),
            _buildBottomFooterBar(isWide: isWide),
          ],
        ),
      ),
    );
  }

  // ==================== TOP HEADER BAR (SEGREGATED PILL DOCKS) ====================

  Widget _buildTopHeaderBar() {
    final dark = PosTheme.isDark(context);
    final user = _session.user;
    final catName = _selectedCategoryId == null
        ? 'All Categories'
        : (_categories.where((c) => c.id == _selectedCategoryId).firstOrNull?.name ?? 'Category');
    final brandName = _selectedBrandId == null
        ? 'All Brands'
        : (_brands.where((b) => b.id == _selectedBrandId).firstOrNull?.name ?? 'Brand');
    final rawLogo = dark
        ? (_session.tenantDarkLogoUrl ?? _session.tenantLogoUrl)
        : _session.tenantLogoUrl;
    final logoUrl = resolveMediaUrl(_session.baseUrl, rawLogo);
    final canShift = user.canAny(const ['pos.shift', 'pos.sell']);
    final canOrders = user.canAny(const ['orders.view', 'orders.manage', 'pos.sell']);
    final canReturns = user.canAny(const ['pos.refund', 'pos.void', 'orders.manage', 'pos.sell']);
    final canReports = user.canAny(const ['reports.view', 'pos.shift', 'pos.sell']);
    final canFullReports = user.can('reports.view');
    final canInventory = user.canAny(kInventoryHubPermissions);
    final canProducts = user.canAny(const ['catalog.manage', 'catalog.view']);
    final canHardware = user.canAny(const ['settings.printer', 'devices.terminals', 'pos.sell']);

    final ordersBadgeCount = _activeOrdersCount + _offlineQueue.length;

    // Group 1: Catalog Filter Segmented Capsule (Popular | Categories | Brands)
    final filterSegments = <Widget>[
      _capsuleFilterSegment(
        icon: Icons.local_fire_department_rounded,
        label: 'Popular',
        active: _popularOnly,
        activeColor: PosTheme.emerald,
        inactiveIconColor: PosTheme.emerald,
        showChevron: false,
        onTap: _controller.togglePopularOnly,
      ),
      _capsuleFilterSegment(
        icon: Icons.folder_open_rounded,
        label: catName,
        active: _selectedCategoryId != null,
        activeColor: PosTheme.accentViolet,
        inactiveIconColor: PosTheme.accentViolet,
        onTap: _openCategoryDrawer,
      ),
      _capsuleFilterSegment(
        icon: Icons.sell_outlined,
        label: brandName,
        active: _selectedBrandId != null,
        activeColor: PosTheme.accentViolet,
        inactiveIconColor: PosTheme.accentViolet,
        onTap: _openBrandDrawer,
      ),
    ];

    // Group 2: Main POS Operations Segmented Capsule
    // Icon + Name ONLY for primary workflows (Orders, Products, Reports); Icon-only for quick tools
    final mainOperationSegments = <Widget>[
      if (canOrders)
        _capsuleLabeledAction(
          icon: Icons.receipt_long_rounded,
          label: 'Orders',
          badgeCount: ordersBadgeCount,
          badgeColor: PosTheme.accentViolet,
          tooltip: ordersBadgeCount > 0
              ? 'Orders ($ordersBadgeCount active / queued)'
              : 'Orders & Bills',
          onTap: () => _openOrdersDrawer(initialTab: 0),
        ),
      if (canProducts)
        _capsuleLabeledAction(
          icon: Icons.inventory_2_outlined,
          label: 'Products',
          tooltip: 'Products & Pricing (Full Page)',
          onTap: _openProductsSheet,
        ),
      if (canReports)
        _capsuleLabeledAction(
          icon: Icons.bar_chart_rounded,
          label: 'Reports',
          tooltip: canFullReports
              ? 'Reports & Analytics Hub'
              : 'POS Sales & Shift Thermal Reports',
          onTap: _openReportsModal,
        ),
      if (canInventory)
        _capsuleLabeledAction(
          icon: Icons.warehouse_outlined,
          label: 'Inventory',
          tooltip: 'Inventory & Purchasing Hub',
          onTap: _openInventoryHub,
        ),
      _capsuleIconAction(
        icon: _customer != null ? Icons.person_rounded : Icons.person_add_alt_1_outlined,
        tooltip: _customer != null ? 'Customer: ${_customer!.name} (F4)' : 'Attach / Add Customer (F4)',
        highlighted: _customer != null,
        statusDotColor: _customer != null ? PosTheme.accentViolet : null,
        onTap: _openCustomerPicker,
      ),
      if (canReturns)
        _capsuleIconAction(
          icon: Icons.undo_rounded,
          tooltip: _session.isFeatureEnabled('orders.returns')
              ? 'Returns & Void Bills'
              : 'Void Bills',
          onTap: () => _openOrdersDrawer(initialTab: 2),
        ),
      if (canOrders && _session.isFeatureEnabled('orders.store_display'))
        _capsuleIconAction(
          icon: Icons.tv_rounded,
          tooltip: 'Store Display & Packing Board',
          onTap: _openStoreDisplayModal,
        ),
      ValueListenableBuilder<bool>(
        valueListenable: PosCfdService.instance.windowActive,
        builder: (_, active, _) => _capsuleIconAction(
          icon: Icons.connected_tv_rounded,
          tooltip: active
              ? 'Customer Secondary Display (Active) · Tap to focus / open'
              : 'Open Customer Secondary Display (CFD)',
          highlighted: active,
          statusDotColor: active ? PosTheme.emerald : null,
          onTap: _openCustomerDisplay,
        ),
      ),
    ];

    // Group 3: Quick Preferences, Appearance, Notifications & Hard Lock Icon-Only Capsule
    final utilitySegments = <Widget>[
      _capsuleIconAction(
        key: const Key('pos-appearance-btn'),
        icon: Icons.palette_outlined,
        tooltip: 'Appearance · Theme, Categories Layout & Card Styles',
        onTap: _openAppearanceModal,
      ),
      _capsuleIconAction(
        key: const Key('pos-notifications-btn'),
        icon: Icons.notifications_none_rounded,
        tooltip: _unreadNotificationsCount > 0
            ? 'Notifications ($_unreadNotificationsCount)'
            : 'Notifications',
        badgeCount: _unreadNotificationsCount,
        badgeColor: PosTheme.accentViolet,
        onTap: _openNotificationsDrawer,
      ),
      _capsuleIconAction(
        icon: widget.printerConfig.soundEnabled
            ? Icons.volume_up_outlined
            : Icons.volume_off_outlined,
        tooltip: widget.printerConfig.soundEnabled
            ? 'POS Sounds ON · Tap to mute'
            : 'POS Sounds OFF · Tap to enable',
        highlighted: widget.printerConfig.soundEnabled,
        onTap: () {
          final next = widget.printerConfig.copyWith(
            soundEnabled: !widget.printerConfig.soundEnabled,
          );
          widget.onPrinterConfigUpdated(next);
          if (next.soundEnabled) {
            unawaited(PosSoundService.play(PosSoundEffect.cartAdd, next));
          }
        },
      ),
      _capsuleIconAction(
        icon: dark ? Icons.light_mode_outlined : Icons.dark_mode_outlined,
        tooltip: dark ? 'Switch to Light Mode' : 'Switch to Dark Mode',
        onTap: widget.onToggleTheme,
      ),
      _capsuleIconAction(
        key: const Key('pos-lock-btn'),
        icon: Icons.lock_outline_rounded,
        tooltip: 'Lock Register / Switch Cashier (Ctrl+L)',
        onTap: _lockRegisterHard,
      ),
    ];

    return Container(
      height: 62,
      padding: const EdgeInsets.symmetric(horizontal: 14),
      decoration: BoxDecoration(
        color: PosTheme.surfaceOf(context),
        border: Border(bottom: BorderSide(color: PosTheme.borderOf(context))),
      ),
      child: Row(
        children: [
          // Pinned Left: Store Logo + Name
          if (logoUrl != null)
            ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 120, maxHeight: 34),
              child: ClipRRect(
                borderRadius: BorderRadius.circular(8),
                child: Image.network(
                  logoUrl,
                  height: 34,
                  fit: BoxFit.contain,
                  errorBuilder: (_, _, _) => _miniBrandLogo(),
                ),
              ),
            )
          else
            _miniBrandLogo(),
          if (logoUrl == null || _session.showStoreNameWithLogo) ...[
            const SizedBox(width: 8),
            ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 130),
              child: Text(
                _store?.name ?? _session.storeName,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w800,
                  color: PosTheme.inkOf(context),
                  letterSpacing: -0.2,
                ),
              ),
            ),
          ],
          if (canShift) ...[
            const SizedBox(width: 12),
            _buildShiftActionPill(),
          ],
          const SizedBox(width: 12),

          // Scrollable Segregated Pill Docks (balanced left/right on desktop, smooth scroll on tablets)
          Expanded(
            child: LayoutBuilder(
              builder: (_, constraints) => SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                clipBehavior: Clip.none,
                child: ConstrainedBox(
                  constraints: BoxConstraints(minWidth: constraints.maxWidth),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      // Left Dock: Catalog Filters Capsule (Popular | Categories | Brands)
                      _headerCapsule(children: filterSegments),
                      const SizedBox(width: 14),

                      // Right Dock: [ Shop Open ]  [ Status ]  [ Offline Sync ]  [ Orders | Products | Reports | Quick Tools ]  [ Appearance | Bell | Sound | Theme | Lock ]
                      Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          ShopOpenStatusPill(
                            isOpen: _shopOpen,
                            loading: _loadingShopAvailability,
                            canToggle: ShopOpenStatusPill.canToggleFor(_session.user),
                            height: 38,
                            storeName: _store?.name ?? _session.storeName,
                            onToggle: _handleShopOpenToggle,
                          ),
                          const SizedBox(width: 8),
                          if (canHardware) ...[
                            _buildSystemStatusPill(),
                            const SizedBox(width: 8),
                          ],
                          _buildOfflineSyncPill(),
                          const SizedBox(width: 8),
                          if (mainOperationSegments.isNotEmpty) ...[
                            _headerCapsule(children: mainOperationSegments),
                            const SizedBox(width: 8),
                          ],
                          _headerCapsule(children: utilitySegments),
                        ],
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
          const SizedBox(width: 10),

          // Pinned Far-Right Settings Pill
          Tooltip(
            message: 'POS Settings, Printer, Appearance, Security & Administration',
            child: InkWell(
              key: const Key('pos-settings-btn'),
              onTap: _openSettingsScreen,
              borderRadius: BorderRadius.circular(999),
              child: Container(
                width: 40,
                height: 38,
                decoration: BoxDecoration(
                  color: dark
                      ? PosTheme.accentViolet.withValues(alpha: 0.22)
                      : PosTheme.accentFaint,
                  borderRadius: BorderRadius.circular(999),
                  border: Border.all(
                    color: dark
                        ? PosTheme.accentViolet.withValues(alpha: 0.45)
                        : PosTheme.accentSoft,
                  ),
                  boxShadow: [
                    BoxShadow(
                      color: PosTheme.accentViolet.withValues(alpha: dark ? 0.18 : 0.10),
                      blurRadius: 8,
                      offset: const Offset(0, 2),
                    ),
                  ],
                ),
                child: const Icon(
                  Icons.settings_outlined,
                  size: 18,
                  color: PosTheme.accentViolet,
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  /// Impressive, executive-grade Open / Close Shift pill button using our Purple & Emerald palette.
  Widget _buildShiftActionPill() {
    final dark = PosTheme.isDark(context);
    final isOpen = _activeShift != null;

    if (isOpen) {
      return Tooltip(
        message: 'Shift is OPEN · Tap to view register summary, cash in/out, or close shift',
        child: Material(
          color: Colors.transparent,
          child: InkWell(
            key: const Key('pos-shift-pill'),
            onTap: _openShiftModal,
            borderRadius: BorderRadius.circular(999),
            child: Container(
              height: 38,
              padding: const EdgeInsets.only(left: 5, right: 6),
              decoration: BoxDecoration(
                gradient: LinearGradient(
                  begin: Alignment.centerLeft,
                  end: Alignment.centerRight,
                  colors: dark
                      ? [
                          PosTheme.emerald.withValues(alpha: 0.24),
                          PosTheme.emerald.withValues(alpha: 0.14),
                        ]
                      : const [Color(0xFFECFDF5), Color(0xFFD1FAE5)],
                ),
                borderRadius: BorderRadius.circular(999),
                border: Border.all(
                  color: dark
                      ? PosTheme.emeraldBright.withValues(alpha: 0.45)
                      : PosTheme.emeraldBorder,
                  width: 1.2,
                ),
                boxShadow: [
                  BoxShadow(
                    color: PosTheme.emerald.withValues(alpha: dark ? 0.20 : 0.14),
                    blurRadius: 10,
                    offset: const Offset(0, 2),
                  ),
                ],
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Container(
                    width: 26,
                    height: 26,
                    decoration: BoxDecoration(
                      color: PosTheme.emerald,
                      shape: BoxShape.circle,
                      boxShadow: [
                        BoxShadow(
                          color: PosTheme.emeraldBright.withValues(alpha: 0.40),
                          blurRadius: 6,
                        ),
                      ],
                    ),
                    child: const Icon(
                      Icons.point_of_sale_rounded,
                      size: 14,
                      color: Colors.white,
                    ),
                  ),
                  const SizedBox(width: 8),
                  Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Container(
                            width: 6,
                            height: 6,
                            decoration: const BoxDecoration(
                              shape: BoxShape.circle,
                              color: PosTheme.emeraldBright,
                            ),
                          ),
                          const SizedBox(width: 4),
                          Text(
                            'Shift Open',
                            style: TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w800,
                              height: 1.05,
                              letterSpacing: -0.1,
                              color: dark ? const Color(0xFF6EE7B7) : const Color(0xFF065F46),
                            ),
                          ),
                        ],
                      ),
                    ],
                  ),
                  const SizedBox(width: 8),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                    decoration: BoxDecoration(
                      color: dark
                          ? PosTheme.surfaceDark.withValues(alpha: 0.85)
                          : Colors.white,
                      borderRadius: BorderRadius.circular(999),
                      border: Border.all(
                        color: dark
                            ? PosTheme.emeraldBright.withValues(alpha: 0.35)
                            : PosTheme.emeraldBorder,
                      ),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(
                          Icons.power_settings_new_rounded,
                          size: 11.5,
                          color: dark ? const Color(0xFFFDA4AF) : PosTheme.rose,
                        ),
                        const SizedBox(width: 3),
                        Text(
                          'Close',
                          style: TextStyle(
                            fontSize: 10.5,
                            fontWeight: FontWeight.w800,
                            color: dark ? PosTheme.inkDark : const Color(0xFF065F46),
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      );
    }

    // Shift CLOSED -> high-visibility Purple Gradient Open Shift CTA
    return Tooltip(
      message: 'Register shift is closed · Tap to open a new shift',
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          key: const Key('pos-shift-pill'),
          onTap: _openShiftModal,
          borderRadius: BorderRadius.circular(999),
          child: Container(
            height: 38,
            padding: const EdgeInsets.only(left: 5, right: 12),
            decoration: BoxDecoration(
              gradient: PosTheme.brandGradient,
              borderRadius: BorderRadius.circular(999),
              boxShadow: [
                BoxShadow(
                  color: PosTheme.accentViolet.withValues(alpha: dark ? 0.42 : 0.32),
                  blurRadius: 12,
                  offset: const Offset(0, 3),
                ),
              ],
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 26,
                  height: 26,
                  decoration: BoxDecoration(
                    color: Colors.white.withValues(alpha: 0.22),
                    shape: BoxShape.circle,
                  ),
                  child: const Icon(
                    Icons.play_arrow_rounded,
                    size: 16,
                    color: Colors.white,
                  ),
                ),
                const SizedBox(width: 7),
                const Text(
                  'Open Shift',
                  style: TextStyle(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w800,
                    letterSpacing: -0.1,
                    color: Colors.white,
                  ),
                ),
                const SizedBox(width: 2),
                Icon(
                  Icons.chevron_right_rounded,
                  size: 15,
                  color: Colors.white.withValues(alpha: 0.85),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  /// Live dynamic `Status` pill modeled on Reference Image 5 in Console Purple:
  ///  - Green checkmark when online & printer ready
  ///  - Amber warning triangle when online but printer/device needs attention
  ///  - Red alert when offline
  Widget _buildSystemStatusPill() {
    final dark = PosTheme.isDark(context);
    return ListenableBuilder(
      listenable: PosHardwareTelemetry.instance,
      builder: (ctx, _) {
        final ready = _isOnline && _isPrinterReady;
        final Color fgColor;
        final Color bgColor;
        final Color borderColor;
        final IconData icon;
        final String tooltip;

        if (!_isOnline) {
          fgColor = PosTheme.rose;
          bgColor = dark ? PosTheme.rose.withValues(alpha: 0.16) : PosTheme.roseBg;
          borderColor = dark ? PosTheme.rose.withValues(alpha: 0.48) : PosTheme.roseBorder;
          icon = Icons.cloud_off_rounded;
          tooltip = 'Offline — tap to inspect System Status & Hardware';
        } else if (ready) {
          fgColor = PosTheme.emerald;
          bgColor = PosTheme.surfaceOf(ctx);
          borderColor = dark ? PosTheme.emerald.withValues(alpha: 0.42) : PosTheme.borderOf(ctx);
          icon = Icons.check_circle_rounded;
          tooltip = 'All systems connected · Tap for System Status';
        } else {
          fgColor = PosTheme.amber;
          bgColor = dark ? PosTheme.amber.withValues(alpha: 0.15) : PosTheme.amberBg;
          borderColor = dark ? PosTheme.amber.withValues(alpha: 0.45) : PosTheme.amberBorder;
          icon = Icons.warning_amber_rounded;
          tooltip = 'Printer / device needs attention · Tap for System Status';
        }

        return Tooltip(
          message: tooltip,
          child: Material(
            color: Colors.transparent,
            child: InkWell(
              key: const Key('pos-status-pill'),
              onTap: _openConnectedDevices,
              borderRadius: BorderRadius.circular(999),
              child: Container(
                height: 38,
                padding: const EdgeInsets.symmetric(horizontal: 13),
                decoration: BoxDecoration(
                  color: bgColor,
                  borderRadius: BorderRadius.circular(999),
                  border: Border.all(color: borderColor),
                  boxShadow: [
                    BoxShadow(
                      color: Colors.black.withValues(alpha: dark ? 0.22 : 0.045),
                      blurRadius: 8,
                      offset: const Offset(0, 2),
                    ),
                  ],
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(icon, size: 16, color: fgColor),
                    const SizedBox(width: 6),
                    Text(
                      !_isOnline ? 'Offline' : 'Status',
                      style: TextStyle(
                        fontSize: 12.5,
                        fontWeight: FontWeight.w800,
                        color: !_isOnline
                            ? (dark ? const Color(0xFFFDA4AF) : PosTheme.rose)
                            : (ready
                                ? PosTheme.inkOf(ctx)
                                : (dark ? const Color(0xFFFCD34D) : const Color(0xFF92400E))),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        );
      },
    );
  }

  /// Header `Offline Sync` pill showing combined pending offline sales + queued ESC/POS prints.
  Widget _buildOfflineSyncPill() {
    final dark = PosTheme.isDark(context);
    return ListenableBuilder(
      listenable: PosHardwareTelemetry.instance,
      builder: (ctx, _) {
        final pendingSales = _offlineQueue.length;
        final pendingPrints = PosHardwareTelemetry.instance.pendingPrintJobsCount;
        final totalPending = pendingSales + pendingPrints;
        final hasPending = totalPending > 0;
        final accent = !_isOnline
            ? PosTheme.rose
            : (hasPending ? PosTheme.amber : PosTheme.emerald);

        return Tooltip(
          message: _syncing
              ? 'Syncing with server...'
              : 'Offline Sync · $pendingSales sale(s) · $pendingPrints queued print(s) · Tap to Sync & Flush',
          child: Material(
            color: Colors.transparent,
            child: InkWell(
              key: const Key('pos-offline-sync-pill'),
              onTap: _openSyncCenter,
              borderRadius: BorderRadius.circular(999),
              child: Container(
                height: 38,
                padding: const EdgeInsets.symmetric(horizontal: 12),
                decoration: BoxDecoration(
                  color: hasPending
                      ? (dark ? accent.withValues(alpha: 0.16) : PosTheme.amberBg)
                      : PosTheme.surfaceOf(ctx),
                  borderRadius: BorderRadius.circular(999),
                  border: Border.all(
                    color: hasPending
                        ? (dark ? accent.withValues(alpha: 0.45) : PosTheme.amberBorder)
                        : PosTheme.borderOf(ctx),
                  ),
                  boxShadow: [
                    BoxShadow(
                      color: Colors.black.withValues(alpha: dark ? 0.20 : 0.04),
                      blurRadius: 8,
                      offset: const Offset(0, 2),
                    ),
                  ],
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (_syncing)
                      const SizedBox(
                        width: 14,
                        height: 14,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    else
                      Icon(
                        hasPending ? Icons.cloud_upload_outlined : Icons.sync_rounded,
                        size: 15.5,
                        color: accent,
                      ),
                    const SizedBox(width: 6),
                    Text(
                      'Offline Sync',
                      style: TextStyle(
                        fontSize: 12.2,
                        fontWeight: FontWeight.w700,
                        color: hasPending
                            ? (dark ? const Color(0xFFFCD34D) : const Color(0xFF92400E))
                            : PosTheme.inkOf(ctx),
                      ),
                    ),
                    if (hasPending) ...[
                      const SizedBox(width: 6),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1.5),
                        decoration: BoxDecoration(
                          color: accent,
                          borderRadius: BorderRadius.circular(999),
                        ),
                        child: Text(
                          totalPending > 99 ? '99+' : '$totalPending',
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 10,
                            fontWeight: FontWeight.w900,
                          ),
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ),
        );
      },
    );
  }

  /// Segmented pill-dock container matching the reference aesthetic:
  /// crisp rounded-full surface, subtle border & shadow, hairline vertical dividers between segments.
  Widget _headerCapsule({required List<Widget> children}) {
    final dark = PosTheme.isDark(context);
    final interleaved = <Widget>[];
    for (var i = 0; i < children.length; i++) {
      if (i > 0) {
        interleaved.add(_capsuleDivider());
      }
      interleaved.add(children[i]);
    }
    return Container(
      height: 38,
      padding: const EdgeInsets.symmetric(horizontal: 4),
      decoration: BoxDecoration(
        color: PosTheme.surfaceOf(context),
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: PosTheme.borderOf(context)),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: dark ? 0.24 : 0.045),
            blurRadius: 10,
            offset: const Offset(0, 2),
          ),
        ],
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: interleaved,
      ),
    );
  }

  Widget _capsuleDivider() {
    return Container(
      width: 1,
      height: 18,
      margin: const EdgeInsets.symmetric(horizontal: 2),
      color: PosTheme.borderOf(context),
    );
  }

  Widget _capsuleFilterSegment({
    required IconData icon,
    required String label,
    required bool active,
    required Color activeColor,
    required Color inactiveIconColor,
    required VoidCallback onTap,
    bool showChevron = true,
  }) {
    final dark = PosTheme.isDark(context);
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(999),
        child: Container(
          height: 30,
          padding: const EdgeInsets.symmetric(horizontal: 10),
          decoration: BoxDecoration(
            color: active
                ? activeColor
                : Colors.transparent,
            borderRadius: BorderRadius.circular(999),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(
                icon,
                size: 15,
                color: active ? Colors.white : inactiveIconColor,
              ),
              const SizedBox(width: 5),
              Text(
                label,
                style: TextStyle(
                  fontSize: 12.5,
                  fontWeight: FontWeight.w700,
                  color: active ? Colors.white : PosTheme.inkOf(context),
                ),
              ),
              if (showChevron) ...[
                const SizedBox(width: 3),
                Icon(
                  Icons.keyboard_arrow_down_rounded,
                  size: 15,
                  color: active
                      ? Colors.white.withValues(alpha: 0.9)
                      : (dark ? PosTheme.inkMutedDark : PosTheme.inkMutedLight),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }

  /// Primary labeled segment inside a header capsule (Icon + Label + optional floating count badge on icon).
  Widget _capsuleLabeledAction({
    required IconData icon,
    required String label,
    required VoidCallback onTap,
    String? tooltip,
    int badgeCount = 0,
    Color badgeColor = PosTheme.accentViolet,
  }) {
    final segment = Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(999),
        child: Container(
          height: 30,
          padding: const EdgeInsets.symmetric(horizontal: 11),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Stack(
                clipBehavior: Clip.none,
                children: [
                  Icon(icon, size: 17, color: PosTheme.inkOf(context)),
                  if (badgeCount > 0)
                    Positioned(
                      top: -6,
                      right: -8,
                      child: Container(
                        constraints: const BoxConstraints(minWidth: 16, minHeight: 16),
                        padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 1),
                        decoration: BoxDecoration(
                          color: badgeColor,
                          borderRadius: BorderRadius.circular(999),
                          border: Border.all(color: PosTheme.surfaceOf(context), width: 1.5),
                        ),
                        child: Center(
                          child: Text(
                            badgeCount > 99 ? '99+' : '$badgeCount',
                            style: const TextStyle(
                              color: Colors.white,
                              fontSize: 9,
                              fontWeight: FontWeight.w800,
                              height: 1.1,
                            ),
                          ),
                        ),
                      ),
                    ),
                ],
              ),
              SizedBox(width: badgeCount > 0 ? 10 : 6),
              Text(
                label,
                style: TextStyle(
                  fontSize: 12.5,
                  fontWeight: FontWeight.w700,
                  color: PosTheme.inkOf(context),
                ),
              ),
            ],
          ),
        ),
      ),
    );
    return tooltip != null ? Tooltip(message: tooltip, child: segment) : segment;
  }

  /// Compact icon-only segment inside a header capsule (for secondary quick tools).
  Widget _capsuleIconAction({
    Key? key,
    required IconData icon,
    required String tooltip,
    required VoidCallback onTap,
    bool highlighted = false,
    bool loading = false,
    Color? iconColor,
    Color? statusDotColor,
    int badgeCount = 0,
    Color badgeColor = PosTheme.amber,
  }) {
    final dark = PosTheme.isDark(context);
    final effectiveColor = iconColor ??
        (highlighted ? PosTheme.accentViolet : PosTheme.inkOf(context));

    return Tooltip(
      message: tooltip,
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          key: key,
          onTap: onTap,
          borderRadius: BorderRadius.circular(999),
          child: Container(
            width: 34,
            height: 30,
            decoration: BoxDecoration(
              color: highlighted
                  ? (dark
                      ? PosTheme.accentViolet.withValues(alpha: 0.22)
                      : PosTheme.accentFaint)
                  : Colors.transparent,
              borderRadius: BorderRadius.circular(999),
            ),
            child: Stack(
              alignment: Alignment.center,
              clipBehavior: Clip.none,
              children: [
                loading
                    ? const SizedBox(
                        width: 14,
                        height: 14,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : Icon(icon, size: 17, color: effectiveColor),
                if (statusDotColor != null && badgeCount == 0)
                  Positioned(
                    top: 4,
                    right: 5,
                    child: Container(
                      width: 6.5,
                      height: 6.5,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: statusDotColor,
                        border: Border.all(
                          color: PosTheme.surfaceOf(context),
                          width: 1,
                        ),
                      ),
                    ),
                  ),
                if (badgeCount > 0)
                  Positioned(
                    top: -2,
                    right: -2,
                    child: Container(
                      constraints: const BoxConstraints(minWidth: 15, minHeight: 15),
                      padding: const EdgeInsets.symmetric(horizontal: 3.5),
                      decoration: BoxDecoration(
                        color: badgeColor,
                        borderRadius: BorderRadius.circular(999),
                        border: Border.all(color: PosTheme.surfaceOf(context), width: 1.2),
                      ),
                      child: Center(
                        child: Text(
                          badgeCount > 99 ? '99+' : '$badgeCount',
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 8.5,
                            fontWeight: FontWeight.w800,
                            height: 1.1,
                          ),
                        ),
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _miniBrandLogo() {
    return Container(
      width: 30,
      height: 30,
      decoration: BoxDecoration(
        gradient: PosTheme.brandGradient,
        borderRadius: BorderRadius.circular(9),
      ),
      child: const Center(
        child: Text('S', style: TextStyle(color: Colors.white, fontWeight: FontWeight.w900, fontSize: 15)),
      ),
    );
  }

  // ==================== LEFT PRODUCT STAGE (IMAGES 7 & 8 APPEARANCE) ====================

  static const List<Color> _cardAccentPalette = [
    Color(0xFF7C3AED), // Console Purple
    Color(0xFF2563EB), // Royal Blue
    Color(0xFF059669), // Emerald
    Color(0xFFD97706), // Amber
    Color(0xFFDB2777), // Pink/Rose
    Color(0xFF0891B2), // Cyan/Teal
    Color(0xFF4F46E5), // Indigo
    Color(0xFFEA580C), // Orange
  ];

  Color _accentForSeed(String seed) {
    if (seed.isEmpty) return PosTheme.accentViolet;
    var hash = 0;
    for (var i = 0; i < seed.length; i++) {
      hash = (hash * 31 + seed.codeUnitAt(i)) & 0x7FFFFFFF;
    }
    return _cardAccentPalette[hash % _cardAccentPalette.length];
  }

  Widget _buildProductStage() {
    final groups = _filteredGroups;
    final totalPages = (groups.length / _pageSize).ceil().clamp(1, 999);
    final safePage = _currentPage.clamp(1, totalPages);
    final startIdx = (safePage - 1) * _pageSize;
    final pageGroups = groups.skip(startIdx).take(_pageSize).toList();
    final appearance = widget.appearanceConfig;
    final showCategoryImages =
        appearance.productCardStyle == PosProductCardStyle.images ||
            appearance.productCardStyle == PosProductCardStyle.categoryImagesColorCards;
    final showCategoriesNav = _categories.isNotEmpty;

    final gridChild = _loading
        ? const Center(child: CircularProgressIndicator())
        : pageGroups.isEmpty
            ? _buildEmptyCatalogStage()
            : LayoutBuilder(
                builder: (ctx, box) {
                  final style = appearance.productCardStyle;
                  final double minWidth;
                  final int maxCols;
                  final double aspect;
                  switch (style) {
                    case PosProductCardStyle.images:
                      minWidth = 155;
                      maxCols = 6;
                      aspect = 0.80;
                    case PosProductCardStyle.colorCards:
                    case PosProductCardStyle.categoryImagesColorCards:
                      minWidth = 160;
                      maxCols = 6;
                      aspect = 1.24;
                    case PosProductCardStyle.compactColorCards:
                      minWidth = 142;
                      maxCols = 7;
                      aspect = 1.65;
                  }
                  final cols = (box.maxWidth / minWidth).floor().clamp(2, maxCols);
                  return GridView.builder(
                    padding: EdgeInsets.fromLTRB(
                      appearance.categoryLayout == PosCategoryLayout.left && showCategoriesNav ? 10 : 16,
                      2,
                      16,
                      12,
                    ),
                    itemCount: pageGroups.length,
                    gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                      crossAxisCount: cols,
                      crossAxisSpacing: style == PosProductCardStyle.compactColorCards ? 8 : 11,
                      mainAxisSpacing: style == PosProductCardStyle.compactColorCards ? 8 : 11,
                      childAspectRatio: aspect,
                    ),
                    itemBuilder: (ctx, i) => _buildProductCard(pageGroups[i]),
                  );
                },
              );

    return Column(
      children: [
        // Search Bar + Scan + Weigh Row
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 10),
          child: Row(
            children: [
              Expanded(
                child: SizedBox(
                  height: 44,
                  child: TextField(
                    controller: _searchCtrl,
                    focusNode: _searchFocus,
                    onChanged: (_) => _controller.onSearchChanged(),
                    onSubmitted: _handleBarcodeSubmitted,
                    style: const TextStyle(fontSize: 13.5),
                    decoration: InputDecoration(
                      hintText: 'Scan/Search Product by Code Or Name (F1)',
                      filled: true,
                      fillColor: PosTheme.surfaceOf(context),
                      prefixIcon: Icon(Icons.qr_code_scanner_rounded, size: 18, color: PosTheme.mutedInkOf(context)),
                      suffixIcon: _searchCtrl.text.isNotEmpty
                          ? IconButton(
                              icon: const Icon(Icons.close_rounded, size: 16),
                              onPressed: _controller.clearSearch,
                            )
                          : null,
                      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                      border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(13),
                        borderSide: BorderSide(color: PosTheme.borderOf(context)),
                      ),
                      enabledBorder: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(13),
                        borderSide: BorderSide(color: PosTheme.borderOf(context)),
                      ),
                      focusedBorder: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(13),
                        borderSide: const BorderSide(color: PosTheme.accentViolet, width: 1.5),
                      ),
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 10),
              SizedBox(
                height: 44,
                child: OutlinedButton.icon(
                  onPressed: () {
                    if (PosBreakpoints.supportsCameraScanner) {
                      unawaited(_openCameraScanner());
                      return;
                    }
                    _searchFocus.requestFocus();
                    _toast('Scanner ready — scan a barcode or type SKU & press Enter.');
                  },
                  icon: const Icon(Icons.center_focus_weak_rounded, size: 17),
                  label: const Text('Scan', style: TextStyle(fontSize: 13, fontWeight: FontWeight.w700)),
                  style: OutlinedButton.styleFrom(
                    backgroundColor: PosTheme.surfaceOf(context),
                    padding: const EdgeInsets.symmetric(horizontal: 16),
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(13)),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              ValueListenableBuilder<PosScaleState>(
                valueListenable: PosScaleService.instance.state,
                builder: (context, scale, _) => SizedBox(
                  height: 44,
                  child: OutlinedButton(
                    onPressed: _openWeighDialog,
                    style: OutlinedButton.styleFrom(
                      backgroundColor: scale.connected ? PosTheme.emeraldBgOf(context) : PosTheme.surfaceOf(context),
                      foregroundColor: scale.connected ? PosTheme.emerald : PosTheme.inkOf(context),
                      side: BorderSide(
                        color: scale.connected ? PosTheme.emeraldBorderOf(context) : PosTheme.borderOf(context),
                      ),
                      padding: const EdgeInsets.symmetric(horizontal: 14),
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(13)),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        if (scale.connected) ...[
                          Container(
                            width: 7,
                            height: 7,
                            decoration: const BoxDecoration(
                              shape: BoxShape.circle,
                              color: PosTheme.emerald,
                            ),
                          ),
                          const SizedBox(width: 6),
                        ],
                        const Icon(Icons.scale_outlined, size: 17),
                        const SizedBox(width: 6),
                        Text(
                          scale.connected ? '${scale.liveWeightKg.toStringAsFixed(2)} kg' : 'Weigh',
                          style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),

        // Top Horizontal Category Bar (when Appearance -> Categories Layout == Top)
        if (showCategoriesNav && appearance.categoryLayout == PosCategoryLayout.top)
          _buildTopCategoryBar(showImages: showCategoryImages),

        // Product Grid (with optional Left Vertical Category Rail when Categories Layout == Left)
        Expanded(
          child: showCategoriesNav && appearance.categoryLayout == PosCategoryLayout.left
              ? Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    _buildLeftCategoryRail(showImages: showCategoryImages),
                    Expanded(child: gridChild),
                  ],
                )
              : gridChild,
        ),

        // Bottom Pagination Strip
        Container(
          height: 48,
          padding: const EdgeInsets.symmetric(horizontal: 16),
          decoration: BoxDecoration(
            color: PosTheme.canvasOf(context),
            border: Border(top: BorderSide(color: PosTheme.borderOf(context).withValues(alpha: 0.6))),
          ),
          child: Row(
            children: [
              _pageNavBtn(
                Icons.chevron_left_rounded,
                enabled: safePage > 1,
                onTap: () => _controller.setCurrentPage(safePage - 1),
              ),
              const Spacer(),
              Column(
                mainAxisAlignment: MainAxisAlignment.center,
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Text(
                    'Page $safePage',
                    style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: PosTheme.inkOf(context)),
                  ),
                  Text(
                    '${groups.length} products',
                    style: TextStyle(fontSize: 10.5, color: PosTheme.mutedInkOf(context)),
                  ),
                ],
              ),
              const SizedBox(width: 10),
              for (var p = 1; p <= totalPages.clamp(1, 5); p++)
                Padding(
                  padding: const EdgeInsets.only(right: 5),
                  child: InkWell(
                    onTap: () => _controller.setCurrentPage(p),
                    borderRadius: BorderRadius.circular(9),
                    child: Container(
                      width: 30,
                      height: 30,
                      alignment: Alignment.center,
                      decoration: BoxDecoration(
                        gradient: safePage == p ? PosTheme.brandGradient : null,
                        color: safePage == p ? null : PosTheme.surfaceOf(context),
                        borderRadius: BorderRadius.circular(9),
                        border: safePage == p ? null : Border.all(color: PosTheme.borderOf(context)),
                      ),
                      child: Text(
                        '$p',
                        style: TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w800,
                          color: safePage == p ? Colors.white : PosTheme.inkOf(context),
                        ),
                      ),
                    ),
                  ),
                ),
              const Spacer(),
              _pageNavBtn(
                Icons.chevron_right_rounded,
                enabled: safePage < totalPages,
                onTap: () => _controller.setCurrentPage(safePage + 1),
              ),
            ],
          ),
        ),
      ],
    );
  }

  /// Vertical Left Category Rail beside product grid (Reference Image 7: `Left`).
  Widget _buildLeftCategoryRail({required bool showImages}) {
    final dark = PosTheme.isDark(context);
    return Container(
      key: const Key('pos-category-left-rail'),
      width: 108,
      margin: const EdgeInsets.fromLTRB(12, 2, 0, 12),
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 8),
      decoration: BoxDecoration(
        color: PosTheme.surfaceOf(context),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: PosTheme.borderOf(context)),
      ),
      child: ListView(
        children: [
          _leftRailTile(
            label: 'All',
            active: _selectedCategoryId == null && !_popularOnly,
            accent: PosTheme.accentViolet,
            icon: Icons.apps_rounded,
            onTap: _controller.selectAllCategories,
          ),
          const SizedBox(height: 6),
          _leftRailTile(
            label: 'Popular',
            active: _popularOnly && _selectedCategoryId == null,
            accent: PosTheme.emerald,
            icon: Icons.local_fire_department_rounded,
            onTap: () => _controller.togglePopularOnly(clearCategoryWhenActive: true),
          ),
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 6, horizontal: 6),
            child: Divider(height: 1, color: PosTheme.borderOf(context)),
          ),
          for (final cat in _categories) ...[
            _leftRailTile(
              label: cat.name,
              active: _selectedCategoryId == cat.id,
              accent: _accentForSeed(cat.id.isNotEmpty ? cat.id : cat.name),
              imageUrl: showImages ? resolveMediaUrl(_session.baseUrl, cat.imageUrl) : null,
              dark: dark,
              onTap: () => _controller.toggleCategory(cat.id),
            ),
            const SizedBox(height: 6),
          ],
        ],
      ),
    );
  }

  Widget _leftRailTile({
    required String label,
    required bool active,
    required Color accent,
    IconData? icon,
    String? imageUrl,
    bool dark = false,
    required VoidCallback onTap,
  }) {
    final isDark = dark || PosTheme.isDark(context);
    final initials = label.trim().isEmpty
        ? 'CA'
        : label.trim().split(RegExp(r'\s+')).map((p) => p[0]).take(2).join().toUpperCase();

    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(12),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 140),
        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 8),
        decoration: BoxDecoration(
          color: active
              ? (isDark ? PosTheme.accentViolet.withValues(alpha: 0.22) : PosTheme.accentFaint)
              : Colors.transparent,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(
            color: active ? PosTheme.accentViolet : Colors.transparent,
            width: 1.4,
          ),
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (imageUrl != null)
              ClipRRect(
                borderRadius: BorderRadius.circular(10),
                child: Image.network(
                  imageUrl,
                  width: 38,
                  height: 38,
                  fit: BoxFit.cover,
                  errorBuilder: (_, _, _) => _categoryColorAvatar(accent, initials, icon: icon),
                ),
              )
            else
              _categoryColorAvatar(accent, initials, icon: icon),
            const SizedBox(height: 5),
            Text(
              label,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              textAlign: TextAlign.center,
              style: TextStyle(
                fontSize: 10.5,
                height: 1.15,
                fontWeight: active ? FontWeight.w800 : FontWeight.w600,
                color: active ? PosTheme.accentViolet : PosTheme.inkOf(context),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _categoryColorAvatar(Color accent, String initials, {IconData? icon}) {
    final dark = PosTheme.isDark(context);
    return Container(
      width: 36,
      height: 36,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: accent.withValues(alpha: dark ? 0.24 : 0.12),
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: accent.withValues(alpha: dark ? 0.45 : 0.24)),
      ),
      child: icon != null
          ? Icon(icon, size: 18, color: accent)
          : Text(
              initials,
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w900,
                color: accent,
              ),
            ),
    );
  }

  /// Horizontal Top Category Chips Bar above product grid (Reference Image 7: `Top`).
  Widget _buildTopCategoryBar({required bool showImages}) {
    return Container(
      key: const Key('pos-category-top-bar'),
      height: 44,
      margin: const EdgeInsets.only(bottom: 8),
      child: ListView(
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.symmetric(horizontal: 16),
        children: [
          _topCategoryChip(
            label: 'All',
            active: _selectedCategoryId == null && !_popularOnly,
            accent: PosTheme.accentViolet,
            icon: Icons.apps_rounded,
            onTap: _controller.selectAllCategories,
          ),
          const SizedBox(width: 8),
          _topCategoryChip(
            label: 'Popular',
            active: _popularOnly && _selectedCategoryId == null,
            accent: PosTheme.emerald,
            icon: Icons.local_fire_department_rounded,
            onTap: () => _controller.togglePopularOnly(clearCategoryWhenActive: true),
          ),
          for (final cat in _categories) ...[
            const SizedBox(width: 8),
            _topCategoryChip(
              label: cat.name,
              active: _selectedCategoryId == cat.id,
              accent: _accentForSeed(cat.id.isNotEmpty ? cat.id : cat.name),
              imageUrl: showImages ? resolveMediaUrl(_session.baseUrl, cat.imageUrl) : null,
              onTap: () => _controller.toggleCategory(cat.id),
            ),
          ],
        ],
      ),
    );
  }

  Widget _topCategoryChip({
    required String label,
    required bool active,
    required Color accent,
    IconData? icon,
    String? imageUrl,
    required VoidCallback onTap,
  }) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(999),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 140),
        padding: EdgeInsets.only(left: imageUrl != null ? 5 : 11, right: 12),
        alignment: Alignment.center,
        decoration: BoxDecoration(
          gradient: active ? PosTheme.brandGradient : null,
          color: active ? null : PosTheme.surfaceOf(context),
          borderRadius: BorderRadius.circular(999),
          border: active ? null : Border.all(color: PosTheme.borderOf(context)),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (imageUrl != null) ...[
              ClipRRect(
                borderRadius: BorderRadius.circular(999),
                child: Image.network(
                  imageUrl,
                  width: 24,
                  height: 24,
                  fit: BoxFit.cover,
                  errorBuilder: (_, _, _) => Container(
                    width: 8,
                    height: 8,
                    decoration: BoxDecoration(shape: BoxShape.circle, color: active ? Colors.white : accent),
                  ),
                ),
              ),
              const SizedBox(width: 7),
            ] else if (icon != null) ...[
              Icon(icon, size: 15, color: active ? Colors.white : accent),
              const SizedBox(width: 6),
            ] else ...[
              Container(
                width: 8,
                height: 8,
                decoration: BoxDecoration(shape: BoxShape.circle, color: active ? Colors.white : accent),
              ),
              const SizedBox(width: 7),
            ],
            Text(
              label,
              style: TextStyle(
                fontSize: 12.2,
                fontWeight: FontWeight.w700,
                color: active ? Colors.white : PosTheme.inkOf(context),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildEmptyCatalogStage() {
    final hasActiveFilters = _selectedCategoryId != null ||
        _selectedBrandId != null ||
        _popularOnly ||
        _searchCtrl.text.trim().isNotEmpty;

    if (hasActiveFilters || _catalog.isNotEmpty) {
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(Icons.inventory_2_outlined, size: 46, color: PosTheme.mutedInkOf(context).withValues(alpha: 0.45)),
            const SizedBox(height: 10),
            Text(
              'No matching products found.',
              style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: PosTheme.mutedInkOf(context)),
            ),
            if (hasActiveFilters)
              TextButton(
                onPressed: _controller.clearFilters,
                child: const Text('Clear Filters'),
              ),
          ],
        ),
      );
    }

    if (_controller.bootstrapError != null) {
      return Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: PosErrorState(
            key: const ValueKey('desktop-bootstrap-error-state'),
            error: _controller.bootstrapError,
            retryLabel: 'Retry Connection',
            onRetry: () => unawaited(_controller.syncBootstrapAndCatalog(fullReload: true)),
          ),
        ),
      );
    }

    final dark = PosTheme.isDark(context);
    return Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 460),
          child: Container(
            padding: const EdgeInsets.all(24),
            decoration: BoxDecoration(
              color: PosTheme.surfaceOf(context),
              borderRadius: BorderRadius.circular(22),
              border: Border.all(color: PosTheme.borderOf(context)),
              boxShadow: [
                if (!dark)
                  BoxShadow(
                    color: PosTheme.heroPurple.withValues(alpha: 0.06),
                    blurRadius: 24,
                    offset: const Offset(0, 8),
                  ),
              ],
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 56,
                  height: 56,
                  decoration: BoxDecoration(
                    color: PosTheme.accentFaintOf(context),
                    borderRadius: BorderRadius.circular(16),
                    border: Border.all(color: PosTheme.accentSoftOf(context)),
                  ),
                  child: const Icon(Icons.storefront_rounded, size: 28, color: PosTheme.accentViolet),
                ),
                const SizedBox(height: 14),
                Text(
                  'Your store catalog is empty',
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    fontSize: 17,
                    fontWeight: FontWeight.w800,
                    color: PosTheme.inkOf(context),
                  ),
                ),
                const SizedBox(height: 6),
                Text(
                  'Add your first product to start selling, or load ready-to-bill demo retail products to test POS right away.',
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    fontSize: 12.5,
                    height: 1.45,
                    color: PosTheme.mutedInkOf(context),
                  ),
                ),
                const SizedBox(height: 20),
                Wrap(
                  spacing: 10,
                  runSpacing: 10,
                  alignment: WrapAlignment.center,
                  children: [
                    ElevatedButton.icon(
                      key: const ValueKey('empty-catalog-add-first-btn'),
                      onPressed: _seedingDemo ? null : _openProductsSheet,
                      icon: const Icon(Icons.add_rounded, size: 17),
                      label: const Text('+ Add First Product'),
                      style: ElevatedButton.styleFrom(
                        backgroundColor: PosTheme.accentViolet,
                        foregroundColor: Colors.white,
                        padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
                      ),
                    ),
                    OutlinedButton.icon(
                      key: const ValueKey('empty-catalog-seed-demo-btn'),
                      onPressed: _seedingDemo ? null : _handleSeedDemoCatalog,
                      icon: _seedingDemo
                          ? const SizedBox(
                              width: 15,
                              height: 15,
                              child: CircularProgressIndicator(strokeWidth: 2),
                            )
                          : const Icon(Icons.bolt_rounded, size: 16, color: PosTheme.emerald),
                      label: Text(
                        _seedingDemo ? 'Loading Demo Products...' : 'Load Demo Retail Products',
                        style: const TextStyle(color: PosTheme.emerald, fontWeight: FontWeight.w700),
                      ),
                      style: OutlinedButton.styleFrom(
                        side: const BorderSide(color: PosTheme.emeraldBorder),
                        backgroundColor: dark ? PosTheme.emerald.withValues(alpha: 0.14) : PosTheme.emeraldBg,
                        padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _pageNavBtn(IconData icon, {required bool enabled, required VoidCallback onTap}) {
    return InkWell(
      onTap: enabled ? onTap : null,
      borderRadius: BorderRadius.circular(9),
      child: Container(
        width: 30,
        height: 30,
        decoration: BoxDecoration(
          color: PosTheme.surfaceOf(context),
          borderRadius: BorderRadius.circular(9),
          border: Border.all(color: PosTheme.borderOf(context)),
        ),
        child: Icon(
          icon,
          size: 17,
          color: enabled ? PosTheme.inkOf(context) : PosTheme.mutedInkOf(context).withValues(alpha: 0.4),
        ),
      ),
    );
  }

  // ==================== PRODUCT CARDS (4 DISTINCT APPEARANCE STYLES + SAFE STOCK) ====================

  Widget _buildProductCard(PosProductCardGroup group) {
    final item = group.primary;
    final oos = group.allOutOfStock;
    final inCartQty = _qtyInCartForGroup(group);
    final inCart = inCartQty > 0;
    final dark = PosTheme.isDark(context);
    final displayStock =
        group.totalOnHand < -0.0001 ? group.totalOnHand : group.totalAvailableStock;
    final stock = PosFormat.stockDisplay(
      displayStock,
      trackStock: item.trackStock,
      isAvailable: !oos,
    );
    final priceLabel = group.hasMultipleVariants && group.minPricePaise != group.maxPricePaise
        ? '${PosFormat.inr(group.minPricePaise)} – ${PosFormat.inr(group.maxPricePaise)}'
        : (item.isWeighable
            ? '${PosFormat.inr(item.sellingPricePaise)}/kg'
            : PosFormat.inr(item.sellingPricePaise));

    final style = widget.appearanceConfig.productCardStyle;
    final accent = _accentForSeed(item.categoryId ?? item.category ?? item.sku);

    switch (style) {
      case PosProductCardStyle.colorCards:
        return _buildColorProductCard(
          group: group,
          item: item,
          stock: stock,
          priceLabel: priceLabel,
          inCart: inCart,
          inCartQty: inCartQty,
          accent: accent,
          dark: dark,
          showCategoryTintWash: false,
        );
      case PosProductCardStyle.categoryImagesColorCards:
        return _buildColorProductCard(
          group: group,
          item: item,
          stock: stock,
          priceLabel: priceLabel,
          inCart: inCart,
          inCartQty: inCartQty,
          accent: accent,
          dark: dark,
          showCategoryTintWash: true,
        );
      case PosProductCardStyle.compactColorCards:
        return _buildCompactColorProductCard(
          group: group,
          item: item,
          stock: stock,
          priceLabel: priceLabel,
          inCart: inCart,
          inCartQty: inCartQty,
          accent: accent,
          dark: dark,
        );
      case PosProductCardStyle.images:
        return _buildImageProductCard(
          group: group,
          item: item,
          stock: stock,
          priceLabel: priceLabel,
          inCart: inCart,
          inCartQty: inCartQty,
          dark: dark,
        );
    }
  }

  Widget _outOfStockBadge(PosStockDisplay stock, {bool compact = false}) {
    final badge = Container(
      padding: EdgeInsets.symmetric(horizontal: compact ? 6 : 7, vertical: compact ? 2 : 2.5),
      decoration: BoxDecoration(
        color: PosTheme.rose,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(
        'Out of stock',
        style: TextStyle(
          color: Colors.white,
          fontSize: compact ? 8.8 : 9.5,
          fontWeight: FontWeight.w800,
        ),
      ),
    );
    if (stock.isNegative && stock.managerTooltip != null) {
      return Tooltip(message: stock.managerTooltip!, child: badge);
    }
    return badge;
  }

  /// Style 1 (`images`): Product photos on cards; items without photo use color monogram tiles.
  Widget _buildImageProductCard({
    required PosProductCardGroup group,
    required PosItem item,
    required PosStockDisplay stock,
    required String priceLabel,
    required bool inCart,
    required double inCartQty,
    required bool dark,
  }) {
    final oos = stock.isOutOfStock;
    final imgUrl = resolveMediaUrl(_session.baseUrl, item.imageUrl);

    return InkWell(
      onTap: () => _onProductCardTapped(group),
      borderRadius: BorderRadius.circular(16),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 140),
        padding: const EdgeInsets.all(8),
        decoration: BoxDecoration(
          color: PosTheme.surfaceOf(context),
          borderRadius: BorderRadius.circular(16),
          border: Border.all(
            color: inCart ? PosTheme.accentViolet : PosTheme.borderOf(context),
            width: inCart ? 1.6 : 1,
          ),
          boxShadow: [
            if (!dark)
              BoxShadow(
                color: inCart
                    ? PosTheme.accentViolet.withValues(alpha: 0.10)
                    : Colors.black.withValues(alpha: 0.025),
                blurRadius: inCart ? 12 : 6,
                offset: const Offset(0, 2),
              ),
          ],
        ),
        child: Opacity(
          opacity: oos ? 0.72 : 1,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                flex: 12,
                child: Stack(
                  fit: StackFit.expand,
                  clipBehavior: Clip.none,
                  children: [
                    ClipRRect(
                      borderRadius: BorderRadius.circular(11),
                      child: imgUrl != null
                          ? Image.network(
                              imgUrl,
                              fit: BoxFit.cover,
                              errorBuilder: (_, _, _) => _monogramTile(item),
                            )
                          : _monogramTile(item),
                    ),
                    if (oos)
                      Positioned(
                        top: 5,
                        left: 5,
                        child: _outOfStockBadge(stock),
                      )
                    else if (group.anyPopular)
                      Positioned(
                        top: 5,
                        left: 5,
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2.5),
                          decoration: BoxDecoration(
                            color: PosTheme.emeraldBgOf(context).withValues(alpha: 0.96),
                            borderRadius: BorderRadius.circular(999),
                            border: Border.all(color: PosTheme.emeraldBorderOf(context)),
                          ),
                          child: const Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Icon(Icons.local_fire_department_rounded, size: 10.5, color: PosTheme.emerald),
                              SizedBox(width: 2.5),
                              Text(
                                'Popular',
                                style: TextStyle(color: PosTheme.emerald, fontSize: 9.5, fontWeight: FontWeight.w800),
                              ),
                            ],
                          ),
                        ),
                      ),
                    if (inCart)
                      Positioned(
                        top: -4,
                        right: -4,
                        child: Container(
                          width: 22,
                          height: 22,
                          alignment: Alignment.center,
                          decoration: BoxDecoration(
                            color: PosTheme.accentViolet,
                            shape: BoxShape.circle,
                            border: Border.all(color: PosTheme.surfaceOf(context), width: 1.5),
                          ),
                          child: Text(
                            PosFormat.qty(inCartQty),
                            style: const TextStyle(color: Colors.white, fontSize: 10.5, fontWeight: FontWeight.w800),
                          ),
                        ),
                      ),
                  ],
                ),
              ),
              const SizedBox(height: 8),
              Row(
                children: [
                  Flexible(
                    child: Text(
                      group.displayName,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w700,
                        color: PosTheme.inkOf(context),
                      ),
                    ),
                  ),
                  if (group.hasMultipleVariants) ...[
                    const SizedBox(width: 4),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 5.5, vertical: 1.5),
                      decoration: BoxDecoration(
                        color: PosTheme.accentFaint,
                        borderRadius: BorderRadius.circular(6),
                      ),
                      child: Text(
                        '${group.variants.length} Options',
                        style: const TextStyle(
                          fontSize: 9.5,
                          fontWeight: FontWeight.w700,
                          color: PosTheme.accentViolet,
                        ),
                      ),
                    ),
                  ],
                ],
              ),
              const SizedBox(height: 2),
              Tooltip(
                message: stock.managerTooltip ?? stock.label,
                child: Text(
                  'SKU ${item.sku} · ${stock.label}',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 10.5,
                    color: oos ? PosTheme.rose : PosTheme.mutedInkOf(context),
                    fontWeight: oos ? FontWeight.w700 : FontWeight.w500,
                  ),
                ),
              ),
              const Spacer(),
              Row(
                crossAxisAlignment: CrossAxisAlignment.center,
                children: [
                  Expanded(
                    child: Text(
                      priceLabel,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontSize: 12.8,
                        fontWeight: FontWeight.w800,
                        color: PosTheme.accentHover,
                        height: 1.15,
                      ),
                    ),
                  ),
                  const SizedBox(width: 4),
                  Container(
                    width: 28,
                    height: 28,
                    decoration: BoxDecoration(
                      color: dark ? PosTheme.accentViolet.withValues(alpha: 0.2) : PosTheme.accentFaint,
                      borderRadius: BorderRadius.circular(9),
                    ),
                    child: Icon(
                      Icons.add_rounded,
                      size: 16,
                      color: oos ? PosTheme.mutedInkOf(context) : PosTheme.accentViolet,
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  /// Styles 2 & 4 (`colorCards` / `categoryImagesColorCards`):
  /// Clean color-coded cards with NO product photos — fast, readable cashier grid!
  Widget _buildColorProductCard({
    required PosProductCardGroup group,
    required PosItem item,
    required PosStockDisplay stock,
    required String priceLabel,
    required bool inCart,
    required double inCartQty,
    required Color accent,
    required bool dark,
    required bool showCategoryTintWash,
  }) {
    final oos = stock.isOutOfStock;
    final tintBg = showCategoryTintWash
        ? accent.withValues(alpha: dark ? 0.14 : 0.07)
        : PosTheme.surfaceOf(context);

    return InkWell(
      onTap: () => _onProductCardTapped(group),
      borderRadius: BorderRadius.circular(15),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 140),
        clipBehavior: Clip.antiAlias,
        decoration: BoxDecoration(
          color: tintBg,
          borderRadius: BorderRadius.circular(15),
          border: Border.all(
            color: inCart
                ? PosTheme.accentViolet
                : (showCategoryTintWash
                    ? accent.withValues(alpha: dark ? 0.36 : 0.26)
                    : PosTheme.borderOf(context)),
            width: inCart ? 1.8 : 1,
          ),
        ),
        child: Opacity(
          opacity: oos ? 0.68 : 1,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              // Top accent ribbon
              Container(height: 4, color: oos ? PosTheme.rose : accent),
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(10, 8, 10, 8),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Container(
                            width: 30,
                            height: 30,
                            alignment: Alignment.center,
                            decoration: BoxDecoration(
                              color: accent.withValues(alpha: dark ? 0.24 : 0.13),
                              borderRadius: BorderRadius.circular(9),
                            ),
                            child: Text(
                              item.monogram,
                              style: TextStyle(
                                fontSize: 11.5,
                                fontWeight: FontWeight.w900,
                                color: accent,
                              ),
                            ),
                          ),
                          const SizedBox(width: 7),
                          Expanded(
                            child: Text(
                              (item.category ?? item.brand ?? 'RETAIL').toUpperCase(),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontSize: 9,
                                fontWeight: FontWeight.w800,
                                letterSpacing: 0.6,
                                color: accent,
                              ),
                            ),
                          ),
                          if (inCart)
                            Container(
                              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                              decoration: BoxDecoration(
                                color: PosTheme.accentViolet,
                                borderRadius: BorderRadius.circular(999),
                              ),
                              child: Text(
                                PosFormat.qty(inCartQty),
                                style: const TextStyle(color: Colors.white, fontSize: 10, fontWeight: FontWeight.w800),
                              ),
                            )
                          else if (oos)
                            _outOfStockBadge(stock, compact: true),
                        ],
                      ),
                      const SizedBox(height: 7),
                      Text(
                        group.displayName,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 12.8,
                          height: 1.18,
                          fontWeight: FontWeight.w800,
                          color: PosTheme.inkOf(context),
                        ),
                      ),
                      const SizedBox(height: 2),
                      Tooltip(
                        message: stock.managerTooltip ?? stock.label,
                        child: Text(
                          'SKU ${item.sku} · ${stock.label}',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 10,
                            fontWeight: oos ? FontWeight.w700 : FontWeight.w500,
                            color: oos ? PosTheme.rose : PosTheme.mutedInkOf(context),
                          ),
                        ),
                      ),
                      const Spacer(),
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              priceLabel,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                fontSize: 13,
                                fontWeight: FontWeight.w900,
                                color: PosTheme.accentViolet,
                              ),
                            ),
                          ),
                          if (group.hasMultipleVariants)
                            Container(
                              margin: const EdgeInsets.only(right: 4),
                              padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1.5),
                              decoration: BoxDecoration(
                                color: PosTheme.accentFaint,
                                borderRadius: BorderRadius.circular(6),
                              ),
                              child: Text(
                                '${group.variants.length}',
                                style: const TextStyle(fontSize: 9.5, fontWeight: FontWeight.w800, color: PosTheme.accentViolet),
                              ),
                            ),
                          Container(
                            width: 26,
                            height: 26,
                            decoration: BoxDecoration(
                              color: dark ? PosTheme.accentViolet.withValues(alpha: 0.22) : PosTheme.accentFaint,
                              borderRadius: BorderRadius.circular(8),
                            ),
                            child: Icon(
                              Icons.add_rounded,
                              size: 15,
                              color: oos ? PosTheme.mutedInkOf(context) : PosTheme.accentViolet,
                            ),
                          ),
                        ],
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

  /// Style 3 (`compactColorCards`):
  /// Dense color tiles WITHOUT initials badge and WITHOUT images — fits maximum items on screen!
  Widget _buildCompactColorProductCard({
    required PosProductCardGroup group,
    required PosItem item,
    required PosStockDisplay stock,
    required String priceLabel,
    required bool inCart,
    required double inCartQty,
    required Color accent,
    required bool dark,
  }) {
    final oos = stock.isOutOfStock;
    return InkWell(
      onTap: () => _onProductCardTapped(group),
      borderRadius: BorderRadius.circular(12),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 120),
        clipBehavior: Clip.antiAlias,
        decoration: BoxDecoration(
          color: accent.withValues(alpha: dark ? 0.14 : 0.08),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(
            color: inCart ? PosTheme.accentViolet : accent.withValues(alpha: dark ? 0.35 : 0.28),
            width: inCart ? 1.8 : 1,
          ),
        ),
        child: Opacity(
          opacity: oos ? 0.65 : 1,
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Container(width: 4.5, color: oos ? PosTheme.rose : accent),
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(8, 7, 8, 7),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Expanded(
                            child: Text(
                              group.displayName,
                              maxLines: 2,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontSize: 12,
                                height: 1.15,
                                fontWeight: FontWeight.w800,
                                color: PosTheme.inkOf(context),
                              ),
                            ),
                          ),
                          if (inCart) ...[
                            const SizedBox(width: 4),
                            Container(
                              padding: const EdgeInsets.symmetric(horizontal: 5.5, vertical: 1.5),
                              decoration: BoxDecoration(
                                color: PosTheme.accentViolet,
                                borderRadius: BorderRadius.circular(999),
                              ),
                              child: Text(
                                PosFormat.qty(inCartQty),
                                style: const TextStyle(color: Colors.white, fontSize: 9.5, fontWeight: FontWeight.w900),
                              ),
                            ),
                          ],
                        ],
                      ),
                      const Spacer(),
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              priceLabel,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontSize: 12.2,
                                fontWeight: FontWeight.w900,
                                color: dark ? PosTheme.inkDark : accent,
                              ),
                            ),
                          ),
                          if (oos)
                            _outOfStockBadge(stock, compact: true)
                          else
                            Tooltip(
                              message: stock.managerTooltip ?? stock.label,
                              child: Text(
                                item.trackStock ? PosFormat.qty(group.totalAvailableStock) : '∞',
                                style: TextStyle(
                                  fontSize: 10,
                                  fontWeight: FontWeight.w700,
                                  color: PosTheme.mutedInkOf(context),
                                ),
                              ),
                            ),
                        ],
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

  /// Soft lavender monogram tile when product has no photo (Exact Image 4 `PE / DRINKS`, `SH / RETAIL`).
  Widget _monogramTile(PosItem item) {
    final dark = PosTheme.isDark(context);
    final tag = (item.category ?? item.brand ?? 'RETAIL').toUpperCase();
    return Container(
      color: dark ? PosTheme.surfaceMutedDark : const Color(0xFFF2F3FF),
      padding: const EdgeInsets.all(4),
      child: Center(
        child: FittedBox(
          fit: BoxFit.scaleDown,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                item.monogram,
                style: const TextStyle(
                  fontSize: 20,
                  fontWeight: FontWeight.w800,
                  color: PosTheme.accent,
                  letterSpacing: 0.5,
                ),
              ),
              const SizedBox(height: 2),
              Text(
                tag.length > 10 ? tag.substring(0, 10) : tag,
                style: TextStyle(
                  fontSize: 8.5,
                  fontWeight: FontWeight.w700,
                  letterSpacing: 0.8,
                  color: PosTheme.accent.withValues(alpha: 0.72),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  // ==================== RIGHT CART PANEL (EXACT IMAGE 4 & 8) ====================

  Widget _buildCartPanel() {
    final dark = PosTheme.isDark(context);
    final totals = _totals;
    final totalItemCount = _cart.fold<double>(0, (s, l) => s + l.qty);

    return Container(
      decoration: BoxDecoration(
        color: PosTheme.surfaceOf(context),
        border: Border(left: BorderSide(color: PosTheme.borderOf(context))),
      ),
      child: Column(
        children: [
          // Cart Header (Exact Image 4 & 8)
          Container(
            padding: const EdgeInsets.fromLTRB(16, 12, 14, 12),
            decoration: BoxDecoration(
              border: Border(bottom: BorderSide(color: PosTheme.borderOf(context))),
            ),
            child: Row(
              children: [
                Container(
                  width: 36,
                  height: 36,
                  decoration: BoxDecoration(
                    color: dark ? PosTheme.accentViolet.withValues(alpha: 0.18) : PosTheme.accentFaint,
                    borderRadius: BorderRadius.circular(11),
                  ),
                  child: const Icon(Icons.shopping_cart_outlined, size: 18, color: PosTheme.accentViolet),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Current Cart',
                        style: TextStyle(fontSize: 14, fontWeight: FontWeight.w800, color: PosTheme.inkOf(context)),
                      ),
                      Text(
                        _customer != null
                            ? '${PosFormat.qty(totalItemCount)} items · ${_customer!.name}'
                            : '${PosFormat.qty(totalItemCount)} items',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(fontSize: 11.5, color: PosTheme.mutedInkOf(context)),
                      ),
                    ],
                  ),
                ),
                Column(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    Text(
                      'TOTAL',
                      style: TextStyle(fontSize: 9.5, fontWeight: FontWeight.w700, color: PosTheme.mutedInkOf(context), letterSpacing: 0.5),
                    ),
                    Text(
                      PosFormat.inr(totals.grandTotalPaise),
                      style: TextStyle(fontSize: 15.5, fontWeight: FontWeight.w900, color: PosTheme.inkOf(context)),
                    ),
                  ],
                ),
                const SizedBox(width: 10),
                Tooltip(
                  message: 'Clear Cart',
                  child: InkWell(
                    onTap: _cart.isEmpty ? null : _clearCartOnly,
                    borderRadius: BorderRadius.circular(10),
                    child: Container(
                      width: 34,
                      height: 34,
                      decoration: BoxDecoration(
                        color: PosTheme.surfaceOf(context),
                        borderRadius: BorderRadius.circular(10),
                        border: Border.all(color: PosTheme.borderOf(context)),
                      ),
                      child: Icon(
                        Icons.delete_outline_rounded,
                        size: 17,
                        color: _cart.isEmpty ? PosTheme.mutedInkOf(context).withValues(alpha: 0.4) : PosTheme.rose,
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),

          // Live Attached Customer Loyalty Strip
          if (_customer != null)
            Container(
              key: const Key('cart-customer-balances'),
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
              decoration: BoxDecoration(
                color: dark ? PosTheme.accentViolet.withValues(alpha: 0.12) : PosTheme.accentFaint,
                border: Border(bottom: BorderSide(color: PosTheme.borderOf(context))),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: Wrap(
                      spacing: 6,
                      runSpacing: 4,
                      children: [
                        _customerBalancePill(
                          'Points',
                          '${_customer!.loyaltyPoints}',
                          color: PosTheme.accentViolet,
                        ),
                      ],
                    ),
                  ),
                  InkWell(
                    onTap: _openCustomerPicker,
                    borderRadius: BorderRadius.circular(8),
                    child: const Padding(
                      padding: EdgeInsets.all(4),
                      child: Icon(Icons.edit_outlined, size: 15, color: PosTheme.accentViolet),
                    ),
                  ),
                ],
              ),
            ),

          // Live Auto-Applied BOGO / Slab / Happy-Hour Promotions Banner
          if (_controller.appliedPromotions.isNotEmpty || _controller.promoDiscountPaise > 0)
            Container(
              key: const ValueKey('pos-auto-promo-banner'),
              margin: const EdgeInsets.fromLTRB(12, 8, 12, 0),
              padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 8),
              decoration: BoxDecoration(
                color: PosTheme.emeraldBgOf(context),
                borderRadius: BorderRadius.circular(11),
                border: Border.all(color: PosTheme.emeraldBorderOf(context)),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      const Icon(Icons.auto_awesome_rounded, size: 14, color: PosTheme.emerald),
                      const SizedBox(width: 6),
                      Expanded(
                        child: Text(
                          _controller.appliedPromotions.isNotEmpty
                              ? _controller.appliedPromotions.map((p) => p.name).join(' · ')
                              : 'Auto Promotion Applied',
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            fontSize: 11.5,
                            fontWeight: FontWeight.w800,
                            color: PosTheme.emerald,
                          ),
                        ),
                      ),
                      if (_controller.promoDiscountPaise > 0)
                        Text(
                          '-${PosFormat.inr(_controller.promoDiscountPaise)}',
                          style: const TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w900,
                            color: PosTheme.emerald,
                          ),
                        ),
                    ],
                  ),
                  if (_controller.freeItems.isNotEmpty) ...[
                    const SizedBox(height: 4),
                    Wrap(
                      spacing: 5,
                      runSpacing: 4,
                      children: _controller.freeItems
                          .map(
                            (fi) => Container(
                              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                              decoration: BoxDecoration(
                                color: PosTheme.emerald,
                                borderRadius: BorderRadius.circular(999),
                              ),
                              child: Text(
                                'FREE · ${fi.name} × ${PosFormat.qty(fi.qty)}',
                                style: const TextStyle(
                                  fontSize: 9.5,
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

          // Cart Lines List
          Expanded(
            child: _cart.isEmpty
                ? Center(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(
                          Icons.shopping_cart_outlined,
                          size: 42,
                          color: PosTheme.mutedInkOf(context).withValues(alpha: 0.35),
                        ),
                        const SizedBox(height: 10),
                        Text(
                          'No items added',
                          style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700, color: PosTheme.inkOf(context)),
                        ),
                        const SizedBox(height: 3),
                        Text(
                          'Select products from the left panel',
                          style: TextStyle(fontSize: 12, color: PosTheme.mutedInkOf(context)),
                        ),
                      ],
                    ),
                  )
                : ListView.separated(
                    padding: const EdgeInsets.fromLTRB(14, 10, 14, 10),
                    itemCount: _cart.length,
                    separatorBuilder: (_, _) => Divider(height: 16, color: PosTheme.borderOf(context)),
                    itemBuilder: (ctx, i) => _buildCartItemRow(i, _cart[i]),
                  ),
          ),

          // Bottom Controls: Discount ₹/%, Delivery / Shipping, Loyalty Points, GST/Cess/Shipping Summary, PROMO CODE
          Container(
            padding: const EdgeInsets.fromLTRB(14, 10, 14, 12),
            decoration: BoxDecoration(
              color: dark ? PosTheme.surfaceDark : const Color(0xFFFAFBFD),
              border: Border(top: BorderSide(color: PosTheme.borderOf(context))),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                // 2-Column Row: Discount (₹/%) | Delivery / Shipping (₹) — Tax % removed (per-item GST/Cess live!)
                Row(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    // Discount with ₹/% Toggle
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              Text('Discount', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: PosTheme.mutedInkOf(context))),
                              const Spacer(),
                              InkWell(
                                onTap: _controller.toggleDiscountMode,
                                borderRadius: BorderRadius.circular(6),
                                child: Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
                                  decoration: BoxDecoration(
                                    color: PosTheme.surfaceOf(context),
                                    borderRadius: BorderRadius.circular(6),
                                    border: Border.all(color: PosTheme.borderOf(context)),
                                  ),
                                  child: Text(
                                    _discountMode == 'flat' ? '₹  %' : '%  ₹',
                                    style: const TextStyle(fontSize: 9.5, fontWeight: FontWeight.w800, color: PosTheme.accentViolet),
                                  ),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 4),
                          SizedBox(
                            height: 36,
                            child: TextField(
                              controller: _discountCtrl,
                              enabled: _session.user.canAny(const ['pos.discount', 'pos.sell']),
                              onChanged: (_) => _controller.notifyCartInputsChanged(),
                              keyboardType: const TextInputType.numberWithOptions(decimal: true),
                              style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
                              decoration: InputDecoration(
                                prefixText: _discountMode == 'flat' ? '₹ ' : '% ',
                                isDense: true,
                                contentPadding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 10),
                    // Delivery / Shipping Fee (₹)
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('Delivery / Shipping', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: PosTheme.mutedInkOf(context))),
                          const SizedBox(height: 4),
                          SizedBox(
                            height: 36,
                            child: TextField(
                              key: const Key('cart-shipping-input'),
                              controller: _shippingCtrl,
                              onChanged: (_) => _controller.notifyCartInputsChanged(),
                              keyboardType: const TextInputType.numberWithOptions(decimal: true),
                              style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
                              decoration: const InputDecoration(
                                prefixText: '₹ ',
                                isDense: true,
                                contentPadding: EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),

                const SizedBox(height: 8),

                // Available Points + Input + Purple Apply + Redeem Max
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
                  decoration: BoxDecoration(
                    color: PosTheme.surfaceOf(context),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: PosTheme.borderOf(context)),
                  ),
                  child: Row(
                    children: [
                      Expanded(
                        child: Text(
                          'Available Points  ${_customer?.loyaltyPoints ?? 0}',
                          style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600, color: PosTheme.mutedInkOf(context)),
                        ),
                      ),
                      SizedBox(
                        width: 48,
                        height: 30,
                        child: TextField(
                          controller: _loyaltyCtrl,
                          keyboardType: TextInputType.number,
                          textAlign: TextAlign.center,
                          style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
                          decoration: const InputDecoration(
                            isDense: true,
                            contentPadding: EdgeInsets.symmetric(horizontal: 4, vertical: 5),
                          ),
                        ),
                      ),
                      const SizedBox(width: 6),
                      SizedBox(
                        height: 34,
                        child: ElevatedButton(
                          onPressed: () => _applyLoyaltyPoints(max: false),
                          style: ElevatedButton.styleFrom(
                            backgroundColor: PosTheme.accentViolet,
                            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                            minimumSize: const Size(0, 34),
                            visualDensity: VisualDensity.standard,
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                          ),
                          child: const Text('Apply', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
                        ),
                      ),
                      const SizedBox(width: 5),
                      SizedBox(
                        height: 34,
                        child: OutlinedButton.icon(
                          onPressed: () => _applyLoyaltyPoints(max: true),
                          icon: const Icon(Icons.card_giftcard_rounded, size: 13.5, color: PosTheme.accentViolet),
                          label: const Text('Redeem Max', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: PosTheme.accentViolet)),
                          style: OutlinedButton.styleFrom(
                            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                            minimumSize: const Size(0, 34),
                            visualDensity: VisualDensity.standard,
                            side: const BorderSide(color: PosTheme.accentSoft),
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),

                const SizedBox(height: 8),

                // Subtotal, Auto Promo, Discount, GST, Cess, Shipping & Round-Off Summary Lines
                _summaryRow('Subtotal', PosFormat.inr(totals.subtotalPaise)),
                if (totals.promoDiscountPaise > 0)
                  _summaryRow('Auto Promo', '-${PosFormat.inr(totals.promoDiscountPaise)}', accent: PosTheme.emerald),
                if (totals.totalDiscountPaise - totals.promoDiscountPaise > 0)
                  _summaryRow(
                    'Discount',
                    '-${PosFormat.inr(totals.totalDiscountPaise - totals.promoDiscountPaise)}',
                    accent: PosTheme.emerald,
                  ),
                if (totals.taxEnabled || totals.taxPaise > 0 || totals.cessPaise > 0) ...[
                  if (totals.taxScope == 'global' && totals.taxBreakdown.isNotEmpty)
                    for (final line in totals.taxBreakdown)
                      _summaryRow(
                        '${line.name} (${line.formattedRatePercent}%) · Global',
                        PosFormat.inr(line.amountPaise),
                      )
                  else ...[
                    _summaryRow(
                      totals.taxScope == 'global' ? 'Tax (Global)' : 'Tax (GST)',
                      PosFormat.inr(totals.taxPaise),
                    ),
                    if (totals.cessPaise > 0)
                      _summaryRow('GST Cess', PosFormat.inr(totals.cessPaise)),
                  ],
                ],
                if (totals.shippingPaise > 0)
                  _summaryRow('Delivery / Shipping', PosFormat.inr(totals.shippingPaise)),
                if (totals.roundOffPaise != 0)
                  _summaryRow(
                    'Round Off',
                    '${totals.roundOffPaise > 0 ? '+' : ''}${PosFormat.inr(totals.roundOffPaise)}',
                  ),

                const SizedBox(height: 8),

                // PROMO CODE Input + Purple Apply Button
                Text(
                  'PROMO CODE',
                  style: TextStyle(fontSize: 9.5, fontWeight: FontWeight.w800, letterSpacing: 0.6, color: PosTheme.mutedInkOf(context)),
                ),
                const SizedBox(height: 4),
                if (_appliedCoupon != null)
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 7),
                    decoration: BoxDecoration(
                      color: PosTheme.emeraldBgOf(context),
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(color: PosTheme.emeraldBorderOf(context)),
                    ),
                    child: Row(
                      children: [
                        const Icon(Icons.local_offer_rounded, size: 14, color: PosTheme.emerald),
                        const SizedBox(width: 6),
                        Expanded(
                          child: Text(
                            '${_appliedCoupon!.code} (-${PosFormat.inr(_appliedCoupon!.discountPaise)})',
                            style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: PosTheme.emerald),
                          ),
                        ),
                        InkWell(
                          onTap: _controller.removeCoupon,
                          child: const Icon(Icons.close_rounded, size: 15, color: PosTheme.emerald),
                        ),
                      ],
                    ),
                  )
                else
                  Row(
                    children: [
                      Expanded(
                        child: SizedBox(
                          height: 36,
                          child: TextField(
                            controller: _promoCtrl,
                            textCapitalization: TextCapitalization.characters,
                            onSubmitted: (_) => _applyPromoCode(),
                            style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
                            decoration: const InputDecoration(
                              hintText: 'Enter code',
                              isDense: true,
                              contentPadding: EdgeInsets.symmetric(horizontal: 11, vertical: 8),
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      SizedBox(
                        height: 36,
                        child: ElevatedButton(
                          onPressed: _validatingPromo ? null : _applyPromoCode,
                          style: ElevatedButton.styleFrom(
                            backgroundColor: PosTheme.accentViolet,
                            padding: const EdgeInsets.symmetric(horizontal: 16),
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                          ),
                          child: Text(
                            _validatingPromo ? '...' : 'Apply',
                            style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700),
                          ),
                        ),
                      ),
                    ],
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildCartItemRow(int idx, PosCartLine line) {
    final imgUrl = resolveMediaUrl(_session.baseUrl, line.item.imageUrl);
    final freeQty = _controller.freeQtyForItem(line.item.id);
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        // 44x44 Rounded Thumbnail (Exact Image 8)
        ClipRRect(
          borderRadius: BorderRadius.circular(10),
          child: SizedBox(
            width: 44,
            height: 44,
            child: imgUrl != null
                ? Image.network(imgUrl, fit: BoxFit.cover, errorBuilder: (_, _, _) => _monogramTile(line.item))
                : _monogramTile(line.item),
          ),
        ),
        const SizedBox(width: 10),
        // Name + SKU + Purple unit price + Price Tier dropdown + optional Batch/FEFO chip
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      line.item.name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(fontSize: 13, fontWeight: FontWeight.w700, color: PosTheme.inkOf(context)),
                    ),
                  ),
                  if (freeQty > 0) ...[
                    const SizedBox(width: 6),
                    Container(
                      key: ValueKey('cart-free-tag-${line.item.id}'),
                      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1.5),
                      decoration: BoxDecoration(
                        color: PosTheme.emerald,
                        borderRadius: BorderRadius.circular(999),
                      ),
                      child: Text(
                        freeQty == 1 ? 'FREE' : '${PosFormat.qty(freeQty)} FREE',
                        style: const TextStyle(
                          fontSize: 9,
                          fontWeight: FontWeight.w900,
                          color: Colors.white,
                        ),
                      ),
                    ),
                  ],
                ],
              ),
              Text(
                'SKU ${line.item.sku}',
                style: TextStyle(fontSize: 10.5, color: PosTheme.mutedInkOf(context)),
              ),
              const SizedBox(height: 2),
              Text(
                '× ${PosFormat.inr(line.unitPricePaise)}',
                style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: PosTheme.accentViolet),
              ),
              if (line.item.isBatchTracked) ...[
                const SizedBox(height: 4),
                InkWell(
                  key: ValueKey('cart-batch-chip-${line.item.id}'),
                  onTap: () => _openBatchPicker(idx),
                  borderRadius: BorderRadius.circular(7),
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
                    decoration: BoxDecoration(
                      color: line.selectedBatchId != null
                          ? PosTheme.accentFaintOf(context)
                          : PosTheme.emeraldBgOf(context),
                      borderRadius: BorderRadius.circular(7),
                      border: Border.all(
                        color: line.selectedBatchId != null
                            ? PosTheme.accentSoftOf(context)
                            : PosTheme.emeraldBorderOf(context),
                      ),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(
                          Icons.inventory_2_outlined,
                          size: 11,
                          color: line.selectedBatchId != null
                              ? PosTheme.accentViolet
                              : PosTheme.emerald,
                        ),
                        const SizedBox(width: 4),
                        Flexible(
                          child: Text(
                            line.batchChipLabel,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              fontSize: 10,
                              fontWeight: FontWeight.w800,
                              color: line.selectedBatchId != null
                                  ? PosTheme.accentViolet
                                  : PosTheme.emerald,
                            ),
                          ),
                        ),
                        const SizedBox(width: 2),
                        Icon(
                          Icons.keyboard_arrow_down_rounded,
                          size: 13,
                          color: line.selectedBatchId != null
                              ? PosTheme.accentViolet
                              : PosTheme.emerald,
                        ),
                      ],
                    ),
                  ),
                ),
              ],
              const SizedBox(height: 5),
              // Price Tier Dropdown ("Retail Price ▾" exact Image 8)
              Container(
                height: 28,
                padding: const EdgeInsets.symmetric(horizontal: 8),
                decoration: BoxDecoration(
                  color: PosTheme.surfaceOf(context),
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(color: PosTheme.borderOf(context)),
                ),
                child: DropdownButtonHideUnderline(
                  child: DropdownButton<String>(
                    value: line.priceTier,
                    isDense: true,
                    isExpanded: true,
                    dropdownColor: PosTheme.surfaceOf(context),
                    borderRadius: BorderRadius.circular(12),
                    style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600, color: PosTheme.inkOf(context)),
                    items: const [
                      DropdownMenuItem(value: 'retail', child: Text('Retail Price', overflow: TextOverflow.ellipsis)),
                      DropdownMenuItem(value: 'wholesale', child: Text('Wholesale Price', overflow: TextOverflow.ellipsis)),
                      DropdownMenuItem(value: 'custom', child: Text('Custom Price...', overflow: TextOverflow.ellipsis)),
                    ],
                    onChanged: (v) {
                      if (v != null) _changeLinePriceTier(idx, v);
                    },
                  ),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(width: 6),
        // Stepper (- qty +) + Bold Line Total (Exact Image 8)
        Column(
          crossAxisAlignment: CrossAxisAlignment.end,
          children: [
            const SizedBox(height: 4),
            Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (line.item.isWeighable) ...[
                  InkWell(
                    onTap: () => _editLineWeight(idx),
                    borderRadius: BorderRadius.circular(8),
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                      decoration: BoxDecoration(
                        color: PosTheme.accentFaint,
                        borderRadius: BorderRadius.circular(8),
                        border: Border.all(color: PosTheme.accentSoft),
                      ),
                      child: Text(
                        '${line.qty.toStringAsFixed(3)} kg',
                        style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: PosTheme.accentViolet),
                      ),
                    ),
                  ),
                  const SizedBox(width: 4),
                  _qtyBtn(Icons.close_rounded, () => _setLineQty(idx, 0)),
                ] else ...[
                  _qtyBtn(Icons.remove_rounded, () => _setLineQty(idx, line.qty - 1)),
                  SizedBox(
                    width: 28,
                    child: Text(
                      PosFormat.qty(line.qty),
                      textAlign: TextAlign.center,
                      style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800, color: PosTheme.inkOf(context)),
                    ),
                  ),
                  _qtyBtn(Icons.add_rounded, () => _setLineQty(idx, line.qty + 1)),
                ],
                const SizedBox(width: 8),
                Text(
                  PosFormat.inr(line.lineTotalPaise),
                  style: TextStyle(fontSize: 13, fontWeight: FontWeight.w800, color: PosTheme.inkOf(context)),
                ),
              ],
            ),
          ],
        ),
      ],
    );
  }

  Widget _qtyBtn(IconData icon, VoidCallback onTap) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(7),
      child: Container(
        width: 25,
        height: 25,
        decoration: BoxDecoration(
          color: PosTheme.surfaceOf(context),
          borderRadius: BorderRadius.circular(7),
          border: Border.all(color: PosTheme.borderOf(context)),
        ),
        child: Icon(icon, size: 13, color: PosTheme.inkOf(context)),
      ),
    );
  }

  Widget _customerBalancePill(String label, String val, {required Color color}) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: PosTheme.surfaceOf(context),
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: PosTheme.borderOf(context)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(
            '$label: ',
            style: TextStyle(fontSize: 10.5, fontWeight: FontWeight.w600, color: PosTheme.mutedInkOf(context)),
          ),
          Text(
            val,
            style: TextStyle(fontSize: 10.5, fontWeight: FontWeight.w800, color: color),
          ),
        ],
      ),
    );
  }

  Widget _summaryRow(String label, String val, {Color? accent}) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 2),
      child: Row(
        children: [
          Expanded(
            child: Text(
              label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(fontSize: 12, color: PosTheme.mutedInkOf(context)),
            ),
          ),
          const SizedBox(width: 8),
          Text(
            val,
            style: TextStyle(
              fontSize: 12.5,
              fontWeight: FontWeight.w700,
              color: accent ?? PosTheme.inkOf(context),
            ),
          ),
        ],
      ),
    );
  }

  // ==================== FULL-WIDTH BOTTOM BAR (EXACT IMAGE 4 & 8) ====================

  Widget _buildBottomFooterBar({required bool isWide}) {
    final totals = _totals;
    final hasItems = _cart.isNotEmpty;

    return Container(
      height: 58,
      padding: const EdgeInsets.symmetric(horizontal: 16),
      decoration: BoxDecoration(
        color: PosTheme.surfaceOf(context),
        border: Border(top: BorderSide(color: PosTheme.borderOf(context))),
      ),
      child: Row(
        children: [
          // Left: Clickable Sync Status pill + Home + Reset + Recent Drafts
          Flexible(
            child: InkWell(
              onTap: _openSyncCenter,
              borderRadius: BorderRadius.circular(999),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      width: 7.5,
                      height: 7.5,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: _isOnline ? PosTheme.emerald : PosTheme.amber,
                      ),
                    ),
                    const SizedBox(width: 6),
                    Flexible(
                      child: Text(
                        _isOnline
                            ? (_offlineQueue.isEmpty ? 'Online · synced' : 'Online · ${_offlineQueue.length} queued')
                            : 'Offline · ${_offlineQueue.length} queued',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w700,
                          color: _isOnline ? PosTheme.emerald : PosTheme.amber,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
          const SizedBox(width: 10),
          _footerOutlineBtn(Icons.home_outlined, 'Home', widget.onOpenWorkspaceHome),
          if (isWide) ...[
            const SizedBox(width: 8),
            _footerOutlineBtn(Icons.refresh_rounded, 'Reset', _resetCartAndFilters),
            const SizedBox(width: 8),
            _footerOutlineBtn(
              Icons.description_outlined,
              'Recent Drafts${_heldCarts.isNotEmpty ? ' (${_heldCarts.length})' : ''}',
              () => _openOrdersDrawer(initialTab: 1),
            ),
          ],

          const Spacer(),

          // Right: TOTAL PAYABLE + Amber Hold + Purple Pay Now (Exact Image 4 & 8)
          if (!isWide && hasItems)
            Padding(
              padding: const EdgeInsets.only(right: 10),
              child: OutlinedButton.icon(
                onPressed: () {
                  showModalBottomSheet<void>(
                    context: context,
                    isScrollControlled: true,
                    builder: (ctx) => SizedBox(
                      height: MediaQuery.of(ctx).size.height * 0.85,
                      child: ListenableBuilder(
                        listenable: _controller,
                        builder: (_, _) => _buildCartPanel(),
                      ),
                    ),
                  );
                },
                icon: const Icon(Icons.shopping_cart_outlined, size: 16),
                label: Text('Cart (${_cart.length})'),
              ),
            ),

          Column(
            mainAxisAlignment: MainAxisAlignment.center,
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Text(
                'TOTAL PAYABLE',
                style: TextStyle(
                  fontSize: 9.5,
                  fontWeight: FontWeight.w800,
                  letterSpacing: 0.6,
                  color: PosTheme.mutedInkOf(context),
                ),
              ),
              Text(
                PosFormat.inr(totals.grandTotalPaise),
                key: const Key('desktop-cart-grand-total'),
                style: TextStyle(
                  fontSize: 17.5,
                  fontWeight: FontWeight.w900,
                  color: PosTheme.inkOf(context),
                  letterSpacing: -0.3,
                ),
              ),
            ],
          ),
          const SizedBox(width: 14),

          // Amber Hold Button (Exact Image 4 & 8)
          SizedBox(
            height: 40,
            child: Opacity(
              opacity: hasItems ? 1 : 0.45,
              child: DecoratedBox(
                decoration: BoxDecoration(
                  gradient: PosTheme.holdGradient,
                  borderRadius: BorderRadius.circular(11),
                ),
                child: ElevatedButton.icon(
                  onPressed: hasItems ? _holdCart : null,
                  icon: const Icon(Icons.pause_rounded, size: 16, color: Colors.white),
                  label: const Text('Hold', style: TextStyle(fontSize: 13, fontWeight: FontWeight.w800, color: Colors.white)),
                  style: ElevatedButton.styleFrom(
                    backgroundColor: Colors.transparent,
                    disabledBackgroundColor: Colors.transparent,
                    shadowColor: Colors.transparent,
                    padding: const EdgeInsets.symmetric(horizontal: 18),
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(11)),
                  ),
                ),
              ),
            ),
          ),
          const SizedBox(width: 10),

          // Vibrant Indigo-Purple Pay Now Button (Exact Image 4 & 8)
          SizedBox(
            height: 40,
            child: Opacity(
              opacity: hasItems ? 1 : 0.45,
              child: DecoratedBox(
                decoration: BoxDecoration(
                  gradient: PosTheme.payGradient,
                  borderRadius: BorderRadius.circular(11),
                  boxShadow: hasItems
                      ? [
                          BoxShadow(
                            color: PosTheme.accentViolet.withValues(alpha: 0.30),
                            blurRadius: 12,
                            offset: const Offset(0, 4),
                          )
                        ]
                      : null,
                ),
                child: ElevatedButton.icon(
                  onPressed: hasItems ? _checkout : null,
                  icon: const Icon(Icons.check_rounded, size: 17, color: Colors.white),
                  label: const Text('Pay Now', style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w800, color: Colors.white)),
                  style: ElevatedButton.styleFrom(
                    backgroundColor: Colors.transparent,
                    disabledBackgroundColor: Colors.transparent,
                    shadowColor: Colors.transparent,
                    padding: const EdgeInsets.symmetric(horizontal: 22),
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(11)),
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _footerOutlineBtn(IconData icon, String label, VoidCallback onTap) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(10),
      child: Container(
        height: 36,
        padding: const EdgeInsets.symmetric(horizontal: 12),
        decoration: BoxDecoration(
          color: PosTheme.surfaceOf(context),
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: PosTheme.borderOf(context)),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 15, color: PosTheme.inkOf(context)),
            const SizedBox(width: 6),
            Text(
              label,
              style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: PosTheme.inkOf(context)),
            ),
          ],
        ),
      ),
    );
  }
}
