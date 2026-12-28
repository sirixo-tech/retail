import 'package:flutter/material.dart';
import '../../../core/formatters.dart';
import '../../../core/models.dart';
import '../../../core/theme.dart';
import '../../../data/pos_api_client.dart';
import '../../../services/report_export_service.dart';
import '../pos_reports_models.dart';
import '../widgets/pos_report_charts.dart';
import '../widgets/pos_report_shell.dart';

/// Handles all 4 payment report types:
/// `sales`, `purchases`, `sales-return`, `purchases-return`.
class PaymentsReportView extends StatefulWidget {
  final PosApiClient api;
  final String paymentType; // sales | purchases | sales-return | purchases-return
  final PosReportFilterState filter;
  final ValueChanged<PosReportFilterState> onFilterChanged;
  final List<PosStore> locations;

  const PaymentsReportView({
    super.key,
    required this.api,
    required this.paymentType,
    required this.filter,
    required this.onFilterChanged,
    required this.locations,
  });

  @override
  State<PaymentsReportView> createState() => _PaymentsReportViewState();
}

class _PaymentsReportViewState extends State<PaymentsReportView> {
  String _paymentMode = '';
  bool _loading = true;
  Object? _error;
  Map<String, dynamic>? _data;

  ({String title, String party, String doc}) get _meta => switch (widget.paymentType) {
        'purchases' => (title: 'Purchase Payments', party: 'Supplier', doc: 'Purchase'),
        'sales-return' => (title: 'Sales Return Payments', party: 'Customer', doc: 'Return'),
        'purchases-return' => (title: 'Purchase Return Payments', party: 'Supplier', doc: 'Return'),
        _ => (title: 'Sales Payments', party: 'Customer', doc: 'Sale'),
      };

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant PaymentsReportView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.api != widget.api ||
        oldWidget.paymentType != widget.paymentType ||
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
      final res = await widget.api.fetchV2Payments(
        widget.paymentType,
        from: dq.from,
        to: dq.to,
        preset: dq.preset,
        storeId: widget.filter.storeId,
        paymentMode: _paymentMode.isEmpty ? null : _paymentMode,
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
              formatReportDateOnly(r['paid_date']),
              reportStr(r['reference']),
              reportStr(r['document_number']),
              reportStr(r['party_name']),
              reportStr(r['paid_by']).replaceAll('_', ' '),
              reportStr(r['account']),
              PosFormat.inr(reportInt(r['amount_paise'])),
              reportStr(r['added_by']),
            ])
        .toList();
    if (exportRows.isNotEmpty) {
      exportRows.add([
        'Total',
        '',
        '',
        '',
        '',
        '',
        PosFormat.inr(reportInt(k['total_amount_paise'])),
        '',
      ]);
    }
    return ReportExportBundle(
      title: _meta.title,
      slug: 'payments-${widget.paymentType}',
      dateRangeLabel: widget.filter.displayRangeLabel,
      filterSummary: [if (_paymentMode.isNotEmpty) 'Payment Mode: $_paymentMode'],
      kpis: [
        ReportExportKpi(label: 'Payments', value: '${reportInt(k['payments_count'])}'),
        ReportExportKpi(label: 'Amount', value: PosFormat.inr(reportInt(k['total_amount_paise']))),
        ReportExportKpi(label: 'Avg Payment', value: PosFormat.inr(reportInt(k['avg_payment_paise']))),
        ReportExportKpi(
          label: 'Top Mode',
          value: reportStr(k['top_paid_by']).replaceAll('_', ' ').toUpperCase(),
        ),
      ],
      sections: [
        ReportExportSection(
          heading: _meta.title,
          headers: ['Date', 'Reference', _meta.doc, _meta.party, 'Paid By', 'Account', 'Amount', 'Added By'],
          rows: exportRows,
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final k = reportMap(_data?['kpis']);
    final byMode = reportMapList(_data?['by_mode']);
    final overTime = reportMapList(_data?['over_time']);
    final rows = reportMapList(_data?['rows']);
    final pendingDue = reportInt(k['pending_due_paise']);

    return PosReportShell(
      title: _meta.title,
      breadcrumb: 'Payments / ${_meta.title}',
      slug: 'payments-${widget.paymentType}',
      loading: _loading,
      error: _error,
      onRefresh: _load,
      filter: widget.filter,
      onFilterChanged: widget.onFilterChanged,
      locations: widget.locations,
      buildExportBundle: _buildExport,
      extraFilters: PosReportFilterDropdown<String>(
        value: _paymentMode,
        items: const [
          DropdownMenuItem(value: '', child: Text('All Payment Modes')),
          DropdownMenuItem(value: 'cash', child: Text('Cash')),
          DropdownMenuItem(value: 'upi', child: Text('UPI')),
          DropdownMenuItem(value: 'card', child: Text('Card')),
          DropdownMenuItem(value: 'bank_transfer', child: Text('Bank Transfer')),
          DropdownMenuItem(value: 'cheque', child: Text('Cheque')),
        ],
        onChanged: (v) {
          setState(() => _paymentMode = v ?? '');
          _load();
        },
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          PosKpiGrid(
            tiles: [
              PosKpiTile(
                label: 'Payments',
                value: '${reportInt(k['payments_count'])}',
                icon: Icons.account_balance_wallet_outlined,
                tone: PosKpiTone.violet,
              ),
              PosKpiTile(
                label: 'Amount',
                value: PosFormat.inr(reportInt(k['total_amount_paise'])),
                icon: Icons.currency_rupee_rounded,
                tone: PosKpiTone.emerald,
              ),
              PosKpiTile(
                label: 'Avg Payment',
                value: PosFormat.inr(reportInt(k['avg_payment_paise'])),
                icon: Icons.bar_chart_rounded,
                tone: PosKpiTone.sky,
              ),
              PosKpiTile(
                label: 'Top Mode',
                value: reportStr(k['top_paid_by']).replaceAll('_', ' ').toUpperCase(),
                subtitle: widget.paymentType == 'purchases' && pendingDue > 0
                    ? 'Pending due: ${PosFormat.inr(pendingDue)}'
                    : null,
                icon: Icons.credit_card_rounded,
                tone: PosKpiTone.amber,
              ),
            ],
          ),
          const SizedBox(height: 14),
          PosReportTwoCol(
            leftFlex: 5,
            rightFlex: 7,
            left: PosDonutChart(
              title: 'Paid By Mode',
              items: byMode
                  .map(
                    (m) => PosChartItem(
                      label: reportStr(m['mode']).replaceAll('_', ' ').toUpperCase(),
                      value: reportDouble(m['amount_paise']),
                    ),
                  )
                  .toList(),
            ),
            right: PosBarChart(
              title: 'Payments Over Time',
              items: overTime
                  .map(
                    (d) => PosChartItem(
                      label: reportStr(d['date']),
                      value: reportDouble(d['amount_paise']),
                    ),
                  )
                  .toList(),
            ),
          ),
          const SizedBox(height: 14),
          PosReportDataTable<Map<String, dynamic>>(
            title: '${_meta.title} Ledger',
            columns: [
              PosReportColumn(label: 'Date', textValue: (r) => formatReportDateOnly(r['paid_date'])),
              PosReportColumn(
                label: 'Reference',
                textValue: (r) => reportStr(r['reference']),
                cellBuilder: (_, r) => Text(
                  reportStr(r['reference']),
                  style: const TextStyle(fontFamily: 'monospace', fontWeight: FontWeight.w700),
                ),
              ),
              PosReportColumn(
                label: _meta.doc,
                textValue: (r) => reportStr(r['document_number']),
                cellBuilder: (_, r) => Text(
                  reportStr(r['document_number']),
                  style: const TextStyle(fontWeight: FontWeight.w700, color: PosTheme.accentViolet),
                ),
              ),
              PosReportColumn(label: _meta.party, textValue: (r) => reportStr(r['party_name'])),
              PosReportColumn(
                label: 'Paid By',
                textValue: (r) => reportStr(r['paid_by']).replaceAll('_', ' ').toUpperCase(),
                cellBuilder: (ctx, r) => Container(
                  padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                  decoration: BoxDecoration(
                    color: PosTheme.mutedSurfaceOf(ctx),
                    borderRadius: BorderRadius.circular(6),
                    border: Border.all(color: PosTheme.borderOf(ctx)),
                  ),
                  child: Text(
                    reportStr(r['paid_by']).replaceAll('_', ' ').toUpperCase(),
                    style: const TextStyle(fontSize: 10.5, fontWeight: FontWeight.w700),
                  ),
                ),
              ),
              PosReportColumn(label: 'Account', textValue: (r) => reportStr(r['account'])),
              PosReportColumn(
                label: 'Amount',
                numeric: true,
                textValue: (r) => PosFormat.inr(reportInt(r['amount_paise'])),
                cellBuilder: (ctx, r) => Text(
                  PosFormat.inr(reportInt(r['amount_paise'])),
                  style: TextStyle(fontWeight: FontWeight.w800, color: PosTheme.inkOf(ctx)),
                ),
              ),
              PosReportColumn(label: 'Added By', textValue: (r) => reportStr(r['added_by'])),
            ],
            rows: rows,
            footerCells: rows.isEmpty
                ? null
                : ['Total', '', '', '', '', '', PosFormat.inr(reportInt(k['total_amount_paise'])), ''],
          ),
        ],
      ),
    );
  }
}
