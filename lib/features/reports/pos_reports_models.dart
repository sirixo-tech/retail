import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/theme.dart';

/// All 18+ Web Console report views available in the SelfX POS Reports Hub.
enum PosReportKind {
  // Sales & POS
  sales,
  posSales,
  posThermal,
  // Payments & Cash
  paymentsSales,
  paymentsPurchases,
  paymentsSalesReturn,
  paymentsPurchasesReturn,
  cashFlow,
  // Profitability
  profitLoss,
  profitByCategory,
  profitByProduct,
  profitByUnit,
  // Inventory & Stock
  stock,
  products,
  expiry,
  inventoryAnalytics,
  // Team & Compliance
  attendance,
  gstTally,
  // AI & Configuration
  aiReports,
  settings,
}

class PosReportDefinition {
  final PosReportKind kind;
  final String group;
  final String title;
  final String shortTitle;
  final String subtitle;
  final IconData icon;
  final Color accent;
  final List<String> requiredAnyPermissions;
  final String? featureFlagKey;

  const PosReportDefinition({
    required this.kind,
    required this.group,
    required this.title,
    required this.shortTitle,
    required this.subtitle,
    required this.icon,
    required this.accent,
    required this.requiredAnyPermissions,
    this.featureFlagKey,
  });
}

const List<PosReportDefinition> kAllPosReports = [
  // 1. Sales & POS
  PosReportDefinition(
    kind: PosReportKind.sales,
    group: 'Sales & POS',
    title: 'Sales Report',
    shortTitle: 'Sales Report',
    subtitle: 'Channel breakdown, GST, discounts, daily revenue trend & invoices',
    icon: Icons.trending_up_rounded,
    accent: PosTheme.accentViolet,
    requiredAnyPermissions: ['reports.view'],
  ),
  PosReportDefinition(
    kind: PosReportKind.posSales,
    group: 'Sales & POS',
    title: 'POS Sales & Cashiers',
    shortTitle: 'POS Sales',
    subtitle: 'By seller, hourly trend, offline-synced bills & payment modes',
    icon: Icons.point_of_sale_rounded,
    accent: PosTheme.sky,
    requiredAnyPermissions: ['reports.view'],
  ),
  PosReportDefinition(
    kind: PosReportKind.posThermal,
    group: 'Sales & POS',
    title: 'POS Thermal Reports',
    shortTitle: 'Thermal Print',
    subtitle: 'All 8 ESC/POS counter slips: X/Z shift, GST slabs, item & category',
    icon: Icons.print_rounded,
    accent: PosTheme.emerald,
    requiredAnyPermissions: ['reports.view', 'pos.shift', 'pos.sell'],
  ),

  // 2. Payments & Cash
  PosReportDefinition(
    kind: PosReportKind.paymentsSales,
    group: 'Payments & Cash',
    title: 'Sales Payments',
    shortTitle: 'Sales Payments',
    subtitle: 'Customer collections by mode, account & timeline',
    icon: Icons.payments_outlined,
    accent: PosTheme.emerald,
    requiredAnyPermissions: ['reports.view'],
  ),
  PosReportDefinition(
    kind: PosReportKind.paymentsPurchases,
    group: 'Payments & Cash',
    title: 'Purchase Payments',
    shortTitle: 'Purchase Payments',
    subtitle: 'Supplier payouts, settlement modes & pending dues',
    icon: Icons.local_shipping_outlined,
    accent: PosTheme.amber,
    requiredAnyPermissions: ['reports.view'],
  ),
  PosReportDefinition(
    kind: PosReportKind.paymentsSalesReturn,
    group: 'Payments & Cash',
    title: 'Sales Return Payments',
    shortTitle: 'Sales Returns',
    subtitle: 'Customer refund payouts & credit note settlements',
    icon: Icons.assignment_return_outlined,
    accent: PosTheme.rose,
    requiredAnyPermissions: ['reports.view'],
  ),
  PosReportDefinition(
    kind: PosReportKind.paymentsPurchasesReturn,
    group: 'Payments & Cash',
    title: 'Purchase Return Payments',
    shortTitle: 'Purchase Returns',
    subtitle: 'Supplier debit notes & return settlements',
    icon: Icons.keyboard_return_rounded,
    accent: PosTheme.orange,
    requiredAnyPermissions: ['reports.view'],
  ),
  PosReportDefinition(
    kind: PosReportKind.cashFlow,
    group: 'Payments & Cash',
    title: 'Cash Flow & Till Reconciliation',
    shortTitle: 'Cash Flow',
    subtitle: 'Opening/closing balances, inflows vs outflows & shift variance',
    icon: Icons.account_balance_wallet_outlined,
    accent: PosTheme.accent,
    requiredAnyPermissions: ['reports.view'],
  ),

  // 3. Profitability
  PosReportDefinition(
    kind: PosReportKind.profitLoss,
    group: 'Profitability',
    title: 'Profit & Loss',
    shortTitle: 'Profit & Loss',
    subtitle: 'FIFO & Average Cost net profit, custom builder & operating expenses',
    icon: Icons.analytics_outlined,
    accent: PosTheme.accentViolet,
    requiredAnyPermissions: ['reports.view'],
  ),
  PosReportDefinition(
    kind: PosReportKind.profitByCategory,
    group: 'Profitability',
    title: 'Profit by Category',
    shortTitle: 'By Category',
    subtitle: 'Top & bottom categories by gross profit and margin %',
    icon: Icons.category_outlined,
    accent: PosTheme.emerald,
    requiredAnyPermissions: ['reports.view'],
  ),
  PosReportDefinition(
    kind: PosReportKind.profitByProduct,
    group: 'Profitability',
    title: 'Profit by Product',
    shortTitle: 'By Product',
    subtitle: 'SKU-level revenue, COGS, gross profit & revenue share',
    icon: Icons.inventory_outlined,
    accent: PosTheme.sky,
    requiredAnyPermissions: ['reports.view'],
  ),
  PosReportDefinition(
    kind: PosReportKind.profitByUnit,
    group: 'Profitability',
    title: 'Profit by Unit',
    shortTitle: 'By Unit',
    subtitle: 'Profitability comparison across pack & weight units',
    icon: Icons.straighten_rounded,
    accent: PosTheme.amber,
    requiredAnyPermissions: ['reports.view'],
  ),

  // 4. Inventory & Stock
  PosReportDefinition(
    kind: PosReportKind.stock,
    group: 'Inventory & Stock',
    title: 'Stock Ledger & Health',
    shortTitle: 'Stock Ledger',
    subtitle: 'Health strip, low-stock watchlist, category units & valuation',
    icon: Icons.inventory_2_outlined,
    accent: PosTheme.accent,
    requiredAnyPermissions: ['reports.view'],
  ),
  PosReportDefinition(
    kind: PosReportKind.products,
    group: 'Inventory & Stock',
    title: 'Product Performance',
    shortTitle: 'Products',
    subtitle: 'Top 10 revenue SKUs, margin %, sell-through & revenue share',
    icon: Icons.shopping_bag_outlined,
    accent: PosTheme.emerald,
    requiredAnyPermissions: ['reports.view'],
  ),
  PosReportDefinition(
    kind: PosReportKind.expiry,
    group: 'Inventory & Stock',
    title: 'Batch Expiry Register',
    shortTitle: 'Expiry Register',
    subtitle: 'FEFO risk buckets (Expired, 0–7d, 8–30d, 31–60d, 61–90d)',
    icon: Icons.event_busy_outlined,
    accent: PosTheme.rose,
    requiredAnyPermissions: ['reports.view', 'inventory.view', 'inventory.adjust'],
  ),
  PosReportDefinition(
    kind: PosReportKind.inventoryAnalytics,
    group: 'Inventory & Stock',
    title: 'Inventory Analytics (7 Tabs)',
    shortTitle: 'Inventory Analytics',
    subtitle: 'Stock Value, Usage, Turnover, Forecast, COGS, Waste & Purchasing',
    icon: Icons.bar_chart_rounded,
    accent: PosTheme.accentViolet,
    requiredAnyPermissions: ['reports.view', 'inventory.view', 'purchases.view'],
  ),

  // 5. Team & Compliance
  PosReportDefinition(
    kind: PosReportKind.attendance,
    group: 'Team & Compliance',
    title: 'Staff Attendance Report',
    shortTitle: 'Attendance',
    subtitle: 'Present/late/leave summary, overtime & daily heat-map',
    icon: Icons.badge_outlined,
    accent: PosTheme.sky,
    requiredAnyPermissions: ['reports.view'],
  ),
  PosReportDefinition(
    kind: PosReportKind.gstTally,
    group: 'Team & Compliance',
    title: 'GST & Tally Compliance Hub',
    shortTitle: 'GST & Tally',
    subtitle: 'GSTR-1 JSON, GSTR-3B ITC summary, Audit Pack ZIP & Tally XML',
    icon: Icons.verified_user_outlined,
    accent: PosTheme.emerald,
    requiredAnyPermissions: ['reports.view', 'reports.export'],
  ),

  // 6. AI & Settings
  PosReportDefinition(
    kind: PosReportKind.aiReports,
    group: 'AI & Configuration',
    title: 'AI Natural-Language Reports',
    shortTitle: 'AI Reports',
    subtitle: 'Ask store questions in plain English with live charts & saved queries',
    icon: Icons.auto_awesome_rounded,
    accent: PosTheme.accentPurple,
    requiredAnyPermissions: ['reports.view'],
  ),
  PosReportDefinition(
    kind: PosReportKind.settings,
    group: 'AI & Configuration',
    title: 'Report Settings & Schedules',
    shortTitle: 'Settings & Schedules',
    subtitle: 'Valuation basis (WAC/FIFO), print layout & scheduled email digests',
    icon: Icons.tune_rounded,
    accent: PosTheme.amber,
    requiredAnyPermissions: ['reports.view', 'reports.manage', 'settings.manage'],
  ),
];

