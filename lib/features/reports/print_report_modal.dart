import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/pos_modal.dart';
import '../../core/pos_toast.dart';
import '../../core/theme.dart';
import '../../data/pos_api_client.dart';
import '../../services/printer_service.dart';
import '../../widgets/pos_error_state.dart';
import '../pos/customer_picker_dialog.dart';

class _PosReportSpec {
  final String id;
  final String title;
  final String description;
  final String? badge;
  final IconData icon;

  const _PosReportSpec({
    required this.id,
    required this.title,
    required this.description,
    required this.icon,
    this.badge,
  });
}

const List<_PosReportSpec> _kRetailPosReports = [
  _PosReportSpec(
    id: 'sales-summary',
    title: 'Sales summary',
    description: 'Orders, items sold, average ticket, tax, discounts, and net sales.',
    icon: Icons.grid_view_rounded,
  ),
  _PosReportSpec(
    id: 'terminal-consolidated',
    title: 'Terminal bill consolidated',
    description: 'Payment method totals with grand total for the selected period.',
    icon: Icons.credit_card_rounded,
  ),
  _PosReportSpec(
    id: 'item-wise',
    title: 'Item wise report',
    description: 'Item SKUs, quantities sold, and sales amount in a compact list.',
    icon: Icons.format_list_numbered_rounded,
  ),
  _PosReportSpec(
    id: 'category-wise',
    title: 'Category wise',
    description: 'Quantity and sales total broken down by retail category.',
    icon: Icons.account_tree_outlined,
  ),
  _PosReportSpec(
    id: 'sales-channel',
    title: 'Sales channel',
    description: 'POS Counter and Online Store channel totals.',
    icon: Icons.storefront_outlined,
  ),
  _PosReportSpec(
    id: 'tax-summary',
    title: 'Tax (GST) summary',
    description: 'Collected CGST, SGST, and IGST by rate and HSN with period totals.',
    icon: Icons.percent_rounded,
  ),
  _PosReportSpec(
    id: 'shift-report',
    title: 'Shift report',
    badge: 'Current shift',
    description: 'X report for the open shift, or Z report for the last closed shift.',
    icon: Icons.schedule_rounded,
  ),
  _PosReportSpec(
    id: 'returns-voids',
    title: 'Returns & voids',
    description: 'Credit notes, voided bills, totals, and cancellation reasons.',
    icon: Icons.history_rounded,
  ),
];

/// Retail POS Print Report Modal matching Reference Image 7 pixel-for-pixel:
///  - Period preset chips + Custom range date picker
///  - Exclude drafts/failed/cancelled checkbox + Thermal / Preview mode + 80mm / 58mm
///  - Optional Customer filter dropdown
///  - 2x4 grid of all 8 retail reports backed by live `GET /api/v1/pos/reports/{type}`
///  - Live Printer Status Footer!
class PrintReportModal extends StatefulWidget {
  final PosApiClient api;
  final PosSession session;
  final PosPrinterConfig printerConfig;
  final bool asFullScreen;
  final bool embedded;
  final VoidCallback? onBackToWorkspaces;

  const PrintReportModal({
    super.key,
    required this.api,
    required this.session,
    required this.printerConfig,
    this.asFullScreen = false,
    this.embedded = false,
    this.onBackToWorkspaces,
  });

  @override
  State<PrintReportModal> createState() => _PrintReportModalState();
}

class _PrintReportModalState extends State<PrintReportModal> {
  String _preset = 'today';
  late DateTime _fromDate;
  late DateTime _toDate;
  bool _showCustomCalendar = false;
  late DateTime _calMonth;
  DateTime? _draftStart;
  DateTime? _draftEnd;
  bool _pickingEnd = false;
  bool _excludeInvalid = true;
  String _printMode = 'thermal'; // thermal | preview
  late int _paperMm;
  String _customerId = '';
  PosCustomer? _selectedCustomer;
  String? _printingId;
  String? _error;

  @override
  void initState() {
    super.initState();
    _paperMm = widget.printerConfig.paperMm;
    final now = DateTime.now();
    _calMonth = DateTime(now.year, now.month, 1);
    _applyPreset('today');
  }

  Future<void> _pickCustomerFilter() async {
    final res = await PosModal.show<CustomerSelectionResult>(
      context: context,
      builder: (_) => CustomerPickerDialog(
        api: widget.api,
        currentCustomer: _selectedCustomer,
      ),
    );
    if (res == null || !mounted) return;
    setState(() {
      if (res.cleared || res.customer == null) {
        _selectedCustomer = null;
        _customerId = '';
      } else {
        _selectedCustomer = res.customer;
        _customerId = res.customer!.id;
      }
    });
  }

  void _applyPreset(String preset) {
    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);
    DateTime from = today;
    DateTime to = today;

