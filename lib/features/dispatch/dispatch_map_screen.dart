import 'package:flutter/material.dart';
import '../../core/models.dart';
import '../../core/navigation_launcher.dart';
import '../../core/theme.dart';
import '../../state/driver_state.dart';
import '../../widgets/driver_badges.dart';
import '../../widgets/driver_google_map.dart';
import '../../widgets/masked_call_sheet.dart';
import '../../widgets/slide_to_confirm.dart';
import '../chat/customer_chat_sheet.dart';
import '../orders/order_execution_screen.dart';
import '../orders/orders_queue_screen.dart';

/// Tab 1: Live Dispatch Map & Active Order Execution Console.
class DispatchMapScreen extends StatefulWidget {
  const DispatchMapScreen({
    super.key,
    required this.state,
    required this.onJumpToOrdersTab,
    this.imagePickerHook,
  });

  final DriverState state;
  final void Function({OrdersQueueFilter? initialFilter}) onJumpToOrdersTab;
  final PodImagePickerHook? imagePickerHook;

  @override
  State<DispatchMapScreen> createState() => _DispatchMapScreenState();
}

class _DispatchMapScreenState extends State<DispatchMapScreen>
    with SingleTickerProviderStateMixin {
  late final AnimationController _radarCtrl;

  @override
  void initState() {
    super.initState();
    _radarCtrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 2200),
    );
    if (widget.state.enableTimers) {
      _radarCtrl.repeat();
    }
  }

  @override
  void dispose() {
    _radarCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    final state = widget.state;
    final active = state.activeOrders;
    final focused = state.selectedActiveOrder;
    final driver = state.driver;

    return RefreshIndicator(
      color: DriverColors.brand,
      onRefresh: () => state.refreshFeed(),
      child: ListView(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
        children: [
          // Interactive Runtime Google Maps / Warm Taza Route Canvas
          DriverGoogleMap(
            mapsConfig: state.mapsConfig,
            driverLat: state.lastLocationFix?.lat ?? driver?.driverLat,
            driverLng: state.lastLocationFix?.lng ?? driver?.driverLng,
            storeLat: focused?.storeLat ?? driver?.storeLat,
            storeLng: focused?.storeLng ?? driver?.storeLng,
            customerLat: focused?.latitude,
            customerLng: focused?.longitude,
            storeLabel: focused?.storeName ?? driver?.storeName ?? 'Pickup Store',
            customerLabel: focused?.customerName ?? 'Dropoff Zone',
            directions:
                focused != null ? state.directionsFor(focused.id) : null,
            distanceKm: focused?.distanceKm,
            etaMinutes: focused?.etaMinutes,
            height: 230,
          ),
          const SizedBox(height: 14),

          // Pending incoming offers shortcut banner when driver dismissed overlay
          if (state.incomingOffers.isNotEmpty) ...[
            InkWell(
              key: const Key('dispatch_offers_banner'),
              onTap: () => state.previewOfferOverlay(state.incomingOffers.first),
              borderRadius: BorderRadius.circular(14),
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                decoration: BoxDecoration(
                  color: p.brandSoft,
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(
                    color: DriverColors.brand.withValues(alpha: 0.45),
                  ),
                ),
                child: Row(
                  children: [
                    const Icon(
                      Icons.notifications_active_rounded,
                      color: DriverColors.brand,
                      size: 20,
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        '${state.incomingOffers.length} new delivery ${state.incomingOffers.length == 1 ? 'offer' : 'offers'} ready for pickup',
                        style: const TextStyle(
                          fontFamily: DriverType.fontFamily,
                          fontSize: 13.5,
                          fontWeight: FontWeight.w800,
                          color: DriverColors.brand,
                        ),
                      ),
                    ),
                    const Text(
                      'Review',
                      style: TextStyle(
                        fontFamily: DriverType.fontFamily,
                        fontSize: 13,
                        fontWeight: FontWeight.w800,
                        color: DriverColors.brand,
                      ),
                    ),
                    const SizedBox(width: 4),
                    const Icon(
                      Icons.arrow_forward_ios_rounded,
                      size: 13,
                      color: DriverColors.brand,
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 14),
          ],

          // Active order selector pills when driver has active deliveries
          if (active.length > 1) ...[
            SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: Row(
                children: active.map((order) {
                  final selected = focused?.id == order.id;
                  return Padding(
                    padding: const EdgeInsets.only(right: 8),
                    child: ChoiceChip(
                      key: Key('active_order_pill_${order.id}'),
                      selected: selected,
                      selectedColor: p.brandSoft,
                      backgroundColor: p.surface,
                      side: BorderSide(
                        color: selected ? DriverColors.brand : p.border,
                      ),
                      label: Text(
                        '#${order.number} · ${order.customerName.split(' ').first}',
                        style: TextStyle(
                          fontFamily: DriverType.fontFamily,
                          fontSize: 12.5,
                          fontWeight: FontWeight.w700,
                          color: selected ? DriverColors.brand : p.ink,
                        ),
                      ),
                      onSelected: (_) => state.selectActiveOrder(order.id),
                    ),
                  );
                }).toList(),
              ),
            ),
            const SizedBox(height: 12),
          ],

          if (focused != null)
            _FocusedOrderCard(
              order: focused,
              state: state,
              imagePickerHook: widget.imagePickerHook,
            )
          else
            _EmptyDispatchRadar(
              isOnline: state.isOnline,
              radarController: _radarCtrl,
              activeFleetCount: state.activeFleetTrips.length,
              onGoOnline: () => state.toggleDutyOnline(true),
              onViewOrders: () => widget.onJumpToOrdersTab(
                initialFilter: OrdersQueueFilter.fleetTrips,
              ),
            ),
        ],
      ),
    );
  }
}

