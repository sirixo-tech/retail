import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:intl/intl.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/pos_modal.dart';
import '../../core/pos_toast.dart';
import '../../core/theme.dart';
import '../../data/pos_api_client.dart';
import '../../services/pos_push_service.dart';
import '../../services/printer_service.dart';
import '../../services/sound_service.dart';
import '../../widgets/shop_open_status_pill.dart';
import '../products/products_sheet.dart';

// ============================================================================
// Pure Store Display Enums & Filtering / Stage Logic (1:1 Web Parity)
// ============================================================================

enum StoreDisplayStage { incoming, packing, ready, dispatched, ignored }

enum StoreDisplayQuickFilter { all, prepaid, cod, urgent }

enum StoreDisplayChannelScope { all, online, kiosk }

class StoreDisplayLogic {
  static const Duration defaultWindow = Duration(hours: 12);

  static const List<String> rejectPresets = [
    'Items out of stock',
    'Outside delivery service area',
    'Store / warehouse closing soon',
    'Unable to verify customer details',
    'Duplicate order',
  ];

  static StoreDisplayStage resolveStage(PosUnifiedOrder order) {
    final s = order.status.toLowerCase().trim();
    if (s == 'voided' ||
        s == 'cancelled' ||
        s == 'rejected' ||
        s == 'awaiting_payment' ||
        s == 'draft') {
      return StoreDisplayStage.ignored;
    }
    if (s == 'placed' || s == 'accepted') return StoreDisplayStage.incoming;
    if (s == 'packing') return StoreDisplayStage.packing;
    if (s == 'ready' || s == 'ready_for_pickup' || s == 'partner_assigned') {
      return StoreDisplayStage.ready;
    }
    if (s == 'out_for_delivery' ||
        s == 'arrived' ||
        s == 'delivered' ||
        s == 'picked_up' ||
        s == 'completed') {
      return StoreDisplayStage.dispatched;
    }
    return StoreDisplayStage.ignored;
  }

  static bool orderMatchesDepartment(PosUnifiedOrder order, String? departmentId) {
    if (departmentId == null || departmentId.isEmpty || departmentId == 'all') {
      return true;
    }
    if (order.lines.any((l) => l.departmentId == departmentId)) {
      return true;
    }
    return order.departments.any((d) => (d['id'] ?? '').toString() == departmentId);
  }

  static List<PosOrderLine> scopedLines(PosUnifiedOrder order, String? departmentId) {
    if (departmentId == null || departmentId.isEmpty || departmentId == 'all') {
      return order.lines;
    }
    return order.lines.where((l) => l.departmentId == departmentId).toList();
  }

  static int elapsedMinutes(String? iso, {DateTime? now}) {
    if (iso == null || iso.trim().isEmpty) return 0;
    final dt = DateTime.tryParse(iso)?.toLocal();
    if (dt == null) return 0;
    final ref = now ?? DateTime.now();
    final mins = ref.difference(dt).inMinutes;
    return mins < 0 ? 0 : mins;
  }

  static bool isWithinWindow(
    PosUnifiedOrder order, {
    Duration window = defaultWindow,
    DateTime? now,
  }) {
    final stage = resolveStage(order);
    final rawTs = stage == StoreDisplayStage.dispatched
        ? (order.deliveredAt ?? order.dispatchedAt ?? order.updatedAt ?? order.createdAt)
        : order.createdAt;
    if (rawTs.trim().isEmpty) return true;
    final parsed = DateTime.tryParse(rawTs)?.toLocal();
    if (parsed == null) return true;
    final ref = now ?? DateTime.now();
    return ref.difference(parsed) <= window;
  }

  static String formatSlaTimer(String? iso, {DateTime? now}) {
    if (iso == null || iso.trim().isEmpty) return '00:00';
    final parsed = DateTime.tryParse(iso)?.toLocal();
    if (parsed == null) return '00:00';
    final ref = now ?? DateTime.now();
    final diffSec = ref.difference(parsed).inSeconds;
    final clamped = diffSec < 0 ? 0 : diffSec;
    final mins = clamped ~/ 60;
    final secs = clamped % 60;
    if (mins >= 1440) {
      final days = mins ~/ 1440;
      final remHrs = (mins % 1440) ~/ 60;
      return '${days}d ${remHrs}h';
    }
    if (mins >= 60) {
      final hrs = mins ~/ 60;
      final remMins = mins % 60;
      return '${hrs}h ${remMins}m';
    }
    return '${mins.toString().padLeft(2, '0')}:${secs.toString().padLeft(2, '0')}';
  }

  static String formatShortDate(String? iso) {
    if (iso == null || iso.trim().isEmpty) return '';
    final trimmed = iso.trim();
    final parsed = RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(trimmed)
        ? DateTime.tryParse('${trimmed}T00:00:00')
        : DateTime.tryParse(trimmed)?.toLocal();
    if (parsed == null) return trimmed;
    return DateFormat('d MMM').format(parsed);
  }

  static String formatRelativeTime(String? iso, {DateTime? now}) {
    if (iso == null || iso.trim().isEmpty) return 'Never';
    final parsed = DateTime.tryParse(iso)?.toLocal();
    if (parsed == null) return '—';
    final ref = now ?? DateTime.now();
    final sec = ref.difference(parsed).inSeconds;
    final s = sec < 0 ? 0 : sec;
    if (s < 60) return '${s}s ago';
    final min = s ~/ 60;
    if (min < 60) return '${min}m ago';
    final hr = min ~/ 60;
    if (hr < 24) return '${hr}h ago';
    return '${hr ~/ 24}d ago';
  }

  static String formatFrozenTimestamp(PosUnifiedOrder order) {
    final s = order.status.toLowerCase().trim();
    final rawTs = order.deliveredAt ?? order.dispatchedAt ?? order.updatedAt ?? order.createdAt;
    final dt = DateTime.tryParse(rawTs)?.toLocal();
    final timeStr = dt != null ? DateFormat('h:mm a').format(dt) : '';
    if (s == 'delivered') return timeStr.isNotEmpty ? 'Delivered at $timeStr' : 'Delivered';
    if (s == 'picked_up' || s == 'completed') {
      return timeStr.isNotEmpty ? 'Picked up at $timeStr' : 'Picked up';
    }
    if (s == 'arrived') return timeStr.isNotEmpty ? 'Arrived at $timeStr' : 'Arrived';
    return timeStr.isNotEmpty ? 'Dispatched at $timeStr' : 'Dispatched';
  }

  static ({String label, bool isExpress}) formatPromiseLabel(PosUnifiedOrder order) {
    if (order.deliverySlotLabel != null && order.deliverySlotLabel!.isNotEmpty) {
      return (label: order.deliverySlotLabel!, isExpress: false);
    }
    if (order.estimatedDeliveryLabel != null && order.estimatedDeliveryLabel!.isNotEmpty) {
      return (label: order.estimatedDeliveryLabel!, isExpress: false);
    }
    if (order.estimatedDeliveryDate != null && order.estimatedDeliveryDate!.isNotEmpty) {
      return (label: 'Est: ${formatShortDate(order.estimatedDeliveryDate)}', isExpress: false);
    }
    if (order.isKiosk) {
      return (label: 'Kiosk Pickup', isExpress: true);
    }
    if (order.fulfillment == 'pickup') {
      return (label: 'Store Pickup', isExpress: false);
    }
    if ((order.deliveryPromiseMode ?? '').toLowerCase() == 'minutes') {
      return (label: 'Express', isExpress: true);
    }
    return (label: 'Standard Delivery', isExpress: false);
  }

  static List<PosUnifiedOrder> filterChannelScoped(
    List<PosUnifiedOrder> orders, {
    required bool kioskPickupEnabled,
    required StoreDisplayChannelScope channelScope,
  }) {
    return orders.where((order) {
      if (order.isCounter) return false;
      final stage = resolveStage(order);
      if (stage == StoreDisplayStage.ignored) return false;
      final kiosk = order.isKiosk;
      if (!kioskPickupEnabled && kiosk) return false;
      if (kioskPickupEnabled) {
        if (channelScope == StoreDisplayChannelScope.online && kiosk) return false;
        if (channelScope == StoreDisplayChannelScope.kiosk && !kiosk) return false;
      }
      return true;
    }).toList();
  }

  static List<PosUnifiedOrder> filterTimeScoped(
    List<PosUnifiedOrder> channelScoped, {
    required bool showOlder,
    DateTime? now,
  }) {
    if (showOlder) return channelScoped;
    return channelScoped.where((o) => isWithinWindow(o, now: now)).toList();
  }

  static Map<String, int> computeDepartmentCounts(
    List<PosUnifiedOrder> timeScoped,
    List<WarehouseDepartmentDto> depts,
  ) {
    final counts = <String, int>{'all': timeScoped.length};
    for (final d in depts) {
      counts[d.id] = timeScoped.where((o) => orderMatchesDepartment(o, d.id)).length;
    }
    return counts;
  }

  static ({int all, int prepaid, int cod, int urgent}) computeQuickCounts(
    List<PosUnifiedOrder> deptFiltered, {
    DateTime? now,
  }) {
    var prepaid = 0;
    var cod = 0;
    var urgent = 0;
    for (final o in deptFiltered) {
      if (o.isPrepaidPaid) prepaid += 1;
      if (o.isCod) cod += 1;
      if (resolveStage(o) != StoreDisplayStage.dispatched &&
          elapsedMinutes(o.createdAt, now: now) >= 10) {
        urgent += 1;
      }
    }
    return (all: deptFiltered.length, prepaid: prepaid, cod: cod, urgent: urgent);
  }

  static List<PosUnifiedOrder> filterVisible(
    List<PosUnifiedOrder> timeScoped, {
    required String departmentId,
    required StoreDisplayQuickFilter quickFilter,
    required String searchQuery,
    DateTime? now,
  }) {
    final q = searchQuery.trim().toLowerCase();
    return timeScoped.where((order) {
      if (!orderMatchesDepartment(order, departmentId)) return false;
      final stage = resolveStage(order);
      if (quickFilter == StoreDisplayQuickFilter.prepaid && !order.isPrepaidPaid) {
        return false;
      }
      if (quickFilter == StoreDisplayQuickFilter.cod && !order.isCod) {
        return false;
      }
      if (quickFilter == StoreDisplayQuickFilter.urgent &&
          (stage == StoreDisplayStage.dispatched ||
              elapsedMinutes(order.createdAt, now: now) < 10)) {
        return false;
      }
      if (q.isNotEmpty) {
        final hit = order.number.toLowerCase().contains(q) ||
            order.tokenDisplay.toLowerCase().contains(q) ||
            order.customerName.toLowerCase().contains(q) ||
            (order.customerPhone ?? '').toLowerCase().contains(q) ||
            (order.deliveryStaffName ?? '').toLowerCase().contains(q) ||
            order.lines.any(
              (l) =>
                  l.name.toLowerCase().contains(q) ||
                  (l.sku ?? '').toLowerCase().contains(q) ||
                  (l.binCode ?? '').toLowerCase().contains(q),
            );
        if (!hit) return false;
      }
      return true;
    }).toList();
  }

  static ({
    List<PosUnifiedOrder> incoming,
    List<PosUnifiedOrder> packing,
    List<PosUnifiedOrder> ready,
    List<PosUnifiedOrder> dispatched,
  }) bucketOrders(List<PosUnifiedOrder> visible) {
    int cmpCreatedAsc(PosUnifiedOrder a, PosUnifiedOrder b) {
      final ta = DateTime.tryParse(a.createdAt)?.millisecondsSinceEpoch ?? 0;
      final tb = DateTime.tryParse(b.createdAt)?.millisecondsSinceEpoch ?? 0;
      return ta.compareTo(tb);
    }

    int cmpDispatchedDesc(PosUnifiedOrder a, PosUnifiedOrder b) {
      final rawA = a.deliveredAt ?? a.dispatchedAt ?? a.updatedAt ?? a.createdAt;
      final rawB = b.deliveredAt ?? b.dispatchedAt ?? b.updatedAt ?? b.createdAt;
      final ta = DateTime.tryParse(rawA)?.millisecondsSinceEpoch ?? 0;
      final tb = DateTime.tryParse(rawB)?.millisecondsSinceEpoch ?? 0;
      return tb.compareTo(ta);
    }

    final incoming = visible.where((o) => resolveStage(o) == StoreDisplayStage.incoming).toList()
      ..sort(cmpCreatedAsc);
    final packing = visible.where((o) => resolveStage(o) == StoreDisplayStage.packing).toList()
      ..sort(cmpCreatedAsc);
    final ready = visible.where((o) => resolveStage(o) == StoreDisplayStage.ready).toList()
      ..sort(cmpCreatedAsc);
    final dispatched =
        visible.where((o) => resolveStage(o) == StoreDisplayStage.dispatched).toList()
          ..sort(cmpDispatchedDesc);

    return (incoming: incoming, packing: packing, ready: ready, dispatched: dispatched);
  }

  static bool isCrossStoreWarehouseOrder(
    PosUnifiedOrder order, {
    required bool isWarehouse,
    required String activeStoreName,
  }) {
    if (order.allocatedStoreId != null &&
        order.storeId != null &&
        order.allocatedStoreId != order.storeId) {
      return true;
    }
    if (isWarehouse &&
        order.sellingStoreName != null &&
        order.sellingStoreName!.trim().isNotEmpty &&
        activeStoreName.trim().isNotEmpty &&
        order.sellingStoreName!.trim() != activeStoreName.trim()) {
      return true;
    }
    return false;
  }
}

// ============================================================================
// Production Online-Only Store & Warehouse Fulfillment Display (1:1 Web Parity)
// ============================================================================

class StoreDisplayScreen extends StatefulWidget {
  final PosApiClient api;
  final PosSession session;
  final PosPrinterConfig printerConfig;
  final VoidCallback onBackToWorkspaces;
  final VoidCallback onToggleTheme;

  /// Optional seed data & polling control (for deterministic widget tests or pre-hydrated state).
  final List<PosUnifiedOrder>? initialOrders;
  final List<WarehouseDepartmentDto>? initialDepartments;
  final List<CloudPrinterDto>? initialPrinters;
  final List<PrintJobDto>? initialPrintJobs;
  final List<PosStore>? initialStores;
  final bool? initialIsLocationScoped;
  final bool? initialShopOpen;
  final void Function(String storeId, bool isOpen)? onShopOpenChanged;
  final ValueChanged<PosSession>? onSessionUpdated;
  final bool autoLoad;
  final bool embeddedInMobileShell;

  const StoreDisplayScreen({
    super.key,
    required this.api,
    required this.session,
    required this.printerConfig,
    required this.onBackToWorkspaces,
    required this.onToggleTheme,
    this.initialOrders,
    this.initialDepartments,
    this.initialPrinters,
    this.initialPrintJobs,
    this.initialStores,
    this.initialIsLocationScoped,
    this.initialShopOpen,
    this.onShopOpenChanged,
    this.onSessionUpdated,
    this.autoLoad = true,
    this.embeddedInMobileShell = false,
  });

  @override
  State<StoreDisplayScreen> createState() => _StoreDisplayScreenState();
}

class _StoreDisplayScreenState extends State<StoreDisplayScreen> {
  final GlobalKey<ScaffoldState> _scaffoldKey = GlobalKey<ScaffoldState>();
  final TextEditingController _searchCtrl = TextEditingController();

  // Location & Profile state
  late String _activeStoreId;
  List<PosStore> _availableStores = [];
  bool _isLocationScoped = false;
  bool _isSuperAdmin = false;
  Set<String> _permissions = {};
  bool _apiShowKioskPickup = false;

  // Board data
  List<PosUnifiedOrder> _orders = [];
  List<WarehouseDepartmentDto> _departments = [];
  List<CloudPrinterDto> _printers = [];
  List<PrintJobDto> _printJobs = [];
  Set<String> _knownOrderIds = {};
  bool _hasSeededKnownOrders = false;
  final Map<String, Map<int, String>> _resolvedLineIds = {};

  // Loading & busy states
  bool _loadingOrders = true;
  bool _refreshing = false;
  bool _loadingPrintJobs = false;
  bool _shopOpen = true;
  bool _loadingShopAvailability = false;
  final Set<String> _busyOrderIds = {};
  final Set<String> _pickingLineKeys = {};
  String? _testingPrinterId;
  String? _retryingJobId;

  // View & Filter state
  String _viewMode = 'columns'; // columns | grid
  StoreDisplayStage? _gridStageFilter; // null == all
  StoreDisplayStage _mobileKanbanStage = StoreDisplayStage.incoming;
  StoreDisplayQuickFilter _quickFilter = StoreDisplayQuickFilter.all;
  StoreDisplayChannelScope _channelScope = StoreDisplayChannelScope.all;
  String _departmentFilter = 'all';
  bool _showOlder = false;
  String _search = '';
  bool _soundOn = true;

  // Polling & live clock
  DateTime _now = DateTime.now();
  DateTime? _metaLoadedAt;
  String _metaLoadedForStoreId = '';
  Timer? _pollTimer;
  Timer? _clockTimer;

  @override
  void initState() {
    super.initState();
    _activeStoreId = widget.session.storeId;
    if (widget.initialShopOpen != null) {
      _shopOpen = widget.initialShopOpen!;
    }
    _soundOn = widget.printerConfig.soundEnabled;
    _isLocationScoped = widget.initialIsLocationScoped ?? false;
    _permissions = {
      ...widget.session.user.permissions,
      if (widget.session.user.isOwner) '*',
    };

    if (widget.initialStores != null && widget.initialStores!.isNotEmpty) {
      _availableStores = List.of(widget.initialStores!);
    } else {
      _availableStores = [
        PosStore(
          id: widget.session.storeId,
          name: widget.session.storeName,
          code: 'MAIN',
          locationRole: widget.session.locationRole,
        ),
      ];
    }

    if (widget.initialOrders != null) {
      _orders = List.of(widget.initialOrders!);
      _knownOrderIds = _orders.map((o) => o.id).toSet();
      _hasSeededKnownOrders = true;
      _apiShowKioskPickup = _orders.any((o) => o.showKioskPickup);
      _loadingOrders = false;
    }
    if (widget.initialDepartments != null) {
      _departments = widget.initialDepartments!.where((d) => d.isActive).toList();
    }
    if (widget.initialPrinters != null) {
      _printers = List.of(widget.initialPrinters!);
    }
    if (widget.initialPrintJobs != null) {
      _printJobs = List.of(widget.initialPrintJobs!);
    }

    if (widget.autoLoad) {
      _initLoad();
      _pollTimer = Timer.periodic(const Duration(seconds: 6), (_) {
        if (mounted) {
          _loadBoardData(manual: false);
        }
      });
      _clockTimer = Timer.periodic(const Duration(seconds: 1), (_) {
        if (mounted) setState(() => _now = DateTime.now());
      });
    }
  }

