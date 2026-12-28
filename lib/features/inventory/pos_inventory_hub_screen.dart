import 'package:flutter/material.dart';
import '../../core/models.dart';
import '../../core/theme.dart';
import '../../data/pos_api_client.dart';
import '../../widgets/pos_error_state.dart';
import '../reports/pos_reports_models.dart';
import '../reports/views/inventory_analytics_report_view.dart';
import '../shared/manager_elevation_gate.dart';
import 'pos_inventory_models.dart';
import 'views/bins_putaway_view.dart';
import 'views/cycle_counts_view.dart';
import 'views/damages_returns_view.dart';
import 'views/expiry_batches_view.dart';
import 'views/inventory_dashboard_view.dart';
import 'views/inventory_items_view.dart';
import 'views/opening_stock_view.dart';
import 'views/purchase_orders_view.dart';
import 'views/stock_levels_view.dart';
import 'views/stock_movements_view.dart';
import 'views/stock_transfers_view.dart';
import 'views/suppliers_view.dart';
import 'views/warehouses_view.dart';

/// Complete, Production-Grade, 100% Permission-Gated Inventory & Procurement Hub
/// covering ALL 14 Web Inventory Modules:
/// - Desktop (`>= 900dp`): Searchable categorized left sidebar + Location Switcher + Canvas
/// - Mobile (`< 900dp`): Categorized hub cards -> focused full-screen module views
/// - Paired Terminals: Wrapped in [ManagerElevationGate] + [ManagerElevationBanner]
class PosInventoryHubScreen extends StatelessWidget {
  final PosApiClient api;
  final PosSession session;
  final PosInventoryModule? initialModule;
  final bool asFullScreen;
  final VoidCallback? onBackToWorkspaces;

  const PosInventoryHubScreen({
    super.key,
    required this.api,
    required this.session,
    this.initialModule,
    this.asFullScreen = true,
    this.onBackToWorkspaces,
  });

  @override
  Widget build(BuildContext context) {
    return ManagerElevationGate(
      api: api,
      session: session,
      areaName: 'Inventory & Purchasing',
      requiredAnyPermissions: kInventoryHubPermissions,
      builder: (
        ctx, {
        required activeApi,
        required activeSession,
        required isElevated,
        required onPromptElevation,
        required onLockElevation,
      }) =>
          _PosInventoryHubBody(
        api: activeApi,
        session: activeSession,
        baseSession: session,
        initialModule: initialModule,
        asFullScreen: asFullScreen,
        onBackToWorkspaces: onBackToWorkspaces,
        isElevated: isElevated,
        onPromptElevation: onPromptElevation,
        onLockElevation: onLockElevation,
      ),
    );
  }
}

class _PosInventoryHubBody extends StatefulWidget {
  final PosApiClient api;
  final PosSession session;
  final PosSession baseSession;
  final PosInventoryModule? initialModule;
  final bool asFullScreen;
  final VoidCallback? onBackToWorkspaces;
  final bool isElevated;
  final Future<void> Function() onPromptElevation;
  final VoidCallback onLockElevation;

  const _PosInventoryHubBody({
    required this.api,
    required this.session,
    required this.baseSession,
    required this.initialModule,
    required this.asFullScreen,
    required this.onBackToWorkspaces,
    required this.isElevated,
    required this.onPromptElevation,
    required this.onLockElevation,
  });

  @override
  State<_PosInventoryHubBody> createState() => _PosInventoryHubBodyState();
}

class _PosInventoryHubBodyState extends State<_PosInventoryHubBody> {
  final TextEditingController _searchCtrl = TextEditingController();
  late List<PosStore> _locations;
  late String _activeStoreId;
  PosInventoryModule? _selectedModule;
  bool _mobileDetailOpen = false;
  String _searchQuery = '';
  PosReportFilterState _analyticsFilter = const PosReportFilterState(preset: '30d');
  String? _movementsItemId;
  String? _movementsItemLabel;
  String? _movementsStoreOverride;

  PosStore get _fallbackStore => PosStore(
        id: widget.session.storeId,
        name: widget.session.storeName,
        code: '',
        locationRole: widget.session.locationRole,
      );

  PosStore get _activeStore {
    return _locations.where((l) => l.id == _activeStoreId).firstOrNull ??
        _fallbackStore;
  }

