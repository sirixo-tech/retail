import 'dart:async';
import 'dart:convert';
import 'dart:ui';
import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'core/brand_config.dart';
import 'core/models.dart';
import 'core/observability.dart';
import 'core/pos_toast.dart';
import 'core/theme.dart';
import 'data/local_store.dart';
import 'data/pos_api_client.dart';
import 'data/secure_session_store.dart';
import 'features/auth/auth_screen.dart';
import 'features/display/customer_display_screen.dart';
import 'features/display/store_display_screen.dart';
import 'features/inventory/pos_inventory_hub_screen.dart';
import 'features/orders/orders_sheet.dart';
import 'features/pos/pos_workspace_screen.dart';
import 'features/printing/printers_sheet.dart';
import 'features/products/products_sheet.dart';
import 'features/reports/pos_reports_hub_screen.dart';
import 'features/reports/print_report_modal.dart';
import 'services/app_update_service.dart';
import 'services/hardware_transport.dart';
import 'services/offline_sync_service.dart';
import 'services/pos_push_service.dart';
import 'services/printer_service.dart';
import 'widgets/pos_error_state.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  Observability.configure(appName: 'pos-app');

  // Branded dark-mode-safe crash recovery widget instead of raw red/grey screen
  ErrorWidget.builder = (FlutterErrorDetails details) => PosCrashRecoveryCard(
        details: details,
      );

  final previousFlutterOnError = FlutterError.onError;
  FlutterError.onError = (FlutterErrorDetails details) {
    unawaited(
      Observability.captureException(
        details.exception,
        stackTrace: details.stack,
        extra: <String, dynamic>{
          if (details.library != null) 'library': details.library,
          if (details.context != null) 'context': details.context.toString(),
        },
      ),
    );
    if (previousFlutterOnError != null) {
      previousFlutterOnError(details);
    } else {
      FlutterError.presentError(details);
    }
  };

  PlatformDispatcher.instance.onError = (Object error, StackTrace stack) {
    unawaited(
      Observability.captureException(
        error,
        stackTrace: stack,
        level: 'fatal',
      ),
    );
    return true;
  };

  Observability.addBreadcrumb('lifecycle', 'POS app started');
  runApp(const SelfxPosApp());
}

class SelfxPosApp extends StatefulWidget {
  const SelfxPosApp({super.key});

  @override
  State<SelfxPosApp> createState() => _SelfxPosAppState();
}

class _SelfxPosAppState extends State<SelfxPosApp> {
  static const _kThemeDark = 'selfx_pos_dark_v3';
  static const _kPrinter = 'selfx_pos_printer_v3';
  static const _kServerUrl = 'selfx_pos_server_url_v3';

  final GlobalKey<NavigatorState> _navigatorKey = GlobalKey<NavigatorState>();
  final Map<String, bool> _shopOpenByStore = <String, bool>{};
  bool _pendingPushOpenStoreDisplay = false;
  bool _handlingSessionExpiry = false;

  bool _booting = true;
  PosAppearanceConfig _appearance = const PosAppearanceConfig();
  bool _choosingWorkspace = false;
  String _serverUrl = BrandConfig.defaultApiUrl;
  PosSession? _session;
  PosApiClient? _sharedApi;
  PosPrinterConfig _printerCfg = const PosPrinterConfig();

  @override
  void initState() {
    super.initState();
    PosPushService.instance.attachCallbacks(
      printerConfigProvider: () => _printerCfg,
      onOpenStoreDisplay: _handlePushOpenStoreDisplay,
      onNewOrderReceived: _handlePushNewOrderReceived,
    );
    unawaited(PosPushService.instance.initialize());
    _restoreState();
  }

  @override
  void dispose() {
    _sharedApi?.close();
    _sharedApi = null;
    super.dispose();
  }

