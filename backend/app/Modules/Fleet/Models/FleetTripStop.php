<?php

declare(strict_types=1);

namespace App\Modules\Fleet\Models;

use App\Modules\Orders\Models\Order;
use App\Modules\Tenancy\Models\Store;
use App\Support\Tenancy\BelongsToTenant;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Support\Str;

class FleetTripStop extends Model
{
    use BelongsToTenant, HasUuids;

    /** @var list<string> */
    public const STOP_TYPES = [
        'hub_pickup',
        'customer_order',
        'branch_transfer',
        'org_indent',
        'subscription_drop',
    ];

    /** @var list<string> */
    public const STATUSES = [
        'pending',
        'en_route',
        'arrived',
        'completed',
        'delayed',
        'skipped',
        'on_hold',
    ];

    public $incrementing = false;

    protected $keyType = 'string';

    protected $table = 'fleet_trip_stops';

    protected $fillable = [
        'tenant_id',
        'trip_id',
        'sequence',
        'stop_type',
        'order_id',
        'stock_transfer_id',
        'store_id',
        'label',
        'address',
        'lat',
        'lng',
        'load_kg',
        'status',
        'eta_at',
        'arrived_at',
        'completed_at',
        'delay_reason',
        'pod_photo_url',
    ];

    protected function casts(): array
    {
        return [
            'sequence' => 'integer',
            'lat' => 'float',
            'lng' => 'float',
            'load_kg' => 'float',
            'eta_at' => 'datetime',
            'arrived_at' => 'datetime',
            'completed_at' => 'datetime',
        ];
    }

    public function newUniqueId(): string
    {
        return (string) Str::uuid7();
    }

    public function trip(): BelongsTo
    {
        return $this->belongsTo(FleetTrip::class, 'trip_id');
    }

    public function order(): BelongsTo
    {
        return $this->belongsTo(Order::class, 'order_id');
    }

    public function store(): BelongsTo
    {
        return $this->belongsTo(Store::class, 'store_id');
    }
}
