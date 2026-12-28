import 'dart:async';
import 'package:flutter/material.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/pos_modal.dart';
import '../../core/pos_toast.dart';
import '../../core/theme.dart';
import '../../data/pos_api_client.dart';
import '../orders/orders_sheet.dart';
import '../products/products_sheet.dart';
import '../reports/pos_reports_hub_screen.dart';
import '../reports/print_report_modal.dart';

/// Dedicated Full-Page Retail Administration Screen modeled on Reference Image 6
/// in Console Purple, 100% Retail-native & RBAC-gated per Q4 = Option A:
///  - Dark Console Purple Store Hero Card (Store Logo, Store/Branch Name, live Subscription Plan row)
///  - Q4 = Option A Manager Elevation Banner for paired TerminalDevice tokens:
///      • "Unlock Manager Access" temporary Owner/Manager credential sign-in
///      • 1-click "Lock Admin" button to clear elevated manager token
///  - 2-Column Grouped Retail Administration Cards:
///      • STORE: Hours & Availability | Billing & Subscription | Discounts & Coupons
///      • CATALOG: Products | Time Slots | Popular & Cross-Sell
///      • OPERATIONS: Orders & Returns | Reports | Customers
int? _safeInt(dynamic value) {
  if (value == null) return null;
  if (value is num) return value.round();
  return num.tryParse(value.toString().trim())?.round();
}

/// Safely extracts the human-readable plan name from `/api/v1/billing/subscription`,
/// where `plan` is normally a String (e.g. "Growth") or may be a nested Map `{ name }`.
String extractSubscriptionPlanName(Map<String, dynamic>? sub) {
  if (sub == null) return '';
  final explicitName = sub['plan_name'];
  if (explicitName is String && explicitName.trim().isNotEmpty) {
    return explicitName.trim();
  }
  final rawPlan = sub['plan'];
  if (rawPlan is String && rawPlan.trim().isNotEmpty) {
    return rawPlan.trim();
  }
  if (rawPlan is Map) {
    final nested = rawPlan['name'] ?? rawPlan['label'] ?? rawPlan['code'];
    if (nested != null && nested.toString().trim().isNotEmpty) {
      return nested.toString().trim();
    }
  }
  final code = sub['plan_code'];
  return code != null ? code.toString().trim() : '';
}

class PosAdministrationScreen extends StatefulWidget {
  final PosApiClient api;
  final PosSession session;
  final PosStore? store;
  final PosPrinterConfig printerConfig;
  final List<PosItem> catalog;
  final List<PosCategory> categories;
  final List<PosBrand> brands;
  final List<PosUnit> units;
  final List<PosHeldCart> heldCarts;
  final List<OfflineSaleRecord> offlineQueue;
  final Future<void> Function() onCatalogUpdated;
  final Future<void> Function() onRetryOfflineSync;
  final ValueChanged<PosHeldCart>? onResumeHeldCart;
  final ValueChanged<String>? onDeleteHeldCart;

  const PosAdministrationScreen({
    super.key,
    required this.api,
    required this.session,
    this.store,
    required this.printerConfig,
    this.catalog = const [],
    this.categories = const [],
    this.brands = const [],
    this.units = const [],
    this.heldCarts = const [],
    this.offlineQueue = const [],
    required this.onCatalogUpdated,
    required this.onRetryOfflineSync,
    this.onResumeHeldCart,
    this.onDeleteHeldCart,
  });

  @override
  State<PosAdministrationScreen> createState() => _PosAdministrationScreenState();
}

class _PosAdministrationScreenState extends State<PosAdministrationScreen> {
  // Q4 = Option A: In-memory elevated manager session ONLY for Administration screens
  PosApiClient? _elevatedApi;
  PosUser? _elevatedUser;

  Map<String, dynamic>? _subscription;
  bool _loadingSub = true;
  bool _needsElevationForBilling = false;
  String? _billingFeatureDisabledMessage;

  PosApiClient get _activeApi => _elevatedApi ?? widget.api;
  PosUser get _activeUser => _elevatedUser ?? widget.session.user;
  bool get _isElevated => _elevatedApi != null && _elevatedUser != null;

  PosSession get _activeSession => _isElevated
      ? widget.session.copyWith(
          token: _elevatedApi!.currentToken ?? widget.session.token,
          user: _elevatedUser!,
          isPairedTerminal: false,
        )
      : widget.session;

  @override
  void initState() {
    super.initState();
    _loadSubscription();
  }

  @override
  void dispose() {
    final elevated = _elevatedApi;
    _elevatedApi = null;
    if (elevated != null) {
      unawaited(
        elevated.logout().catchError((_) {}).whenComplete(elevated.close),
      );
    }
    super.dispose();
  }

  Future<void> _loadSubscription() async {
    setState(() {
      _loadingSub = true;
      _needsElevationForBilling = false;
      _billingFeatureDisabledMessage = null;
    });
    try {
      final sub = await _activeApi.fetchSubscription();
      if (mounted) {
        setState(() {
          _subscription = sub;
          _loadingSub = false;
        });
      }
    } on PosApiException catch (e) {
      if (mounted) {
        setState(() {
          _loadingSub = false;
          if (e.isFeatureDisabled) {
            _needsElevationForBilling = false;
            _billingFeatureDisabledMessage = e.cashierDisplayMessage;
          } else {
            _needsElevationForBilling =
                e.statusCode == 403 || e.statusCode == 401 || widget.session.isPairedTerminal;
          }
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          _loadingSub = false;
          _needsElevationForBilling = widget.session.isPairedTerminal && !_isElevated;
        });
      }
    }
  }

