<?php

namespace App\Modules\Orders\Models;

use App\Support\Tenancy\BelongsToTenant;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Str;

class Order extends Model
{
    use BelongsToTenant, HasUuids;

    public $incrementing = false;

    protected $keyType = 'string';

    protected $table = 'orders';

    protected $fillable = [
        'tenant_id',
        'store_id',
        'allocated_store_id',
        'routing_decision_log',
        'fulfilling_tenant_id',
        'customer_id',
        'sale_id',
        'terminal_id',
        'number',
        'token_number',
        'channel',
        'status',
        'fulfillment',
        'packing_status',
        'customer_name',
        'customer_phone',
        'address_snapshot',
        'latitude',
        'longitude',
        'live_location_url',
        'order_notes',
        'subtotal_paise',
        'discount_paise',
        'delivery_fee_paise',
        'tip_paise',
        'total_paise',
        'payment_status',
        'payment_method',
        'payment_expires_at',
        'coupon_id',
        'coupon_code',
        'loyalty_points_redeemed',
        'loyalty_points_earned',
        'loyalty_settled_at',
        'pickup_qr',
        'qr_validated_at',
        'qr_validated_by',
        'delivery_staff_id',
        'delivery_staff_name',
        'delivery_staff_phone',
        'delivery_status',
        'delivery_slot_id',
        'delivery_slot_date',
        'delivery_promise_mode',
        'estimated_delivery_start_date',
        'estimated_delivery_date',
        'estimated_delivery_label',
        'estimated_delivery_note',
        'estimated_delivery_updated_at',
        'estimated_delivery_updated_by',
        'delivered_at',
        'cancel_reason',
        'cancel_comments',
        'cancelled_by',
        'cancelled_at',
        'refund_status',
        'refunded_paise',
        'refunded_at',
        'org_supply_settlement_type',
        'org_settlement_invoice_no',
        'org_settlement_total_paise',
    ];

    protected function casts(): array
    {
        return [
            'routing_decision_log' => 'array',
        ];
    }

    public function newUniqueId(): string
    {
        return (string) Str::uuid7();
    }
}