/// Strictly filters report definitions by RBAC permissions.
List<PosReportDefinition> allowedReportsFor(
  PosUser user, {
  Map<String, bool>? businessFeatures,
}) {
  return kAllPosReports.where((r) {
    if (r.featureFlagKey != null && businessFeatures?[r.featureFlagKey] == false) {
      return false;
    }
    if (user.isOwner || user.permissions.contains('*')) return true;
    return user.canAny(r.requiredAnyPermissions);
  }).toList();
}

/// Shared filter state synchronized across report tabs inside [PosReportsHubScreen].
class PosReportFilterState {
  final String preset; // today|yesterday|7d|30d|mtd|last_month|90d|ytd|custom
  final DateTime? fromDate;
  final DateTime? toDate;
  final String storeId; // 'ALL' or store/warehouse UUID
  final String locationType; // 'all' | 'store' | 'warehouse'

  const PosReportFilterState({
    this.preset = '30d',
    this.fromDate,
    this.toDate,
    this.storeId = 'ALL',
    this.locationType = 'all',
  });

  PosReportFilterState copyWith({
    String? preset,
    DateTime? fromDate,
    DateTime? toDate,
    bool clearCustomDates = false,
    String? storeId,
    String? locationType,
  }) =>
      PosReportFilterState(
        preset: preset ?? this.preset,
        fromDate: clearCustomDates ? null : (fromDate ?? this.fromDate),
        toDate: clearCustomDates ? null : (toDate ?? this.toDate),
        storeId: storeId ?? this.storeId,
        locationType: locationType ?? this.locationType,
      );

