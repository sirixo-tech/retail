<?php

declare(strict_types=1);

namespace App\Modules\Fleet\Services;

use App\Modules\Fleet\Models\FleetGpsDevice;
use App\Modules\Fleet\Models\FleetTelemetryLog;
use App\Modules\Fleet\Models\FleetTrip;
use App\Modules\Fleet\Models\FleetTripStop;
use App\Modules\Fleet\Models\FleetVehicle;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Schema;

class FleetTelemetryProcessor
{
    public const HARDWARE_FRESHNESS_SECONDS = 90;

    public const MAX_VALID_SPEED_KMH = 250.0;

    public function __construct(
        private readonly FleetAlertEvaluatorService $alertEvaluator,
    ) {}

    /**
     * Process a hardware GPS tracker ping (Traccar / OsmAnd / Teltonika / Concox / AIS-140 / Webhook).
     *
     * @param  array<string, mixed>  $ping
     * @return array<string, mixed>
     */
    public function processHardwarePing(FleetGpsDevice $device, array $ping, ?string $remoteIp = null): array
    {
        $now = isset($ping['recorded_at']) && $ping['recorded_at'] instanceof Carbon
            ? $ping['recorded_at']
            : now();

        $lat = isset($ping['lat']) && is_numeric($ping['lat']) ? (float) $ping['lat'] : null;
        $lng = isset($ping['lng']) && is_numeric($ping['lng']) ? (float) $ping['lng'] : null;
        $speedKmh = isset($ping['speed_kmh']) && is_numeric($ping['speed_kmh']) ? round((float) $ping['speed_kmh'], 2) : null;
        $headingDeg = isset($ping['heading_deg']) && is_numeric($ping['heading_deg']) ? round((float) $ping['heading_deg'], 2) : null;

        $prevExtPowerV = $device->last_ext_power_v !== null ? (float) $device->last_ext_power_v : null;

        // Always record device heartbeat metadata even if fix is dropped by hygiene
        $device->last_seen_at = now();
        if ($remoteIp !== null && $remoteIp !== '') {
            $device->last_ip = substr($remoteIp, 0, 45);
        }
        if (array_key_exists('battery_v', $ping) && is_numeric($ping['battery_v'])) {
            $device->last_battery_v = round((float) $ping['battery_v'], 2);
        }
        if (array_key_exists('ext_power_v', $ping) && is_numeric($ping['ext_power_v'])) {
            $device->last_ext_power_v = round((float) $ping['ext_power_v'], 2);
        }
        if (array_key_exists('gsm_signal_pct', $ping) && is_numeric($ping['gsm_signal_pct'])) {
            $device->last_gsm_signal_pct = max(0, min(100, (int) round((float) $ping['gsm_signal_pct'])));
        }
        if (array_key_exists('satellites', $ping) && is_numeric($ping['satellites'])) {
            $device->last_satellites = max(0, min(64, (int) $ping['satellites']));
        }
        if (! empty($ping['firmware_version']) && is_string($ping['firmware_version'])) {
            $device->firmware_version = substr($ping['firmware_version'], 0, 64);
        }
        if (isset($ping['raw_payload']) && is_array($ping['raw_payload'])) {
            $device->last_raw_payload = $ping['raw_payload'];
        }
        if ($device->status !== 'disabled') {
            $device->status = 'online';
        }
        $device->save();

        // Signal hygiene validation
        $hygieneError = $this->validateSignalHygiene($lat, $lng, $speedKmh);
        if ($hygieneError !== null) {
            return [
                'accepted' => false,
                'dropped_reason' => $hygieneError,
                'device_id' => (string) $device->id,
                'vehicle_id' => $device->vehicle_id ? (string) $device->vehicle_id : null,
            ];
        }

        $vehicle = $device->vehicle_id
            ? FleetVehicle::query()
                ->where('tenant_id', $device->tenant_id)
                ->where('id', $device->vehicle_id)
                ->first()
            : null;

        if (! $vehicle) {
            return [
                'accepted' => true,
                'device_id' => (string) $device->id,
                'vehicle_id' => null,
                'paired' => false,
                'alerts_created' => 0,
            ];
        }

        $activeTrip = $this->findActiveTripForVehicle((string) $device->tenant_id, (string) $vehicle->id);

        $vehicle->last_hardware_gps_at = $now;
        $priority = (string) ($vehicle->telemetry_priority ?: 'hardware_primary');
        $shouldUpdatePrimaryCoords = $priority !== 'driver_primary'
            || $vehicle->last_driver_gps_at === null
            || $vehicle->last_driver_gps_at->lt(now()->subSeconds(self::HARDWARE_FRESHNESS_SECONDS));

        if ($shouldUpdatePrimaryCoords) {
            $vehicle->last_lat = $lat;
            $vehicle->last_lng = $lng;
            if ($headingDeg !== null) {
                $vehicle->last_heading_deg = $headingDeg;
            }
            if ($speedKmh !== null) {
                $vehicle->last_speed_kmh = $speedKmh;
            }
            $vehicle->last_telemetry_at = $now;
            $vehicle->last_telemetry_source = 'hardware_gps';
        }

        if (array_key_exists('fuel_level_pct', $ping) && is_numeric($ping['fuel_level_pct'])) {
            $vehicle->fuel_level_pct = max(0, min(100, (int) round((float) $ping['fuel_level_pct'])));
        }
        if (array_key_exists('ignition_on', $ping) && $ping['ignition_on'] !== null) {
            $vehicle->last_ignition_on = (bool) $ping['ignition_on'];
        }
        if (array_key_exists('temp_c', $ping) && is_numeric($ping['temp_c'])) {
            $vehicle->last_temp_c = round((float) $ping['temp_c'], 2);
        }
        if (array_key_exists('door_open', $ping) && $ping['door_open'] !== null) {
            $vehicle->last_door_open = (bool) $ping['door_open'];
        }
        if (array_key_exists('odometer_km', $ping) && is_numeric($ping['odometer_km'])) {
            $vehicle->last_odometer_km = round((float) $ping['odometer_km'], 2);
        }
        if (array_key_exists('battery_v', $ping) && is_numeric($ping['battery_v'])) {
            $vehicle->last_battery_v = round((float) $ping['battery_v'], 2);
        }

        $logAttrs = [
            'tenant_id' => (string) $device->tenant_id,
            'vehicle_id' => (string) $vehicle->id,
            'device_id' => (string) $device->id,
            'trip_id' => $activeTrip ? (string) $activeTrip->id : null,
            'driver_id' => $activeTrip?->driver_id ? (string) $activeTrip->driver_id : ($vehicle->assigned_driver_id ? (string) $vehicle->assigned_driver_id : null),
            'source' => 'hardware_gps',
            'lat' => $lat,
            'lng' => $lng,
            'speed_kmh' => $speedKmh ?? round((float) $vehicle->last_speed_kmh, 2),
            'heading_deg' => $headingDeg,
            'fuel_level_pct' => array_key_exists('fuel_level_pct', $ping) && is_numeric($ping['fuel_level_pct'])
                ? max(0, min(100, (int) round((float) $ping['fuel_level_pct'])))
                : (int) $vehicle->fuel_level_pct,
            'accuracy_m' => array_key_exists('accuracy_m', $ping) && is_numeric($ping['accuracy_m']) ? round((float) $ping['accuracy_m'], 2) : null,
            'ignition_on' => array_key_exists('ignition_on', $ping) && $ping['ignition_on'] !== null ? (bool) $ping['ignition_on'] : null,
            'temp_c' => array_key_exists('temp_c', $ping) && is_numeric($ping['temp_c']) ? round((float) $ping['temp_c'], 2) : null,
            'door_open' => array_key_exists('door_open', $ping) && $ping['door_open'] !== null ? (bool) $ping['door_open'] : null,
            'odometer_km' => array_key_exists('odometer_km', $ping) && is_numeric($ping['odometer_km']) ? round((float) $ping['odometer_km'], 2) : null,
            'battery_v' => array_key_exists('battery_v', $ping) && is_numeric($ping['battery_v']) ? round((float) $ping['battery_v'], 2) : null,
            'satellites' => array_key_exists('satellites', $ping) && is_numeric($ping['satellites']) ? max(0, min(64, (int) $ping['satellites'])) : null,
            'gsm_signal_pct' => array_key_exists('gsm_signal_pct', $ping) && is_numeric($ping['gsm_signal_pct']) ? max(0, min(100, (int) round((float) $ping['gsm_signal_pct']))) : null,
            'event_code' => ! empty($ping['event_code']) ? substr((string) $ping['event_code'], 0, 48) : null,
            'attributes' => isset($ping['attributes']) && is_array($ping['attributes']) ? $ping['attributes'] : null,
            'recorded_at' => $now,
        ];
        FleetTelemetryLog::query()->create($logAttrs);

        $tripMeta = ['trip_id' => null, 'trip_status' => null, 'remaining_distance_km' => null];
        if ($shouldUpdatePrimaryCoords && $activeTrip) {
            $tripMeta = $this->recalculateActiveTripEta($vehicle, $activeTrip, $lat, $lng, $speedKmh, $now);
        }

        $vehicle->save();

        $alerts = $this->alertEvaluator->evaluate(
            $vehicle,
            array_merge($ping, ['lat' => $lat, 'lng' => $lng, 'speed_kmh' => $speedKmh, 'source' => 'hardware_gps']),
            $device,
            $activeTrip,
            $activeTrip?->driver_id ? (string) $activeTrip->driver_id : null,
            $prevExtPowerV,
        );

        return [
            'accepted' => true,
            'paired' => true,
            'device_id' => (string) $device->id,
            'vehicle_id' => (string) $vehicle->id,
            'gps_source' => (string) $vehicle->last_telemetry_source,
            'trip_id' => $tripMeta['trip_id'] ?? ($activeTrip ? (string) $activeTrip->id : null),
            'trip_status' => $tripMeta['trip_status'] ?? ($activeTrip ? (string) $activeTrip->status : null),
            'remaining_distance_km' => $tripMeta['remaining_distance_km'],
            'alerts_created' => count($alerts),
            'alert_types' => array_map(static fn ($a): string => (string) $a->alert_type, $alerts),
        ];
    }

