import 'package:flutter/material.dart';
import '../../core/models.dart';
import '../../core/navigation_launcher.dart';
import '../../core/theme.dart';
import '../../state/driver_state.dart';
import '../../widgets/driver_badges.dart';
import '../../widgets/driver_google_map.dart';

/// Dedicated Multi-Stop Fleet Trip Runner for `fleet_trips`
/// (`branch_replenishment`, `customer_delivery`, `mixed`).
/// Supports ordered stops with warehouse/branch/customer badges, per-stop Google Maps
/// navigation, and transitions (`en_route` → `arrived` → `completed` / `delayed`).
class FleetTripRunnerScreen extends StatelessWidget {
  const FleetTripRunnerScreen({
    super.key,
    required this.state,
    required this.tripId,
  });

  final DriverState state;
  final String tripId;

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);

    return AnimatedBuilder(
      animation: state,
      builder: (context, _) {
        final trip = state.findTripById(tripId);
        if (trip == null) {
          return Scaffold(
            backgroundColor: p.canvas,
            appBar: AppBar(title: const Text('Fleet Trip')),
            body: const Center(child: Text('Fleet trip not found.')),
          );
        }

        final decodedPoints = trip.routePolyline != null &&
                trip.routePolyline!.isNotEmpty
            ? decodeGooglePolyline(trip.routePolyline!)
            : const <RoutePoint>[];
        final useTripGps = trip.hardwareDeviceActive ||
            trip.gpsSource != 'phone_primary' ||
            trip.hardwareLastPingAt != null;
        final effectiveGpsSource = useTripGps ? trip.gpsSource : state.gpsSource;
        final effectiveHwActive =
            useTripGps ? trip.hardwareDeviceActive : state.hardwareDeviceActive;
        final effectiveHwPing =
            useTripGps ? trip.hardwareLastPingAt : state.hardwareLastPingAt;
        final deliverByTime = trip.effectiveDeliverByTime;

        return Scaffold(
          backgroundColor: p.canvas,
          appBar: AppBar(
            title: Text('Trip ${trip.tripNumber}'),
            actions: [
              Padding(
                padding: const EdgeInsets.only(right: 12),
                child: Center(child: _TripStatusChip(status: trip.status)),
              ),
            ],
          ),
          body: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              // Interactive Route Map for all fleet stops
              DriverGoogleMap(
                mapsConfig: state.mapsConfig,
                driverLat: state.lastLocationFix?.lat ?? state.driver?.driverLat,
                driverLng: state.lastLocationFix?.lng ?? state.driver?.driverLng,
                storeLabel: trip.originStoreName ?? 'Dispatch Hub',
                fleetStops: trip.stops,
                directions: decodedPoints.isNotEmpty
                    ? DirectionsResult(
                        polyline: trip.routePolyline!,
                        points: decodedPoints,
                        totalDistanceKm: trip.remainingDistanceKm > 0
                            ? trip.remainingDistanceKm
                            : trip.totalDistanceKm,
                      )
                    : null,
                distanceKm: trip.remainingDistanceKm > 0
                    ? trip.remainingDistanceKm
                    : trip.totalDistanceKm,
                height: 210,
              ),
              const SizedBox(height: 16),

              // Trip summary card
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
                        Flexible(
                          child: Container(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 10,
                              vertical: 4,
                            ),
                            decoration: BoxDecoration(
                              color: p.brandSoft,
                              borderRadius: BorderRadius.circular(999),
                            ),
                            child: Text(
                              trip.tripKindLabel.toUpperCase(),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                fontFamily: DriverType.fontFamily,
                                fontSize: 10.5,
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
                            fontSize: 13,
                            fontWeight: FontWeight.w800,
                            color: p.mintInk,
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 12),
                    Row(
                      children: [
                        _FleetStatCell(
                          label: 'VEHICLE',
                          value: trip.vehicleNumber ??
                              trip.vehicleName ??
                              state.driver?.vehicleNumber ??
                              'Assigned',
                        ),
                        _FleetStatCell(
                          label: 'REMAINING',
                          value: DriverType.distance(
                            trip.remainingDistanceKm > 0
                                ? trip.remainingDistanceKm
                                : trip.totalDistanceKm,
                          ),
                        ),
                        _FleetStatCell(
                          label: 'LOAD',
                          value: '${trip.totalLoadKg.toStringAsFixed(0)} kg',
                        ),
                      ],
                    ),
                    if (trip.isMorningSubscriptionRun || deliverByTime != null) ...[
                      const SizedBox(height: 10),
                      Wrap(
                        spacing: 8,
                        runSpacing: 6,
                        children: [
                          if (trip.isMorningSubscriptionRun)
                            const MorningRunPill(
                              key: Key('fleet_trip_morning_run_pill'),
                            ),
                          if (deliverByTime != null)
                            DeliverByPill(
                              key: const Key('fleet_trip_deliver_by_pill'),
                              deliverByTime: deliverByTime,
                            ),
                        ],
                      ),
                    ],
                    const SizedBox(height: 12),
                    GpsSourceStatusChip(
                      key: const Key('fleet_trip_gps_source_chip'),
                      gpsSource: effectiveGpsSource,
                      hardwareDeviceActive: effectiveHwActive,
                      hardwareLastPingAt: effectiveHwPing,
                      showSubtitle: true,
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 16),

              Text(
                'Ordered Route Stops',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 10),

              if (trip.stops.isEmpty)
                Container(
                  key: const Key('fleet_empty_stops_card'),
                  padding: const EdgeInsets.all(24),
                  decoration: BoxDecoration(
                    color: p.surface,
                    borderRadius: BorderRadius.circular(16),
                    border: Border.all(color: p.border),
                  ),
                  child: Column(
                    children: [
                      Icon(
                        Icons.alt_route_rounded,
                        size: 36,
                        color: p.subtle,
                      ),
                      const SizedBox(height: 8),
                      Text(
                        'No stops assigned to this trip yet',
                        textAlign: TextAlign.center,
                        style: Theme.of(context).textTheme.titleSmall,
                      ),
                      const SizedBox(height: 4),
                      Text(
                        'Route stops will appear here once dispatch finalizes the manifest.',
                        textAlign: TextAlign.center,
                        style: Theme.of(context).textTheme.bodySmall,
                      ),
                    ],
                  ),
                )
              else
                ...trip.stops.map(
                  (stop) => Padding(
                    padding: const EdgeInsets.only(bottom: 12),
                    child: _FleetStopCard(
                      stop: stop,
                      isBusy: state.isBusy,
                      onNavigate: () =>
                          DriverNavigationLauncher.launchTurnByTurn(
                        lat: stop.lat,
                        lng: stop.lng,
                        addressFallback: stop.address.isNotEmpty
                            ? stop.address
                            : stop.label,
                      ),
                      onTransition: (nextStatus, {String? notes}) =>
                          state.updateFleetStopStatus(
                        trip.id,
                        stop.id,
                        status: nextStatus,
                        notes: notes,
                      ),
                    ),
                  ),
                ),
            ],
          ),
        );
      },
    );
  }
}

