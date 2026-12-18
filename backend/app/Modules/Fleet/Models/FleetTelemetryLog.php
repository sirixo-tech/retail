<?php

declare(strict_types=1);

namespace App\Modules\Fleet\Models;

use App\Support\Tenancy\BelongsToTenant;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Support\Str;

class FleetTelemetryLog extends Model
{
    use BelongsToTenant, HasUuids;

    public $incrementing = false;

    public $timestamps = false;

    protected $keyType = 'string';

    protected $table = 'fleet_telemetry_logs';

    protected $fillable = [
        'tenant_id',
        'vehicle_id',
        'trip_id',
        'driver_id',
        'lat',
        'lng',
        'speed_kmh',
        'heading_deg',
        'fuel_level_pct',
        'accuracy_m',
        'recorded_at',
    ];

    protected function casts(): array
    {
        return [
            'lat' => 'float',
            'lng' => 'float',
            'speed_kmh' => 'float',
            'heading_deg' => 'float',
            'fuel_level_pct' => 'integer',
            'accuracy_m' => 'float',
            'recorded_at' => 'datetime',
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

    public function trip(): BelongsTo
    {
        return $this->belongsTo(FleetTrip::class, 'trip_id');
    }
}
