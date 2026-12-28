import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import '../../../core/formatters.dart';
import '../../../core/models.dart';
import '../../../core/theme.dart';
import '../../../data/pos_api_client.dart';
import '../../../services/report_export_service.dart';
import '../pos_reports_models.dart';
import '../widgets/pos_report_charts.dart';
import '../widgets/pos_report_shell.dart';

class StockReportView extends StatefulWidget {
  final PosApiClient api;
  final PosReportFilterState filter;
  final ValueChanged<PosReportFilterState> onFilterChanged;
  final List<PosStore> locations;

  const StockReportView({
    super.key,
    required this.api,
    required this.filter,
    required this.onFilterChanged,
    required this.locations,
  });

  @override
  State<StockReportView> createState() => _StockReportViewState();
}

class _StockReportViewState extends State<StockReportView> {
  String _stockStatus = 'all';
  bool _loading = true;
  Object? _error;
  Map<String, dynamic>? _data;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant StockReportView oldWidget) {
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
      final res = await widget.api.fetchV2Stock(
        from: dq.from,
        to: dq.to,
        preset: dq.preset,
        storeId: widget.filter.storeId,
        locationType: widget.filter.locationType,
        stockStatus: _stockStatus,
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
    return ReportExportBundle(
      title: 'Stock Ledger & Health',
      slug: 'stock-report',
      dateRangeLabel: widget.filter.displayRangeLabel,
      filterSummary: [
        'Stock Health: $_stockStatus',
        if (widget.filter.locationType != 'all') 'Location Type: ${widget.filter.locationType}',
      ],
      kpis: [
        ReportExportKpi(label: 'Total Units On Hand', value: PosFormat.qty(reportDouble(k['total_units']))),
        ReportExportKpi(label: 'Cost Valuation', value: PosFormat.inr(reportInt(k['cost_valuation_paise']))),
        ReportExportKpi(label: 'Retail Valuation', value: PosFormat.inr(reportInt(k['retail_valuation_paise']))),
        ReportExportKpi(label: 'Low Stock SKUs', value: '${reportInt(k['low_stock_count'])}'),
        ReportExportKpi(label: 'Out of Stock SKUs', value: '${reportInt(k['out_of_stock_count'])}'),
      ],
      sections: [
        ReportExportSection(
          heading: 'Stock Ledger',
          headers: ['Code', 'Product Name', 'Category', 'Location', 'Opening', 'Received', 'Sold', 'Closing Qty', 'Cost Value', 'Retail Value'],
          rows: rows
              .map((r) => [
                    reportStr(r['sku']),
                    reportStr(r['name']),
                    reportStr(r['category_name']),
                    '${reportStr(r['location_name'])} (${reportStr(r['location_role'], fallback: 'store')})',
                    PosFormat.qty(reportDouble(r['opening_qty'])),
                    PosFormat.qty(reportDouble(r['received_qty'])),
                    PosFormat.qty(reportDouble(r['sold_qty'])),
                    '${PosFormat.qty(reportDouble(r['on_hand']))} ${reportStr(r['unit'], fallback: '')}'.trim(),
                    PosFormat.inr(reportInt(r['cost_valuation_paise'])),
                    PosFormat.inr(reportInt(r['retail_valuation_paise'])),
                  ])
              .toList(),
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final k = reportMap(_data?['kpis']);
    final watchlist = reportMapList(_data?['watchlist']);
    final byCat = reportMapList(_data?['units_by_category']);
    final rows = reportMapList(_data?['rows']);

    final totalProd = reportInt(k['total_products']).clamp(1, 999999999);
    final healthyCount = reportInt(k['healthy_count']);
    final lowCount = reportInt(k['low_stock_count']);
    final outCount = reportInt(k['out_of_stock_count']);
    final negCount = reportInt(k['negative_count']);
    final healthyFrac = (healthyCount / totalProd).clamp(0.0, 1.0);
    final lowFrac = (lowCount / totalProd).clamp(0.0, 1.0);
    final outFrac = (outCount / totalProd).clamp(0.0, 1.0);

    return PosReportShell(
      title: 'Stock Ledger & Health',
      breadcrumb: 'Stock Report',
      slug: 'stock-report',
      loading: _loading,
      error: _error,
      onRefresh: _load,
      filter: widget.filter,
      onFilterChanged: widget.onFilterChanged,
      locations: widget.locations,
      showLocationTypeFilter: true,
      buildExportBundle: _buildExport,
      extraFilters: PosReportFilterDropdown<String>(
        value: _stockStatus,
        items: const [
          DropdownMenuItem(value: 'all', child: Text('All Stock Health')),
          DropdownMenuItem(value: 'healthy', child: Text('Healthy')),
          DropdownMenuItem(value: 'low_stock', child: Text('Low Stock')),
          DropdownMenuItem(value: 'out_of_stock', child: Text('Out of Stock')),
          DropdownMenuItem(value: 'negative', child: Text('Negative')),
        ],
        onChanged: (v) {
          if (v != null) {
            setState(() => _stockStatus = v);
            _load();
          }
        },
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // Stock Health Strip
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
                  spacing: 8,
                  runSpacing: 4,
                  alignment: WrapAlignment.spaceBetween,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    Row(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.baseline,
                      textBaseline: TextBaseline.alphabetic,
                      children: [
                        Text(
                          NumberFormat('#,##,##0.##', 'en_IN').format(reportDouble(k['total_units'])),
                          style: TextStyle(
                            fontSize: 22,
                            fontWeight: FontWeight.w900,
                            color: PosTheme.inkOf(context),
                          ),
                        ),
                        const SizedBox(width: 8),
                        Text(
                          'units on hand',
                          style: TextStyle(fontSize: 12.5, color: PosTheme.mutedInkOf(context)),
                        ),
                      ],
                    ),
                    Text(
                      '${reportInt(k['total_products'])} Products',
                      style: TextStyle(
                        fontSize: 12.5,
                        fontWeight: FontWeight.w700,
                        color: PosTheme.mutedInkOf(context),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                ClipRRect(
                  borderRadius: BorderRadius.circular(999),
                  child: SizedBox(
                    height: 10,
                    child: Row(
                      children: [
                        if (healthyFrac > 0)
                          Expanded(flex: (healthyFrac * 1000).round().clamp(1, 1000), child: const ColoredBox(color: PosTheme.emeraldBright)),
                        if (lowFrac > 0)
                          Expanded(flex: (lowFrac * 1000).round().clamp(1, 1000), child: const ColoredBox(color: PosTheme.amberLight)),
                        if (outFrac > 0)
                          Expanded(flex: (outFrac * 1000).round().clamp(1, 1000), child: const ColoredBox(color: PosTheme.rose)),
                        if (healthyFrac + lowFrac + outFrac <= 0)
                          Expanded(child: ColoredBox(color: PosTheme.mutedSurfaceOf(context))),
                      ],
                    ),
                  ),
                ),
                const SizedBox(height: 10),
                Wrap(
                  spacing: 16,
                  runSpacing: 6,
                  children: [
                    _healthDot(context, PosTheme.emeraldBright, 'Healthy', healthyCount),
                    _healthDot(context, PosTheme.amberLight, 'Low stock', lowCount),
                    _healthDot(context, PosTheme.rose, 'Out of stock', outCount),
                    _healthDot(context, const Color(0xFF991B1B), 'Negative', negCount),
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(height: 14),

          PosKpiGrid(
            tiles: [
              PosKpiTile(label: 'Cost Valuation', value: PosFormat.inr(reportInt(k['cost_valuation_paise'])), icon: Icons.account_balance_wallet_outlined, tone: PosKpiTone.violet),
              PosKpiTile(label: 'Retail Valuation', value: PosFormat.inr(reportInt(k['retail_valuation_paise'])), icon: Icons.inventory_2_outlined, tone: PosKpiTone.emerald),
              PosKpiTile(label: 'Low Stock SKUs', value: '$lowCount', icon: Icons.warning_amber_rounded, tone: PosKpiTone.amber),
              PosKpiTile(label: 'Out of Stock SKUs', value: '$outCount', icon: Icons.remove_shopping_cart_outlined, tone: PosKpiTone.rose),
            ],
          ),
          const SizedBox(height: 14),

          PosReportTwoCol(
            leftFlex: 5,
            rightFlex: 7,
            left: Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: PosTheme.surfaceOf(context),
                borderRadius: BorderRadius.circular(18),
                border: Border.all(color: PosTheme.borderOf(context)),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    'Low Stock Watchlist',
                    style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w800, color: PosTheme.inkOf(context)),
                  ),
                  const SizedBox(height: 10),
                  if (watchlist.isEmpty)
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 28),
                      child: Text(
                        'All products are above their alert levels.',
                        textAlign: TextAlign.center,
                        style: TextStyle(fontSize: 12, color: PosTheme.mutedInkOf(context)),
                      ),
                    )
                  else
                    ConstrainedBox(
                      constraints: const BoxConstraints(maxHeight: 240),
                      child: ListView.separated(
                        shrinkWrap: true,
                        itemCount: watchlist.length,
                        separatorBuilder: (_, _) => const SizedBox(height: 6),
                        itemBuilder: (ctx, idx) {
                          final w = watchlist[idx];
                          final onHand = reportDouble(w['on_hand']);
                          final isOos = onHand <= 0;
                          return Container(
                            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                            decoration: BoxDecoration(
                              color: PosTheme.mutedSurfaceOf(ctx),
                              borderRadius: BorderRadius.circular(11),
                              border: Border.all(color: PosTheme.borderOf(ctx)),
                            ),
                            child: Row(
                              children: [
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        reportStr(w['name']),
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: TextStyle(fontSize: 12.2, fontWeight: FontWeight.w700, color: PosTheme.inkOf(ctx)),
                                      ),
                                      Text(
                                        '${reportStr(w['location_name'])} · Reorder: ${PosFormat.qty(reportDouble(w['reorder_point']))}',
                                        style: TextStyle(fontSize: 11, color: PosTheme.mutedInkOf(ctx)),
                                      ),
                                    ],
                                  ),
                                ),
                                Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                                  decoration: BoxDecoration(
                                    color: isOos ? PosTheme.roseBgOf(ctx) : PosTheme.amberBgOf(ctx),
                                    borderRadius: BorderRadius.circular(7),
                                  ),
                                  child: Text(
                                    PosFormat.qty(onHand),
                                    style: TextStyle(
                                      fontSize: 12,
                                      fontWeight: FontWeight.w800,
                                      color: isOos ? PosTheme.rose : PosTheme.amber,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          );
                        },
                      ),
                    ),
                ],
              ),
            ),
            right: Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: PosTheme.surfaceOf(context),
                borderRadius: BorderRadius.circular(18),
                border: Border.all(color: PosTheme.borderOf(context)),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    'Units by Category',
                    style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w800, color: PosTheme.inkOf(context)),
                  ),
                  const SizedBox(height: 12),
                  if (byCat.isEmpty)
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 28),
                      child: Text(
                        'No categorized stock found.',
                        textAlign: TextAlign.center,
                        style: TextStyle(fontSize: 12, color: PosTheme.mutedInkOf(context)),
                      ),
                    )
                  else
                    LayoutBuilder(
                      builder: (ctx, box) {
                        final cols = box.maxWidth >= 600
                            ? 4
                            : box.maxWidth >= 420
                                ? 3
                                : box.maxWidth >= 260
                                    ? 2
                                    : 1;
                        const spacing = 8.0;
                        final tileW = (box.maxWidth - spacing * (cols - 1)) / cols;
                        return Wrap(
                          spacing: spacing,
                          runSpacing: spacing,
                          children: [
                            for (var i = 0; i < byCat.take(8).length; i++)
                              Container(
                                width: tileW,
                                padding: const EdgeInsets.all(12),
                                decoration: BoxDecoration(
                                  color: kReportChartPalette[i % kReportChartPalette.length],
                                  borderRadius: BorderRadius.circular(13),
                                ),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      reportStr(byCat[i]['category']),
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: const TextStyle(color: Colors.white, fontSize: 11.5, fontWeight: FontWeight.w700),
                                    ),
                                    const SizedBox(height: 10),
                                    Text(
                                      NumberFormat('#,##,##0.##', 'en_IN').format(reportDouble(byCat[i]['units'])),
                                      style: const TextStyle(color: Colors.white, fontSize: 17, fontWeight: FontWeight.w900),
                                    ),
                                  ],
                                ),
                              ),
                          ],
                        );
                      },
                    ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 14),

          PosReportDataTable<Map<String, dynamic>>(
            title: 'Stock Ledger',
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
              PosReportColumn(
                label: 'Location',
                textValue: (r) => '${reportStr(r['location_name'])} (${reportStr(r['location_role'], fallback: 'store')})',
              ),
              PosReportColumn(label: 'Opening', numeric: true, textValue: (r) => PosFormat.qty(reportDouble(r['opening_qty']))),
              PosReportColumn(label: 'Received', numeric: true, textValue: (r) => PosFormat.qty(reportDouble(r['received_qty']))),
              PosReportColumn(label: 'Sold', numeric: true, textValue: (r) => PosFormat.qty(reportDouble(r['sold_qty']))),
              PosReportColumn(
                label: 'Closing Qty',
                numeric: true,
                textValue: (r) => '${PosFormat.qty(reportDouble(r['on_hand']))} ${reportStr(r['unit'], fallback: '')}'.trim(),
                cellBuilder: (ctx, r) => Container(
                  padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                  decoration: BoxDecoration(
                    color: PosTheme.mutedSurfaceOf(ctx),
                    borderRadius: BorderRadius.circular(6),
                    border: Border.all(color: PosTheme.borderOf(ctx)),
                  ),
                  child: Text(
                    '${PosFormat.qty(reportDouble(r['on_hand']))} ${reportStr(r['unit'], fallback: '')}'.trim(),
                    style: const TextStyle(fontFamily: 'monospace', fontSize: 11.5, fontWeight: FontWeight.w800),
                  ),
                ),
              ),
              PosReportColumn(label: 'Cost Value', numeric: true, textValue: (r) => PosFormat.inr(reportInt(r['cost_valuation_paise']))),
              PosReportColumn(label: 'Retail Value', numeric: true, textValue: (r) => PosFormat.inr(reportInt(r['retail_valuation_paise']))),
            ],
            rows: rows,
          ),
        ],
      ),
    );
  }

  Widget _healthDot(BuildContext context, Color dot, String label, int count) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(width: 9, height: 9, decoration: BoxDecoration(shape: BoxShape.circle, color: dot)),
        const SizedBox(width: 6),
        Text(
          '$label ',
          style: TextStyle(fontSize: 12, color: PosTheme.mutedInkOf(context)),
        ),
        Text(
          '$count',
          style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: PosTheme.inkOf(context)),
        ),
      ],
    );
  }
}
