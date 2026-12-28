import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import '../../core/models.dart';
import '../../core/navigation_launcher.dart';
import '../../core/theme.dart';
import '../../state/driver_state.dart';
import '../../widgets/driver_badges.dart';
import '../../widgets/driver_states.dart';
import '../../widgets/driver_toast.dart';
import '../../widgets/masked_call_sheet.dart';
import '../../widgets/slide_to_confirm.dart';
import '../chat/customer_chat_sheet.dart';

typedef PodImagePickerHook = Future<({Uint8List bytes, String filename})?> Function(
  ImageSource source,
);

/// Full Order Execution Screen: 4-stage visual stepper, customer card with Call/Chat/Navigate,
/// itemized breakdown, Slide-to-Confirm transitions, Doorstep Handover Sheet (6-digit OTP +
/// mandatory COD confirmation for BOTH `cod` & `pay_at_store` + POD Photo), and Mark Failed Sheet.
class OrderExecutionScreen extends StatelessWidget {
  const OrderExecutionScreen({
    super.key,
    required this.state,
    required this.orderId,
    this.imagePickerHook,
  });

  final DriverState state;
  final String orderId;
  final PodImagePickerHook? imagePickerHook;

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);

    return AnimatedBuilder(
      animation: state,
      builder: (context, _) {
        final order = state.findOrderById(orderId);
        if (order == null) {
          return Scaffold(
            backgroundColor: p.canvas,
            appBar: AppBar(title: const Text('Order Details')),
            body: DriverEmptyState(
              icon: Icons.receipt_long_outlined,
              title: 'Order no longer in your feed',
              subtitle:
                  'It may have been reassigned or completed. Return to Orders to refresh.',
              actionLabel: 'Go Back',
              onAction: () => Navigator.of(context).maybePop(),
            ),
          );
        }

        final isCalling = state.isCallingOrder(order.id);
        final pendingSync = state.hasPendingOfflineSync(order.id);

        return Scaffold(
          backgroundColor: p.canvas,
          appBar: AppBar(
            title: Text('Order #${order.number}'),
            actions: [
              Padding(
                padding: const EdgeInsets.only(right: 12),
                child: Center(child: OrderStatusPill(order: order)),
              ),
            ],
          ),
          body: ListView(
            padding: const EdgeInsets.fromLTRB(16, 16, 16, 28),
            children: [
              // 4-Stage Visual Stepper
              _DeliveryStageStepper(order: order),
              if (pendingSync ||
                  (order.deliverByTime != null &&
                      order.deliverByTime!.isNotEmpty) ||
                  (order.isAssignedStage && !order.packingReady)) ...[
                const SizedBox(height: 12),
                Wrap(
                  spacing: 8,
                  runSpacing: 6,
                  children: [
                    if (pendingSync)
                      OfflinePendingSyncBadge(
                        key: Key('offline_pending_sync_badge_${order.id}'),
                      ),
                    if (order.isAssignedStage && !order.packingReady)
                      const PackingWaitingPill(
                        key: Key('exec_packing_not_ready_pill'),
                      ),
                    if (order.deliverByTime != null &&
                        order.deliverByTime!.isNotEmpty)
                      DeliverByPill(
                        key: const Key('exec_deliver_by_pill'),
                        deliverByTime: order.deliverByTime!,
                      ),
                  ],
                ),
              ],
              if (order.isFailed &&
                  order.failureNote != null &&
                  order.failureNote!.isNotEmpty) ...[
                const SizedBox(height: 12),
                Container(
                  key: const Key('exec_failure_reason_banner'),
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: p.dangerBg,
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(
                      color: DriverColors.danger.withValues(alpha: 0.45),
                    ),
                  ),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Icon(Icons.report_problem_rounded,
                          size: 18, color: p.dangerInk),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          'Delivery failed: ${order.failureNote}',
                          style: TextStyle(
                            fontFamily: DriverType.fontFamily,
                            fontSize: 12.5,
                            fontWeight: FontWeight.w700,
                            color: p.dangerInk,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ],
              const SizedBox(height: 16),

              // Payment / COD Alert Banner (F-05: distinguish unpaid COD, already-paid COD, and prepaid)
              Container(
                key: const Key('order_payment_banner'),
                padding: const EdgeInsets.all(14),
                decoration: BoxDecoration(
                  color: order.needsCodCollection ? p.amberBg : p.mintBg,
                  borderRadius: BorderRadius.circular(16),
                  border: Border.all(
                    color: order.needsCodCollection
                        ? DriverColors.amberBorder
                        : DriverColors.mintBorder,
                  ),
                ),
                child: Row(
                  children: [
                    Icon(
                      order.needsCodCollection
                          ? Icons.payments_rounded
                          : Icons.verified_rounded,
                      color:
                          order.needsCodCollection ? p.amberInk : p.mintInk,
                      size: 24,
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            order.needsCodCollection
                                ? 'Collect Cash on Delivery (${order.paymentMethod.toUpperCase()})'
                                : (order.isCod
                                    ? (!order.isPaid &&
                                            order.giftCardDiscountPaise > 0
                                        ? 'Paid via Gift Card — No Cash Collection'
                                        : 'COD Already Paid (${order.paymentStatus.toUpperCase()}) — No Cash Collection')
                                    : 'Prepaid Order — No Cash Collection'),
                            style: TextStyle(
                              fontFamily: DriverType.fontFamily,
                              fontSize: 13.5,
                              fontWeight: FontWeight.w800,
                              color: order.needsCodCollection
                                  ? p.amberInk
                                  : p.mintInk,
                            ),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            order.needsCodCollection
                                ? (order.otpRequired
                                    ? 'Collect exact cash before completing OTP handover.'
                                    : 'Collect exact cash before completing doorstep drop.')
                                : (order.isCod
                                    ? (!order.isPaid &&
                                            order.giftCardDiscountPaise > 0
                                        ? 'Covered by Gift Card. Do not collect cash.'
                                        : 'Already paid (${order.paymentStatus}). Do not collect cash.')
                                    : (order.otpRequired
                                        ? 'Payment verified online. Complete 6-digit OTP handover.'
                                        : 'Payment verified online. Complete contactless doorstep delivery with photo proof.')),
                            style: TextStyle(
                              fontFamily: DriverType.fontFamily,
                              fontSize: 12,
                              color: order.needsCodCollection
                                  ? p.amberInk
                                  : p.mintInk,
                            ),
                          ),
                          if (order.isCod &&
                              order.giftCardDiscountPaise > 0) ...[
                            const SizedBox(height: 4),
                            Text(
                              'Order total ${DriverType.money(order.totalPaise)} · '
                              '${DriverType.money(order.giftCardDiscountPaise)} paid via Gift Card · '
                              'Collect ${DriverType.money(order.needsCodCollection ? order.cashToCollectPaise : 0)} cash',
                              key: const Key('cod_gift_card_helper_note'),
                              style: DriverType.tabular(
                                fontSize: 11.5,
                                fontWeight: FontWeight.w700,
                                color: order.needsCodCollection
                                    ? p.amberInk
                                    : p.mintInk,
                              ),
                            ),
                          ],
                        ],
                      ),
                    ),
                    const SizedBox(width: 8),
                    Text(
                      DriverType.money(
                        order.needsCodCollection
                            ? order.cashToCollectPaise
                            : order.totalPaise,
                      ),
                      key: const Key('order_payment_banner_amount'),
                      style: DriverType.tabular(
                        fontSize: 17,
                        fontWeight: FontWeight.w800,
                        color:
                            order.needsCodCollection ? p.amberInk : p.mintInk,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 16),

              // Customer & Contact Actions Card
              Container(
                padding: const EdgeInsets.all(16),
                decoration: BoxDecoration(
                  color: p.surface,
                  borderRadius: BorderRadius.circular(16),
                  border: Border.all(color: p.border),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        CircleAvatar(
                          radius: 20,
                          backgroundColor: p.brandSoft,
                          child: Text(
                            DriverType.initials(order.customerName),
                            style: const TextStyle(
                              fontFamily: DriverType.fontFamily,
                              fontSize: 13,
                              fontWeight: FontWeight.w800,
                              color: DriverColors.brand,
                            ),
                          ),
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                order.customerName,
                                style: Theme.of(context).textTheme.titleMedium,
                              ),
                              Text(
                                order.customerContactDisplay,
                                key: const Key('exec_customer_contact_label'),
                                style: DriverType.tabular(
                                  fontSize: 12.5,
                                  fontWeight: FontWeight.w500,
                                  color: p.muted,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 14),
                    // Stage-aware Turn-by-Turn Navigation (Store Pickup vs Customer Dropoff)
                    SizedBox(
                      width: double.infinity,
                      child: OutlinedButton.icon(
                        key: const Key('exec_navigate_btn'),
                        onPressed: () =>
                            DriverNavigationLauncher.launchTurnByTurn(
                          lat: order.navigationTargetLat,
                          lng: order.navigationTargetLng,
                          addressFallback: order.navigationTargetAddress,
                          explicitUrl: order.navigationTargetExplicitUrl,
                        ),
                        style: OutlinedButton.styleFrom(
                          foregroundColor: DriverColors.brand,
                          backgroundColor: p.brandSoft,
                          side: BorderSide(
                            color: DriverColors.brand.withValues(alpha: 0.45),
                          ),
                        ),
                        icon: Icon(
                          order.shouldNavigateToStore
                              ? Icons.storefront_rounded
                              : Icons.navigation_rounded,
                          size: 18,
                        ),
                        label: Text(order.navigationButtonLabel),
                      ),
                    ),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        Expanded(
                          child: OutlinedButton.icon(
                            key: const Key('exec_call_btn'),
                            onPressed: (order.canCallCustomer && !isCalling)
                                ? () => triggerMaskedCustomerCall(
                                      context,
                                      state: state,
                                      order: order,
                                    )
                                : null,
                            icon: isCalling
                                ? const SizedBox(
                                    width: 15,
                                    height: 15,
                                    child: CircularProgressIndicator(
                                      strokeWidth: 2,
                                      color: DriverColors.brand,
                                    ),
                                  )
                                : const Icon(Icons.call_rounded, size: 17),
                            label: Text(isCalling ? 'Calling...' : 'Call'),
                          ),
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: OutlinedButton.icon(
                            key: const Key('exec_chat_btn'),
                            onPressed: () => CustomerChatSheet.show(
                              context,
                              state: state,
                              order: order,
                            ),
                            icon: const Icon(Icons.chat_bubble_outline_rounded,
                                size: 17),
                            label: const Text('Chat'),
                          ),
                        ),
                      ],
                    ),
                    if (order.isDelivered && order.canCallCustomer) ...[
                      const SizedBox(height: 8),
                      Row(
                        children: [
                          Icon(Icons.schedule_rounded,
                              size: 14, color: p.mintInk),
                          const SizedBox(width: 6),
                          Expanded(
                            child: Text(
                              'Post-delivery call window active via protected line',
                              style: TextStyle(
                                fontFamily: DriverType.fontFamily,
                                fontSize: 11.5,
                                fontWeight: FontWeight.w600,
                                color: p.mintInk,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ],
                  ],
                ),
              ),
              const SizedBox(height: 16),

              // Pickup & Dropoff Card
              Container(
                padding: const EdgeInsets.all(16),
                decoration: BoxDecoration(
                  color: p.surface,
                  borderRadius: BorderRadius.circular(16),
                  border: Border.all(color: p.border),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Route Stops',
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                    const SizedBox(height: 12),
                    _StopRow(
                      dotColor: p.ink,
                      label: 'PICKUP STORE',
                      title: order.storeName,
                      address: order.storeAddress.isNotEmpty
                          ? order.storeAddress
                          : 'Store Dispatch Desk',
                    ),
                    const Divider(height: 20),
                    _StopRow(
                      dotColor: DriverColors.brand,
                      label: 'CUSTOMER DROPOFF',
                      title: order.customerName,
                      address: order.fullAddress,
                      landmark: order.landmark,
                      notes: order.orderNotes,
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 16),

              // Order Items Breakdown
              Container(
                padding: const EdgeInsets.all(16),
                decoration: BoxDecoration(
                  color: p.surface,
                  borderRadius: BorderRadius.circular(16),
                  border: Border.all(color: p.border),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text(
                          'Items (${order.itemsCountLabel})',
                          style: Theme.of(context).textTheme.titleMedium,
                        ),
                        Text(
                          'Fee ${DriverType.money(order.deliveryFeePaise)}',
                          style: DriverType.tabular(
                            fontSize: 12.5,
                            fontWeight: FontWeight.w700,
                            color: p.mintInk,
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 12),
                    if (order.lines.isEmpty)
                      Text(
                        'Sealed package — verify order #${order.number} at counter.',
                        style: Theme.of(context).textTheme.bodyMedium,
                      )
                    else
                      ...order.lines.map(
                        (line) => Padding(
                          padding: const EdgeInsets.only(bottom: 8),
                          child: Row(
                            children: [
                              Container(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 8,
                                  vertical: 3,
                                ),
                                decoration: BoxDecoration(
                                  color: p.surfaceSoft,
                                  borderRadius: BorderRadius.circular(8),
                                ),
                                child: Text(
                                  '${line.qtyFormatted}×',
                                  style: DriverType.tabular(
                                    fontSize: 12,
                                    fontWeight: FontWeight.w800,
                                    color: p.ink,
                                  ),
                                ),
                              ),
                              const SizedBox(width: 10),
                              Expanded(
                                child: Text(
                                  line.name,
                                  style: Theme.of(context).textTheme.bodyLarge,
                                ),
                              ),
                              Text(
                                DriverType.money(line.totalPaise),
                                style: DriverType.tabular(
                                  fontSize: 13.5,
                                  fontWeight: FontWeight.w700,
                                  color: p.ink,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    const Divider(height: 20),
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text(
                          'Order Total',
                          style: Theme.of(context).textTheme.titleMedium,
                        ),
                        Text(
                          DriverType.money(order.totalPaise),
                          style: DriverType.tabular(
                            fontSize: 16,
                            fontWeight: FontWeight.w800,
                            color: p.ink,
                          ),
                        ),
                      ],
                    ),
                    if (order.giftCardDiscountPaise > 0) ...[
                      const SizedBox(height: 6),
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Text(
                            'Paid via Gift Card',
                            style: Theme.of(context).textTheme.bodyMedium,
                          ),
                          Text(
                            '-${DriverType.money(order.giftCardDiscountPaise)}',
                            style: DriverType.tabular(
                              fontSize: 13.5,
                              fontWeight: FontWeight.w700,
                              color: p.mintInk,
                            ),
                          ),
                        ],
                      ),
                      if (order.needsCodCollection) ...[
                        const SizedBox(height: 6),
                        Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            Text(
                              'Cash to Collect (COD)',
                              style: TextStyle(
                                fontFamily: DriverType.fontFamily,
                                fontSize: 13.5,
                                fontWeight: FontWeight.w800,
                                color: p.amberInk,
                              ),
                            ),
                            Text(
                              DriverType.money(order.cashToCollectPaise),
                              style: DriverType.tabular(
                                fontSize: 15,
                                fontWeight: FontWeight.w800,
                                color: p.amberInk,
                              ),
                            ),
                          ],
                        ),
                      ],
                    ],
                  ],
                ),
              ),

              if (!order.isDelivered && !order.isFailed) ...[
                const SizedBox(height: 16),
                OutlinedButton.icon(
                  key: const Key('mark_failed_open_btn'),
                  onPressed: state.isBusy
                      ? null
                      : () async {
                          final failed = await MarkFailedSheet.show(
                            context,
                            state: state,
                            order: order,
                          );
                          if (failed == true && context.mounted) {
                            Navigator.of(context).pop();
                          }
                        },
                  style: OutlinedButton.styleFrom(
                    foregroundColor: DriverColors.danger,
                    side: BorderSide(
                      color: DriverColors.danger.withValues(alpha: 0.45),
                    ),
                  ),
                  icon: const Icon(Icons.report_problem_outlined, size: 18),
                  label: const Text('Report Issue / Mark Delivery Failed'),
                ),
              ],
            ],
          ),
          bottomNavigationBar: (order.isDelivered || order.isFailed)
              ? null
              : Container(
                  padding: const EdgeInsets.fromLTRB(16, 12, 16, 20),
                  decoration: BoxDecoration(
                    color: p.surface,
                    border: Border(top: BorderSide(color: p.border)),
                  ),
                  child: SafeArea(
                    top: false,
                    child: _buildPrimaryStageAction(context, order),
                  ),
                ),
        );
      },
    );
  }

  Widget _buildPrimaryStageAction(BuildContext context, DeliveryOrder order) {
    if (order.isArrived) {
      return FilledButton.icon(
        key: const Key('open_handover_sheet_btn'),
        onPressed: state.isBusy
            ? null
            : () async {
                final done = await DoorstepHandoverSheet.show(
                  context,
                  state: state,
                  order: order,
                  imagePickerHook: imagePickerHook,
                );
                if (done == true && context.mounted) {
                  Navigator.of(context).pop();
                }
              },
        style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(54)),
        icon: Icon(
          order.otpRequired
              ? Icons.verified_user_rounded
              : Icons.check_circle_outline_rounded,
          size: 20,
        ),
        label: Text(
          order.otpRequired
              ? (order.needsCodCollection
                  ? 'Collect ${DriverType.money(order.cashToCollectPaise)} & Complete (OTP)'
                  : 'Complete Handover (6-Digit OTP)')
              : (order.needsCodCollection
                  ? 'Collect ${DriverType.money(order.cashToCollectPaise)} & Complete Delivery'
                  : 'Complete Contactless Delivery'),
        ),
      );
    }

    if (order.isOutForDelivery) {
      return SlideToConfirm(
        key: const Key('slide_mark_arrived'),
        label: 'Slide to Mark Arrived',
        isLoading: state.isBusy,
        animateShimmer: state.enableTimers,
        hapticsEnabled: state.vibrationEnabled,
        icon: Icons.location_on_rounded,
        onConfirmed: () => state.updateOrderStatus(order.id, status: 'arrived'),
      );
    }

    if (!order.packingReady) {
      return const PackingWaitingPill(
        key: Key('exec_packing_not_ready_banner'),
        fullWidth: true,
      );
    }

    return SlideToConfirm(
      key: const Key('slide_start_delivery'),
      label: 'Slide to Pick Up Order',
      isLoading: state.isBusy,
      animateShimmer: state.enableTimers,
      hapticsEnabled: state.vibrationEnabled,
      icon: Icons.two_wheeler_rounded,
      onConfirmed: () =>
          state.updateOrderStatus(order.id, status: 'out_for_delivery'),
    );
  }
}

class _DeliveryStageStepper extends StatelessWidget {
  const _DeliveryStageStepper({required this.order});

  final DeliveryOrder order;

  static const List<String> _labels = [
    'Assigned',
    'Picked Up',
    'Arrived',
    'Delivered',
  ];

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    final stage = order.stageIndex;

    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: p.surface,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: p.border),
      ),
      child: Row(
        children: List.generate(_labels.length, (idx) {
          final done = idx <= stage && !order.isFailed;
          final isCurrent = idx == stage && !order.isFailed;
          return Expanded(
            child: Column(
              children: [
                Row(
                  children: [
                    if (idx > 0)
                      Expanded(
                        child: Container(
                          height: 2.5,
                          color: idx <= stage && !order.isFailed
                              ? DriverColors.brand
                              : p.border,
                        ),
                      ),
                    Container(
                      width: 24,
                      height: 24,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: order.isFailed && idx == stage
                            ? DriverColors.danger
                            : (done
                                ? (idx == 3
                                    ? DriverColors.mintBorder
                                    : DriverColors.brand)
                                : p.surfaceSoft),
                        border: Border.all(
                          color: isCurrent
                              ? DriverColors.brand
                              : (done ? Colors.transparent : p.border),
                          width: 1.5,
                        ),
                      ),
                      child: Icon(
                        done ? Icons.check_rounded : Icons.circle,
                        size: done ? 14 : 6,
                        color: done ? Colors.white : p.subtle,
                      ),
                    ),
                    if (idx < _labels.length - 1)
                      Expanded(
                        child: Container(
                          height: 2.5,
                          color: idx < stage && !order.isFailed
                              ? DriverColors.brand
                              : p.border,
                        ),
                      ),
                  ],
                ),
                const SizedBox(height: 6),
                Text(
                  _labels[idx],
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    fontFamily: DriverType.fontFamily,
                    fontSize: 11,
                    fontWeight: isCurrent ? FontWeight.w800 : FontWeight.w600,
                    color: done ? p.ink : p.muted,
                  ),
                ),
              ],
            ),
          );
        }),
      ),
    );
  }
}

