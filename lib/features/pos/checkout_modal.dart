import 'dart:async';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:qr_flutter/qr_flutter.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/pos_breakpoints.dart';
import '../../core/pos_modal.dart';
import '../../core/pos_toast.dart';
import '../../core/theme.dart';
import '../../data/pos_api_client.dart';
import '../../widgets/pos_error_state.dart';

class CheckoutResult {
  final int cashTenderPaise;
  final int changeDuePaise;
  final List<Map<String, dynamic>> payments;
  final bool printReceipt;

  const CheckoutResult({
    required this.cashTenderPaise,
    this.changeDuePaise = 0,
    required this.payments,
    required this.printReceipt,
  });
}

class _SplitRow {
  String method;
  final TextEditingController ctrl;
  final TextEditingController gcCodeCtrl;
  final TextEditingController gcPinCtrl;
  PosGiftCardLookupResult? verifiedGiftCard;
  bool lookingUpGc = false;
  String? gcError;

  _SplitRow({
    required this.method,
    String initial = '',
    String gcCode = '',
    String gcPin = '',
    this.verifiedGiftCard,
  })  : ctrl = TextEditingController(text: initial),
        gcCodeCtrl = TextEditingController(text: gcCode),
        gcPinCtrl = TextEditingController(text: gcPin);

  void dispose() {
    ctrl.dispose();
    gcCodeCtrl.dispose();
    gcPinCtrl.dispose();
  }
}

/// Retail POS Checkout & Payment Modal:
///  - Left Column: Dark Navy `AMOUNT DUE` (with shipping/discount/cess summary),
///    Attached Customer Live Loyalty Points,
///    and `Split Tender (Multi-Pay)` toggle
///  - Right Column: `PAYMENT METHOD` 2-col grid strictly controlled by backend `payment_gateways` + `tender_flags`
///    (graceful fallback to Cash/Card/UPI when no online gateway is active — ZERO `.first` crash!)
///  - Cash Tender quick chips (`Exact`, `+5`, `+10`, `+20`, `+50`, `Clear`) + `RECEIVED ₹` + live `Change Due`
///    with STRICT short-cash guard (shows exact shortfall & disables Pay button — ZERO silent clamping!)
///  - Split Tender guard blocking non-cash overpayment (`card + upi + ... > totalPayablePaise`)
///  - Live Dynamic UPI QR via `POST /stores/{store}/pos/dynamic-qr` + 3s status polling + CFD broadcast
class PosCheckoutModal extends StatefulWidget {
  final PosApiClient api;
  final PosSession session;
  final CartTotals totals;
  final PosCustomer? customer;
  final bool isOnline;
  final bool defaultAutoPrint;
  final List<String> activePaymentGateways;
  final PosTenderFlags tenderFlags;
  final VoidCallback? onNeedCustomer;
  final void Function({String? qrString, String? provider})? onPaymentStateChanged;

  const PosCheckoutModal({
    super.key,
    required this.api,
    required this.session,
    required this.totals,
    required this.customer,
    required this.isOnline,
    required this.defaultAutoPrint,
    required this.activePaymentGateways,
    required this.tenderFlags,
    this.onNeedCustomer,
    this.onPaymentStateChanged,
  });

  @override
  State<PosCheckoutModal> createState() => _PosCheckoutModalState();
}

class _PosCheckoutModalState extends State<PosCheckoutModal> {
  String _method = 'cash'; // cash | card | other | upi | upi_qr | gift_voucher
  bool _isSplitTender = false;
  late final TextEditingController _cashTenderCtrl;
  late bool _printReceipt;

  final List<_SplitRow> _splitRows = [];

  // Live Gift Card Lookup State (single-tender gift_voucher mode)
  final TextEditingController _gcCodeCtrl = TextEditingController();
  final TextEditingController _gcPinCtrl = TextEditingController();
  bool _lookingUpGc = false;
  PosGiftCardLookupResult? _verifiedGiftCard;
  String? _gcError;

  // Live Backend Dynamic UPI QR State
  bool _qrViewOpen = false;
  bool _loadingQr = false;
  String? _qrString;
  String? _qrVpa;
  String? _qrProvider;
  String? _qrTxnId;
  String? _qrError;
  bool _qrPaid = false;
  int _qrSecondsLeft = 300;
  Timer? _qrPollTimer;
  Timer? _qrCountdownTimer;

  @override
  void initState() {
    super.initState();
    _printReceipt = widget.defaultAutoPrint;
    _cashTenderCtrl = TextEditingController(
      text: (widget.totals.grandTotalPaise / 100.0).toStringAsFixed(2),
    );
    _splitRows.addAll([
      _SplitRow(
        method: 'cash',
        initial: (widget.totals.grandTotalPaise / 100.0).toStringAsFixed(2),
      ),
      _SplitRow(method: 'card', initial: ''),
    ]);
  }

  @override
  void dispose() {
    _stopQrTimers();
    _cashTenderCtrl.dispose();
    _gcCodeCtrl.dispose();
    _gcPinCtrl.dispose();
    for (final r in _splitRows) {
      r.dispose();
    }
    super.dispose();
  }

  void _stopQrTimers() {
    _qrPollTimer?.cancel();
    _qrCountdownTimer?.cancel();
    _qrPollTimer = null;
    _qrCountdownTimer = null;
  }

  int get _totalDuePaise => widget.totals.grandTotalPaise;

  int get _enteredCashPaise {
    final raw = double.tryParse(_cashTenderCtrl.text.trim());
    if (raw == null || !raw.isFinite || raw < 0) return 0;
    return (raw * 100).round();
  }

  int get _cashShortfallPaise =>
      (!_isSplitTender && _method == 'cash' && _enteredCashPaise < _totalDuePaise)
          ? (_totalDuePaise - _enteredCashPaise)
          : 0;

  int get _changeDuePaise =>
      (_enteredCashPaise - _totalDuePaise).clamp(0, 1 << 30);

  ({
    int cashSum,
    int nonCashSum,
    int totalSum,
    String? giftCardError,
  }) _analyzeSplit() {
    var cashSum = 0;
    var nonCashSum = 0;
    String? giftCardError;

    for (final row in _splitRows) {
      final raw = double.tryParse(row.ctrl.text.trim()) ?? 0.0;
      if (!raw.isFinite || raw <= 0) continue;
      final paise = (raw * 100).round();
      if (paise <= 0) continue;
      if (row.method == 'gift_voucher') {
        final gcCode =
            (row.verifiedGiftCard?.code ?? row.gcCodeCtrl.text).trim();
        if (gcCode.isEmpty) {
          giftCardError ??=
              'Enter a gift card code for the Gift Card payment row.';
        } else if (row.verifiedGiftCard != null &&
            row.verifiedGiftCard!.valid &&
            paise > row.verifiedGiftCard!.balancePaise) {
          giftCardError =
              'Gift card ${row.verifiedGiftCard!.code} amount (${PosFormat.inr(paise)}) exceeds balance (${PosFormat.inr(row.verifiedGiftCard!.balancePaise)}).';
        }
      }
      if (row.method == 'cash') {
        cashSum += paise;
      } else {
        nonCashSum += paise;
      }
    }
    return (
      cashSum: cashSum,
      nonCashSum: nonCashSum,
      totalSum: cashSum + nonCashSum,
      giftCardError: giftCardError,
    );
  }

