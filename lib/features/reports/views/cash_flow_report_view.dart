import 'package:flutter/material.dart';
import '../../../core/formatters.dart';
import '../../../core/models.dart';
import '../../../core/theme.dart';
import '../../../data/pos_api_client.dart';
import '../../../services/report_export_service.dart';
import '../pos_reports_models.dart';
import '../widgets/pos_report_charts.dart';
import '../widgets/pos_report_shell.dart';

class CashFlowReportView extends StatefulWidget {
  final PosApiClient api;
  final PosReportFilterState filter;
  final ValueChanged<PosReportFilterState> onFilterChanged;
  final List<PosStore> locations;

  const CashFlowReportView({
    super.key,
    required this.api,
    required this.filter,
    required this.onFilterChanged,
    required this.locations,
  });

  @override
  State<CashFlowReportView> createState() => _CashFlowReportViewState();
}

class _CashFlowReportViewState extends State<CashFlowReportView> {
  bool _loading = true;
  Object? _error;
  Map<String, dynamic>? _data;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant CashFlowReportView oldWidget) {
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
      final res = await widget.api.fetchV2CashFlow(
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
    final cats = reportMap(d['categories']);
    final inflows = reportMapList(cats['inflows']);
    final outflows = reportMapList(cats['outflows']);
    final byMode = reportMapList(d['by_mode']);
    final shifts = reportMapList(d['shifts']);

    return ReportExportBundle(
      title: 'Cash Flow & Till Reconciliation',
      slug: 'cash-flow-report',
      dateRangeLabel: widget.filter.displayRangeLabel,
      kpis: [
        ReportExportKpi(label: 'Opening Balance', value: PosFormat.inr(reportInt(k['opening_balance_paise']))),
        ReportExportKpi(label: 'Total Inflows', value: PosFormat.inr(reportInt(k['total_inflows_paise']))),
        ReportExportKpi(label: 'Total Outflows', value: PosFormat.inr(reportInt(k['total_outflows_paise']))),
        ReportExportKpi(label: 'Net Cash Flow', value: PosFormat.inr(reportInt(k['net_cash_flow_paise']))),
        ReportExportKpi(label: 'Closing Balance', value: PosFormat.inr(reportInt(k['closing_balance_paise']))),
      ],
      sections: [
        ReportExportSection(
          heading: 'Inflows vs Outflows by Category',
          headers: ['Type', 'Category', 'Amount'],
          rows: [
            ...inflows.map((c) => ['Inflow', reportStr(c['label']), PosFormat.inr(reportInt(c['amount_paise']))]),
            ...outflows.map((c) => ['Outflow', reportStr(c['label']), PosFormat.inr(reportInt(c['amount_paise']))]),
          ],
        ),
        ReportExportSection(
          heading: 'Payment Mode Breakdown',
          headers: ['Payment Mode', 'Inflows', 'Outflows', 'Net Movement'],
          rows: byMode
              .map((r) => [
                    reportStr(r['mode']).replaceAll('_', ' ').toUpperCase(),
                    PosFormat.inr(reportInt(r['inflow_paise'])),
                    PosFormat.inr(reportInt(r['outflow_paise'])),
                    PosFormat.inr(reportInt(r['net_paise'])),
                  ])
              .toList(),
        ),
        ReportExportSection(
          heading: 'Shift & Till Cash Reconciliation',
          headers: ['Branch', 'Cashier', 'Opened', 'Opening', 'Expected', 'Actual', 'Variance', 'Status'],
          rows: shifts
              .map((r) => [
                    reportStr(r['store_name']),
                    reportStr(r['cashier_name']),
                    formatReportDateTime(r['opened_at']),
                    PosFormat.inr(reportInt(r['opening_cash_paise'])),
                    r['expected_cash_paise'] != null ? PosFormat.inr(reportInt(r['expected_cash_paise'])) : '—',
                    r['actual_cash_paise'] != null ? PosFormat.inr(reportInt(r['actual_cash_paise'])) : '—',
                    r['variance_paise'] != null ? PosFormat.inr(reportInt(r['variance_paise'])) : '—',
                    reportStr(r['status']),
                  ])
              .toList(),
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final k = reportMap(_data?['kpis']);
    final cats = reportMap(_data?['categories']);
    final inflows = reportMapList(cats['inflows']);
    final outflows = reportMapList(cats['outflows']);
    final trend = reportMapList(_data?['trend']);
    final byMode = reportMapList(_data?['by_mode']);
    final shifts = reportMapList(_data?['shifts']);
    final netCf = reportInt(k['net_cash_flow_paise']);

    return PosReportShell(
      title: 'Cash Flow & Till Reconciliation',
      breadcrumb: 'Cash Flow Report',
      slug: 'cash-flow-report',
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
                label: 'Opening Balance',
                value: PosFormat.inr(reportInt(k['opening_balance_paise'])),
                icon: Icons.account_balance_outlined,
                tone: PosKpiTone.sky,
              ),
              PosKpiTile(
                label: 'Total Inflows',
                value: PosFormat.inr(reportInt(k['total_inflows_paise'])),
                icon: Icons.south_west_rounded,
                tone: PosKpiTone.emerald,
              ),
              PosKpiTile(
                label: 'Total Outflows',
                value: PosFormat.inr(reportInt(k['total_outflows_paise'])),
                icon: Icons.north_east_rounded,
                tone: PosKpiTone.rose,
              ),
              PosKpiTile(
                label: 'Net Cash Flow',
                value: PosFormat.inr(netCf),
                icon: Icons.balance_rounded,
                tone: netCf >= 0 ? PosKpiTone.violet : PosKpiTone.rose,
              ),
              PosKpiTile(
                label: 'Closing Balance',
                value: PosFormat.inr(reportInt(k['closing_balance_paise'])),
                icon: Icons.account_balance_wallet_outlined,
                tone: PosKpiTone.amber,
              ),
            ],
          ),
          const SizedBox(height: 14),
          PosReportTwoCol(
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
                    'Inflows vs Outflows by Category',
                    style: TextStyle(
                      fontSize: 13.5,
                      fontWeight: FontWeight.w800,
                      color: PosTheme.inkOf(context),
                    ),
                  ),
                  const SizedBox(height: 12),
                  _categoryBox(
                    context,
                    title: 'INFLOWS',
                    items: inflows,
                    fg: PosTheme.emerald,
                    bg: PosTheme.emeraldBgOf(context),
                    border: PosTheme.emeraldBorderOf(context),
                  ),
                  const SizedBox(height: 10),
                  _categoryBox(
                    context,
                    title: 'OUTFLOWS',
                    items: outflows,
                    fg: PosTheme.rose,
                    bg: PosTheme.roseBgOf(context),
                    border: PosTheme.roseBorderOf(context),
                  ),
                ],
              ),
            ),
            right: PosBarChart(
              title: 'Daily Net Cash Movement',
              items: trend
                  .map(
                    (t) => PosChartItem(
                      label: reportStr(t['date']),
                      value: reportDouble(t['net_paise']),
                    ),
                  )
                  .toList(),
            ),
          ),
          const SizedBox(height: 14),
          PosReportDataTable<Map<String, dynamic>>(
            title: 'Payment Mode Breakdown',
            columns: [
              PosReportColumn(
                label: 'Payment Mode',
                textValue: (r) => reportStr(r['mode']).replaceAll('_', ' ').toUpperCase(),
                cellBuilder: (ctx, r) => Text(
                  reportStr(r['mode']).replaceAll('_', ' ').toUpperCase(),
                  style: TextStyle(fontWeight: FontWeight.w700, color: PosTheme.inkOf(ctx)),
                ),
              ),
              PosReportColumn(
                label: 'Inflows',
                numeric: true,
                textValue: (r) => PosFormat.inr(reportInt(r['inflow_paise'])),
                cellBuilder: (_, r) => Text(
                  PosFormat.inr(reportInt(r['inflow_paise'])),
                  style: const TextStyle(fontWeight: FontWeight.w700, color: PosTheme.emerald),
                ),
              ),
              PosReportColumn(
                label: 'Outflows',
                numeric: true,
                textValue: (r) => PosFormat.inr(reportInt(r['outflow_paise'])),
                cellBuilder: (_, r) => Text(
                  PosFormat.inr(reportInt(r['outflow_paise'])),
                  style: const TextStyle(fontWeight: FontWeight.w700, color: PosTheme.rose),
                ),
              ),
              PosReportColumn(
                label: 'Net Movement',
                numeric: true,
                textValue: (r) => PosFormat.inr(reportInt(r['net_paise'])),
                cellBuilder: (ctx, r) => Text(
                  PosFormat.inr(reportInt(r['net_paise'])),
                  style: TextStyle(fontWeight: FontWeight.w800, color: PosTheme.inkOf(ctx)),
                ),
              ),
            ],
            rows: byMode,
          ),
          const SizedBox(height: 14),
          PosReportDataTable<Map<String, dynamic>>(
            title: 'Shift & Till Cash Reconciliation',
            columns: [
              PosReportColumn(label: 'Branch', textValue: (r) => reportStr(r['store_name'])),
              PosReportColumn(label: 'Cashier', textValue: (r) => reportStr(r['cashier_name'])),
              PosReportColumn(label: 'Opened', textValue: (r) => formatReportDateTime(r['opened_at'])),
              PosReportColumn(
                label: 'Opening',
                numeric: true,
                textValue: (r) => PosFormat.inr(reportInt(r['opening_cash_paise'])),
              ),
              PosReportColumn(
                label: 'Expected',
                numeric: true,
                textValue: (r) => r['expected_cash_paise'] != null
                    ? PosFormat.inr(reportInt(r['expected_cash_paise']))
                    : '—',
              ),
              PosReportColumn(
                label: 'Actual',
                numeric: true,
                textValue: (r) => r['actual_cash_paise'] != null
                    ? PosFormat.inr(reportInt(r['actual_cash_paise']))
                    : '—',
              ),
              PosReportColumn(
                label: 'Variance',
                numeric: true,
                textValue: (r) => r['variance_paise'] != null
                    ? PosFormat.inr(reportInt(r['variance_paise']))
                    : '—',
                cellBuilder: (_, r) {
                  if (r['variance_paise'] == null) return const Text('—');
                  final v = reportInt(r['variance_paise']);
                  return Text(
                    PosFormat.inr(v),
                    style: TextStyle(
                      fontWeight: FontWeight.w800,
                      color: v == 0 ? PosTheme.emerald : PosTheme.rose,
                    ),
                  );
                },
              ),
              PosReportColumn(label: 'Status', textValue: (r) => reportStr(r['status']).toUpperCase()),
            ],
            rows: shifts,
          ),
        ],
      ),
    );
  }

  Widget _categoryBox(
    BuildContext context, {
    required String title,
    required List<Map<String, dynamic>> items,
    required Color fg,
    required Color bg,
    required Color border,
  }) {
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(13),
        border: Border.all(color: border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            title,
            style: TextStyle(
              fontSize: 10.5,
              fontWeight: FontWeight.w800,
              letterSpacing: 0.7,
              color: fg,
            ),
          ),
          const SizedBox(height: 8),
          if (items.isEmpty)
            Text(
              'No entries in this period',
              style: TextStyle(fontSize: 11.5, color: PosTheme.mutedInkOf(context)),
            )
          else
            for (final c in items)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 3),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        reportStr(c['label']),
                        style: TextStyle(fontSize: 12, color: PosTheme.inkOf(context)),
                      ),
                    ),
                    Text(
                      PosFormat.inr(reportInt(c['amount_paise'])),
                      style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: fg),
                    ),
                  ],
                ),
              ),
        ],
      ),
    );
  }
}