class _StopRow extends StatelessWidget {
  const _StopRow({
    required this.dotColor,
    required this.label,
    required this.title,
    required this.address,
    this.landmark,
    this.notes,
  });

  final Color dotColor;
  final String label;
  final String title;
  final String address;
  final String? landmark;
  final String? notes;

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Container(
          width: 12,
          height: 12,
          margin: const EdgeInsets.only(top: 4),
          decoration: BoxDecoration(color: dotColor, shape: BoxShape.circle),
        ),
        const SizedBox(width: 10),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                label,
                style: TextStyle(
                  fontFamily: DriverType.fontFamily,
                  fontSize: 10,
                  fontWeight: FontWeight.w800,
                  letterSpacing: 0.6,
                  color: p.muted,
                ),
              ),
              const SizedBox(height: 2),
              Text(title, style: Theme.of(context).textTheme.titleSmall),
              Text(address, style: Theme.of(context).textTheme.bodyMedium),
              if (landmark != null && landmark!.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(top: 3),
                  child: Text(
                    'Landmark: $landmark',
                    style: const TextStyle(
                      fontFamily: DriverType.fontFamily,
                      fontSize: 12,
                      fontWeight: FontWeight.w600,
                      color: DriverColors.brand,
                    ),
                  ),
                ),
              if (notes != null && notes!.isNotEmpty)
                Container(
                  margin: const EdgeInsets.only(top: 6),
                  padding: const EdgeInsets.symmetric(
                    horizontal: 10,
                    vertical: 6,
                  ),
                  decoration: BoxDecoration(
                    color: p.surfaceSoft,
                    borderRadius: BorderRadius.circular(8),
                  ),
                  child: Text(
                    'Note: $notes',
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                ),
            ],
          ),
        ),
      ],
    );
  }
}