  String? get _validationError {
    final grand = _totalDuePaise;
    if (_qrViewOpen) return null;

    if (!_isSplitTender) {
      if (_method == 'cash' && _enteredCashPaise < grand) {
        return 'Cash tender is short by ${PosFormat.inr(grand - _enteredCashPaise)}. Enter at least ${PosFormat.inr(grand)}.';
      }
      if (_method == 'gift_voucher') {
        final gcCode = (_verifiedGiftCard?.code ?? _gcCodeCtrl.text).trim();
        if (gcCode.isEmpty) {
          return 'Enter a gift card code to redeem a Gift Card.';
        }
        if (_verifiedGiftCard != null &&
            _verifiedGiftCard!.valid &&
            _verifiedGiftCard!.balancePaise < grand) {
          final rem = grand - _verifiedGiftCard!.balancePaise;
          return 'Gift card balance (${PosFormat.inr(_verifiedGiftCard!.balancePaise)}) is ${PosFormat.inr(rem)} short. Tap "Split Remaining" for partial redemption.';
        }
      }
      return null;
    }

    final split = _analyzeSplit();
    if (split.giftCardError != null) {
      return split.giftCardError;
    }
    if (split.nonCashSum > grand) {
      final over = split.nonCashSum - grand;
      return 'Non-cash split tender (${PosFormat.inr(split.nonCashSum)}) exceeds Amount Due by ${PosFormat.inr(over)}.';
    }
    if (split.totalSum < grand) {
      return 'Split tender short by ${PosFormat.inr(grand - split.totalSum)}.';
    }
    return null;
  }

