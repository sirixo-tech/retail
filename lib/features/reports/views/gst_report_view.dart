import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import '../../../core/formatters.dart';
import '../../../core/models.dart';
import '../../../core/pos_toast.dart';
import '../../../core/theme.dart';
import '../../../data/pos_api_client.dart';
import '../../../services/report_export_service.dart';
import '../../../widgets/pos_error_state.dart';
import '../pos_reports_models.dart';
import '../widgets/pos_report_shell.dart';

/// GST & Tally Compliance Hub (4 Tabs):
/// GSTR-1 Preview + JSON Download, GSTR-3B ITC Summary, GST Audit Pack ZIP,
/// and Tally Prime XML Voucher Export.
class GstReportView extends StatefulWidget {
  final PosApiClient api;
  final PosUser user;
  final List<PosStore> locations;

  const GstReportView({
    super.key,
    required this.api,
    required this.user,
    required this.locations,
  });

  @override
  State<GstReportView> createState() => _GstReportViewState();
}

class _GstReportViewState extends State<GstReportView> {
  String _tab = 'gstr1';
  late String _month;
  late DateTime _fromDate;
  late DateTime _toDate;
  String _tallyStoreId = 'ALL';
  final Set<String> _tallyInclude = {
    'sales',
    'purchases',
    'credit_notes',
    'receipts',
  };

  bool _loading = true;
  bool _downloading = false;
  Object? _error;
  Map<String, dynamic> _gstr1 = const {};
  Map<String, dynamic> _gstr3b = const {};

  late final List<String> _monthOptions;

  @override
  void initState() {
    super.initState();
    final now = DateTime.now();
    _monthOptions = List.generate(18, (i) {
      final d = DateTime(now.year, now.month - i, 1);
      return DateFormat('yyyy-MM').format(d);
    });
    _month = _monthOptions.first;
    _fromDate = DateTime(now.year, now.month, 1);
    _toDate = DateTime(now.year, now.month, now.day);
    _loadCurrentTab();
  }

