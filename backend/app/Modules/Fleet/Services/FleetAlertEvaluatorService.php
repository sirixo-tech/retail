<?php

declare(strict_types=1);

namespace App\Modules\Fleet\Services;

use App\Modules\Fleet\Models\FleetAlert;
use App\Modules\Fleet\Models\FleetGeofence;
use App\Modules\Fleet\Models\FleetGpsDevice;
use App\Modules\Fleet\Models\FleetTrip;
use App\Modules\Fleet\Models\FleetVehicle;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Schema;

class FleetAlertEvaluatorService
{
    private const COOLDOWN_SECONDS = 600; // 10 minutes deduplication

    /**
     * Evaluate all alert rules for a newly recorded telemetry point.
     *
     * @param  array<string, mixed>  $ping
     * @return list<FleetAlert>
     */
    public function evaluate(
        FleetVehicle $vehicle,
        array $ping,
        ?FleetGpsDevice $device = null,
        ?FleetTrip $activeTrip = null,
        ?string $driverId = null,
        ?float $prevExtPowerV = null,
    ): array {
        if (! Schema::hasTable('fleet_alerts')) {
            return [];
        }

        $tenantId = (string) $vehicle->tenant_id;
        $vehicleId = (string) $vehicle->id;
        $deviceId = $device ? (string) $device->id : null;
        $tripId = $activeTrip ? (string) $activeTrip->id : null;
        $resolvedDriverId = $driverId ?: ($activeTrip?->driver_id ? (string) $activeTrip->driver_id : ($vehicle->assigned_driver_id ? (string) $vehicle->assigned_driver_id : null));

        $lat = isset($ping['lat']) ? (float) $ping['lat'] : null;
        $lng = isset($ping['lng']) ? (float) $ping['lng'] : null;
        $speedKmh = isset($ping['speed_kmh']) ? (float) $ping['speed_kmh'] : null;
        $tempC = array_key_exists('temp_c', $ping) && $ping['temp_c'] !== null ? (float) $ping['temp_c'] : null;
        $doorOpen = array_key_exists('door_open', $ping) && $ping['door_open'] !== null ? (bool) $ping['door_open'] : null;
        $ignitionOn = array_key_exists('ignition_on', $ping) && $ping['ignition_on'] !== null ? (bool) $ping['ignition_on'] : null;
        $extPowerV = array_key_exists('ext_power_v', $ping) && $ping['ext_power_v'] !== null ? (float) $ping['ext_power_v'] : null;
        $eventCode = strtolower(trim((string) ($ping['event_code'] ?? '')));

        $created = [];

        // 1. Overspeed alert
        if ($vehicle->speed_limit_kmh !== null && $vehicle->speed_limit_kmh > 0 && $speedKmh !== null && $speedKmh > (float) $vehicle->speed_limit_kmh) {
            if ($a = $this->emitIfNotCoolingDown(
                $tenantId,
                $vehicleId,
                'overspeed',
                'speed',
                [
                    'device_id' => $deviceId,
                    'trip_id' => $tripId,
                    'driver_id' => $resolvedDriverId,
                    'severity' => $speedKmh >= ((float) $vehicle->speed_limit_kmh + 20.0) ? 'critical' : 'warning',
                    'title' => sprintf('%s overspeeding at %.1f km/h', $vehicle->code, $speedKmh),
                    'message' => sprintf('Vehicle %s (%s) exceeded speed limit of %d km/h (recorded %.1f km/h).', $vehicle->code, $vehicle->name, (int) $vehicle->speed_limit_kmh, $speedKmh),
                    'lat' => $lat,
                    'lng' => $lng,
                    'metric_value' => round($speedKmh, 2),
                    'threshold_value' => (float) $vehicle->speed_limit_kmh,
                    'metadata' => ['source' => $ping['source'] ?? 'hardware_gps'],
                ]
            )) {
                $created[] = $a;
            }
        }

        // 2. Cold-chain temperature breach (high / low)
        if ($vehicle->is_cold_chain && $tempC !== null) {
            if ($vehicle->target_temp_max_c !== null && $tempC > (float) $vehicle->target_temp_max_c) {
                if ($a = $this->emitIfNotCoolingDown(
                    $tenantId,
                    $vehicleId,
                    'temp_breach_high',
                    'temp_high',
                    [
                        'device_id' => $deviceId,
                        'trip_id' => $tripId,
                        'driver_id' => $resolvedDriverId,
                        'severity' => 'critical',
                        'title' => sprintf('%s cold-chain high temp: %.1f°C', $vehicle->code, $tempC),
                        'message' => sprintf('Reefer cargo temp %.1f°C exceeded max threshold %.1f°C on %s.', $tempC, (float) $vehicle->target_temp_max_c, $vehicle->code),
                        'lat' => $lat,
                        'lng' => $lng,
                        'metric_value' => round($tempC, 2),
                        'threshold_value' => round((float) $vehicle->target_temp_max_c, 2),
                        'metadata' => ['target_min_c' => $vehicle->target_temp_min_c, 'target_max_c' => $vehicle->target_temp_max_c],
                    ]
                )) {
                    $created[] = $a;
                }
            }
            if ($vehicle->target_temp_min_c !== null && $tempC < (float) $vehicle->target_temp_min_c) {
                if ($a = $this->emitIfNotCoolingDown(
                    $tenantId,
                    $vehicleId,
                    'temp_breach_low',
                    'temp_low',
                    [
                        'device_id' => $deviceId,
                        'trip_id' => $tripId,
                        'driver_id' => $resolvedDriverId,
                        'severity' => 'warning',
                        'title' => sprintf('%s cold-chain low temp: %.1f°C', $vehicle->code, $tempC),
                        'message' => sprintf('Reefer cargo temp %.1f°C dropped below min threshold %.1f°C on %s.', $tempC, (float) $vehicle->target_temp_min_c, $vehicle->code),
                        'lat' => $lat,
                        'lng' => $lng,
                        'metric_value' => round($tempC, 2),
                        'threshold_value' => round((float) $vehicle->target_temp_min_c, 2),
                        'metadata' => ['target_min_c' => $vehicle->target_temp_min_c, 'target_max_c' => $vehicle->target_temp_max_c],
                    ]
                )) {
                    $created[] = $a;
                }
            }
        }

        // 3. Door open breach (cold-chain or moving vehicle)
        if ($doorOpen === true && ($vehicle->is_cold_chain || ($speedKmh !== null && $speedKmh > 5.0))) {
            if ($a = $this->emitIfNotCoolingDown(
                $tenantId,
                $vehicleId,
                'door_open_breach',
                'door',
                [
                    'device_id' => $deviceId,
                    'trip_id' => $tripId,
                    'driver_id' => $resolvedDriverId,
                    'severity' => ($speedKmh !== null && $speedKmh > 5.0) ? 'critical' : 'warning',
                    'title' => sprintf('%s cargo door open alert', $vehicle->code),
                    'message' => sprintf('Cargo door detected open on %s%s.', $vehicle->code, $speedKmh !== null && $speedKmh > 5.0 ? sprintf(' while moving at %.1f km/h', $speedKmh) : ' (cold-chain vehicle)'),
                    'lat' => $lat,
                    'lng' => $lng,
                    'metric_value' => $speedKmh !== null ? round($speedKmh, 2) : null,
                    'threshold_value' => null,
                    'metadata' => ['is_cold_chain' => (bool) $vehicle->is_cold_chain],
                ]
            )) {
                $created[] = $a;
            }
        }

        // 4. Tamper / Power Cut / SOS / Harsh Braking events
        $isPowerCut = in_array($eventCode, ['power_cut', 'powercut', 'power_off', 'tamper', 'removing'], true)
            || ($extPowerV !== null && $extPowerV < 1.0 && ($prevExtPowerV === null || $prevExtPowerV >= 6.0));
        if ($isPowerCut) {
            if ($device && $device->status !== 'tampered') {
                $device->status = 'tampered';
                $device->save();
            }
            if ($a = $this->emitIfNotCoolingDown(
                $tenantId,
                $vehicleId,
                'power_cut_tamper',
                'power_cut',
                [
                    'device_id' => $deviceId,
                    'trip_id' => $tripId,
                    'driver_id' => $resolvedDriverId,
                    'severity' => 'critical',
                    'title' => sprintf('%s GPS power cut / tamper detected', $vehicle->code),
                    'message' => sprintf('External power disconnection or tracker tamper detected on %s.', $vehicle->code),
                    'lat' => $lat,
                    'lng' => $lng,
                    'metric_value' => $extPowerV,
                    'threshold_value' => 6.0,
                    'metadata' => ['event_code' => $eventCode ?: 'power_cut'],
                ]
            )) {
                $created[] = $a;
            }
        }

        if (in_array($eventCode, ['sos', 'panic', 'sos_panic', 'emergency'], true)) {
            if ($a = $this->emitIfNotCoolingDown(
                $tenantId,
                $vehicleId,
                'sos_panic',
                'sos',
                [
                    'device_id' => $deviceId,
                    'trip_id' => $tripId,
                    'driver_id' => $resolvedDriverId,
                    'severity' => 'critical',
                    'title' => sprintf('SOS PANIC triggered on %s', $vehicle->code),
                    'message' => sprintf('Emergency SOS panic button triggered on vehicle %s.', $vehicle->code),
                    'lat' => $lat,
                    'lng' => $lng,
                    'metric_value' => null,
                    'threshold_value' => null,
                    'metadata' => ['event_code' => $eventCode],
                ]
            )) {
                $created[] = $a;
            }
        }

        if (in_array($eventCode, ['harsh_braking', 'hardbraking', 'hard_braking', 'braking'], true)) {
            if ($a = $this->emitIfNotCoolingDown(
                $tenantId,
                $vehicleId,
                'harsh_braking',
                'braking',
                [
                    'device_id' => $deviceId,
                    'trip_id' => $tripId,
                    'driver_id' => $resolvedDriverId,
                    'severity' => 'warning',
                    'title' => sprintf('%s harsh braking event', $vehicle->code),
                    'message' => sprintf('Harsh braking detected on %s at %.1f km/h.', $vehicle->code, $speedKmh ?? 0.0),
                    'lat' => $lat,
                    'lng' => $lng,
                    'metric_value' => $speedKmh,
                    'threshold_value' => null,
                    'metadata' => ['event_code' => $eventCode],
                ]
            )) {
                $created[] = $a;
            }
        }

        // 5. Unauthorized movement (towing / moving with ignition OFF)
        if ($ignitionOn === false && $speedKmh !== null && $speedKmh > 8.0) {
            if ($a = $this->emitIfNotCoolingDown(
                $tenantId,
                $vehicleId,
                'unauthorized_movement',
                'unauth_move',
                [
                    'device_id' => $deviceId,
                    'trip_id' => $tripId,
                    'driver_id' => $resolvedDriverId,
                    'severity' => 'critical',
                    'title' => sprintf('%s moving with ignition OFF (%.1f km/h)', $vehicle->code, $speedKmh),
                    'message' => sprintf('Possible towing or unauthorized movement on %s while ignition is off.', $vehicle->code),
                    'lat' => $lat,
                    'lng' => $lng,
                    'metric_value' => round($speedKmh, 2),
                    'threshold_value' => 8.0,
                    'metadata' => ['ignition_on' => false],
                ]
            )) {
                $created[] = $a;
            }
        }

        // 6. Geofence Enter / Exit (Pure-PHP Haversine circle & ray-casting polygon)
        if ($lat !== null && $lng !== null && Schema::hasTable('fleet_geofences')) {
            $geofences = FleetGeofence::query()
                ->where('tenant_id', $tenantId)
                ->where('is_active', true)
                ->get();

            foreach ($geofences as $gf) {
                $applies = $gf->applies_to_vehicle_ids;
                if (is_array($applies) && $applies !== [] && ! in_array($vehicleId, $applies, true)) {
                    continue;
                }

                $isInside = $this->isPointInsideGeofence($lat, $lng, $gf);
                $stateKey = "fleet_gf_state:{$vehicleId}:{$gf->id}";
                $prevInside = Cache::get($stateKey);
                Cache::put($stateKey, $isInside ? '1' : '0', now()->addDays(7));

                if ($prevInside === null) {
                    // First observed fix: if inside a restricted zone, immediately alert enter
                    if ($isInside && $gf->alert_on_enter && $gf->zone_type === 'restricted') {
                        if ($a = $this->emitIfNotCoolingDown(
                            $tenantId,
                            $vehicleId,
                            'geofence_enter',
                            (string) $gf->id,
                            [
                                'device_id' => $deviceId,
                                'trip_id' => $tripId,
                                'driver_id' => $resolvedDriverId,
                                'severity' => 'critical',
                                'title' => sprintf('%s entered restricted geofence %s', $vehicle->code, $gf->name),
                                'message' => sprintf('Vehicle %s is inside restricted geofence "%s".', $vehicle->code, $gf->name),
                                'lat' => $lat,
                                'lng' => $lng,
                                'metric_value' => null,
                                'threshold_value' => $gf->radius_m !== null ? (float) $gf->radius_m : null,
                                'metadata' => ['geofence_id' => (string) $gf->id, 'geofence_name' => $gf->name, 'zone_type' => $gf->zone_type],
                            ]
                        )) {
                            $created[] = $a;
                        }
                    }

                    continue;
                }

                $wasInside = $prevInside === '1';
                if (! $wasInside && $isInside && $gf->alert_on_enter) {
                    if ($a = $this->emitIfNotCoolingDown(
                        $tenantId,
                        $vehicleId,
                        'geofence_enter',
                        (string) $gf->id,
                        [
                            'device_id' => $deviceId,
                            'trip_id' => $tripId,
                            'driver_id' => $resolvedDriverId,
                            'severity' => $gf->zone_type === 'restricted' ? 'critical' : 'info',
                            'title' => sprintf('%s entered %s', $vehicle->code, $gf->name),
                            'message' => sprintf('Vehicle %s entered geofence "%s" (%s).', $vehicle->code, $gf->name, $gf->zone_type),
                            'lat' => $lat,
                            'lng' => $lng,
                            'metric_value' => null,
                            'threshold_value' => $gf->radius_m !== null ? (float) $gf->radius_m : null,
                            'metadata' => ['geofence_id' => (string) $gf->id, 'geofence_name' => $gf->name, 'zone_type' => $gf->zone_type],
                        ]
                    )) {
                        $created[] = $a;
                    }
                } elseif ($wasInside && ! $isInside && $gf->alert_on_exit) {
                    if ($a = $this->emitIfNotCoolingDown(
                        $tenantId,
                        $vehicleId,
                        'geofence_exit',
                        (string) $gf->id,
                        [
                            'device_id' => $deviceId,
                            'trip_id' => $tripId,
                            'driver_id' => $resolvedDriverId,
                            'severity' => in_array($gf->zone_type, ['depot', 'warehouse', 'delivery_zone'], true) ? 'warning' : 'info',
                            'title' => sprintf('%s exited %s', $vehicle->code, $gf->name),
                            'message' => sprintf('Vehicle %s exited geofence "%s" (%s).', $vehicle->code, $gf->name, $gf->zone_type),
                            'lat' => $lat,
                            'lng' => $lng,
                            'metric_value' => null,
                            'threshold_value' => $gf->radius_m !== null ? (float) $gf->radius_m : null,
                            'metadata' => ['geofence_id' => (string) $gf->id, 'geofence_name' => $gf->name, 'zone_type' => $gf->zone_type],
                        ]
                    )) {
                        $created[] = $a;
                    }
                }
            }
        }

        return $created;
    }