  /// Resolves query parameters (`from`, `to`, `preset`) suitable for all `/reports/v2/*` endpoints.
  ({String? from, String? to, String? preset}) resolvedDateQuery() {
    final fmt = DateFormat('yyyy-MM-dd');
    if (preset == 'custom' && fromDate != null && toDate != null) {
      return (from: fmt.format(fromDate!), to: fmt.format(toDate!), preset: null);
    }
    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);
    switch (preset) {
      case 'today':
        return (from: fmt.format(today), to: fmt.format(today), preset: null);
      case 'yesterday':
        final y = today.subtract(const Duration(days: 1));
        return (from: fmt.format(y), to: fmt.format(y), preset: null);
      case 'last_month':
        final first = DateTime(now.year, now.month - 1, 1);
        final last = DateTime(now.year, now.month, 0);
        return (from: fmt.format(first), to: fmt.format(last), preset: null);
      case 'mtd':
        final first = DateTime(now.year, now.month, 1);
        return (from: fmt.format(first), to: fmt.format(today), preset: null);
      case 'ytd':
        final first = DateTime(now.year, 1, 1);
        return (from: fmt.format(first), to: fmt.format(today), preset: null);
      case '7d':
      case '30d':
      case '90d':
        return (from: null, to: null, preset: preset);
      default:
        return (from: null, to: null, preset: '30d');
    }
  }

  String get displayRangeLabel {
    final fmt = DateFormat('dd MMM yyyy');
    if (preset == 'custom' && fromDate != null && toDate != null) {
      return '${fmt.format(fromDate!)} – ${fmt.format(toDate!)}';
    }
    return switch (preset) {
      'today' => 'Today',
      'yesterday' => 'Yesterday',
      '7d' => 'Last 7 Days',
      '30d' => 'Last 30 Days',
      'mtd' => 'Month to Date',
      'last_month' => 'Last Month',
      '90d' => 'Last 90 Days',
      'ytd' => 'Year to Date',
      _ => preset.toUpperCase(),
    };
  }
}