  Future<void> _lookupSingleGiftCard() async {
    final code = _gcCodeCtrl.text.trim().toUpperCase();
    if (code.isEmpty) {
      setState(() => _gcError = 'Enter a gift card code to check balance.');
      return;
    }
    if (!widget.isOnline) {
      setState(() => _gcError = 'Gift card lookup requires an online connection.');
      return;
    }
    setState(() {
      _lookingUpGc = true;
      _gcError = null;
    });
    try {
      final res = await widget.api.lookupGiftCard(
        code,
        pin: _gcPinCtrl.text.trim().isNotEmpty ? _gcPinCtrl.text.trim() : null,
      );
      if (!mounted) return;
      if (!res.valid) {
        setState(() {
          _lookingUpGc = false;
          _verifiedGiftCard = null;
          _gcError = res.error ?? 'Invalid gift card.';
        });
        return;
      }
      setState(() {
        _lookingUpGc = false;
        _verifiedGiftCard = res;
        _gcCodeCtrl.text = res.code;
        _gcError = null;
      });
    } on PosApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _lookingUpGc = false;
        _verifiedGiftCard = null;
        _gcError = e.isFeatureDisabled
            ? (e.message.isNotEmpty
                ? e.message
                : 'Gift cards are currently disabled for this workspace.')
            : e.cashierDisplayMessage;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _lookingUpGc = false;
        _verifiedGiftCard = null;
        _gcError = humanizePosError(e);
      });
    }
  }

  void _switchToGiftCardSplit() {
    final card = _verifiedGiftCard;
    if (card == null || !card.valid) return;
    final grand = _totalDuePaise;
    final redeemable = card.balancePaise < grand ? card.balancePaise : grand;
    final remaining = (grand - redeemable).clamp(0, grand);
    for (final r in _splitRows) {
      r.dispose();
    }
    _splitRows
      ..clear()
      ..addAll([
        _SplitRow(
          method: 'gift_voucher',
          initial: (redeemable / 100.0).toStringAsFixed(2),
          gcCode: card.code,
          gcPin: _gcPinCtrl.text.trim(),
          verifiedGiftCard: card,
        ),
        _SplitRow(
          method: 'cash',
          initial: (remaining / 100.0).toStringAsFixed(2),
        ),
      ]);
    setState(() => _isSplitTender = true);
  }

  Future<void> _lookupSplitGiftCard(int rowIndex) async {
    if (rowIndex < 0 || rowIndex >= _splitRows.length) return;
    final row = _splitRows[rowIndex];
    final code = row.gcCodeCtrl.text.trim().toUpperCase();
    if (code.isEmpty) {
      setState(() => row.gcError = 'Enter a gift card code.');
      return;
    }
    if (!widget.isOnline) {
      setState(() => row.gcError = 'Gift card lookup requires an online connection.');
      return;
    }
    setState(() {
      row.lookingUpGc = true;
      row.gcError = null;
    });
    try {
      final res = await widget.api.lookupGiftCard(
        code,
        pin: row.gcPinCtrl.text.trim().isNotEmpty ? row.gcPinCtrl.text.trim() : null,
      );
      if (!mounted) return;
      if (!res.valid) {
        setState(() {
          row.lookingUpGc = false;
          row.verifiedGiftCard = null;
          row.gcError = res.error ?? 'Invalid gift card.';
        });
        return;
      }
      var otherSum = 0;
      for (var j = 0; j < _splitRows.length; j++) {
        if (j == rowIndex) continue;
        otherSum +=
            ((double.tryParse(_splitRows[j].ctrl.text.trim()) ?? 0) * 100).round();
      }
      final remainingDue = (_totalDuePaise - otherSum).clamp(0, _totalDuePaise);
      final redeemable =
          res.balancePaise < remainingDue ? res.balancePaise : remainingDue;
      setState(() {
        row.lookingUpGc = false;
        row.verifiedGiftCard = res;
        row.gcCodeCtrl.text = res.code;
        row.gcError = null;
        row.ctrl.text = (redeemable / 100.0).toStringAsFixed(2);
      });
    } on PosApiException catch (e) {
      if (!mounted) return;
      setState(() {
        row.lookingUpGc = false;
        row.verifiedGiftCard = null;
        row.gcError = e.isFeatureDisabled
            ? (e.message.isNotEmpty
                ? e.message
                : 'Gift cards are currently disabled for this workspace.')
            : e.cashierDisplayMessage;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        row.lookingUpGc = false;
        row.verifiedGiftCard = null;
        row.gcError = humanizePosError(e);
      });
    }
  }

  bool get _canSubmit => !_loadingQr && _validationError == null;

  String get _dynamicQrGatewayLabel {
    final preferred = widget.activePaymentGateways
        .map((g) => g.trim())
        .where((g) => g.isNotEmpty && g.toLowerCase() != 'upi_qr')
        .toList();
    if (preferred.isNotEmpty) return preferred.first.toUpperCase();
    if (widget.activePaymentGateways.isNotEmpty &&
        widget.activePaymentGateways.first.trim().isNotEmpty) {
      return widget.activePaymentGateways.first.trim().toUpperCase();
    }
    return 'UPI';
  }

  Future<void> _openAndGenerateDynamicQr() async {
    if (!widget.isOnline) {
      setState(() {
        _qrViewOpen = true;
        _qrError = 'Dynamic UPI QR requires an active internet connection.';
      });
      return;
    }
    _stopQrTimers();
    setState(() {
      _method = 'upi_qr';
      _qrViewOpen = true;
      _loadingQr = true;
      _qrString = null;
      _qrError = null;
      _qrPaid = false;
      _qrSecondsLeft = 300;
    });

    final orderRef = 'ORD-${DateFormat('yyyyMMddHHmmss').format(DateTime.now())}';
    try {
      final res = await widget.api.createDynamicUpiQr(
        widget.session.storeId,
        amountPaise: _totalDuePaise,
        orderRef: orderRef,
      );
      if (!mounted) return;

      final success = res['success'] != false;
      final qrStr = (res['qr_string'] ?? res['upi_intent'] ?? res['qr_data'] ?? '').toString().trim();
      final provider = (res['provider'] ?? _dynamicQrGatewayLabel.toLowerCase()).toString();
      final txnId = (res['transaction_id'] ?? res['merchant_transaction_id'] ?? '').toString();
      final vpa = (res['vpa'] ?? '').toString();

      if (!success || qrStr.isEmpty) {
        setState(() {
          _loadingQr = false;
          _qrString = null;
          _qrError = (res['error'] ??
                  'Payment gateway did not return a Dynamic UPI QR. Verify gateway credentials in Store Console → Payment Gateways.')
              .toString();
        });
        return;
      }

      setState(() {
        _loadingQr = false;
        _qrString = qrStr;
        _qrVpa = vpa.isNotEmpty ? vpa : null;
        _qrProvider = provider;
        _qrTxnId = txnId;
      });

      widget.onPaymentStateChanged?.call(
        qrString: qrStr,
        provider: provider,
      );

      // 5-minute countdown timer
      _qrCountdownTimer = Timer.periodic(const Duration(seconds: 1), (t) {
        if (!mounted) {
          t.cancel();
          return;
        }
        if (_qrSecondsLeft <= 1) {
          t.cancel();
          setState(() => _qrSecondsLeft = 0);
        } else {
          setState(() => _qrSecondsLeft--);
        }
      });

      // Live gateway status poll every 3s
      if (txnId.isNotEmpty) {
        _qrPollTimer = Timer.periodic(const Duration(seconds: 3), (t) async {
          if (!mounted || _qrPaid) {
            t.cancel();
            return;
          }
          try {
            final st = await widget.api.checkDynamicUpiStatus(
              widget.session.storeId,
              txnId,
              provider: provider,
            );
            final status = (st['status'] ?? '').toString().toLowerCase();
            final paid = st['paid'] == true ||
                status == 'paid' ||
                status == 'completed' ||
                status == 'success';
            if (paid && mounted) {
              _stopQrTimers();
              setState(() => _qrPaid = true);
              await Future<void>.delayed(const Duration(milliseconds: 700));
              if (mounted) _complete(forceMethod: 'upi');
            }
          } catch (_) {}
        });
      }
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loadingQr = false;
        _qrString = null;
        _qrError = humanizePosError(e);
      });
    }
  }

  void _complete({String? forceMethod}) {
    final grand = _totalDuePaise;
    final method = forceMethod ?? _method;

    if (!_isSplitTender) {
      if (method == 'upi_qr' && forceMethod == null) {
        if (!_qrViewOpen) {
          _openAndGenerateDynamicQr();
          return;
        }
        Navigator.of(context).pop(CheckoutResult(
          cashTenderPaise: 0,
          payments: [
            {'method': 'upi', 'amount_paise': grand}
          ],
          printReceipt: _printReceipt,
        ));
        return;
      }

      if (method == 'cash') {
        if (_enteredCashPaise < grand) {
          _showErr('Cash tender is short by ${PosFormat.inr(grand - _enteredCashPaise)}.');
          return;
        }
        final tendered = _enteredCashPaise;
        Navigator.of(context).pop(CheckoutResult(
          cashTenderPaise: tendered,
          changeDuePaise: (tendered - grand).clamp(0, 1 << 30),
          payments: [
            {'method': 'cash', 'amount_paise': tendered}
          ],
          printReceipt: _printReceipt,
        ));
        return;
      }

      if (method == 'gift_voucher') {
        final gcCode = (_verifiedGiftCard?.code ?? _gcCodeCtrl.text).trim().toUpperCase();
        final gcPin = _gcPinCtrl.text.trim();
        if (gcCode.isEmpty) {
          setState(() => _gcError = 'Enter a gift card code to redeem a Gift Card.');
          _showErr('Enter a gift card code to redeem a Gift Card.');
          return;
        }
        if (_verifiedGiftCard != null &&
            _verifiedGiftCard!.valid &&
            _verifiedGiftCard!.balancePaise < grand) {
          _showErr(
            'Gift card balance (${PosFormat.inr(_verifiedGiftCard!.balancePaise)}) is less than Amount Due. Use Split Remaining for partial redemption.',
          );
          return;
        }
        Navigator.of(context).pop(CheckoutResult(
          cashTenderPaise: 0,
          payments: [
            {
              'method': 'gift_voucher',
              'amount_paise': grand,
              'gift_card_code': gcCode,
              'reference': gcCode,
              if (gcPin.isNotEmpty) 'gift_card_pin': gcPin,
            }
          ],
          printReceipt: _printReceipt,
        ));
        return;
      }

      Navigator.of(context).pop(CheckoutResult(
        cashTenderPaise: 0,
        payments: [
          {'method': method == 'upi_qr' ? 'upi' : method, 'amount_paise': grand}
        ],
        printReceipt: _printReceipt,
      ));
      return;
    }

    // Multi-Tender Split Validation
    final list = <Map<String, dynamic>>[];
    var nonCashSum = 0;
    var cashTotal = 0;
    for (final row in _splitRows) {
      final raw = double.tryParse(row.ctrl.text.trim()) ?? 0.0;
      if (!raw.isFinite || raw <= 0) continue;
      final paise = (raw * 100).round();
      if (paise <= 0) continue;
      final m = row.method == 'upi_qr' ? 'upi' : row.method;
      if (m == 'gift_voucher') {
        final gcCode =
            (row.verifiedGiftCard?.code ?? row.gcCodeCtrl.text).trim().toUpperCase();
        final gcPin = row.gcPinCtrl.text.trim();
        if (gcCode.isEmpty) {
          setState(() => row.gcError = 'Enter a gift card code.');
          _showErr('Enter a gift card code for the Gift Card payment row.');
          return;
        }
        if (row.verifiedGiftCard != null &&
            row.verifiedGiftCard!.valid &&
            paise > row.verifiedGiftCard!.balancePaise) {
          _showErr(
            'Gift card ${row.verifiedGiftCard!.code} amount exceeds verified balance (${PosFormat.inr(row.verifiedGiftCard!.balancePaise)}).',
          );
          return;
        }
        list.add({
          'method': 'gift_voucher',
          'amount_paise': paise,
          'gift_card_code': gcCode,
          'reference': gcCode,
          if (gcPin.isNotEmpty) 'gift_card_pin': gcPin,
        });
      } else {
        list.add({'method': m, 'amount_paise': paise});
      }
      if (m == 'cash') {
        cashTotal += paise;
      } else {
        nonCashSum += paise;
      }
    }

    if (nonCashSum > grand) {
      _showErr(
        'Non-cash tender (${PosFormat.inr(nonCashSum)}) cannot exceed Amount Due (${PosFormat.inr(grand)}).',
      );
      return;
    }

    final totalSum = cashTotal + nonCashSum;
    if (list.isEmpty || totalSum < grand) {
      _showErr(
        'Split total (${PosFormat.inr(totalSum)}) is less than Amount Due (${PosFormat.inr(grand)}).',
      );
      return;
    }

    final changeDue = (cashTotal - (grand - nonCashSum)).clamp(0, 1 << 30);
    Navigator.of(context).pop(CheckoutResult(
      cashTenderPaise: cashTotal,
      changeDuePaise: changeDue,
      payments: list,
      printReceipt: _printReceipt,
    ));
  }

  void _showErr(String msg) {
    if (!mounted) return;
    PosToast.error(msg);
  }

  bool get _giftCardsAllowed =>
      widget.tenderFlags.giftVoucherEnabled &&
      widget.session.isFeatureEnabled('online_store.gift_cards');

  List<String> get _allowedSplitMethods => [
        'cash',
        'card',
        'upi',
        if (_giftCardsAllowed) 'gift_voucher',
        'other',
      ];

  @override
  Widget build(BuildContext context) {
    final grand = _totalDuePaise;
    final hasDynamicQr = widget.tenderFlags.hasDynamicQr;
    final hasManualUpi = widget.tenderFlags.hasManualUpi || !hasDynamicQr;
    final hasGiftVoucher = _giftCardsAllowed;
    final canSubmit = _canSubmit;
    final isCompact = PosBreakpoints.isCompactContext(context);

    final printCheckbox = InkWell(
      onTap: () => setState(() => _printReceipt = !_printReceipt),
      borderRadius: BorderRadius.circular(10),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          SizedBox(
            width: 24,
            height: 24,
            child: Checkbox(
              value: _printReceipt,
              activeColor: PosTheme.accentViolet,
              onChanged: (v) => setState(() => _printReceipt = v ?? false),
            ),
          ),
          const SizedBox(width: 8),
          Flexible(
            child: Text(
              'Print thermal receipt',
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontSize: 12.5,
                fontWeight: FontWeight.w600,
                color: PosTheme.inkOf(context),
              ),
            ),
          ),
        ],
      ),
    );

    final cancelBtn = OutlinedButton(
      onPressed: () {
        _stopQrTimers();
        Navigator.of(context).pop();
      },
      style: OutlinedButton.styleFrom(
        padding: EdgeInsets.symmetric(
          horizontal: isCompact ? 14 : 18,
          vertical: isCompact ? 10 : 12,
        ),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(11)),
      ),
      child: const Text('Cancel', style: TextStyle(fontWeight: FontWeight.w700)),
    );

    final completeBtn = Opacity(
      opacity: canSubmit ? 1 : 0.45,
      child: DecoratedBox(
        decoration: BoxDecoration(
          gradient: PosTheme.payGradient,
          borderRadius: BorderRadius.circular(12),
          boxShadow: canSubmit
              ? [
                  BoxShadow(
                    color: PosTheme.accentViolet.withValues(alpha: 0.28),
                    blurRadius: 12,
                    offset: const Offset(0, 4),
                  ),
                ]
              : null,
        ),
        child: ElevatedButton.icon(
          key: const ValueKey('checkout-complete-btn'),
          onPressed: canSubmit ? _complete : null,
          icon: Icon(
            _qrViewOpen ? Icons.verified_rounded : Icons.check_rounded,
            size: 17,
            color: Colors.white,
          ),
          label: Text(
            _qrViewOpen ? 'Mark UPI Paid' : 'Complete payment',
            style: const TextStyle(fontWeight: FontWeight.w800, color: Colors.white),
          ),
          style: ElevatedButton.styleFrom(
            backgroundColor: Colors.transparent,
            disabledBackgroundColor: Colors.transparent,
            shadowColor: Colors.transparent,
            minimumSize: Size(isCompact ? double.infinity : 0, isCompact ? 48 : 44),
            padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 12),
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
          ),
        ),
      ),
    );

    return PosGradientModal(
      eyebrow: 'CHECKOUT & TENDER',
      title: _qrViewOpen ? 'Scan & Pay via UPI QR' : 'Take payment',
      subtitle: _qrViewOpen
          ? 'Live gateway QR · Auto-confirms when customer pays'
          : (widget.isOnline
              ? 'Select method and complete'
              : (widget.session.isFeatureEnabled('pos.offline_sales')
                  ? 'Offline Mode — queues in local SQLite outbox'
                  : 'Offline — Reconnect to complete payment (offline sales disabled)')),
      icon: _qrViewOpen ? Icons.qr_code_2_rounded : Icons.payments_outlined,
      headerAction: _qrViewOpen
          ? PosGradientModal.headerPillButton(
              icon: Icons.arrow_back_rounded,
              label: 'All Methods',
              onTap: () {
                _stopQrTimers();
                setState(() {
                  _qrViewOpen = false;
                  _method = 'cash';
                });
                widget.onPaymentStateChanged?.call(qrString: null);
              },
            )
          : null,
      maxWidth: 760,
      maxHeight: 720,
      body: SingleChildScrollView(
        keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
        padding: EdgeInsets.all(isCompact ? 14 : 20),
        child: _qrViewOpen
            ? _buildDynamicQrBody(grand)
            : LayoutBuilder(
                builder: (ctx, box) {
                  final wide = box.maxWidth >= 600;
                  final left = _buildLeftColumn(grand);
                  final right = _buildRightColumn(
                    grand: grand,
                    hasDynamicQr: hasDynamicQr,
                    hasManualUpi: hasManualUpi,
                    hasGiftVoucher: hasGiftVoucher,
                  );
                  if (wide) {
                    return Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Expanded(child: left),
                        const SizedBox(width: 20),
                        Expanded(child: right),
                      ],
                    );
                  }
                  return Column(
                    children: [
                      left,
                      const SizedBox(height: 16),
                      right,
                    ],
                  );
                },
              ),
      ),
      footer: isCompact
          ? Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    Expanded(child: printCheckbox),
                    const SizedBox(width: 8),
                    cancelBtn,
                  ],
                ),
                const SizedBox(height: 10),
                completeBtn,
              ],
            )
          : Row(
              children: [
                Expanded(child: printCheckbox),
                const SizedBox(width: 10),
                cancelBtn,
                const SizedBox(width: 10),
                completeBtn,
              ],
            ),
    );
  }

  Widget _buildLeftColumn(int grand) {
    final customer = widget.customer;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        // Dark Navy AMOUNT DUE Banner with Retail Bill Breakdown
        Container(
          padding: const EdgeInsets.symmetric(vertical: 22, horizontal: 16),
          decoration: BoxDecoration(
            color: const Color(0xFF0F172A),
            borderRadius: BorderRadius.circular(18),
          ),
          child: Column(
            children: [
              const Text(
                'AMOUNT DUE',
                style: TextStyle(
                  color: Color(0xFF94A3B8),
                  fontSize: 10.5,
                  fontWeight: FontWeight.w800,
                  letterSpacing: 1.2,
                ),
              ),
              const SizedBox(height: 6),
              Text(
                PosFormat.inr(grand),
                style: const TextStyle(
                  color: Colors.white,
                  fontSize: 34,
                  fontWeight: FontWeight.w900,
                  letterSpacing: -0.8,
                ),
              ),
              if (widget.totals.totalDiscountPaise > 0 ||
                  widget.totals.shippingPaise > 0 ||
                  widget.totals.cessPaise > 0) ...[
                const SizedBox(height: 10),
                Wrap(
                  spacing: 10,
                  runSpacing: 4,
                  alignment: WrapAlignment.center,
                  children: [
                    if (widget.totals.totalDiscountPaise > 0)
                      _amountPill(
                        'Savings -${PosFormat.inr(widget.totals.totalDiscountPaise)}',
                        const Color(0xFF34D399),
                      ),
                    if (widget.totals.shippingPaise > 0)
                      _amountPill(
                        'Delivery +${PosFormat.inr(widget.totals.shippingPaise)}',
                        const Color(0xFF93C5FD),
                      ),
                    if (widget.totals.cessPaise > 0)
                      _amountPill(
                        'Cess +${PosFormat.inr(widget.totals.cessPaise)}',
                        const Color(0xFFFCD34D),
                      ),
                  ],
                ),
              ],
            ],
          ),
        ),
        const SizedBox(height: 14),

        // Attached Customer Live Loyalty Points
        if (customer != null) ...[
          Container(
            key: const ValueKey('checkout-customer-balances'),
            padding: const EdgeInsets.all(13),
            decoration: BoxDecoration(
              color: PosTheme.mutedSurfaceOf(context),
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: PosTheme.borderOf(context)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Container(
                      width: 30,
                      height: 30,
                      decoration: BoxDecoration(
                        color: PosTheme.accentViolet.withValues(alpha: 0.14),
                        shape: BoxShape.circle,
                      ),
                      child: Center(
                        child: Text(
                          customer.name.trim().isNotEmpty
                              ? customer.name.trim()[0].toUpperCase()
                              : 'C',
                          style: const TextStyle(
                            fontSize: 13,
                            fontWeight: FontWeight.w800,
                            color: PosTheme.accentViolet,
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(width: 9),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            customer.name,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              fontSize: 13,
                              fontWeight: FontWeight.w800,
                              color: PosTheme.inkOf(context),
                            ),
                          ),
                          if (customer.phone.isNotEmpty)
                            Text(
                              customer.phone,
                              style: TextStyle(
                                fontSize: 11,
                                color: PosTheme.mutedInkOf(context),
                              ),
                            ),
                        ],
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                Row(
                  children: [
                    _balanceChip(
                      label: 'Points',
                      value: '${customer.loyaltyPoints} pts',
                      color: PosTheme.accentViolet,
                    ),
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(height: 14),
        ],

        // Split Billing Toggle
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 4),
          child: Wrap(
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: 8,
            runSpacing: 4,
            children: [
              Text(
                'Need split billing?',
                style: TextStyle(fontSize: 12, color: PosTheme.mutedInkOf(context)),
              ),
              InkWell(
                key: const ValueKey('checkout-split-toggle'),
                onTap: () => setState(() => _isSplitTender = !_isSplitTender),
                child: Text(
                  _isSplitTender ? 'Single Tender' : 'Split Tender (Multi-Pay)',
                  style: const TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w800,
                    color: PosTheme.accentViolet,
                  ),
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }

  Widget _amountPill(String text, Color color) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: Colors.white.withValues(alpha: 0.08),
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(
        text,
        style: TextStyle(fontSize: 10.5, fontWeight: FontWeight.w700, color: color),
      ),
    );
  }

  Widget _balanceChip({
    required String label,
    required String value,
    required Color color,
  }) {
    return Expanded(
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
        decoration: BoxDecoration(
          color: PosTheme.surfaceOf(context),
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: PosTheme.borderOf(context)),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              label,
              style: TextStyle(
                fontSize: 9.5,
                fontWeight: FontWeight.w700,
                color: PosTheme.mutedInkOf(context),
              ),
            ),
            const SizedBox(height: 1),
            Text(
              value,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontSize: 11.5,
                fontWeight: FontWeight.w800,
                color: color,
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildRightColumn({
    required int grand,
    required bool hasDynamicQr,
    required bool hasManualUpi,
    required bool hasGiftVoucher,
  }) {
    final err = _validationError;

    if (_isSplitTender) {
      final allowed = _allowedSplitMethods;
      final split = _analyzeSplit();
      final splitChange =
          (split.cashSum - (grand - split.nonCashSum)).clamp(0, 1 << 30);

      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Text(
                'SPLIT TENDERS',
                style: TextStyle(
                  fontSize: 10.5,
                  fontWeight: FontWeight.w800,
                  letterSpacing: 0.8,
                  color: PosTheme.mutedInkOf(context),
                ),
              ),
              const Spacer(),
              TextButton.icon(
                onPressed: () =>
                    setState(() => _splitRows.add(_SplitRow(method: allowed.first))),
                icon: const Icon(Icons.add_rounded, size: 15),
                label: const Text(
                  'Add Row',
                  style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          for (var i = 0; i < _splitRows.length; i++)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Container(
                padding: const EdgeInsets.all(8),
                decoration: BoxDecoration(
                  color: PosTheme.mutedSurfaceOf(context),
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: PosTheme.borderOf(context)),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      children: [
                        DropdownButtonHideUnderline(
                          child: DropdownButton<String>(
                            key: ValueKey('split-method-$i'),
                            value: allowed.contains(_splitRows[i].method)
                                ? _splitRows[i].method
                                : allowed.first,
                            isDense: true,
                            dropdownColor: PosTheme.surfaceOf(context),
                            borderRadius: BorderRadius.circular(12),
                            style: TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w700,
                              color: PosTheme.inkOf(context),
                            ),
                            items: allowed
                                .map(
                                  (m) => DropdownMenuItem(
                                    value: m,
                                    child: Text(m == 'gift_voucher'
                                        ? 'GIFT CARD'
                                        : m.replaceAll('_', ' ').toUpperCase()),
                                  ),
                                )
                                .toList(),
                            onChanged: (v) {
                              if (v != null) {
                                setState(() => _splitRows[i].method = v);
                              }
                            },
                          ),
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: SizedBox(
                            height: 36,
                            child: TextField(
                              key: ValueKey('split-amount-$i'),
                              controller: _splitRows[i].ctrl,
                              keyboardType:
                                  const TextInputType.numberWithOptions(decimal: true),
                              onChanged: (_) => setState(() {}),
                              decoration: const InputDecoration(
                                prefixText: '₹ ',
                                hintText: '0.00',
                                isDense: true,
                                contentPadding:
                                    EdgeInsets.symmetric(horizontal: 8, vertical: 8),
                              ),
                            ),
                          ),
                        ),
                        const SizedBox(width: 6),
                        OutlinedButton(
                          onPressed: () {
                            var otherSum = 0;
                            for (var j = 0; j < _splitRows.length; j++) {
                              if (j == i) continue;
                              otherSum +=
                                  ((double.tryParse(_splitRows[j].ctrl.text.trim()) ?? 0) *
                                          100)
                                      .round();
                            }
                            var rem = (grand - otherSum).clamp(0, grand);
                            if (_splitRows[i].method == 'gift_voucher' &&
                                _splitRows[i].verifiedGiftCard != null &&
                                _splitRows[i].verifiedGiftCard!.valid) {
                              final bal = _splitRows[i].verifiedGiftCard!.balancePaise;
                              if (bal < rem) rem = bal;
                            }
                            setState(
                              () => _splitRows[i].ctrl.text = (rem / 100.0).toStringAsFixed(2),
                            );
                          },
                          style: OutlinedButton.styleFrom(
                            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                            minimumSize: const Size(0, 34),
                            visualDensity: VisualDensity.standard,
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                          ),
                          child: const Text('Fill', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
                        ),
                        if (_splitRows.length > 1)
                          IconButton(
                            icon: const Icon(Icons.close_rounded, size: 16),
                            onPressed: () => setState(() {
                              _splitRows[i].dispose();
                              _splitRows.removeAt(i);
                            }),
                          ),
                      ],
                    ),
                    if (_splitRows[i].method == 'gift_voucher') ...[
                      const SizedBox(height: 8),
                      Row(
                        children: [
                          Expanded(
                            flex: 3,
                            child: SizedBox(
                              height: 34,
                              child: TextField(
                                key: ValueKey('split-gc-code-$i'),
                                controller: _splitRows[i].gcCodeCtrl,
                                textCapitalization: TextCapitalization.characters,
                                onChanged: (_) => setState(() {
                                  _splitRows[i].verifiedGiftCard = null;
                                  _splitRows[i].gcError = null;
                                }),
                                style: const TextStyle(
                                  fontSize: 11.5,
                                  fontWeight: FontWeight.w700,
                                ),
                                decoration: const InputDecoration(
                                  hintText: 'Gift Card Code',
                                  isDense: true,
                                  contentPadding:
                                      EdgeInsets.symmetric(horizontal: 8, vertical: 7),
                                ),
                              ),
                            ),
                          ),
                          const SizedBox(width: 6),
                          Expanded(
                            flex: 2,
                            child: SizedBox(
                              height: 34,
                              child: TextField(
                                key: ValueKey('split-gc-pin-$i'),
                                controller: _splitRows[i].gcPinCtrl,
                                obscureText: true,
                                keyboardType: TextInputType.number,
                                style: const TextStyle(fontSize: 11.5),
                                decoration: const InputDecoration(
                                  hintText: 'PIN (opt)',
                                  isDense: true,
                                  contentPadding:
                                      EdgeInsets.symmetric(horizontal: 8, vertical: 7),
                                ),
                              ),
                            ),
                          ),
                          const SizedBox(width: 6),
                          SizedBox(
                            height: 34,
                            child: ElevatedButton(
                              key: ValueKey('split-gc-check-$i'),
                              onPressed: _splitRows[i].lookingUpGc
                                  ? null
                                  : () => _lookupSplitGiftCard(i),
                              style: ElevatedButton.styleFrom(
                                backgroundColor: PosTheme.accentViolet,
                                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                                minimumSize: const Size(0, 34),
                                visualDensity: VisualDensity.standard,
                                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                              ),
                              child: Text(
                                _splitRows[i].lookingUpGc ? '...' : 'Check',
                                style: const TextStyle(
                                  fontSize: 11,
                                  fontWeight: FontWeight.w700,
                                  color: Colors.white,
                                ),
                              ),
                            ),
                          ),
                        ],
                      ),
                      if (_splitRows[i].verifiedGiftCard != null &&
                          _splitRows[i].verifiedGiftCard!.valid) ...[
                        const SizedBox(height: 5),
                        Text(
                          'Verified Bal: ${PosFormat.inr(_splitRows[i].verifiedGiftCard!.balancePaise)}${_splitRows[i].verifiedGiftCard!.formattedExpiry != null ? ' · Exp ${_splitRows[i].verifiedGiftCard!.formattedExpiry}' : ''}',
                          style: const TextStyle(
                            fontSize: 11,
                            fontWeight: FontWeight.w700,
                            color: PosTheme.emerald,
                          ),
                        ),
                      ] else if (_splitRows[i].gcError != null) ...[
                        const SizedBox(height: 5),
                        Text(
                          _splitRows[i].gcError!,
                          style: const TextStyle(
                            fontSize: 11,
                            fontWeight: FontWeight.w600,
                            color: PosTheme.rose,
                          ),
                        ),
                      ],
                    ],
                  ],
                ),
              ),
            ),
          if (err != null) ...[
            const SizedBox(height: 6),
            _errorBanner(err),
          ] else if (splitChange > 0 && split.cashSum > 0) ...[
            const SizedBox(height: 6),
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                const Text(
                  'Cash Change Due:',
                  style: TextStyle(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w700,
                    color: PosTheme.emerald,
                  ),
                ),
                Text(
                  PosFormat.inr(splitChange),
                  style: const TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w900,
                    color: PosTheme.emerald,
                  ),
                ),
              ],
            ),
          ],
        ],
      );
    }

    final methods = <Widget>[
      _methodTile(
        keyId: 'cash',
        icon: Icons.payments_outlined,
        iconBg: PosTheme.accentFaint,
        iconColor: PosTheme.accentViolet,
        title: 'Cash',
        subtitle: 'Tender & change',
      ),
      if (hasGiftVoucher)
        _methodTile(
          keyId: 'gift_voucher',
          icon: Icons.card_giftcard_rounded,
          iconBg: PosTheme.accentFaint,
          iconColor: PosTheme.accentViolet,
          title: 'Gift Card',
          subtitle: 'Voucher & balance lookup',
        ),
      _methodTile(
        keyId: 'card',
        icon: Icons.credit_card_rounded,
        iconBg: PosTheme.mutedSurfaceOf(context),
        iconColor: PosTheme.inkOf(context),
        title: 'Card',
        subtitle: 'Terminal',
      ),
      if (hasManualUpi)
        _methodTile(
          keyId: 'upi',
          icon: Icons.smartphone_rounded,
          iconBg: PosTheme.emeraldBg,
          iconColor: PosTheme.emerald,
          title: 'UPI',
          subtitle: 'Soundbox / standee',
        ),
      _methodTile(
        keyId: 'other',
        icon: Icons.adjust_rounded,
        iconBg: PosTheme.mutedSurfaceOf(context),
        iconColor: PosTheme.inkOf(context),
        title: 'Other',
        subtitle: 'Approved tender',
      ),
      if (hasDynamicQr)
        _methodTile(
          keyId: 'upi_qr',
          icon: Icons.qr_code_2_rounded,
          iconBg: PosTheme.accentFaint,
          iconColor: PosTheme.accentViolet,
          title: 'UPI QR',
          subtitle: 'Scan & Pay ($_dynamicQrGatewayLabel)',
          onTap: _openAndGenerateDynamicQr,
        ),
    ];

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          'PAYMENT METHOD',
          style: TextStyle(
            fontSize: 10.5,
            fontWeight: FontWeight.w800,
            letterSpacing: 0.8,
            color: PosTheme.mutedInkOf(context),
          ),
        ),
        const SizedBox(height: 10),
        GridView(
          shrinkWrap: true,
          physics: const NeverScrollableScrollPhysics(),
          gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
            crossAxisCount: 2,
            crossAxisSpacing: 10,
            mainAxisSpacing: 10,
            mainAxisExtent:
                (94 * MediaQuery.textScalerOf(context).scale(1.0).clamp(1.0, 1.4))
                    .clamp(94.0, 136.0),
          ),
          children: methods,
        ),

        if (_method == 'cash') ...[
          const SizedBox(height: 16),
          Text(
            'CASH TENDER',
            style: TextStyle(
              fontSize: 10.5,
              fontWeight: FontWeight.w800,
              letterSpacing: 0.8,
              color: PosTheme.mutedInkOf(context),
            ),
          ),
          const SizedBox(height: 8),
          GridView(
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
              crossAxisCount: 3,
              crossAxisSpacing: 8,
              mainAxisSpacing: 8,
              mainAxisExtent:
                  (44 * MediaQuery.textScalerOf(context).scale(1.0).clamp(1.0, 1.4))
                      .clamp(44.0, 60.0),
            ),
            children: [
              _cashChip('Exact', () {
                setState(
                  () => _cashTenderCtrl.text = (grand / 100.0).toStringAsFixed(2),
                );
              }),
              _cashChip('+5', () => _addCashDelta(5)),
              _cashChip('+10', () => _addCashDelta(10)),
              _cashChip('+20', () => _addCashDelta(20)),
              _cashChip('+50', () => _addCashDelta(50)),
              _cashChip(
                'Clear',
                () => setState(() => _cashTenderCtrl.clear()),
                muted: true,
              ),
            ],
          ),
          const SizedBox(height: 12),
          Text(
            'RECEIVED',
            style: TextStyle(
              fontSize: 10,
              fontWeight: FontWeight.w800,
              letterSpacing: 0.8,
              color: PosTheme.mutedInkOf(context),
            ),
          ),
          const SizedBox(height: 6),
          TextField(
            key: const ValueKey('checkout-cash-received-field'),
            controller: _cashTenderCtrl,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            onChanged: (_) => setState(() {}),
            style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
            decoration: InputDecoration(
              prefixText: '₹ ',
              hintText: (grand / 100.0).toStringAsFixed(2),
              errorBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(12),
                borderSide: const BorderSide(color: PosTheme.rose, width: 1.6),
              ),
            ),
          ),
          if (_cashShortfallPaise > 0) ...[
            const SizedBox(height: 8),
            _errorBanner(
              'Cash tender short by ${PosFormat.inr(_cashShortfallPaise)}',
            ),
          ] else if (_changeDuePaise > 0) ...[
            const SizedBox(height: 8),
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                const Text(
                  'Change Due:',
                  style: TextStyle(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w700,
                    color: PosTheme.emerald,
                  ),
                ),
                Text(
                  PosFormat.inr(_changeDuePaise),
                  style: const TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w900,
                    color: PosTheme.emerald,
                  ),
                ),
              ],
            ),
          ],
        ] else if (_method == 'gift_voucher') ...[
          const SizedBox(height: 16),
          _buildGiftCardPanel(grand),
          if (err != null && _gcError == null) ...[
            const SizedBox(height: 10),
            _errorBanner(err),
          ],
        ] else if (err != null) ...[
          const SizedBox(height: 12),
          _errorBanner(err),
        ],
      ],
    );
  }

  Widget _buildGiftCardPanel(int grand) {
    final card = _verifiedGiftCard;
    final hasVerified = card != null && card.valid;
    final redeemable = hasVerified
        ? (card.balancePaise < grand ? card.balancePaise : grand)
        : 0;
    final remaining = hasVerified ? (grand - redeemable).clamp(0, grand) : 0;

    return Container(
      key: const ValueKey('checkout-gift-card-panel'),
      padding: const EdgeInsets.all(13),
      decoration: BoxDecoration(
        color: PosTheme.mutedSurfaceOf(context),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(
          color: hasVerified ? PosTheme.emeraldBorder : PosTheme.borderOf(context),
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            'GIFT CARD / VOUCHER LOOKUP',
            style: TextStyle(
              fontSize: 10.5,
              fontWeight: FontWeight.w800,
              letterSpacing: 0.8,
              color: PosTheme.mutedInkOf(context),
            ),
          ),
          const SizedBox(height: 8),
          TextField(
            key: const ValueKey('checkout-gc-code-input'),
            controller: _gcCodeCtrl,
            textCapitalization: TextCapitalization.characters,
            onChanged: (_) => setState(() {
              _verifiedGiftCard = null;
              _gcError = null;
            }),
            onSubmitted: (_) => _lookupSingleGiftCard(),
            style: const TextStyle(
              fontSize: 13.5,
              fontWeight: FontWeight.w800,
              letterSpacing: 0.4,
            ),
            decoration: const InputDecoration(
              hintText: 'SXGC-XXXX-XXXX-XXXX',
              prefixIcon: Icon(Icons.card_giftcard_rounded, size: 18),
              isDense: true,
            ),
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              Expanded(
                child: TextField(
                  key: const ValueKey('checkout-gc-pin-input'),
                  controller: _gcPinCtrl,
                  obscureText: true,
                  keyboardType: TextInputType.number,
                  onSubmitted: (_) => _lookupSingleGiftCard(),
                  style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700),
                  decoration: const InputDecoration(
                    hintText: '4-digit PIN (optional)',
                    prefixIcon: Icon(Icons.pin_outlined, size: 17),
                    isDense: true,
                  ),
                ),
              ),
              const SizedBox(width: 8),
              SizedBox(
                height: 44,
                child: ElevatedButton.icon(
                  key: const ValueKey('checkout-gc-lookup-btn'),
                  onPressed: _lookingUpGc ? null : _lookupSingleGiftCard,
                  icon: _lookingUpGc
                      ? const SizedBox(
                          width: 14,
                          height: 14,
                          child: CircularProgressIndicator(
                            strokeWidth: 2,
                            color: Colors.white,
                          ),
                        )
                      : const Icon(Icons.search_rounded, size: 16, color: Colors.white),
                  label: Text(
                    _lookingUpGc ? 'Checking...' : 'Check Balance',
                    style: const TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w800,
                      color: Colors.white,
                    ),
                  ),
                  style: ElevatedButton.styleFrom(
                    backgroundColor: PosTheme.accentViolet,
                    padding: const EdgeInsets.symmetric(horizontal: 12),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(10),
                    ),
                  ),
                ),
              ),
            ],
          ),
          if (_gcError != null) ...[
            const SizedBox(height: 8),
            _errorBanner(_gcError!),
          ],
          if (hasVerified) ...[
            const SizedBox(height: 10),
            Container(
              key: const ValueKey('checkout-gc-verified-card'),
              padding: const EdgeInsets.all(11),
              decoration: BoxDecoration(
                color: PosTheme.emeraldBgOf(context),
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: PosTheme.emeraldBorderOf(context)),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      const Icon(Icons.verified_rounded, size: 16, color: PosTheme.emerald),
                      const SizedBox(width: 6),
                      Expanded(
                        child: Text(
                          card.code,
                          style: const TextStyle(
                            fontSize: 12.5,
                            fontWeight: FontWeight.w800,
                            color: PosTheme.emerald,
                          ),
                        ),
                      ),
                      Text(
                        'Bal ${PosFormat.inr(card.balancePaise)}',
                        style: const TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.w900,
                          color: PosTheme.emerald,
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 4),
                  Text(
                    'Redeemable now: ${PosFormat.inr(redeemable)}'
                    '${card.formattedExpiry != null ? ' · Exp ${card.formattedExpiry}' : ''}',
                    style: const TextStyle(
                      fontSize: 11.5,
                      fontWeight: FontWeight.w600,
                      color: PosTheme.emerald,
                    ),
                  ),
                  if (remaining > 0) ...[
                    const SizedBox(height: 8),
                    SizedBox(
                      width: double.infinity,
                      height: 38,
                      child: ElevatedButton.icon(
                        key: const ValueKey('checkout-gc-split-remaining-btn'),
                        onPressed: _switchToGiftCardSplit,
                        icon: const Icon(Icons.call_split_rounded, size: 15, color: Colors.white),
                        label: Text(
                          'Split Remaining (${PosFormat.inr(remaining)})',
                          style: const TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w800,
                            color: Colors.white,
                          ),
                        ),
                        style: ElevatedButton.styleFrom(
                          backgroundColor: PosTheme.emerald,
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(10),
                          ),
                        ),
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }

  Widget _errorBanner(String message) {
    return Container(
      key: const ValueKey('checkout-validation-error'),
      padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 8),
      decoration: BoxDecoration(
        color: PosTheme.roseBgOf(context),
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: PosTheme.roseBorderOf(context)),
      ),
      child: Row(
        children: [
          const Icon(Icons.error_outline_rounded, size: 16, color: PosTheme.rose),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              message,
              style: const TextStyle(
                fontSize: 11.8,
                fontWeight: FontWeight.w700,
                color: PosTheme.rose,
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildDynamicQrBody(int grand) {
    final mins = (_qrSecondsLeft ~/ 60).toString().padLeft(2, '0');
    final secs = (_qrSecondsLeft % 60).toString().padLeft(2, '0');

    return Column(
      children: [
        Container(
          width: double.infinity,
          padding: const EdgeInsets.symmetric(vertical: 16, horizontal: 20),
          decoration: BoxDecoration(
            color: const Color(0xFF0F172A),
            borderRadius: BorderRadius.circular(16),
          ),
          child: Row(
            children: [
              Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text(
                    'AMOUNT TO PAY',
                    style: TextStyle(
                      color: Color(0xFF94A3B8),
                      fontSize: 10,
                      fontWeight: FontWeight.w800,
                      letterSpacing: 0.8,
                    ),
                  ),
                  Text(
                    PosFormat.inr(grand),
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 24,
                      fontWeight: FontWeight.w900,
                    ),
                  ),
                ],
              ),
              const Spacer(),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                decoration: BoxDecoration(
                  color: const Color(0xFF1E293B),
                  borderRadius: BorderRadius.circular(999),
                ),
                child: Text(
                  'Expires $mins:$secs',
                  style: const TextStyle(
                    color: Color(0xFFCBD5E1),
                    fontSize: 11.5,
                    fontWeight: FontWeight.w700,
                    fontFamily: 'monospace',
                  ),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 18),
        if (_loadingQr)
          const Padding(
            padding: EdgeInsets.all(36),
            child: Column(
              children: [
                CircularProgressIndicator(),
                SizedBox(height: 14),
                Text('Requesting live Dynamic UPI QR from payment gateway...'),
              ],
            ),
          )
        else if (_qrPaid)
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(24),
            decoration: BoxDecoration(
              color: PosTheme.emeraldBgOf(context),
              borderRadius: BorderRadius.circular(18),
              border: Border.all(color: PosTheme.emeraldBorderOf(context)),
            ),
            child: const Column(
              children: [
                Icon(Icons.check_circle_rounded, color: PosTheme.emerald, size: 48),
                SizedBox(height: 8),
                Text(
                  'Payment Confirmed!',
                  style: TextStyle(
                    color: PosTheme.emerald,
                    fontSize: 18,
                    fontWeight: FontWeight.w800,
                  ),
                ),
                Text(
                  'Completing your POS invoice...',
                  style: TextStyle(fontSize: 12.5),
                ),
              ],
            ),
          )
        else if (_qrError != null)
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(20),
            decoration: BoxDecoration(
              color: PosTheme.roseBgOf(context),
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: PosTheme.roseBorderOf(context)),
            ),
            child: Column(
              children: [
                const Icon(Icons.error_outline_rounded, color: PosTheme.rose, size: 32),
                const SizedBox(height: 8),
                Text(
                  _qrError!,
                  textAlign: TextAlign.center,
                  style: const TextStyle(
                    color: PosTheme.rose,
                    fontSize: 12.5,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                const SizedBox(height: 12),
                OutlinedButton.icon(
                  onPressed: _openAndGenerateDynamicQr,
                  icon: const Icon(Icons.refresh_rounded, size: 16),
                  label: const Text('Retry Dynamic QR'),
                ),
              ],
            ),
          )
        else if (_qrString != null)
          Column(
            children: [
              Container(
                padding: const EdgeInsets.all(14),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(18),
                  border: Border.all(color: PosTheme.borderLight),
                ),
                child: QrImageView(
                  data: _qrString!,
                  size: 215,
                  backgroundColor: Colors.white,
                ),
              ),
              const SizedBox(height: 10),
              Text(
                'Gateway: ${(_qrProvider ?? 'UPI').toUpperCase()}${_qrVpa != null ? ' · $_qrVpa' : ''}',
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w700,
                  color: PosTheme.inkOf(context),
                ),
              ),
              if (_qrTxnId != null && _qrTxnId!.isNotEmpty)
                Text(
                  'Waiting for payment confirmation · Ref $_qrTxnId',
                  style: TextStyle(fontSize: 11, color: PosTheme.mutedInkOf(context)),
                ),
            ],
          ),
      ],
    );
  }

  void _addCashDelta(double deltaRupees) {
    final cur = double.tryParse(_cashTenderCtrl.text.trim()) ?? (_totalDuePaise / 100.0);
    setState(() => _cashTenderCtrl.text = (cur + deltaRupees).toStringAsFixed(2));
  }

  Widget _cashChip(String label, VoidCallback onTap, {bool muted = false}) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(10),
      child: Container(
        alignment: Alignment.center,
        decoration: BoxDecoration(
          color: PosTheme.mutedSurfaceOf(context),
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: PosTheme.borderOf(context)),
        ),
        child: Text(
          label,
          style: TextStyle(
            fontSize: 12,
            fontWeight: FontWeight.w700,
            color: muted ? PosTheme.mutedInkOf(context) : PosTheme.inkOf(context),
          ),
        ),
      ),
    );
  }

  Widget _methodTile({
    required String keyId,
    required IconData icon,
    required Color iconBg,
    required Color iconColor,
    required String title,
    required String subtitle,
    VoidCallback? onTap,
  }) {
    final selected = _method == keyId;
    return InkWell(
      onTap: onTap ?? () => setState(() => _method = keyId),
      borderRadius: BorderRadius.circular(14),
      child: Container(
        padding: const EdgeInsets.all(11),
        decoration: BoxDecoration(
          color: selected
              ? (PosTheme.isDark(context)
                  ? PosTheme.accentViolet.withValues(alpha: 0.2)
                  : PosTheme.accentFaint.withValues(alpha: 0.65))
              : PosTheme.surfaceOf(context),
          borderRadius: BorderRadius.circular(14),
          border: Border.all(
            color: selected ? PosTheme.accentViolet : PosTheme.borderOf(context),
            width: selected ? 1.7 : 1,
          ),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Container(
              width: 30,
              height: 30,
              decoration: BoxDecoration(
                color: iconBg,
                borderRadius: BorderRadius.circular(8),
              ),
              child: Icon(icon, size: 16, color: iconColor),
            ),
            Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w800,
                    color: PosTheme.inkOf(context),
                  ),
                ),
                Text(
                  subtitle,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 10.5,
                    color: PosTheme.mutedInkOf(context),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