  /// Maintains ONE shared [PosApiClient] across all POS screens so single-flight
  /// token rotation and `onSessionExpired` stay synchronized (`F-20`).
  PosApiClient _ensureSharedApi(PosSession session) {
    final normalizedBase = BrandConfig.normalizeBaseUrl(session.baseUrl);
    final existing = _sharedApi;
    if (existing != null && existing.baseUrl == normalizedBase) {
      existing.setToken(
        session.token,
        expiresAt: session.tokenExpiresAtDate,
        isPairedTerminal: session.isPairedTerminal,
      );
      existing.setStoreId(session.storeId);
      return existing;
    }

    existing?.close();
    final created = PosApiClient(
      baseUrl: normalizedBase,
      token: session.token,
      storeId: session.storeId,
      tokenExpiresAt: session.tokenExpiresAtDate,
      isPairedTerminal: session.isPairedTerminal,
      onTokenRefreshed: _handleTokenRefreshed,
      onSessionExpired: _handleSessionExpired,
    );
    _sharedApi = created;
    return created;
  }

  void _handleTokenRefreshed(String freshToken, DateTime? exp) {
    final active = _session;
    if (active == null) return;
    unawaited(
      _saveSession(
        active.copyWith(
          token: freshToken,
          tokenExpiresAt: exp?.toUtc().toIso8601String(),
        ),
      ),
    );
  }

  void _handleSessionExpired() {
    if (_handlingSessionExpiry || _session == null) return;
    _handlingSessionExpiry = true;
    unawaited(() async {
      try {
        final expiredSession = _session;
        await PosSecureSessionStore.instance.clearSession();
        if (expiredSession != null) {
          await PosSecurityStore.clearAllForRegister(
            expiredSession.storeId,
            expiredSession.terminalId,
          );
        }
        _sharedApi?.close();
        _sharedApi = null;
        Observability.clearTerminalContext();
        Observability.addBreadcrumb('auth', 'POS session expired (401)');
        _navigatorKey.currentState?.popUntil((route) => route.isFirst);
        if (mounted) {
          setState(() {
            _session = null;
            _choosingWorkspace = false;
          });
          PosToast.warning(
            'Your POS session expired. Please sign in again.',
            title: 'Session Expired',
          );
        }
      } finally {
        _handlingSessionExpiry = false;
      }
    }());
  }

  void _handleShopOpenChanged(String storeId, bool isOpen) {
    if (storeId.isEmpty) return;
    if (_shopOpenByStore[storeId] == isOpen) return;
    if (mounted) {
      setState(() => _shopOpenByStore[storeId] = isOpen);
    } else {
      _shopOpenByStore[storeId] = isOpen;
    }
  }

  void _syncPushForSession(PosSession session) {
    if (session.token.isEmpty || session.storeId.isEmpty) return;
    final api = _ensureSharedApi(session);
    unawaited(
      PosPushService.instance.syncRegistration(
        api: api,
        storeId: session.storeId,
        deviceName: session.terminalName ?? 'SelfX POS Terminal',
      ),
    );
  }

  void _handlePushNewOrderReceived(Map<String, dynamic> data) {
    final active = _session;
    if (active == null ||
        !_printerCfg.printingEnabled ||
        !_printerCfg.autoPrintOnlineOrders) {
      return;
    }
    final orderId = (data['order_id'] ?? data['id'] ?? '').toString().trim();
    if (orderId.isEmpty) return;
    final targetStoreId = (data['store_id'] ?? active.storeId).toString().trim();
    if (targetStoreId.isNotEmpty && targetStoreId != active.storeId) return;

    final api = _ensureSharedApi(active);
    final cfgSnapshot = _printerCfg;
    unawaited(() async {
      try {
        final raw = await api.fetchOrderDetail(orderId);
        if (raw.isEmpty) return;
        final orderMap = raw['order'] is Map
            ? Map<String, dynamic>.from(raw['order'] as Map)
            : raw;
        final order = PosUnifiedOrder.fromJson(orderMap);
        if (order.id.isEmpty || order.isCounter) return;
        await PosPrinterService.autoPrintOnlineOrder(
          config: cfgSnapshot,
          storeName: active.storeName,
          order: order,
          api: api,
          storeId: active.storeId,
        );
      } catch (_) {
        // Non-blocking: polling fallback and manual reprint remain available.
      }
    }());
  }