// ==================== SAFE PARSING & FORMATTING HELPERS ====================

int reportInt(dynamic v) {
  if (v == null) return 0;
  if (v is int) return v;
  if (v is num) return v.round();
  return double.tryParse(v.toString().trim())?.round() ?? 0;
}

double reportDouble(dynamic v) {
  if (v == null) return 0.0;
  if (v is num) return v.toDouble();
  return double.tryParse(v.toString().trim()) ?? 0.0;
}

String reportStr(dynamic v, {String fallback = '—'}) {
  final s = v?.toString().trim() ?? '';
  return s.isEmpty ? fallback : s;
}

List<Map<String, dynamic>> reportMapList(dynamic raw) {
  if (raw is! List) return const [];
  return raw
      .whereType<Map>()
      .map((e) => Map<String, dynamic>.from(e))
      .toList();
}

Map<String, dynamic> reportMap(dynamic raw) {
  if (raw is Map) return Map<String, dynamic>.from(raw);
  return const {};
}

String formatReportRupees(num rupees) {
  final paise = (rupees * 100).round();
  return PosFormat.inr(paise);
}

String formatCompactPaise(num paise) {
  final rupees = paise / 100.0;
  final abs = rupees.abs();
  final sign = rupees < 0 ? '-' : '';
  if (abs >= 10000000) {
    return '$sign₹${(abs / 10000000).toStringAsFixed(1)}Cr';
  }
  if (abs >= 100000) {
    return '$sign₹${(abs / 100000).toStringAsFixed(1)}L';
  }
  if (abs >= 1000) {
    return '$sign₹${(abs / 1000).toStringAsFixed(1)}k';
  }
  return '$sign₹${abs.toStringAsFixed(0)}';
}

String formatReportDateTime(dynamic raw) {
  if (raw == null) return '—';
  final dt = parseServerDateTime(raw);
  if (dt == null) return reportStr(raw);
  return DateFormat('dd MMM yyyy, hh:mm a').format(dt);
}

String formatReportDateOnly(dynamic raw) {
  if (raw == null) return '—';
  final dt = parseServerDateTime(raw);
  if (dt == null) return reportStr(raw);
  return DateFormat('dd MMM yyyy').format(dt);
}
