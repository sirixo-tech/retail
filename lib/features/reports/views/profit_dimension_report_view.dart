import 'package:flutter/material.dart';
import '../../../core/formatters.dart';
import '../../../core/models.dart';
import '../../../core/theme.dart';
import '../../../data/pos_api_client.dart';
import '../../../services/report_export_service.dart';
import '../pos_reports_models.dart';
import '../widgets/pos_report_charts.dart';
import '../widgets/pos_report_shell.dart';

/// Handles all 3 profit dimension views: `category`, `product`, `unit`.
class ProfitDimensionReportView extends StatefulWidget {
  final PosApiClient api;
  final String dimension; // category | product | unit
  final PosReportFilterState filter;
  final ValueChanged<PosReportFilterState> onFilterChanged;
  final List<PosStore> locations;

  const ProfitDimensionReportView({
    super.key,
    required this.api,
    required this.dimension,
    required this.filter,
    required this.onFilterChanged,
    required this.locations,
  });

  @override
  State<ProfitDimensionReportView> createState() =>
      _ProfitDimensionReportViewState();
}

class _ProfitDimensionReportViewState extends State<ProfitDimensionReportView> {
  bool _loading = true;
  Object? _error;
  Map<String, dynamic>? _data;

  ({String title, String col}) get _meta => switch (widget.dimension) {
        'product' => (title: 'Profit by Product', col: 'Product'),
        'unit' => (title: 'Profit by Unit', col: 'Unit'),
        _ => (title: 'Profit by Category', col: 'Category'),
      };

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant ProfitDimensionReportView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.api != widget.api ||
        oldWidget.dimension != widget.dimension ||
        oldWidget.filter != widget.filter) {
      _load();
    }
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final dq = widget.filter.resolvedDateQuery();
      final res = await widget.api.fetchV2ProfitByDimension(
        widget.dimension,
        from: dq.from,
        to: dq.to,
        preset: dq.preset,
        storeId: widget.filter.storeId,
      );
      if (mounted) {
        setState(() {
          _data = res;
          _loading = false;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = e;
          _loading = false;
        });
      }
    }
  }

  ReportExportBundle? _buildExport() {
    final d = _data;
    if (d == null) return null;
    final k = reportMap(d['kpis']);
    final rows = reportMapList(d['rows']);
    final exportRows = rows
        .map((r) => [
              reportStr(r['label']),
              PosFormat.qty(reportDouble(r['qty_sold'])),
              PosFormat.inr(reportInt(r['revenue_paise'])),
              PosFormat.inr(reportInt(r['cost_paise'])),
              PosFormat.inr(reportInt(r['profit_paise'])),
              '${reportDouble(r['margin_pct'])}%',
              '${reportDouble(r['share_pct'])}%',
            ])
        .toList();
    if (exportRows.isNotEmpty) {
      exportRows.add([
        'Total',
        PosFormat.qty(reportDouble(k['qty_sold'])),
        PosFormat.inr(reportInt(k['revenue_paise'])),
        PosFormat.inr(reportInt(k['cost_paise'])),
        PosFormat.inr(reportInt(k['profit_paise'])),
        '${reportDouble(k['margin_pct'])}%',
        '100%',
      ]);
    }
    return ReportExportBundle(
      title: _meta.title,
      slug: 'profit-by-${widget.dimension}',
      dateRangeLabel: widget.filter.displayRangeLabel,
      kpis: [
        ReportExportKpi(label: 'Net Revenue', value: PosFormat.inr(reportInt(k['revenue_paise']))),
        ReportExportKpi(label: 'Total Cost (COGS)', value: PosFormat.inr(reportInt(k['cost_paise']))),
        ReportExportKpi(label: 'Gross Profit', value: PosFormat.inr(reportInt(k['profit_paise']))),
        ReportExportKpi(label: 'Gross Margin', value: '${reportDouble(k['margin_pct'])}% (${PosFormat.qty(reportDouble(k['qty_sold']))} units)'),
      ],
      sections: [
        ReportExportSection(
          heading: _meta.title,
          headers: [_meta.col, 'Quantity', 'Revenue', 'COGS', 'Gross Profit', 'Margin %', 'Rev Share'],
          rows: exportRows,
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final k = reportMap(_data?['kpis']);
    final top10 = reportMapList(_data?['top_10']);
    final bottom10 = reportMapList(_data?['bottom_10']);
    final rows = reportMapList(_data?['rows']);
    final totalProfit = reportInt(k['profit_paise']);

    return PosReportShell(
      title: _meta.title,
      breadcrumb: _meta.title,
      slug: 'profit-by-${widget.dimension}',
      loading: _loading,
      error: _error,
      onRefresh: _load,
      filter: widget.filter,
      onFilterChanged: widget.onFilterChanged,
      locations: widget.locations,
      buildExportBundle: _buildExport,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          PosKpiGrid(
            tiles: [
              PosKpiTile(
                label: 'Net Revenue',
                value: PosFormat.inr(reportInt(k['revenue_paise'])),
                icon: Icons.currency_rupee_rounded,
                tone: PosKpiTone.violet,
              ),
              PosKpiTile(
                label: 'Total Cost (COGS)',
                value: PosFormat.inr(reportInt(k['cost_paise'])),
                icon: Icons.tag_rounded,
                tone: PosKpiTone.amber,
              ),
              PosKpiTile(
                label: 'Gross Profit',
                value: PosFormat.inr(totalProfit),
                icon: Icons.trending_up_rounded,
                tone: totalProfit >= 0 ? PosKpiTone.emerald : PosKpiTone.rose,
              ),
              PosKpiTile(
                label: 'Gross Margin',
                value: '${reportDouble(k['margin_pct'])}%',
                subtitle: '${PosFormat.qty(reportDouble(k['qty_sold']))} units sold',
                icon: Icons.percent_rounded,
                tone: PosKpiTone.sky,
              ),
            ],
          ),
          const SizedBox(height: 14),
          PosReportTwoCol(
            left: PosBarChart(
              title: 'Top 10 ${_meta.col}s by Profit',
              horizontal: true,
              items: top10
                  .map(
                    (r) => PosChartItem(
                      label: reportStr(r['label']),
                      value: reportDouble(r['profit_paise']),
                      color: PosTheme.emerald,
                    ),
                  )
                  .toList(),
            ),
            right: PosBarChart(
              title: 'Bottom 10 ${_meta.col}s by Profit',
              horizontal: true,
              items: bottom10
                  .map(
                    (r) => PosChartItem(
                      label: reportStr(r['label']),
                      value: reportDouble(r['profit_paise']),
                      color: PosTheme.amber,
                    ),
                  )
                  .toList(),
            ),
          ),
          const SizedBox(height: 14),
          PosReportDataTable<Map<String, dynamic>>(
            title: '${_meta.title} Margin Table',
            columns: [
              PosReportColumn(
                label: _meta.col,
                textValue: (r) => reportStr(r['label']),
                cellBuilder: (ctx, r) => Text(
                  reportStr(r['label']),
                  style: TextStyle(fontWeight: FontWeight.w700, color: PosTheme.inkOf(ctx)),
                ),
              ),
              PosReportColumn(
                label: 'Quantity',
                numeric: true,
                textValue: (r) => PosFormat.qty(reportDouble(r['qty_sold'])),
              ),
              PosReportColumn(
                label: 'Revenue',
                numeric: true,
                textValue: (r) => PosFormat.inr(reportInt(r['revenue_paise'])),
              ),
              PosReportColumn(
                label: 'COGS',
                numeric: true,
                textValue: (r) => PosFormat.inr(reportInt(r['cost_paise'])),
              ),
              PosReportColumn(
                label: 'Gross Profit',
                numeric: true,
                textValue: (r) => PosFormat.inr(reportInt(r['profit_paise'])),
                cellBuilder: (_, r) {
                  final p = reportInt(r['profit_paise']);
                  return Text(
                    PosFormat.inr(p),
                    style: TextStyle(
                      fontWeight: FontWeight.w800,
                      color: p >= 0 ? PosTheme.emerald : PosTheme.rose,
                    ),
                  );
                },
              ),
              PosReportColumn(
                label: 'Margin %',
                numeric: true,
                textValue: (r) => '${reportDouble(r['margin_pct'])}%',
              ),
              PosReportColumn(
                label: 'Rev Share',
                numeric: true,
                textValue: (r) => '${reportDouble(r['share_pct'])}%',
              ),
            ],
            rows: rows,
            footerCells: rows.isEmpty
                ? null
                : [
                    'Total',
                    PosFormat.qty(reportDouble(k['qty_sold'])),
                    PosFormat.inr(reportInt(k['revenue_paise'])),
                    PosFormat.inr(reportInt(k['cost_paise'])),
                    PosFormat.inr(totalProfit),
                    '${reportDouble(k['margin_pct'])}%',
                    '100%',
                  ],
          ),
        ],
      ),
    );
  }
}
