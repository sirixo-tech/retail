<?php

declare(strict_types=1);

namespace App\Modules\Fleet\Models;

use App\Support\Tenancy\BelongsToTenant;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Str;

class FleetGeofence extends Model
{
    use BelongsToTenant, HasUuids;

    /** @var list<string> */
    public const ZONE_TYPES = [
        'depot',
        'warehouse',
        'delivery_zone',
        'restricted',
        'customer_hub',
    ];

    /** @var list<string> */
    public const SHAPES = [
        'circle',
        'polygon',
    ];

    public $incrementing = false;

    protected $keyType = 'string';

    protected $table = 'fleet_geofences';

    protected $fillable = [
        'tenant_id',
        'store_id',
        'name',
        'zone_type',
        'shape',
        'center_lat',
        'center_lng',
        'radius_m',
        'polygon_coords',
        'alert_on_enter',
        'alert_on_exit',
        'is_active',
        'applies_to_vehicle_ids',
    ];

    protected function casts(): array
    {
        return [
            'center_lat' => 'float',
            'center_lng' => 'float',
            'radius_m' => 'integer',
            'polygon_coords' => 'array',
            'alert_on_enter' => 'boolean',
            'alert_on_exit' => 'boolean',
            'is_active' => 'boolean',
            'applies_to_vehicle_ids' => 'array',
        ];
    }

    public function newUniqueId(): string
    {
        return (string) Str::uuid7();
    }
}
