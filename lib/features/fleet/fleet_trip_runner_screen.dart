import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import '../../core/models.dart';
import '../../core/navigation_launcher.dart';
import '../../core/theme.dart';
import '../../state/driver_state.dart';
import '../../widgets/driver_badges.dart';
import '../../widgets/driver_google_map.dart';
import '../../widgets/driver_states.dart';
import '../../widgets/driver_toast.dart';
import '../orders/order_execution_screen.dart';

/// Dedicated Multi-Stop Fleet Trip Runner for `fleet_trips`
/// (`branch_replenishment`, `customer_delivery`, `mixed`).
/// Supports ordered stops with warehouse/branch/customer badges, per-stop Google Maps
/// navigation, POD photo upload, OTP-gated stop verification, and transitions
/// (`en_route` -> `arrived` -> `completed` / `delayed`).
class FleetTripRunnerScreen extends StatefulWidget {
  const FleetTripRunnerScreen({
    super.key,
    required this.state,
    required this.tripId,
    this.imagePickerHook,
  });

  final DriverState state;
  final String tripId;
  final PodImagePickerHook? imagePickerHook;

  @override
  State<FleetTripRunnerScreen> createState() => _FleetTripRunnerScreenState();
}

class _FleetTripRunnerScreenState extends State<FleetTripRunnerScreen> {
  final ImagePicker _picker = ImagePicker();
  final Map<String, String> _uploadedPodByStop = <String, String>{};
  String? _uploadingStopId;

