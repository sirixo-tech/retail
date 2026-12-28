import 'dart:convert';
import 'dart:math';
import 'dart:typed_data';
import 'package:crypto/crypto.dart';
import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'formatters.dart';
export 'formatters.dart' show PosTaxBreakdownLine;

/// Resolves relative media paths (e.g. `/branding/...`, `/media/...`, `/storage/...`)
/// through our CORS-enabled `/api/v1/public/asset/{path}` endpoint so Flutter Web CanvasKit,
/// Android, and Windows ALWAYS display uploaded store logos and product images cleanly!
String? resolveMediaUrl(String baseUrl, String? rawUrl) {
  final u = rawUrl?.trim() ?? '';
  if (u.isEmpty) return null;
  final cleanBase = baseUrl.endsWith('/') ? baseUrl.substring(0, baseUrl.length - 1) : baseUrl;
  if (u.startsWith('data:')) return u;
  if (u.startsWith('http://') || u.startsWith('https://')) {
    // If URL points to the same backend's static /branding/, /media/, or /storage/ path,
    // route through /api/v1/public/asset/ so CORS headers are guaranteed on Flutter Web!
    for (final seg in const ['/branding/', '/media/', '/storage/']) {
      final prefix = '$cleanBase$seg';
      if (u.startsWith(prefix)) {
        final rel = u.substring(cleanBase.length + 1);
        return '$cleanBase/api/v1/public/asset/$rel';
      }
    }
    return u;
  }
  if (u.startsWith('//')) return 'https:$u';
  final normalized = u.startsWith('/') ? u.substring(1) : u;
  if (normalized.startsWith('branding/') ||
      normalized.startsWith('media/') ||
      normalized.startsWith('storage/')) {
    return '$cleanBase/api/v1/public/asset/$normalized';
  }
  return '$cleanBase/$normalized';
}

enum PosWorkspaceKind {
  posCounter,
  ordersFulfillment,
  storeDisplay,
  catalogProducts,
  inventory,
  posReports,
  hardwareDevices,
}

const List<String> kInventoryHubPermissions = [
  'inventory.view',
  'inventory.adjust',
  'inventory.manual_receive',
  'inventory.transfer',
  'inventory.opening_stock',
  'opening_stock.import',
  'purchases.view',
  'purchases.create_grn',
  'purchases.manage',
  'warehouse.manage',
  'warehouse.bins',
  'warehouse.putaway',
];

class PosWorkspaceOption {
  final PosWorkspaceKind kind;
  final String title;
  final String subtitle;
  final String badge;
  final List<String> requiredAnyPermissions;

  const PosWorkspaceOption({
    required this.kind,
    required this.title,
    required this.subtitle,
    required this.badge,
    required this.requiredAnyPermissions,
  });
}

const List<PosWorkspaceOption> kAllPosWorkspaces = [
  PosWorkspaceOption(
    kind: PosWorkspaceKind.posCounter,
    title: 'POS Billing Counter',
    subtitle: 'Fast barcode billing, variants, split tender, UPI QR, shifts & thermal receipts',
    badge: 'Counter',
    requiredAnyPermissions: ['pos.sell', 'pos.shift'],
  ),
  PosWorkspaceOption(
    kind: PosWorkspaceKind.ordersFulfillment,
    title: 'Orders & Dispatch',
    subtitle: 'Accept/reject online orders, track counter bills, held orders & print slips',
    badge: 'Orders',
    requiredAnyPermissions: ['orders.view', 'orders.manage', 'orders.pick', 'pos.sell'],
  ),
  PosWorkspaceOption(
    kind: PosWorkspaceKind.storeDisplay,
    title: 'Store Display & Packing',
    subtitle: 'Live token queue board for warehouse/counter packing & instant ready status',
    badge: 'Display',
    requiredAnyPermissions: ['orders.view', 'orders.manage', 'orders.pick', 'pos.sell'],
  ),
  PosWorkspaceOption(
    kind: PosWorkspaceKind.catalogProducts,
    title: 'Products & Pricing',
    subtitle: 'Quick-add retail SKUs, edit selling price/MRP, barcodes & stock availability',
    badge: 'Catalog',
    requiredAnyPermissions: ['catalog.view', 'catalog.manage'],
  ),
  PosWorkspaceOption(
    kind: PosWorkspaceKind.inventory,
    title: 'Inventory & Purchasing',
    subtitle: 'Stock ledger, adjustments, transfers, purchase orders, suppliers & warehouses',
    badge: 'Inventory',
    requiredAnyPermissions: kInventoryHubPermissions,
  ),
  PosWorkspaceOption(
    kind: PosWorkspaceKind.posReports,
    title: 'Reports & Analytics',
    subtitle: 'Full 18-report analytics suite, P&L, GST/Tally, AI reports & thermal print slips',
    badge: 'Reports',
    requiredAnyPermissions: ['reports.view', 'pos.shift', 'pos.sell'],
  ),
  PosWorkspaceOption(
    kind: PosWorkspaceKind.hardwareDevices,
    title: 'Printers, Scanners & Hardware',
    subtitle: 'Configure USB, LAN TCP, Bluetooth thermal printers, HID scanners & cash drawer',
    badge: 'Hardware',
    requiredAnyPermissions: ['settings.printer', 'devices.terminals', 'settings.manage', 'pos.sell'],
  ),
];

/// Normalizes thermal paper width (`56`, `58`, `80`, `112`, or string forms like `"56mm"`, `"112mm"`).
int normalizePosPaperWidthMm(dynamic raw, {int fallback = 80}) {
  if (raw == null) return fallback;
  final cleaned = raw.toString().trim().toLowerCase().replaceAll('mm', '').trim();
  final n = int.tryParse(cleaned) ?? double.tryParse(cleaned)?.round();
  if (n == null) return fallback;
  if (n == 56) return 56;
  if (n == 58) return 58;
  if (n == 80) return 80;
  if (n == 112) return 112;
  if (n <= 60) return 58;
  if (n >= 100) return 112;
  return 80;
}

/// Returns workspaces strictly authorized for [user] at the given [locationRole] / [store].
/// NEVER falls back to [PosWorkspaceKind.posCounter] when unauthorized, always
/// filters out counter billing (`posCounter`) on warehouse / dark-store locations,
/// and excludes [PosWorkspaceKind.storeDisplay] when `orders.store_display` is disabled.
List<PosWorkspaceOption> allowedWorkspacesFor(
  PosUser user, {
  String? locationRole,
  PosStore? store,
  Map<String, bool>? businessFeatures,
}) {
  final effectiveRole = (locationRole ?? store?.locationRole ?? 'store').toLowerCase().trim();
  final isWarehouse = effectiveRole == 'warehouse' || effectiveRole == 'dark_store';
  final storeDisplayEnabled = businessFeatures?['orders.store_display'] ?? true;

  return kAllPosWorkspaces.where((w) {
    if (isWarehouse && w.kind == PosWorkspaceKind.posCounter) {
      return false;
    }
    if (!storeDisplayEnabled && w.kind == PosWorkspaceKind.storeDisplay) {
      return false;
    }
    if (user.isOwner || user.permissions.contains('*')) return true;
    return w.requiredAnyPermissions.any(user.can);
  }).toList();
}

/// Returns `true` when the staff role (`warehouse_manager`) or active location
/// (`warehouse` / `dark_store`) indicates a dark-store fulfillment user who should
/// automatically land on Store Display upon sign-in.
bool isDarkStoreOrWarehouseStaff(
  PosUser user, {
  String? locationRole,
  PosStore? store,
}) {
  final effectiveRole = (locationRole ?? store?.locationRole ?? 'store').toLowerCase().trim();
  final userRole = user.role.toLowerCase().trim();
  return userRole == 'warehouse_manager' ||
      effectiveRole == 'warehouse' ||
      effectiveRole == 'dark_store';
}

/// Resolves the smart default workspace for [user] at [store] / [locationRole].
/// Dark-store / warehouse staff default straight to [PosWorkspaceKind.storeDisplay]
/// (when permitted) while still being able to switch to other permitted workspaces.
PosWorkspaceOption? defaultWorkspaceFor(
  PosUser user, {
  String? locationRole,
  PosStore? store,
  Map<String, bool>? businessFeatures,
}) {
  final allowed = allowedWorkspacesFor(
    user,
    locationRole: locationRole,
    store: store,
    businessFeatures: businessFeatures,
  );
  if (allowed.isEmpty) return null;
  if (isDarkStoreOrWarehouseStaff(user, locationRole: locationRole, store: store)) {
    for (final opt in allowed) {
      if (opt.kind == PosWorkspaceKind.storeDisplay) return opt;
    }
  }
  for (final opt in allowed) {
    if (opt.kind == PosWorkspaceKind.posCounter) return opt;
  }
  return allowed.first;
}

class PosUser {
  final String id;
  final String name;
  final String email;
  final String role;
  final bool isOwner;
  final List<String> permissions;

  const PosUser({
    required this.id,
    required this.name,
    required this.email,
    required this.role,
    required this.isOwner,
    required this.permissions,
  });

  bool can(String permission) {
    if (isOwner || permissions.contains('*')) return true;
    return permissions.contains(permission);
  }

  bool canAny(Iterable<String> keys) {
    if (isOwner || permissions.contains('*')) return true;
    return keys.any(permissions.contains);
  }

  factory PosUser.fromJson(Map<String, dynamic> j) => PosUser(
        id: (j['id'] ?? '').toString(),
        name: (j['name'] ?? 'Cashier').toString(),
        email: (j['email'] ?? '').toString(),
        role: (j['role'] ?? 'staff').toString(),
        isOwner: j['is_owner'] == true || j['role'] == 'owner',
        permissions: (j['permissions'] as List? ?? const [])
            .map((e) => e.toString())
            .toList(),
      );

  Map<String, dynamic> toJson() => {
        'id': id,
        'name': name,
        'email': email,
        'role': role,
        'is_owner': isOwner,
        'permissions': permissions,
      };
}

/// Parses a backend `business_features` map (`Map<String, bool>`) defensively.
/// Missing keys always default to `true` via [PosSession.isFeatureEnabled].
Map<String, bool> parseBusinessFeatures(dynamic raw) {
  if (raw is! Map) return const <String, bool>{};
  final out = <String, bool>{};
  raw.forEach((key, value) {
    final k = key?.toString().trim() ?? '';
    if (k.isEmpty) return;
    if (value is bool) {
      out[k] = value;
    } else if (value is num) {
      out[k] = value != 0;
    } else if (value != null) {
      final s = value.toString().toLowerCase().trim();
      if (s == 'false' || s == '0' || s == 'no') {
        out[k] = false;
      } else if (s == 'true' || s == '1' || s == 'yes') {
        out[k] = true;
      }
    }
  });
  return Map<String, bool>.unmodifiable(out);
}

/// Immutable store-level global tax rate entry (v17 Global Tax / GST parity).
/// `mode` accepts `'included'` (or backend `'inclusive'`), `'exclusive'`, or `'inherit'`.
class GlobalTaxRate {
  final String name;
  final int rateBps;
  final double ratePercent;
  final String mode; // 'included' | 'inclusive' | 'exclusive' | 'inherit'

  const GlobalTaxRate({
    required this.name,
    required this.rateBps,
    double? ratePercent,
    this.mode = 'inherit',
  }) : ratePercent = ratePercent ?? (rateBps / 100.0);

  bool get isIncluded => mode == 'included' || mode == 'inclusive';
  bool get isExclusive => mode == 'exclusive';
  bool get isInherit => mode == 'inherit';

  factory GlobalTaxRate.fromJson(Map<String, dynamic> j) {
    final name = (j['name'] ?? '').toString().trim();
    final int bps;
    if (j['rate_bps'] != null) {
      bps = _toInt(j['rate_bps']).clamp(0, 10000);
    } else if (j['rate_percent'] != null) {
      bps = (_toDouble(j['rate_percent']) * 100).round().clamp(0, 10000);
    } else {
      bps = 0;
    }
    final pct = j['rate_percent'] != null
        ? _toDouble(j['rate_percent'])
        : bps / 100.0;
    final rawMode = (j['mode'] ?? 'inherit').toString().toLowerCase().trim();
    final String normalizedMode;
    if (rawMode == 'included' || rawMode == 'inclusive') {
      normalizedMode = rawMode;
    } else if (rawMode == 'exclusive') {
      normalizedMode = 'exclusive';
    } else {
      normalizedMode = 'inherit';
    }
    return GlobalTaxRate(
      name: name,
      rateBps: bps,
      ratePercent: pct,
      mode: normalizedMode,
    );
  }

  Map<String, dynamic> toJson() => {
        'name': name,
        'rate_bps': rateBps,
        'rate_percent': ratePercent,
        'mode': mode,
      };
}

class PosStore {
  final String id;
  final String name;
  final String code;
  final String? city;
  final String? stateCode;
  final String? gstin;
  final String? addressLine;
  final String? phone;
  final String? publicSlug;
  final String locationRole; // store | warehouse
  final bool isDefault;
  final bool showKioskPickup;
  final String gstPricingMode;
  final bool taxEnabled;
  final String taxScope; // 'per_product' | 'global'
  final List<GlobalTaxRate> globalTaxRates;
  final int defaultGstBps;
  final bool roundToRupee;
  final Map<String, dynamic> receiptSettings;
  final Map<String, dynamic> printerSettings;
  final Map<String, dynamic> loyaltySettings;

  const PosStore({
    required this.id,
    required this.name,
    required this.code,
    this.city,
    this.stateCode,
    this.gstin,
    this.addressLine,
    this.phone,
    this.publicSlug,
    this.locationRole = 'store',
    this.isDefault = false,
    this.showKioskPickup = false,
    this.gstPricingMode = 'inclusive',
    this.taxEnabled = true,
    this.taxScope = 'per_product',
    this.globalTaxRates = const [],
    this.defaultGstBps = 0,
    this.roundToRupee = true,
    this.receiptSettings = const {},
    this.printerSettings = const {},
    this.loyaltySettings = const {},
  });

  bool get isWarehouse =>
      locationRole.toLowerCase() == 'warehouse' || locationRole.toLowerCase() == 'dark_store';

  PosStore copyWith({
    String? id,
    String? name,
    String? code,
    String? city,
    String? stateCode,
    String? gstin,
    String? addressLine,
    String? phone,
    String? publicSlug,
    String? locationRole,
    bool? isDefault,
    bool? showKioskPickup,
    String? gstPricingMode,
    bool? taxEnabled,
    String? taxScope,
    List<GlobalTaxRate>? globalTaxRates,
    int? defaultGstBps,
    bool? roundToRupee,
    Map<String, dynamic>? receiptSettings,
    Map<String, dynamic>? printerSettings,
    Map<String, dynamic>? loyaltySettings,
  }) =>
      PosStore(
        id: id ?? this.id,
        name: name ?? this.name,
        code: code ?? this.code,
        city: city ?? this.city,
        stateCode: stateCode ?? this.stateCode,
        gstin: gstin ?? this.gstin,
        addressLine: addressLine ?? this.addressLine,
        phone: phone ?? this.phone,
        publicSlug: publicSlug ?? this.publicSlug,
        locationRole: locationRole ?? this.locationRole,
        isDefault: isDefault ?? this.isDefault,
        showKioskPickup: showKioskPickup ?? this.showKioskPickup,
        gstPricingMode: gstPricingMode ?? this.gstPricingMode,
        taxEnabled: taxEnabled ?? this.taxEnabled,
        taxScope: taxScope ?? this.taxScope,
        globalTaxRates: globalTaxRates ?? this.globalTaxRates,
        defaultGstBps: defaultGstBps ?? this.defaultGstBps,
        roundToRupee: roundToRupee ?? this.roundToRupee,
        receiptSettings: receiptSettings ?? this.receiptSettings,
        printerSettings: printerSettings ?? this.printerSettings,
        loyaltySettings: loyaltySettings ?? this.loyaltySettings,
      );

  factory PosStore.fromJson(Map<String, dynamic> j) {
    final settingsMap = j['settings'] is Map
        ? Map<String, dynamic>.from(j['settings'] as Map)
        : const <String, dynamic>{};
    final storeDisplayMap = settingsMap['store_display'] is Map
        ? Map<String, dynamic>.from(settingsMap['store_display'] as Map)
        : const <String, dynamic>{};
    final taxConfigMap = j['tax_config'] is Map
        ? Map<String, dynamic>.from(j['tax_config'] as Map)
        : (settingsMap['tax'] is Map
            ? Map<String, dynamic>.from(settingsMap['tax'] as Map)
            : const <String, dynamic>{});

    final rawTaxEnabled = j.containsKey('tax_enabled')
        ? j['tax_enabled']
        : taxConfigMap['tax_enabled'];
    final parsedTaxEnabled =
        rawTaxEnabled == null ? true : _toBool(rawTaxEnabled, fallback: true);

    final rawScope = (j['tax_scope'] ?? taxConfigMap['tax_scope'] ?? 'per_product')
        .toString()
        .toLowerCase()
        .trim();
    final parsedScope = rawScope == 'global' ? 'global' : 'per_product';

    final rawGlobalRates =
        j['global_tax_rates'] ?? taxConfigMap['global_tax_rates'];
    final parsedGlobalRates = rawGlobalRates is List
        ? rawGlobalRates
            .whereType<Map>()
            .map((e) => GlobalTaxRate.fromJson(Map<String, dynamic>.from(e)))
            .where((r) => r.name.isNotEmpty)
            .toList()
        : const <GlobalTaxRate>[];

    final parsedDefaultGstBps =
        _toInt(j['default_gst_bps'] ?? taxConfigMap['default_gst_bps']).clamp(0, 10000);

    return PosStore(
      id: (j['id'] ?? '').toString(),
      name: (j['name'] ?? 'Store').toString(),
      code: (j['code'] ?? 'MAIN').toString(),
      city: j['city']?.toString(),
      stateCode: j['state_code']?.toString(),
      gstin: j['gstin']?.toString(),
      addressLine: j['address_line']?.toString(),
      phone: j['phone']?.toString(),
      publicSlug: j['public_slug']?.toString(),
      locationRole: (j['location_role'] ?? 'store').toString().toLowerCase().trim(),
      isDefault: j['is_default'] == true,
      showKioskPickup: j['show_kiosk_pickup'] == true ||
          settingsMap['show_kiosk_pickup'] == true ||
          storeDisplayMap['show_kiosk_pickup'] == true,
      gstPricingMode: (j['gst_pricing_mode'] ?? 'inclusive').toString(),
      taxEnabled: parsedTaxEnabled,
      taxScope: parsedScope,
      globalTaxRates: parsedGlobalRates,
      defaultGstBps: parsedDefaultGstBps,
      roundToRupee: j['round_to_rupee'] != false,
      receiptSettings: j['receipt'] is Map
          ? Map<String, dynamic>.from(j['receipt'] as Map)
          : const {},
      printerSettings: j['printer_settings'] is Map
          ? Map<String, dynamic>.from(j['printer_settings'] as Map)
          : (j['printer'] is Map
              ? Map<String, dynamic>.from(j['printer'] as Map)
              : const {}),
      loyaltySettings: j['loyalty'] is Map
          ? Map<String, dynamic>.from(j['loyalty'] as Map)
          : const {},
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'name': name,
        'code': code,
        'city': city,
        'state_code': stateCode,
        'gstin': gstin,
        'address_line': addressLine,
        'phone': phone,
        'public_slug': publicSlug,
        'location_role': locationRole,
        'is_default': isDefault,
        'show_kiosk_pickup': showKioskPickup,
        'gst_pricing_mode': gstPricingMode,
        'tax_enabled': taxEnabled,
        'tax_scope': taxScope,
        'global_tax_rates': globalTaxRates.map((r) => r.toJson()).toList(),
        'default_gst_bps': defaultGstBps,
        'round_to_rupee': roundToRupee,
        'receipt': receiptSettings,
        'printer_settings': printerSettings,
        'loyalty': loyaltySettings,
      };
}

class PosTerminal {
  final String id;
  final String name;
  final String code;
  final String kind;
  final bool hasPin;
  final bool isPaired;
  final String? deviceName;
  final String? receiptPrinterId;

