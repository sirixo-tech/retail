import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/theme.dart';

/// All 14 Web Console Inventory & Procurement modules integrated into the POS Inventory Hub.
enum PosInventoryModule {
  // 1. Stock & Control
  dashboard,
  stockLevels,
  stockMovements,
  cycleCounts,
  expiryBatches,
  // 2. Transfers & Fulfillment
  stockTransfers,
  warehouses,
  binsPutaway,
  // 3. Procurement & Suppliers
  purchaseOrders,
  damagesReturns,
  suppliers,
  // 4. Setup & Analytics
  inventoryItems,
  openingStock,
  inventoryAnalytics,
}

class PosInventoryModuleDef {
  final PosInventoryModule module;
  final String group;
  final String title;
  final String shortTitle;
  final String subtitle;
  final IconData icon;
  final Color accent;
  final List<String> requiredAnyPermissions;
  final bool supportsAllLocations;

  const PosInventoryModuleDef({
    required this.module,
    required this.group,
    required this.title,
    required this.shortTitle,
    required this.subtitle,
    required this.icon,
    required this.accent,
    required this.requiredAnyPermissions,
    this.supportsAllLocations = false,
  });
}

const List<PosInventoryModuleDef> kAllInventoryModules = [
  // Group 1: Stock & Control
  PosInventoryModuleDef(
    module: PosInventoryModule.dashboard,
    group: 'Stock & Control',
    title: 'Inventory Dashboard',
    shortTitle: 'Dashboard',
    subtitle: 'Stock KPIs, low/out-of-stock alerts, recent movements & 1-click reorder POs',
    icon: Icons.dashboard_rounded,
    accent: PosTheme.accentViolet,
    requiredAnyPermissions: [
      'inventory.view',
      'inventory.adjust',
      'purchases.view',
      'warehouse.manage',
    ],
  ),
  PosInventoryModuleDef(
    module: PosInventoryModule.stockLevels,
    group: 'Stock & Control',
    title: 'Stock Levels & Adjustments',
    shortTitle: 'Stock Levels',
    subtitle: 'Live on-hand, reorder levels & Waste / Count / Manual Receive adjustments',
    icon: Icons.inventory_2_rounded,
    accent: PosTheme.accent,
    requiredAnyPermissions: [
      'inventory.view',
      'inventory.adjust',
      'inventory.manual_receive',
    ],
  ),
  PosInventoryModuleDef(
    module: PosInventoryModule.stockMovements,
    group: 'Stock & Control',
    title: 'Stock Movements Ledger',
    shortTitle: 'Stock Movements',
    subtitle: 'Immutable tenant-wide ledger across sales, purchases, transfers & counts',
    icon: Icons.swap_vert_rounded,
    accent: PosTheme.sky,
    requiredAnyPermissions: [
      'inventory.view',
      'inventory.adjust',
      'warehouse.manage',
    ],
    supportsAllLocations: true,
  ),
  PosInventoryModuleDef(
    module: PosInventoryModule.cycleCounts,
    group: 'Stock & Control',
    title: 'Cycle Counts',
    shortTitle: 'Cycle Counts',
    subtitle: 'Barcode-first physical stocktakes with live expected vs counted variance',
    icon: Icons.fact_check_rounded,
    accent: PosTheme.emerald,
    requiredAnyPermissions: [
      'inventory.view',
      'inventory.adjust',
      'warehouse.manage',
    ],
  ),
  PosInventoryModuleDef(
    module: PosInventoryModule.expiryBatches,
    group: 'Stock & Control',
    title: 'Expiry & FEFO Batches',
    shortTitle: 'Expiry / FEFO',
    subtitle: 'Batch expiry buckets, shelf-life calc, write-off, recall & near-expiry markdowns',
    icon: Icons.event_busy_rounded,
    accent: PosTheme.rose,
    requiredAnyPermissions: [
      'inventory.view',
      'inventory.adjust',
      'purchases.view',
    ],
  ),

  // Group 2: Transfers & Fulfillment
  PosInventoryModuleDef(
    module: PosInventoryModule.stockTransfers,
    group: 'Transfers & Fulfillment',
    title: 'Stock Transfers',
    shortTitle: 'Stock Transfers',
    subtitle: '6-stage inter-location transfers, fleet dispatch, receive, Challan PDF & E-Way Bill',
    icon: Icons.local_shipping_rounded,
    accent: PosTheme.amber,
    requiredAnyPermissions: [
      'inventory.transfer',
      'inventory.adjust',
      'warehouse.manage',
      'inventory.view',
    ],
    supportsAllLocations: true,
  ),
  PosInventoryModuleDef(
    module: PosInventoryModule.warehouses,
    group: 'Transfers & Fulfillment',
    title: 'Warehouses & Hubs',
    shortTitle: 'Warehouses',
    subtitle: 'Warehouses, in-store hubs, departments, category routing, quick restock & checklists',
    icon: Icons.warehouse_rounded,
    accent: PosTheme.accentPurple,
    requiredAnyPermissions: [
      'warehouse.manage',
    ],
    supportsAllLocations: true,
  ),
  PosInventoryModuleDef(
    module: PosInventoryModule.binsPutaway,
    group: 'Transfers & Fulfillment',
    title: 'Bins, Racks & Put-Away',
    shortTitle: 'Bins & Put-Away',
    subtitle: 'Zone/aisle/rack/bin storage locations & barcode-scanned put-away execution',
    icon: Icons.grid_view_rounded,
    accent: PosTheme.sky,
    requiredAnyPermissions: [
      'warehouse.bins',
      'warehouse.putaway',
      'warehouse.manage',
    ],
  ),

  // Group 3: Procurement & Suppliers
  PosInventoryModuleDef(
    module: PosInventoryModule.purchaseOrders,
    group: 'Procurement & Suppliers',
    title: 'Purchase Orders & GRN',
    shortTitle: 'Purchase Orders',
    subtitle: 'Create/edit POs, supplier notify, GRN & QR-scan receive, PDFs & 3-way invoices',
    icon: Icons.receipt_long_rounded,
    accent: PosTheme.accentViolet,
    requiredAnyPermissions: [
      'purchases.view',
      'purchases.create_grn',
      'purchases.manage',
    ],
    supportsAllLocations: true,
  ),
  PosInventoryModuleDef(
    module: PosInventoryModule.damagesReturns,
    group: 'Procurement & Suppliers',
    title: 'Damages & Supplier Returns',
    shortTitle: 'Damages & Returns',
    subtitle: 'Track supplier returns, replacements & internal spoilage write-offs',
    icon: Icons.assignment_return_rounded,
    accent: PosTheme.orange,
    requiredAnyPermissions: [
      'purchases.view',
      'purchases.manage',
      'warehouse.manage',
    ],
    supportsAllLocations: true,
  ),
  PosInventoryModuleDef(
    module: PosInventoryModule.suppliers,
    group: 'Procurement & Suppliers',
    title: 'Suppliers Directory',
    shortTitle: 'Suppliers',
    subtitle: 'Vendor profiles, GSTIN/bank KYC, product mappings & bank payouts',
    icon: Icons.handshake_rounded,
    accent: PosTheme.emerald,
    requiredAnyPermissions: [
      'purchases.view',
      'purchases.manage',
    ],
    supportsAllLocations: true,
  ),

  // Group 4: Setup & Analytics
  PosInventoryModuleDef(
    module: PosInventoryModule.inventoryItems,
    group: 'Setup & Analytics',
    title: 'Inventory Items & Meta',
    shortTitle: 'Inventory Items',
    subtitle: 'Per-location SKU assignment, reorder/max-stock/supplier metadata & activity log',
    icon: Icons.tune_rounded,
    accent: PosTheme.accent,
    requiredAnyPermissions: [
      'inventory.view',
      'inventory.adjust',
      'warehouse.manage',
      'inventory.opening_stock',
    ],
  ),
  PosInventoryModuleDef(
    module: PosInventoryModule.openingStock,
    group: 'Setup & Analytics',
    title: 'Opening Stock & Bulk Import',
    shortTitle: 'Opening Stock',
    subtitle: 'Per-location opening balances & Excel/CSV dry-run import, commit & reversal',
    icon: Icons.upload_file_rounded,
    accent: PosTheme.amber,
    requiredAnyPermissions: [
      'inventory.opening_stock',
      'opening_stock.import',
      'inventory.adjust',
    ],
  ),
  PosInventoryModuleDef(
    module: PosInventoryModule.inventoryAnalytics,
    group: 'Setup & Analytics',
    title: 'Inventory Analytics (7 Tabs)',
    shortTitle: 'Analytics',
    subtitle: 'Stock Value, Usage, Turnover, Forecast, COGS & Margin, Waste & Purchasing',
    icon: Icons.bar_chart_rounded,
    accent: PosTheme.accentViolet,
    requiredAnyPermissions: [
      'inventory.view',
      'purchases.view',
      'reports.view',
    ],
    supportsAllLocations: true,
  ),
];

