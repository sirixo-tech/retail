import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../../../core/formatters.dart';
import '../../../core/models.dart';
import '../../../core/pos_modal.dart';
import '../../../core/pos_toast.dart';
import '../../../core/theme.dart';
import '../../../data/pos_api_client.dart';
import '../../../services/report_export_service.dart';
import '../../../widgets/pos_error_state.dart';
import '../pos_reports_models.dart';
import '../widgets/pos_report_charts.dart';
import '../widgets/pos_report_shell.dart';

class _PnlBuilderConfig {
  final bool grossSales;
  final bool cogs;
  final String cogsMethod; // 'avg' | 'fifo'
  final bool expenses;
  final bool payroll;
  final bool salesReturn;
  final bool purchasesReturn;
  final bool taxesCollected;

  const _PnlBuilderConfig({
    this.grossSales = true,
    this.cogs = true,
    this.cogsMethod = 'avg',
    this.expenses = true,
    this.payroll = true,
    this.salesReturn = true,
    this.purchasesReturn = false,
    this.taxesCollected = false,
  });

  _PnlBuilderConfig copyWith({
    bool? grossSales,
    bool? cogs,
    String? cogsMethod,
    bool? expenses,
    bool? payroll,
    bool? salesReturn,
    bool? purchasesReturn,
    bool? taxesCollected,
  }) =>
      _PnlBuilderConfig(
        grossSales: grossSales ?? this.grossSales,
        cogs: cogs ?? this.cogs,
        cogsMethod: cogsMethod ?? this.cogsMethod,
        expenses: expenses ?? this.expenses,
        payroll: payroll ?? this.payroll,
        salesReturn: salesReturn ?? this.salesReturn,
        purchasesReturn: purchasesReturn ?? this.purchasesReturn,
        taxesCollected: taxesCollected ?? this.taxesCollected,
      );

  Map<String, dynamic> toJson() => {
        'grossSales': grossSales,
        'cogs': cogs,
        'cogsMethod': cogsMethod,
        'expenses': expenses,
        'payroll': payroll,
        'salesReturn': salesReturn,
        'purchasesReturn': purchasesReturn,
        'taxesCollected': taxesCollected,
      };

  factory _PnlBuilderConfig.fromJson(Map<String, dynamic> j) => _PnlBuilderConfig(
        grossSales: j['grossSales'] != false,
        cogs: j['cogs'] != false,
        cogsMethod: j['cogsMethod'] == 'fifo' ? 'fifo' : 'avg',
        expenses: j['expenses'] != false,
        payroll: j['payroll'] != false,
        salesReturn: j['salesReturn'] != false,
        purchasesReturn: j['purchasesReturn'] == true,
        taxesCollected: j['taxesCollected'] == true,
      );
}

class ProfitLossReportView extends StatefulWidget {
  final PosApiClient api;
  final PosUser user;
  final PosReportFilterState filter;
  final ValueChanged<PosReportFilterState> onFilterChanged;
  final List<PosStore> locations;

  const ProfitLossReportView({
    super.key,
    required this.api,
    required this.user,
    required this.filter,
    required this.onFilterChanged,
    required this.locations,
  });

  @override
  State<ProfitLossReportView> createState() => _ProfitLossReportViewState();
}

class _ProfitLossReportViewState extends State<ProfitLossReportView> {
  static const _kPrefKey = 'selfx_pos_pnl_custom_builder_v1';

  _PnlBuilderConfig _builder = const _PnlBuilderConfig();
  bool _loading = true;
  Object? _error;
  Map<String, dynamic>? _data;

  bool get _canManageExpenses =>
      widget.user.canAny(const ['reports.manage', 'settings.manage']);

  @override
  void initState() {
    super.initState();
    _restoreBuilder();
    _load();
  }

