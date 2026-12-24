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
                  ? 'COD COLLECT ${DriverType.money(order.totalPaise)}'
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
            order.isCod ? 'COD PAID' : 'PREPAID',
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
      hardwareDeviceActive && gpsSource == 'hardware_primary';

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

/// Pill highlighting Morning Subscription Runs (`Morning Run`) and cutoff deadlines (`Before 7:00 AM`).
class MorningRunPill extends StatelessWidget {
  const MorningRunPill({
    super.key,
    this.label = 'Morning Run',
    this.icon = Icons.wb_twilight_rounded,
  });

  final String label;
  final IconData icon;

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: p.tealBg,
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: DriverColors.tealBorder.withValues(alpha: 0.7)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 12, color: p.tealInk),
          const SizedBox(width: 4),
          Text(
            label,
            style: TextStyle(
              fontFamily: DriverType.fontFamily,
              fontSize: 10.5,
              fontWeight: FontWeight.w800,
              color: p.tealInk,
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

/// Crisp 6-digit OTP box display paired with a reliable numeric TextField
/// so both human drivers and automated tests can type or paste 6 digits effortlessly.
class SixDigitOtpField extends StatefulWidget {
  const SixDigitOtpField({
    super.key,
    required this.controller,
    this.inputKey,
    this.onChanged,
    this.onCompleted,
    this.autofocus = false,
  });

  final TextEditingController controller;
  final Key? inputKey;
  final ValueChanged<String>? onChanged;
  final ValueChanged<String>? onCompleted;
  final bool autofocus;

  @override
  State<SixDigitOtpField> createState() => _SixDigitOtpFieldState();
}

class _SixDigitOtpFieldState extends State<SixDigitOtpField> {
  final FocusNode _focusNode = FocusNode();

  @override
  void initState() {
    super.initState();
    widget.controller.addListener(_onTextChanged);
    _focusNode.addListener(_onFocusChange);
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
    widget.controller.removeListener(_onTextChanged);
    _focusNode.removeListener(_onFocusChange);
    _focusNode.dispose();
    super.dispose();
  }

  void _onFocusChange() {
    if (mounted) setState(() {});
  }

  void _onTextChanged() {
    if (mounted) setState(() {});
  }

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    final digits = widget.controller.text.replaceAll(RegExp(r'\D'), '');

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        GestureDetector(
          onTap: () => _focusNode.requestFocus(),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: List.generate(6, (idx) {
              final hasChar = idx < digits.length;
              final isCurrent = _focusNode.hasFocus && idx == digits.length.clamp(0, 5);
              return Expanded(
                child: Container(
                  height: 52,
                  margin: EdgeInsets.only(right: idx == 5 ? 0 : 8),
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    color: hasChar ? p.brandSoft : p.surface,
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(
                      color: isCurrent || hasChar
                          ? DriverColors.brand
                          : p.border,
                      width: isCurrent ? 2 : 1.2,
                    ),
                  ),
                  child: Text(
                    hasChar ? digits[idx] : '•',
                    style: DriverType.tabular(
                      fontSize: 22,
                      fontWeight: FontWeight.w800,
                      color: hasChar ? p.ink : p.subtle,
                    ),
                  ),
                ),
              );
            }),
          ),
        ),
        const SizedBox(height: 10),
        TextField(
          key: widget.inputKey,
          controller: widget.controller,
          focusNode: _focusNode,
          autofocus: widget.autofocus,
          keyboardType: TextInputType.number,
          textAlign: TextAlign.center,
          maxLength: 6,
          style: DriverType.tabular(
            fontSize: 16,
            fontWeight: FontWeight.w700,
            color: p.ink,
            letterSpacing: 6,
          ),
          inputFormatters: [
            FilteringTextInputFormatter.digitsOnly,
            LengthLimitingTextInputFormatter(6),
          ],
          decoration: const InputDecoration(
            counterText: '',
            hintText: 'Enter 6-digit OTP',
            prefixIcon: Icon(Icons.pin_rounded, size: 18),
            isDense: true,
          ),
          onChanged: (val) {
            widget.onChanged?.call(val);
            if (val.length == 6) {
              widget.onCompleted?.call(val);
            }
          },
        ),
      ],
    );
  }
}