  const PosTerminal({
    required this.id,
    required this.name,
    required this.code,
    this.kind = 'pos',
    this.hasPin = false,
    this.isPaired = false,
    this.deviceName,
    this.receiptPrinterId,
  });

  factory PosTerminal.fromJson(Map<String, dynamic> j) => PosTerminal(
        id: (j['id'] ?? '').toString(),
        name: (j['name'] ?? 'POS Terminal').toString(),
        code: (j['code'] ?? 'T1').toString(),
        kind: (j['kind'] ?? 'pos').toString(),
        hasPin: j['has_pin'] == true,
        isPaired: j['is_paired'] == true || j['paired_at'] != null,
        deviceName: j['device_name']?.toString(),
        receiptPrinterId: j['receipt_printer_id']?.toString(),
      );

  Map<String, dynamic> toJson() => {
        'id': id,
        'name': name,
        'code': code,
        'kind': kind,
        'has_pin': hasPin,
        'is_paired': isPaired,
        'device_name': deviceName,
        'receipt_printer_id': receiptPrinterId,
      };
}

class PosSession {
  final String baseUrl;
  final String token;
  final String tenantId;
  final String tenantName;
  final String? tenantLogoUrl;
  final String? tenantDarkLogoUrl;
  final bool showStoreNameWithLogo;
  final String storeId;
  final String storeName;
  final String locationRole; // store | warehouse
  final String? terminalId;
  final String? terminalName;
  final String? terminalCode;
  final bool isPairedTerminal;
  final PosUser user;
  final String activeWorkspace; // PosWorkspaceKind.name
  final String? tokenExpiresAt;
  final Map<String, bool> businessFeatures;

  const PosSession({
    required this.baseUrl,
    required this.token,
    required this.tenantId,
    required this.tenantName,
    this.tenantLogoUrl,
    this.tenantDarkLogoUrl,
    this.showStoreNameWithLogo = true,
    required this.storeId,
    required this.storeName,
    this.locationRole = 'store',
    this.terminalId,
    this.terminalName,
    this.terminalCode,
    required this.isPairedTerminal,
    required this.user,
    this.activeWorkspace = 'posCounter',
    this.tokenExpiresAt,
    this.businessFeatures = const {},
  });

  bool isFeatureEnabled(String key) => businessFeatures[key] ?? true;

  bool get isWarehouse =>
      locationRole.toLowerCase() == 'warehouse' || locationRole.toLowerCase() == 'dark_store';

  DateTime? get tokenExpiresAtDate =>
      tokenExpiresAt != null && tokenExpiresAt!.isNotEmpty
          ? parseServerDateTime(tokenExpiresAt, toLocal: false)
          : null;

  PosWorkspaceKind get workspaceKind => PosWorkspaceKind.values.firstWhere(
        (w) => w.name == activeWorkspace,
        orElse: () => PosWorkspaceKind.posCounter,
      );

  PosSession copyWith({
    String? token,
    String? tenantLogoUrl,
    String? tenantDarkLogoUrl,
    bool? showStoreNameWithLogo,
    String? storeId,
    String? storeName,
    String? locationRole,
    String? terminalId,
    String? terminalName,
    String? terminalCode,
    bool? isPairedTerminal,
    PosUser? user,
    String? activeWorkspace,
    String? tokenExpiresAt,
    Map<String, bool>? businessFeatures,
  }) =>
      PosSession(
        baseUrl: baseUrl,
        token: token ?? this.token,
        tenantId: tenantId,
        tenantName: tenantName,
        tenantLogoUrl: tenantLogoUrl ?? this.tenantLogoUrl,
        tenantDarkLogoUrl: tenantDarkLogoUrl ?? this.tenantDarkLogoUrl,
        showStoreNameWithLogo: showStoreNameWithLogo ?? this.showStoreNameWithLogo,
        storeId: storeId ?? this.storeId,
        storeName: storeName ?? this.storeName,
        locationRole: locationRole ?? this.locationRole,
        terminalId: terminalId ?? this.terminalId,
        terminalName: terminalName ?? this.terminalName,
        terminalCode: terminalCode ?? this.terminalCode,
        isPairedTerminal: isPairedTerminal ?? this.isPairedTerminal,
        user: user ?? this.user,
        activeWorkspace: activeWorkspace ?? this.activeWorkspace,
        tokenExpiresAt: tokenExpiresAt ?? this.tokenExpiresAt,
        businessFeatures: businessFeatures ?? this.businessFeatures,
      );

  factory PosSession.fromJson(Map<String, dynamic> j) {
    final parsedUser = PosUser.fromJson(
      j['user'] is Map ? Map<String, dynamic>.from(j['user'] as Map) : {},
    );
    final locRole = (j['location_role'] ?? 'store').toString().toLowerCase().trim();
    final parsedFeatures = parseBusinessFeatures(j['business_features']);
    final rawWorkspace = j['active_workspace']?.toString().trim();
    final fallbackWorkspace = isDarkStoreOrWarehouseStaff(parsedUser, locationRole: locRole) &&
            (parsedFeatures['orders.store_display'] ?? true)
        ? PosWorkspaceKind.storeDisplay.name
        : PosWorkspaceKind.posCounter.name;
    return PosSession(
      baseUrl: (j['base_url'] ?? '').toString(),
      token: (j['token'] ?? '').toString(),
      tenantId: (j['tenant_id'] ?? '').toString(),
      tenantName: (j['tenant_name'] ?? 'SelfX Store').toString(),
      tenantLogoUrl: j['tenant_logo_url']?.toString(),
      tenantDarkLogoUrl: j['tenant_dark_logo_url']?.toString(),
      showStoreNameWithLogo: j['show_store_name_with_logo'] != false,
      storeId: (j['store_id'] ?? '').toString(),
      storeName: (j['store_name'] ?? 'Main Store').toString(),
      locationRole: locRole,
      terminalId: j['terminal_id']?.toString(),
      terminalName: j['terminal_name']?.toString(),
      terminalCode: j['terminal_code']?.toString(),
      isPairedTerminal: j['is_paired_terminal'] == true,
      user: parsedUser,
      activeWorkspace: (rawWorkspace != null && rawWorkspace.isNotEmpty)
          ? rawWorkspace
          : fallbackWorkspace,
      tokenExpiresAt: j['token_expires_at']?.toString(),
      businessFeatures: parsedFeatures,
    );
  }

  Map<String, dynamic> toJson() => {
        'base_url': baseUrl,
        'token': token,
        'tenant_id': tenantId,
        'tenant_name': tenantName,
        'tenant_logo_url': tenantLogoUrl,
        'tenant_dark_url': tenantDarkLogoUrl,
        'tenant_dark_logo_url': tenantDarkLogoUrl,
        'show_store_name_with_logo': showStoreNameWithLogo,
        'store_id': storeId,
        'store_name': storeName,
        'location_role': locationRole,
        'terminal_id': terminalId,
        'terminal_name': terminalName,
        'terminal_code': terminalCode,
        'is_paired_terminal': isPairedTerminal,
        'user': user.toJson(),
        'active_workspace': activeWorkspace,
        'token_expires_at': tokenExpiresAt,
        'business_features': businessFeatures,
      };
}

class PosCategory {
  final String id;
  final String name;
  final String? imageUrl;
  const PosCategory({required this.id, required this.name, this.imageUrl});

  factory PosCategory.fromJson(Map<String, dynamic> j) => PosCategory(
        id: (j['id'] ?? '').toString(),
        name: (j['name'] ?? '').toString(),
        imageUrl: j['image_url']?.toString(),
      );
}

class PosBrand {
  final String id;
  final String name;
  final String? logoUrl;
  const PosBrand({required this.id, required this.name, this.logoUrl});

  factory PosBrand.fromJson(Map<String, dynamic> j) => PosBrand(
        id: (j['id'] ?? '').toString(),
        name: (j['name'] ?? '').toString(),
        logoUrl: j['logo_url']?.toString(),
      );
}

class PosUnit {
  final String id;
  final String name;
  final String shortName;
  const PosUnit({required this.id, required this.name, required this.shortName});

  factory PosUnit.fromJson(Map<String, dynamic> j) => PosUnit(
        id: (j['id'] ?? '').toString(),
        name: (j['name'] ?? 'Piece').toString(),
        shortName: (j['short_name'] ?? 'pc').toString(),
      );
}

class PosDepartment {
  final String id;
  final String name;
  final String counterName;
  final String? code;
  const PosDepartment({
    required this.id,
    required this.name,
    required this.counterName,
    this.code,
  });

  factory PosDepartment.fromJson(Map<String, dynamic> j) => PosDepartment(
        id: (j['id'] ?? '').toString(),
        name: (j['name'] ?? 'Counter').toString(),
        counterName: (j['counter_name'] ?? j['name'] ?? 'Counter').toString(),
        code: j['code']?.toString(),
      );
}

class PosItemBatch {
  final String id;
  final String batchNumber;
  final String? manufacturingDate;
  final String? expiryDate;
  final double qtyRemaining;
  final int costPaise;
  final int? markdownPricePaise;
  final double? markdownPct;
  final String status;

  const PosItemBatch({
    required this.id,
    required this.batchNumber,
    this.manufacturingDate,
    this.expiryDate,
    required this.qtyRemaining,
    this.costPaise = 0,
    this.markdownPricePaise,
    this.markdownPct,
    this.status = 'active',
  });

  DateTime? get expiryDateTime {
    final raw = expiryDate?.trim();
    if (raw == null || raw.isEmpty) return null;
    return parseServerDateTime(raw);
  }

  bool get isExpired {
    final dt = expiryDateTime;
    if (dt == null) return false;
    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);
    final expDay = DateTime(dt.year, dt.month, dt.day);
    return expDay.isBefore(today);
  }

  bool get isSelectable =>
      status.toLowerCase() == 'active' && qtyRemaining > 0.0001 && !isExpired;

  String? get shortExpiryLabel {
    final dt = expiryDateTime;
    if (dt == null) return null;
    const months = [
      'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
      'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
    ];
    final day = dt.day.toString().padLeft(2, '0');
    return '$day ${months[dt.month - 1]}';
  }

  String? get fullExpiryLabel {
    final dt = expiryDateTime;
    if (dt == null) return null;
    const months = [
      'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
      'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
    ];
    final day = dt.day.toString().padLeft(2, '0');
    return '$day ${months[dt.month - 1]} ${dt.year}';
  }

  factory PosItemBatch.fromJson(Map<String, dynamic> j) {
    final rawMd = j['markdown_price_paise'];
    return PosItemBatch(
      id: (j['id'] ?? '').toString(),
      batchNumber: (j['batch_number'] ?? '').toString(),
      manufacturingDate: j['manufacturing_date']?.toString(),
      expiryDate: j['expiry_date']?.toString(),
      qtyRemaining: _toDouble(j['qty_remaining']),
      costPaise: _toInt(j['cost_paise']),
      markdownPricePaise: rawMd == null ? null : _toInt(rawMd),
      markdownPct: _toNullableDouble(j['markdown_pct']),
      status: (j['status'] ?? 'active').toString(),
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'batch_number': batchNumber,
        'manufacturing_date': manufacturingDate,
        'expiry_date': expiryDate,
        'qty_remaining': qtyRemaining,
        'cost_paise': costPaise,
        if (markdownPricePaise != null) 'markdown_price_paise': markdownPricePaise,
        if (markdownPct != null) 'markdown_pct': markdownPct,
        'status': status,
      };
}

class PosItem {
  final String id;
  final String sku;
  final String name;
  final int sellingPricePaise;
  final int mrpPaise;
  final int wholesalePaise;
  final int costPaise;
  final int gstBps;
  final int cessBps;
  final double onHand;
  final double reserved;
  final double? available;
  final double reorderPoint;
  final bool trackStock;
  final bool isAvailable;
  final bool onlineVisible;
  final String? categoryId;
  final String? category;
  final String? brandId;
  final String? brand;
  final String? unitId;
  final String? unitShort;
  final String? imageUrl;
  final String? barcode;
  final String? hsnCode;
  final String soldBy; // unit | weight
  final String? plu;
  final String? variantGroupId;
  final String? variantParentName;
  final String? variantLabel;
  final bool isPopular;
  final bool enableBatchTracking;
  final String inventoryClassification; // company_perishable | company_non_food
  final List<PosItemBatch> batches;

  const PosItem({
    required this.id,
    required this.sku,
    required this.name,
    required this.sellingPricePaise,
    required this.mrpPaise,
    required this.wholesalePaise,
    this.costPaise = 0,
    required this.gstBps,
    this.cessBps = 0,
    required this.onHand,
    this.reserved = 0,
    this.available,
    this.reorderPoint = 0,
    required this.trackStock,
    required this.isAvailable,
    this.onlineVisible = true,
    this.categoryId,
    this.category,
    this.brandId,
    this.brand,
    this.unitId,
    this.unitShort,
    this.imageUrl,
    this.barcode,
    this.hsnCode,
    this.soldBy = 'unit',
    this.plu,
    this.variantGroupId,
    this.variantParentName,
    this.variantLabel,
    this.isPopular = false,
    this.enableBatchTracking = false,
    this.inventoryClassification = 'company_non_food',
    this.batches = const [],
  });

  /// Whether this item uses Batch/FEFO lot selection at the POS counter.
  bool get isBatchTracked =>
      enableBatchTracking ||
      inventoryClassification == 'company_perishable' ||
      batches.isNotEmpty;

  /// Active, unexpired batches ordered earliest-expiry first (index 0 = FEFO Recommended).
  List<PosItemBatch> get activeUnexpiredBatches {
    final list = batches.where((b) => b.isSelectable).toList();
    list.sort((a, b) {
      final ad = a.expiryDateTime;
      final bd = b.expiryDateTime;
      if (ad == null && bd == null) return 0;
      if (ad == null) return 1;
      if (bd == null) return -1;
      return ad.compareTo(bd);
    });
    return list;
  }

  /// Effective sellable stock at the POS counter.
  /// Uses server-provided [available] when present, else `max(0, onHand - reserved)`
  /// so reserved online/kiosk orders cannot be oversold at the counter.
  double get effectiveAvailableStock {
    final raw = available ?? (onHand - reserved);
    return max(0.0, raw);
  }

  bool get isOutOfStock =>
      !isAvailable || (trackStock && effectiveAvailableStock <= 0.0001);
  bool get isWeighable => soldBy == 'weight';

  String get monogram {
    final cleaned = name.trim();
    if (cleaned.isEmpty) return 'PR';
    final parts = cleaned.split(RegExp(r'\s+')).where((p) => p.isNotEmpty).toList();
    if (parts.length >= 2) {
      return '${parts[0][0]}${parts[1][0]}'.toUpperCase();
    }
    return cleaned.length >= 2 ? cleaned.substring(0, 2).toUpperCase() : cleaned.toUpperCase();
  }

  factory PosItem.fromJson(Map<String, dynamic> j) {
    final details = j['details'] is Map
        ? Map<String, dynamic>.from(j['details'] as Map)
        : const <String, dynamic>{};
    final selling = _toInt(j['selling_price_paise']);
    final mrp = _toInt(j['mrp_paise']);
    final rawImg = (j['image_url'] ?? j['image'] ?? details['image'])?.toString();
    final soldByRaw = (j['sold_by'] ?? details['sold_by'] ?? 'unit').toString().toLowerCase();
    String? firstNonEmpty(List<dynamic> candidates) {
      for (final c in candidates) {
        final s = c?.toString().trim();
        if (s != null && s.isNotEmpty) return s;
      }
      return null;
    }
    return PosItem(
      id: (j['id'] ?? '').toString(),
      sku: (j['sku'] ?? '').toString(),
      name: (j['name'] ?? j['sku'] ?? 'Product').toString(),
      sellingPricePaise: selling > 0 ? selling : mrp,
      mrpPaise: mrp > 0 ? mrp : selling,
      wholesalePaise: _toInt(j['wholesale_paise'] ?? details['wholesale_paise']),
      costPaise: _toInt(j['cost_paise'] ?? details['cost_paise']),
      gstBps: _toInt(j['gst_bps']),
      cessBps: _toInt(j['cess_bps'] ?? details['cess_bps']),
      onHand: _toDouble(j['on_hand']),
      reserved: _toDouble(j['reserved']),
      available: _toNullableDouble(j['available']),
      reorderPoint: _toDouble(j['reorder_point']),
      trackStock: j['track_stock'] != false,
      isAvailable: j['is_available'] != false,
      onlineVisible: j['online_visible'] != false,
      categoryId: j['category_id']?.toString(),
      category: j['category']?.toString(),
      brandId: j['brand_id']?.toString(),
      brand: j['brand']?.toString(),
      unitId: j['unit_id']?.toString(),
      unitShort: (j['unit_short'] ?? j['unit'] ?? 'pc')?.toString(),
      imageUrl: (rawImg != null && rawImg.trim().isNotEmpty) ? rawImg.trim() : null,
      barcode: (j['barcode'] ?? details['predefined_barcode'] ?? details['barcode'])?.toString(),
      hsnCode: (j['hsn_code'] ?? details['hsn_code'] ?? details['hsn'])?.toString(),
      soldBy: soldByRaw == 'weight' ? 'weight' : 'unit',
      plu: firstNonEmpty([j['plu_code'], j['plu'], details['plu_code'], details['plu']]),
      variantGroupId: (j['variant_group_id'] ?? details['variant_group_id'])?.toString(),
      variantParentName: (j['variant_parent_name'] ?? details['variant_parent_name'])?.toString(),
      variantLabel: (j['variant_label'] ?? details['variant_label'])?.toString(),
      isPopular: j['is_popular'] == true || details['is_popular'] == true || details['featured'] == true,
      enableBatchTracking: _toBool(j['enable_batch_tracking'] ?? details['enable_batch_tracking']),
      inventoryClassification:
          (j['inventory_classification'] ?? details['inventory_classification'] ?? 'company_non_food')
              .toString(),
      batches: (j['batches'] is List)
          ? (j['batches'] as List)
              .whereType<Map>()
              .map((b) => PosItemBatch.fromJson(Map<String, dynamic>.from(b)))
              .toList()
          : const [],
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'sku': sku,
        'name': name,
        'selling_price_paise': sellingPricePaise,
        'mrp_paise': mrpPaise,
        'wholesale_paise': wholesalePaise,
        'cost_paise': costPaise,
        'gst_bps': gstBps,
        'cess_bps': cessBps,
        'on_hand': onHand,
        'reserved': reserved,
        if (available != null) 'available': available,
        'reorder_point': reorderPoint,
        'track_stock': trackStock,
        'is_available': isAvailable,
        'online_visible': onlineVisible,
        'category_id': categoryId,
        'category': category,
        'brand_id': brandId,
        'brand': brand,
        'unit_id': unitId,
        'unit_short': unitShort,
        'image_url': imageUrl,
        'barcode': barcode,
        'hsn_code': hsnCode,
        'sold_by': soldBy,
        'plu': plu,
        'plu_code': plu,
        'variant_group_id': variantGroupId,
        'variant_parent_name': variantParentName,
        'variant_label': variantLabel,
        'is_popular': isPopular,
        'enable_batch_tracking': enableBatchTracking,
        'inventory_classification': inventoryClassification,
        if (batches.isNotEmpty) 'batches': batches.map((b) => b.toJson()).toList(),
      };
}

/// Groups sibling variants sharing `variantGroupId` into one card on the POS grid (matching Web POS `wheat · 4 Options`).
class PosProductCardGroup {
  final PosItem primary;
  final List<PosItem> variants;