  @override
  void didUpdateWidget(covariant ProfitLossReportView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.api != widget.api || oldWidget.filter != widget.filter) {
      _load();
    }
  }

  Future<void> _restoreBuilder() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = prefs.getString(_kPrefKey);
      if (raw != null && raw.isNotEmpty && mounted) {
        setState(() {
          _builder = _PnlBuilderConfig.fromJson(
            Map<String, dynamic>.from(jsonDecode(raw) as Map),
          );
        });
      }
    } catch (_) {}
  }

  Future<void> _saveBuilder(_PnlBuilderConfig next) async {
    setState(() => _builder = next);
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_kPrefKey, jsonEncode(next.toJson()));
    } catch (_) {}
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final dq = widget.filter.resolvedDateQuery();
      final res = await widget.api.fetchV2ProfitLoss(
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

  int _computeCustomProfit(Map<String, dynamic> s, Map<String, dynamic> add) {
    final cogsVal = _builder.cogsMethod == 'fifo'
        ? reportInt(s['cogs_fifo_paise'])
        : reportInt(s['cogs_avg_paise']);
    var total = 0;
    if (_builder.grossSales) total += reportInt(s['gross_sales_paise']);
    if (_builder.cogs) total -= cogsVal;
    if (_builder.expenses) total -= reportInt(s['expenses_paise']);
    if (_builder.payroll) total -= reportInt(s['payroll_paise']);
    if (_builder.salesReturn) total -= reportInt(s['sales_return_paise']);
    if (_builder.purchasesReturn) total += reportInt(add['purchases_return_paise']);
    if (_builder.taxesCollected) total += reportInt(add['taxes_collected_paise']);
    return total;
  }

  Future<void> _openCustomizeModal() async {
    var draft = _builder;
    final s = reportMap(_data?['summary']);
    final add = reportMap(_data?['additional_info']);

    final applied = await PosModal.show<_PnlBuilderConfig>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModal) {
          final cogsVal = draft.cogsMethod == 'fifo'
              ? reportInt(s['cogs_fifo_paise'])
              : reportInt(s['cogs_avg_paise']);
          var preview = 0;
          if (draft.grossSales) preview += reportInt(s['gross_sales_paise']);
          if (draft.cogs) preview -= cogsVal;
          if (draft.expenses) preview -= reportInt(s['expenses_paise']);
          if (draft.payroll) preview -= reportInt(s['payroll_paise']);
          if (draft.salesReturn) preview -= reportInt(s['sales_return_paise']);
          if (draft.purchasesReturn) preview += reportInt(add['purchases_return_paise']);
          if (draft.taxesCollected) preview += reportInt(add['taxes_collected_paise']);

          return PosGradientModal(
            eyebrow: 'PROFIT FORMULA BUILDER',
            title: 'Customize Profit Calculation',
            subtitle: 'Toggle revenue, COGS valuation basis & expense lines.',
            icon: Icons.tune_rounded,
            maxWidth: 500,
            maxHeight: 620,
            body: SingleChildScrollView(
              padding: const EdgeInsets.all(18),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      Text(
                        'COGS Method:',
                        style: TextStyle(
                          fontSize: 12.5,
                          fontWeight: FontWeight.w700,
                          color: PosTheme.inkOf(ctx),
                        ),
                      ),
                      ChoiceChip(
                        label: const Text('Average Cost'),
                        selected: draft.cogsMethod == 'avg',
                        onSelected: (_) => setModal(() => draft = draft.copyWith(cogsMethod: 'avg')),
                      ),
                      ChoiceChip(
                        label: const Text('FIFO'),
                        selected: draft.cogsMethod == 'fifo',
                        onSelected: (_) => setModal(() => draft = draft.copyWith(cogsMethod: 'fifo')),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  _toggleRow(ctx, '+ Gross Sales (excl. GST)', reportInt(s['gross_sales_paise']), draft.grossSales, (v) => setModal(() => draft = draft.copyWith(grossSales: v))),
                  _toggleRow(ctx, '− Cost of Goods Sold', cogsVal, draft.cogs, (v) => setModal(() => draft = draft.copyWith(cogs: v))),
                  _toggleRow(ctx, '− Operating Expenses', reportInt(s['expenses_paise']), draft.expenses, (v) => setModal(() => draft = draft.copyWith(expenses: v))),
                  _toggleRow(ctx, '− Payroll', reportInt(s['payroll_paise']), draft.payroll, (v) => setModal(() => draft = draft.copyWith(payroll: v))),
                  _toggleRow(ctx, '− Sales Return', reportInt(s['sales_return_paise']), draft.salesReturn, (v) => setModal(() => draft = draft.copyWith(salesReturn: v))),
                  _toggleRow(ctx, '+ Purchases Return', reportInt(add['purchases_return_paise']), draft.purchasesReturn, (v) => setModal(() => draft = draft.copyWith(purchasesReturn: v))),
                  _toggleRow(ctx, '+ Taxes Collected (tax-incl. view)', reportInt(add['taxes_collected_paise']), draft.taxesCollected, (v) => setModal(() => draft = draft.copyWith(taxesCollected: v))),
                  const Divider(height: 22),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      const Text('Custom Profit Preview', style: TextStyle(fontWeight: FontWeight.w800)),
                      Text(
                        PosFormat.inr(preview),
                        style: TextStyle(
                          fontSize: 16,
                          fontWeight: FontWeight.w900,
                          color: preview >= 0 ? PosTheme.emerald : PosTheme.rose,
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
            footer: Wrap(
              spacing: 8,
              runSpacing: 8,
              alignment: WrapAlignment.spaceBetween,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                TextButton(
                  onPressed: () => setModal(() => draft = const _PnlBuilderConfig()),
                  child: const Text('Reset Default'),
                ),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    TextButton(
                      onPressed: () => Navigator.of(ctx).pop(),
                      child: const Text('Cancel'),
                    ),
                    ElevatedButton(
                      onPressed: () => Navigator.of(ctx).pop(draft),
                      child: const Text('Apply Formula'),
                    ),
                  ],
                ),
              ],
            ),
          );
        },
      ),
    );

    if (applied != null) {
      await _saveBuilder(applied);
    }
  }

  Widget _toggleRow(
    BuildContext ctx,
    String label,
    int paise,
    bool value,
    ValueChanged<bool> onChanged,
  ) {
    return CheckboxListTile(
      dense: true,
      contentPadding: EdgeInsets.zero,
      controlAffinity: ListTileControlAffinity.leading,
      title: Text(label, style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
      secondary: Text(
        PosFormat.inr(paise),
        style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: PosTheme.inkOf(ctx)),
      ),
      value: value,
      onChanged: (v) => onChanged(v ?? false),
    );
  }

  Future<void> _openRecordExpenseModal() async {
    List<Map<String, dynamic>> categories = const [];
    try {
      categories = await widget.api.fetchExpenseCategories();
    } catch (e) {
      PosToast.error(humanizePosError(e));
      return;
    }
    if (!mounted) return;
    if (categories.isEmpty) {
      PosToast.warning('No expense categories configured yet. Add one in Web Console → Expenses.');
      return;
    }

    String categoryId = reportStr(categories.first['id'], fallback: '');
    String paymentMode = 'cash';
    DateTime expenseDate = DateTime.now();
    final amountCtrl = TextEditingController();
    final notesCtrl = TextEditingController();
    var saving = false;
    String? err;

    try {
      final saved = await PosModal.show<bool>(
        context: context,
        builder: (ctx) => StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'OPERATING EXPENSE',
            title: 'Record Operating Expense',
            subtitle: 'Immediately feeds Profit & Loss and Cash Flow.',
            icon: Icons.receipt_long_rounded,
            maxWidth: 460,
            maxHeight: 540,
            onClose: saving ? null : () => Navigator.of(ctx).pop(false),
            body: SingleChildScrollView(
              padding: const EdgeInsets.all(18),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  DropdownButtonFormField<String>(
                    initialValue: categories.any((c) => c['id']?.toString() == categoryId)
                        ? categoryId
                        : categories.first['id']?.toString(),
                    isExpanded: true,
                    dropdownColor: PosTheme.surfaceOf(ctx),
                    borderRadius: BorderRadius.circular(12),
                    decoration: const InputDecoration(labelText: 'Expense Category *'),
                    items: categories
                        .map(
                          (c) => DropdownMenuItem<String>(
                            value: c['id']?.toString() ?? '',
                            child: Text(reportStr(c['name'])),
                          ),
                        )
                        .toList(),
                    onChanged: (v) => setModal(() => categoryId = v ?? categoryId),
                  ),
                  const SizedBox(height: 12),
                  LayoutBuilder(
                    builder: (c, box) {
                      final amountField = TextField(
                        controller: amountCtrl,
                        keyboardType: const TextInputType.numberWithOptions(decimal: true),
                        decoration: const InputDecoration(
                          labelText: 'Amount (₹) *',
                          prefixText: '₹ ',
                        ),
                      );
                      final modeField = DropdownButtonFormField<String>(
                        initialValue: paymentMode,
                        dropdownColor: PosTheme.surfaceOf(ctx),
                        borderRadius: BorderRadius.circular(12),
                        decoration: const InputDecoration(labelText: 'Payment Mode'),
                        items: const [
                          DropdownMenuItem(value: 'cash', child: Text('Cash')),
                          DropdownMenuItem(value: 'upi', child: Text('UPI')),
                          DropdownMenuItem(value: 'bank_transfer', child: Text('Bank Transfer')),
                          DropdownMenuItem(value: 'card', child: Text('Card')),
                          DropdownMenuItem(value: 'cheque', child: Text('Cheque')),
                        ],
                        onChanged: (v) => setModal(() => paymentMode = v ?? 'cash'),
                      );
                      if (box.maxWidth < 380) {
                        return Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            amountField,
                            const SizedBox(height: 10),
                            modeField,
                          ],
                        );
                      }
                      return Row(
                        children: [
                          Expanded(child: amountField),
                          const SizedBox(width: 10),
                          Expanded(child: modeField),
                        ],
                      );
                    },
                  ),
                  const SizedBox(height: 12),
                  InkWell(
                    onTap: () async {
                      final picked = await showDatePicker(
                        context: ctx,
                        initialDate: expenseDate,
                        firstDate: DateTime(2020),
                        lastDate: DateTime.now().add(const Duration(days: 365)),
                      );
                      if (picked != null) setModal(() => expenseDate = picked);
                    },
                    borderRadius: BorderRadius.circular(12),
                    child: InputDecorator(
                      decoration: const InputDecoration(
                        labelText: 'Expense Date *',
                        suffixIcon: Icon(Icons.calendar_today_outlined, size: 17),
                      ),
                      child: Text(DateFormat('dd MMM yyyy').format(expenseDate)),
                    ),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: notesCtrl,
                    maxLines: 2,
                    decoration: const InputDecoration(
                      labelText: 'Notes',
                      hintText: 'Rent, electricity bill, maintenance...',
                    ),
                  ),
                  if (err != null) ...[
                    const SizedBox(height: 12),
                    PosErrorBanner(message: err!),
                  ],
                ],
              ),
            ),
            footer: Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                TextButton(
                  onPressed: saving ? null : () => Navigator.of(ctx).pop(false),
                  child: const Text('Cancel'),
                ),
                const SizedBox(width: 8),
                ElevatedButton.icon(
                  onPressed: saving
                      ? null
                      : () async {
                          final rupees = double.tryParse(amountCtrl.text.trim()) ?? 0;
                          final paise = (rupees * 100).round();
                          if (paise <= 0 || categoryId.isEmpty) {
                            setModal(() => err = 'Enter a valid expense amount greater than ₹0.');
                            return;
                          }
                          setModal(() {
                            saving = true;
                            err = null;
                          });
                          try {
                            await widget.api.createExpense({
                              'expense_category_id': categoryId,
                              'store_id': widget.filter.storeId == 'ALL' ? null : widget.filter.storeId,
                              'amount_paise': paise,
                              'payment_mode': paymentMode,
                              'expense_date': DateFormat('yyyy-MM-dd').format(expenseDate),
                              'notes': notesCtrl.text.trim(),
                            });
                            if (ctx.mounted) Navigator.of(ctx).pop(true);
                          } catch (e) {
                            if (ctx.mounted) {
                              setModal(() {
                                saving = false;
                                err = humanizePosError(e);
                              });
                            }
                          }
                        },
                  icon: saving
                      ? const SizedBox(
                          width: 14,
                          height: 14,
                          child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                        )
                      : const Icon(Icons.check_rounded, size: 16),
                  label: Text(saving ? 'Saving...' : 'Save Expense'),
                ),
              ],
            ),
          ),
        ),
      );
      if (saved == true) {
        PosToast.success('Operating expense recorded.');
        await _load();
      }
    } finally {
      amountCtrl.dispose();
      notesCtrl.dispose();
    }
  }

  ReportExportBundle? _buildExport() {
    final d = _data;
    if (d == null) return null;
    final s = reportMap(d['summary']);
    final add = reportMap(d['additional_info']);
    final cf = reportMap(d['cash_flow_summary']);
    final expenses = reportMapList(d['expenses_by_category']);
    final docs = reportMapList(d['documents']);
    final cogsVal = _builder.cogsMethod == 'fifo'
        ? reportInt(s['cogs_fifo_paise'])
        : reportInt(s['cogs_avg_paise']);
    final customProfit = _computeCustomProfit(s, add);
    final methodLabel = _builder.cogsMethod == 'fifo' ? 'FIFO' : 'Average Cost';

    return ReportExportBundle(
      title: 'Profit and Loss Statement',
      slug: 'profit-and-loss',
      dateRangeLabel: widget.filter.displayRangeLabel,
      filterSummary: ['COGS Valuation: $methodLabel'],
      kpis: [
        ReportExportKpi(label: 'Custom Profit ($methodLabel)', value: PosFormat.inr(customProfit)),
        ReportExportKpi(label: 'Net Profit (FIFO)', value: PosFormat.inr(reportInt(s['net_profit_fifo_paise']))),
        ReportExportKpi(label: 'Net Profit (Average Cost)', value: PosFormat.inr(reportInt(s['net_profit_avg_paise']))),
        ReportExportKpi(label: 'Net Revenue', value: PosFormat.inr(reportInt(s['net_revenue_paise']))),
      ],
      sections: [
        ReportExportSection(
          heading: 'Income Statement',
          headers: ['Line Item', 'Amount'],
          rows: [
            ['Gross Sales (excl. GST)', PosFormat.inr(reportInt(s['gross_sales_paise']))],
            ['Sales Return', PosFormat.inr(-reportInt(s['sales_return_paise']))],
            ['Net Revenue', PosFormat.inr(reportInt(s['net_revenue_paise']))],
            ['COGS ($methodLabel)', PosFormat.inr(-cogsVal)],
            ['Gross Profit', PosFormat.inr(reportInt(s['net_revenue_paise']) - cogsVal)],
            ...expenses.map((e) => ['Expense — ${reportStr(e['category'])}', PosFormat.inr(-reportInt(e['amount_paise']))]),
            ['Total Operating Expenses', PosFormat.inr(-reportInt(s['expenses_paise']))],
            ['Payroll', PosFormat.inr(-reportInt(s['payroll_paise']))],
            ['Net Profit (FIFO)', PosFormat.inr(reportInt(s['net_profit_fifo_paise']))],
            ['Net Profit (Average Cost)', PosFormat.inr(reportInt(s['net_profit_avg_paise']))],
          ],
        ),
        ReportExportSection(
          heading: 'Documents Mix',
          headers: ['Document Type', 'Count', 'Amount'],
          rows: docs
              .map((doc) => [
                    reportStr(doc['label']),
                    '${reportInt(doc['count'])}',
                    PosFormat.inr(reportInt(doc['amount_paise'])),
                  ])
              .toList(),
        ),
        ReportExportSection(
          heading: 'Cash Flow Snapshot',
          headers: ['Metric', 'Amount'],
          rows: [
            ['Net Revenue', PosFormat.inr(reportInt(cf['revenue_paise']))],
            ['Payments Received', PosFormat.inr(reportInt(cf['payments_received_paise']))],
            ['Payments Sent', PosFormat.inr(reportInt(cf['payments_sent_paise']))],
            ['Operating Expenses', PosFormat.inr(reportInt(cf['expenses_paise']))],
            ['Payroll', PosFormat.inr(reportInt(cf['payroll_paise']))],
          ],
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final s = reportMap(_data?['summary']);
    final add = reportMap(_data?['additional_info']);
    final cf = reportMap(_data?['cash_flow_summary']);
    final expenses = reportMapList(_data?['expenses_by_category']);
    final docs = reportMapList(_data?['documents']);
    final customProfit = _computeCustomProfit(s, add);
    final fifoProfit = reportInt(s['net_profit_fifo_paise']);
    final avgProfit = reportInt(s['net_profit_avg_paise']);
    final cogsVal = _builder.cogsMethod == 'fifo'
        ? reportInt(s['cogs_fifo_paise'])
        : reportInt(s['cogs_avg_paise']);
    final activeNetProfit = _builder.cogsMethod == 'fifo' ? fifoProfit : avgProfit;
    final activeNetMargin = _builder.cogsMethod == 'fifo'
        ? reportDouble(s['net_margin_fifo_pct'])
        : reportDouble(s['net_margin_avg_pct']);
    final methodLabel = _builder.cogsMethod == 'fifo' ? 'FIFO' : 'Average Cost';

    return PosReportShell(
      title: 'Profit & Loss',
      breadcrumb: 'Profit & Loss',
      slug: 'profit-and-loss',
      loading: _loading,
      error: _error,
      onRefresh: _load,
      filter: widget.filter,
      onFilterChanged: widget.onFilterChanged,
      locations: widget.locations,
      buildExportBundle: _buildExport,
      extraActions: [
        OutlinedButton.icon(
          key: const ValueKey('pnl-customize-btn'),
          onPressed: _openCustomizeModal,
          icon: const Icon(Icons.tune_rounded, size: 16),
          label: const Text('Customize Profit', style: TextStyle(fontSize: 12.5)),
        ),
        if (_canManageExpenses)
          ElevatedButton.icon(
            key: const ValueKey('pnl-record-expense-btn'),
            onPressed: _openRecordExpenseModal,
            icon: const Icon(Icons.add_rounded, size: 16),
            label: const Text('Record Expense', style: TextStyle(fontSize: 12.5)),
          ),
      ],
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // 3 Hero Gradient Cards
          LayoutBuilder(
            builder: (ctx, box) {
              final cols = box.maxWidth >= 820 ? 3 : 1;
              final cards = [
                _heroCard(
                  title: 'Custom Profit',
                  value: PosFormat.inr(customProfit),
                  subtitle: 'Customizable formula ($methodLabel)',
                  icon: Icons.tune_rounded,
                  colors: const [Color(0xFF5B21B6), Color(0xFF7C3AED)],
                ),
                _heroCard(
                  title: 'Net Profit (FIFO)',
                  value: PosFormat.inr(fifoProfit),
                  subtitle: 'FIFO · Margin ${reportDouble(s['net_margin_fifo_pct'])}%',
                  icon: fifoProfit >= 0 ? Icons.trending_up_rounded : Icons.trending_down_rounded,
                  colors: fifoProfit >= 0
                      ? const [Color(0xFF059669), Color(0xFF14B8A6)]
                      : const [Color(0xFFE11D48), Color(0xFFF97316)],
                ),
                _heroCard(
                  title: 'Net Profit (Average Cost)',
                  value: PosFormat.inr(avgProfit),
                  subtitle: 'AVG COST · Margin ${reportDouble(s['net_margin_avg_pct'])}%',
                  icon: avgProfit >= 0 ? Icons.trending_up_rounded : Icons.trending_down_rounded,
                  colors: avgProfit >= 0
                      ? const [Color(0xFF4F46E5), Color(0xFF2563EB)]
                      : const [Color(0xFFEA580C), Color(0xFFDC2626)],
                ),
              ];
              if (cols == 3) {
                return Row(
                  children: [
                    for (var i = 0; i < cards.length; i++) ...[
                      if (i > 0) const SizedBox(width: 12),
                      Expanded(child: cards[i]),
                    ],
                  ],
                );
              }
              return Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  for (var i = 0; i < cards.length; i++) ...[
                    if (i > 0) const SizedBox(height: 10),
                    cards[i],
                  ],
                ],
              );
            },
          ),
          const SizedBox(height: 14),

          // Income Statement
          Container(
            padding: const EdgeInsets.all(18),
            decoration: BoxDecoration(
              color: PosTheme.surfaceOf(context),
              borderRadius: BorderRadius.circular(18),
              border: Border.all(color: PosTheme.borderOf(context)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  'INCOME STATEMENT ($methodLabel)',
                  style: TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w800,
                    letterSpacing: 0.8,
                    color: PosTheme.mutedInkOf(context),
                  ),
                ),
                const SizedBox(height: 10),
                _stmtRow(context, 'Gross Sales (${reportInt(s['sales_count'])} bills)', PosFormat.inr(reportInt(s['gross_sales_paise']))),
                _stmtRow(context, 'Sales Return (${reportInt(s['sales_return_count'])})', '− ${PosFormat.inr(reportInt(s['sales_return_paise']))}', valueColor: PosTheme.rose),
                const Divider(height: 14),
                _stmtRow(context, 'Net Revenue', PosFormat.inr(reportInt(s['net_revenue_paise'])), bold: true),
                const SizedBox(height: 6),
                _stmtRow(context, 'Cost of Goods Sold ($methodLabel)', '− ${PosFormat.inr(cogsVal)}', valueColor: PosTheme.rose),
                const Divider(height: 14),
                _stmtRow(
                  context,
                  'Gross Profit (${_builder.cogsMethod == 'fifo' ? reportDouble(s['gross_margin_fifo_pct']) : reportDouble(s['gross_margin_avg_pct'])}%)',
                  PosFormat.inr(reportInt(s['net_revenue_paise']) - cogsVal),
                  bold: true,
                  valueColor: PosTheme.emerald,
                ),
                const SizedBox(height: 10),
                Text(
                  'OPERATING EXPENSES',
                  style: TextStyle(fontSize: 10.5, fontWeight: FontWeight.w800, color: PosTheme.mutedInkOf(context)),
                ),
                for (final e in expenses)
                  _stmtRow(
                    context,
                    '  ${reportStr(e['category'])}',
                    '− ${PosFormat.inr(reportInt(e['amount_paise']))}',
                    valueColor: PosTheme.rose,
                  ),
                const Divider(height: 12),
                _stmtRow(context, 'Total Operating Expenses', '− ${PosFormat.inr(reportInt(s['expenses_paise']))}', bold: true, valueColor: PosTheme.rose),
                _stmtRow(context, 'Payroll', '− ${PosFormat.inr(reportInt(s['payroll_paise']))}', bold: true, valueColor: PosTheme.rose),
                const SizedBox(height: 10),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
                  decoration: BoxDecoration(
                    color: activeNetProfit >= 0 ? PosTheme.emeraldBgOf(context) : PosTheme.roseBgOf(context),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(
                      color: activeNetProfit >= 0 ? PosTheme.emeraldBorderOf(context) : PosTheme.roseBorderOf(context),
                    ),
                  ),
                  child: Row(
                    children: [
                      Expanded(
                        child: Text(
                          'Net Profit ($methodLabel · $activeNetMargin%)',
                          style: TextStyle(
                            fontSize: 13.5,
                            fontWeight: FontWeight.w800,
                            color: activeNetProfit >= 0 ? PosTheme.emerald : PosTheme.rose,
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      Text(
                        PosFormat.inr(activeNetProfit),
                        style: TextStyle(
                          fontSize: 15,
                          fontWeight: FontWeight.w900,
                          color: activeNetProfit >= 0 ? PosTheme.emerald : PosTheme.rose,
                        ),
                      ),
                    ],
                  ),
                ),
                const Divider(height: 22),
                Text(
                  'ADDITIONAL TAX & COMMERCIAL INFO',
                  style: TextStyle(fontSize: 10.5, fontWeight: FontWeight.w800, color: PosTheme.mutedInkOf(context)),
                ),
                const SizedBox(height: 6),
                _stmtRow(context, 'Taxes Collected (Sales)', PosFormat.inr(reportInt(add['taxes_collected_paise']))),
                _stmtRow(context, 'Taxes Paid (Purchases)', PosFormat.inr(reportInt(add['taxes_paid_purchases_paise']))),
                _stmtRow(context, 'Discounts Given (Sales)', PosFormat.inr(reportInt(add['discounts_given_paise']))),
                _stmtRow(context, 'Discounts Received (Purchases)', PosFormat.inr(reportInt(add['discounts_received_paise']))),
                _stmtRow(context, 'Shipping Paid (Purchases)', PosFormat.inr(reportInt(add['shipping_paid_paise']))),
                _stmtRow(context, 'Purchases Return', PosFormat.inr(reportInt(add['purchases_return_paise']))),
              ],
            ),
          ),
          const SizedBox(height: 14),

          PosReportTwoCol(
            left: PosDonutChart(
              title: 'Documents Mix',
              items: docs
                  .map(
                    (d) => PosChartItem(
                      label: '${reportStr(d['label'])} (${reportInt(d['count'])})',
                      value: reportDouble(d['amount_paise']),
                    ),
                  )
                  .toList(),
            ),
            right: PosBarChart(
              title: 'Expenses by Category',
              horizontal: true,
              items: expenses
                  .map(
                    (e) => PosChartItem(
                      label: reportStr(e['category']),
                      value: reportDouble(e['amount_paise']),
                    ),
                  )
                  .toList(),
            ),
          ),
          const SizedBox(height: 14),

          // Cash Flow Snapshot
          PosKpiGrid(
            tiles: [
              PosKpiTile(label: 'Net Revenue', value: PosFormat.inr(reportInt(cf['revenue_paise'])), icon: Icons.trending_up_rounded, tone: PosKpiTone.violet),
              PosKpiTile(label: 'Payments Received', value: PosFormat.inr(reportInt(cf['payments_received_paise'])), icon: Icons.south_west_rounded, tone: PosKpiTone.emerald),
              PosKpiTile(label: 'Payments Sent', value: PosFormat.inr(reportInt(cf['payments_sent_paise'])), icon: Icons.north_east_rounded, tone: PosKpiTone.rose),
              PosKpiTile(label: 'Operating Expenses', value: PosFormat.inr(reportInt(cf['expenses_paise'])), icon: Icons.receipt_outlined, tone: PosKpiTone.amber),
              PosKpiTile(label: 'Payroll', value: PosFormat.inr(reportInt(cf['payroll_paise'])), icon: Icons.groups_outlined, tone: PosKpiTone.sky),
            ],
          ),
        ],
      ),
    );
  }

  Widget _heroCard({
    required String title,
    required String value,
    required String subtitle,
    required IconData icon,
    required List<Color> colors,
  }) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        gradient: LinearGradient(colors: colors),
        borderRadius: BorderRadius.circular(18),
      ),
      child: Row(
        children: [
          Container(
            width: 44,
            height: 44,
            decoration: BoxDecoration(
              color: Colors.white.withValues(alpha: 0.18),
              borderRadius: BorderRadius.circular(13),
            ),
            child: Icon(icon, color: Colors.white, size: 22),
          ),
          const SizedBox(width: 13),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title, style: TextStyle(color: Colors.white.withValues(alpha: 0.85), fontSize: 12, fontWeight: FontWeight.w600)),
                const SizedBox(height: 2),
                Text(value, style: const TextStyle(color: Colors.white, fontSize: 21, fontWeight: FontWeight.w900)),
                const SizedBox(height: 2),
                Text(subtitle, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(color: Colors.white.withValues(alpha: 0.8), fontSize: 11, fontWeight: FontWeight.w600)),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _stmtRow(
    BuildContext context,
    String label,
    String value, {
    bool bold = false,
    Color? valueColor,
  }) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        children: [
          Expanded(
            child: Text(
              label,
              style: TextStyle(
                fontSize: bold ? 13 : 12.2,
                fontWeight: bold ? FontWeight.w800 : FontWeight.w500,
                color: PosTheme.inkOf(context),
              ),
            ),
          ),
          Text(
            value,
            style: TextStyle(
              fontSize: bold ? 13 : 12.2,
              fontWeight: bold ? FontWeight.w900 : FontWeight.w700,
              color: valueColor ?? PosTheme.inkOf(context),
            ),
          ),
        ],
      ),
    );
  }
}