  Future<void> _promptManagerElevation() async {
    final idCtrl = TextEditingController();
    final passCtrl = TextEditingController();
    String? err;
    bool busy = false;

    final elevated = await PosModal.show<({String token, PosUser user})>(
      context: context,
      barrierDismissible: true,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModal) => PosGradientModal(
          eyebrow: 'MANAGER ACCESS ELEVATION',
          title: 'Unlock Manager Access',
          subtitle: 'Sign in with Owner or Store Manager credentials for Administration.',
          icon: Icons.admin_panel_settings_rounded,
          maxWidth: 440,
          maxHeight: 430,
          onClose: () => Navigator.of(ctx).pop(),
          body: SingleChildScrollView(
            padding: const EdgeInsets.all(20),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  key: const ValueKey('admin-elevate-identifier'),
                  controller: idCtrl,
                  autofocus: true,
                  decoration: const InputDecoration(
                    labelText: 'Manager Email or Mobile *',
                    prefixIcon: Icon(Icons.person_outline_rounded, size: 18),
                  ),
                ),
                const SizedBox(height: 12),
                TextField(
                  key: const ValueKey('admin-elevate-password'),
                  controller: passCtrl,
                  obscureText: true,
                  decoration: const InputDecoration(
                    labelText: 'Password *',
                    prefixIcon: Icon(Icons.lock_outline_rounded, size: 18),
                  ),
                ),
                if (err != null) ...[
                  const SizedBox(height: 10),
                  Container(
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: PosTheme.roseBg,
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(color: PosTheme.roseBorder),
                    ),
                    child: Text(err!, style: const TextStyle(fontSize: 12, color: PosTheme.rose)),
                  ),
                ],
              ],
            ),
          ),
          footer: Row(
            mainAxisAlignment: MainAxisAlignment.end,
            children: [
              TextButton(
                onPressed: busy ? null : () => Navigator.of(ctx).pop(),
                child: const Text('Cancel'),
              ),
              const SizedBox(width: 8),
              ElevatedButton.icon(
                key: const ValueKey('admin-elevate-submit-btn'),
                onPressed: busy
                    ? null
                    : () async {
                        final id = idCtrl.text.trim();
                        final pw = passCtrl.text;
                        if (id.isEmpty || pw.isEmpty) {
                          setModal(() => err = 'Enter both email/mobile and password.');
                          return;
                        }
                        setModal(() {
                          busy = true;
                          err = null;
                        });
                        try {
                          final res = await widget.api.directTokenLogin(
                            identifier: id,
                            password: pw,
                            deviceName: 'POS Manager Elevation',
                            storeId: widget.session.storeId,
                          );
                          final token = (res['token'] ?? '').toString();
                          final userMap = res['user'] is Map
                              ? Map<String, dynamic>.from(res['user'] as Map)
                              : const <String, dynamic>{};
                          if (token.isEmpty) {
                            if (!ctx.mounted) return;
                            setModal(() {
                              busy = false;
                              err = 'Unable to elevate session — no access token returned.';
                            });
                            return;
                          }
                          final user = PosUser.fromJson(userMap);
                          if (ctx.mounted) {
                            Navigator.of(ctx).pop((token: token, user: user));
                          }
                        } catch (e) {
                          if (!ctx.mounted) return;
                          setModal(() {
                            busy = false;
                            err = e.toString();
                          });
                        }
                      },
                icon: busy
                    ? const SizedBox(
                        width: 14,
                        height: 14,
                        child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                      )
                    : const Icon(Icons.lock_open_rounded, size: 16),
                label: Text(busy ? 'Verifying...' : 'Unlock Access'),
              ),
            ],
          ),
        ),
      ),
    );

    idCtrl.dispose();
    passCtrl.dispose();

    if (elevated != null && mounted) {
      setState(() {
        _elevatedApi = PosApiClient(
          baseUrl: widget.session.baseUrl,
          token: elevated.token,
          storeId: widget.session.storeId,
          isPairedTerminal: false,
        );
        _elevatedUser = elevated.user;
      });
      await _loadSubscription();
      if (mounted) {
        _toast('Manager access unlocked for ${elevated.user.name}.');
      }
    }
  }

  void _lockAdminElevation() {
    final prevElevated = _elevatedApi;
    setState(() {
      _elevatedApi = null;
      _elevatedUser = null;
      _subscription = null;
    });
    if (prevElevated != null) {
      // Revoke temporary elevated manager Sanctum token on the backend (`F-36`).
      unawaited(
        prevElevated.logout().catchError((_) {}).whenComplete(prevElevated.close),
      );
    }
    _loadSubscription();
    _toast('Admin access locked back to register scope.');
  }

  void _toast(String msg, {bool error = false}) {
    if (!mounted) return;
    PosToast.show(
      msg,
      tone: error ? PosToastTone.error : PosToastTone.success,
    );
  }

  bool _canAccess(List<String> perms) {
    if (_activeUser.isOwner || _activeUser.permissions.contains('*')) return true;
    return _activeUser.canAny(perms);
  }

  Future<void> _guardedOpen({
    required List<String> requiredPerms,
    required String featureTitle,
    required Future<void> Function() action,
  }) async {
    if (!_canAccess(requiredPerms)) {
      if (widget.session.isPairedTerminal && !_isElevated) {
        await _promptManagerElevation();
        if (!_canAccess(requiredPerms)) return;
      } else {
        _toast('Your role does not have permission to access $featureTitle.', error: true);
        return;
      }
    }
    await action();
  }

  @override
  Widget build(BuildContext context) {
    final dark = PosTheme.isDark(context);
    final rawLogo = dark
        ? (widget.session.tenantDarkLogoUrl ?? widget.session.tenantLogoUrl)
        : widget.session.tenantLogoUrl;
    final logoUrl = resolveMediaUrl(widget.session.baseUrl, rawLogo);

    final planName = extractSubscriptionPlanName(_subscription);
    final planStatus = (_subscription?['status'] ?? '').toString().toUpperCase();
    final billingCycle = (_subscription?['cycle'] ?? _subscription?['billing_cycle'] ?? '')
        .toString()
        .toUpperCase();
    final showElevationBanner =
        (widget.session.isPairedTerminal || _needsElevationForBilling) && !_isElevated;

    return Scaffold(
      backgroundColor: PosTheme.canvasOf(context),
      appBar: AppBar(
        backgroundColor: PosTheme.surfaceOf(context),
        surfaceTintColor: Colors.transparent,
        leading: IconButton(
          icon: const Icon(Icons.arrow_back_rounded),
          onPressed: () => Navigator.of(context).pop(),
        ),
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Administration',
              style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800),
            ),
            Text(
              '${widget.session.storeName} · ${_activeUser.name} (${_activeUser.role.toUpperCase()})',
              style: TextStyle(fontSize: 11.5, color: PosTheme.mutedInkOf(context)),
            ),
          ],
        ),
        actions: [
          if (_isElevated)
            Padding(
              padding: const EdgeInsets.only(right: 12),
              child: ElevatedButton.icon(
                key: const ValueKey('admin-lock-btn'),
                onPressed: _lockAdminElevation,
                icon: const Icon(Icons.lock_rounded, size: 15),
                label: const Text('Lock Admin', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
                style: ElevatedButton.styleFrom(
                  backgroundColor: PosTheme.rose,
                  foregroundColor: Colors.white,
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                ),
              ),
            )
          else if (widget.session.isPairedTerminal)
            Padding(
              padding: const EdgeInsets.only(right: 12),
              child: OutlinedButton.icon(
                key: const ValueKey('admin-unlock-header-btn'),
                onPressed: _promptManagerElevation,
                icon: const Icon(Icons.lock_open_rounded, size: 15, color: PosTheme.accentViolet),
                label: const Text(
                  'Unlock Manager Access',
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w700,
                    color: PosTheme.accentViolet,
                  ),
                ),
              ),
            ),
        ],
      ),
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 1020),
            child: ListView(
              padding: const EdgeInsets.all(20),
              children: [
                // 1. Rich Dark Console Purple Gradient Store Hero Card (Image 6)
                Container(
                  padding: const EdgeInsets.all(22),
                  decoration: BoxDecoration(
                    gradient: const LinearGradient(
                      begin: Alignment.topLeft,
                      end: Alignment.bottomRight,
                      colors: [
                        Color(0xFF311B92),
                        Color(0xFF5B3CF5),
                        Color(0xFF6D28D9),
                      ],
                    ),
                    borderRadius: BorderRadius.circular(22),
                    boxShadow: [
                      BoxShadow(
                        color: PosTheme.heroPurple.withValues(alpha: dark ? 0.35 : 0.22),
                        blurRadius: 24,
                        offset: const Offset(0, 10),
                      ),
                    ],
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Container(
                            width: 56,
                            height: 56,
                            decoration: BoxDecoration(
                              color: Colors.white.withValues(alpha: 0.16),
                              borderRadius: BorderRadius.circular(15),
                              border: Border.all(
                                color: Colors.white.withValues(alpha: 0.28),
                              ),
                            ),
                            clipBehavior: Clip.antiAlias,
                            child: logoUrl != null
                                ? Image.network(
                                    logoUrl,
                                    fit: BoxFit.contain,
                                    errorBuilder: (_, _, _) => const Icon(
                                      Icons.storefront_rounded,
                                      color: Colors.white,
                                      size: 28,
                                    ),
                                  )
                                : const Icon(
                                    Icons.storefront_rounded,
                                    color: Colors.white,
                                    size: 28,
                                  ),
                          ),
                          const SizedBox(width: 16),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  widget.session.tenantName,
                                  style: const TextStyle(
                                    color: Colors.white,
                                    fontSize: 20,
                                    fontWeight: FontWeight.w900,
                                    letterSpacing: -0.4,
                                  ),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  'Branch: ${widget.store?.name ?? widget.session.storeName}'
                                  '${widget.store?.code != null ? ' (${widget.store!.code})' : ''}'
                                  '${widget.session.terminalCode != null ? '  ·  Terminal ${widget.session.terminalCode}' : ''}',
                                  style: TextStyle(
                                    color: Colors.white.withValues(alpha: 0.86),
                                    fontSize: 12.5,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          if (_isElevated)
                            Container(
                              padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 6),
                              decoration: BoxDecoration(
                                color: PosTheme.emerald.withValues(alpha: 0.28),
                                borderRadius: BorderRadius.circular(999),
                                border: Border.all(
                                  color: const Color(0xFF6EE7B7).withValues(alpha: 0.6),
                                ),
                              ),
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  const Icon(Icons.verified_user_rounded, size: 14, color: Colors.white),
                                  const SizedBox(width: 5),
                                  Text(
                                    'Elevated: ${_elevatedUser!.name}',
                                    style: const TextStyle(
                                      color: Colors.white,
                                      fontSize: 11.5,
                                      fontWeight: FontWeight.w700,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                        ],
                      ),
                      const SizedBox(height: 16),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
                        decoration: BoxDecoration(
                          color: Colors.white.withValues(alpha: 0.12),
                          borderRadius: BorderRadius.circular(14),
                          border: Border.all(color: Colors.white.withValues(alpha: 0.22)),
                        ),
                        child: Row(
                          children: [
                            const Icon(Icons.workspace_premium_rounded, color: Color(0xFFFDE68A), size: 19),
                            const SizedBox(width: 10),
                            Expanded(
                              child: _loadingSub
                                  ? const Text(
                                      'Loading subscription plan...',
                                      style: TextStyle(color: Colors.white, fontSize: 12.5),
                                    )
                                  : Text(
                                      planName.isNotEmpty
                                          ? 'Active Subscription: $planName${billingCycle.isNotEmpty ? ' ($billingCycle)' : ''}'
                                          : (_billingFeatureDisabledMessage != null
                                              ? _billingFeatureDisabledMessage!
                                              : (_needsElevationForBilling
                                                  ? 'Subscription & Billing locked on cashier terminal — Unlock Manager Access to view'
                                                  : 'Retail Store Subscription Active')),
                                      style: const TextStyle(
                                        color: Colors.white,
                                        fontSize: 13,
                                        fontWeight: FontWeight.w700,
                                      ),
                                    ),
                            ),
                            if (planStatus.isNotEmpty)
                              Container(
                                padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
                                decoration: BoxDecoration(
                                  color: Colors.white.withValues(alpha: 0.2),
                                  borderRadius: BorderRadius.circular(999),
                                ),
                                child: Text(
                                  planStatus,
                                  style: const TextStyle(
                                    color: Colors.white,
                                    fontSize: 10.5,
                                    fontWeight: FontWeight.w800,
                                  ),
                                ),
                              ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),

                // Q4 = Option A Manager Elevation Banner
                if (showElevationBanner) ...[
                  const SizedBox(height: 14),
                  Container(
                    key: const ValueKey('admin-elevation-banner'),
                    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 13),
                    decoration: BoxDecoration(
                      color: dark ? PosTheme.amber.withValues(alpha: 0.16) : PosTheme.amberBg,
                      borderRadius: BorderRadius.circular(15),
                      border: Border.all(color: PosTheme.amberBorder),
                    ),
                    child: Row(
                      children: [
                        const Icon(Icons.security_rounded, color: PosTheme.amber, size: 22),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                'Cashier Terminal Security Active',
                                style: TextStyle(
                                  fontSize: 13.5,
                                  fontWeight: FontWeight.w800,
                                  color: PosTheme.inkOf(context),
                                ),
                              ),
                              Text(
                                'Billing, Store Hours & Admin settings require Store Owner or Manager sign-in on paired terminals.',
                                style: TextStyle(
                                  fontSize: 11.8,
                                  color: PosTheme.mutedInkOf(context),
                                ),
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(width: 12),
                        ElevatedButton.icon(
                          key: const ValueKey('admin-unlock-banner-btn'),
                          onPressed: _promptManagerElevation,
                          icon: const Icon(Icons.lock_open_rounded, size: 15),
                          label: const Text(
                            'Unlock Manager Access',
                            style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
                          ),
                          style: ElevatedButton.styleFrom(
                            backgroundColor: PosTheme.accentViolet,
                            foregroundColor: Colors.white,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],

                const SizedBox(height: 22),

                // 2. STORE GROUP
                _groupHeader('STORE'),
                const SizedBox(height: 10),
                _twoColumnGrid([
                  _adminTile(
                    icon: Icons.schedule_rounded,
                    iconColor: PosTheme.accentViolet,
                    title: 'Hours & Availability',
                    subtitle: 'Store open/closed toggle & weekly trading schedule',
                    permitted: _canAccess(const ['settings.hours', 'settings.manage']),
                    onTap: () => _guardedOpen(
                      requiredPerms: const ['settings.hours', 'settings.manage'],
                      featureTitle: 'Hours & Availability',
                      action: _openHoursModal,
                    ),
                  ),
                  _adminTile(
                    icon: Icons.credit_card_rounded,
                    iconColor: PosTheme.emerald,
                    title: 'Billing & Subscription',
                    subtitle: 'Active plan, usage limits & tax invoices',
                    permitted: _canAccess(const ['settings.billing', 'settings.manage']),
                    onTap: () => _guardedOpen(
                      requiredPerms: const ['settings.billing', 'settings.manage'],
                      featureTitle: 'Billing & Subscription',
                      action: _openBillingModal,
                    ),
                  ),
                  _adminTile(
                    icon: Icons.local_offer_outlined,
                    iconColor: PosTheme.amber,
                    title: 'Discounts & Coupons',
                    subtitle: 'Manage promo codes, toggle active status & create offers',
                    permitted: _canAccess(const ['coupons.manage', 'marketing.manage', 'pos.sell']),
                    onTap: () => _guardedOpen(
                      requiredPerms: const ['coupons.manage', 'marketing.manage', 'pos.sell'],
                      featureTitle: 'Discounts & Coupons',
                      action: _openCouponsModal,
                    ),
                  ),
                ]),

                const SizedBox(height: 22),

                // 3. CATALOG GROUP
                _groupHeader('CATALOG'),
                const SizedBox(height: 10),
                _twoColumnGrid([
                  _adminTile(
                    icon: Icons.inventory_2_outlined,
                    iconColor: PosTheme.accentViolet,
                    title: 'Products',
                    subtitle: 'Add/edit SKUs, selling prices, barcodes & stock',
                    permitted: _canAccess(const ['catalog.view', 'catalog.manage']),
                    onTap: () => _guardedOpen(
                      requiredPerms: const ['catalog.view', 'catalog.manage'],
                      featureTitle: 'Products',
                      action: () async {
                        await Navigator.of(context).push(
                          MaterialPageRoute<void>(
                            builder: (ctx) => ProductsManagementSheet(
                              api: _activeApi,
                              session: _activeSession,
                              items: widget.catalog,
                              categories: widget.categories,
                              brands: widget.brands,
                              units: widget.units,
                              asFullScreen: true,
                              onBackToWorkspaces: () => Navigator.of(ctx).pop(),
                              onCatalogUpdated: widget.onCatalogUpdated,
                            ),
                          ),
                        );
                      },
                    ),
                  ),
                  _adminTile(
                    icon: Icons.access_time_filled_rounded,
                    iconColor: PosTheme.sky,
                    title: 'Time Slots',
                    subtitle: 'POS category selling windows & delivery slot schedules',
                    permitted: _canAccess(const [
                      'catalog.time_slots',
                      'settings.hours',
                      'catalog.view',
                      'pos.sell',
                    ]),
                    onTap: () => _guardedOpen(
                      requiredPerms: const [
                        'catalog.time_slots',
                        'settings.hours',
                        'catalog.view',
                        'pos.sell',
                      ],
                      featureTitle: 'Time Slots',
                      action: _openTimeSlotsModal,
                    ),
                  ),
                  _adminTile(
                    icon: Icons.auto_awesome_rounded,
                    iconColor: PosTheme.emerald,
                    title: 'Popular & Cross-Sell',
                    subtitle: 'Recommendation rules & checkout upsell toggles',
                    permitted: _canAccess(const [
                      'catalog.manage',
                      'storefront.manage',
                      'catalog.view',
                      'pos.sell',
                    ]),
                    onTap: () => _guardedOpen(
                      requiredPerms: const [
                        'catalog.manage',
                        'storefront.manage',
                        'catalog.view',
                        'pos.sell',
                      ],
                      featureTitle: 'Popular & Cross-Sell',
                      action: _openRecommendationsModal,
                    ),
                  ),
                ]),

                const SizedBox(height: 22),

                // 4. OPERATIONS GROUP
                _groupHeader('OPERATIONS'),
                const SizedBox(height: 10),
                _twoColumnGrid([
                  _adminTile(
                    icon: Icons.receipt_long_rounded,
                    iconColor: PosTheme.accentViolet,
                    title: _activeSession.isFeatureEnabled('orders.returns')
                        ? 'Orders & Returns'
                        : 'Orders',
                    subtitle: _activeSession.isFeatureEnabled('orders.returns')
                        ? 'Counter bills, online orders, voids & credit notes'
                        : 'Counter bills, online orders & voids',
                    permitted: _canAccess(const ['orders.view', 'orders.manage', 'pos.sell']),
                    onTap: () => _guardedOpen(
                      requiredPerms: const ['orders.view', 'orders.manage', 'pos.sell'],
                      featureTitle: _activeSession.isFeatureEnabled('orders.returns')
                          ? 'Orders & Returns'
                          : 'Orders',
                      action: () => showPosOrdersDrawer(
                        context: context,
                        api: _activeApi,
                        session: _activeSession,
                        printerConfig: widget.printerConfig,
                        store: widget.store,
                        heldCarts: widget.heldCarts,
                        offlineQueue: widget.offlineQueue,
                        onResumeHeldCart: widget.onResumeHeldCart ?? (_) {},
                        onDeleteHeldCart: widget.onDeleteHeldCart ?? (_) {},
                        onRetryOfflineSync: widget.onRetryOfflineSync,
                        onOrdersMutated: () {},
                      ),
                    ),
                  ),
                  _adminTile(
                    icon: Icons.bar_chart_rounded,
                    iconColor: PosTheme.sky,
                    title: 'Reports & Analytics',
                    subtitle: _activeUser.can('reports.view')
                        ? 'All 18 sales, P&L, stock, expiry, GST, Tally & AI reports'
                        : 'Sales summary, GST slabs, Shift X/Z & thermal reports',
                    permitted: _canAccess(const ['reports.view', 'pos.shift', 'pos.sell']),
                    onTap: () => _guardedOpen(
                      requiredPerms: const ['reports.view', 'pos.shift', 'pos.sell'],
                      featureTitle: 'Reports',
                      action: () {
                        if (_activeUser.can('reports.view')) {
                          return Navigator.of(context).push(
                            MaterialPageRoute<void>(
                              builder: (ctx) => PosReportsHubScreen(
                                api: _activeApi,
                                session: _activeSession,
                                printerConfig: widget.printerConfig,
                                asFullScreen: true,
                                onBackToWorkspaces: () => Navigator.of(ctx).pop(),
                              ),
                            ),
                          );
                        }
                        return PosModal.show<void>(
                          context: context,
                          builder: (_) => PrintReportModal(
                            api: _activeApi,
                            session: _activeSession,
                            printerConfig: widget.printerConfig,
                          ),
                        );
                      },
                    ),
                  ),
                  _adminTile(
                    icon: Icons.people_alt_outlined,
                    iconColor: PosTheme.amber,
                    title: 'Customers',
                    subtitle: 'Customer directory & loyalty points',
                    permitted: _canAccess(const ['customers.view', 'pos.sell']),
                    onTap: () => _guardedOpen(
                      requiredPerms: const ['customers.view', 'pos.sell'],
                      featureTitle: 'Customers',
                      action: _openCustomersModal,
                    ),
                  ),
                ]),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _groupHeader(String label) {
    return Text(
      label,
      style: TextStyle(
        fontSize: 11,
        fontWeight: FontWeight.w800,
        letterSpacing: 1.0,
        color: PosTheme.mutedInkOf(context),
      ),
    );
  }

  Widget _twoColumnGrid(List<Widget> children) {
    return LayoutBuilder(
      builder: (ctx, box) {
        final cols = box.maxWidth >= 560 ? 2 : 1;
        return GridView.count(
          shrinkWrap: true,
          physics: const NeverScrollableScrollPhysics(),
          crossAxisCount: cols,
          crossAxisSpacing: 12,
          mainAxisSpacing: 12,
          mainAxisExtent: 86,
          children: children,
        );
      },
    );
  }

  Widget _adminTile({
    required IconData icon,
    required Color iconColor,
    required String title,
    required String subtitle,
    required bool permitted,
    required VoidCallback onTap,
  }) {
    final dark = PosTheme.isDark(context);
    return Material(
      color: PosTheme.surfaceOf(context),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: BorderSide(color: PosTheme.borderOf(context)),
      ),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 15, vertical: 13),
          child: Row(
            children: [
              Container(
                width: 44,
                height: 44,
                decoration: BoxDecoration(
                  color: iconColor.withValues(alpha: dark ? 0.2 : 0.12),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Icon(icon, color: iconColor, size: 22),
              ),
              const SizedBox(width: 13),
              Expanded(
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Flexible(
                          child: Text(
                            title,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.w800,
                              color: PosTheme.inkOf(context),
                            ),
                          ),
                        ),
                        if (!permitted) ...[
                          const SizedBox(width: 6),
                          Icon(
                            Icons.lock_outline_rounded,
                            size: 13,
                            color: PosTheme.mutedInkOf(context),
                          ),
                        ],
                      ],
                    ),
                    const SizedBox(height: 2),
                    Text(
                      subtitle,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 11.5,
                        color: PosTheme.mutedInkOf(context),
                        height: 1.25,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Icon(
                Icons.chevron_right_rounded,
                size: 20,
                color: PosTheme.mutedInkOf(context),
              ),
            ],
          ),
        ),
      ),
    );
  }

  // ==================== LIVE RETAIL ADMIN MODALS ====================

  Future<void> _openHoursModal() async {
    await PosModal.show<void>(
      context: context,
      builder: (_) => _StoreHoursModal(
        api: _activeApi,
        storeId: widget.session.storeId,
        storeName: widget.session.storeName,
      ),
    );
  }

  Future<void> _openBillingModal() async {
    await PosModal.show<void>(
      context: context,
      builder: (_) => _BillingSubscriptionModal(api: _activeApi),
    );
  }

  Future<void> _openCouponsModal() async {
    await PosModal.show<void>(
      context: context,
      builder: (_) => _CouponsAdminModal(
        api: _activeApi,
        canManage: _canAccess(const ['coupons.manage']),
      ),
    );
  }

  Future<void> _openTimeSlotsModal() async {
    await PosModal.show<void>(
      context: context,
      builder: (_) => _TimeSlotsAdminModal(
        api: _activeApi,
        canManage: _canAccess(const ['catalog.time_slots', 'settings.hours']),
      ),
    );
  }

  Future<void> _openRecommendationsModal() async {
    await PosModal.show<void>(
      context: context,
      builder: (_) => _RecommendationRulesAdminModal(
        api: _activeApi,
        storeId: widget.session.storeId,
        canManage: _canAccess(const ['catalog.manage', 'storefront.manage']),
      ),
    );
  }

  Future<void> _openCustomersModal() async {
    await PosModal.show<void>(
      context: context,
      builder: (_) => _CustomersAdminModal(api: _activeApi),
    );
  }
}

Widget _buildAdminErrorNotice(
  BuildContext context,
  String message, {
  bool isFeatureDisabled = false,
}) {
  final accent = isFeatureDisabled ? PosTheme.amber : PosTheme.rose;
  final bg = isFeatureDisabled ? PosTheme.amberBgOf(context) : PosTheme.roseBgOf(context);
  final border = isFeatureDisabled ? PosTheme.amberBorderOf(context) : PosTheme.roseBorderOf(context);
  return Container(
    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
    decoration: BoxDecoration(
      color: bg,
      borderRadius: BorderRadius.circular(11),
      border: Border.all(color: border),
    ),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Icon(
          isFeatureDisabled ? Icons.block_rounded : Icons.error_outline_rounded,
          size: 16,
          color: accent,
        ),
        const SizedBox(width: 8),
        Expanded(
          child: Text(
            message,
            style: TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w600,
              color: accent,
            ),
          ),
        ),
      ],
    ),
  );
}

// ==================== 1. HOURS & AVAILABILITY MODAL ====================

class _StoreHoursModal extends StatefulWidget {
  final PosApiClient api;
  final String storeId;
  final String storeName;

  const _StoreHoursModal({
    required this.api,
    required this.storeId,
    required this.storeName,
  });

  @override
  State<_StoreHoursModal> createState() => _StoreHoursModalState();
}

class _StoreHoursModalState extends State<_StoreHoursModal> {
  bool _loading = true;
  bool _saving = false;
  bool _isOpen = true;
  bool _enforceSchedule = false;
  final _openCtrl = TextEditingController(text: '09:00');
  final _closeCtrl = TextEditingController(text: '21:00');
  Map<String, dynamic> _weeklySchedule = {};
  String? _error;
  bool _featureDisabled = false;
  String? _notice;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _openCtrl.dispose();
    _closeCtrl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
      _featureDisabled = false;
    });
    try {
      final data = await widget.api.fetchStoreHours(widget.storeId);
      if (mounted) {
        setState(() {
          _isOpen = data['is_open'] != false;
          _enforceSchedule = data['enforce_weekly_schedule'] == true;
          _openCtrl.text = (data['open'] ?? '09:00').toString();
          _closeCtrl.text = (data['close'] ?? '21:00').toString();
          if (data['weekly_schedule'] is Map) {
            _weeklySchedule = Map<String, dynamic>.from(data['weekly_schedule'] as Map);
          }
          _loading = false;
        });
      }
    } on PosApiException catch (e) {
      if (mounted) {
        setState(() {
          _loading = false;
          _featureDisabled = e.isFeatureDisabled;
          _error = e.cashierDisplayMessage;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _loading = false;
          _error = e.toString();
        });
      }
    }
  }

  Future<void> _save() async {
    setState(() {
      _saving = true;
      _error = null;
      _notice = null;
    });
    try {
      final payload = <String, dynamic>{
        'is_open': _isOpen,
        'enforce_weekly_schedule': _enforceSchedule,
        if (_weeklySchedule.isNotEmpty) 'weekly_schedule': _weeklySchedule,
      };
      await widget.api.updateStoreHours(widget.storeId, payload);
      if (_weeklySchedule.isEmpty &&
          RegExp(r'^\d{2}:\d{2}$').hasMatch(_openCtrl.text.trim()) &&
          RegExp(r'^\d{2}:\d{2}$').hasMatch(_closeCtrl.text.trim())) {
        await widget.api.updateStoreHours(widget.storeId, {
          'open': _openCtrl.text.trim(),
          'close': _closeCtrl.text.trim(),
        });
      }
      if (mounted) {
        setState(() {
          _saving = false;
          _notice = 'Store hours & availability updated.';
        });
      }
    } on PosApiException catch (e) {
      if (mounted) {
        setState(() {
          _saving = false;
          _featureDisabled = e.isFeatureDisabled;
          _error = e.cashierDisplayMessage;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _saving = false;
          _error = e.toString();
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return PosGradientModal(
      eyebrow: 'STORE AVAILABILITY',
      title: 'Hours & Availability',
      subtitle: widget.storeName,
      icon: Icons.schedule_rounded,
      maxWidth: 520,
      maxHeight: 620,
      body: _loading
          ? const Padding(
              padding: EdgeInsets.all(42),
              child: Center(child: CircularProgressIndicator()),
            )
          : SingleChildScrollView(
              padding: const EdgeInsets.all(18),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  SwitchListTile(
                    contentPadding: EdgeInsets.zero,
                    title: const Text(
                      'Store accepting orders (Open)',
                      style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w700),
                    ),
                    subtitle: const Text(
                      'Toggle off to pause online storefront ordering immediately.',
                      style: TextStyle(fontSize: 11.5),
                    ),
                    value: _isOpen,
                    activeThumbColor: PosTheme.accentViolet,
                    onChanged: (v) => setState(() => _isOpen = v),
                  ),
                  SwitchListTile(
                    contentPadding: EdgeInsets.zero,
                    title: const Text(
                      'Enforce weekly schedule',
                      style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w700),
                    ),
                    subtitle: const Text(
                      'Automatically close storefront outside configured opening hours.',
                      style: TextStyle(fontSize: 11.5),
                    ),
                    value: _enforceSchedule,
                    activeThumbColor: PosTheme.accentViolet,
                    onChanged: (v) => setState(() => _enforceSchedule = v),
                  ),
                  const SizedBox(height: 10),
                  if (_weeklySchedule.isEmpty)
                    Row(
                      children: [
                        Expanded(
                          child: TextField(
                            controller: _openCtrl,
                            decoration: const InputDecoration(
                              labelText: 'Open Time (HH:mm)',
                              isDense: true,
                            ),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: TextField(
                            controller: _closeCtrl,
                            decoration: const InputDecoration(
                              labelText: 'Close Time (HH:mm)',
                              isDense: true,
                            ),
                          ),
                        ),
                      ],
                    )
                  else
                    ..._weeklySchedule.entries.map((e) {
                      final dayMap = e.value is Map
                          ? Map<String, dynamic>.from(e.value as Map)
                          : <String, dynamic>{};
                      final enabled = dayMap['enabled'] != false;
                      final shifts = (dayMap['shifts'] as List? ?? const [])
                          .whereType<Map>()
                          .map((s) => '${s['open'] ?? '09:00'}–${s['close'] ?? '21:00'}')
                          .join(', ');
                      return Container(
                        margin: const EdgeInsets.only(bottom: 7),
                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                        decoration: BoxDecoration(
                          color: PosTheme.mutedSurfaceOf(context),
                          borderRadius: BorderRadius.circular(11),
                          border: Border.all(color: PosTheme.borderOf(context)),
                        ),
                        child: Row(
                          children: [
                            SizedBox(
                              width: 90,
                              child: Text(
                                e.key.toUpperCase(),
                                style: const TextStyle(
                                  fontSize: 12,
                                  fontWeight: FontWeight.w800,
                                ),
                              ),
                            ),
                            Expanded(
                              child: Text(
                                enabled
                                    ? (shifts.isNotEmpty ? shifts : '09:00–21:00')
                                    : 'Closed',
                                style: TextStyle(
                                  fontSize: 12,
                                  color: PosTheme.mutedInkOf(context),
                                ),
                              ),
                            ),
                            Switch(
                              value: enabled,
                              activeThumbColor: PosTheme.accentViolet,
                              onChanged: (v) {
                                setState(() {
                                  dayMap['enabled'] = v;
                                  _weeklySchedule[e.key] = dayMap;
                                });
                              },
                            ),
                          ],
                        ),
                      );
                    }),
                  if (_error != null) ...[
                    const SizedBox(height: 10),
                    _buildAdminErrorNotice(
                      context,
                      _error!,
                      isFeatureDisabled: _featureDisabled,
                    ),
                  ],
                  if (_notice != null) ...[
                    const SizedBox(height: 10),
                    Text(_notice!, style: const TextStyle(fontSize: 12, color: PosTheme.emerald, fontWeight: FontWeight.w700)),
                  ],
                ],
              ),
            ),
      footer: Row(
        mainAxisAlignment: MainAxisAlignment.end,
        children: [
          TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('Close')),
          const SizedBox(width: 8),
          ElevatedButton(
            onPressed: _saving ? null : _save,
            child: Text(_saving ? 'Saving...' : 'Save Hours'),
          ),
        ],
      ),
    );
  }
}