  const PosProductCardGroup({
    required this.primary,
    required this.variants,
  });

  bool get hasMultipleVariants => variants.length > 1;

  String get displayName =>
      hasMultipleVariants && (primary.variantParentName?.trim().isNotEmpty ?? false)
          ? primary.variantParentName!.trim()
          : primary.name;

  int get minPricePaise => variants.map((v) => v.sellingPricePaise).reduce((a, b) => a < b ? a : b);
  int get maxPricePaise => variants.map((v) => v.sellingPricePaise).reduce((a, b) => a > b ? a : b);

  double get totalOnHand => variants.fold(0.0, (s, v) => s + v.onHand);
  double get totalAvailableStock =>
      variants.fold(0.0, (s, v) => s + v.effectiveAvailableStock);
  bool get allOutOfStock => variants.every((v) => v.isOutOfStock);
  bool get anyPopular => variants.any((v) => v.isPopular);
}

List<PosProductCardGroup> groupPosItemsForGrid(List<PosItem> items) {
  final groups = <PosProductCardGroup>[];
  final seen = <String>{};
  for (final item in items) {
    final vg = item.variantGroupId;
    if (vg != null && vg.isNotEmpty) {
      if (seen.contains(vg)) continue;
      seen.add(vg);
      final siblings = items.where((s) => s.variantGroupId == vg).toList();
      final rep = siblings.firstWhere((s) => !s.isOutOfStock, orElse: () => siblings.first);
      groups.add(PosProductCardGroup(primary: rep, variants: siblings));
    } else {
      groups.add(PosProductCardGroup(primary: item, variants: [item]));
    }
  }
  return groups;
}

class PosCartLine {
  final PosItem item;
  final double qty;
  final int unitPricePaise;
  final String priceTier; // retail | wholesale | custom
  final String? priceReason;
  final String? selectedBatchId;
  final String? selectedBatchNumber;
  final String? selectedBatchExpiry;

  const PosCartLine({
    required this.item,
    required this.qty,
    required this.unitPricePaise,
    this.priceTier = 'retail',
    this.priceReason,
    this.selectedBatchId,
    this.selectedBatchNumber,
    this.selectedBatchExpiry,
  });

  int get lineTotalPaise => (unitPricePaise * qty).round();

  String get batchChipLabel {
    if (selectedBatchNumber == null || selectedBatchNumber!.trim().isEmpty) {
      return 'FEFO Auto';
    }
    final exp = selectedBatchExpiry?.trim();
    if (exp != null && exp.isNotEmpty) {
      return 'Batch #$selectedBatchNumber · Exp $exp';
    }
    return 'Batch #$selectedBatchNumber';
  }

  PosCartLine copyWith({
    double? qty,
    int? unitPricePaise,
    String? priceTier,
    String? priceReason,
    String? selectedBatchId,
    String? selectedBatchNumber,
    String? selectedBatchExpiry,
    bool clearBatch = false,
  }) =>
      PosCartLine(
        item: item,
        qty: qty ?? this.qty,
        unitPricePaise: unitPricePaise ?? this.unitPricePaise,
        priceTier: priceTier ?? this.priceTier,
        priceReason: priceReason ?? this.priceReason,
        selectedBatchId: clearBatch ? null : (selectedBatchId ?? this.selectedBatchId),
        selectedBatchNumber: clearBatch ? null : (selectedBatchNumber ?? this.selectedBatchNumber),
        selectedBatchExpiry: clearBatch ? null : (selectedBatchExpiry ?? this.selectedBatchExpiry),
      );

  Map<String, dynamic> toSaleLinePayload() => {
        'store_item_id': item.id,
        'qty': qty,
        'unit_price_paise': unitPricePaise,
        if (priceReason != null && priceReason!.isNotEmpty) 'price_reason': priceReason,
        if (selectedBatchId != null && selectedBatchId!.isNotEmpty) 'batch_id': selectedBatchId,
      };

  Map<String, dynamic> toJson() => {
        'item': item.toJson(),
        'qty': qty,
        'unit_price_paise': unitPricePaise,
        'price_tier': priceTier,
        'price_reason': priceReason,
        if (selectedBatchId != null) 'selected_batch_id': selectedBatchId,
        if (selectedBatchNumber != null) 'selected_batch_number': selectedBatchNumber,
        if (selectedBatchExpiry != null) 'selected_batch_expiry': selectedBatchExpiry,
      };

  factory PosCartLine.fromJson(Map<String, dynamic> j) => PosCartLine(
        item: PosItem.fromJson(Map<String, dynamic>.from(j['item'] as Map)),
        qty: _toDouble(j['qty']),
        unitPricePaise: _toInt(j['unit_price_paise']),
        priceTier: (j['price_tier'] ?? 'retail').toString(),
        priceReason: j['price_reason']?.toString(),
        selectedBatchId: j['selected_batch_id']?.toString(),
        selectedBatchNumber: j['selected_batch_number']?.toString(),
        selectedBatchExpiry: j['selected_batch_expiry']?.toString(),
      );
}

class PosOrderLine {
  final String? id;
  final String? storeItemId;
  final String? sku;
  final String? binCode;
  final String name;
  final double qty;
  final int unitPricePaise;
  final int totalPaise;
  final String pickResult; // pending | picked | unavailable | damaged | substituted
  final double pickedQty;
  final String? substituteItemId;
  final String? substituteName;
  final String? pickNote;
  final String? departmentId;
  final String? departmentName;
  final String? counterName;

  const PosOrderLine({
    this.id,
    this.storeItemId,
    this.sku,
    this.binCode,
    required this.name,
    required this.qty,
    required this.unitPricePaise,
    required this.totalPaise,
    this.pickResult = 'pending',
    this.pickedQty = 0,
    this.substituteItemId,
    this.substituteName,
    this.pickNote,
    this.departmentId,
    this.departmentName,
    this.counterName,
  });

  bool get isPicked => pickResult == 'picked';
  bool get isSubstituted => pickResult == 'substituted';
  bool get isUnavailable => pickResult == 'unavailable';
  bool get isDamaged => pickResult == 'damaged';
  bool get isOosOrDamaged => isUnavailable || isDamaged;

  PosOrderLine copyWith({
    String? id,
    String? storeItemId,
    String? sku,
    String? binCode,
    String? name,
    double? qty,
    int? unitPricePaise,
    int? totalPaise,
    String? pickResult,
    double? pickedQty,
    String? substituteItemId,
    bool clearSubstituteItemId = false,
    String? substituteName,
    bool clearSubstituteName = false,
    String? pickNote,
    bool clearPickNote = false,
    String? departmentId,
    String? departmentName,
    String? counterName,
  }) =>
      PosOrderLine(
        id: id ?? this.id,
        storeItemId: storeItemId ?? this.storeItemId,
        sku: sku ?? this.sku,
        binCode: binCode ?? this.binCode,
        name: name ?? this.name,
        qty: qty ?? this.qty,
        unitPricePaise: unitPricePaise ?? this.unitPricePaise,
        totalPaise: totalPaise ?? this.totalPaise,
        pickResult: pickResult ?? this.pickResult,
        pickedQty: pickedQty ?? this.pickedQty,
        substituteItemId: clearSubstituteItemId ? null : (substituteItemId ?? this.substituteItemId),
        substituteName: clearSubstituteName ? null : (substituteName ?? this.substituteName),
        pickNote: clearPickNote ? null : (pickNote ?? this.pickNote),
        departmentId: departmentId ?? this.departmentId,
        departmentName: departmentName ?? this.departmentName,
        counterName: counterName ?? this.counterName,
      );

  factory PosOrderLine.fromJson(Map<String, dynamic> j) {
    final rawPick = (j['pick_result'] ?? 'pending').toString().toLowerCase().trim();
    final pickRes = rawPick.isEmpty ? 'pending' : rawPick;
    final rawId = (j['id'] ?? j['line_id'])?.toString().trim();
    final rawBin = (j['bin_code'] ?? j['rack_code'])?.toString().trim();
    final rawNote = (j['pick_note'] ?? j['notes'])?.toString().trim();
    final rawDeptId = j['department_id']?.toString().trim();
    final rawCounter = (j['counter_name'] ?? j['department_name'])?.toString().trim();
    final rawSku = j['sku']?.toString().trim();
    final rawSubId = j['substitute_item_id']?.toString().trim();
    final rawSubName = j['substitute_name']?.toString().trim();

    return PosOrderLine(
      id: (rawId != null && rawId.isNotEmpty) ? rawId : null,
      storeItemId: j['store_item_id']?.toString(),
      sku: (rawSku != null && rawSku.isNotEmpty) ? rawSku : null,
      binCode: (rawBin != null && rawBin.isNotEmpty) ? rawBin : null,
      name: (j['name'] ?? j['name_snapshot'] ?? j['description_snapshot'] ?? 'Item').toString(),
      qty: _toDouble(j['qty'], fallback: 1),
      unitPricePaise: _toInt(j['unit_price_paise']),
      totalPaise: _toInt(j['total_paise'] ?? j['line_total_paise']),
      pickResult: pickRes,
      pickedQty: _toDouble(j['picked_qty']),
      substituteItemId: (rawSubId != null && rawSubId.isNotEmpty) ? rawSubId : null,
      substituteName: (rawSubName != null && rawSubName.isNotEmpty) ? rawSubName : null,
      pickNote: (rawNote != null && rawNote.isNotEmpty) ? rawNote : null,
      departmentId: (rawDeptId != null && rawDeptId.isNotEmpty) ? rawDeptId : null,
      departmentName: j['department_name']?.toString(),
      counterName: (rawCounter != null && rawCounter.isNotEmpty) ? rawCounter : null,
    );
  }
}

class PosUnifiedOrder {
  final String id;
  final String number;
  final String tokenDisplay;
  final String? storeId;
  final String? allocatedStoreId;
  final String? allocatedStoreName;
  final String? sellingStoreName;
  final String channel; // counter | online | kiosk
  final String? source;
  final bool showKioskPickup;
  final String fulfillment; // counter | delivery | pickup
  final String status;
  final String packingStatus;
  final String paymentMethod;
  final String paymentStatus;
  final String customerName;
  final String? customerPhone;
  final String? address;
  final String? landmark;
  final String? city;
  final String? pincode;
  final String? liveLocationUrl;
  final String? deliveryStatus;
  final String? deliveryStaffId;
  final String? deliveryStaffName;
  final String? deliveryStaffPhone;
  final String? deliverySlotLabel;
  final String? deliveryPromiseMode;
  final String? orderNotes;
  final String? estimatedDeliveryDate;
  final String? estimatedDeliveryLabel;
  final String? estimatedDeliveryNote;
  final double? itemsCount;
  final int subtotalPaise;
  final int discountPaise;
  final int deliveryFeePaise;
  final int totalPaise;
  final int duePaise;
  final String? saleId;
  final String? cancelReason;
  final String createdAt;
  final String? updatedAt;
  final String? dispatchedAt;
  final String? deliveredAt;
  final List<Map<String, dynamic>> departments;
  final List<PosOrderLine> lines;

  const PosUnifiedOrder({
    required this.id,
    required this.number,
    required this.tokenDisplay,
    this.storeId,
    this.allocatedStoreId,
    this.allocatedStoreName,
    this.sellingStoreName,
    required this.channel,
    this.source,
    this.showKioskPickup = false,
    required this.fulfillment,
    required this.status,
    required this.packingStatus,
    required this.paymentMethod,
    required this.paymentStatus,
    required this.customerName,
    this.customerPhone,
    this.address,
    this.landmark,
    this.city,
    this.pincode,
    this.liveLocationUrl,
    this.deliveryStatus,
    this.deliveryStaffId,
    this.deliveryStaffName,
    this.deliveryStaffPhone,
    this.deliverySlotLabel,
    this.deliveryPromiseMode,
    this.orderNotes,
    this.estimatedDeliveryDate,
    this.estimatedDeliveryLabel,
    this.estimatedDeliveryNote,
    this.itemsCount,
    required this.subtotalPaise,
    required this.discountPaise,
    required this.deliveryFeePaise,
    required this.totalPaise,
    required this.duePaise,
    this.saleId,
    this.cancelReason,
    required this.createdAt,
    this.updatedAt,
    this.dispatchedAt,
    this.deliveredAt,
    this.departments = const [],
    required this.lines,
  });

  bool get isCounter => channel == 'counter' || fulfillment == 'counter';
  bool get isKiosk =>
      channel == 'kiosk' || (source?.toLowerCase() == 'kiosk');
  bool get isCod {
    final m = paymentMethod.toLowerCase().trim();
    return m == 'cod' || m == 'cash' || m == 'pay_at_store' || m == 'cash_on_delivery';
  }

  bool get isPrepaidPaid {
    if (isCod) return false;
    final s = paymentStatus.toLowerCase().trim();
    return s == 'paid' || s == 'captured' || s == 'settled';
  }

  bool get isCancelled =>
      status == 'cancelled' || status == 'rejected' || status == 'voided';
  bool get needsAccept => !isCounter && status == 'placed';

  String get fullAddress {
    final parts = [address, landmark, city, pincode]
        .where((p) => p != null && p.trim().isNotEmpty)
        .map((p) => p!.trim())
        .toList();
    return parts.join(', ');
  }

  PosUnifiedOrder copyWith({
    String? status,
    String? packingStatus,
    String? deliveryStatus,
    String? deliveryStaffId,
    String? deliveryStaffName,
    String? deliveryStaffPhone,
    String? estimatedDeliveryDate,
    String? estimatedDeliveryLabel,
    String? estimatedDeliveryNote,
    String? updatedAt,
    String? dispatchedAt,
    String? deliveredAt,
    bool? showKioskPickup,
    List<PosOrderLine>? lines,
  }) =>
      PosUnifiedOrder(
        id: id,
        number: number,
        tokenDisplay: tokenDisplay,
        storeId: storeId,
        allocatedStoreId: allocatedStoreId,
        allocatedStoreName: allocatedStoreName,
        sellingStoreName: sellingStoreName,
        channel: channel,
        source: source,
        showKioskPickup: showKioskPickup ?? this.showKioskPickup,
        fulfillment: fulfillment,
        status: status ?? this.status,
        packingStatus: packingStatus ?? this.packingStatus,
        paymentMethod: paymentMethod,
        paymentStatus: paymentStatus,
        customerName: customerName,
        customerPhone: customerPhone,
        address: address,
        landmark: landmark,
        city: city,
        pincode: pincode,
        liveLocationUrl: liveLocationUrl,
        deliveryStatus: deliveryStatus ?? this.deliveryStatus,
        deliveryStaffId: deliveryStaffId ?? this.deliveryStaffId,
        deliveryStaffName: deliveryStaffName ?? this.deliveryStaffName,
        deliveryStaffPhone: deliveryStaffPhone ?? this.deliveryStaffPhone,
        deliverySlotLabel: deliverySlotLabel,
        deliveryPromiseMode: deliveryPromiseMode,
        orderNotes: orderNotes,
        estimatedDeliveryDate: estimatedDeliveryDate ?? this.estimatedDeliveryDate,
        estimatedDeliveryLabel: estimatedDeliveryLabel ?? this.estimatedDeliveryLabel,
        estimatedDeliveryNote: estimatedDeliveryNote ?? this.estimatedDeliveryNote,
        itemsCount: itemsCount,
        subtotalPaise: subtotalPaise,
        discountPaise: discountPaise,
        deliveryFeePaise: deliveryFeePaise,
        totalPaise: totalPaise,
        duePaise: duePaise,
        saleId: saleId,
        cancelReason: cancelReason,
        createdAt: createdAt,
        updatedAt: updatedAt ?? this.updatedAt,
        dispatchedAt: dispatchedAt ?? this.dispatchedAt,
        deliveredAt: deliveredAt ?? this.deliveredAt,
        departments: departments,
        lines: lines ?? this.lines,
      );