class _FleetStatCell extends StatelessWidget {
  const _FleetStatCell({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    return Expanded(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            label,
            style: TextStyle(
              fontFamily: DriverType.fontFamily,
              fontSize: 10,
              fontWeight: FontWeight.w700,
              color: p.muted,
            ),
          ),
          const SizedBox(height: 3),
          Text(
            value,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: DriverType.tabular(
              fontSize: 13.5,
              fontWeight: FontWeight.w800,
              color: p.ink,
            ),
          ),
        ],
      ),
    );
  }
}

class _TripStatusChip extends StatelessWidget {
  const _TripStatusChip({required this.status});

  final String status;

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    final (Color bg, Color fg) = switch (status) {
      'completed' => (p.mintBg, p.mintInk),
      'delayed' => (p.dangerBg, p.dangerInk),
      'in_transit' || 'arrived' => (p.brandSoft, DriverColors.brand),
      'en_route' => (p.infoBg, p.infoInk),
      'skipped' || 'on_hold' => (p.amberBg, p.amberInk),
      _ => (p.surfaceSoft, p.muted),
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(
        status.replaceAll('_', ' ').toUpperCase(),
        style: TextStyle(
          fontFamily: DriverType.fontFamily,
          fontSize: 10.5,
          fontWeight: FontWeight.w800,
          color: fg,
        ),
      ),
    );
  }
}

class _FleetStopCard extends StatelessWidget {
  const _FleetStopCard({
    required this.stop,
    required this.isBusy,
    required this.onNavigate,
    required this.onTransition,
  });

  final FleetTripStop stop;
  final bool isBusy;
  final VoidCallback onNavigate;
  final Future<bool> Function(String nextStatus, {String? notes}) onTransition;

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    final (IconData icon, Color tint) = switch (stop.stopType) {
      'hub_pickup' => (Icons.warehouse_rounded, DriverColors.inkLight),
      'branch_transfer' => (Icons.store_mall_directory_rounded, DriverColors.info),
      'org_indent' => (Icons.inventory_2_rounded, DriverColors.amberBorder),
      'subscription_drop' => (Icons.wb_twilight_rounded, DriverColors.tealBorder),
      _ => (Icons.home_work_rounded, DriverColors.brand),
    };

