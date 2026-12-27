import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/pos_modal.dart';
import '../../core/pos_toast.dart';
import '../../core/theme.dart';
import '../../data/pos_api_client.dart';
import '../../services/printer_service.dart';

/// Exact Web POS Open Shift & Shift Summary / Close Shift UI inside canonical PosGradientModal:
///  - Open Shift: clean opening cash float input + instant open
///  - Active Shift Summary: fetches live `GET /api/v1/stores/{storeId}/shifts/current`, displays:
///    SALES THIS SHIFT (paid/unpaid orders), BY PAYMENT METHOD, BREAKDOWN (Discount, Tax, Service charge, Delivery, Refunds),
///    CASH DRAWER (Opening balance, + Cash sales, Paid in/out, Expected in drawer),
///    collapsible Cash Movements & Indian Currency Note Counter,
///    and Footer: `Print shift report` (ESC/POS X-report) + `Close` + rose `End shift`!
class ShiftManagementModal extends StatefulWidget {
  final PosApiClient api;
  final PosSession session;
  final PosShift? activeShift;
  final PosPrinterConfig printerConfig;
  final PosStore? store;
  final VoidCallback onShiftChanged;

  const ShiftManagementModal({
    super.key,
    required this.api,
    required this.session,
    required this.activeShift,
    required this.printerConfig,
    this.store,
    required this.onShiftChanged,
  });

  @override
  State<ShiftManagementModal> createState() => _ShiftManagementModalState();
}

class _ShiftManagementModalState extends State<ShiftManagementModal> {
  static const List<int> _denomsPaise = [
    50000, // ₹500
    20000, // ₹200
    10000, // ₹100
    5000,  // ₹50
    2000,  // ₹20
    1000,  // ₹10
    500,   // ₹5
    100,   // ₹1
  ];

  final _openingCtrl = TextEditingController(text: '0.00');
  final _cashAmtCtrl = TextEditingController();
  final _cashReasonCtrl = TextEditingController();
  late final Map<int, TextEditingController> _denomCtrls;

