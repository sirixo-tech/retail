<?php

declare(strict_types=1);

namespace App\Modules\Fleet\Http\Controllers;

use App\Modules\Fleet\Models\FleetAlert;
use App\Modules\Fleet\Models\FleetGeofence;
use App\Modules\Fleet\Models\FleetGpsDevice;
use App\Modules\Fleet\Models\FleetTelemetryLog;
use App\Modules\Fleet\Models\FleetTrip;
use App\Modules\Fleet\Models\FleetVehicle;
use App\Modules\Fleet\Services\FleetGoogleMapsService;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\TenantSettings;
use App\Support\UrlResolver;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

/**
 * Fleet Console Admin APIs for Hardware GPS Devices, Playback, Geofences & Telemetry Alerts.
 */
class FleetTelematicsAdminController
{
    /**
     * GET /api/v1/fleet/devices
     */
    public function indexDevices(Request $request): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $query = FleetGpsDevice::query()
            ->where('tenant_id', $tenantId)
            ->with('vehicle')
            ->orderByDesc('created_at');

        if ($status = trim((string) $request->query('status', ''))) {
            $query->where('status', $status);
        }
        if ($vehicleId = trim((string) $request->query('vehicle_id', ''))) {
            if (Str::isUuid($vehicleId)) {
                $query->where('vehicle_id', $vehicleId);
            }
        }

        $devices = $query->get()->map(fn (FleetGpsDevice $d): array => $this->serializeDevice($d))->values()->all();

        $settings = TenantSettings::forTenant($tenantId);
        $hasWebhookSecret = ! empty($settings['telematics_webhook_secret']);

