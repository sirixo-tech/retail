<?php

declare(strict_types=1);

namespace App\Modules\Catalog\Models;

use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Tenancy\Models\Store;
use App\Support\Tenancy\BelongsToTenant;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Support\Str;

class RecommendationRule extends Model
{
    use BelongsToTenant, HasUuids;

    public $incrementing = false;

    protected $keyType = 'string';

    protected $table = 'recommendation_rules';

    protected $fillable = [
        'tenant_id',
        'store_id',
        'title',
        'headline',
        'trigger_type',
        'trigger_item_id',
        'trigger_category_id',
        'min_cart_paise',
        'rule_kind',
        'suggested_item_ids',
        'channels',
        'hide_out_of_stock',
        'is_active',
        'priority',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'min_cart_paise' => 'integer',
            'suggested_item_ids' => 'array',
            'channels' => 'array',
            'hide_out_of_stock' => 'boolean',
            'is_active' => 'boolean',
            'priority' => 'integer',
        ];
    }

    public function newUniqueId(): string
    {
        return (string) Str::uuid7();
    }

    /**
     * @return BelongsTo<Store, $this>
     */
    public function store(): BelongsTo
    {
        return $this->belongsTo(Store::class, 'store_id');
    }

    /**
     * @return BelongsTo<StoreItem, $this>
     */
    public function triggerItem(): BelongsTo
    {
        return $this->belongsTo(StoreItem::class, 'trigger_item_id');
    }
}
