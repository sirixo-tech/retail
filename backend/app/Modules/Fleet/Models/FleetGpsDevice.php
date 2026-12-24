<?php

declare(strict_types=1);

namespace App\Modules\Fleet\Models;

use App\Support\Tenancy\BelongsToTenant;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\SoftDeletes;
use Illuminate\Support\Str;

class FleetGpsDevice extends Model
{
    use BelongsToTenant, HasUuids, SoftDeletes;

    /** @var list<string> */
    public const PROVIDERS = [
        'traccar',
        'osmand',
        'teltonika',
        'concox_gt06',
        'ais140',
        'obd2',
        'fleetx',
        'loconav',
        'generic_webhook',
        'mqtt',
    ];

    /** @var list<string> */
    public const AUTH_MODES = [
        'hmac_sha256',
        'device_token',
        'tenant_webhook_imei',
    ];

    /** @var list<string> */
    public const STATUSES = [
        'provisioned',
        'online',
        'offline',
        'tampered',
        'disabled',
    ];

    public $incrementing = false;

    protected $keyType = 'string';

    protected $table = 'fleet_gps_devices';

    protected $fillable = [
        'tenant_id',
        'vehicle_id',
        'imei',
        'serial_number',
        'device_model',
        'sim_msisdn',
        'sim_iccid',
        'provider',
        'auth_mode',
        'ingest_token_hash',
        'webhook_secret_encrypted',
        'has_ignition_sensor',
        'has_temp_sensor',
        'has_fuel_sensor',
        'has_door_sensor',
        'has_obd2',
        'status',
        'last_seen_at',
        'last_ip',
        'last_battery_v',
        'last_ext_power_v',
        'last_gsm_signal_pct',
        'last_satellites',
        'firmware_version',
        'last_raw_payload',
    ];

    protected $hidden = [
        'ingest_token_hash',
        'webhook_secret_encrypted',
    ];

    protected function casts(): array
    {
        return [
            'has_ignition_sensor' => 'boolean',
            'has_temp_sensor' => 'boolean',
            'has_fuel_sensor' => 'boolean',
            'has_door_sensor' => 'boolean',
            'has_obd2' => 'boolean',
            'last_seen_at' => 'datetime',
            'last_battery_v' => 'float',
            'last_ext_power_v' => 'float',
            'last_gsm_signal_pct' => 'integer',
            'last_satellites' => 'integer',
            'last_raw_payload' => 'array',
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
}
