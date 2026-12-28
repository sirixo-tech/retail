import 'package:flutter/foundation.dart';
import 'package:geolocator/geolocator.dart';

class DriverLocationFix {
  const DriverLocationFix({
    required this.lat,
    required this.lng,
    this.heading,
    this.speedKmh,
    this.accuracyM,
    this.batteryPct,
    required this.recordedAt,
  });

  final double lat;
  final double lng;
  final double? heading;
  final double? speedKmh;
  final double? accuracyM;
  final int? batteryPct;
  final DateTime recordedAt;
}

/// Abstract GPS location service supporting both one-shot fixes and
/// continuous background-capable position streams (with graceful fallback
/// when streams are unavailable in unit tests or unsupported platforms).
abstract class DriverLocationService {
  Future<bool> ensurePermission();
  Future<DriverLocationFix?> getCurrentFix();

  /// Returns a background-capable live location stream on Android/iOS,
  /// or `null` when streaming is unsupported (triggers periodic fallback).
  Stream<DriverLocationFix>? watchPositionStream();
}

class GeolocatorLocationService implements DriverLocationService {
  static DriverLocationFix _fromPosition(Position pos) {
    final rawSpeedKmh = pos.speed >= 0 ? (pos.speed * 3.6) : null;
    final clampedSpeed = rawSpeedKmh != null && rawSpeedKmh.isFinite
        ? rawSpeedKmh.clamp(0.0, 250.0).toDouble()
        : null;
    final heading =
        pos.heading >= 0 && pos.heading <= 360 ? pos.heading : null;
    final accuracy = pos.accuracy >= 0 && pos.accuracy.isFinite
        ? pos.accuracy.clamp(0.0, 5000.0).toDouble()
        : null;
    return DriverLocationFix(
      lat: pos.latitude,
      lng: pos.longitude,
      heading: heading,
      speedKmh: clampedSpeed,
      accuracyM: accuracy,
      batteryPct: null,
      recordedAt: DateTime.now(),
    );
  }

  /// Platform-specific continuous tracking settings enabling Android 14+
  /// foreground location service and iOS background navigation location updates.
  static LocationSettings buildBackgroundLocationSettings() {
    if (!kIsWeb && defaultTargetPlatform == TargetPlatform.android) {
      return AndroidSettings(
        accuracy: LocationAccuracy.high,
        distanceFilter: 20,
        intervalDuration: const Duration(seconds: 15),
        foregroundNotificationConfig: const ForegroundNotificationConfig(
          notificationTitle: 'SelfX Driver Active',
          notificationText: 'Sharing live delivery location while on duty',
          enableWakeLock: true,
        ),
      );
    }
    if (!kIsWeb && defaultTargetPlatform == TargetPlatform.iOS) {
      return AppleSettings(
        accuracy: LocationAccuracy.high,
        activityType: ActivityType.automotiveNavigation,
        distanceFilter: 20,
        pauseLocationUpdatesAutomatically: false,
        showBackgroundLocationIndicator: true,
        allowBackgroundLocationUpdates: true,
      );
    }
    return const LocationSettings(
      accuracy: LocationAccuracy.high,
      distanceFilter: 20,
    );
  }

  @override
  Future<bool> ensurePermission() async {
    try {
      final enabled = await Geolocator.isLocationServiceEnabled();
      if (!enabled) return false;
      var permission = await Geolocator.checkPermission();
      if (permission == LocationPermission.denied) {
        permission = await Geolocator.requestPermission();
      }
      return permission == LocationPermission.always ||
          permission == LocationPermission.whileInUse;
    } catch (_) {
      return false;
    }
  }

  @override
  Future<DriverLocationFix?> getCurrentFix() async {
    try {
      final ok = await ensurePermission();
      if (!ok) return null;
      final pos = await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(
          accuracy: LocationAccuracy.high,
          timeLimit: Duration(seconds: 10),
        ),
      );
      return _fromPosition(pos);
    } catch (_) {
      return null;
    }
  }

  @override
  Stream<DriverLocationFix>? watchPositionStream() {
    if (kIsWeb) return null;
    if (defaultTargetPlatform != TargetPlatform.android &&
        defaultTargetPlatform != TargetPlatform.iOS) {
      return null;
    }
    return _permissionGatedPositionStream();
  }

  Stream<DriverLocationFix> _permissionGatedPositionStream() async* {
    final ok = await ensurePermission();
    if (!ok) {
      throw StateError('location.permission_denied');
    }
    yield* Geolocator.getPositionStream(
      locationSettings: buildBackgroundLocationSettings(),
    ).map(_fromPosition);
  }
}