  void _handlePushOpenStoreDisplay(Map<String, dynamic> data) {
    if (_booting) {
      _pendingPushOpenStoreDisplay = true;
      return;
    }
    final active = _session;
    if (active == null) return;
    final allowed = allowedWorkspacesFor(
      active.user,
      locationRole: active.locationRole,
      businessFeatures: active.businessFeatures,
    );
    if (!allowed.any((w) => w.kind == PosWorkspaceKind.storeDisplay)) return;

    final targetStoreId = data['store_id']?.toString().trim();
    final nextSession = active.copyWith(
      storeId: (targetStoreId != null && targetStoreId.isNotEmpty)
          ? targetStoreId
          : active.storeId,
      activeWorkspace: PosWorkspaceKind.storeDisplay.name,
    );
    _ensureSharedApi(nextSession);
    _navigatorKey.currentState?.popUntil((route) => route.isFirst);
    if (mounted) {
      setState(() {
        _session = nextSession;
        _choosingWorkspace = false;
      });
    }
  }

  Future<void> _restoreState() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final legacyDark = prefs.getBool(_kThemeDark) ?? false;
      final appearance = await PosAppearanceStore.load(legacyDarkFallback: legacyDark);
      final serverUrl = prefs.getString(_kServerUrl) ?? BrandConfig.defaultApiUrl;
      final rawPrinter = prefs.getString(_kPrinter);

      // Load session from encrypted secure storage with automatic one-time migration
      // from legacy plaintext SharedPreferences (`F-06`).
      PosSession? session =
          await PosSecureSessionStore.instance.loadSession(prefsOverride: prefs);

      PosPrinterConfig printer = const PosPrinterConfig();
      if (rawPrinter != null && rawPrinter.isNotEmpty) {
        printer = PosPrinterConfig.fromJson(
          Map<String, dynamic>.from(jsonDecode(rawPrinter) as Map),
        );
      }

      if (session != null) {
        if (_pendingPushOpenStoreDisplay) {
          _pendingPushOpenStoreDisplay = false;
          final allowed = allowedWorkspacesFor(
            session.user,
            locationRole: session.locationRole,
            businessFeatures: session.businessFeatures,
          );
          if (allowed.any((w) => w.kind == PosWorkspaceKind.storeDisplay)) {
            session = session.copyWith(
              activeWorkspace: PosWorkspaceKind.storeDisplay.name,
            );
          }
        }
        _ensureSharedApi(session);
        Observability.setTerminalContext(
          storeId: session.storeId,
          terminalId: session.terminalId,
          workspace: session.workspaceKind.name,
        );
        _syncPushForSession(session);
      }

