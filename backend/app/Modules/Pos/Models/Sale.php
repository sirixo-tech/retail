<?php

namespace App\Modules\Pos\Models;

use App\Modules\Customers\Models\Customer;
use App\Support\Tenancy\BelongsToTenant;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Support\Str;

class Sale extends Model
{
    use BelongsToTenant, HasUuids;

    public $incrementing = false;

    protected $keyType = 'string';

    protected $table = 'sales';

    protected $fillable = [
        'tenant_id',
        'store_id',
        'fulfilling_store_id',
        'counter_id',
        'shift_id',
        'order_id',
        'customer_id',
        'cashier_id',
        'number',
        'token_number',
        'client_uuid',
        'channel',
        'status',
        'packing_status',
        'gst_pricing_mode',
        'subtotal_paise',
        'discount_paise',
        'shipping_paise',
        'cgst_paise',
        'sgst_paise',
        'igst_paise',
        'cess_paise',
        'round_off_paise',
        'total_paise',
        'cancel_reason',
        'cancel_comments',
        'cancelled_by',
        'cancelled_at',
        'refund_status',
        'refunded_paise',
        'refunded_at',
    ];

    public function newUniqueId(): string
    {
        return (string) Str::uuid7();
    }

    public function customer(): BelongsTo
    {
        return $this->belongsTo(Customer::class, 'customer_id');
    }

    public function lines(): HasMany
    {
        return $this->hasMany(SaleLine::class, 'sale_id');
    }
}
