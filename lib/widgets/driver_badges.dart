import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../core/models.dart';
import '../core/theme.dart';

/// Payment badge: Amber/Cocoa `COD COLLECT` for BOTH `cod` & `pay_at_store` (unpaid),
/// Soft Mint `PREPAID` for online-paid or captured orders.
class PaymentModeBadge extends StatelessWidget {
  const PaymentModeBadge({
    super.key,
    required this.order,
    this.showAmount = true,
  });

  final DeliveryOrder order;
  final bool showAmount;

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    if (order.needsCodCollection) {
      return Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
        decoration: BoxDecoration(
          color: p.amberBg,
          borderRadius: BorderRadius.circular(999),
          border: Border.all(color: DriverColors.amberBorder, width: 1),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(Icons.payments_rounded, size: 13, color: p.amberInk),
            const SizedBox(width: 5),
            Text(
              showAmount
                  ? 'COD COLLECT ${DriverType.money(order.cashToCollectPaise)}'
                  : 'COD COLLECT',
              style: DriverType.tabular(
                fontSize: 11,
                fontWeight: FontWeight.w800,
                color: p.amberInk,
              ),
            ),
          ],
        ),
      );
    }

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
      decoration: BoxDecoration(
        color: p.mintBg,
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: DriverColors.mintBorder, width: 1),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(Icons.verified_rounded, size: 13, color: p.mintInk),
          const SizedBox(width: 5),
          Text(
            order.isCod
                ? (!order.isPaid && order.giftCardDiscountPaise > 0
                    ? 'GIFT CARD PAID'
                    : 'COD PAID')
                : 'PREPAID',
            style: DriverType.tabular(
              fontSize: 11,
              fontWeight: FontWeight.w800,
              color: p.mintInk,
            ),
          ),
        ],
      ),
    );
  }
}

/// Semantic order status pill matching Taza warm aesthetic.
class OrderStatusPill extends StatelessWidget {
  const OrderStatusPill({super.key, required this.order});

  final DeliveryOrder order;

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    final (Color bg, Color border, Color ink) = switch (true) {
      _ when order.isFailed => (p.dangerBg, DriverColors.danger, p.dangerInk),
      _ when order.isDelivered => (p.mintBg, DriverColors.mintBorder, p.mintInk),
      _ when order.isArrived => (p.brandSoft, DriverColors.brand, DriverColors.brand),
      _ when order.isOutForDelivery => (p.infoBg, DriverColors.info, p.infoInk),
      _ => (p.surfaceSoft, p.border, p.muted),
    };

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: border.withValues(alpha: 0.7)),
      ),
      child: Text(
        order.statusLabel.toUpperCase(),
        style: TextStyle(
          fontFamily: DriverType.fontFamily,
          fontSize: 10.5,
          fontWeight: FontWeight.w800,
          letterSpacing: 0.4,
          color: ink,
        ),
      ),
    );
  }
}

/// Dual-Source Fleet Hardware GPS vs Phone GPS status badge.
/// - When `hardwareDeviceActive == true && gpsSource == 'hardware_primary'`:
///   emerald/teal badge `"Vehicle GPS Active (Hardware)"` with fallback explanation.
/// - When `gpsSource == 'phone_fallback'`: amber `"Phone GPS Fallback"`.
/// - Otherwise: standard `"Phone GPS Active"`.
class GpsSourceStatusChip extends StatelessWidget {
  const GpsSourceStatusChip({
    super.key,
    required this.gpsSource,
    required this.hardwareDeviceActive,
    this.hardwareLastPingAt,
    this.compact = false,
    this.showSubtitle = false,
  });

  final String gpsSource;
  final bool hardwareDeviceActive;
  final DateTime? hardwareLastPingAt;
  final bool compact;
  final bool showSubtitle;

  bool get isHardwarePrimary =>
      hardwareDeviceActive && isHardwareGpsSource(gpsSource);

