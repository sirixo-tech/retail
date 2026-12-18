<?php

declare(strict_types=1);

namespace App\Modules\Orders\Models;

use App\Modules\Tenancy\Models\Store;
use App\Support\Tenancy\BelongsToTenant;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Support\Str;

class OrderFulfillment extends Model
{
    use BelongsToTenant, HasUuids;

    public $incrementing = false;

    protected $keyType = 'string';

    protected $table = 'order_fulfillments';

    protected $fillable = [
        'tenant_id',
        'order_id',
        'store_id',
        'fulfillment_number',
        'leg_index',
        'status',
        'subtotal_paise',
        'tax_paise',
        'total_paise',
        'distance_km',
        'eta_minutes',
        'routing_meta',
        'printed_at',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'leg_index' => 'integer',
            'subtotal_paise' => 'integer',
            'tax_paise' => 'integer',
            'total_paise' => 'integer',
            'distance_km' => 'float',
            'eta_minutes' => 'integer',
            'routing_meta' => 'array',
            'printed_at' => 'datetime',
        ];
    }

    public function newUniqueId(): string
    {
        return (string) Str::uuid7();
    }

    /**
     * @return BelongsTo<Order, $this>
     */
    public function order(): BelongsTo
    {
        return $this->belongsTo(Order::class, 'order_id');
    }

    /**
     * @return BelongsTo<Store, $this>
     */
    public function store(): BelongsTo
    {
        return $this->belongsTo(Store::class, 'store_id');
    }
}