// ==================== 2. BILLING & SUBSCRIPTION MODAL ====================

class _BillingSubscriptionModal extends StatefulWidget {
  final PosApiClient api;
  const _BillingSubscriptionModal({required this.api});

  @override
  State<_BillingSubscriptionModal> createState() => _BillingSubscriptionModalState();
}

class _BillingSubscriptionModalState extends State<_BillingSubscriptionModal> {
  bool _loading = true;
  Map<String, dynamic>? _sub;
  List<Map<String, dynamic>> _usage = const [];
  List<Map<String, dynamic>> _invoices = const [];
  String? _error;
  bool _featureDisabled = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
      _featureDisabled = false;
    });
    try {
      final results = await Future.wait<dynamic>([
        widget.api.fetchSubscription(),
        widget.api.fetchBillingUsage().catchError((_) => const <Map<String, dynamic>>[]),
        widget.api.fetchBillingInvoices().catchError((_) => const <Map<String, dynamic>>[]),
      ]);
      if (mounted) {
        setState(() {
          _sub = results[0] as Map<String, dynamic>;
          _usage = results[1] as List<Map<String, dynamic>>;
          _invoices = results[2] as List<Map<String, dynamic>>;
          _loading = false;
        });
      }
    } on PosApiException catch (e) {
      if (mounted) {
        setState(() {
          _loading = false;
          _featureDisabled = e.isFeatureDisabled;
          _error = e.cashierDisplayMessage;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _loading = false;
          _error = e.toString();
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return PosGradientModal(
      eyebrow: 'SAAS BILLING',
      title: 'Billing & Subscription',
      subtitle: 'Live subscription status, usage meters & invoices',
      icon: Icons.workspace_premium_rounded,
      maxWidth: 580,
      maxHeight: 680,
      body: _loading
          ? const Padding(
              padding: EdgeInsets.all(42),
              child: Center(child: CircularProgressIndicator()),
            )
          : _error != null
              ? Padding(
                  padding: const EdgeInsets.all(20),
                  child: _buildAdminErrorNotice(
                    context,
                    _error!,
                    isFeatureDisabled: _featureDisabled,
                  ),
                )
              : SingleChildScrollView(
                  padding: const EdgeInsets.all(18),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (_sub != null)
                        Container(
                          padding: const EdgeInsets.all(14),
                          decoration: BoxDecoration(
                            gradient: PosTheme.drawerHeaderGradient,
                            borderRadius: BorderRadius.circular(14),
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                extractSubscriptionPlanName(_sub).isNotEmpty
                                    ? extractSubscriptionPlanName(_sub)
                                    : 'Active Plan',
                                style: const TextStyle(
                                  color: Colors.white,
                                  fontSize: 17,
                                  fontWeight: FontWeight.w800,
                                ),
                              ),
                              const SizedBox(height: 4),
                              Text(
                                'Status: ${(_sub!['status'] ?? 'active').toString().toUpperCase()}'
                                '${_sub!['current_period_end'] != null ? '  ·  Renews ${PosFormat.timeShort(_sub!['current_period_end'].toString())}' : ''}',
                                style: TextStyle(
                                  color: Colors.white.withValues(alpha: 0.88),
                                  fontSize: 12,
                                ),
                              ),
                            ],
                          ),
                        ),
                      if (_usage.isNotEmpty) ...[
                        const SizedBox(height: 16),
                        Text(
                          'PLAN USAGE',
                          style: TextStyle(
                            fontSize: 10.5,
                            fontWeight: FontWeight.w800,
                            letterSpacing: 0.8,
                            color: PosTheme.mutedInkOf(context),
                          ),
                        ),
                        const SizedBox(height: 8),
                        ..._usage.map((u) {
                          final label = (u['label'] ?? u['key'] ?? 'Meter').toString();
                          final used = _safeInt(u['used']) ?? 0;
                          final limit = _safeInt(u['limit']);
                          final pct = (limit != null && limit > 0)
                              ? (used / limit).clamp(0.0, 1.0)
                              : 0.0;
                          return Container(
                            margin: const EdgeInsets.only(bottom: 8),
                            padding: const EdgeInsets.all(11),
                            decoration: BoxDecoration(
                              color: PosTheme.mutedSurfaceOf(context),
                              borderRadius: BorderRadius.circular(12),
                              border: Border.all(color: PosTheme.borderOf(context)),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  children: [
                                    Expanded(
                                      child: Text(
                                        label,
                                        style: const TextStyle(
                                          fontSize: 12.5,
                                          fontWeight: FontWeight.w700,
                                        ),
                                      ),
                                    ),
                                    Text(
                                      limit != null && limit > 0
                                          ? '$used / $limit'
                                          : '$used / Unlimited',
                                      style: const TextStyle(
                                        fontSize: 12,
                                        fontWeight: FontWeight.w800,
                                        color: PosTheme.accentViolet,
                                      ),
                                    ),
                                  ],
                                ),
                                if (limit != null && limit > 0) ...[
                                  const SizedBox(height: 6),
                                  LinearProgressIndicator(
                                    value: pct,
                                    color: pct >= 0.9 ? PosTheme.rose : PosTheme.accentViolet,
                                    minHeight: 5,
                                    borderRadius: BorderRadius.circular(999),
                                  ),
                                ],
                              ],
                            ),
                          );
                        }),
                      ],
                      if (_invoices.isNotEmpty) ...[
                        const SizedBox(height: 16),
                        Text(
                          'RECENT INVOICES (${_invoices.length})',
                          style: TextStyle(
                            fontSize: 10.5,
                            fontWeight: FontWeight.w800,
                            letterSpacing: 0.8,
                            color: PosTheme.mutedInkOf(context),
                          ),
                        ),
                        const SizedBox(height: 8),
                        ..._invoices.take(8).map((inv) {
                          final numStr = (inv['number'] ?? inv['id'] ?? 'Invoice').toString();
                          final amt = _safeInt(inv['total_paise']) ??
                              _safeInt(inv['amount_paise']) ??
                              0;
                          final st = (inv['status'] ?? 'open').toString().toUpperCase();
                          return ListTile(
                            dense: true,
                            contentPadding: const EdgeInsets.symmetric(horizontal: 4),
                            title: Text(
                              numStr,
                              style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700),
                            ),
                            subtitle: Text(
                              PosFormat.timeShort(inv['period_start']?.toString()),
                              style: const TextStyle(fontSize: 11),
                            ),
                            trailing: Column(
                              mainAxisAlignment: MainAxisAlignment.center,
                              crossAxisAlignment: CrossAxisAlignment.end,
                              children: [
                                Text(
                                  PosFormat.inr(amt),
                                  style: const TextStyle(
                                    fontSize: 12.5,
                                    fontWeight: FontWeight.w800,
                                  ),
                                ),
                                Text(
                                  st,
                                  style: TextStyle(
                                    fontSize: 10,
                                    fontWeight: FontWeight.w800,
                                    color: st == 'PAID' ? PosTheme.emerald : PosTheme.amber,
                                  ),
                                ),
                              ],
                            ),
                          );
                        }),
                      ],
                    ],
                  ),
                ),
      footer: Row(
        mainAxisAlignment: MainAxisAlignment.end,
        children: [
          ElevatedButton(onPressed: () => Navigator.of(context).pop(), child: const Text('Close')),
        ],
      ),
    );
  }
}

