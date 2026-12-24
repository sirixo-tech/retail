<?php

declare(strict_types=1);

namespace App\Modules\Customers\Models;

use App\Support\Tenancy\BelongsToTenant;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Str;

class ProductReview extends Model
{
    use BelongsToTenant, HasUuids;

    /** @var list<string> */
    public const STATUSES = ['published', 'pending', 'hidden'];

    public $incrementing = false;

    protected $keyType = 'string';

    protected $table = 'product_reviews';

    protected $fillable = [
        'tenant_id',
        'store_id',
        'store_item_id',
        'customer_id',
        'global_shopper_id',
        'order_id',
        'is_verified_purchase',
        'rating',
        'title',
        'body',
        'photo_urls',
        'status',
        'merchant_reply',
        'merchant_replied_at',
        'helpful_count',
    ];

    protected function casts(): array
    {
        return [
            'is_verified_purchase' => 'boolean',
            'rating' => 'integer',
            'photo_urls' => 'array',
            'merchant_replied_at' => 'datetime',
            'helpful_count' => 'integer',
        ];
    }

    public function newUniqueId(): string
    {
        return (string) Str::uuid7();
    }
}
