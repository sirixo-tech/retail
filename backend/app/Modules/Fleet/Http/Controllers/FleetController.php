<?php

declare(strict_types=1);

namespace App\Modules\Fleet\Http\Controllers;

use App\Modules\Fleet\Models\FleetTrip;
use App\Modules\Fleet\Models\FleetTripStop;
use App\Modules\Fleet\Models\FleetVehicle;
use App\Modules\Fleet\Services\FleetGoogleMapsService;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Inventory\Actions\ReceivePurchase;
use App\Modules\Notifications\StoreOrderNotifier;
use App\Modules\Orders\Actions\PlaceOrder;
use App\Modules\Tenancy\Models\Store;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\PlatformConfig;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class FleetController
{
    private const DEFAULT_CENTER_LAT = 12.9716;

    private const DEFAULT_CENTER_LNG = 77.5946;

    private const VEHICLE_TYPE_LABELS = [
        'two_wheeler' => 'Two Wheeler',
        'ev_three_wheeler' => 'EV 3-Wheeler',
        'cargo_van' => 'Cargo Van',
        'mini_truck' => 'Mini Truck',
        'box_truck' => 'Box Truck',
        'heavy_truck' => 'Heavy Truck',
        'reefer_truck' => 'Reefer Truck',
    ];

    private const VEHICLE_TYPE_COLORS = [
        'two_wheeler' => '#0284C7',
        'ev_three_wheeler' => '#059669',
        'cargo_van' => '#2563EB',
        'mini_truck' => '#D97706',
        'box_truck' => '#6D28D9',
        'heavy_truck' => '#DC2626',
        'reefer_truck' => '#0891B2',
    ];

    private const TRIP_KIND_LABELS = [
        'customer_delivery' => 'Customer Delivery',
        'branch_replenishment' => 'Branch Replenishment',
        'mixed' => 'Mixed Multi-Stop',
    ];

    private const DISPATCHABLE_ORDER_STATUSES = [
        'placed',
        'confirmed',
        'accepted',
        'packing',
        'ready',
    ];

    private const DISPATCHABLE_TRANSFER_STATUSES = [
        'approved',
        'dispatched',
        'in_transit',
    ];

    public function __construct(
        private readonly FleetGoogleMapsService $mapsService,
    ) {}

    /**
     * GET /api/v1/fleet/dispatch
     */
    public function dispatch(Request $request): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $stores = $this->tenantStores($tenantId);
        $defaultStore = $stores->first();
        $timezone = (string) ($defaultStore->timezone ?? 'Asia/Kolkata');
        if ($timezone === '') {
            $timezone = 'Asia/Kolkata';
        }

        $vehicles = FleetVehicle::query()
            ->where('tenant_id', $tenantId)
            ->orderBy('code')
            ->get();

        $activeTrips = FleetTrip::query()
            ->where('tenant_id', $tenantId)
            ->whereIn('status', FleetTrip::ACTIVE_STATUSES)
            ->with(['stops' => fn ($q) => $q->orderBy('sequence')])
            ->orderByDesc('created_at')
            ->get();

        $activeTripByVehicle = $activeTrips->unique('vehicle_id')->keyBy('vehicle_id');
        $lookup = $this->buildLookupContext($tenantId, $stores, $vehicles, $activeTrips);

        $statusPriority = [
            'delayed' => 0,
            'in_transit' => 1,
            'idle' => 2,
            'maintenance' => 3,
            'inactive' => 4,
        ];

        $vehicleDtos = $vehicles
            ->sortBy(fn (FleetVehicle $v): string => ($statusPriority[$v->status] ?? 9).'_'.strtolower((string) $v->code))
            ->values()
            ->map(fn (FleetVehicle $v): array => $this->serializeVehicle(
                $v,
                $activeTripByVehicle->get($v->id),
                $lookup,
            ))
            ->all();

        $dispatchable = $this->fetchDispatchableBreakdown($tenantId, $stores);

        $cities = $stores
            ->map(fn (object $s): string => trim((string) ($s->city ?? '')))
            ->filter(fn (string $c): bool => $c !== '')
            ->unique()
            ->values();

        $regionLabel = $cities->isNotEmpty()
            ? $cities->take(3)->implode(' · ')
            : ((string) ($defaultStore->name ?? 'Regional Fleet Dispatch'));

        $center = $this->resolveDispatchCenter($stores, $vehicles);

        return ApiResponse::ok([
            'region_label' => $regionLabel,
            'center' => $center,
            'server_time_iso' => now()->setTimezone($timezone)->toIso8601String(),
            'timezone' => $timezone,
            'google_maps_api_key' => PlatformConfig::mapsKey(),
            'summary' => [
                'all' => $vehicles->count(),
                'in_transit' => $vehicles->where('status', 'in_transit')->count(),
                'delayed' => $vehicles->where('status', 'delayed')->count(),
                'idle' => $vehicles->where('status', 'idle')->count(),
                'maintenance' => $vehicles->where('status', 'maintenance')->count(),
                'unassigned_orders_count' => count($dispatchable['orders']),
                'pending_transfers_count' => count($dispatchable['transfers']),
            ],
            'vehicles' => $vehicleDtos,
        ]);
    }

    /**
     * GET /api/v1/fleet/vehicles
     */
    public function vehicles(Request $request): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $query = FleetVehicle::query()->where('tenant_id', $tenantId);

        if ($status = trim((string) $request->query('status', ''))) {
            $statuses = array_values(array_filter(array_map('trim', explode(',', $status))));
            if ($statuses !== []) {
                $query->whereIn('status', $statuses);
            }
        }
        if ($vehicleType = trim((string) $request->query('vehicle_type', ''))) {
            $query->where('vehicle_type', $vehicleType);
        }
        if ($homeStoreId = trim((string) $request->query('home_store_id', ''))) {
            if (Str::isUuid($homeStoreId)) {
                $query->where('home_store_id', $homeStoreId);
            }
        }
        if ($q = trim((string) $request->query('q', ''))) {
            $like = '%'.strtolower($q).'%';
            $query->where(function ($sub) use ($like): void {
                $sub->whereRaw('LOWER(code) LIKE ?', [$like])
                    ->orWhereRaw('LOWER(name) LIKE ?', [$like])
                    ->orWhereRaw('LOWER(COALESCE(registration_number, \'\')) LIKE ?', [$like]);
            });
        }

        $vehicles = $query->orderBy('code')->get();
        $stores = $this->tenantStores($tenantId);
        $activeTrips = FleetTrip::query()
            ->where('tenant_id', $tenantId)
            ->whereIn('status', FleetTrip::ACTIVE_STATUSES)
            ->whereIn('vehicle_id', $vehicles->pluck('id'))
            ->with(['stops' => fn ($q) => $q->orderBy('sequence')])
            ->orderByDesc('created_at')
            ->get();

        $activeTripByVehicle = $activeTrips->unique('vehicle_id')->keyBy('vehicle_id');
        $lookup = $this->buildLookupContext($tenantId, $stores, $vehicles, $activeTrips);

        $dtos = $vehicles
            ->map(fn (FleetVehicle $v): array => $this->serializeVehicle(
                $v,
                $activeTripByVehicle->get($v->id),
                $lookup,
            ))
            ->values()
            ->all();

        return ApiResponse::ok($dtos);
    }

    /**
     * POST /api/v1/fleet/vehicles
     */
    public function storeVehicle(Request $request): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $data = $request->validate([
            'code' => ['required', 'string', 'max:32'],
            'name' => ['required', 'string', 'max:120'],
            'vehicle_type' => ['nullable', 'string', Rule::in(FleetVehicle::VEHICLE_TYPES)],
            'color_hex' => ['nullable', 'string', 'max:16', 'regex:/^#[0-9A-Fa-f]{3,8}$/'],
            'max_load_kg' => ['nullable', 'numeric', 'min:1', 'max:100000'],
            'fuel_type' => ['nullable', 'string', Rule::in(FleetVehicle::FUEL_TYPES)],
            'fuel_level_pct' => ['nullable', 'integer', 'min:0', 'max:100'],
            'home_store_id' => ['nullable', 'uuid'],
            'assigned_driver_id' => ['nullable', 'uuid'],
            'status' => ['nullable', 'string', Rule::in(FleetVehicle::STATUSES)],
            'registration_number' => ['nullable', 'string', 'max:40'],
            'insurance_expires_on' => ['nullable', 'date'],
            'rc_number' => ['nullable', 'string', 'max:64'],
            'notes' => ['nullable', 'string', 'max:2000'],
            'last_lat' => ['nullable', 'numeric', 'between:-90,90'],
            'last_lng' => ['nullable', 'numeric', 'between:-180,180'],
            'is_cold_chain' => ['nullable', 'boolean'],
            'target_temp_min_c' => ['nullable', 'numeric', 'between:-50,50'],
            'target_temp_max_c' => ['nullable', 'numeric', 'between:-50,50'],
            'speed_limit_kmh' => ['nullable', 'integer', 'min:10', 'max:200'],
            'telemetry_priority' => ['nullable', 'string', Rule::in(FleetVehicle::TELEMETRY_PRIORITIES)],
        ]);

        $code = strtoupper(trim($data['code']));
        if ($code === '') {
            throw ValidationException::withMessages(['code' => ['Vehicle code is required.']]);
        }

        $duplicateExists = FleetVehicle::query()
            ->where('tenant_id', $tenantId)
            ->whereRaw('LOWER(code) = ?', [strtolower($code)])
            ->exists();
        if ($duplicateExists) {
            throw ValidationException::withMessages(['code' => ['A vehicle with this code already exists in your fleet.']]);
        }

        $homeStore = null;
        if (! empty($data['home_store_id'])) {
            $homeStore = $this->findTenantStore($tenantId, (string) $data['home_store_id']);
            if (! $homeStore) {
                throw ValidationException::withMessages(['home_store_id' => ['Selected home store was not found in this workspace.']]);
            }
        }

        $driverId = ! empty($data['assigned_driver_id']) ? (string) $data['assigned_driver_id'] : null;
        if ($driverId !== null && ! $this->findActiveDriverProfile($tenantId, $driverId)) {
            throw ValidationException::withMessages(['assigned_driver_id' => ['Selected driver must be an active staff profile in this workspace.']]);
        }

        $vehicleType = (string) ($data['vehicle_type'] ?? 'box_truck');
        $colorHex = ! empty($data['color_hex'])
            ? strtoupper(trim((string) $data['color_hex']))
            : (self::VEHICLE_TYPE_COLORS[$vehicleType] ?? '#6D28D9');

        $lastLat = array_key_exists('last_lat', $data) && $data['last_lat'] !== null ? (float) $data['last_lat'] : null;
        $lastLng = array_key_exists('last_lng', $data) && $data['last_lng'] !== null ? (float) $data['last_lng'] : null;

        if (($lastLat === null || $lastLng === null) && $homeStore !== null) {
            $storeMeta = $this->extractStoreMeta($homeStore);
            if ($storeMeta['lat'] !== null && $storeMeta['lng'] !== null) {
                $lastLat = $storeMeta['lat'];
                $lastLng = $storeMeta['lng'];
            }
        }

        /** @var FleetVehicle $vehicle */
        $vehicle = DB::transaction(function () use (
            $tenantId,
            $code,
            $data,
            $vehicleType,
            $colorHex,
            $driverId,
            $lastLat,
            $lastLng
        ): FleetVehicle {
            // Free unique index slot if a previously soft-deleted vehicle held the same code
            $trashed = FleetVehicle::onlyTrashed()
                ->where('tenant_id', $tenantId)
                ->whereRaw('LOWER(code) = ?', [strtolower($code)])
                ->first();
            if ($trashed) {
                $suffix = '-D'.substr(str_replace('-', '', (string) $trashed->id), 0, 6);
                $trashed->code = substr((string) $trashed->code, 0, 32 - strlen($suffix)).$suffix;
                $trashed->save();
            }

            if ($driverId !== null) {
                FleetVehicle::query()
                    ->where('tenant_id', $tenantId)
                    ->where('assigned_driver_id', $driverId)
                    ->update(['assigned_driver_id' => null, 'updated_at' => now()]);
            }

            return FleetVehicle::query()->create([
                'tenant_id' => $tenantId,
                'home_store_id' => $data['home_store_id'] ?? null,
                'code' => $code,
                'registration_number' => ! empty($data['registration_number']) ? strtoupper(trim((string) $data['registration_number'])) : null,
                'name' => trim((string) $data['name']),
                'vehicle_type' => $vehicleType,
                'color_hex' => $colorHex,
                'max_load_kg' => isset($data['max_load_kg']) ? round((float) $data['max_load_kg'], 2) : 1000.0,
                'fuel_type' => (string) ($data['fuel_type'] ?? 'diesel'),
                'fuel_level_pct' => isset($data['fuel_level_pct']) ? (int) $data['fuel_level_pct'] : 100,
                'assigned_driver_id' => $driverId,
                'status' => (string) ($data['status'] ?? 'idle'),
                'last_lat' => $lastLat,
                'last_lng' => $lastLng,
                'last_heading_deg' => null,
                'last_speed_kmh' => 0.0,
                'last_telemetry_at' => null,
                'last_telemetry_source' => 'none',
                'is_cold_chain' => (bool) ($data['is_cold_chain'] ?? ($vehicleType === 'reefer_truck')),
                'target_temp_min_c' => array_key_exists('target_temp_min_c', $data) ? $data['target_temp_min_c'] : null,
                'target_temp_max_c' => array_key_exists('target_temp_max_c', $data) ? $data['target_temp_max_c'] : null,
                'speed_limit_kmh' => array_key_exists('speed_limit_kmh', $data) ? $data['speed_limit_kmh'] : null,
                'telemetry_priority' => (string) ($data['telemetry_priority'] ?? 'hardware_primary'),
                'insurance_expires_on' => $data['insurance_expires_on'] ?? null,
                'rc_number' => ! empty($data['rc_number']) ? strtoupper(trim((string) $data['rc_number'])) : null,
                'notes' => isset($data['notes']) && trim((string) $data['notes']) !== '' ? trim((string) $data['notes']) : null,
            ]);
        });

        AuditLog::write($tenantId, $request->user()?->id, 'fleet.vehicle_created', (string) $vehicle->id, [
            'code' => $vehicle->code,
            'name' => $vehicle->name,
            'vehicle_type' => $vehicle->vehicle_type,
        ]);

        $stores = $this->tenantStores($tenantId);
        $lookup = $this->buildLookupContext($tenantId, $stores, collect([$vehicle]), collect());

        return ApiResponse::ok($this->serializeVehicle($vehicle, null, $lookup), 201);
    }

    /**
     * PUT /api/v1/fleet/vehicles/{vehicle}
     */
    public function updateVehicle(Request $request, string $vehicle): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $model = FleetVehicle::query()
            ->where('tenant_id', $tenantId)
            ->where('id', $vehicle)
            ->first();

        if (! $model) {
            return ApiResponse::error('resource.not_found', 'Fleet vehicle not found.', 404);
        }

        $data = $request->validate([
            'code' => ['sometimes', 'string', 'max:32'],
            'name' => ['sometimes', 'string', 'max:120'],
            'vehicle_type' => ['sometimes', 'string', Rule::in(FleetVehicle::VEHICLE_TYPES)],
            'color_hex' => ['sometimes', 'nullable', 'string', 'max:16', 'regex:/^#[0-9A-Fa-f]{3,8}$/'],
            'max_load_kg' => ['sometimes', 'numeric', 'min:1', 'max:100000'],
            'fuel_type' => ['sometimes', 'string', Rule::in(FleetVehicle::FUEL_TYPES)],
            'fuel_level_pct' => ['sometimes', 'nullable', 'integer', 'min:0', 'max:100'],
            'home_store_id' => ['sometimes', 'nullable', 'uuid'],
            'assigned_driver_id' => ['sometimes', 'nullable', 'uuid'],
            'status' => ['sometimes', 'string', Rule::in(FleetVehicle::STATUSES)],
            'registration_number' => ['sometimes', 'nullable', 'string', 'max:40'],
            'insurance_expires_on' => ['sometimes', 'nullable', 'date'],
            'rc_number' => ['sometimes', 'nullable', 'string', 'max:64'],
            'notes' => ['sometimes', 'nullable', 'string', 'max:2000'],
            'last_lat' => ['sometimes', 'nullable', 'numeric', 'between:-90,90'],
            'last_lng' => ['sometimes', 'nullable', 'numeric', 'between:-180,180'],
            'is_cold_chain' => ['sometimes', 'boolean'],
            'target_temp_min_c' => ['sometimes', 'nullable', 'numeric', 'between:-50,50'],
            'target_temp_max_c' => ['sometimes', 'nullable', 'numeric', 'between:-50,50'],
            'speed_limit_kmh' => ['sometimes', 'nullable', 'integer', 'min:10', 'max:200'],
            'telemetry_priority' => ['sometimes', 'string', Rule::in(FleetVehicle::TELEMETRY_PRIORITIES)],
        ]);

        if (array_key_exists('code', $data)) {
            $newCode = strtoupper(trim((string) $data['code']));
            if ($newCode === '') {
                throw ValidationException::withMessages(['code' => ['Vehicle code cannot be empty.']]);
            }
            $duplicate = FleetVehicle::query()
                ->where('tenant_id', $tenantId)
                ->where('id', '!=', $model->id)
                ->whereRaw('LOWER(code) = ?', [strtolower($newCode)])
                ->exists();
            if ($duplicate) {
                throw ValidationException::withMessages(['code' => ['A vehicle with this code already exists in your fleet.']]);
            }
            $data['code'] = $newCode;
        }

        $homeStore = null;
        if (array_key_exists('home_store_id', $data) && $data['home_store_id'] !== null) {
            $homeStore = $this->findTenantStore($tenantId, (string) $data['home_store_id']);
            if (! $homeStore) {
                throw ValidationException::withMessages(['home_store_id' => ['Selected home store was not found in this workspace.']]);
            }
        }

        if (array_key_exists('assigned_driver_id', $data) && $data['assigned_driver_id'] !== null) {
            if (! $this->findActiveDriverProfile($tenantId, (string) $data['assigned_driver_id'])) {
                throw ValidationException::withMessages(['assigned_driver_id' => ['Selected driver must be an active staff profile in this workspace.']]);
            }
        }

        DB::transaction(function () use ($tenantId, $model, $data, $homeStore): void {
            if (array_key_exists('code', $data)) {
                $trashed = FleetVehicle::onlyTrashed()
                    ->where('tenant_id', $tenantId)
                    ->whereRaw('LOWER(code) = ?', [strtolower((string) $data['code'])])
                    ->first();
                if ($trashed) {
                    $suffix = '-D'.substr(str_replace('-', '', (string) $trashed->id), 0, 6);
                    $trashed->code = substr((string) $trashed->code, 0, 32 - strlen($suffix)).$suffix;
                    $trashed->save();
                }
                $model->code = (string) $data['code'];
            }

            if (array_key_exists('name', $data)) {
                $model->name = trim((string) $data['name']);
            }
            if (array_key_exists('vehicle_type', $data)) {
                $model->vehicle_type = (string) $data['vehicle_type'];
            }
            if (array_key_exists('color_hex', $data) && ! empty($data['color_hex'])) {
                $model->color_hex = strtoupper(trim((string) $data['color_hex']));
            }
            if (array_key_exists('max_load_kg', $data)) {
                $model->max_load_kg = round((float) $data['max_load_kg'], 2);
            }
            if (array_key_exists('fuel_type', $data)) {
                $model->fuel_type = (string) $data['fuel_type'];
            }
            if (array_key_exists('fuel_level_pct', $data) && $data['fuel_level_pct'] !== null) {
                $model->fuel_level_pct = (int) $data['fuel_level_pct'];
            }
            if (array_key_exists('home_store_id', $data)) {
                $model->home_store_id = $data['home_store_id'];
                if ($homeStore !== null && ($model->last_lat === null || $model->last_lng === null)) {
                    $meta = $this->extractStoreMeta($homeStore);
                    if ($meta['lat'] !== null && $meta['lng'] !== null) {
                        $model->last_lat = $meta['lat'];
                        $model->last_lng = $meta['lng'];
                    }
                }
            }
            if (array_key_exists('assigned_driver_id', $data)) {
                $newDriverId = $data['assigned_driver_id'] !== null ? (string) $data['assigned_driver_id'] : null;
                if ($newDriverId !== null) {
                    FleetVehicle::query()
                        ->where('tenant_id', $tenantId)
                        ->where('id', '!=', $model->id)
                        ->where('assigned_driver_id', $newDriverId)
                        ->update(['assigned_driver_id' => null, 'updated_at' => now()]);
                }
                $model->assigned_driver_id = $newDriverId;
            }
            if (array_key_exists('status', $data)) {
                $model->status = (string) $data['status'];
            }
            if (array_key_exists('registration_number', $data)) {
                $model->registration_number = ! empty($data['registration_number']) ? strtoupper(trim((string) $data['registration_number'])) : null;
            }
            if (array_key_exists('insurance_expires_on', $data)) {
                $model->insurance_expires_on = $data['insurance_expires_on'];
            }
            if (array_key_exists('rc_number', $data)) {
                $model->rc_number = ! empty($data['rc_number']) ? strtoupper(trim((string) $data['rc_number'])) : null;
            }
            if (array_key_exists('notes', $data)) {
                $model->notes = isset($data['notes']) && trim((string) $data['notes']) !== '' ? trim((string) $data['notes']) : null;
            }
            if (array_key_exists('last_lat', $data)) {
                $model->last_lat = $data['last_lat'] !== null ? (float) $data['last_lat'] : null;
            }
            if (array_key_exists('last_lng', $data)) {
                $model->last_lng = $data['last_lng'] !== null ? (float) $data['last_lng'] : null;
            }
            if (array_key_exists('is_cold_chain', $data)) {
                $model->is_cold_chain = (bool) $data['is_cold_chain'];
            }
            if (array_key_exists('target_temp_min_c', $data)) {
                $model->target_temp_min_c = $data['target_temp_min_c'] !== null ? (float) $data['target_temp_min_c'] : null;
            }
            if (array_key_exists('target_temp_max_c', $data)) {
                $model->target_temp_max_c = $data['target_temp_max_c'] !== null ? (float) $data['target_temp_max_c'] : null;
            }
            if (array_key_exists('speed_limit_kmh', $data)) {
                $model->speed_limit_kmh = $data['speed_limit_kmh'] !== null ? (int) $data['speed_limit_kmh'] : null;
            }
            if (array_key_exists('telemetry_priority', $data)) {
                $model->telemetry_priority = (string) $data['telemetry_priority'];
            }

            $model->save();
        });

        $model->refresh();

        AuditLog::write($tenantId, $request->user()?->id, 'fleet.vehicle_updated', (string) $model->id, [
            'code' => $model->code,
            'status' => $model->status,
        ]);

        $activeTrip = FleetTrip::query()
            ->where('tenant_id', $tenantId)
            ->where('vehicle_id', $model->id)
            ->whereIn('status', FleetTrip::ACTIVE_STATUSES)
            ->with(['stops' => fn ($q) => $q->orderBy('sequence')])
            ->latest('created_at')
            ->first();

        $stores = $this->tenantStores($tenantId);
        $lookup = $this->buildLookupContext(
            $tenantId,
            $stores,
            collect([$model]),
            $activeTrip ? collect([$activeTrip]) : collect(),
        );

        return ApiResponse::ok($this->serializeVehicle($model, $activeTrip, $lookup));
    }

    /**
     * DELETE /api/v1/fleet/vehicles/{vehicle}
     */
    public function destroyVehicle(Request $request, string $vehicle): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $model = FleetVehicle::query()
            ->where('tenant_id', $tenantId)
            ->where('id', $vehicle)
            ->first();

        if (! $model) {
            return ApiResponse::error('resource.not_found', 'Fleet vehicle not found.', 404);
        }

        $vehicleId = (string) $model->id;
        $vehicleCode = (string) $model->code;

        $activeTrip = DB::transaction(function () use ($tenantId, $model): ?FleetTrip {
            $locked = FleetVehicle::query()
                ->where('tenant_id', $tenantId)
                ->where('id', $model->id)
                ->lockForUpdate()
                ->first();

            if (! $locked) {
                return null;
            }

            // B-HIGH-33: Reject deletion while vehicle is assigned to any planned or in-transit trip
            $blockingTrip = FleetTrip::query()
                ->where('tenant_id', $tenantId)
                ->where('vehicle_id', $locked->id)
                ->whereIn('status', ['planned', 'in_transit'])
                ->lockForUpdate()
                ->first();

            if ($blockingTrip) {
                return $blockingTrip;
            }

            $locked->assigned_driver_id = null;
            $locked->status = 'inactive';
            $locked->save();
            $locked->delete();

            return null;
        });

        if ($activeTrip) {
            return ApiResponse::error(
                'conflict.vehicle_on_active_trip',
                'Cannot delete a vehicle while it is assigned to an active (planned or in-transit) trip.',
                409,
                [
                    'trip_id' => (string) $activeTrip->id,
                    'trip_number' => (string) ($activeTrip->trip_number ?? ''),
                    'trip_status' => (string) $activeTrip->status,
                ],
            );
        }

        AuditLog::write($tenantId, $request->user()?->id, 'fleet.vehicle_deleted', $vehicleId, [
            'code' => $vehicleCode,
        ]);

        return ApiResponse::ok([
            'deleted' => true,
            'id' => $vehicleId,
        ]);
    }

    /**
     * GET /api/v1/fleet/dispatchable-items
     */
    public function dispatchableItems(Request $request): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $stores = $this->tenantStores($tenantId);
        $breakdown = $this->fetchDispatchableBreakdown($tenantId, $stores);

        $items = array_merge($breakdown['orders'], $breakdown['transfers']);
        usort($items, static fn (array $a, array $b): int => strcmp((string) ($b['created_at'] ?? ''), (string) ($a['created_at'] ?? '')));

        return ApiResponse::ok(array_values($items));
    }

    /**
     * GET /api/v1/fleet/trips
     */
    public function trips(Request $request): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $query = FleetTrip::query()
            ->where('tenant_id', $tenantId)
            ->with([
                'vehicle',
                'originStore',
                'stops' => fn ($q) => $q->orderBy('sequence'),
            ]);

        if ($status = trim((string) $request->query('status', ''))) {
            if ($status === 'active') {
                $query->whereIn('status', FleetTrip::ACTIVE_STATUSES);
            } else {
                $statuses = array_values(array_filter(array_map('trim', explode(',', $status))));
                if ($statuses !== []) {
                    $query->whereIn('status', $statuses);
                }
            }
        }
        if ($vehicleId = trim((string) $request->query('vehicle_id', ''))) {
            if (Str::isUuid($vehicleId)) {
                $query->where('vehicle_id', $vehicleId);
            }
        }
        if ($driverId = trim((string) $request->query('driver_id', ''))) {
            if (Str::isUuid($driverId)) {
                $query->where('driver_id', $driverId);
            }
        }
        if ($tripKind = trim((string) $request->query('trip_kind', ''))) {
            $query->where('trip_kind', $tripKind);
        }

        $trips = $query->orderByDesc('created_at')->limit(150)->get();
        $stores = $this->tenantStores($tenantId);
        $vehicles = $trips->pluck('vehicle')->filter()->unique('id')->values();
        $lookup = $this->buildLookupContext($tenantId, $stores, $vehicles, $trips);

        $dtos = $trips->map(fn (FleetTrip $t): array => $this->serializeTrip($t, $lookup));

        if ($q = strtolower(trim((string) $request->query('q', '')))) {
            $dtos = $dtos->filter(function (array $dto) use ($q): bool {
                $haystack = strtolower(implode(' ', array_filter([
                    $dto['trip_number'],
                    $dto['vehicle_code'] ?? '',
                    $dto['vehicle_name'] ?? '',
                    $dto['driver_name'] ?? '',
                    $dto['origin_store_name'] ?? '',
                    $dto['notes'] ?? '',
                ])));
                if (str_contains($haystack, $q)) {
                    return true;
                }
                foreach ($dto['stops'] as $stop) {
                    if (str_contains(strtolower((string) ($stop['label'] ?? '')), $q)
                        || str_contains(strtolower((string) ($stop['order_number'] ?? '')), $q)
                        || str_contains(strtolower((string) ($stop['transfer_number'] ?? '')), $q)) {
                        return true;
                    }
                }

                return false;
            });
        }

        return ApiResponse::ok($dtos->values()->all());
    }

    /**
     * POST /api/v1/fleet/trips
     */
    public function storeTrip(Request $request): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $data = $request->validate([
            'vehicle_id' => ['required', 'uuid'],
            'driver_id' => ['nullable', 'uuid'],
            'origin_store_id' => ['nullable', 'uuid'],
            'trip_kind' => ['nullable', 'string', Rule::in(FleetTrip::TRIP_KINDS)],
            'optimize_route' => ['nullable', 'boolean'],
            'include_hub_pickup' => ['nullable', 'boolean'],
            'start_now' => ['nullable', 'boolean'],
            'planned_start_at' => ['nullable', 'date'],
            'notes' => ['nullable', 'string', 'max:2000'],
            'order_ids' => ['nullable', 'array', 'max:50'],
            'order_ids.*' => ['uuid'],
            'transfer_ids' => ['nullable', 'array', 'max:50'],
            'transfer_ids.*' => ['uuid'],
            'stops' => ['nullable', 'array', 'max:50'],
            'stops.*.label' => ['required', 'string', 'max:160'],
            'stops.*.address' => ['nullable', 'string', 'max:320'],
            'stops.*.lat' => ['nullable', 'numeric', 'between:-90,90'],
            'stops.*.lng' => ['nullable', 'numeric', 'between:-180,180'],
            'stops.*.load_kg' => ['nullable', 'numeric', 'min:0', 'max:100000'],
            'stops.*.stop_type' => ['nullable', 'string', Rule::in(FleetTripStop::STOP_TYPES)],
            'stops.*.store_id' => ['nullable', 'uuid'],
        ]);

        $vehicle = FleetVehicle::query()
            ->where('tenant_id', $tenantId)
            ->where('id', (string) $data['vehicle_id'])
            ->first();
        if (! $vehicle) {
            throw ValidationException::withMessages(['vehicle_id' => ['Selected vehicle was not found in your fleet.']]);
        }

        $driverId = array_key_exists('driver_id', $data) && $data['driver_id'] !== null
            ? (string) $data['driver_id']
            : ($vehicle->assigned_driver_id ? (string) $vehicle->assigned_driver_id : null);

        $driverRow = null;
        if ($driverId !== null) {
            $driverRow = $this->findActiveDriverProfile($tenantId, $driverId);
            if (! $driverRow) {
                throw ValidationException::withMessages(['driver_id' => ['Selected driver must be an active staff profile in this workspace.']]);
            }
        }

        $stores = $this->tenantStores($tenantId);
        $storesById = $stores->keyBy('id');

        $originStoreId = ! empty($data['origin_store_id'])
            ? (string) $data['origin_store_id']
            : ($vehicle->home_store_id ? (string) $vehicle->home_store_id : ($stores->first()?->id ? (string) $stores->first()->id : null));

        $originStore = $originStoreId ? $storesById->get($originStoreId) : null;
        if (! empty($data['origin_store_id']) && ! $originStore) {
            throw ValidationException::withMessages(['origin_store_id' => ['Selected origin store was not found in this workspace.']]);
        }

        $orderIds = array_values(array_unique(array_map('strval', $data['order_ids'] ?? [])));
        $transferIds = array_values(array_unique(array_map('strval', $data['transfer_ids'] ?? [])));
        $customStopsInput = is_array($data['stops'] ?? null) ? $data['stops'] : [];

        if ($orderIds === [] && $transferIds === [] && $customStopsInput === []) {
            throw ValidationException::withMessages(['stops' => ['Select at least one order, branch transfer, or custom stop to create a trip.']]);
        }

        $candidateStops = [];

        if ($orderIds !== []) {
            $orders = DB::table('orders')
                ->where('tenant_id', $tenantId)
                ->whereIn('id', $orderIds)
                ->get()
                ->keyBy('id');
            if ($orders->count() !== count($orderIds)) {
                throw ValidationException::withMessages(['order_ids' => ['One or more selected orders do not belong to this workspace.']]);
            }

            $orderLoads = $this->estimateOrderLoads($orderIds);
            foreach ($orderIds as $oid) {
                $order = $orders->get($oid);
                $loc = $this->extractOrderLocation($order, $storesById);
                $orderNumber = (string) ($order->number ?: substr($oid, 0, 8));
                $customerName = trim((string) ($order->customer_name ?: 'Customer'));
                $candidateStops[] = [
                    'stop_type' => 'customer_order',
                    'order_id' => $oid,
                    'stock_transfer_id' => null,
                    'store_id' => $order->store_id ? (string) $order->store_id : null,
                    'label' => "{$customerName} · {$orderNumber}",
                    'address' => $loc['address'],
                    'lat' => $loc['lat'],
                    'lng' => $loc['lng'],
                    'load_kg' => $orderLoads[$oid] ?? 2.5,
                ];
            }
        }

        if ($transferIds !== []) {
            $transfers = DB::table('stock_transfers')
                ->where('tenant_id', $tenantId)
                ->whereIn('id', $transferIds)
                ->get()
                ->keyBy('id');
            if ($transfers->count() !== count($transferIds)) {
                throw ValidationException::withMessages(['transfer_ids' => ['One or more selected stock transfers do not belong to this workspace.']]);
            }

            $transferLoads = $this->estimateTransferLoads($transferIds);
            foreach ($transferIds as $tid) {
                $transfer = $transfers->get($tid);
                $toStore = $transfer->to_store_id ? $storesById->get((string) $transfer->to_store_id) : null;
                $meta = $this->extractStoreMeta($toStore);
                $transferNumber = (string) ($transfer->transfer_number ?: 'TRF-'.strtoupper(substr($tid, 0, 8)));
                $candidateStops[] = [
                    'stop_type' => 'branch_transfer',
                    'order_id' => null,
                    'stock_transfer_id' => $tid,
                    'store_id' => $transfer->to_store_id ? (string) $transfer->to_store_id : null,
                    'label' => ($meta['name'] ?: 'Destination Branch')." · {$transferNumber}",
                    'address' => $meta['address'],
                    'lat' => $meta['lat'],
                    'lng' => $meta['lng'],
                    'load_kg' => $transferLoads[$tid] ?? 25.0,
                ];
            }
        }

        foreach ($customStopsInput as $cStop) {
            if (! empty($cStop['store_id']) && ! $storesById->has((string) $cStop['store_id'])) {
                throw ValidationException::withMessages(['stops' => ['Custom stop references a store outside this workspace.']]);
            }
            $candidateStops[] = [
                'stop_type' => (string) ($cStop['stop_type'] ?? 'customer_order'),
                'order_id' => null,
                'stock_transfer_id' => null,
                'store_id' => ! empty($cStop['store_id']) ? (string) $cStop['store_id'] : null,
                'label' => trim((string) $cStop['label']),
                'address' => isset($cStop['address']) && trim((string) $cStop['address']) !== '' ? trim((string) $cStop['address']) : null,
                'lat' => isset($cStop['lat']) && is_numeric($cStop['lat']) ? (float) $cStop['lat'] : null,
                'lng' => isset($cStop['lng']) && is_numeric($cStop['lng']) ? (float) $cStop['lng'] : null,
                'load_kg' => isset($cStop['load_kg']) && is_numeric($cStop['load_kg']) ? round((float) $cStop['load_kg'], 2) : 0.0,
            ];
        }

        $hasOrders = $orderIds !== [] || collect($candidateStops)->contains(fn (array $s): bool => $s['stop_type'] === 'customer_order');
        $hasTransfers = $transferIds !== [] || collect($candidateStops)->contains(fn (array $s): bool => in_array($s['stop_type'], ['branch_transfer', 'org_indent'], true));

        $tripKind = (string) ($data['trip_kind'] ?? (
            ($hasOrders && $hasTransfers) ? 'mixed'
                : ($hasTransfers ? 'branch_replenishment' : 'customer_delivery')
        ));

        $optimizeRoute = array_key_exists('optimize_route', $data) ? (bool) $data['optimize_route'] : true;
        $includeHubPickup = array_key_exists('include_hub_pickup', $data) ? (bool) $data['include_hub_pickup'] : true;
        $startNow = array_key_exists('start_now', $data) ? (bool) $data['start_now'] : true;

        $originMeta = $this->extractStoreMeta($originStore);
        $originCoords = [
            'lat' => $originMeta['lat'] ?? $vehicle->last_lat ?? self::DEFAULT_CENTER_LAT,
            'lng' => $originMeta['lng'] ?? $vehicle->last_lng ?? self::DEFAULT_CENTER_LNG,
        ];

        $route = $this->mapsService->computeMultiStopRoute($originCoords, $candidateStops, $optimizeRoute);

        $orderedStops = [];
        foreach ($route['ordered_indices'] as $origIdx) {
            if (isset($candidateStops[$origIdx])) {
                $orderedStops[] = $candidateStops[$origIdx];
            }
        }

        $now = now();
        $plannedStartAt = ! empty($data['planned_start_at']) ? Carbon::parse((string) $data['planned_start_at']) : $now->copy();
        $baseClock = $startNow ? $now->copy() : $plannedStartAt->copy();

        $totalLoadKg = round(array_sum(array_map(static fn (array $s): float => (float) $s['load_kg'], $orderedStops)), 2);

        $finalStopRows = [];
        $sequence = 1;

        if ($includeHubPickup && $originStore !== null) {
            $finalStopRows[] = [
                'sequence' => $sequence++,
                'stop_type' => 'hub_pickup',
                'order_id' => null,
                'stock_transfer_id' => null,
                'store_id' => (string) $originStore->id,
                'label' => ($originMeta['name'] ?: 'Hub').' Pickup',
                'address' => $originMeta['address'],
                'lat' => $originCoords['lat'],
                'lng' => $originCoords['lng'],
                'load_kg' => 0.0,
                'status' => $startNow ? 'completed' : 'pending',
                'eta_at' => $baseClock->copy(),
                'arrived_at' => $startNow ? $now->copy() : null,
                'completed_at' => $startNow ? $now->copy() : null,
            ];
        }

        $cumulativeSec = 0;
        $lastEta = $baseClock->copy();
        foreach ($orderedStops as $i => $stop) {
            $cumulativeSec += (int) ($route['leg_durations_sec'][$i] ?? 600);
            $stopEta = $baseClock->copy()->addSeconds($cumulativeSec);
            $lastEta = $stopEta;

            $finalStopRows[] = [
                'sequence' => $sequence++,
                'stop_type' => $stop['stop_type'],
                'order_id' => $stop['order_id'],
                'stock_transfer_id' => $stop['stock_transfer_id'],
                'store_id' => $stop['store_id'],
                'label' => $stop['label'],
                'address' => $stop['address'],
                'lat' => $stop['lat'],
                'lng' => $stop['lng'],
                'load_kg' => round((float) $stop['load_kg'], 2),
                'status' => ($startNow && $i === 0) ? 'en_route' : 'pending',
                'eta_at' => $stopEta,
                'arrived_at' => null,
                'completed_at' => null,
            ];
        }

        $tripNumber = $this->generateTripNumber($tenantId);

        /** @var FleetTrip $trip */
        $trip = DB::transaction(function () use (
            $tenantId,
            $originStoreId,
            $vehicle,
            $driverId,
            $driverRow,
            $tripNumber,
            $tripKind,
            $startNow,
            $totalLoadKg,
            $route,
            $plannedStartAt,
            $now,
            $lastEta,
            $data,
            $finalStopRows,
            $originCoords,
            $orderIds,
            $transferIds
        ): FleetTrip {
            $trip = FleetTrip::query()->create([
                'tenant_id' => $tenantId,
                'origin_store_id' => $originStoreId,
                'vehicle_id' => (string) $vehicle->id,
                'driver_id' => $driverId,
                'trip_number' => $tripNumber,
                'trip_kind' => $tripKind,
                'status' => $startNow ? 'in_transit' : 'planned',
                'total_load_kg' => $totalLoadKg,
                'total_distance_km' => $route['total_distance_km'],
                'remaining_distance_km' => $route['total_distance_km'],
                'planned_start_at' => $plannedStartAt,
                'started_at' => $startNow ? $now : null,
                'eta_at' => $lastEta,
                'completed_at' => null,
                'route_polyline' => $route['polyline'] !== '' ? $route['polyline'] : null,
                'notes' => isset($data['notes']) && trim((string) $data['notes']) !== '' ? trim((string) $data['notes']) : null,
            ]);

            foreach ($finalStopRows as $stopRow) {
                FleetTripStop::query()->create(array_merge([
                    'tenant_id' => $tenantId,
                    'trip_id' => (string) $trip->id,
                ], $stopRow));
            }

            $vehicleDirty = false;
            if ($startNow) {
                $vehicle->status = 'in_transit';
                $vehicleDirty = true;
            }
            if ($vehicle->last_lat === null || $vehicle->last_lng === null) {
                $vehicle->last_lat = $originCoords['lat'];
                $vehicle->last_lng = $originCoords['lng'];
                $vehicle->last_telemetry_at = $now;
                $vehicleDirty = true;
            }
            if ($vehicleDirty) {
                $vehicle->save();
            }

            if ($driverRow !== null && $orderIds !== []) {
                $this->syncOrdersDriver($tenantId, $orderIds, $driverRow, $startNow ? 'out_for_delivery' : 'assigned');
            }

            if ($transferIds !== []) {
                $transferUpdate = ['updated_at' => $now];
                if (Schema::hasColumn('stock_transfers', 'vehicle_number')) {
                    $transferUpdate['vehicle_number'] = (string) ($vehicle->registration_number ?: $vehicle->code);
                }
                if ($driverRow !== null && Schema::hasColumn('stock_transfers', 'driver_name')) {
                    $transferUpdate['driver_name'] = (string) $driverRow->display_name;
                }
                if ($driverRow !== null && Schema::hasColumn('stock_transfers', 'driver_phone')) {
                    $transferUpdate['driver_phone'] = (string) ($driverRow->phone_e164 ?? '');
                }
                if (count($transferUpdate) > 1) {
                    DB::table('stock_transfers')
                        ->where('tenant_id', $tenantId)
                        ->whereIn('id', $transferIds)
                        ->update($transferUpdate);
                }
            }

            return $trip;
        });

        $trip->load(['vehicle', 'originStore', 'stops' => fn ($q) => $q->orderBy('sequence')]);

        AuditLog::write($tenantId, $request->user()?->id, 'fleet.trip_created', (string) $trip->id, [
            'trip_number' => $trip->trip_number,
            'vehicle_id' => (string) $vehicle->id,
            'driver_id' => $driverId,
            'stops_count' => $trip->stops->count(),
            'route_source' => $route['source'],
        ]);

        if ($driverRow !== null && ! empty($driverRow->user_id)) {
            app(StoreOrderNotifier::class)->sendDriverPush(
                $tenantId,
                [(string) $driverRow->user_id],
                'fleet_trips',
                "New Fleet Trip #{$trip->trip_number}",
                "You have been assigned to trip #{$trip->trip_number} ({$trip->stops->count()} stop(s)).",
                [
                    'type' => 'fleet.trip_assigned',
                    'trip_id' => (string) $trip->id,
                    'trip_number' => (string) $trip->trip_number,
                ],
            );
        }

        $lookup = $this->buildLookupContext($tenantId, $stores, collect([$vehicle]), collect([$trip]));

        return ApiResponse::ok($this->serializeTrip($trip, $lookup), 201);
    }

    /**
     * POST /api/v1/fleet/trips/{trip}/update
     */
    public function updateTrip(Request $request, string $trip): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $model = FleetTrip::query()
            ->where('tenant_id', $tenantId)
            ->where('id', $trip)
            ->with(['vehicle', 'originStore', 'stops' => fn ($q) => $q->orderBy('sequence')])
            ->first();

        if (! $model) {
            return ApiResponse::error('resource.not_found', 'Fleet trip not found.', 404);
        }

        $data = $request->validate([
            'action' => ['nullable', 'string', Rule::in(['update_stop', 'reorder_stops', 'add_stop', 'remove_stop', 'set_status', 'reassign'])],
            'notes' => ['nullable', 'string', 'max:2000'],
            'stop_id' => ['nullable', 'uuid'],
            'status' => ['nullable', 'string', 'max:32'],
            'delay_reason' => ['nullable', 'string', 'max:240'],
            'pod_photo_url' => ['nullable', 'string', 'max:500'],
            'stop_ids' => ['nullable', 'array', 'min:1'],
            'stop_ids.*' => ['uuid'],
            'order_id' => ['nullable', 'uuid'],
            'transfer_id' => ['nullable', 'uuid'],
            'label' => ['nullable', 'string', 'max:160'],
            'address' => ['nullable', 'string', 'max:320'],
            'lat' => ['nullable', 'numeric', 'between:-90,90'],
            'lng' => ['nullable', 'numeric', 'between:-180,180'],
            'load_kg' => ['nullable', 'numeric', 'min:0', 'max:100000'],
            'stop_type' => ['nullable', 'string', Rule::in(FleetTripStop::STOP_TYPES)],
            'store_id' => ['nullable', 'uuid'],
            'vehicle_id' => ['nullable', 'uuid'],
            'driver_id' => ['nullable', 'uuid'],
        ]);

        $action = isset($data['action']) ? (string) $data['action'] : null;
        $stores = $this->tenantStores($tenantId);
        $storesById = $stores->keyBy('id');
        $stopsChanged = false;
        $now = now();
        /** @var list<array{order_id: string, stage: string, pod_photo_url: ?string}> $orderSyncActions */
        $orderSyncActions = [];
        /** @var list<string> $transferSyncIds */
        $transferSyncIds = [];

        DB::transaction(function () use (
            $tenantId,
            $model,
            $data,
            $action,
            $storesById,
            &$stopsChanged,
            &$orderSyncActions,
            &$transferSyncIds,
            $now
        ): void {
            if (array_key_exists('notes', $data)) {
                $model->notes = isset($data['notes']) && trim((string) $data['notes']) !== '' ? trim((string) $data['notes']) : null;
            }

            if ($action === 'update_stop') {
                $stopId = (string) ($data['stop_id'] ?? '');
                $stopStatus = (string) ($data['status'] ?? '');
                if ($stopId === '' || ! in_array($stopStatus, FleetTripStop::STATUSES, true)) {
                    throw ValidationException::withMessages(['status' => ['Provide a valid stop_id and stop status.']]);
                }

                $stop = FleetTripStop::query()
                    ->where('tenant_id', $tenantId)
                    ->where('trip_id', $model->id)
                    ->where('id', $stopId)
                    ->first();
                if (! $stop) {
                    throw ValidationException::withMessages(['stop_id' => ['Stop not found on this trip.']]);
                }

                $stop->status = $stopStatus;
                if ($stopStatus === 'arrived') {
                    $stop->arrived_at = $stop->arrived_at ?? $now;
                } elseif ($stopStatus === 'completed') {
                    $stop->arrived_at = $stop->arrived_at ?? $now;
                    $stop->completed_at = $now;
                    $stop->delay_reason = null;
                } elseif ($stopStatus === 'delayed') {
                    $stop->delay_reason = isset($data['delay_reason']) && trim((string) $data['delay_reason']) !== ''
                        ? trim((string) $data['delay_reason'])
                        : ($stop->delay_reason ?: 'Reported delayed by dispatch');
                } elseif (array_key_exists('delay_reason', $data)) {
                    $stop->delay_reason = $data['delay_reason'];
                }

                if (array_key_exists('pod_photo_url', $data)) {
                    $stop->pod_photo_url = $data['pod_photo_url'];
                }
                $stop->save();

                if ($stop->stop_type === 'customer_order' && ! empty($stop->order_id)) {
                    $mappedOrderStage = match ($stopStatus) {
                        'en_route' => 'out_for_delivery',
                        'arrived' => 'arrived',
                        'completed' => 'delivered',
                        default => null,
                    };
                    if ($mappedOrderStage !== null) {
                        $orderSyncActions[] = [
                            'order_id' => (string) $stop->order_id,
                            'stage' => $mappedOrderStage,
                            'pod_photo_url' => $stop->pod_photo_url ? (string) $stop->pod_photo_url : null,
                        ];
                    }
                } elseif ($stop->stop_type === 'branch_transfer' && ! empty($stop->stock_transfer_id) && $stopStatus === 'completed') {
                    $transferSyncIds[] = (string) $stop->stock_transfer_id;
                }

                if ($stopStatus === 'delayed') {
                    $model->status = 'delayed';
                    if ($model->vehicle && ! in_array($model->vehicle->status, ['maintenance', 'inactive'], true)) {
                        $model->vehicle->status = 'delayed';
                        $model->vehicle->save();
                    }
                } elseif (in_array($stopStatus, ['completed', 'skipped'], true)) {
                    $nextPending = FleetTripStop::query()
                        ->where('tenant_id', $tenantId)
                        ->where('trip_id', $model->id)
                        ->where('status', 'pending')
                        ->orderBy('sequence')
                        ->first();
                    if ($nextPending) {
                        $nextPending->status = 'en_route';
                        $nextPending->save();
                    }
                } elseif ($stopStatus === 'en_route' && $model->status === 'planned') {
                    $model->status = 'in_transit';
                    $model->started_at = $model->started_at ?? $now;
                    if ($model->vehicle && ! in_array($model->vehicle->status, ['maintenance', 'inactive'], true)) {
                        $model->vehicle->status = 'in_transit';
                        $model->vehicle->save();
                    }
                }
            } elseif ($action === 'reorder_stops') {
                $requestedOrder = array_values(array_unique(array_map('strval', $data['stop_ids'] ?? [])));
                if ($requestedOrder === []) {
                    throw ValidationException::withMessages(['stop_ids' => ['Provide ordered stop_ids.']]);
                }

                $existingStops = FleetTripStop::query()
                    ->where('tenant_id', $tenantId)
                    ->where('trip_id', $model->id)
                    ->orderBy('sequence')
                    ->get()
                    ->keyBy('id');

                foreach ($requestedOrder as $sid) {
                    if (! $existingStops->has($sid)) {
                        throw ValidationException::withMessages(['stop_ids' => ['One or more stop_ids do not belong to this trip.']]);
                    }
                }

                $finalOrder = $requestedOrder;
                foreach ($existingStops->keys() as $existingId) {
                    if (! in_array((string) $existingId, $finalOrder, true)) {
                        $finalOrder[] = (string) $existingId;
                    }
                }

                foreach ($finalOrder as $idx => $sid) {
                    FleetTripStop::query()
                        ->where('tenant_id', $tenantId)
                        ->where('id', $sid)
                        ->update(['sequence' => $idx + 1, 'updated_at' => $now]);
                }
                $stopsChanged = true;
            } elseif ($action === 'add_stop') {
                $maxSeq = (int) FleetTripStop::query()
                    ->where('tenant_id', $tenantId)
                    ->where('trip_id', $model->id)
                    ->max('sequence');

                $newStopData = null;
                if (! empty($data['order_id'])) {
                    $order = DB::table('orders')
                        ->where('tenant_id', $tenantId)
                        ->where('id', (string) $data['order_id'])
                        ->first();
                    if (! $order) {
                        throw ValidationException::withMessages(['order_id' => ['Order not found in this workspace.']]);
                    }
                    $loc = $this->extractOrderLocation($order, $storesById);
                    $orderLoads = $this->estimateOrderLoads([(string) $order->id]);
                    $orderNum = (string) ($order->number ?: substr((string) $order->id, 0, 8));
                    $newStopData = [
                        'stop_type' => 'customer_order',
                        'order_id' => (string) $order->id,
                        'stock_transfer_id' => null,
                        'store_id' => $order->store_id ? (string) $order->store_id : null,
                        'label' => trim((string) ($order->customer_name ?: 'Customer'))." · {$orderNum}",
                        'address' => $loc['address'],
                        'lat' => $loc['lat'],
                        'lng' => $loc['lng'],
                        'load_kg' => $orderLoads[(string) $order->id] ?? 2.5,
                    ];

                    if ($model->driver_id) {
                        $driverRow = $this->findActiveDriverProfile($tenantId, (string) $model->driver_id);
                        if ($driverRow) {
                            $this->syncOrdersDriver($tenantId, [(string) $order->id], $driverRow, $model->status === 'planned' ? 'assigned' : 'out_for_delivery');
                        }
                    }
                } elseif (! empty($data['transfer_id'])) {
                    $transfer = DB::table('stock_transfers')
                        ->where('tenant_id', $tenantId)
                        ->where('id', (string) $data['transfer_id'])
                        ->first();
                    if (! $transfer) {
                        throw ValidationException::withMessages(['transfer_id' => ['Stock transfer not found in this workspace.']]);
                    }
                    $toStore = $transfer->to_store_id ? $storesById->get((string) $transfer->to_store_id) : null;
                    $meta = $this->extractStoreMeta($toStore);
                    $tLoads = $this->estimateTransferLoads([(string) $transfer->id]);
                    $tNum = (string) ($transfer->transfer_number ?: 'TRF-'.strtoupper(substr((string) $transfer->id, 0, 8)));
                    $newStopData = [
                        'stop_type' => 'branch_transfer',
                        'order_id' => null,
                        'stock_transfer_id' => (string) $transfer->id,
                        'store_id' => $transfer->to_store_id ? (string) $transfer->to_store_id : null,
                        'label' => ($meta['name'] ?: 'Destination Branch')." · {$tNum}",
                        'address' => $meta['address'],
                        'lat' => $meta['lat'],
                        'lng' => $meta['lng'],
                        'load_kg' => $tLoads[(string) $transfer->id] ?? 25.0,
                    ];
                } else {
                    $label = trim((string) ($data['label'] ?? ''));
                    if ($label === '') {
                        throw ValidationException::withMessages(['label' => ['Provide an order_id, transfer_id, or custom stop label.']]);
                    }
                    if (! empty($data['store_id']) && ! $storesById->has((string) $data['store_id'])) {
                        throw ValidationException::withMessages(['store_id' => ['Store not found in this workspace.']]);
                    }
                    $newStopData = [
                        'stop_type' => (string) ($data['stop_type'] ?? 'customer_order'),
                        'order_id' => null,
                        'stock_transfer_id' => null,
                        'store_id' => ! empty($data['store_id']) ? (string) $data['store_id'] : null,
                        'label' => $label,
                        'address' => isset($data['address']) && trim((string) $data['address']) !== '' ? trim((string) $data['address']) : null,
                        'lat' => isset($data['lat']) && is_numeric($data['lat']) ? (float) $data['lat'] : null,
                        'lng' => isset($data['lng']) && is_numeric($data['lng']) ? (float) $data['lng'] : null,
                        'load_kg' => isset($data['load_kg']) && is_numeric($data['load_kg']) ? round((float) $data['load_kg'], 2) : 0.0,
                    ];
                }

                FleetTripStop::query()->create(array_merge([
                    'tenant_id' => $tenantId,
                    'trip_id' => (string) $model->id,
                    'sequence' => $maxSeq + 1,
                    'status' => 'pending',
                ], $newStopData));
                $stopsChanged = true;
            } elseif ($action === 'remove_stop') {
                $stopId = (string) ($data['stop_id'] ?? '');
                if ($stopId === '') {
                    throw ValidationException::withMessages(['stop_id' => ['stop_id is required to remove a stop.']]);
                }
                $deleted = FleetTripStop::query()
                    ->where('tenant_id', $tenantId)
                    ->where('trip_id', $model->id)
                    ->where('id', $stopId)
                    ->delete();
                if ($deleted === 0) {
                    throw ValidationException::withMessages(['stop_id' => ['Stop not found on this trip.']]);
                }

                $remaining = FleetTripStop::query()
                    ->where('tenant_id', $tenantId)
                    ->where('trip_id', $model->id)
                    ->orderBy('sequence')
                    ->get();
                foreach ($remaining as $idx => $remStop) {
                    $remStop->sequence = $idx + 1;
                    $remStop->save();
                }
                $stopsChanged = true;
            } elseif ($action === 'set_status') {
                $nextStatus = (string) ($data['status'] ?? '');
                if (! in_array($nextStatus, FleetTrip::STATUSES, true)) {
                    throw ValidationException::withMessages(['status' => ['Invalid trip status.']]);
                }

                $model->status = $nextStatus;
                $vehicle = $model->vehicle;

                if ($nextStatus === 'in_transit') {
                    $model->started_at = $model->started_at ?? $now;
                    if ($vehicle && ! in_array($vehicle->status, ['maintenance', 'inactive'], true)) {
                        $vehicle->status = 'in_transit';
                        $vehicle->save();
                    }
                    $dispatchableStops = FleetTripStop::query()
                        ->where('tenant_id', $tenantId)
                        ->where('trip_id', $model->id)
                        ->where('stop_type', 'customer_order')
                        ->whereNotNull('order_id')
                        ->whereNotIn('status', ['completed', 'skipped'])
                        ->get(['order_id', 'pod_photo_url']);
                    foreach ($dispatchableStops as $dStop) {
                        $orderSyncActions[] = [
                            'order_id' => (string) $dStop->order_id,
                            'stage' => 'out_for_delivery',
                            'pod_photo_url' => null,
                        ];
                    }
                } elseif ($nextStatus === 'delayed') {
                    if ($vehicle && ! in_array($vehicle->status, ['maintenance', 'inactive'], true)) {
                        $vehicle->status = 'delayed';
                        $vehicle->save();
                    }
                } elseif ($nextStatus === 'on_hold') {
                    if ($vehicle && ! in_array($vehicle->status, ['maintenance', 'inactive'], true)) {
                        $vehicle->status = 'idle';
                        $vehicle->save();
                    }
                } elseif ($nextStatus === 'completed') {
                    $model->completed_at = $model->completed_at ?? $now;
                    $model->remaining_distance_km = 0.0;
                    $completingStops = FleetTripStop::query()
                        ->where('tenant_id', $tenantId)
                        ->where('trip_id', $model->id)
                        ->whereNotIn('status', ['skipped'])
                        ->get(['stop_type', 'order_id', 'stock_transfer_id', 'pod_photo_url']);
                    foreach ($completingStops as $cStop) {
                        if ($cStop->stop_type === 'customer_order' && ! empty($cStop->order_id)) {
                            $orderSyncActions[] = [
                                'order_id' => (string) $cStop->order_id,
                                'stage' => 'delivered',
                                'pod_photo_url' => $cStop->pod_photo_url ? (string) $cStop->pod_photo_url : null,
                            ];
                        } elseif ($cStop->stop_type === 'branch_transfer' && ! empty($cStop->stock_transfer_id)) {
                            $transferSyncIds[] = (string) $cStop->stock_transfer_id;
                        }
                    }
                    FleetTripStop::query()
                        ->where('tenant_id', $tenantId)
                        ->where('trip_id', $model->id)
                        ->whereNotIn('status', ['completed', 'skipped'])
                        ->update([
                            'status' => 'completed',
                            'arrived_at' => $now,
                            'completed_at' => $now,
                            'updated_at' => $now,
                        ]);
                    if ($vehicle && ! in_array($vehicle->status, ['maintenance', 'inactive'], true)) {
                        $vehicle->status = 'idle';
                        $vehicle->last_speed_kmh = 0.0;
                        $vehicle->save();
                    }
                } elseif ($nextStatus === 'cancelled') {
                    if ($vehicle && ! in_array($vehicle->status, ['maintenance', 'inactive'], true)) {
                        $vehicle->status = 'idle';
                        $vehicle->last_speed_kmh = 0.0;
                        $vehicle->save();
                    }
                }
            } elseif ($action === 'reassign') {
                if (! empty($data['vehicle_id']) && (string) $data['vehicle_id'] !== (string) $model->vehicle_id) {
                    $newVehicle = FleetVehicle::query()
                        ->where('tenant_id', $tenantId)
                        ->where('id', (string) $data['vehicle_id'])
                        ->first();
                    if (! $newVehicle) {
                        throw ValidationException::withMessages(['vehicle_id' => ['Replacement vehicle not found in your fleet.']]);
                    }
                    $oldVehicle = $model->vehicle;
                    $model->vehicle_id = (string) $newVehicle->id;
                    $model->setRelation('vehicle', $newVehicle);

                    if ($oldVehicle && ! in_array($oldVehicle->status, ['maintenance', 'inactive'], true)) {
                        $hasOtherActive = FleetTrip::query()
                            ->where('tenant_id', $tenantId)
                            ->where('vehicle_id', $oldVehicle->id)
                            ->where('id', '!=', $model->id)
                            ->whereIn('status', FleetTrip::ACTIVE_STATUSES)
                            ->exists();
                        if (! $hasOtherActive) {
                            $oldVehicle->status = 'idle';
                            $oldVehicle->save();
                        }
                    }

                    if (in_array($model->status, ['in_transit', 'delayed'], true)
                        && ! in_array($newVehicle->status, ['maintenance', 'inactive'], true)) {
                        $newVehicle->status = $model->status === 'delayed' ? 'delayed' : 'in_transit';
                        $newVehicle->save();
                    }
                }

                if (array_key_exists('driver_id', $data)) {
                    $newDriverId = $data['driver_id'] !== null ? (string) $data['driver_id'] : null;
                    $driverRow = null;
                    if ($newDriverId !== null) {
                        $driverRow = $this->findActiveDriverProfile($tenantId, $newDriverId);
                        if (! $driverRow) {
                            throw ValidationException::withMessages(['driver_id' => ['Selected driver must be an active staff profile in this workspace.']]);
                        }
                    }
                    $model->driver_id = $newDriverId;

                    if ($driverRow !== null) {
                        $tripOrderIds = FleetTripStop::query()
                            ->where('tenant_id', $tenantId)
                            ->where('trip_id', $model->id)
                            ->whereNotNull('order_id')
                            ->pluck('order_id')
                            ->map(static fn ($id): string => (string) $id)
                            ->all();
                        if ($tripOrderIds !== []) {
                            $this->syncOrdersDriver($tenantId, $tripOrderIds, $driverRow, null);
                        }
                    }
                }
            }

            // Recalculate totals, route polyline, remaining distance, ETA, and auto-completion
            $freshStops = FleetTripStop::query()
                ->where('tenant_id', $tenantId)
                ->where('trip_id', $model->id)
                ->orderBy('sequence')
                ->get();

            $nonSkippedStops = $freshStops->filter(fn (FleetTripStop $s): bool => $s->status !== 'skipped')->values();
            $model->total_load_kg = round((float) $nonSkippedStops->sum('load_kg'), 2);

            $allCompleted = $nonSkippedStops->isNotEmpty()
                && $nonSkippedStops->every(fn (FleetTripStop $s): bool => $s->status === 'completed');

            if ($allCompleted && $model->status !== 'cancelled') {
                $model->status = 'completed';
                $model->completed_at = $model->completed_at ?? $now;
                $model->remaining_distance_km = 0.0;
                $vehicle = FleetVehicle::query()->where('tenant_id', $tenantId)->where('id', $model->vehicle_id)->first();
                if ($vehicle && ! in_array($vehicle->status, ['maintenance', 'inactive'], true)) {
                    $vehicle->status = 'idle';
                    $vehicle->last_speed_kmh = 0.0;
                    $vehicle->save();
                }
            } elseif (! in_array($model->status, ['completed', 'cancelled'], true)) {
                $originStore = $model->origin_store_id ? $storesById->get((string) $model->origin_store_id) : null;
                $originMeta = $this->extractStoreMeta($originStore);
                $vehicle = FleetVehicle::query()->where('tenant_id', $tenantId)->where('id', $model->vehicle_id)->first();

                $originCoords = [
                    'lat' => $originMeta['lat'] ?? $vehicle?->last_lat ?? self::DEFAULT_CENTER_LAT,
                    'lng' => $originMeta['lng'] ?? $vehicle?->last_lng ?? self::DEFAULT_CENTER_LNG,
                ];

                if ($stopsChanged && $nonSkippedStops->isNotEmpty()) {
                    $routeStops = $nonSkippedStops
                        ->filter(fn (FleetTripStop $s): bool => $s->stop_type !== 'hub_pickup')
                        ->values();
                    if ($routeStops->isEmpty()) {
                        $routeStops = $nonSkippedStops;
                    }
                    $fullRoute = $this->mapsService->computeMultiStopRoute(
                        $originCoords,
                        $routeStops->map(fn (FleetTripStop $s): array => ['lat' => $s->lat, 'lng' => $s->lng])->all(),
                        false,
                    );
                    $model->total_distance_km = $fullRoute['total_distance_km'];
                    if ($fullRoute['polyline'] !== '') {
                        $model->route_polyline = $fullRoute['polyline'];
                    }
                }

                $remainingStops = $nonSkippedStops
                    ->filter(fn (FleetTripStop $s): bool => $s->status !== 'completed')
                    ->values();

                if ($remainingStops->isNotEmpty()) {
                    $lastCompleted = $nonSkippedStops->filter(fn (FleetTripStop $s): bool => $s->status === 'completed')->last();
                    $currentPos = [
                        'lat' => $vehicle?->last_lat ?? $lastCompleted?->lat ?? $originCoords['lat'],
                        'lng' => $vehicle?->last_lng ?? $lastCompleted?->lng ?? $originCoords['lng'],
                    ];
                    $remRoute = $this->mapsService->computeMultiStopRoute(
                        $currentPos,
                        $remainingStops->map(fn (FleetTripStop $s): array => ['lat' => $s->lat, 'lng' => $s->lng])->all(),
                        false,
                    );
                    $model->remaining_distance_km = $remRoute['total_distance_km'];
                    $cumSec = 0;
                    foreach ($remainingStops as $idx => $remStop) {
                        $cumSec += (int) ($remRoute['leg_durations_sec'][$idx] ?? 600);
                        $remStop->eta_at = $now->copy()->addSeconds($cumSec);
                        $remStop->save();
                    }
                    $model->eta_at = $now->copy()->addSeconds($cumSec);
                } else {
                    $model->remaining_distance_km = 0.0;
                }

                // If dispatcher resolved the last delayed stop on a delayed trip, return to in_transit
                if ($action === 'update_stop' && $model->status === 'delayed') {
                    $stillDelayed = $remainingStops->contains(fn (FleetTripStop $s): bool => $s->status === 'delayed');
                    if (! $stillDelayed) {
                        $model->status = 'in_transit';
                        if ($vehicle && ! in_array($vehicle->status, ['maintenance', 'inactive'], true)) {
                            $vehicle->status = 'in_transit';
                            $vehicle->save();
                        }
                    }
                }
            }

            $model->save();
        });

        $actorId = $request->user()?->id ? (string) $request->user()->id : null;
        foreach ($orderSyncActions as $syncItem) {
            $this->syncFleetOrderStage(
                tenantId: $tenantId,
                orderId: $syncItem['order_id'],
                targetStage: $syncItem['stage'],
                actorId: $actorId,
                podPhotoUrl: $syncItem['pod_photo_url'],
            );
        }
        foreach (array_values(array_unique($transferSyncIds)) as $syncTransferId) {
            $this->syncFleetTransferCompleted($tenantId, $syncTransferId);
        }

        $model->refresh();
        $model->load(['vehicle', 'originStore', 'stops' => fn ($q) => $q->orderBy('sequence')]);

        AuditLog::write($tenantId, $request->user()?->id, 'fleet.trip_updated', (string) $model->id, [
            'action' => $action ?? 'notes',
            'status' => $model->status,
            'remaining_distance_km' => $model->remaining_distance_km,
        ]);

        if ($action === 'reassign' && ! empty($model->driver_id)) {
            $reassignedDriver = $this->findActiveDriverProfile($tenantId, (string) $model->driver_id);
            if ($reassignedDriver && ! empty($reassignedDriver->user_id)) {
                app(StoreOrderNotifier::class)->sendDriverPush(
                    $tenantId,
                    [(string) $reassignedDriver->user_id],
                    'fleet_trips',
                    "Assigned Fleet Trip #{$model->trip_number}",
                    "You have been assigned to trip #{$model->trip_number} ({$model->stops->count()} stop(s)).",
                    [
                        'type' => 'fleet.trip_assigned',
                        'trip_id' => (string) $model->id,
                        'trip_number' => (string) $model->trip_number,
                    ],
                );
            }
        }

        $lookup = $this->buildLookupContext(
            $tenantId,
            $stores,
            $model->vehicle ? collect([$model->vehicle]) : collect(),
            collect([$model]),
        );

        return ApiResponse::ok($this->serializeTrip($model, $lookup));
    }

    /**
     * GET /api/v1/fleet/drivers
     */
    public function drivers(Request $request): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        return ApiResponse::ok($this->buildFleetDriverRoster($tenantId));
    }

    /**
     * POST /api/v1/fleet/drivers/{driver}/reassign
     */
    public function reassignDriver(Request $request, string $driver): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $driverProfile = $this->findActiveDriverProfile($tenantId, $driver);
        if (! $driverProfile) {
            return ApiResponse::error('resource.not_found', 'Driver not found in this workspace.', 404);
        }

        $data = $request->validate([
            'vehicle_id' => ['sometimes', 'nullable', 'uuid'],
            'trip_id' => ['nullable', 'uuid'],
            'target_driver_id' => ['nullable', 'uuid'],
            'swap' => ['nullable', 'boolean'],
        ]);

        $hasVehicleKey = array_key_exists('vehicle_id', $data);
        $tripId = ! empty($data['trip_id']) ? (string) $data['trip_id'] : null;
        $targetDriverId = ! empty($data['target_driver_id']) ? (string) $data['target_driver_id'] : null;

        if (! $hasVehicleKey && ($tripId === null || $targetDriverId === null)) {
            throw ValidationException::withMessages([
                'vehicle_id' => ['Provide vehicle_id (nullable) or both trip_id and target_driver_id.'],
            ]);
        }

        $auditMeta = ['driver_id' => $driver];

        DB::transaction(function () use (
            $tenantId,
            $driver,
            $driverProfile,
            $data,
            $hasVehicleKey,
            $tripId,
            $targetDriverId,
            &$auditMeta
        ): void {
            if ($tripId !== null && $targetDriverId !== null) {
                $targetDriver = $this->findActiveDriverProfile($tenantId, $targetDriverId);
                if (! $targetDriver) {
                    throw ValidationException::withMessages(['target_driver_id' => ['Target driver must be an active staff profile in this workspace.']]);
                }

                $trip = FleetTrip::query()
                    ->where('tenant_id', $tenantId)
                    ->where('id', $tripId)
                    ->lockForUpdate()
                    ->first();
                if (! $trip) {
                    throw ValidationException::withMessages(['trip_id' => ['Fleet trip not found.']]);
                }

                $trip->driver_id = $targetDriverId;
                $trip->save();

                // Atomically transfer the trip's vehicle to the target driver
                FleetVehicle::query()
                    ->where('tenant_id', $tenantId)
                    ->where('assigned_driver_id', $targetDriverId)
                    ->where('id', '!=', $trip->vehicle_id)
                    ->update(['assigned_driver_id' => null, 'updated_at' => now()]);

                FleetVehicle::query()
                    ->where('tenant_id', $tenantId)
                    ->where('id', $trip->vehicle_id)
                    ->update(['assigned_driver_id' => $targetDriverId, 'updated_at' => now()]);

                $tripOrderIds = FleetTripStop::query()
                    ->where('tenant_id', $tenantId)
                    ->where('trip_id', $trip->id)
                    ->whereNotNull('order_id')
                    ->pluck('order_id')
                    ->map(static fn ($id): string => (string) $id)
                    ->all();
                if ($tripOrderIds !== []) {
                    $this->syncOrdersDriver($tenantId, $tripOrderIds, $targetDriver, null);
                }

                $auditMeta['trip_id'] = $tripId;
                $auditMeta['target_driver_id'] = $targetDriverId;
                $auditMeta['vehicle_id'] = (string) $trip->vehicle_id;
            }

            if ($hasVehicleKey) {
                $requestedVehicleId = $data['vehicle_id'] !== null ? (string) $data['vehicle_id'] : null;
                $swap = (bool) ($data['swap'] ?? false);

                $currentVehicle = FleetVehicle::query()
                    ->where('tenant_id', $tenantId)
                    ->where('assigned_driver_id', $driver)
                    ->lockForUpdate()
                    ->first();

                if ($requestedVehicleId === null) {
                    if ($currentVehicle) {
                        $currentVehicle->assigned_driver_id = null;
                        $currentVehicle->save();
                    }
                    $auditMeta['vehicle_id'] = null;
                } else {
                    $newVehicle = FleetVehicle::query()
                        ->where('tenant_id', $tenantId)
                        ->where('id', $requestedVehicleId)
                        ->lockForUpdate()
                        ->first();
                    if (! $newVehicle) {
                        throw ValidationException::withMessages(['vehicle_id' => ['Selected vehicle was not found in your fleet.']]);
                    }

                    $previousDriverOnNew = $newVehicle->assigned_driver_id ? (string) $newVehicle->assigned_driver_id : null;

                    if ($currentVehicle && (string) $currentVehicle->id !== (string) $newVehicle->id) {
                        $currentVehicle->assigned_driver_id = ($swap && $previousDriverOnNew && $previousDriverOnNew !== $driver)
                            ? $previousDriverOnNew
                            : null;
                        $currentVehicle->save();
                    }

                    $newVehicle->assigned_driver_id = $driver;
                    $newVehicle->save();

                    // Sync active trip on newVehicle to this driver as well
                    $activeTrip = FleetTrip::query()
                        ->where('tenant_id', $tenantId)
                        ->where('vehicle_id', $newVehicle->id)
                        ->whereIn('status', FleetTrip::ACTIVE_STATUSES)
                        ->latest('created_at')
                        ->first();
                    if ($activeTrip) {
                        $activeTrip->driver_id = $driver;
                        $activeTrip->save();
                        $tripOrderIds = FleetTripStop::query()
                            ->where('tenant_id', $tenantId)
                            ->where('trip_id', $activeTrip->id)
                            ->whereNotNull('order_id')
                            ->pluck('order_id')
                            ->map(static fn ($id): string => (string) $id)
                            ->all();
                        if ($tripOrderIds !== []) {
                            $this->syncOrdersDriver($tenantId, $tripOrderIds, $driverProfile, null);
                        }
                    }

                    $auditMeta['vehicle_id'] = $requestedVehicleId;
                    $auditMeta['previous_driver_id'] = $previousDriverOnNew;
                    $auditMeta['swapped'] = $swap;
                }
            }
        });

        AuditLog::write($tenantId, $request->user()?->id, 'fleet.driver_reassigned', $driver, $auditMeta);

        $roster = $this->buildFleetDriverRoster($tenantId, [$driver]);
        $row = collect($roster)->firstWhere('driver_id', $driver);

        return ApiResponse::ok($row);
    }

    /**
     * GET /api/v1/fleet/performance
     */
    public function performance(Request $request): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $days = max(1, min(90, (int) $request->query('days', 14)));
        $since = now()->subDays($days - 1)->startOfDay();

        $vehicles = FleetVehicle::query()->where('tenant_id', $tenantId)->get();
        $vehiclesById = $vehicles->keyBy('id');

        $tripsInWindow = FleetTrip::query()
            ->where('tenant_id', $tenantId)
            ->where('created_at', '>=', $since)
            ->with(['stops' => fn ($q) => $q->orderBy('sequence'), 'vehicle'])
            ->get();

        $activeTripsCount = FleetTrip::query()
            ->where('tenant_id', $tenantId)
            ->whereIn('status', FleetTrip::ACTIVE_STATUSES)
            ->count();

        $nonCancelled = $tripsInWindow->filter(fn (FleetTrip $t): bool => $t->status !== 'cancelled')->values();
        $completedTrips = $nonCancelled->filter(fn (FleetTrip $t): bool => $t->status === 'completed')->values();

        $isTripDelayed = static function (FleetTrip $trip): bool {
            if ($trip->status === 'delayed') {
                return true;
            }
            if ($trip->completed_at !== null && $trip->eta_at !== null && $trip->completed_at->gt($trip->eta_at->copy()->addMinutes(15))) {
                return true;
            }
            foreach ($trip->stops as $stop) {
                if ($stop->status === 'delayed' || ($stop->delay_reason !== null && trim((string) $stop->delay_reason) !== '')) {
                    return true;
                }
            }

            return false;
        };

        $onTimeDenominator = $completedTrips->isNotEmpty() ? $completedTrips : $nonCancelled;
        $onTimeCount = $onTimeDenominator->filter(fn (FleetTrip $t): bool => ! $isTripDelayed($t))->count();
        $onTimePct = $onTimeDenominator->isNotEmpty()
            ? round(($onTimeCount / $onTimeDenominator->count()) * 100.0, 1)
            : 0.0;

        $totalVehiclesCount = $vehicles->count();
        $activeVehiclesCount = $vehicles->filter(fn (FleetVehicle $v): bool => in_array($v->status, ['in_transit', 'delayed'], true))->count();
        $activeUtilizationPct = $totalVehiclesCount > 0
            ? round(($activeVehiclesCount / $totalVehiclesCount) * 100.0, 1)
            : 0.0;

        $tripDurationsMin = $completedTrips
            ->map(function (FleetTrip $t): ?float {
                $start = $t->started_at ?? $t->created_at;
                $end = $t->completed_at;
                if ($start === null || $end === null) {
                    return null;
                }

                return max(1.0, $start->diffInSeconds($end) / 60.0);
            })
            ->filter(static fn (?float $m): bool => $m !== null);

        $avgTripMinutes = $tripDurationsMin->isNotEmpty()
            ? round((float) $tripDurationsMin->avg(), 1)
            : 0.0;

        $totalDistanceKm = round((float) $nonCancelled->sum('total_distance_km'), 2);

        $delayedStopsCount = 0;
        foreach ($nonCancelled as $trip) {
            foreach ($trip->stops as $stop) {
                if ($stop->status === 'delayed' || ($stop->delay_reason !== null && trim((string) $stop->delay_reason) !== '')) {
                    $delayedStopsCount++;
                }
            }
        }

        $loadFactors = $nonCancelled
            ->map(function (FleetTrip $t) use ($vehiclesById): ?float {
                $v = $vehiclesById->get($t->vehicle_id) ?? $t->vehicle;
                if (! $v || (float) $v->max_load_kg <= 0.0) {
                    return null;
                }

                return min(100.0, ((float) $t->total_load_kg / (float) $v->max_load_kg) * 100.0);
            })
            ->filter(static fn (?float $pct): bool => $pct !== null);

        $avgLoadFactorPct = $loadFactors->isNotEmpty()
            ? round((float) $loadFactors->avg(), 1)
            : 0.0;

        // Daily trend across exact `$days` calendar days
        $dailyMap = [];
        for ($i = $days - 1; $i >= 0; $i--) {
            $dateStr = now()->subDays($i)->toDateString();
            $dailyMap[$dateStr] = [
                'date' => $dateStr,
                'on_time' => 0,
                'delayed' => 0,
                'completed' => 0,
                'distance_km' => 0.0,
            ];
        }

        foreach ($nonCancelled as $trip) {
            $dateKey = ($trip->completed_at ?? $trip->started_at ?? $trip->created_at)?->toDateString();
            if ($dateKey === null || ! isset($dailyMap[$dateKey])) {
                continue;
            }
            $delayed = $isTripDelayed($trip);
            if ($trip->status === 'completed') {
                $dailyMap[$dateKey]['completed']++;
                if ($delayed) {
                    $dailyMap[$dateKey]['delayed']++;
                } else {
                    $dailyMap[$dateKey]['on_time']++;
                }
            } elseif ($delayed) {
                $dailyMap[$dateKey]['delayed']++;
            }
            $dailyMap[$dateKey]['distance_km'] = round($dailyMap[$dateKey]['distance_km'] + (float) $trip->total_distance_km, 2);
        }

        // Utilization by vehicle type
        $utilizationByType = [];
        foreach (FleetVehicle::VEHICLE_TYPES as $type) {
            $ofType = $vehicles->where('vehicle_type', $type);
            if ($ofType->isEmpty()) {
                continue;
            }
            $totalOfType = $ofType->count();
            $activeOfType = $ofType->filter(fn (FleetVehicle $v): bool => in_array($v->status, ['in_transit', 'delayed'], true))->count();
            $utilizationByType[] = [
                'vehicle_type' => $type,
                'label' => self::VEHICLE_TYPE_LABELS[$type] ?? ucfirst(str_replace('_', ' ', $type)),
                'total' => $totalOfType,
                'active' => $activeOfType,
                'utilization_pct' => $totalOfType > 0 ? round(($activeOfType / $totalOfType) * 100.0, 1) : 0.0,
            ];
        }

        // Trip kind split
        $tripKindSplit = [];
        foreach (FleetTrip::TRIP_KINDS as $kind) {
            $kindCount = $nonCancelled->where('trip_kind', $kind)->count();
            $tripKindSplit[] = [
                'kind' => $kind,
                'label' => self::TRIP_KIND_LABELS[$kind] ?? ucfirst(str_replace('_', ' ', $kind)),
                'count' => $kindCount,
            ];
        }

        // Driver leaderboard
        $driverIds = $nonCancelled->pluck('driver_id')->filter()->unique()->values()->all();
        $driverProfiles = $driverIds !== []
            ? DB::table('staff_profiles')
                ->where('tenant_id', $tenantId)
                ->whereIn('id', $driverIds)
                ->get(['id', 'display_name'])
                ->keyBy('id')
            : collect();
        $assignedVehicleByDriver = $vehicles->filter(fn (FleetVehicle $v): bool => ! empty($v->assigned_driver_id))
            ->keyBy('assigned_driver_id');

        $leaderboard = [];
        foreach ($nonCancelled->filter(fn (FleetTrip $t): bool => ! empty($t->driver_id))->groupBy('driver_id') as $dId => $dTrips) {
            $dIdStr = (string) $dId;
            $dCompleted = $dTrips->filter(fn (FleetTrip $t): bool => $t->status === 'completed');
            $dDenom = $dCompleted->isNotEmpty() ? $dCompleted : $dTrips;
            $dOnTime = $dDenom->filter(fn (FleetTrip $t): bool => ! $isTripDelayed($t))->count();
            $dStopsCompleted = 0;
            foreach ($dTrips as $dt) {
                $dStopsCompleted += $dt->stops->where('status', 'completed')->count();
            }
            $assignedV = $assignedVehicleByDriver->get($dIdStr);
            $fallbackV = $dTrips->sortByDesc('created_at')->first()?->vehicle;
            $profile = $driverProfiles->get($dIdStr);

            $leaderboard[] = [
                'driver_id' => $dIdStr,
                'name' => (string) ($profile->display_name ?? 'Fleet Driver'),
                'vehicle_code' => $assignedV?->code ?? $fallbackV?->code ?? null,
                'trips_completed' => $dCompleted->count(),
                'stops_completed' => $dStopsCompleted,
                'on_time_pct' => $dDenom->isNotEmpty() ? round(($dOnTime / $dDenom->count()) * 100.0, 1) : 0.0,
                'distance_km' => round((float) $dTrips->sum('total_distance_km'), 2),
            ];
        }

        usort($leaderboard, static function (array $a, array $b): int {
            return ($b['trips_completed'] <=> $a['trips_completed'])
                ?: ($b['on_time_pct'] <=> $a['on_time_pct'])
                ?: ($b['distance_km'] <=> $a['distance_km']);
        });

        return ApiResponse::ok([
            'kpis' => [
                'on_time_pct' => $onTimePct,
                'active_utilization_pct' => $activeUtilizationPct,
                'avg_trip_minutes' => $avgTripMinutes,
                'total_distance_km' => $totalDistanceKm,
                'delayed_stops_count' => $delayedStopsCount,
                'completed_trips_count' => $completedTrips->count(),
                'active_trips_count' => $activeTripsCount,
                'avg_load_factor_pct' => $avgLoadFactorPct,
            ],
            'daily_trend' => array_values($dailyMap),
            'utilization_by_type' => $utilizationByType,
            'trip_kind_split' => $tripKindSplit,
            'driver_leaderboard' => array_slice($leaderboard, 0, 15),
        ]);
    }

    /**
     * @param  list<string>  $forceIncludeDriverIds
     * @return list<array<string, mixed>>
     */
    private function buildFleetDriverRoster(string $tenantId, array $forceIncludeDriverIds = []): array
    {
        $vehicles = FleetVehicle::query()
            ->where('tenant_id', $tenantId)
            ->get();

        $activeTrips = FleetTrip::query()
            ->where('tenant_id', $tenantId)
            ->whereIn('status', FleetTrip::ACTIVE_STATUSES)
            ->with(['stops' => fn ($q) => $q->orderBy('sequence')])
            ->orderByDesc('created_at')
            ->get();

        $assignedDriverIds = $vehicles
            ->pluck('assigned_driver_id')
            ->merge($activeTrips->pluck('driver_id'))
            ->merge($forceIncludeDriverIds)
            ->filter()
            ->map(static fn ($id): string => (string) $id)
            ->unique()
            ->all();

        $selectCols = [
            'staff_profiles.id',
            'staff_profiles.user_id',
            'staff_profiles.display_name',
            'users.phone_e164',
            'delivery_partner_settings.user_id as partner_user_id',
        ];
        if (Schema::hasColumn('staff_profiles', 'driver_is_online')) {
            $selectCols[] = 'staff_profiles.driver_is_online';
        }

        $resolver = app(PermissionResolver::class);
        $profiles = DB::table('staff_profiles')
            ->join('users', 'users.id', '=', 'staff_profiles.user_id')
            ->leftJoin('delivery_partner_settings', function ($join) use ($tenantId): void {
                $join->on('delivery_partner_settings.user_id', '=', 'users.id')
                    ->where('delivery_partner_settings.tenant_id', '=', $tenantId);
            })
            ->where('staff_profiles.tenant_id', $tenantId)
            ->where('staff_profiles.status', 'active')
            ->where('users.status', 'active')
            ->select($selectCols)
            ->orderBy('staff_profiles.display_name')
            ->get()
            ->filter(function (object $p) use ($resolver, $tenantId, $assignedDriverIds): bool {
                if (in_array((string) $p->id, $assignedDriverIds, true)) {
                    return true;
                }

                return $resolver->isDeliveryRiderCandidate((string) $p->user_id, $tenantId, ! empty($p->partner_user_id));
            })
            ->values();

        $vehicleByDriver = $vehicles
            ->filter(fn (FleetVehicle $v): bool => ! empty($v->assigned_driver_id))
            ->keyBy('assigned_driver_id');

        $tripByDriver = $activeTrips
            ->filter(fn (FleetTrip $t): bool => ! empty($t->driver_id))
            ->unique('driver_id')
            ->keyBy('driver_id');

        $tripByVehicle = $activeTrips
            ->unique('vehicle_id')
            ->keyBy('vehicle_id');

        return $profiles->map(function (object $p) use ($vehicleByDriver, $tripByDriver, $tripByVehicle): array {
            $driverId = (string) $p->id;
            /** @var FleetVehicle|null $vehicle */
            $vehicle = $vehicleByDriver->get($driverId);
            /** @var FleetTrip|null $activeTrip */
            $activeTrip = $tripByDriver->get($driverId)
                ?? ($vehicle ? $tripByVehicle->get($vehicle->id) : null);

            $maxLoadKg = $vehicle ? round((float) $vehicle->max_load_kg, 2) : 0.0;
            $currentLoadKg = $this->computeCurrentLoadKg($activeTrip);
            $freeCapacityKg = $vehicle ? round(max(0.0, $maxLoadKg - $currentLoadKg), 2) : 0.0;

            $status = 'idle';
            if ($activeTrip && $activeTrip->status === 'delayed') {
                $status = 'delayed';
            } elseif ($activeTrip && $activeTrip->status === 'in_transit') {
                $status = 'in_transit';
            } elseif ($vehicle) {
                $status = (string) $vehicle->status;
            } elseif (property_exists($p, 'driver_is_online') && $p->driver_is_online === false) {
                $status = 'inactive';
            }

            $nextStop = null;
            if ($activeTrip) {
                $nextStop = $activeTrip->stops
                    ->first(fn (FleetTripStop $s): bool => ! in_array($s->status, ['completed', 'skipped'], true));
            }

            $name = trim((string) ($p->display_name ?: 'Fleet Driver'));

            return [
                'driver_id' => $driverId,
                'user_id' => $p->user_id ? (string) $p->user_id : null,
                'name' => $name,
                'initials' => $this->makeInitials($name),
                'phone' => ! empty($p->phone_e164) ? (string) $p->phone_e164 : null,
                'status' => $status,
                'assigned_vehicle' => $vehicle ? [
                    'id' => (string) $vehicle->id,
                    'code' => (string) $vehicle->code,
                    'name' => (string) $vehicle->name,
                    'vehicle_type' => (string) $vehicle->vehicle_type,
                    'color_hex' => (string) $vehicle->color_hex,
                    'max_load_kg' => $maxLoadKg,
                    'fuel_type' => (string) $vehicle->fuel_type,
                    'fuel_level_pct' => (int) $vehicle->fuel_level_pct,
                ] : null,
                'speed_kmh' => $vehicle ? round((float) $vehicle->last_speed_kmh, 2) : 0.0,
                'fuel_level_pct' => $vehicle ? (int) $vehicle->fuel_level_pct : 0,
                'current_load_kg' => $currentLoadKg,
                'free_capacity_kg' => $freeCapacityKg,
                'max_load_kg' => $maxLoadKg,
                'active_trip_id' => $activeTrip ? (string) $activeTrip->id : null,
                'active_trip_number' => $activeTrip ? (string) $activeTrip->trip_number : null,
                'next_stop_label' => $nextStop ? (string) $nextStop->label : null,
                'eta_at' => ($nextStop?->eta_at ?? $activeTrip?->eta_at)?->toIso8601String(),
            ];
        })->values()->all();
    }

    /**
     * @param  Collection<int, object>  $stores
     * @param  Collection<int, FleetVehicle>  $vehicles
     * @param  Collection<int, FleetTrip>  $trips
     * @return array{
     *     stores: Collection<string, object>,
     *     drivers: Collection<string, object>,
     *     order_numbers: array<string, string>,
     *     transfer_numbers: array<string, string>
     * }
     */
    private function buildLookupContext(string $tenantId, Collection $stores, Collection $vehicles, Collection $trips): array
    {
        $driverIds = $vehicles->pluck('assigned_driver_id')
            ->merge($trips->pluck('driver_id'))
            ->filter()
            ->map(static fn ($id): string => (string) $id)
            ->unique()
            ->values()
            ->all();

        $drivers = $driverIds !== []
            ? DB::table('staff_profiles')
                ->leftJoin('users', 'users.id', '=', 'staff_profiles.user_id')
                ->where('staff_profiles.tenant_id', $tenantId)
                ->whereIn('staff_profiles.id', $driverIds)
                ->get(['staff_profiles.id', 'staff_profiles.display_name', 'users.phone_e164'])
                ->keyBy('id')
            : collect();

        $orderIds = [];
        $transferIds = [];
        foreach ($trips as $trip) {
            foreach ($trip->stops as $stop) {
                if (! empty($stop->order_id)) {
                    $orderIds[] = (string) $stop->order_id;
                }
                if (! empty($stop->stock_transfer_id)) {
                    $transferIds[] = (string) $stop->stock_transfer_id;
                }
            }
        }
        $orderIds = array_values(array_unique($orderIds));
        $transferIds = array_values(array_unique($transferIds));

        $orderNumbers = $orderIds !== []
            ? DB::table('orders')
                ->where('tenant_id', $tenantId)
                ->whereIn('id', $orderIds)
                ->pluck('number', 'id')
                ->map(static fn ($n): string => (string) $n)
                ->all()
            : [];

        $transferNumbers = $transferIds !== []
            ? DB::table('stock_transfers')
                ->where('tenant_id', $tenantId)
                ->whereIn('id', $transferIds)
                ->pluck('transfer_number', 'id')
                ->map(static fn ($n, $id): string => (string) ($n ?: 'TRF-'.strtoupper(substr((string) $id, 0, 8))))
                ->all()
            : [];

        return [
            'stores' => $stores->keyBy('id'),
            'drivers' => $drivers,
            'order_numbers' => $orderNumbers,
            'transfer_numbers' => $transferNumbers,
        ];
    }

    /**
     * @param  array<string, mixed>  $lookup
     * @return array<string, mixed>
     */
    private function serializeVehicle(FleetVehicle $vehicle, ?FleetTrip $activeTrip, array $lookup): array
    {
        $store = $vehicle->home_store_id ? $lookup['stores']->get((string) $vehicle->home_store_id) : null;
        $driver = $vehicle->assigned_driver_id ? $lookup['drivers']->get((string) $vehicle->assigned_driver_id) : null;

        $maxLoadKg = round((float) $vehicle->max_load_kg, 2);
        $currentLoadKg = $this->computeCurrentLoadKg($activeTrip);
        $freeCapacityKg = round(max(0.0, $maxLoadKg - $currentLoadKg), 2);

        $activeTripDto = null;
        if ($activeTrip) {
            if (! $activeTrip->relationLoaded('vehicle')) {
                $activeTrip->setRelation('vehicle', $vehicle);
            }
            $activeTripDto = $this->serializeTrip($activeTrip, $lookup);
        }

        return [
            'id' => (string) $vehicle->id,
            'home_store_id' => $vehicle->home_store_id ? (string) $vehicle->home_store_id : null,
            'home_store_name' => $store ? (string) $store->name : null,
            'home_store_city' => $store && ! empty($store->city) ? (string) $store->city : null,
            'code' => (string) $vehicle->code,
            'registration_number' => $vehicle->registration_number,
            'name' => (string) $vehicle->name,
            'vehicle_type' => (string) $vehicle->vehicle_type,
            'color_hex' => (string) $vehicle->color_hex,
            'max_load_kg' => $maxLoadKg,
            'fuel_type' => (string) $vehicle->fuel_type,
            'fuel_level_pct' => (int) $vehicle->fuel_level_pct,
            'assigned_driver_id' => $vehicle->assigned_driver_id ? (string) $vehicle->assigned_driver_id : null,
            'assigned_driver_name' => $driver ? (string) $driver->display_name : null,
            'assigned_driver_phone' => $driver && ! empty($driver->phone_e164) ? (string) $driver->phone_e164 : null,
            'status' => (string) $vehicle->status,
            'last_lat' => $vehicle->last_lat !== null ? (float) $vehicle->last_lat : null,
            'last_lng' => $vehicle->last_lng !== null ? (float) $vehicle->last_lng : null,
            'last_heading_deg' => $vehicle->last_heading_deg !== null ? (float) $vehicle->last_heading_deg : null,
            'last_speed_kmh' => round((float) $vehicle->last_speed_kmh, 2),
            'last_telemetry_at' => $vehicle->last_telemetry_at?->toIso8601String(),
            'last_telemetry_source' => (string) ($vehicle->last_telemetry_source ?? 'none'),
            'telemetry_priority' => (string) ($vehicle->telemetry_priority ?? 'hardware_primary'),
            'last_hardware_gps_at' => $vehicle->last_hardware_gps_at?->toIso8601String(),
            'last_driver_gps_at' => $vehicle->last_driver_gps_at?->toIso8601String(),
            'is_cold_chain' => (bool) ($vehicle->is_cold_chain ?? false),
            'target_temp_min_c' => $vehicle->target_temp_min_c !== null ? (float) $vehicle->target_temp_min_c : null,
            'target_temp_max_c' => $vehicle->target_temp_max_c !== null ? (float) $vehicle->target_temp_max_c : null,
            'speed_limit_kmh' => $vehicle->speed_limit_kmh !== null ? (int) $vehicle->speed_limit_kmh : null,
            'last_ignition_on' => $vehicle->last_ignition_on,
            'last_temp_c' => $vehicle->last_temp_c !== null ? (float) $vehicle->last_temp_c : null,
            'last_door_open' => $vehicle->last_door_open,
            'last_odometer_km' => $vehicle->last_odometer_km !== null ? (float) $vehicle->last_odometer_km : null,
            'last_battery_v' => $vehicle->last_battery_v !== null ? (float) $vehicle->last_battery_v : null,
            'insurance_expires_on' => $vehicle->insurance_expires_on?->format('Y-m-d'),
            'rc_number' => $vehicle->rc_number,
            'notes' => $vehicle->notes,
            'current_load_kg' => $currentLoadKg,
            'free_capacity_kg' => $freeCapacityKg,
            'active_trip' => $activeTripDto,
        ];
    }

    /**
     * @param  array<string, mixed>  $lookup
     * @return array<string, mixed>
     */
    private function serializeTrip(FleetTrip $trip, array $lookup): array
    {
        $originStore = $trip->origin_store_id
            ? ($lookup['stores']->get((string) $trip->origin_store_id) ?? ($trip->relationLoaded('originStore') ? $trip->originStore : null))
            : null;
        $driver = $trip->driver_id ? $lookup['drivers']->get((string) $trip->driver_id) : null;
        $vehicle = $trip->relationLoaded('vehicle') ? $trip->vehicle : null;

        $stops = $trip->relationLoaded('stops')
            ? $trip->stops->sortBy('sequence')->values()
            : $trip->stops()->orderBy('sequence')->get();

        $actionable = $stops->filter(fn (FleetTripStop $s): bool => $s->status !== 'skipped');
        if ($trip->status === 'completed') {
            $progressPct = 100;
        } elseif ($actionable->isEmpty()) {
            $progressPct = 0;
        } else {
            $completedCount = $actionable->where('status', 'completed')->count();
            $progressPct = (int) min(100, max(0, round(($completedCount / $actionable->count()) * 100)));
        }

        $stopDtos = $stops->map(fn (FleetTripStop $stop): array => [
            'id' => (string) $stop->id,
            'trip_id' => (string) $stop->trip_id,
            'sequence' => (int) $stop->sequence,
            'stop_type' => (string) $stop->stop_type,
            'order_id' => $stop->order_id ? (string) $stop->order_id : null,
            'order_number' => $stop->order_id ? ($lookup['order_numbers'][(string) $stop->order_id] ?? null) : null,
            'stock_transfer_id' => $stop->stock_transfer_id ? (string) $stop->stock_transfer_id : null,
            'transfer_number' => $stop->stock_transfer_id ? ($lookup['transfer_numbers'][(string) $stop->stock_transfer_id] ?? null) : null,
            'store_id' => $stop->store_id ? (string) $stop->store_id : null,
            'label' => (string) $stop->label,
            'address' => $stop->address,
            'lat' => $stop->lat !== null ? (float) $stop->lat : null,
            'lng' => $stop->lng !== null ? (float) $stop->lng : null,
            'load_kg' => round((float) $stop->load_kg, 2),
            'status' => (string) $stop->status,
            'eta_at' => $stop->eta_at?->toIso8601String(),
            'arrived_at' => $stop->arrived_at?->toIso8601String(),
            'completed_at' => $stop->completed_at?->toIso8601String(),
            'delay_reason' => $stop->delay_reason,
            'pod_photo_url' => $stop->pod_photo_url,
        ])->values()->all();

        return [
            'id' => (string) $trip->id,
            'trip_number' => (string) $trip->trip_number,
            'origin_store_id' => $trip->origin_store_id ? (string) $trip->origin_store_id : null,
            'origin_store_name' => $originStore ? (string) $originStore->name : null,
            'vehicle_id' => (string) $trip->vehicle_id,
            'vehicle_code' => $vehicle ? (string) $vehicle->code : null,
            'vehicle_name' => $vehicle ? (string) $vehicle->name : null,
            'vehicle_type' => $vehicle ? (string) $vehicle->vehicle_type : null,
            'vehicle_color_hex' => $vehicle ? (string) $vehicle->color_hex : null,
            'driver_id' => $trip->driver_id ? (string) $trip->driver_id : null,
            'driver_name' => $driver ? (string) $driver->display_name : null,
            'trip_kind' => (string) $trip->trip_kind,
            'status' => (string) $trip->status,
            'total_load_kg' => round((float) $trip->total_load_kg, 2),
            'total_distance_km' => round((float) $trip->total_distance_km, 2),
            'remaining_distance_km' => round((float) $trip->remaining_distance_km, 2),
            'planned_start_at' => $trip->planned_start_at?->toIso8601String(),
            'started_at' => $trip->started_at?->toIso8601String(),
            'eta_at' => $trip->eta_at?->toIso8601String(),
            'completed_at' => $trip->completed_at?->toIso8601String(),
            'route_polyline' => $trip->route_polyline,
            'notes' => $trip->notes,
            'progress_pct' => $progressPct,
            'stops' => $stopDtos,
        ];
    }

    private function computeCurrentLoadKg(?FleetTrip $activeTrip): float
    {
        if (! $activeTrip || ! in_array($activeTrip->status, FleetTrip::ACTIVE_STATUSES, true)) {
            return 0.0;
        }

        $stops = $activeTrip->relationLoaded('stops') ? $activeTrip->stops : $activeTrip->stops()->get();
        $totalStopLoad = (float) $stops->sum('load_kg');
        if ($totalStopLoad <= 0.0) {
            return round((float) $activeTrip->total_load_kg, 2);
        }

        $remainingLoad = (float) $stops
            ->filter(fn (FleetTripStop $s): bool => ! in_array($s->status, ['completed', 'skipped'], true))
            ->sum('load_kg');

        return round(max(0.0, $remainingLoad), 2);
    }

    /**
     * @param  Collection<int, object>  $stores
     * @return array{orders: list<array<string, mixed>>, transfers: list<array<string, mixed>>}
     */
    private function fetchDispatchableBreakdown(string $tenantId, Collection $stores): array
    {
        $storesById = $stores->keyBy('id');

        $activeTripIds = FleetTrip::query()
            ->where('tenant_id', $tenantId)
            ->whereIn('status', FleetTrip::ACTIVE_STATUSES)
            ->pluck('id')
            ->all();

        $assignedOrderIds = [];
        $assignedTransferIds = [];
        if ($activeTripIds !== []) {
            $activeStops = FleetTripStop::query()
                ->where('tenant_id', $tenantId)
                ->whereIn('trip_id', $activeTripIds)
                ->whereNotIn('status', ['completed', 'skipped'])
                ->get(['order_id', 'stock_transfer_id']);

            foreach ($activeStops as $stop) {
                if (! empty($stop->order_id)) {
                    $assignedOrderIds[] = (string) $stop->order_id;
                }
                if (! empty($stop->stock_transfer_id)) {
                    $assignedTransferIds[] = (string) $stop->stock_transfer_id;
                }
            }
            $assignedOrderIds = array_values(array_unique($assignedOrderIds));
            $assignedTransferIds = array_values(array_unique($assignedTransferIds));
        }

        $ordersQuery = DB::table('orders')
            ->where('tenant_id', $tenantId)
            ->where('fulfillment', 'delivery')
            ->whereIn('status', self::DISPATCHABLE_ORDER_STATUSES)
            ->orderByDesc('created_at')
            ->limit(100);
        if ($assignedOrderIds !== []) {
            $ordersQuery->whereNotIn('id', $assignedOrderIds);
        }
        $orderRows = $ordersQuery->get();
        $orderLoads = $this->estimateOrderLoads($orderRows->pluck('id')->map(static fn ($id): string => (string) $id)->all());

        $orderItems = $orderRows->map(function (object $order) use ($storesById, $orderLoads): array {
            $id = (string) $order->id;
            $loc = $this->extractOrderLocation($order, $storesById);
            $store = $order->store_id ? $storesById->get((string) $order->store_id) : null;
            $number = (string) ($order->number ?: substr($id, 0, 8));
            $customerName = trim((string) ($order->customer_name ?: 'Customer'));

            return [
                'id' => $id,
                'kind' => 'customer_order',
                'number' => $number,
                'label' => "{$customerName} · {$number}",
                'address' => $loc['address'],
                'lat' => $loc['lat'],
                'lng' => $loc['lng'],
                'load_kg' => $orderLoads[$id] ?? 2.5,
                'store_id' => $order->store_id ? (string) $order->store_id : null,
                'store_name' => $store ? (string) $store->name : null,
                'status' => (string) $order->status,
                'created_at' => ! empty($order->created_at) ? Carbon::parse((string) $order->created_at)->toIso8601String() : null,
            ];
        })->values()->all();

        $transferItems = [];
        if (Schema::hasTable('stock_transfers')) {
            $transfersQuery = DB::table('stock_transfers')
                ->where('tenant_id', $tenantId)
                ->whereIn('status', self::DISPATCHABLE_TRANSFER_STATUSES)
                ->orderByDesc('created_at')
                ->limit(100);
            if ($assignedTransferIds !== []) {
                $transfersQuery->whereNotIn('id', $assignedTransferIds);
            }
            $transferRows = $transfersQuery->get();
            $transferLoads = $this->estimateTransferLoads($transferRows->pluck('id')->map(static fn ($id): string => (string) $id)->all());

            $transferItems = $transferRows->map(function (object $transfer) use ($storesById, $transferLoads): array {
                $id = (string) $transfer->id;
                $toStore = $transfer->to_store_id ? $storesById->get((string) $transfer->to_store_id) : null;
                $meta = $this->extractStoreMeta($toStore);
                $number = (string) ($transfer->transfer_number ?: 'TRF-'.strtoupper(substr($id, 0, 8)));

                return [
                    'id' => $id,
                    'kind' => 'branch_transfer',
                    'number' => $number,
                    'label' => ($meta['name'] ?: 'Destination Branch')." · {$number}",
                    'address' => $meta['address'],
                    'lat' => $meta['lat'],
                    'lng' => $meta['lng'],
                    'load_kg' => $transferLoads[$id] ?? 25.0,
                    'store_id' => $transfer->to_store_id ? (string) $transfer->to_store_id : null,
                    'store_name' => $toStore ? (string) $toStore->name : null,
                    'status' => (string) $transfer->status,
                    'created_at' => ! empty($transfer->created_at) ? Carbon::parse((string) $transfer->created_at)->toIso8601String() : null,
                ];
            })->values()->all();
        }

        return [
            'orders' => $orderItems,
            'transfers' => $transferItems,
        ];
    }

    /**
     * @param  list<string>  $orderIds
     * @return array<string, float>
     */
    private function estimateOrderLoads(array $orderIds): array
    {
        if ($orderIds === [] || ! Schema::hasTable('order_lines')) {
            return [];
        }

        $sums = DB::table('order_lines')
            ->whereIn('order_id', $orderIds)
            ->selectRaw('order_id, SUM(qty) as total_qty')
            ->groupBy('order_id')
            ->get();

        $out = [];
        foreach ($sums as $row) {
            $qty = max(0.0, (float) ($row->total_qty ?? 0));
            $out[(string) $row->order_id] = round(max(1.0, $qty * 1.5), 1);
        }

        return $out;
    }

    /**
     * @param  list<string>  $transferIds
     * @return array<string, float>
     */
    private function estimateTransferLoads(array $transferIds): array
    {
        if ($transferIds === [] || ! Schema::hasTable('stock_transfer_lines')) {
            return [];
        }

        $sums = DB::table('stock_transfer_lines')
            ->whereIn('transfer_id', $transferIds)
            ->selectRaw('transfer_id, SUM(qty) as total_qty')
            ->groupBy('transfer_id')
            ->get();

        $out = [];
        foreach ($sums as $row) {
            $qty = max(0.0, (float) ($row->total_qty ?? 0));
            $out[(string) $row->transfer_id] = round(max(10.0, $qty * 2.0), 1);
        }

        return $out;
    }

    /**
     * @param  Collection<string, object>  $storesById
     * @return array{address: ?string, lat: ?float, lng: ?float}
     */
    private function extractOrderLocation(object $order, Collection $storesById): array
    {
        $address = ! empty($order->address_snapshot)
            ? (is_string($order->address_snapshot) ? (json_decode($order->address_snapshot, true) ?: []) : (array) $order->address_snapshot)
            : [];

        $lat = isset($order->latitude) && is_numeric($order->latitude)
            ? (float) $order->latitude
            : (isset($address['latitude']) && is_numeric($address['latitude'])
                ? (float) $address['latitude']
                : (isset($address['lat']) && is_numeric($address['lat']) ? (float) $address['lat'] : null));

        $lng = isset($order->longitude) && is_numeric($order->longitude)
            ? (float) $order->longitude
            : (isset($address['longitude']) && is_numeric($address['longitude'])
                ? (float) $address['longitude']
                : (isset($address['lng']) && is_numeric($address['lng']) ? (float) $address['lng'] : null));

        $store = $order->store_id ? $storesById->get((string) $order->store_id) : null;
        $line = (string) (
            $address['address']
            ?? $address['address_line']
            ?? $address['formatted_address']
            ?? $address['line1']
            ?? ''
        );
        $city = (string) ($address['city'] ?? ($store->city ?? ''));
        $pincode = (string) ($address['pincode'] ?? '');

        $parts = array_filter([trim($line), trim($city), trim($pincode)], static fn (string $v): bool => $v !== '');
        $formatted = $parts !== [] ? implode(', ', $parts) : null;

        return [
            'address' => $formatted,
            'lat' => ($lat !== null && $lng !== null) ? $lat : null,
            'lng' => ($lat !== null && $lng !== null) ? $lng : null,
        ];
    }

    /**
     * @return array{name: ?string, address: ?string, city: ?string, lat: ?float, lng: ?float}
     */
    private function extractStoreMeta(?object $store): array
    {
        if (! $store) {
            return ['name' => null, 'address' => null, 'city' => null, 'lat' => null, 'lng' => null];
        }

        $settings = ! empty($store->settings)
            ? (is_string($store->settings) ? (json_decode($store->settings, true) ?: []) : (array) $store->settings)
            : [];
        $onlineCfg = is_array($settings['online_store'] ?? null)
            ? $settings['online_store']
            : (is_array($settings['online_store_settings'] ?? null) ? $settings['online_store_settings'] : []);
        $contactCfg = is_array($onlineCfg['contact'] ?? null) ? $onlineCfg['contact'] : [];

        $lat = isset($store->lat) && is_numeric($store->lat)
            ? (float) $store->lat
            : (isset($contactCfg['storeLatitude']) && is_numeric($contactCfg['storeLatitude']) ? (float) $contactCfg['storeLatitude'] : null);
        $lng = isset($store->lng) && is_numeric($store->lng)
            ? (float) $store->lng
            : (isset($contactCfg['storeLongitude']) && is_numeric($contactCfg['storeLongitude']) ? (float) $contactCfg['storeLongitude'] : null);

        $line = trim((string) ($store->address_line ?? ($contactCfg['storeAddress'] ?? ($contactCfg['address'] ?? ''))));
        $city = trim((string) ($store->city ?? ($contactCfg['city'] ?? '')));
        $pincode = trim((string) ($store->pincode ?? ''));
        $parts = array_filter([$line, $city, $pincode], static fn (string $v): bool => $v !== '');

        return [
            'name' => (string) ($store->name ?? ''),
            'address' => $parts !== [] ? implode(', ', $parts) : ((string) ($store->name ?? '') ?: null),
            'city' => $city !== '' ? $city : null,
            'lat' => ($lat !== null && $lng !== null) ? $lat : null,
            'lng' => ($lat !== null && $lng !== null) ? $lng : null,
        ];
    }

    /**
     * @param  Collection<int, object>  $stores
     * @param  Collection<int, FleetVehicle>  $vehicles
     * @return array{lat: float, lng: float}
     */
    private function resolveDispatchCenter(Collection $stores, Collection $vehicles): array
    {
        $storeCoords = $stores
            ->map(fn (object $s): array => $this->extractStoreMeta($s))
            ->filter(fn (array $m): bool => $m['lat'] !== null && $m['lng'] !== null)
            ->values();

        if ($storeCoords->isNotEmpty()) {
            return [
                'lat' => round((float) $storeCoords->avg('lat'), 6),
                'lng' => round((float) $storeCoords->avg('lng'), 6),
            ];
        }

        $vehicleCoords = $vehicles->filter(fn (FleetVehicle $v): bool => $v->last_lat !== null && $v->last_lng !== null);
        if ($vehicleCoords->isNotEmpty()) {
            return [
                'lat' => round((float) $vehicleCoords->avg('last_lat'), 6),
                'lng' => round((float) $vehicleCoords->avg('last_lng'), 6),
            ];
        }

        return ['lat' => self::DEFAULT_CENTER_LAT, 'lng' => self::DEFAULT_CENTER_LNG];
    }

    /**
     * @return Collection<int, object>
     */
    private function tenantStores(string $tenantId): Collection
    {
        return DB::table('stores')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->orderByDesc('is_default')
            ->orderBy('created_at')
            ->get();
    }

    private function findTenantStore(string $tenantId, string $storeId): ?object
    {
        return DB::table('stores')
            ->where('tenant_id', $tenantId)
            ->where('id', $storeId)
            ->whereNull('deleted_at')
            ->first();
    }

    private function findActiveDriverProfile(string $tenantId, string $driverId): ?object
    {
        return DB::table('staff_profiles')
            ->leftJoin('users', 'users.id', '=', 'staff_profiles.user_id')
            ->where('staff_profiles.tenant_id', $tenantId)
            ->where('staff_profiles.id', $driverId)
            ->where('staff_profiles.status', 'active')
            ->first([
                'staff_profiles.id',
                'staff_profiles.user_id',
                'staff_profiles.display_name',
                'users.phone_e164',
            ]);
    }

    /**
     * @param  list<string>  $orderIds
     */
    private function syncOrdersDriver(string $tenantId, array $orderIds, object $driverRow, ?string $deliveryStatus): void
    {
        if ($orderIds === []) {
            return;
        }

        $now = now();
        $baseUpdate = [
            'delivery_staff_id' => (string) $driverRow->id,
            'delivery_staff_name' => (string) $driverRow->display_name,
            'delivery_staff_phone' => (string) ($driverRow->phone_e164 ?? ''),
            'updated_at' => $now,
        ];

        $orders = DB::table('orders')
            ->where('tenant_id', $tenantId)
            ->whereIn('id', $orderIds)
            ->whereNotIn('status', ['awaiting_payment', 'cancelled', 'rejected', 'voided', 'delivered', 'picked_up'])
            ->get(['id', 'status', 'fulfillment', 'delivery_status']);

        foreach ($orders as $order) {
            $update = $baseUpdate;
            $nextOrderStatus = (string) $order->status;
            $effectiveDeliveryStatus = $deliveryStatus;

            if ($deliveryStatus === 'assigned') {
                $update['delivery_status'] = 'assigned';
                if (in_array($nextOrderStatus, ['ready', 'delivery_failed'], true)) {
                    $nextOrderStatus = 'partner_assigned';
                    $update['status'] = 'partner_assigned';
                }
            } elseif ($deliveryStatus === 'out_for_delivery') {
                $update['delivery_status'] = 'out_for_delivery';
                if (in_array($nextOrderStatus, ['ready', 'partner_assigned', 'delivery_failed'], true)) {
                    $nextOrderStatus = 'out_for_delivery';
                    $update['status'] = 'out_for_delivery';
                    if (Schema::hasColumn('orders', 'packing_status')) {
                        $update['packing_status'] = 'collected';
                    }
                }
            }

            DB::table('orders')
                ->where('tenant_id', $tenantId)
                ->where('id', $order->id)
                ->update($update);

            if ($effectiveDeliveryStatus !== null && Schema::hasTable('deliveries')) {
                $existingDelivery = DB::table('deliveries')->where('order_id', $order->id)->first();
                $delData = [
                    'status' => $effectiveDeliveryStatus,
                    'updated_at' => $now,
                ];
                if ($effectiveDeliveryStatus === 'out_for_delivery' && (! $existingDelivery || empty($existingDelivery->otp_hash))) {
                    $otpCode = str_pad((string) random_int(0, 999999), 6, '0', STR_PAD_LEFT);
                    $encryptedOtp = Crypt::encryptString($otpCode);
                    $delData['otp_hash'] = hash_hmac('sha256', $otpCode, (string) config('app.key'));
                    $delData['otp_attempts'] = 0;
                    if (Schema::hasColumn('deliveries', 'otp_encrypted')) {
                        $delData['otp_encrypted'] = $encryptedOtp;
                    }
                    Cache::put("delivery_otp:{$order->id}", $encryptedOtp, now()->addDays(14));
                }

                if ($existingDelivery) {
                    DB::table('deliveries')->where('order_id', $order->id)->update($delData);
                } else {
                    DB::table('deliveries')->insert(array_merge([
                        'id' => (string) Str::uuid7(),
                        'tenant_id' => $tenantId,
                        'order_id' => $order->id,
                        'otp_hash' => '',
                        'otp_attempts' => 0,
                        'created_at' => $now,
                    ], $delData));
                }
            }

            if ($nextOrderStatus !== (string) $order->status && Schema::hasTable('order_status_events')) {
                DB::table('order_status_events')->insert([
                    'id' => (string) Str::uuid7(),
                    'order_id' => $order->id,
                    'from_status' => $order->status,
                    'to_status' => $nextOrderStatus,
                    'actor_id' => null,
                    'note' => $effectiveDeliveryStatus === 'out_for_delivery'
                        ? "Dispatched on fleet trip with driver {$driverRow->display_name}"
                        : "Assigned to fleet driver {$driverRow->display_name}",
                    'created_at' => $now,
                ]);
            }
        }
    }

    /**
     * Synchronize a linked customer_order through canonical PlaceOrder::transition() when Fleet dispatch
     * updates a stop or completes a trip.
     */
    private function syncFleetOrderStage(
        string $tenantId,
        string $orderId,
        string $targetStage,
        ?string $actorId = null,
        ?string $podPhotoUrl = null,
    ): void {
        try {
            app(TenantContext::class)->actingAsTenant($tenantId, function () use ($tenantId, $orderId, $targetStage, $actorId, $podPhotoUrl): void {
                $order = DB::table('orders')
                    ->where('tenant_id', $tenantId)
                    ->where('id', $orderId)
                    ->first();
                if (! $order || (string) ($order->fulfillment ?? '') !== 'delivery') {
                    return;
                }
                if (in_array((string) $order->status, ['awaiting_payment', 'cancelled', 'rejected', 'voided', 'delivered', 'picked_up'], true)) {
                    return;
                }

                $placeOrder = app(PlaceOrder::class);

                if ($targetStage === 'out_for_delivery') {
                    if (in_array((string) $order->status, ['ready', 'partner_assigned'], true)) {
                        $placeOrder->transition($tenantId, $orderId, 'out_for_delivery', $actorId, null, 'Dispatched on fleet trip', false);
                    }
                } elseif ($targetStage === 'arrived') {
                    if (in_array((string) $order->status, ['ready', 'partner_assigned'], true)) {
                        $placeOrder->transition($tenantId, $orderId, 'out_for_delivery', $actorId, null, 'Dispatched on fleet trip', false);
                    }
                    $curr = (string) (DB::table('orders')->where('id', $orderId)->value('status') ?? $order->status);
                    if (in_array($curr, ['ready', 'partner_assigned', 'out_for_delivery'], true)) {
                        $placeOrder->transition($tenantId, $orderId, 'arrived', $actorId, null, 'Arrived via fleet dispatch', false);
                    }
                } elseif ($targetStage === 'delivered') {
                    if (in_array((string) $order->status, ['ready', 'partner_assigned'], true)) {
                        $placeOrder->transition($tenantId, $orderId, 'out_for_delivery', $actorId, null, 'Dispatched on fleet trip', false);
                    }
                    $curr = (string) (DB::table('orders')->where('id', $orderId)->value('status') ?? $order->status);
                    if (in_array($curr, ['out_for_delivery', 'arrived'], true)) {
                        $placeOrder->transition($tenantId, $orderId, 'delivered', $actorId, null, 'Delivered via fleet trip', false);
                    }
                    if ($podPhotoUrl !== null && $podPhotoUrl !== '' && Schema::hasTable('deliveries') && Schema::hasColumn('deliveries', 'proof_photo_url')) {
                        DB::table('deliveries')
                            ->where('order_id', $orderId)
                            ->update(['proof_photo_url' => $podPhotoUrl, 'updated_at' => now()]);
                    }
                }
            });
        } catch (\Throwable $e) {
            Log::warning('FleetController order status sync skipped/failed', [
                'tenant_id' => $tenantId,
                'order_id' => $orderId,
                'stage' => $targetStage,
                'error' => $e->getMessage(),
            ]);
        }
    }

    /**
     * Synchronize a linked inter-branch stock transfer when a fleet trip stop completes.
     */
    private function syncFleetTransferCompleted(string $tenantId, string $transferId): void
    {
        if (! Schema::hasTable('stock_transfers')) {
            return;
        }

        try {
            app(TenantContext::class)->actingAsTenant($tenantId, function () use ($tenantId, $transferId): void {
                $transfer = DB::table('stock_transfers')
                    ->where('tenant_id', $tenantId)
                    ->where('id', $transferId)
                    ->first();
                if (! $transfer || ! in_array((string) $transfer->status, ['in_transit', 'dispatched', 'sent'], true)) {
                    return;
                }

                $toStore = Store::query()->withoutGlobalScopes()->where('id', $transfer->to_store_id)->first();
                $lines = Schema::hasTable('stock_transfer_lines')
                    ? DB::table('stock_transfer_lines')->where('transfer_id', $transferId)->get()
                    : collect();

                $itemIds = $lines->pluck('store_item_id')->filter()->unique()->values()->all();
                $allSourceItemsExist = $toStore !== null
                    && $itemIds !== []
                    && DB::table('store_items')->whereIn('id', $itemIds)->count() === count($itemIds);

                if ($allSourceItemsExist) {
                    $receiveLines = $lines->map(static function ($l): array {
                        $dispatched = (float) ($l->dispatched_qty ?? $l->qty ?? 0);
                        $already = (float) ($l->received_qty ?? 0);

                        return [
                            'line_id' => (string) $l->id,
                            'received_qty' => max(0.0, $dispatched - $already),
                        ];
                    })->values()->all();

                    app(ReceivePurchase::class)->receiveTransfer(
                        toStore: $toStore,
                        transferId: $transferId,
                        lines: $receiveLines,
                        varianceNotes: 'Received via Fleet trip completion',
                    );
                } else {
                    $trUpdate = [
                        'status' => 'received',
                        'updated_at' => now(),
                    ];
                    if (Schema::hasColumn('stock_transfers', 'received_at')) {
                        $trUpdate['received_at'] = now();
                    }
                    DB::table('stock_transfers')
                        ->where('tenant_id', $tenantId)
                        ->where('id', $transferId)
                        ->update($trUpdate);
                }
            });
        } catch (\Throwable $e) {
            Log::warning('FleetController transfer completion sync failed', [
                'tenant_id' => $tenantId,
                'transfer_id' => $transferId,
                'error' => $e->getMessage(),
            ]);
        }
    }

    private function generateTripNumber(string $tenantId): string
    {
        $prefix = 'TRP-'.now()->format('ymd').'-';
        for ($i = 0; $i < 10; $i++) {
            $candidate = $prefix.strtoupper(Str::random(4));
            $exists = FleetTrip::query()
                ->where('tenant_id', $tenantId)
                ->where('trip_number', $candidate)
                ->exists();
            if (! $exists) {
                return $candidate;
            }
        }

        return $prefix.strtoupper(substr(str_replace('-', '', (string) Str::uuid7()), 0, 6));
    }

    private function makeInitials(string $name): string
    {
        $parts = preg_split('/\s+/', trim($name)) ?: [];
        $parts = array_values(array_filter($parts, static fn (string $p): bool => $p !== ''));
        if ($parts === []) {
            return 'DR';
        }
        if (count($parts) === 1) {
            return strtoupper(mb_substr($parts[0], 0, 2));
        }

        return strtoupper(mb_substr($parts[0], 0, 1).mb_substr($parts[count($parts) - 1], 0, 1));
    }

    private function tenantId(Request $request): ?string
    {
        $tenantId = app(TenantContext::class)->id();
        if (! $tenantId && $request->hasSession()) {
            $fromSession = $request->session()->get('tenant_id');
            if (is_string($fromSession) && trim($fromSession) !== '') {
                $tenantId = $fromSession;
            }
        }
        if (! $tenantId && $request->user()) {
            $fromStaff = DB::table('staff_profiles')
                ->where('user_id', $request->user()->id)
                ->where('status', 'active')
                ->value('tenant_id');
            if (is_string($fromStaff) && trim($fromStaff) !== '') {
                $tenantId = $fromStaff;
            }
        }

        return is_string($tenantId) && trim($tenantId) !== '' ? trim($tenantId) : null;
    }
}
