import 'package:flutter/material.dart';
import '../../../core/formatters.dart';
import '../../../core/models.dart';
import '../../../core/theme.dart';
import '../../../data/pos_api_client.dart';
import '../../../services/report_export_service.dart';
import '../pos_reports_models.dart';
import '../widgets/pos_report_charts.dart';
import '../widgets/pos_report_shell.dart';

class PosSalesReportView extends StatefulWidget {
  final PosApiClient api;
  final PosReportFilterState filter;
  final ValueChanged<PosReportFilterState> onFilterChanged;
  final List<PosStore> locations;
  final VoidCallback? onOpenThermalPrint;

  const PosSalesReportView({
    super.key,
    required this.api,
    required this.filter,
    required this.onFilterChanged,
    required this.locations,
    this.onOpenThermalPrint,
  });

  @override
  State<PosSalesReportView> createState() => _PosSalesReportViewState();
}

class _PosSalesReportViewState extends State<PosSalesReportView> {
  String _subTab = 'seller'; // seller | hourly | offline
  String _selectedCashier = '';
  String _selectedCashierName = '';
  String _paymentMode = '';
  bool _loading = true;
  Object? _error;
  Map<String, dynamic>? _data;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant PosSalesReportView oldWidget) {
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
      final res = await widget.api.fetchV2PosSales(
        from: dq.from,
        to: dq.to,
        preset: dq.preset,
        storeId: widget.filter.storeId,
        cashierId: _selectedCashier.isEmpty ? null : _selectedCashier,
        paymentMode: _paymentMode.isEmpty ? null : _paymentMode,
        offlineOnly: _subTab == 'offline',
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
    final sellers = reportMapList(d['by_seller']);
    final rows = reportMapList(d['rows']);
    final byHour = reportMapList(d['by_hour']);

    final sections = <ReportExportSection>[
      if (_subTab == 'hourly' && byHour.isNotEmpty)
        ReportExportSection(
          heading: 'POS Sales by Hour',
          headers: ['Hour', 'Sales Count', 'Total'],
          rows: byHour
              .map((h) => [
                    reportStr(h['label'], fallback: '${h['hour']}:00'),
                    '${reportInt(h['sales_count'])}',
                    PosFormat.inr(reportInt(h['total_paise'])),
                  ])
              .toList(),
        ),
      ReportExportSection(
        heading: 'Totals by Seller',
        headers: ['Seller', 'Sales', 'Total', 'Paid', 'Due'],
        rows: sellers
            .map((s) => [
                  reportStr(s['cashier_name']),
                  '${reportInt(s['sales_count'])}',
                  PosFormat.inr(reportInt(s['total_paise'])),
                  PosFormat.inr(reportInt(s['paid_paise'])),
                  PosFormat.inr(reportInt(s['due_paise'])),
                ])
            .toList(),
      ),
      ReportExportSection(
        heading: 'POS Sales Transactions',
        headers: ['Date', 'Reference', 'Offline', 'Cashier', 'Terminal', 'Customer', 'Location', 'Total', 'Paid', 'Due'],
        rows: rows
            .map((r) => [
                  reportStr(r['date']),
                  reportStr(r['reference']),
                  r['is_offline_synced'] == true ? 'Yes' : 'No',
                  reportStr(r['cashier_name']),
                  reportStr(r['terminal_name']),
                  reportStr(r['customer_name']),
                  reportStr(r['warehouse_name']),
                  PosFormat.inr(reportInt(r['total_paise'])),
                  PosFormat.inr(reportInt(r['paid_paise'])),
                  PosFormat.inr(reportInt(r['due_paise'])),
                ])
            .toList(),
      ),
    ];

    return ReportExportBundle(
      title: 'POS Sales & Cashiers Report',
      slug: 'pos-sales-report',
      dateRangeLabel: widget.filter.displayRangeLabel,
      filterSummary: [
        'View: $_subTab',
        if (_paymentMode.isNotEmpty) 'Payment: $_paymentMode',
        if (_selectedCashierName.isNotEmpty) 'Cashier: $_selectedCashierName',
      ],
      kpis: [
        ReportExportKpi(label: 'Sales', value: '${reportInt(k['sales_count'])}'),
        ReportExportKpi(label: 'Total Sales', value: PosFormat.inr(reportInt(k['total_sales_paise']))),
        ReportExportKpi(label: 'Total Paid', value: PosFormat.inr(reportInt(k['total_paid_paise']))),
        ReportExportKpi(label: 'Sellers', value: '${reportInt(k['sellers_count'])} (${reportInt(k['offline_synced_count'])} offline)'),
      ],
      sections: sections,
    );
  }

  @override
  Widget build(BuildContext context) {
    final k = reportMap(_data?['kpis']);
    final bySeller = reportMapList(_data?['by_seller']);
    final byMode = reportMapList(_data?['by_mode']);
    final byHour = reportMapList(_data?['by_hour']);
    final rows = reportMapList(_data?['rows']);

    return PosReportShell(
      title: 'POS Sales & Cashiers',
      breadcrumb: 'POS Sales Report',
      slug: 'pos-sales-report',
      loading: _loading,
      error: _error,
      onRefresh: _load,
      filter: widget.filter,
      onFilterChanged: widget.onFilterChanged,
      locations: widget.locations,
      buildExportBundle: _buildExport,
      onOpenThermalPrint: widget.onOpenThermalPrint,
      extraFilters: PosReportFilterDropdown<String>(
        value: _paymentMode,
        items: const [
          DropdownMenuItem(value: '', child: Text('All Payment Modes')),
          DropdownMenuItem(value: 'cash', child: Text('Cash')),
          DropdownMenuItem(value: 'upi', child: Text('UPI')),
          DropdownMenuItem(value: 'card', child: Text('Card')),
        ],
        onChanged: (v) {
          setState(() => _paymentMode = v ?? '');
          _load();
        },
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // 3 Sub-tabs: By Seller / By Hour / Offline Synced
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final tab in [
                ('seller', 'By Seller / Cashier'),
                ('hourly', 'By Hour'),
                ('offline', 'Offline Synced (${reportInt(k['offline_synced_count'])})'),
              ])
                ChoiceChip(
                  label: Text(tab.$2, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
                  selected: _subTab == tab.$1,
                  onSelected: (_) {
                    setState(() => _subTab = tab.$1);
                    _load();
                  },
                ),
            ],
          ),
          const SizedBox(height: 12),

          // Cashier drill-down info banner
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
            decoration: BoxDecoration(
              color: PosTheme.skyBgOf(context),
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: PosTheme.skyBorderOf(context)),
            ),
            child: Row(
              children: [
                const Icon(Icons.info_outline_rounded, size: 16, color: PosTheme.sky),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    _selectedCashier.isEmpty
                        ? 'Sales credited to each cashier from POS shifts. Tap any cashier row below to drill down.'
                        : 'Filtered to cashier: ${_selectedCashierName.isNotEmpty ? _selectedCashierName : _selectedCashier}',
                    style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: PosTheme.sky),
                  ),
                ),
                if (_selectedCashier.isNotEmpty)
                  TextButton(
                    onPressed: () {
                      setState(() {
                        _selectedCashier = '';
                        _selectedCashierName = '';
                      });
                      _load();
                    },
                    child: const Text('Clear Filter', style: TextStyle(fontWeight: FontWeight.w800)),
                  ),
              ],
            ),
          ),
          const SizedBox(height: 12),

          PosKpiGrid(
            tiles: [
              PosKpiTile(
                label: 'Sales',
                value: '${reportInt(k['sales_count'])}',
                icon: Icons.shopping_cart_outlined,
                tone: PosKpiTone.sky,
              ),
              PosKpiTile(
                label: 'Total Sales',
                value: PosFormat.inr(reportInt(k['total_sales_paise'])),
                icon: Icons.currency_rupee_rounded,
                tone: PosKpiTone.violet,
              ),
              PosKpiTile(
                label: 'Total Paid',
                value: PosFormat.inr(reportInt(k['total_paid_paise'])),
                icon: Icons.account_balance_wallet_outlined,
                tone: PosKpiTone.emerald,
              ),
              PosKpiTile(
                label: 'Sellers',
                value: '${reportInt(k['sellers_count'])}',
                subtitle: '${reportInt(k['offline_synced_count'])} offline synced',
                icon: Icons.people_outline_rounded,
                tone: PosKpiTone.amber,
              ),
            ],
          ),
          const SizedBox(height: 14),

          if (_subTab == 'hourly')
            PosBarChart(
              title: 'POS Sales by Hour of Day',
              items: byHour
                  .where((h) => reportInt(h['sales_count']) > 0 || (reportInt(h['hour']) >= 9 && reportInt(h['hour']) <= 21))
                  .map(
                    (h) => PosChartItem(
                      label: reportStr(h['label'], fallback: '${h['hour']}:00'),
                      value: reportDouble(h['total_paise']),
                    ),
                  )
                  .toList(),
            )
          else
            PosReportTwoCol(
              leftFlex: 7,
              rightFlex: 5,
              left: PosReportDataTable<Map<String, dynamic>>(
                title: 'Totals by Seller (tap row to filter)',
                initialPageSize: 8,
                onRowTap: (row) {
                  final cid = reportStr(row['cashier_id'], fallback: '');
                  if (cid.isEmpty) return;
                  setState(() {
                    _selectedCashier = cid;
                    _selectedCashierName = reportStr(row['cashier_name']);
                  });
                  _load();
                },
                columns: [
                  PosReportColumn(
                    label: 'Seller',
                    textValue: (r) => reportStr(r['cashier_name']),
                    cellBuilder: (ctx, r) => Text(
                      reportStr(r['cashier_name']),
                      style: TextStyle(fontWeight: FontWeight.w700, color: PosTheme.inkOf(ctx)),
                    ),
                  ),
                  PosReportColumn(label: 'Sales', numeric: true, textValue: (r) => '${reportInt(r['sales_count'])}'),
                  PosReportColumn(
                    label: 'Total',
                    numeric: true,
                    textValue: (r) => PosFormat.inr(reportInt(r['total_paise'])),
                  ),
                  PosReportColumn(
                    label: 'Paid',
                    numeric: true,
                    textValue: (r) => PosFormat.inr(reportInt(r['paid_paise'])),
                    cellBuilder: (_, r) => Text(
                      PosFormat.inr(reportInt(r['paid_paise'])),
                      style: const TextStyle(fontWeight: FontWeight.w700, color: PosTheme.emerald),
                    ),
                  ),
                  PosReportColumn(
                    label: 'Due',
                    numeric: true,
                    textValue: (r) => PosFormat.inr(reportInt(r['due_paise'])),
                  ),
                ],
                rows: bySeller,
              ),
              right: PosDonutChart(
                title: 'Paid by Payment Mode',
                items: byMode
                    .map(
                      (m) => PosChartItem(
                        label: reportStr(m['mode']).replaceAll('_', ' ').toUpperCase(),
                        value: reportDouble(m['amount_paise']),
                      ),
                    )
                    .toList(),
              ),
            ),

          const SizedBox(height: 14),
          PosReportDataTable<Map<String, dynamic>>(
            title: 'POS Sales Transactions',
            columns: [
              PosReportColumn(label: 'Date', textValue: (r) => reportStr(r['date'])),
              PosReportColumn(
                label: 'Reference',
                textValue: (r) => reportStr(r['reference']),
                cellBuilder: (ctx, r) => Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      reportStr(r['reference']),
                      style: const TextStyle(
                        fontFamily: 'monospace',
                        fontWeight: FontWeight.w800,
                        color: PosTheme.accentViolet,
                      ),
                    ),
                    if (r['is_offline_synced'] == true) ...[
                      const SizedBox(width: 6),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1.5),
                        decoration: BoxDecoration(
                          color: PosTheme.amberBgOf(ctx),
                          borderRadius: BorderRadius.circular(5),
                        ),
                        child: const Text(
                          'OFFLINE',
                          style: TextStyle(fontSize: 9.5, fontWeight: FontWeight.w800, color: PosTheme.amber),
                        ),
                      ),
                    ],
                  ],
                ),
              ),
              PosReportColumn(label: 'Cashier', textValue: (r) => reportStr(r['cashier_name'])),
              PosReportColumn(label: 'Terminal', textValue: (r) => reportStr(r['terminal_name'])),
              PosReportColumn(label: 'Customer', textValue: (r) => reportStr(r['customer_name'])),
              PosReportColumn(label: 'Location', textValue: (r) => reportStr(r['warehouse_name'])),
              PosReportColumn(
                label: 'Total',
                numeric: true,
                textValue: (r) => PosFormat.inr(reportInt(r['total_paise'])),
                cellBuilder: (ctx, r) => Text(
                  PosFormat.inr(reportInt(r['total_paise'])),
                  style: TextStyle(fontWeight: FontWeight.w800, color: PosTheme.inkOf(ctx)),
                ),
              ),
              PosReportColumn(
                label: 'Paid',
                numeric: true,
                textValue: (r) => PosFormat.inr(reportInt(r['paid_paise'])),
              ),
              PosReportColumn(
                label: 'Due',
                numeric: true,
                textValue: (r) => PosFormat.inr(reportInt(r['due_paise'])),
                cellBuilder: (ctx, r) {
                  final due = reportInt(r['due_paise']);
                  return Container(
                    padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                    decoration: BoxDecoration(
                      color: due == 0 ? PosTheme.emeraldBgOf(ctx) : PosTheme.roseBgOf(ctx),
                      borderRadius: BorderRadius.circular(6),
                    ),
                    child: Text(
                      PosFormat.inr(due),
                      style: TextStyle(
                        fontSize: 11.5,
                        fontWeight: FontWeight.w800,
                        color: due == 0 ? PosTheme.emerald : PosTheme.rose,
                      ),
                    ),
                  );
                },
              ),
            ],
            rows: rows,
          ),
        ],
      ),
    );
  }
}
