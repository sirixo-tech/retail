import 'dart:math' as math;
import 'package:flutter/material.dart';
import '../../../core/models.dart';
import '../../../core/pos_toast.dart';
import '../../../core/theme.dart';
import '../../../services/report_export_service.dart';
import '../../../widgets/pos_error_state.dart';
import '../pos_reports_models.dart';

enum PosKpiTone { violet, emerald, sky, amber, rose }

/// Crisp KPI summary tile matching SelfX Web Console Reports V2.
class PosKpiTile extends StatelessWidget {
  final String label;
  final String value;
  final String? subtitle;
  final num? deltaPct;
  final IconData icon;
  final PosKpiTone tone;

  const PosKpiTile({
    super.key,
    required this.label,
    required this.value,
    this.subtitle,
    this.deltaPct,
    required this.icon,
    this.tone = PosKpiTone.violet,
  });

  @override
  Widget build(BuildContext context) {
    final (Color fg, Color bg) = switch (tone) {
      PosKpiTone.violet => (PosTheme.accentViolet, PosTheme.accentFaintOf(context)),
      PosKpiTone.emerald => (PosTheme.emerald, PosTheme.emeraldBgOf(context)),
      PosKpiTone.sky => (PosTheme.sky, PosTheme.skyBgOf(context)),
      PosKpiTone.amber => (PosTheme.amber, PosTheme.amberBgOf(context)),
      PosKpiTone.rose => (PosTheme.rose, PosTheme.roseBgOf(context)),
    };

    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: PosTheme.surfaceOf(context),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: PosTheme.borderOf(context)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            width: 38,
            height: 38,
            decoration: BoxDecoration(
              color: bg,
              borderRadius: BorderRadius.circular(11),
            ),
            child: Icon(icon, size: 19, color: fg),
          ),
          const SizedBox(width: 11),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 11.5,
                    fontWeight: FontWeight.w600,
                    color: PosTheme.mutedInkOf(context),
                  ),
                ),
                const SizedBox(height: 3),
                Text(
                  value,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 17,
                    fontWeight: FontWeight.w900,
                    letterSpacing: -0.3,
                    color: PosTheme.inkOf(context),
                  ),
                ),
                if (deltaPct != null || (subtitle != null && subtitle!.isNotEmpty)) ...[
                  const SizedBox(height: 3),
                  Wrap(
                    spacing: 6,
                    runSpacing: 2,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      if (deltaPct != null)
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1.5),
                          decoration: BoxDecoration(
                            color: deltaPct! >= 0
                                ? PosTheme.emeraldBgOf(context)
                                : PosTheme.roseBgOf(context),
                            borderRadius: BorderRadius.circular(999),
                          ),
                          child: Text(
                            '${deltaPct! >= 0 ? '+' : ''}${deltaPct!.toStringAsFixed(1)}%',
                            style: TextStyle(
                              fontSize: 10,
                              fontWeight: FontWeight.w800,
                              color: deltaPct! >= 0 ? PosTheme.emerald : PosTheme.rose,
                            ),
                          ),
                        ),
                      if (subtitle != null && subtitle!.isNotEmpty)
                        Text(
                          subtitle!,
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
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// Responsive grid for [PosKpiTile] cards (adapts smoothly from 1-2 cols on phone
/// to 4-5 cols on desktop).
class PosKpiGrid extends StatelessWidget {
  final List<Widget> tiles;
  const PosKpiGrid({super.key, required this.tiles});

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (ctx, box) {
        final w = box.maxWidth;
        final cols = w >= 1050
            ? tiles.length.clamp(2, 5)
            : w >= 700
                ? tiles.length.clamp(2, 3)
                : w >= 420
                    ? 2
                    : 1;
        final spacing = 10.0;
        final itemW = (w - spacing * (cols - 1)) / cols;
        return Wrap(
          spacing: spacing,
          runSpacing: spacing,
          children: tiles
              .map((t) => SizedBox(width: itemW, child: t))
              .toList(),
        );
      },
    );
  }
}