// ==================== 3. DISCOUNTS & COUPONS MODAL ====================

class _CouponsAdminModal extends StatefulWidget {
  final PosApiClient api;
  final bool canManage;
  const _CouponsAdminModal({required this.api, required this.canManage});

  @override
  State<_CouponsAdminModal> createState() => _CouponsAdminModalState();
}

class _CouponsAdminModalState extends State<_CouponsAdminModal> {
  bool _loading = true;
  List<Map<String, dynamic>> _coupons = const [];
  String? _error;
  bool _featureDisabled = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
      _featureDisabled = false;
    });
    try {
      final list = await widget.api.fetchCoupons();
      if (mounted) {
        setState(() {
          _coupons = list;
          _loading = false;
        });
      }
    } on PosApiException catch (e) {
      if (mounted) {
        setState(() {
          _loading = false;
          _featureDisabled = e.isFeatureDisabled;
          _error = e.cashierDisplayMessage;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _loading = false;
          _error = e.toString();
        });
      }
    }
  }

  Future<void> _toggle(String id) async {
    try {
      await widget.api.toggleCoupon(id);
      await _load();
    } on PosApiException catch (e) {
      if (mounted) {
        setState(() {
          _featureDisabled = e.isFeatureDisabled;
          _error = e.cashierDisplayMessage;
        });
      }
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    }
  }

  Future<void> _createDialog() async {
    final codeCtrl = TextEditingController();
    final valCtrl = TextEditingController(text: '10');
    final descCtrl = TextEditingController();
    var kind = 'percent';

    final ok = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModal) => PosGradientModal(
          eyebrow: 'NEW PROMO CODE',
          title: 'Create Coupon',
          icon: Icons.local_offer_outlined,
          maxWidth: 420,
          maxHeight: 420,
          onClose: () => Navigator.of(ctx).pop(false),
          body: Padding(
            padding: const EdgeInsets.all(18),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  controller: codeCtrl,
                  textCapitalization: TextCapitalization.characters,
                  decoration: const InputDecoration(labelText: 'Coupon Code * (e.g. SAVE10)'),
                ),
                const SizedBox(height: 10),
                Row(
                  children: [
                    Expanded(
                      child: DropdownButtonFormField<String>(
                        initialValue: kind,
                        dropdownColor: PosTheme.surfaceOf(ctx),
                        borderRadius: BorderRadius.circular(12),
                        decoration: const InputDecoration(labelText: 'Type', isDense: true),
                        items: const [
                          DropdownMenuItem(value: 'percent', child: Text('Percent (%)')),
                          DropdownMenuItem(value: 'fixed', child: Text('Flat (₹)')),
                        ],
                        onChanged: (v) => setModal(() => kind = v ?? 'percent'),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: TextField(
                        controller: valCtrl,
                        keyboardType: TextInputType.number,
                        decoration: InputDecoration(
                          labelText: kind == 'percent' ? 'Percent (1-100)' : 'Amount (₹)',
                          isDense: true,
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: descCtrl,
                  decoration: const InputDecoration(labelText: 'Description (Optional)', isDense: true),
                ),
              ],
            ),
          ),
          footer: Row(
            mainAxisAlignment: MainAxisAlignment.end,
            children: [
              TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('Cancel')),
              const SizedBox(width: 8),
              ElevatedButton(onPressed: () => Navigator.of(ctx).pop(true), child: const Text('Create')),
            ],
          ),
        ),
      ),
    );

    if (ok == true) {
      final code = codeCtrl.text.trim().toUpperCase();
      final val = int.tryParse(valCtrl.text.trim()) ?? 0;
      if (code.isNotEmpty && val > 0) {
        try {
          await widget.api.createCoupon({
            'code': code,
            'kind': kind,
            'value': val,
            if (descCtrl.text.trim().isNotEmpty) 'description': descCtrl.text.trim(),
          });
          await _load();
        } on PosApiException catch (e) {
          if (mounted) {
            setState(() {
              _featureDisabled = e.isFeatureDisabled;
              _error = e.cashierDisplayMessage;
            });
          }
        } catch (e) {
          if (mounted) setState(() => _error = e.toString());
        }
      }
    }
    codeCtrl.dispose();
    valCtrl.dispose();
    descCtrl.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return PosGradientModal(
      eyebrow: 'PROMOTIONS',
      title: 'Discounts & Coupons',
      subtitle: '${_coupons.length} store coupon(s)',
      icon: Icons.local_offer_outlined,
      headerAction: widget.canManage
          ? PosGradientModal.headerPillButton(
              icon: Icons.add_rounded,
              label: 'New Coupon',
              onTap: _createDialog,
            )
          : null,
      maxWidth: 560,
      maxHeight: 650,
      body: _loading
          ? const Padding(
              padding: EdgeInsets.all(42),
              child: Center(child: CircularProgressIndicator()),
            )
          : ListView(
              padding: const EdgeInsets.all(16),
              children: [
                if (_error != null)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 10),
                    child: _buildAdminErrorNotice(
                      context,
                      _error!,
                      isFeatureDisabled: _featureDisabled,
                    ),
                  ),
                if (_coupons.isEmpty)
                  const Padding(
                    padding: EdgeInsets.symmetric(vertical: 32),
                    child: Center(child: Text('No coupons configured yet.')),
                  )
                else
                  ..._coupons.map((c) {
                    final active = (c['status'] ?? '').toString() == 'active';
                    final kind = (c['kind'] ?? 'percent').toString();
                    final val = _safeInt(c['value']) ?? 0;
                    final badge = kind == 'percent' ? '$val% OFF' : '₹$val OFF';
                    return Container(
                      margin: const EdgeInsets.only(bottom: 8),
                      padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 10),
                      decoration: BoxDecoration(
                        color: PosTheme.surfaceOf(context),
                        borderRadius: BorderRadius.circular(13),
                        border: Border.all(color: PosTheme.borderOf(context)),
                      ),
                      child: Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  children: [
                                    Text(
                                      (c['code'] ?? '').toString(),
                                      style: const TextStyle(
                                        fontSize: 13.5,
                                        fontWeight: FontWeight.w800,
                                        fontFamily: 'monospace',
                                      ),
                                    ),
                                    const SizedBox(width: 8),
                                    Container(
                                      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                                      decoration: BoxDecoration(
                                        color: PosTheme.accentFaint,
                                        borderRadius: BorderRadius.circular(999),
                                      ),
                                      child: Text(
                                        badge,
                                        style: const TextStyle(
                                          fontSize: 10,
                                          fontWeight: FontWeight.w800,
                                          color: PosTheme.accentViolet,
                                        ),
                                      ),
                                    ),
                                  ],
                                ),
                                Text(
                                  'Used ${c['redeemed_count'] ?? 0}x${c['description'] != null ? ' · ${c['description']}' : ''}',
                                  style: TextStyle(fontSize: 11.5, color: PosTheme.mutedInkOf(context)),
                                ),
                              ],
                            ),
                          ),
                          Switch(
                            value: active,
                            activeThumbColor: PosTheme.accentViolet,
                            onChanged: widget.canManage
                                ? (_) => _toggle((c['id'] ?? '').toString())
                                : null,
                          ),
                        ],
                      ),
                    );
                  }),
              ],
            ),
    );
  }
}

