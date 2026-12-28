import 'package:flutter/material.dart';
import '../../../core/models.dart';
import '../../../core/pos_toast.dart';
import '../../../core/theme.dart';
import '../../../data/pos_api_client.dart';
import '../../../widgets/pos_error_state.dart';
import '../pos_reports_models.dart';
import '../widgets/pos_report_shell.dart';

/// Report Settings & Scheduled Reports:
/// - Analytics & Valuation preferences (`PATCH /reports/settings`)
/// - Print layout preferences
/// - Scheduled Email/WhatsApp Report Digests CRUD + Test Send (`/reports/schedules`)
class ReportSettingsView extends StatefulWidget {
  final PosApiClient api;
  final PosUser user;

  const ReportSettingsView({
    super.key,
    required this.api,
    required this.user,
  });

  @override
  State<ReportSettingsView> createState() => _ReportSettingsViewState();
}

class _ReportSettingsViewState extends State<ReportSettingsView> {
  bool _loading = true;
  bool _saving = false;
  bool _creatingSchedule = false;
  Object? _error;

  // Settings form state
  String _defaultRange = '30d';
  String _defaultExportFormat = 'csv';
  String _costValuationMethod = 'weighted_average';
  final TextEditingController _deadStockDaysCtrl = TextEditingController(text: '60');
  final TextEditingController _agingBucketsCtrl = TextEditingController(text: '30,60,90');
  bool _includeTaxBreakdown = true;
  bool _includeCancelledOrders = false;
  bool _includeZeroStock = false;

  String _paperSize = 'A4';
  String _orientation = 'auto';
  String _margins = 'normal';
  String _density = 'comfortable';
  final TextEditingController _footerNoteCtrl = TextEditingController();
  bool _showLogo = true;
  bool _showGstin = true;
  bool _showFilters = true;
  bool _repeatHeaders = true;
  bool _showSignatory = false;

  // Schedules
  List<Map<String, dynamic>> _schedules = const [];
  final TextEditingController _schedEmailCtrl = TextEditingController();
  String _schedFrequency = 'weekly';
  String _schedReportType = 'sales_summary';