/// Strictly enforces RBAC across all 14 Inventory & Procurement modules.
List<PosInventoryModuleDef> allowedInventoryModulesFor(
  PosUser user, {
  Map<String, bool>? businessFeatures,
}) {
  return kAllInventoryModules.where((def) {
    if (user.isOwner || user.permissions.contains('*')) return true;
    return user.canAny(def.requiredAnyPermissions);
  }).toList();
}

// ==================== SAFE PARSING & FORMATTING HELPERS ====================

int invInt(dynamic v) {
  if (v == null) return 0;
  if (v is int) return v;
  if (v is num) return v.round();
  return double.tryParse(v.toString().trim())?.round() ?? 0;
}

double invDouble(dynamic v) {
  if (v == null) return 0.0;
  if (v is num) return v.toDouble();
  return double.tryParse(v.toString().trim()) ?? 0.0;
}

String invStr(dynamic v, {String fallback = '—'}) {
  final s = v?.toString().trim() ?? '';
  return s.isEmpty ? fallback : s;
}

Map<String, dynamic> invMap(dynamic raw) {
  if (raw is Map) return Map<String, dynamic>.from(raw);
  return const {};
}

List<Map<String, dynamic>> invList(dynamic raw) {
  if (raw is! List) return const [];
  return raw.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
}

