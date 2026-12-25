<?php

namespace App\Modules\Printing\Models;

use App\Support\Tenancy\BelongsToTenant;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\SoftDeletes;

class Printer extends Model
{
    use BelongsToTenant, SoftDeletes;

    protected $table = 'printers';

    protected $keyType = 'string';

    public $incrementing = false;

    protected $fillable = [
        'id',
        'tenant_id',
        'store_id',
        'name',
        'transport',
        'driver',
        'connection_params',
        'device_token',
        'device_token_hash',
        'status',
        'is_active',
        'is_default',
        'is_pos_receipt',
        'last_heartbeat_at',
        'last_printed_at',
    ];

    protected $hidden = [
        'device_token',
        'device_token_hash',
    ];

    protected $casts = [
        'connection_params' => 'array',
        'is_active' => 'boolean',
        'is_default' => 'boolean',
        'is_pos_receipt' => 'boolean',
        'last_heartbeat_at' => 'datetime',
        'last_printed_at' => 'datetime',
    ];
}