  bool get _canManage =>
      widget.user.isOwner ||
      widget.user.permissions.contains('*') ||
      widget.user.canAny(const ['reports.manage', 'settings.manage']);

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant ReportSettingsView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.api != widget.api) {
      _load();
    }
  }

  @override
  void dispose() {
    _deadStockDaysCtrl.dispose();
    _agingBucketsCtrl.dispose();
    _footerNoteCtrl.dispose();
    _schedEmailCtrl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final results = await Future.wait<dynamic>([
        widget.api.fetchReportSettings(),
        widget.api.fetchReportSchedules().catchError((_) => <Map<String, dynamic>>[]),
      ]);
      if (!mounted) return;
      final s = results[0] as Map<String, dynamic>;
      final sched = results[1] as List<Map<String, dynamic>>;
      setState(() {
        _defaultRange = _validChoice(
          reportStr(s['default_range'], fallback: '30d'),
          const ['today', '7d', '30d', '90d', 'mtd', 'ytd'],
          '30d',
        );
        _defaultExportFormat = _validChoice(
          reportStr(s['default_export_format'], fallback: 'csv'),
          const ['csv', 'xlsx', 'pdf', 'json'],
          'csv',
        );
        _costValuationMethod = _validChoice(
          reportStr(s['cost_valuation_method'], fallback: 'weighted_average'),
          const ['weighted_average', 'fifo'],
          'weighted_average',
        );
        _deadStockDaysCtrl.text = '${reportInt(s['dead_stock_days']) > 0 ? reportInt(s['dead_stock_days']) : 60}';
        _agingBucketsCtrl.text = reportStr(s['aging_buckets'], fallback: '30,60,90');
        _includeTaxBreakdown = s['include_tax_breakdown'] != false;
        _includeCancelledOrders = s['include_cancelled_orders'] == true;
        _includeZeroStock = s['include_zero_stock'] == true;

        _paperSize = _validChoice(
          reportStr(s['print_paper_size'], fallback: 'A4'),
          const ['A4', 'Letter', 'Legal'],
          'A4',
        );
        _orientation = _validChoice(
          reportStr(s['print_orientation'], fallback: 'auto'),
          const ['auto', 'portrait', 'landscape'],
          'auto',
        );
        _margins = _validChoice(
          reportStr(s['print_margins'], fallback: 'normal'),
          const ['compact', 'normal', 'wide'],
          'normal',
        );
        _density = _validChoice(
          reportStr(s['print_density'], fallback: 'comfortable'),
          const ['comfortable', 'compact'],
          'comfortable',
        );
        _footerNoteCtrl.text = reportStr(s['print_footer_note'], fallback: '');
        _showLogo = s['print_show_logo'] != false;
        _showGstin = s['print_show_gstin'] != false;
        _showFilters = s['print_show_filters'] != false;
        _repeatHeaders = s['print_repeat_headers'] != false;
        _showSignatory = s['print_show_signatory'] == true;

        _schedules = sched;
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

  String _validChoice(String val, List<String> allowed, String fallback) =>
      allowed.contains(val) ? val : fallback;

  Future<void> _saveSettings() async {
    if (!_canManage || _saving) return;
    setState(() => _saving = true);
    try {
      await widget.api.updateReportSettings({
        'default_range': _defaultRange,
        'default_export_format': _defaultExportFormat,
        'cost_valuation_method': _costValuationMethod,
        'dead_stock_days': int.tryParse(_deadStockDaysCtrl.text.trim()) ?? 60,
        'aging_buckets': _agingBucketsCtrl.text.trim().isEmpty
            ? '30,60,90'
            : _agingBucketsCtrl.text.trim(),
        'include_tax_breakdown': _includeTaxBreakdown,
        'include_cancelled_orders': _includeCancelledOrders,
        'include_zero_stock': _includeZeroStock,
        'print_paper_size': _paperSize,
        'print_orientation': _orientation,
        'print_margins': _margins,
        'print_density': _density,
        'print_footer_note': _footerNoteCtrl.text.trim(),
        'print_show_logo': _showLogo,
        'print_show_gstin': _showGstin,
        'print_show_filters': _showFilters,
        'print_repeat_headers': _repeatHeaders,
        'print_show_signatory': _showSignatory,
      });
      PosToast.success('Report & print preferences saved.');
    } catch (e) {
      PosToast.error(humanizePosError(e));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _createSchedule() async {
    final email = _schedEmailCtrl.text.trim();
    if (email.isEmpty || !email.contains('@')) {
      PosToast.warning('Enter a valid recipient email address.');
      return;
    }
    setState(() => _creatingSchedule = true);
    try {
      await widget.api.createReportSchedule({
        'email': email,
        'frequency': _schedFrequency,
        'report_type': _schedReportType,
      });
      _schedEmailCtrl.clear();
      final next = await widget.api.fetchReportSchedules();
      if (!mounted) return;
      setState(() {
        _schedules = next;
        _creatingSchedule = false;
      });
      PosToast.success('Scheduled report created.');
    } catch (e) {
      if (!mounted) return;
      setState(() => _creatingSchedule = false);
      PosToast.error(humanizePosError(e));
    }
  }

  Future<void> _testSchedule(String id) async {
    try {
      await widget.api.testReportSchedule(id);
      PosToast.success('Test digest queued to recipient.');
    } catch (e) {
      PosToast.error(humanizePosError(e));
    }
  }

  Future<void> _deleteSchedule(String id) async {
    try {
      await widget.api.deleteReportSchedule(id);
      if (!mounted) return;
      setState(() => _schedules = _schedules.where((s) => s['id']?.toString() != id).toList());
      PosToast.success('Scheduled report deleted.');
    } catch (e) {
      PosToast.error(humanizePosError(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    return SingleChildScrollView(
      key: const ValueKey('report-settings-view'),
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // Header
          Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: PosTheme.surfaceOf(context),
              borderRadius: BorderRadius.circular(18),
              border: Border.all(color: PosTheme.borderOf(context)),
            ),
            child: Wrap(
              spacing: 12,
              runSpacing: 10,
              alignment: WrapAlignment.spaceBetween,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Reports / Configuration',
                      style: TextStyle(
                        fontSize: 11.5,
                        fontWeight: FontWeight.w600,
                        color: PosTheme.mutedInkOf(context),
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      'Report Settings & Scheduled Digests',
                      style: TextStyle(
                        fontSize: 18.5,
                        fontWeight: FontWeight.w900,
                        color: PosTheme.inkOf(context),
                      ),
                    ),
                  ],
                ),
                Wrap(
                  spacing: 8,
                  children: [
                    OutlinedButton.icon(
                      onPressed: _loading ? null : _load,
                      icon: const Icon(Icons.refresh_rounded, size: 16),
                      label: const Text('Reload'),
                    ),
                    if (_canManage)
                      ElevatedButton.icon(
                        key: const ValueKey('save-report-settings-btn'),
                        onPressed: _saving ? null : _saveSettings,
                        icon: _saving
                            ? const SizedBox(
                                width: 14,
                                height: 14,
                                child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                              )
                            : const Icon(Icons.save_outlined, size: 16),
                        label: const Text('Save Settings'),
                      ),
                  ],
                ),
              ],
            ),
          ),

          const SizedBox(height: 16),

          if (_error != null)
            PosErrorState(error: _error, onRetry: _load)
          else if (_loading)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 48),
              child: Center(child: CircularProgressIndicator()),
            )
          else ...[
            if (!_canManage) ...[
              const PosErrorBanner(
                message: 'Read-only view. Updating valuation defaults or schedules requires reports.manage or settings.manage.',
                tone: PosErrorTone.permission,
              ),
              const SizedBox(height: 14),
            ],
            PosReportTwoCol(
              left: _buildAnalyticsPrefsCard(context),
              right: _buildPrintLayoutCard(context),
            ),
            const SizedBox(height: 16),
            _buildSchedulesCard(context),
          ],
        ],
      ),
    );
  }

  Widget _buildAnalyticsPrefsCard(BuildContext context) {
    return Container(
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
            'Analytics & Cost Valuation Defaults',
            style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w800, color: PosTheme.inkOf(context)),
          ),
          const SizedBox(height: 12),
          Wrap(
            spacing: 10,
            runSpacing: 10,
            children: [
              _labeledDropdown(
                context,
                'Default Range',
                _defaultRange,
                const [
                  DropdownMenuItem(value: 'today', child: Text('Today')),
                  DropdownMenuItem(value: '7d', child: Text('7 Days')),
                  DropdownMenuItem(value: '30d', child: Text('30 Days')),
                  DropdownMenuItem(value: '90d', child: Text('90 Days')),
                  DropdownMenuItem(value: 'mtd', child: Text('Month to Date')),
                  DropdownMenuItem(value: 'ytd', child: Text('Year to Date')),
                ],
                _canManage ? (v) => setState(() => _defaultRange = v!) : null,
              ),
              _labeledDropdown(
                context,
                'Cost Valuation',
                _costValuationMethod,
                const [
                  DropdownMenuItem(value: 'weighted_average', child: Text('Weighted Average (WAC)')),
                  DropdownMenuItem(value: 'fifo', child: Text('FIFO (Batch Cost)')),
                ],
                _canManage ? (v) => setState(() => _costValuationMethod = v!) : null,
              ),
              _labeledDropdown(
                context,
                'Default Export',
                _defaultExportFormat,
                const [
                  DropdownMenuItem(value: 'csv', child: Text('CSV')),
                  DropdownMenuItem(value: 'xlsx', child: Text('Excel')),
                  DropdownMenuItem(value: 'pdf', child: Text('PDF')),
                  DropdownMenuItem(value: 'json', child: Text('JSON')),
                ],
                _canManage ? (v) => setState(() => _defaultExportFormat = v!) : null,
              ),
            ],
          ),
          const SizedBox(height: 12),
          LayoutBuilder(
            builder: (ctx, box) {
              final deadField = TextField(
                controller: _deadStockDaysCtrl,
                enabled: _canManage,
                keyboardType: TextInputType.number,
                decoration: const InputDecoration(labelText: 'Dead Stock Threshold (Days)'),
              );
              final agingField = TextField(
                controller: _agingBucketsCtrl,
                enabled: _canManage,
                decoration: const InputDecoration(labelText: 'Aging Buckets (Days)'),
              );
              if (box.maxWidth < 460) {
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    deadField,
                    const SizedBox(height: 10),
                    agingField,
                  ],
                );
              }
              return Row(
                children: [
                  Expanded(child: deadField),
                  const SizedBox(width: 10),
                  Expanded(child: agingField),
                ],
              );
            },
          ),
          const SizedBox(height: 8),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Include GST tax breakdown columns', style: TextStyle(fontSize: 12.5)),
            value: _includeTaxBreakdown,
            onChanged: _canManage ? (v) => setState(() => _includeTaxBreakdown = v) : null,
          ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Include cancelled / voided bills', style: TextStyle(fontSize: 12.5)),
            value: _includeCancelledOrders,
            onChanged: _canManage ? (v) => setState(() => _includeCancelledOrders = v) : null,
          ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Include zero-stock items in ledgers', style: TextStyle(fontSize: 12.5)),
            value: _includeZeroStock,
            onChanged: _canManage ? (v) => setState(() => _includeZeroStock = v) : null,
          ),
        ],
      ),
    );
  }

  Widget _buildPrintLayoutCard(BuildContext context) {
    return Container(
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
            'Print & PDF Export Layout',
            style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w800, color: PosTheme.inkOf(context)),
          ),
          const SizedBox(height: 12),
          Wrap(
            spacing: 10,
            runSpacing: 10,
            children: [
              _labeledDropdown(
                context,
                'Paper Size',
                _paperSize,
                const [
                  DropdownMenuItem(value: 'A4', child: Text('A4')),
                  DropdownMenuItem(value: 'Letter', child: Text('Letter')),
                  DropdownMenuItem(value: 'Legal', child: Text('Legal')),
                ],
                _canManage ? (v) => setState(() => _paperSize = v!) : null,
              ),
              _labeledDropdown(
                context,
                'Orientation',
                _orientation,
                const [
                  DropdownMenuItem(value: 'auto', child: Text('Auto')),
                  DropdownMenuItem(value: 'portrait', child: Text('Portrait')),
                  DropdownMenuItem(value: 'landscape', child: Text('Landscape')),
                ],
                _canManage ? (v) => setState(() => _orientation = v!) : null,
              ),
              _labeledDropdown(
                context,
                'Margins',
                _margins,
                const [
                  DropdownMenuItem(value: 'compact', child: Text('Compact')),
                  DropdownMenuItem(value: 'normal', child: Text('Normal')),
                  DropdownMenuItem(value: 'wide', child: Text('Wide')),
                ],
                _canManage ? (v) => setState(() => _margins = v!) : null,
              ),
              _labeledDropdown(
                context,
                'Density',
                _density,
                const [
                  DropdownMenuItem(value: 'comfortable', child: Text('Comfortable')),
                  DropdownMenuItem(value: 'compact', child: Text('Compact')),
                ],
                _canManage ? (v) => setState(() => _density = v!) : null,
              ),
            ],
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _footerNoteCtrl,
            enabled: _canManage,
            decoration: const InputDecoration(labelText: 'Custom Report Footer Note'),
          ),
          const SizedBox(height: 8),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Show business logo & GSTIN', style: TextStyle(fontSize: 12.5)),
            value: _showLogo && _showGstin,
            onChanged: _canManage
                ? (v) => setState(() {
                      _showLogo = v;
                      _showGstin = v;
                    })
                : null,
          ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Show active filter summary', style: TextStyle(fontSize: 12.5)),
            value: _showFilters,
            onChanged: _canManage ? (v) => setState(() => _showFilters = v) : null,
          ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Include authorized signatory block', style: TextStyle(fontSize: 12.5)),
            value: _showSignatory,
            onChanged: _canManage ? (v) => setState(() => _showSignatory = v) : null,
          ),
        ],
      ),
    );
  }

  Widget _buildSchedulesCard(BuildContext context) {
    return Container(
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
            'Scheduled Email Report Digests (${_schedules.length})',
            style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w800, color: PosTheme.inkOf(context)),
          ),
          const SizedBox(height: 4),
          Text(
            'Automatically deliver daily, weekly or monthly store summaries to owners and accountants.',
            style: TextStyle(fontSize: 12, color: PosTheme.mutedInkOf(context)),
          ),
          if (_canManage) ...[
            const SizedBox(height: 14),
            LayoutBuilder(
              builder: (ctx, box) {
                final emailW = box.maxWidth < 460 ? box.maxWidth : 240.0;
                return Wrap(
                  spacing: 10,
                  runSpacing: 10,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    SizedBox(
                      width: emailW,
                      child: TextField(
                        key: const ValueKey('schedule-email-input'),
                        controller: _schedEmailCtrl,
                        keyboardType: TextInputType.emailAddress,
                        decoration: const InputDecoration(
                          labelText: 'Recipient Email *',
                          hintText: 'owner@store.in',
                        ),
                      ),
                    ),
                    PosReportFilterDropdown<String>(
                      value: _schedReportType,
                      items: const [
                        DropdownMenuItem(value: 'sales_summary', child: Text('Sales Summary')),
                        DropdownMenuItem(value: 'low_stock', child: Text('Low Stock Alert')),
                        DropdownMenuItem(value: 'near_expiry', child: Text('Near Expiry Alert')),
                        DropdownMenuItem(value: 'gst_summary', child: Text('GST Tax Summary')),
                      ],
                      onChanged: (v) {
                        if (v != null) setState(() => _schedReportType = v);
                      },
                    ),
                    PosReportFilterDropdown<String>(
                      value: _schedFrequency,
                      items: const [
                        DropdownMenuItem(value: 'daily', child: Text('Daily')),
                        DropdownMenuItem(value: 'weekly', child: Text('Weekly')),
                        DropdownMenuItem(value: 'monthly', child: Text('Monthly')),
                      ],
                      onChanged: (v) {
                        if (v != null) setState(() => _schedFrequency = v);
                      },
                    ),
                    ElevatedButton.icon(
                      key: const ValueKey('create-schedule-btn'),
                      onPressed: _creatingSchedule ? null : _createSchedule,
                      icon: const Icon(Icons.add_alert_rounded, size: 16),
                      label: const Text('Add Schedule'),
                    ),
                  ],
                );
              },
            ),
          ],
          const SizedBox(height: 14),
          if (_schedules.isEmpty)
            const PosEmptyState(
              icon: Icons.mark_email_unread_outlined,
              title: 'No scheduled digests yet',
              subtitle: 'Add a recipient above to receive automated sales, stock, or GST summaries.',
            )
          else
            Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: _schedules.map((s) {
                final id = s['id']?.toString() ?? '';
                return Container(
                  margin: const EdgeInsets.only(bottom: 8),
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                  decoration: BoxDecoration(
                    color: PosTheme.mutedSurfaceOf(context),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: PosTheme.borderOf(context)),
                  ),
                  child: LayoutBuilder(
                    builder: (ctx, rowBox) {
                      final info = Row(
                        children: [
                          const Icon(Icons.schedule_send_outlined, size: 18, color: PosTheme.accentViolet),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  reportStr(s['email']),
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(
                                    fontSize: 13,
                                    fontWeight: FontWeight.w800,
                                    color: PosTheme.inkOf(ctx),
                                  ),
                                ),
                                Text(
                                  '${reportStr(s['report_type']).replaceAll('_', ' ').toUpperCase()} · ${reportStr(s['frequency']).toUpperCase()}',
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(fontSize: 11, color: PosTheme.mutedInkOf(ctx)),
                                ),
                              ],
                            ),
                          ),
                        ],
                      );
                      final actions = _canManage && id.isNotEmpty
                          ? Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                OutlinedButton(
                                  onPressed: () => _testSchedule(id),
                                  child: const Text('Test Send', style: TextStyle(fontSize: 12)),
                                ),
                                const SizedBox(width: 6),
                                IconButton(
                                  tooltip: 'Delete schedule',
                                  icon: const Icon(Icons.delete_outline_rounded, size: 19, color: PosTheme.rose),
                                  onPressed: () => _deleteSchedule(id),
                                ),
                              ],
                            )
                          : null;
                      if (rowBox.maxWidth < 460 && actions != null) {
                        return Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            info,
                            const SizedBox(height: 8),
                            Align(alignment: Alignment.centerRight, child: actions),
                          ],
                        );
                      }
                      return Row(
                        children: [
                          Expanded(child: info),
                          if (actions != null) ...[
                            const SizedBox(width: 8),
                            actions,
                          ],
                        ],
                      );
                    },
                  ),
                );
              }).toList(),
            ),
        ],
      ),
    );
  }

  Widget _labeledDropdown(
    BuildContext context,
    String label,
    String value,
    List<DropdownMenuItem<String>> items,
    ValueChanged<String?>? onChanged,
  ) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(
          label,
          style: TextStyle(
            fontSize: 11,
            fontWeight: FontWeight.w700,
            color: PosTheme.mutedInkOf(context),
          ),
        ),
        const SizedBox(height: 4),
        PosReportFilterDropdown<String>(
          value: value,
          items: items,
          onChanged: onChanged ?? (_) {},
        ),
      ],
    );
  }
}