class PosReportColumn<T> {
  final String label;
  final bool numeric;
  final double? minWidth;
  final String Function(T row) textValue;
  final Widget Function(BuildContext context, T row)? cellBuilder;

  const PosReportColumn({
    required this.label,
    required this.textValue,
    this.numeric = false,
    this.minWidth,
    this.cellBuilder,
  });
}

/// Searchable, paginated report data table with horizontal scroll & optional footer totals.
class PosReportDataTable<T> extends StatefulWidget {
  final String? title;
  final List<PosReportColumn<T>> columns;
  final List<T> rows;
  final List<String>? footerCells;
  final void Function(T row)? onRowTap;
  final int initialPageSize;
  final String emptyLabel;

  const PosReportDataTable({
    super.key,
    this.title,
    required this.columns,
    required this.rows,
    this.footerCells,
    this.onRowTap,
    this.initialPageSize = 15,
    this.emptyLabel = 'No records match the current filters.',
  });

  @override
  State<PosReportDataTable<T>> createState() => _PosReportDataTableState<T>();
}

class _PosReportDataTableState<T> extends State<PosReportDataTable<T>> {
  String _search = '';
  int _page = 0;

  @override
  void didUpdateWidget(covariant PosReportDataTable<T> oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.rows != widget.rows) {
      _page = 0;
    }
  }

  @override
  Widget build(BuildContext context) {
    final q = _search.trim().toLowerCase();
    final filtered = q.isEmpty
        ? widget.rows
        : widget.rows.where((row) {
            return widget.columns.any(
              (c) => c.textValue(row).toLowerCase().contains(q),
            );
          }).toList();

    final pageSize = widget.initialPageSize;
    final totalPages = (filtered.length / pageSize).ceil().clamp(1, 9999);
    final safePage = _page.clamp(0, totalPages - 1);
    final start = safePage * pageSize;
    final end = (start + pageSize).clamp(0, filtered.length);
    final pageRows = filtered.sublist(start, end);

    return Container(
      decoration: BoxDecoration(
        color: PosTheme.surfaceOf(context),
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: PosTheme.borderOf(context)),
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 10),
            child: LayoutBuilder(
              builder: (ctx, box) {
                final searchW = box.maxWidth < 480 ? box.maxWidth : 230.0;
                return Wrap(
                  spacing: 10,
                  runSpacing: 8,
                  alignment: WrapAlignment.spaceBetween,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    ConstrainedBox(
                      constraints: BoxConstraints(maxWidth: box.maxWidth),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          if (widget.title != null && widget.title!.isNotEmpty) ...[
                            Flexible(
                              child: Text(
                                widget.title!,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  fontSize: 13.5,
                                  fontWeight: FontWeight.w800,
                                  color: PosTheme.inkOf(ctx),
                                ),
                              ),
                            ),
                            const SizedBox(width: 8),
                          ],
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                            decoration: BoxDecoration(
                              color: PosTheme.mutedSurfaceOf(ctx),
                              borderRadius: BorderRadius.circular(999),
                              border: Border.all(color: PosTheme.borderOf(ctx)),
                            ),
                            child: Text(
                              '${filtered.length} row${filtered.length == 1 ? '' : 's'}',
                              style: TextStyle(
                                fontSize: 11,
                                fontWeight: FontWeight.w700,
                                color: PosTheme.mutedInkOf(ctx),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                    SizedBox(
                      width: searchW,
                      height: 36,
                      child: TextField(
                        onChanged: (v) => setState(() {
                          _search = v;
                          _page = 0;
                        }),
                        style: const TextStyle(fontSize: 12.5),
                        decoration: const InputDecoration(
                          hintText: 'Filter rows...',
                          prefixIcon: Icon(Icons.search_rounded, size: 16),
                          isDense: true,
                          contentPadding: EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                        ),
                      ),
                    ),
                  ],
                );
              },
            ),
          ),
          Divider(height: 1, color: PosTheme.borderOf(context)),
          if (filtered.isEmpty)
            PosEmptyState(
              compact: true,
              icon: Icons.table_rows_outlined,
              title: 'No rows found',
              subtitle: widget.emptyLabel,
            )
          else
            LayoutBuilder(
              builder: (ctx, tableConstraints) {
                final minTableW = math.max(
                  tableConstraints.maxWidth,
                  widget.columns.length * 115.0,
                );
                return SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  child: ConstrainedBox(
                    constraints: BoxConstraints(minWidth: minTableW),
                    child: DataTable(
                      showCheckboxColumn: false,
                      headingRowHeight: 40,
                      dataRowMinHeight: 42,
                      dataRowMaxHeight: 54,
                      horizontalMargin: 16,
                      columnSpacing: 20,
                      headingRowColor: WidgetStatePropertyAll<Color>(
                        PosTheme.mutedSurfaceOf(ctx),
                      ),
                      columns: widget.columns
                          .map(
                            (col) => DataColumn(
                              numeric: col.numeric,
                              label: Text(
                                col.label.toUpperCase(),
                                style: TextStyle(
                                  fontSize: 10.5,
                                  fontWeight: FontWeight.w800,
                                  letterSpacing: 0.4,
                                  color: PosTheme.mutedInkOf(ctx),
                                ),
                              ),
                            ),
                          )
                          .toList(),
                      rows: [
                        for (final row in pageRows)
                          DataRow(
                            onSelectChanged: widget.onRowTap != null
                                ? (_) => widget.onRowTap!(row)
                                : null,
                            cells: widget.columns.map((col) {
                              final child = col.cellBuilder?.call(ctx, row) ??
                                  Text(
                                    col.textValue(row),
                                    maxLines: 2,
                                    overflow: TextOverflow.ellipsis,
                                    style: TextStyle(
                                      fontSize: 12.5,
                                      fontWeight: FontWeight.w500,
                                      color: PosTheme.inkOf(ctx),
                                    ),
                                  );
                              return DataCell(
                                col.minWidth != null
                                    ? ConstrainedBox(
                                        constraints: BoxConstraints(
                                          minWidth: col.minWidth!,
                                        ),
                                        child: child,
                                      )
                                    : child,
                              );
                            }).toList(),
                          ),
                        if (widget.footerCells != null &&
                            widget.footerCells!.length == widget.columns.length)
                          DataRow(
                            color: WidgetStatePropertyAll<Color>(
                              PosTheme.mutedSurfaceOf(ctx).withValues(alpha: 0.65),
                            ),
                            cells: [
                              for (var i = 0; i < widget.footerCells!.length; i++)
                                DataCell(
                                  Text(
                                    widget.footerCells![i],
                                    style: TextStyle(
                                      fontSize: 12.5,
                                      fontWeight: FontWeight.w900,
                                      color: PosTheme.inkOf(ctx),
                                    ),
                                  ),
                                ),
                            ],
                          ),
                      ],
                    ),
                  ),
                );
              },
            ),
          if (filtered.length > pageSize) ...[
            Divider(height: 1, color: PosTheme.borderOf(context)),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      'Showing ${start + 1}–$end of ${filtered.length}',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 11.5,
                        color: PosTheme.mutedInkOf(context),
                      ),
                    ),
                  ),
                  IconButton(
                    tooltip: 'Previous page',
                    onPressed: safePage > 0
                        ? () => setState(() => _page = safePage - 1)
                        : null,
                    icon: const Icon(Icons.chevron_left_rounded, size: 20),
                  ),
                  Text(
                    '${safePage + 1} / $totalPages',
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w700,
                      color: PosTheme.inkOf(context),
                    ),
                  ),
                  IconButton(
                    tooltip: 'Next page',
                    onPressed: safePage < totalPages - 1
                        ? () => setState(() => _page = safePage + 1)
                        : null,
                    icon: const Icon(Icons.chevron_right_rounded, size: 20),
                  ),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }
}