  List<PosInventoryModuleDef> get _allowedModules => allowedInventoryModulesFor(
        widget.session.user,
        businessFeatures: widget.session.businessFeatures,
      );

  @override
  void initState() {
    super.initState();
    _locations = [_fallbackStore];
    _activeStoreId = widget.session.storeId;
    final allowed = _allowedModules;
    if (widget.initialModule != null &&
        allowed.any((m) => m.module == widget.initialModule)) {
      _selectedModule = widget.initialModule;
      _mobileDetailOpen = true;
    } else if (allowed.isNotEmpty) {
      _selectedModule = allowed.first.module;
    }
    _loadLocations();
  }

  @override
  void didUpdateWidget(covariant _PosInventoryHubBody oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.api != widget.api ||
        oldWidget.session.user.id != widget.session.user.id ||
        oldWidget.isElevated != widget.isElevated) {
      final allowed = _allowedModules;
      if (_selectedModule == null ||
          !allowed.any((m) => m.module == _selectedModule)) {
        _selectedModule = allowed.isNotEmpty ? allowed.first.module : null;
      }
      _loadLocations();
    }
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadLocations() async {
    try {
      final results = await Future.wait<List<PosStore>>([
        widget.api.fetchStores().catchError((_) => <PosStore>[]),
        widget.api.fetchWarehouses().catchError((_) => <PosStore>[]),
      ]);
      if (!mounted) return;
      final byId = <String, PosStore>{};
      for (final s in results[0]) {
        byId[s.id] = s;
      }
      for (final w in results[1]) {
        byId[w.id] = w;
      }
      if (byId.isEmpty) {
        byId[_fallbackStore.id] = _fallbackStore;
      }
      setState(() {
        _locations = byId.values.toList();
        if (!byId.containsKey(_activeStoreId) && _locations.isNotEmpty) {
          _activeStoreId = _locations.first.id;
        }
      });
    } catch (_) {
      // Keep current store fallback cleanly
    }
  }

  void _selectModule(
    PosInventoryModule module, {
    bool openMobileDetail = true,
    bool preserveMovementFilter = false,
  }) {
    if (!_allowedModules.any((m) => m.module == module)) return;
    setState(() {
      _selectedModule = module;
      if (openMobileDetail) _mobileDetailOpen = true;
      if (!preserveMovementFilter || module != PosInventoryModule.stockMovements) {
        _movementsItemId = null;
        _movementsItemLabel = null;
        _movementsStoreOverride = null;
      }
    });
  }

  void _openItemHistory(Map<String, dynamic> item) {
    final itemId = invStr(item['id'], fallback: '');
    final name = invStr(item['name'], fallback: invStr(item['sku'], fallback: ''));
    setState(() {
      _movementsItemId = itemId.isEmpty ? null : itemId;
      _movementsItemLabel = name.isEmpty ? null : name;
      _movementsStoreOverride = _activeStoreId;
      _selectedModule = PosInventoryModule.stockMovements;
      _mobileDetailOpen = true;
    });
  }

  void _handleExit() {
    if (widget.onBackToWorkspaces != null) {
      widget.onBackToWorkspaces!();
    } else if (Navigator.of(context).canPop()) {
      Navigator.of(context).pop();
    }
  }

  Map<String, List<PosInventoryModuleDef>> _groupModules(
    List<PosInventoryModuleDef> list,
  ) {
    final map = <String, List<PosInventoryModuleDef>>{};
    for (final m in list) {
      map.putIfAbsent(m.group, () => []).add(m);
    }
    return map;
  }