// ==================== 4. TIME SLOTS MODAL ====================

class _TimeSlotsAdminModal extends StatefulWidget {
  final PosApiClient api;
  final bool canManage;
  const _TimeSlotsAdminModal({required this.api, required this.canManage});

  @override
  State<_TimeSlotsAdminModal> createState() => _TimeSlotsAdminModalState();
}

class _TimeSlotsAdminModalState extends State<_TimeSlotsAdminModal> {
  bool _loading = true;
  List<Map<String, dynamic>> _slots = const [];
  String? _error;
  bool _featureDisabled = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
      _featureDisabled = false;
    });
    try {
      final list = await widget.api.fetchTimeSlots();
      if (mounted) {
        setState(() {
          _slots = list;
          _loading = false;
        });
      }
    } on PosApiException catch (e) {
      if (mounted) {
        setState(() {
          _loading = false;
          _featureDisabled = e.isFeatureDisabled;
          _error = e.cashierDisplayMessage;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _loading = false;
          _error = e.toString();
        });
      }
    }
  }

  Future<void> _toggleSlot(String id, bool nextActive) async {
    try {
      await widget.api.updateTimeSlot(id, {'is_active': nextActive});
      await _load();
    } on PosApiException catch (e) {
      if (mounted) {
        setState(() {
          _featureDisabled = e.isFeatureDisabled;
          _error = e.cashierDisplayMessage;
        });
      }
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    }
  }

  @override
  Widget build(BuildContext context) {
    return PosGradientModal(
      eyebrow: 'CATALOG WINDOWS',
      title: 'Time Slots',
      subtitle: '${_slots.length} configured slot(s)',
      icon: Icons.access_time_filled_rounded,
      maxWidth: 540,
      maxHeight: 620,
      body: _loading
          ? const Padding(
              padding: EdgeInsets.all(42),
              child: Center(child: CircularProgressIndicator()),
            )
          : ListView(
              padding: const EdgeInsets.all(16),
              children: [
                if (_error != null)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 10),
                    child: _buildAdminErrorNotice(
                      context,
                      _error!,
                      isFeatureDisabled: _featureDisabled,
                    ),
                  ),
                if (_slots.isEmpty)
                  const Padding(
                    padding: EdgeInsets.symmetric(vertical: 32),
                    child: Center(child: Text('No catalog time slots configured.')),
                  )
                else
                  ..._slots.map((s) {
                    final active = s['is_active'] != false;
                    final availableNow = s['is_available_now'] == true;
                    return Container(
                      margin: const EdgeInsets.only(bottom: 8),
                      padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 10),
                      decoration: BoxDecoration(
                        color: PosTheme.surfaceOf(context),
                        borderRadius: BorderRadius.circular(13),
                        border: Border.all(color: PosTheme.borderOf(context)),
                      ),
                      child: Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  children: [
                                    Text(
                                      (s['name'] ?? 'Time Slot').toString(),
                                      style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w800),
                                    ),
                                    const SizedBox(width: 8),
                                    if (availableNow)
                                      Container(
                                        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1.5),
                                        decoration: BoxDecoration(
                                          color: PosTheme.emeraldBg,
                                          borderRadius: BorderRadius.circular(999),
                                        ),
                                        child: const Text(
                                          'LIVE NOW',
                                          style: TextStyle(
                                            fontSize: 9.5,
                                            fontWeight: FontWeight.w800,
                                            color: PosTheme.emerald,
                                          ),
                                        ),
                                      ),
                                  ],
                                ),
                                Text(
                                  '${s['start_time'] ?? '--'} – ${s['end_time'] ?? '--'} · ${s['linked_items_count'] ?? 0} linked item(s)',
                                  style: TextStyle(fontSize: 11.5, color: PosTheme.mutedInkOf(context)),
                                ),
                              ],
                            ),
                          ),
                          Switch(
                            value: active,
                            activeThumbColor: PosTheme.accentViolet,
                            onChanged: widget.canManage
                                ? (v) => _toggleSlot((s['id'] ?? '').toString(), v)
                                : null,
                          ),
                        ],
                      ),
                    );
                  }),
              ],
            ),
    );
  }
}