    /**
     * Process a Driver PWA / Mobile App GPS ping with dual-source arbitration against hardware GPS.
     *
     * @param  array<string, mixed>  $ping
     * @return array<string, mixed>
     */
    public function processDriverAppPing(
        string $tenantId,
        string $staffId,
        array $ping,
        ?string $requestedTripId = null,
    ): array {
        $now = isset($ping['recorded_at']) && $ping['recorded_at'] instanceof Carbon
            ? $ping['recorded_at']
            : now();

        $lat = (float) $ping['lat'];
        $lng = (float) $ping['lng'];
        $speedKmh = isset($ping['speed_kmh']) && is_numeric($ping['speed_kmh']) ? round((float) $ping['speed_kmh'], 2) : null;
        $headingDeg = isset($ping['heading_deg']) && is_numeric($ping['heading_deg']) ? round((float) $ping['heading_deg'], 2) : null;
        $fuelLevelPct = isset($ping['fuel_level_pct']) && is_numeric($ping['fuel_level_pct']) ? (int) $ping['fuel_level_pct'] : null;
        $accuracyM = isset($ping['accuracy_m']) && is_numeric($ping['accuracy_m']) ? round((float) $ping['accuracy_m'], 2) : null;

        $result = [
            'fleet_synced' => false,
            'vehicle_id' => null,
            'trip_id' => null,
            'trip_status' => null,
            'remaining_distance_km' => null,
            'gps_source' => 'driver_app',
            'hardware_device_active' => false,
            'hardware_last_ping_at' => null,
        ];

        if (! Schema::hasTable('fleet_vehicles') || ! Schema::hasTable('fleet_telemetry_logs')) {
            return $result;
        }

        if ($this->validateSignalHygiene($lat, $lng, $speedKmh) !== null) {
            return $result;
        }

        $activeTrip = null;
        if ($requestedTripId !== null && Schema::hasTable('fleet_trips')) {
            $activeTrip = FleetTrip::query()
                ->where('tenant_id', $tenantId)
                ->where('id', $requestedTripId)
                ->where('driver_id', $staffId)
                ->whereIn('status', FleetTrip::ACTIVE_STATUSES)
                ->first();
        }
        if (! $activeTrip && Schema::hasTable('fleet_trips')) {
            $activeTrip = FleetTrip::query()
                ->where('tenant_id', $tenantId)
                ->where('driver_id', $staffId)
                ->whereIn('status', FleetTrip::ACTIVE_STATUSES)
                ->latest('created_at')
                ->first();
        }

        $vehicle = null;
        if ($activeTrip) {
            $vehicle = FleetVehicle::query()
                ->where('tenant_id', $tenantId)
                ->where('id', $activeTrip->vehicle_id)
                ->first();
        }
        if (! $vehicle) {
            $vehicle = FleetVehicle::query()
                ->where('tenant_id', $tenantId)
                ->where('assigned_driver_id', $staffId)
                ->first();
        }
        if ($vehicle && ! $activeTrip && Schema::hasTable('fleet_trips')) {
            $activeTrip = $this->findActiveTripForVehicle($tenantId, (string) $vehicle->id);
        }

        if (! $vehicle) {
            return $result;
        }

        // Dual-source arbitration: check if an active hardware tracker pinged within the last 90 seconds
        $activeHardwareDevice = Schema::hasTable('fleet_gps_devices')
            ? FleetGpsDevice::query()
                ->where('tenant_id', $tenantId)
                ->where('vehicle_id', $vehicle->id)
                ->whereNotIn('status', ['disabled'])
                ->first()
            : null;

        $hwPingAt = $vehicle->last_hardware_gps_at ?? $activeHardwareDevice?->last_seen_at;
        $hardwareFresh = $activeHardwareDevice !== null
            && $hwPingAt !== null
            && $hwPingAt->gte($now->copy()->subSeconds(self::HARDWARE_FRESHNESS_SECONDS));

        $priority = (string) ($vehicle->telemetry_priority ?: 'hardware_primary');
        $hardwareWins = $priority === 'hardware_primary' && $hardwareFresh;

        $vehicle->last_driver_gps_at = $now;

        if (! $hardwareWins) {
            $vehicle->last_lat = $lat;
            $vehicle->last_lng = $lng;
            if ($headingDeg !== null) {
                $vehicle->last_heading_deg = $headingDeg;
            }
            if ($speedKmh !== null) {
                $vehicle->last_speed_kmh = $speedKmh;
            }
            if ($fuelLevelPct !== null) {
                $vehicle->fuel_level_pct = $fuelLevelPct;
            }
            $vehicle->last_telemetry_at = $now;
            if (Schema::hasColumn('fleet_vehicles', 'last_telemetry_source')) {
                $vehicle->last_telemetry_source = 'driver_app';
            }
        }

        $logData = [
            'tenant_id' => $tenantId,
            'vehicle_id' => (string) $vehicle->id,
            'trip_id' => $activeTrip ? (string) $activeTrip->id : null,
            'driver_id' => $staffId,
            'lat' => $lat,
            'lng' => $lng,
            'speed_kmh' => $speedKmh !== null ? $speedKmh : round((float) $vehicle->last_speed_kmh, 2),
            'heading_deg' => $headingDeg,
            'fuel_level_pct' => $fuelLevelPct ?? (int) $vehicle->fuel_level_pct,
            'accuracy_m' => $accuracyM,
            'recorded_at' => $now,
        ];
        if (Schema::hasColumn('fleet_telemetry_logs', 'source')) {
            $logData['source'] = 'driver_app';
        }
        FleetTelemetryLog::query()->create($logData);

        $tripMeta = ['trip_id' => null, 'trip_status' => null, 'remaining_distance_km' => null];
        if (! $hardwareWins && $activeTrip) {
            $tripMeta = $this->recalculateActiveTripEta($vehicle, $activeTrip, $lat, $lng, $speedKmh, $now);
        } elseif ($activeTrip) {
            $tripMeta = [
                'trip_id' => (string) $activeTrip->id,
                'trip_status' => (string) $activeTrip->status,
                'remaining_distance_km' => round((float) $activeTrip->remaining_distance_km, 2),
            ];
        }

        $vehicle->save();

        if (! $hardwareWins) {
            $this->alertEvaluator->evaluate(
                $vehicle,
                ['lat' => $lat, 'lng' => $lng, 'speed_kmh' => $speedKmh, 'source' => 'driver_app'],
                null,
                $activeTrip,
                $staffId,
            );
        }

        return [
            'fleet_synced' => true,
            'vehicle_id' => (string) $vehicle->id,
            'trip_id' => $tripMeta['trip_id'],
            'trip_status' => $tripMeta['trip_status'],
            'remaining_distance_km' => $tripMeta['remaining_distance_km'],
            'gps_source' => $hardwareWins ? 'hardware_gps' : 'driver_app',
            'hardware_device_active' => $hardwareFresh,
            'hardware_last_ping_at' => $hwPingAt?->toIso8601String(),
        ];
    }

