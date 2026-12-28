import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import '../../../core/theme.dart';
import '../../pos/barcode_scanner_sheet.dart';

/// Shared page header card for all Inventory & Procurement views,
/// providing consistent breadcrumb, title, subtitle, Refresh button, and action slots.
class InvModuleHeader extends StatelessWidget {
  final String eyebrow;
  final String title;
  final String? subtitle;
  final bool loading;
  final VoidCallback? onRefresh;
  final List<Widget> actions;
  final Widget? bottomStrip;

  const InvModuleHeader({
    super.key,
    required this.eyebrow,
    required this.title,
    this.subtitle,
    this.loading = false,
    this.onRefresh,
    this.actions = const [],
    this.bottomStrip,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: PosTheme.surfaceOf(context),
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: PosTheme.borderOf(context)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            spacing: 12,
            runSpacing: 10,
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    eyebrow,
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w700,
                      letterSpacing: 0.4,
                      color: PosTheme.mutedInkOf(context),
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    title,
                    style: TextStyle(
                      fontSize: 18,
                      fontWeight: FontWeight.w900,
                      letterSpacing: -0.4,
                      color: PosTheme.inkOf(context),
                    ),
                  ),
                  if (subtitle != null && subtitle!.isNotEmpty) ...[
                    const SizedBox(height: 2),
                    Text(
                      subtitle!,
                      style: TextStyle(
                        fontSize: 12,
                        color: PosTheme.mutedInkOf(context),
                      ),
                    ),
                  ],
                ],
              ),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  ...actions,
                  if (onRefresh != null)
                    OutlinedButton.icon(
                      onPressed: loading ? null : onRefresh,
                      icon: loading
                          ? const SizedBox(
                              width: 14,
                              height: 14,
                              child: CircularProgressIndicator(strokeWidth: 2),
                            )
                          : const Icon(Icons.refresh_rounded, size: 16),
                      label: const Text('Refresh', style: TextStyle(fontSize: 12.5)),
                    ),
                ],
              ),
            ],
          ),
          if (bottomStrip != null) ...[
            const SizedBox(height: 12),
            Divider(height: 1, color: PosTheme.borderOf(context)),
            const SizedBox(height: 12),
            bottomStrip!,
          ],
        ],
      ),
    );
  }
}

/// Dark-mode-safe semantic status pill for inventory, transfer, batch, and PO states.
class InvStatusPill extends StatelessWidget {
  final String label;
  final Color? color;

  const InvStatusPill({
    super.key,
    required this.label,
    this.color,
  });

  static Color colorForStatus(String raw) {
    final s = raw.toLowerCase().trim();
    if (s.contains('out') ||
        s.contains('neg') ||
        s.contains('expir') ||
        s.contains('recall') ||
        s.contains('cancel') ||
        s.contains('reject') ||
        s.contains('discrepancy') ||
        s.contains('critical') ||
        s.contains('damage') ||
        s.contains('spoil') ||
        s.contains('waste') ||
        s.contains('write_off') ||
        s.contains('fail')) {
      return PosTheme.rose;
    }
    if (s.contains('low') ||
        s.contains('warn') ||
        s.contains('pending') ||
        s.contains('draft') ||
        s.contains('request') ||
        s.contains('partial') ||
        s.contains('transit') ||
        s.contains('pick') ||
        s.contains('unpaid') ||
        s.contains('short') ||
        s.contains('quarant') ||
        s.contains('upcoming')) {
      return PosTheme.amber;
    }
    if (s.contains('healthy') ||
        s.contains('in_stock') ||
        s.contains('in stock') ||
        s.contains('active') ||
        s.contains('complet') ||
        s.contains('receiv') ||
        s.contains('paid') ||
        s.contains('approv') ||
        s.contains('resolv') ||
        s.contains('match') ||
        s.contains('closed')) {
      return PosTheme.emerald;
    }
    if (s.contains('sent') ||
        s.contains('order') ||
        s.contains('submit') ||
        s.contains('transfer') ||
        s.contains('warehouse') ||
        s.contains('opening')) {
      return PosTheme.sky;
    }
    return PosTheme.accentViolet;
  }