        return ApiResponse::ok([
            'devices' => $devices,
            'has_tenant_webhook_secret' => $hasWebhookSecret,
            'ingest_endpoints' => [
                'traccar' => UrlResolver::webhookUrl('/api/v1/telematics/ingest/traccar'),
                'osmand' => UrlResolver::webhookUrl('/api/v1/telematics/ingest/osmand'),
                'webhook' => UrlResolver::webhookUrl('/api/v1/telematics/ingest/webhook/{provider}'),
            ],
        ]);
    }

    /**
     * POST /api/v1/fleet/devices
     */
    public function storeDevice(Request $request): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $data = $request->validate([
            'imei' => ['required', 'string', 'max:32'],
            'vehicle_id' => ['nullable', 'uuid'],
            'serial_number' => ['nullable', 'string', 'max:64'],
            'device_model' => ['nullable', 'string', 'max:80'],
            'sim_msisdn' => ['nullable', 'string', 'max:32'],
            'sim_iccid' => ['nullable', 'string', 'max:32'],
            'provider' => ['nullable', 'string', Rule::in(FleetGpsDevice::PROVIDERS)],
            'auth_mode' => ['nullable', 'string', Rule::in(FleetGpsDevice::AUTH_MODES)],
            'has_ignition_sensor' => ['nullable', 'boolean'],
            'has_temp_sensor' => ['nullable', 'boolean'],
            'has_fuel_sensor' => ['nullable', 'boolean'],
            'has_door_sensor' => ['nullable', 'boolean'],
            'has_obd2' => ['nullable', 'boolean'],
            'firmware_version' => ['nullable', 'string', 'max:64'],
        ]);

        $imei = trim($data['imei']);
        $dup = FleetGpsDevice::query()->where('imei', $imei)->exists();
        if ($dup) {
            return ApiResponse::error('conflict.duplicate_imei', "A GPS device with IMEI '{$imei}' is already registered.", 422);
        }

        if (! empty($data['vehicle_id'])) {
            $vehExists = FleetVehicle::query()
                ->where('tenant_id', $tenantId)
                ->where('id', $data['vehicle_id'])
                ->exists();
            if (! $vehExists) {
                return ApiResponse::error('resource.not_found', 'Selected vehicle not found in this workspace.', 404);
            }
        }

        $plainToken = 'sxf_gps_'.Str::random(40);
        $plainSecret = 'sxf_whsec_'.Str::random(32);

        $device = FleetGpsDevice::query()->create([
            'tenant_id' => $tenantId,
            'vehicle_id' => $data['vehicle_id'] ?? null,
            'imei' => $imei,
            'serial_number' => $data['serial_number'] ?? null,
            'device_model' => $data['device_model'] ?? null,
            'sim_msisdn' => $data['sim_msisdn'] ?? null,
            'sim_iccid' => $data['sim_iccid'] ?? null,
            'provider' => $data['provider'] ?? 'traccar',
            'auth_mode' => $data['auth_mode'] ?? 'device_token',
            'ingest_token_hash' => hash('sha256', $plainToken),
            'webhook_secret_encrypted' => Crypt::encryptString($plainSecret),
            'has_ignition_sensor' => (bool) ($data['has_ignition_sensor'] ?? false),
            'has_temp_sensor' => (bool) ($data['has_temp_sensor'] ?? false),
            'has_fuel_sensor' => (bool) ($data['has_fuel_sensor'] ?? false),
            'has_door_sensor' => (bool) ($data['has_door_sensor'] ?? false),
            'has_obd2' => (bool) ($data['has_obd2'] ?? false),
            'status' => 'provisioned',
            'firmware_version' => $data['firmware_version'] ?? null,
        ]);

        // Clear from unpaired detection cache if present
        Cache::forget("fleet_unpaired_imei:{$tenantId}:{$imei}");

        AuditLog::write($tenantId, $request->user()?->id, 'fleet.gps_device_created', (string) $device->id, [
            'imei' => $imei,
            'provider' => $device->provider,
            'vehicle_id' => $device->vehicle_id,
        ]);

        $device->load('vehicle');

        return ApiResponse::ok(array_merge($this->serializeDevice($device), [
            'ingest_token' => $plainToken,
            'webhook_secret' => $plainSecret,
        ]), 201);
    }

    /**
     * PUT /api/v1/fleet/devices/{device}
     */
    public function updateDevice(Request $request, string $device): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $model = FleetGpsDevice::query()->where('tenant_id', $tenantId)->where('id', $device)->first();
        if (! $model) {
            return ApiResponse::error('resource.not_found', 'GPS device not found.', 404);
        }

        $data = $request->validate([
            'vehicle_id' => ['sometimes', 'nullable', 'uuid'],
            'serial_number' => ['sometimes', 'nullable', 'string', 'max:64'],
            'device_model' => ['sometimes', 'nullable', 'string', 'max:80'],
            'sim_msisdn' => ['sometimes', 'nullable', 'string', 'max:32'],
            'sim_iccid' => ['sometimes', 'nullable', 'string', 'max:32'],
            'provider' => ['sometimes', 'string', Rule::in(FleetGpsDevice::PROVIDERS)],
            'auth_mode' => ['sometimes', 'string', Rule::in(FleetGpsDevice::AUTH_MODES)],
            'status' => ['sometimes', 'string', Rule::in(FleetGpsDevice::STATUSES)],
            'has_ignition_sensor' => ['sometimes', 'boolean'],
            'has_temp_sensor' => ['sometimes', 'boolean'],
            'has_fuel_sensor' => ['sometimes', 'boolean'],
            'has_door_sensor' => ['sometimes', 'boolean'],
            'has_obd2' => ['sometimes', 'boolean'],
            'firmware_version' => ['sometimes', 'nullable', 'string', 'max:64'],
        ]);

        if (array_key_exists('vehicle_id', $data) && $data['vehicle_id'] !== null) {
            $vehExists = FleetVehicle::query()
                ->where('tenant_id', $tenantId)
                ->where('id', $data['vehicle_id'])
                ->exists();
            if (! $vehExists) {
                return ApiResponse::error('resource.not_found', 'Selected vehicle not found in this workspace.', 404);
            }
        }

        $model->fill($data);
        $model->save();
        $model->load('vehicle');

        return ApiResponse::ok($this->serializeDevice($model));
    }

    /**
     * DELETE /api/v1/fleet/devices/{device}
     */
    public function destroyDevice(Request $request, string $device): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $model = FleetGpsDevice::query()->where('tenant_id', $tenantId)->where('id', $device)->first();
        if (! $model) {
            return ApiResponse::error('resource.not_found', 'GPS device not found.', 404);
        }

        $model->status = 'disabled';
        $model->vehicle_id = null;
        $model->save();
        $model->delete();

        return ApiResponse::ok(['deleted' => true, 'id' => (string) $model->id]);
    }

    /**
     * POST /api/v1/fleet/devices/{device}/rotate-token
     */
    public function rotateDeviceToken(Request $request, string $device): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $request->validate([
            'rotate_webhook_secret' => ['sometimes', 'boolean'],
        ]);

        $model = FleetGpsDevice::query()->where('tenant_id', $tenantId)->where('id', $device)->first();
        if (! $model) {
            return ApiResponse::error('resource.not_found', 'GPS device not found.', 404);
        }

        $plainToken = 'sxf_gps_'.Str::random(40);
        $model->ingest_token_hash = hash('sha256', $plainToken);

        $plainSecret = null;
        if ($request->boolean('rotate_webhook_secret', true)) {
            $plainSecret = 'sxf_whsec_'.Str::random(32);
            $model->webhook_secret_encrypted = Crypt::encryptString($plainSecret);
        }
        $model->save();

        AuditLog::write($tenantId, $request->user()?->id, 'fleet.gps_device_token_rotated', (string) $model->id, [
            'imei' => $model->imei,
        ]);

        return ApiResponse::ok([
            'id' => (string) $model->id,
            'imei' => (string) $model->imei,
            'ingest_token' => $plainToken,
            'webhook_secret' => $plainSecret,
        ]);
    }

    /**
     * GET /api/v1/fleet/devices/detected
     */
    public function detectedDevices(Request $request): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $imeis = Cache::get("fleet_unpaired_imeis:{$tenantId}", []);
        $detected = [];
        if (is_array($imeis)) {
            $registeredImeis = FleetGpsDevice::query()
                ->where('tenant_id', $tenantId)
                ->pluck('imei')
                ->map(static fn ($v): string => (string) $v)
                ->all();

            foreach ($imeis as $imei) {
                $imeiStr = (string) $imei;
                if (in_array($imeiStr, $registeredImeis, true)) {
                    continue;
                }
                $entry = Cache::get("fleet_unpaired_imei:{$tenantId}:{$imeiStr}");
                if (is_array($entry)) {
                    $detected[] = $entry;
                }
            }
        }

        return ApiResponse::ok(['detected' => $detected]);
    }

    /**
     * GET /api/v1/fleet/devices/{device}/ping-status
     */
    public function pingStatus(Request $request, string $device): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $model = FleetGpsDevice::query()->where('tenant_id', $tenantId)->where('id', $device)->with('vehicle')->first();
        if (! $model) {
            return ApiResponse::error('resource.not_found', 'GPS device not found.', 404);
        }

        $secondsSince = $model->last_seen_at ? (int) $model->last_seen_at->diffInSeconds(now()) : null;

        return ApiResponse::ok([
            'id' => (string) $model->id,
            'imei' => (string) $model->imei,
            'status' => (string) $model->status,
            'is_live' => $secondsSince !== null && $secondsSince <= 120 && $model->status === 'online',
            'seconds_since_last_ping' => $secondsSince,
            'last_seen_at' => $model->last_seen_at?->toIso8601String(),
            'last_ip' => $model->last_ip,
            'last_battery_v' => $model->last_battery_v,
            'last_ext_power_v' => $model->last_ext_power_v,
            'last_gsm_signal_pct' => $model->last_gsm_signal_pct,
            'last_satellites' => $model->last_satellites,
            'vehicle_id' => $model->vehicle_id ? (string) $model->vehicle_id : null,
            'vehicle_code' => $model->vehicle?->code,
            'last_raw_payload' => $model->last_raw_payload,
        ]);
    }

    /**
     * GET /api/v1/fleet/trips/{trip}/playback
     */
    public function tripPlayback(Request $request, string $trip): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $tripModel = FleetTrip::query()
            ->where('tenant_id', $tenantId)
            ->where('id', $trip)
            ->with(['vehicle', 'stops'])
            ->first();
        if (! $tripModel) {
            return ApiResponse::error('resource.not_found', 'Fleet trip not found.', 404);
        }

        $points = FleetTelemetryLog::query()
            ->where('tenant_id', $tenantId)
            ->where('trip_id', $tripModel->id)
            ->orderBy('recorded_at')
            ->limit(2000)
            ->get();

        $alerts = FleetAlert::query()
            ->where('tenant_id', $tenantId)
            ->where('trip_id', $tripModel->id)
            ->orderBy('created_at')
            ->get();

        return ApiResponse::ok([
            'trip' => [
                'id' => (string) $tripModel->id,
                'trip_number' => (string) $tripModel->trip_number,
                'status' => (string) $tripModel->status,
                'vehicle_id' => (string) $tripModel->vehicle_id,
                'vehicle_code' => $tripModel->vehicle?->code,
                'started_at' => $tripModel->started_at?->toIso8601String(),
                'completed_at' => $tripModel->completed_at?->toIso8601String(),
            ],
            'stats' => $this->computeBreadcrumbStats($points),
            'points' => $points->map(fn (FleetTelemetryLog $p): array => $this->serializeBreadcrumb($p))->values()->all(),
            'alerts' => $alerts->map(fn (FleetAlert $a): array => $this->serializeAlert($a))->values()->all(),
        ]);
    }

    /**
     * GET /api/v1/fleet/vehicles/{vehicle}/history
     */
    public function vehicleHistory(Request $request, string $vehicle): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $vehicleModel = FleetVehicle::query()->where('tenant_id', $tenantId)->where('id', $vehicle)->first();
        if (! $vehicleModel) {
            return ApiResponse::error('resource.not_found', 'Fleet vehicle not found.', 404);
        }

        $from = $request->query('from') ? Carbon::parse((string) $request->query('from')) : now()->subHours(24);
        $to = $request->query('to') ? Carbon::parse((string) $request->query('to')) : now();
        $limit = max(1, min(2000, (int) $request->query('limit', 500)));

        $query = FleetTelemetryLog::query()
            ->where('tenant_id', $tenantId)
            ->where('vehicle_id', $vehicleModel->id)
            ->whereBetween('recorded_at', [$from, $to])
            ->orderBy('recorded_at');

        if ($source = trim((string) $request->query('source', ''))) {
            $query->where('source', $source);
        }

        $points = $query->limit($limit)->get();

        return ApiResponse::ok([
            'vehicle_id' => (string) $vehicleModel->id,
            'vehicle_code' => (string) $vehicleModel->code,
            'from' => $from->toIso8601String(),
            'to' => $to->toIso8601String(),
            'stats' => $this->computeBreadcrumbStats($points),
            'points' => $points->map(fn (FleetTelemetryLog $p): array => $this->serializeBreadcrumb($p))->values()->all(),
        ]);
    }

    /**
     * GET /api/v1/fleet/geofences
     */
    public function indexGeofences(Request $request): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $rows = FleetGeofence::query()
            ->where('tenant_id', $tenantId)
            ->orderByDesc('created_at')
            ->get();

        return ApiResponse::ok($rows->values()->all());
    }

    /**
     * POST /api/v1/fleet/geofences
     */
    public function storeGeofence(Request $request): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $data = $request->validate([
            'store_id' => ['nullable', 'uuid'],
            'name' => ['required', 'string', 'max:120'],
            'zone_type' => ['nullable', 'string', Rule::in(FleetGeofence::ZONE_TYPES)],
            'shape' => ['required', 'string', Rule::in(FleetGeofence::SHAPES)],
            'center_lat' => ['required_if:shape,circle', 'nullable', 'numeric', 'between:-90,90'],
            'center_lng' => ['required_if:shape,circle', 'nullable', 'numeric', 'between:-180,180'],
            'radius_m' => ['required_if:shape,circle', 'nullable', 'integer', 'min:20', 'max:200000'],
            'polygon_coords' => ['required_if:shape,polygon', 'nullable', 'array', 'min:3'],
            'alert_on_enter' => ['nullable', 'boolean'],
            'alert_on_exit' => ['nullable', 'boolean'],
            'is_active' => ['nullable', 'boolean'],
            'applies_to_vehicle_ids' => ['nullable', 'array'],
            'applies_to_vehicle_ids.*' => ['uuid'],
        ]);

        $geofence = FleetGeofence::query()->create([
            'tenant_id' => $tenantId,
            'store_id' => $data['store_id'] ?? null,
            'name' => trim($data['name']),
            'zone_type' => $data['zone_type'] ?? 'delivery_zone',
            'shape' => $data['shape'],
            'center_lat' => $data['center_lat'] ?? null,
            'center_lng' => $data['center_lng'] ?? null,
            'radius_m' => $data['radius_m'] ?? null,
            'polygon_coords' => $data['polygon_coords'] ?? null,
            'alert_on_enter' => (bool) ($data['alert_on_enter'] ?? true),
            'alert_on_exit' => (bool) ($data['alert_on_exit'] ?? true),
            'is_active' => (bool) ($data['is_active'] ?? true),
            'applies_to_vehicle_ids' => $data['applies_to_vehicle_ids'] ?? null,
        ]);

        return ApiResponse::ok($geofence, 201);
    }

    /**
     * PUT /api/v1/fleet/geofences/{geofence}
     */
    public function updateGeofence(Request $request, string $geofence): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $model = FleetGeofence::query()->where('tenant_id', $tenantId)->where('id', $geofence)->first();
        if (! $model) {
            return ApiResponse::error('resource.not_found', 'Geofence not found.', 404);
        }

        $data = $request->validate([
            'store_id' => ['sometimes', 'nullable', 'uuid'],
            'name' => ['sometimes', 'string', 'max:120'],
            'zone_type' => ['sometimes', 'string', Rule::in(FleetGeofence::ZONE_TYPES)],
            'shape' => ['sometimes', 'string', Rule::in(FleetGeofence::SHAPES)],
            'center_lat' => ['sometimes', 'nullable', 'numeric', 'between:-90,90'],
            'center_lng' => ['sometimes', 'nullable', 'numeric', 'between:-180,180'],
            'radius_m' => ['sometimes', 'nullable', 'integer', 'min:20', 'max:200000'],
            'polygon_coords' => ['sometimes', 'nullable', 'array', 'min:3'],
            'alert_on_enter' => ['sometimes', 'boolean'],
            'alert_on_exit' => ['sometimes', 'boolean'],
            'is_active' => ['sometimes', 'boolean'],
            'applies_to_vehicle_ids' => ['sometimes', 'nullable', 'array'],
            'applies_to_vehicle_ids.*' => ['uuid'],
        ]);

        $model->fill($data);
        $model->save();

        return ApiResponse::ok($model);
    }

    /**
     * DELETE /api/v1/fleet/geofences/{geofence}
     */
    public function destroyGeofence(Request $request, string $geofence): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $deleted = FleetGeofence::query()->where('tenant_id', $tenantId)->where('id', $geofence)->delete();
        if (! $deleted) {
            return ApiResponse::error('resource.not_found', 'Geofence not found.', 404);
        }

        return ApiResponse::ok(['deleted' => true, 'id' => $geofence]);
    }

    /**
     * GET /api/v1/fleet/alerts
     */
    public function indexAlerts(Request $request): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $query = FleetAlert::query()
            ->where('tenant_id', $tenantId)
            ->with(['vehicle', 'device'])
            ->orderByDesc('created_at');

        if ($status = trim((string) $request->query('status', ''))) {
            $query->where('status', $status);
        }
        if ($severity = trim((string) $request->query('severity', ''))) {
            $query->where('severity', $severity);
        }
        if ($type = trim((string) $request->query('alert_type', ''))) {
            $query->where('alert_type', $type);
        }
        if ($vehicleId = trim((string) $request->query('vehicle_id', ''))) {
            if (Str::isUuid($vehicleId)) {
                $query->where('vehicle_id', $vehicleId);
            }
        }

        $limit = max(1, min(200, (int) $request->query('limit', 100)));
        $alerts = $query->limit($limit)->get()->map(fn (FleetAlert $a): array => $this->serializeAlert($a))->values()->all();

        $openCount = FleetAlert::query()->where('tenant_id', $tenantId)->where('status', 'open')->count();
        $criticalOpenCount = FleetAlert::query()->where('tenant_id', $tenantId)->where('status', 'open')->where('severity', 'critical')->count();

        return ApiResponse::ok([
            'alerts' => $alerts,
            'summary' => [
                'open' => $openCount,
                'critical_open' => $criticalOpenCount,
            ],
        ]);
    }

    /**
     * POST /api/v1/fleet/alerts/{alert}/acknowledge
     */
    public function acknowledgeAlert(Request $request, string $alert): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $request->validate([
            'note' => ['sometimes', 'nullable', 'string', 'max:250'],
        ]);

        $model = FleetAlert::query()->where('tenant_id', $tenantId)->where('id', $alert)->first();
        if (! $model) {
            return ApiResponse::error('resource.not_found', 'Fleet alert not found.', 404);
        }

        $model->status = 'acknowledged';
        $model->acknowledged_by = $request->user()?->id ? (string) $request->user()->id : null;
        $model->acknowledged_at = now();
        if ($request->filled('note')) {
            $meta = is_array($model->metadata) ? $model->metadata : [];
            $meta['acknowledge_note'] = trim((string) $request->input('note'));
            $model->metadata = $meta;
        }
        $model->save();

        return ApiResponse::ok($this->serializeAlert($model));
    }

    /**
     * POST /api/v1/fleet/alerts/{alert}/resolve
     */
    public function resolveAlert(Request $request, string $alert): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $request->validate([
            'resolution_note' => ['sometimes', 'nullable', 'string', 'max:250'],
        ]);

        $model = FleetAlert::query()->where('tenant_id', $tenantId)->where('id', $alert)->first();
        if (! $model) {
            return ApiResponse::error('resource.not_found', 'Fleet alert not found.', 404);
        }

        $model->status = 'resolved';
        if ($model->acknowledged_at === null) {
            $model->acknowledged_by = $request->user()?->id ? (string) $request->user()->id : null;
            $model->acknowledged_at = now();
        }
        $model->resolved_at = now();
        if ($request->filled('resolution_note')) {
            $meta = is_array($model->metadata) ? $model->metadata : [];
            $meta['resolution_note'] = trim((string) $request->input('resolution_note'));
            $model->metadata = $meta;
        }
        $model->save();

        return ApiResponse::ok($this->serializeAlert($model));
    }

    /**
     * @return array<string, mixed>
     */
    private function serializeDevice(FleetGpsDevice $d): array
    {
        return [
            'id' => (string) $d->id,
            'vehicle_id' => $d->vehicle_id ? (string) $d->vehicle_id : null,
            'vehicle_code' => $d->relationLoaded('vehicle') ? $d->vehicle?->code : null,
            'vehicle_name' => $d->relationLoaded('vehicle') ? $d->vehicle?->name : null,
            'imei' => (string) $d->imei,
            'serial_number' => $d->serial_number,
            'device_model' => $d->device_model,
            'sim_msisdn' => $d->sim_msisdn,
            'sim_iccid' => $d->sim_iccid,
            'provider' => (string) $d->provider,
            'auth_mode' => (string) $d->auth_mode,
            'has_ignition_sensor' => (bool) $d->has_ignition_sensor,
            'has_temp_sensor' => (bool) $d->has_temp_sensor,
            'has_fuel_sensor' => (bool) $d->has_fuel_sensor,
            'has_door_sensor' => (bool) $d->has_door_sensor,
            'has_obd2' => (bool) $d->has_obd2,
            'status' => (string) $d->status,
            'last_seen_at' => $d->last_seen_at?->toIso8601String(),
            'last_ip' => $d->last_ip,
            'last_battery_v' => $d->last_battery_v,
            'last_ext_power_v' => $d->last_ext_power_v,
            'last_gsm_signal_pct' => $d->last_gsm_signal_pct,
            'last_satellites' => $d->last_satellites,
            'firmware_version' => $d->firmware_version,
            'created_at' => $d->created_at?->toIso8601String(),
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function serializeBreadcrumb(FleetTelemetryLog $p): array
    {
        return [
            'id' => (string) $p->id,
            'lat' => (float) $p->lat,
            'lng' => (float) $p->lng,
            'speed_kmh' => (float) $p->speed_kmh,
            'heading_deg' => $p->heading_deg !== null ? (float) $p->heading_deg : null,
            'source' => (string) ($p->source ?? 'driver_app'),
            'device_id' => $p->device_id ? (string) $p->device_id : null,
            'ignition_on' => $p->ignition_on,
            'temp_c' => $p->temp_c,
            'door_open' => $p->door_open,
            'odometer_km' => $p->odometer_km,
            'battery_v' => $p->battery_v,
            'satellites' => $p->satellites,
            'gsm_signal_pct' => $p->gsm_signal_pct,
            'event_code' => $p->event_code,
            'recorded_at' => $p->recorded_at?->toIso8601String(),
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function serializeAlert(FleetAlert $a): array
    {
        return [
            'id' => (string) $a->id,
            'vehicle_id' => (string) $a->vehicle_id,
            'vehicle_code' => $a->relationLoaded('vehicle') ? $a->vehicle?->code : null,
            'vehicle_name' => $a->relationLoaded('vehicle') ? $a->vehicle?->name : null,
            'device_id' => $a->device_id ? (string) $a->device_id : null,
            'trip_id' => $a->trip_id ? (string) $a->trip_id : null,
            'driver_id' => $a->driver_id ? (string) $a->driver_id : null,
            'alert_type' => (string) $a->alert_type,
            'severity' => (string) $a->severity,
            'title' => (string) $a->title,
            'message' => $a->message,
            'lat' => $a->lat,
            'lng' => $a->lng,
            'metric_value' => $a->metric_value,
            'threshold_value' => $a->threshold_value,
            'status' => (string) $a->status,
            'acknowledged_by' => $a->acknowledged_by ? (string) $a->acknowledged_by : null,
            'acknowledged_at' => $a->acknowledged_at?->toIso8601String(),
            'resolved_at' => $a->resolved_at?->toIso8601String(),
            'metadata' => $a->metadata,
            'created_at' => $a->created_at?->toIso8601String(),
        ];
    }

    /**
     * @param  Collection<int, FleetTelemetryLog>  $points
     * @return array<string, mixed>
     */
    private function computeBreadcrumbStats($points): array
    {
        $totalDistanceKm = 0.0;
        $maxSpeed = 0.0;
        $speedSum = 0.0;
        $temps = [];
        $prev = null;

        foreach ($points as $pt) {
            $spd = (float) $pt->speed_kmh;
            if ($spd > $maxSpeed) {
                $maxSpeed = $spd;
            }
            $speedSum += $spd;
            if ($pt->temp_c !== null) {
                $temps[] = (float) $pt->temp_c;
            }
            if ($prev !== null) {
                $totalDistanceKm += FleetGoogleMapsService::haversineKm(
                    (float) $prev->lat,
                    (float) $prev->lng,
                    (float) $pt->lat,
                    (float) $pt->lng
                );
            }
            $prev = $pt;
        }

        $count = $points->count();

        return [
            'point_count' => $count,
            'distance_km' => round($totalDistanceKm, 2),
            'max_speed_kmh' => round($maxSpeed, 2),
            'avg_speed_kmh' => $count > 0 ? round($speedSum / $count, 2) : 0.0,
            'min_temp_c' => $temps !== [] ? round(min($temps), 2) : null,
            'max_temp_c' => $temps !== [] ? round(max($temps), 2) : null,
        ];
    }

    private function tenantId(Request $request): ?string
    {
        $raw = $request->hasSession() ? (string) ($request->session()->get('tenant_id') ?? '') : '';
        if ($raw === '') {
            $raw = (string) ($request->attributes->get('token_tenant_id') ?? '');
        }

        return $raw !== '' ? $raw : null;
    }
}