/// Shared Reports V2 Shell wrapping every report view with:
///  - Title, breadcrumb, Refresh, Export menu (CSV / Excel .xls / Thermal Print)
///  - Date presets (`Today`, `Yesterday`, `7D`, `30D`, `MTD`, `Last Month`, `90D`, `YTD`, `Custom`)
///  - Location selector (`All Locations` + Stores + Warehouses) & optional `locationType`
///  - Loading skeleton, `PosErrorState`, and `extraFilters` / `extraActions` slots!
class PosReportShell extends StatelessWidget {
  final String title;
  final String breadcrumb;
  final String slug;
  final bool loading;
  final Object? error;
  final VoidCallback onRefresh;
  final PosReportFilterState filter;
  final ValueChanged<PosReportFilterState> onFilterChanged;
  final List<PosStore> locations;
  final bool showDateFilter;
  final bool showLocationFilter;
  final bool showLocationTypeFilter;
  final Widget? extraFilters;
  final List<Widget> extraActions;
  final ReportExportBundle? Function()? buildExportBundle;
  final VoidCallback? onOpenThermalPrint;
  final Widget child;

  const PosReportShell({
    super.key,
    required this.title,
    required this.breadcrumb,
    required this.slug,
    required this.loading,
    this.error,
    required this.onRefresh,
    required this.filter,
    required this.onFilterChanged,
    required this.locations,
    this.showDateFilter = true,
    this.showLocationFilter = true,
    this.showLocationTypeFilter = false,
    this.extraFilters,
    this.extraActions = const [],
    this.buildExportBundle,
    this.onOpenThermalPrint,
    required this.child,
  });