      if (mounted) {
        setState(() {
          _appearance = appearance;
          _serverUrl = serverUrl;
          _session = session;
          _printerCfg = printer;
          _booting = false;
        });
      }
    } catch (_) {
      if (mounted) setState(() => _booting = false);
    }
  }

  Future<void> _saveSession(PosSession session) async {
    final prefs = await SharedPreferences.getInstance();
    await PosSecureSessionStore.instance.saveSession(session, prefsOverride: prefs);
    await prefs.setString(_kServerUrl, session.baseUrl);
    _ensureSharedApi(session);
    Observability.setTerminalContext(
      storeId: session.storeId,
      terminalId: session.terminalId,
      workspace: session.workspaceKind.name,
    );
    Observability.addBreadcrumb(
      'auth',
      'Session saved for workspace ${session.workspaceKind.name}',
    );
    _syncPushForSession(session);
    if (mounted) {
      setState(() {
        _session = session;
        _serverUrl = session.baseUrl;
        _choosingWorkspace = false;
      });
    }
  }

  Future<void> _savePrinter(PosPrinterConfig cfg) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_kPrinter, jsonEncode(cfg.toJson()));
    if (mounted) setState(() => _printerCfg = cfg);
  }

  Future<void> _saveAppearance(PosAppearanceConfig next) async {
    await PosAppearanceStore.save(next);
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool(_kThemeDark, next.themePreference == PosThemePreference.dark);
    if (mounted) setState(() => _appearance = next);
  }

  Future<void> _toggleTheme() async {
    final nextPref = _appearance.themePreference == PosThemePreference.dark
        ? PosThemePreference.light
        : PosThemePreference.dark;
    await _saveAppearance(_appearance.copyWith(themePreference: nextPref));
  }

  Future<void> _signOut({bool reportPairedUnpair = false}) async {
    final active = _session;
    if (active != null) {
      final signOutApi = _ensureSharedApi(active);
      await PosPushService.instance.unregister(api: signOutApi);

      var unpairedOnServer = false;
      if (reportPairedUnpair &&
          active.isPairedTerminal &&
          active.terminalId != null &&
          active.terminalId!.isNotEmpty) {
        try {
          final info = await AppUpdateService.getInstalledAppInfo();
          await signOutApi.unpairTerminalFromDevice(
            active.terminalId!,
            platform: currentPlatformName,
            appVersion: info.version,
            reason: 'Signed out from POS App',
          );
          unpairedOnServer = true;
        } catch (_) {}
      }

      // Revoke active staff Sanctum token on the backend (`F-36`).
      if (!unpairedOnServer && !active.isPairedTerminal) {
        try {
          await signOutApi.logout();
        } catch (_) {}
      }

      // Wipe store-scoped local caches & clear persisted register lock flag (`F-36`).
      await PosSecurityStore.clearAllForRegister(active.storeId, active.terminalId);
      final local = PosLocalStore.create();
      try {
        await local.init();
        await local.clearStoreCaches(active.storeId);
      } catch (_) {
      } finally {
        await local.close();
      }
    }

    await PosSecureSessionStore.instance.clearSession();
    _sharedApi?.close();
    _sharedApi = null;
    Observability.clearTerminalContext();
    Observability.addBreadcrumb('auth', 'Signed out from POS session');
    if (mounted) {
      setState(() {
        _session = null;
        _choosingWorkspace = false;
      });
    }
  }

  Widget _buildActiveScreen() {
    // Secondary Customer-Facing Display (CFD) standalone window mode (?mode=customer-display)
    if (Uri.base.queryParameters['mode'] == 'customer-display') {
      return const CustomerDisplayScreen(standalone: true);
    }
    if (_booting) {
      return const Scaffold(body: Center(child: CircularProgressIndicator()));
    }
    if (_session == null || _choosingWorkspace) {
      return PosAuthScreen(
        key: ValueKey('auth:${_session?.storeId ?? 'none'}:$_choosingWorkspace'),
        initialBaseUrl: _serverUrl,
        existingSession: _session,
        startAtWorkspace: _choosingWorkspace && _session != null,
        onAuthenticated: _saveSession,
        onToggleTheme: _toggleTheme,
        onSignOut: () => _signOut(reportPairedUnpair: true),
      );
    }

    final session = _session!;
    final permittedWorkspaces = allowedWorkspacesFor(
      session.user,
      locationRole: session.locationRole,
      businessFeatures: session.businessFeatures,
    );
    if (!permittedWorkspaces.any((w) => w.kind == session.workspaceKind)) {
      return PosAuthScreen(
        key: ValueKey('auth-guard:${session.storeId}:${session.user.id}:${session.locationRole}'),
        initialBaseUrl: _serverUrl,
        existingSession: session,
        startAtWorkspace: true,
        onAuthenticated: _saveSession,
        onToggleTheme: _toggleTheme,
        onSignOut: () => _signOut(reportPairedUnpair: true),
      );
    }

    final api = _ensureSharedApi(session);
    void goHome() => setState(() => _choosingWorkspace = true);

    switch (session.workspaceKind) {
      case PosWorkspaceKind.posCounter:
        return PosWorkspaceScreen(
          key: ValueKey('pos:${session.storeId}:${session.terminalId ?? ''}:${session.user.id}'),
          api: api,
          session: session,
          printerConfig: _printerCfg,
          appearanceConfig: _appearance,
          onSessionUpdated: _saveSession,
          onPrinterConfigUpdated: _savePrinter,
          onAppearanceUpdated: _saveAppearance,
          onToggleTheme: _toggleTheme,
          onOpenWorkspaceHome: goHome,
          onSignOut: () => _signOut(),
          initialShopOpen: _shopOpenByStore[session.storeId],
          onShopOpenChanged: _handleShopOpenChanged,
        );
      case PosWorkspaceKind.ordersFulfillment:
        return _StandaloneOrdersWorkspace(
          key: ValueKey('orders:${session.storeId}:${session.user.id}'),
          api: api,
          session: session,
          printerConfig: _printerCfg,
          onBackToWorkspaces: goHome,
          onOpenCounterWithResumedCart: () {
            unawaited(
              _saveSession(
                session.copyWith(activeWorkspace: PosWorkspaceKind.posCounter.name),
              ),
            );
          },
        );
      case PosWorkspaceKind.storeDisplay:
        return StoreDisplayScreen(
          api: api,
          session: session,
          printerConfig: _printerCfg,
          onBackToWorkspaces: goHome,
          onToggleTheme: _toggleTheme,
          initialShopOpen: _shopOpenByStore[session.storeId],
          onShopOpenChanged: _handleShopOpenChanged,
          onSessionUpdated: _saveSession,
        );
      case PosWorkspaceKind.catalogProducts:
        return ProductsManagementSheet(
          api: api,
          session: session,
          items: const [],
          categories: const [],
          onCatalogUpdated: () async {},
          asFullScreen: true,
          onBackToWorkspaces: goHome,
        );
      case PosWorkspaceKind.posReports:
        if (session.user.can('reports.view')) {
          return PosReportsHubScreen(
            api: api,
            session: session,
            printerConfig: _printerCfg,
            asFullScreen: true,
            onBackToWorkspaces: goHome,
          );
        }
        return PrintReportModal(
          api: api,
          session: session,
          printerConfig: _printerCfg,
          asFullScreen: true,
          onBackToWorkspaces: goHome,
        );
      case PosWorkspaceKind.inventory:
        return PosInventoryHubScreen(
          api: api,
          session: session,
          asFullScreen: true,
          onBackToWorkspaces: goHome,
        );
      case PosWorkspaceKind.hardwareDevices:
        return PrintersSettingsSheet(
          api: api,
          session: session,
          config: _printerCfg,
          onSaved: _savePrinter,
          asFullScreen: true,
          onBackToWorkspaces: goHome,
        );
    }
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      navigatorKey: _navigatorKey,
      title: BrandConfig.appName,
      debugShowCheckedModeBanner: false,
      theme: PosTheme.light(),
      darkTheme: PosTheme.dark(),
      themeMode: _appearance.themeMode,
      builder: (context, child) {
        return Stack(
          children: [
            ?child,
            const PosToastHost(),
          ],
        );
      },
      home: _buildActiveScreen(),
    );
  }
}