  @override
  void didUpdateWidget(covariant StoreDisplayScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.initialShopOpen != null &&
        widget.initialShopOpen != oldWidget.initialShopOpen &&
        widget.initialShopOpen != _shopOpen) {
      _shopOpen = widget.initialShopOpen!;
    }
  }

  @override
  void dispose() {
    _pollTimer?.cancel();
    _clockTimer?.cancel();
    _searchCtrl.dispose();
    super.dispose();
  }

  PosStore? get _activeStore {
    for (final s in _availableStores) {
      if (s.id == _activeStoreId) return s;
    }
    return _availableStores.isNotEmpty ? _availableStores.first : null;
  }

  String get _activeStoreName => _activeStore?.name ?? widget.session.storeName;

  bool get _isWarehouse {
    final st = _activeStore;
    if (st != null) return st.isWarehouse;
    return widget.session.isWarehouse;
  }

  bool get _kioskPickupEnabled {
    if (_isWarehouse) return false;
    return _apiShowKioskPickup || (_activeStore?.showKioskPickup ?? false);
  }

  bool _hasPerm(String key) {
    if (_isSuperAdmin || widget.session.user.isOwner || _permissions.contains('*')) {
      return true;
    }
    return _permissions.contains(key);
  }

  bool get _canManageOrders => _hasPerm('orders.manage') || _hasPerm('pos.sell');
  bool get _canPickLines =>
      _hasPerm('orders.pick') || _hasPerm('orders.manage') || _hasPerm('pos.sell');
  bool get _canDispatch =>
      _hasPerm('delivery.dispatch') || _hasPerm('orders.manage') || _hasPerm('storefront.manage');
  bool get _canViewProducts =>
      _hasPerm('catalog.view') || _hasPerm('catalog.manage');
  bool get _canToggleShopOpen => ShopOpenStatusPill.canToggleFor(
        widget.session.user,
        extraPermissions: _permissions,
        isSuperAdmin: _isSuperAdmin,
      );

  // ============================================================================
  // Data Loading (Profile, Online Orders, Warehouse Depts, Cloud Printers & Jobs)
  // ============================================================================

  Future<void> _initLoad() async {
    await _loadStaffLocations();
    await Future.wait([
      _loadBoardData(manual: true),
      _loadShopAvailability(),
    ]);
  }

  Future<void> _loadShopAvailability({String? overrideStoreId}) async {
    final targetStore = overrideStoreId ?? _activeStoreId;
    if (targetStore.isEmpty) return;
    if (mounted) setState(() => _loadingShopAvailability = true);
    try {
      final data = await widget.api.fetchStoreAvailability(targetStore);
      if (!mounted || targetStore != _activeStoreId) return;
      final isOpen = data['is_open'] != false;
      setState(() {
        _shopOpen = isOpen;
        _loadingShopAvailability = false;
      });
      widget.onShopOpenChanged?.call(targetStore, isOpen);
    } catch (_) {
      if (mounted && targetStore == _activeStoreId) {
        setState(() => _loadingShopAvailability = false);
      }
    }
  }

  Future<void> _handleShopOpenToggle(bool nextOpen) async {
    final targetStore = _activeStoreId;
    final res = await widget.api.setStoreOpenStatus(targetStore, nextOpen);
    final confirmed = res['is_open'] is bool ? res['is_open'] as bool : nextOpen;
    if (mounted && targetStore == _activeStoreId) {
      setState(() => _shopOpen = confirmed);
    }
    widget.onShopOpenChanged?.call(targetStore, confirmed);
  }

  Future<void> _openProductsSheet() async {
    final activeStore = _activeStore;
    final scopedSession = widget.session.copyWith(
      storeId: _activeStoreId,
      storeName: activeStore?.name ?? widget.session.storeName,
      locationRole: activeStore?.locationRole ?? widget.session.locationRole,
    );
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (ctx) => ProductsManagementSheet(
          api: widget.api,
          session: scopedSession,
          items: const [],
          categories: const [],
          asFullScreen: true,
          onBackToWorkspaces: () => Navigator.of(ctx).pop(),
          onCatalogUpdated: () async {
            unawaited(_loadBoardData(manual: false));
          },
        ),
      ),
    );
  }

  Future<void> _loadStaffLocations() async {
    try {
      final profile = await widget.api.fetchStaffProfile();
      if (!mounted) return;
      final perms = (profile['permissions'] as List? ?? const [])
          .map((e) => e.toString())
          .toSet();
      final roleName = (profile['role'] ?? '').toString().toLowerCase();
      final isOwner = roleName == 'owner' || profile['is_owner'] == true;
      final superAdmin = profile['is_super_admin'] == true;

      var storesList = <PosStore>[];
      if (profile['stores'] is List) {
        storesList = (profile['stores'] as List)
            .whereType<Map>()
            .map((e) => PosStore.fromJson(Map<String, dynamic>.from(e)))
            .toList();
      } else if (profile['store'] is Map) {
        storesList = [PosStore.fromJson(Map<String, dynamic>.from(profile['store'] as Map))];
      }

      final assignedRaw = profile['assigned_store_ids'] is List &&
              (profile['assigned_store_ids'] as List).isNotEmpty
          ? (profile['assigned_store_ids'] as List)
          : (profile['allowed_store_ids'] is List &&
                  (profile['allowed_store_ids'] as List).isNotEmpty
              ? (profile['allowed_store_ids'] as List)
              : null);

      if (assignedRaw != null && storesList.isNotEmpty) {
        final allowedIds = assignedRaw.map((e) => e.toString()).toSet();
        final filtered = storesList.where((s) => allowedIds.contains(s.id)).toList();
        if (filtered.isNotEmpty) storesList = filtered;
      }

      if (profile['business_features'] is Map) {
        final parsedFeatures = parseBusinessFeatures(profile['business_features']);
        widget.onSessionUpdated?.call(
          widget.session.copyWith(businessFeatures: parsedFeatures),
        );
      }

      setState(() {
        _isSuperAdmin = superAdmin;
        if (perms.isNotEmpty || isOwner) {
          _permissions = {
            ..._permissions,
            ...perms,
            if (isOwner) '*',
          };
        }
        _isLocationScoped = profile['is_location_scoped'] == true;
        if (storesList.isNotEmpty) {
          _availableStores = storesList;
          if (!_availableStores.any((s) => s.id == _activeStoreId)) {
            _activeStoreId = _availableStores.first.id;
          }
        }
      });
    } catch (_) {
      // Non-blocking: session store remains active fallback
    }
  }

  Future<void> _loadBoardData({bool manual = false, String? overrideStoreId}) async {
    final targetStore = overrideStoreId ?? _activeStoreId;
    if (targetStore.isEmpty) return;
    if (manual && mounted) setState(() => _refreshing = true);

    final nowMs = DateTime.now();
    final metaStale = manual ||
        overrideStoreId != null ||
        _metaLoadedForStoreId != targetStore ||
        _metaLoadedAt == null ||
        nowMs.difference(_metaLoadedAt!).inSeconds >= 30;
    if (metaStale) {
      _metaLoadedAt = nowMs;
      _metaLoadedForStoreId = targetStore;
    }

    try {
      final ordersFuture = widget.api.fetchStoreDisplayOrders(
        targetStore,
        includeOlder: _showOlder,
      );
      final deptsFuture = metaStale
          ? widget.api
              .fetchWarehouseDepartments(targetStore)
              .catchError((_) => <WarehouseDepartmentDto>[])
          : Future<List<WarehouseDepartmentDto>?>.value(null);
      final printersFuture = metaStale
          ? widget.api.fetchPrinters(targetStore).catchError((_) => <CloudPrinterDto>[])
          : Future<List<CloudPrinterDto>?>.value(null);
      final jobsFuture = (metaStale || (_scaffoldKey.currentState?.isEndDrawerOpen ?? false))
          ? widget.api.fetchPrintJobs(targetStore).catchError((_) => <PrintJobDto>[])
          : Future<List<PrintJobDto>?>.value(null);

      final results = await Future.wait<dynamic>([
        ordersFuture,
        deptsFuture,
        printersFuture,
        jobsFuture,
      ]);

      if (!mounted || targetStore != _activeStoreId) return;

      final rawOrders = results[0] as List<PosUnifiedOrder>;
      final fetchedDepts = results[1] as List<WarehouseDepartmentDto>?;
      final fetchedPrinters = results[2] as List<CloudPrinterDto>?;
      final fetchedJobs = results[3] as List<PrintJobDto>?;

      // Strictly strip Counter POS bills client-side too
      final onlineOrders = rawOrders.where((o) => !o.isCounter).toList();
      final anyKioskFlag = onlineOrders.any((o) => o.showKioskPickup);

      // Chime & auto-print newly arrived incoming online orders (even from 0 baseline)
      final nextIds = onlineOrders.map((o) => o.id).toSet();
      final newlyArrivedIncoming = _hasSeededKnownOrders
          ? onlineOrders
              .where(
                (o) =>
                    !_knownOrderIds.contains(o.id) &&
                    StoreDisplayLogic.resolveStage(o) == StoreDisplayStage.incoming,
              )
              .toList()
          : const <PosUnifiedOrder>[];
      _knownOrderIds = nextIds;
      _hasSeededKnownOrders = true;

      if (newlyArrivedIncoming.isNotEmpty) {
        if (_soundOn) {
          unawaited(
            PosSoundService.play(PosSoundEffect.newOrderChime, widget.printerConfig),
          );
        }
        if (widget.printerConfig.printingEnabled &&
            widget.printerConfig.autoPrintOnlineOrders) {
          unawaited(_autoPrintIncomingOnlineOrders(newlyArrivedIncoming));
        }
      }

      setState(() {
        _orders = onlineOrders;
        if (onlineOrders.isNotEmpty) {
          _apiShowKioskPickup = anyKioskFlag;
        }
        if (fetchedDepts != null) {
          _departments = fetchedDepts.where((d) => d.isActive).toList();
          if (_departmentFilter != 'all' &&
              !_departments.any((d) => d.id == _departmentFilter)) {
            _departmentFilter = 'all';
          }
        }
        if (fetchedPrinters != null) {
          _printers = fetchedPrinters;
        }
        if (fetchedJobs != null) {
          _printJobs = fetchedJobs;
        }
        if (!_kioskPickupEnabled && _channelScope != StoreDisplayChannelScope.all) {
          _channelScope = StoreDisplayChannelScope.all;
        }
        _loadingOrders = false;
        _refreshing = false;
      });
    } catch (e) {
      if (mounted && targetStore == _activeStoreId) {
        setState(() {
          _loadingOrders = false;
          _refreshing = false;
        });
        if (manual) {
          _snack('Refresh failed: $e', isError: true);
        }
      }
    }
  }

  Future<void> _loadPrintJobs() async {
    if (_activeStoreId.isEmpty) return;
    if (mounted) setState(() => _loadingPrintJobs = true);
    try {
      final jobs = await widget.api.fetchPrintJobs(_activeStoreId, limit: 10);
      if (mounted) {
        setState(() {
          _printJobs = jobs;
          _loadingPrintJobs = false;
        });
      }
    } catch (_) {
      if (mounted) setState(() => _loadingPrintJobs = false);
    }
  }

  void _switchLocation(String nextStoreId) {
    if (nextStoreId.isEmpty || nextStoreId == _activeStoreId) return;
    setState(() {
      _activeStoreId = nextStoreId;
      _departmentFilter = 'all';
      _departments = [];
      _printers = [];
      _printJobs = [];
      _apiShowKioskPickup = false;
      _channelScope = StoreDisplayChannelScope.all;
      _knownOrderIds = {};
      _hasSeededKnownOrders = false;
      _loadingOrders = true;
    });
    unawaited(
      PosPushService.instance.syncRegistration(
        api: widget.api,
        storeId: nextStoreId,
        deviceName: widget.session.terminalName ?? 'SelfX Store Display',
      ),
    );
    unawaited(_loadShopAvailability(overrideStoreId: nextStoreId));
    _loadBoardData(manual: true, overrideStoreId: nextStoreId);
  }

  void _snack(String message, {bool isError = false, bool isWarning = false}) {
    if (!mounted) return;
    PosToast.show(
      message,
      tone: isError
          ? PosToastTone.error
          : (isWarning ? PosToastTone.warning : PosToastTone.success),
    );
  }

  void _playTransitionChime() {
    if (_soundOn) {
      PosSoundService.play(PosSoundEffect.cartAdd, widget.printerConfig);
    }
  }

  // ============================================================================
  // Order Stage Transitions
  // ============================================================================

  Future<bool> _transitionOrder(
    PosUnifiedOrder order,
    String toStatus, {
    String? reason,
    String? successMsg,
  }) async {
    try {
      await widget.api.transitionOrder(order.id, toStatus, reason: reason);
      final nowIso = DateTime.now().toIso8601String();
      if (mounted) {
        setState(() {
          _orders = _orders.map((o) {
            if (o.id != order.id) return o;
            return o.copyWith(
              status: toStatus,
              updatedAt: nowIso,
              dispatchedAt: toStatus == 'out_for_delivery' ? nowIso : o.dispatchedAt,
              deliveredAt: (toStatus == 'picked_up' || toStatus == 'delivered')
                  ? nowIso
                  : o.deliveredAt,
            );
          }).toList();
        });
      }
      _playTransitionChime();
      if (successMsg != null && successMsg.isNotEmpty) {
        _snack(successMsg);
      }
      return true;
    } catch (e) {
      _snack(e.toString(), isError: true);
      return false;
    }
  }

  Future<void> _withOrderBusy(String orderId, Future<void> Function() fn) async {
    setState(() => _busyOrderIds.add(orderId));
    try {
      await fn();
    } finally {
      if (mounted) {
        setState(() => _busyOrderIds.remove(orderId));
      }
    }
  }

  Future<void> _handleAcceptAndPack(PosUnifiedOrder order) async {
    await _withOrderBusy(order.id, () async {
      final acceptedOk = await _transitionOrder(order, 'accepted');
      if (!acceptedOk) {
        await _loadBoardData();
        return;
      }
      final packingOk = await _transitionOrder(
        order.copyWith(status: 'accepted'),
        'packing',
        successMsg: '${order.number} accepted and moved to Packing',
      );
      if (!packingOk) {
        _snack('${order.number} was accepted, but could not start packing yet.', isWarning: true);
      }
      await _loadBoardData();
    });
  }

  Future<void> _handleSingleTransition(
    PosUnifiedOrder order,
    String toStatus,
    String label,
  ) async {
    await _withOrderBusy(order.id, () async {
      final ok = await _transitionOrder(
        order,
        toStatus,
        successMsg: '${order.number} $label',
      );
      if (!ok) {
        await _loadBoardData();
      }
    });
  }

  // ============================================================================
  // Persisted Line Pick Checklist (Optimistic Update + Rollback on Error)
  // ============================================================================

  Future<String?> _resolveLineId(
    PosUnifiedOrder order,
    PosOrderLine line,
    int lineIndex,
  ) async {
    if (line.id != null && line.id!.isNotEmpty) return line.id;
    final cached = _resolvedLineIds[order.id]?[lineIndex];
    if (cached != null && cached.isNotEmpty) return cached;

    try {
      final detail = await widget.api.fetchOrderDetail(order.id);
      final rawLines = detail['lines'] is List ? detail['lines'] as List : const [];
      final detailLines = rawLines
          .whereType<Map>()
          .map((e) => PosOrderLine.fromJson(Map<String, dynamic>.from(e)))
          .toList();
      final map = <int, String>{};
      for (var i = 0; i < detailLines.length; i++) {
        if (detailLines[i].id != null) map[i] = detailLines[i].id!;
      }
      _resolvedLineIds[order.id] = map;
      if (lineIndex < detailLines.length && detailLines[lineIndex].id != null) {
        return detailLines[lineIndex].id;
      }
      for (final dl in detailLines) {
        if ((line.storeItemId != null && dl.storeItemId == line.storeItemId) ||
            dl.name == line.name) {
          if (dl.id != null) return dl.id;
        }
      }
    } catch (_) {}
    return null;
  }

  void _applyLinePatch(
    String orderId,
    String? lineId,
    int fallbackIndex,
    PosOrderLine Function(PosOrderLine) transform,
  ) {
    setState(() {
      _orders = _orders.map((o) {
        if (o.id != orderId) return o;
        final updated = <PosOrderLine>[];
        for (var i = 0; i < o.lines.length; i++) {
          final l = o.lines[i];
          final match = (lineId != null && lineId.isNotEmpty && l.id == lineId) ||
              ((lineId == null || lineId.isEmpty) && i == fallbackIndex);
          updated.add(match ? transform(l) : l);
        }
        return o.copyWith(lines: updated);
      }).toList();
    });
  }

  Future<void> _handleToggleLinePick(
    PosUnifiedOrder order,
    PosOrderLine line,
    int originalIndex,
  ) async {
    if (!_canPickLines) {
      _snack('You do not have permission to update pick status.', isWarning: true);
      return;
    }
    final key = '${order.id}:${line.id ?? originalIndex}';
    if (_pickingLineKeys.contains(key)) return;

    final nextStatus = line.isPicked ? 'pending' : 'picked';
    final nextQty = line.isPicked ? 0.0 : line.qty;
    final prevLine = line;

    setState(() => _pickingLineKeys.add(key));
    // Optimistic update
    _applyLinePatch(
      order.id,
      line.id,
      originalIndex,
      (l) => l.copyWith(pickResult: nextStatus, pickedQty: nextQty),
    );

    try {
      final lineId = await _resolveLineId(order, line, originalIndex);
      if (lineId == null) {
        _applyLinePatch(order.id, line.id, originalIndex, (_) => prevLine);
        _snack('Could not resolve order line ID for persistence.', isError: true);
        return;
      }

      await widget.api.pickOrderLine(
        order.id,
        lineId,
        status: nextStatus,
        pickedQty: nextQty,
      );
      _playTransitionChime();
    } catch (e) {
      // Rollback on failure
      _applyLinePatch(order.id, line.id, originalIndex, (_) => prevLine);
      _snack('Pick update failed: $e', isError: true);
    } finally {
      if (mounted) {
        setState(() => _pickingLineKeys.remove(key));
      }
    }
  }

  // ============================================================================
  // Cloud Reprint & Local ESC/POS Thermal Slip
  // ============================================================================

  Future<void> _handleCloudReprint(
    PosUnifiedOrder order, {
    required String copyType,
  }) async {
    final activeDeptId =
        copyType == 'store_copy' && _departmentFilter != 'all' ? _departmentFilter : null;

    if (_printers.isEmpty) {
      await _handleLocalThermalSlip(order, invoice: copyType == 'customer_receipt');
      return;
    }

    try {
      await widget.api.reprintOrderCloud(
        storeId: _activeStoreId,
        orderId: order.id,
        copyType: copyType,
        departmentId: activeDeptId,
      );
      _snack(
        copyType == 'store_copy'
            ? 'Packing slip queued to cloud printer for ${order.number}'
            : 'Customer invoice queued to cloud printer for ${order.number}',
      );
      if (_scaffoldKey.currentState?.isEndDrawerOpen ?? false) {
        await _loadPrintJobs();
      }
    } catch (e) {
      _snack('Cloud print failed: $e', isError: true);
    }
  }

  Future<void> _autoPrintIncomingOnlineOrders(
    List<PosUnifiedOrder> orders,
  ) async {
    for (final order in orders) {
      if (!mounted) return;
      final scopedOrder = _departmentFilter != 'all'
          ? order.copyWith(
              lines: StoreDisplayLogic.scopedLines(order, _departmentFilter),
            )
          : order;
      await PosPrinterService.autoPrintOnlineOrder(
        config: widget.printerConfig,
        storeName: _activeStoreName,
        order: scopedOrder,
        api: widget.api,
        storeId: _activeStoreId,
        printerSettings: widget.printerConfig.receiptOverrides,
      );
    }
  }

  Future<void> _handleLocalThermalSlip(
    PosUnifiedOrder order, {
    bool invoice = false,
  }) async {
    try {
      final scopedOrder = _departmentFilter != 'all' && !invoice
          ? order.copyWith(lines: StoreDisplayLogic.scopedLines(order, _departmentFilter))
          : order;
      final bytes = invoice
          ? PosPrinterService.buildOrderReceiptEscPos(
              storeName: _activeStoreName,
              order: scopedOrder,
              printerSettings: widget.printerConfig.receiptOverrides,
              printQueueToken: widget.printerConfig.printQueueToken,
              paperMm: widget.printerConfig.paperMm,
            )
          : PosPrinterService.buildPackingSlipEscPos(
              storeName: _activeStoreName,
              order: scopedOrder,
              paperMm: widget.printerConfig.paperMm,
            );
      final msg = await PosPrinterService.printRawBytes(
        config: widget.printerConfig,
        escPosBytes: bytes,
        api: widget.api,
        storeId: _activeStoreId,
        saleId: order.saleId,
        copiesOverride: 1,
        purpose: invoice ? 'customer_receipt' : 'store_copy',
      );
      _snack(msg);
    } catch (e) {
      _snack('Local print failed: $e', isError: true);
    }
  }

  Future<void> _handleCopyA4InvoiceUrl(PosUnifiedOrder order) async {
    if (order.saleId == null || order.saleId!.isEmpty) {
      _snack('A4 Tax Invoice PDF will be available once this order is invoiced.');
      return;
    }
    final url = widget.api.invoicePdfUrl(order.saleId!);
    await Clipboard.setData(ClipboardData(text: url));
    _snack('A4 Tax Invoice PDF link copied to clipboard');
  }

  // ============================================================================
  // Modals (Reject, Est. Delivery, Pick Exception OOS/Sub, Assign Driver)
  // ============================================================================

  /// Routes Store Display order rejections through `POST /api/v1/orders/{id}/cancel`
  /// with `target_status: 'rejected'` so prepaid/wallet refunds, coupon releases,
  /// loyalty reversals, and stock restocks all run server-side (`F-11`).
  Future<bool> _rejectOrderViaCancel(
    PosUnifiedOrder order, {
    required String reason,
  }) async {
    try {
      await widget.api.cancelOrder(
        order.id,
        reason: reason,
        targetStatus: 'rejected',
      );
      final nowIso = DateTime.now().toUtc().toIso8601String();
      if (mounted) {
        setState(() {
          _orders = _orders.map((o) {
            if (o.id != order.id) return o;
            return o.copyWith(status: 'rejected', updatedAt: nowIso);
          }).toList();
        });
      }
      _playTransitionChime();
      _snack('${order.number} rejected');
      return true;
    } catch (e) {
      _snack(e.toString(), isError: true);
      return false;
    }
  }

  Future<void> _openRejectModal(PosUnifiedOrder order) async {
    await showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (_) => _RejectOrderDialog(
        order: order,
        onConfirm: (reason) => _rejectOrderViaCancel(order, reason: reason),
      ),
    );
  }

  Future<void> _openEstDeliveryModal(PosUnifiedOrder order) async {
    var selectedDate = (order.estimatedDeliveryDate != null &&
            DateTime.tryParse(order.estimatedDeliveryDate!) != null)
        ? DateTime.parse(order.estimatedDeliveryDate!)
        : DateTime.now();
    var noteText = order.estimatedDeliveryNote ?? '';
    var notifyCustomer = true;
    var saving = false;

    await showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModalState) {
          final isoDate = DateFormat('yyyy-MM-dd').format(selectedDate);
          final niceDate = DateFormat('EEE, d MMM yyyy').format(selectedDate);
          return PosGradientModal(
            eyebrow: 'DELIVERY PROMISE',
            title: 'Estimated Delivery Date',
            subtitle: '${order.number} · ${order.customerName}',
            icon: Icons.calendar_today_rounded,
            maxWidth: 460,
            maxHeight: 500,
            onClose: saving ? null : () => Navigator.of(ctx).pop(),
            body: SingleChildScrollView(
              padding: const EdgeInsets.all(18),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    'Delivery Date',
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w700,
                      color: PosTheme.inkOf(ctx),
                    ),
                  ),
                  const SizedBox(height: 6),
                  InkWell(
                    onTap: saving
                        ? null
                        : () async {
                            final picked = await showDatePicker(
                              context: ctx,
                              initialDate: selectedDate,
                              firstDate: DateTime.now().subtract(const Duration(days: 1)),
                              lastDate: DateTime.now().add(const Duration(days: 180)),
                            );
                            if (picked != null) {
                              setModalState(() => selectedDate = picked);
                            }
                          },
                    borderRadius: BorderRadius.circular(12),
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                      decoration: BoxDecoration(
                        color: PosTheme.mutedSurfaceOf(ctx),
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: PosTheme.borderOf(ctx)),
                      ),
                      child: Row(
                        children: [
                          const Icon(Icons.event_rounded, size: 17, color: PosTheme.accentViolet),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Text(
                              '$niceDate ($isoDate)',
                              style: TextStyle(
                                fontSize: 13,
                                fontWeight: FontWeight.w700,
                                color: PosTheme.inkOf(ctx),
                              ),
                            ),
                          ),
                          const Text(
                            'Change',
                            style: TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w700,
                              color: PosTheme.accentViolet,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                  const SizedBox(height: 14),
                  Text(
                    'Promise Note / Slot Label (Optional)',
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w700,
                      color: PosTheme.inkOf(ctx),
                    ),
                  ),
                  const SizedBox(height: 6),
                  TextFormField(
                    initialValue: noteText,
                    maxLength: 240,
                    onChanged: (v) => noteText = v,
                    decoration: const InputDecoration(
                      hintText: 'e.g. Evening slot 5 PM – 8 PM, fragile item',
                      counterText: '',
                    ),
                  ),
                  const SizedBox(height: 12),
                  Material(
                    color: PosTheme.mutedSurfaceOf(ctx),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(12),
                      side: BorderSide(color: PosTheme.borderOf(ctx)),
                    ),
                    clipBehavior: Clip.antiAlias,
                    child: CheckboxListTile(
                      value: notifyCustomer,
                      dense: true,
                      controlAffinity: ListTileControlAffinity.leading,
                      activeColor: PosTheme.accentViolet,
                      title: Text(
                        'Notify customer about updated delivery estimate',
                        style: TextStyle(
                          fontSize: 12.5,
                          fontWeight: FontWeight.w600,
                          color: PosTheme.inkOf(ctx),
                        ),
                      ),
                      onChanged: saving
                          ? null
                          : (v) => setModalState(() => notifyCustomer = v ?? true),
                    ),
                  ),
                ],
              ),
            ),
            footer: Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                OutlinedButton(
                  onPressed: saving ? null : () => Navigator.of(ctx).pop(),
                  child: const Text('Cancel'),
                ),
                const SizedBox(width: 8),
                ElevatedButton(
                  onPressed: saving
                      ? null
                      : () async {
                          setModalState(() => saving = true);
                          try {
                            final trimmedNote = noteText.trim();
                            final res = await widget.api.updateEstimatedDelivery(
                              order.id,
                              date: isoDate,
                              note: trimmedNote,
                              notifyCustomer: notifyCustomer,
                            );
                            final label = res['estimated_delivery_label']?.toString() ??
                                'Est: ${StoreDisplayLogic.formatShortDate(isoDate)}';
                            if (mounted) {
                              setState(() {
                                _orders = _orders.map((o) {
                                  if (o.id != order.id) return o;
                                  return o.copyWith(
                                    estimatedDeliveryDate: isoDate,
                                    estimatedDeliveryLabel: label,
                                    estimatedDeliveryNote: trimmedNote,
                                  );
                                }).toList();
                              });
                            }
                            _snack('Estimated delivery updated for ${order.number}');
                            if (ctx.mounted) Navigator.of(ctx).pop();
                            unawaited(_loadBoardData());
                          } catch (e) {
                            _snack('Failed to update estimate: $e', isError: true);
                            if (ctx.mounted) setModalState(() => saving = false);
                          }
                        },
                  child: Text(saving ? 'Saving...' : 'Save Estimate'),
                ),
              ],
            ),
          );
        },
      ),
    );
  }

  Future<void> _openPickExceptionModal(
    PosUnifiedOrder order,
    PosOrderLine line,
    int originalIndex,
  ) async {
    await showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (_) => _PickExceptionDialog(
        api: widget.api,
        storeId: _activeStoreId,
        order: order,
        line: line,
        onError: (msg) => _snack(msg, isError: true),
        onSubmit: ({
          required String mode,
          String? substituteItemId,
          String? substituteName,
          String? note,
        }) async {
          final lineId = await _resolveLineId(order, line, originalIndex);
          if (lineId == null) {
            _snack('Could not resolve order line ID.', isError: true);
            return false;
          }
          final pickedQty = mode == 'substituted' ? line.qty : 0.0;
          await widget.api.pickOrderLine(
            order.id,
            lineId,
            status: mode,
            pickedQty: pickedQty,
            substituteItemId: mode == 'substituted' ? substituteItemId : null,
            substituteName: mode == 'substituted' ? substituteName : null,
            note: note,
          );
          _applyLinePatch(
            order.id,
            lineId,
            originalIndex,
            (l) => l.copyWith(
              pickResult: mode,
              pickedQty: pickedQty,
              substituteItemId: mode == 'substituted' ? substituteItemId : null,
              clearSubstituteItemId: mode != 'substituted',
              substituteName: mode == 'substituted' ? substituteName : null,
              clearSubstituteName:
                  mode != 'substituted' || substituteName == null || substituteName.isEmpty,
              pickNote: note,
              clearPickNote: note == null || note.isEmpty,
            ),
          );
          _snack(
            mode == 'unavailable'
                ? 'Marked "${line.name}" as Out of Stock'
                : (mode == 'damaged'
                    ? 'Marked "${line.name}" as Damaged'
                    : 'Substituted "${line.name}"'),
          );
          unawaited(_loadBoardData());
          return true;
        },
      ),
    );
  }

  Future<void> _openAssignDriverModal(PosUnifiedOrder order) async {
    var drivers = <DeliveryDriverDto>[];
    var loading = true;
    String? assigningId;
    var query = '';
    String? loadError;
    var initiated = false;

    await showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModalState) {
          if (!initiated) {
            initiated = true;
            widget.api.fetchDeliveryDrivers().then((list) {
              if (!ctx.mounted) return;
              setModalState(() {
                drivers = list;
                loading = false;
              });
            }).catchError((e) {
              if (!ctx.mounted) return;
              setModalState(() {
                loadError = e.toString();
                loading = false;
              });
            });
          }

          final q = query.trim().toLowerCase();
          final filtered = drivers.where((d) {
            if (q.isEmpty) return true;
            return d.name.toLowerCase().contains(q) ||
                (d.phone ?? '').toLowerCase().contains(q) ||
                (d.vehicleNumber ?? '').toLowerCase().contains(q);
          }).toList()
            ..sort((a, b) => (b.isOnline ? 1 : 0).compareTo(a.isOnline ? 1 : 0));

          return PosGradientModal(
            eyebrow: 'DELIVERY DISPATCH',
            title: order.deliveryStaffId != null
                ? 'Change Delivery Driver'
                : 'Assign Delivery Driver',
            subtitle: '${order.number} · ${order.customerName}',
            icon: Icons.two_wheeler_rounded,
            maxWidth: 480,
            maxHeight: 600,
            onClose: assigningId != null ? null : () => Navigator.of(ctx).pop(),
            body: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  TextField(
                    onChanged: (v) => setModalState(() => query = v),
                    decoration: const InputDecoration(
                      hintText: 'Search driver by name, phone, vehicle...',
                      prefixIcon: Icon(Icons.search_rounded, size: 17),
                      isDense: true,
                    ),
                  ),
                  const SizedBox(height: 12),
                  Flexible(
                    child: loading
                        ? const Padding(
                            padding: EdgeInsets.symmetric(vertical: 32),
                            child: Center(child: CircularProgressIndicator(strokeWidth: 2.5)),
                          )
                        : loadError != null
                            ? Padding(
                                padding: const EdgeInsets.symmetric(vertical: 24),
                                child: Text(
                                  'Failed to load drivers: $loadError',
                                  style: const TextStyle(color: PosTheme.rose, fontSize: 12.5),
                                ),
                              )
                            : filtered.isEmpty
                                ? Container(
                                    width: double.infinity,
                                    padding: const EdgeInsets.symmetric(vertical: 28, horizontal: 16),
                                    decoration: BoxDecoration(
                                      color: PosTheme.mutedSurfaceOf(ctx),
                                      borderRadius: BorderRadius.circular(14),
                                      border: Border.all(color: PosTheme.borderOf(ctx)),
                                    ),
                                    child: Column(
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        Text(
                                          'No delivery drivers available',
                                          style: TextStyle(
                                            fontSize: 13,
                                            fontWeight: FontWeight.w700,
                                            color: PosTheme.inkOf(ctx),
                                          ),
                                        ),
                                        const SizedBox(height: 4),
                                        Text(
                                          'Add drivers in Delivery Desk to assign dispatches.',
                                          style: TextStyle(
                                            fontSize: 11.5,
                                            color: PosTheme.mutedInkOf(ctx),
                                          ),
                                        ),
                                      ],
                                    ),
                                  )
                                : ListView.separated(
                                    shrinkWrap: true,
                                    itemCount: filtered.length,
                                    separatorBuilder: (_, _) => const SizedBox(height: 8),
                                    itemBuilder: (_, idx) {
                                      final driver = filtered[idx];
                                      final isAssigned = order.deliveryStaffId == driver.id;
                                      final isBusy = assigningId == driver.id;
                                      return InkWell(
                                        onTap: assigningId != null
                                            ? null
                                            : () async {
                                                setModalState(() => assigningId = driver.id);
                                                try {
                                                  await widget.api.assignDeliveryDriver(
                                                    order.id,
                                                    staffId: driver.id,
                                                    staffName: driver.name,
                                                    staffPhone: driver.phone,
                                                  );
                                                  if (mounted) {
                                                    setState(() {
                                                      _orders = _orders.map((o) {
                                                        if (o.id != order.id) return o;
                                                        return o.copyWith(
                                                          status: 'partner_assigned',
                                                          deliveryStatus: 'assigned',
                                                          deliveryStaffId: driver.id,
                                                          deliveryStaffName: driver.name,
                                                          deliveryStaffPhone: driver.phone,
                                                        );
                                                      }).toList();
                                                    });
                                                  }
                                                  _playTransitionChime();
                                                  _snack(
                                                    'Assigned ${driver.name} to ${order.number}',
                                                  );
                                                  if (ctx.mounted) Navigator.of(ctx).pop();
                                                  unawaited(_loadBoardData());
                                                } catch (e) {
                                                  _snack(
                                                    'Could not assign driver: $e',
                                                    isError: true,
                                                  );
                                                  if (ctx.mounted) {
                                                    setModalState(() => assigningId = null);
                                                  }
                                                }
                                              },
                                        borderRadius: BorderRadius.circular(14),
                                        child: Container(
                                          padding: const EdgeInsets.all(11),
                                          decoration: BoxDecoration(
                                            color: isAssigned
                                                ? PosTheme.accentSoft.withValues(
                                                    alpha: PosTheme.isDark(ctx) ? 0.16 : 0.75,
                                                  )
                                                : PosTheme.surfaceOf(ctx),
                                            borderRadius: BorderRadius.circular(14),
                                            border: Border.all(
                                              color: isAssigned
                                                  ? PosTheme.accentViolet
                                                  : PosTheme.borderOf(ctx),
                                            ),
                                          ),
                                          child: Row(
                                            children: [
                                              Container(
                                                width: 36,
                                                height: 36,
                                                alignment: Alignment.center,
                                                decoration: BoxDecoration(
                                                  shape: BoxShape.circle,
                                                  color: isAssigned
                                                      ? PosTheme.accentViolet
                                                      : PosTheme.mutedSurfaceOf(ctx),
                                                ),
                                                child: Text(
                                                  driver.initials,
                                                  style: TextStyle(
                                                    fontSize: 12,
                                                    fontWeight: FontWeight.w800,
                                                    color: isAssigned
                                                        ? Colors.white
                                                        : PosTheme.inkOf(ctx),
                                                  ),
                                                ),
                                              ),
                                              const SizedBox(width: 10),
                                              Expanded(
                                                child: Column(
                                                  crossAxisAlignment: CrossAxisAlignment.start,
                                                  children: [
                                                    Row(
                                                      children: [
                                                        Flexible(
                                                          child: Text(
                                                            driver.name,
                                                            maxLines: 1,
                                                            overflow: TextOverflow.ellipsis,
                                                            style: TextStyle(
                                                              fontSize: 13,
                                                              fontWeight: FontWeight.w700,
                                                              color: PosTheme.inkOf(ctx),
                                                            ),
                                                          ),
                                                        ),
                                                        const SizedBox(width: 6),
                                                        Container(
                                                          width: 8,
                                                          height: 8,
                                                          decoration: BoxDecoration(
                                                            shape: BoxShape.circle,
                                                            color: driver.isOnline
                                                                ? PosTheme.emeraldBright
                                                                : PosTheme.inkMutedLight,
                                                          ),
                                                        ),
                                                      ],
                                                    ),
                                                    const SizedBox(height: 2),
                                                    Text(
                                                      [
                                                        if (driver.phone != null) driver.phone!,
                                                        if (driver.vehicleType != null)
                                                          driver.vehicleType!,
                                                        if (driver.vehicleNumber != null)
                                                          driver.vehicleNumber!,
                                                      ].join(' · '),
                                                      maxLines: 1,
                                                      overflow: TextOverflow.ellipsis,
                                                      style: TextStyle(
                                                        fontSize: 11,
                                                        color: PosTheme.mutedInkOf(ctx),
                                                      ),
                                                    ),
                                                  ],
                                                ),
                                              ),
                                              const SizedBox(width: 8),
                                              if (isBusy)
                                                const SizedBox(
                                                  width: 16,
                                                  height: 16,
                                                  child: CircularProgressIndicator(strokeWidth: 2),
                                                )
                                              else if (isAssigned)
                                                Container(
                                                  padding: const EdgeInsets.symmetric(
                                                    horizontal: 8,
                                                    vertical: 3,
                                                  ),
                                                  decoration: BoxDecoration(
                                                    color: PosTheme.accentViolet,
                                                    borderRadius: BorderRadius.circular(6),
                                                  ),
                                                  child: const Text(
                                                    'Assigned',
                                                    style: TextStyle(
                                                      fontSize: 10.5,
                                                      fontWeight: FontWeight.w700,
                                                      color: Colors.white,
                                                    ),
                                                  ),
                                                )
                                              else
                                                Container(
                                                  padding: const EdgeInsets.symmetric(
                                                    horizontal: 8,
                                                    vertical: 3,
                                                  ),
                                                  decoration: BoxDecoration(
                                                    color: PosTheme.mutedSurfaceOf(ctx),
                                                    borderRadius: BorderRadius.circular(6),
                                                    border: Border.all(
                                                      color: PosTheme.borderOf(ctx),
                                                    ),
                                                  ),
                                                  child: Text(
                                                    '${driver.activeOrdersCount} active',
                                                    style: TextStyle(
                                                      fontSize: 10.5,
                                                      fontWeight: FontWeight.w600,
                                                      color: PosTheme.mutedInkOf(ctx),
                                                    ),
                                                  ),
                                                ),
                                            ],
                                          ),
                                        ),
                                      );
                                    },
                                  ),
                  ),
                ],
              ),
            ),
            footer: Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                OutlinedButton(
                  onPressed: assigningId != null ? null : () => Navigator.of(ctx).pop(),
                  child: const Text('Cancel'),
                ),
              ],
            ),
          );
        },
      ),
    );
  }

  // ============================================================================
  // Printer EndDrawer Actions
  // ============================================================================

  Future<void> _handleTestPrint(CloudPrinterDto printer) async {
    setState(() => _testingPrinterId = printer.id);
    try {
      await widget.api.testPrint(printer.id, storeId: _activeStoreId);
      _snack('Test print queued on ${printer.name}');
      await _loadPrintJobs();
    } catch (e) {
      _snack('Test print failed: $e', isError: true);
    } finally {
      if (mounted) setState(() => _testingPrinterId = null);
    }
  }

  Future<void> _handleRetryJob(PrintJobDto job) async {
    setState(() => _retryingJobId = job.id);
    try {
      await widget.api.retryPrintJob(
        job.id,
        storeId: _activeStoreId,
        fallbackJob: job,
      );
      _snack('Print job re-queued for printing.');
      await _loadPrintJobs();
    } catch (e) {
      _snack('Retry failed: $e', isError: true);
    } finally {
      if (mounted) setState(() => _retryingJobId = null);
    }
  }

  // ============================================================================
  // Build
  // ============================================================================

  @override
  Widget build(BuildContext context) {
    final dark = PosTheme.isDark(context);
    final width = MediaQuery.of(context).size.width;

    // 5-stage filtering pipeline matching web store-display/page.tsx
    final channelScoped = StoreDisplayLogic.filterChannelScoped(
      _orders,
      kioskPickupEnabled: _kioskPickupEnabled,
      channelScope: _channelScope,
    );
    final olderHiddenCount = channelScoped
        .where((o) => !StoreDisplayLogic.isWithinWindow(o, now: _now))
        .length;
    final timeScoped = StoreDisplayLogic.filterTimeScoped(
      channelScoped,
      showOlder: _showOlder,
      now: _now,
    );
    final deptCounts = StoreDisplayLogic.computeDepartmentCounts(timeScoped, _departments);
    final deptFiltered = _departmentFilter == 'all'
        ? timeScoped
        : timeScoped
            .where((o) => StoreDisplayLogic.orderMatchesDepartment(o, _departmentFilter))
            .toList();
    final quickCounts = StoreDisplayLogic.computeQuickCounts(deptFiltered, now: _now);
    final visible = StoreDisplayLogic.filterVisible(
      timeScoped,
      departmentId: _departmentFilter,
      quickFilter: _quickFilter,
      searchQuery: _search,
      now: _now,
    );
    final buckets = StoreDisplayLogic.bucketOrders(visible);
    final activeDeptObj = _departmentFilter == 'all'
        ? null
        : _departments.cast<WarehouseDepartmentDto?>().firstWhere(
              (d) => d?.id == _departmentFilter,
              orElse: () => null,
            );

    final gridOrders = switch (_gridStageFilter) {
      StoreDisplayStage.incoming => buckets.incoming,
      StoreDisplayStage.packing => buckets.packing,
      StoreDisplayStage.ready => buckets.ready,
      StoreDisplayStage.dispatched => buckets.dispatched,
      _ => [
          ...buckets.incoming,
          ...buckets.packing,
          ...buckets.ready,
          ...buckets.dispatched,
        ],
    };

    return Scaffold(
      key: _scaffoldKey,
      backgroundColor: PosTheme.canvasOf(context),
      endDrawer: _buildPrinterEndDrawer(context),
      body: SafeArea(
        child: Column(
          children: [
            _buildHeaderRow1(context, dark: dark, width: width),
            _buildFilterRow2(
              context,
              width: width,
              olderHiddenCount: olderHiddenCount,
              deptCounts: deptCounts,
              quickCounts: quickCounts,
              buckets: buckets,
            ),
            Expanded(
              child: _loadingOrders
                  ? const Center(
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          CircularProgressIndicator(strokeWidth: 2.5),
                          SizedBox(height: 10),
                          Text(
                            'Loading online fulfillment orders...',
                            style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
                          ),
                        ],
                      ),
                    )
                  : _viewMode == 'columns'
                      ? _buildKanbanBoard(
                          context,
                          buckets: buckets,
                          activeDeptObj: activeDeptObj,
                        )
                      : _buildGridBoard(
                          context,
                          orders: gridOrders,
                          activeDeptObj: activeDeptObj,
                        ),
            ),
          ],
        ),
      ),
    );
  }

  // ============================================================================
  // ROW 1: Compact Single-Line Header (ZERO POS Terminal button!)
  // ============================================================================

  Widget _buildHeaderRow1(
    BuildContext context, {
    required bool dark,
    required double width,
  }) {
    final rawLogo = dark && (widget.session.tenantDarkLogoUrl?.isNotEmpty ?? false)
        ? widget.session.tenantDarkLogoUrl
        : widget.session.tenantLogoUrl;
    final logoUrl = resolveMediaUrl(widget.session.baseUrl, rawLogo);
    final printerSummary = _computePrinterPillMeta();
    final isCompact = width < 600;

    if (isCompact) {
      return Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
        decoration: BoxDecoration(
          color: PosTheme.surfaceOf(context),
          border: Border(bottom: BorderSide(color: PosTheme.borderOf(context))),
        ),
        child: Row(
          children: [
            if (!widget.embeddedInMobileShell) ...[
              _iconButtonBox(
                context,
                icon: Icons.arrow_back_rounded,
                tooltip: _isWarehouse ? 'Back to Warehouse Hub' : 'Back to Workspaces',
                onTap: widget.onBackToWorkspaces,
              ),
              const SizedBox(width: 8),
            ],
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    _activeStoreName,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontSize: 14,
                      fontWeight: FontWeight.w800,
                      color: PosTheme.inkOf(context),
                    ),
                  ),
                  Text(
                    'Live · ${DateFormat('hh:mm a').format(_now)}',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontSize: 10.5,
                      fontWeight: FontWeight.w600,
                      color: PosTheme.mutedInkOf(context),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(width: 6),
            ShopOpenStatusPill(
              isOpen: _shopOpen,
              loading: _loadingShopAvailability,
              canToggle: _canToggleShopOpen,
              compact: true,
              height: 32,
              storeName: _activeStoreName,
              onToggle: _handleShopOpenToggle,
            ),
            const SizedBox(width: 6),
            InkWell(
              key: const ValueKey('sds-printer-status-pill'),
              onTap: () {
                _scaffoldKey.currentState?.openEndDrawer();
                unawaited(_loadPrintJobs());
              },
              borderRadius: BorderRadius.circular(10),
              child: Container(
                height: 34,
                padding: const EdgeInsets.symmetric(horizontal: 8),
                decoration: BoxDecoration(
                  color: printerSummary.bg.withValues(alpha: dark ? 0.18 : 1),
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: printerSummary.border),
                ),
                child: Icon(Icons.print_outlined, size: 16, color: printerSummary.fg),
              ),
            ),
            const SizedBox(width: 4),
            PopupMenuButton<String>(
              tooltip: 'Display options',
              onSelected: (v) {
                switch (v) {
                  case 'refresh':
                    if (!_refreshing) _loadBoardData(manual: true);
                  case 'products':
                    _openProductsSheet();
                  case 'view':
                    setState(() => _viewMode = _viewMode == 'columns' ? 'grid' : 'columns');
                  case 'sound':
                    setState(() => _soundOn = !_soundOn);
                  case 'theme':
                    widget.onToggleTheme();
                }
              },
              itemBuilder: (_) => [
                const PopupMenuItem(value: 'refresh', child: Text('Refresh Board')),
                if (_canViewProducts)
                  const PopupMenuItem(value: 'products', child: Text('Products & OOS')),
                PopupMenuItem(
                  value: 'view',
                  child: Text(_viewMode == 'columns' ? 'Compact Grid View' : 'Stage Tabs View'),
                ),
                PopupMenuItem(
                  value: 'sound',
                  child: Text(_soundOn ? 'Mute Order Chime' : 'Enable Order Chime'),
                ),
                PopupMenuItem(
                  value: 'theme',
                  child: Text(dark ? 'Light Mode' : 'Dark Mode'),
                ),
              ],
              child: SizedBox(
                width: 36,
                height: 36,
                child: Icon(Icons.more_vert_rounded, color: PosTheme.inkOf(context)),
              ),
            ),
          ],
        ),
      );
    }

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
      decoration: BoxDecoration(
        color: PosTheme.surfaceOf(context),
        border: Border(bottom: BorderSide(color: PosTheme.borderOf(context))),
      ),
      child: Row(
        children: [
          // Back button
          _iconButtonBox(
            context,
            icon: Icons.arrow_back_rounded,
            tooltip: _isWarehouse ? 'Back to Warehouse Hub' : 'Back to Workspaces',
            onTap: widget.onBackToWorkspaces,
          ),
          const SizedBox(width: 10),

          // Store Logo or Fallback Badge
          if (logoUrl != null)
            ClipRRect(
              borderRadius: BorderRadius.circular(8),
              child: Image.network(
                logoUrl,
                height: 30,
                width: 86,
                fit: BoxFit.contain,
                errorBuilder: (_, _, _) => _fallbackLocationBadge(),
              ),
            )
          else
            _fallbackLocationBadge(),
          const SizedBox(width: 10),

          // Location Name + WAREHOUSE / RETAIL STORE Pill + Live Dot + Clock
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Flexible(
                      child: Text(
                        _activeStoreName,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 14.5,
                          fontWeight: FontWeight.w800,
                          letterSpacing: -0.2,
                          color: PosTheme.inkOf(context),
                        ),
                      ),
                    ),
                    const SizedBox(width: 6),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                      decoration: BoxDecoration(
                        color: (_isWarehouse ? PosTheme.amberBg : PosTheme.accentFaint)
                            .withValues(alpha: dark ? 0.16 : 1),
                        borderRadius: BorderRadius.circular(6),
                        border: Border.all(
                          color: _isWarehouse
                              ? PosTheme.amber.withValues(alpha: 0.45)
                              : PosTheme.accentViolet.withValues(alpha: 0.35),
                        ),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Icon(
                            _isWarehouse ? Icons.warehouse_rounded : Icons.storefront_rounded,
                            size: 11,
                            color: _isWarehouse ? PosTheme.amber : PosTheme.accentViolet,
                          ),
                          if (width >= 560) ...[
                            const SizedBox(width: 4),
                            Text(
                              _isWarehouse ? 'WAREHOUSE' : 'RETAIL STORE',
                              style: TextStyle(
                                fontSize: 9.5,
                                fontWeight: FontWeight.w800,
                                letterSpacing: 0.4,
                                color: _isWarehouse ? PosTheme.amber : PosTheme.accentViolet,
                              ),
                            ),
                          ],
                        ],
                      ),
                    ),
                    if (!_canManageOrders) ...[
                      const SizedBox(width: 5),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                        decoration: BoxDecoration(
                          color: PosTheme.mutedSurfaceOf(context),
                          borderRadius: BorderRadius.circular(6),
                          border: Border.all(color: PosTheme.borderOf(context)),
                        ),
                        child: Text(
                          'View Only',
                          style: TextStyle(
                            fontSize: 9.5,
                            fontWeight: FontWeight.w700,
                            color: PosTheme.mutedInkOf(context),
                          ),
                        ),
                      ),
                    ],
                  ],
                ),
                const SizedBox(height: 2),
                Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    // Live green halo dot
                    Container(
                      width: 10,
                      height: 10,
                      alignment: Alignment.center,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: PosTheme.emeraldBright.withValues(alpha: 0.22),
                      ),
                      child: Container(
                        width: 6,
                        height: 6,
                        decoration: const BoxDecoration(
                          shape: BoxShape.circle,
                          color: PosTheme.emeraldBright,
                        ),
                      ),
                    ),
                    const SizedBox(width: 4),
                    Text(
                      'Live',
                      style: TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w700,
                        color: PosTheme.mutedInkOf(context),
                      ),
                    ),
                    Text(
                      ' · ',
                      style: TextStyle(
                        fontSize: 11,
                        color: PosTheme.mutedInkOf(context).withValues(alpha: 0.5),
                      ),
                    ),
                    Flexible(
                      child: Text(
                        DateFormat('hh:mm:ss a').format(_now),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 11,
                          fontWeight: FontWeight.w700,
                          fontFamily: 'monospace',
                          color: PosTheme.mutedInkOf(context),
                        ),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),

          // Location Switcher OR Locked Warehouse Badge
          if (_availableStores.length > 1) ...[
            const SizedBox(width: 10),
            Container(
              height: 34,
              padding: const EdgeInsets.symmetric(horizontal: 10),
              decoration: BoxDecoration(
                color: PosTheme.mutedSurfaceOf(context),
                borderRadius: BorderRadius.circular(10),
                border: Border.all(color: PosTheme.borderOf(context)),
              ),
              child: DropdownButtonHideUnderline(
                child: DropdownButton<String>(
                  key: const ValueKey('sds-location-switcher'),
                  value: _availableStores.any((s) => s.id == _activeStoreId)
                      ? _activeStoreId
                      : _availableStores.first.id,
                  isDense: true,
                  icon: Icon(
                    Icons.keyboard_arrow_down_rounded,
                    size: 16,
                    color: PosTheme.mutedInkOf(context),
                  ),
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w700,
                    color: PosTheme.inkOf(context),
                  ),
                  dropdownColor: PosTheme.surfaceOf(context),
                  items: _availableStores.map((st) {
                    return DropdownMenuItem<String>(
                      value: st.id,
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Icon(
                            st.isWarehouse
                                ? Icons.warehouse_rounded
                                : Icons.storefront_rounded,
                            size: 13,
                            color: st.isWarehouse ? PosTheme.amber : PosTheme.accentViolet,
                          ),
                          const SizedBox(width: 6),
                          ConstrainedBox(
                            constraints: const BoxConstraints(maxWidth: 145),
                            child: Text(
                              st.isWarehouse ? '${st.name} (Warehouse)' : st.name,
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                        ],
                      ),
                    );
                  }).toList(),
                  onChanged: (v) {
                    if (v != null) _switchLocation(v);
                  },
                ),
              ),
            ),
          ] else if (_isLocationScoped || _isWarehouse) ...[
            const SizedBox(width: 10),
            Tooltip(
              message: 'Scoped to this assigned fulfillment location',
              child: Container(
                key: const ValueKey('sds-locked-location-badge'),
                height: 32,
                padding: const EdgeInsets.symmetric(horizontal: 9),
                decoration: BoxDecoration(
                  color: PosTheme.mutedSurfaceOf(context),
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: PosTheme.borderOf(context)),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(
                      Icons.lock_outline_rounded,
                      size: 13,
                      color: PosTheme.mutedInkOf(context),
                    ),
                    const SizedBox(width: 5),
                    ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 125),
                      child: Text(
                        _activeStoreName,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w700,
                          color: PosTheme.mutedInkOf(context),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ],

          const SizedBox(width: 8),

          // Desktop Search Input
          if (width >= 1080) ...[
            SizedBox(
              width: width >= 1360 ? 200 : 155,
              height: 34,
              child: TextField(
                controller: _searchCtrl,
                onChanged: (v) => setState(() => _search = v),
                style: TextStyle(fontSize: 12, color: PosTheme.inkOf(context)),
                decoration: InputDecoration(
                  hintText: 'Order #, customer, SKU...',
                  hintStyle: const TextStyle(fontSize: 11.5),
                  prefixIcon: const Icon(Icons.search_rounded, size: 15),
                  prefixIconConstraints: const BoxConstraints(minWidth: 32),
                  suffixIcon: _search.isNotEmpty
                      ? IconButton(
                          padding: EdgeInsets.zero,
                          icon: const Icon(Icons.close_rounded, size: 14),
                          onPressed: () {
                            _searchCtrl.clear();
                            setState(() => _search = '');
                          },
                        )
                      : null,
                  isDense: true,
                  contentPadding: const EdgeInsets.symmetric(horizontal: 8, vertical: 7),
                ),
              ),
            ),
            const SizedBox(width: 8),
          ],

          // 1-Tap Shop Open / Closed Status Pill (Synced with POS Counter)
          ShopOpenStatusPill(
            isOpen: _shopOpen,
            loading: _loadingShopAvailability,
            canToggle: _canToggleShopOpen,
            height: 34,
            storeName: _activeStoreName,
            onToggle: _handleShopOpenToggle,
          ),
          const SizedBox(width: 6),

          // Live Printer Status Pill (opens EndDrawer)
          Tooltip(
            message: printerSummary.tooltip,
            child: InkWell(
              key: const ValueKey('sds-printer-status-pill'),
              onTap: () {
                _scaffoldKey.currentState?.openEndDrawer();
                unawaited(_loadPrintJobs());
              },
              borderRadius: BorderRadius.circular(10),
              child: Container(
                height: 34,
                padding: const EdgeInsets.symmetric(horizontal: 10),
                decoration: BoxDecoration(
                  color: printerSummary.bg.withValues(alpha: dark ? 0.18 : 1),
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: printerSummary.border),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      width: 7,
                      height: 7,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: printerSummary.dotColor,
                      ),
                    ),
                    const SizedBox(width: 6),
                    Icon(Icons.print_outlined, size: 15, color: printerSummary.fg),
                    if (width >= 760) ...[
                      const SizedBox(width: 5),
                      Text(
                        printerSummary.shortLabel,
                        style: TextStyle(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w700,
                          color: printerSummary.fg,
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ),
          const SizedBox(width: 6),

          // Products & OOS Quick Access (when permitted)
          if (_canViewProducts) ...[
            _iconButtonBox(
              context,
              key: const ValueKey('sds-products-btn'),
              icon: Icons.inventory_2_outlined,
              tooltip: 'Products & Out-of-Stock',
              onTap: _openProductsSheet,
            ),
            const SizedBox(width: 6),
          ],

          // Kanban / Grid Toggle
          _iconButtonBox(
            context,
            key: const ValueKey('sds-view-toggle'),
            icon: _viewMode == 'columns'
                ? Icons.view_column_outlined
                : Icons.grid_view_rounded,
            tooltip: _viewMode == 'columns'
                ? 'Switch to Compact Grid View'
                : 'Switch to 4-Column Kanban Board',
            active: _viewMode == 'grid',
            onTap: () => setState(() {
              _viewMode = _viewMode == 'columns' ? 'grid' : 'columns';
            }),
          ),
          const SizedBox(width: 6),

          // Sound Toggle
          _iconButtonBox(
            context,
            icon: _soundOn ? Icons.volume_up_rounded : Icons.volume_off_rounded,
            tooltip: _soundOn ? 'New order chime ON' : 'Sound muted',
            active: _soundOn,
            onTap: () => setState(() => _soundOn = !_soundOn),
          ),
          const SizedBox(width: 6),

          // Dark / Light Theme Toggle
          _iconButtonBox(
            context,
            icon: dark ? Icons.light_mode_outlined : Icons.dark_mode_outlined,
            tooltip: dark ? 'Switch to Light Mode' : 'Switch to Dark Mode',
            onTap: widget.onToggleTheme,
          ),
          const SizedBox(width: 6),

          // Refresh
          _iconButtonBox(
            context,
            icon: Icons.refresh_rounded,
            tooltip: 'Refresh fulfillment board',
            onTap: _refreshing ? null : () => _loadBoardData(manual: true),
            child: _refreshing
                ? const SizedBox(
                    width: 15,
                    height: 15,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : null,
          ),
        ],
      ),
    );
  }

  ({
    Color fg,
    Color bg,
    Color border,
    Color dotColor,
    String shortLabel,
    String tooltip,
  }) _computePrinterPillMeta() {
    final activePrinters = _printers.where((p) => p.isActive).toList();
    final onlinePrinters = activePrinters.where((p) => p.isOnline).toList();
    final offlineCount = activePrinters.length - onlinePrinters.length;
    final alertJobs = _printJobs.where((j) => j.hasSdsAlert).toList();

    if (alertJobs.isNotEmpty) {
      return (
        fg: PosTheme.amber,
        bg: PosTheme.amberBg,
        border: PosTheme.amber.withValues(alpha: 0.45),
        dotColor: PosTheme.amber,
        shortLabel: 'Failover (${alertJobs.length})',
        tooltip: alertJobs.first.sdsAlert ?? 'Printer failover alert active',
      );
    }
    if (activePrinters.isEmpty) {
      return (
        fg: PosTheme.mutedInkOf(context),
        bg: PosTheme.mutedSurfaceOf(context),
        border: PosTheme.borderOf(context),
        dotColor: PosTheme.inkMutedLight,
        shortLabel: 'No Printer',
        tooltip: 'No cloud printers registered — click to inspect print queue',
      );
    }
    if (onlinePrinters.length == activePrinters.length) {
      final label = onlinePrinters.length == 1
          ? '1 Online'
          : '${onlinePrinters.length} Online';
      return (
        fg: PosTheme.emerald,
        bg: PosTheme.emeraldBg,
        border: PosTheme.emerald.withValues(alpha: 0.4),
        dotColor: PosTheme.emeraldBright,
        shortLabel: label,
        tooltip: '${onlinePrinters.length} printer(s) online · Auto-Print ON',
      );
    }
    if (onlinePrinters.isNotEmpty) {
      return (
        fg: PosTheme.amber,
        bg: PosTheme.amberBg,
        border: PosTheme.amber.withValues(alpha: 0.45),
        dotColor: PosTheme.amber,
        shortLabel: '$offlineCount Offline',
        tooltip: '${onlinePrinters.length}/${activePrinters.length} printers online',
      );
    }
    return (
      fg: PosTheme.rose,
      bg: PosTheme.roseBg,
      border: PosTheme.rose.withValues(alpha: 0.45),
      dotColor: PosTheme.rose,
      shortLabel: activePrinters.any((p) => p.isPaperOut) ? 'Paper Out' : 'Offline',
      tooltip: 'All printers offline — open drawer to check heartbeat & retry jobs',
    );
  }

  Widget _fallbackLocationBadge() {
    return Container(
      width: 34,
      height: 34,
      decoration: BoxDecoration(
        gradient: PosTheme.brandGradient,
        borderRadius: BorderRadius.circular(10),
      ),
      child: Icon(
        _isWarehouse ? Icons.warehouse_rounded : Icons.inventory_2_outlined,
        color: Colors.white,
        size: 18,
      ),
    );
  }

  Widget _iconButtonBox(
    BuildContext context, {
    Key? key,
    required IconData icon,
    required String tooltip,
    required VoidCallback? onTap,
    bool active = false,
    Widget? child,
  }) {
    final dark = PosTheme.isDark(context);
    return Tooltip(
      message: tooltip,
      child: InkWell(
        key: key,
        onTap: onTap,
        borderRadius: BorderRadius.circular(10),
        child: Container(
          width: 34,
          height: 34,
          alignment: Alignment.center,
          decoration: BoxDecoration(
            color: active
                ? PosTheme.accentSoft.withValues(alpha: dark ? 0.22 : 0.9)
                : PosTheme.surfaceOf(context),
            borderRadius: BorderRadius.circular(10),
            border: Border.all(
              color: active
                  ? PosTheme.accentViolet.withValues(alpha: 0.45)
                  : PosTheme.borderOf(context),
            ),
          ),
          child: child ??
              Icon(
                icon,
                size: 16,
                color: active ? PosTheme.accentViolet : PosTheme.mutedInkOf(context),
              ),
        ),
      ),
    );
  }

  // ============================================================================
  // ROW 2: Single-Line Filter, Kiosk Segmented Pill, >12h & Warehouse Depts
  // ============================================================================

  Widget _buildFilterRow2(
    BuildContext context, {
    required double width,
    required int olderHiddenCount,
    required Map<String, int> deptCounts,
    required ({int all, int prepaid, int cod, int urgent}) quickCounts,
    required ({
      List<PosUnifiedOrder> incoming,
      List<PosUnifiedOrder> packing,
      List<PosUnifiedOrder> ready,
      List<PosUnifiedOrder> dispatched,
    }) buckets,
  }) {
    final dark = PosTheme.isDark(context);

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 7),
      decoration: BoxDecoration(
        color: PosTheme.surfaceOf(context),
        border: Border(bottom: BorderSide(color: PosTheme.borderOf(context))),
      ),
      child: Row(
        children: [
          Expanded(
            child: SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: Row(
                children: [
                  // Mobile Search Input (< 1080px)
                  if (width < 1080) ...[
                    SizedBox(
                      width: 160,
                      height: 30,
                      child: TextField(
                        controller: _searchCtrl,
                        onChanged: (v) => setState(() => _search = v),
                        style: TextStyle(fontSize: 11.5, color: PosTheme.inkOf(context)),
                        decoration: const InputDecoration(
                          hintText: 'Search...',
                          hintStyle: TextStyle(fontSize: 11.5),
                          prefixIcon: Icon(Icons.search_rounded, size: 14),
                          prefixIconConstraints: BoxConstraints(minWidth: 28),
                          isDense: true,
                          contentPadding: EdgeInsets.symmetric(horizontal: 6, vertical: 5),
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                  ],

                  // Conditional Retail All / Online / Kiosk Segmented Pill
                  if (!_isWarehouse && _kioskPickupEnabled) ...[
                    Container(
                      key: const ValueKey('sds-kiosk-segmented'),
                      padding: const EdgeInsets.all(2),
                      decoration: BoxDecoration(
                        color: PosTheme.mutedSurfaceOf(context),
                        borderRadius: BorderRadius.circular(10),
                        border: Border.all(color: PosTheme.borderOf(context)),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          for (final item in const [
                            (StoreDisplayChannelScope.all, 'All', null),
                            (StoreDisplayChannelScope.online, 'Online', Icons.public_rounded),
                            (
                              StoreDisplayChannelScope.kiosk,
                              'Kiosk',
                              Icons.shopping_bag_outlined,
                            ),
                          ])
                            InkWell(
                              onTap: () => setState(() => _channelScope = item.$1),
                              borderRadius: BorderRadius.circular(8),
                              child: Container(
                                height: 25,
                                padding: const EdgeInsets.symmetric(horizontal: 9),
                                decoration: BoxDecoration(
                                  color: _channelScope == item.$1
                                      ? PosTheme.surfaceOf(context)
                                      : Colors.transparent,
                                  borderRadius: BorderRadius.circular(8),
                                ),
                                child: Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    if (item.$3 != null) ...[
                                      Icon(
                                        item.$3,
                                        size: 12,
                                        color: _channelScope == item.$1
                                            ? PosTheme.inkOf(context)
                                            : PosTheme.mutedInkOf(context),
                                      ),
                                      const SizedBox(width: 4),
                                    ],
                                    Text(
                                      item.$2,
                                      style: TextStyle(
                                        fontSize: 11.5,
                                        fontWeight: FontWeight.w700,
                                        color: _channelScope == item.$1
                                            ? PosTheme.inkOf(context)
                                            : PosTheme.mutedInkOf(context),
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 8),
                  ],

                  // Quick Filter Pills: All | Prepaid | COD | Urgent
                  _quickChip(
                    context,
                    label: 'All',
                    count: quickCounts.all,
                    active: _quickFilter == StoreDisplayQuickFilter.all,
                    onTap: () => setState(() => _quickFilter = StoreDisplayQuickFilter.all),
                  ),
                  const SizedBox(width: 5),
                  _quickChip(
                    context,
                    label: 'Prepaid',
                    count: quickCounts.prepaid,
                    dotColor: PosTheme.emeraldBright,
                    active: _quickFilter == StoreDisplayQuickFilter.prepaid,
                    onTap: () => setState(() => _quickFilter = StoreDisplayQuickFilter.prepaid),
                  ),
                  const SizedBox(width: 5),
                  _quickChip(
                    context,
                    label: 'COD',
                    count: quickCounts.cod,
                    dotColor: PosTheme.amberLight,
                    active: _quickFilter == StoreDisplayQuickFilter.cod,
                    onTap: () => setState(() => _quickFilter = StoreDisplayQuickFilter.cod),
                  ),
                  const SizedBox(width: 5),
                  _quickChip(
                    context,
                    label: 'Urgent',
                    count: quickCounts.urgent,
                    dotColor: PosTheme.rose,
                    active: _quickFilter == StoreDisplayQuickFilter.urgent,
                    onTap: () => setState(() => _quickFilter = StoreDisplayQuickFilter.urgent),
                  ),
                  const SizedBox(width: 6),

                  // >12h Toggle Pill
                  InkWell(
                    key: const ValueKey('sds-older-toggle'),
                    onTap: () {
                      setState(() => _showOlder = !_showOlder);
                      if (widget.autoLoad) {
                        unawaited(_loadBoardData());
                      }
                    },
                    borderRadius: BorderRadius.circular(9),
                    child: Container(
                      height: 29,
                      padding: const EdgeInsets.symmetric(horizontal: 9),
                      decoration: BoxDecoration(
                        color: _showOlder
                            ? PosTheme.amberBg.withValues(alpha: dark ? 0.2 : 1)
                            : PosTheme.surfaceOf(context),
                        borderRadius: BorderRadius.circular(9),
                        border: Border.all(
                          color: _showOlder
                              ? PosTheme.amber.withValues(alpha: 0.5)
                              : PosTheme.borderOf(context),
                        ),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Icon(
                            Icons.schedule_rounded,
                            size: 13,
                            color: _showOlder
                                ? PosTheme.amber
                                : PosTheme.mutedInkOf(context),
                          ),
                          const SizedBox(width: 4),
                          Text(
                            '>12h',
                            style: TextStyle(
                              fontSize: 11.5,
                              fontWeight: FontWeight.w700,
                              color: _showOlder
                                  ? PosTheme.amber
                                  : PosTheme.mutedInkOf(context),
                            ),
                          ),
                          if (olderHiddenCount > 0) ...[
                            const SizedBox(width: 5),
                            Container(
                              padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
                              decoration: BoxDecoration(
                                color: PosTheme.mutedSurfaceOf(context),
                                borderRadius: BorderRadius.circular(5),
                              ),
                              child: Text(
                                '$olderHiddenCount',
                                style: TextStyle(
                                  fontSize: 10,
                                  fontWeight: FontWeight.w800,
                                  color: PosTheme.mutedInkOf(context),
                                ),
                              ),
                            ),
                          ],
                        ],
                      ),
                    ),
                  ),

                  // Grid Stage Filter Pills (only when Grid mode is active)
                  if (_viewMode == 'grid') ...[
                    _verticalDivider(context),
                    for (final st in [
                      (null, 'All'),
                      (StoreDisplayStage.incoming, 'New (${buckets.incoming.length})'),
                      (StoreDisplayStage.packing, 'Packing (${buckets.packing.length})'),
                      (StoreDisplayStage.ready, 'Ready (${buckets.ready.length})'),
                      (StoreDisplayStage.dispatched, 'Done (${buckets.dispatched.length})'),
                    ]) ...[
                      InkWell(
                        onTap: () => setState(() => _gridStageFilter = st.$1),
                        borderRadius: BorderRadius.circular(9),
                        child: Container(
                          height: 29,
                          padding: const EdgeInsets.symmetric(horizontal: 9),
                          alignment: Alignment.center,
                          decoration: BoxDecoration(
                            color: _gridStageFilter == st.$1
                                ? PosTheme.accentViolet
                                : PosTheme.surfaceOf(context),
                            borderRadius: BorderRadius.circular(9),
                            border: Border.all(
                              color: _gridStageFilter == st.$1
                                  ? PosTheme.accentViolet
                                  : PosTheme.borderOf(context),
                            ),
                          ),
                          child: Text(
                            st.$2,
                            style: TextStyle(
                              fontSize: 11.5,
                              fontWeight: FontWeight.w700,
                              color: _gridStageFilter == st.$1
                                  ? Colors.white
                                  : PosTheme.mutedInkOf(context),
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(width: 5),
                    ],
                  ],

                  // Warehouse Department Tabs with live per-dept order counts
                  if (_departments.isNotEmpty) ...[
                    _verticalDivider(context),
                    _deptTab(
                      context,
                      id: 'all',
                      label: 'All Depts',
                      count: deptCounts['all'] ?? 0,
                      active: _departmentFilter == 'all',
                      onTap: () => setState(() => _departmentFilter = 'all'),
                    ),
                    const SizedBox(width: 5),
                    ..._departments.map((dept) {
                      final active = _departmentFilter == dept.id;
                      final count = deptCounts[dept.id] ?? 0;
                      return Padding(
                        padding: const EdgeInsets.only(right: 5),
                        child: _deptTab(
                          context,
                          id: dept.id,
                          label: dept.displayName,
                          count: count,
                          active: active,
                          onTap: () => setState(() => _departmentFilter = dept.id),
                        ),
                      );
                    }),
                  ],
                ],
              ),
            ),
          ),

          // 4-Stage Live Queue Pace Strip on 2xl wide screens (>= 1536px, matching web 2xl:flex)
          if (width >= 1536) ...[
            const SizedBox(width: 10),
            _pacePill(context, '${buckets.incoming.length} Incoming', PosTheme.sky, PosTheme.skyBg),
            const SizedBox(width: 5),
            _pacePill(context, '${buckets.packing.length} Packing', PosTheme.amber, PosTheme.amberBg),
            const SizedBox(width: 5),
            _pacePill(
              context,
              '${buckets.ready.length} Ready',
              PosTheme.accentViolet,
              PosTheme.accentFaint,
            ),
            const SizedBox(width: 5),
            _pacePill(
              context,
              '${buckets.dispatched.length} Dispatched',
              PosTheme.emerald,
              PosTheme.emeraldBg,
            ),
          ],
        ],
      ),
    );
  }

  Widget _verticalDivider(BuildContext context) {
    return Container(
      margin: const EdgeInsets.symmetric(horizontal: 8),
      width: 1,
      height: 18,
      color: PosTheme.borderOf(context),
    );
  }

  Widget _quickChip(
    BuildContext context, {
    required String label,
    required int count,
    Color? dotColor,
    required bool active,
    required VoidCallback onTap,
  }) {
    final dark = PosTheme.isDark(context);
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(9),
      child: Container(
        height: 29,
        padding: const EdgeInsets.symmetric(horizontal: 9),
        decoration: BoxDecoration(
          color: active
              ? PosTheme.accentSoft.withValues(alpha: dark ? 0.22 : 0.9)
              : PosTheme.surfaceOf(context),
          borderRadius: BorderRadius.circular(9),
          border: Border.all(
            color: active ? PosTheme.accentViolet : PosTheme.borderOf(context),
          ),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (dotColor != null) ...[
              Container(
                width: 6,
                height: 6,
                decoration: BoxDecoration(shape: BoxShape.circle, color: dotColor),
              ),
              const SizedBox(width: 5),
            ],
            Text(
              label,
              style: TextStyle(
                fontSize: 11.5,
                fontWeight: FontWeight.w700,
                color: active ? PosTheme.accentViolet : PosTheme.mutedInkOf(context),
              ),
            ),
            const SizedBox(width: 5),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
              decoration: BoxDecoration(
                color: active ? PosTheme.accentViolet : PosTheme.mutedSurfaceOf(context),
                borderRadius: BorderRadius.circular(5),
              ),
              child: Text(
                '$count',
                style: TextStyle(
                  fontSize: 10,
                  fontWeight: FontWeight.w800,
                  color: active ? Colors.white : PosTheme.mutedInkOf(context),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _deptTab(
    BuildContext context, {
    required String id,
    required String label,
    required int count,
    required bool active,
    required VoidCallback onTap,
  }) {
    return InkWell(
      key: ValueKey('sds-dept-tab-$id'),
      onTap: onTap,
      borderRadius: BorderRadius.circular(9),
      child: Container(
        height: 29,
        padding: const EdgeInsets.symmetric(horizontal: 9),
        decoration: BoxDecoration(
          color: active ? PosTheme.accentViolet : PosTheme.surfaceOf(context),
          borderRadius: BorderRadius.circular(9),
          border: Border.all(
            color: active ? PosTheme.accentViolet : PosTheme.borderOf(context),
          ),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              label,
              style: TextStyle(
                fontSize: 11.5,
                fontWeight: FontWeight.w700,
                color: active ? Colors.white : PosTheme.mutedInkOf(context),
              ),
            ),
            const SizedBox(width: 5),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
              decoration: BoxDecoration(
                color: active
                    ? Colors.white.withValues(alpha: 0.22)
                    : PosTheme.mutedSurfaceOf(context),
                borderRadius: BorderRadius.circular(5),
              ),
              child: Text(
                '$count',
                style: TextStyle(
                  fontSize: 10,
                  fontWeight: FontWeight.w800,
                  color: active ? Colors.white : PosTheme.mutedInkOf(context),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _pacePill(BuildContext context, String text, Color fg, Color bg) {
    final dark = PosTheme.isDark(context);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(
        color: bg.withValues(alpha: dark ? 0.16 : 1),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: fg.withValues(alpha: 0.3)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(width: 6, height: 6, decoration: BoxDecoration(shape: BoxShape.circle, color: fg)),
          const SizedBox(width: 5),
          Text(
            text,
            style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: fg),
          ),
        ],
      ),
    );
  }

  // ============================================================================
  // MAIN BOARD: 4-Column Kanban & Compact Grid
  // ============================================================================

  Widget _buildKanbanBoard(
    BuildContext context, {
    required ({
      List<PosUnifiedOrder> incoming,
      List<PosUnifiedOrder> packing,
      List<PosUnifiedOrder> ready,
      List<PosUnifiedOrder> dispatched,
    }) buckets,
    required WarehouseDepartmentDto? activeDeptObj,
  }) {
    final colIncoming = _buildBoardColumn(
      context,
      stage: StoreDisplayStage.incoming,
      title: 'Incoming',
      subtitle: 'New & Accepted',
      icon: Icons.inbox_rounded,
      accent: PosTheme.sky,
      accentBg: PosTheme.skyBg,
      orders: buckets.incoming,
      emptyTitle: 'No incoming orders',
      emptyDesc: 'New online orders waiting to be accepted or packed appear here.',
      activeDeptObj: activeDeptObj,
    );
    final colPacking = _buildBoardColumn(
      context,
      stage: StoreDisplayStage.packing,
      title: 'Packing',
      subtitle: 'Pick & Verify Items',
      icon: Icons.inventory_2_outlined,
      accent: PosTheme.amber,
      accentBg: PosTheme.amberBg,
      orders: buckets.packing,
      emptyTitle: 'Nothing in packing',
      emptyDesc: 'Orders currently being picked and bagged show up here.',
      activeDeptObj: activeDeptObj,
    );
    final colReady = _buildBoardColumn(
      context,
      stage: StoreDisplayStage.ready,
      title: 'Ready for Dispatch',
      subtitle: 'Staged & Driver Handoff',
      icon: Icons.fact_check_outlined,
      accent: PosTheme.accentViolet,
      accentBg: PosTheme.accentFaint,
      orders: buckets.ready,
      emptyTitle: 'No bags staged',
      emptyDesc: 'Packed orders waiting for driver assignment or pickup appear here.',
      activeDeptObj: activeDeptObj,
    );
    final colDispatched = _buildBoardColumn(
      context,
      stage: StoreDisplayStage.dispatched,
      title: _showOlder ? 'Dispatched (All)' : 'Dispatched (Last 12h)',
      subtitle: 'Out for Delivery & Completed',
      icon: Icons.local_shipping_outlined,
      accent: PosTheme.emerald,
      accentBg: PosTheme.emeraldBg,
      orders: buckets.dispatched,
      emptyTitle: 'No recent dispatches',
      emptyDesc: 'Orders handed to drivers or picked up in the last 12 hours appear here.',
      activeDeptObj: activeDeptObj,
    );

    return LayoutBuilder(
      builder: (ctx, box) {
        if (box.maxWidth >= 1120) {
          return Padding(
            padding: const EdgeInsets.all(12),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Expanded(child: colIncoming),
                const SizedBox(width: 12),
                Expanded(child: colPacking),
                const SizedBox(width: 12),
                Expanded(child: colReady),
                const SizedBox(width: 12),
                Expanded(child: colDispatched),
              ],
            ),
          );
        }
        if (box.maxWidth >= 680) {
          return SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.all(12),
            child: SizedBox(
              height: (box.maxHeight - 24).clamp(320.0, double.infinity),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  SizedBox(width: 330, child: colIncoming),
                  const SizedBox(width: 12),
                  SizedBox(width: 330, child: colPacking),
                  const SizedBox(width: 12),
                  SizedBox(width: 330, child: colReady),
                  const SizedBox(width: 12),
                  SizedBox(width: 330, child: colDispatched),
                ],
              ),
            ),
          );
        }
        // Compact mobile / narrow tablet: stage tab strip + active full-width column
        final activeCol = switch (_mobileKanbanStage) {
          StoreDisplayStage.incoming => colIncoming,
          StoreDisplayStage.packing => colPacking,
          StoreDisplayStage.ready => colReady,
          _ => colDispatched,
        };
        return Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 10, 12, 4),
              child: Row(
                children: [
                  for (final tab in [
                    (StoreDisplayStage.incoming, 'Incoming', buckets.incoming.length, PosTheme.sky),
                    (StoreDisplayStage.packing, 'Packing', buckets.packing.length, PosTheme.amber),
                    (StoreDisplayStage.ready, 'Ready', buckets.ready.length, PosTheme.accentViolet),
                    (
                      StoreDisplayStage.dispatched,
                      'Done',
                      buckets.dispatched.length,
                      PosTheme.emerald,
                    ),
                  ])
                    Expanded(
                      child: Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 2),
                        child: InkWell(
                          onTap: () => setState(() => _mobileKanbanStage = tab.$1),
                          borderRadius: BorderRadius.circular(10),
                          child: Container(
                            padding: const EdgeInsets.symmetric(vertical: 7),
                            alignment: Alignment.center,
                            decoration: BoxDecoration(
                              color: _mobileKanbanStage == tab.$1
                                  ? tab.$4
                                  : PosTheme.surfaceOf(ctx),
                              borderRadius: BorderRadius.circular(10),
                              border: Border.all(
                                color: _mobileKanbanStage == tab.$1
                                    ? tab.$4
                                    : PosTheme.borderOf(ctx),
                              ),
                            ),
                            child: Text(
                              '${tab.$2} (${tab.$3})',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontSize: 11,
                                fontWeight: FontWeight.w700,
                                color: _mobileKanbanStage == tab.$1
                                    ? Colors.white
                                    : PosTheme.mutedInkOf(ctx),
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                ],
              ),
            ),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(12, 6, 12, 12),
                child: activeCol,
              ),
            ),
          ],
        );
      },
    );
  }

  Widget _buildGridBoard(
    BuildContext context, {
    required List<PosUnifiedOrder> orders,
    required WarehouseDepartmentDto? activeDeptObj,
  }) {
    if (orders.isEmpty) {
      return Center(
        child: _emptyState(
          context,
          icon: Icons.inventory_2_outlined,
          title: 'No matching orders',
          description: 'Adjust your search or filters to view fulfillment orders.',
        ),
      );
    }

    return LayoutBuilder(
      builder: (ctx, box) {
        final cols = box.maxWidth >= 1400
            ? 4
            : (box.maxWidth >= 1000 ? 3 : (box.maxWidth >= 640 ? 2 : 1));
        final rowCount = (orders.length + cols - 1) ~/ cols;
        return ListView.separated(
          padding: const EdgeInsets.all(14),
          itemCount: rowCount,
          separatorBuilder: (_, _) => const SizedBox(height: 12),
          itemBuilder: (_, rIdx) {
            final start = rIdx * cols;
            return Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                for (var c = 0; c < cols; c++) ...[
                  if (c > 0) const SizedBox(width: 12),
                  Expanded(
                    child: (start + c) < orders.length
                        ? _buildOrderCard(
                            ctx,
                            order: orders[start + c],
                            stage: StoreDisplayLogic.resolveStage(orders[start + c]),
                            activeDeptObj: activeDeptObj,
                          )
                        : const SizedBox.shrink(),
                  ),
                ],
              ],
            );
          },
        );
      },
    );
  }

  Widget _buildBoardColumn(
    BuildContext context, {
    required StoreDisplayStage stage,
    required String title,
    required String subtitle,
    required IconData icon,
    required Color accent,
    required Color accentBg,
    required List<PosUnifiedOrder> orders,
    required String emptyTitle,
    required String emptyDesc,
    required WarehouseDepartmentDto? activeDeptObj,
  }) {
    final dark = PosTheme.isDark(context);
    return Container(
      decoration: BoxDecoration(
        color: PosTheme.surfaceOf(context),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: PosTheme.borderOf(context)),
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        children: [
          Container(height: 4, color: accent),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
            decoration: BoxDecoration(
              color: PosTheme.surfaceOf(context),
              border: Border(bottom: BorderSide(color: PosTheme.borderOf(context))),
            ),
            child: Row(
              children: [
                Container(
                  width: 30,
                  height: 30,
                  decoration: BoxDecoration(
                    color: accentBg.withValues(alpha: dark ? 0.18 : 1),
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: accent.withValues(alpha: 0.35)),
                  ),
                  child: Icon(icon, size: 15, color: accent),
                ),
                const SizedBox(width: 9),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        title,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 13.5,
                          fontWeight: FontWeight.w800,
                          color: PosTheme.inkOf(context),
                        ),
                      ),
                      Text(
                        subtitle,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 10.5,
                          color: PosTheme.mutedInkOf(context),
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 6),
                Container(
                  constraints: const BoxConstraints(minWidth: 26),
                  height: 24,
                  padding: const EdgeInsets.symmetric(horizontal: 8),
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    color: accent,
                    borderRadius: BorderRadius.circular(8),
                  ),
                  child: Text(
                    '${orders.length}',
                    style: const TextStyle(
                      fontSize: 11.5,
                      fontWeight: FontWeight.w800,
                      fontFamily: 'monospace',
                      color: Colors.white,
                    ),
                  ),
                ),
              ],
            ),
          ),
          Expanded(
            child: Container(
              color: PosTheme.canvasOf(context).withValues(alpha: 0.5),
              child: orders.isEmpty
                  ? Center(
                      child: _emptyState(
                        context,
                        icon: icon,
                        title: emptyTitle,
                        description: emptyDesc,
                      ),
                    )
                  : ListView.separated(
                      padding: const EdgeInsets.all(10),
                      itemCount: orders.length,
                      separatorBuilder: (_, _) => const SizedBox(height: 10),
                      itemBuilder: (ctx, idx) => _buildOrderCard(
                        ctx,
                        order: orders[idx],
                        stage: stage,
                        activeDeptObj: activeDeptObj,
                      ),
                    ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _emptyState(
    BuildContext context, {
    required IconData icon,
    required String title,
    required String description,
  }) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 36),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 46,
            height: 46,
            decoration: BoxDecoration(
              color: PosTheme.surfaceOf(context),
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: PosTheme.borderOf(context)),
            ),
            child: Icon(icon, size: 20, color: PosTheme.mutedInkOf(context)),
          ),
          const SizedBox(height: 10),
          Text(
            title,
            textAlign: TextAlign.center,
            style: TextStyle(
              fontSize: 13.5,
              fontWeight: FontWeight.w700,
              color: PosTheme.inkOf(context),
            ),
          ),
          const SizedBox(height: 4),
          ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 220),
            child: Text(
              description,
              textAlign: TextAlign.center,
              style: TextStyle(
                fontSize: 11.5,
                height: 1.35,
                color: PosTheme.mutedInkOf(context),
              ),
            ),
          ),
        ],
      ),
    );
  }

  // ============================================================================
  // Order Card (Active Stages & Compact Dispatched Card)
  // ============================================================================

  Widget _buildOrderCard(
    BuildContext context, {
    required PosUnifiedOrder order,
    required StoreDisplayStage stage,
    required WarehouseDepartmentDto? activeDeptObj,
  }) {
    final dark = PosTheme.isDark(context);
    final busy = _busyOrderIds.contains(order.id);
    final scopedLines = StoreDisplayLogic.scopedLines(order, activeDeptObj?.id);
    final showLineDepts = _departmentFilter == 'all' && _departments.length > 1;
    final isCrossStore = StoreDisplayLogic.isCrossStoreWarehouseOrder(
      order,
      isWarehouse: _isWarehouse,
      activeStoreName: _activeStoreName,
    );
    final sellingStoreName = isCrossStore ? order.sellingStoreName : null;

    if (stage == StoreDisplayStage.dispatched) {
      return _buildDispatchedCard(context, order: order, busy: busy, dark: dark);
    }

    final status = order.status.toLowerCase();
    final tokenColor = stage == StoreDisplayStage.incoming
        ? PosTheme.sky
        : (stage == StoreDisplayStage.packing ? PosTheme.amber : PosTheme.accentViolet);
    final statusBadge = switch (status) {
      'placed' => ('NEW', PosTheme.sky, PosTheme.skyBg),
      'accepted' => ('ACCEPTED', PosTheme.sky, PosTheme.skyBg),
      'packing' => ('PACKING', PosTheme.amber, PosTheme.amberBg),
      'partner_assigned' => ('DRIVER ASSIGNED', PosTheme.accentViolet, PosTheme.accentFaint),
      'ready_for_pickup' => ('READY FOR PICKUP', PosTheme.accentViolet, PosTheme.accentFaint),
      _ => ('READY', PosTheme.accentViolet, PosTheme.accentFaint),
    };

    final elapsedMins = StoreDisplayLogic.elapsedMinutes(order.createdAt, now: _now);
    final slaText = StoreDisplayLogic.formatSlaTimer(order.createdAt, now: _now);
    final (slaFg, slaBg, slaBorder) = elapsedMins >= 20
        ? (PosTheme.rose, PosTheme.roseBg, PosTheme.rose.withValues(alpha: 0.4))
        : (elapsedMins >= 10
            ? (PosTheme.amber, PosTheme.amberBg, PosTheme.amber.withValues(alpha: 0.4))
            : (PosTheme.mutedInkOf(context), PosTheme.surfaceOf(context), PosTheme.borderOf(context)));

    final promise = StoreDisplayLogic.formatPromiseLabel(order);
    final pickedCount = scopedLines.where((l) => l.isPicked || l.isSubstituted).length;
    final oosCount = scopedLines.where((l) => l.isOosOrDamaged).length;
    final totalScoped = scopedLines.length;
    final pickPct =
        totalScoped > 0 ? (((pickedCount + oosCount) / totalScoped) * 100).round() : 0;
    final itemsCountLabel = order.itemsCount != null
        ? PosFormat.qty(order.itemsCount!)
        : '${scopedLines.length}';

    return Container(
      decoration: BoxDecoration(
        color: PosTheme.surfaceOf(context),
        borderRadius: BorderRadius.circular(15),
        border: Border.all(color: PosTheme.borderOf(context)),
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // Card Header Block
          Container(
            padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
            decoration: BoxDecoration(
              color: PosTheme.mutedSurfaceOf(context).withValues(alpha: 0.5),
              border: Border(bottom: BorderSide(color: PosTheme.borderOf(context))),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                // Top Row: Status badge + Fulfillment type + SLA timer + Reprint menu
                Row(
                  children: [
                    Expanded(
                      child: Row(
                        children: [
                          Flexible(
                            child: Container(
                              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                              decoration: BoxDecoration(
                                color: statusBadge.$3.withValues(alpha: dark ? 0.18 : 1),
                                borderRadius: BorderRadius.circular(6),
                                border: Border.all(color: statusBadge.$2.withValues(alpha: 0.35)),
                              ),
                              child: Text(
                                statusBadge.$1,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  fontSize: 9.5,
                                  fontWeight: FontWeight.w800,
                                  color: statusBadge.$2,
                                ),
                              ),
                            ),
                          ),
                          const SizedBox(width: 5),
                          Icon(
                            order.isKiosk || order.fulfillment == 'pickup'
                                ? Icons.shopping_bag_outlined
                                : Icons.local_shipping_outlined,
                            size: 12,
                            color: order.isKiosk ? PosTheme.accentViolet : PosTheme.sky,
                          ),
                          const SizedBox(width: 3),
                          Flexible(
                            child: Text(
                              order.isKiosk
                                  ? 'KIOSK'
                                  : (order.fulfillment == 'pickup' ? 'PICKUP' : 'DELIVERY'),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontSize: 10,
                                fontWeight: FontWeight.w700,
                                color: PosTheme.mutedInkOf(context),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 6),
                    // SLA Timer Pill
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2.5),
                      decoration: BoxDecoration(
                        color: slaBg.withValues(alpha: dark && elapsedMins >= 10 ? 0.2 : 1),
                        borderRadius: BorderRadius.circular(999),
                        border: Border.all(color: slaBorder),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Icon(Icons.schedule_rounded, size: 11, color: slaFg),
                          const SizedBox(width: 3),
                          Text(
                            slaText,
                            style: TextStyle(
                              fontSize: 10.5,
                              fontWeight: FontWeight.w800,
                              fontFamily: 'monospace',
                              color: slaFg,
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 5),
                    _buildPrintPopupButton(context, order),
                  ],
                ),
                const SizedBox(height: 8),

                // Second Row: Token box + Order # + Payment Pill
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (order.tokenDisplay.isNotEmpty && order.tokenDisplay != '—') ...[
                      Container(
                        constraints: const BoxConstraints(minWidth: 38),
                        height: 36,
                        padding: const EdgeInsets.symmetric(horizontal: 7),
                        decoration: BoxDecoration(
                          color: tokenColor,
                          borderRadius: BorderRadius.circular(10),
                        ),
                        child: Column(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            Text(
                              'TOKEN',
                              style: TextStyle(
                                fontSize: 7,
                                fontWeight: FontWeight.w800,
                                color: Colors.white.withValues(alpha: 0.85),
                              ),
                            ),
                            Text(
                              order.tokenDisplay,
                              style: const TextStyle(
                                fontSize: 13.5,
                                fontWeight: FontWeight.w900,
                                fontFamily: 'monospace',
                                color: Colors.white,
                                height: 1.05,
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 8),
                    ],
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            order.number,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.w800,
                              color: PosTheme.inkOf(context),
                            ),
                          ),
                          Text(
                            '${PosFormat.money(order.totalPaise)} · $itemsCountLabel items',
                            style: TextStyle(
                              fontSize: 11,
                              fontWeight: FontWeight.w600,
                              color: PosTheme.mutedInkOf(context),
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 6),
                    _paymentBadge(context, order, dark),
                  ],
                ),
                const SizedBox(height: 8),

                // Third Row: Promise badge + Est. Delivery chip + Sold by badge + Active dept pill
                Wrap(
                  spacing: 5,
                  runSpacing: 5,
                  children: [
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
                      decoration: BoxDecoration(
                        color: (promise.isExpress ? PosTheme.skyBg : PosTheme.surfaceOf(context))
                            .withValues(alpha: dark && promise.isExpress ? 0.18 : 1),
                        borderRadius: BorderRadius.circular(6),
                        border: Border.all(
                          color: promise.isExpress
                              ? PosTheme.sky.withValues(alpha: 0.35)
                              : PosTheme.borderOf(context),
                        ),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Icon(
                            promise.isExpress ? Icons.bolt_rounded : Icons.schedule_rounded,
                            size: 11,
                            color: promise.isExpress
                                ? PosTheme.sky
                                : PosTheme.mutedInkOf(context),
                          ),
                          const SizedBox(width: 3),
                          Text(
                            promise.label,
                            style: TextStyle(
                              fontSize: 10,
                              fontWeight: FontWeight.w700,
                              color: promise.isExpress
                                  ? PosTheme.sky
                                  : PosTheme.mutedInkOf(context),
                            ),
                          ),
                        ],
                      ),
                    ),
                    if (_canManageOrders && order.fulfillment == 'delivery')
                      InkWell(
                        onTap: () => _openEstDeliveryModal(order),
                        borderRadius: BorderRadius.circular(6),
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
                          decoration: BoxDecoration(
                            color: PosTheme.surfaceOf(context),
                            borderRadius: BorderRadius.circular(6),
                            border: Border.all(
                              color: PosTheme.accentViolet.withValues(alpha: 0.35),
                            ),
                          ),
                          child: const Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Icon(
                                Icons.calendar_today_rounded,
                                size: 10.5,
                                color: PosTheme.accentViolet,
                              ),
                              SizedBox(width: 4),
                              Text(
                                'Est. Delivery',
                                style: TextStyle(
                                  fontSize: 10,
                                  fontWeight: FontWeight.w700,
                                  color: PosTheme.accentViolet,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    if (sellingStoreName != null && sellingStoreName.isNotEmpty)
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
                        decoration: BoxDecoration(
                          color: PosTheme.accentFaint.withValues(alpha: dark ? 0.18 : 1),
                          borderRadius: BorderRadius.circular(6),
                          border: Border.all(
                            color: PosTheme.accentViolet.withValues(alpha: 0.35),
                          ),
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            const Icon(
                              Icons.storefront_rounded,
                              size: 10.5,
                              color: PosTheme.accentViolet,
                            ),
                            const SizedBox(width: 3),
                            Text(
                              'Sold by: $sellingStoreName',
                              style: const TextStyle(
                                fontSize: 10,
                                fontWeight: FontWeight.w700,
                                color: PosTheme.accentViolet,
                              ),
                            ),
                          ],
                        ),
                      ),
                    if (activeDeptObj != null)
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
                        decoration: BoxDecoration(
                          color: PosTheme.amberBg.withValues(alpha: dark ? 0.18 : 1),
                          borderRadius: BorderRadius.circular(6),
                          border: Border.all(color: PosTheme.amber.withValues(alpha: 0.4)),
                        ),
                        child: Text(
                          order.lines.length > scopedLines.length
                              ? '${activeDeptObj.displayName} · ${scopedLines.length}/${order.lines.length}'
                              : activeDeptObj.displayName,
                          style: const TextStyle(
                            fontSize: 10,
                            fontWeight: FontWeight.w800,
                            color: PosTheme.amber,
                          ),
                        ),
                      ),
                  ],
                ),
              ],
            ),
          ),

          // Customer & Address Block
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            decoration: BoxDecoration(
              border: Border(bottom: BorderSide(color: PosTheme.borderOf(context))),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Icon(Icons.person_outline_rounded, size: 13, color: PosTheme.mutedInkOf(context)),
                    const SizedBox(width: 5),
                    Expanded(
                      child: Text(
                        order.customerName,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w700,
                          color: PosTheme.inkOf(context),
                        ),
                      ),
                    ),
                    if (order.customerPhone != null && order.customerPhone!.isNotEmpty) ...[
                      const SizedBox(width: 6),
                      Icon(Icons.phone_outlined, size: 11.5, color: PosTheme.mutedInkOf(context)),
                      const SizedBox(width: 3),
                      Text(
                        order.customerPhone!,
                        style: TextStyle(
                          fontSize: 11,
                          fontFamily: 'monospace',
                          color: PosTheme.mutedInkOf(context),
                        ),
                      ),
                    ],
                  ],
                ),
                if (order.fullAddress.isNotEmpty) ...[
                  const SizedBox(height: 4),
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Icon(
                        Icons.location_on_outlined,
                        size: 12.5,
                        color: PosTheme.mutedInkOf(context),
                      ),
                      const SizedBox(width: 4),
                      Expanded(
                        child: Text(
                          order.fullAddress,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 11,
                            height: 1.3,
                            color: PosTheme.mutedInkOf(context),
                          ),
                        ),
                      ),
                    ],
                  ),
                ],
              ],
            ),
          ),

          // Delivery Instructions / Order Notes Callout
          if (order.orderNotes != null && order.orderNotes!.isNotEmpty)
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
              decoration: BoxDecoration(
                color: PosTheme.amberBg.withValues(alpha: dark ? 0.15 : 1),
                border: Border(
                  bottom: BorderSide(color: PosTheme.amber.withValues(alpha: 0.3)),
                ),
              ),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Icon(Icons.info_outline_rounded, size: 13.5, color: PosTheme.amber),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      order.orderNotes!,
                      style: TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w600,
                        color: dark ? PosTheme.amberBorder : const Color(0xFF78350F),
                      ),
                    ),
                  ),
                ],
              ),
            ),

          // Stage-Specific Card Body
          if (stage == StoreDisplayStage.packing)
            _buildPackingCardBody(
              context,
              order: order,
              scopedLines: scopedLines,
              pickedCount: pickedCount,
              oosCount: oosCount,
              pickPct: pickPct,
              showLineDepts: showLineDepts,
              dark: dark,
            )
          else if (stage == StoreDisplayStage.ready)
            _buildReadyCardBody(
              context,
              order: order,
              scopedLines: scopedLines,
              oosCount: oosCount,
              itemsCountLabel: itemsCountLabel,
              dark: dark,
            )
          else
            _buildIncomingCardBody(
              context,
              scopedLines: scopedLines,
              showLineDepts: showLineDepts,
            ),

          // Action Footer
          _buildCardFooter(context, order: order, stage: stage, busy: busy),
        ],
      ),
    );
  }

  Widget _paymentBadge(BuildContext context, PosUnifiedOrder order, bool dark) {
    if (order.isCod) {
      return Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
        decoration: BoxDecoration(
          color: PosTheme.amberBg.withValues(alpha: dark ? 0.2 : 1),
          borderRadius: BorderRadius.circular(999),
          border: Border.all(color: PosTheme.amber.withValues(alpha: 0.4)),
        ),
        child: Text(
          'COD ${PosFormat.money(order.totalPaise)}',
          style: const TextStyle(
            fontSize: 10.5,
            fontWeight: FontWeight.w800,
            color: PosTheme.amber,
          ),
        ),
      );
    }
    if (order.isPrepaidPaid) {
      return Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
        decoration: BoxDecoration(
          color: PosTheme.emeraldBg.withValues(alpha: dark ? 0.2 : 1),
          borderRadius: BorderRadius.circular(999),
          border: Border.all(color: PosTheme.emerald.withValues(alpha: 0.4)),
        ),
        child: const Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              'PREPAID',
              style: TextStyle(
                fontSize: 10.5,
                fontWeight: FontWeight.w800,
                color: PosTheme.emerald,
              ),
            ),
            SizedBox(width: 3),
            Icon(Icons.check_rounded, size: 12, color: PosTheme.emerald),
          ],
        ),
      );
    }
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: PosTheme.roseBg.withValues(alpha: dark ? 0.2 : 1),
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: PosTheme.rose.withValues(alpha: 0.4)),
      ),
      child: const Text(
        'UNPAID',
        style: TextStyle(
          fontSize: 10.5,
          fontWeight: FontWeight.w800,
          color: PosTheme.rose,
        ),
      ),
    );
  }

  Widget _buildPrintPopupButton(
    BuildContext context,
    PosUnifiedOrder order, {
    bool showLabel = false,
  }) {
    return PopupMenuButton<String>(
      tooltip: 'Print Packing Slip, Customer Invoice, or Local Slip',
      padding: EdgeInsets.zero,
      onSelected: (choice) {
        if (choice == 'store_copy') {
          unawaited(_handleCloudReprint(order, copyType: 'store_copy'));
        } else if (choice == 'customer_receipt') {
          unawaited(_handleCloudReprint(order, copyType: 'customer_receipt'));
        } else if (choice == 'local_slip') {
          unawaited(_handleLocalThermalSlip(order));
        } else if (choice == 'a4_pdf') {
          unawaited(_handleCopyA4InvoiceUrl(order));
        }
      },
      itemBuilder: (_) => [
        const PopupMenuItem(
          value: 'store_copy',
          child: Row(
            children: [
              Icon(Icons.print_outlined, size: 16, color: PosTheme.accentViolet),
              SizedBox(width: 8),
              Text('Packing Slip (Cloud)', style: TextStyle(fontSize: 12.5)),
            ],
          ),
        ),
        const PopupMenuItem(
          value: 'customer_receipt',
          child: Row(
            children: [
              Icon(Icons.receipt_long_outlined, size: 16, color: PosTheme.sky),
              SizedBox(width: 8),
              Text('Customer Invoice (Cloud)', style: TextStyle(fontSize: 12.5)),
            ],
          ),
        ),
        const PopupMenuItem(
          value: 'local_slip',
          child: Row(
            children: [
              Icon(Icons.local_printshop_outlined, size: 16, color: PosTheme.amber),
              SizedBox(width: 8),
              Text('Local Thermal Slip', style: TextStyle(fontSize: 12.5)),
            ],
          ),
        ),
        PopupMenuItem(
          value: 'a4_pdf',
          child: Row(
            children: [
              const Icon(Icons.picture_as_pdf_outlined, size: 16, color: PosTheme.emerald),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  order.saleId != null ? 'Copy A4 Tax Invoice Link' : 'A4 PDF (Pending)',
                  style: const TextStyle(fontSize: 12.5),
                ),
              ),
            ],
          ),
        ),
      ],
      child: Container(
        height: 26,
        padding: EdgeInsets.symmetric(horizontal: showLabel ? 8 : 6),
        decoration: BoxDecoration(
          color: PosTheme.surfaceOf(context),
          borderRadius: BorderRadius.circular(8),
          border: Border.all(color: PosTheme.borderOf(context)),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(Icons.print_outlined, size: 13, color: PosTheme.mutedInkOf(context)),
            if (showLabel) ...[
              const SizedBox(width: 4),
              Text(
                'Reprint',
                style: TextStyle(
                  fontSize: 11,
                  fontWeight: FontWeight.w700,
                  color: PosTheme.mutedInkOf(context),
                ),
              ),
            ],
            Icon(Icons.arrow_drop_down_rounded, size: 15, color: PosTheme.mutedInkOf(context)),
          ],
        ),
      ),
    );
  }

  Widget _buildIncomingCardBody(
    BuildContext context, {
    required List<PosOrderLine> scopedLines,
    required bool showLineDepts,
  }) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      child: Column(
        children: scopedLines.map((line) {
          return Padding(
            padding: const EdgeInsets.symmetric(vertical: 3),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1.5),
                  decoration: BoxDecoration(
                    color: PosTheme.mutedSurfaceOf(context),
                    borderRadius: BorderRadius.circular(5),
                  ),
                  child: Text(
                    '${PosFormat.qty(line.qty)}×',
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w800,
                      fontFamily: 'monospace',
                      color: PosTheme.inkOf(context),
                    ),
                  ),
                ),
                const SizedBox(width: 7),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        line.name,
                        style: TextStyle(
                          fontSize: 12.5,
                          fontWeight: FontWeight.w600,
                          color: PosTheme.inkOf(context),
                        ),
                      ),
                      if (showLineDepts &&
                          line.counterName != null &&
                          line.counterName!.isNotEmpty)
                        Container(
                          margin: const EdgeInsets.only(top: 2),
                          padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
                          decoration: BoxDecoration(
                            color: PosTheme.mutedSurfaceOf(context),
                            borderRadius: BorderRadius.circular(4),
                          ),
                          child: Text(
                            line.counterName!,
                            style: TextStyle(
                              fontSize: 9.5,
                              fontWeight: FontWeight.w700,
                              color: PosTheme.mutedInkOf(context),
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
                if (line.totalPaise > 0) ...[
                  const SizedBox(width: 6),
                  Text(
                    PosFormat.money(line.totalPaise),
                    style: TextStyle(
                      fontSize: 11,
                      fontFamily: 'monospace',
                      color: PosTheme.mutedInkOf(context),
                    ),
                  ),
                ],
              ],
            ),
          );
        }).toList(),
      ),
    );
  }

  Widget _buildPackingCardBody(
    BuildContext context, {
    required PosUnifiedOrder order,
    required List<PosOrderLine> scopedLines,
    required int pickedCount,
    required int oosCount,
    required int pickPct,
    required bool showLineDepts,
    required bool dark,
  }) {
    return Padding(
      padding: const EdgeInsets.all(12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // Pick Progress Bar
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text(
                '$pickedCount / ${scopedLines.length} items picked',
                style: TextStyle(
                  fontSize: 11.5,
                  fontWeight: FontWeight.w700,
                  color: PosTheme.inkOf(context),
                ),
              ),
              if (oosCount > 0)
                Text(
                  '$oosCount OOS/Damaged',
                  style: const TextStyle(
                    fontSize: 10.5,
                    fontWeight: FontWeight.w800,
                    color: PosTheme.rose,
                  ),
                )
              else
                Text(
                  '$pickPct%',
                  style: TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w700,
                    fontFamily: 'monospace',
                    color: PosTheme.mutedInkOf(context),
                  ),
                ),
            ],
          ),
          const SizedBox(height: 6),
          ClipRRect(
            borderRadius: BorderRadius.circular(999),
            child: LinearProgressIndicator(
              value: (pickPct / 100.0).clamp(0.0, 1.0),
              minHeight: 6,
              backgroundColor: PosTheme.mutedSurfaceOf(context),
              valueColor: AlwaysStoppedAnimation<Color>(
                pickPct >= 100 ? PosTheme.emerald : PosTheme.amberLight,
              ),
            ),
          ),
          const SizedBox(height: 10),

          // Persisted Pick Checklist
          ...scopedLines.map((line) {
            final origIndex = order.lines.indexOf(line);
            final effectiveIdx = origIndex >= 0 ? origIndex : 0;
            final lineKey = '${order.id}:${line.id ?? effectiveIdx}';
            final saving = _pickingLineKeys.contains(lineKey);
            final rowBg = line.isPicked
                ? PosTheme.emeraldBg.withValues(alpha: dark ? 0.14 : 0.65)
                : (line.isOosOrDamaged
                    ? PosTheme.roseBg.withValues(alpha: dark ? 0.14 : 0.65)
                    : (line.isSubstituted
                        ? PosTheme.amberBg.withValues(alpha: dark ? 0.14 : 0.65)
                        : PosTheme.surfaceOf(context)));
            final rowBorder = line.isPicked
                ? PosTheme.emerald.withValues(alpha: 0.35)
                : (line.isOosOrDamaged
                    ? PosTheme.rose.withValues(alpha: 0.35)
                    : (line.isSubstituted
                        ? PosTheme.amber.withValues(alpha: 0.4)
                        : PosTheme.borderOf(context)));

            return Container(
              margin: const EdgeInsets.only(bottom: 7),
              padding: const EdgeInsets.all(8),
              decoration: BoxDecoration(
                color: rowBg,
                borderRadius: BorderRadius.circular(11),
                border: Border.all(color: rowBorder),
              ),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    child: InkWell(
                      onTap: (saving || !_canPickLines)
                          ? null
                          : () => _handleToggleLinePick(order, line, effectiveIdx),
                      borderRadius: BorderRadius.circular(8),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Container(
                            width: 19,
                            height: 19,
                            margin: const EdgeInsets.only(top: 1),
                            alignment: Alignment.center,
                            decoration: BoxDecoration(
                              color: line.isPicked
                                  ? PosTheme.emerald
                                  : (line.isSubstituted
                                      ? PosTheme.amber
                                      : (line.isOosOrDamaged
                                          ? PosTheme.rose
                                          : PosTheme.surfaceOf(context))),
                              borderRadius: BorderRadius.circular(5),
                              border: Border.all(
                                color: line.isPicked
                                    ? PosTheme.emerald
                                    : (line.isSubstituted
                                        ? PosTheme.amber
                                        : (line.isOosOrDamaged
                                            ? PosTheme.rose
                                            : PosTheme.borderOf(context))),
                              ),
                            ),
                            child: saving
                                ? const SizedBox(
                                    width: 11,
                                    height: 11,
                                    child: CircularProgressIndicator(
                                      strokeWidth: 1.8,
                                      color: PosTheme.accentViolet,
                                    ),
                                  )
                                : line.isOosOrDamaged
                                    ? const Icon(Icons.close_rounded, size: 12, color: Colors.white)
                                    : (line.isPicked || line.isSubstituted)
                                        ? const Icon(
                                            Icons.check_rounded,
                                            size: 12,
                                            color: Colors.white,
                                          )
                                        : null,
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  crossAxisAlignment: CrossAxisAlignment.baseline,
                                  textBaseline: TextBaseline.alphabetic,
                                  children: [
                                    Container(
                                      padding: const EdgeInsets.symmetric(
                                        horizontal: 5,
                                        vertical: 1,
                                      ),
                                      decoration: BoxDecoration(
                                        color: PosTheme.mutedSurfaceOf(context),
                                        borderRadius: BorderRadius.circular(4),
                                      ),
                                      child: Text(
                                        '${PosFormat.qty(line.qty)}×',
                                        style: TextStyle(
                                          fontSize: 10.5,
                                          fontWeight: FontWeight.w800,
                                          fontFamily: 'monospace',
                                          color: PosTheme.inkOf(context),
                                        ),
                                      ),
                                    ),
                                    const SizedBox(width: 5),
                                    Expanded(
                                      child: Text(
                                        line.name,
                                        style: TextStyle(
                                          fontSize: 12,
                                          fontWeight: FontWeight.w700,
                                          decoration: (line.isPicked || line.isOosOrDamaged)
                                              ? TextDecoration.lineThrough
                                              : null,
                                          color: (line.isPicked || line.isOosOrDamaged)
                                              ? PosTheme.mutedInkOf(context)
                                              : PosTheme.inkOf(context),
                                        ),
                                      ),
                                    ),
                                  ],
                                ),
                                const SizedBox(height: 4),
                                Wrap(
                                  spacing: 5,
                                  runSpacing: 4,
                                  children: [
                                    if (line.sku != null && line.sku!.isNotEmpty)
                                      Text(
                                        'SKU: ${line.sku}',
                                        style: TextStyle(
                                          fontSize: 10,
                                          fontFamily: 'monospace',
                                          color: PosTheme.mutedInkOf(context),
                                        ),
                                      ),
                                    if (line.binCode != null && line.binCode!.isNotEmpty)
                                      Container(
                                        padding: const EdgeInsets.symmetric(
                                          horizontal: 5,
                                          vertical: 1,
                                        ),
                                        decoration: BoxDecoration(
                                          color: PosTheme.skyBg.withValues(alpha: dark ? 0.18 : 1),
                                          borderRadius: BorderRadius.circular(4),
                                          border: Border.all(
                                            color: PosTheme.sky.withValues(alpha: 0.35),
                                          ),
                                        ),
                                        child: Row(
                                          mainAxisSize: MainAxisSize.min,
                                          children: [
                                            const Icon(
                                              Icons.location_on_outlined,
                                              size: 9.5,
                                              color: PosTheme.sky,
                                            ),
                                            const SizedBox(width: 2),
                                            Text(
                                              line.binCode!,
                                              style: const TextStyle(
                                                fontSize: 10,
                                                fontWeight: FontWeight.w800,
                                                fontFamily: 'monospace',
                                                color: PosTheme.sky,
                                              ),
                                            ),
                                          ],
                                        ),
                                      ),
                                    if (showLineDepts &&
                                        line.counterName != null &&
                                        line.counterName!.isNotEmpty)
                                      Container(
                                        padding: const EdgeInsets.symmetric(
                                          horizontal: 5,
                                          vertical: 1,
                                        ),
                                        decoration: BoxDecoration(
                                          color: PosTheme.mutedSurfaceOf(context),
                                          borderRadius: BorderRadius.circular(4),
                                        ),
                                        child: Text(
                                          line.counterName!,
                                          style: TextStyle(
                                            fontSize: 9.5,
                                            fontWeight: FontWeight.w700,
                                            color: PosTheme.mutedInkOf(context),
                                          ),
                                        ),
                                      ),
                                    if (line.isOosOrDamaged)
                                      Container(
                                        padding: const EdgeInsets.symmetric(
                                          horizontal: 5,
                                          vertical: 1,
                                        ),
                                        decoration: BoxDecoration(
                                          color: PosTheme.rose,
                                          borderRadius: BorderRadius.circular(4),
                                        ),
                                        child: Text(
                                          line.isDamaged ? 'DAMAGED' : 'OOS',
                                          style: const TextStyle(
                                            fontSize: 9.5,
                                            fontWeight: FontWeight.w800,
                                            color: Colors.white,
                                          ),
                                        ),
                                      ),
                                    if (line.isSubstituted)
                                      Container(
                                        padding: const EdgeInsets.symmetric(
                                          horizontal: 5,
                                          vertical: 1,
                                        ),
                                        decoration: BoxDecoration(
                                          color: PosTheme.amber,
                                          borderRadius: BorderRadius.circular(4),
                                        ),
                                        child: Text(
                                          line.substituteName != null
                                              ? 'Sub: ${line.substituteName}'
                                              : 'Substituted',
                                          style: const TextStyle(
                                            fontSize: 9.5,
                                            fontWeight: FontWeight.w800,
                                            color: Colors.white,
                                          ),
                                        ),
                                      ),
                                  ],
                                ),
                                if (line.pickNote != null && line.pickNote!.isNotEmpty)
                                  Padding(
                                    padding: const EdgeInsets.only(top: 3),
                                    child: Text(
                                      'Note: ${line.pickNote}',
                                      style: TextStyle(
                                        fontSize: 10,
                                        fontStyle: FontStyle.italic,
                                        color: PosTheme.mutedInkOf(context),
                                      ),
                                    ),
                                  ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                  if (_canPickLines) ...[
                    const SizedBox(width: 6),
                    InkWell(
                      onTap: () => _openPickExceptionModal(order, line, effectiveIdx),
                      borderRadius: BorderRadius.circular(7),
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
                        decoration: BoxDecoration(
                          color: PosTheme.surfaceOf(context),
                          borderRadius: BorderRadius.circular(7),
                          border: Border.all(color: PosTheme.borderOf(context)),
                        ),
                        child: Text(
                          'OOS / Sub',
                          style: TextStyle(
                            fontSize: 10,
                            fontWeight: FontWeight.w700,
                            color: PosTheme.mutedInkOf(context),
                          ),
                        ),
                      ),
                    ),
                  ],
                ],
              ),
            );
          }),
        ],
      ),
    );
  }

  Widget _buildReadyCardBody(
    BuildContext context, {
    required PosUnifiedOrder order,
    required List<PosOrderLine> scopedLines,
    required int oosCount,
    required String itemsCountLabel,
    required bool dark,
  }) {
    return Padding(
      padding: const EdgeInsets.all(12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // Packed Bag Summary
          Container(
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(
              color: PosTheme.mutedSurfaceOf(context).withValues(alpha: 0.7),
              borderRadius: BorderRadius.circular(11),
              border: Border.all(color: PosTheme.borderOf(context)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    const Icon(Icons.fact_check_outlined, size: 14, color: PosTheme.accentViolet),
                    const SizedBox(width: 5),
                    Expanded(
                      child: Text(
                        'Packed Bag · $itemsCountLabel units (${scopedLines.length} lines)',
                        style: TextStyle(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w700,
                          color: PosTheme.inkOf(context),
                        ),
                      ),
                    ),
                    if (oosCount > 0)
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1.5),
                        decoration: BoxDecoration(
                          color: PosTheme.roseBg.withValues(alpha: dark ? 0.2 : 1),
                          borderRadius: BorderRadius.circular(5),
                        ),
                        child: Text(
                          '$oosCount OOS',
                          style: const TextStyle(
                            fontSize: 10,
                            fontWeight: FontWeight.w800,
                            color: PosTheme.rose,
                          ),
                        ),
                      ),
                  ],
                ),
                const SizedBox(height: 4),
                Text(
                  scopedLines.map((l) => '${PosFormat.qty(l.qty)}× ${l.name}').join(', '),
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 11, color: PosTheme.mutedInkOf(context)),
                ),
              ],
            ),
          ),

          // Assigned Driver Pill
          if (order.deliveryStaffName != null && order.deliveryStaffName!.isNotEmpty) ...[
            const SizedBox(height: 8),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
              decoration: BoxDecoration(
                color: PosTheme.accentFaint.withValues(alpha: dark ? 0.16 : 1),
                borderRadius: BorderRadius.circular(11),
                border: Border.all(color: PosTheme.accentViolet.withValues(alpha: 0.35)),
              ),
              child: Row(
                children: [
                  Container(
                    width: 28,
                    height: 28,
                    decoration: const BoxDecoration(
                      shape: BoxShape.circle,
                      color: PosTheme.accentViolet,
                    ),
                    child: const Icon(Icons.two_wheeler_rounded, size: 14, color: Colors.white),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          order.deliveryStaffName!,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w800,
                            color: PosTheme.inkOf(context),
                          ),
                        ),
                        Text(
                          order.deliveryStaffPhone ?? 'Assigned driver',
                          style: TextStyle(
                            fontSize: 10.5,
                            color: PosTheme.accentViolet.withValues(alpha: 0.9),
                          ),
                        ),
                      ],
                    ),
                  ),
                  const Icon(Icons.check_circle_rounded, size: 16, color: PosTheme.accentViolet),
                ],
              ),
            ),
          ],

          // 3-Button Quick Print Bar: Pack Slip (Cloud) | Invoice (Cloud) | Local Slip
          const SizedBox(height: 8),
          Row(
            children: [
              Expanded(
                child: _quickPrintBtn(
                  context,
                  icon: Icons.print_outlined,
                  label: 'Pack Slip',
                  onTap: () => _handleCloudReprint(order, copyType: 'store_copy'),
                ),
              ),
              const SizedBox(width: 6),
              Expanded(
                child: _quickPrintBtn(
                  context,
                  icon: Icons.receipt_long_outlined,
                  label: 'Invoice',
                  onTap: () => _handleCloudReprint(order, copyType: 'customer_receipt'),
                ),
              ),
              const SizedBox(width: 6),
              Expanded(
                child: _quickPrintBtn(
                  context,
                  icon: Icons.local_printshop_outlined,
                  label: 'Local Slip',
                  onTap: () => _handleLocalThermalSlip(order),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _quickPrintBtn(
    BuildContext context, {
    required IconData icon,
    required String label,
    required VoidCallback onTap,
  }) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(8),
      child: Container(
        height: 30,
        padding: const EdgeInsets.symmetric(horizontal: 6),
        decoration: BoxDecoration(
          color: PosTheme.surfaceOf(context),
          borderRadius: BorderRadius.circular(8),
          border: Border.all(color: PosTheme.borderOf(context)),
        ),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(icon, size: 12, color: PosTheme.inkOf(context)),
            const SizedBox(width: 4),
            Flexible(
              child: Text(
                label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontSize: 10.5,
                  fontWeight: FontWeight.w700,
                  color: PosTheme.inkOf(context),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildCardFooter(
    BuildContext context, {
    required PosUnifiedOrder order,
    required StoreDisplayStage stage,
    required bool busy,
  }) {
    final status = order.status.toLowerCase();
    return Container(
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: PosTheme.mutedSurfaceOf(context).withValues(alpha: 0.4),
        border: Border(top: BorderSide(color: PosTheme.borderOf(context))),
      ),
      child: Builder(
        builder: (ctx) {
          if (stage == StoreDisplayStage.incoming && status == 'placed') {
            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                SizedBox(
                  height: 38,
                  child: ElevatedButton.icon(
                    style: ElevatedButton.styleFrom(
                      backgroundColor: PosTheme.sky,
                      padding: const EdgeInsets.symmetric(horizontal: 12),
                    ),
                    onPressed: (busy || !_canManageOrders)
                        ? null
                        : () => _handleAcceptAndPack(order),
                    icon: busy
                        ? const SizedBox(
                            width: 14,
                            height: 14,
                            child: CircularProgressIndicator(
                              strokeWidth: 2,
                              color: Colors.white,
                            ),
                          )
                        : const Icon(Icons.arrow_forward_rounded, size: 15),
                    label: const Text('Accept & Pack', style: TextStyle(fontSize: 12.5)),
                  ),
                ),
                const SizedBox(height: 6),
                Row(
                  children: [
                    Expanded(
                      child: SizedBox(
                        height: 32,
                        child: OutlinedButton.icon(
                          style: OutlinedButton.styleFrom(
                            padding: const EdgeInsets.symmetric(horizontal: 8),
                          ),
                          onPressed: (busy || !_canManageOrders)
                              ? null
                              : () => _handleSingleTransition(order, 'accepted', 'accepted'),
                          icon: const Icon(Icons.check_rounded, size: 14),
                          label: const Text('Accept', style: TextStyle(fontSize: 11.5)),
                        ),
                      ),
                    ),
                    const SizedBox(width: 6),
                    Expanded(
                      child: SizedBox(
                        height: 32,
                        child: OutlinedButton.icon(
                          style: OutlinedButton.styleFrom(
                            foregroundColor: PosTheme.rose,
                            side: BorderSide(color: PosTheme.rose.withValues(alpha: 0.4)),
                            padding: const EdgeInsets.symmetric(horizontal: 8),
                          ),
                          onPressed: (busy || !_canManageOrders)
                              ? null
                              : () => _openRejectModal(order),
                          icon: const Icon(Icons.close_rounded, size: 14),
                          label: const Text('Reject', style: TextStyle(fontSize: 11.5)),
                        ),
                      ),
                    ),
                  ],
                ),
              ],
            );
          }

          if (stage == StoreDisplayStage.incoming && status == 'accepted') {
            return SizedBox(
              height: 38,
              child: ElevatedButton.icon(
                style: ElevatedButton.styleFrom(backgroundColor: PosTheme.sky),
                onPressed: (busy || !_canManageOrders)
                    ? null
                    : () => _handleSingleTransition(order, 'packing', 'moved to Packing'),
                icon: const Icon(Icons.arrow_forward_rounded, size: 15),
                label: const Text('Start Packing', style: TextStyle(fontSize: 12.5)),
              ),
            );
          }

          if (stage == StoreDisplayStage.packing) {
            final isPickup = order.fulfillment == 'pickup';
            return Row(
              children: [
                SizedBox(
                  height: 38,
                  child: OutlinedButton.icon(
                    style: OutlinedButton.styleFrom(
                      padding: const EdgeInsets.symmetric(horizontal: 10),
                    ),
                    onPressed: (busy || !_canManageOrders)
                        ? null
                        : () => _handleSingleTransition(
                              order,
                              'accepted',
                              'moved back to Incoming',
                            ),
                    icon: const Icon(Icons.arrow_back_rounded, size: 14),
                    label: const Text('Back', style: TextStyle(fontSize: 11.5)),
                  ),
                ),
                const SizedBox(width: 6),
                Expanded(
                  child: SizedBox(
                    height: 38,
                    child: ElevatedButton(
                      style: ElevatedButton.styleFrom(
                        backgroundColor: PosTheme.amber,
                        padding: const EdgeInsets.symmetric(horizontal: 10),
                      ),
                      onPressed: (busy || !_canManageOrders)
                          ? null
                          : () => _handleSingleTransition(
                                order,
                                isPickup ? 'ready_for_pickup' : 'ready',
                                isPickup
                                    ? 'marked Ready for Pickup'
                                    : 'marked Ready for Dispatch',
                              ),
                      child: Text(
                        isPickup ? 'Mark Ready for Pickup' : 'Mark Ready for Dispatch',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
                      ),
                    ),
                  ),
                ),
              ],
            );
          }

          if (stage == StoreDisplayStage.ready && status == 'ready') {
            return Row(
              children: [
                SizedBox(
                  height: 38,
                  child: OutlinedButton.icon(
                    style: OutlinedButton.styleFrom(
                      padding: const EdgeInsets.symmetric(horizontal: 10),
                    ),
                    onPressed: (busy || !_canManageOrders)
                        ? null
                        : () => _handleSingleTransition(
                              order,
                              'packing',
                              'moved back to Packing',
                            ),
                    icon: const Icon(Icons.arrow_back_rounded, size: 14),
                    label: const Text('Back', style: TextStyle(fontSize: 11.5)),
                  ),
                ),
                const SizedBox(width: 6),
                Expanded(
                  child: SizedBox(
                    height: 38,
                    child: ElevatedButton.icon(
                      style: ElevatedButton.styleFrom(
                        backgroundColor: PosTheme.accentViolet,
                        padding: const EdgeInsets.symmetric(horizontal: 10),
                      ),
                      onPressed:
                          (busy || !_canDispatch) ? null : () => _openAssignDriverModal(order),
                      icon: const Icon(Icons.two_wheeler_rounded, size: 15),
                      label: const Text('Assign Driver', style: TextStyle(fontSize: 12.5)),
                    ),
                  ),
                ),
              ],
            );
          }

          if (stage == StoreDisplayStage.ready && status == 'partner_assigned') {
            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                SizedBox(
                  height: 38,
                  child: ElevatedButton.icon(
                    style: ElevatedButton.styleFrom(
                      backgroundColor: PosTheme.accentViolet,
                    ),
                    onPressed: (busy || !_canManageOrders)
                        ? null
                        : () => _handleSingleTransition(
                              order,
                              'out_for_delivery',
                              'handed over to driver',
                            ),
                    icon: const Icon(Icons.arrow_forward_rounded, size: 15),
                    label: const Text('Hand Over to Driver', style: TextStyle(fontSize: 12.5)),
                  ),
                ),
                const SizedBox(height: 6),
                SizedBox(
                  height: 32,
                  child: OutlinedButton.icon(
                    onPressed:
                        (busy || !_canDispatch) ? null : () => _openAssignDriverModal(order),
                    icon: const Icon(Icons.two_wheeler_rounded, size: 14),
                    label: const Text('Change Driver', style: TextStyle(fontSize: 11.5)),
                  ),
                ),
              ],
            );
          }

          if (stage == StoreDisplayStage.ready && status == 'ready_for_pickup') {
            return Row(
              children: [
                SizedBox(
                  height: 38,
                  child: OutlinedButton.icon(
                    style: OutlinedButton.styleFrom(
                      padding: const EdgeInsets.symmetric(horizontal: 10),
                    ),
                    onPressed: (busy || !_canManageOrders)
                        ? null
                        : () => _handleSingleTransition(
                              order,
                              'packing',
                              'moved back to Packing',
                            ),
                    icon: const Icon(Icons.arrow_back_rounded, size: 14),
                    label: const Text('Back', style: TextStyle(fontSize: 11.5)),
                  ),
                ),
                const SizedBox(width: 6),
                Expanded(
                  child: SizedBox(
                    height: 38,
                    child: ElevatedButton.icon(
                      style: ElevatedButton.styleFrom(
                        backgroundColor: PosTheme.emerald,
                        padding: const EdgeInsets.symmetric(horizontal: 10),
                      ),
                      onPressed: (busy || !_canManageOrders)
                          ? null
                          : () => _handleSingleTransition(
                                order,
                                'picked_up',
                                'marked as Picked Up',
                              ),
                      icon: const Icon(Icons.check_rounded, size: 15),
                      label: const Text('Mark Picked Up', style: TextStyle(fontSize: 12.5)),
                    ),
                  ),
                ),
              ],
            );
          }

          return const SizedBox.shrink();
        },
      ),
    );
  }

  Widget _buildDispatchedCard(
    BuildContext context, {
    required PosUnifiedOrder order,
    required bool busy,
    required bool dark,
  }) {
    final s = order.status.toLowerCase();
    final statusLabel = switch (s) {
      'delivered' => 'Delivered',
      'picked_up' || 'completed' => 'Picked Up',
      'arrived' => 'Arrived',
      _ => 'Out for Delivery',
    };
    final itemsCountLabel = order.itemsCount != null
        ? PosFormat.qty(order.itemsCount!)
        : '${order.lines.length}';

    return Container(
      padding: const EdgeInsets.all(11),
      decoration: BoxDecoration(
        color: PosTheme.surfaceOf(context),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: PosTheme.borderOf(context)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (order.tokenDisplay.isNotEmpty && order.tokenDisplay != '—') ...[
                Container(
                  constraints: const BoxConstraints(minWidth: 28),
                  height: 28,
                  padding: const EdgeInsets.symmetric(horizontal: 6),
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    color: PosTheme.emerald,
                    borderRadius: BorderRadius.circular(8),
                  ),
                  child: Text(
                    '#${order.tokenDisplay}',
                    style: const TextStyle(
                      fontSize: 11.5,
                      fontWeight: FontWeight.w800,
                      fontFamily: 'monospace',
                      color: Colors.white,
                    ),
                  ),
                ),
                const SizedBox(width: 8),
              ],
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      order.number,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w800,
                        color: PosTheme.inkOf(context),
                      ),
                    ),
                    Text(
                      '${order.customerName} · $itemsCountLabel items · ${PosFormat.money(order.totalPaise)}',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 11,
                        color: PosTheme.mutedInkOf(context),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 6),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2.5),
                decoration: BoxDecoration(
                  color: PosTheme.emeraldBg.withValues(alpha: dark ? 0.18 : 1),
                  borderRadius: BorderRadius.circular(999),
                  border: Border.all(color: PosTheme.emerald.withValues(alpha: 0.35)),
                ),
                child: Text(
                  statusLabel,
                  style: const TextStyle(
                    fontSize: 10,
                    fontWeight: FontWeight.w800,
                    color: PosTheme.emerald,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),

          // Frozen Timestamp + Driver Pill
          Wrap(
            spacing: 6,
            runSpacing: 5,
            children: [
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
                decoration: BoxDecoration(
                  color: PosTheme.mutedSurfaceOf(context),
                  borderRadius: BorderRadius.circular(6),
                  border: Border.all(color: PosTheme.borderOf(context)),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(Icons.schedule_rounded, size: 11, color: PosTheme.mutedInkOf(context)),
                    const SizedBox(width: 4),
                    Text(
                      StoreDisplayLogic.formatFrozenTimestamp(order),
                      style: TextStyle(
                        fontSize: 10.5,
                        fontWeight: FontWeight.w600,
                        color: PosTheme.mutedInkOf(context),
                      ),
                    ),
                  ],
                ),
              ),
              if (order.deliveryStaffName != null && order.deliveryStaffName!.isNotEmpty)
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
                  decoration: BoxDecoration(
                    color: PosTheme.skyBg.withValues(alpha: dark ? 0.18 : 1),
                    borderRadius: BorderRadius.circular(6),
                    border: Border.all(color: PosTheme.sky.withValues(alpha: 0.35)),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      const Icon(Icons.two_wheeler_rounded, size: 11, color: PosTheme.sky),
                      const SizedBox(width: 4),
                      Text(
                        order.deliveryStaffName!,
                        style: const TextStyle(
                          fontSize: 10.5,
                          fontWeight: FontWeight.w700,
                          color: PosTheme.sky,
                        ),
                      ),
                    ],
                  ),
                ),
            ],
          ),
          const SizedBox(height: 8),

          // Footer: Cloud Reprint Menu + Recall (out_for_delivery only)
          Container(
            padding: const EdgeInsets.only(top: 7),
            decoration: BoxDecoration(
              border: Border(top: BorderSide(color: PosTheme.borderOf(context))),
            ),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                _buildPrintPopupButton(context, order, showLabel: true),
                if (s == 'out_for_delivery' && _canManageOrders)
                  InkWell(
                    onTap: busy
                        ? null
                        : () => _handleSingleTransition(
                              order,
                              'ready',
                              'recalled to Ready for Dispatch',
                            ),
                    borderRadius: BorderRadius.circular(8),
                    child: Container(
                      height: 26,
                      padding: const EdgeInsets.symmetric(horizontal: 9),
                      decoration: BoxDecoration(
                        color: PosTheme.amberBg.withValues(alpha: dark ? 0.18 : 1),
                        borderRadius: BorderRadius.circular(8),
                        border: Border.all(color: PosTheme.amber.withValues(alpha: 0.4)),
                      ),
                      child: const Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Icon(Icons.replay_rounded, size: 12, color: PosTheme.amber),
                          SizedBox(width: 4),
                          Text(
                            'Recall',
                            style: TextStyle(
                              fontSize: 11,
                              fontWeight: FontWeight.w700,
                              color: PosTheme.amber,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  // ============================================================================
  // END DRAWER: Warehouse Printers & Print Queue (with Backup Depts & sds_alert)
  // ============================================================================

  Widget _buildPrinterEndDrawer(BuildContext context) {
    final dark = PosTheme.isDark(context);
    final alertJobs = _printJobs.where((j) => j.hasSdsAlert).toList();

    return Drawer(
      width: 420,
      backgroundColor: PosTheme.surfaceOf(context),
      child: SafeArea(
        child: Column(
          children: [
            // Drawer Header
            Container(
              padding: const EdgeInsets.fromLTRB(16, 14, 12, 14),
              decoration: BoxDecoration(
                border: Border(bottom: BorderSide(color: PosTheme.borderOf(context))),
              ),
              child: Row(
                children: [
                  Container(
                    width: 36,
                    height: 36,
                    decoration: BoxDecoration(
                      gradient: PosTheme.brandGradient,
                      borderRadius: BorderRadius.circular(11),
                    ),
                    child: const Icon(Icons.print_outlined, size: 18, color: Colors.white),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          _isWarehouse
                              ? 'Warehouse Printers & Queue'
                              : 'Store Printers & Queue',
                          style: TextStyle(
                            fontSize: 14.5,
                            fontWeight: FontWeight.w800,
                            color: PosTheme.inkOf(context),
                          ),
                        ),
                        Text(
                          _activeStoreName,
                          style: TextStyle(
                            fontSize: 11.5,
                            color: PosTheme.mutedInkOf(context),
                          ),
                        ),
                      ],
                    ),
                  ),
                  _iconButtonBox(
                    context,
                    icon: Icons.refresh_rounded,
                    tooltip: 'Refresh printers & queue',
                    onTap: () {
                      unawaited(_loadBoardData(manual: true));
                      unawaited(_loadPrintJobs());
                    },
                  ),
                  const SizedBox(width: 6),
                  _iconButtonBox(
                    context,
                    icon: Icons.close_rounded,
                    tooltip: 'Close',
                    onTap: () => Navigator.of(context).pop(),
                  ),
                ],
              ),
            ),

            // Drawer Body
            Expanded(
              child: ListView(
                padding: const EdgeInsets.all(16),
                children: [
                  // Failover sds_alert Banner (if any job carries sds_alert metadata)
                  if (alertJobs.isNotEmpty) ...[
                    Container(
                      key: const ValueKey('sds-failover-banner'),
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: PosTheme.amberBg.withValues(alpha: dark ? 0.18 : 1),
                        borderRadius: BorderRadius.circular(13),
                        border: Border.all(color: PosTheme.amber.withValues(alpha: 0.5)),
                      ),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Icon(Icons.warning_amber_rounded, size: 18, color: PosTheme.amber),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                const Text(
                                  'Printer Failover Alert',
                                  style: TextStyle(
                                    fontSize: 12.5,
                                    fontWeight: FontWeight.w800,
                                    color: PosTheme.amber,
                                  ),
                                ),
                                const SizedBox(height: 2),
                                ...alertJobs.take(3).map(
                                      (j) => Padding(
                                        padding: const EdgeInsets.only(top: 2),
                                        child: Text(
                                          j.failoverFromPrinterName != null
                                              ? '${j.sdsAlert!} (from ${j.failoverFromPrinterName})'
                                              : j.sdsAlert!,
                                          style: TextStyle(
                                            fontSize: 11.5,
                                            color: PosTheme.inkOf(context),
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
                    const SizedBox(height: 14),
                  ],

                  // Registered Printers Section
                  Text(
                    'REGISTERED PRINTERS (${_printers.length})',
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w800,
                      letterSpacing: 0.6,
                      color: PosTheme.mutedInkOf(context),
                    ),
                  ),
                  const SizedBox(height: 8),
                  if (_printers.isEmpty)
                    Container(
                      padding: const EdgeInsets.all(16),
                      decoration: BoxDecoration(
                        color: PosTheme.mutedSurfaceOf(context),
                        borderRadius: BorderRadius.circular(14),
                        border: Border.all(color: PosTheme.borderOf(context)),
                      ),
                      child: Column(
                        children: [
                          Icon(Icons.wifi_off_rounded, size: 22, color: PosTheme.mutedInkOf(context)),
                          const SizedBox(height: 6),
                          Text(
                            'No cloud printers registered',
                            style: TextStyle(
                              fontSize: 12.5,
                              fontWeight: FontWeight.w700,
                              color: PosTheme.inkOf(context),
                            ),
                          ),
                          const SizedBox(height: 3),
                          Text(
                            'Print actions will use this device\'s local thermal printer configuration until a cloud printer is linked.',
                            textAlign: TextAlign.center,
                            style: TextStyle(
                              fontSize: 11,
                              color: PosTheme.mutedInkOf(context),
                            ),
                          ),
                        ],
                      ),
                    )
                  else
                    ..._printers.map((printer) => _buildPrinterCard(context, printer, dark)),

                  const SizedBox(height: 18),

                  // Recent Print Jobs (Last 10)
                  Text(
                    'RECENT PRINT JOBS (LAST 10)',
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w800,
                      letterSpacing: 0.6,
                      color: PosTheme.mutedInkOf(context),
                    ),
                  ),
                  const SizedBox(height: 8),
                  if (_loadingPrintJobs && _printJobs.isEmpty)
                    const Padding(
                      padding: EdgeInsets.symmetric(vertical: 20),
                      child: Center(child: CircularProgressIndicator(strokeWidth: 2)),
                    )
                  else if (_printJobs.isEmpty)
                    Container(
                      padding: const EdgeInsets.all(14),
                      decoration: BoxDecoration(
                        color: PosTheme.mutedSurfaceOf(context),
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: PosTheme.borderOf(context)),
                      ),
                      child: Text(
                        'No recent print jobs for this location.',
                        textAlign: TextAlign.center,
                        style: TextStyle(
                          fontSize: 12,
                          color: PosTheme.mutedInkOf(context),
                        ),
                      ),
                    )
                  else
                    ..._printJobs.take(10).map((job) => _buildPrintJobTile(context, job, dark)),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildPrinterCard(BuildContext context, CloudPrinterDto printer, bool dark) {
    final online = printer.isOnline;
    final paperOut = printer.isPaperOut;
    final (stLabel, stFg, stBg) = online
        ? ('ONLINE', PosTheme.emerald, PosTheme.emeraldBg)
        : (paperOut
            ? ('PAPER OUT', PosTheme.amber, PosTheme.amberBg)
            : ('OFFLINE', PosTheme.rose, PosTheme.roseBg));
    final testing = _testingPrinterId == printer.id;

    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: PosTheme.surfaceOf(context),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: PosTheme.borderOf(context)),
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
                    Row(
                      children: [
                        Flexible(
                          child: Text(
                            printer.name,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              fontSize: 13.5,
                              fontWeight: FontWeight.w800,
                              color: PosTheme.inkOf(context),
                            ),
                          ),
                        ),
                        const SizedBox(width: 6),
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                          decoration: BoxDecoration(
                            color: stBg.withValues(alpha: dark ? 0.18 : 1),
                            borderRadius: BorderRadius.circular(999),
                            border: Border.all(color: stFg.withValues(alpha: 0.4)),
                          ),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Icon(
                                online ? Icons.wifi_rounded : Icons.wifi_off_rounded,
                                size: 10,
                                color: stFg,
                              ),
                              const SizedBox(width: 3),
                              Text(
                                stLabel,
                                style: TextStyle(
                                  fontSize: 9.5,
                                  fontWeight: FontWeight.w800,
                                  color: stFg,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 4),
                    Text(
                      '${printer.transport.toUpperCase()} · ${printer.driver.toUpperCase()} · Heartbeat ${StoreDisplayLogic.formatRelativeTime(printer.lastHeartbeatAt, now: _now)}',
                      style: TextStyle(
                        fontSize: 11,
                        color: PosTheme.mutedInkOf(context),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              OutlinedButton.icon(
                style: OutlinedButton.styleFrom(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                  minimumSize: const Size(0, 32),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(9)),
                ),
                onPressed: testing ? null : () => _handleTestPrint(printer),
                icon: testing
                    ? const SizedBox(
                        width: 12,
                        height: 12,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Icon(Icons.print_outlined, size: 13),
                label: const Text('Test Print', style: TextStyle(fontSize: 11)),
              ),
            ],
          ),
          if (printer.assignedDepartments.isNotEmpty ||
              printer.backupDepartments.isNotEmpty) ...[
            const SizedBox(height: 8),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.only(top: 8),
              decoration: BoxDecoration(
                border: Border(top: BorderSide(color: PosTheme.borderOf(context))),
              ),
              child: Wrap(
                spacing: 5,
                runSpacing: 5,
                children: [
                  ...printer.assignedDepartments.map(
                    (d) => Container(
                      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2.5),
                      decoration: BoxDecoration(
                        color: PosTheme.accentSoft.withValues(alpha: dark ? 0.2 : 1),
                        borderRadius: BorderRadius.circular(6),
                      ),
                      child: Text(
                        d.displayName,
                        style: const TextStyle(
                          fontSize: 10.5,
                          fontWeight: FontWeight.w700,
                          color: PosTheme.accentViolet,
                        ),
                      ),
                    ),
                  ),
                  ...printer.backupDepartments.map(
                    (d) => Container(
                      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2.5),
                      decoration: BoxDecoration(
                        color: PosTheme.amberBg.withValues(alpha: dark ? 0.2 : 1),
                        borderRadius: BorderRadius.circular(6),
                        border: Border.all(color: PosTheme.amber.withValues(alpha: 0.4)),
                      ),
                      child: Text(
                        'Backup: ${d.displayName}',
                        style: const TextStyle(
                          fontSize: 10.5,
                          fontWeight: FontWeight.w700,
                          color: PosTheme.amber,
                        ),
                      ),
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

  Widget _buildPrintJobTile(BuildContext context, PrintJobDto job, bool dark) {
    final (stFg, stBg) = job.isPrinted
        ? (PosTheme.emerald, PosTheme.emeraldBg)
        : (job.isFailed ? (PosTheme.rose, PosTheme.roseBg) : (PosTheme.sky, PosTheme.skyBg));
    final printerName = _printers
        .cast<CloudPrinterDto?>()
        .firstWhere((p) => p?.id == job.printerId, orElse: () => null)
        ?.name;
    final retrying = _retryingJobId == job.id;

    return Container(
      margin: const EdgeInsets.only(bottom: 7),
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: PosTheme.surfaceOf(context),
        borderRadius: BorderRadius.circular(11),
        border: Border.all(color: PosTheme.borderOf(context)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Flexible(
                      child: Text(
                        job.formattedPurpose,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w700,
                          color: PosTheme.inkOf(context),
                        ),
                      ),
                    ),
                    const SizedBox(width: 6),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1.5),
                      decoration: BoxDecoration(
                        color: stBg.withValues(alpha: dark ? 0.18 : 1),
                        borderRadius: BorderRadius.circular(5),
                      ),
                      child: Text(
                        job.status.toUpperCase(),
                        style: TextStyle(
                          fontSize: 9.5,
                          fontWeight: FontWeight.w800,
                          color: stFg,
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 3),
                Text(
                  '${printerName != null ? '$printerName · ' : ''}${StoreDisplayLogic.formatRelativeTime(job.createdAt, now: _now)}',
                  style: TextStyle(fontSize: 10.5, color: PosTheme.mutedInkOf(context)),
                ),
                if (job.hasSdsAlert) ...[
                  const SizedBox(height: 4),
                  Text(
                    job.sdsAlert!,
                    style: const TextStyle(
                      fontSize: 10.5,
                      fontWeight: FontWeight.w700,
                      color: PosTheme.amber,
                    ),
                  ),
                ],
                if (job.errorMessage != null && job.errorMessage!.isNotEmpty) ...[
                  const SizedBox(height: 3),
                  Text(
                    job.errorMessage!,
                    style: const TextStyle(
                      fontSize: 10.5,
                      fontWeight: FontWeight.w600,
                      color: PosTheme.rose,
                    ),
                  ),
                ],
              ],
            ),
          ),
          if (job.isFailed) ...[
            const SizedBox(width: 8),
            InkWell(
              onTap: retrying ? null : () => _handleRetryJob(job),
              borderRadius: BorderRadius.circular(8),
              child: Container(
                height: 28,
                padding: const EdgeInsets.symmetric(horizontal: 9),
                decoration: BoxDecoration(
                  color: PosTheme.roseBg.withValues(alpha: dark ? 0.2 : 1),
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(color: PosTheme.rose.withValues(alpha: 0.4)),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (retrying)
                      const SizedBox(
                        width: 11,
                        height: 11,
                        child: CircularProgressIndicator(
                          strokeWidth: 1.8,
                          color: PosTheme.rose,
                        ),
                      )
                    else
                      const Icon(Icons.replay_rounded, size: 12, color: PosTheme.rose),
                    const SizedBox(width: 4),
                    const Text(
                      'Retry',
                      style: TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w700,
                        color: PosTheme.rose,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class _RejectOrderDialog extends StatefulWidget {
  final PosUnifiedOrder order;
  final Future<bool> Function(String reason) onConfirm;

  const _RejectOrderDialog({
    required this.order,
    required this.onConfirm,
  });

  @override
  State<_RejectOrderDialog> createState() => _RejectOrderDialogState();
}

class _RejectOrderDialogState extends State<_RejectOrderDialog> {
  late final TextEditingController _ctrl;
  String _selectedReason = StoreDisplayLogic.rejectPresets.first;
  bool _submitting = false;

  @override
  void initState() {
    super.initState();
    _ctrl = TextEditingController(text: _selectedReason);
  }

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return PosGradientModal(
      eyebrow: 'REJECT ORDER',
      title: 'Reject ${widget.order.number}',
      subtitle: '${widget.order.customerName} · ${PosFormat.money(widget.order.totalPaise)}',
      icon: Icons.cancel_outlined,
      maxWidth: 460,
      maxHeight: 520,
      onClose: _submitting ? null : () => Navigator.of(context).pop(),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(18),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              'Quick Reason Presets',
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w700,
                color: PosTheme.inkOf(context),
              ),
            ),
            const SizedBox(height: 8),
            Wrap(
              spacing: 6,
              runSpacing: 6,
              children: StoreDisplayLogic.rejectPresets.map((preset) {
                final active = _selectedReason == preset;
                return InkWell(
                  onTap: _submitting
                      ? null
                      : () {
                          setState(() {
                            _selectedReason = preset;
                            _ctrl.text = preset;
                          });
                        },
                  borderRadius: BorderRadius.circular(10),
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                    decoration: BoxDecoration(
                      color: active
                          ? PosTheme.roseBg.withValues(
                              alpha: PosTheme.isDark(context) ? 0.2 : 1,
                            )
                          : PosTheme.mutedSurfaceOf(context),
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(
                        color: active ? PosTheme.rose : PosTheme.borderOf(context),
                      ),
                    ),
                    child: Text(
                      preset,
                      style: TextStyle(
                        fontSize: 11.5,
                        fontWeight: FontWeight.w600,
                        color: active ? PosTheme.rose : PosTheme.mutedInkOf(context),
                      ),
                    ),
                  ),
                );
              }).toList(),
            ),
            const SizedBox(height: 14),
            Text(
              'Rejection Reason',
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w700,
                color: PosTheme.inkOf(context),
              ),
            ),
            const SizedBox(height: 6),
            TextField(
              controller: _ctrl,
              maxLines: 2,
              onChanged: (v) => setState(() => _selectedReason = v),
              decoration: const InputDecoration(
                hintText: 'Enter reason for rejecting this order...',
              ),
            ),
          ],
        ),
      ),
      footer: Row(
        mainAxisAlignment: MainAxisAlignment.end,
        children: [
          OutlinedButton(
            onPressed: _submitting ? null : () => Navigator.of(context).pop(),
            child: const Text('Keep Order'),
          ),
          const SizedBox(width: 8),
          ElevatedButton(
            style: ElevatedButton.styleFrom(backgroundColor: PosTheme.rose),
            onPressed: _submitting
                ? null
                : () async {
                    setState(() => _submitting = true);
                    final ok = await widget.onConfirm(_ctrl.text.trim());
                    if (!context.mounted) return;
                    if (ok) {
                      Navigator.of(context).pop();
                    } else {
                      setState(() => _submitting = false);
                    }
                  },
            child: Text(_submitting ? 'Rejecting...' : 'Confirm Reject'),
          ),
        ],
      ),
    );
  }
}

class _PickExceptionDialog extends StatefulWidget {
  final PosApiClient api;
  final String storeId;
  final PosUnifiedOrder order;
  final PosOrderLine line;
  final void Function(String message) onError;
  final Future<bool> Function({
    required String mode,
    String? substituteItemId,
    String? substituteName,
    String? note,
  }) onSubmit;

  const _PickExceptionDialog({
    required this.api,
    required this.storeId,
    required this.order,
    required this.line,
    required this.onError,
    required this.onSubmit,
  });

  @override
  State<_PickExceptionDialog> createState() => _PickExceptionDialogState();
}

class _PickExceptionDialogState extends State<_PickExceptionDialog> {
  late String _mode;
  String? _subItemId;
  late final TextEditingController _subNameCtrl;
  late final TextEditingController _noteCtrl;
  late final TextEditingController _searchCtrl;
  List<PosItem> _results = [];
  bool _searching = false;
  bool _submitting = false;
  Timer? _debounce;

  @override
  void initState() {
    super.initState();
    _mode = widget.line.isSubstituted
        ? 'substituted'
        : (widget.line.isDamaged ? 'damaged' : 'unavailable');
    _subItemId = widget.line.substituteItemId;
    _subNameCtrl = TextEditingController(text: widget.line.substituteName ?? '');
    _noteCtrl = TextEditingController(text: widget.line.pickNote ?? '');
    _searchCtrl = TextEditingController();
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _subNameCtrl.dispose();
    _noteCtrl.dispose();
    _searchCtrl.dispose();
    super.dispose();
  }

  void _triggerCatalogSearch(String query) {
    _debounce?.cancel();
    final trimmed = query.trim();
    if (trimmed.length < 2) {
      setState(() {
        _results = [];
        _searching = false;
      });
      return;
    }
    _debounce = Timer(const Duration(milliseconds: 260), () async {
      if (!mounted) return;
      setState(() => _searching = true);
      try {
        final items = await widget.api.searchCatalogForSubstitute(widget.storeId, trimmed);
        if (mounted) {
          setState(() {
            _results = items.take(6).toList();
            _searching = false;
          });
        }
      } catch (_) {
        if (mounted) setState(() => _searching = false);
      }
    });
  }

  Widget _modeBtn(String id, String label, bool isAmber) {
    final active = _mode == id;
    final fg = active ? (isAmber ? PosTheme.amber : PosTheme.rose) : PosTheme.mutedInkOf(context);
    final bg = active
        ? (isAmber ? PosTheme.amberBg : PosTheme.roseBg)
            .withValues(alpha: PosTheme.isDark(context) ? 0.2 : 1)
        : PosTheme.mutedSurfaceOf(context);
    final bd = active ? (isAmber ? PosTheme.amber : PosTheme.rose) : PosTheme.borderOf(context);
    return Expanded(
      child: InkWell(
        onTap: _submitting ? null : () => setState(() => _mode = id),
        borderRadius: BorderRadius.circular(11),
        child: Container(
          height: 38,
          alignment: Alignment.center,
          decoration: BoxDecoration(
            color: bg,
            borderRadius: BorderRadius.circular(11),
            border: Border.all(color: bd),
          ),
          child: Text(
            label,
            style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: fg),
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return PosGradientModal(
      eyebrow: 'PICK EXCEPTION',
      title: 'Item Pick Exception',
      subtitle: '${PosFormat.qty(widget.line.qty)}× ${widget.line.name}',
      icon: Icons.warning_amber_rounded,
      maxWidth: 480,
      maxHeight: 620,
      onClose: _submitting ? null : () => Navigator.of(context).pop(),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(18),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            Row(
              children: [
                _modeBtn('unavailable', 'Out of Stock', false),
                const SizedBox(width: 8),
                _modeBtn('substituted', 'Substitute', true),
                const SizedBox(width: 8),
                _modeBtn('damaged', 'Damaged', false),
              ],
            ),
            const SizedBox(height: 14),
            if (_mode == 'substituted') ...[
              Text(
                'Search Replacement Item in Catalog',
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w700,
                  color: PosTheme.inkOf(context),
                ),
              ),
              const SizedBox(height: 6),
              TextField(
                controller: _searchCtrl,
                onChanged: _triggerCatalogSearch,
                decoration: const InputDecoration(
                  hintText: 'Search by product name or SKU...',
                  prefixIcon: Icon(Icons.search_rounded, size: 17),
                  isDense: true,
                ),
              ),
              if (_searching)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Text(
                    'Searching inventory...',
                    style: TextStyle(fontSize: 11.5, color: PosTheme.mutedInkOf(context)),
                  ),
                )
              else if (_results.isNotEmpty)
                Container(
                  margin: const EdgeInsets.only(top: 8),
                  constraints: const BoxConstraints(maxHeight: 165),
                  decoration: BoxDecoration(
                    color: PosTheme.mutedSurfaceOf(context),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: PosTheme.borderOf(context)),
                  ),
                  child: ListView.separated(
                    shrinkWrap: true,
                    padding: const EdgeInsets.all(6),
                    itemCount: _results.length,
                    separatorBuilder: (_, _) => const SizedBox(height: 4),
                    itemBuilder: (_, idx) {
                      final item = _results[idx];
                      final selected = _subItemId == item.id;
                      return InkWell(
                        onTap: () {
                          setState(() {
                            _subItemId = item.id;
                            _subNameCtrl.text = item.name;
                          });
                        },
                        borderRadius: BorderRadius.circular(9),
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
                          decoration: BoxDecoration(
                            color: selected ? PosTheme.accentViolet : PosTheme.surfaceOf(context),
                            borderRadius: BorderRadius.circular(9),
                          ),
                          child: Row(
                            children: [
                              Expanded(
                                child: Text(
                                  item.sku.isNotEmpty ? '${item.name} (${item.sku})' : item.name,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(
                                    fontSize: 12,
                                    fontWeight: FontWeight.w600,
                                    color: selected ? Colors.white : PosTheme.inkOf(context),
                                  ),
                                ),
                              ),
                              const SizedBox(width: 8),
                              Text(
                                PosFormat.money(item.sellingPricePaise),
                                style: TextStyle(
                                  fontSize: 11.5,
                                  fontWeight: FontWeight.w700,
                                  fontFamily: 'monospace',
                                  color: selected ? Colors.white : PosTheme.mutedInkOf(context),
                                ),
                              ),
                            ],
                          ),
                        ),
                      );
                    },
                  ),
                ),
              const SizedBox(height: 12),
              Text(
                'Substitute Item Name',
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w700,
                  color: PosTheme.inkOf(context),
                ),
              ),
              const SizedBox(height: 6),
              TextField(
                controller: _subNameCtrl,
                onChanged: (v) {
                  if (v.trim().isEmpty) setState(() => _subItemId = null);
                },
                decoration: const InputDecoration(
                  hintText: 'e.g. Organic Whole Milk 1L',
                  isDense: true,
                ),
              ),
              const SizedBox(height: 12),
            ],
            Text(
              'Packer Note (Optional)',
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w700,
                color: PosTheme.inkOf(context),
              ),
            ),
            const SizedBox(height: 6),
            TextField(
              controller: _noteCtrl,
              decoration: const InputDecoration(
                hintText: 'e.g. Bin empty, customer approved substitute',
                isDense: true,
              ),
            ),
          ],
        ),
      ),
      footer: Row(
        mainAxisAlignment: MainAxisAlignment.end,
        children: [
          OutlinedButton(
            onPressed: _submitting ? null : () => Navigator.of(context).pop(),
            child: const Text('Cancel'),
          ),
          const SizedBox(width: 8),
          ElevatedButton(
            style: ElevatedButton.styleFrom(
              backgroundColor: _mode == 'substituted' ? PosTheme.accentViolet : PosTheme.rose,
            ),
            onPressed: _submitting
                ? null
                : () async {
                    final subName = _subNameCtrl.text.trim();
                    final note = _noteCtrl.text.trim();
                    if (_mode == 'substituted' &&
                        subName.isEmpty &&
                        (_subItemId == null || _subItemId!.isEmpty)) {
                      widget.onError('Enter or select a replacement item for substitution.');
                      return;
                    }
                    setState(() => _submitting = true);
                    try {
                      final ok = await widget.onSubmit(
                        mode: _mode,
                        substituteItemId: _mode == 'substituted' ? _subItemId : null,
                        substituteName:
                            _mode == 'substituted' && subName.isNotEmpty ? subName : null,
                        note: note.isNotEmpty ? note : null,
                      );
                      if (!context.mounted) return;
                      if (ok) {
                        Navigator.of(context).pop();
                      } else {
                        setState(() => _submitting = false);
                      }
                    } catch (e) {
                      widget.onError('Could not update pick exception: $e');
                      if (mounted) setState(() => _submitting = false);
                    }
                  },
            child: Text(
              _submitting
                  ? 'Saving...'
                  : (_mode == 'substituted'
                      ? 'Save Substitute'
                      : (_mode == 'damaged' ? 'Mark Damaged' : 'Mark Out of Stock')),
            ),
          ),
        ],
      ),
    );
  }
}
