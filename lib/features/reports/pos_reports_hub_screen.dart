import 'package:flutter/material.dart';
import '../../core/models.dart';
import '../../core/theme.dart';
import '../../data/pos_api_client.dart';
import '../../widgets/pos_error_state.dart';
import '../shared/manager_elevation_gate.dart';
import 'pos_reports_models.dart';
import 'print_report_modal.dart';
import 'views/ai_report_view.dart';
import 'views/attendance_report_view.dart';
import 'views/cash_flow_report_view.dart';
import 'views/expiry_report_view.dart';
import 'views/gst_report_view.dart';
import 'views/inventory_analytics_report_view.dart';
import 'views/payments_report_view.dart';
import 'views/pos_sales_report_view.dart';
import 'views/products_report_view.dart';
import 'views/profit_dimension_report_view.dart';
import 'views/profit_loss_report_view.dart';
import 'views/report_settings_view.dart';
import 'views/sales_report_view.dart';
import 'views/stock_report_view.dart';

/// Full Web-Parity Permission-Gated Reports Hub (All 18+ Web Console Reports)
/// supporting Desktop (`>= 900dp` split sidebar + canvas), Mobile (`< 900dp`
/// categorized hub cards -> focused screen), Light & Dark themes, and
/// Paired-Terminal Manager Elevation.
class PosReportsHubScreen extends StatelessWidget {
  final PosApiClient api;
  final PosSession session;
  final PosPrinterConfig printerConfig;
  final PosReportKind? initialReport;
  final bool asFullScreen;
  final VoidCallback? onBackToWorkspaces;

  const PosReportsHubScreen({
    super.key,
    required this.api,
    required this.session,
    required this.printerConfig,
    this.initialReport,
    this.asFullScreen = true,
    this.onBackToWorkspaces,
  });

  @override
  Widget build(BuildContext context) {
    return ManagerElevationGate(
      api: api,
      session: session,
      areaName: 'Reports & Analytics',
      requiredAnyPermissions: const [
        'reports.view',
        'reports.export',
        'reports.manage',
        'inventory.view',
        'purchases.view',
      ],
      builder: (
        ctx, {
        required activeApi,
        required activeSession,
        required isElevated,
        required onPromptElevation,
        required onLockElevation,
      }) =>
          _PosReportsHubBody(
        api: activeApi,
        session: activeSession,
        baseSession: session,
        printerConfig: printerConfig,
        initialReport: initialReport,
        asFullScreen: asFullScreen,
        onBackToWorkspaces: onBackToWorkspaces,
        isElevated: isElevated,
        onPromptElevation: onPromptElevation,
        onLockElevation: onLockElevation,
      ),
    );
  }
}

class _PosReportsHubBody extends StatefulWidget {
  final PosApiClient api;
  final PosSession session;
  final PosSession baseSession;
  final PosPrinterConfig printerConfig;
  final PosReportKind? initialReport;
  final bool asFullScreen;
  final VoidCallback? onBackToWorkspaces;
  final bool isElevated;
  final Future<void> Function() onPromptElevation;
  final VoidCallback onLockElevation;

  const _PosReportsHubBody({
    required this.api,
    required this.session,
    required this.baseSession,
    required this.printerConfig,
    required this.initialReport,
    required this.asFullScreen,
    required this.onBackToWorkspaces,
    required this.isElevated,
    required this.onPromptElevation,
    required this.onLockElevation,
  });

  @override
  State<_PosReportsHubBody> createState() => _PosReportsHubBodyState();
}

class _PosReportsHubBodyState extends State<_PosReportsHubBody> {
  final TextEditingController _searchCtrl = TextEditingController();
  late List<PosStore> _locations;
  PosReportFilterState _filter = const PosReportFilterState(preset: '30d');
  PosReportKind? _selectedReport;
  bool _mobileDetailOpen = false;
  String _searchQuery = '';

  PosStore get _fallbackStore => PosStore(
        id: widget.session.storeId,
        name: widget.session.storeName,
        code: '',
        locationRole: widget.session.locationRole,
      );

  @override
  void initState() {
    super.initState();
    _locations = [_fallbackStore];
    final allowed = _allowedReports;
    if (widget.initialReport != null &&
        allowed.any((r) => r.kind == widget.initialReport)) {
      _selectedReport = widget.initialReport;
      _mobileDetailOpen = true;
    } else if (allowed.isNotEmpty) {
      _selectedReport = allowed.first.kind;
    }
    _loadLocations();
  }