    /**
     * Emit an offline device alert with 10-minute cooldown deduplication.
     */
    public function emitOfflineAlert(FleetVehicle $vehicle, FleetGpsDevice $device, ?FleetTrip $activeTrip = null, int $offlineMinutes = 5): ?FleetAlert
    {
        return $this->emitIfNotCoolingDown(
            (string) $vehicle->tenant_id,
            (string) $vehicle->id,
            'gps_offline',
            (string) $device->id,
            [
                'device_id' => (string) $device->id,
                'trip_id' => $activeTrip ? (string) $activeTrip->id : null,
                'driver_id' => $activeTrip?->driver_id ? (string) $activeTrip->driver_id : ($vehicle->assigned_driver_id ? (string) $vehicle->assigned_driver_id : null),
                'severity' => $activeTrip ? 'critical' : 'warning',
                'title' => sprintf('%s GPS tracker offline (>%d min)', $vehicle->code, $offlineMinutes),
                'message' => sprintf('Hardware GPS device %s (%s) on %s has not reported for over %d minutes.', $device->imei, $device->provider, $vehicle->code, $offlineMinutes),
                'lat' => $vehicle->last_lat,
                'lng' => $vehicle->last_lng,
                'metric_value' => (float) $offlineMinutes,
                'threshold_value' => (float) $offlineMinutes,
                'metadata' => ['imei' => $device->imei, 'last_seen_at' => $device->last_seen_at?->toIso8601String()],
            ]
        );
    }