// ==================== 5. POPULAR & CROSS-SELL RULES MODAL ====================

class _RecommendationRulesAdminModal extends StatefulWidget {
  final PosApiClient api;
  final String storeId;
  final bool canManage;
  const _RecommendationRulesAdminModal({
    required this.api,
    required this.storeId,
    required this.canManage,
  });

  @override
  State<_RecommendationRulesAdminModal> createState() =>
      _RecommendationRulesAdminModalState();
}

class _RecommendationRulesAdminModalState
    extends State<_RecommendationRulesAdminModal> {
  bool _loading = true;
  List<Map<String, dynamic>> _rules = const [];
  String? _error;
  bool _featureDisabled = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
      _featureDisabled = false;
    });
    try {
      final res = await widget.api.fetchRecommendationRules(widget.storeId);
      final raw = res['rules'];
      final list = raw is List
          ? raw.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList()
          : const <Map<String, dynamic>>[];
      if (mounted) {
        setState(() {
          _rules = list;
          _loading = false;
        });
      }
    } on PosApiException catch (e) {
      if (mounted) {
        setState(() {
          _loading = false;
          _featureDisabled = e.isFeatureDisabled;
          _error = e.cashierDisplayMessage;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _loading = false;
          _error = e.toString();
        });
      }
    }
  }

  Future<void> _toggle(String ruleId) async {
    try {
      await widget.api.toggleRecommendationRule(widget.storeId, ruleId);
      await _load();
    } on PosApiException catch (e) {
      if (mounted) {
        setState(() {
          _featureDisabled = e.isFeatureDisabled;
          _error = e.cashierDisplayMessage;
        });
      }
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    }
  }

  @override
  Widget build(BuildContext context) {
    return PosGradientModal(
      eyebrow: 'MERCHANDISING',
      title: 'Popular & Cross-Sell',
      subtitle: '${_rules.length} recommendation rule(s)',
      icon: Icons.auto_awesome_rounded,
      maxWidth: 540,
      maxHeight: 620,
      body: _loading
          ? const Padding(
              padding: EdgeInsets.all(42),
              child: Center(child: CircularProgressIndicator()),
            )
          : ListView(
              padding: const EdgeInsets.all(16),
              children: [
                if (_error != null)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 10),
                    child: _buildAdminErrorNotice(
                      context,
                      _error!,
                      isFeatureDisabled: _featureDisabled,
                    ),
                  ),
                if (_rules.isEmpty)
                  const Padding(
                    padding: EdgeInsets.symmetric(vertical: 32),
                    child: Center(child: Text('No cross-sell recommendation rules configured.')),
                  )
                else
                  ..._rules.map((r) {
                    final active = r['is_active'] != false;
                    final title = (r['title'] ?? r['headline'] ?? 'Rule').toString();
                    final trigger = (r['trigger_type'] ?? 'always').toString().toUpperCase();
                    return Container(
                      margin: const EdgeInsets.only(bottom: 8),
                      padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 10),
                      decoration: BoxDecoration(
                        color: PosTheme.surfaceOf(context),
                        borderRadius: BorderRadius.circular(13),
                        border: Border.all(color: PosTheme.borderOf(context)),
                      ),
                      child: Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  title,
                                  style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w800),
                                ),
                                Text(
                                  'Trigger: $trigger',
                                  style: TextStyle(fontSize: 11.5, color: PosTheme.mutedInkOf(context)),
                                ),
                              ],
                            ),
                          ),
                          Switch(
                            value: active,
                            activeThumbColor: PosTheme.accentViolet,
                            onChanged: widget.canManage
                                ? (_) => _toggle((r['id'] ?? '').toString())
                                : null,
                          ),
                        ],
                      ),
                    );
                  }),
              ],
            ),
    );
  }
}

