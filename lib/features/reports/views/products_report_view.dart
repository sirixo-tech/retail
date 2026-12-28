import 'package:flutter/material.dart';
import '../../../core/formatters.dart';
import '../../../core/models.dart';
import '../../../core/theme.dart';
import '../../../data/pos_api_client.dart';
import '../../../services/report_export_service.dart';
import '../pos_reports_models.dart';
import '../widgets/pos_report_charts.dart';
import '../widgets/pos_report_shell.dart';

class ProductsReportView extends StatefulWidget {
  final PosApiClient api;
  final PosReportFilterState filter;
  final ValueChanged<PosReportFilterState> onFilterChanged;
  final List<PosStore> locations;

  const ProductsReportView({
    super.key,
    required this.api,
    required this.filter,
    required this.onFilterChanged,
    required this.locations,
  });

  @override
  State<ProductsReportView> createState() => _ProductsReportViewState();
}

class _ProductsReportViewState extends State<ProductsReportView> {
  bool _loading = true;
  Object? _error;
  Map<String, dynamic>? _data;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant ProductsReportView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.api != widget.api || oldWidget.filter != widget.filter) {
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
      final res = await widget.api.fetchV2Products(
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
              reportStr(r['sku']),
              reportStr(r['name']),
              reportStr(r['category_name']),
              '${PosFormat.qty(reportDouble(r['qty_sold']))} pc',
              PosFormat.inr(reportInt(r['revenue_paise'])),
              '${reportDouble(r['margin_pct'])}%',
              PosFormat.qty(reportDouble(r['on_hand'])),
              '${reportDouble(r['sell_through_pct'])}%',
              '${reportDouble(r['share_pct'])}%',
            ])
        .toList();
    if (exportRows.isNotEmpty) {
      exportRows.add([
        'Total',
        '',
        '',
        PosFormat.qty(reportDouble(k['units_sold'])),
        PosFormat.inr(reportInt(k['revenue_paise'])),
        '',
        '',
        '',
        '100%',
      ]);
    }
    return ReportExportBundle(
      title: 'Product Performance Report',
      slug: 'products-report',
      dateRangeLabel: widget.filter.displayRangeLabel,
      kpis: [
        ReportExportKpi(label: 'Products', value: '${reportInt(k['total_products'])}'),
        ReportExportKpi(label: 'Products Sold', value: '${reportInt(k['products_sold'])}'),
        ReportExportKpi(label: 'Units Sold', value: PosFormat.qty(reportDouble(k['units_sold']))),
        ReportExportKpi(label: 'Revenue', value: PosFormat.inr(reportInt(k['revenue_paise']))),
      ],
      sections: [
        ReportExportSection(
          heading: 'SKU Performance',
          headers: ['Code', 'Product Name', 'Category', 'Total Sales', 'Total Amount', 'Margin %', 'On Hand', 'Sell-Through', 'Share'],
          rows: exportRows,
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final k = reportMap(_data?['kpis']);
    final top10 = reportMapList(_data?['top_10']);
    final rows = reportMapList(_data?['rows']);

    return PosReportShell(
      title: 'Product Performance',
      breadcrumb: 'Products Report',
      slug: 'products-report',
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
              PosKpiTile(label: 'Products', value: '${reportInt(k['total_products'])}', icon: Icons.grid_view_rounded, tone: PosKpiTone.violet),
              PosKpiTile(label: 'Products Sold', value: '${reportInt(k['products_sold'])}', icon: Icons.local_offer_outlined, tone: PosKpiTone.sky),
              PosKpiTile(label: 'Units Sold', value: PosFormat.qty(reportDouble(k['units_sold'])), icon: Icons.tag_rounded, tone: PosKpiTone.amber),
              PosKpiTile(label: 'Revenue', value: PosFormat.inr(reportInt(k['revenue_paise'])), icon: Icons.currency_rupee_rounded, tone: PosKpiTone.emerald),
            ],
          ),
          const SizedBox(height: 14),
          PosBarChart(
            title: 'Top 10 Products by Revenue',
            items: top10
                .map(
                  (p) => PosChartItem(
                    label: reportStr(p['name']),
                    value: reportDouble(p['revenue_paise']),
                  ),
                )
                .toList(),
          ),
          const SizedBox(height: 14),
          PosReportDataTable<Map<String, dynamic>>(
            title: 'SKU Performance Breakdown',
            columns: [
              PosReportColumn(
                label: 'Code',
                textValue: (r) => reportStr(r['sku']),
                cellBuilder: (_, r) => Text(reportStr(r['sku']), style: const TextStyle(fontFamily: 'monospace', fontWeight: FontWeight.w700)),
              ),
              PosReportColumn(
                label: 'Product Name',
                textValue: (r) => reportStr(r['name']),
                cellBuilder: (ctx, r) => Text(reportStr(r['name']), style: TextStyle(fontWeight: FontWeight.w700, color: PosTheme.inkOf(ctx))),
              ),
              PosReportColumn(label: 'Category', textValue: (r) => reportStr(r['category_name'])),
              PosReportColumn(label: 'Total Sales', numeric: true, textValue: (r) => '${PosFormat.qty(reportDouble(r['qty_sold']))} pc'),
              PosReportColumn(
                label: 'Total Amount',
                numeric: true,
                textValue: (r) => PosFormat.inr(reportInt(r['revenue_paise'])),
                cellBuilder: (_, r) => Text(
                  PosFormat.inr(reportInt(r['revenue_paise'])),
                  style: const TextStyle(fontWeight: FontWeight.w800, color: PosTheme.emerald),
                ),
              ),
              PosReportColumn(label: 'Margin %', numeric: true, textValue: (r) => '${reportDouble(r['margin_pct'])}%'),
              PosReportColumn(label: 'On Hand', numeric: true, textValue: (r) => PosFormat.qty(reportDouble(r['on_hand']))),
              PosReportColumn(label: 'Sell-Through', numeric: true, textValue: (r) => '${reportDouble(r['sell_through_pct'])}%'),
              PosReportColumn(
                label: 'Share',
                minWidth: 110,
                textValue: (r) => '${reportDouble(r['share_pct'])}%',
                cellBuilder: (ctx, r) {
                  final pct = reportDouble(r['share_pct']).clamp(0.0, 100.0);
                  return Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      SizedBox(
                        width: 40,
                        child: Text(
                          '${pct.toStringAsFixed(1)}%',
                          style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w700),
                        ),
                      ),
                      const SizedBox(width: 6),
                      Container(
                        width: 58,
                        height: 6,
                        decoration: BoxDecoration(
                          color: PosTheme.mutedSurfaceOf(ctx),
                          borderRadius: BorderRadius.circular(999),
                        ),
                        alignment: Alignment.centerLeft,
                        child: FractionallySizedBox(
                          widthFactor: (pct / 100.0).clamp(0.0, 1.0),
                          child: Container(
                            decoration: BoxDecoration(
                              color: PosTheme.accentViolet,
                              borderRadius: BorderRadius.circular(999),
                            ),
                          ),
                        ),
                      ),
                    ],
                  );
                },
              ),
            ],
            rows: rows,
            footerCells: rows.isEmpty
                ? null
                : ['Total', '', '', PosFormat.qty(reportDouble(k['units_sold'])), PosFormat.inr(reportInt(k['revenue_paise'])), '', '', '', '100%'],
          ),
        ],
      ),
    );
  }
}