    public function isPointInsideGeofence(float $lat, float $lng, FleetGeofence $gf): bool
    {
        if ($gf->shape === 'polygon') {
            $coords = $gf->polygon_coords;
            if (! is_array($coords) || count($coords) < 3) {
                return false;
            }

            return self::pointInPolygon($lat, $lng, $coords);
        }

        if ($gf->center_lat === null || $gf->center_lng === null || $gf->radius_m === null || $gf->radius_m <= 0) {
            return false;
        }

        $distMeters = self::distanceMeters($lat, $lng, (float) $gf->center_lat, (float) $gf->center_lng);

        return $distMeters <= (float) $gf->radius_m;
    }

    public static function distanceMeters(float $lat1, float $lng1, float $lat2, float $lng2): float
    {
        return FleetGoogleMapsService::haversineKm($lat1, $lng1, $lat2, $lng2) * 1000.0;
    }

    /**
     * Pure-PHP Ray-Casting point-in-polygon check.
     * Supports vertex arrays of `['lat' => ..., 'lng' => ...]` or `[lat, lng]`.
     *
     * @param  array<int, mixed>  $polygon
     */
    public static function pointInPolygon(float $lat, float $lng, array $polygon): bool
    {
        $vertices = [];
        foreach ($polygon as $pt) {
            if (is_array($pt)) {
                if (isset($pt['lat'], $pt['lng'])) {
                    $vertices[] = [(float) $pt['lat'], (float) $pt['lng']];
                } elseif (isset($pt[0], $pt[1]) && is_numeric($pt[0]) && is_numeric($pt[1])) {
                    $vertices[] = [(float) $pt[0], (float) $pt[1]];
                }
            }
        }
        $count = count($vertices);
        if ($count < 3) {
            return false;
        }

        $inside = false;
        for ($i = 0, $j = $count - 1; $i < $count; $j = $i++) {
            [$yi, $xi] = $vertices[$i];
            [$yj, $xj] = $vertices[$j];

            $intersect = (($yi > $lat) !== ($yj > $lat))
                && ($lng < ($xj - $xi) * ($lat - $yi) / (($yj - $yi) ?: 1e-12) + $xi);
            if ($intersect) {
                $inside = ! $inside;
            }
        }

        return $inside;
    }

    /**
     * @param  array<string, mixed>  $attrs
     */
    private function emitIfNotCoolingDown(
        string $tenantId,
        string $vehicleId,
        string $alertType,
        string $subKey,
        array $attrs,
    ): ?FleetAlert {
        $cooldownKey = "fleet_alert_cd:{$tenantId}:{$vehicleId}:{$alertType}:{$subKey}";
        if (! Cache::add($cooldownKey, 1, self::COOLDOWN_SECONDS)) {
            return null;
        }

        return FleetAlert::query()->create(array_merge([
            'tenant_id' => $tenantId,
            'vehicle_id' => $vehicleId,
            'alert_type' => $alertType,
            'status' => 'open',
        ], $attrs));
    }
}
