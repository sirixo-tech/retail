import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:uuid/uuid.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/pos_modal.dart';
import '../../core/pos_toast.dart';
import '../../core/theme.dart';
import '../../data/pos_api_client.dart';
import '../../services/printer_service.dart';
import '../../widgets/pos_error_state.dart';
import '../auth/pin_lock_dialog.dart';

/// Right Slide-Over Orders Drawer matching Reference Image 6 pixel-for-pixel:
///  - Header: Ticket icon + "Orders" + Refresh & Close icon buttons
///  - Tabs: "Orders [N]" | "Held Orders" | "✕ Cancelled Orders [N]"
///  - Cards: Purple square TOKEN badge, Bill/Order number, time, right bold total,
///    Counter/Online/Delivery + status/payment pills, customer phone & address,
///    amber "Amount due" banner, itemized lines, Orange Reject + Purple Accept,
///    and bottom "Print receipt" + "Print Slip" buttons!
Future<void> showPosOrdersDrawer({
  required BuildContext context,
  required PosApiClient api,
  required PosSession session,
  required PosPrinterConfig printerConfig,
  PosStore? store,
  required List<PosHeldCart> heldCarts,
  required List<OfflineSaleRecord> offlineQueue,
  required ValueChanged<PosHeldCart> onResumeHeldCart,
  required ValueChanged<String> onDeleteHeldCart,
  required Future<void> Function() onRetryOfflineSync,
  required VoidCallback onOrdersMutated,
  int initialTab = 0,
}) {
  return showGeneralDialog<void>(
    context: context,
    barrierDismissible: true,
    barrierLabel: 'Close Orders',
    barrierColor: Colors.black.withValues(alpha: 0.38),
    transitionDuration: const Duration(milliseconds: 240),
    pageBuilder: (ctx, anim1, anim2) => Align(
      alignment: Alignment.centerRight,
      child: OrdersAndSalesSheet(
        api: api,
        session: session,
        printerConfig: printerConfig,
        store: store,
        heldCarts: heldCarts,
        offlineQueue: offlineQueue,
        onResumeHeldCart: onResumeHeldCart,
        onDeleteHeldCart: onDeleteHeldCart,
        onRetryOfflineSync: onRetryOfflineSync,
        onOrdersMutated: onOrdersMutated,
        initialTab: initialTab,
        asDrawer: true,
      ),
    ),
    transitionBuilder: (ctx, anim, secondary, child) {
      final offset = Tween<Offset>(
        begin: const Offset(1, 0),
        end: Offset.zero,
      ).animate(CurvedAnimation(parent: anim, curve: Curves.easeOutCubic));
      return SlideTransition(position: offset, child: child);
    },
  );
}

class OrdersAndSalesSheet extends StatefulWidget {
  final PosApiClient api;
  final PosSession session;
  final PosPrinterConfig printerConfig;
  final PosStore? store;
  final List<PosHeldCart> heldCarts;
  final List<OfflineSaleRecord> offlineQueue;
  final ValueChanged<PosHeldCart> onResumeHeldCart;
  final ValueChanged<String> onDeleteHeldCart;
  final Future<void> Function() onRetryOfflineSync;
  final VoidCallback? onOrdersMutated;
  final int initialTab;
  final bool asDrawer;
  final bool embeddedInMobileShell;
  final VoidCallback? onBackToWorkspaces;

  const OrdersAndSalesSheet({
    super.key,
    required this.api,
    required this.session,
    required this.printerConfig,
    this.store,
    required this.heldCarts,
    required this.offlineQueue,
    required this.onResumeHeldCart,
    required this.onDeleteHeldCart,
    required this.onRetryOfflineSync,
    this.onOrdersMutated,
    this.initialTab = 0,
    this.asDrawer = false,
    this.embeddedInMobileShell = false,
    this.onBackToWorkspaces,
  });

  @override
  State<OrdersAndSalesSheet> createState() => _OrdersAndSalesSheetState();
}

class _OrdersAndSalesSheetState extends State<OrdersAndSalesSheet> {
  late int _tab; // 0 = Orders, 1 = Held Orders, 2 = Cancelled Orders
  bool _loading = true;
  String? _error;
  String? _busyOrderId;
  List<PosUnifiedOrder> _allOrders = [];
  final Map<String, String> _pendingReturnKeys = <String, String>{};

