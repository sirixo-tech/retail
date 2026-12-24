import 'package:flutter/material.dart';
import '../../core/models.dart';
import '../../core/theme.dart';
import '../../state/driver_state.dart';
import '../../widgets/driver_badges.dart';
import '../fleet/fleet_trip_runner_screen.dart';
import 'order_execution_screen.dart';

enum OrdersQueueFilter { offers, active, fleetTrips, history }

/// Tab 2: 4-Pill Filterable Queue (`Offers | Active | Fleet Trips | History`).
class OrdersQueueScreen extends StatefulWidget {
  const OrdersQueueScreen({
    super.key,
    required this.state,
    this.initialFilter,
    this.filterRequestVersion = 0,
    this.imagePickerHook,
  });

  final DriverState state;
  final OrdersQueueFilter? initialFilter;
  final int filterRequestVersion;
  final PodImagePickerHook? imagePickerHook;

  @override
  State<OrdersQueueScreen> createState() => _OrdersQueueScreenState();
}

class _OrdersQueueScreenState extends State<OrdersQueueScreen> {
  OrdersQueueFilter _filter = OrdersQueueFilter.active;

  @override
  void initState() {
    super.initState();
    if (widget.initialFilter != null) {
      _filter = widget.initialFilter!;
    } else if (widget.state.activeOrders.isEmpty &&
        widget.state.incomingOffers.isNotEmpty) {
      _filter = OrdersQueueFilter.offers;
    }
  }