  bool get isPhoneFallback => !isHardwarePrimary && gpsSource == 'phone_fallback';

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    final (Color bg, Color border, Color ink, IconData icon, String title, String subtitle) =
        isHardwarePrimary
            ? (
                p.tealBg,
                DriverColors.tealBorder,
                p.tealInk,
                Icons.satellite_alt_rounded,
                'Vehicle GPS Active (Hardware)',
                hardwareLastPingAt != null
                    ? 'Phone GPS standing by as automatic fallback · Last ping ${DriverType.shortTimeFromDate(hardwareLastPingAt)}'
                    : 'Phone GPS standing by as automatic fallback',
              )
            : isPhoneFallback
                ? (
                    p.amberBg,
                    DriverColors.amberBorder,
                    p.amberInk,
                    Icons.smartphone_rounded,
                    'Phone GPS Fallback',
                    'Vehicle hardware tracker offline — phone GPS streaming automatically',
                  )
                : (
                    p.infoBg,
                    DriverColors.info,
                    p.infoInk,
                    Icons.gps_fixed_rounded,
                    'Phone GPS Active',
                    'Live location streaming via driver phone GPS',
                  );

    if (showSubtitle) {
      return Container(
        width: double.infinity,
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        decoration: BoxDecoration(
          color: bg,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: border.withValues(alpha: 0.75)),
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.only(top: 1),
              child: Icon(icon, size: 17, color: ink),
            ),
            const SizedBox(width: 9),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    title,
                    style: TextStyle(
                      fontFamily: DriverType.fontFamily,
                      fontSize: 12.5,
                      fontWeight: FontWeight.w800,
                      color: ink,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    subtitle,
                    style: TextStyle(
                      fontFamily: DriverType.fontFamily,
                      fontSize: 11.5,
                      fontWeight: FontWeight.w500,
                      color: ink.withValues(alpha: 0.9),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      );
    }

    return Container(
      padding: EdgeInsets.symmetric(
        horizontal: compact ? 8 : 10,
        vertical: compact ? 3 : 4,
      ),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: border.withValues(alpha: 0.7)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: compact ? 12 : 13, color: ink),
          const SizedBox(width: 5),
          Flexible(
            child: Text(
              title,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontFamily: DriverType.fontFamily,
                fontSize: compact ? 10.5 : 11,
                fontWeight: FontWeight.w800,
                color: ink,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class DeliverByPill extends StatelessWidget {
  const DeliverByPill({
    super.key,
    required this.deliverByTime,
  });

  final String deliverByTime;

  @override
  Widget build(BuildContext context) {
    final formatted = DriverType.deliverByLabel(deliverByTime);
    if (formatted == null) return const SizedBox.shrink();
    final p = DriverPalette.of(context);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: p.amberBg,
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: DriverColors.amberBorder.withValues(alpha: 0.7)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(Icons.schedule_rounded, size: 12, color: p.amberInk),
          const SizedBox(width: 4),
          Text(
            formatted,
            style: DriverType.tabular(
              fontSize: 10.5,
              fontWeight: FontWeight.w800,
              color: p.amberInk,
            ),
          ),
        ],
      ),
    );
  }
}

/// Pill shown on assigned orders whose items are still being packed at the store.
class PackingWaitingPill extends StatelessWidget {
  const PackingWaitingPill({
    super.key,
    this.fullWidth = false,
  });

  final bool fullWidth;

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    if (fullWidth) {
      return Container(
        width: double.infinity,
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
        decoration: BoxDecoration(
          color: p.amberBg,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(
            color: DriverColors.amberBorder.withValues(alpha: 0.75),
          ),
        ),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(Icons.inventory_2_outlined, size: 18, color: p.amberInk),
            const SizedBox(width: 8),
            Flexible(
              child: Text(
                'Store is packing items...',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontFamily: DriverType.fontFamily,
                  fontSize: 13.5,
                  fontWeight: FontWeight.w800,
                  color: p.amberInk,
                ),
              ),
            ),
          ],
        ),
      );
    }

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
      decoration: BoxDecoration(
        color: p.amberBg,
        borderRadius: BorderRadius.circular(999),
        border: Border.all(
          color: DriverColors.amberBorder.withValues(alpha: 0.7),
        ),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(Icons.inventory_2_outlined, size: 12, color: p.amberInk),
          const SizedBox(width: 4),
          Flexible(
            child: Text(
              'Store is packing items...',
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontFamily: DriverType.fontFamily,
                fontSize: 10.5,
                fontWeight: FontWeight.w800,
                color: p.amberInk,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// Badge displayed on orders whose status transition was optimistically updated offline.
class OfflinePendingSyncBadge extends StatelessWidget {
  const OfflinePendingSyncBadge({super.key});

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
      decoration: BoxDecoration(
        color: p.amberBg,
        borderRadius: BorderRadius.circular(999),
        border: Border.all(
          color: DriverColors.amberBorder.withValues(alpha: 0.75),
        ),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(Icons.cloud_upload_outlined, size: 12, color: p.amberInk),
          const SizedBox(width: 4),
          Text(
            'Offline · Pending Sync',
            style: TextStyle(
              fontFamily: DriverType.fontFamily,
              fontSize: 10.5,
              fontWeight: FontWeight.w800,
              color: p.amberInk,
            ),
          ),
        ],
      ),
    );
  }
}