  PosShift? _shift;
  bool _loading = true;
  bool _busy = false;
  bool _detailsExpanded = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _shift = widget.activeShift;
    _denomCtrls = {for (final d in _denomsPaise) d: TextEditingController(text: '')};
    _refreshLiveShift();
  }

  @override
  void dispose() {
    _openingCtrl.dispose();
    _cashAmtCtrl.dispose();
    _cashReasonCtrl.dispose();
    for (final c in _denomCtrls.values) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _refreshLiveShift() async {
    setState(() => _loading = true);
    try {
      final live = await widget.api.currentShift(widget.session.storeId);
      if (mounted) {
        setState(() {
          _shift = live;
          _loading = false;
        });
      }
    } catch (_) {
      if (mounted) setState(() => _loading = false);
    }
  }

  int get _countedDenomsPaise {
    var total = 0;
    for (final d in _denomsPaise) {
      final n = int.tryParse(_denomCtrls[d]!.text.trim()) ?? 0;
      if (n > 0) total += d * n;
    }
    return total;
  }

  bool get _hasAnyDenoms =>
      _denomsPaise.any((d) => (int.tryParse(_denomCtrls[d]!.text.trim()) ?? 0) > 0);

  Future<void> _openShift() async {
    final rs = double.tryParse(_openingCtrl.text.trim()) ?? 0;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await widget.api.openShift(
        widget.session.storeId,
        openingCashPaise: (rs * 100).round().clamp(0, 1 << 30),
        terminalId: widget.session.terminalId,
      );
      widget.onShiftChanged();
      if (mounted) Navigator.of(context).pop('Register shift opened.');
    } catch (e) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = e.toString();
        });
      }
    }
  }

  Future<void> _moveCash(String kind) async {
    final rs = double.tryParse(_cashAmtCtrl.text.trim()) ?? 0;
    final reason = _cashReasonCtrl.text.trim();
    if (rs <= 0 || reason.isEmpty) {
      setState(() => _error = 'Enter both cash amount and reason.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await widget.api.recordCashMovement(
        widget.session.storeId,
        kind: kind,
        amountPaise: (rs * 100).round(),
        reason: reason,
      );
      _cashAmtCtrl.clear();
      _cashReasonCtrl.clear();
      widget.onShiftChanged();
      await _refreshLiveShift();
      if (mounted) setState(() => _busy = false);
    } catch (e) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = e.toString();
        });
      }
    }
  }

  Future<void> _endShift() async {
    final s = _shift;
    if (s == null) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final denoms = <Map<String, int>>[];
      if (_hasAnyDenoms) {
        for (final d in _denomsPaise) {
          final c = int.tryParse(_denomCtrls[d]!.text.trim()) ?? 0;
          if (c > 0) denoms.add({'value_paise': d, 'count': c});
        }
      }
      final actualPaise = _hasAnyDenoms ? _countedDenomsPaise : s.expectedCashPaise;
      final res = await widget.api.closeShift(
        widget.session.storeId,
        actualCashPaise: actualPaise,
        denominations: denoms,
        clientPrintMode: widget.printerConfig.clientPrintMode,
        agentId: PosPrinterService.defaultAgentId,
        paperWidthMm: widget.printerConfig.paperMm,
      );
      widget.onShiftChanged();

      final storeZOff = widget.store?.printerSettings['auto_print_z_report'] == false ||
          widget.store?.printerSettings['autoPrintZReport'] == false;
      final autoPrintZ = widget.printerConfig.autoPrintZReport && !storeZOff;
      String closeNotice = 'Register shift closed cleanly.';

      if (autoPrintZ &&
          widget.printerConfig.printingEnabled &&
          widget.printerConfig.isConfigured) {
        try {
          final diffPaise = (res['difference_paise'] as num?)?.round() ??
              (actualPaise - s.expectedCashPaise);
          var jobs = ServerPrintJob.listFromResponse(
            res['print_jobs'] ?? res['jobs'],
          );
          if (jobs.isEmpty && !widget.printerConfig.isCloudAgentDriver) {
            jobs = await widget.api.compilePrintJobs(
              storeId: widget.session.storeId,
              kind: 'receipt',
              purpose: 'shift_report',
              payload: {
                'shift_id': s.id,
                'report_kind': 'Z',
                'shift': s.toJson(),
                'actual_cash_paise': actualPaise,
                'difference_paise': diffPaise,
              },
              clientPrintMode: widget.printerConfig.clientPrintMode,
              agentId: PosPrinterService.defaultAgentId,
              paperWidthMm: widget.printerConfig.paperMm,
            );
          }
          final printMsg = await PosPrinterService.executeServerPrintJobs(
            config: widget.printerConfig,
            jobs: jobs,
            api: widget.api,
            storeId: widget.session.storeId,
          );
          closeNotice = 'Shift closed & Z-Report printed ($printMsg).';
        } catch (printErr) {
          closeNotice = 'Shift closed (Z-Report print notice: $printErr).';
        }
      }

      if (mounted) Navigator.of(context).pop(closeNotice);
    } catch (e) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = e.toString();
        });
      }
    }
  }

  Future<void> _printShiftReport() async {
    final s = _shift;
    if (s == null) return;
    if (!widget.printerConfig.printingEnabled) {
      if (mounted) {
        setState(() => _error = 'Printing is disabled on this device.');
      }
      return;
    }
    try {
      final reportKind = s.status.toLowerCase() == 'closed' ? 'Z' : 'X';
      final jobs = await widget.api.compilePrintJobs(
        storeId: widget.session.storeId,
        kind: 'receipt',
        purpose: 'shift_report',
        payload: {
          'shift_id': s.id,
          'report_kind': reportKind,
          'shift': s.toJson(),
        },
        clientPrintMode: widget.printerConfig.clientPrintMode,
        agentId: PosPrinterService.defaultAgentId,
        paperWidthMm: widget.printerConfig.paperMm,
      );
      final msg = await PosPrinterService.executeServerPrintJobs(
        config: widget.printerConfig,
        jobs: jobs,
        api: widget.api,
        storeId: widget.session.storeId,
      );
      if (mounted) {
        PosToast.success(msg);
      }
    } catch (e) {
      if (mounted) setState(() => _error = 'Print notice: $e');
    }
  }

  String _openedMeta(PosShift s) {
    final dt = parseServerDateTime(s.openedAt);
    final timeStr = dt != null ? DateFormat('MMM d, hh:mm a').format(dt) : 'Today';
    return 'Opened $timeStr · ${s.openedByName} · Opening balance ${PosFormat.inr(s.openingCashPaise)}';
  }

  @override
  Widget build(BuildContext context) {
    final isOpen = _shift != null && _shift!.status == 'open';

    return PosGradientModal(
      eyebrow: 'SHIFT REGISTER',
      title: isOpen ? 'Shift summary' : 'Open Shift',
      subtitle: isOpen ? _openedMeta(_shift!) : 'Enter the cash in the drawer before taking the first order.',
      icon: isOpen ? Icons.point_of_sale_rounded : Icons.lock_open_rounded,
      maxWidth: isOpen ? 540 : 440,
      maxHeight: 720,
      body: _loading
          ? const Padding(
              padding: EdgeInsets.symmetric(vertical: 48),
              child: Center(child: CircularProgressIndicator()),
            )
          : isOpen
              ? _buildActiveShiftBody(_shift!)
              : _buildOpenShiftBody(),
      footer: isOpen ? _buildActiveShiftFooter() : _buildOpenShiftFooter(),
    );
  }

  Widget _buildOpenShiftBody() {
    return SingleChildScrollView(
      padding: const EdgeInsets.all(20),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            'Opening cash, rupees',
            style: TextStyle(fontSize: 13, fontWeight: FontWeight.w700, color: PosTheme.inkOf(context)),
          ),
          const SizedBox(height: 6),
          TextField(
            controller: _openingCtrl,
            autofocus: true,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            decoration: const InputDecoration(
              prefixText: '₹ ',
              hintText: '0.00',
            ),
            onSubmitted: (_) => _openShift(),
          ),
          const SizedBox(height: 10),
          Wrap(
            spacing: 8,
            runSpacing: 6,
            children: ['0', '1000', '2000', '5000'].map((preset) {
              return ActionChip(
                label: Text('₹$preset', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
                onPressed: () => setState(() => _openingCtrl.text = '$preset.00'),
              );
            }).toList(),
          ),
          if (_error != null) ...[
            const SizedBox(height: 12),
            Text(_error!, style: const TextStyle(color: PosTheme.rose, fontSize: 12)),
          ],
        ],
      ),
    );
  }

  Widget _buildOpenShiftFooter() {
    return Row(
      mainAxisAlignment: MainAxisAlignment.end,
      children: [
        OutlinedButton(
          onPressed: _busy ? null : () => Navigator.of(context).pop(),
          child: const Text('Cancel'),
        ),
        const SizedBox(width: 10),
        ElevatedButton.icon(
          onPressed: _busy ? null : _openShift,
          icon: _busy
              ? const SizedBox(width: 15, height: 15, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
              : const Icon(Icons.check_rounded, size: 16),
          label: const Text('Open shift'),
        ),
      ],
    );
  }

  Widget _buildActiveShiftBody(PosShift s) {
    final methods = s.byPaymentMethod.isNotEmpty
        ? s.byPaymentMethod
        : [const PosShiftPaymentRow(method: 'Cash', count: 0, totalPaise: 0)];

    return SingleChildScrollView(
      padding: const EdgeInsets.all(20),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // SALES THIS SHIFT (Exact Web POS)
          Text(
            'SALES THIS SHIFT',
            style: TextStyle(
              fontSize: 10.5,
              fontWeight: FontWeight.w800,
              letterSpacing: 0.7,
              color: PosTheme.mutedInkOf(context),
            ),
          ),
          const SizedBox(height: 3),
          Text(
            PosFormat.inr(s.totalSalesPaise),
            style: TextStyle(
              fontSize: 30,
              fontWeight: FontWeight.w800,
              letterSpacing: -0.8,
              color: PosTheme.inkOf(context),
            ),
          ),
          Text(
            '${s.salesCount} paid orders · ${s.unpaidOrdersCount} unpaid (${PosFormat.inr(s.unpaidOrdersPaise)})',
            style: TextStyle(fontSize: 12, color: PosTheme.mutedInkOf(context)),
          ),

          const SizedBox(height: 18),

          // BY PAYMENT METHOD
          _sectionTitle('BY PAYMENT METHOD'),
          const SizedBox(height: 6),
          ...methods.map((m) => _kvRow('${m.method} (${m.count})', PosFormat.inr(m.totalPaise))),

          const SizedBox(height: 16),

          // BREAKDOWN
          _sectionTitle('BREAKDOWN'),
          const SizedBox(height: 6),
          _kvRow('Discount', PosFormat.inr(s.discountPaise)),
          _kvRow('Tax', PosFormat.inr(s.taxPaise)),
          _kvRow('Service charge', PosFormat.inr(s.serviceChargePaise)),
          _kvRow('Delivery (${s.deliveryCount})', PosFormat.inr(s.deliveryPaise)),
          _kvRow('Refunds (${s.refundsCount})', PosFormat.inr(s.refundsPaise)),

          const SizedBox(height: 16),

          // CASH DRAWER
          _sectionTitle('CASH DRAWER'),
          const SizedBox(height: 6),
          _kvRow('Opening balance', PosFormat.inr(s.openingCashPaise)),
          _kvRow('+ Cash sales', PosFormat.inr(s.cashSalesPaise)),
          if (s.cashInPaise > 0) _kvRow('+ Paid in', PosFormat.inr(s.cashInPaise)),
          if (s.cashOutPaise > 0) _kvRow('- Paid out', PosFormat.inr(s.cashOutPaise)),
          const Divider(height: 16),
          Row(
            children: [
              Text(
                'Expected in drawer',
                style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w800, color: PosTheme.inkOf(context)),
              ),
              const Spacer(),
              Text(
                PosFormat.inr(s.expectedCashPaise),
                style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w800, color: PosTheme.emerald),
              ),
            ],
          ),

          const SizedBox(height: 14),

          // Collapsible Cash Movements & Currency Note Counter (Exact Web POS)
          InkWell(
            onTap: () => setState(() => _detailsExpanded = !_detailsExpanded),
            borderRadius: BorderRadius.circular(10),
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 6),
              child: Row(
                children: [
                  Icon(
                    _detailsExpanded ? Icons.expand_less_rounded : Icons.expand_more_rounded,
                    size: 18,
                    color: PosTheme.accentViolet,
                  ),
                  const SizedBox(width: 6),
                  const Text(
                    'Cash Movements & Currency Note Counter',
                    style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: PosTheme.accentViolet),
                  ),
                  if (_hasAnyDenoms) ...[
                    const Spacer(),
                    Text(
                      'Counted: ${PosFormat.inr(_countedDenomsPaise)}',
                      style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: PosTheme.emerald),
                    ),
                  ],
                ],
              ),
            ),
          ),

          if (_detailsExpanded) ...[
            const SizedBox(height: 8),
            GridView.count(
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              crossAxisCount: 4,
              crossAxisSpacing: 8,
              mainAxisSpacing: 8,
              childAspectRatio: 1.75,
              children: _denomsPaise.map((val) {
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('₹${val ~/ 100}', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: PosTheme.mutedInkOf(context))),
                    const SizedBox(height: 3),
                    Expanded(
                      child: TextField(
                        controller: _denomCtrls[val],
                        onChanged: (_) => setState(() {}),
                        keyboardType: TextInputType.number,
                        style: const TextStyle(fontSize: 12),
                        decoration: const InputDecoration(
                          isDense: true,
                          hintText: '0',
                          contentPadding: EdgeInsets.symmetric(horizontal: 8, vertical: 6),
                        ),
                      ),
                    ),
                  ],
                );
              }).toList(),
            ),
            const SizedBox(height: 10),
            Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: _cashAmtCtrl,
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                    decoration: const InputDecoration(hintText: 'Amount ₹', isDense: true),
                  ),
                ),
                const SizedBox(width: 6),
                Expanded(
                  child: TextField(
                    controller: _cashReasonCtrl,
                    decoration: const InputDecoration(hintText: 'Reason', isDense: true),
                  ),
                ),
                const SizedBox(width: 6),
                OutlinedButton(
                  onPressed: _busy ? null : () => _moveCash('in'),
                  style: OutlinedButton.styleFrom(padding: const EdgeInsets.symmetric(horizontal: 10)),
                  child: const Text('Paid in', style: TextStyle(fontSize: 11.5)),
                ),
                const SizedBox(width: 4),
                OutlinedButton(
                  onPressed: _busy ? null : () => _moveCash('out'),
                  style: OutlinedButton.styleFrom(padding: const EdgeInsets.symmetric(horizontal: 10)),
                  child: const Text('Paid out', style: TextStyle(fontSize: 11.5)),
                ),
              ],
            ),
          ],

          if (_error != null) ...[
            const SizedBox(height: 12),
            Text(_error!, style: const TextStyle(color: PosTheme.rose, fontSize: 12)),
          ],
        ],
      ),
    );
  }

  Widget _buildActiveShiftFooter() {
    return Row(
      children: [
        OutlinedButton.icon(
          onPressed: _busy ? null : _printShiftReport,
          icon: const Icon(Icons.print_outlined, size: 15),
          label: const Text('Print shift report', style: TextStyle(fontSize: 12)),
        ),
        const Spacer(),
        OutlinedButton(
          onPressed: _busy ? null : () => Navigator.of(context).pop(),
          child: const Text('Close', style: TextStyle(fontSize: 12)),
        ),
        const SizedBox(width: 8),
        ElevatedButton(
          onPressed: _busy ? null : _endShift,
          style: ElevatedButton.styleFrom(backgroundColor: PosTheme.rose),
          child: Text(_busy ? 'Closing...' : 'End shift', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
        ),
      ],
    );
  }

  Widget _sectionTitle(String title) {
    return Text(
      title,
      style: TextStyle(
        fontSize: 10.5,
        fontWeight: FontWeight.w800,
        letterSpacing: 0.7,
        color: PosTheme.mutedInkOf(context),
      ),
    );
  }

  Widget _kvRow(String label, String value) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(
        children: [
          Text(label, style: TextStyle(fontSize: 12.5, color: PosTheme.mutedInkOf(context))),
          const Spacer(),
          Text(value, style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: PosTheme.inkOf(context))),
        ],
      ),
    );
  }
}
