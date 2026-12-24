<?php

declare(strict_types=1);

namespace App\Modules\Fleet\Models;

use App\Modules\Tenancy\Models\Store;
use App\Support\Tenancy\BelongsToTenant;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Database\Eloquent\SoftDeletes;
use Illuminate\Support\Str;

class FleetVehicle extends Model
{
    use BelongsToTenant, HasUuids, SoftDeletes;

    /** @var list<string> */
    public const VEHICLE_TYPES = [
        'two_wheeler',
        'ev_three_wheeler',
        'cargo_van',
        'mini_truck',
        'box_truck',
        'heavy_truck',
        'reefer_truck',
    ];

    /** @var list<string> */
    public const FUEL_TYPES = [
        'petrol',
        'diesel',
        'cng',
        'electric',
    ];

    /** @var list<string> */
    public const STATUSES = [
        'idle',
        'in_transit',
        'delayed',
        'maintenance',
        'inactive',
    ];

    /** @var list<string> */
    public const TELEMETRY_PRIORITIES = [
        'hardware_primary',
        'driver_primary',
        'latest_wins',
    ];

    public $incrementing = false;

    protected $keyType = 'string';

    protected $table = 'fleet_vehicles';

    protected $fillable = [
        'tenant_id',
        'home_store_id',
        'code',
        'registration_number',
        'name',
        'vehicle_type',
        'color_hex',
        'max_load_kg',
        'fuel_type',
        'fuel_level_pct',
        'assigned_driver_id',
        'status',
        'last_lat',
        'last_lng',
        'last_heading_deg',
        'last_speed_kmh',
        'last_telemetry_at',
        'insurance_expires_on',
        'rc_number',
        'notes',
        'is_cold_chain',
        'target_temp_min_c',
        'target_temp_max_c',
        'speed_limit_kmh',
        'telemetry_priority',
        'last_telemetry_source',
        'last_hardware_gps_at',
        'last_driver_gps_at',
        'last_ignition_on',
        'last_temp_c',
        'last_door_open',
        'last_odometer_km',
        'last_battery_v',
    ];

    protected function casts(): array
    {
        return [
            'max_load_kg' => 'float',
            'fuel_level_pct' => 'integer',
            'last_lat' => 'float',
            'last_lng' => 'float',
            'last_heading_deg' => 'float',
            'last_speed_kmh' => 'float',
            'last_telemetry_at' => 'datetime',
            'insurance_expires_on' => 'date:Y-m-d',
            'is_cold_chain' => 'boolean',
            'target_temp_min_c' => 'float',
            'target_temp_max_c' => 'float',
            'speed_limit_kmh' => 'integer',
            'last_hardware_gps_at' => 'datetime',
            'last_driver_gps_at' => 'datetime',
            'last_ignition_on' => 'boolean',
            'last_temp_c' => 'float',
            'last_door_open' => 'boolean',
            'last_odometer_km' => 'float',
            'last_battery_v' => 'float',
        ];
    }

    public function newUniqueId(): string
    {
        return (string) Str::uuid7();
    }

    public function homeStore(): BelongsTo
    {
        return $this->belongsTo(Store::class, 'home_store_id');
    }

    public function trips(): HasMany
    {
        return $this->hasMany(FleetTrip::class, 'vehicle_id');
    }

    public function activeTrip(): HasOne
    {
        return $this->hasOne(FleetTrip::class, 'vehicle_id')
            ->whereIn('status', FleetTrip::ACTIVE_STATUSES)
            ->latest('created_at');
    }

    public function telemetryLogs(): HasMany
    {
        return $this->hasMany(FleetTelemetryLog::class, 'vehicle_id');
    }
}