  Future<String?> _captureAndUploadPod({
    required FleetTripStop stop,
    required ImageSource source,
  }) async {
    final targetOrderId = stop.orderId;
    if (targetOrderId == null || targetOrderId.isEmpty) {
      DriverToast.info(
        'POD photo upload is linked to customer delivery stops.',
        title: 'Photo Not Required',
      );
      return null;
    }
    if (_uploadingStopId != null) return null;
    setState(() => _uploadingStopId = stop.id);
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
      if (!mounted || bytes == null || bytes.isEmpty) return null;

      final url = await widget.state.uploadProofPhoto(
        targetOrderId,
        bytes: bytes,
        filename: filename ?? 'fleet_pod_stop_${stop.sequence}.jpg',
      );
      if (mounted && url != null) {
        setState(() => _uploadedPodByStop[stop.id] = url);
      }
      return url;
    } catch (_) {
      DriverToast.error('Could not capture photo on this device');
      return null;
    } finally {
      if (mounted) setState(() => _uploadingStopId = null);
    }
  }

  Future<void> _openCompleteStopFlow(FleetTrip trip, FleetTripStop stop) async {
    if (stop.otpRequired) {
      await _FleetStopCompletionSheet.show(
        context,
        state: widget.state,
        trip: trip,
        stop: stop,
        initialPodPhotoUrl: _uploadedPodByStop[stop.id] ?? stop.podPhotoUrl,
        imagePickerHook: widget.imagePickerHook,
      );
      return;
    }

    await widget.state.updateFleetStopStatus(
      trip.id,
      stop.id,
      status: 'completed',
      podPhotoUrl: _uploadedPodByStop[stop.id] ?? stop.podPhotoUrl,
    );
  }

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    final state = widget.state;

    return AnimatedBuilder(
      animation: state,
      builder: (context, _) {
        final trip = state.findTripById(widget.tripId);
        if (trip == null) {
          return Scaffold(
            backgroundColor: p.canvas,
            appBar: AppBar(title: const Text('Fleet Trip')),
            body: DriverEmptyState(
              icon: Icons.local_shipping_outlined,
              title: 'Fleet trip not found',
              subtitle:
                  'This trip may have been reassigned or archived. Return to Orders to refresh.',
              actionLabel: 'Go Back',
              onAction: () => Navigator.of(context).maybePop(),
            ),
          );
        }

        final decodedPoints = trip.routePolyline != null &&
                trip.routePolyline!.isNotEmpty
            ? decodeGooglePolyline(trip.routePolyline!)
            : const <RoutePoint>[];
        final useTripGps = trip.hardwareDeviceActive ||
            (trip.gpsSource != 'phone_primary' &&
                trip.gpsSource != 'driver_app') ||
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
                storeLabel: trip.effectiveOriginName,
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
                    if (trip.transferNumber != null &&
                        trip.transferNumber!.isNotEmpty) ...[
                      const SizedBox(height: 10),
                      Container(
                        key: const Key('fleet_trip_transfer_badge'),
                        padding: const EdgeInsets.symmetric(
                          horizontal: 10,
                          vertical: 5,
                        ),
                        decoration: BoxDecoration(
                          color: p.infoBg,
                          borderRadius: BorderRadius.circular(10),
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Icon(
                              Icons.swap_horiz_rounded,
                              size: 14,
                              color: p.infoInk,
                            ),
                            const SizedBox(width: 6),
                            Flexible(
                              child: Text(
                                'Stock Transfer ${trip.transferNumber}',
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  fontFamily: DriverType.fontFamily,
                                  fontSize: 11.5,
                                  fontWeight: FontWeight.w700,
                                  color: p.infoInk,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                    if (deliverByTime != null) ...[
                      const SizedBox(height: 10),
                      Wrap(
                        spacing: 8,
                        runSpacing: 6,
                        children: [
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
                  child: const DriverEmptyState(
                    icon: Icons.alt_route_rounded,
                    title: 'No stops assigned to this trip yet',
                    subtitle:
                        'Route stops will appear here once dispatch finalizes the manifest.',
                  ),
                )
              else
                ...trip.stops.map(
                  (stop) => Padding(
                    padding: const EdgeInsets.only(bottom: 12),
                    child: _FleetStopCard(
                      stop: stop,
                      isBusy: state.isBusy,
                      uploadingPod: _uploadingStopId == stop.id,
                      attachedPodUrl:
                          _uploadedPodByStop[stop.id] ?? stop.podPhotoUrl,
                      onNavigate: () =>
                          DriverNavigationLauncher.launchTurnByTurn(
                        lat: stop.lat,
                        lng: stop.lng,
                        addressFallback: stop.address.isNotEmpty
                            ? stop.address
                            : stop.label,
                      ),
                      onAttachPod: (source) => _captureAndUploadPod(
                        stop: stop,
                        source: source,
                      ),
                      onComplete: () => _openCompleteStopFlow(trip, stop),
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
      'en_route' || 'assigned' => (p.infoBg, p.infoInk),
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
    required this.uploadingPod,
    required this.attachedPodUrl,
    required this.onNavigate,
    required this.onAttachPod,
    required this.onComplete,
    required this.onTransition,
  });

  final FleetTripStop stop;
  final bool isBusy;
  final bool uploadingPod;
  final String? attachedPodUrl;
  final VoidCallback onNavigate;
  final Future<String?> Function(ImageSource source) onAttachPod;
  final VoidCallback onComplete;
  final Future<bool> Function(String nextStatus, {String? notes}) onTransition;

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    final (IconData icon, Color tint) = switch (stop.stopType) {
      'hub_pickup' => (Icons.warehouse_rounded, p.ink),
      'branch_transfer' => (Icons.store_mall_directory_rounded, p.infoInk),
      'org_indent' => (Icons.inventory_2_rounded, DriverColors.amberBorder),
      _ => (Icons.home_work_rounded, DriverColors.brand),
    };
    final isDelayed = stop.status == 'delayed';
    final hasPod = attachedPodUrl != null && attachedPodUrl!.isNotEmpty;
    final canUploadDirectPod =
        stop.status == 'arrived' && !stop.otpRequired && stop.orderId != null;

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
          if ((stop.deliverByTime != null && stop.deliverByTime!.isNotEmpty) ||
              stop.otpRequired ||
              hasPod) ...[
            const SizedBox(height: 8),
            Wrap(
              spacing: 6,
              runSpacing: 6,
              children: [
                if (stop.deliverByTime != null &&
                    stop.deliverByTime!.isNotEmpty)
                  DeliverByPill(deliverByTime: stop.deliverByTime!),
                if (stop.otpRequired && !stop.isDone)
                  Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                    decoration: BoxDecoration(
                      color: p.brandSoft,
                      borderRadius: BorderRadius.circular(999),
                      border: Border.all(
                        color: DriverColors.brand.withValues(alpha: 0.4),
                      ),
                    ),
                    child: const Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(
                          Icons.verified_user_outlined,
                          size: 12,
                          color: DriverColors.brand,
                        ),
                        SizedBox(width: 4),
                        Text(
                          '6-Digit OTP Required',
                          style: TextStyle(
                            fontFamily: DriverType.fontFamily,
                            fontSize: 10.5,
                            fontWeight: FontWeight.w800,
                            color: DriverColors.brand,
                          ),
                        ),
                      ],
                    ),
                  ),
                if (hasPod)
                  Container(
                    key: Key('fleet_stop_pod_attached_${stop.id}'),
                    padding:
                        const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                    decoration: BoxDecoration(
                      color: p.mintBg,
                      borderRadius: BorderRadius.circular(999),
                      border: Border.all(color: DriverColors.mintBorder),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(Icons.photo_camera_rounded,
                            size: 12, color: p.mintInk),
                        const SizedBox(width: 4),
                        Text(
                          'POD Photo Attached',
                          style: TextStyle(
                            fontFamily: DriverType.fontFamily,
                            fontSize: 10.5,
                            fontWeight: FontWeight.w800,
                            color: p.mintInk,
                          ),
                        ),
                      ],
                    ),
                  ),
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
          if (canUploadDirectPod) ...[
            const SizedBox(height: 8),
            Row(
              children: [
                Expanded(
                  child: OutlinedButton.icon(
                    key: Key('fleet_stop_pod_camera_${stop.id}'),
                    onPressed: uploadingPod
                        ? null
                        : () => onAttachPod(ImageSource.camera),
                    style: OutlinedButton.styleFrom(
                      minimumSize: const Size(0, 40),
                    ),
                    icon: const Icon(Icons.photo_camera_rounded, size: 16),
                    label: Text(
                      uploadingPod
                          ? 'Uploading...'
                          : (hasPod ? 'Retake POD' : 'POD Camera'),
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: OutlinedButton.icon(
                    key: Key('fleet_stop_pod_gallery_${stop.id}'),
                    onPressed: uploadingPod
                        ? null
                        : () => onAttachPod(ImageSource.gallery),
                    style: OutlinedButton.styleFrom(
                      minimumSize: const Size(0, 40),
                    ),
                    icon: const Icon(Icons.photo_library_outlined, size: 16),
                    label: const Text('Gallery'),
                  ),
                ),
              ],
            ),
          ],
          if (!stop.isDone) ...[
            const SizedBox(height: 8),
            Row(
              children: [
                Expanded(child: _buildStopAction(context)),
                const SizedBox(width: 8),
                OutlinedButton(
                  key: Key('fleet_stop_delay_${stop.id}'),
                  onPressed: (isBusy || isDelayed)
                      ? null
                      : () => onTransition(
                            'delayed',
                            notes: 'Traffic or dock delay reported by driver',
                          ),
                  style: OutlinedButton.styleFrom(
                    minimumSize: const Size(0, 44),
                    padding: const EdgeInsets.symmetric(horizontal: 12),
                  ),
                  child: Text(isDelayed ? 'Delayed' : 'Delay'),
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
        onPressed: (isBusy || uploadingPod) ? null : onComplete,
        style: FilledButton.styleFrom(
          backgroundColor: DriverColors.mintBorder,
          minimumSize: const Size(0, 44),
          padding: const EdgeInsets.symmetric(horizontal: 12),
        ),
        icon: Icon(
          stop.otpRequired
              ? Icons.verified_user_rounded
              : Icons.check_circle_rounded,
          size: 17,
        ),
        label: Text(
          stop.otpRequired ? 'Complete Stop (OTP)' : 'Complete Stop',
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

/// OTP + POD Photo verification modal for OTP-gated Fleet Trip stops.
class _FleetStopCompletionSheet extends StatefulWidget {
  const _FleetStopCompletionSheet({
    required this.state,
    required this.trip,
    required this.stop,
    this.initialPodPhotoUrl,
    this.imagePickerHook,
  });

  final DriverState state;
  final FleetTrip trip;
  final FleetTripStop stop;
  final String? initialPodPhotoUrl;
  final PodImagePickerHook? imagePickerHook;

  static Future<bool?> show(
    BuildContext context, {
    required DriverState state,
    required FleetTrip trip,
    required FleetTripStop stop,
    String? initialPodPhotoUrl,
    PodImagePickerHook? imagePickerHook,
  }) {
    return showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _FleetStopCompletionSheet(
        state: state,
        trip: trip,
        stop: stop,
        initialPodPhotoUrl: initialPodPhotoUrl,
        imagePickerHook: imagePickerHook,
      ),
    );
  }

  @override
  State<_FleetStopCompletionSheet> createState() =>
      _FleetStopCompletionSheetState();
}

class _FleetStopCompletionSheetState extends State<_FleetStopCompletionSheet> {
  final TextEditingController _otpCtrl = TextEditingController();
  final TextEditingController _noteCtrl = TextEditingController();
  final ImagePicker _picker = ImagePicker();
  String? _podPhotoUrl;
  String? _podFilename;
  bool _uploading = false;
  bool _submitting = false;

  @override
  void initState() {
    super.initState();
    _podPhotoUrl = widget.initialPodPhotoUrl;
  }

  @override
  void dispose() {
    _otpCtrl.dispose();
    _noteCtrl.dispose();
    super.dispose();
  }

  Future<void> _pickPhoto(ImageSource source) async {
    final targetOrderId = widget.stop.orderId;
    if (targetOrderId == null || targetOrderId.isEmpty || _uploading) return;
    setState(() => _uploading = true);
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
        targetOrderId,
        bytes: bytes,
        filename: filename ?? 'fleet_pod_${widget.stop.sequence}.jpg',
      );
      if (mounted && url != null) {
        setState(() {
          _podPhotoUrl = url;
          _podFilename = filename ?? 'POD photo uploaded';
        });
      }
    } catch (_) {
      DriverToast.error('Could not capture photo on this device');
    } finally {
      if (mounted) setState(() => _uploading = false);
    }
  }

  Future<void> _submit() async {
    final otp = _otpCtrl.text.replaceAll(RegExp(r'\D'), '');
    if (widget.stop.otpRequired && otp.length != 6) {
      DriverToast.warning('Enter the 6-digit customer Delivery OTP');
      return;
    }
    setState(() => _submitting = true);
    final ok = await widget.state.updateFleetStopStatus(
      widget.trip.id,
      widget.stop.id,
      status: 'completed',
      otp: otp.isNotEmpty ? otp : null,
      podPhotoUrl: _podPhotoUrl,
      notes: _noteCtrl.text.trim().isEmpty ? null : _noteCtrl.text.trim(),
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
    final digits = _otpCtrl.text.replaceAll(RegExp(r'\D'), '');
    final canSubmit = !_submitting &&
        !_uploading &&
        (!widget.stop.otpRequired || digits.length == 6);

    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
      child: Container(
        key: const Key('fleet_stop_completion_sheet'),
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
                          'Complete Stop #${widget.stop.sequence}',
                          style: Theme.of(context).textTheme.titleLarge,
                        ),
                        Text(
                          widget.stop.label,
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
              Text(
                'Customer 6-Digit Delivery OTP',
                style: Theme.of(context).textTheme.titleSmall,
              ),
              const SizedBox(height: 10),
              SixDigitOtpField(
                controller: _otpCtrl,
                inputKey: const Key('fleet_stop_otp_input'),
                enabled: !_submitting,
                onChanged: (_) => setState(() {}),
                onCompleted: (_) {
                  FocusScope.of(context).unfocus();
                  if (mounted) setState(() {});
                },
              ),
              const SizedBox(height: 14),
              if (widget.stop.orderId != null &&
                  widget.stop.orderId!.isNotEmpty) ...[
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
                            _podPhotoUrl != null
                                ? Icons.check_circle_rounded
                                : Icons.camera_alt_outlined,
                            size: 18,
                            color: _podPhotoUrl != null
                                ? DriverColors.mintBorder
                                : p.muted,
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              _podPhotoUrl != null
                                  ? 'POD Photo Attached (${_podFilename ?? 'Uploaded'})'
                                  : 'Proof of Delivery Photo (Optional)',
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
                              key: const Key('fleet_pod_camera_btn'),
                              onPressed: _uploading
                                  ? null
                                  : () => _pickPhoto(ImageSource.camera),
                              icon: const Icon(Icons.photo_camera_rounded,
                                  size: 17),
                              label:
                                  Text(_uploading ? 'Uploading...' : 'Camera'),
                            ),
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: OutlinedButton.icon(
                              key: const Key('fleet_pod_gallery_btn'),
                              onPressed: _uploading
                                  ? null
                                  : () => _pickPhoto(ImageSource.gallery),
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
                const SizedBox(height: 14),
              ],
              TextField(
                key: const Key('fleet_stop_note_input'),
                controller: _noteCtrl,
                enabled: !_submitting,
                decoration: const InputDecoration(
                  labelText: 'Delivery Note (Optional)',
                  hintText: 'e.g. Handed over at reception desk',
                ),
              ),
              const SizedBox(height: 16),
              FilledButton.icon(
                key: const Key('fleet_stop_confirm_complete_btn'),
                onPressed: canSubmit ? _submit : null,
                style: FilledButton.styleFrom(
                  backgroundColor: DriverColors.mintBorder,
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
                    : const Icon(Icons.check_circle_rounded, size: 20),
                label: const Text('Confirm Stop Complete'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
