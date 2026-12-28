import 'package:flutter/material.dart';
import '../../../core/models.dart';
import '../../../core/pos_toast.dart';
import '../../../core/theme.dart';
import '../../../data/pos_api_client.dart';
import '../../../services/report_export_service.dart';
import '../../../widgets/pos_error_state.dart';
import '../pos_reports_models.dart';
import '../widgets/pos_report_charts.dart';
import '../widgets/pos_report_shell.dart';

/// AI Natural-Language Reports (Ask SelfX AI in plain English -> KPIs, Charts & Tables)
/// with suggestions chips and Saved Reports CRUD.
class AiReportView extends StatefulWidget {
  final PosApiClient api;
  final PosUser user;
  final List<PosStore> locations;

  const AiReportView({
    super.key,
    required this.api,
    required this.user,
    required this.locations,
  });

  @override
  State<AiReportView> createState() => _AiReportViewState();
}

class _AiReportViewState extends State<AiReportView> {
  final TextEditingController _promptCtrl = TextEditingController();
  final List<Map<String, String>> _history = [];

  bool _initializing = true;
  bool _running = false;
  bool _saving = false;
  bool _showDefinition = false;
  Object? _initError;
  Object? _runError;

  Map<String, dynamic> _status = const {};
  List<String> _suggestions = const [];
  List<Map<String, dynamic>> _saved = const [];
  Map<String, dynamic>? _result;
  String _storeId = 'ALL';

  bool get _canManage =>
      widget.user.isOwner ||
      widget.user.permissions.contains('*') ||
      widget.user.can('reports.manage');

  @override
  void initState() {
    super.initState();
    _init();
  }