/// Clean single-surface 6-box OTP digit input backed by a transparent full-overlay
/// interactive `TextField` supporting SMS autofill (`AutofillHints.oneTimeCode`),
/// tap-anywhere focus, paste, backspace, blinking active cursor, and automatic
/// `onCompleted` callback on the 6th digit.
class SixDigitOtpField extends StatefulWidget {
  const SixDigitOtpField({
    super.key,
    required this.controller,
    this.inputKey,
    this.onChanged,
    this.onCompleted,
    this.autofocus = false,
    this.enabled = true,
  });

  final TextEditingController controller;
  final Key? inputKey;
  final ValueChanged<String>? onChanged;
  final ValueChanged<String>? onCompleted;
  final bool autofocus;
  final bool enabled;

  @override
  State<SixDigitOtpField> createState() => _SixDigitOtpFieldState();
}

class _SixDigitOtpFieldState extends State<SixDigitOtpField> {
  final FocusNode _focusNode = FocusNode();
  Timer? _cursorTimer;
  bool _cursorVisible = true;
  String? _lastCompletedCode;

  @override
  void initState() {
    super.initState();
    widget.controller.addListener(_onTextChanged);
    _focusNode.addListener(_onFocusChange);
    final initialDigits =
        widget.controller.text.replaceAll(RegExp(r'\D'), '');
    if (initialDigits.length == 6) {
      _lastCompletedCode = initialDigits;
    }
  }

