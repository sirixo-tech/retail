<?php

declare(strict_types=1);

namespace App\Modules\Promotions\Models;

use App\Support\Tenancy\BelongsToTenant;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Str;

class Promotion extends Model
{
    use BelongsToTenant, HasUuids;

    /** @var list<string> */
    public const PROMO_TYPES = [
        'discount',
        'bogo',
        'buy_x_get_y',
        'slab_discount',
        'bundle_price',
        'happy_hour',
        'cart_threshold_freebie',
    ];

    /** @var list<string> */
    public const STATUSES = [
        'active',
        'draft',
        'paused',
    ];

    /** @var list<string> */
    public const DISCOUNT_TYPES = [
        'percent',
        'fixed',
    ];

    /** @var list<string> */
    public const CHANNELS = [
        'all',
        'pos',
        'online',
        'kiosk',
    ];

    /** @var list<string> */
    public const SCOPES = [
        'any',
        'same',
        'item',
        'category',
        'brand',
    ];

    public $incrementing = false;

    protected $keyType = 'string';

    protected $table = 'promotions';

    protected $fillable = [
        'tenant_id',
        'name',
        'description',
        'code',
        'promo_type',
        'status',
        'discount_type',
        'discount_amount_paise',
        'channels',
        'store_ids',
        'buy_scope',
        'buy_target_ids',
        'buy_qty',
        'get_scope',
        'get_target_ids',
        'get_qty',
        'get_discount_bps',
        'slab_tiers_json',
        'min_cart_paise',
        'min_item_count',
        'max_discount_paise',
        'max_redemptions',
        'per_customer_limit',
        'days_of_week',
        'start_time',
        'end_time',
        'starts_at',
        'ends_at',
        'priority',
        'stackable',
        'is_active',
        'redemption_count',
    ];

    protected function casts(): array
    {
        return [
            'discount_amount_paise' => 'integer',
            'channels' => 'array',
            'store_ids' => 'array',
            'buy_target_ids' => 'array',
            'buy_qty' => 'float',
            'get_target_ids' => 'array',
            'get_qty' => 'float',
            'get_discount_bps' => 'integer',
            'slab_tiers_json' => 'array',
            'min_cart_paise' => 'integer',
            'min_item_count' => 'integer',
            'max_discount_paise' => 'integer',
            'max_redemptions' => 'integer',
            'per_customer_limit' => 'integer',
            'days_of_week' => 'array',
            'starts_at' => 'datetime',
            'ends_at' => 'datetime',
            'priority' => 'integer',
            'stackable' => 'boolean',
            'is_active' => 'boolean',
            'redemption_count' => 'integer',
        ];
    }

    public function newUniqueId(): string
    {
        return (string) Str::uuid7();
    }
}
