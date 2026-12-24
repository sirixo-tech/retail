<?php

declare(strict_types=1);

namespace App\Modules\Fleet\Models;

use App\Modules\Tenancy\Models\Store;
use App\Support\Tenancy\BelongsToTenant;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Support\Str;

class FleetTrip extends Model
{
    use BelongsToTenant, HasUuids;

    /** @var list<string> */
    public const TRIP_KINDS = [
        'customer_delivery',
        'branch_replenishment',
        'mixed',
        'morning_subscription',
    ];

    /** @var list<string> */
    public const STATUSES = [
        'planned',
        'in_transit',
        'delayed',
        'on_hold',
        'completed',
        'cancelled',
    ];

    /** @var list<string> */
    public const ACTIVE_STATUSES = [
        'planned',
        'in_transit',
        'delayed',
        'on_hold',
    ];

    public $incrementing = false;

    protected $keyType = 'string';

    protected $table = 'fleet_trips';

    protected $fillable = [
        'tenant_id',
        'origin_store_id',
        'vehicle_id',
        'driver_id',
        'trip_number',
        'trip_kind',
        'status',
        'total_load_kg',
        'total_distance_km',
        'remaining_distance_km',
        'planned_start_at',
        'started_at',
        'eta_at',
        'completed_at',
        'route_polyline',
        'notes',
    ];

    protected function casts(): array
    {
        return [
            'total_load_kg' => 'float',
            'total_distance_km' => 'float',
            'remaining_distance_km' => 'float',
            'planned_start_at' => 'datetime',
            'started_at' => 'datetime',
            'eta_at' => 'datetime',
            'completed_at' => 'datetime',
        ];
    }

    public function newUniqueId(): string
    {
        return (string) Str::uuid7();
    }

    public function vehicle(): BelongsTo
    {
        return $this->belongsTo(FleetVehicle::class, 'vehicle_id')->withTrashed();
    }

    public function originStore(): BelongsTo
    {
        return $this->belongsTo(Store::class, 'origin_store_id');
    }

    public function stops(): HasMany
    {
        return $this->hasMany(FleetTripStop::class, 'trip_id')->orderBy('sequence');
    }

    public function telemetryLogs(): HasMany
    {
        return $this->hasMany(FleetTelemetryLog::class, 'trip_id');
    }
}
