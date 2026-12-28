import 'package:flutter/material.dart';
import '../../../core/formatters.dart';
import '../../../core/models.dart';
import '../../../core/theme.dart';
import '../../../data/pos_api_client.dart';
import '../../../services/report_export_service.dart';
import '../pos_reports_models.dart';
import '../widgets/pos_report_charts.dart';
import '../widgets/pos_report_shell.dart';

/// Inventory Analytics (7 Tabs): Stock Value, Usage, Turnover, Reorder Forecast,
/// COGS & Margin, Waste & Shrinkage, and Supplier Purchasing.
class InventoryAnalyticsReportView extends StatefulWidget {
  final PosApiClient api;
  final PosReportFilterState filter;
  final ValueChanged<PosReportFilterState> onFilterChanged;
  final List<PosStore> locations;

  const InventoryAnalyticsReportView({
    super.key,
    required this.api,
    required this.filter,
    required this.onFilterChanged,
    required this.locations,
  });

  @override
  State<InventoryAnalyticsReportView> createState() =>
      _InventoryAnalyticsReportViewState();
}

class _InventoryAnalyticsReportViewState
    extends State<InventoryAnalyticsReportView> {
  static const List<(String, String, IconData)> _tabs = [
    ('stock_value', 'Stock Value', Icons.account_balance_wallet_outlined),
    ('usage', 'Usage', Icons.trending_down_rounded),
    ('turnover', 'Turnover', Icons.autorenew_rounded),
    ('forecast', 'Forecast', Icons.schedule_rounded),
    ('cogs_margin', 'COGS & Margin', Icons.pie_chart_outline_rounded),
    ('waste', 'Waste', Icons.delete_sweep_outlined),
    ('purchasing', 'Purchasing', Icons.local_shipping_outlined),
  ];

  bool _loading = true;
  Object? _error;
  Map<String, dynamic> _data = const {};
  String _tab = 'stock_value';
  String _classification = '';

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant InventoryAnalyticsReportView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.api != widget.api ||
        oldWidget.filter.preset != widget.filter.preset ||
        oldWidget.filter.fromDate != widget.filter.fromDate ||
        oldWidget.filter.toDate != widget.filter.toDate ||
        oldWidget.filter.storeId != widget.filter.storeId) {
      _load();
    }
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final q = widget.filter.resolvedDateQuery();
      final res = await widget.api.fetchV2InventoryAnalytics(
        from: q.from,
        to: q.to,
        preset: q.preset,
        storeId: widget.filter.storeId,
        classification: _classification,
      );
      if (!mounted) return;
      setState(() {
        _data = res;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e;
        _loading = false;
      });
    }
  }

  ReportExportBundle _buildExport() {
    final tabLabel = _tabs.firstWhere((t) => t.$1 == _tab).$2;
    final section = reportMap(_data[_tab]);
    final rows = reportMapList(section['rows']);

    List<String> headers;
    List<List<String>> exportRows;
    switch (_tab) {
      case 'stock_value':
        headers = const ['Product', 'SKU', 'Category', 'Location', 'On Hand', 'Unit Cost', 'Stock Value', 'Share %', 'Status'];
        exportRows = rows
            .map((r) => [
                  reportStr(r['name']),
                  reportStr(r['sku']),
                  reportStr(r['category']),
                  reportStr(r['location_name']),
                  '${reportDouble(r['on_hand']).toStringAsFixed(2)} ${reportStr(r['unit_short'], fallback: '')}'.trim(),
                  PosFormat.inr(reportInt(r['cost_paise'])),
                  PosFormat.inr(reportInt(r['value_paise'])),
                  '${reportDouble(r['share_pct']).toStringAsFixed(1)}%',
                  reportStr(r['status']),
                ])
            .toList();
        break;
      case 'usage':
        headers = const ['Product', 'SKU', 'Location', 'Sold', 'Transfer Out', 'Waste', 'Total Out', 'Avg/Day', 'Usage Cost'];
        exportRows = rows
            .map((r) => [
                  reportStr(r['name']),
                  reportStr(r['sku']),
                  reportStr(r['location_name']),
                  reportDouble(r['sold_qty']).toStringAsFixed(2),
                  reportDouble(r['transfer_out_qty']).toStringAsFixed(2),
                  reportDouble(r['waste_qty']).toStringAsFixed(2),
                  reportDouble(r['total_out_qty']).toStringAsFixed(2),
                  reportDouble(r['avg_daily_usage']).toStringAsFixed(2),
                  PosFormat.inr(reportInt(r['usage_cost_paise'])),
                ])
            .toList();
        break;
      case 'turnover':
        headers = const ['Product', 'SKU', 'Location', 'On Hand', 'Moved', 'Turnover', 'Days Cover', 'Value', 'Velocity'];
        exportRows = rows
            .map((r) => [
                  reportStr(r['name']),
                  reportStr(r['sku']),
                  reportStr(r['location_name']),
                  reportDouble(r['on_hand']).toStringAsFixed(2),
                  reportDouble(r['units_moved']).toStringAsFixed(2),
                  '${reportDouble(r['turnover_ratio']).toStringAsFixed(2)}x',
                  r['days_of_cover'] == null ? '—' : '${reportDouble(r['days_of_cover']).toStringAsFixed(0)}d',
                  PosFormat.inr(reportInt(r['value_paise'])),
                  reportStr(r['velocity']),
                ])
            .toList();
        break;
      case 'forecast':
        headers = const ['Product', 'Location', 'Supplier', 'On Hand', 'Reorder Pt', 'Daily Usage', 'Days Left', 'Suggested Qty', 'Est. Cost', 'Urgency'];
        exportRows = rows
            .map((r) => [
                  reportStr(r['name']),
                  reportStr(r['location_name']),
                  reportStr(r['supplier_name']),
                  reportDouble(r['on_hand']).toStringAsFixed(2),
                  reportDouble(r['reorder_point']).toStringAsFixed(2),
                  reportDouble(r['avg_daily_usage']).toStringAsFixed(2),
                  r['days_until_stockout'] == null ? '—' : '${reportDouble(r['days_until_stockout']).toStringAsFixed(1)}d',
                  reportDouble(r['suggested_reorder_qty']).toStringAsFixed(2),
                  PosFormat.inr(reportInt(r['estimated_cost_paise'])),
                  reportStr(r['urgency']),
                ])
            .toList();
        break;
      case 'cogs_margin':
        headers = const ['Product', 'SKU', 'Category', 'Qty Sold', 'Revenue', 'COGS', 'Gross Profit', 'Margin %'];
        exportRows = rows
            .map((r) => [
                  reportStr(r['name']),
                  reportStr(r['sku']),
                  reportStr(r['category']),
                  reportDouble(r['qty_sold']).toStringAsFixed(2),
                  PosFormat.inr(reportInt(r['revenue_paise'])),
                  PosFormat.inr(reportInt(r['cogs_paise'])),
                  PosFormat.inr(reportInt(r['gross_profit_paise'])),
                  '${reportDouble(r['margin_pct']).toStringAsFixed(1)}%',
                ])
            .toList();
        break;
      case 'waste':
        headers = const ['Product', 'SKU', 'Location', 'Reason', 'Units Lost', 'Cost Lost', 'Last Event'];
        exportRows = rows
            .map((r) => [
                  reportStr(r['name']),
                  reportStr(r['sku']),
                  reportStr(r['location_name']),
                  reportStr(r['reason']),
                  reportDouble(r['units_lost']).toStringAsFixed(2),
                  PosFormat.inr(reportInt(r['cost_paise'])),
                  formatReportDateTime(r['last_event_at']),
                ])
            .toList();
        break;
      default:
        headers = const ['Supplier', 'PO Count', 'Received', 'Total Spend', 'Paid', 'Pending Due', 'Share %'];
        exportRows = rows
            .map((r) => [
                  reportStr(r['supplier_name']),
                  '${reportInt(r['po_count'])}',
                  '${reportInt(r['received_count'])}',
                  PosFormat.inr(reportInt(r['total_spend_paise'])),
                  PosFormat.inr(reportInt(r['paid_paise'])),
                  PosFormat.inr(reportInt(r['due_paise'])),
                  '${reportDouble(r['share_pct']).toStringAsFixed(1)}%',
                ])
            .toList();
        break;
    }

    return ReportExportBundle(
      title: 'Inventory Analytics — $tabLabel',
      slug: 'inventory_analytics_$_tab',
      dateRangeLabel: widget.filter.displayRangeLabel,
      filterSummary: [
        'Tab: $tabLabel',
        if (_classification.isNotEmpty) 'Class: $_classification',
      ],
      sections: [
        ReportExportSection(
          heading: tabLabel,
          headers: headers,
          rows: exportRows,
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final range = reportMap(_data['range']);
    final valuationMethod = reportStr(range['valuation_method'], fallback: 'weighted_average');

    return PosReportShell(
      title: 'Inventory Analytics',
      breadcrumb: 'Inventory & Stock / Analytics',
      slug: 'inventory_analytics',
      filter: widget.filter,
      onFilterChanged: widget.onFilterChanged,
      locations: widget.locations,
      loading: _loading,
      error: _error,
      onRefresh: _load,
      buildExportBundle: _buildExport,
      extraFilters: PosReportFilterDropdown<String>(
        value: _classification,
        items: const [
          DropdownMenuItem(value: '', child: Text('All Item Classes')),
          DropdownMenuItem(value: 'company_perishable', child: Text('Perishable / Fresh')),
          DropdownMenuItem(value: 'company_non_food', child: Text('Non-Food / Packaged')),
        ],
        onChanged: (v) {
          if (v == null) return;
          setState(() => _classification = v);
          _load();
        },
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // 7-Tab Selector Strip
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(
              children: _tabs.map((t) {
                final active = _tab == t.$1;
                return Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: InkWell(
                    key: ValueKey('inv-analytics-tab-${t.$1}'),
                    onTap: () => setState(() => _tab = t.$1),
                    borderRadius: BorderRadius.circular(12),
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 9),
                      decoration: BoxDecoration(
                        color: active ? PosTheme.accentViolet : PosTheme.surfaceOf(context),
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(
                          color: active ? PosTheme.accentViolet : PosTheme.borderOf(context),
                        ),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Icon(
                            t.$3,
                            size: 15,
                            color: active ? Colors.white : PosTheme.mutedInkOf(context),
                          ),
                          const SizedBox(width: 6),
                          Text(
                            t.$2,
                            style: TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w800,
                              color: active ? Colors.white : PosTheme.inkOf(context),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                );
              }).toList(),
            ),
          ),
          const SizedBox(height: 14),
          switch (_tab) {
            'stock_value' => _buildStockValueTab(context, valuationMethod),
            'usage' => _buildUsageTab(context),
            'turnover' => _buildTurnoverTab(context),
            'forecast' => _buildForecastTab(context),
            'cogs_margin' => _buildCogsMarginTab(context),
            'waste' => _buildWasteTab(context),
            _ => _buildPurchasingTab(context),
          },
        ],
      ),
    );
  }

  Widget _buildStockValueTab(BuildContext context, String valuationMethod) {
    final s = reportMap(_data['stock_value']);
    final kpis = reportMap(s['kpis']);
    final catDist = reportMapList(s['category_distribution']);
    final topItems = reportMapList(s['top_value_items']);
    final rows = reportMapList(s['rows']);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        PosKpiGrid(
          tiles: [
            PosKpiTile(
              label: 'Total Stock Value',
              value: PosFormat.inr(reportInt(kpis['total_stock_value_paise'])),
              subtitle: valuationMethod == 'fifo' ? 'FIFO basis' : 'Weighted Avg basis',
              icon: Icons.account_balance_wallet_outlined,
              tone: PosKpiTone.violet,
            ),
            PosKpiTile(
              label: 'FIFO Valuation',
              value: PosFormat.inr(reportInt(kpis['fifo_stock_value_paise'])),
              subtitle: 'WAC ${PosFormat.inr(reportInt(kpis['weighted_avg_stock_value_paise']))}',
              icon: Icons.layers_outlined,
              tone: PosKpiTone.sky,
            ),
            PosKpiTile(
              label: 'Total SKUs',
              value: '${reportInt(kpis['total_skus'])}',
              subtitle: '${reportInt(kpis['in_stock_skus'])} healthy · ${reportInt(kpis['low_stock_skus'])} low',
              icon: Icons.inventory_2_outlined,
              tone: PosKpiTone.emerald,
            ),
            PosKpiTile(
              label: 'Out of Stock',
              value: '${reportInt(kpis['out_of_stock_skus'])}',
              subtitle: '${reportDouble(kpis['total_units_on_hand']).toStringAsFixed(0)} units on hand',
              icon: Icons.warning_amber_rounded,
              tone: reportInt(kpis['out_of_stock_skus']) > 0 ? PosKpiTone.rose : PosKpiTone.emerald,
            ),
          ],
        ),
        const SizedBox(height: 14),
        PosReportTwoCol(
          left: PosDonutChart(
            title: 'Stock Value by Category',
            items: catDist
                .map((c) => PosChartItem(
                      label: reportStr(c['category'], fallback: 'Uncategorized'),
                      value: reportDouble(c['value_paise']),
                    ))
                .toList(),
          ),
          right: PosBarChart(
            title: 'Top Value SKUs',
            horizontal: true,
            items: topItems
                .map((i) => PosChartItem(
                      label: reportStr(i['name']),
                      value: reportDouble(i['value_paise']),
                    ))
                .toList(),
          ),
        ),
        const SizedBox(height: 14),
        PosReportDataTable<Map<String, dynamic>>(
          title: 'Stock Valuation Breakdown (${rows.length})',
          rows: rows,
          columns: [
            PosReportColumn(label: 'Product', textValue: (r) => reportStr(r['name'])),
            PosReportColumn(label: 'Category', textValue: (r) => reportStr(r['category'])),
            PosReportColumn(label: 'Location', textValue: (r) => reportStr(r['location_name'])),
            PosReportColumn(
              label: 'On Hand',
              numeric: true,
              textValue: (r) => '${reportDouble(r['on_hand']).toStringAsFixed(2)} ${reportStr(r['unit_short'], fallback: '')}'.trim(),
            ),
            PosReportColumn(
              label: 'Unit Cost',
              numeric: true,
              textValue: (r) => PosFormat.inr(reportInt(r['cost_paise'])),
            ),
            PosReportColumn(
              label: 'Value',
              numeric: true,
              textValue: (r) => PosFormat.inr(reportInt(r['value_paise'])),
            ),
            PosReportColumn(
              label: 'Status',
              textValue: (r) => reportStr(r['status']),
              cellBuilder: (ctx, r) => _statusPill(ctx, reportStr(r['status'])),
            ),
          ],
        ),
      ],
    );
  }

  Widget _buildUsageTab(BuildContext context) {
    final s = reportMap(_data['usage']);
    final kpis = reportMap(s['kpis']);
    final trend = reportMapList(s['daily_trend']);
    final rows = reportMapList(s['rows']);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        PosKpiGrid(
          tiles: [
            PosKpiTile(
              label: 'Total Units Out',
              value: reportDouble(kpis['total_units_out']).toStringAsFixed(1),
              icon: Icons.call_made_rounded,
              tone: PosKpiTone.violet,
            ),
            PosKpiTile(
              label: 'Usage Cost',
              value: PosFormat.inr(reportInt(kpis['total_usage_cost_paise'])),
              icon: Icons.currency_rupee_rounded,
              tone: PosKpiTone.amber,
            ),
            PosKpiTile(
              label: 'Avg Daily Units',
              value: reportDouble(kpis['avg_daily_units']).toStringAsFixed(1),
              icon: Icons.speed_rounded,
              tone: PosKpiTone.sky,
            ),
            PosKpiTile(
              label: 'Active Moving SKUs',
              value: '${reportInt(kpis['active_moving_skus'])}',
              icon: Icons.bolt_rounded,
              tone: PosKpiTone.emerald,
            ),
          ],
        ),
        const SizedBox(height: 14),
        PosBarChart(
          title: 'Daily Consumption Cost',
          items: trend
              .map((d) => PosChartItem(
                    label: reportStr(d['date']).length >= 10
                        ? reportStr(d['date']).substring(5, 10)
                        : reportStr(d['date']),
                    value: reportDouble(d['cost_paise']),
                  ))
              .toList(),
        ),
        const SizedBox(height: 14),
        PosReportDataTable<Map<String, dynamic>>(
          title: 'SKU Consumption Ledger (${rows.length})',
          rows: rows,
          columns: [
            PosReportColumn(label: 'Product', textValue: (r) => reportStr(r['name'])),
            PosReportColumn(label: 'Location', textValue: (r) => reportStr(r['location_name'])),
            PosReportColumn(label: 'Sold', numeric: true, textValue: (r) => reportDouble(r['sold_qty']).toStringAsFixed(1)),
            PosReportColumn(label: 'Transfer Out', numeric: true, textValue: (r) => reportDouble(r['transfer_out_qty']).toStringAsFixed(1)),
            PosReportColumn(label: 'Waste', numeric: true, textValue: (r) => reportDouble(r['waste_qty']).toStringAsFixed(1)),
            PosReportColumn(label: 'Avg/Day', numeric: true, textValue: (r) => reportDouble(r['avg_daily_usage']).toStringAsFixed(2)),
            PosReportColumn(label: 'Usage Cost', numeric: true, textValue: (r) => PosFormat.inr(reportInt(r['usage_cost_paise']))),
          ],
        ),
      ],
    );
  }

  Widget _buildTurnoverTab(BuildContext context) {
    final s = reportMap(_data['turnover']);
    final kpis = reportMap(s['kpis']);
    final pie = reportMapList(s['velocity_pie']);
    final rows = reportMapList(s['rows']);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        PosKpiGrid(
          tiles: [
            PosKpiTile(
              label: 'Avg Turnover Ratio',
              value: '${reportDouble(kpis['avg_turnover_ratio']).toStringAsFixed(2)}x',
              icon: Icons.autorenew_rounded,
              tone: PosKpiTone.violet,
            ),
            PosKpiTile(
              label: 'Fast Moving SKUs',
              value: '${reportInt(kpis['fast_moving_count'])}',
              icon: Icons.rocket_launch_outlined,
              tone: PosKpiTone.emerald,
            ),
            PosKpiTile(
              label: 'Slow Moving SKUs',
              value: '${reportInt(kpis['slow_moving_count'])}',
              icon: Icons.hourglass_bottom_rounded,
              tone: PosKpiTone.amber,
            ),
            PosKpiTile(
              label: 'Dead Stock SKUs',
              value: '${reportInt(kpis['dead_stock_count'])}',
              subtitle: PosFormat.inr(reportInt(kpis['dead_stock_value_paise'])),
              icon: Icons.inventory_outlined,
              tone: PosKpiTone.rose,
            ),
          ],
        ),
        const SizedBox(height: 14),
        PosDonutChart(
          title: 'SKU Velocity Distribution',
          formatValue: (v) => '${v.round()} SKUs',
          items: pie
              .map((p) => PosChartItem(
                    label: reportStr(p['label']),
                    value: reportDouble(p['count']),
                  ))
              .toList(),
        ),
        const SizedBox(height: 14),
        PosReportDataTable<Map<String, dynamic>>(
          title: 'Inventory Velocity & Days of Cover (${rows.length})',
          rows: rows,
          columns: [
            PosReportColumn(label: 'Product', textValue: (r) => reportStr(r['name'])),
            PosReportColumn(label: 'Location', textValue: (r) => reportStr(r['location_name'])),
            PosReportColumn(label: 'On Hand', numeric: true, textValue: (r) => reportDouble(r['on_hand']).toStringAsFixed(1)),
            PosReportColumn(label: 'Moved', numeric: true, textValue: (r) => reportDouble(r['units_moved']).toStringAsFixed(1)),
            PosReportColumn(label: 'Turnover', numeric: true, textValue: (r) => '${reportDouble(r['turnover_ratio']).toStringAsFixed(2)}x'),
            PosReportColumn(
              label: 'Days Cover',
              numeric: true,
              textValue: (r) => r['days_of_cover'] == null ? '—' : '${reportDouble(r['days_of_cover']).toStringAsFixed(0)}d',
            ),
            PosReportColumn(
              label: 'Velocity',
              textValue: (r) => reportStr(r['velocity']),
              cellBuilder: (ctx, r) => _statusPill(ctx, reportStr(r['velocity'])),
            ),
          ],
        ),
      ],
    );
  }

  Widget _buildForecastTab(BuildContext context) {
    final s = reportMap(_data['forecast']);
    final kpis = reportMap(s['kpis']);
    final rows = reportMapList(s['rows']);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        PosKpiGrid(
          tiles: [
            PosKpiTile(
              label: 'Needs Reorder',
              value: '${reportInt(kpis['needs_reorder_count'])}',
              icon: Icons.shopping_cart_checkout_rounded,
              tone: PosKpiTone.amber,
            ),
            PosKpiTile(
              label: 'Critical Stockouts',
              value: '${reportInt(kpis['critical_stockout_count'])}',
              icon: Icons.error_outline_rounded,
              tone: PosKpiTone.rose,
            ),
            PosKpiTile(
              label: 'Suggested Order Units',
              value: reportDouble(kpis['suggested_order_units']).toStringAsFixed(0),
              icon: Icons.add_box_outlined,
              tone: PosKpiTone.sky,
            ),
            PosKpiTile(
              label: 'Est. Restock Cost',
              value: PosFormat.inr(reportInt(kpis['estimated_restock_cost_paise'])),
              icon: Icons.payments_outlined,
              tone: PosKpiTone.violet,
            ),
          ],
        ),
        const SizedBox(height: 14),
        PosReportDataTable<Map<String, dynamic>>(
          title: 'Reorder Forecast Recommendations (${rows.length})',
          rows: rows,
          columns: [
            PosReportColumn(label: 'Product', textValue: (r) => reportStr(r['name'])),
            PosReportColumn(label: 'Supplier', textValue: (r) => reportStr(r['supplier_name'])),
            PosReportColumn(label: 'On Hand', numeric: true, textValue: (r) => reportDouble(r['on_hand']).toStringAsFixed(1)),
            PosReportColumn(label: 'Reorder Pt', numeric: true, textValue: (r) => reportDouble(r['reorder_point']).toStringAsFixed(1)),
            PosReportColumn(
              label: 'Days Left',
              numeric: true,
              textValue: (r) => r['days_until_stockout'] == null ? '—' : '${reportDouble(r['days_until_stockout']).toStringAsFixed(1)}d',
            ),
            PosReportColumn(label: 'Order Qty', numeric: true, textValue: (r) => reportDouble(r['suggested_reorder_qty']).toStringAsFixed(0)),
            PosReportColumn(label: 'Est. Cost', numeric: true, textValue: (r) => PosFormat.inr(reportInt(r['estimated_cost_paise']))),
            PosReportColumn(
              label: 'Urgency',
              textValue: (r) => reportStr(r['urgency']),
              cellBuilder: (ctx, r) => _statusPill(ctx, reportStr(r['urgency'])),
            ),
          ],
        ),
      ],
    );
  }

  Widget _buildCogsMarginTab(BuildContext context) {
    final s = reportMap(_data['cogs_margin']);
    final kpis = reportMap(s['kpis']);
    final trend = reportMapList(s['daily_trend']);
    final rows = reportMapList(s['rows']);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        PosKpiGrid(
          tiles: [
            PosKpiTile(
              label: 'Revenue',
              value: PosFormat.inr(reportInt(kpis['revenue_paise'])),
              icon: Icons.trending_up_rounded,
              tone: PosKpiTone.violet,
            ),
            PosKpiTile(
              label: 'COGS',
              value: PosFormat.inr(reportInt(kpis['cogs_paise'])),
              icon: Icons.receipt_long_outlined,
              tone: PosKpiTone.amber,
            ),
            PosKpiTile(
              label: 'Gross Profit',
              value: PosFormat.inr(reportInt(kpis['gross_profit_paise'])),
              icon: Icons.savings_outlined,
              tone: PosKpiTone.emerald,
            ),
            PosKpiTile(
              label: 'Gross Margin',
              value: '${reportDouble(kpis['gross_margin_pct']).toStringAsFixed(1)}%',
              icon: Icons.percent_rounded,
              tone: PosKpiTone.sky,
            ),
          ],
        ),
        const SizedBox(height: 14),
        PosBarChart(
          title: 'Daily Gross Profit Trend',
          items: trend
              .map((d) => PosChartItem(
                    label: reportStr(d['date']).length >= 10
                        ? reportStr(d['date']).substring(5, 10)
                        : reportStr(d['date']),
                    value: reportDouble(d['profit_paise']),
                    color: PosTheme.emerald,
                  ))
              .toList(),
        ),
        const SizedBox(height: 14),
        PosReportDataTable<Map<String, dynamic>>(
          title: 'SKU COGS & Gross Margin (${rows.length})',
          rows: rows,
          columns: [
            PosReportColumn(label: 'Product', textValue: (r) => reportStr(r['name'])),
            PosReportColumn(label: 'Category', textValue: (r) => reportStr(r['category'])),
            PosReportColumn(label: 'Qty Sold', numeric: true, textValue: (r) => reportDouble(r['qty_sold']).toStringAsFixed(1)),
            PosReportColumn(label: 'Revenue', numeric: true, textValue: (r) => PosFormat.inr(reportInt(r['revenue_paise']))),
            PosReportColumn(label: 'COGS', numeric: true, textValue: (r) => PosFormat.inr(reportInt(r['cogs_paise']))),
            PosReportColumn(label: 'Gross Profit', numeric: true, textValue: (r) => PosFormat.inr(reportInt(r['gross_profit_paise']))),
            PosReportColumn(label: 'Margin %', numeric: true, textValue: (r) => '${reportDouble(r['margin_pct']).toStringAsFixed(1)}%'),
          ],
        ),
      ],
    );
  }

  Widget _buildWasteTab(BuildContext context) {
    final s = reportMap(_data['waste']);
    final kpis = reportMap(s['kpis']);
    final byReason = reportMapList(s['by_reason']);
    final rows = reportMapList(s['rows']);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        PosKpiGrid(
          tiles: [
            PosKpiTile(
              label: 'Waste Cost',
              value: PosFormat.inr(reportInt(kpis['total_waste_cost_paise'])),
              icon: Icons.money_off_csred_outlined,
              tone: PosKpiTone.rose,
            ),
            PosKpiTile(
              label: 'Units Lost',
              value: reportDouble(kpis['total_waste_units']).toStringAsFixed(1),
              icon: Icons.delete_outline_rounded,
              tone: PosKpiTone.amber,
            ),
            PosKpiTile(
              label: 'Waste Events',
              value: '${reportInt(kpis['waste_events_count'])}',
              icon: Icons.event_note_outlined,
              tone: PosKpiTone.sky,
            ),
            PosKpiTile(
              label: 'Shrinkage % of Stock',
              value: '${reportDouble(kpis['shrinkage_pct_of_stock']).toStringAsFixed(2)}%',
              icon: Icons.percent_rounded,
              tone: PosKpiTone.violet,
            ),
          ],
        ),
        const SizedBox(height: 14),
        PosDonutChart(
          title: 'Waste & Shrinkage by Reason',
          items: byReason
              .map((r) => PosChartItem(
                    label: reportStr(r['reason'], fallback: 'Unspecified'),
                    value: reportDouble(r['cost_paise']),
                  ))
              .toList(),
        ),
        const SizedBox(height: 14),
        PosReportDataTable<Map<String, dynamic>>(
          title: 'Waste & Shrinkage Register (${rows.length})',
          rows: rows,
          columns: [
            PosReportColumn(label: 'Product', textValue: (r) => reportStr(r['name'])),
            PosReportColumn(label: 'Location', textValue: (r) => reportStr(r['location_name'])),
            PosReportColumn(label: 'Reason', textValue: (r) => reportStr(r['reason'])),
            PosReportColumn(label: 'Units Lost', numeric: true, textValue: (r) => reportDouble(r['units_lost']).toStringAsFixed(2)),
            PosReportColumn(label: 'Cost Lost', numeric: true, textValue: (r) => PosFormat.inr(reportInt(r['cost_paise']))),
            PosReportColumn(label: 'Last Event', textValue: (r) => formatReportDateTime(r['last_event_at'])),
          ],
        ),
      ],
    );
  }

  Widget _buildPurchasingTab(BuildContext context) {
    final s = reportMap(_data['purchasing']);
    final kpis = reportMap(s['kpis']);
    final rows = reportMapList(s['rows']);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        PosKpiGrid(
          tiles: [
            PosKpiTile(
              label: 'Total PO Spend',
              value: PosFormat.inr(reportInt(kpis['total_po_spend_paise'])),
              subtitle: '${reportInt(kpis['po_count'])} POs',
              icon: Icons.local_shipping_outlined,
              tone: PosKpiTone.violet,
            ),
            PosKpiTile(
              label: 'Paid to Suppliers',
              value: PosFormat.inr(reportInt(kpis['total_paid_paise'])),
              icon: Icons.check_circle_outline_rounded,
              tone: PosKpiTone.emerald,
            ),
            PosKpiTile(
              label: 'Pending Dues',
              value: PosFormat.inr(reportInt(kpis['total_due_paise'])),
              icon: Icons.pending_actions_rounded,
              tone: reportInt(kpis['total_due_paise']) > 0 ? PosKpiTone.amber : PosKpiTone.emerald,
            ),
            PosKpiTile(
              label: 'Active Suppliers',
              value: '${reportInt(kpis['suppliers_engaged'])}',
              icon: Icons.handshake_outlined,
              tone: PosKpiTone.sky,
            ),
          ],
        ),
        const SizedBox(height: 14),
        PosBarChart(
          title: 'Spend by Supplier',
          horizontal: true,
          items: rows
              .map((r) => PosChartItem(
                    label: reportStr(r['supplier_name']),
                    value: reportDouble(r['total_spend_paise']),
                  ))
              .toList(),
        ),
        const SizedBox(height: 14),
        PosReportDataTable<Map<String, dynamic>>(
          title: 'Supplier Purchasing Summary (${rows.length})',
          rows: rows,
          columns: [
            PosReportColumn(label: 'Supplier', textValue: (r) => reportStr(r['supplier_name'])),
            PosReportColumn(label: 'POs', numeric: true, textValue: (r) => '${reportInt(r['po_count'])}'),
            PosReportColumn(label: 'Received', numeric: true, textValue: (r) => '${reportInt(r['received_count'])}'),
            PosReportColumn(label: 'Total Spend', numeric: true, textValue: (r) => PosFormat.inr(reportInt(r['total_spend_paise']))),
            PosReportColumn(label: 'Paid', numeric: true, textValue: (r) => PosFormat.inr(reportInt(r['paid_paise']))),
            PosReportColumn(label: 'Due', numeric: true, textValue: (r) => PosFormat.inr(reportInt(r['due_paise']))),
            PosReportColumn(label: 'Share %', numeric: true, textValue: (r) => '${reportDouble(r['share_pct']).toStringAsFixed(1)}%'),
          ],
        ),
      ],
    );
  }

  Widget _statusPill(BuildContext context, String raw) {
    final s = raw.toLowerCase();
    final (Color fg, Color bg) = switch (s) {
      'healthy' || 'in_stock' || 'fast' || 'ok' => (PosTheme.emerald, PosTheme.emeraldBgOf(context)),
      'low' || 'low_stock' || 'slow' || 'soon' || 'warning' => (PosTheme.amber, PosTheme.amberBgOf(context)),
      'out' || 'out_of_stock' || 'dead' || 'critical' => (PosTheme.rose, PosTheme.roseBgOf(context)),
      _ => (PosTheme.sky, PosTheme.skyBgOf(context)),
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(
        raw.replaceAll('_', ' ').toUpperCase(),
        style: TextStyle(fontSize: 10, fontWeight: FontWeight.w800, color: fg),
      ),
    );
  }
}