  factory PosUnifiedOrder.fromJson(Map<String, dynamic> j) {
    final total = _toInt(j['total_paise']);
    final payStatus = (j['payment_status'] ?? 'unpaid').toString().toLowerCase();
    final rawDue = j['due_paise'] != null
        ? _toInt(j['due_paise'])
        : (payStatus == 'paid' || payStatus == 'refunded' || payStatus == 'voided' ? 0 : total);
    final rawToken =
        (j['token_display'] ?? j['display_token'] ?? j['token_number'] ?? '').toString().trim();
    final cleanToken = rawToken.replaceFirst(RegExp(r'^0+'), '');
    final snap = j['address_snapshot'] is Map
        ? Map<String, dynamic>.from(j['address_snapshot'] as Map)
        : const <String, dynamic>{};

    String? optStr(dynamic v) {
      final s = v?.toString().trim();
      return (s != null && s.isNotEmpty) ? s : null;
    }

    final parsedDepts = (j['departments'] as List? ?? const [])
        .whereType<Map>()
        .map((d) => Map<String, dynamic>.from(d))
        .toList();

    return PosUnifiedOrder(
      id: (j['id'] ?? '').toString(),
      number: (j['number'] ?? j['id'] ?? '').toString(),
      tokenDisplay: cleanToken.isEmpty ? (rawToken.isEmpty ? '—' : rawToken) : cleanToken,
      storeId: optStr(j['store_id']),
      allocatedStoreId: optStr(j['allocated_store_id']),
      allocatedStoreName: optStr(j['allocated_store_name']),
      sellingStoreName: optStr(j['selling_store_name'] ?? j['store_name']),
      channel: (j['channel'] ?? 'online').toString().toLowerCase().trim(),
      source: optStr(j['source'] ?? j['order_source'] ?? snap['order_source']),
      showKioskPickup: j['show_kiosk_pickup'] == true,
      fulfillment: (j['fulfillment'] ?? 'counter').toString().toLowerCase().trim(),
      status: (j['status'] ?? 'placed').toString().toLowerCase().trim(),
      packingStatus: (j['packing_status'] ?? 'new').toString().toLowerCase().trim(),
      paymentMethod: (j['payment_method'] ?? 'cash').toString(),
      paymentStatus: payStatus,
      customerName: (j['customer_name'] ?? 'Walk-in Customer').toString(),
      customerPhone: optStr(j['customer_phone']),
      address: optStr(j['address'] ?? snap['address'] ?? snap['address_line']),
      landmark: optStr(j['landmark'] ?? snap['landmark']),
      city: optStr(j['city'] ?? snap['city']),
      pincode: optStr(j['pincode'] ?? snap['pincode']),
      liveLocationUrl: optStr(j['live_location_url']),
      deliveryStatus: optStr(j['delivery_status']),
      deliveryStaffId: optStr(j['delivery_staff_id']),
      deliveryStaffName: optStr(j['delivery_staff_name']),
      deliveryStaffPhone: optStr(j['delivery_staff_phone']),
      deliverySlotLabel:
          optStr(j['delivery_slot_label'] ?? j['delivery_slot'] ?? snap['delivery_slot']),
      deliveryPromiseMode: optStr(j['delivery_promise_mode']),
      orderNotes:
          optStr(j['order_notes'] ?? j['delivery_instructions'] ?? snap['special_instructions']),
      estimatedDeliveryDate:
          optStr(j['estimated_delivery_date'] ?? snap['estimated_delivery_date']),
      estimatedDeliveryLabel: optStr(
        j['estimated_delivery_label'] ??
            j['delivery_promise_label'] ??
            snap['estimated_delivery_label'],
      ),
      estimatedDeliveryNote:
          optStr(j['estimated_delivery_note'] ?? snap['estimated_delivery_note']),
      itemsCount: j['items_count'] != null ? _toDouble(j['items_count']) : null,
      subtotalPaise: _toInt(j['subtotal_paise'], fallback: total),
      discountPaise: _toInt(j['discount_paise']),
      deliveryFeePaise: _toInt(j['delivery_fee_paise']),
      totalPaise: total,
      duePaise: rawDue,
      saleId: optStr(j['sale_id']),
      cancelReason: optStr(j['cancel_reason']),
      createdAt: (j['created_at'] ?? '').toString(),
      updatedAt: optStr(j['updated_at']),
      dispatchedAt: optStr(j['dispatched_at']),
      deliveredAt: optStr(j['delivered_at']),
      departments: parsedDepts,
      lines: (j['lines'] as List? ?? const [])
          .whereType<Map>()
          .map((l) => PosOrderLine.fromJson(Map<String, dynamic>.from(l)))
          .toList(),
    );
  }
}

class WarehouseDepartmentDto {
  final String id;
  final String name;
  final String counterName;
  final String? code;
  final int sortOrder;
  final bool isActive;
  final bool isDefault;
  final String? printerId;
  final String? backupPrinterId;

  const WarehouseDepartmentDto({
    required this.id,
    required this.name,
    required this.counterName,
    this.code,
    this.sortOrder = 0,
    this.isActive = true,
    this.isDefault = false,
    this.printerId,
    this.backupPrinterId,
  });

  String get displayName => counterName.trim().isNotEmpty ? counterName.trim() : name;

  factory WarehouseDepartmentDto.fromJson(Map<String, dynamic> j) => WarehouseDepartmentDto(
        id: (j['id'] ?? '').toString(),
        name: (j['name'] ?? 'Department').toString(),
        counterName: (j['counter_name'] ?? j['name'] ?? 'Department').toString(),
        code: j['code']?.toString(),
        sortOrder: _toInt(j['sort_order']),
        isActive: j['is_active'] != false,
        isDefault: j['is_default'] == true,
        printerId: j['printer_id']?.toString(),
        backupPrinterId: j['backup_printer_id']?.toString(),
      );
}

class CloudPrinterDto {
  final String id;
  final String name;
  final String transport;
  final String driver;
  final String status; // online | offline | paper_out
  final bool isActive;
  final bool isDefault;
  final bool isPosReceipt;
  final String? lastHeartbeatAt;
  final String? lastPrintedAt;
  final List<WarehouseDepartmentDto> assignedDepartments;
  final List<WarehouseDepartmentDto> backupDepartments;

  const CloudPrinterDto({
    required this.id,
    required this.name,
    this.transport = 'agent',
    this.driver = 'escpos',
    this.status = 'offline',
    this.isActive = true,
    this.isDefault = false,
    this.isPosReceipt = false,
    this.lastHeartbeatAt,
    this.lastPrintedAt,
    this.assignedDepartments = const [],
    this.backupDepartments = const [],
  });

  bool get isPaperOut => status.toLowerCase().trim() == 'paper_out';

  bool get isOnline {
    if (!isActive) return false;
    final st = status.toLowerCase().trim();
    if (st != 'online') return false;
    // An agent printer that has never heartbeated is effectively offline
    if (transport.toLowerCase().trim() == 'agent' &&
        (lastHeartbeatAt == null || lastHeartbeatAt!.trim().isEmpty)) {
      return false;
    }
    return true;
  }

  factory CloudPrinterDto.fromJson(Map<String, dynamic> j) {
    List<WarehouseDepartmentDto> parseDepts(dynamic raw) {
      if (raw is! List) return const [];
      return raw
          .whereType<Map>()
          .map((e) => WarehouseDepartmentDto.fromJson(Map<String, dynamic>.from(e)))
          .toList();
    }

    String? optStr(dynamic v) {
      final s = v?.toString().trim();
      return (s != null && s.isNotEmpty) ? s : null;
    }

    return CloudPrinterDto(
      id: (j['id'] ?? '').toString(),
      name: (j['name'] ?? 'Printer').toString(),
      transport: (j['transport'] ?? 'agent').toString(),
      driver: (j['driver'] ?? 'escpos').toString(),
      status: (j['status'] ?? 'offline').toString().toLowerCase().trim(),
      isActive: j['is_active'] != false,
      isDefault: j['is_default'] == true,
      isPosReceipt: j['is_pos_receipt'] == true,
      lastHeartbeatAt: optStr(j['last_heartbeat_at']),
      lastPrintedAt: optStr(j['last_printed_at']),
      assignedDepartments: parseDepts(j['assigned_departments']),
      backupDepartments: parseDepts(j['backup_departments']),
    );
  }
}

class PrintJobDto {
  final String id;
  final String kind;
  final String? orderId;
  final String? saleId;
  final String? printerId;
  final String status; // queued | pending | claimed | printed | failed
  final String copyType; // store_copy | customer_receipt | reprint | test | label | ...
  final String? purpose;
  final String? errorMessage;
  final String? sdsAlert;
  final String? failoverFromPrinterName;
  final String? failoverReason;
  final String createdAt;
  final Map<String, dynamic>? commandPlan;

  const PrintJobDto({
    required this.id,
    this.kind = 'receipt',
    this.orderId,
    this.saleId,
    this.printerId,
    required this.status,
    required this.copyType,
    this.purpose,
    this.errorMessage,
    this.sdsAlert,
    this.failoverFromPrinterName,
    this.failoverReason,
    required this.createdAt,
    this.commandPlan,
  });

  bool get isPrinted => status.toLowerCase() == 'printed';
  bool get isFailed => status.toLowerCase() == 'failed';
  bool get hasSdsAlert => sdsAlert != null && sdsAlert!.trim().isNotEmpty;

  String get formattedPurpose {
    final p = (purpose ?? copyType).toLowerCase().trim();
    if (p == 'store_copy' || p == 'packing_slip') return 'Packing Slip';
    if (p == 'customer_receipt') return 'Customer Invoice';
    if (p == 'reprint') return 'Reprint Slip';
    if (p == 'test') return 'Test Print';
    if (p == 'label') return 'Shelf Label';
    if (p.isEmpty) return 'Receipt';
    return p
        .split('_')
        .where((w) => w.isNotEmpty)
        .map((w) => '${w[0].toUpperCase()}${w.substring(1)}')
        .join(' ');
  }

  factory PrintJobDto.fromJson(Map<String, dynamic> j) {
    final cp = j['command_plan'] is Map
        ? Map<String, dynamic>.from(j['command_plan'] as Map)
        : null;
    final meta = cp != null && cp['metadata'] is Map
        ? Map<String, dynamic>.from(cp['metadata'] as Map)
        : const <String, dynamic>{};

    String? optStr(dynamic v) {
      final s = v?.toString().trim();
      return (s != null && s.isNotEmpty) ? s : null;
    }

    final purpose = optStr(j['purpose']) ?? optStr(meta['purpose']);
    final copyType = optStr(j['copy_type']) ??
        optStr(meta['copy_type']) ??
        purpose ??
        optStr(j['kind']) ??
        'receipt';

    return PrintJobDto(
      id: (j['id'] ?? '').toString(),
      kind: (j['kind'] ?? 'receipt').toString(),
      orderId: optStr(j['order_id'] ?? cp?['order_id']),
      saleId: optStr(j['sale_id']),
      printerId: optStr(j['printer_id'] ?? cp?['printer_id'] ?? meta['printer_id']),
      status: (j['status'] ?? 'queued').toString().toLowerCase().trim(),
      copyType: copyType,
      purpose: purpose,
      errorMessage: optStr(j['error_message'] ?? j['failure_reason']),
      sdsAlert: optStr(j['sds_alert'] ?? meta['sds_alert'] ?? cp?['sds_alert']),
      failoverFromPrinterName: optStr(
        j['failover_from_printer_name'] ?? meta['failover_from_printer_name'],
      ),
      failoverReason: optStr(j['failover_reason'] ?? meta['failover_reason']),
      createdAt: (j['created_at'] ?? '').toString(),
      commandPlan: cp,
    );
  }
}

/// Server-compiled ESC/POS print job returned in `data.print_jobs[]` or `data.jobs[]`
/// by Laravel `ReceiptDispatch` across sales, orders, reprints, test prints,
/// kiosk handovers, returns, voids, shift X/Z reports, estimates, and POS reports.
class ServerPrintJob {
  final String id;
  final String kind;
  final String purpose;
  final int sequence;
  final String status;
  final String cut;
  final bool drawer;
  final String? printerId;
  final String commandPlanFormat;
  final String? commandPlanData;
  final Map<String, dynamic> metadata;

  const ServerPrintJob({
    required this.id,
    this.kind = 'receipt',
    this.purpose = 'customer_receipt',
    this.sequence = 1,
    this.status = 'queued',
    this.cut = 'partial',
    this.drawer = false,
    this.printerId,
    this.commandPlanFormat = 'escpos',
    this.commandPlanData,
    this.metadata = const {},
  });

  /// Decodes base64 `command_plan.data` into raw ESC/POS bytes, or `null` if empty/invalid.
  Uint8List? get escPosBytes {
    final raw = commandPlanData?.trim();
    if (raw == null || raw.isEmpty) return null;
    try {
      return base64Decode(raw);
    } catch (_) {
      return null;
    }
  }

  bool get hasCommandData {
    final bytes = escPosBytes;
    return bytes != null && bytes.isNotEmpty;
  }

  factory ServerPrintJob.fromJson(Map<String, dynamic> j) {
    final cp = j['command_plan'] is Map
        ? Map<String, dynamic>.from(j['command_plan'] as Map)
        : const <String, dynamic>{};
    final meta = cp['metadata'] is Map
        ? Map<String, dynamic>.from(cp['metadata'] as Map)
        : const <String, dynamic>{};

    final rawData = (cp['data'] ?? j['escpos_base64'] ?? j['data'])
        ?.toString()
        .trim();
    final rawPrinter = (j['printer_id'] ?? cp['printer_id'] ?? meta['printer_id'])
        ?.toString()
        .trim();
    final rawCut = (j['cut'] ?? cp['cut'] ?? meta['cut'] ?? 'partial')
        .toString()
        .trim()
        .toLowerCase();

    return ServerPrintJob(
      id: (j['id'] ?? '').toString().trim(),
      kind: (j['kind'] ?? 'receipt').toString().trim(),
      purpose: (j['purpose'] ?? meta['purpose'] ?? 'customer_receipt')
          .toString()
          .trim(),
      sequence: _toInt(j['sequence'] ?? meta['sequence'], fallback: 1),
      status: (j['status'] ?? 'queued').toString().trim().toLowerCase(),
      cut: rawCut.isEmpty ? 'partial' : rawCut,
      drawer: _toBool(j['drawer'] ?? cp['drawer'] ?? meta['drawer'], fallback: false),
      printerId: (rawPrinter != null && rawPrinter.isNotEmpty) ? rawPrinter : null,
      commandPlanFormat: (cp['format'] ?? 'escpos').toString().trim().toLowerCase(),
      commandPlanData: (rawData != null && rawData.isNotEmpty) ? rawData : null,
      metadata: meta,
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'kind': kind,
        'purpose': purpose,
        'sequence': sequence,
        'status': status,
        'cut': cut,
        'drawer': drawer,
        if (printerId != null) 'printer_id': printerId,
        'command_plan': {
          'format': commandPlanFormat,
          if (commandPlanData != null) 'data': commandPlanData,
          'metadata': metadata,
        },
      };

  /// Parses `print_jobs[]` or `jobs[]` from any backend API response map or list.
  static List<ServerPrintJob> listFromResponse(dynamic raw) {
    List<dynamic>? list;
    if (raw is List) {
      list = raw;
    } else if (raw is Map) {
      final pj = raw['print_jobs'];
      final jobs = raw['jobs'];
      final job = raw['job'];
      if (pj is List) {
        list = pj;
      } else if (jobs is List) {
        list = jobs;
      } else if (job is Map) {
        list = [job];
      } else if (raw['command_plan'] is Map || raw['escpos_base64'] != null) {
        list = [raw];
      }
    }
    if (list == null || list.isEmpty) return const [];
    return list
        .whereType<Map>()
        .map((e) => ServerPrintJob.fromJson(Map<String, dynamic>.from(e)))
        .toList();
  }
}

class DeliveryDriverDto {
  final String id;
  final String? userId;
  final String name;
  final String? phone;
  final String? vehicleType;
  final String? vehicleNumber;
  final bool isOnline;
  final int activeOrdersCount;
  final int deliveredCount;

  const DeliveryDriverDto({
    required this.id,
    this.userId,
    required this.name,
    this.phone,
    this.vehicleType,
    this.vehicleNumber,
    this.isOnline = true,
    this.activeOrdersCount = 0,
    this.deliveredCount = 0,
  });

  String get initials {
    final cleaned = name.trim();
    if (cleaned.isEmpty) return 'DR';
    final parts = cleaned.split(RegExp(r'\s+')).where((p) => p.isNotEmpty).toList();
    if (parts.length >= 2) {
      return '${parts[0][0]}${parts[1][0]}'.toUpperCase();
    }
    return cleaned.length >= 2 ? cleaned.substring(0, 2).toUpperCase() : cleaned.toUpperCase();
  }

  factory DeliveryDriverDto.fromJson(Map<String, dynamic> j) {
    String? optStr(dynamic v) {
      final s = v?.toString().trim();
      return (s != null && s.isNotEmpty) ? s : null;
    }

    return DeliveryDriverDto(
      id: (j['id'] ?? '').toString(),
      userId: optStr(j['user_id']),
      name: optStr(j['name'] ?? j['display_name']) ?? 'Driver',
      phone: optStr(j['phone'] ?? j['phone_e164']),
      vehicleType: optStr(j['vehicle_type'] ?? j['vehicle']),
      vehicleNumber: optStr(j['vehicle_number']),
      isOnline: j['is_online'] != false,
      activeOrdersCount: _toInt(j['active_orders_count']),
      deliveredCount: _toInt(j['delivered_count']),
    );
  }
}

class PosCustomer {
  final String id;
  final String name;
  final String phone;
  final String? email;
  final String? gstin;
  final int loyaltyPoints;

  const PosCustomer({
    required this.id,
    required this.name,
    required this.phone,
    this.email,
    this.gstin,
    this.loyaltyPoints = 0,
  });

  factory PosCustomer.fromJson(Map<String, dynamic> j) => PosCustomer(
        id: (j['id'] ?? '').toString(),
        name: (j['name'] ?? 'Customer').toString(),
        phone: (j['phone_e164'] ?? j['phone'] ?? j['mobile'] ?? '').toString(),
        email: j['email']?.toString(),
        gstin: j['gstin']?.toString(),
        loyaltyPoints: _toInt(j['loyalty_points']),
      );

  Map<String, dynamic> toJson() => {
        'id': id,
        'name': name,
        'phone_e164': phone,
        'email': email,
        'gstin': gstin,
        'loyalty_points': loyaltyPoints,
      };
}

class PosTenderFlags {
  final bool giftVoucherEnabled;
  final bool hasDynamicQr;
  final bool hasManualUpi;

  const PosTenderFlags({
    this.giftVoucherEnabled = true,
    this.hasDynamicQr = false,
    this.hasManualUpi = false,
  });

  factory PosTenderFlags.fromJson(Map<String, dynamic>? j, {List<String> gateways = const []}) {
    final lower = gateways.map((g) => g.toLowerCase()).toSet();
    final computedDyn = lower.any((g) => g == 'phonepe' || g == 'paytm' || g == 'razorpay' || g == 'stripe');
    final computedManual = lower.contains('upi_qr');
    if (j == null) {
      return PosTenderFlags(hasDynamicQr: computedDyn, hasManualUpi: computedManual);
    }
    return PosTenderFlags(
      giftVoucherEnabled: j['gift_voucher_enabled'] != false,
      hasDynamicQr: j['has_dynamic_qr'] == true || computedDyn,
      hasManualUpi: j['has_manual_upi'] == true || computedManual,
    );
  }
}

class PosShiftPaymentRow {
  final String method;
  final int count;
  final int totalPaise;
  const PosShiftPaymentRow({
    required this.method,
    required this.count,
    required this.totalPaise,
  });

  factory PosShiftPaymentRow.fromJson(Map<String, dynamic> j) => PosShiftPaymentRow(
        method: (j['label'] ?? j['method'] ?? 'Cash').toString(),
        count: _toInt(j['count']),
        totalPaise: _toInt(j['total_paise'] ?? j['amount_paise']),
      );

  Map<String, dynamic> toJson() => {
        'method': method,
        'label': method,
        'count': count,
        'total_paise': totalPaise,
        'amount_paise': totalPaise,
      };
}

class PosShift {
  final String id;
  final String? counterId;
  final String openedAt;
  final String openedByName;
  final int openingCashPaise;
  final int cashSalesPaise;
  final int totalSalesPaise;
  final int salesCount;
  final int unpaidOrdersCount;
  final int unpaidOrdersPaise;
  final int discountPaise;
  final int taxPaise;
  final int serviceChargePaise;
  final int deliveryCount;
  final int deliveryPaise;
  final int refundsCount;
  final int refundsPaise;
  final int cashInPaise;
  final int cashOutPaise;
  final int expectedCashPaise;
  final String status;
  final List<PosShiftPaymentRow> byPaymentMethod;