  @override
  void didUpdateWidget(covariant OrdersQueueScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.initialFilter != null &&
        widget.filterRequestVersion != oldWidget.filterRequestVersion) {
      _filter = widget.initialFilter!;
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = widget.state;
    final p = DriverPalette.of(context);
    final historyOrders = <DeliveryOrder>[
      ...state.completedOrders,
      ...state.failedOrders,
    ];

    return Column(
      children: [
        // 4-Pill Filter Bar
        Container(
          width: double.infinity,
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 10),
          decoration: BoxDecoration(
            color: p.canvas,
            border: Border(bottom: BorderSide(color: p.border)),
          ),
          child: SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(
              children: [
                _FilterPill(
                  key: const Key('orders_filter_offers'),
                  label: 'Offers',
                  count: state.incomingOffers.length,
                  selected: _filter == OrdersQueueFilter.offers,
                  onTap: () =>
                      setState(() => _filter = OrdersQueueFilter.offers),
                ),
                const SizedBox(width: 8),
                _FilterPill(
                  key: const Key('orders_filter_active'),
                  label: 'Active',
                  count: state.activeOrders.length,
                  selected: _filter == OrdersQueueFilter.active,
                  onTap: () =>
                      setState(() => _filter = OrdersQueueFilter.active),
                ),
                const SizedBox(width: 8),
                _FilterPill(
                  key: const Key('orders_filter_fleet'),
                  label: 'Fleet Trips',
                  count: state.fleetTrips.length,
                  selected: _filter == OrdersQueueFilter.fleetTrips,
                  onTap: () {
                    setState(() => _filter = OrdersQueueFilter.fleetTrips);
                    state.loadFleetTrips(silent: true);
                  },
                ),
                const SizedBox(width: 8),
                _FilterPill(
                  key: const Key('orders_filter_history'),
                  label: 'History',
                  count: historyOrders.length,
                  selected: _filter == OrdersQueueFilter.history,
                  onTap: () =>
                      setState(() => _filter = OrdersQueueFilter.history),
                ),
              ],
            ),
          ),
        ),

        // List Content
        Expanded(
          child: RefreshIndicator(
            color: DriverColors.brand,
            onRefresh: () async {
              await state.refreshFeed();
              await state.loadFleetTrips(silent: true);
            },
            child: switch (_filter) {
              OrdersQueueFilter.offers => _buildOffersList(context, state),
              OrdersQueueFilter.active => _buildActiveList(context, state),
              OrdersQueueFilter.fleetTrips => _buildFleetList(context, state),
              OrdersQueueFilter.history =>
                _buildHistoryList(context, state, historyOrders),
            },
          ),
        ),
      ],
    );
  }

  Widget _buildOffersList(BuildContext context, DriverState state) {
    if (state.incomingOffers.isEmpty) {
      return _EmptyQueueState(
        icon: Icons.local_offer_outlined,
        title: 'No incoming offers right now',
        subtitle: 'Ready-for-dispatch orders from your store appear here instantly.',
      );
    }
    return ListView.separated(
      padding: const EdgeInsets.all(16),
      itemCount: state.incomingOffers.length,
      separatorBuilder: (_, _) => const SizedBox(height: 12),
      itemBuilder: (context, idx) {
        final order = state.incomingOffers[idx];
        return _OrderCard(
          order: order,
          trailingAction: Row(
            children: [
              Expanded(
                child: OutlinedButton(
                  key: Key('queue_skip_${order.id}'),
                  onPressed:
                      state.isBusy ? null : () => state.declineOffer(order),
                  style: OutlinedButton.styleFrom(
                    minimumSize: const Size(0, 42),
                  ),
                  child: const Text('Skip'),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                flex: 2,
                child: FilledButton.icon(
                  key: Key('queue_accept_${order.id}'),
                  onPressed:
                      state.isBusy ? null : () => state.acceptOffer(order),
                  style: FilledButton.styleFrom(
                    minimumSize: const Size(0, 42),
                  ),
                  icon: const Icon(Icons.check_rounded, size: 17),
                  label: const Text('Accept'),
                ),
              ),
            ],
          ),
          onTap: () => state.previewOfferOverlay(order),
        );
      },
    );
  }

  Widget _buildActiveList(BuildContext context, DriverState state) {
    if (state.activeOrders.isEmpty) {
      return _EmptyQueueState(
        icon: Icons.two_wheeler_outlined,
        title: 'No active deliveries',
        subtitle: 'Accepted orders appear here until doorstep handover is verified.',
      );
    }
    return ListView.separated(
      padding: const EdgeInsets.all(16),
      itemCount: state.activeOrders.length,
      separatorBuilder: (_, _) => const SizedBox(height: 12),
      itemBuilder: (context, idx) {
        final order = state.activeOrders[idx];
        return _OrderCard(
          order: order,
          onTap: () => Navigator.of(context).push(
            MaterialPageRoute<void>(
              builder: (_) => OrderExecutionScreen(
                state: state,
                orderId: order.id,
                imagePickerHook: widget.imagePickerHook,
              ),
            ),
          ),
        );
      },
    );
  }

  Widget _buildFleetList(BuildContext context, DriverState state) {
    final p = DriverPalette.of(context);
    if (state.loadingFleetTrips && state.fleetTrips.isEmpty) {
      return const Center(
        child: CircularProgressIndicator(color: DriverColors.brand),
      );
    }
    if (state.fleetTrips.isEmpty) {
      return _EmptyQueueState(
        icon: Icons.local_shipping_outlined,
        title: 'No assigned fleet trips',
        subtitle:
            'Multi-stop warehouse replenishment and mixed fleet routes appear here.',
      );
    }
    return ListView.separated(
      padding: const EdgeInsets.all(16),
      itemCount: state.fleetTrips.length,
      separatorBuilder: (_, _) => const SizedBox(height: 12),
      itemBuilder: (context, idx) {
        final trip = state.fleetTrips[idx];
        return InkWell(
          key: Key('fleet_trip_card_${trip.id}'),
          onTap: () => Navigator.of(context).push(
            MaterialPageRoute<void>(
              builder: (_) => FleetTripRunnerScreen(
                state: state,
                tripId: trip.id,
              ),
            ),
          ),
          borderRadius: BorderRadius.circular(16),
          child: Container(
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
                    Flexible(
                      child: Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 9,
                          vertical: 4,
                        ),
                        decoration: BoxDecoration(
                          color: p.brandSoft,
                          borderRadius: BorderRadius.circular(999),
                        ),
                        child: Text(
                          trip.tripKindLabel,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            fontFamily: DriverType.fontFamily,
                            fontSize: 11,
                            fontWeight: FontWeight.w800,
                            color: DriverColors.brand,
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Text(
                      '${trip.completedStopsCount}/${trip.stops.length} stops',
                      style: DriverType.tabular(
                        fontSize: 12.5,
                        fontWeight: FontWeight.w800,
                        color: p.mintInk,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        'Trip ${trip.tripNumber}',
                        style: Theme.of(context).textTheme.titleMedium,
                      ),
                    ),
                    Text(
                      DriverType.distance(
                        trip.remainingDistanceKm > 0
                            ? trip.remainingDistanceKm
                            : trip.totalDistanceKm,
                      ),
                      style: DriverType.tabular(
                        fontSize: 13,
                        fontWeight: FontWeight.w700,
                        color: p.ink,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 4),
                Text(
                  '${trip.originStoreName ?? 'Dispatch Hub'} · ${trip.vehicleNumber ?? trip.vehicleName ?? 'Fleet Vehicle'}',
                  style: Theme.of(context).textTheme.bodyMedium,
                ),
                if (trip.isMorningSubscriptionRun ||
                    trip.effectiveDeliverByTime != null) ...[
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 6,
                    runSpacing: 6,
                    children: [
                      if (trip.isMorningSubscriptionRun)
                        MorningRunPill(
                          key: Key('fleet_card_morning_run_${trip.id}'),
                        ),
                      if (trip.effectiveDeliverByTime != null)
                        DeliverByPill(
                          key: Key('fleet_card_deliver_by_${trip.id}'),
                          deliverByTime: trip.effectiveDeliverByTime!,
                        ),
                    ],
                  ),
                ],
              ],
            ),
          ),
        );
      },
    );
  }

  Widget _buildHistoryList(
    BuildContext context,
    DriverState state,
    List<DeliveryOrder> history,
  ) {
    if (history.isEmpty) {
      return _EmptyQueueState(
        icon: Icons.history_rounded,
        title: 'No delivery history yet',
        subtitle: 'Completed and failed deliveries will be logged here.',
      );
    }
    return ListView.separated(
      padding: const EdgeInsets.all(16),
      itemCount: history.length,
      separatorBuilder: (_, _) => const SizedBox(height: 12),
      itemBuilder: (context, idx) {
        final order = history[idx];
        return _OrderCard(
          order: order,
          onTap: () => Navigator.of(context).push(
            MaterialPageRoute<void>(
              builder: (_) => OrderExecutionScreen(
                state: state,
                orderId: order.id,
                imagePickerHook: widget.imagePickerHook,
              ),
            ),
          ),
        );
      },
    );
  }
}

