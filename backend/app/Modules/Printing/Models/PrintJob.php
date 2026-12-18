<?php

namespace App\Modules\Printing\Models;

use App\Support\Tenancy\BelongsToTenant;
use Illuminate\Database\Eloquent\Model;

class PrintJob extends Model
{
    use BelongsToTenant;

    protected $table = 'print_jobs';

    protected $keyType = 'string';

    public $incrementing = false;

    protected $fillable = [
        'id',
        'tenant_id',
        'store_id',
        'kind',
        'sale_id',
        'order_id',
        'department_id',
        'printer_id',
        'sequence',
        'command_plan',
        'cut',
        'drawer',
        'status',
        'purpose',
        'trigger_source',
        'failure_reason',
        'acknowledged_at',
        'retry_count',
        'next_retry_at',
        'expires_at',
        'claimed_at',
        'claimed_by_agent',
    ];

    protected $casts = [
        'drawer' => 'boolean',
        'command_plan' => 'array',
        'sequence' => 'integer',
        'acknowledged_at' => 'datetime',
        'next_retry_at' => 'datetime',
        'expires_at' => 'datetime',
        'claimed_at' => 'datetime',
        'retry_count' => 'integer',
    ];
}