  const PosShift({
    required this.id,
    this.counterId,
    required this.openedAt,
    this.openedByName = 'Staff',
    required this.openingCashPaise,
    required this.cashSalesPaise,
    required this.totalSalesPaise,
    required this.salesCount,
    this.unpaidOrdersCount = 0,
    this.unpaidOrdersPaise = 0,
    this.discountPaise = 0,
    this.taxPaise = 0,
    this.serviceChargePaise = 0,
    this.deliveryCount = 0,
    this.deliveryPaise = 0,
    this.refundsCount = 0,
    this.refundsPaise = 0,
    required this.cashInPaise,
    required this.cashOutPaise,
    required this.expectedCashPaise,
    required this.status,
    this.byPaymentMethod = const [],
  });

  factory PosShift.fromJson(Map<String, dynamic> j) {
    final drawer = j['cash_drawer'] is Map ? Map<String, dynamic>.from(j['cash_drawer'] as Map) : const <String, dynamic>{};
    final breakdown = j['breakdown'] is Map ? Map<String, dynamic>.from(j['breakdown'] as Map) : const <String, dynamic>{};
    final methods = (j['by_payment_method'] as List? ?? const [])
        .map((e) => PosShiftPaymentRow.fromJson(Map<String, dynamic>.from(e as Map)))
        .toList();
    return PosShift(
      id: (j['id'] ?? '').toString(),
      counterId: j['counter_id']?.toString(),
      openedAt: (j['opened_at'] ?? '').toString(),
      openedByName: (j['opened_by_name'] ?? 'Staff').toString(),
      openingCashPaise: _toInt(j['opening_cash_paise'] ?? drawer['opening_paise']),
      cashSalesPaise: _toInt(drawer['cash_sales_paise'] ?? j['cash_sales_paise']),
      totalSalesPaise: _toInt(j['sales_this_shift_paise'] ?? j['total_sales_paise']),
      salesCount: _toInt(j['paid_orders_count'] ?? j['sales_count']),
      unpaidOrdersCount: _toInt(j['unpaid_orders_count']),
      unpaidOrdersPaise: _toInt(j['unpaid_orders_paise']),
      discountPaise: _toInt(breakdown['discount_paise']),
      taxPaise: _toInt(breakdown['tax_paise']),
      serviceChargePaise: _toInt(breakdown['service_charge_paise']),
      deliveryCount: _toInt(breakdown['delivery_count']),
      deliveryPaise: _toInt(breakdown['delivery_paise']),
      refundsCount: _toInt(breakdown['refunds_count']),
      refundsPaise: _toInt(breakdown['refunds_paise']),
      cashInPaise: _toInt(drawer['paid_in_paise'] ?? j['cash_in_paise']),
      cashOutPaise: _toInt(drawer['paid_out_paise'] ?? j['cash_out_paise']),
      expectedCashPaise: _toInt(drawer['expected_paise'] ?? j['expected_cash_paise']),
      status: (j['status'] ?? 'open').toString(),
      byPaymentMethod: methods,
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        if (counterId != null) 'counter_id': counterId,
        'opened_at': openedAt,
        'opened_by_name': openedByName,
        'opening_cash_paise': openingCashPaise,
        'cash_sales_paise': cashSalesPaise,
        'total_sales_paise': totalSalesPaise,
        'sales_this_shift_paise': totalSalesPaise,
        'sales_count': salesCount,
        'paid_orders_count': salesCount,
        'unpaid_orders_count': unpaidOrdersCount,
        'unpaid_orders_paise': unpaidOrdersPaise,
        'discount_paise': discountPaise,
        'tax_paise': taxPaise,
        'service_charge_paise': serviceChargePaise,
        'delivery_count': deliveryCount,
        'delivery_paise': deliveryPaise,
        'refunds_count': refundsCount,
        'refunds_paise': refundsPaise,
        'cash_in_paise': cashInPaise,
        'cash_out_paise': cashOutPaise,
        'expected_cash_paise': expectedCashPaise,
        'status': status,
        'by_payment_method': byPaymentMethod.map((m) => m.toJson()).toList(),
        'breakdown': {
          'discount_paise': discountPaise,
          'tax_paise': taxPaise,
          'service_charge_paise': serviceChargePaise,
          'delivery_count': deliveryCount,
          'delivery_paise': deliveryPaise,
          'refunds_count': refundsCount,
          'refunds_paise': refundsPaise,
        },
        'cash_drawer': {
          'opening_paise': openingCashPaise,
          'opening_balance_paise': openingCashPaise,
          'cash_sales_paise': cashSalesPaise,
          'paid_in_paise': cashInPaise,
          'paid_out_paise': cashOutPaise,
          'expected_paise': expectedCashPaise,
          'expected_in_drawer_paise': expectedCashPaise,
        },
      };
}

class PosAppliedPromotion {
  final String id;
  final String name;
  final String? code;
  final String promoType; // bogo | buy_x_get_y | slab_discount | happy_hour | ...
  final int discountPaise;
  final bool autoApplied;

  const PosAppliedPromotion({
    required this.id,
    required this.name,
    this.code,
    required this.promoType,
    required this.discountPaise,
    this.autoApplied = true,
  });

  factory PosAppliedPromotion.fromJson(Map<String, dynamic> j) =>
      PosAppliedPromotion(
        id: (j['id'] ?? '').toString(),
        name: (j['name'] ?? 'Promotion').toString(),
        code: j['code']?.toString(),
        promoType: (j['promo_type'] ?? 'bogo').toString(),
        discountPaise: _toInt(j['discount_paise']),
        autoApplied: j['auto_applied'] != false,
      );

  Map<String, dynamic> toJson() => {
        'id': id,
        'name': name,
        if (code != null) 'code': code,
        'promo_type': promoType,
        'discount_paise': discountPaise,
        'auto_applied': autoApplied,
      };
}

class PosFreeItem {
  final String storeItemId;
  final String name;
  final double qty;
  final String promotionId;
  final String promotionName;

  const PosFreeItem({
    required this.storeItemId,
    required this.name,
    required this.qty,
    this.promotionId = '',
    this.promotionName = '',
  });

  factory PosFreeItem.fromJson(Map<String, dynamic> j) => PosFreeItem(
        storeItemId: (j['store_item_id'] ?? '').toString(),
        name: (j['name'] ?? 'Free Item').toString(),
        qty: _toDouble(j['qty'], fallback: 1),
        promotionId: (j['promotion_id'] ?? '').toString(),
        promotionName: (j['promotion_name'] ?? '').toString(),
      );

  Map<String, dynamic> toJson() => {
        'store_item_id': storeItemId,
        'name': name,
        'qty': qty,
        'promotion_id': promotionId,
        'promotion_name': promotionName,
      };
}

class PosCartQuote {
  final int subtotalPaise;
  final int manualDiscountPaise;
  final int promoDiscountPaise;
  final int couponDiscountPaise;
  final int loyaltyDiscountPaise;
  final int totalDiscountPaise;
  final int shippingPaise;
  final int taxablePaise;
  final int cgstPaise;
  final int sgstPaise;
  final int igstPaise;
  final int cessPaise;
  final int roundOffPaise;
  final int totalPaise;
  final List<PosAppliedPromotion> appliedPromotions;
  final List<PosFreeItem> freeItems;
  final String? couponError;

  const PosCartQuote({
    this.subtotalPaise = 0,
    this.manualDiscountPaise = 0,
    this.promoDiscountPaise = 0,
    this.couponDiscountPaise = 0,
    this.loyaltyDiscountPaise = 0,
    this.totalDiscountPaise = 0,
    this.shippingPaise = 0,
    this.taxablePaise = 0,
    this.cgstPaise = 0,
    this.sgstPaise = 0,
    this.igstPaise = 0,
    this.cessPaise = 0,
    this.roundOffPaise = 0,
    this.totalPaise = 0,
    this.appliedPromotions = const [],
    this.freeItems = const [],
    this.couponError,
  });

  int get taxPaise => cgstPaise + sgstPaise + igstPaise;

  factory PosCartQuote.fromJson(Map<String, dynamic> j) {
    final promos = (j['applied_promotions'] is List)
        ? (j['applied_promotions'] as List)
            .whereType<Map>()
            .map((e) => PosAppliedPromotion.fromJson(Map<String, dynamic>.from(e)))
            .toList()
        : const <PosAppliedPromotion>[];
    final frees = (j['free_items'] is List)
        ? (j['free_items'] as List)
            .whereType<Map>()
            .map((e) => PosFreeItem.fromJson(Map<String, dynamic>.from(e)))
            .toList()
        : const <PosFreeItem>[];
    return PosCartQuote(
      subtotalPaise: _toInt(j['subtotal_paise']),
      manualDiscountPaise: _toInt(j['manual_discount_paise']),
      promoDiscountPaise: _toInt(j['promo_discount_paise']),
      couponDiscountPaise: _toInt(j['coupon_discount_paise']),
      loyaltyDiscountPaise: _toInt(j['loyalty_discount_paise']),
      totalDiscountPaise: _toInt(j['total_discount_paise']),
      shippingPaise: _toInt(j['shipping_paise']),
      taxablePaise: _toInt(j['taxable_paise']),
      cgstPaise: _toInt(j['cgst_paise']),
      sgstPaise: _toInt(j['sgst_paise']),
      igstPaise: _toInt(j['igst_paise']),
      cessPaise: _toInt(j['cess_paise']),
      roundOffPaise: _toInt(j['round_off_paise']),
      totalPaise: _toInt(j['total_paise']),
      appliedPromotions: promos,
      freeItems: frees,
      couponError: j['coupon_error']?.toString(),
    );
  }
}

class PosGiftCardLookupResult {
  final bool valid;
  final String? id;
  final String code;
  final String status;
  final int balancePaise;
  final int initialAmountPaise;
  final bool requiresPin;
  final String? expiresAt;
  final String? recipientName;
  final String? error;

  const PosGiftCardLookupResult({
    required this.valid,
    this.id,
    required this.code,
    this.status = 'active',
    this.balancePaise = 0,
    this.initialAmountPaise = 0,
    this.requiresPin = false,
    this.expiresAt,
    this.recipientName,
    this.error,
  });

  String? get formattedExpiry {
    final raw = expiresAt?.trim();
    if (raw == null || raw.isEmpty) return null;
    final dt = parseServerDateTime(raw);
    if (dt == null) return raw;
    const months = [
      'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
      'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
    ];
    final day = dt.day.toString().padLeft(2, '0');
    return '$day ${months[dt.month - 1]} ${dt.year}';
  }

  factory PosGiftCardLookupResult.fromJson(
    Map<String, dynamic> j, {
    String fallbackCode = '',
  }) {
    final card = j['card'] is Map
        ? Map<String, dynamic>.from(j['card'] as Map)
        : j;
    return PosGiftCardLookupResult(
      valid: j['valid'] == true,
      id: card['id']?.toString(),
      code: (card['code'] ?? j['code'] ?? fallbackCode).toString(),
      status: (card['status'] ?? j['status'] ?? 'active').toString(),
      balancePaise: _toInt(card['balance_paise'] ?? j['balance_paise']),
      initialAmountPaise: _toInt(card['initial_amount_paise']),
      requiresPin: _toBool(card['requires_pin'] ?? j['requires_pin']),
      expiresAt: (card['expires_at'] ?? j['expires_at'])?.toString(),
      recipientName: card['recipient_name']?.toString(),
      error: j['error']?.toString(),
    );
  }
}

class PosAppliedCoupon {
  final String couponId;
  final String code;
  final int discountPaise;
  final String description;
  final String? kind;
  final List<PosFreeItem> freeItems;

  const PosAppliedCoupon({
    required this.couponId,
    required this.code,
    required this.discountPaise,
    required this.description,
    this.kind,
    this.freeItems = const [],
  });
}

class PosHeldCart {
  final String id;
  final String label;
  final String createdAt;
  final List<PosCartLine> lines;
  final String? customerName;

  const PosHeldCart({
    required this.id,
    required this.label,
    required this.createdAt,
    required this.lines,
    this.customerName,
  });

  int get totalPaise => lines.fold(0, (s, l) => s + l.lineTotalPaise);

  Map<String, dynamic> toJson() => {
        'id': id,
        'label': label,
        'created_at': createdAt,
        'customer_name': customerName,
        'lines': lines.map((l) => l.toJson()).toList(),
      };

  factory PosHeldCart.fromJson(Map<String, dynamic> j) => PosHeldCart(
        id: (j['id'] ?? '').toString(),
        label: (j['label'] ?? 'Held Cart').toString(),
        createdAt: (j['created_at'] ?? '').toString(),
        customerName: j['customer_name']?.toString(),
        lines: (j['lines'] as List? ?? const [])
            .map((e) => PosCartLine.fromJson(Map<String, dynamic>.from(e as Map)))
            .toList(),
      );
}

class OfflineSaleRecord {
  final String clientUuid;
  final String storeId;
  final String provisionalNumber;
  final String rungUpAt;
  final int totalPaise;
  final String status; // queued | syncing | rejected
  final String? lastError;
  final Map<String, dynamic> payload;

  const OfflineSaleRecord({
    required this.clientUuid,
    required this.storeId,
    required this.provisionalNumber,
    required this.rungUpAt,
    required this.totalPaise,
    required this.status,
    this.lastError,
    required this.payload,
  });

  Map<String, dynamic> toRow() => {
        'client_uuid': clientUuid,
        'store_id': storeId,
        'provisional_number': provisionalNumber,
        'rung_up_at': rungUpAt,
        'total_paise': totalPaise,
        'status': status,
        'last_error': lastError,
        'payload_json': jsonEncode(payload),
      };

  factory OfflineSaleRecord.fromRow(Map<String, dynamic> r) => OfflineSaleRecord(
        clientUuid: (r['client_uuid'] ?? '').toString(),
        storeId: (r['store_id'] ?? '').toString(),
        provisionalNumber: (r['provisional_number'] ?? '').toString(),
        rungUpAt: (r['rung_up_at'] ?? '').toString(),
        totalPaise: _toInt(r['total_paise']),
        status: (r['status'] ?? 'queued').toString(),
        lastError: r['last_error']?.toString(),
        payload: r['payload_json'] is String
            ? Map<String, dynamic>.from(jsonDecode(r['payload_json'] as String) as Map)
            : (r['payload'] is Map
                ? Map<String, dynamic>.from(r['payload'] as Map)
                : const {}),
      );
}

/// Complete Android & Windows Hardware Configuration:
/// Thermal Printer (USB / LAN TCP / Bluetooth / Store Print Agent Cloud Queue),
/// Barcode Scanner (HID Wedge), Weighing Scale (EAN-13 20/21/22), Cash Drawer (RJ11), Audio Feedback.
class PosPrinterConfig {
  final String driver; // usb | lan_tcp | bluetooth | cloud_agent (legacy: print_agent | cloud_queue | browser_print)
  final String name;
  final String usbDeviceId;
  final String usbDeviceName;
  final String bluetoothAddress;
  final String bluetoothName;
  final String host;
  final int port;
  final int paperMm; // 56, 58, 80, or 112
  final int copies;
  final String? cloudPrinterId;
  final String? boundReceiptPrinterId;
  final bool manualDriverOverride;
  final bool printQueueToken;
  final Map<String, dynamic> receiptOverrides;
  final bool printingEnabled;
  final bool autoPrint;
  final bool autoPrintOnlineOrders;
  final bool scanToPrint;
  final bool autoPrintZReport;
  final bool openDrawerOnCash;
  final bool scannerHidEnabled;
  final bool scannerBeep;
  final bool scaleEnabled;
  final String scalePrefix;
  final int scaleBaudRate;
  final String scaleParity;
  final int scaleDataBits;
  final String scaleUnit;
  final bool soundEnabled;
  final double soundVolume;
  final bool soundOnCartAdd;
  final bool soundOnPaymentSuccess;
  final bool soundOnNewOrder;
  final bool soundOnError;

  const PosPrinterConfig({
    this.driver = 'usb',
    this.name = 'Counter Thermal Printer',
    this.usbDeviceId = '',
    this.usbDeviceName = '',
    this.bluetoothAddress = '',
    this.bluetoothName = '',
    this.host = '',
    this.port = 9100,
    this.paperMm = 80,
    this.copies = 1,
    this.cloudPrinterId,
    this.boundReceiptPrinterId,
    this.manualDriverOverride = false,
    this.printQueueToken = true,
    this.receiptOverrides = const {},
    this.printingEnabled = true,
    this.autoPrint = true,
    this.autoPrintOnlineOrders = true,
    this.scanToPrint = true,
    this.autoPrintZReport = true,
    this.openDrawerOnCash = true,
    this.scannerHidEnabled = true,
    this.scannerBeep = true,
    this.scaleEnabled = true,
    this.scalePrefix = '02,20,21,22',
    this.scaleBaudRate = 9600,
    this.scaleParity = 'none',
    this.scaleDataBits = 8,
    this.scaleUnit = 'auto',
    this.soundEnabled = true,
    this.soundVolume = 0.75,
    this.soundOnCartAdd = true,
    this.soundOnPaymentSuccess = true,
    this.soundOnNewOrder = true,
    this.soundOnError = true,
  });

  /// Canonical alias for [paperMm] (`56`, `58`, `80`, or `112`).
  int get paperWidthMm => paperMm;

  /// Whether this terminal prints directly to a locally attached thermal printer
  /// (`usb` | `lan_tcp` | `bluetooth`).
  bool get isLocalDirectDriver =>
      driver == 'usb' || driver == 'lan_tcp' || driver == 'bluetooth';

  /// Whether this terminal dispatches compiled print jobs to the store's paired
  /// cloud Print Agent (`cloud_agent`).
  bool get isCloudAgentDriver => driver == 'cloud_agent';

  /// Backend API `client_print_mode` sent to Laravel `ReceiptDispatch`:
  /// `'cloud_agent'` when routing via Store Print Agent, otherwise `'direct_local'`.
  String get clientPrintMode =>
      isCloudAgentDriver ? 'cloud_agent' : 'direct_local';

  /// Whether the selected printer transport has a concrete target configured.
  bool get isConfigured {
    switch (driver) {
      case 'usb':
        return usbDeviceId.trim().isNotEmpty || usbDeviceName.trim().isNotEmpty;
      case 'bluetooth':
        return bluetoothAddress.trim().isNotEmpty || bluetoothName.trim().isNotEmpty;
      case 'lan_tcp':
        return host.trim().isNotEmpty;
      case 'cloud_agent':
        return true;
      case 'print_agent':
        return name.trim().isNotEmpty ||
            usbDeviceName.trim().isNotEmpty ||
            host.trim().isNotEmpty;
      case 'browser_print':
        return true;
      case 'cloud_queue':
        return cloudPrinterId != null && cloudPrinterId!.trim().isNotEmpty;
      default:
        return false;
    }
  }