/// Doorstep Handover Modal Sheet:
/// - Mandatory COD cash collection confirmation for BOTH `cod` and `pay_at_store`
/// - Strictly **6-digit** customer OTP verification
/// - Optional Camera / Gallery Proof-of-Delivery Photo (`POST /driver-pwa/orders/{order}/proof-photo`)
class DoorstepHandoverSheet extends StatefulWidget {
  const DoorstepHandoverSheet({
    super.key,
    required this.state,
    required this.order,
    this.imagePickerHook,
  });

  final DriverState state;
  final DeliveryOrder order;
  final PodImagePickerHook? imagePickerHook;

  static Future<bool?> show(
    BuildContext context, {
    required DriverState state,
    required DeliveryOrder order,
    PodImagePickerHook? imagePickerHook,
  }) {
    return showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => DoorstepHandoverSheet(
        state: state,
        order: order,
        imagePickerHook: imagePickerHook,
      ),
    );
  }

  @override
  State<DoorstepHandoverSheet> createState() => _DoorstepHandoverSheetState();
}

class _DoorstepHandoverSheetState extends State<DoorstepHandoverSheet> {
  final TextEditingController _otpCtrl = TextEditingController();
  final ImagePicker _picker = ImagePicker();
  bool _codConfirmed = false;
  bool _uploadingPhoto = false;
  bool _submitting = false;
  String? _proofPhotoUrl;
  String? _proofFilename;

