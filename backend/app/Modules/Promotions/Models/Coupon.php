<?php

namespace App\Modules\Promotions\Models;

use App\Support\Tenancy\BelongsToTenant;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Str;

class Coupon extends Model
{
    use BelongsToTenant, HasUuids;

    public $incrementing = false;

    protected $keyType = 'string';

    protected $table = 'coupons';

    protected $fillable = [
        'tenant_id',
        'code',
        'kind',
        'value',
        'status',
        'description',
        'max_redemptions',
        'redeemed_count',
        'per_customer_limit',
        'expires_at',
        'buy_qty',
        'get_qty',
        'min_order_paise',
        'max_discount_paise',
        'applies_to_pos',
        'rule_json',
    ];

    public function newUniqueId(): string
    {
        return (string) Str::uuid7();
    }
}