class _FilterPill extends StatelessWidget {
  const _FilterPill({
    super.key,
    required this.label,
    required this.count,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final int count;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(999),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 160),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
        decoration: BoxDecoration(
          color: selected ? p.brandSoft : p.surface,
          borderRadius: BorderRadius.circular(999),
          border: Border.all(
            color: selected ? DriverColors.brand : p.border,
          ),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              label,
              style: TextStyle(
                fontFamily: DriverType.fontFamily,
                fontSize: 13,
                fontWeight: FontWeight.w700,
                color: selected ? DriverColors.brand : p.ink,
              ),
            ),
            const SizedBox(width: 6),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
              decoration: BoxDecoration(
                color: selected ? DriverColors.brand : p.surfaceSoft,
                borderRadius: BorderRadius.circular(999),
              ),
              child: Text(
                '$count',
                style: DriverType.tabular(
                  fontSize: 11,
                  fontWeight: FontWeight.w800,
                  color: selected ? Colors.white : p.muted,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _OrderCard extends StatelessWidget {
  const _OrderCard({
    required this.order,
    required this.onTap,
    this.trailingAction,
  });

  final DeliveryOrder order;
  final VoidCallback onTap;
  final Widget? trailingAction;

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    return InkWell(
      key: Key('order_card_${order.id}'),
      onTap: onTap,
      borderRadius: BorderRadius.circular(16),
      child: Container(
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
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: Wrap(
                    spacing: 8,
                    runSpacing: 6,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      Text(
                        '#${order.number}',
                        style: DriverType.tabular(
                          fontSize: 15.5,
                          fontWeight: FontWeight.w800,
                          color: p.ink,
                        ),
                      ),
                      OrderStatusPill(order: order),
                      if (order.isSubscriptionDrop)
                        MorningRunPill(
                          key: Key('order_morning_run_pill_${order.id}'),
                        ),
                      if (order.deliverByTime != null &&
                          order.deliverByTime!.isNotEmpty)
                        DeliverByPill(
                          key: Key('order_deliver_by_pill_${order.id}'),
                          deliverByTime: order.deliverByTime!,
                        ),
                    ],
                  ),
                ),
                const SizedBox(width: 8),
                Text(
                  DriverType.money(order.totalPaise),
                  style: DriverType.tabular(
                    fontSize: 15.5,
                    fontWeight: FontWeight.w800,
                    color: p.ink,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 8),
            Text(
              '${order.customerName} · ${order.itemsCountLabel}',
              style: Theme.of(context).textTheme.titleSmall,
            ),
            const SizedBox(height: 2),
            Text(
              order.fullAddress,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.bodyMedium,
            ),
            if (order.isFailed &&
                order.failureNote != null &&
                order.failureNote!.isNotEmpty) ...[
              const SizedBox(height: 6),
              Text(
                'Reason: ${order.failureNote}',
                style: TextStyle(
                  fontFamily: DriverType.fontFamily,
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  color: p.dangerInk,
                ),
              ),
            ],
            const SizedBox(height: 10),
            Row(
              children: [
                Expanded(
                  child: Wrap(
                    spacing: 8,
                    runSpacing: 6,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      PaymentModeBadge(order: order, showAmount: false),
                      if (order.distanceKm != null)
                        Text(
                          '${DriverType.distance(order.distanceKm)} · ${DriverType.eta(order.etaMinutes)}',
                          style: DriverType.tabular(
                            fontSize: 12,
                            fontWeight: FontWeight.w600,
                            color: p.muted,
                          ),
                        ),
                    ],
                  ),
                ),
                const SizedBox(width: 8),
                Text(
                  'Earn ${DriverType.money(order.earningPaise)}',
                  style: DriverType.tabular(
                    fontSize: 12,
                    fontWeight: FontWeight.w800,
                    color: p.mintInk,
                  ),
                ),
              ],
            ),
            if (trailingAction != null) ...[
              const SizedBox(height: 12),
              trailingAction!,
            ],
          ],
        ),
      ),
    );
  }
}

class _EmptyQueueState extends StatelessWidget {
  const _EmptyQueueState({
    required this.icon,
    required this.title,
    required this.subtitle,
  });

  final IconData icon;
  final String title;
  final String subtitle;

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    return ListView(
      padding: const EdgeInsets.all(32),
      children: [
        const SizedBox(height: 40),
        Icon(icon, size: 44, color: p.subtle),
        const SizedBox(height: 12),
        Text(
          title,
          textAlign: TextAlign.center,
          style: Theme.of(context).textTheme.titleMedium,
        ),
        const SizedBox(height: 6),
        Text(
          subtitle,
          textAlign: TextAlign.center,
          style: Theme.of(context).textTheme.bodyMedium,
        ),
      ],
    );
  }
}