// ==================== 6. CUSTOMER DIRECTORY MODAL ====================

class _CustomersAdminModal extends StatefulWidget {
  final PosApiClient api;
  const _CustomersAdminModal({required this.api});

  @override
  State<_CustomersAdminModal> createState() => _CustomersAdminModalState();
}

class _CustomersAdminModalState extends State<_CustomersAdminModal> {
  final _searchCtrl = TextEditingController();
  bool _loading = true;
  List<PosCustomer> _customers = const [];
  String? _error;
  bool _featureDisabled = false;

  @override
  void initState() {
    super.initState();
    _search('');
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  Future<void> _search(String q) async {
    setState(() {
      _loading = true;
      _error = null;
      _featureDisabled = false;
    });
    try {
      final list = await widget.api.searchCustomers(q);
      if (mounted) {
        setState(() {
          _customers = list;
          _loading = false;
        });
      }
    } on PosApiException catch (e) {
      if (mounted) {
        setState(() {
          _loading = false;
          _featureDisabled = e.isFeatureDisabled;
          _error = e.cashierDisplayMessage;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _loading = false;
          _error = e.toString();
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return PosGradientModal(
      eyebrow: 'CUSTOMER DIRECTORY',
      title: 'Customers',
      subtitle: '${_customers.length} customer(s)',
      icon: Icons.people_alt_outlined,
      maxWidth: 580,
      maxHeight: 660,
      body: _buildDirectoryView(),
    );
  }

  Widget _buildDirectoryView() {
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 14, 16, 10),
          child: TextField(
            key: const ValueKey('customers-directory-search'),
            controller: _searchCtrl,
            onSubmitted: _search,
            decoration: InputDecoration(
              hintText: 'Search customers by name or phone...',
              prefixIcon: const Icon(Icons.search_rounded, size: 18),
              suffixIcon: IconButton(
                icon: const Icon(Icons.arrow_forward_rounded, size: 17),
                onPressed: () => _search(_searchCtrl.text.trim()),
              ),
              isDense: true,
            ),
          ),
        ),
        if (_error != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
            child: _buildAdminErrorNotice(
              context,
              _error!,
              isFeatureDisabled: _featureDisabled,
            ),
          ),
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator())
              : _customers.isEmpty
                  ? Center(
                      child: Text(
                        'No customers found.',
                        style: TextStyle(
                          fontSize: 13,
                          color: PosTheme.mutedInkOf(context),
                        ),
                      ),
                    )
                  : ListView.separated(
                      padding: const EdgeInsets.fromLTRB(16, 4, 16, 16),
                      itemCount: _customers.length,
                      separatorBuilder: (_, _) => const SizedBox(height: 8),
                      itemBuilder: (ctx, i) {
                        final c = _customers[i];
                        return Container(
                          padding: const EdgeInsets.all(12),
                          decoration: BoxDecoration(
                            color: PosTheme.surfaceOf(context),
                            borderRadius: BorderRadius.circular(13),
                            border: Border.all(color: PosTheme.borderOf(context)),
                          ),
                          child: Row(
                            children: [
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      c.name,
                                      style: const TextStyle(
                                        fontSize: 13.5,
                                        fontWeight: FontWeight.w800,
                                      ),
                                    ),
                                    Text(
                                      c.phone.isNotEmpty ? c.phone : 'No phone',
                                      style: TextStyle(
                                        fontSize: 11.5,
                                        color: PosTheme.mutedInkOf(context),
                                      ),
                                    ),
                                    if (c.email != null && c.email!.trim().isNotEmpty)
                                      Text(
                                        c.email!.trim(),
                                        style: TextStyle(
                                          fontSize: 10.8,
                                          color: PosTheme.mutedInkOf(context),
                                        ),
                                      ),
                                  ],
                                ),
                              ),
                              Column(
                                crossAxisAlignment: CrossAxisAlignment.end,
                                children: [
                                  Text(
                                    '${c.loyaltyPoints} pts',
                                    style: const TextStyle(
                                      fontSize: 12,
                                      fontWeight: FontWeight.w800,
                                      color: PosTheme.accentViolet,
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
    );
  }
}