  @override
  void didUpdateWidget(covariant SixDigitOtpField oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.controller != widget.controller) {
      oldWidget.controller.removeListener(_onTextChanged);
      widget.controller.addListener(_onTextChanged);
    }
  }

  @override
  void dispose() {
    _cursorTimer?.cancel();
    widget.controller.removeListener(_onTextChanged);
    _focusNode.removeListener(_onFocusChange);
    _focusNode.dispose();
    super.dispose();
  }

  void _syncCursorBlinkTimer() {
    final digits = widget.controller.text.replaceAll(RegExp(r'\D'), '');
    final shouldBlink =
        widget.enabled && _focusNode.hasFocus && digits.length < 6;
    if (shouldBlink) {
      if (_cursorTimer == null) {
        _cursorVisible = true;
        _cursorTimer = Timer.periodic(
          const Duration(milliseconds: 530),
          (_) {
            if (!mounted) return;
            setState(() => _cursorVisible = !_cursorVisible);
          },
        );
      }
    } else {
      _cursorTimer?.cancel();
      _cursorTimer = null;
      _cursorVisible = true;
    }
  }

  void _onFocusChange() {
    _syncCursorBlinkTimer();
    if (mounted) setState(() {});
  }

  void _onTextChanged() {
    final digits = widget.controller.text.replaceAll(RegExp(r'\D'), '');
    if (digits.length < 6) {
      _lastCompletedCode = null;
    }
    _syncCursorBlinkTimer();
    if (mounted) setState(() {});
    if (digits.length == 6 && _lastCompletedCode != digits) {
      _lastCompletedCode = digits;
      final cb = widget.onCompleted;
      if (cb != null) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted && _lastCompletedCode == digits) {
            cb(digits);
          }
        });
      }
    }
  }

  void _focusAndPlaceCursorAtEnd() {
    if (!widget.enabled) return;
    _focusNode.requestFocus();
    final len = widget.controller.text.length;
    widget.controller.selection = TextSelection.collapsed(offset: len);
  }

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    final digits = widget.controller.text.replaceAll(RegExp(r'\D'), '');
    final activeIdx = digits.length.clamp(0, 5);

    return Semantics(
      label: '6-digit verification code input',
      textField: true,
      child: SizedBox(
        height: 54,
        child: Stack(
          alignment: Alignment.center,
          children: [
            // Tactile 6-box visual layer
            IgnorePointer(
              child: Row(
                children: List.generate(6, (idx) {
                  final hasChar = idx < digits.length;
                  final isCurrent = widget.enabled &&
                      _focusNode.hasFocus &&
                      idx == activeIdx;
                  final showBlinkCursor =
                      isCurrent && !hasChar && _cursorVisible;
                  return Expanded(
                    child: AnimatedContainer(
                      key: Key('otp_box_$idx'),
                      duration: const Duration(milliseconds: 140),
                      height: 54,
                      margin: EdgeInsets.only(right: idx == 5 ? 0 : 8),
                      alignment: Alignment.center,
                      decoration: BoxDecoration(
                        color: hasChar
                            ? p.brandSoft
                            : (isCurrent ? p.surface : p.surfaceSoft),
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(
                          color: isCurrent
                              ? DriverColors.brand
                              : (hasChar
                                  ? DriverColors.brand.withValues(alpha: 0.65)
                                  : p.border),
                          width: isCurrent ? 2 : 1.2,
                        ),
                        boxShadow: isCurrent
                            ? [
                                BoxShadow(
                                  color: DriverColors.brand
                                      .withValues(alpha: 0.14),
                                  blurRadius: 8,
                                  offset: const Offset(0, 2),
                                ),
                              ]
                            : null,
                      ),
                      child: hasChar
                          ? Text(
                              digits[idx],
                              style: DriverType.tabular(
                                fontSize: 22,
                                fontWeight: FontWeight.w800,
                                color: p.ink,
                              ),
                            )
                          : showBlinkCursor
                              ? Container(
                                  width: 2,
                                  height: 22,
                                  decoration: BoxDecoration(
                                    color: DriverColors.brand,
                                    borderRadius: BorderRadius.circular(2),
                                  ),
                                )
                              : const SizedBox.shrink(),
                    ),
                  );
                }),
              ),
            ),

            // Transparent full-overlay interactive TextField (tap-anywhere focus, paste, autofill, backspace)
            Positioned.fill(
              child: Theme(
                data: Theme.of(context).copyWith(
                  textSelectionTheme: const TextSelectionThemeData(
                    selectionColor: Colors.transparent,
                    selectionHandleColor: Colors.transparent,
                    cursorColor: Colors.transparent,
                  ),
                ),
                child: TextField(
                  key: widget.inputKey,
                  controller: widget.controller,
                  focusNode: _focusNode,
                  enabled: widget.enabled,
                  autofocus: widget.autofocus,
                  keyboardType: TextInputType.number,
                  textInputAction: TextInputAction.done,
                  autofillHints: const [AutofillHints.oneTimeCode],
                  maxLength: 6,
                  showCursor: false,
                  cursorColor: Colors.transparent,
                  enableInteractiveSelection: true,
                  onTap: _focusAndPlaceCursorAtEnd,
                  style: const TextStyle(
                    color: Colors.transparent,
                    fontSize: 18,
                    letterSpacing: 16,
                  ),
                  buildCounter: (
                    _, {
                    required currentLength,
                    required isFocused,
                    required maxLength,
                  }) =>
                      null,
                  inputFormatters: [
                    FilteringTextInputFormatter.digitsOnly,
                    LengthLimitingTextInputFormatter(6),
                  ],
                  decoration: const InputDecoration(
                    border: InputBorder.none,
                    enabledBorder: InputBorder.none,
                    focusedBorder: InputBorder.none,
                    disabledBorder: InputBorder.none,
                    errorBorder: InputBorder.none,
                    focusedErrorBorder: InputBorder.none,
                    filled: false,
                    fillColor: Colors.transparent,
                    counterText: '',
                    contentPadding: EdgeInsets.zero,
                  ),
                  onChanged: (val) {
                    final clean = val.replaceAll(RegExp(r'\D'), '');
                    widget.onChanged?.call(clean);
                  },
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