    private function validateSignalHygiene(?float $lat, ?float $lng, ?float $speedKmh): ?string
    {
        if ($lat === null || $lng === null) {
            return 'missing_coordinates';
        }
        if ($lat < -90.0 || $lat > 90.0 || $lng < -180.0 || $lng > 180.0) {
            return 'out_of_range_coordinates';
        }
        if (abs($lat) < 0.0001 && abs($lng) < 0.0001) {
            return 'null_island_0_0';
        }
        if ($speedKmh !== null && ($speedKmh < 0.0 || $speedKmh > self::MAX_VALID_SPEED_KMH)) {
            return 'unrealistic_speed';
        }

        return null;
    }

    private function findActiveTripForVehicle(string $tenantId, string $vehicleId): ?FleetTrip
    {
        if (! Schema::hasTable('fleet_trips')) {
            return null;
        }

        return FleetTrip::query()
            ->where('tenant_id', $tenantId)
            ->where('vehicle_id', $vehicleId)
            ->whereIn('status', FleetTrip::ACTIVE_STATUSES)
            ->latest('created_at')
            ->first();
    }

    /**
     * @return array{trip_id: ?string, trip_status: ?string, remaining_distance_km: ?float}
     */
    private function recalculateActiveTripEta(
        FleetVehicle $vehicle,
        FleetTrip $activeTrip,
        float $lat,
        float $lng,
        ?float $speedKmh,
        Carbon $now,
    ): array {
        if (! in_array($activeTrip->status, ['in_transit', 'delayed'], true) || ! Schema::hasTable('fleet_trip_stops')) {
            return [
                'trip_id' => null,
                'trip_status' => null,
                'remaining_distance_km' => null,
            ];
        }

        $remainingStops = FleetTripStop::query()
            ->where('tenant_id', $vehicle->tenant_id)
            ->where('trip_id', $activeTrip->id)
            ->whereNotIn('status', ['completed', 'skipped'])
            ->orderBy('sequence')
            ->get();

        $remainingKm = 0.0;
        $curLat = $lat;
        $curLng = $lng;
        $legKms = [];
        foreach ($remainingStops as $stop) {
            if ($stop->lat !== null && $stop->lng !== null) {
                $roadKm = round(
                    FleetGoogleMapsService::haversineKm($curLat, $curLng, (float) $stop->lat, (float) $stop->lng) * 1.28,
                    2,
                );
                $legKms[] = $roadKm;
                $remainingKm += $roadKm;
                $curLat = (float) $stop->lat;
                $curLng = (float) $stop->lng;
            } else {
                $legKms[] = null;
            }
        }

        $remainingKm = round($remainingKm, 2);
        $effectiveSpeedKmh = ($speedKmh !== null && $speedKmh >= 8.0)
            ? min(75.0, max(12.0, $speedKmh))
            : (($speedKmh !== null && $speedKmh < 8.0 && $remainingKm > 0.5) ? 15.0 : 28.0);

        $cumSec = 0;
        $firstStop = null;
        foreach ($remainingStops as $idx => $stop) {
            if ($firstStop === null) {
                $firstStop = $stop;
            }
            $legKm = $legKms[$idx] ?? null;
            $legSec = $legKm !== null
                ? max(180, (int) round(($legKm / $effectiveSpeedKmh) * 3600) + 180)
                : 600;
            $cumSec += $legSec;
            $stop->eta_at = $now->copy()->addSeconds($cumSec);
            $stop->save();
        }

        $dynamicEta = $remainingStops->isNotEmpty()
            ? $now->copy()->addSeconds($cumSec)
            : $now->copy();

        if ($activeTrip->eta_at !== null && $dynamicEta->gt($activeTrip->eta_at->copy()->addMinutes(15))) {
            $activeTrip->status = 'delayed';
            if (! in_array($vehicle->status, ['maintenance', 'inactive'], true)) {
                $vehicle->status = 'delayed';
            }
            if ($firstStop !== null && empty($firstStop->delay_reason)) {
                $firstStop->delay_reason = 'Live GPS ETA slipped >15 min behind schedule';
                $firstStop->save();
            }
        }

        $activeTrip->remaining_distance_km = $remainingKm;
        $activeTrip->eta_at = $dynamicEta;
        $activeTrip->save();

        return [
            'trip_id' => (string) $activeTrip->id,
            'trip_status' => (string) $activeTrip->status,
            'remaining_distance_km' => $remainingKm,
        ];
    }
}
