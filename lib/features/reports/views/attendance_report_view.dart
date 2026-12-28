import 'dart:math' as math;
import 'package:flutter/material.dart';
import '../../../core/models.dart';
import '../../../core/theme.dart';
import '../../../data/pos_api_client.dart';
import '../../../services/report_export_service.dart';
import '../pos_reports_models.dart';
import '../widgets/pos_report_shell.dart';

class AttendanceReportView extends StatefulWidget {
  final PosApiClient api;
  final PosReportFilterState filter;
  final ValueChanged<PosReportFilterState> onFilterChanged;
  final List<PosStore> locations;

  const AttendanceReportView({
    super.key,
    required this.api,
    required this.filter,
    required this.onFilterChanged,
    required this.locations,
  });

  @override
  State<AttendanceReportView> createState() => _AttendanceReportViewState();
}

class _AttendanceReportViewState extends State<AttendanceReportView> {
  String _departmentId = '';
  String _viewMode = 'table'; // table | heatmap
  bool _loading = true;
  Object? _error;
  Map<String, dynamic>? _data;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant AttendanceReportView oldWidget) {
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
      final res = await widget.api.fetchV2Attendance(
        from: dq.from,
        to: dq.to,
        preset: dq.preset,
        storeId: widget.filter.storeId,
        departmentId: _departmentId.isEmpty ? null : _departmentId,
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
    return ReportExportBundle(
      title: 'Staff Attendance Summary',
      slug: 'attendance-summary',
      dateRangeLabel: widget.filter.displayRangeLabel,
      kpis: [
        ReportExportKpi(label: 'Employees', value: '${reportInt(k['employees_count'])}'),
        ReportExportKpi(label: 'Present Days', value: '${reportInt(k['total_present_days'])}'),
        ReportExportKpi(label: 'Late Punches', value: '${reportInt(k['total_late_days'])}'),
        ReportExportKpi(label: 'Hours Worked', value: '${reportDouble(k['total_worked_hours'])}h'),
        ReportExportKpi(label: 'Overtime', value: '${reportDouble(k['total_overtime_hours'])}h'),
      ],
      sections: [
        ReportExportSection(
          heading: 'Employee Attendance Summary',
          headers: ['Employee', 'Branch', 'Department', 'Present', 'Absent', 'Late', 'Leave', 'Work Duration', 'Overtime'],
          rows: rows
              .map((r) => [
                    reportStr(r['employee_name']),
                    reportStr(r['branch_name']),
                    reportStr(r['department_name']),
                    '${reportInt(r['present_days'])}',
                    '${reportInt(r['absent_days'])}',
                    '${reportInt(r['late_days'])}',
                    '${reportInt(r['leave_days'])}',
                    reportStr(r['work_duration_formatted']),
                    reportStr(r['overtime_formatted']),
                  ])
              .toList(),
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final k = reportMap(_data?['kpis']);
    final depts = reportMapList(_data?['departments']);
    final heatmap = reportMapList(_data?['heatmap']);
    final rows = reportMapList(_data?['rows']);
    final validDept = _departmentId.isEmpty ||
            depts.any((d) => d['id']?.toString() == _departmentId)
        ? _departmentId
        : '';
    final maxPresent = heatmap.fold<int>(
      1,
      (prev, h) => math.max(prev, reportInt(h['present_count'])),
    );

    return PosReportShell(
      title: 'Staff Attendance Report',
      breadcrumb: 'Attendance Summary',
      slug: 'attendance-summary',
      loading: _loading,
      error: _error,
      onRefresh: _load,
      filter: widget.filter,
      onFilterChanged: widget.onFilterChanged,
      locations: widget.locations,
      buildExportBundle: _buildExport,
      extraFilters: Wrap(
        spacing: 8,
        runSpacing: 8,
        crossAxisAlignment: WrapCrossAlignment.center,
        children: [
          PosReportFilterDropdown<String>(
            value: validDept,
            items: [
              const DropdownMenuItem(value: '', child: Text('All Departments')),
              ...depts.map(
                (d) => DropdownMenuItem<String>(
                  value: d['id']?.toString() ?? '',
                  child: Text(reportStr(d['name'])),
                ),
              ),
            ],
            onChanged: (v) {
              setState(() => _departmentId = v ?? '');
              _load();
            },
          ),
          SegmentedButton<String>(
            segments: const [
              ButtonSegment(value: 'table', label: Text('Table', style: TextStyle(fontSize: 12))),
              ButtonSegment(value: 'heatmap', label: Text('Heat-Map', style: TextStyle(fontSize: 12))),
            ],
            selected: {_viewMode},
            onSelectionChanged: (s) => setState(() => _viewMode = s.first),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          PosKpiGrid(
            tiles: [
              PosKpiTile(label: 'Employees', value: '${reportInt(k['employees_count'])}', icon: Icons.people_outline_rounded, tone: PosKpiTone.violet),
              PosKpiTile(label: 'Present Days', value: '${reportInt(k['total_present_days'])}', icon: Icons.how_to_reg_rounded, tone: PosKpiTone.emerald),
              PosKpiTile(label: 'Late Punches', value: '${reportInt(k['total_late_days'])}', icon: Icons.access_time_rounded, tone: PosKpiTone.amber),
              PosKpiTile(label: 'Hours Worked', value: '${reportDouble(k['total_worked_hours'])}h', icon: Icons.timer_outlined, tone: PosKpiTone.sky),
              PosKpiTile(label: 'Overtime', value: '${reportDouble(k['total_overtime_hours'])}h', icon: Icons.calendar_today_outlined, tone: PosKpiTone.rose),
            ],
          ),
          const SizedBox(height: 14),
          if (_viewMode == 'heatmap') ...[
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
                  Text(
                    'Daily Attendance Heat-Map',
                    style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w800, color: PosTheme.inkOf(context)),
                  ),
                  const SizedBox(height: 12),
                  if (heatmap.isEmpty)
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 28),
                      child: Text(
                        'No punch records found for the selected period.',
                        textAlign: TextAlign.center,
                        style: TextStyle(fontSize: 12, color: PosTheme.mutedInkOf(context)),
                      ),
                    )
                  else
                    Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      children: heatmap.map((h) {
                        final cnt = reportInt(h['present_count']);
                        final intensity = cnt / maxPresent;
                        final Color bg;
                        final Color fg;
                        if (intensity >= 0.75) {
                          bg = PosTheme.emerald;
                          fg = Colors.white;
                        } else if (intensity >= 0.4) {
                          bg = PosTheme.emeraldBright.withValues(alpha: 0.45);
                          fg = PosTheme.inkOf(context);
                        } else {
                          bg = PosTheme.emeraldBgOf(context);
                          fg = PosTheme.emerald;
                        }
                        final dateStr = reportStr(h['date']);
                        final shortDate = dateStr.length >= 10 ? dateStr.substring(5) : dateStr;
                        return Container(
                          width: 72,
                          padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 6),
                          decoration: BoxDecoration(
                            color: bg,
                            borderRadius: BorderRadius.circular(11),
                          ),
                          child: Column(
                            children: [
                              Text(shortDate, style: TextStyle(fontSize: 10, fontWeight: FontWeight.w600, color: fg.withValues(alpha: 0.85))),
                              const SizedBox(height: 2),
                              Text('$cnt', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w900, color: fg)),
                            ],
                          ),
                        );
                      }).toList(),
                    ),
                ],
              ),
            ),
            const SizedBox(height: 14),
          ],
          PosReportDataTable<Map<String, dynamic>>(
            title: 'Employee Attendance Summary',
            columns: [
              PosReportColumn(
                label: 'Employee',
                textValue: (r) => reportStr(r['employee_name']),
                cellBuilder: (ctx, r) => Text(reportStr(r['employee_name']), style: TextStyle(fontWeight: FontWeight.w700, color: PosTheme.inkOf(ctx))),
              ),
              PosReportColumn(label: 'Branch', textValue: (r) => reportStr(r['branch_name'])),
              PosReportColumn(label: 'Department', textValue: (r) => reportStr(r['department_name'])),
              PosReportColumn(label: 'Present', numeric: true, textValue: (r) => '${reportInt(r['present_days'])}'),
              PosReportColumn(label: 'Absent', numeric: true, textValue: (r) => '${reportInt(r['absent_days'])}'),
              PosReportColumn(label: 'Late', numeric: true, textValue: (r) => '${reportInt(r['late_days'])}'),
              PosReportColumn(label: 'Leave', numeric: true, textValue: (r) => '${reportInt(r['leave_days'])}'),
              PosReportColumn(
                label: 'Work Duration',
                numeric: true,
                textValue: (r) => reportStr(r['work_duration_formatted']),
                cellBuilder: (_, r) => Text(reportStr(r['work_duration_formatted']), style: const TextStyle(fontFamily: 'monospace', fontWeight: FontWeight.w700)),
              ),
              PosReportColumn(label: 'Overtime', numeric: true, textValue: (r) => reportStr(r['overtime_formatted'])),
            ],
            rows: rows,
          ),
        ],
      ),
    );
  }
}