  @override
  void didUpdateWidget(covariant _PosReportsHubBody oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.api != widget.api ||
        oldWidget.session.user.id != widget.session.user.id ||
        oldWidget.isElevated != widget.isElevated) {
      final allowed = _allowedReports;
      if (_selectedReport == null ||
          !allowed.any((r) => r.kind == _selectedReport)) {
        _selectedReport = allowed.isNotEmpty ? allowed.first.kind : null;
      }
      _loadLocations();
    }
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  List<PosReportDefinition> get _allowedReports => allowedReportsFor(
        widget.session.user,
        businessFeatures: widget.session.businessFeatures,
      );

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
      setState(() => _locations = byId.values.toList());
    } catch (_) {
      // Keep current store fallback quietly
    }
  }

  void _selectReport(PosReportKind kind, {bool openMobileDetail = true}) {
    setState(() {
      _selectedReport = kind;
      if (openMobileDetail) _mobileDetailOpen = true;
    });
  }

  void _openThermalView() {
    if (_allowedReports.any((r) => r.kind == PosReportKind.posThermal)) {
      _selectReport(PosReportKind.posThermal);
    }
  }

  void _handleExit() {
    if (widget.onBackToWorkspaces != null) {
      widget.onBackToWorkspaces!();
    } else if (Navigator.of(context).canPop()) {
      Navigator.of(context).pop();
    }
  }

  @override
  Widget build(BuildContext context) {
    final allowed = _allowedReports;
    final query = _searchQuery.trim().toLowerCase();
    final filtered = query.isEmpty
        ? allowed
        : allowed.where((r) {
            return r.title.toLowerCase().contains(query) ||
                r.subtitle.toLowerCase().contains(query) ||
                r.group.toLowerCase().contains(query);
          }).toList();

    final effectiveKind = (_selectedReport != null &&
            allowed.any((r) => r.kind == _selectedReport))
        ? _selectedReport
        : (allowed.isNotEmpty ? allowed.first.kind : null);

    return Scaffold(
      key: const ValueKey('pos-reports-hub-screen'),
      backgroundColor: PosTheme.canvasOf(context),
      body: SafeArea(
        child: LayoutBuilder(
          builder: (ctx, box) {
            final isDesktop = box.maxWidth >= 900;
            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                _buildTopBar(ctx, isDesktop: isDesktop, effectiveKind: effectiveKind),
                if (widget.baseSession.isPairedTerminal)
                  ManagerElevationBanner(
                    areaName: 'Reports & Analytics',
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
                              title: 'No Reports Enabled for This Role',
                              message:
                                  'Your account (${widget.session.user.role}) does not have permission to view reports. Ask a Store Manager or Owner to grant reports.view access.',
                              tone: PosErrorTone.permission,
                              retryLabel: 'Unlock Manager Access',
                              onRetry: widget.baseSession.isPairedTerminal && !widget.isElevated
                                  ? () => widget.onPromptElevation()
                                  : null,
                            ),
                          ),
                        )
                      : isDesktop
                          ? _buildDesktopLayout(ctx, filtered, effectiveKind!)
                          : _buildMobileLayout(ctx, filtered, effectiveKind!),
                ),
              ],
            );
          },
        ),
      ),
    );
  }

  Widget _buildTopBar(
    BuildContext context, {
    required bool isDesktop,
    required PosReportKind? effectiveKind,
  }) {
    final activeDef = effectiveKind == null
        ? null
        : kAllPosReports.firstWhere((r) => r.kind == effectiveKind);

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
              key: const ValueKey('reports-mobile-back-to-hub-btn'),
              tooltip: 'All Reports',
              onPressed: () => setState(() => _mobileDetailOpen = false),
              icon: const Icon(Icons.arrow_back_rounded),
            )
          else if (widget.onBackToWorkspaces != null || Navigator.of(context).canPop())
            IconButton(
              key: const ValueKey('reports-hub-exit-btn'),
              tooltip: 'Back',
              onPressed: _handleExit,
              icon: const Icon(Icons.arrow_back_rounded),
            ),
          Container(
            width: 34,
            height: 34,
            decoration: BoxDecoration(
              gradient: PosTheme.brandGradient,
              borderRadius: BorderRadius.circular(10),
            ),
            child: const Icon(Icons.analytics_rounded, color: Colors.white, size: 18),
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
                      : 'Reports & Analytics',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 15.5,
                    fontWeight: FontWeight.w900,
                    color: PosTheme.inkOf(context),
                  ),
                ),
                Text(
                  '${widget.session.storeName} · ${widget.session.user.name} (${widget.session.user.role})',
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
          if (isDesktop)
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
              decoration: BoxDecoration(
                color: PosTheme.accentFaintOf(context),
                borderRadius: BorderRadius.circular(999),
                border: Border.all(color: PosTheme.accentSoftOf(context)),
              ),
              child: Text(
                '${_allowedReports.length} Reports Unlocked',
                style: const TextStyle(
                  fontSize: 11,
                  fontWeight: FontWeight.w800,
                  color: PosTheme.accentViolet,
                ),
              ),
            ),
        ],
      ),
    );
  }

  Widget _buildDesktopLayout(
    BuildContext context,
    List<PosReportDefinition> filtered,
    PosReportKind activeKind,
  ) {
    final grouped = _groupReports(filtered);

    return Row(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        // Categorized Sidebar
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
                  key: const ValueKey('reports-hub-search'),
                  controller: _searchCtrl,
                  onChanged: (v) => setState(() => _searchQuery = v),
                  style: const TextStyle(fontSize: 12.5),
                  decoration: InputDecoration(
                    hintText: 'Search reports...',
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
                    contentPadding: const EdgeInsets.symmetric(horizontal: 10, vertical: 9),
                  ),
                ),
              ),
              Expanded(
                child: filtered.isEmpty
                    ? Center(
                        child: Padding(
                          padding: const EdgeInsets.all(20),
                          child: Text(
                            'No reports match "$_searchQuery"',
                            textAlign: TextAlign.center,
                            style: TextStyle(fontSize: 12, color: PosTheme.mutedInkOf(context)),
                          ),
                        ),
                      )
                    : ListView(
                        key: const ValueKey('reports-hub-sidebar-list'),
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
                              ...entry.value.map((r) {
                                final selected = r.kind == activeKind;
                                return Padding(
                                  padding: const EdgeInsets.only(bottom: 3),
                                  child: InkWell(
                                    key: ValueKey('report-nav-${r.kind.name}'),
                                    onTap: () => _selectReport(r.kind, openMobileDetail: false),
                                    borderRadius: BorderRadius.circular(11),
                                    child: Container(
                                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 9),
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
                                            r.icon,
                                            size: 17,
                                            color: selected ? PosTheme.accentViolet : r.accent,
                                          ),
                                          const SizedBox(width: 9),
                                          Expanded(
                                            child: Text(
                                              r.shortTitle,
                                              maxLines: 1,
                                              overflow: TextOverflow.ellipsis,
                                              style: TextStyle(
                                                fontSize: 12.5,
                                                fontWeight: selected ? FontWeight.w800 : FontWeight.w600,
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

        // Main Report Canvas
        Expanded(
          child: KeyedSubtree(
            key: ValueKey('report-canvas-${activeKind.name}-${widget.isElevated}'),
            child: _buildReportView(activeKind),
          ),
        ),
      ],
    );
  }

  Widget _buildMobileLayout(
    BuildContext context,
    List<PosReportDefinition> filtered,
    PosReportKind activeKind,
  ) {
    if (_mobileDetailOpen) {
      return KeyedSubtree(
        key: ValueKey('report-mobile-canvas-${activeKind.name}-${widget.isElevated}'),
        child: _buildReportView(activeKind),
      );
    }

    final grouped = _groupReports(filtered);

    return ListView(
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 24),
      children: [
        TextField(
          key: const ValueKey('reports-hub-mobile-search'),
          controller: _searchCtrl,
          onChanged: (v) => setState(() => _searchQuery = v),
          decoration: InputDecoration(
            hintText: 'Search all ${_allowedReports.length} reports...',
            prefixIcon: const Icon(Icons.search_rounded, size: 19),
            suffixIcon: _searchQuery.isNotEmpty
                ? IconButton(
                    icon: const Icon(Icons.close_rounded, size: 17),
                    onPressed: () {
                      _searchCtrl.clear();
                      setState(() => _searchQuery = '');
                    },
                  )
                : null,
          ),
        ),
        const SizedBox(height: 12),
        if (filtered.isEmpty)
          const PosEmptyState(
            icon: Icons.search_off_rounded,
            title: 'No matching reports',
            subtitle: 'Try searching for Sales, Profit, GST, Stock, Expiry, or AI.',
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
                ...entry.value.map((r) => Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: InkWell(
                        key: ValueKey('report-card-${r.kind.name}'),
                        onTap: () => _selectReport(r.kind, openMobileDetail: true),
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
                                  color: r.accent.withValues(alpha: 0.14),
                                  borderRadius: BorderRadius.circular(12),
                                ),
                                child: Icon(r.icon, color: r.accent, size: 21),
                              ),
                              const SizedBox(width: 12),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      r.title,
                                      style: TextStyle(
                                        fontSize: 14,
                                        fontWeight: FontWeight.w800,
                                        color: PosTheme.inkOf(context),
                                      ),
                                    ),
                                    const SizedBox(height: 2),
                                    Text(
                                      r.subtitle,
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

  Map<String, List<PosReportDefinition>> _groupReports(
    List<PosReportDefinition> list,
  ) {
    final map = <String, List<PosReportDefinition>>{};
    for (final r in list) {
      map.putIfAbsent(r.group, () => []).add(r);
    }
    return map;
  }

  Widget _buildReportView(PosReportKind kind) {
    void onFilter(PosReportFilterState next) => setState(() => _filter = next);

    return switch (kind) {
      PosReportKind.sales => SalesReportView(
          api: widget.api,
          filter: _filter,
          onFilterChanged: onFilter,
          locations: _locations,
          onOpenThermalPrint: _openThermalView,
        ),
      PosReportKind.posSales => PosSalesReportView(
          api: widget.api,
          filter: _filter,
          onFilterChanged: onFilter,
          locations: _locations,
          onOpenThermalPrint: _openThermalView,
        ),
      PosReportKind.posThermal => PrintReportModal(
          api: widget.api,
          session: widget.session,
          printerConfig: widget.printerConfig,
          embedded: true,
        ),
      PosReportKind.paymentsSales => PaymentsReportView(
          api: widget.api,
          paymentType: 'sales',
          filter: _filter,
          onFilterChanged: onFilter,
          locations: _locations,
        ),
      PosReportKind.paymentsPurchases => PaymentsReportView(
          api: widget.api,
          paymentType: 'purchases',
          filter: _filter,
          onFilterChanged: onFilter,
          locations: _locations,
        ),
      PosReportKind.paymentsSalesReturn => PaymentsReportView(
          api: widget.api,
          paymentType: 'sales-return',
          filter: _filter,
          onFilterChanged: onFilter,
          locations: _locations,
        ),
      PosReportKind.paymentsPurchasesReturn => PaymentsReportView(
          api: widget.api,
          paymentType: 'purchases-return',
          filter: _filter,
          onFilterChanged: onFilter,
          locations: _locations,
        ),
      PosReportKind.cashFlow => CashFlowReportView(
          api: widget.api,
          filter: _filter,
          onFilterChanged: onFilter,
          locations: _locations,
        ),
      PosReportKind.profitLoss => ProfitLossReportView(
          api: widget.api,
          user: widget.session.user,
          filter: _filter,
          onFilterChanged: onFilter,
          locations: _locations,
        ),
      PosReportKind.profitByCategory => ProfitDimensionReportView(
          api: widget.api,
          dimension: 'category',
          filter: _filter,
          onFilterChanged: onFilter,
          locations: _locations,
        ),
      PosReportKind.profitByProduct => ProfitDimensionReportView(
          api: widget.api,
          dimension: 'product',
          filter: _filter,
          onFilterChanged: onFilter,
          locations: _locations,
        ),
      PosReportKind.profitByUnit => ProfitDimensionReportView(
          api: widget.api,
          dimension: 'unit',
          filter: _filter,
          onFilterChanged: onFilter,
          locations: _locations,
        ),
      PosReportKind.stock => StockReportView(
          api: widget.api,
          filter: _filter,
          onFilterChanged: onFilter,
          locations: _locations,
        ),
      PosReportKind.products => ProductsReportView(
          api: widget.api,
          filter: _filter,
          onFilterChanged: onFilter,
          locations: _locations,
        ),
      PosReportKind.expiry => ExpiryReportView(
          api: widget.api,
          filter: _filter,
          onFilterChanged: onFilter,
          locations: _locations,
        ),
      PosReportKind.inventoryAnalytics => InventoryAnalyticsReportView(
          api: widget.api,
          filter: _filter,
          onFilterChanged: onFilter,
          locations: _locations,
        ),
      PosReportKind.attendance => AttendanceReportView(
          api: widget.api,
          filter: _filter,
          onFilterChanged: onFilter,
          locations: _locations,
        ),
      PosReportKind.gstTally => GstReportView(
          api: widget.api,
          user: widget.session.user,
          locations: _locations,
        ),
      PosReportKind.aiReports => AiReportView(
          api: widget.api,
          user: widget.session.user,
          locations: _locations,
        ),
      PosReportKind.settings => ReportSettingsView(
          api: widget.api,
          user: widget.session.user,
        ),
    };
  }
}