  String get transportLabel {
    switch (driver) {
      case 'usb':
        return usbDeviceName.isNotEmpty ? 'USB · $usbDeviceName' : 'USB Thermal ($paperMm mm)';
      case 'bluetooth':
        return bluetoothName.isNotEmpty ? 'Bluetooth · $bluetoothName' : 'Bluetooth ESC/POS';
      case 'lan_tcp':
        return 'LAN · $host:$port';
      case 'cloud_agent':
        return 'Store Print Agent (Cloud Queue)';
      case 'print_agent':
        return 'Print Agent · 127.0.0.1:27182';
      case 'browser_print':
        return 'Browser Thermal ($paperMm mm)';
      default:
        return 'Cloud Print Queue';
    }
  }

  /// Syncs terminal's bound `receipt_printer_id` (and its `ip`, `port`, `spooler_name`,
  /// `paper_width`), channel `print_queue_token` flag, and receipt header/footer overrides
  /// from a `GET /stores/{store}/pos-bootstrap` payload.
  ///
  /// When [manualDriverOverride] is `true`, preserves the operator's local driver/target
  /// while still refreshing receipt branding overrides, `printQueueToken`, and bound printer ID.
  PosPrinterConfig syncFromBootstrap(
    Map<String, dynamic> boot, {
    String? terminalId,
  }) {
    final storeJson = boot['store'] is Map
        ? Map<String, dynamic>.from(boot['store'] as Map)
        : const <String, dynamic>{};
    final printerSettings = storeJson['printer_settings'] is Map
        ? Map<String, dynamic>.from(storeJson['printer_settings'] as Map)
        : (storeJson['printer'] is Map
            ? Map<String, dynamic>.from(storeJson['printer'] as Map)
            : const <String, dynamic>{});
    final receiptSettings = storeJson['receipt'] is Map
        ? Map<String, dynamic>.from(storeJson['receipt'] as Map)
        : const <String, dynamic>{};
    final channels = printerSettings['channels'] is Map
        ? Map<String, dynamic>.from(printerSettings['channels'] as Map)
        : const <String, dynamic>{};
    final posChannel = channels['pos'] is Map
        ? Map<String, dynamic>.from(channels['pos'] as Map)
        : const <String, dynamic>{};
    final onlineChannel = channels['online'] is Map
        ? Map<String, dynamic>.from(channels['online'] as Map)
        : const <String, dynamic>{};

    // 1. Always sync receipt header/footer overrides from Store Console (/printer-setup)
    final syncedOverrides = <String, dynamic>{};
    void captureOverride(String camelKey, String snakeKey, [List<String> extraReceiptKeys = const []]) {
      dynamic raw = printerSettings[camelKey] ??
          printerSettings[snakeKey] ??
          receiptSettings[camelKey] ??
          receiptSettings[snakeKey];
      if (raw == null) {
        for (final rk in extraReceiptKeys) {
          if (receiptSettings[rk] != null) {
            raw = receiptSettings[rk];
            break;
          }
        }
      }
      final val = raw?.toString().trim() ?? '';
      if (val.isNotEmpty) {
        syncedOverrides[camelKey] = val;
      }
    }

    captureOverride('headerStoreName', 'header_store_name');
    captureOverride('headerTagline', 'header_tagline');
    captureOverride('headerAddress', 'header_address');
    captureOverride('headerPhone', 'header_phone');
    captureOverride('headerGstin', 'header_gstin');
    captureOverride('headerFssai', 'header_fssai');
    captureOverride('headerDrugLic', 'header_drug_lic');
    captureOverride('invoiceTitle', 'invoice_title');
    captureOverride('returnPolicyText', 'return_policy_text');
    captureOverride('footerThankYou', 'footer_thank_you', const ['footer', 'footer_text']);

    // 2. Always sync channel `print_queue_token` flag
    bool nextPrintQueueToken = printQueueToken;
    if (posChannel.containsKey('print_queue_token')) {
      nextPrintQueueToken = _toBool(posChannel['print_queue_token'], fallback: printQueueToken);
    } else if (printerSettings.containsKey('print_queue_token')) {
      nextPrintQueueToken = _toBool(printerSettings['print_queue_token'], fallback: printQueueToken);
    } else if (printerSettings.containsKey('printQueueToken')) {
      nextPrintQueueToken = _toBool(printerSettings['printQueueToken'], fallback: printQueueToken);
    } else if (receiptSettings.containsKey('print_queue_token')) {
      nextPrintQueueToken = _toBool(receiptSettings['print_queue_token'], fallback: printQueueToken);
    }

    // 3. Resolve terminal's bound `receipt_printer_id` and matching printer definition
    final terminals = (boot['terminals'] as List? ?? const [])
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
    final printers = (boot['printers'] as List? ?? const [])
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();

    String? resolvedBoundId;
    if (terminalId != null && terminalId.trim().isNotEmpty) {
      for (final t in terminals) {
        if (t['id']?.toString() == terminalId.trim()) {
          final rp = t['receipt_printer_id']?.toString().trim();
          if (rp != null && rp.isNotEmpty) {
            resolvedBoundId = rp;
          }
          break;
        }
      }
    }
    resolvedBoundId ??= posChannel['customer_printer_id']?.toString().trim();
    if (resolvedBoundId != null && resolvedBoundId.isEmpty) resolvedBoundId = null;

    Map<String, dynamic>? matchedPrinter;
    if (resolvedBoundId != null) {
      for (final p in printers) {
        if (p['id']?.toString() == resolvedBoundId) {
          matchedPrinter = p;
          break;
        }
      }
    }
    if (matchedPrinter == null && printers.isNotEmpty) {
      matchedPrinter = printers.firstWhere(
        (p) => p['is_pos_receipt'] == true && p['is_default'] == true,
        orElse: () => printers.firstWhere(
          (p) => p['is_default'] == true,
          orElse: () => printers.firstWhere(
            (p) => p['is_pos_receipt'] == true,
            orElse: () => printers.first,
          ),
        ),
      );
      resolvedBoundId ??= matchedPrinter['id']?.toString();
    }

    final effectiveBoundId = resolvedBoundId ?? boundReceiptPrinterId;

    // If operator manually overrode local driver in Hardware Settings, preserve
    // local transport/driver/device fields while applying branding & token flags.
    if (manualDriverOverride) {
      return copyWith(
        boundReceiptPrinterId: effectiveBoundId,
        printQueueToken: nextPrintQueueToken,
        receiptOverrides: syncedOverrides,
      );
    }

    // 4. Operator has NOT manually overridden local driver — sync printer hardware params
    var nextDriver = driver;
    var nextName = name;
    var nextHost = host;
    var nextPort = port;
    var nextUsbId = usbDeviceId;
    var nextUsbName = usbDeviceName;
    var nextBtAddr = bluetoothAddress;
    var nextBtName = bluetoothName;
    var nextCloudId = effectiveBoundId ?? cloudPrinterId;
    var nextPaperMm = paperMm;
    var nextCopies = copies;
    var nextAutoPrint = autoPrint;
    var nextAutoPrintOnline = autoPrintOnlineOrders;
    var nextOpenDrawer = openDrawerOnCash;
    var nextAutoZ = autoPrintZReport;

    final fallbackPaperRaw = posChannel['paper_width'] ??
        posChannel['paper_width_mm'] ??
        printerSettings['paper_width'] ??
        printerSettings['paper_width_mm'] ??
        printerSettings['paperWidthMm'];
    if (fallbackPaperRaw != null) {
      nextPaperMm = normalizePosPaperWidthMm(fallbackPaperRaw, fallback: nextPaperMm);
    }

    if (posChannel.containsKey('copies')) {
      nextCopies = _toInt(posChannel['copies'], fallback: nextCopies).clamp(1, 3);
    }
    if (posChannel.containsKey('auto_print')) {
      nextAutoPrint = _toBool(posChannel['auto_print'], fallback: nextAutoPrint);
    }
    if (onlineChannel.containsKey('auto_print')) {
      nextAutoPrintOnline =
          _toBool(onlineChannel['auto_print'], fallback: nextAutoPrintOnline);
    }
    if (posChannel.containsKey('open_drawer')) {
      nextOpenDrawer = _toBool(posChannel['open_drawer'], fallback: nextOpenDrawer);
    }
    if (posChannel.containsKey('auto_print_shift_z')) {
      nextAutoZ = _toBool(posChannel['auto_print_shift_z'], fallback: nextAutoZ);
    }

    if (matchedPrinter != null) {
      final conn = matchedPrinter['connection_params'] is Map
          ? Map<String, dynamic>.from(matchedPrinter['connection_params'] as Map)
          : const <String, dynamic>{};
      final pName = (matchedPrinter['name'] ?? '').toString().trim();
      final pIp = (matchedPrinter['ip'] ??
              matchedPrinter['host'] ??
              conn['ip'] ??
              conn['host'] ??
              '')
          .toString()
          .trim();
      final pPort = _toInt(matchedPrinter['port'] ?? conn['port'], fallback: 0);
      final pSpooler = (matchedPrinter['spooler_name'] ??
              conn['spooler_name'] ??
              conn['queue_name'] ??
              '')
          .toString()
          .trim();
      final pDevPath = (matchedPrinter['device_path'] ?? conn['device_path'] ?? '')
          .toString()
          .trim();
      final rawPaper = conn['paper_width'] ??
          conn['paper_width_mm'] ??
          matchedPrinter['paper_width'] ??
          matchedPrinter['paper_width_mm'] ??
          matchedPrinter['paper_mm'] ??
          conn['paper_mm'];

      if (pName.isNotEmpty) nextName = pName;
      if (pIp.isNotEmpty) nextHost = pIp;
      if (pPort > 0) nextPort = pPort;
      if (pSpooler.isNotEmpty) {
        nextUsbName = pSpooler;
        nextUsbId = pDevPath.isNotEmpty ? pDevPath : pSpooler;
      } else if (pDevPath.isNotEmpty) {
        nextUsbId = pDevPath;
        if (nextUsbName.isEmpty && pName.isNotEmpty) nextUsbName = pName;
      }
      if (rawPaper != null) {
        nextPaperMm = normalizePosPaperWidthMm(rawPaper, fallback: nextPaperMm);
      }
      final pid = matchedPrinter['id']?.toString().trim();
      if (pid != null && pid.isNotEmpty) {
        nextCloudId = pid;
      }

      final transport = (matchedPrinter['transport'] ?? '').toString().toLowerCase().trim();
      switch (transport) {
        case 'network':
        case 'lan':
        case 'lan_tcp':
        case 'tcp':
          if (pIp.isNotEmpty) nextDriver = 'lan_tcp';
          break;
        case 'usb':
        case 'spooler':
        case 'serial':
          nextDriver = 'usb';
          break;
        case 'bluetooth':
          nextDriver = 'bluetooth';
          final btAddr = (conn['mac_address'] ??
                  conn['address'] ??
                  conn['bluetooth_address'] ??
                  pSpooler)
              .toString()
              .trim();
          if (btAddr.isNotEmpty) nextBtAddr = btAddr;
          if (pName.isNotEmpty) nextBtName = pName;
          break;
        case 'cloud_agent':
          nextDriver = 'cloud_agent';
          break;
        case 'agent':
        case 'print_agent':
          nextDriver = 'print_agent';
          break;
        case 'browser_raw':
        case 'browser_dialog':
        case 'browser_print':
          nextDriver = 'browser_print';
          break;
        case 'cloud':
        case 'cloud_queue':
          nextDriver = 'cloud_queue';
          break;
      }
    }

    return copyWith(
      driver: nextDriver,
      name: nextName,
      usbDeviceId: nextUsbId,
      usbDeviceName: nextUsbName,
      bluetoothAddress: nextBtAddr,
      bluetoothName: nextBtName,
      host: nextHost,
      port: nextPort,
      paperMm: nextPaperMm,
      copies: nextCopies,
      cloudPrinterId: nextCloudId,
      boundReceiptPrinterId: effectiveBoundId,
      printQueueToken: nextPrintQueueToken,
      receiptOverrides: syncedOverrides,
      autoPrint: nextAutoPrint,
      autoPrintOnlineOrders: nextAutoPrintOnline,
      autoPrintZReport: nextAutoZ,
      openDrawerOnCash: nextOpenDrawer,
    );
  }

  PosPrinterConfig copyWith({
    String? driver,
    String? name,
    String? usbDeviceId,
    String? usbDeviceName,
    String? bluetoothAddress,
    String? bluetoothName,
    String? host,
    int? port,
    int? paperMm,
    int? copies,
    String? cloudPrinterId,
    String? boundReceiptPrinterId,
    bool? manualDriverOverride,
    bool? printQueueToken,
    Map<String, dynamic>? receiptOverrides,
    bool? printingEnabled,
    bool? autoPrint,
    bool? autoPrintOnlineOrders,
    bool? scanToPrint,
    bool? autoPrintZReport,
    bool? openDrawerOnCash,
    bool? scannerHidEnabled,
    bool? scannerBeep,
    bool? scaleEnabled,
    String? scalePrefix,
    int? scaleBaudRate,
    String? scaleParity,
    int? scaleDataBits,
    String? scaleUnit,
    bool? soundEnabled,
    double? soundVolume,
    bool? soundOnCartAdd,
    bool? soundOnPaymentSuccess,
    bool? soundOnNewOrder,
    bool? soundOnError,
  }) =>
      PosPrinterConfig(
        driver: driver ?? this.driver,
        name: name ?? this.name,
        usbDeviceId: usbDeviceId ?? this.usbDeviceId,
        usbDeviceName: usbDeviceName ?? this.usbDeviceName,
        bluetoothAddress: bluetoothAddress ?? this.bluetoothAddress,
        bluetoothName: bluetoothName ?? this.bluetoothName,
        host: host ?? this.host,
        port: port ?? this.port,
        paperMm: paperMm ?? this.paperMm,
        copies: copies ?? this.copies,
        cloudPrinterId: cloudPrinterId ?? this.cloudPrinterId,
        boundReceiptPrinterId: boundReceiptPrinterId ?? this.boundReceiptPrinterId,
        manualDriverOverride: manualDriverOverride ?? this.manualDriverOverride,
        printQueueToken: printQueueToken ?? this.printQueueToken,
        receiptOverrides: receiptOverrides ?? this.receiptOverrides,
        printingEnabled: printingEnabled ?? this.printingEnabled,
        autoPrint: autoPrint ?? this.autoPrint,
        autoPrintOnlineOrders: autoPrintOnlineOrders ?? this.autoPrintOnlineOrders,
        scanToPrint: scanToPrint ?? this.scanToPrint,
        autoPrintZReport: autoPrintZReport ?? this.autoPrintZReport,
        openDrawerOnCash: openDrawerOnCash ?? this.openDrawerOnCash,
        scannerHidEnabled: scannerHidEnabled ?? this.scannerHidEnabled,
        scannerBeep: scannerBeep ?? this.scannerBeep,
        scaleEnabled: scaleEnabled ?? this.scaleEnabled,
        scalePrefix: scalePrefix ?? this.scalePrefix,
        scaleBaudRate: scaleBaudRate ?? this.scaleBaudRate,
        scaleParity: scaleParity ?? this.scaleParity,
        scaleDataBits: scaleDataBits ?? this.scaleDataBits,
        scaleUnit: scaleUnit ?? this.scaleUnit,
        soundEnabled: soundEnabled ?? this.soundEnabled,
        soundVolume: soundVolume ?? this.soundVolume,
        soundOnCartAdd: soundOnCartAdd ?? this.soundOnCartAdd,
        soundOnPaymentSuccess: soundOnPaymentSuccess ?? this.soundOnPaymentSuccess,
        soundOnNewOrder: soundOnNewOrder ?? this.soundOnNewOrder,
        soundOnError: soundOnError ?? this.soundOnError,
      );

  factory PosPrinterConfig.fromJson(Map<String, dynamic> j) {
    final driver = (j['driver'] ?? 'usb').toString();
    final normalizedDriver = driver.trim().toLowerCase();
    final rawHost = (j['host'] ?? '').toString().trim();
    final resolvedHost =
        (normalizedDriver != 'lan_tcp' && rawHost == '192.168.1.100')
            ? ''
            : rawHost;

    return PosPrinterConfig(
      driver: driver,
      name: (j['name'] ?? 'Counter Thermal Printer').toString(),
      usbDeviceId: (j['usb_device_id'] ?? '').toString(),
      usbDeviceName: (j['usb_device_name'] ?? '').toString(),
      bluetoothAddress: (j['bluetooth_address'] ?? '').toString(),
      bluetoothName: (j['bluetooth_name'] ?? '').toString(),
      host: resolvedHost,
      port: _toInt(j['port'], fallback: 9100),
      paperMm: normalizePosPaperWidthMm(
        j['paper_width_mm'] ?? j['paper_width'] ?? j['paper_mm'],
        fallback: 80,
      ),
      copies: _toInt(j['copies'], fallback: 1).clamp(1, 3),
      cloudPrinterId: j['cloud_printer_id']?.toString(),
      boundReceiptPrinterId: j['bound_receipt_printer_id']?.toString(),
      manualDriverOverride: j['manual_driver_override'] == true,
      printQueueToken: j['print_queue_token'] != false,
      receiptOverrides: j['receipt_overrides'] is Map
          ? Map<String, dynamic>.from(j['receipt_overrides'] as Map)
          : const {},
      printingEnabled: j['printing_enabled'] != false,
      autoPrint: j['auto_print'] != false,
      autoPrintOnlineOrders: j['auto_print_online_orders'] != false,
      scanToPrint: j['scan_to_print'] != false,
      autoPrintZReport: j['auto_print_z_report'] != false,
      openDrawerOnCash: j['open_drawer_on_cash'] != false,
      scannerHidEnabled: j['scanner_hid_enabled'] != false,
      scannerBeep: j['scanner_beep'] != false,
      scaleEnabled: j['scale_enabled'] != false,
      scalePrefix: (j['scale_prefix'] ?? '02,20,21,22').toString(),
      scaleBaudRate: _toInt(j['scale_baud_rate'], fallback: 9600),
      scaleParity: (j['scale_parity'] ?? 'none').toString(),
      scaleDataBits: _toInt(j['scale_data_bits'], fallback: 8),
      scaleUnit: (j['scale_unit'] ?? 'auto').toString(),
      soundEnabled: j['sound_enabled'] != false,
      soundVolume: _toDouble(j['sound_volume'], fallback: 0.75).clamp(0.05, 1.0),
      soundOnCartAdd: j['sound_on_cart_add'] != false,
      soundOnPaymentSuccess: j['sound_on_payment_success'] != false,
      soundOnNewOrder: j['sound_on_new_order'] != false,
      soundOnError: j['sound_on_error'] != false,
    );
  }