class _FocusedOrderCard extends StatelessWidget {
  const _FocusedOrderCard({
    required this.order,
    required this.state,
    this.imagePickerHook,
  });

  final DeliveryOrder order;
  final DriverState state;
  final PodImagePickerHook? imagePickerHook;

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    final isCalling = state.isCallingOrder(order.id);
    final pendingSync = state.hasPendingOfflineSync(order.id);

    return Container(
      key: Key('dispatch_focused_card_${order.id}'),
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: p.surface,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: p.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Wrap(
                      spacing: 8,
                      runSpacing: 6,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        Text(
                          'Order #${order.number}',
                          style: Theme.of(context).textTheme.titleLarge,
                        ),
                        OrderStatusPill(order: order),
                        if (pendingSync)
                          OfflinePendingSyncBadge(
                            key: Key('offline_pending_sync_badge_${order.id}'),
                          ),
                      ],
                    ),
                    const SizedBox(height: 4),
                    Text(
                      '${order.customerName} · ${order.itemsCountLabel}',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.bodyMedium,
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Column(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Text(
                    DriverType.money(order.totalPaise),
                    style: DriverType.tabular(
                      fontSize: 17,
                      fontWeight: FontWeight.w800,
                      color: p.ink,
                    ),
                  ),
                  Text(
                    'Earn ${DriverType.money(order.earningPaise)}',
                    style: DriverType.tabular(
                      fontSize: 11.5,
                      fontWeight: FontWeight.w700,
                      color: p.mintInk,
                    ),
                  ),
                ],
              ),
            ],
          ),
          const SizedBox(height: 12),

          Wrap(
            spacing: 8,
            runSpacing: 6,
            children: [
              PaymentModeBadge(order: order),
              if (order.distanceKm != null)
                _InfoTag(
                  icon: Icons.route_rounded,
                  text: DriverType.distance(order.distanceKm),
                ),
              if (order.etaMinutes != null)
                _InfoTag(
                  icon: Icons.schedule_rounded,
                  text: DriverType.eta(order.etaMinutes),
                ),
            ],
          ),
          const SizedBox(height: 12),

          // Pickup → Dropoff compact block
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: p.surfaceSoft,
              borderRadius: BorderRadius.circular(12),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Container(
                      width: 8,
                      height: 8,
                      decoration: BoxDecoration(
                        color: p.ink,
                        shape: BoxShape.circle,
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        'Pickup: ${order.storeName}',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.titleSmall,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 6),
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Container(
                      width: 8,
                      height: 8,
                      margin: const EdgeInsets.only(top: 5),
                      decoration: const BoxDecoration(
                        color: DriverColors.brand,
                        shape: BoxShape.circle,
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        order.fullAddress,
                        style: Theme.of(context).textTheme.bodyMedium,
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),

          // Stage-aware Turn-by-Turn Navigation CTA (Store Pickup vs Customer Dropoff)
          OutlinedButton.icon(
            key: const Key('dispatch_nav_btn'),
            onPressed: () => DriverNavigationLauncher.launchTurnByTurn(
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
              minimumSize: const Size.fromHeight(44),
            ),
            icon: Icon(
              order.shouldNavigateToStore
                  ? Icons.storefront_rounded
                  : Icons.navigation_rounded,
              size: 18,
            ),
            label: Text(order.navigationButtonLabel),
          ),
          const SizedBox(height: 8),

          // Quick action strip: Call, Chat, Details
          Row(
            children: [
              Expanded(
                child: _QuickActionBtn(
                  key: const Key('dispatch_call_btn'),
                  icon: Icons.call_rounded,
                  label: isCalling ? 'Calling...' : 'Call',
                  isLoading: isCalling,
                  onTap: (order.canCallCustomer && !isCalling)
                      ? () => triggerMaskedCustomerCall(
                            context,
                            state: state,
                            order: order,
                          )
                      : null,
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: _QuickActionBtn(
                  key: const Key('dispatch_chat_btn'),
                  icon: Icons.chat_bubble_outline_rounded,
                  label: 'Chat',
                  onTap: () => CustomerChatSheet.show(
                    context,
                    state: state,
                    order: order,
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: _QuickActionBtn(
                  key: const Key('dispatch_details_btn'),
                  icon: Icons.receipt_long_rounded,
                  label: 'Details',
                  onTap: () => Navigator.of(context).push(
                    MaterialPageRoute<void>(
                      builder: (_) => OrderExecutionScreen(
                        state: state,
                        orderId: order.id,
                        imagePickerHook: imagePickerHook,
                      ),
                    ),
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 14),

          // Primary Stage CTA (Packing Gate -> Slide-to-Confirm -> OTP / Contactless Handover Sheet)
          if (order.isArrived)
            FilledButton.icon(
              key: const Key('dispatch_complete_handover_btn'),
              onPressed: state.isBusy
                  ? null
                  : () => DoorstepHandoverSheet.show(
                        context,
                        state: state,
                        order: order,
                        imagePickerHook: imagePickerHook,
                      ),
              style: FilledButton.styleFrom(
                minimumSize: const Size.fromHeight(54),
              ),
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
            )
          else if (order.isOutForDelivery)
            SlideToConfirm(
              key: const Key('dispatch_slide_arrived'),
              label: 'Slide to Mark Arrived',
              isLoading: state.isBusy,
              animateShimmer: state.enableTimers,
              hapticsEnabled: state.vibrationEnabled,
              icon: Icons.location_on_rounded,
              onConfirmed: () =>
                  state.updateOrderStatus(order.id, status: 'arrived'),
            )
          else if (!order.packingReady)
            PackingWaitingPill(
              key: Key('dispatch_packing_not_ready_${order.id}'),
              fullWidth: true,
            )
          else
            SlideToConfirm(
              key: const Key('dispatch_slide_start'),
              label: 'Slide to Pick Up Order',
              isLoading: state.isBusy,
              animateShimmer: state.enableTimers,
              hapticsEnabled: state.vibrationEnabled,
              icon: Icons.two_wheeler_rounded,
              onConfirmed: () => state.updateOrderStatus(
                order.id,
                status: 'out_for_delivery',
              ),
            ),
        ],
      ),
    );
  }
}

class _InfoTag extends StatelessWidget {
  const _InfoTag({required this.icon, required this.text});

  final IconData icon;
  final String text;

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 5),
      decoration: BoxDecoration(
        color: p.surfaceSoft,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 13, color: p.muted),
          const SizedBox(width: 4),
          Text(
            text,
            style: DriverType.tabular(
              fontSize: 11.5,
              fontWeight: FontWeight.w700,
              color: p.ink,
            ),
          ),
        ],
      ),
    );
  }
}

