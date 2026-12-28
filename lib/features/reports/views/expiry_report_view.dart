import 'package:flutter/material.dart';
import '../../../core/formatters.dart';
import '../../../core/models.dart';
import '../../../core/theme.dart';
import '../../../data/pos_api_client.dart';
import '../../../services/report_export_service.dart';
import '../pos_reports_models.dart';
import '../widgets/pos_report_charts.dart';
import '../widgets/pos_report_shell.dart';

class ExpiryReportView extends StatefulWidget {
  final PosApiClient api;
  final PosReportFilterState filter;
  final ValueChanged<PosReportFilterState> onFilterChanged;
  final List<PosStore> locations;

  const ExpiryReportView({
    super.key,
    required this.api,
    required this.filter,
    required this.onFilterChanged,
    required this.locations,
  });

  @override
  State<ExpiryReportView> createState() => _ExpiryReportViewState();
}

class _ExpiryReportViewState extends State<ExpiryReportView> {
  static const List<(String, String)> _kBuckets = [
    ('all', 'All Batches'),
    ('expired', 'Expired'),
    ('0_7', '0–7 Days'),
    ('8_30', '8–30 Days'),
    ('31_60', '31–60 Days'),
    ('61_90', '61–90 Days'),
  ];

  String _bucket = 'all';
  bool _loading = true;
  Object? _error;
  Map<String, dynamic>? _data;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant ExpiryReportView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.api != widget.api || oldWidget.filter.storeId != widget.filter.storeId) {
      _load();
    }
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await widget.api.fetchV2Expiry(
        storeId: widget.filter.storeId,
        bucket: _bucket,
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
    final bucketLabel = _kBuckets.firstWhere((b) => b.$1 == _bucket, orElse: () => _kBuckets.first).$2;
    return ReportExportBundle(
      title: 'Batch Expiry Register',
      slug: 'expiry-report',
      filterSummary: ['Expiry Bucket: $bucketLabel'],
      kpis: [
        ReportExportKpi(label: 'Active Batches', value: '${reportInt(k['total_batches'])}'),
        ReportExportKpi(label: 'Expired Batches', value: '${reportInt(k['expired_count'])}'),
        ReportExportKpi(label: 'Expiring ≤ 30 Days', value: '${reportInt(k['expiring_30d_count'])}'),
        ReportExportKpi(label: 'Value at Risk (≤30d)', value: PosFormat.inr(reportInt(k['value_at_risk_paise']))),
      ],
      sections: [
        ReportExportSection(
          heading: 'Batch Expiry Register ($bucketLabel)',
          headers: ['SKU', 'Product', 'Batch #', 'Location', 'Expiry Date', 'Days Left', 'Qty', 'Value at Risk'],
          rows: rows
              .map((r) {
                final dl = reportInt(r['days_left']);
                return [
                  reportStr(r['sku']),
                  reportStr(r['product_name']),
                  reportStr(r['batch_number']),
                  reportStr(r['location_name']),
                  reportStr(r['expiry_date']),
                  dl < 0 ? 'Expired (${dl.abs()}d)' : '${dl}d',
                  PosFormat.qty(reportDouble(r['qty_remaining'])),
                  PosFormat.inr(reportInt(r['value_paise'])),
                ];
              })
              .toList(),
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final k = reportMap(_data?['kpis']);
    final bucketMap = reportMap(_data?['buckets']);
    final rows = reportMapList(_data?['rows']);
    final donutItems = <PosChartItem>[];
    bucketMap.forEach((_, v) {
      if (v is Map) {
        donutItems.add(
          PosChartItem(
            label: reportStr(v['label']),
            value: reportDouble(v['value_paise']),
          ),
        );
      }
    });

    return PosReportShell(
      title: 'Batch Expiry Register',
      breadcrumb: 'Expiry Report',
      slug: 'expiry-report',
      loading: _loading,
      error: _error,
      onRefresh: _load,
      filter: widget.filter,
      onFilterChanged: widget.onFilterChanged,
      locations: widget.locations,
      showDateFilter: false,
      buildExportBundle: _buildExport,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final b in _kBuckets)
                ChoiceChip(
                  label: Text(b.$2, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
                  selected: _bucket == b.$1,
                  onSelected: (_) {
                    setState(() => _bucket = b.$1);
                    _load();
                  },
                ),
            ],
          ),
          const SizedBox(height: 12),
          PosKpiGrid(
            tiles: [
              PosKpiTile(label: 'Active Batches', value: '${reportInt(k['total_batches'])}', icon: Icons.inventory_2_outlined, tone: PosKpiTone.violet),
              PosKpiTile(label: 'Expired Batches', value: '${reportInt(k['expired_count'])}', icon: Icons.dangerous_outlined, tone: PosKpiTone.rose),
              PosKpiTile(label: 'Expiring ≤ 30 Days', value: '${reportInt(k['expiring_30d_count'])}', icon: Icons.schedule_rounded, tone: PosKpiTone.amber),
              PosKpiTile(label: 'Value at Risk (≤30d)', value: PosFormat.inr(reportInt(k['value_at_risk_paise'])), icon: Icons.shield_outlined, tone: PosKpiTone.rose),
            ],
          ),
          const SizedBox(height: 14),
          PosDonutChart(
            title: 'Stock Value by Expiry Bucket',
            items: donutItems,
          ),
          const SizedBox(height: 14),
          PosReportDataTable<Map<String, dynamic>>(
            title: 'Batch Expiry Ledger',
            columns: [
              PosReportColumn(
                label: 'SKU',
                textValue: (r) => reportStr(r['sku']),
                cellBuilder: (_, r) => Text(reportStr(r['sku']), style: const TextStyle(fontFamily: 'monospace', fontWeight: FontWeight.w700)),
              ),
              PosReportColumn(
                label: 'Product',
                textValue: (r) => reportStr(r['product_name']),
                cellBuilder: (ctx, r) => Text(reportStr(r['product_name']), style: TextStyle(fontWeight: FontWeight.w700, color: PosTheme.inkOf(ctx))),
              ),
              PosReportColumn(
                label: 'Batch #',
                textValue: (r) => reportStr(r['batch_number']),
                cellBuilder: (_, r) => Text(reportStr(r['batch_number']), style: const TextStyle(fontFamily: 'monospace')),
              ),
              PosReportColumn(label: 'Location', textValue: (r) => reportStr(r['location_name'])),
              PosReportColumn(label: 'Expiry Date', textValue: (r) => reportStr(r['expiry_date'])),
              PosReportColumn(
                label: 'Days Left',
                numeric: true,
                textValue: (r) {
                  final dl = reportInt(r['days_left']);
                  return dl < 0 ? 'Expired (${dl.abs()}d)' : '${dl}d';
                },
                cellBuilder: (ctx, r) {
                  final dl = reportInt(r['days_left']);
                  final (Color fg, Color bg) = dl < 0
                      ? (PosTheme.rose, PosTheme.roseBgOf(ctx))
                      : dl <= 30
                          ? (PosTheme.amber, PosTheme.amberBgOf(ctx))
                          : (PosTheme.emerald, PosTheme.emeraldBgOf(ctx));
                  return Container(
                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                    decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(999)),
                    child: Text(
                      dl < 0 ? 'Expired (${dl.abs()}d)' : '${dl}d',
                      style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800, color: fg),
                    ),
                  );
                },
              ),
              PosReportColumn(label: 'Qty', numeric: true, textValue: (r) => PosFormat.qty(reportDouble(r['qty_remaining']))),
              PosReportColumn(
                label: 'Value at Risk',
                numeric: true,
                textValue: (r) => PosFormat.inr(reportInt(r['value_paise'])),
                cellBuilder: (ctx, r) => Text(
                  PosFormat.inr(reportInt(r['value_paise'])),
                  style: TextStyle(fontWeight: FontWeight.w800, color: PosTheme.inkOf(ctx)),
                ),
              ),
            ],
            rows: rows,
          ),
        ],
      ),
    );
  }
}
