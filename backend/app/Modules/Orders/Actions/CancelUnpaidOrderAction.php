<?php

namespace App\Modules\Orders\Actions;

use App\Modules\Inventory\Actions\ReserveStock;
use App\Modules\Promotions\Services\GiftCardService;
use App\Modules\Promotions\Services\PromotionEngineService;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * Atomically cancels an unpaid awaiting_payment order and releases all holds:
 * stock reservations, coupon redemptions, loyalty redemption holds, and delivery slot capacity.
 */
class CancelUnpaidOrderAction
{
    public function __construct(
        private ReserveStock $reservations,
    ) {}

    public function execute(
        string $orderId,
        string $reason = 'Payment failed or cancelled by customer',
        ?string $failureCode = null,
        bool $markPaymentFailed = true
    ): bool {
        return DB::transaction(function () use ($orderId, $reason, $failureCode, $markPaymentFailed): bool {
            $order = DB::table('orders')->where('id', $orderId)->lockForUpdate()->first();
            if (! $order) {
                return false;
            }

            // Never cancel an order whose payment was already captured or already terminal.
            if ($order->payment_status === 'captured' || $order->payment_status === 'paid') {
                return false;
            }
            if (in_array((string) $order->status, ['cancelled', 'rejected', 'delivered', 'picked_up'], true)) {
                return false;
            }
            if ((string) $order->status !== 'awaiting_payment') {
                return false;
            }

            $orderUpdate = [
                'status' => 'cancelled',
                'payment_status' => $markPaymentFailed ? 'failed' : (string) $order->payment_status,
                'updated_at' => now(),
            ];
            if (Schema::hasColumn('orders', 'cancelled_at')) {
                $orderUpdate['cancelled_at'] = now();
            }
            if (Schema::hasColumn('orders', 'cancel_reason')) {
                $orderUpdate['cancel_reason'] = Str::limit($reason, 240, '');
            }
            DB::table('orders')->where('id', $order->id)->update($orderUpdate);

            // 1. Mark linked unpaid payment records as failed.
            if ($markPaymentFailed && Schema::hasTable('payments')) {
                $payUpdate = [
                    'status' => 'failed',
                    'updated_at' => now(),
                ];
                if (Schema::hasColumn('payments', 'failure_code')) {
                    $payUpdate['failure_code'] = $failureCode ?: 'payment_failed';
                }
                if (Schema::hasColumn('payments', 'failure_reason')) {
                    $payUpdate['failure_reason'] = Str::limit($reason, 240, '');
                }
                if (Schema::hasColumn('payments', 'failed_at')) {
                    $payUpdate['failed_at'] = now();
                }
                DB::table('payments')
                    ->where('order_id', $order->id)
                    ->whereNotIn('status', ['captured', 'paid', 'refunded'])
                    ->update($payUpdate);
            }

            // 2. Release reserved stock back to available inventory.
            $this->reservations->release((string) $order->id);

            // 3. Release coupon redemption and decrement coupons.redeemed_count safely.
            if (Schema::hasTable('coupon_redemptions')) {
                $redemption = DB::table('coupon_redemptions')
                    ->where('order_id', $order->id)
                    ->whereIn('status', ['reserved', 'applied'])
                    ->lockForUpdate()
                    ->first();
                if ($redemption) {
                    DB::table('coupon_redemptions')->where('id', $redemption->id)->update([
                        'status' => 'released',
                        'updated_at' => now(),
                    ]);
                    $coupon = DB::table('coupons')->where('id', $redemption->coupon_id)->lockForUpdate()->first();
                    if ($coupon && (int) $coupon->redeemed_count > 0) {
                        DB::table('coupons')->where('id', $coupon->id)->update([
                            'redeemed_count' => max(0, (int) $coupon->redeemed_count - 1),
                            'updated_at' => now(),
                        ]);
                    }
                }
            } elseif (Schema::hasColumn('orders', 'coupon_id') && ! empty($order->coupon_id)) {
                $coupon = DB::table('coupons')->where('id', $order->coupon_id)->lockForUpdate()->first();
                if ($coupon && (int) $coupon->redeemed_count > 0) {
                    DB::table('coupons')->where('id', $coupon->id)->update([
                        'redeemed_count' => max(0, (int) $coupon->redeemed_count - 1),
                        'updated_at' => now(),
                    ]);
                }
            }

            // 3b. Release any promotion redemptions held on the unpaid order.
            app(PromotionEngineService::class)->releaseRedemptions(
                (string) $order->tenant_id,
                (string) $order->id,
                ! empty($order->sale_id) ? (string) $order->sale_id : null,
            );

            // 4. Refund any redeemed loyalty points held on the unpaid order.
            $redeemed = Schema::hasColumn('orders', 'loyalty_points_redeemed')
                ? (int) ($order->loyalty_points_redeemed ?? 0)
                : 0;
            $customerId = Schema::hasColumn('orders', 'customer_id') ? ($order->customer_id ?? null) : null;
            if ($redeemed > 0 && $customerId) {
                $cust = DB::table('customers')->where('id', $customerId)->lockForUpdate()->first();
                if ($cust) {
                    DB::table('customers')->where('id', $cust->id)->increment('loyalty_points', $redeemed);
                    if (Schema::hasTable('loyalty_entries')) {
                        DB::table('loyalty_entries')->insert([
                            'id' => (string) Str::uuid7(),
                            'tenant_id' => $order->tenant_id,
                            'customer_id' => $cust->id,
                            'sale_id' => $order->id,
                            'direction' => 'refund',
                            'points' => $redeemed,
                            'created_at' => now(),
                        ]);
                    }
                }
                DB::table('orders')->where('id', $order->id)->update([
                    'loyalty_points_redeemed' => 0,
                    'updated_at' => now(),
                ]);
            }

            // 4b. Restore any Gift Card balance redeemed on the unpaid prepaid order.
            app(GiftCardService::class)->restoreForSaleOrOrder(
                (string) $order->tenant_id,
                null,
                (string) $order->id,
                null,
                'Gift card restored: unpaid prepaid order cancelled',
            );

            // 5. Append audit event on order timeline.
            if (Schema::hasTable('order_status_events')) {
                DB::table('order_status_events')->insert([
                    'id' => (string) Str::uuid7(),
                    'order_id' => $order->id,
                    'from_status' => 'awaiting_payment',
                    'to_status' => 'cancelled',
                    'actor_id' => null,
                    'note' => Str::limit($reason, 240, ''),
                    'created_at' => now(),
                ]);
            }

            return true;
        });
    }
}