  @override
  void dispose() {
    _otpCtrl.dispose();
    super.dispose();
  }

  Future<void> _pickAndUploadPhoto(ImageSource source) async {
    if (_uploadingPhoto) return;
    setState(() => _uploadingPhoto = true);
    try {
      Uint8List? bytes;
      String? filename;
      if (widget.imagePickerHook != null) {
        final picked = await widget.imagePickerHook!(source);
        bytes = picked?.bytes;
        filename = picked?.filename;
      } else {
        final xfile = await _picker.pickImage(
          source: source,
          imageQuality: 78,
          maxWidth: 1600,
        );
        if (xfile != null) {
          bytes = await xfile.readAsBytes();
          filename = xfile.name;
        }
      }
      if (!mounted || bytes == null || bytes.isEmpty) return;

      final url = await widget.state.uploadProofPhoto(
        widget.order.id,
        bytes: bytes,
        filename: filename ?? 'pod_${widget.order.number}.jpg',
      );
      if (mounted && url != null) {
        setState(() {
          _proofPhotoUrl = url;
          _proofFilename = filename ?? 'POD photo uploaded';
        });
      }
    } catch (_) {
      DriverToast.error('Could not capture photo on this device');
    } finally {
      if (mounted) setState(() => _uploadingPhoto = false);
    }
  }