class _QuickActionBtn extends StatelessWidget {
  const _QuickActionBtn({
    super.key,
    required this.icon,
    required this.label,
    required this.onTap,
    this.isLoading = false,
  });

  final IconData icon;
  final String label;
  final VoidCallback? onTap;
  final bool isLoading;

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    final enabled = onTap != null && !isLoading;
    return InkWell(
      onTap: enabled ? onTap : null,
      borderRadius: BorderRadius.circular(12),
      child: Container(
        padding: const EdgeInsets.symmetric(vertical: 10),
        decoration: BoxDecoration(
          color: p.surfaceSoft,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: p.border),
        ),
        child: Column(
          children: [
            if (isLoading)
              const SizedBox(
                width: 18,
                height: 18,
                child: CircularProgressIndicator(
                  strokeWidth: 2,
                  color: DriverColors.brand,
                ),
              )
            else
              Icon(
                icon,
                size: 18,
                color: !enabled ? p.subtle : p.ink,
              ),
            const SizedBox(height: 4),
            Text(
              label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontFamily: DriverType.fontFamily,
                fontSize: 11.5,
                fontWeight: FontWeight.w700,
                color: !enabled ? p.subtle : p.ink,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _EmptyDispatchRadar extends StatelessWidget {
  const _EmptyDispatchRadar({
    required this.isOnline,
    required this.radarController,
    required this.activeFleetCount,
    required this.onGoOnline,
    required this.onViewOrders,
  });

  final bool isOnline;
  final AnimationController radarController;
  final int activeFleetCount;
  final VoidCallback onGoOnline;
  final VoidCallback onViewOrders;

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);

    return Container(
      key: const Key('empty_dispatch_card'),
      padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 28),
      decoration: BoxDecoration(
        color: p.surface,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: p.border),
      ),
      child: Column(
        children: [
          if (isOnline)
            SizedBox(
              width: 88,
              height: 88,
              child: AnimatedBuilder(
                animation: radarController,
                builder: (context, _) {
                  final t = radarController.value;
                  return Stack(
                    alignment: Alignment.center,
                    children: [
                      Container(
                        width: 44 + (44 * t),
                        height: 44 + (44 * t),
                        decoration: BoxDecoration(
                          shape: BoxShape.circle,
                          color: DriverColors.mintBorder
                              .withValues(alpha: (1.0 - t) * 0.25),
                        ),
                      ),
                      Container(
                        width: 52,
                        height: 52,
                        decoration: BoxDecoration(
                          shape: BoxShape.circle,
                          color: p.mintBg,
                          border: Border.all(
                            color: DriverColors.mintBorder,
                            width: 1.6,
                          ),
                        ),
                        child: Icon(
                          Icons.radar_rounded,
                          color: p.mintInk,
                          size: 26,
                        ),
                      ),
                    ],
                  );
                },
              ),
            )
          else
            Container(
              width: 56,
              height: 56,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: p.surfaceSoft,
                border: Border.all(color: p.border),
              ),
              child: Icon(Icons.bedtime_outlined, color: p.muted, size: 26),
            ),
          const SizedBox(height: 14),
          Text(
            isOnline ? 'Scanning for Nearby Orders' : 'You Are Currently Off Duty',
            textAlign: TextAlign.center,
            style: Theme.of(context).textTheme.titleMedium,
          ),
          const SizedBox(height: 6),
          Text(
            isOnline
                ? 'Stay online to receive instant 30-second delivery offers as soon as the store marks an order Ready.'
                : 'Switch to ONLINE whenever you are ready to accept deliveries.',
            textAlign: TextAlign.center,
            style: Theme.of(context).textTheme.bodyMedium,
          ),
          const SizedBox(height: 16),
          if (!isOnline)
            FilledButton.icon(
              key: const Key('empty_go_online_btn'),
              onPressed: onGoOnline,
              icon: const Icon(Icons.power_settings_new_rounded, size: 18),
              label: const Text('Go Online Now'),
            )
          else if (activeFleetCount > 0)
            OutlinedButton.icon(
              key: const Key('empty_open_fleet_trips_btn'),
              onPressed: onViewOrders,
              icon: const Icon(Icons.local_shipping_outlined, size: 18),
              label: Text('Open $activeFleetCount Active Fleet Trip(s)'),
            ),
        ],
      ),
    );
  }
}