  static const List<(String, String)> _kPresets = [
    ('today', 'Today'),
    ('yesterday', 'Yesterday'),
    ('7d', '7D'),
    ('30d', '30D'),
    ('mtd', 'MTD'),
    ('last_month', 'Last Month'),
    ('90d', '90D'),
    ('ytd', 'YTD'),
    ('custom', 'Custom'),
  ];

  Future<void> _pickCustomRange(BuildContext context) async {
    final now = DateTime.now();
    final initialStart =
        filter.fromDate ?? now.subtract(const Duration(days: 29));
    final initialEnd = filter.toDate ?? now;
    final picked = await showDateRangePicker(
      context: context,
      firstDate: DateTime(2020, 1, 1),
      lastDate: DateTime(now.year + 2, 12, 31),
      initialDateRange: DateTimeRange(start: initialStart, end: initialEnd),
    );
    if (picked != null) {
      onFilterChanged(
        filter.copyWith(
          preset: 'custom',
          fromDate: picked.start,
          toDate: picked.end,
        ),
      );
    }
  }

  Future<void> _runExport(String format) async {
    final bundle = buildExportBundle?.call();
    if (bundle == null) {
      PosToast.warning('Wait for report data to finish loading before exporting.');
      return;
    }
    try {
      final res = format == 'excel'
          ? await ReportExportService.exportExcel(bundle)
          : await ReportExportService.exportCsv(bundle);
      PosToast.success(
        'Saved ${res.filename}',
        title: format == 'excel' ? 'Excel Export Ready' : 'CSV Export Ready',
      );
    } catch (e) {
      PosToast.error(humanizePosError(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    final validStoreValue = filter.storeId == 'ALL' ||
            locations.any((l) => l.id == filter.storeId)
        ? filter.storeId
        : 'ALL';

    return SingleChildScrollView(
      key: ValueKey('pos-report-shell-$slug'),
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // Header Card
          Container(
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
                      children: [
                        Text(
                          'Reports / $breadcrumb',
                          style: TextStyle(
                            fontSize: 11.5,
                            fontWeight: FontWeight.w600,
                            color: PosTheme.mutedInkOf(context),
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          title,
                          style: TextStyle(
                            fontSize: 18.5,
                            fontWeight: FontWeight.w900,
                            letterSpacing: -0.4,
                            color: PosTheme.inkOf(context),
                          ),
                        ),
                      ],
                    ),
                    Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        ...extraActions,
                        OutlinedButton.icon(
                          key: const ValueKey('report-refresh-btn'),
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
                        if (buildExportBundle != null || onOpenThermalPrint != null)
                          PopupMenuButton<String>(
                            key: const ValueKey('report-export-menu-btn'),
                            tooltip: 'Export report',
                            color: PosTheme.surfaceOf(context),
                            shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(14),
                              side: BorderSide(color: PosTheme.borderOf(context)),
                            ),
                            onSelected: (choice) {
                              if (choice == 'csv') {
                                _runExport('csv');
                              } else if (choice == 'excel') {
                                _runExport('excel');
                              } else if (choice == 'thermal') {
                                onOpenThermalPrint?.call();
                              }
                            },
                            itemBuilder: (_) => [
                              if (buildExportBundle != null) ...const [
                                PopupMenuItem(
                                  value: 'csv',
                                  child: Row(
                                    children: [
                                      Icon(Icons.download_rounded, size: 17, color: PosTheme.accentViolet),
                                      SizedBox(width: 9),
                                      Text('Export CSV (.csv)'),
                                    ],
                                  ),
                                ),
                                PopupMenuItem(
                                  value: 'excel',
                                  child: Row(
                                    children: [
                                      Icon(Icons.table_view_rounded, size: 17, color: PosTheme.emerald),
                                      SizedBox(width: 9),
                                      Text('Export Excel (.xls)'),
                                    ],
                                  ),
                                ),
                              ],
                              if (onOpenThermalPrint != null)
                                const PopupMenuItem(
                                  value: 'thermal',
                                  child: Row(
                                    children: [
                                      Icon(Icons.print_rounded, size: 17, color: PosTheme.sky),
                                      SizedBox(width: 9),
                                      Text('Thermal Slip Print'),
                                    ],
                                  ),
                                ),
                            ],
                            child: Container(
                              height: 38,
                              padding: const EdgeInsets.symmetric(horizontal: 13),
                              decoration: BoxDecoration(
                                color: PosTheme.emeraldBgOf(context),
                                borderRadius: BorderRadius.circular(12),
                                border: Border.all(color: PosTheme.emeraldBorderOf(context)),
                              ),
                              child: const Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Icon(Icons.file_download_outlined, size: 16, color: PosTheme.emerald),
                                  SizedBox(width: 6),
                                  Text(
                                    'Export',
                                    style: TextStyle(
                                      fontSize: 12.5,
                                      fontWeight: FontWeight.w700,
                                      color: PosTheme.emerald,
                                    ),
                                  ),
                                  SizedBox(width: 3),
                                  Icon(Icons.keyboard_arrow_down_rounded, size: 16, color: PosTheme.emerald),
                                ],
                              ),
                            ),
                          ),
                      ],
                    ),
                  ],
                ),