/// Wires real SQLite held-carts, draft-cart resume, and chunked offline sync
/// callbacks for the standalone Orders & Dispatch workspace (`F-51`).
class _StandaloneOrdersWorkspace extends StatefulWidget {
  final PosApiClient api;
  final PosSession session;
  final PosPrinterConfig printerConfig;
  final VoidCallback onBackToWorkspaces;
  final VoidCallback onOpenCounterWithResumedCart;

  const _StandaloneOrdersWorkspace({
    super.key,
    required this.api,
    required this.session,
    required this.printerConfig,
    required this.onBackToWorkspaces,
    required this.onOpenCounterWithResumedCart,
  });

  @override
  State<_StandaloneOrdersWorkspace> createState() =>
      _StandaloneOrdersWorkspaceState();
}

class _StandaloneOrdersWorkspaceState extends State<_StandaloneOrdersWorkspace> {
  final PosLocalStore _local = PosLocalStore.create();
  List<PosHeldCart> _heldCarts = const [];
  List<OfflineSaleRecord> _offlineQueue = const [];

  @override
  void initState() {
    super.initState();
    unawaited(_loadLocalQueues());
  }

  @override
  void dispose() {
    unawaited(_local.close());
    super.dispose();
  }

  Future<void> _loadLocalQueues() async {
    try {
      await _local.init();
      final holds = await _local.listHeldCarts(widget.session.storeId);
      final outbox = await _local.listOfflineSales(widget.session.storeId);
      if (mounted) {
        setState(() {
          _heldCarts = holds;
          _offlineQueue = outbox;
        });
      }
    } catch (_) {}
  }