    switch (preset) {
      case 'yesterday':
        from = today.subtract(const Duration(days: 1));
        to = from;
        break;
      case '7d':
        from = today.subtract(const Duration(days: 6));
        break;
      case '30d':
        from = today.subtract(const Duration(days: 29));
        break;
      case 'this_month':
        from = DateTime(now.year, now.month, 1);
        break;
      case 'last_month':
        from = DateTime(now.year, now.month - 1, 1);
        to = DateTime(now.year, now.month, 0);
        break;
      default:
        break;
    }

    setState(() {
      _preset = preset;
      _fromDate = from;
      _toDate = to;
      _showCustomCalendar = false;
    });
  }

  void _toggleInlineCalendar() {
    setState(() {
      _showCustomCalendar = !_showCustomCalendar;
      if (_showCustomCalendar) {
        _draftStart = _fromDate;
        _draftEnd = _toDate;
        _pickingEnd = false;
        _calMonth = DateTime(_fromDate.year, _fromDate.month, 1);
      }
    });
  }

  void _onCalendarDayTapped(DateTime day) {
    setState(() {
      if (!_pickingEnd || _draftStart == null) {
        _draftStart = day;
        _draftEnd = day;
        _pickingEnd = true;
      } else {
        if (day.isBefore(_draftStart!)) {
          _draftEnd = _draftStart;
          _draftStart = day;
        } else {
          _draftEnd = day;
        }
        _pickingEnd = false;
      }
    });
  }

  void _applyInlineCalendarRange() {
    final start = _draftStart ?? _fromDate;
    final end = _draftEnd ?? start;
    setState(() {
      _preset = 'custom';
      _fromDate = start.isBefore(end) ? start : end;
      _toDate = end.isAfter(start) ? end : start;
      _showCustomCalendar = false;
    });
  }

  String get _fromStr => DateFormat('yyyy-MM-dd').format(_fromDate);
  String get _toStr => DateFormat('yyyy-MM-dd').format(_toDate);

  Future<String> _compileAndPrintReport(
    _PosReportSpec spec,
    String periodLabel,
    Map<String, dynamic> data,
  ) async {
    final cfg = widget.printerConfig.copyWith(paperMm: _paperMm);
    final jobs = await widget.api.compilePrintJobs(
      storeId: widget.session.storeId,
      kind: 'receipt',
      purpose: 'report',
      payload: {
        'report_type': spec.id,
        'title': spec.title,
        'period_label': periodLabel,
        'data': data,
      },
      clientPrintMode: cfg.clientPrintMode,
      agentId: PosPrinterService.defaultAgentId,
      paperWidthMm: _paperMm,
    );
    return PosPrinterService.executeServerPrintJobs(
      config: cfg,
      jobs: jobs,
      api: widget.api,
      storeId: widget.session.storeId,
    );
  }

  Future<void> _runReport(_PosReportSpec spec) async {
    setState(() {
      _printingId = spec.id;
      _error = null;
    });
    try {
      final data = await widget.api.fetchPosReport(
        reportType: spec.id,
        storeId: widget.session.storeId,
        fromIso: '${_fromStr}T00:00:00',
        toIso: '${_toStr}T23:59:59',
        excludeInvalid: _excludeInvalid,
        customerId: _customerId.isEmpty ? null : _customerId,
      );

      final periodLabel = '$_fromStr 00:00 -> $_toStr 23:59';

      if (_printMode == 'preview') {
        if (mounted) {
          await _showThermalPreview(spec, periodLabel, data);
        }
      } else {
        try {
          final msg = await _compileAndPrintReport(spec, periodLabel, data);
          if (mounted) {
            PosToast.success('${spec.title}: $msg');
          }
        } catch (printErr) {
          // Graceful thermal preview fallback if printer is offline!
          if (mounted) {
            await _showThermalPreview(
              spec,
              periodLabel,
              data,
              fallbackNote: 'Direct print unavailable ($printErr) — showing live thermal slip preview.',
            );
          }
        }
      }
    } catch (e) {
      if (mounted) setState(() => _error = humanizePosError(e));
    } finally {
      if (mounted) setState(() => _printingId = null);
    }
  }

  Future<void> _showThermalPreview(
    _PosReportSpec spec,
    String periodLabel,
    Map<String, dynamic> data, {
    String? fallbackNote,
  }) {
    final rows = _extractPreviewRows(spec.id, data);
    return PosModal.show<void>(
      context: context,
      builder: (ctx) => PosGradientModal(
        eyebrow: 'THERMAL PREVIEW',
        title: '${spec.title} ($_paperMm mm)',
        subtitle: periodLabel,
        icon: Icons.receipt_long_rounded,
        maxWidth: _paperMm == 58 ? 350 : 430,
        maxHeight: 640,
        body: SingleChildScrollView(
          padding: const EdgeInsets.all(20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (fallbackNote != null)
                Container(
                  margin: const EdgeInsets.only(bottom: 10),
                  padding: const EdgeInsets.all(9),
                  decoration: BoxDecoration(
                    color: PosTheme.amberBgOf(ctx),
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: PosTheme.amberBorderOf(ctx)),
                  ),
                  child: Text(fallbackNote, style: const TextStyle(fontSize: 11.5, color: PosTheme.amber)),
                ),
              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(16),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: PosTheme.borderLight),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      widget.session.storeName.toUpperCase(),
                      textAlign: TextAlign.center,
                      style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 14, color: Colors.black),
                    ),
                    Text(
                      spec.title.toUpperCase(),
                      textAlign: TextAlign.center,
                      style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12, color: Colors.black87),
                    ),
                    Text(
                      periodLabel,
                      textAlign: TextAlign.center,
                      style: const TextStyle(fontSize: 10.5, color: Colors.black54),
                    ),
                    const Divider(height: 18, color: Colors.black26),
                    if (rows.isEmpty)
                      const Padding(
                        padding: EdgeInsets.symmetric(vertical: 14),
                        child: Text(
                          'No records found for this period.',
                          textAlign: TextAlign.center,
                          style: TextStyle(fontSize: 12, color: Colors.black54),
                        ),
                      )
                    else
                      ...rows.map((r) => Padding(
                            padding: const EdgeInsets.symmetric(vertical: 3),
                            child: Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    r.$1,
                                    style: TextStyle(
                                      fontSize: 12,
                                      fontWeight: r.$3 ? FontWeight.w800 : FontWeight.w500,
                                      color: Colors.black87,
                                      fontFamily: 'monospace',
                                    ),
                                  ),
                                ),
                                Text(
                                  r.$2,
                                  style: TextStyle(
                                    fontSize: 12,
                                    fontWeight: r.$3 ? FontWeight.w800 : FontWeight.w600,
                                    color: Colors.black,
                                    fontFamily: 'monospace',
                                  ),
                                ),
                              ],
                            ),
                          )),
                  ],
                ),
              ),
            ],
          ),
        ),
        footer: Row(
          mainAxisAlignment: MainAxisAlignment.end,
          children: [
            TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Close')),
            const SizedBox(width: 8),
            ElevatedButton.icon(
              onPressed: () async {
                try {
                  final msg = await _compileAndPrintReport(
                    spec,
                    periodLabel,
                    data,
                  );
                  if (ctx.mounted) Navigator.pop(ctx);
                  if (mounted) {
                    PosToast.success(msg);
                  }
                } catch (e) {
                  if (mounted) {
                    PosToast.error(humanizePosError(e));
                  }
                }
              },
              icon: const Icon(Icons.print_rounded, size: 16),
              label: const Text('Send to Thermal Printer'),
            ),
          ],
        ),
      ),
    );
  }

  List<(String, String, bool)> _extractPreviewRows(String type, Map<String, dynamic> data) {
    int i(dynamic v) => v is num ? v.round() : int.tryParse(v?.toString() ?? '') ?? 0;
    if (type == 'sales-summary') {
      return [
        ('Bills', '${i(data['bills_count'])}', false),
        ('Items Sold', '${data['items_sold_qty'] ?? 0}', false),
        ('Avg Ticket', PosFormat.inr(i(data['avg_ticket_paise'])), false),
        ('Subtotal', PosFormat.inr(i(data['subtotal_paise'])), false),
        ('Discounts', '-${PosFormat.inr(i(data['discount_paise']))}', false),
        ('Tax (GST)', PosFormat.inr(i(data['tax_paise'])), false),
        ('Returns', '-${PosFormat.inr(i(data['returns_paise']))}', false),
        ('NET SALES', PosFormat.inr(i(data['net_sales_paise'])), true),
      ];
    }
    if (type == 'terminal-consolidated') {
      return [
        for (final m in (data['methods'] as List? ?? const []))
          ('${(m as Map)['method']} (${m['count']})', PosFormat.inr(i(m['amount_paise'])), false),
        ('GRAND TOTAL', PosFormat.inr(i(data['grand_total_paise'])), true),
      ];
    }
    if (type == 'item-wise') {
      return [
        for (final it in (data['items'] as List? ?? const []))
          ('${(it as Map)['name']} x${it['qty']}', PosFormat.inr(i(it['total_paise'])), false),
        ('TOTAL', PosFormat.inr(i(data['total_paise'])), true),
      ];
    }
    if (type == 'category-wise') {
      return [
        for (final c in (data['categories'] as List? ?? const []))
          ('${(c as Map)['category']} (${c['qty']})', PosFormat.inr(i(c['total_paise'])), false),
        ('TOTAL', PosFormat.inr(i(data['total_paise'])), true),
      ];
    }
    if (type == 'sales-channel') {
      return [
        for (final c in (data['channels'] as List? ?? const []))
          ('${(c as Map)['channel']} (${c['orders']})', PosFormat.inr(i(c['total_paise'])), false),
        ('TOTAL', PosFormat.inr(i(data['grand_total_paise'])), true),
      ];
    }
    if (type == 'tax-summary') {
      return [
        for (final s in (data['slabs'] as List? ?? const []))
          ('GST ${(s as Map)['rate_percent']}% ${s['hsn'] ?? ''}', PosFormat.inr(i(s['total_tax_paise'])), false),
        ('TOTAL TAX', PosFormat.inr(i(data['total_tax_paise'])), true),
      ];
    }
    if (type == 'shift-report') {
      final s = data['shift'] is Map ? Map<String, dynamic>.from(data['shift'] as Map) : null;
      if (s == null) return [];
      return [
        ('Report Type', '${data['report_kind'] ?? 'X'}-REPORT', true),
        ('Status', '${s['status'] ?? ''}', false),
        ('Opening Cash', PosFormat.inr(i(s['opening_cash_paise'])), false),
        ('Bills', '${s['bills_count'] ?? 0}', false),
        ('Total Sales', PosFormat.inr(i(s['total_sales_paise'])), true),
      ];
    }
    return [
      ('Voided Bills (${i(data['voids_count'])})', PosFormat.inr(i(data['voids_total_paise'])), false),
      ('Returns (${i(data['returns_count'])})', PosFormat.inr(i(data['returns_total_paise'])), false),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final dark = PosTheme.isDark(context);

    final bodyScroll = SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(20, 16, 20, 18),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'PERIOD',
            style: TextStyle(
              fontSize: 10.5,
              fontWeight: FontWeight.w700,
              letterSpacing: 0.7,
              color: PosTheme.mutedInkOf(context),
            ),
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              _periodChip('today', 'Today'),
              _periodChip('yesterday', 'Yesterday'),
              _periodChip('7d', 'Last 7 days'),
              _periodChip('30d', 'Last 30 days'),
              _periodChip('this_month', 'This month'),
              _periodChip('last_month', 'Last month'),
              InkWell(
                key: const ValueKey('report-custom-range-chip'),
                onTap: _toggleInlineCalendar,
                borderRadius: BorderRadius.circular(999),
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 7),
                  decoration: BoxDecoration(
                    color: (_preset == 'custom' || _showCustomCalendar)
                        ? PosTheme.accentViolet
                        : PosTheme.surfaceOf(context),
                    borderRadius: BorderRadius.circular(999),
                    border: Border.all(
                      color: (_preset == 'custom' || _showCustomCalendar)
                          ? PosTheme.accentViolet
                          : PosTheme.borderOf(context),
                    ),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(
                        Icons.calendar_today_outlined,
                        size: 13,
                        color: (_preset == 'custom' || _showCustomCalendar)
                            ? Colors.white
                            : PosTheme.inkOf(context),
                      ),
                      const SizedBox(width: 6),
                      Text(
                        'Custom range',
                        style: TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w600,
                          color: (_preset == 'custom' || _showCustomCalendar)
                              ? Colors.white
                              : PosTheme.inkOf(context),
                        ),
                      ),
                      const SizedBox(width: 4),
                      Icon(
                        _showCustomCalendar
                            ? Icons.keyboard_arrow_up_rounded
                            : Icons.keyboard_arrow_down_rounded,
                        size: 15,
                        color: (_preset == 'custom' || _showCustomCalendar)
                            ? Colors.white
                            : PosTheme.mutedInkOf(context),
                      ),
                    ],
                  ),
                ),
              ),
            ],
          ),
          if (_showCustomCalendar) ...[
            const SizedBox(height: 10),
            _buildInlineDateRangePopover(context),
          ],
          const SizedBox(height: 8),
          RichText(
            text: TextSpan(
              style: TextStyle(fontSize: 11.5, color: PosTheme.mutedInkOf(context)),
              children: [
                const TextSpan(text: 'Selected: '),
                TextSpan(
                  text: '$_fromStr 00:00',
                  style: TextStyle(fontWeight: FontWeight.w700, color: PosTheme.inkOf(context)),
                ),
                const TextSpan(text: ' → '),
                TextSpan(
                  text: '$_toStr 23:59',
                  style: TextStyle(fontWeight: FontWeight.w700, color: PosTheme.inkOf(context)),
                ),
              ],
            ),
          ),

          const SizedBox(height: 14),

          // Exclude invalid + Print with Thermal / Preview + 80mm/58mm (Exact Image 7)
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            decoration: BoxDecoration(
              color: PosTheme.mutedSurfaceOf(context),
              borderRadius: BorderRadius.circular(13),
              border: Border.all(color: PosTheme.borderOf(context)),
            ),
            child: Wrap(
              spacing: 12,
              runSpacing: 8,
              crossAxisAlignment: WrapCrossAlignment.center,
              alignment: WrapAlignment.spaceBetween,
              children: [
                InkWell(
                  onTap: () => setState(() => _excludeInvalid = !_excludeInvalid),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      SizedBox(
                        width: 20,
                        height: 20,
                        child: Checkbox(
                          value: _excludeInvalid,
                          activeColor: PosTheme.accentViolet,
                          onChanged: (v) => setState(() => _excludeInvalid = v ?? true),
                        ),
                      ),
                      const SizedBox(width: 8),
                      Flexible(
                        child: Text(
                          'Exclude drafts, failed, cancelled & abandoned',
                          style: TextStyle(fontSize: 12, color: PosTheme.inkOf(context), fontWeight: FontWeight.w500),
                        ),
                      ),
                    ],
                  ),
                ),
                Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text('Print with ', style: TextStyle(fontSize: 11.5, color: PosTheme.mutedInkOf(context))),
                    Container(
                      padding: const EdgeInsets.all(2),
                      decoration: BoxDecoration(
                        color: PosTheme.surfaceOf(context),
                        borderRadius: BorderRadius.circular(9),
                        border: Border.all(color: PosTheme.borderOf(context)),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          _modePill('thermal', 'Thermal'),
                          _modePill('preview', 'Preview'),
                        ],
                      ),
                    ),
                    const SizedBox(width: 8),
                    Container(
                      height: 30,
                      padding: const EdgeInsets.symmetric(horizontal: 8),
                      decoration: BoxDecoration(
                        color: PosTheme.surfaceOf(context),
                        borderRadius: BorderRadius.circular(8),
                        border: Border.all(color: PosTheme.borderOf(context)),
                      ),
                      child: DropdownButtonHideUnderline(
                        child: DropdownButton<int>(
                          value: const [56, 58, 80, 112].contains(_paperMm) ? _paperMm : 80,
                          isDense: true,
                          dropdownColor: PosTheme.surfaceOf(context),
                          borderRadius: BorderRadius.circular(12),
                          style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: PosTheme.inkOf(context)),
                          items: const [
                            DropdownMenuItem(value: 56, child: Text('56mm')),
                            DropdownMenuItem(value: 58, child: Text('58mm')),
                            DropdownMenuItem(value: 80, child: Text('80mm')),
                            DropdownMenuItem(value: 112, child: Text('112mm')),
                          ],
                          onChanged: (v) => setState(() => _paperMm = v ?? 80),
                        ),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),

          const SizedBox(height: 12),

          // Searchable Customer Filter Picker
          Row(
            children: [
              Icon(Icons.person_outline_rounded, size: 17, color: PosTheme.mutedInkOf(context)),
              const SizedBox(width: 8),
              Expanded(
                child: InkWell(
                  key: const ValueKey('report-customer-picker-btn'),
                  onTap: _pickCustomerFilter,
                  borderRadius: BorderRadius.circular(12),
                  child: Container(
                    height: 40,
                    padding: const EdgeInsets.symmetric(horizontal: 12),
                    decoration: BoxDecoration(
                      color: PosTheme.mutedSurfaceOf(context),
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(
                        color: _selectedCustomer != null
                            ? PosTheme.accentViolet.withValues(alpha: 0.65)
                            : PosTheme.borderOf(context),
                      ),
                    ),
                    child: Row(
                      children: [
                        Icon(
                          Icons.search_rounded,
                          size: 16,
                          color: _selectedCustomer != null
                              ? PosTheme.accentViolet
                              : PosTheme.mutedInkOf(context),
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            _selectedCustomer == null
                                ? 'All customers (tap to search by name or phone)'
                                : '${_selectedCustomer!.name}${_selectedCustomer!.phone.isNotEmpty ? ' (${_selectedCustomer!.phone})' : ''}',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              fontSize: 12.5,
                              fontWeight: _selectedCustomer != null
                                  ? FontWeight.w700
                                  : FontWeight.w500,
                              color: _selectedCustomer != null
                                  ? PosTheme.inkOf(context)
                                  : PosTheme.mutedInkOf(context),
                            ),
                          ),
                        ),
                        if (_selectedCustomer != null)
                          InkWell(
                            onTap: () => setState(() {
                              _selectedCustomer = null;
                              _customerId = '';
                            }),
                            borderRadius: BorderRadius.circular(999),
                            child: Padding(
                              padding: const EdgeInsets.all(4),
                              child: Icon(
                                Icons.close_rounded,
                                size: 15,
                                color: PosTheme.mutedInkOf(context),
                              ),
                            ),
                          )
                        else
                          Icon(
                            Icons.keyboard_arrow_down_rounded,
                            size: 18,
                            color: PosTheme.mutedInkOf(context),
                          ),
                      ],
                    ),
                  ),
                ),
              ),
            ],
          ),

          if (_error != null) ...[
            const SizedBox(height: 10),
            PosErrorBanner(
              message: _error!,
              onDismiss: () => setState(() => _error = null),
            ),
          ],

          const SizedBox(height: 16),
          Text(
            'REPORTS',
            style: TextStyle(
              fontSize: 10.5,
              fontWeight: FontWeight.w700,
              letterSpacing: 0.7,
              color: PosTheme.mutedInkOf(context),
            ),
          ),
          const SizedBox(height: 8),

          // Exact Image 7 2x4 Grid of 8 Retail POS Report Cards
          LayoutBuilder(
            builder: (ctx, box) {
              final cols = box.maxWidth >= 520 ? 2 : 1;
              return GridView.builder(
                shrinkWrap: true,
                physics: const NeverScrollableScrollPhysics(),
                itemCount: _kRetailPosReports.length,
                gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                  crossAxisCount: cols,
                  crossAxisSpacing: 10,
                  mainAxisSpacing: 10,
                  mainAxisExtent: 84,
                ),
                itemBuilder: (ctx, i) {
                  final r = _kRetailPosReports[i];
                  final loadingThis = _printingId == r.id;
                  return InkWell(
                    onTap: _printingId != null ? null : () => _runReport(r),
                    borderRadius: BorderRadius.circular(14),
                    child: Container(
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: PosTheme.surfaceOf(ctx),
                        borderRadius: BorderRadius.circular(14),
                        border: Border.all(
                          color: loadingThis ? PosTheme.accentViolet : PosTheme.borderOf(ctx),
                        ),
                      ),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Container(
                            width: 32,
                            height: 32,
                            decoration: BoxDecoration(
                              color: PosTheme.mutedSurfaceOf(ctx),
                              borderRadius: BorderRadius.circular(9),
                            ),
                            child: Icon(r.icon, size: 16, color: PosTheme.inkOf(ctx)),
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  children: [
                                    Flexible(
                                      child: Text(
                                        r.title,
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: TextStyle(
                                          fontSize: 13,
                                          fontWeight: FontWeight.w700,
                                          color: PosTheme.inkOf(ctx),
                                        ),
                                      ),
                                    ),
                                    if (r.badge != null) ...[
                                      const SizedBox(width: 6),
                                      Container(
                                        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1.5),
                                        decoration: BoxDecoration(
                                          color: PosTheme.mutedSurfaceOf(ctx),
                                          borderRadius: BorderRadius.circular(6),
                                        ),
                                        child: Text(
                                          r.badge!,
                                          style: TextStyle(fontSize: 9.5, fontWeight: FontWeight.w600, color: PosTheme.mutedInkOf(ctx)),
                                        ),
                                      ),
                                    ],
                                  ],
                                ),
                                const SizedBox(height: 3),
                                Text(
                                  r.description,
                                  maxLines: 2,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(fontSize: 11.2, height: 1.25, color: PosTheme.mutedInkOf(ctx)),
                                ),
                              ],
                            ),
                          ),
                          const SizedBox(width: 6),
                          loadingThis
                              ? const SizedBox(
                                  width: 15,
                                  height: 15,
                                  child: CircularProgressIndicator(strokeWidth: 2),
                                )
                              : Icon(Icons.print_outlined, size: 16, color: PosTheme.mutedInkOf(ctx)),
                        ],
                      ),
                    ),
                  );
                },
              );
            },
          ),
        ],
      ),
    );

    final footerRow = Wrap(
      spacing: 8,
      runSpacing: 6,
      alignment: WrapAlignment.spaceBetween,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 8,
              height: 8,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: widget.printerConfig.printingEnabled && widget.printerConfig.isConfigured
                    ? PosTheme.emerald
                    : PosTheme.amber,
              ),
            ),
            const SizedBox(width: 8),
            Flexible(
              child: Text(
                'Active printer: ${widget.printerConfig.transportLabel} · ${_paperMm}mm ESC/POS',
                style: TextStyle(fontSize: 11.5, color: PosTheme.mutedInkOf(context)),
              ),
            ),
          ],
        ),
        Text(
          'Tap any card to print',
          style: TextStyle(fontSize: 11.5, color: PosTheme.mutedInkOf(context), fontWeight: FontWeight.w600),
        ),
      ],
    );

    if (widget.embedded) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Expanded(child: bodyScroll),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
            decoration: BoxDecoration(
              color: PosTheme.surfaceOf(context),
              border: Border(top: BorderSide(color: PosTheme.borderOf(context))),
            ),
            child: footerRow,
          ),
        ],
      );
    }

    if (!widget.asFullScreen) {
      return PosGradientModal(
        eyebrow: 'RETAIL POS REPORTS',
        title: 'Print report',
        subtitle: 'Pick a period, filter optionally by customer, then print a retail POS report.',
        icon: Icons.bar_chart_rounded,
        maxWidth: 680,
        maxHeight: 760,
        body: bodyScroll,
        footer: footerRow,
      );
    }

    return Scaffold(
      backgroundColor: PosTheme.canvasOf(context),
      body: SafeArea(
        child: Center(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Container(
              constraints: const BoxConstraints(maxWidth: 860),
              decoration: BoxDecoration(
                color: PosTheme.surfaceOf(context),
                borderRadius: BorderRadius.circular(22),
                border: Border.all(color: PosTheme.borderOf(context)),
              ),
              child: Column(
                children: [
                  Container(
                    padding: const EdgeInsets.fromLTRB(20, 16, 14, 14),
                    decoration: BoxDecoration(
                      border: Border(bottom: BorderSide(color: PosTheme.borderOf(context))),
                    ),
                    child: Row(
                      children: [
                        if (widget.onBackToWorkspaces != null) ...[
                          IconButton(
                            tooltip: 'Workspaces',
                            onPressed: widget.onBackToWorkspaces,
                            icon: const Icon(Icons.home_outlined),
                          ),
                          const SizedBox(width: 4),
                        ],
                        Container(
                          width: 38,
                          height: 38,
                          decoration: BoxDecoration(
                            color: dark ? PosTheme.accentViolet : PosTheme.inkLight,
                            borderRadius: BorderRadius.circular(11),
                          ),
                          child: const Icon(Icons.bar_chart_rounded, color: Colors.white, size: 19),
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                'Print report',
                                style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700, color: PosTheme.inkOf(context)),
                              ),
                              Text(
                                'Pick a period, filter optionally by customer, then print a retail POS report.',
                                style: TextStyle(fontSize: 12, color: PosTheme.mutedInkOf(context)),
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                  Expanded(child: bodyScroll),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 11),
                    decoration: BoxDecoration(
                      color: PosTheme.mutedSurfaceOf(context),
                      borderRadius: const BorderRadius.vertical(bottom: Radius.circular(22)),
                      border: Border(top: BorderSide(color: PosTheme.borderOf(context))),
                    ),
                    child: footerRow,
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildInlineDateRangePopover(BuildContext context) {
    final dark = PosTheme.isDark(context);
    final start = _draftStart ?? _fromDate;
    final end = _draftEnd ?? _toDate;
    final firstOfMonth = DateTime(_calMonth.year, _calMonth.month, 1);
    final daysInMonth = DateTime(_calMonth.year, _calMonth.month + 1, 0).day;
    final leadingBlanks = firstOfMonth.weekday % 7; // Sunday = 0
    final today = DateTime.now();
    final todayDate = DateTime(today.year, today.month, today.day);
    final monthLabel = DateFormat('MMMM yyyy').format(firstOfMonth);
    final fmt = DateFormat('dd MMM yyyy');

    return Container(
      key: const ValueKey('report-inline-calendar-popover'),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: PosTheme.surfaceOf(context),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: PosTheme.accentViolet.withValues(alpha: 0.45), width: 1.4),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: dark ? 0.35 : 0.09),
            blurRadius: 18,
            offset: const Offset(0, 6),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // Start / End Date Pills
          Row(
            children: [
              Expanded(
                child: InkWell(
                  onTap: () => setState(() => _pickingEnd = false),
                  borderRadius: BorderRadius.circular(10),
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
                    decoration: BoxDecoration(
                      color: !_pickingEnd
                          ? (dark ? PosTheme.accentViolet.withValues(alpha: 0.22) : PosTheme.accentFaint)
                          : PosTheme.mutedSurfaceOf(context),
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(
                        color: !_pickingEnd ? PosTheme.accentViolet : PosTheme.borderOf(context),
                      ),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'START DATE',
                          style: TextStyle(
                            fontSize: 9,
                            fontWeight: FontWeight.w800,
                            letterSpacing: 0.6,
                            color: PosTheme.mutedInkOf(context),
                          ),
                        ),
                        Text(
                          fmt.format(start),
                          style: TextStyle(
                            fontSize: 12.5,
                            fontWeight: FontWeight.w800,
                            color: PosTheme.inkOf(context),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 8),
                child: Icon(Icons.arrow_forward_rounded, size: 15, color: PosTheme.mutedInkOf(context)),
              ),
              Expanded(
                child: InkWell(
                  onTap: () => setState(() => _pickingEnd = true),
                  borderRadius: BorderRadius.circular(10),
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
                    decoration: BoxDecoration(
                      color: _pickingEnd
                          ? (dark ? PosTheme.accentViolet.withValues(alpha: 0.22) : PosTheme.accentFaint)
                          : PosTheme.mutedSurfaceOf(context),
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(
                        color: _pickingEnd ? PosTheme.accentViolet : PosTheme.borderOf(context),
                      ),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'END DATE',
                          style: TextStyle(
                            fontSize: 9,
                            fontWeight: FontWeight.w800,
                            letterSpacing: 0.6,
                            color: PosTheme.mutedInkOf(context),
                          ),
                        ),
                        Text(
                          fmt.format(end),
                          style: TextStyle(
                            fontSize: 12.5,
                            fontWeight: FontWeight.w800,
                            color: PosTheme.inkOf(context),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),

          // Month Switcher Header
          Row(
            children: [
              IconButton(
                visualDensity: VisualDensity.compact,
                icon: const Icon(Icons.chevron_left_rounded, size: 19),
                onPressed: () => setState(() {
                  _calMonth = DateTime(_calMonth.year, _calMonth.month - 1, 1);
                }),
              ),
              Expanded(
                child: Text(
                  monthLabel,
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w800,
                    color: PosTheme.inkOf(context),
                  ),
                ),
              ),
              IconButton(
                visualDensity: VisualDensity.compact,
                icon: const Icon(Icons.chevron_right_rounded, size: 19),
                onPressed: () => setState(() {
                  _calMonth = DateTime(_calMonth.year, _calMonth.month + 1, 1);
                }),
              ),
            ],
          ),
          const SizedBox(height: 4),

          // Weekday Headers
          Row(
            children: [
              for (final wd in const ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'])
                Expanded(
                  child: Text(
                    wd,
                    textAlign: TextAlign.center,
                    style: TextStyle(
                      fontSize: 10.5,
                      fontWeight: FontWeight.w700,
                      color: PosTheme.mutedInkOf(context),
                    ),
                  ),
                ),
            ],
          ),
          const SizedBox(height: 6),

          // Compact Month Grid
          GridView.builder(
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            itemCount: leadingBlanks + daysInMonth,
            gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
              crossAxisCount: 7,
              mainAxisExtent: 32,
              crossAxisSpacing: 2,
              mainAxisSpacing: 2,
            ),
            itemBuilder: (ctx, idx) {
              if (idx < leadingBlanks) return const SizedBox.shrink();
              final dayNum = idx - leadingBlanks + 1;
              final d = DateTime(_calMonth.year, _calMonth.month, dayNum);
              final isFuture = d.isAfter(todayDate.add(const Duration(days: 1)));
              final isStart = _sameDay(d, start);
              final isEnd = _sameDay(d, end);
              final inRange = d.isAfter(start) && d.isBefore(end);

              return InkWell(
                onTap: isFuture ? null : () => _onCalendarDayTapped(d),
                borderRadius: BorderRadius.circular(8),
                child: Container(
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    color: (isStart || isEnd)
                        ? PosTheme.accentViolet
                        : (inRange
                            ? PosTheme.accentViolet.withValues(alpha: dark ? 0.25 : 0.14)
                            : Colors.transparent),
                    borderRadius: BorderRadius.circular(8),
                    border: _sameDay(d, todayDate) && !isStart && !isEnd
                        ? Border.all(color: PosTheme.accentViolet.withValues(alpha: 0.5))
                        : null,
                  ),
                  child: Text(
                    '$dayNum',
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: (isStart || isEnd) ? FontWeight.w800 : FontWeight.w600,
                      color: isFuture
                          ? PosTheme.mutedInkOf(context).withValues(alpha: 0.35)
                          : ((isStart || isEnd) ? Colors.white : PosTheme.inkOf(context)),
                    ),
                  ),
                ),
              );
            },
          ),
          const SizedBox(height: 10),

          Row(
            mainAxisAlignment: MainAxisAlignment.end,
            children: [
              TextButton(
                onPressed: () => setState(() => _showCustomCalendar = false),
                child: const Text('Cancel', style: TextStyle(fontSize: 12)),
              ),
              const SizedBox(width: 8),
              ElevatedButton(
                onPressed: _applyInlineCalendarRange,
                style: ElevatedButton.styleFrom(
                  backgroundColor: PosTheme.accentViolet,
                  foregroundColor: Colors.white,
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                  minimumSize: const Size(0, 34),
                  visualDensity: VisualDensity.standard,
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                ),
                child: const Text('Apply Range', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
              ),
            ],
          ),
        ],
      ),
    );
  }

  bool _sameDay(DateTime a, DateTime b) =>
      a.year == b.year && a.month == b.month && a.day == b.day;

  Widget _periodChip(String key, String label) {
    final active = _preset == key;
    return InkWell(
      onTap: () => _applyPreset(key),
      borderRadius: BorderRadius.circular(999),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 7),
        decoration: BoxDecoration(
          color: active ? PosTheme.inkLight : PosTheme.surfaceOf(context),
          borderRadius: BorderRadius.circular(999),
          border: Border.all(color: active ? PosTheme.inkLight : PosTheme.borderOf(context)),
        ),
        child: Text(
          label,
          style: TextStyle(
            fontSize: 12,
            fontWeight: FontWeight.w600,
            color: active ? Colors.white : PosTheme.inkOf(context),
          ),
        ),
      ),
    );
  }

  Widget _modePill(String key, String label) {
    final active = _printMode == key;
    return InkWell(
      onTap: () => setState(() => _printMode = key),
      borderRadius: BorderRadius.circular(7),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
        decoration: BoxDecoration(
          color: active ? PosTheme.accentViolet : Colors.transparent,
          borderRadius: BorderRadius.circular(7),
        ),
        child: Text(
          label,
          style: TextStyle(
            fontSize: 11.5,
            fontWeight: FontWeight.w700,
            color: active ? Colors.white : PosTheme.mutedInkOf(context),
          ),
        ),
      ),
    );
  }
}