    return Container(
      key: Key('fleet_stop_card_${stop.id}'),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: p.surface,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(
          color: stop.status == 'completed'
              ? DriverColors.mintBorder
              : (stop.status == 'en_route' || stop.status == 'arrived')
                  ? DriverColors.brand
                  : p.border,
          width: (stop.status == 'en_route' || stop.status == 'arrived')
              ? 1.5
              : 1,
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                width: 30,
                height: 30,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  color: stop.isDone ? p.mintBg : p.brandSoft,
                  borderRadius: BorderRadius.circular(10),
                ),
                child: Text(
                  '#${stop.sequence}',
                  style: DriverType.tabular(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w800,
                    color: stop.isDone ? p.mintInk : DriverColors.brand,
                  ),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Icon(icon, size: 13, color: tint),
                        const SizedBox(width: 4),
                        Flexible(
                          child: Text(
                            stop.stopTypeLabel.toUpperCase(),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              fontFamily: DriverType.fontFamily,
                              fontSize: 10,
                              fontWeight: FontWeight.w800,
                              color: tint,
                            ),
                          ),
                        ),
                      ],
                    ),
                    Text(
                      stop.label,
                      style: Theme.of(context).textTheme.titleSmall,
                    ),
                  ],
                ),
              ),
              _TripStatusChip(status: stop.status),
            ],
          ),
          if (stop.address.isNotEmpty) ...[
            const SizedBox(height: 8),
            Text(stop.address, style: Theme.of(context).textTheme.bodyMedium),
          ],
          if (stop.isSubscriptionDrop ||
              (stop.deliverByTime != null && stop.deliverByTime!.isNotEmpty)) ...[
            const SizedBox(height: 8),
            Wrap(
              spacing: 6,
              runSpacing: 6,
              children: [
                if (stop.isSubscriptionDrop)
                  MorningRunPill(
                    label: stop.noRingDoorstepDrop || !stop.otpRequired
                        ? 'No-Ring Drop'
                        : 'Morning Run',
                    icon: stop.noRingDoorstepDrop || !stop.otpRequired
                        ? Icons.notifications_off_rounded
                        : Icons.wb_twilight_rounded,
                  ),
                if (stop.deliverByTime != null && stop.deliverByTime!.isNotEmpty)
                  DeliverByPill(deliverByTime: stop.deliverByTime!),
              ],
            ),
          ],
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(
                child: Wrap(
                  spacing: 10,
                  runSpacing: 4,
                  children: [
                    if (stop.loadKg > 0)
                      Text(
                        'Load ${stop.loadKg.toStringAsFixed(0)} kg',
                        style: DriverType.tabular(
                          fontSize: 12,
                          fontWeight: FontWeight.w600,
                          color: p.muted,
                        ),
                      ),
                    if (stop.etaAt != null)
                      Text(
                        'ETA ${DriverType.shortTime(stop.etaAt)}',
                        style: DriverType.tabular(
                          fontSize: 12,
                          fontWeight: FontWeight.w600,
                          color: p.muted,
                        ),
                      ),
                  ],
                ),
              ),
              TextButton.icon(
                key: Key('fleet_stop_nav_${stop.id}'),
                onPressed: onNavigate,
                style: TextButton.styleFrom(
                  padding: const EdgeInsets.symmetric(horizontal: 10),
                  tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                ),
                icon: const Icon(Icons.navigation_rounded, size: 16),
                label: const Text('Navigate'),
              ),
            ],
          ),
          if (!stop.isDone) ...[
            const SizedBox(height: 8),
            Row(
              children: [
                Expanded(child: _buildStopAction(context)),
                const SizedBox(width: 8),
                OutlinedButton(
                  key: Key('fleet_stop_delay_${stop.id}'),
                  onPressed: isBusy
                      ? null
                      : () => onTransition(
                            'delayed',
                            notes: 'Traffic or dock delay reported by driver',
                          ),
                  style: OutlinedButton.styleFrom(
                    minimumSize: const Size(0, 44),
                    padding: const EdgeInsets.symmetric(horizontal: 12),
                  ),
                  child: const Text('Delay'),
                ),
              ],
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildStopAction(BuildContext context) {
    if (stop.status == 'arrived') {
      return FilledButton.icon(
        key: Key('fleet_stop_complete_${stop.id}'),
        onPressed: isBusy ? null : () => onTransition('completed'),
        style: FilledButton.styleFrom(
          backgroundColor: DriverColors.mintBorder,
          minimumSize: const Size(0, 44),
          padding: const EdgeInsets.symmetric(horizontal: 12),
        ),
        icon: const Icon(Icons.check_circle_rounded, size: 17),
        label: const Text(
          'Complete Stop',
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
        ),
      );
    }
    if (stop.status == 'en_route') {
      return FilledButton.icon(
        key: Key('fleet_stop_arrive_${stop.id}'),
        onPressed: isBusy ? null : () => onTransition('arrived'),
        style: FilledButton.styleFrom(
          minimumSize: const Size(0, 44),
          padding: const EdgeInsets.symmetric(horizontal: 12),
        ),
        icon: const Icon(Icons.location_on_rounded, size: 17),
        label: const Text(
          'Mark Arrived',
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
        ),
      );
    }
    return FilledButton.icon(
      key: Key('fleet_stop_enroute_${stop.id}'),
      onPressed: isBusy ? null : () => onTransition('en_route'),
      style: FilledButton.styleFrom(
        minimumSize: const Size(0, 44),
        padding: const EdgeInsets.symmetric(horizontal: 12),
      ),
      icon: const Icon(Icons.local_shipping_rounded, size: 17),
      label: const Text(
        'Start Leg (En Route)',
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
      ),
    );
  }
}