  Future<void> _handleResumeHeldCart(PosHeldCart held) async {
    try {
      await _local.init();
      await _local.saveDraftCart(widget.session.storeId, {
        'lines': held.lines.map((l) => l.toJson()).toList(),
        'discount_text': '0',
        'discount_mode': 'flat',
        'shipping_text': '0',
      });
      await _local.deleteHeldCart(widget.session.storeId, held.id);
      await _loadLocalQueues();
      final canBill = allowedWorkspacesFor(
        widget.session.user,
        locationRole: widget.session.locationRole,
        businessFeatures: widget.session.businessFeatures,
      ).any((w) => w.kind == PosWorkspaceKind.posCounter);
      if (canBill) {
        widget.onOpenCounterWithResumedCart();
      } else {
        PosToast.info('Held cart restored to draft for POS Counter.');
      }
    } catch (e) {
      PosToast.error('Could not resume held cart: $e');
    }
  }

  Future<void> _handleDeleteHeldCart(String cartId) async {
    try {
      await _local.init();
      await _local.deleteHeldCart(widget.session.storeId, cartId);
      await _loadLocalQueues();
      PosToast.info('Held cart removed.');
    } catch (e) {
      PosToast.error('Could not delete held cart: $e');
    }
  }

  Future<void> _handleRetryOfflineSync() async {
    try {
      await _local.init();
      final result = await PosOfflineSyncService.syncStoreOutbox(
        api: widget.api,
        local: _local,
        storeId: widget.session.storeId,
      );
      if (mounted) {
        setState(() => _offlineQueue = result.remaining);
      }
      if (result.clearedCount > 0 || result.rejectedCount > 0) {
        PosToast.success(
          'Synced ${result.clearedCount} bill(s)'
          '${result.rejectedCount > 0 ? ' · ${result.rejectedCount} rejected' : ''}.',
        );
      }
    } catch (e) {
      PosToast.error('Offline sync failed: $e');
    }
  }

  @override
  Widget build(BuildContext context) {
    return OrdersAndSalesSheet(
      api: widget.api,
      session: widget.session,
      printerConfig: widget.printerConfig,
      heldCarts: _heldCarts,
      offlineQueue: _offlineQueue,
      onResumeHeldCart: (held) => unawaited(_handleResumeHeldCart(held)),
      onDeleteHeldCart: (id) => unawaited(_handleDeleteHeldCart(id)),
      onRetryOfflineSync: _handleRetryOfflineSync,
      asDrawer: false,
      onBackToWorkspaces: widget.onBackToWorkspaces,
    );
  }
}