  Map<String, dynamic> toJson() => {
        'driver': driver,
        'name': name,
        'usb_device_id': usbDeviceId,
        'usb_device_name': usbDeviceName,
        'bluetooth_address': bluetoothAddress,
        'bluetooth_name': bluetoothName,
        'host': host,
        'port': port,
        'paper_mm': paperMm,
        'paper_width_mm': paperMm,
        'copies': copies,
        'cloud_printer_id': cloudPrinterId,
        'bound_receipt_printer_id': boundReceiptPrinterId,
        'manual_driver_override': manualDriverOverride,
        'print_queue_token': printQueueToken,
        'receipt_overrides': receiptOverrides,
        'printing_enabled': printingEnabled,
        'auto_print': autoPrint,
        'auto_print_online_orders': autoPrintOnlineOrders,
        'scan_to_print': scanToPrint,
        'auto_print_z_report': autoPrintZReport,
        'open_drawer_on_cash': openDrawerOnCash,
        'scanner_hid_enabled': scannerHidEnabled,
        'scanner_beep': scannerBeep,
        'scale_enabled': scaleEnabled,
        'scale_prefix': scalePrefix,
        'scale_baud_rate': scaleBaudRate,
        'scale_parity': scaleParity,
        'scale_data_bits': scaleDataBits,
        'scale_unit': scaleUnit,
        'sound_enabled': soundEnabled,
        'sound_volume': soundVolume,
        'sound_on_cart_add': soundOnCartAdd,
        'sound_on_payment_success': soundOnPaymentSuccess,
        'sound_on_new_order': soundOnNewOrder,
        'sound_on_error': soundOnError,
      };
}

class PosCalculator {
  /// Exact 1:1 parity with backend `CompleteCashSale.php` & `OrderTaxCalculator.php`:
  ///  - Section 15(3) CGST Act: commercial discounts (manual cashier + auto-applied promo + coupon)
  ///    are distributed proportionally across lines BEFORE GST & Cess.
  ///  - Supports v17 `taxEnabled` (`false` => zero tax & empty breakdown), `taxScope == 'global'`
  ///    with `globalTaxRates` (inclusive extraction + exclusive addition + symmetric CGST == SGST),
  ///    and `taxScope == 'per_product'` (per-line GST + Cess).
  ///  - FLOW-18: Loyalty redemption is applied POST-TAX (never reduces pre-tax GST base).
  ///  - Delivery / shipping fee (`shippingPaise`) is added cleanly to payable total.
  static CartTotals compute({
    required List<PosCartLine> lines,
    required int manualDiscountPaise,
    int promoDiscountPaise = 0,
    required int couponDiscountPaise,
    required int loyaltyDiscountPaise,
    required bool taxInclusive,
    required bool roundToRupee,
    int shippingPaise = 0,
    bool taxEnabled = true,
    String taxScope = 'per_product',
    List<GlobalTaxRate> globalTaxRates = const [],
    int defaultGstBps = 0,
  }) {
    final totalGross = lines.fold<int>(0, (s, l) => s + l.lineTotalPaise);
    final cappedManual = manualDiscountPaise.clamp(0, totalGross);
    final afterManual = (totalGross - cappedManual).clamp(0, totalGross);
    final cappedPromo = promoDiscountPaise.clamp(0, afterManual);
    final afterPromo = (afterManual - cappedPromo).clamp(0, totalGross);
    final cappedCoupon = couponDiscountPaise.clamp(0, afterPromo);
    final commercialDiscount =
        (cappedManual + cappedPromo + cappedCoupon).clamp(0, totalGross);
    final discountedSubtotal = (totalGross - commercialDiscount).clamp(0, totalGross);
    final normalizedScope =
        taxScope.toLowerCase().trim() == 'global' ? 'global' : 'per_product';
    final safeShipping = shippingPaise < 0 ? 0 : shippingPaise;

    if (!taxEnabled) {
      final cappedLoyalty = loyaltyDiscountPaise.clamp(0, discountedSubtotal);
      final rawGrand =
          (discountedSubtotal - cappedLoyalty).clamp(0, discountedSubtotal) +
              safeShipping;
      final roundedGrand =
          roundToRupee ? ((rawGrand + 50) ~/ 100) * 100 : rawGrand;
      final roundOff = roundedGrand - rawGrand;
      return CartTotals(
        subtotalPaise: totalGross,
        manualDiscountPaise: cappedManual,
        promoDiscountPaise: cappedPromo,
        couponDiscountPaise: cappedCoupon,
        loyaltyDiscountPaise: cappedLoyalty,
        taxablePaise: discountedSubtotal,
        taxPaise: 0,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 0,
        cessPaise: 0,
        shippingPaise: safeShipping,
        roundOffPaise: roundOff,
        grandTotalPaise: roundedGrand,
        taxEnabled: false,
        taxScope: normalizedScope,
        taxBreakdown: const [],
      );
    }

    final useGlobalRates =
        normalizedScope == 'global' && globalTaxRates.isNotEmpty;

    var taxableTotal = 0;
    var taxTotal = 0;
    var cgstTotal = 0;
    var sgstTotal = 0;
    var igstTotal = 0;
    var cessTotal = 0;
    var lineRoundOffTotal = 0;
    final aggregatedBreakdown = <String, PosTaxBreakdownLine>{};

    if (lines.isNotEmpty) {
      var remainingDiscount = commercialDiscount;
      final lastIdx = lines.length - 1;
      for (var i = 0; i < lines.length; i++) {
        final line = lines[i];
        final lineGross = line.lineTotalPaise;
        var lineDiscount = 0;
        if (commercialDiscount > 0 && totalGross > 0 && remainingDiscount > 0) {
          if (i == lastIdx) {
            lineDiscount =
                remainingDiscount < lineGross ? remainingDiscount : lineGross;
          } else {
            final share = ((lineGross / totalGross) * commercialDiscount).round();
            final minRem =
                remainingDiscount < lineGross ? remainingDiscount : lineGross;
            lineDiscount = share < minRem ? share : minRem;
          }
          remainingDiscount -= lineDiscount;
        }
        final netGross = (lineGross - lineDiscount).clamp(0, lineGross);

        if (useGlobalRates) {
          final split = _splitGlobalAmount(
            netGross,
            globalTaxRates,
            taxInclusive,
          );
          taxableTotal += split.taxablePaise;
          cgstTotal += split.cgstPaise;
          sgstTotal += split.sgstPaise;
          igstTotal += split.igstPaise;
          cessTotal += split.cessPaise;
          taxTotal += split.cgstPaise + split.sgstPaise + split.igstPaise;
          lineRoundOffTotal += split.roundOffPaise;
          for (final bk in split.breakdown) {
            final key = '${bk.name.toLowerCase()}:${bk.rateBps}:${bk.mode}';
            final existing = aggregatedBreakdown[key];
            if (existing == null) {
              aggregatedBreakdown[key] = bk;
            } else {
              aggregatedBreakdown[key] = PosTaxBreakdownLine(
                name: existing.name,
                rateBps: existing.rateBps,
                amountPaise: existing.amountPaise + bk.amountPaise,
                mode: existing.mode,
              );
            }
          }
        } else {
          final gstBps = line.item.gstBps > 0
              ? line.item.gstBps
              : (line.item.gstBps < 0 ? defaultGstBps.clamp(0, 10000) : 0);
          final cessBps = line.item.cessBps > 0 ? line.item.cessBps : 0;

          int lineTaxable;
          int lineTax;
          int lineCess;
          if (taxInclusive) {
            final combinedBps = gstBps + cessBps;
            if (combinedBps <= 0 || netGross == 0) {
              lineTaxable = netGross;
              lineCess = 0;
              lineTax = 0;
            } else {
              lineTaxable = ((netGross * 10000) / (10000 + combinedBps)).round();
              lineCess =
                  cessBps > 0 ? ((lineTaxable * cessBps) / 10000).round() : 0;
              lineTax = (netGross - lineTaxable - lineCess).clamp(0, netGross);
            }
          } else {
            lineTaxable = netGross;
            lineTax = gstBps > 0 ? ((lineTaxable * gstBps) / 10000).round() : 0;
            lineCess =
                cessBps > 0 ? ((lineTaxable * cessBps) / 10000).round() : 0;
          }

          taxableTotal += lineTaxable;
          taxTotal += lineTax;
          cessTotal += lineCess;
        }
      }
    }

    if (!useGlobalRates) {
      cgstTotal = taxTotal ~/ 2;
      sgstTotal = taxTotal - cgstTotal;
      igstTotal = 0;
    }

    final postTaxTotal =
        taxableTotal + taxTotal + cessTotal + lineRoundOffTotal;
    // FLOW-18: Loyalty points redeem post-tax as a credit (never reduces GST base)
    final cappedLoyalty = loyaltyDiscountPaise.clamp(0, postTaxTotal);
    final rawGrand =
        (postTaxTotal - cappedLoyalty).clamp(0, postTaxTotal) + safeShipping;
    final roundedGrand =
        roundToRupee ? ((rawGrand + 50) ~/ 100) * 100 : rawGrand;
    final roundOff = lineRoundOffTotal + (roundedGrand - rawGrand);

    return CartTotals(
      subtotalPaise: totalGross,
      manualDiscountPaise: cappedManual,
      promoDiscountPaise: cappedPromo,
      couponDiscountPaise: cappedCoupon,
      loyaltyDiscountPaise: cappedLoyalty,
      taxablePaise: taxableTotal,
      taxPaise: taxTotal,
      cgstPaise: cgstTotal,
      sgstPaise: sgstTotal,
      igstPaise: igstTotal,
      cessPaise: cessTotal,
      shippingPaise: safeShipping,
      roundOffPaise: roundOff,
      grandTotalPaise: roundedGrand,
      taxEnabled: true,
      taxScope: normalizedScope,
      taxBreakdown: aggregatedBreakdown.values.toList(),
    );
  }

  static String _classifyGlobalTaxBucket(String name) {
    final lower = name.trim().toLowerCase();
    if (lower.contains('cgst')) return 'cgst';
    if (lower.contains('sgst') || lower.contains('utgst')) return 'sgst';
    if (lower.contains('igst')) return 'igst';
    if (lower.contains('cess')) return 'cess';
    return 'custom';
  }

  static ({
    int taxablePaise,
    int cgstPaise,
    int sgstPaise,
    int igstPaise,
    int cessPaise,
    int roundOffPaise,
  }) _splitSymmetricIntraState(
    int netAmountPaise,
    int gstBps,
    int cessBps,
    bool inclusive,
  ) {
    final safeNet = netAmountPaise < 0 ? 0 : netAmountPaise;
    final safeGstBps = gstBps < 0 ? 0 : gstBps;
    final safeCessBps = cessBps < 0 ? 0 : cessBps;
    if (inclusive) {
      final combinedBps = safeGstBps + safeCessBps;
      int taxable;
      int cess;
      int rawGst;
      if (combinedBps <= 0 || safeNet == 0) {
        taxable = safeNet;
        cess = 0;
        rawGst = 0;
      } else if (safeGstBps == 0) {
        taxable = ((safeNet * 10000) / (10000 + safeCessBps)).round();
        cess = max(0, safeNet - taxable);
        rawGst = 0;
      } else {
        taxable = ((safeNet * 10000) / (10000 + combinedBps)).round();
        cess = safeCessBps > 0
            ? ((taxable * safeCessBps) / 10000).round().clamp(0, safeNet)
            : 0;
        rawGst = max(0, safeNet - taxable - cess);
      }
      int gst;
      if (rawGst.isOdd) {
        final roundedUp = rawGst + 1;
        gst = (roundedUp + cess <= safeNet) ? roundedUp : max(0, rawGst - 1);
        taxable = max(0, safeNet - gst - cess);
      } else {
        gst = rawGst;
      }
      final half = gst ~/ 2;
      return (
        taxablePaise: taxable,
        cgstPaise: half,
        sgstPaise: half,
        igstPaise: 0,
        cessPaise: cess,
        roundOffPaise: 0,
      );
    }

    final taxable = safeNet;
    final rawGst =
        safeGstBps > 0 ? ((taxable * safeGstBps) / 10000).round() : 0;
    final cess =
        safeCessBps > 0 ? ((taxable * safeCessBps) / 10000).round() : 0;
    int cgst;
    int sgst;
    var roundOff = 0;
    if (rawGst.isOdd) {
      final half = (rawGst / 2).round();
      cgst = half;
      sgst = half;
      roundOff = rawGst - (cgst + sgst);
    } else {
      cgst = rawGst ~/ 2;
      sgst = cgst;
    }
    return (
      taxablePaise: taxable,
      cgstPaise: cgst,
      sgstPaise: sgst,
      igstPaise: 0,
      cessPaise: cess,
      roundOffPaise: roundOff,
    );
  }

  static Map<String, int> _allocateByWeights(
    int total,
    Map<String, int> weights,
  ) {
    final result = <String, int>{};
    final positiveKeys = <String>[];
    var weightSum = 0;
    weights.forEach((k, w) {
      final cleanW = w < 0 ? 0 : w;
      result[k] = 0;
      if (cleanW > 0) {
        positiveKeys.add(k);
        weightSum += cleanW;
      }
    });
    if (total <= 0 || weightSum <= 0 || positiveKeys.isEmpty) {
      return result;
    }
    var remaining = total;
    final lastIdx = positiveKeys.length - 1;
    for (var i = 0; i < positiveKeys.length; i++) {
      final key = positiveKeys[i];
      if (i == lastIdx) {
        result[key] = remaining < 0 ? 0 : remaining;
      } else {
        final rawShare = ((total * weights[key]!) / weightSum).round();
        final share = rawShare < 0
            ? 0
            : (rawShare > remaining ? remaining : rawShare);
        result[key] = share;
        remaining -= share;
      }
    }
    return result;
  }

  static ({
    int cgstBps,
    int sgstBps,
    int igstBps,
    int cessBps,
    int customBps,
    int gstBps,
  }) _sumRateBuckets(
    List<({String name, int rateBps, String bucket, String mode})> rows,
  ) {
    var cgstBps = 0;
    var sgstBps = 0;
    var igstBps = 0;
    var cessBps = 0;
    var customBps = 0;
    for (final r in rows) {
      switch (r.bucket) {
        case 'cgst':
          cgstBps += r.rateBps;
          break;
        case 'sgst':
          sgstBps += r.rateBps;
          break;
        case 'igst':
          igstBps += r.rateBps;
          break;
        case 'cess':
          cessBps += r.rateBps;
          break;
        default:
          customBps += r.rateBps;
      }
    }
    return (
      cgstBps: cgstBps,
      sgstBps: sgstBps,
      igstBps: igstBps,
      cessBps: cessBps,
      customBps: customBps,
      gstBps: cgstBps + sgstBps + igstBps + customBps,
    );
  }

  static List<PosTaxBreakdownLine> _buildGroupBreakdown(
    List<({String name, int rateBps, String bucket, String mode})> rows,
    int cgstPaise,
    int sgstPaise,
    int igstPaise,
    int cessPaise,
    String mode,
  ) {
    final breakdown = <PosTaxBreakdownLine>[];
    final cessRows = <({String name, int rateBps, String bucket, String mode})>[];
    final nonCessRows =
        <({String name, int rateBps, String bucket, String mode})>[];

    for (final r in rows) {
      if (r.bucket == 'cess') {
        cessRows.add(r);
      } else {
        nonCessRows.add(r);
      }
    }

    if (nonCessRows.isNotEmpty) {
      final igstRows =
          nonCessRows.where((r) => r.bucket == 'igst').toList();
      final intraRows =
          nonCessRows.where((r) => r.bucket != 'igst').toList();

      if (intraRows.isNotEmpty) {
        final hasCustom = intraRows.any((r) => r.bucket == 'custom');
        if (!hasCustom) {
          final cgstRows =
              intraRows.where((r) => r.bucket == 'cgst').toList();
          final sgstRows =
              intraRows.where((r) => r.bucket == 'sgst').toList();

          final cgstWeights = <String, int>{
            for (var i = 0; i < cgstRows.length; i++) '$i': cgstRows[i].rateBps,
          };
          final cgstAlloc = _allocateByWeights(cgstPaise, cgstWeights);
          var cgstCursor = 0;

          final sgstWeights = <String, int>{
            for (var i = 0; i < sgstRows.length; i++) '$i': sgstRows[i].rateBps,
          };
          final sgstAlloc = _allocateByWeights(sgstPaise, sgstWeights);
          var sgstCursor = 0;

          for (final r in intraRows) {
            final int amt;
            if (r.bucket == 'cgst') {
              amt = cgstAlloc['${cgstCursor++}'] ?? 0;
            } else {
              amt = sgstAlloc['${sgstCursor++}'] ?? 0;
            }
            breakdown.add(PosTaxBreakdownLine(
              name: r.name,
              rateBps: r.rateBps,
              amountPaise: amt,
              mode: mode,
            ));
          }
        } else {
          final weights = <String, int>{
            for (var i = 0; i < intraRows.length; i++) '$i': intraRows[i].rateBps,
          };
          final alloc = _allocateByWeights(cgstPaise + sgstPaise, weights);
          for (var i = 0; i < intraRows.length; i++) {
            final r = intraRows[i];
            breakdown.add(PosTaxBreakdownLine(
              name: r.name,
              rateBps: r.rateBps,
              amountPaise: alloc['$i'] ?? 0,
              mode: mode,
            ));
          }
        }
      }

      if (igstRows.isNotEmpty) {
        final weights = <String, int>{
          for (var i = 0; i < igstRows.length; i++) '$i': igstRows[i].rateBps,
        };
        final alloc = _allocateByWeights(igstPaise, weights);
        for (var i = 0; i < igstRows.length; i++) {
          final r = igstRows[i];
          breakdown.add(PosTaxBreakdownLine(
            name: r.name,
            rateBps: r.rateBps,
            amountPaise: alloc['$i'] ?? 0,
            mode: mode,
          ));
        }
      }
    }

    if (cessRows.isNotEmpty) {
      final weights = <String, int>{
        for (var i = 0; i < cessRows.length; i++) '$i': cessRows[i].rateBps,
      };
      final alloc = _allocateByWeights(cessPaise, weights);
      for (var i = 0; i < cessRows.length; i++) {
        final r = cessRows[i];
        breakdown.add(PosTaxBreakdownLine(
          name: r.name,
          rateBps: r.rateBps,
          amountPaise: alloc['$i'] ?? 0,
          mode: mode,
        ));
      }
    }

    return breakdown;
  }