  @override
  void didUpdateWidget(covariant GstReportView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.api != widget.api) {
      _loadCurrentTab();
    }
  }

  bool get _canExport =>
      widget.user.isOwner ||
      widget.user.permissions.contains('*') ||
      widget.user.can('reports.export');

  Future<void> _loadCurrentTab() async {
    if (_tab == 'audit_pack' || _tab == 'tally_xml') {
      setState(() {
        _loading = false;
        _error = null;
      });
      return;
    }
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      if (_tab == 'gstr1') {
        final res = await widget.api.fetchGstr1Preview(_month);
        if (!mounted) return;
        setState(() {
          _gstr1 = res;
          _loading = false;
        });
      } else {
        final res = await widget.api.fetchGstr3b(_month);
        if (!mounted) return;
        setState(() {
          _gstr3b = res;
          _loading = false;
        });
      }
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e;
        _loading = false;
      });
    }
  }

  Future<void> _downloadGstr1Json() async {
    if (_downloading) return;
    setState(() => _downloading = true);
    try {
      final file = await widget.api.downloadGstr1Json(_month);
      final saved = await ReportExportService.saveBytes(
        bytes: file.bytes,
        filename: file.filename,
        mimeType: file.contentType,
      );
      PosToast.success('Saved ${saved.filename} (${saved.locationLabel})');
    } catch (e) {
      PosToast.error(humanizePosError(e));
    } finally {
      if (mounted) setState(() => _downloading = false);
    }
  }

  Future<void> _downloadAuditPack() async {
    if (_downloading) return;
    setState(() => _downloading = true);
    try {
      final fmt = DateFormat('yyyy-MM-dd');
      final file = await widget.api.downloadGstAuditPack(
        from: fmt.format(_fromDate),
        to: fmt.format(_toDate),
      );
      final saved = await ReportExportService.saveBytes(
        bytes: file.bytes,
        filename: file.filename,
        mimeType: file.contentType,
      );
      PosToast.success('Downloaded ${saved.filename} (${saved.locationLabel})');
    } catch (e) {
      PosToast.error(humanizePosError(e));
    } finally {
      if (mounted) setState(() => _downloading = false);
    }
  }

  Future<void> _downloadTallyXml() async {
    if (_downloading) return;
    if (_tallyInclude.isEmpty) {
      PosToast.warning('Select at least one voucher type to export.');
      return;
    }
    setState(() => _downloading = true);
    try {
      final fmt = DateFormat('yyyy-MM-dd');
      final file = await widget.api.downloadTallyXml(
        from: fmt.format(_fromDate),
        to: fmt.format(_toDate),
        storeId: _tallyStoreId,
        include: _tallyInclude.toList(),
      );
      final saved = await ReportExportService.saveBytes(
        bytes: file.bytes,
        filename: file.filename,
        mimeType: file.contentType,
      );
      PosToast.success('Exported ${saved.filename} (${saved.locationLabel})');
    } catch (e) {
      PosToast.error(humanizePosError(e));
    } finally {
      if (mounted) setState(() => _downloading = false);
    }
  }

  Future<void> _pickDateRange() async {
    final now = DateTime.now();
    final picked = await showDateRangePicker(
      context: context,
      firstDate: DateTime(now.year - 5, 1, 1),
      lastDate: DateTime(now.year + 1, 12, 31),
      initialDateRange: DateTimeRange(start: _fromDate, end: _toDate),
    );
    if (picked == null || !mounted) return;
    setState(() {
      _fromDate = picked.start;
      _toDate = picked.end;
    });
  }

  @override
  Widget build(BuildContext context) {
    final tabs = const [
      ('gstr1', 'GSTR-1 Return', Icons.description_outlined),
      ('gstr3b', 'GSTR-3B Summary', Icons.summarize_outlined),
      ('audit_pack', 'GST Audit Pack (ZIP)', Icons.folder_zip_outlined),
      ('tally_xml', 'Tally Prime XML', Icons.code_rounded),
    ];

    return SingleChildScrollView(
      key: const ValueKey('gst-report-view'),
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
                          'Reports / Compliance / GST & Tally',
                          style: TextStyle(
                            fontSize: 11.5,
                            fontWeight: FontWeight.w600,
                            color: PosTheme.mutedInkOf(context),
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          'GST & Tally Compliance Hub',
                          style: TextStyle(
                            fontSize: 18.5,
                            fontWeight: FontWeight.w900,
                            letterSpacing: -0.4,
                            color: PosTheme.inkOf(context),
                          ),
                        ),
                      ],
                    ),
                    if (_tab == 'gstr1' || _tab == 'gstr3b')
                      Wrap(
                        spacing: 8,
                        runSpacing: 8,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: [
                          PosReportFilterDropdown<String>(
                            value: _month,
                            items: _monthOptions
                                .map((m) => DropdownMenuItem(
                                      value: m,
                                      child: Text(_formatMonthLabel(m)),
                                    ))
                                .toList(),
                            onChanged: (v) {
                              if (v == null) return;
                              setState(() => _month = v);
                              _loadCurrentTab();
                            },
                          ),
                          OutlinedButton.icon(
                            onPressed: _loading ? null : _loadCurrentTab,
                            icon: const Icon(Icons.refresh_rounded, size: 16),
                            label: const Text('Refresh', style: TextStyle(fontSize: 12.5)),
                          ),
                          if (_tab == 'gstr1' && _canExport)
                            ElevatedButton.icon(
                              onPressed: _downloading ? null : _downloadGstr1Json,
                              icon: _downloading
                                  ? const SizedBox(
                                      width: 14,
                                      height: 14,
                                      child: CircularProgressIndicator(
                                        strokeWidth: 2,
                                        color: Colors.white,
                                      ),
                                    )
                                  : const Icon(Icons.download_rounded, size: 16),
                              label: const Text('Download GSTR-1 JSON'),
                            ),
                        ],
                      ),
                  ],
                ),
                const SizedBox(height: 12),
                Divider(height: 1, color: PosTheme.borderOf(context)),
                const SizedBox(height: 12),
                SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  child: Row(
                    children: tabs.map((t) {
                      final active = _tab == t.$1;
                      return Padding(
                        padding: const EdgeInsets.only(right: 8),
                        child: InkWell(
                          key: ValueKey('gst-tab-${t.$1}'),
                          onTap: () {
                            setState(() => _tab = t.$1);
                            _loadCurrentTab();
                          },
                          borderRadius: BorderRadius.circular(12),
                          child: Container(
                            padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 9),
                            decoration: BoxDecoration(
                              color: active ? PosTheme.emerald : PosTheme.mutedSurfaceOf(context),
                              borderRadius: BorderRadius.circular(12),
                              border: Border.all(
                                color: active ? PosTheme.emerald : PosTheme.borderOf(context),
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
              ],
            ),
          ),

          const SizedBox(height: 16),

          if (_error != null)
            PosErrorState(error: _error, onRetry: _loadCurrentTab)
          else if (_loading)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 48),
              child: Center(child: CircularProgressIndicator()),
            )
          else
            switch (_tab) {
              'gstr1' => _buildGstr1(context),
              'gstr3b' => _buildGstr3b(context),
              'audit_pack' => _buildAuditPack(context),
              _ => _buildTallyXml(context),
            },
        ],
      ),
    );
  }

  Widget _buildGstr1(BuildContext context) {
    final details = reportMap(_gstr1['details']);
    final b2bGroups = reportMapList(details['b2b']);
    final b2bInvoices = <Map<String, dynamic>>[];
    for (final g in b2bGroups) {
      final ctin = reportStr(g['ctin']);
      for (final inv in reportMapList(g['inv'])) {
        b2bInvoices.add({...inv, 'ctin': ctin});
      }
    }
    final b2cs = reportMapList(details['b2cs']);
    final hsn = reportMapList(reportMap(details['hsn'])['data']);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        PosKpiGrid(
          tiles: [
            PosKpiTile(
              label: 'Total Turnover',
              value: formatReportRupees(reportDouble(_gstr1['total_turnover'])),
              subtitle: 'GSTIN: ${reportStr(_gstr1['gstin'])}',
              icon: Icons.verified_user_outlined,
              tone: PosKpiTone.emerald,
            ),
            PosKpiTile(
              label: 'B2B Taxable / Total',
              value: formatReportRupees(reportDouble(_gstr1['b2b_total'])),
              subtitle: '${reportInt(_gstr1['b2b_count'])} B2B invoices',
              icon: Icons.business_outlined,
              tone: PosKpiTone.violet,
            ),
            PosKpiTile(
              label: 'B2C Taxable Total',
              value: formatReportRupees(reportDouble(_gstr1['b2c_total'])),
              subtitle: 'Tax ${formatReportRupees(reportDouble(_gstr1['b2c_tax']))}',
              icon: Icons.storefront_outlined,
              tone: PosKpiTone.sky,
            ),
            PosKpiTile(
              label: 'HSN Summary Lines',
              value: '${reportInt(_gstr1['hsn_count'])}',
              subtitle: _formatMonthLabel(_month),
              icon: Icons.qr_code_2_rounded,
              tone: PosKpiTone.amber,
            ),
          ],
        ),
        const SizedBox(height: 14),
        PosReportDataTable<Map<String, dynamic>>(
          title: 'B2C Slab Summary (Table 7) (${b2cs.length})',
          rows: b2cs,
          columns: [
            PosReportColumn(label: 'Supply Type', textValue: (r) => reportStr(r['sply_ty'])),
            PosReportColumn(label: 'POS', textValue: (r) => reportStr(r['pos'])),
            PosReportColumn(label: 'Rate %', numeric: true, textValue: (r) => '${reportDouble(r['rt']).toStringAsFixed(1)}%'),
            PosReportColumn(label: 'Taxable Value', numeric: true, textValue: (r) => formatReportRupees(reportDouble(r['txval']))),
            PosReportColumn(label: 'CGST', numeric: true, textValue: (r) => formatReportRupees(reportDouble(r['camt']))),
            PosReportColumn(label: 'SGST', numeric: true, textValue: (r) => formatReportRupees(reportDouble(r['samt']))),
            PosReportColumn(label: 'IGST', numeric: true, textValue: (r) => formatReportRupees(reportDouble(r['iamt']))),
          ],
        ),
        const SizedBox(height: 14),
        PosReportDataTable<Map<String, dynamic>>(
          title: 'B2B Invoices (Table 4A) (${b2bInvoices.length})',
          rows: b2bInvoices,
          columns: [
            PosReportColumn(label: 'Customer GSTIN', textValue: (r) => reportStr(r['ctin'])),
            PosReportColumn(label: 'Invoice #', textValue: (r) => reportStr(r['inum'])),
            PosReportColumn(label: 'Date', textValue: (r) => reportStr(r['idt'])),
            PosReportColumn(label: 'POS', textValue: (r) => reportStr(r['pos'])),
            PosReportColumn(label: 'Invoice Value', numeric: true, textValue: (r) => formatReportRupees(reportDouble(r['val']))),
          ],
        ),
        const SizedBox(height: 14),
        PosReportDataTable<Map<String, dynamic>>(
          title: 'HSN-Wise Summary (Table 12) (${hsn.length})',
          rows: hsn,
          columns: [
            PosReportColumn(label: 'HSN Code', textValue: (r) => reportStr(r['hsn_sc'])),
            PosReportColumn(label: 'Qty', numeric: true, textValue: (r) => reportDouble(r['qty']).toStringAsFixed(2)),
            PosReportColumn(label: 'Taxable Value', numeric: true, textValue: (r) => formatReportRupees(reportDouble(r['txval']))),
            PosReportColumn(label: 'CGST', numeric: true, textValue: (r) => formatReportRupees(reportDouble(r['camt']))),
            PosReportColumn(label: 'SGST', numeric: true, textValue: (r) => formatReportRupees(reportDouble(r['samt']))),
            PosReportColumn(label: 'IGST', numeric: true, textValue: (r) => formatReportRupees(reportDouble(r['iamt']))),
          ],
        ),
      ],
    );
  }

  Widget _buildGstr3b(BuildContext context) {
    final outwardMap = reportMap(_gstr3b['outward_supplies']);
    final outwardRows = outwardMap.entries
        .where((e) => e.value is Map)
        .map((e) => {'code': e.key, ...Map<String, dynamic>.from(e.value as Map)})
        .toList();
    final itc4a = reportMap(reportMap(_gstr3b['eligible_itc'])['4_a']);
    final net = reportMap(_gstr3b['net_tax_payable']);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        PosKpiGrid(
          tiles: [
            PosKpiTile(
              label: 'Output Tax Liability',
              value: PosFormat.inr(reportInt(net['output_tax_paise'])),
              subtitle: 'Period ${reportStr(_gstr3b['ret_period'], fallback: _month)}',
              icon: Icons.call_made_rounded,
              tone: PosKpiTone.violet,
            ),
            PosKpiTile(
              label: 'Eligible ITC (4A)',
              value: PosFormat.inr(reportInt(net['eligible_itc_paise'])),
              subtitle: '${reportInt(itc4a['grn_count'])} GRN bills',
              icon: Icons.call_received_rounded,
              tone: PosKpiTone.emerald,
            ),
            PosKpiTile(
              label: 'Net Tax Payable',
              value: PosFormat.inr(reportInt(net['total_payable_paise'])),
              subtitle: 'CGST ${PosFormat.inr(reportInt(net['cgst_paise']))} · SGST ${PosFormat.inr(reportInt(net['sgst_paise']))}',
              icon: Icons.account_balance_outlined,
              tone: PosKpiTone.amber,
            ),
            PosKpiTile(
              label: 'ITC Carry Forward',
              value: PosFormat.inr(reportInt(net['itc_carry_forward_paise'])),
              subtitle: 'IGST ${PosFormat.inr(reportInt(net['igst_paise']))}',
              icon: Icons.savings_outlined,
              tone: PosKpiTone.sky,
            ),
          ],
        ),
        const SizedBox(height: 14),
        PosReportDataTable<Map<String, dynamic>>(
          title: '3.1 Details of Outward Supplies',
          rows: outwardRows,
          columns: [
            PosReportColumn(label: 'Section', textValue: (r) => reportStr(r['label'], fallback: reportStr(r['code']))),
            PosReportColumn(label: 'Taxable', numeric: true, textValue: (r) => PosFormat.inr(reportInt(r['taxable_paise']))),
            PosReportColumn(label: 'IGST', numeric: true, textValue: (r) => PosFormat.inr(reportInt(r['igst_paise']))),
            PosReportColumn(label: 'CGST', numeric: true, textValue: (r) => PosFormat.inr(reportInt(r['cgst_paise']))),
            PosReportColumn(label: 'SGST', numeric: true, textValue: (r) => PosFormat.inr(reportInt(r['sgst_paise']))),
            PosReportColumn(label: 'Cess', numeric: true, textValue: (r) => PosFormat.inr(reportInt(r['cess_paise']))),
          ],
        ),
      ],
    );
  }

  Widget _buildAuditPack(BuildContext context) {
    final fmt = DateFormat('dd MMM yyyy');
    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: PosTheme.surfaceOf(context),
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: PosTheme.borderOf(context)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                width: 44,
                height: 44,
                decoration: BoxDecoration(
                  color: PosTheme.emeraldBgOf(context),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: const Icon(Icons.folder_zip_outlined, color: PosTheme.emerald),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Chartered Accountant GST Audit Pack (.zip)',
                      style: TextStyle(
                        fontSize: 15.5,
                        fontWeight: FontWeight.w900,
                        color: PosTheme.inkOf(context),
                      ),
                    ),
                    Text(
                      'Bundles invoice register, tax breakup, credit notes, HSN summary & purchase ITC CSVs for your CA.',
                      style: TextStyle(fontSize: 12, color: PosTheme.mutedInkOf(context)),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 18),
          Wrap(
            spacing: 12,
            runSpacing: 12,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              OutlinedButton.icon(
                onPressed: _pickDateRange,
                icon: const Icon(Icons.date_range_rounded, size: 17),
                label: Text('${fmt.format(_fromDate)}  →  ${fmt.format(_toDate)}'),
              ),
              ElevatedButton.icon(
                key: const ValueKey('download-gst-audit-pack-btn'),
                onPressed: (!_canExport || _downloading) ? null : _downloadAuditPack,
                icon: _downloading
                    ? const SizedBox(
                        width: 15,
                        height: 15,
                        child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                      )
                    : const Icon(Icons.download_rounded, size: 17),
                label: const Text('Download GST Audit Pack (.zip)'),
              ),
            ],
          ),
          if (!_canExport) ...[
            const SizedBox(height: 12),
            const PosErrorBanner(
              message: 'Requires the reports.export permission to download GST Audit Packs.',
              tone: PosErrorTone.permission,
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildTallyXml(BuildContext context) {
    final fmt = DateFormat('dd MMM yyyy');
    final options = const [
      ('sales', 'Sales Vouchers'),
      ('purchases', 'Purchase Vouchers'),
      ('credit_notes', 'Credit Notes / Returns'),
      ('receipts', 'Payment Receipts'),
    ];
    final validStore = _tallyStoreId == 'ALL' ||
            widget.locations.any((l) => l.id == _tallyStoreId)
        ? _tallyStoreId
        : 'ALL';

    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: PosTheme.surfaceOf(context),
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: PosTheme.borderOf(context)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                width: 44,
                height: 44,
                decoration: BoxDecoration(
                  color: PosTheme.accentFaintOf(context),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: const Icon(Icons.code_rounded, color: PosTheme.accentViolet),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Tally Prime XML Voucher Export',
                      style: TextStyle(
                        fontSize: 15.5,
                        fontWeight: FontWeight.w900,
                        color: PosTheme.inkOf(context),
                      ),
                    ),
                    Text(
                      'Import directly into Tally Prime (Gateway → Import → Vouchers) with CGST/SGST/IGST ledgers.',
                      style: TextStyle(fontSize: 12, color: PosTheme.mutedInkOf(context)),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 16),
          Wrap(
            spacing: 10,
            runSpacing: 10,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              OutlinedButton.icon(
                onPressed: _pickDateRange,
                icon: const Icon(Icons.date_range_rounded, size: 17),
                label: Text('${fmt.format(_fromDate)}  →  ${fmt.format(_toDate)}'),
              ),
              PosReportFilterDropdown<String>(
                value: validStore,
                items: [
                  const DropdownMenuItem(value: 'ALL', child: Text('All Stores & Warehouses')),
                  ...widget.locations.map(
                    (l) => DropdownMenuItem(value: l.id, child: Text(l.name)),
                  ),
                ],
                onChanged: (v) {
                  if (v != null) setState(() => _tallyStoreId = v);
                },
              ),
            ],
          ),
          const SizedBox(height: 14),
          Text(
            'Include Voucher Types',
            style: TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w800,
              color: PosTheme.inkOf(context),
            ),
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: options.map((opt) {
              final selected = _tallyInclude.contains(opt.$1);
              return FilterChip(
                label: Text(opt.$2),
                selected: selected,
                onSelected: (v) {
                  setState(() {
                    if (v) {
                      _tallyInclude.add(opt.$1);
                    } else {
                      _tallyInclude.remove(opt.$1);
                    }
                  });
                },
              );
            }).toList(),
          ),
          const SizedBox(height: 16),
          ElevatedButton.icon(
            key: const ValueKey('download-tally-xml-btn'),
            onPressed: (!_canExport || _downloading) ? null : _downloadTallyXml,
            icon: _downloading
                ? const SizedBox(
                    width: 15,
                    height: 15,
                    child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                  )
                : const Icon(Icons.download_rounded, size: 17),
            label: const Text('Download Tally Prime XML (.xml)'),
          ),
          if (!_canExport) ...[
            const SizedBox(height: 12),
            const PosErrorBanner(
              message: 'Requires the reports.export permission to download Tally XML.',
              tone: PosErrorTone.permission,
            ),
          ],
        ],
      ),
    );
  }

  String _formatMonthLabel(String ym) {
    final dt = DateTime.tryParse('$ym-01');
    if (dt == null) return ym;
    return DateFormat('MMMM yyyy').format(dt);
  }
}