  @override
  Widget build(BuildContext context) {
    final allowed = _allowedModules;
    final query = _searchQuery.trim().toLowerCase();
    final filtered = query.isEmpty
        ? allowed
        : allowed.where((m) {
            return m.title.toLowerCase().contains(query) ||
                m.subtitle.toLowerCase().contains(query) ||
                m.group.toLowerCase().contains(query);
          }).toList();

    final effectiveModule = (_selectedModule != null &&
            allowed.any((m) => m.module == _selectedModule))
        ? _selectedModule
        : (allowed.isNotEmpty ? allowed.first.module : null);

    return Scaffold(
      key: const ValueKey('pos-inventory-hub-screen'),
      backgroundColor: PosTheme.canvasOf(context),
      body: SafeArea(
        child: LayoutBuilder(
          builder: (ctx, box) {
            final isDesktop = box.maxWidth >= 900;
            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                _buildTopBar(
                  ctx,
                  isDesktop: isDesktop,
                  effectiveModule: effectiveModule,
                ),
                if (widget.baseSession.isPairedTerminal)
                  ManagerElevationBanner(
                    areaName: 'Inventory & Purchasing',
                    elevatedUser: widget.isElevated ? widget.session.user : null,
                    onUnlock: widget.onPromptElevation,
                    onLock: widget.onLockElevation,
                  ),
                Expanded(
                  child: allowed.isEmpty
                      ? Center(
                          child: ConstrainedBox(
                            constraints: const BoxConstraints(maxWidth: 460),
                            child: PosErrorState(
                              tone: PosErrorTone.permission,
                              title: 'Inventory Access Restricted',
                              message:
                                  'Your role (${widget.session.user.role}) does not include inventory, warehouse, or purchasing permissions.',
                              retryLabel: 'Unlock with Manager Login',
                              onRetry: widget.baseSession.isPairedTerminal &&
                                      !widget.isElevated
                                  ? () => widget.onPromptElevation()
                                  : null,
                            ),
                          ),
                        )
                      : isDesktop
                          ? _buildDesktopLayout(ctx, filtered, effectiveModule!)
                          : _buildMobileLayout(ctx, filtered, effectiveModule!),
                ),
              ],
            );
          },
        ),
      ),
    );
  }

  Widget _buildLocationDropdown(BuildContext context) {
    final validId = _locations.any((l) => l.id == _activeStoreId)
        ? _activeStoreId
        : _locations.first.id;
    return Container(
      height: 36,
      padding: const EdgeInsets.symmetric(horizontal: 10),
      decoration: BoxDecoration(
        color: PosTheme.mutedSurfaceOf(context),
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: PosTheme.borderOf(context)),
      ),
      child: DropdownButtonHideUnderline(
        child: DropdownButton<String>(
          key: const ValueKey('inv-hub-location-dropdown'),
          value: validId,
          isDense: true,
          dropdownColor: PosTheme.surfaceOf(context),
          style: TextStyle(
            fontSize: 12,
            fontWeight: FontWeight.w700,
            color: PosTheme.inkOf(context),
          ),
          items: _locations.map((loc) {
            return DropdownMenuItem<String>(
              value: loc.id,
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(
                    loc.isWarehouse
                        ? Icons.warehouse_outlined
                        : Icons.storefront_outlined,
                    size: 14,
                    color: loc.isWarehouse ? PosTheme.accentPurple : PosTheme.sky,
                  ),
                  const SizedBox(width: 6),
                  ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 165),
                    child: Text(loc.name, overflow: TextOverflow.ellipsis),
                  ),
                ],
              ),
            );
          }).toList(),
          onChanged: (next) {
            if (next != null && next != _activeStoreId) {
              setState(() => _activeStoreId = next);
            }
          },
        ),
      ),
    );
  }

  Widget _buildTopBar(
    BuildContext context, {
    required bool isDesktop,
    required PosInventoryModule? effectiveModule,
  }) {
    final activeDef = effectiveModule == null
        ? null
        : kAllInventoryModules.firstWhere((m) => m.module == effectiveModule);

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      decoration: BoxDecoration(
        color: PosTheme.surfaceOf(context),
        border: Border(bottom: BorderSide(color: PosTheme.borderOf(context))),
      ),
      child: Row(
        children: [
          if (!isDesktop && _mobileDetailOpen)
            IconButton(
              key: const ValueKey('inv-mobile-back-to-hub-btn'),
              tooltip: 'All Inventory Modules',
              onPressed: () => setState(() => _mobileDetailOpen = false),
              icon: const Icon(Icons.arrow_back_rounded),
            )
          else if (widget.onBackToWorkspaces != null ||
              Navigator.of(context).canPop())
            IconButton(
              key: const ValueKey('inv-hub-exit-btn'),
              tooltip: widget.onBackToWorkspaces != null ? 'Workspaces' : 'Back',
              onPressed: _handleExit,
              icon: Icon(
                widget.onBackToWorkspaces != null
                    ? Icons.home_outlined
                    : Icons.arrow_back_rounded,
              ),
            ),
          Container(
            width: 34,
            height: 34,
            decoration: BoxDecoration(
              gradient: PosTheme.brandGradient,
              borderRadius: BorderRadius.circular(10),
            ),
            child: const Icon(Icons.warehouse_rounded, color: Colors.white, size: 18),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  !isDesktop && _mobileDetailOpen && activeDef != null
                      ? activeDef.title
                      : 'Inventory & Procurement',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 15.5,
                    fontWeight: FontWeight.w900,
                    color: PosTheme.inkOf(context),
                  ),
                ),
                Text(
                  '${_activeStore.name} · ${widget.session.user.name} (${widget.session.user.role})',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w600,
                    color: PosTheme.mutedInkOf(context),
                  ),
                ),
              ],
            ),
          ),
          if (_allowedModules.isNotEmpty) ...[
            if (isDesktop) ...[
              _buildLocationDropdown(context),
              const SizedBox(width: 10),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                decoration: BoxDecoration(
                  color: PosTheme.accentFaintOf(context),
                  borderRadius: BorderRadius.circular(999),
                  border: Border.all(color: PosTheme.accentSoftOf(context)),
                ),
                child: Text(
                  '${_allowedModules.length} Modules Unlocked',
                  style: const TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w800,
                    color: PosTheme.accentViolet,
                  ),
                ),
              ),
            ],
          ],
        ],
      ),
    );
  }

  Widget _buildDesktopLayout(
    BuildContext context,
    List<PosInventoryModuleDef> filtered,
    PosInventoryModule activeModule,
  ) {
    final grouped = _groupModules(filtered);

    return Row(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        // Left Categorized Sidebar
        Container(
          width: 268,
          decoration: BoxDecoration(
            color: PosTheme.surfaceOf(context),
            border: Border(right: BorderSide(color: PosTheme.borderOf(context))),
          ),
          child: Column(
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(12, 12, 12, 8),
                child: TextField(
                  key: const ValueKey('inv-hub-search'),
                  controller: _searchCtrl,
                  onChanged: (v) => setState(() => _searchQuery = v),
                  style: const TextStyle(fontSize: 12.5),
                  decoration: InputDecoration(
                    hintText: 'Search inventory modules...',
                    isDense: true,
                    prefixIcon: const Icon(Icons.search_rounded, size: 17),
                    suffixIcon: _searchQuery.isNotEmpty
                        ? IconButton(
                            icon: const Icon(Icons.close_rounded, size: 15),
                            onPressed: () {
                              _searchCtrl.clear();
                              setState(() => _searchQuery = '');
                            },
                          )
                        : null,
                    contentPadding:
                        const EdgeInsets.symmetric(horizontal: 10, vertical: 9),
                  ),
                ),
              ),
              Expanded(
                child: filtered.isEmpty
                    ? Center(
                        child: Padding(
                          padding: const EdgeInsets.all(20),
                          child: Text(
                            'No modules match "$_searchQuery"',
                            textAlign: TextAlign.center,
                            style: TextStyle(
                              fontSize: 12,
                              color: PosTheme.mutedInkOf(context),
                            ),
                          ),
                        ),
                      )
                    : ListView(
                        key: const ValueKey('inv-hub-sidebar-list'),
                        padding: const EdgeInsets.fromLTRB(10, 4, 10, 18),
                        children: grouped.entries.map((entry) {
                          return Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Padding(
                                padding: const EdgeInsets.fromLTRB(8, 12, 8, 5),
                                child: Text(
                                  entry.key.toUpperCase(),
                                  style: TextStyle(
                                    fontSize: 10,
                                    fontWeight: FontWeight.w800,
                                    letterSpacing: 0.7,
                                    color: PosTheme.mutedInkOf(context),
                                  ),
                                ),
                              ),
                              ...entry.value.map((m) {
                                final selected = m.module == activeModule;
                                return Padding(
                                  padding: const EdgeInsets.only(bottom: 3),
                                  child: InkWell(
                                    key: ValueKey('inv-nav-${m.module.name}'),
                                    onTap: () => _selectModule(
                                      m.module,
                                      openMobileDetail: false,
                                    ),
                                    borderRadius: BorderRadius.circular(11),
                                    child: Container(
                                      padding: const EdgeInsets.symmetric(
                                        horizontal: 10,
                                        vertical: 9,
                                      ),
                                      decoration: BoxDecoration(
                                        color: selected
                                            ? PosTheme.accentFaintOf(context)
                                            : Colors.transparent,
                                        borderRadius: BorderRadius.circular(11),
                                        border: Border.all(
                                          color: selected
                                              ? PosTheme.accentSoftOf(context)
                                              : Colors.transparent,
                                        ),
                                      ),
                                      child: Row(
                                        children: [
                                          Icon(
                                            m.icon,
                                            size: 17,
                                            color: selected
                                                ? PosTheme.accentViolet
                                                : m.accent,
                                          ),
                                          const SizedBox(width: 9),
                                          Expanded(
                                            child: Text(
                                              m.shortTitle,
                                              maxLines: 1,
                                              overflow: TextOverflow.ellipsis,
                                              style: TextStyle(
                                                fontSize: 12.5,
                                                fontWeight: selected
                                                    ? FontWeight.w800
                                                    : FontWeight.w600,
                                                color: selected
                                                    ? PosTheme.accentViolet
                                                    : PosTheme.inkOf(context),
                                              ),
                                            ),
                                          ),
                                        ],
                                      ),
                                    ),
                                  ),
                                );
                              }),
                            ],
                          );
                        }).toList(),
                      ),
              ),
            ],
          ),
        ),

        // Main Module Canvas
        Expanded(
          child: KeyedSubtree(
            key: ValueKey(
              'inv-canvas-${activeModule.name}-$_activeStoreId-${widget.isElevated}',
            ),
            child: _buildModuleView(activeModule),
          ),
        ),
      ],
    );
  }

  Widget _buildMobileLayout(
    BuildContext context,
    List<PosInventoryModuleDef> filtered,
    PosInventoryModule activeModule,
  ) {
    if (_mobileDetailOpen) {
      return KeyedSubtree(
        key: ValueKey(
          'inv-mobile-canvas-${activeModule.name}-$_activeStoreId-${widget.isElevated}',
        ),
        child: _buildModuleView(activeModule),
      );
    }

    final grouped = _groupModules(filtered);

    return ListView(
      key: const ValueKey('inv-hub-mobile-list'),
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 24),
      children: [
        Row(
          children: [
            Expanded(
              child: TextField(
                key: const ValueKey('inv-hub-mobile-search'),
                controller: _searchCtrl,
                onChanged: (v) => setState(() => _searchQuery = v),
                decoration: InputDecoration(
                  hintText: 'Search ${_allowedModules.length} modules...',
                  isDense: true,
                  prefixIcon: const Icon(Icons.search_rounded, size: 18),
                  suffixIcon: _searchQuery.isNotEmpty
                      ? IconButton(
                          icon: const Icon(Icons.close_rounded, size: 16),
                          onPressed: () {
                            _searchCtrl.clear();
                            setState(() => _searchQuery = '');
                          },
                        )
                      : null,
                ),
              ),
            ),
            const SizedBox(width: 8),
            _buildLocationDropdown(context),
          ],
        ),
        const SizedBox(height: 10),
        if (filtered.isEmpty)
          const PosEmptyState(
            icon: Icons.search_off_rounded,
            title: 'No matching inventory modules',
            subtitle: 'Try searching for Stock, Transfers, Expiry, Bins, PO, or Suppliers.',
          )
        else
          ...grouped.entries.map((entry) {
            return Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(4, 12, 4, 8),
                  child: Text(
                    entry.key.toUpperCase(),
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w800,
                      letterSpacing: 0.7,
                      color: PosTheme.mutedInkOf(context),
                    ),
                  ),
                ),
                ...entry.value.map((m) => Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: InkWell(
                        key: ValueKey('inv-card-${m.module.name}'),
                        onTap: () => _selectModule(m.module, openMobileDetail: true),
                        borderRadius: BorderRadius.circular(16),
                        child: Container(
                          padding: const EdgeInsets.all(14),
                          decoration: BoxDecoration(
                            color: PosTheme.surfaceOf(context),
                            borderRadius: BorderRadius.circular(16),
                            border: Border.all(color: PosTheme.borderOf(context)),
                          ),
                          child: Row(
                            children: [
                              Container(
                                width: 42,
                                height: 42,
                                decoration: BoxDecoration(
                                  color: m.accent.withValues(alpha: 0.14),
                                  borderRadius: BorderRadius.circular(12),
                                ),
                                child: Icon(m.icon, color: m.accent, size: 21),
                              ),
                              const SizedBox(width: 12),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      m.title,
                                      style: TextStyle(
                                        fontSize: 14,
                                        fontWeight: FontWeight.w800,
                                        color: PosTheme.inkOf(context),
                                      ),
                                    ),
                                    const SizedBox(height: 2),
                                    Text(
                                      m.subtitle,
                                      maxLines: 2,
                                      overflow: TextOverflow.ellipsis,
                                      style: TextStyle(
                                        fontSize: 11.5,
                                        color: PosTheme.mutedInkOf(context),
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                              Icon(
                                Icons.chevron_right_rounded,
                                color: PosTheme.mutedInkOf(context),
                              ),
                            ],
                          ),
                        ),
                      ),
                    )),
              ],
            );
          }),
      ],
    );
  }

  Widget _buildModuleView(PosInventoryModule module) {
    final store = _activeStore;
    final user = widget.session.user;

    return switch (module) {
      PosInventoryModule.dashboard => InventoryDashboardView(
          api: widget.api,
          user: user,
          storeId: store.id,
          storeName: store.name,
          locationCount: _locations.length,
          onNavigateModule: (m) => _selectModule(m),
        ),
      PosInventoryModule.stockLevels => StockLevelsView(
          api: widget.api,
          user: user,
          storeId: store.id,
          storeName: store.name,
          onOpenItemHistory: _allowedModules.any(
            (m) => m.module == PosInventoryModule.stockMovements,
          )
              ? _openItemHistory
              : null,
        ),
      PosInventoryModule.stockMovements => StockMovementsView(
          api: widget.api,
          locations: _locations,
          initialStoreId: _movementsStoreOverride ?? 'ALL',
          initialItemId: _movementsItemId,
          initialItemLabel: _movementsItemLabel,
        ),
      PosInventoryModule.cycleCounts => CycleCountsView(
          api: widget.api,
          user: user,
          storeId: store.id,
          storeName: store.name,
        ),
      PosInventoryModule.expiryBatches => ExpiryBatchesView(
          api: widget.api,
          user: user,
          storeId: store.id,
          storeName: store.name,
        ),
      PosInventoryModule.stockTransfers => StockTransfersView(
          api: widget.api,
          user: user,
          storeId: store.id,
          storeName: store.name,
          locations: _locations,
        ),
      PosInventoryModule.warehouses => WarehousesView(
          api: widget.api,
          user: user,
          onLocationsChanged: _loadLocations,
        ),
      PosInventoryModule.binsPutaway => BinsPutawayView(
          api: widget.api,
          user: user,
          storeId: store.id,
          storeName: store.name,
        ),
      PosInventoryModule.purchaseOrders => PurchaseOrdersView(
          api: widget.api,
          user: user,
          storeId: store.id,
          storeName: store.name,
          locations: _locations,
        ),
      PosInventoryModule.damagesReturns => DamagesReturnsView(
          api: widget.api,
          user: user,
          storeId: store.id,
          storeName: store.name,
        ),
      PosInventoryModule.suppliers => SuppliersView(
          api: widget.api,
          user: user,
          storeId: store.id,
        ),
      PosInventoryModule.inventoryItems => InventoryItemsView(
          api: widget.api,
          user: user,
          storeId: store.id,
          storeName: store.name,
        ),
      PosInventoryModule.openingStock => OpeningStockView(
          api: widget.api,
          user: user,
          storeId: store.id,
          storeName: store.name,
          locations: _locations,
        ),
      PosInventoryModule.inventoryAnalytics => InventoryAnalyticsReportView(
          api: widget.api,
          filter: _analyticsFilter,
          onFilterChanged: (next) => setState(() => _analyticsFilter = next),
          locations: _locations,
        ),
    };
  }
}