int invPaiseFromRupees(String raw) {
  final cleaned = raw.trim().replaceAll(',', '').replaceAll('₹', '');
  final v = double.tryParse(cleaned);
  if (v == null || v.isNaN || v.isInfinite || v < 0) return 0;
  return (v * 100).round();
}

String invRupeesFromPaise(int paise) {
  if (paise == 0) return '';
  return (paise / 100.0).toStringAsFixed(2);
}

String invFormatDateTime(dynamic raw) {
  if (raw == null) return '—';
  final dt = parseServerDateTime(raw);
  if (dt == null) return invStr(raw);
  return DateFormat('dd MMM yyyy, hh:mm a').format(dt);
}

String invFormatDate(dynamic raw) {
  if (raw == null) return '—';
  final dt = parseServerDateTime(raw);
  if (dt == null) return invStr(raw);
  return DateFormat('dd MMM yyyy').format(dt);
}

String invIsoToday() => DateFormat('yyyy-MM-dd').format(DateTime.now());

/// Computes expiry date ISO (`YYYY-MM-DD`) from manufacturing date + shelf-life value & unit.
String? invComputeExpiryIso(
  String? mfgIso,
  num? shelfLifeValue,
  String? shelfLifeUnit,
) {
  if (mfgIso == null || mfgIso.trim().length < 10) return null;
  if (shelfLifeValue == null || shelfLifeValue <= 0) return null;
  final parsed = DateTime.tryParse(mfgIso.trim().substring(0, 10));
  if (parsed == null) return null;
  final v = shelfLifeValue.round();
  final u = (shelfLifeUnit ?? 'days').toLowerCase().trim();
  final DateTime exp;
  if (u == 'years' || u == 'year') {
    exp = DateTime(parsed.year + v, parsed.month, parsed.day);
  } else if (u == 'months' || u == 'month') {
    exp = DateTime(parsed.year, parsed.month + v, parsed.day);
  } else if (u == 'weeks' || u == 'week') {
    exp = parsed.add(Duration(days: v * 7));
  } else {
    exp = parsed.add(Duration(days: v));
  }
  return DateFormat('yyyy-MM-dd').format(exp);
}

/// Computes expiry bucket (`expired`, `critical_7d`, `warning_30d`, `upcoming_90d`, `healthy`, `recalled`).
({int? days, String bucket}) invExpiryBucket({
  String? expiryDate,
  dynamic backendDays,
  String? status,
}) {
  final st = (status ?? '').toLowerCase().trim();
  if (st == 'recalled') {
    final d = backendDays is num ? backendDays.round() : null;
    return (days: d, bucket: 'recalled');
  }
  int? days;
  if (backendDays is num) {
    days = backendDays.round();
  } else if (expiryDate != null && expiryDate.trim().isNotEmpty) {
    final dt = parseServerDateTime(expiryDate);
    if (dt != null) {
      final now = DateTime.now();
      final today = DateTime(now.year, now.month, now.day);
      final expDay = DateTime(dt.year, dt.month, dt.day);
      days = expDay.difference(today).inDays;
    }
  }
  if (days == null) return (days: null, bucket: 'healthy');
  if (days < 0) return (days: days, bucket: 'expired');
  if (days <= 7) return (days: days, bucket: 'critical_7d');
  if (days <= 30) return (days: days, bucket: 'warning_30d');
  if (days <= 90) return (days: days, bucket: 'upcoming_90d');
  return (days: days, bucket: 'healthy');
}
