import 'package:flutter/material.dart';
import '../../../core/formatters.dart';
import '../../../core/models.dart';
import '../../../core/theme.dart';
import '../../../data/pos_api_client.dart';
import '../../../services/report_export_service.dart';
import '../pos_reports_models.dart';
import '../widgets/pos_report_charts.dart';
import '../widgets/pos_report_shell.dart';

class SalesReportView extends StatefulWidget {
  final PosApiClient api;
  final PosReportFilterState filter;
  final ValueChanged<PosReportFilterState> onFilterChanged;
  final List<PosStore> locations;
  final VoidCallback? onOpenThermalPrint;

  const SalesReportView({
    super.key,
    required this.api,
    required this.filter,
    required this.onFilterChanged,
    required this.locations,
    this.onOpenThermalPrint,
  });

  @override
  State<SalesReportView> createState() => _SalesReportViewState();
}

class _SalesReportViewState extends State<SalesReportView> {
  String _channel = 'all';
  String _groupBy = 'date';
  bool _loading = true;
  Object? _error;
  Map<String, dynamic>? _data;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant SalesReportView oldWidget) {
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
      final res = await widget.api.fetchV2Sales(
        from: dq.from,
        to: dq.to,
        preset: dq.preset,
        storeId: widget.filter.storeId,
        locationType: widget.filter.locationType,
        channel: _channel,
        groupBy: _groupBy,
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
    final breakdown = reportMapList(d['breakdown']);
    final invoices = reportMapList(d['invoices']);
    return ReportExportBundle(
      title: 'Sales Report',
      slug: 'sales-report',
      dateRangeLabel: widget.filter.displayRangeLabel,
      filterSummary: ['Channel: $_channel', 'Group by: $_groupBy'],
      kpis: [
        ReportExportKpi(label: 'Total Billed', value: PosFormat.inr(reportInt(k['total_billed_paise']))),
        ReportExportKpi(label: 'Net Taxable', value: PosFormat.inr(reportInt(k['net_taxable_paise']))),
        ReportExportKpi(label: 'GST Collected', value: PosFormat.inr(reportInt(k['total_tax_paise']))),
        ReportExportKpi(label: 'Discounts', value: PosFormat.inr(reportInt(k['total_discount_paise']))),
        ReportExportKpi(label: 'Avg Basket', value: '${PosFormat.inr(reportInt(k['avg_basket_paise']))} (${reportInt(k['bills'])} bills)'),
      ],
      sections: [
        ReportExportSection(
          heading: 'Grouped Breakdown (by $_groupBy)',
          headers: [_groupBy.toUpperCase(), 'Bills', 'Discounts', 'GST', 'Total Billed'],
          rows: breakdown
              .map((r) => [
                    reportStr(r['group']),
                    '${reportInt(r['bills'])}',
                    PosFormat.inr(reportInt(r['discount_paise'])),
                    PosFormat.inr(reportInt(r['tax_paise'])),
                    PosFormat.inr(reportInt(r['total_paise'])),
                  ])
              .toList(),
        ),
        ReportExportSection(
          heading: 'Invoices Drill-Down',
          headers: ['Date', 'Invoice #', 'Channel', 'Location', 'Customer', 'Cashier', 'Total'],
          rows: invoices
              .map((r) => [
                    formatReportDateTime(r['created_at']),
                    reportStr(r['number']),
                    reportStr(r['channel']).toUpperCase(),
                    reportStr(r['location_name']),
                    reportStr(r['customer_name']),
                    reportStr(r['cashier_name']),
                    PosFormat.inr(reportInt(r['total_paise'])),
                  ])
              .toList(),
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final k = reportMap(_data?['kpis']);
    final trend = reportMapList(_data?['trend']);
    final byChannel = reportMapList(_data?['by_channel']);
    final breakdown = reportMapList(_data?['breakdown']);
    final invoices = reportMapList(_data?['invoices']);
    final deltaRaw = k['delta_pct'];
    final deltaPct = deltaRaw is num ? deltaRaw : num.tryParse(deltaRaw?.toString() ?? '');

    return PosReportShell(
      title: 'Sales Report',
      breadcrumb: 'Sales Report',
      slug: 'sales-report',
      loading: _loading,
      error: _error,
      onRefresh: _load,
      filter: widget.filter,
      onFilterChanged: widget.onFilterChanged,
      locations: widget.locations,
      buildExportBundle: _buildExport,
      onOpenThermalPrint: widget.onOpenThermalPrint,
      extraFilters: Wrap(
        spacing: 8,
        runSpacing: 8,
        children: [
          PosReportFilterDropdown<String>(
            value: _channel,
            items: const [
              DropdownMenuItem(value: 'all', child: Text('All Channels')),
              DropdownMenuItem(value: 'pos', child: Text('POS Counter')),
              DropdownMenuItem(value: 'online', child: Text('Online Store')),
              DropdownMenuItem(value: 'kiosk', child: Text('Self-Checkout Kiosk')),
            ],
            onChanged: (v) {
              if (v != null) {
                setState(() => _channel = v);
                _load();
              }
            },
          ),
          PosReportFilterDropdown<String>(
            value: _groupBy,
            items: const [
              DropdownMenuItem(value: 'date', child: Text('Group by Date')),
              DropdownMenuItem(value: 'location', child: Text('Group by Location')),
              DropdownMenuItem(value: 'customer', child: Text('Group by Customer')),
              DropdownMenuItem(value: 'cashier', child: Text('Group by Cashier')),
              DropdownMenuItem(value: 'channel', child: Text('Group by Channel')),
            ],
            onChanged: (v) {
              if (v != null) {
                setState(() => _groupBy = v);
                _load();
              }
            },
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          PosKpiGrid(
            tiles: [
              PosKpiTile(
                label: 'Total Billed',
                value: PosFormat.inr(reportInt(k['total_billed_paise'])),
                deltaPct: deltaPct,
                icon: Icons.trending_up_rounded,
                tone: PosKpiTone.violet,
              ),
              PosKpiTile(
                label: 'Net Taxable',
                value: PosFormat.inr(reportInt(k['net_taxable_paise'])),
                icon: Icons.receipt_long_outlined,
                tone: PosKpiTone.emerald,
              ),
              PosKpiTile(
                label: 'GST Collected',
                value: PosFormat.inr(reportInt(k['total_tax_paise'])),
                icon: Icons.percent_rounded,
                tone: PosKpiTone.sky,
              ),
              PosKpiTile(
                label: 'Discounts',
                value: PosFormat.inr(reportInt(k['total_discount_paise'])),
                icon: Icons.local_offer_outlined,
                tone: PosKpiTone.amber,
              ),
              PosKpiTile(
                label: 'Avg Basket',
                value: PosFormat.inr(reportInt(k['avg_basket_paise'])),
                subtitle: '${reportInt(k['bills'])} bills',
                icon: Icons.shopping_bag_outlined,
                tone: PosKpiTone.rose,
              ),
            ],
          ),
          const SizedBox(height: 14),
          PosReportTwoCol(
            leftFlex: 7,
            rightFlex: 5,
            left: PosBarChart(
              title: 'Daily Sales Revenue',
              items: trend
                  .map(
                    (t) => PosChartItem(
                      label: reportStr(t['date']),
                      value: reportDouble(t['total_paise']),
                    ),
                  )
                  .toList(),
            ),
            right: PosDonutChart(
              title: 'Sales by Channel',
              items: byChannel
                  .map(
                    (c) => PosChartItem(
                      label: reportStr(c['channel']).toUpperCase(),
                      value: reportDouble(c['total_paise']),
                    ),
                  )
                  .toList(),
            ),
          ),
          const SizedBox(height: 14),
          PosReportDataTable<Map<String, dynamic>>(
            title: 'Grouped Breakdown (by $_groupBy)',
            columns: [
              PosReportColumn(
                label: _groupBy.toUpperCase(),
                textValue: (r) => reportStr(r['group']),
                cellBuilder: (ctx, r) => Text(
                  reportStr(r['group']),
                  style: TextStyle(fontWeight: FontWeight.w700, color: PosTheme.inkOf(ctx)),
                ),
              ),
              PosReportColumn(label: 'Bills', numeric: true, textValue: (r) => '${reportInt(r['bills'])}'),
              PosReportColumn(
                label: 'Discounts',
                numeric: true,
                textValue: (r) => PosFormat.inr(reportInt(r['discount_paise'])),
              ),
              PosReportColumn(
                label: 'GST',
                numeric: true,
                textValue: (r) => PosFormat.inr(reportInt(r['tax_paise'])),
              ),
              PosReportColumn(
                label: 'Total Billed',
                numeric: true,
                textValue: (r) => PosFormat.inr(reportInt(r['total_paise'])),
                cellBuilder: (ctx, r) => Text(
                  PosFormat.inr(reportInt(r['total_paise'])),
                  style: TextStyle(fontWeight: FontWeight.w800, color: PosTheme.inkOf(ctx)),
                ),
              ),
            ],
            rows: breakdown,
          ),
          const SizedBox(height: 14),
          PosReportDataTable<Map<String, dynamic>>(
            title: 'Invoices Drill-Down',
            columns: [
              PosReportColumn(label: 'Date', textValue: (r) => formatReportDateTime(r['created_at'])),
              PosReportColumn(
                label: 'Invoice #',
                textValue: (r) => reportStr(r['number']),
                cellBuilder: (_, r) => Text(
                  reportStr(r['number']),
                  style: const TextStyle(
                    fontFamily: 'monospace',
                    fontWeight: FontWeight.w800,
                    color: PosTheme.accentViolet,
                  ),
                ),
              ),
              PosReportColumn(
                label: 'Channel',
                textValue: (r) => reportStr(r['channel']).toUpperCase(),
                cellBuilder: (ctx, r) => Container(
                  padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                  decoration: BoxDecoration(
                    color: PosTheme.mutedSurfaceOf(ctx),
                    borderRadius: BorderRadius.circular(6),
                  ),
                  child: Text(
                    reportStr(r['channel']).toUpperCase(),
                    style: const TextStyle(fontSize: 10.5, fontWeight: FontWeight.w800),
                  ),
                ),
              ),
              PosReportColumn(label: 'Location', textValue: (r) => reportStr(r['location_name'])),
              PosReportColumn(label: 'Customer', textValue: (r) => reportStr(r['customer_name'])),
              PosReportColumn(label: 'Cashier', textValue: (r) => reportStr(r['cashier_name'])),
              PosReportColumn(
                label: 'Total',
                numeric: true,
                textValue: (r) => PosFormat.inr(reportInt(r['total_paise'])),
                cellBuilder: (ctx, r) => Text(
                  PosFormat.inr(reportInt(r['total_paise'])),
                  style: TextStyle(fontWeight: FontWeight.w800, color: PosTheme.inkOf(ctx)),
                ),
              ),
            ],
            rows: invoices,
          ),
        ],
      ),
    );
  }
}