  @override
  Widget build(BuildContext context) {
    final fg = color ?? colorForStatus(label);
    final pretty = label.replaceAll('_', ' ').trim();
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3.5),
      decoration: BoxDecoration(
        color: fg.withValues(alpha: PosTheme.isDark(context) ? 0.22 : 0.12),
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: fg.withValues(alpha: 0.38)),
      ),
      child: Text(
        pretty.isEmpty ? '—' : pretty.toUpperCase(),
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: TextStyle(
          fontSize: 10,
          fontWeight: FontWeight.w800,
          letterSpacing: 0.3,
          color: fg,
        ),
      ),
    );
  }
}

/// Filter pill button used in tab strips across Inventory views.
class InvTabChip extends StatelessWidget {
  final String label;
  final int? count;
  final bool active;
  final Color? accent;
  final VoidCallback onTap;

  const InvTabChip({
    super.key,
    required this.label,
    this.count,
    required this.active,
    this.accent,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final tone = accent ?? PosTheme.accentViolet;
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(999),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
        decoration: BoxDecoration(
          color: active ? tone : PosTheme.mutedSurfaceOf(context),
          borderRadius: BorderRadius.circular(999),
          border: Border.all(
            color: active ? tone : PosTheme.borderOf(context),
          ),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              label,
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w700,
                color: active ? Colors.white : PosTheme.inkOf(context),
              ),
            ),
            if (count != null) ...[
              const SizedBox(width: 6),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
                decoration: BoxDecoration(
                  color: active
                      ? Colors.white.withValues(alpha: 0.22)
                      : PosTheme.surfaceOf(context),
                  borderRadius: BorderRadius.circular(999),
                ),
                child: Text(
                  '$count',
                  style: TextStyle(
                    fontSize: 10.5,
                    fontWeight: FontWeight.w800,
                    color: active ? Colors.white : PosTheme.mutedInkOf(context),
                  ),
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

/// Rounded surface container matching the Wave 6 Reports V2 card style.
class InvSectionCard extends StatelessWidget {
  final String? title;
  final String? subtitle;
  final Widget? trailing;
  final Widget child;
  final EdgeInsetsGeometry padding;

  const InvSectionCard({
    super.key,
    this.title,
    this.subtitle,
    this.trailing,
    required this.child,
    this.padding = const EdgeInsets.all(16),
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: BoxDecoration(
        color: PosTheme.surfaceOf(context),
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: PosTheme.borderOf(context)),
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          if (title != null || trailing != null) ...[
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 13, 16, 11),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        if (title != null)
                          Text(
                            title!,
                            style: TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.w800,
                              color: PosTheme.inkOf(context),
                            ),
                          ),
                        if (subtitle != null && subtitle!.isNotEmpty) ...[
                          const SizedBox(height: 2),
                          Text(
                            subtitle!,
                            style: TextStyle(
                              fontSize: 11.5,
                              color: PosTheme.mutedInkOf(context),
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                  ?trailing,
                ],
              ),
            ),
            Divider(height: 1, color: PosTheme.borderOf(context)),
          ],
          Padding(padding: padding, child: child),
        ],
      ),
    );
  }
}

/// Opens the existing `PosBarcodeScannerSheet` (live mobile camera + manual fallback)
/// for single-shot or continuous barcode/QR scanning in Inventory & Procurement flows.
Future<void> openInventoryBarcodeScanner({
  required BuildContext context,
  required Future<PosBarcodeScanFeedback> Function(String code) onCodeScanned,
}) {
  return PosBarcodeScannerSheet.show(
    context: context,
    onCodeScanned: onCodeScanned,
  );
}

/// Reusable date-picker field returning an ISO `YYYY-MM-DD` string.
Future<String?> pickInvDateIso(BuildContext context, {String? initialIso}) async {
  final now = DateTime.now();
  final parsed = initialIso != null && initialIso.trim().length >= 10
      ? DateTime.tryParse(initialIso.trim().substring(0, 10))
      : null;
  final picked = await showDatePicker(
    context: context,
    initialDate: parsed ?? now,
    firstDate: DateTime(2018, 1, 1),
    lastDate: DateTime(now.year + 15, 12, 31),
  );
  if (picked == null) return null;
  return DateFormat('yyyy-MM-dd').format(picked);
}