  @override
  void didUpdateWidget(covariant AiReportView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.api != widget.api) {
      _init();
    }
  }

  @override
  void dispose() {
    _promptCtrl.dispose();
    super.dispose();
  }

  Future<void> _init() async {
    setState(() {
      _initializing = true;
      _initError = null;
    });
    try {
      final results = await Future.wait<dynamic>([
        widget.api.fetchAiStatus().catchError((_) => <String, dynamic>{}),
        widget.api.fetchAiSuggestions(),
        widget.api.fetchSavedAiReports().catchError((_) => <Map<String, dynamic>>[]),
      ]);
      if (!mounted) return;
      setState(() {
        _status = results[0] as Map<String, dynamic>;
        _suggestions = results[1] as List<String>;
        _saved = results[2] as List<Map<String, dynamic>>;
        _initializing = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _initError = e;
        _initializing = false;
      });
    }
  }

  Future<void> _runPrompt([String? overrideQuestion]) async {
    final question = (overrideQuestion ?? _promptCtrl.text).trim();
    if (question.isEmpty || _running) return;
    if (overrideQuestion != null) {
      _promptCtrl.text = question;
    }
    setState(() {
      _running = true;
      _runError = null;
    });
    try {
      final res = await widget.api.runAiReport(
        question: question,
        storeId: _storeId,
        history: _history.length > 6 ? _history.sublist(_history.length - 6) : _history,
      );
      if (!mounted) return;
      _history.add({'role': 'user', 'content': question});
      final summary = reportStr(res['summary'], fallback: '');
      if (summary.isNotEmpty) {
        _history.add({'role': 'assistant', 'content': summary});
      }
      setState(() {
        _result = res;
        _running = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _runError = e;
        _running = false;
      });
    }
  }

  Future<void> _saveCurrent() async {
    final res = _result;
    if (res == null || _saving) return;
    setState(() => _saving = true);
    try {
      await widget.api.saveAiReport({
        'title': reportStr(res['title'], fallback: _promptCtrl.text.trim()),
        'question': reportStr(res['question'], fallback: _promptCtrl.text.trim()),
        'store_id': _storeId == 'ALL' ? null : _storeId,
      });
      final refreshed = await widget.api.fetchSavedAiReports();
      if (!mounted) return;
      setState(() {
        _saved = refreshed;
        _saving = false;
      });
      PosToast.success('Saved AI report to quick templates.');
    } catch (e) {
      if (!mounted) return;
      setState(() => _saving = false);
      PosToast.error(humanizePosError(e));
    }
  }

  Future<void> _deleteSaved(String id) async {
    try {
      await widget.api.deleteSavedAiReport(id);
      if (!mounted) return;
      setState(() => _saved = _saved.where((r) => r['id']?.toString() != id).toList());
      PosToast.success('Removed saved AI report.');
    } catch (e) {
      PosToast.error(humanizePosError(e));
    }
  }

  Future<void> _exportAiResult(String format) async {
    final res = _result;
    if (res == null) return;
    final table = reportMap(res['table']);
    final headers = (table['headers'] is List)
        ? (table['headers'] as List).map((e) => e.toString()).toList()
        : <String>[];
    final rows = (table['rows'] is List)
        ? (table['rows'] as List)
            .whereType<List>()
            .map((r) => r.map((c) => c?.toString() ?? '').toList())
            .toList()
        : <List<String>>[];
    final kpis = reportMapList(res['kpis'])
        .map((k) => ReportExportKpi(
              label: reportStr(k['label']),
              value: reportStr(k['value']),
            ))
        .toList();
    final bundle = ReportExportBundle(
      title: reportStr(res['title'], fallback: 'AI Report'),
      slug: 'ai_report',
      kpis: kpis,
      sections: headers.isEmpty
          ? const []
          : [ReportExportSection(heading: 'Results', headers: headers, rows: rows)],
    );
    try {
      final out = format == 'excel'
          ? await ReportExportService.exportExcel(bundle)
          : await ReportExportService.exportCsv(bundle);
      PosToast.success('Saved ${out.filename}');
    } catch (e) {
      PosToast.error(humanizePosError(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    final unlimited = _status['unlimited'] == true;
    final credits = _status['credits_left'];
    final validStore = _storeId == 'ALL' ||
            widget.locations.any((l) => l.id == _storeId)
        ? _storeId
        : 'ALL';

    return SingleChildScrollView(
      key: const ValueKey('ai-report-view'),
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // Header + Prompt Box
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
                LayoutBuilder(
                  builder: (ctx, box) {
                    return Wrap(
                      spacing: 10,
                      runSpacing: 8,
                      alignment: WrapAlignment.spaceBetween,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        ConstrainedBox(
                          constraints: BoxConstraints(maxWidth: box.maxWidth),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Container(
                                width: 38,
                                height: 38,
                                decoration: BoxDecoration(
                                  gradient: PosTheme.brandGradient,
                                  borderRadius: BorderRadius.circular(11),
                                ),
                                child: const Icon(Icons.auto_awesome_rounded, color: Colors.white, size: 19),
                              ),
                              const SizedBox(width: 10),
                              Flexible(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      'AI Natural-Language Reports',
                                      style: TextStyle(
                                        fontSize: 17.5,
                                        fontWeight: FontWeight.w900,
                                        color: PosTheme.inkOf(ctx),
                                      ),
                                    ),
                                    Text(
                                      'Ask revenue, margin, cashier, stock or GST questions in plain English',
                                      style: TextStyle(fontSize: 11.5, color: PosTheme.mutedInkOf(ctx)),
                                    ),
                                  ],
                                ),
                              ),
                            ],
                          ),
                        ),
                        Wrap(
                          spacing: 8,
                          runSpacing: 8,
                          crossAxisAlignment: WrapCrossAlignment.center,
                          children: [
                            if (unlimited || credits != null)
                              Container(
                                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                                decoration: BoxDecoration(
                                  color: PosTheme.accentFaintOf(ctx),
                                  borderRadius: BorderRadius.circular(999),
                                  border: Border.all(color: PosTheme.accentSoftOf(ctx)),
                                ),
                                child: Text(
                                  unlimited ? 'AI Unlimited' : 'AI Credits: $credits',
                                  style: const TextStyle(
                                    fontSize: 11,
                                    fontWeight: FontWeight.w800,
                                    color: PosTheme.accentViolet,
                                  ),
                                ),
                              ),
                            PosReportFilterDropdown<String>(
                              value: validStore,
                              items: [
                                const DropdownMenuItem(value: 'ALL', child: Text('All Locations')),
                                ...widget.locations.map(
                                  (l) => DropdownMenuItem(value: l.id, child: Text(l.name)),
                                ),
                              ],
                              onChanged: (v) {
                                if (v != null) setState(() => _storeId = v);
                              },
                            ),
                          ],
                        ),
                      ],
                    );
                  },
                ),
                const SizedBox(height: 14),
                LayoutBuilder(
                  builder: (ctx, box) {
                    final promptField = TextField(
                      key: const ValueKey('ai-report-prompt-input'),
                      controller: _promptCtrl,
                      textInputAction: TextInputAction.send,
                      onSubmitted: (_) => _runPrompt(),
                      decoration: const InputDecoration(
                        hintText: 'e.g. "Compare this month vs last month net sales by channel"',
                        prefixIcon: Icon(Icons.search_rounded, size: 19),
                      ),
                    );
                    final runBtn = ElevatedButton.icon(
                      key: const ValueKey('ai-report-run-btn'),
                      onPressed: _running ? null : () => _runPrompt(),
                      icon: _running
                          ? const SizedBox(
                              width: 15,
                              height: 15,
                              child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                            )
                          : const Icon(Icons.auto_awesome_rounded, size: 16),
                      label: const Text('Ask AI'),
                    );
                    if (box.maxWidth < 460) {
                      return Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          promptField,
                          const SizedBox(height: 8),
                          runBtn,
                        ],
                      );
                    }
                    return Row(
                      children: [
                        Expanded(child: promptField),
                        const SizedBox(width: 10),
                        runBtn,
                      ],
                    );
                  },
                ),
                if (_suggestions.isNotEmpty) ...[
                  const SizedBox(height: 12),
                  Wrap(
                    spacing: 6,
                    runSpacing: 6,
                    children: _suggestions.take(6).map((s) {
                      return ActionChip(
                        label: Text(s, style: const TextStyle(fontSize: 11.5)),
                        onPressed: _running ? null : () => _runPrompt(s),
                      );
                    }).toList(),
                  ),
                ],
                if (_saved.isNotEmpty) ...[
                  const SizedBox(height: 12),
                  Divider(height: 1, color: PosTheme.borderOf(context)),
                  const SizedBox(height: 10),
                  Text(
                    'Saved Reports',
                    style: TextStyle(
                      fontSize: 11.5,
                      fontWeight: FontWeight.w800,
                      color: PosTheme.mutedInkOf(context),
                    ),
                  ),
                  const SizedBox(height: 6),
                  Wrap(
                    spacing: 8,
                    runSpacing: 6,
                    children: _saved.map((item) {
                      final id = item['id']?.toString() ?? '';
                      final title = reportStr(item['title'], fallback: reportStr(item['question']));
                      final q = reportStr(item['question'], fallback: title);
                      return InputChip(
                        avatar: const Icon(Icons.bookmark_rounded, size: 15, color: PosTheme.accentViolet),
                        label: Text(title, style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700)),
                        onPressed: _running ? null : () => _runPrompt(q),
                        onDeleted: _canManage && id.isNotEmpty ? () => _deleteSaved(id) : null,
                      );
                    }).toList(),
                  ),
                ],
              ],
            ),
          ),

          const SizedBox(height: 16),

          if (_initError != null)
            PosErrorState(error: _initError, onRetry: _init)
          else if (_initializing)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 40),
              child: Center(child: CircularProgressIndicator()),
            )
          else if (_runError != null)
            PosErrorState(error: _runError, onRetry: () => _runPrompt())
          else if (_running)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 48),
              child: Column(
                children: [
                  CircularProgressIndicator(),
                  SizedBox(height: 12),
                  Text('Analyzing store ledgers with SelfX AI...', style: TextStyle(fontSize: 12.5)),
                ],
              ),
            )
          else if (_result != null)
            _buildResult(context, _result!)
          else
            const PosEmptyState(
              icon: Icons.auto_awesome_outlined,
              title: 'Ask anything about your business',
              subtitle: 'Pick a suggested prompt above or type your own question to generate live KPIs, charts, and exportable tables.',
            ),
        ],
      ),
    );
  }

  Widget _buildResult(BuildContext context, Map<String, dynamic> res) {
    final kpis = reportMapList(res['kpis']);
    final recs = (res['recommendations'] is List)
        ? (res['recommendations'] as List).map((e) => e.toString()).where((s) => s.trim().isNotEmpty).toList()
        : const <String>[];
    final chart = res['chart'] is Map ? Map<String, dynamic>.from(res['chart'] as Map) : null;
    final table = res['table'] is Map ? Map<String, dynamic>.from(res['table'] as Map) : null;
    final qDef = reportMap(res['query_definition']);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        // Result Summary Card
        Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: PosTheme.surfaceOf(context),
            borderRadius: BorderRadius.circular(18),
            border: Border.all(color: PosTheme.borderOf(context)),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Wrap(
                spacing: 10,
                runSpacing: 8,
                alignment: WrapAlignment.spaceBetween,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        reportStr(res['title'], fallback: 'AI Insight'),
                        style: TextStyle(
                          fontSize: 16,
                          fontWeight: FontWeight.w900,
                          color: PosTheme.inkOf(context),
                        ),
                      ),
                      if (reportStr(res['subtitle'], fallback: '').isNotEmpty)
                        Text(
                          reportStr(res['subtitle']),
                          style: TextStyle(fontSize: 11.5, color: PosTheme.mutedInkOf(context)),
                        ),
                    ],
                  ),
                  Wrap(
                    spacing: 8,
                    children: [
                      if (_canManage)
                        OutlinedButton.icon(
                          onPressed: _saving ? null : _saveCurrent,
                          icon: const Icon(Icons.bookmark_add_outlined, size: 16),
                          label: const Text('Save Query', style: TextStyle(fontSize: 12)),
                        ),
                      if (table != null)
                        OutlinedButton.icon(
                          onPressed: () => _exportAiResult('csv'),
                          icon: const Icon(Icons.download_rounded, size: 16),
                          label: const Text('CSV', style: TextStyle(fontSize: 12)),
                        ),
                    ],
                  ),
                ],
              ),
              if (reportStr(res['summary'], fallback: '').isNotEmpty) ...[
                const SizedBox(height: 10),
                Text(
                  reportStr(res['summary']),
                  style: TextStyle(
                    fontSize: 13,
                    height: 1.45,
                    color: PosTheme.inkOf(context),
                  ),
                ),
              ],
              if (recs.isNotEmpty) ...[
                const SizedBox(height: 12),
                Container(
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: PosTheme.emeraldBgOf(context),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: PosTheme.emeraldBorderOf(context)),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text(
                        'Actionable Recommendations',
                        style: TextStyle(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w800,
                          color: PosTheme.emerald,
                        ),
                      ),
                      const SizedBox(height: 6),
                      ...recs.map((r) => Padding(
                            padding: const EdgeInsets.only(bottom: 4),
                            child: Text(
                              '• $r',
                              style: TextStyle(fontSize: 12, color: PosTheme.inkOf(context)),
                            ),
                          )),
                    ],
                  ),
                ),
              ],
            ],
          ),
        ),

        if (kpis.isNotEmpty) ...[
          const SizedBox(height: 14),
          PosKpiGrid(
            tiles: kpis.map((k) {
              final tone = switch (reportStr(k['tone'], fallback: '').toLowerCase()) {
                'positive' || 'emerald' || 'green' => PosKpiTone.emerald,
                'negative' || 'rose' || 'red' => PosKpiTone.rose,
                'warning' || 'amber' => PosKpiTone.amber,
                'info' || 'sky' => PosKpiTone.sky,
                _ => PosKpiTone.violet,
              };
              return PosKpiTile(
                label: reportStr(k['label']),
                value: reportStr(k['value']),
                icon: Icons.insights_rounded,
                tone: tone,
              );
            }).toList(),
          ),
        ],

        if (chart != null) ...[
          const SizedBox(height: 14),
          _buildDynamicChart(chart),
        ],

        if (table != null) ...[
          const SizedBox(height: 14),
          _buildDynamicTable(table),
        ],

        if (qDef.isNotEmpty) ...[
          const SizedBox(height: 12),
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton.icon(
              onPressed: () => setState(() => _showDefinition = !_showDefinition),
              icon: Icon(_showDefinition ? Icons.expand_less : Icons.code_rounded, size: 16),
              label: Text(_showDefinition ? 'Hide Query Definition' : 'Inspect Query Definition'),
            ),
          ),
          if (_showDefinition)
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: PosTheme.mutedSurfaceOf(context),
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: PosTheme.borderOf(context)),
              ),
              child: Text(
                'Intent: ${reportStr(qDef['intent'])}\n'
                'Formula: ${reportStr(qDef['formula'])}\n'
                'Rows analyzed: ${reportInt(qDef['row_count'])} · Latency: ${reportInt(qDef['latency_ms'])} ms',
                style: TextStyle(
                  fontSize: 11.5,
                  fontFamily: 'monospace',
                  color: PosTheme.mutedInkOf(context),
                ),
              ),
            ),
        ],
      ],
    );
  }

  Widget _buildDynamicChart(Map<String, dynamic> chart) {
    final type = reportStr(chart['type'], fallback: 'bar');
    final title = reportStr(chart['title'], fallback: 'Chart');
    final format = reportStr(chart['format'], fallback: '');
    final series = reportMapList(chart['series']);
    final items = series
        .map((s) => PosChartItem(
              label: reportStr(s['label'] ?? s['name'] ?? s['period']),
              value: reportDouble(s['value'] ?? s['amount'] ?? s['current']),
            ))
        .toList();

    String fmt(double v) {
      if (format == 'currency_paise') return formatCompactPaise(v);
      if (format == 'currency_rupees' || format == 'inr') return formatReportRupees(v);
      if (format == 'percent') return '${v.toStringAsFixed(1)}%';
      return v == v.roundToDouble() ? '${v.round()}' : v.toStringAsFixed(2);
    }

    if (type == 'donut') {
      return PosDonutChart(title: title, items: items, formatValue: fmt);
    }
    return PosBarChart(
      title: title,
      items: items,
      formatValue: fmt,
      formatAxis: fmt,
    );
  }

  Widget _buildDynamicTable(Map<String, dynamic> table) {
    final headers = (table['headers'] is List)
        ? (table['headers'] as List).map((e) => e.toString()).toList()
        : const <String>[];
    final rows = (table['rows'] is List)
        ? (table['rows'] as List)
            .whereType<List>()
            .map((r) => r.map((c) => c?.toString() ?? '—').toList())
            .toList()
        : const <List<String>>[];

    if (headers.isEmpty) return const SizedBox.shrink();

    return PosReportDataTable<List<String>>(
      title: 'Underlying Records (${rows.length})',
      rows: rows,
      columns: List.generate(
        headers.length,
        (i) => PosReportColumn<List<String>>(
          label: headers[i],
          textValue: (r) => i < r.length ? r[i] : '—',
        ),
      ),
    );
  }
}