                // Filter Controls Strip
                if (showDateFilter || showLocationFilter || showLocationTypeFilter || extraFilters != null) ...[
                  const SizedBox(height: 12),
                  Divider(height: 1, color: PosTheme.borderOf(context)),
                  const SizedBox(height: 12),
                  if (showDateFilter) ...[
                    Wrap(
                      spacing: 6,
                      runSpacing: 6,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        for (final p in _kPresets)
                          InkWell(
                            key: ValueKey('report-preset-${p.$1}'),
                            onTap: () {
                              if (p.$1 == 'custom') {
                                _pickCustomRange(context);
                              } else {
                                onFilterChanged(
                                  filter.copyWith(
                                    preset: p.$1,
                                    clearCustomDates: true,
                                  ),
                                );
                              }
                            },
                            borderRadius: BorderRadius.circular(999),
                            child: Container(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 11,
                                vertical: 6,
                              ),
                              decoration: BoxDecoration(
                                color: filter.preset == p.$1
                                    ? PosTheme.accentViolet
                                    : PosTheme.mutedSurfaceOf(context),
                                borderRadius: BorderRadius.circular(999),
                                border: Border.all(
                                  color: filter.preset == p.$1
                                      ? PosTheme.accentViolet
                                      : PosTheme.borderOf(context),
                                ),
                              ),
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  if (p.$1 == 'custom') ...[
                                    Icon(
                                      Icons.calendar_month_outlined,
                                      size: 13,
                                      color: filter.preset == p.$1
                                          ? Colors.white
                                          : PosTheme.inkOf(context),
                                    ),
                                    const SizedBox(width: 4),
                                  ],
                                  Text(
                                    p.$1 == 'custom' && filter.preset == 'custom'
                                        ? filter.displayRangeLabel
                                        : p.$2,
                                    style: TextStyle(
                                      fontSize: 11.5,
                                      fontWeight: FontWeight.w700,
                                      color: filter.preset == p.$1
                                          ? Colors.white
                                          : PosTheme.inkOf(context),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                      ],
                    ),
                    const SizedBox(height: 10),
                  ],
                  Wrap(
                    spacing: 10,
                    runSpacing: 8,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      if (showLocationFilter)
                        SizedBox(
                          width: 260,
                          child: Container(
                            height: 38,
                            padding: const EdgeInsets.symmetric(horizontal: 11),
                            decoration: BoxDecoration(
                              color: PosTheme.mutedSurfaceOf(context),
                              borderRadius: BorderRadius.circular(11),
                              border: Border.all(color: PosTheme.borderOf(context)),
                            ),
                            child: DropdownButtonHideUnderline(
                              child: DropdownButton<String>(
                                key: const ValueKey('report-location-dropdown'),
                                value: validStoreValue,
                                isDense: true,
                                isExpanded: true,
                                dropdownColor: PosTheme.surfaceOf(context),
                                borderRadius: BorderRadius.circular(12),
                                style: TextStyle(
                                  fontSize: 12,
                                  fontWeight: FontWeight.w700,
                                  color: PosTheme.inkOf(context),
                                ),
                                items: [
                                  const DropdownMenuItem(
                                    value: 'ALL',
                                    child: Text(
                                      'All Locations (Stores & Warehouses)',
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                    ),
                                  ),
                                  ...locations.map(
                                    (loc) => DropdownMenuItem(
                                      value: loc.id,
                                      child: Text(
                                        '${loc.name} (${loc.isWarehouse ? 'Warehouse' : 'Store'})',
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                      ),
                                    ),
                                  ),
                                ],
                                onChanged: (v) {
                                  if (v != null) {
                                    onFilterChanged(filter.copyWith(storeId: v));
                                  }
                                },
                              ),
                            ),
                          ),
                        ),
                      if (showLocationTypeFilter)
                        Container(
                          height: 38,
                          padding: const EdgeInsets.symmetric(horizontal: 11),
                          decoration: BoxDecoration(
                            color: PosTheme.mutedSurfaceOf(context),
                            borderRadius: BorderRadius.circular(11),
                            border: Border.all(color: PosTheme.borderOf(context)),
                          ),
                          child: DropdownButtonHideUnderline(
                            child: DropdownButton<String>(
                              value: filter.locationType,
                              isDense: true,
                              dropdownColor: PosTheme.surfaceOf(context),
                              borderRadius: BorderRadius.circular(12),
                              style: TextStyle(
                                fontSize: 12,
                                fontWeight: FontWeight.w700,
                                color: PosTheme.inkOf(context),
                              ),
                              items: const [
                                DropdownMenuItem(value: 'all', child: Text('Stores + Warehouses')),
                                DropdownMenuItem(value: 'store', child: Text('Stores Only')),
                                DropdownMenuItem(value: 'warehouse', child: Text('Warehouses Only')),
                              ],
                              onChanged: (v) {
                                if (v != null) {
                                  onFilterChanged(filter.copyWith(locationType: v));
                                }
                              },
                            ),
                          ),
                        ),
                      ?extraFilters,
                    ],
                  ),
                ],
              ],
            ),
          ),

          const SizedBox(height: 16),

          // Body: Error -> Skeleton -> Report Content
          if (error != null)
            PosErrorState(
              error: error,
              onRetry: onRefresh,
            )
          else if (loading)
            _buildSkeleton(context)
          else
            child,
        ],
      ),
    );
  }

  Widget _buildSkeleton(BuildContext context) {
    final tint = PosTheme.mutedSurfaceOf(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        PosKpiGrid(
          tiles: List.generate(
            4,
            (_) => Container(
              height: 82,
              decoration: BoxDecoration(
                color: PosTheme.surfaceOf(context),
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: PosTheme.borderOf(context)),
              ),
              padding: const EdgeInsets.all(14),
              child: Row(
                children: [
                  Container(
                    width: 38,
                    height: 38,
                    decoration: BoxDecoration(
                      color: tint,
                      borderRadius: BorderRadius.circular(10),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Container(height: 10, width: 72, color: tint),
                        const SizedBox(height: 8),
                        Container(height: 16, width: 110, color: tint),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
        const SizedBox(height: 14),
        Container(
          height: 220,
          decoration: BoxDecoration(
            color: PosTheme.surfaceOf(context),
            borderRadius: BorderRadius.circular(18),
            border: Border.all(color: PosTheme.borderOf(context)),
          ),
          child: const Center(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                CircularProgressIndicator(strokeWidth: 2.5),
                SizedBox(height: 12),
                Text('Loading live report analytics...', style: TextStyle(fontSize: 12.5)),
              ],
            ),
          ),
        ),
      ],
    );
  }
}

/// Reusable themed dropdown chip for report-specific extraFilters (channel,
/// payment mode, stock status, department, etc.).
class PosReportFilterDropdown<T> extends StatelessWidget {
  final T value;
  final List<DropdownMenuItem<T>> items;
  final ValueChanged<T?> onChanged;

  const PosReportFilterDropdown({
    super.key,
    required this.value,
    required this.items,
    required this.onChanged,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      height: 38,
      padding: const EdgeInsets.symmetric(horizontal: 11),
      decoration: BoxDecoration(
        color: PosTheme.mutedSurfaceOf(context),
        borderRadius: BorderRadius.circular(11),
        border: Border.all(color: PosTheme.borderOf(context)),
      ),
      child: DropdownButtonHideUnderline(
        child: DropdownButton<T>(
          value: value,
          isDense: true,
          dropdownColor: PosTheme.surfaceOf(context),
          borderRadius: BorderRadius.circular(12),
          style: TextStyle(
            fontSize: 12,
            fontWeight: FontWeight.w700,
            color: PosTheme.inkOf(context),
          ),
          items: items,
          onChanged: onChanged,
        ),
      ),
    );
  }
}

/// Responsive two-column layout helper for side-by-side charts/cards on wide screens.
class PosReportTwoCol extends StatelessWidget {
  final Widget left;
  final Widget right;
  final int leftFlex;
  final int rightFlex;

  const PosReportTwoCol({
    super.key,
    required this.left,
    required this.right,
    this.leftFlex = 1,
    this.rightFlex = 1,
  });

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (ctx, box) {
        if (box.maxWidth >= 780) {
          return Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(flex: leftFlex, child: left),
              const SizedBox(width: 14),
              Expanded(flex: rightFlex, child: right),
            ],
          );
        }
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            left,
            const SizedBox(height: 14),
            right,
          ],
        );
      },
    );
  }
}
