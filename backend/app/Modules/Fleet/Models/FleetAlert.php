<?php

declare(strict_types=1);

namespace App\Modules\Fleet\Models;

use App\Support\Tenancy\BelongsToTenant;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Support\Str;

class FleetAlert extends Model
{
    use BelongsToTenant, HasUuids;

    /** @var list<string> */
    public const ALERT_TYPES = [
        'overspeed',
        'geofence_enter',
        'geofence_exit',
        'temp_breach_high',
        'temp_breach_low',
        'door_open_breach',
        'gps_offline',
        'power_cut_tamper',
        'sos_panic',
        'harsh_braking',
        'unauthorized_movement',
        'eta_delayed',
    ];

    /** @var list<string> */
    public const SEVERITIES = [
        'info',
        'warning',
        'critical',
    ];

    /** @var list<string> */
    public const STATUSES = [
        'open',
        'acknowledged',
        'resolved',
    ];

    public $incrementing = false;

    protected $keyType = 'string';

    protected $table = 'fleet_alerts';

    protected $fillable = [
        'tenant_id',
        'vehicle_id',
        'device_id',
        'trip_id',
        'driver_id',
        'alert_type',
        'severity',
        'title',
        'message',
        'lat',
        'lng',
        'metric_value',
        'threshold_value',
        'status',
        'acknowledged_by',
        'acknowledged_at',
        'resolved_at',
        'metadata',
    ];

    protected function casts(): array
    {
        return [
            'lat' => 'float',
            'lng' => 'float',
            'metric_value' => 'float',
            'threshold_value' => 'float',
            'acknowledged_at' => 'datetime',
            'resolved_at' => 'datetime',
            'metadata' => 'array',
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

    public function device(): BelongsTo
    {
        return $this->belongsTo(FleetGpsDevice::class, 'device_id')->withTrashed();
    }
}
