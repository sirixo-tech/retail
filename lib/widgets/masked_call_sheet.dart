import 'package:flutter/material.dart';
import '../core/models.dart';
import '../core/navigation_launcher.dart';
import '../core/theme.dart';
import '../state/driver_state.dart';
import 'driver_toast.dart';

/// Handles tapping "Call Customer" from either Order Execution or Dispatch Map:
/// - If masked calling is active (or raw customer number is omitted/masked while
///   `canCallCustomer` is true), calls `POST /driver-pwa/orders/{id}/call-customer`.
///   - `masked_bridge`: displays the branded Company Delivery Line connecting sheet.
///   - `virtual_number`: dials the allocated temporary virtual number.
///   - `direct`: falls back to `fallback_phone ?? order.customerPhone`.
/// - Otherwise, dials raw `order.customerPhone` directly when allowed.
Future<void> triggerMaskedCustomerCall(
  BuildContext context, {
  required DriverState state,
  required DeliveryOrder order,
}) async {
  if (!order.canCallCustomer) return;
  if (state.isInitiatingCall) return;

  if (!order.shouldUseMaskedCalling) {
    if (order.customerPhone.isNotEmpty) {
      await DriverNavigationLauncher.callPhone(order.customerPhone);
    }
    return;
  }

  final result = await state.initiateMaskedCustomerCall(order.id);
  if (result == null || !context.mounted) return;

  if (result.isMaskedBridge) {
    await MaskedCallConnectingSheet.show(
      context,
      result: result,
    );
    return;
  }

  if (result.isVirtualNumber &&
      result.virtualNumber != null &&
      result.virtualNumber!.trim().isNotEmpty) {
    await DriverNavigationLauncher.callPhone(result.virtualNumber!.trim());
    return;
  }

  final fallback =
      (result.fallbackPhone != null && result.fallbackPhone!.trim().isNotEmpty)
          ? result.fallbackPhone!.trim()
          : order.customerPhone.trim();
  if (fallback.isNotEmpty && !fallback.contains('*')) {
    await DriverNavigationLauncher.callPhone(fallback);
    return;
  }

  DriverToast.info(
    result.message.isNotEmpty
        ? result.message
        : 'Customer phone is protected. Use in-app chat instead.',
    title: 'Protected Line',
  );
}

/// Clean bottom sheet shown when a Click-to-Call bridge is ringing the driver.
class MaskedCallConnectingSheet extends StatelessWidget {
  const MaskedCallConnectingSheet({
    super.key,
    required this.result,
  });

  final MaskedCallResult result;

  static Future<void> show(
    BuildContext context, {
    required MaskedCallResult result,
  }) {
    return showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => MaskedCallConnectingSheet(result: result),
    );
  }

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    final brand = (result.brandCallerId != null &&
            result.brandCallerId!.trim().isNotEmpty)
        ? result.brandCallerId!.trim()
        : 'Company Delivery Line';

    return Container(
      key: const Key('masked_call_connecting_sheet'),
      padding: const EdgeInsets.fromLTRB(20, 14, 20, 24),
      decoration: BoxDecoration(
        color: p.surface,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(20)),
        border: Border(top: BorderSide(color: p.border)),
      ),
      child: SafeArea(
        top: false,
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Center(
                child: Container(
                  width: 40,
                  height: 4,
                  decoration: BoxDecoration(
                    color: p.border,
                    borderRadius: BorderRadius.circular(99),
                  ),
                ),
              ),
              const SizedBox(height: 16),
              Center(
                child: Container(
                  width: 52,
                  height: 52,
                  decoration: BoxDecoration(
                    color: p.mintBg,
                    shape: BoxShape.circle,
                    border: Border.all(color: DriverColors.mintBorder),
                  ),
                  child: Icon(
                    Icons.phone_in_talk_rounded,
                    size: 26,
                    color: p.mintInk,
                  ),
                ),
              ),
              const SizedBox(height: 12),
              Text(
                'Connecting via Company Delivery Line…',
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.titleLarge,
              ),
              const SizedBox(height: 8),
              Text(
                'Answer the incoming call from $brand to connect with your customer.',
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                      color: p.muted,
                    ),
              ),
              if (result.message.trim().isNotEmpty) ...[
                const SizedBox(height: 10),
                Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                  decoration: BoxDecoration(
                    color: p.surfaceSoft,
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: p.border),
                  ),
                  child: Text(
                    result.message.trim(),
                    textAlign: TextAlign.center,
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                ),
              ],
              const SizedBox(height: 12),
              Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Icon(Icons.verified_user_outlined, size: 15, color: p.mintInk),
                  const SizedBox(width: 6),
                  Flexible(
                    child: Text(
                      'Both personal mobile numbers stay private',
                      style: TextStyle(
                        fontFamily: DriverType.fontFamily,
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: p.mintInk,
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 16),
              FilledButton(
                key: const Key('masked_call_sheet_done_btn'),
                onPressed: () => Navigator.of(context).pop(),
                style: FilledButton.styleFrom(
                  minimumSize: const Size.fromHeight(48),
                ),
                child: const Text('Got It'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