  @override
  void initState() {
    super.initState();
    _tab = widget.initialTab.clamp(0, 2);
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final list = await widget.api.fetchUnifiedOrders(widget.session.storeId);
      if (mounted) {
        setState(() {
          _allOrders = list;
          _loading = false;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _loading = false;
          _error = humanizePosError(e);
        });
      }
    }
  }

  List<PosUnifiedOrder> get _activeOrders =>
      _allOrders.where((o) => !o.isCancelled).toList();

  List<PosUnifiedOrder> get _cancelledOrders =>
      _allOrders.where((o) => o.isCancelled).toList();

  void _toast(String msg, {bool error = false}) {
    if (!mounted) return;
    PosToast.show(
      msg,
      tone: error ? PosToastTone.error : PosToastTone.success,
    );
  }

  Future<void> _acceptOrder(PosUnifiedOrder order) async {
    setState(() => _busyOrderId = order.id);
    try {
      await widget.api.transitionOrder(order.id, 'accepted');
      _toast('Order ${order.number} accepted.');
      widget.onOrdersMutated?.call();
      await _load();
    } catch (e) {
      _toast(humanizePosError(e), error: true);
    } finally {
      if (mounted) setState(() => _busyOrderId = null);
    }
  }

  Future<void> _advanceOrder(PosUnifiedOrder order, String nextStatus) async {
    setState(() => _busyOrderId = order.id);
    try {
      await widget.api.transitionOrder(order.id, nextStatus);
      _toast('Order ${order.number} moved to ${nextStatus.toUpperCase()}.');
      widget.onOrdersMutated?.call();
      await _load();
    } catch (e) {
      _toast(humanizePosError(e), error: true);
    } finally {
      if (mounted) setState(() => _busyOrderId = null);
    }
  }

  Future<void> _rejectOrCancelOrder(PosUnifiedOrder order) async {
    final reasonCtrl = TextEditingController(
      text: order.isCounter ? 'Voided at POS counter' : 'Out of stock / Unable to fulfill',
    );
    final pinCtrl = TextEditingController();
    bool? confirmed;
    String finalReason = '';
    String initialPin = '';

    try {
      confirmed = await PosModal.show<bool>(
        context: context,
        builder: (ctx) => PosGradientModal(
          eyebrow: order.isCounter ? 'VOID POS BILL' : 'REJECT ORDER',
          title: order.isCounter ? 'Void Bill ${order.number}' : 'Reject / Cancel ${order.number}',
          subtitle: 'This updates stock and order audit records on the server.',
          icon: Icons.warning_amber_rounded,
          maxWidth: 420,
          maxHeight: 400,
          onClose: () => Navigator.pop(ctx, false),
          body: Padding(
            padding: const EdgeInsets.all(20),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  controller: reasonCtrl,
                  decoration: const InputDecoration(labelText: 'Reason *'),
                ),
                if (order.isCounter) ...[
                  const SizedBox(height: 12),
                  TextField(
                    controller: pinCtrl,
                    obscureText: true,
                    keyboardType: TextInputType.number,
                    decoration: const InputDecoration(labelText: 'Manager / Cashier PIN (if required)'),
                  ),
                ],
              ],
            ),
          ),
          footer: Row(
            mainAxisAlignment: MainAxisAlignment.end,
            children: [
              TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Keep Order')),
              const SizedBox(width: 8),
              ElevatedButton(
                style: ElevatedButton.styleFrom(backgroundColor: PosTheme.rose),
                onPressed: () => Navigator.pop(ctx, true),
                child: Text(order.isCounter ? 'Confirm Void' : 'Confirm Reject'),
              ),
            ],
          ),
        ),
      );
      finalReason = reasonCtrl.text.trim().isEmpty
          ? (order.isCounter ? 'Voided at POS' : 'Rejected at POS')
          : reasonCtrl.text.trim();
      initialPin = pinCtrl.text.trim();
    } finally {
      reasonCtrl.dispose();
      pinCtrl.dispose();
    }
    if (confirmed != true || !mounted) return;

    setState(() => _busyOrderId = order.id);
    try {
      if (order.isCounter) {
        final saleIdToVoid = order.saleId ?? order.id;
        // Stable caller-held Idempotency-Key reused across PIN prompt & retries (`F-16`).
        final voidIdempotencyKey = 'void-$saleIdToVoid-${const Uuid().v4()}';
        Map<String, dynamic> voidRes;
        try {
          voidRes = await widget.api.voidSale(
            saleIdToVoid,
            reason: finalReason,
            pin: initialPin,
            idempotencyKey: voidIdempotencyKey,
            clientPrintMode: widget.printerConfig.clientPrintMode,
            agentId: PosPrinterService.defaultAgentId,
            paperWidthMm: widget.printerConfig.paperMm,
          );
        } on PosApiException catch (pinErr) {
          if (pinErr.isPinRequired && mounted) {
            final supervisorPin = await SupervisorPinDialog.prompt(
              context,
              title: 'Supervisor PIN to Void Bill',
              subtitle: 'Enter 4-digit supervisor PIN to void ${order.number}.',
            );
            if (supervisorPin == null || supervisorPin.isEmpty) {
              return;
            }
            voidRes = await widget.api.voidSale(
              saleIdToVoid,
              reason: finalReason,
              pin: supervisorPin,
              idempotencyKey: voidIdempotencyKey,
              clientPrintMode: widget.printerConfig.clientPrintMode,
              agentId: PosPrinterService.defaultAgentId,
              paperWidthMm: widget.printerConfig.paperMm,
            );
          } else {
            rethrow;
          }
        }
        var toastMsg = 'Counter bill ${order.number} voided.';
        if (widget.printerConfig.printingEnabled && widget.printerConfig.isConfigured) {
          try {
            var jobs = ServerPrintJob.listFromResponse(
              voidRes['print_jobs'] ?? voidRes['jobs'],
            );
            if (jobs.isEmpty && !widget.printerConfig.isCloudAgentDriver) {
              jobs = await widget.api.compilePrintJobs(
                storeId: widget.session.storeId,
                saleId: saleIdToVoid,
                kind: 'receipt',
                purpose: 'void_slip',
                payload: {
                  'bill_number': order.number,
                  'reason': finalReason,
                  'amount_reversed_paise': order.totalPaise,
                  'cashier_name': widget.session.user.name,
                  'customer_name': order.customerName,
                  'date_time_label':
                      DateFormat('dd MMM yy, hh:mm a').format(DateTime.now()),
                },
                clientPrintMode: widget.printerConfig.clientPrintMode,
                agentId: PosPrinterService.defaultAgentId,
                paperWidthMm: widget.printerConfig.paperMm,
              );
            }
            final pMsg = await PosPrinterService.executeServerPrintJobs(
              config: widget.printerConfig,
              jobs: jobs,
              api: widget.api,
              storeId: widget.session.storeId,
            );
            toastMsg = 'Bill ${order.number} voided · Void slip printed ($pMsg).';
          } catch (printErr) {
            toastMsg = 'Bill ${order.number} voided (void slip notice: $printErr).';
          }
        }
        _toast(toastMsg);
      } else {
        await widget.api.cancelOrder(
          order.id,
          reason: finalReason,
        );
        _toast('Order ${order.number} rejected/cancelled.');
      }
      widget.onOrdersMutated?.call();
      await _load();
    } catch (e) {
      _toast(humanizePosError(e), error: true);
    } finally {
      if (mounted) setState(() => _busyOrderId = null);
    }
  }

  Future<void> _returnCounterSale(PosUnifiedOrder order) async {
    if (!widget.session.isFeatureEnabled('orders.returns')) {
      _toast(
        'Returns & credit notes are currently disabled for this workspace.',
        error: true,
      );
      return;
    }
    final saleId = order.saleId ?? order.id;
    setState(() => _busyOrderId = order.id);
    Map<String, dynamic> receipt;
    try {
      receipt = await widget.api.fetchSaleReceipt(saleId);
    } catch (e) {
      if (mounted) {
        setState(() => _busyOrderId = null);
        _toast('Unable to load bill lines for return: ${humanizePosError(e)}', error: true);
      }
      return;
    }
    if (!mounted) return;
    setState(() => _busyOrderId = null);

    final rawLines = (receipt['lines'] as List? ?? const [])
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
    if (rawLines.isEmpty) {
      _toast('No returnable lines found for bill ${order.number}.', error: true);
      return;
    }

    final qtyByLineId = <String, double>{};
    for (final l in rawLines) {
      final id = (l['id'] ?? '').toString();
      final qty = double.tryParse(l['qty']?.toString() ?? '') ?? 1.0;
      if (id.isNotEmpty) qtyByLineId[id] = qty;
    }
    final reasonCtrl = TextEditingController(text: 'Customer return at counter');
    var condition = 'saleable';
    bool? confirmed;
    String reasonText = 'Customer return at counter';

    try {
      confirmed = await PosModal.show<bool>(
        context: context,
        builder: (ctx) => StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'COUNTER RETURN & CREDIT NOTE',
            title: 'Return Bill ${order.number}',
            subtitle: 'Select items & quantities to refund. Credit note prints automatically.',
            icon: Icons.assignment_return_outlined,
            maxWidth: 480,
            maxHeight: 560,
            onClose: () => Navigator.pop(ctx, false),
            body: SingleChildScrollView(
              padding: const EdgeInsets.all(18),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                mainAxisSize: MainAxisSize.min,
                children: [
                  ...rawLines.map((l) {
                    final id = (l['id'] ?? '').toString();
                    final name = (l['name'] ?? 'Item').toString();
                    final maxQty = double.tryParse(l['qty']?.toString() ?? '') ?? 1.0;
                    final curQty = qtyByLineId[id] ?? 0.0;
                    final unitPaise = (l['unit_price_paise'] as num? ?? 0).round();
                    return Container(
                      margin: const EdgeInsets.only(bottom: 8),
                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                      decoration: BoxDecoration(
                        color: PosTheme.mutedSurfaceOf(ctx),
                        borderRadius: BorderRadius.circular(11),
                        border: Border.all(color: PosTheme.borderOf(ctx)),
                      ),
                      child: Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(name, style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700)),
                                Text(
                                  'Sold: ${PosFormat.qty(maxQty)} · ${PosFormat.inr(unitPaise)}',
                                  style: TextStyle(fontSize: 11, color: PosTheme.mutedInkOf(ctx)),
                                ),
                              ],
                            ),
                          ),
                          IconButton(
                            icon: const Icon(Icons.remove_circle_outline_rounded, size: 18),
                            onPressed: curQty <= 0
                                ? null
                                : () => setModal(() {
                                      qtyByLineId[id] = (curQty - 1).clamp(0, maxQty).toDouble();
                                    }),
                          ),
                          Text(
                            PosFormat.qty(curQty),
                            style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w800),
                          ),
                          IconButton(
                            icon: const Icon(Icons.add_circle_outline_rounded, size: 18),
                            onPressed: curQty >= maxQty
                                ? null
                                : () => setModal(() {
                                      qtyByLineId[id] = (curQty + 1).clamp(0, maxQty).toDouble();
                                    }),
                          ),
                        ],
                      ),
                    );
                  }),
                  const SizedBox(height: 10),
                  DropdownButtonFormField<String>(
                    initialValue: condition,
                    isDense: true,
                    dropdownColor: PosTheme.surfaceOf(ctx),
                    borderRadius: BorderRadius.circular(12),
                    decoration: const InputDecoration(labelText: 'Returned Stock Condition'),
                    items: const [
                      DropdownMenuItem(value: 'saleable', child: Text('Saleable (restock)')),
                      DropdownMenuItem(value: 'damaged', child: Text('Damaged (bucket)')),
                      DropdownMenuItem(value: 'quarantined', child: Text('Quarantined')),
                    ],
                    onChanged: (v) => setModal(() => condition = v ?? 'saleable'),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: reasonCtrl,
                    decoration: const InputDecoration(labelText: 'Return Reason *', isDense: true),
                  ),
                ],
              ),
            ),
            footer: Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
                const SizedBox(width: 8),
                ElevatedButton.icon(
                  style: ElevatedButton.styleFrom(backgroundColor: PosTheme.amber),
                  onPressed: () => Navigator.pop(ctx, true),
                  icon: const Icon(Icons.assignment_return_rounded, size: 15),
                  label: const Text('Confirm Return'),
                ),
              ],
            ),
          ),
        ),
      );
      reasonText = reasonCtrl.text.trim().isEmpty
          ? 'Customer return at counter'
          : reasonCtrl.text.trim();
    } finally {
      reasonCtrl.dispose();
    }
    if (confirmed != true || !mounted) return;

    final reqLines = <Map<String, dynamic>>[];
    final printLines = <Map<String, dynamic>>[];
    for (final l in rawLines) {
      final id = (l['id'] ?? '').toString();
      final qty = qtyByLineId[id] ?? 0.0;
      if (id.isEmpty || qty <= 0) continue;
      final maxQty = double.tryParse(l['qty']?.toString() ?? '') ?? 1.0;
      final lineTotalPaise = (l['total_paise'] as num? ?? 0).round();
      final lineRefund = maxQty > 0 ? ((lineTotalPaise * qty) / maxQty).round() : lineTotalPaise;
      reqLines.add({'sale_line_id': id, 'qty': qty, 'condition': condition});
      printLines.add({
        'name': (l['name'] ?? 'Item').toString(),
        'qty': qty,
        'refund_paise': lineRefund,
        'total_paise': lineRefund,
      });
    }
    if (reqLines.isEmpty) {
      _toast('Select at least 1 item quantity to return.', error: true);
      return;
    }

    // Stable caller-held Idempotency-Key tied to this return attempt (`F-16`).
    final returnSignature = reqLines
        .map((l) => '${l['sale_line_id']}:${l['qty']}:${l['condition']}')
        .join('|');
    final returnIdempotencyKey =
        _pendingReturnKeys['$saleId::$returnSignature'] ??=
            'return-$saleId-${const Uuid().v4()}';

    setState(() => _busyOrderId = order.id);
    try {
      final note = await widget.api.returnSale(
        saleId: saleId,
        reason: reasonText,
        lines: reqLines,
        idempotencyKey: returnIdempotencyKey,
        clientPrintMode: widget.printerConfig.clientPrintMode,
        agentId: PosPrinterService.defaultAgentId,
        paperWidthMm: widget.printerConfig.paperMm,
      );
      _pendingReturnKeys.remove('$saleId::$returnSignature');
      final cnNumber = (note['number'] ?? 'CN-RETURN').toString();
      final refundPaise = (note['total_paise'] as num?)?.round() ??
          printLines.fold<int>(0, (s, l) => s + ((l['refund_paise'] as num?)?.round() ?? 0));
      final origTotal = (receipt['total_paise'] as num?)?.round() ?? order.totalPaise;
      final origTax = ((receipt['cgst_paise'] as num?)?.round() ?? 0) +
          ((receipt['sgst_paise'] as num?)?.round() ?? 0) +
          ((receipt['igst_paise'] as num?)?.round() ?? 0);
      final taxReversal = origTotal > 0 && origTax > 0
          ? ((origTax * refundPaise) / origTotal).round()
          : 0;

      var toastMsg = 'Credit note $cnNumber issued (${PosFormat.inr(refundPaise)}).';
      if (widget.printerConfig.printingEnabled && widget.printerConfig.isConfigured) {
        try {
          var jobs = ServerPrintJob.listFromResponse(
            note['print_jobs'] ?? note['jobs'],
          );
          if (jobs.isEmpty && !widget.printerConfig.isCloudAgentDriver) {
            jobs = await widget.api.compilePrintJobs(
              storeId: widget.session.storeId,
              saleId: saleId,
              kind: 'receipt',
              purpose: 'credit_note',
              payload: {
                if (note['id'] != null) 'credit_note_id': note['id'].toString(),
                'credit_note_number': cnNumber,
                'original_bill_number': order.number,
                'sale_number': order.number,
                'date_time_label':
                    DateFormat('dd MMM yy, hh:mm a').format(DateTime.now()),
                'cashier_name': widget.session.user.name,
                'customer_name': order.customerName,
                'reason': reasonText,
                'lines': printLines,
                'tax_reversal_paise': taxReversal,
                'refund_amount_paise': refundPaise,
                'total_paise': refundPaise,
                'refund_mode':
                    (receipt['payment_method'] ?? order.paymentMethod).toString(),
              },
              clientPrintMode: widget.printerConfig.clientPrintMode,
              agentId: PosPrinterService.defaultAgentId,
              paperWidthMm: widget.printerConfig.paperMm,
            );
          }
          final pMsg = await PosPrinterService.executeServerPrintJobs(
            config: widget.printerConfig,
            jobs: jobs,
            api: widget.api,
            storeId: widget.session.storeId,
          );
          toastMsg = 'Credit note $cnNumber issued & printed ($pMsg).';
        } catch (printErr) {
          toastMsg = 'Credit note $cnNumber issued (print notice: $printErr).';
        }
      }
      _toast(toastMsg);
      widget.onOrdersMutated?.call();
      await _load();
    } on PosApiException catch (e) {
      _toast(e.cashierDisplayMessage, error: true);
    } catch (e) {
      _toast(humanizePosError(e), error: true);
    } finally {
      if (mounted) setState(() => _busyOrderId = null);
    }
  }

  Future<void> _printHeldCartEstimate(PosHeldCart held) async {
    if (!widget.printerConfig.printingEnabled) {
      _toast('Printing is disabled on this device. Enable it in Printer Setup.', error: true);
      return;
    }
    try {
      final jobs = await widget.api.compilePrintJobs(
        storeId: widget.session.storeId,
        kind: 'receipt',
        purpose: 'estimate',
        payload: {
          'reference': held.label,
          'customer_name': held.customerName ?? '',
          'customer_phone': '',
          'notes': '',
          'items': held.lines
              .map((l) => {
                    'name': l.item.name,
                    'sku': l.item.sku,
                    'qty': l.qty,
                    'unit_price_paise': l.unitPricePaise,
                    'line_total_paise': l.lineTotalPaise,
                    'total_paise': l.lineTotalPaise,
                  })
              .toList(),
          'subtotal_paise': held.totalPaise,
          'discount_paise': 0,
          'tax_paise': 0,
          'total_paise': held.totalPaise,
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
      _toast('Estimate printed — $msg');
    } catch (e) {
      _toast('Estimate print failed: $e', error: true);
    }
  }

  Future<void> _printOrder(PosUnifiedOrder order, {required bool slip}) async {
    if (!widget.printerConfig.printingEnabled) {
      _toast('Printing is disabled on this device. Enable it in Printer Setup.', error: true);
      return;
    }
    try {
      final isCounterBill = order.isCounter;
      final jobs = await widget.api.compilePrintJobs(
        storeId: widget.session.storeId,
        orderId: isCounterBill ? null : order.id,
        saleId: isCounterBill ? (order.saleId ?? order.id) : null,
        copyType: slip ? 'store_copy' : 'customer_receipt',
        kind: 'receipt',
        purpose: 'reprint',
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
      _toast(msg);
    } catch (e) {
      _toast('Print failed: $e', error: true);
    }
  }

  String _formatTime(String iso) {
    final dt = parseServerDateTime(iso);
    if (dt == null) return '';
    return DateFormat('hh:mm a').format(dt);
  }

  @override
  Widget build(BuildContext context) {
    final dark = PosTheme.isDark(context);
    final bg = dark ? PosTheme.surfaceDark : Colors.white;
    final screenWidth = MediaQuery.sizeOf(context).width;
    final drawerWidth = widget.asDrawer ? (screenWidth > 540 ? 480.0 : screenWidth) : double.infinity;
    final contentColumn = Column(
      children: [
        // Header (compact in embedded mobile shell)
        Container(
          padding: EdgeInsets.fromLTRB(
            widget.embeddedInMobileShell ? 14 : 18,
            widget.embeddedInMobileShell ? 8 : 14,
            12,
            widget.embeddedInMobileShell ? 8 : 14,
          ),
          decoration: BoxDecoration(
            border: Border(bottom: BorderSide(color: PosTheme.borderOf(context))),
          ),
          child: Row(
            children: [
              if (!widget.asDrawer &&
                  !widget.embeddedInMobileShell &&
                  widget.onBackToWorkspaces != null) ...[
                IconButton(
                  tooltip: 'Workspaces',
                  onPressed: widget.onBackToWorkspaces,
                  icon: const Icon(Icons.home_outlined, size: 20),
                ),
                const SizedBox(width: 4),
              ],
              Icon(Icons.confirmation_num_outlined, size: 19, color: PosTheme.mutedInkOf(context)),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  widget.embeddedInMobileShell ? 'Orders & Bills' : 'Orders',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 15.5,
                    fontWeight: FontWeight.w800,
                    color: PosTheme.inkOf(context),
                  ),
                ),
              ),
              _squareIconBtn(Icons.sync_rounded, 'Refresh Orders', _load),
              if (widget.asDrawer) ...[
                const SizedBox(width: 8),
                _squareIconBtn(Icons.close_rounded, 'Close', () => Navigator.of(context).pop()),
              ],
            ],
          ),
        ),

        // 3-Tab Segmented Bar
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 10, 12, 8),
          child: Container(
            padding: const EdgeInsets.all(4),
            decoration: BoxDecoration(
              color: PosTheme.mutedSurfaceOf(context),
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: PosTheme.borderOf(context)),
            ),
            child: Row(
              children: [
                _segTab(
                  index: 0,
                  icon: Icons.fact_check_outlined,
                  label: 'Orders',
                  count: _activeOrders.length,
                  badgeColor: PosTheme.accentViolet,
                ),
                _segTab(
                  index: 1,
                  icon: Icons.pause_circle_outline_rounded,
                  label: screenWidth < 420 ? 'Held' : 'Held Orders',
                  count: widget.heldCarts.length,
                  badgeColor: PosTheme.amber,
                ),
                _segTab(
                  index: 2,
                  icon: Icons.close_rounded,
                  label: screenWidth < 420 ? 'Void' : 'Cancelled',
                  count: _cancelledOrders.length,
                  badgeColor: PosTheme.rose,
                ),
              ],
            ),
          ),
        ),

        // Offline Pending Queue Banner (if any offline sales are queued)
        if (widget.offlineQueue.isNotEmpty)
          Container(
            margin: const EdgeInsets.fromLTRB(12, 0, 12, 8),
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
            decoration: BoxDecoration(
              color: PosTheme.amberBgOf(context),
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: PosTheme.amberBorderOf(context)),
            ),
            child: Row(
              children: [
                const Icon(Icons.cloud_upload_outlined, size: 16, color: PosTheme.amber),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    '${widget.offlineQueue.length} offline bill(s) awaiting sync',
                    style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: PosTheme.amber),
                  ),
                ),
                TextButton(
                  onPressed: widget.onRetryOfflineSync,
                  style: TextButton.styleFrom(
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                    minimumSize: const Size(0, 34),
                    visualDensity: VisualDensity.standard,
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                  ),
                  child: const Text('Sync Now', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
                ),
              ],
            ),
          ),

        if (_error != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 0, 12, 8),
            child: PosErrorBanner(
              message: _error!,
              onRetry: _load,
            ),
          ),

        // Body List
        Expanded(
          child: _loading && _tab != 1
              ? const Center(child: CircularProgressIndicator())
              : _tab == 0
                  ? _buildOrderCards(_activeOrders, emptyMsg: 'No active orders or counter bills yet.')
                  : _tab == 1
                      ? _buildHeldCartsList()
                      : _buildOrderCards(_cancelledOrders, emptyMsg: 'No cancelled or voided orders.'),
        ),
      ],
    );

    if (widget.embeddedInMobileShell) {
      return ColoredBox(color: bg, child: contentColumn);
    }

    final body = Material(
      color: bg,
      elevation: widget.asDrawer ? 24 : 0,
      child: SizedBox(
        width: drawerWidth,
        height: double.infinity,
        child: SafeArea(child: contentColumn),
      ),
    );

    return widget.asDrawer ? body : Scaffold(body: body);
  }

  Widget _squareIconBtn(IconData icon, String tooltip, VoidCallback onTap) {
    return Tooltip(
      message: tooltip,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(10),
        child: Container(
          width: 34,
          height: 34,
          decoration: BoxDecoration(
            color: PosTheme.surfaceOf(context),
            borderRadius: BorderRadius.circular(10),
            border: Border.all(color: PosTheme.borderOf(context)),
          ),
          child: Icon(icon, size: 16, color: PosTheme.mutedInkOf(context)),
        ),
      ),
    );
  }

  Widget _segTab({
    required int index,
    required IconData icon,
    required String label,
    required int count,
    required Color badgeColor,
  }) {
    final active = _tab == index;
    return Expanded(
      child: InkWell(
        onTap: () => setState(() => _tab = index),
        borderRadius: BorderRadius.circular(10),
        child: Stack(
          clipBehavior: Clip.none,
          children: [
            Container(
              height: 38,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                color: active ? PosTheme.surfaceOf(context) : Colors.transparent,
                borderRadius: BorderRadius.circular(10),
                boxShadow: active
                    ? [
                        BoxShadow(
                          color: Colors.black.withValues(alpha: 0.05),
                          blurRadius: 6,
                          offset: const Offset(0, 2),
                        )
                      ]
                    : null,
              ),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(icon, size: 14, color: active ? PosTheme.inkOf(context) : PosTheme.mutedInkOf(context)),
                  const SizedBox(width: 5),
                  Flexible(
                    child: Text(
                      label,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: active ? FontWeight.w700 : FontWeight.w600,
                        color: active ? PosTheme.inkOf(context) : PosTheme.mutedInkOf(context),
                      ),
                    ),
                  ),
                ],
              ),
            ),
            if (count > 0)
              Positioned(
                top: -6,
                right: 2,
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1.5),
                  decoration: BoxDecoration(
                    color: badgeColor,
                    borderRadius: BorderRadius.circular(999),
                  ),
                  child: Text(
                    '$count',
                    style: const TextStyle(color: Colors.white, fontSize: 10, fontWeight: FontWeight.w800),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }

  Widget _buildOrderCards(List<PosUnifiedOrder> orders, {required String emptyMsg}) {
    if (orders.isEmpty) {
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(Icons.receipt_long_outlined, size: 42, color: PosTheme.mutedInkOf(context).withValues(alpha: 0.5)),
            const SizedBox(height: 10),
            Text(emptyMsg, style: TextStyle(color: PosTheme.mutedInkOf(context), fontSize: 13)),
          ],
        ),
      );
    }

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView.separated(
        padding: const EdgeInsets.fromLTRB(16, 4, 16, 20),
        itemCount: orders.length,
        separatorBuilder: (_, _) => const SizedBox(height: 12),
        itemBuilder: (ctx, i) => _buildSingleOrderCard(orders[i]),
      ),
    );
  }

  Widget _buildSingleOrderCard(PosUnifiedOrder order) {
    final busy = _busyOrderId == order.id;
    final dark = PosTheme.isDark(context);

    final (statusColor, statusBg) = switch (order.status) {
      'completed' || 'delivered' || 'picked_up' => (PosTheme.emerald, PosTheme.emeraldBgOf(context)),
      'placed' || 'awaiting_payment' => (PosTheme.amber, PosTheme.amberBgOf(context)),
      'accepted' || 'packing' || 'ready' || 'ready_for_pickup' => (PosTheme.sky, PosTheme.skyBgOf(context)),
      'partner_assigned' || 'out_for_delivery' || 'arrived' =>
        (PosTheme.accentViolet, PosTheme.accentFaintOf(context)),
      _ => (PosTheme.rose, PosTheme.roseBgOf(context)),
    };

    final (payColor, payBg) = order.paymentStatus == 'paid'
        ? (PosTheme.emerald, PosTheme.emeraldBgOf(context))
        : (PosTheme.amber, PosTheme.amberBgOf(context));

    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: dark ? PosTheme.surfaceMutedDark : Colors.white,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: PosTheme.borderOf(context)),
        boxShadow: [
          if (!dark)
            BoxShadow(
              color: Colors.black.withValues(alpha: 0.03),
              blurRadius: 12,
              offset: const Offset(0, 3),
            ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // Top row: Purple TOKEN square + Order number/pills + Right Bold Total
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // Exact Image 6 Purple TOKEN Box
              Container(
                width: 46,
                height: 46,
                padding: const EdgeInsets.all(3),
                decoration: BoxDecoration(
                  gradient: PosTheme.brandGradient,
                  borderRadius: BorderRadius.circular(12),
                ),
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Text(
                        'TOKEN',
                        style: TextStyle(
                          color: Colors.white.withValues(alpha: 0.82),
                          fontSize: 8.5,
                          fontWeight: FontWeight.w700,
                          letterSpacing: 0.5,
                        ),
                      ),
                      Text(
                        order.tokenDisplay,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          color: Colors.white,
                          fontSize: 16,
                          fontWeight: FontWeight.w900,
                          height: 1.1,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              const SizedBox(width: 11),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            order.number,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              fontSize: 13.5,
                              fontWeight: FontWeight.w800,
                              color: PosTheme.inkOf(context),
                            ),
                          ),
                        ),
                        const SizedBox(width: 6),
                        Text(
                          PosFormat.inr(order.totalPaise),
                          style: TextStyle(
                            fontSize: 14.5,
                            fontWeight: FontWeight.w800,
                            color: PosTheme.inkOf(context),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 2),
                    Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(Icons.access_time_rounded, size: 12, color: PosTheme.mutedInkOf(context)),
                        const SizedBox(width: 3),
                        Flexible(
                          child: Text(
                            _formatTime(order.createdAt),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(fontSize: 11, color: PosTheme.mutedInkOf(context)),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 6),
                    // Channel & Customer Pills
                    Wrap(
                      spacing: 5,
                      runSpacing: 5,
                      children: [
                        if (order.isCounter)
                          _miniPill(Icons.point_of_sale_rounded, 'Counter', PosTheme.emerald, PosTheme.emeraldBgOf(context))
                        else ...[
                          _miniPill(Icons.language_rounded, 'Online', PosTheme.sky, PosTheme.skyBgOf(context)),
                          _miniPill(Icons.local_shipping_outlined, _cap(order.fulfillment), PosTheme.sky, PosTheme.skyBgOf(context)),
                        ],
                        _miniPill(null, order.customerName, PosTheme.inkOf(context), PosTheme.mutedSurfaceOf(context)),
                      ],
                    ),
                    if (order.customerPhone != null && order.customerPhone!.isNotEmpty) ...[
                      const SizedBox(height: 5),
                      _miniPill(Icons.phone_outlined, order.customerPhone!, PosTheme.inkOf(context), PosTheme.mutedSurfaceOf(context)),
                    ],
                    if (order.fullAddress.isNotEmpty) ...[
                      const SizedBox(height: 5),
                      Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Icon(Icons.location_on_outlined, size: 13, color: PosTheme.mutedInkOf(context)),
                          const SizedBox(width: 3),
                          Expanded(
                            child: Text(
                              order.fullAddress,
                              maxLines: 2,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(fontSize: 11.5, color: PosTheme.mutedInkOf(context)),
                            ),
                          ),
                        ],
                      ),
                    ],
                    const SizedBox(height: 7),
                    // Status / Payment Status / Payment Method Pills (Exact Image 6)
                    Wrap(
                      spacing: 5,
                      runSpacing: 5,
                      children: [
                        _statusBadge('• ${order.status.toUpperCase()}', statusColor, statusBg),
                        _statusBadge(
                          order.paymentStatus == 'paid' ? 'PAID' : 'PAYMENT PENDING',
                          payColor,
                          payBg,
                        ),
                        _statusBadge(
                          order.paymentMethod.toUpperCase(),
                          PosTheme.mutedInkOf(context),
                          PosTheme.mutedSurfaceOf(context),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ],
          ),

          // Amber "Amount due" Banner (Exact Image 6)
          if (order.duePaise > 0 && !order.isCancelled) ...[
            const SizedBox(height: 10),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              decoration: BoxDecoration(
                color: PosTheme.amberBgOf(context),
                borderRadius: BorderRadius.circular(11),
                border: Border.all(color: PosTheme.amberBorderOf(context)),
              ),
              child: Row(
                children: [
                  const Icon(Icons.account_balance_wallet_outlined, size: 15, color: PosTheme.amber),
                  const SizedBox(width: 7),
                  const Text(
                    'Amount due',
                    style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: PosTheme.amber),
                  ),
                  const Spacer(),
                  Text(
                    PosFormat.inr(order.duePaise),
                    style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w800, color: PosTheme.amber),
                  ),
                ],
              ),
            ),
          ],

          // Itemized Lines Table (Exact Image 6)
          if (order.lines.isNotEmpty) ...[
            const SizedBox(height: 10),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              decoration: BoxDecoration(
                color: dark ? PosTheme.surfaceDark : const Color(0xFFFAFBFD),
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: PosTheme.borderOf(context)),
              ),
              child: Column(
                children: order.lines.map((line) {
                  return Padding(
                    padding: const EdgeInsets.symmetric(vertical: 3),
                    child: Row(
                      children: [
                        Text(
                          '${PosFormat.qty(line.qty)}×',
                          style: TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w700,
                            color: PosTheme.mutedInkOf(context),
                          ),
                        ),
                        const SizedBox(width: 6),
                        Expanded(
                          child: Text(
                            line.name,
                            style: TextStyle(
                              fontSize: 12.5,
                              fontWeight: FontWeight.w600,
                              color: PosTheme.inkOf(context),
                            ),
                          ),
                        ),
                        Text(
                          PosFormat.inr(line.totalPaise),
                          style: TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w700,
                            color: PosTheme.inkOf(context),
                          ),
                        ),
                      ],
                    ),
                  );
                }).toList(),
              ),
            ),
          ],

          // Exact Image 6 Orange Reject + Purple Accept Buttons for incoming Online Orders
          if (order.needsAccept) ...[
            const SizedBox(height: 10),
            Row(
              children: [
                Expanded(
                  child: SizedBox(
                    height: 38,
                    child: ElevatedButton.icon(
                      onPressed: busy ? null : () => _rejectOrCancelOrder(order),
                      icon: const Icon(Icons.close_rounded, size: 15),
                      label: const Text('Reject', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700)),
                      style: ElevatedButton.styleFrom(
                        backgroundColor: const Color(0xFFD97706),
                        foregroundColor: Colors.white,
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(11)),
                        padding: EdgeInsets.zero,
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: SizedBox(
                    height: 38,
                    child: ElevatedButton.icon(
                      onPressed: busy ? null : () => _acceptOrder(order),
                      icon: const Icon(Icons.check_rounded, size: 15),
                      label: const Text('Accept', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700)),
                      style: ElevatedButton.styleFrom(
                        backgroundColor: PosTheme.accentViolet,
                        foregroundColor: Colors.white,
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(11)),
                        padding: EdgeInsets.zero,
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ] else if (!order.isCounter &&
              !order.isCancelled &&
              _nextFulfillmentAction(order) != null) ...[
            const SizedBox(height: 10),
            Builder(
              builder: (_) {
                final action = _nextFulfillmentAction(order)!;
                return SizedBox(
                  width: double.infinity,
                  height: 36,
                  child: ElevatedButton.icon(
                    onPressed: busy ? null : () => _advanceOrder(order, action.toStatus),
                    icon: const Icon(Icons.arrow_forward_rounded, size: 15),
                    label: Text(
                      action.label,
                      style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
                    ),
                    style: ElevatedButton.styleFrom(
                      backgroundColor: PosTheme.accentViolet,
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                    ),
                  ),
                );
              },
            ),
          ],

          // Bottom Action Row: Print receipt + Print Slip + Return / Void (overflow-safe on 360 dp)
          const SizedBox(height: 10),
          LayoutBuilder(
            builder: (ctx, box) {
              final narrow = box.maxWidth < 360;
              return Row(
                children: [
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: () => _printOrder(order, slip: false),
                      icon: const Icon(Icons.print_outlined, size: 14),
                      label: Text(
                        narrow ? 'Receipt' : 'Print receipt',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontSize: 12),
                      ),
                      style: OutlinedButton.styleFrom(
                        minimumSize: const Size(0, 38),
                        padding: const EdgeInsets.symmetric(horizontal: 8),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                      ),
                    ),
                  ),
                  const SizedBox(width: 6),
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: () => _printOrder(order, slip: true),
                      icon: const Icon(Icons.receipt_outlined, size: 14),
                      label: Text(
                        narrow ? 'Slip' : 'Print Slip',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontSize: 12),
                      ),
                      style: OutlinedButton.styleFrom(
                        minimumSize: const Size(0, 38),
                        padding: const EdgeInsets.symmetric(horizontal: 8),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                      ),
                    ),
                  ),
                  if (!order.isCancelled &&
                      order.isCounter &&
                      widget.session.isFeatureEnabled('orders.returns')) ...[
                    const SizedBox(width: 6),
                    Tooltip(
                      message: 'Return & Credit Note',
                      child: InkWell(
                        onTap: busy ? null : () => _returnCounterSale(order),
                        borderRadius: BorderRadius.circular(10),
                        child: Container(
                          width: 38,
                          height: 38,
                          decoration: BoxDecoration(
                            color: PosTheme.amberBgOf(context),
                            borderRadius: BorderRadius.circular(10),
                            border: Border.all(color: PosTheme.amberBorderOf(context)),
                          ),
                          child: const Icon(Icons.assignment_return_outlined, size: 16, color: PosTheme.amber),
                        ),
                      ),
                    ),
                  ],
                  if (!order.isCancelled) ...[
                    const SizedBox(width: 6),
                    Tooltip(
                      message: order.isCounter ? 'Void Bill' : 'Cancel Order',
                      child: InkWell(
                        onTap: busy ? null : () => _rejectOrCancelOrder(order),
                        borderRadius: BorderRadius.circular(10),
                        child: Container(
                          width: 38,
                          height: 38,
                          decoration: BoxDecoration(
                            color: PosTheme.roseBgOf(context),
                            borderRadius: BorderRadius.circular(10),
                            border: Border.all(color: PosTheme.roseBorderOf(context)),
                          ),
                          child: const Icon(Icons.close_rounded, size: 16, color: PosTheme.rose),
                        ),
                      ),
                    ),
                  ],
                ],
              );
            },
          ),
        ],
      ),
    );
  }

  /// Resolves the valid next fulfillment transition respecting backend
  /// `PlaceOrder::EDGES` (never emits invalid `ready -> delivered`) (`F-29`).
  ({String toStatus, String label})? _nextFulfillmentAction(PosUnifiedOrder order) {
    final isPickup = order.fulfillment.toLowerCase().trim() == 'pickup';
    return switch (order.status) {
      'accepted' => (toStatus: 'packing', label: 'Start Packing'),
      'packing' => isPickup
          ? (toStatus: 'ready_for_pickup', label: 'Mark Ready for Pickup')
          : (toStatus: 'ready', label: 'Mark Ready for Dispatch'),
      'ready' => isPickup
          ? (toStatus: 'picked_up', label: 'Mark Picked Up')
          : (toStatus: 'out_for_delivery', label: 'Dispatch for Delivery'),
      'ready_for_pickup' => (toStatus: 'picked_up', label: 'Mark Picked Up'),
      'partner_assigned' => (toStatus: 'out_for_delivery', label: 'Dispatch for Delivery'),
      'out_for_delivery' || 'arrived' => (toStatus: 'delivered', label: 'Mark Delivered'),
      _ => null,
    };
  }

  Widget _buildHeldCartsList() {
    if (widget.heldCarts.isEmpty) {
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(Icons.pause_circle_outline_rounded, size: 42, color: PosTheme.mutedInkOf(context).withValues(alpha: 0.5)),
            const SizedBox(height: 10),
            Text('No held carts right now.', style: TextStyle(color: PosTheme.mutedInkOf(context), fontSize: 13)),
          ],
        ),
      );
    }

    return ListView.separated(
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 20),
      itemCount: widget.heldCarts.length,
      separatorBuilder: (_, _) => const SizedBox(height: 10),
      itemBuilder: (ctx, i) {
        final h = widget.heldCarts[i];
        return Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            color: PosTheme.surfaceOf(ctx),
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: PosTheme.borderOf(ctx)),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Container(
                    width: 40,
                    height: 40,
                    decoration: BoxDecoration(
                      color: PosTheme.amberBgOf(ctx),
                      borderRadius: BorderRadius.circular(11),
                    ),
                    child: const Icon(Icons.pause_rounded, color: PosTheme.amber),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          h.label,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5, color: PosTheme.inkOf(ctx)),
                        ),
                        Text(
                          '${h.lines.length} item(s) · ${PosFormat.inr(h.totalPaise)}',
                          style: TextStyle(fontSize: 12, color: PosTheme.mutedInkOf(ctx)),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              Wrap(
                spacing: 8,
                runSpacing: 6,
                alignment: WrapAlignment.end,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  OutlinedButton.icon(
                    onPressed: () => _printHeldCartEstimate(h),
                    icon: const Icon(Icons.print_outlined, size: 14),
                    label: const Text('Estimate', style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700)),
                    style: OutlinedButton.styleFrom(
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                      minimumSize: const Size(0, 36),
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(9)),
                    ),
                  ),
                  ElevatedButton(
                    onPressed: () {
                      widget.onResumeHeldCart(h);
                      if (widget.asDrawer) Navigator.of(context).pop();
                    },
                    style: ElevatedButton.styleFrom(
                      minimumSize: const Size(0, 36),
                      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
                    ),
                    child: const Text('Resume', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 12)),
                  ),
                  IconButton(
                    tooltip: 'Delete held cart',
                    icon: const Icon(Icons.delete_outline_rounded, color: PosTheme.rose, size: 19),
                    onPressed: () => widget.onDeleteHeldCart(h.id),
                  ),
                ],
              ),
            ],
          ),
        );
      },
    );
  }

  Widget _miniPill(IconData? icon, String label, Color fg, Color bg) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(7),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null) ...[
            Icon(icon, size: 11, color: fg),
            const SizedBox(width: 4),
          ],
          Text(label, style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: fg)),
        ],
      ),
    );
  }

  Widget _statusBadge(String label, Color fg, Color bg) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(6),
      ),
      child: Text(
        label,
        style: TextStyle(fontSize: 10.5, fontWeight: FontWeight.w800, color: fg, letterSpacing: 0.2),
      ),
    );
  }

  String _cap(String s) => s.isEmpty ? s : '${s[0].toUpperCase()}${s.substring(1)}';
}