  Future<void> _submitHandover() async {
    final otp = _otpCtrl.text.replaceAll(RegExp(r'\D'), '');
    final needsCod = widget.order.needsCodCollection;
    if (needsCod && !_codConfirmed) {
      DriverToast.warning(
        'Confirm cash collection of ${DriverType.money(widget.order.cashToCollectPaise)} first',
      );
      return;
    }
    if (widget.order.otpRequired && otp.length != 6) {
      DriverToast.warning('Enter the customer\'s 6-digit Delivery OTP');
      return;
    }
    setState(() => _submitting = true);
    // F-05: Never send fake 0 for unpaid COD; send exact cash-to-collect (cod_due_paise, accounting
    // for partial Gift Card / wallet credit) for unpaid COD and omit for prepaid / already-paid COD orders.
    final int? codAmountPaise =
        needsCod && widget.order.cashToCollectPaise > 0
            ? widget.order.cashToCollectPaise
            : null;
    final ok = await widget.state.updateOrderStatus(
      widget.order.id,
      status: 'delivered',
      otp: widget.order.otpRequired && otp.isNotEmpty ? otp : null,
      proofPhotoUrl: _proofPhotoUrl,
      codCollectedPaise: codAmountPaise,
    );
    if (!mounted) return;
    setState(() => _submitting = false);
    if (ok) {
      Navigator.of(context).pop(true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    final needsCod = widget.order.needsCodCollection;
    final otpDigits = _otpCtrl.text.replaceAll(RegExp(r'\D'), '');
    final otpReady = !widget.order.otpRequired || otpDigits.length == 6;
    final canSubmit = !_submitting &&
        !_uploadingPhoto &&
        otpReady &&
        (!needsCod || _codConfirmed);

    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
      child: Container(
        key: const Key('doorstep_handover_sheet'),
        padding: const EdgeInsets.fromLTRB(20, 14, 20, 24),
        decoration: BoxDecoration(
          color: p.surface,
          borderRadius: const BorderRadius.vertical(top: Radius.circular(20)),
          border: Border(top: BorderSide(color: p.border)),
        ),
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
              const SizedBox(height: 14),
              Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'Doorstep Handover',
                          style: Theme.of(context).textTheme.titleLarge,
                        ),
                        Text(
                          'Order #${widget.order.number} · ${widget.order.customerName}',
                          style: Theme.of(context).textTheme.bodySmall,
                        ),
                      ],
                    ),
                  ),
                  IconButton(
                    onPressed: () => Navigator.of(context).pop(false),
                    icon: const Icon(Icons.close_rounded),
                  ),
                ],
              ),
              const SizedBox(height: 14),

              // Mandatory COD Confirmation for BOTH `cod` & `pay_at_store` (unpaid only)
              if (needsCod) ...[
                Material(
                  key: const Key('handover_cod_alert_box'),
                  color: p.amberBg,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(14),
                    side: const BorderSide(
                      color: DriverColors.amberBorder,
                      width: 1.2,
                    ),
                  ),
                  clipBehavior: Clip.antiAlias,
                  child: Padding(
                    padding: const EdgeInsets.all(14),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Icon(Icons.payments_rounded,
                                color: p.amberInk, size: 20),
                            const SizedBox(width: 8),
                            Expanded(
                              child: Text(
                                'Collect ${DriverType.money(widget.order.cashToCollectPaise)} Cash',
                                style: DriverType.tabular(
                                  fontSize: 15,
                                  fontWeight: FontWeight.w800,
                                  color: p.amberInk,
                                ),
                              ),
                            ),
                          ],
                        ),
                        if (widget.order.giftCardDiscountPaise > 0) ...[
                          const SizedBox(height: 6),
                          Text(
                            'Order total ${DriverType.money(widget.order.totalPaise)} · '
                            '${DriverType.money(widget.order.giftCardDiscountPaise)} paid via Gift Card · '
                            'Collect ${DriverType.money(widget.order.cashToCollectPaise)} cash',
                            key: const Key('handover_cod_gift_card_note'),
                            style: DriverType.tabular(
                              fontSize: 12,
                              fontWeight: FontWeight.w600,
                              color: p.amberInk,
                            ),
                          ),
                        ],
                        const SizedBox(height: 8),
                        CheckboxListTile(
                          key: const Key('handover_cod_checkbox'),
                          value: _codConfirmed,
                          onChanged: (v) =>
                              setState(() => _codConfirmed = v ?? false),
                          contentPadding: EdgeInsets.zero,
                          controlAffinity: ListTileControlAffinity.leading,
                          activeColor: DriverColors.brand,
                          title: Text(
                            'I have collected ${DriverType.money(widget.order.cashToCollectPaise)} cash from the customer',
                            style: TextStyle(
                              fontFamily: DriverType.fontFamily,
                              fontSize: 13,
                              fontWeight: FontWeight.w700,
                              color: p.amberInk,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
                const SizedBox(height: 16),
              ] else ...[
                Container(
                  key: const Key('handover_prepaid_banner'),
                  padding: const EdgeInsets.symmetric(
                    horizontal: 12,
                    vertical: 10,
                  ),
                  decoration: BoxDecoration(
                    color: p.mintBg,
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: DriverColors.mintBorder),
                  ),
                  child: Row(
                    children: [
                      Icon(Icons.verified_rounded, color: p.mintInk, size: 18),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          widget.order.isCod
                              ? (!widget.order.isPaid &&
                                      widget.order.giftCardDiscountPaise > 0
                                  ? 'Paid via Gift Card — Collect ₹0 Cash'
                                  : 'COD Already Paid (${widget.order.paymentStatus.toUpperCase()}) — Collect ₹0 Cash')
                              : 'Prepaid Online — Collect ₹0 Cash',
                          style: TextStyle(
                            fontFamily: DriverType.fontFamily,
                            fontSize: 12.5,
                            fontWeight: FontWeight.w700,
                            color: p.mintInk,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 16),
              ],

              // 6-Digit Customer OTP OR Contactless Delivery Photo Proof
              if (widget.order.otpRequired) ...[
                Text(
                  'Customer 6-Digit Delivery OTP',
                  style: Theme.of(context).textTheme.titleSmall,
                ),
                const SizedBox(height: 8),
                SixDigitOtpField(
                  controller: _otpCtrl,
                  inputKey: const Key('handover_otp_input'),
                  enabled: !_submitting,
                  onChanged: (_) => setState(() {}),
                  onCompleted: (_) {
                    FocusScope.of(context).unfocus();
                    if (mounted) setState(() {});
                  },
                ),
                const SizedBox(height: 16),
              ] else ...[
                Container(
                  key: const Key('contactless_handover_banner'),
                  padding: const EdgeInsets.all(14),
                  decoration: BoxDecoration(
                    color: p.tealBg,
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(
                      color: DriverColors.tealBorder,
                      width: 1.2,
                    ),
                  ),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Icon(
                        Icons.photo_camera_front_rounded,
                        color: p.tealInk,
                        size: 20,
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'Contactless Delivery — Capture Doorstep Photo Proof',
                              style: TextStyle(
                                fontFamily: DriverType.fontFamily,
                                fontSize: 13,
                                fontWeight: FontWeight.w800,
                                color: p.tealInk,
                              ),
                            ),
                            const SizedBox(height: 3),
                            Text(
                              'Leave items safely at the doorstep and attach photo proof below to complete delivery.',
                              style: TextStyle(
                                fontFamily: DriverType.fontFamily,
                                fontSize: 12,
                                color: p.tealInk,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 16),
              ],

              // Optional / Recommended Doorstep POD Photo upload
              Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: p.surfaceSoft,
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(color: p.border),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Icon(
                          _proofPhotoUrl != null
                              ? Icons.check_circle_rounded
                              : Icons.camera_alt_outlined,
                          size: 18,
                          color: _proofPhotoUrl != null
                              ? DriverColors.mintBorder
                              : p.muted,
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            _proofPhotoUrl != null
                                ? 'POD Photo Attached (${_proofFilename ?? 'Uploaded'})'
                                : (widget.order.otpRequired
                                    ? 'Proof of Delivery Photo (Optional)'
                                    : 'Doorstep Photo Proof (Recommended)'),
                            style: Theme.of(context).textTheme.titleSmall,
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 10),
                    Row(
                      children: [
                        Expanded(
                          child: OutlinedButton.icon(
                            key: const Key('pod_camera_btn'),
                            onPressed: _uploadingPhoto
                                ? null
                                : () => _pickAndUploadPhoto(ImageSource.camera),
                            icon: const Icon(Icons.photo_camera_rounded,
                                size: 17),
                            label: Text(_uploadingPhoto ? 'Uploading...' : 'Camera'),
                          ),
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: OutlinedButton.icon(
                            key: const Key('pod_gallery_btn'),
                            onPressed: _uploadingPhoto
                                ? null
                                : () => _pickAndUploadPhoto(ImageSource.gallery),
                            icon: const Icon(Icons.photo_library_outlined,
                                size: 17),
                            label: const Text('Gallery'),
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 18),

              FilledButton.icon(
                key: const Key('confirm_handover_btn'),
                onPressed: canSubmit ? _submitHandover : null,
                style: FilledButton.styleFrom(
                  minimumSize: const Size.fromHeight(52),
                ),
                icon: _submitting
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: Colors.white,
                        ),
                      )
                    : const Icon(Icons.check_circle_rounded, size: 20),
                label: const Text('Confirm Delivery Complete'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Mark Failed Delivery Modal Sheet with quick reason pills + custom note.
class MarkFailedSheet extends StatefulWidget {
  const MarkFailedSheet({
    super.key,
    required this.state,
    required this.order,
  });

  final DriverState state;
  final DeliveryOrder order;

  static Future<bool?> show(
    BuildContext context, {
    required DriverState state,
    required DeliveryOrder order,
  }) {
    return showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => MarkFailedSheet(state: state, order: order),
    );
  }

  @override
  State<MarkFailedSheet> createState() => _MarkFailedSheetState();
}

class _MarkFailedSheetState extends State<MarkFailedSheet> {
  static const List<String> _reasons = [
    'Customer unreachable',
    'Wrong address',
    'Customer refused',
    'Store delay',
  ];

  String _selectedReason = _reasons.first;
  final TextEditingController _noteCtrl = TextEditingController();
  bool _submitting = false;

  @override
  void dispose() {
    _noteCtrl.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    setState(() => _submitting = true);
    final extra = _noteCtrl.text.trim();
    final combined = extra.isEmpty ? _selectedReason : '$_selectedReason — $extra';
    final ok = await widget.state.updateOrderStatus(
      widget.order.id,
      status: 'failed',
      note: combined,
    );
    if (!mounted) return;
    setState(() => _submitting = false);
    if (ok) {
      Navigator.of(context).pop(true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
      child: Container(
        key: const Key('mark_failed_sheet'),
        padding: const EdgeInsets.fromLTRB(20, 14, 20, 24),
        decoration: BoxDecoration(
          color: p.surface,
          borderRadius: const BorderRadius.vertical(top: Radius.circular(20)),
          border: Border(top: BorderSide(color: p.border)),
        ),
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
              const SizedBox(height: 14),
              Text(
                'Mark Delivery Failed',
                style: Theme.of(context).textTheme.titleLarge,
              ),
              const SizedBox(height: 4),
              Text(
                'Select why order #${widget.order.number} could not be delivered. Store dispatch will be alerted immediately.',
                style: Theme.of(context).textTheme.bodyMedium,
              ),
              const SizedBox(height: 14),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: _reasons.map((reason) {
                  final selected = _selectedReason == reason;
                  return ChoiceChip(
                    label: Text(reason),
                    selected: selected,
                    selectedColor: p.dangerBg,
                    labelStyle: TextStyle(
                      fontFamily: DriverType.fontFamily,
                      fontSize: 12.5,
                      fontWeight: FontWeight.w700,
                      color: selected ? DriverColors.danger : p.ink,
                    ),
                    side: BorderSide(
                      color: selected ? DriverColors.danger : p.border,
                    ),
                    onSelected: (_) => setState(() => _selectedReason = reason),
                  );
                }).toList(),
              ),
              const SizedBox(height: 14),
              TextField(
                key: const Key('failed_note_input'),
                controller: _noteCtrl,
                maxLines: 2,
                decoration: const InputDecoration(
                  labelText: 'Additional Details (Optional)',
                  hintText: 'e.g. Called customer 3 times, gate locked',
                ),
              ),
              const SizedBox(height: 18),
              FilledButton.icon(
                key: const Key('confirm_failed_btn'),
                onPressed: _submitting ? null : _submit,
                style: FilledButton.styleFrom(
                  backgroundColor: DriverColors.danger,
                  minimumSize: const Size.fromHeight(50),
                ),
                icon: _submitting
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: Colors.white,
                        ),
                      )
                    : const Icon(Icons.cancel_rounded, size: 19),
                label: const Text('Confirm Delivery Failed'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