  static ({
    int taxablePaise,
    int cgstPaise,
    int sgstPaise,
    int igstPaise,
    int cessPaise,
    int roundOffPaise,
    List<PosTaxBreakdownLine> breakdown,
  }) _splitGlobalAmount(
    int netAmountPaise,
    List<GlobalTaxRate> globalRates,
    bool storeInclusive,
  ) {
    final safeNet = netAmountPaise < 0 ? 0 : netAmountPaise;
    final incRows =
        <({String name, int rateBps, String bucket, String mode})>[];
    final excRows =
        <({String name, int rateBps, String bucket, String mode})>[];

    for (final row in globalRates) {
      final rowInclusive = row.isInherit
          ? storeInclusive
          : row.isIncluded;
      final entry = (
        name: row.name,
        rateBps: row.rateBps.clamp(0, 10000),
        bucket: _classifyGlobalTaxBucket(row.name),
        mode: rowInclusive ? 'inclusive' : 'exclusive',
      );
      if (rowInclusive) {
        incRows.add(entry);
      } else {
        excRows.add(entry);
      }
    }

    var taxable = safeNet;
    var incCgst = 0;
    var incSgst = 0;
    var incIgst = 0;
    var incCess = 0;
    var incBreakdown = const <PosTaxBreakdownLine>[];

    if (incRows.isNotEmpty && safeNet > 0) {
      final incBuckets = _sumRateBuckets(incRows);
      final incTotalBps = incBuckets.gstBps + incBuckets.cessBps;
      final isSymmetric = incBuckets.igstBps == 0 &&
          incBuckets.cgstBps == incBuckets.sgstBps;

      if (incTotalBps > 0) {
        if (isSymmetric) {
          final s = _splitSymmetricIntraState(
            safeNet,
            incBuckets.gstBps,
            incBuckets.cessBps,
            true,
          );
          taxable = s.taxablePaise;
          incCgst = s.cgstPaise;
          incSgst = s.sgstPaise;
          incIgst = s.igstPaise;
          incCess = s.cessPaise;
        } else {
          final totalIncTax =
              ((safeNet * incTotalBps) / (10000 + incTotalBps)).round();
          taxable = max(0, safeNet - totalIncTax);
          final alloc = _allocateByWeights(totalIncTax, {
            'cgst': incBuckets.cgstBps * 2 + incBuckets.customBps,
            'sgst': incBuckets.sgstBps * 2 + incBuckets.customBps,
            'igst': incBuckets.igstBps * 2,
            'cess': incBuckets.cessBps * 2,
          });
          incCgst = alloc['cgst'] ?? 0;
          incSgst = alloc['sgst'] ?? 0;
          incIgst = alloc['igst'] ?? 0;
          incCess = alloc['cess'] ?? 0;
        }
      }
      incBreakdown = _buildGroupBreakdown(
        incRows,
        incCgst,
        incSgst,
        incIgst,
        incCess,
        'inclusive',
      );
    }

    var excCgst = 0;
    var excSgst = 0;
    var excIgst = 0;
    var excCess = 0;
    var excRoundOff = 0;
    var excBreakdown = const <PosTaxBreakdownLine>[];

    if (excRows.isNotEmpty && taxable > 0) {
      final excBuckets = _sumRateBuckets(excRows);
      final excTotalBps = excBuckets.gstBps + excBuckets.cessBps;
      final isSymmetric = excBuckets.igstBps == 0 &&
          excBuckets.cgstBps == excBuckets.sgstBps;

      if (excTotalBps > 0) {
        if (isSymmetric) {
          final s = _splitSymmetricIntraState(
            taxable,
            excBuckets.gstBps,
            excBuckets.cessBps,
            false,
          );
          excCgst = s.cgstPaise;
          excSgst = s.sgstPaise;
          excIgst = s.igstPaise;
          excCess = s.cessPaise;
          excRoundOff = s.roundOffPaise;
        } else {
          final customRaw = excBuckets.customBps > 0
              ? ((taxable * excBuckets.customBps) / 10000).round()
              : 0;
          final customHalf = customRaw ~/ 2;
          final customRem = customRaw - (customHalf * 2);
          excCgst = (excBuckets.cgstBps > 0
                  ? ((taxable * excBuckets.cgstBps) / 10000).round()
                  : 0) +
              customHalf;
          excSgst = (excBuckets.sgstBps > 0
                  ? ((taxable * excBuckets.sgstBps) / 10000).round()
                  : 0) +
              customHalf +
              customRem;
          excIgst = excBuckets.igstBps > 0
              ? ((taxable * excBuckets.igstBps) / 10000).round()
              : 0;
          excCess = excBuckets.cessBps > 0
              ? ((taxable * excBuckets.cessBps) / 10000).round()
              : 0;
        }
      }
      excBreakdown = _buildGroupBreakdown(
        excRows,
        excCgst,
        excSgst,
        excIgst,
        excCess,
        'exclusive',
      );
    }

    return (
      taxablePaise: taxable,
      cgstPaise: incCgst + excCgst,
      sgstPaise: incSgst + excSgst,
      igstPaise: incIgst + excIgst,
      cessPaise: incCess + excCess,
      roundOffPaise: excRoundOff,
      breakdown: [...incBreakdown, ...excBreakdown],
    );
  }
}

/// Pure, unit-testable builder for `POST /api/v1/stores/{store}/sales` payloads.
///
/// Guarantees ZERO double-discount leaks:
///  - `discount_paise` carries ONLY `totals.manualDiscountPaise` (manual cashier discount),
///    NEVER adding `promoDiscountPaise`, `couponDiscountPaise`, or `loyaltyDiscountPaise`,
///    because backend `CompleteCashSale` computes auto-promotions, `coupon_code`, and `loyalty_points` itself.
///  - `shipping_paise` is wired cleanly from cart totals.
///  - No restaurant `tip_paise` is ever sent.
class PosSalePayloadBuilder {
  static Map<String, dynamic> build({
    required String clientUuid,
    required String provisionalNumber,
    required String rungUpAtIso,
    required int cashTenderPaise,
    required CartTotals totals,
    required List<PosCartLine> lines,
    required List<Map<String, dynamic>> payments,
    String? terminalId,
    String? customerId,
    PosAppliedCoupon? appliedCoupon,
    int loyaltyPointsApplied = 0,
    String? manualDiscountReason,
  }) {
    final manualDiscount = totals.manualDiscountPaise;
    final reason = (manualDiscountReason != null && manualDiscountReason.trim().isNotEmpty)
        ? manualDiscountReason.trim()
        : 'Counter discount';

    return <String, dynamic>{
      'client_uuid': clientUuid,
      'provisional_number': provisionalNumber,
      'rung_up_at': rungUpAtIso,
      'cash_tender_paise': cashTenderPaise,
      'discount_paise': manualDiscount,
      if (manualDiscount > 0) 'discount_reason': reason,
      'shipping_paise': totals.shippingPaise,
      if (terminalId != null && terminalId.isNotEmpty) 'terminal_id': terminalId,
      if (customerId != null && customerId.isNotEmpty) 'customer_id': customerId,
      if (appliedCoupon != null) 'coupon_code': appliedCoupon.code,
      if (loyaltyPointsApplied > 0) 'loyalty_points': loyaltyPointsApplied,
      'lines': lines.map((l) => l.toSaleLinePayload()).toList(),
      'payments': payments,
    };
  }
}

class PosNotificationItem {
  final String id;
  final String channel;
  final String template;
  final String status;
  final String? referenceId;
  final String detail;
  final String createdAt;

  const PosNotificationItem({
    required this.id,
    required this.channel,
    required this.template,
    required this.status,
    this.referenceId,
    required this.detail,
    required this.createdAt,
  });

  factory PosNotificationItem.fromJson(Map<String, dynamic> j) => PosNotificationItem(
        id: (j['id'] ?? '').toString(),
        channel: (j['channel'] ?? 'system').toString(),
        template: (j['template'] ?? 'Notification').toString(),
        status: (j['status'] ?? 'sent').toString(),
        referenceId: j['reference_id']?.toString(),
        detail: (j['detail'] ?? j['message'] ?? '').toString(),
        createdAt: (j['created_at'] ?? '').toString(),
      );
}

enum PosThemePreference { light, dark, system }

enum PosCategoryLayout { left, top }

enum PosProductCardStyle {
  images,
  colorCards,
  compactColorCards,
  categoryImagesColorCards,
}

class PosAppearanceConfig {
  final PosThemePreference themePreference;
  final PosCategoryLayout categoryLayout;
  final PosProductCardStyle productCardStyle;

  const PosAppearanceConfig({
    this.themePreference = PosThemePreference.light,
    this.categoryLayout = PosCategoryLayout.left,
    this.productCardStyle = PosProductCardStyle.images,
  });

  ThemeMode get themeMode => switch (themePreference) {
        PosThemePreference.light => ThemeMode.light,
        PosThemePreference.dark => ThemeMode.dark,
        PosThemePreference.system => ThemeMode.system,
      };

  PosAppearanceConfig copyWith({
    PosThemePreference? themePreference,
    PosCategoryLayout? categoryLayout,
    PosProductCardStyle? productCardStyle,
  }) =>
      PosAppearanceConfig(
        themePreference: themePreference ?? this.themePreference,
        categoryLayout: categoryLayout ?? this.categoryLayout,
        productCardStyle: productCardStyle ?? this.productCardStyle,
      );

  Map<String, dynamic> toJson() => {
        'theme_preference': themePreference.name,
        'category_layout': categoryLayout.name,
        'product_card_style': productCardStyle.name,
      };

  factory PosAppearanceConfig.fromJson(Map<String, dynamic> j) {
    final themeRaw = (j['theme_preference'] ?? 'light').toString();
    final catRaw = (j['category_layout'] ?? 'left').toString();
    final cardRaw = (j['product_card_style'] ?? 'images').toString();
    return PosAppearanceConfig(
      themePreference: PosThemePreference.values.firstWhere(
        (e) => e.name == themeRaw,
        orElse: () => PosThemePreference.light,
      ),
      categoryLayout: PosCategoryLayout.values.firstWhere(
        (e) => e.name == catRaw,
        orElse: () => PosCategoryLayout.left,
      ),
      productCardStyle: PosProductCardStyle.values.firstWhere(
        (e) => e.name == cardRaw,
        orElse: () => PosProductCardStyle.images,
      ),
    );
  }
}

class PosAppearanceStore {
  static const String _prefKey = 'selfx_pos_appearance_v1';

  static Future<PosAppearanceConfig> load({bool legacyDarkFallback = false}) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = prefs.getString(_prefKey);
      if (raw != null && raw.isNotEmpty) {
        return PosAppearanceConfig.fromJson(
          Map<String, dynamic>.from(jsonDecode(raw) as Map),
        );
      }
      return PosAppearanceConfig(
        themePreference:
            legacyDarkFallback ? PosThemePreference.dark : PosThemePreference.light,
      );
    } catch (_) {
      return const PosAppearanceConfig();
    }
  }

  static Future<void> save(PosAppearanceConfig config) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_prefKey, jsonEncode(config.toJson()));
  }
}

class PosSecurityConfig {
  static const String _pbkdf2Scheme = 'pbkdf2_sha256';
  static const int _pbkdf2Iterations = 25000;
  static const int _saltLengthBytes = 16;
  static const int _derivedKeyBytes = 32;

  final bool autoLockEnabled;
  final int autoLockMinutes;
  final bool hasPin;
  final String? localPinHash;

  const PosSecurityConfig({
    this.autoLockEnabled = false,
    this.autoLockMinutes = 5,
    this.hasPin = false,
    this.localPinHash,
  });

  /// Derives a salted PBKDF2-HMAC-SHA256 hash (`pbkdf2_sha256$<iter>$<saltHex>$<dkHex>`)
  /// so offline 4-digit register PINs cannot be brute-forced via rainbow tables (`F-36`).
  static String hashPin(String pin, {List<int>? saltOverride, int iterations = _pbkdf2Iterations}) {
    final clean = pin.trim();
    final salt = saltOverride != null
        ? Uint8List.fromList(saltOverride)
        : _randomBytes(_saltLengthBytes);
    final dk = _pbkdf2HmacSha256(
      utf8.encode(clean),
      salt,
      iterations,
      _derivedKeyBytes,
    );
    return '$_pbkdf2Scheme\$$iterations\$${_bytesToHex(salt)}\$${_bytesToHex(dk)}';
  }

  static String _legacyUnsaltedHash(String pin) =>
      sha256.convert(utf8.encode('selfx_pos_pin_v1:${pin.trim()}')).toString();

  static Uint8List _randomBytes(int count) {
    final rng = Random.secure();
    return Uint8List.fromList(List<int>.generate(count, (_) => rng.nextInt(256)));
  }

  static Uint8List _pbkdf2HmacSha256(
    List<int> password,
    List<int> salt,
    int iterations,
    int keyLength,
  ) {
    final hmac = Hmac(sha256, password);
    final out = Uint8List(keyLength);
    final blocks = (keyLength + 31) ~/ 32;
    var offset = 0;

    for (var block = 1; block <= blocks; block++) {
      final saltWithIndex = Uint8List(salt.length + 4);
      saltWithIndex.setAll(0, salt);
      saltWithIndex[salt.length] = (block >> 24) & 0xff;
      saltWithIndex[salt.length + 1] = (block >> 16) & 0xff;
      saltWithIndex[salt.length + 2] = (block >> 8) & 0xff;
      saltWithIndex[salt.length + 3] = block & 0xff;

      var u = hmac.convert(saltWithIndex).bytes;
      final t = Uint8List.fromList(u);
      for (var i = 1; i < iterations; i++) {
        u = hmac.convert(u).bytes;
        for (var j = 0; j < t.length; j++) {
          t[j] ^= u[j];
        }
      }
      final toCopy = (keyLength - offset).clamp(0, t.length);
      out.setRange(offset, offset + toCopy, t);
      offset += toCopy;
    }
    return out;
  }

  static String _bytesToHex(List<int> bytes) {
    final buf = StringBuffer();
    for (final b in bytes) {
      buf.write(b.toRadixString(16).padLeft(2, '0'));
    }
    return buf.toString();
  }

  static Uint8List? _hexToBytes(String hex) {
    if (hex.isEmpty || hex.length.isOdd) return null;
    final out = Uint8List(hex.length ~/ 2);
    for (var i = 0; i < out.length; i++) {
      final byte = int.tryParse(hex.substring(i * 2, i * 2 + 2), radix: 16);
      if (byte == null) return null;
      out[i] = byte;
    }
    return out;
  }

  static bool _constantTimeEquals(List<int> a, List<int> b) {
    if (a.length != b.length) return false;
    var diff = 0;
    for (var i = 0; i < a.length; i++) {
      diff |= a[i] ^ b[i];
    }
    return diff == 0;
  }

  bool matchesLocalPin(String pin) {
    final stored = localPinHash;
    if (stored == null || stored.isEmpty) return false;
    final clean = pin.trim();
    if (stored.startsWith('$_pbkdf2Scheme\$')) {
      final parts = stored.split('\$');
      if (parts.length != 4) return false;
      final iter = int.tryParse(parts[1]);
      final salt = _hexToBytes(parts[2]);
      final expected = _hexToBytes(parts[3]);
      if (iter == null || iter < 1 || salt == null || expected == null || expected.isEmpty) {
        return false;
      }
      final derived = _pbkdf2HmacSha256(
        utf8.encode(clean),
        salt,
        iter,
        expected.length,
      );
      return _constantTimeEquals(derived, expected);
    }
    // Backward compatibility with legacy v1 hash until operator updates PIN.
    return _constantTimeEquals(
      utf8.encode(_legacyUnsaltedHash(clean)),
      utf8.encode(stored),
    );
  }

  PosSecurityConfig copyWith({
    bool? autoLockEnabled,
    int? autoLockMinutes,
    bool? hasPin,
    String? localPinHash,
  }) =>
      PosSecurityConfig(
        autoLockEnabled: autoLockEnabled ?? this.autoLockEnabled,
        autoLockMinutes: (autoLockMinutes ?? this.autoLockMinutes).clamp(1, 120),
        hasPin: hasPin ?? this.hasPin,
        localPinHash: localPinHash ?? this.localPinHash,
      );

  Map<String, dynamic> toJson() => {
        'auto_lock_enabled': autoLockEnabled,
        'auto_lock_minutes': autoLockMinutes,
        'has_pin': hasPin,
        'local_pin_hash': localPinHash,
      };

  factory PosSecurityConfig.fromJson(Map<String, dynamic> j) => PosSecurityConfig(
        autoLockEnabled: _toBool(j['auto_lock_enabled'] ?? j['autoLockEnabled']),
        autoLockMinutes: _toInt(
          j['auto_lock_minutes'] ?? j['autoLockMinutes'],
          fallback: 5,
        ).clamp(1, 120),
        hasPin: _toBool(j['has_pin'] ?? j['hasPin']),
        localPinHash: j['local_pin_hash']?.toString(),
      );
}

class PosSecurityStore {
  static String _keyFor(String storeId, String? terminalId) =>
      'selfx_pos_security_v1:$storeId:${terminalId ?? 'default'}';

  static String _hardLockKeyFor(String storeId, String? terminalId) =>
      'selfx_pos_hard_locked_v1:$storeId:${terminalId ?? 'default'}';

  static Future<PosSecurityConfig> load(String storeId, String? terminalId) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = prefs.getString(_keyFor(storeId, terminalId));
      if (raw != null && raw.isNotEmpty) {
        return PosSecurityConfig.fromJson(
          Map<String, dynamic>.from(jsonDecode(raw) as Map),
        );
      }
    } catch (_) {}
    return const PosSecurityConfig();
  }

  static Future<void> save(
    String storeId,
    String? terminalId,
    PosSecurityConfig config,
  ) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_keyFor(storeId, terminalId), jsonEncode(config.toJson()));
  }

  /// Persists register Hard Lock across app restarts so killing & relaunching
  /// the app cannot bypass the PIN lock (`F-36`).
  static Future<bool> isHardLocked(String storeId, String? terminalId) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      return prefs.getBool(_hardLockKeyFor(storeId, terminalId)) ?? false;
    } catch (_) {
      return false;
    }
  }

  static Future<void> setHardLocked(
    String storeId,
    String? terminalId,
    bool locked,
  ) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      if (locked) {
        await prefs.setBool(_hardLockKeyFor(storeId, terminalId), true);
      } else {
        await prefs.remove(_hardLockKeyFor(storeId, terminalId));
      }
    } catch (_) {}
  }

  static Future<void> clearAllForRegister(String storeId, String? terminalId) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.remove(_hardLockKeyFor(storeId, terminalId));
    } catch (_) {}
  }
}

int _toInt(dynamic v, {int fallback = 0}) {
  if (v == null) return fallback;
  if (v is int) return v;
  if (v is num) return v.round();
  return int.tryParse(v.toString()) ?? double.tryParse(v.toString())?.round() ?? fallback;
}

double _toDouble(dynamic v, {double fallback = 0}) {
  if (v == null) return fallback;
  if (v is double) return v;
  if (v is num) return v.toDouble();
  return double.tryParse(v.toString()) ?? fallback;
}

double? _toNullableDouble(dynamic v) {
  if (v == null) return null;
  if (v is double) return v;
  if (v is num) return v.toDouble();
  final s = v.toString().trim();
  if (s.isEmpty) return null;
  return double.tryParse(s);
}

bool _toBool(dynamic v, {bool fallback = false}) {
  if (v == null) return fallback;
  if (v is bool) return v;
  if (v is num) return v != 0;
  final s = v.toString().toLowerCase().trim();
  if (s == 'true' || s == '1' || s == 'yes') return true;
  if (s == 'false' || s == '0' || s == 'no') return false;
  return fallback;
}
