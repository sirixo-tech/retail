<?php

declare(strict_types=1);

namespace App\Modules\Orders\Actions;

use App\Modules\Customers\Actions\PostLoyalty;
use App\Modules\Customers\Support\CustomerWalletService;
use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Actions\ReserveStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Inventory\Services\ComboStockService;
use App\Modules\Notifications\StoreOrderNotifier;
use App\Modules\Payments\Services\PaymentGatewayService;
use App\Modules\Promotions\Services\GiftCardService;
use App\Modules\Tenancy\Models\Store;
use App\Support\Tenancy\TenantContext;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use RuntimeException;

class CancelOrderOrSale
{
    public function __construct(
        private ReserveStock $reservations,
        private PostStock $stock,
        private PostLoyalty $loyalty,
    ) {}

    /**
     * @param  array{reason?: string|null, comments?: string|null, refund?: bool, target_status?: string|null}  $input
     * @return array<string, mixed>
     */
    public function handle(string $tenantId, string $targetId, ?string $actorId, array $input): array
    {
        $reason = isset($input['reason']) ? trim((string) $input['reason']) : null;
        if ($reason === '') {
            $reason = null;
        }
        $comments = isset($input['comments']) ? trim((string) $input['comments']) : null;
        if ($comments === '') {
            $comments = null;
        }
        $refundRequested = (bool) ($input['refund'] ?? false);
        $rawTargetStatus = strtolower(trim((string) ($input['target_status'] ?? 'cancelled')));
        $targetStatus = in_array($rawTargetStatus, ['cancelled', 'rejected'], true) ? $rawTargetStatus : 'cancelled';

        $phase1 = DB::transaction(function () use ($tenantId, $targetId, $actorId, $reason, $comments, $refundRequested, $targetStatus): array {
            $order = DB::table('orders')
                ->where('id', $targetId)
                ->where('tenant_id', $tenantId)
                ->lockForUpdate()
                ->first();

            if ($order) {
                return $this->cancelOrder($order, $actorId, $reason, $comments, $refundRequested, $targetStatus);
            }

            $sale = DB::table('sales')
                ->where('id', $targetId)
                ->where('tenant_id', $tenantId)
                ->whereNull('order_id')
                ->lockForUpdate()
                ->first();

            if ($sale) {
                return [
                    'needs_gateway_refund' => false,
                    'result' => $this->cancelSale($sale, $actorId, $reason, $comments, $refundRequested),
                ];
            }

            throw new RuntimeException('resource.not_found');
        });

        if (empty($phase1['needs_gateway_refund'])) {
            return $phase1['result'];
        }

        // R2-H07 + DB-13: Invoke real external PaymentGatewayService::refundPayment() strictly OUTSIDE DB::transaction().
        $store = Store::query()->withoutGlobalScopes()->find($phase1['store_id']);
        $gwRes = ['success' => false, 'mode' => 'gateway', 'refund_reference' => '', 'error' => 'Gateway refund failed.'];
        if ($store && ! empty($phase1['payment'])) {
            try {
                $gwRes = app(PaymentGatewayService::class)->refundPayment(
                    $store,
                    $phase1['payment'],
                    (int) $phase1['refundable_paise'],
                    'Order cancelled'.($reason ? ": {$reason}" : ''),
                );
            } catch (\Throwable $e) {
                $gwRes = [
                    'success' => false,
                    'mode' => 'gateway',
                    'refund_reference' => '',
                    'error' => $e->getMessage() ?: 'Gateway refund exception.',
                ];
            }
        } else {
            $gwRes['error'] = 'Store or payment record not available for gateway refund.';
        }

        // Phase 3: Persist verified gateway refund outcome atomically — NEVER fake 'refunded' on failure/async pending!
        return DB::transaction(function () use ($phase1, $gwRes, $actorId): array {
            $lockedOrder = DB::table('orders')->where('id', $phase1['order_id'])->lockForUpdate()->first();
            $alreadyRefundedPaise = (int) $phase1['already_refunded_paise'];
            $refundablePaise = (int) $phase1['refundable_paise'];

            $snapshot = is_string($lockedOrder->address_snapshot ?? null)
                ? (json_decode($lockedOrder->address_snapshot, true) ?: [])
                : (is_array($lockedOrder->address_snapshot ?? null) ? $lockedOrder->address_snapshot : []);

            $refundReference = trim((string) ($gwRes['refund_reference'] ?? ''));
            $refundError = null;
            $isPendingAsync = ! empty($gwRes['pending']) || strtolower((string) ($gwRes['status'] ?? '')) === 'pending';

            if (! empty($gwRes['success']) && ! $isPendingAsync) {
                $nextPaymentStatus = 'refunded';
                $nextRefundStatus = 'refunded';
                $nextRefundedPaise = $alreadyRefundedPaise + $refundablePaise;
                $nextRefundedAt = now();
                $snapshot['refund_reference'] = $refundReference !== '' ? $refundReference : null;
                unset($snapshot['refund_error']);
                $eventNote = 'Gateway refund confirmed'.($refundReference !== '' ? " (Ref: {$refundReference})" : '');
            } elseif (! empty($gwRes['success']) && $isPendingAsync) {
                $nextPaymentStatus = (string) ($lockedOrder->payment_status ?? 'captured');
                $nextRefundStatus = 'refund_pending';
                $nextRefundedPaise = $alreadyRefundedPaise;
                $nextRefundedAt = null;
                $refundError = trim((string) ($gwRes['error'] ?? '')) ?: null;
                $snapshot['refund_reference'] = $refundReference !== '' ? $refundReference : null;
                if ($refundError !== null) {
                    $snapshot['refund_error'] = $refundError;
                }
                $eventNote = 'Gateway refund initiated (async pending)'.($refundReference !== '' ? " (Ref: {$refundReference})" : '');
            } else {
                $nextPaymentStatus = (string) ($lockedOrder->payment_status ?? 'captured');
                $nextRefundStatus = 'refund_failed';
                $nextRefundedPaise = $alreadyRefundedPaise;
                $nextRefundedAt = null;
                $refundError = trim((string) ($gwRes['error'] ?? '')) ?: 'Gateway refund failed.';
                $snapshot['refund_error'] = $refundError;
                $eventNote = 'Gateway refund failed: '.$refundError;
            }

            DB::table('orders')->where('id', $lockedOrder->id)->update([
                'payment_status' => $nextPaymentStatus,
                'refund_status' => $nextRefundStatus,
                'refunded_paise' => $nextRefundedPaise,
                'refunded_at' => $nextRefundedAt,
                'address_snapshot' => json_encode($snapshot),
                'updated_at' => now(),
            ]);

            $finalStatus = (string) ($phase1['target_status'] ?? 'cancelled');
            DB::table('order_status_events')->insert([
                'id' => (string) Str::uuid7(),
                'order_id' => $lockedOrder->id,
                'from_status' => $finalStatus,
                'to_status' => $finalStatus,
                'actor_id' => $actorId,
                'note' => mb_substr($eventNote, 0, 250),
                'created_at' => now(),
            ]);

            $fresh = DB::table('orders')->where('id', $lockedOrder->id)->first();

            return [
                'id' => $fresh->id,
                'kind' => 'order',
                'number' => $fresh->number,
                'status' => $fresh->status,
                'packing_status' => $fresh->packing_status,
                'payment_status' => $fresh->payment_status,
                'refund_status' => $fresh->refund_status,
                'refunded_paise' => (int) $fresh->refunded_paise,
                'refunded_at' => $fresh->refunded_at,
                'refund_reference' => $refundReference !== '' ? $refundReference : null,
                'refund_error' => $refundError,
                'cancel_reason' => $fresh->cancel_reason,
                'cancel_comments' => $fresh->cancel_comments,
                'cancelled_at' => $fresh->cancelled_at,
            ];
        });
    }

    /**
     * @return array<string, mixed>
     */
    private function cancelOrder(object $order, ?string $actorId, ?string $reason, ?string $comments, bool $refundRequested, string $targetStatus = 'cancelled'): array
    {
        if (in_array((string) $order->status, ['cancelled', 'rejected'], true)) {
            throw new RuntimeException('conflict.already_cancelled');
        }
        if (in_array((string) $order->status, ['delivered', 'picked_up'], true)) {
            throw new RuntimeException('conflict.already_completed');
        }

        $this->reservations->release($order->id);

        $convertedRows = DB::table('stock_reservations')
            ->where('order_id', $order->id)
            ->where('status', 'converted')
            ->lockForUpdate()
            ->get();

        // INV-02 / DB-23: Use withoutTenantScope() + withTrashed() so cross-tenant Org WH items
        // and recently soft-deleted StoreItems restock reliably.
        app(TenantContext::class)->withoutTenantScope(function () use ($order, $convertedRows, $actorId): void {
            $comboStock = app(ComboStockService::class);
            $stockStoreId = ! empty($order->allocated_store_id) ? (string) $order->allocated_store_id : (string) $order->store_id;

            if ($convertedRows->isNotEmpty()) {
                foreach ($convertedRows as $row) {
                    $item = StoreItem::withoutGlobalScopes()->withTrashed()->find($row->store_item_id);
                    if ($item) {
                        $this->stock->post($item, (float) $row->qty, 'void', null, true, 'order', (string) $order->id, $actorId);
                        $this->restoreBatchesAndBins((string) $item->tenant_id, (string) $item->store_id, null, (string) $item->id, (float) $row->qty);
                    }
                    DB::table('stock_reservations')->where('id', $row->id)->update([
                        'status' => 'released',
                        'updated_at' => now(),
                    ]);
                }
            } elseif (! empty($order->sale_id)) {
                // INV-02: If reservation expired before InvoiceOrder ran, convert() deducted stock
                // directly from order_lines/sale_lines without a 'converted' reservation row — still restock!
                $saleLines = DB::table('sale_lines')
                    ->where('sale_id', $order->sale_id)
                    ->whereNotNull('store_item_id')
                    ->get();
                foreach ($saleLines as $sLine) {
                    $item = StoreItem::withoutGlobalScopes()->withTrashed()->find($sLine->store_item_id);
                    if ($item) {
                        if ($comboStock->isCombo($item)) {
                            $comboStock->restoreComponents(
                                comboItem: $item,
                                storeId: $stockStoreId,
                                comboQty: (float) $sLine->qty,
                                reason: 'void',
                                referenceType: 'order',
                                referenceId: (string) $order->id,
                                saleLineId: (string) $sLine->id,
                                actorId: $actorId,
                            );
                        } else {
                            $this->stock->post($item, (float) $sLine->qty, 'void', null, true, 'order', (string) $order->id, $actorId);
                            $this->restoreBatchesAndBins((string) $item->tenant_id, (string) $item->store_id, (string) $sLine->id, (string) $item->id, (float) $sLine->qty);
                        }
                    }
                }
            }
        });

        // DB-23: Release/delete coupon_redemptions and decrement coupons.redeemed_count on cancel.
        $this->releaseCouponRedemption((string) $order->id, ! empty($order->coupon_id) ? (string) $order->coupon_id : null);

        if ($order->sale_id) {
            $linkedSale = DB::table('sales')->where('id', $order->sale_id)->lockForUpdate()->first();
            if ($linkedSale && $linkedSale->status !== 'voided' && $linkedSale->status !== 'cancelled') {
                DB::table('sales')->where('id', $linkedSale->id)->update([
                    'status' => 'cancelled',
                    'packing_status' => 'cancelled',
                    'cancel_reason' => $reason,
                    'cancel_comments' => $comments,
                    'cancelled_by' => $actorId,
                    'cancelled_at' => now(),
                    'updated_at' => now(),
                ]);
            }
            $this->loyalty->reverseSale($order->sale_id);
        }
        $this->loyalty->reverseSale($order->id);

        // Pack 3: Atomically restore any Gift Card balance redeemed on this order/sale.
        app(GiftCardService::class)->restoreForSaleOrOrder(
            (string) $order->tenant_id,
            saleId: ! empty($order->sale_id) ? (string) $order->sale_id : null,
            orderId: (string) $order->id,
            actorId: $actorId,
            note: 'Order cancelled gift card restore'.($reason ? ": {$reason}" : ''),
        );

        $isPaid = in_array((string) ($order->payment_status ?? ''), ['paid', 'captured', 'partial'], true);
        $alreadyRefundedPaise = max(0, (int) ($order->refunded_paise ?? 0));
        $refundablePaise = max(0, (int) $order->total_paise - $alreadyRefundedPaise);
        $shouldRefund = $refundRequested && $isPaid && $refundablePaise > 0;

        $capturedPayment = $shouldRefund && Schema::hasTable('payments')
            ? DB::table('payments')
                ->where('order_id', $order->id)
                ->whereIn('status', ['captured', 'paid'])
                ->whereNotIn('provider', ['cod', 'cash', 'manual', 'pay_at_store'])
                ->orderByDesc('created_at')
                ->first()
            : null;

        $payMethod = strtolower((string) ($order->payment_method ?? ''));
        $isWalletPayment = in_array($payMethod, ['wallet', 'store_wallet'], true)
            || ($capturedPayment !== null && in_array(strtolower((string) ($capturedPayment->provider ?? '')), ['wallet', 'store_wallet'], true));
        $isPrepaidGateway = ! $isWalletPayment
            && ($capturedPayment !== null || in_array($payMethod, ['razorpay', 'phonepe', 'paytm', 'stripe'], true));

        $nextPaymentStatus = (string) ($order->payment_status ?? 'unpaid');
        $nextRefundStatus = $alreadyRefundedPaise > 0 ? (string) ($order->refund_status ?? 'partially_refunded') : 'none';
        $nextRefundedPaise = $alreadyRefundedPaise;
        $nextRefundedAt = $order->refunded_at ?? null;
        $refundReference = null;
        $refundError = null;
        $needsGatewayRefund = false;

        $snapshot = is_string($order->address_snapshot ?? null)
            ? (json_decode($order->address_snapshot, true) ?: [])
            : (is_array($order->address_snapshot ?? null) ? $order->address_snapshot : []);

        if ($shouldRefund) {
            if ($isWalletPayment) {
                $targetCustomerId = ! empty($order->customer_id) ? (string) $order->customer_id : null;
                if ($targetCustomerId === null && ! empty($order->sale_id)) {
                    $saleCustId = DB::table('sales')->where('id', $order->sale_id)->value('customer_id');
                    $targetCustomerId = $saleCustId ? (string) $saleCustId : null;
                }
                if ($targetCustomerId === null && ! empty($order->customer_phone)) {
                    $digits10 = substr(preg_replace('/\D+/', '', (string) $order->customer_phone) ?? '', -10);
                    if (strlen($digits10) === 10) {
                        $foundCust = DB::table('customers')
                            ->where('tenant_id', $order->tenant_id)
                            ->whereNull('deleted_at')
                            ->where(function ($q) use ($digits10): void {
                                $q->where('phone_e164', $digits10)
                                    ->orWhere('phone_e164', '+91'.$digits10)
                                    ->orWhere('phone_e164', '91'.$digits10)
                                    ->orWhere('phone_e164', 'like', '%'.$digits10);
                            })
                            ->value('id');
                        $targetCustomerId = $foundCust ? (string) $foundCust : null;
                    }
                }

                if ($targetCustomerId !== null && Schema::hasTable('customer_wallets')) {
                    $credited = app(CustomerWalletService::class)->credit(
                        (string) $order->tenant_id,
                        $targetCustomerId,
                        $refundablePaise,
                        [
                            'store_id' => (string) $order->store_id,
                            'order_id' => (string) $order->id,
                            'source' => 'order_cancel',
                            'reference' => (string) ($order->number ?? $order->id),
                            'note' => 'Order cancellation wallet refund'.($reason ? ": {$reason}" : ''),
                            'actor_user_id' => $actorId,
                        ],
                    );
                    $nextPaymentStatus = 'refunded';
                    $nextRefundStatus = 'refunded';
                    $nextRefundedPaise = $alreadyRefundedPaise + $refundablePaise;
                    $nextRefundedAt = now();
                    $refundReference = 'WALLET-'.strtoupper(substr((string) ($credited['transaction']->id ?? ''), 0, 8));
                    $snapshot['refund_reference'] = $refundReference;
                    unset($snapshot['refund_error']);
                } else {
                    $nextRefundStatus = 'refund_failed';
                    $refundError = 'Unable to refund to customer wallet because no customer profile is linked to this order.';
                    $snapshot['refund_error'] = $refundError;
                }
            } elseif ($isPrepaidGateway) {
                if ($capturedPayment !== null) {
                    // Defer external gateway HTTP refund until Phase 2 (strictly outside DB::transaction()).
                    $nextRefundStatus = 'refund_pending';
                    $needsGatewayRefund = true;
                } else {
                    $nextRefundStatus = 'refund_failed';
                    $refundError = 'No captured payment gateway transaction found to process automated refund.';
                    $snapshot['refund_error'] = $refundError;
                }
            } else {
                // Offline/manual paid order (COD/cash already collected)
                $nextPaymentStatus = 'refunded';
                $nextRefundStatus = 'refunded';
                $nextRefundedPaise = $alreadyRefundedPaise + $refundablePaise;
                $nextRefundedAt = now();
            }
        }

        $update = [
            'status' => $targetStatus,
            'packing_status' => 'cancelled',
            'payment_status' => $nextPaymentStatus,
            'cancel_reason' => $reason,
            'cancel_comments' => $comments,
            'cancelled_by' => $actorId,
            'cancelled_at' => now(),
            'refund_status' => $nextRefundStatus,
            'refunded_paise' => $nextRefundedPaise,
            'refunded_at' => $nextRefundedAt,
            'address_snapshot' => json_encode($snapshot),
            'updated_at' => now(),
        ];
        DB::table('orders')->where('id', $order->id)->update($update);

        if (Schema::hasTable('order_fulfillments')) {
            DB::table('order_fulfillments')
                ->where('order_id', $order->id)
                ->update([
                    'status' => $targetStatus,
                    'updated_at' => now(),
                ]);
        }

        $noteParts = array_values(array_filter([$reason, $comments, $refundError ? "Refund error: {$refundError}" : null]));
        $defaultNote = $targetStatus === 'rejected' ? 'Order rejected' : 'Order cancelled';
        DB::table('order_status_events')->insert([
            'id' => (string) Str::uuid7(),
            'order_id' => $order->id,
            'from_status' => $order->status,
            'to_status' => $targetStatus,
            'actor_id' => $actorId,
            'note' => mb_substr($noteParts !== [] ? implode(' — ', $noteParts) : $defaultNote, 0, 250),
            'created_at' => now(),
        ]);

        // F-31: Dispatch FCM/email notifications strictly AFTER DB transaction commits
        $notifyTenantId = (string) $order->tenant_id;
        $notifyOrder = clone $order;
        $notifyOrder->status = $targetStatus;
        DB::afterCommit(static function () use ($notifyTenantId, $notifyOrder, $targetStatus): void {
            try {
                app(StoreOrderNotifier::class)->onStatusChanged(
                    $notifyTenantId,
                    $notifyOrder,
                    $targetStatus,
                    null,
                );
            } catch (\Throwable) {
                // Non-blocking notification dispatch
            }
        });

        if ($needsGatewayRefund) {
            return [
                'needs_gateway_refund' => true,
                'target_status' => $targetStatus,
                'order_id' => (string) $order->id,
                'store_id' => (string) $order->store_id,
                'tenant_id' => (string) $order->tenant_id,
                'payment' => $capturedPayment,
                'refundable_paise' => $refundablePaise,
                'already_refunded_paise' => $alreadyRefundedPaise,
            ];
        }

        $fresh = DB::table('orders')->where('id', $order->id)->first();

        return [
            'needs_gateway_refund' => false,
            'result' => [
                'id' => $fresh->id,
                'kind' => 'order',
                'number' => $fresh->number,
                'status' => $fresh->status,
                'packing_status' => $fresh->packing_status,
                'payment_status' => $fresh->payment_status,
                'refund_status' => $fresh->refund_status,
                'refunded_paise' => (int) $fresh->refunded_paise,
                'refunded_at' => $fresh->refunded_at,
                'refund_reference' => $refundReference,
                'refund_error' => $refundError,
                'cancel_reason' => $fresh->cancel_reason,
                'cancel_comments' => $fresh->cancel_comments,
                'cancelled_at' => $fresh->cancelled_at,
            ],
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function cancelSale(object $sale, ?string $actorId, ?string $reason, ?string $comments, bool $refundRequested): array
    {
        if (in_array((string) $sale->status, ['voided', 'cancelled'], true)) {
            throw new RuntimeException('conflict.already_cancelled');
        }
        if (DB::table('sale_credit_notes')->where('sale_id', $sale->id)->exists()) {
            throw new RuntimeException('conflict.returned');
        }

        $comboStock = app(ComboStockService::class);
        $lines = DB::table('sale_lines')->where('sale_id', $sale->id)->get();
        foreach ($lines as $line) {
            if (! $line->store_item_id) {
                continue;
            }
            $item = StoreItem::withTrashed()->find($line->store_item_id);
            if ($item) {
                if ($comboStock->isCombo($item)) {
                    $comboStock->restoreComponents(
                        comboItem: $item,
                        storeId: (string) $sale->store_id,
                        comboQty: (float) $line->qty,
                        reason: 'void',
                        referenceType: 'sale',
                        referenceId: (string) $sale->id,
                        saleLineId: (string) $line->id,
                        actorId: $actorId,
                    );
                } else {
                    $cancelUnitCost = (isset($line->unit_cost_paise) && (int) $line->unit_cost_paise > 0)
                        ? (int) $line->unit_cost_paise
                        : ((int) ($item->cost_paise ?? 0) ?: null);
                    $this->stock->post(
                        $item,
                        (float) $line->qty,
                        'void',
                        $cancelUnitCost,
                        false,
                        'sale',
                        (string) $sale->id,
                        $actorId,
                    );
                    $this->restoreBatchesAndBins((string) $sale->tenant_id, (string) $sale->store_id, (string) $line->id, (string) $item->id, (float) $line->qty);
                }
            }
        }
        $this->releaseCouponRedemption((string) $sale->id, null);
        $this->loyalty->reverseSale($sale->id);

        // Pack 3: Atomically restore any Gift Card balance redeemed on this sale.
        app(GiftCardService::class)->restoreForSaleOrOrder(
            (string) $sale->tenant_id,
            saleId: (string) $sale->id,
            orderId: null,
            actorId: $actorId,
            note: 'Sale cancelled gift card restore'.($reason ? ": {$reason}" : ''),
        );

        $paidPaise = (int) DB::table('sale_payments')
            ->where('sale_id', $sale->id)
            ->where('method', '!=', 'khata')
            ->get(['amount_paise', 'change_paise'])
            ->sum(fn ($p) => max(0, (int) $p->amount_paise - (int) $p->change_paise));

        $shouldRefund = $refundRequested && $paidPaise > 0;
        $refundedPaise = $shouldRefund ? min($paidPaise, (int) $sale->total_paise) : 0;

        // R2-C05: Credit back any wallet tender paid on a cancelled POS sale when refund is requested.
        if ($shouldRefund && ! empty($sale->customer_id) && Schema::hasTable('customer_wallets')) {
            $walletPaidPaise = (int) DB::table('sale_payments')
                ->where('sale_id', $sale->id)
                ->where('method', 'wallet')
                ->get(['amount_paise', 'change_paise'])
                ->sum(static fn ($p): int => max(0, (int) $p->amount_paise - (int) ($p->change_paise ?? 0)));
            if ($walletPaidPaise > 0) {
                app(CustomerWalletService::class)->credit(
                    (string) $sale->tenant_id,
                    (string) $sale->customer_id,
                    min($walletPaidPaise, $refundedPaise),
                    [
                        'store_id' => $sale->store_id ? (string) $sale->store_id : null,
                        'source' => 'sale_cancel',
                        'reference' => (string) ($sale->number ?? $sale->id),
                        'note' => 'Cancelled sale wallet refund'.($reason ? ": {$reason}" : ''),
                        'actor_user_id' => $actorId,
                    ],
                );
            }
        }

        DB::table('sales')->where('id', $sale->id)->update([
            'status' => 'cancelled',
            'packing_status' => 'cancelled',
            'cancel_reason' => $reason,
            'cancel_comments' => $comments,
            'cancelled_by' => $actorId,
            'cancelled_at' => now(),
            'refund_status' => $shouldRefund ? 'refunded' : 'none',
            'refunded_paise' => $refundedPaise,
            'refunded_at' => $shouldRefund ? now() : null,
            'updated_at' => now(),
        ]);

        $fresh = DB::table('sales')->where('id', $sale->id)->first();
        $paymentStatus = $shouldRefund ? 'refunded' : ($paidPaise >= (int) $sale->total_paise ? 'paid' : ($paidPaise > 0 ? 'partial' : 'due'));

        return [
            'id' => $fresh->id,
            'kind' => 'sale',
            'number' => $fresh->number,
            'status' => $fresh->status,
            'packing_status' => $fresh->packing_status,
            'payment_status' => $paymentStatus,
            'refund_status' => $fresh->refund_status,
            'refunded_paise' => (int) $fresh->refunded_paise,
            'refunded_at' => $fresh->refunded_at,
            'cancel_reason' => $fresh->cancel_reason,
            'cancel_comments' => $fresh->cancel_comments,
            'cancelled_at' => $fresh->cancelled_at,
        ];
    }

    private function releaseCouponRedemption(string $targetId, ?string $fallbackCouponId): void
    {
        if (Schema::hasTable('coupon_redemptions')) {
            $redemption = DB::table('coupon_redemptions')
                ->where('order_id', $targetId)
                ->whereIn('status', ['reserved', 'applied'])
                ->lockForUpdate()
                ->first();
            if ($redemption) {
                DB::table('coupon_redemptions')->where('id', $redemption->id)->delete();
                $coupon = DB::table('coupons')->where('id', $redemption->coupon_id)->lockForUpdate()->first();
                if ($coupon && (int) $coupon->redeemed_count > 0) {
                    DB::table('coupons')->where('id', $coupon->id)->update([
                        'redeemed_count' => max(0, (int) $coupon->redeemed_count - 1),
                        'updated_at' => now(),
                    ]);
                }

                return;
            }
        }

        if ($fallbackCouponId !== null && $fallbackCouponId !== '') {
            $coupon = DB::table('coupons')->where('id', $fallbackCouponId)->lockForUpdate()->first();
            if ($coupon && (int) $coupon->redeemed_count > 0) {
                DB::table('coupons')->where('id', $coupon->id)->update([
                    'redeemed_count' => max(0, (int) $coupon->redeemed_count - 1),
                    'updated_at' => now(),
                ]);
            }
        }
    }

    private function restoreBatchesAndBins(string $tenantId, string $storeId, ?string $saleLineId, string $storeItemId, float $qty): void
    {
        if ($qty <= 0) {
            return;
        }

        if (Schema::hasTable('stock_batches')) {
            $remaining = $qty;
            if ($saleLineId !== null && Schema::hasTable('sale_line_batches')) {
                $allocations = DB::table('sale_line_batches')
                    ->where('sale_line_id', $saleLineId)
                    ->orderBy('created_at')
                    ->get();
                foreach ($allocations as $alloc) {
                    if ($remaining <= 0) {
                        break;
                    }
                    $restore = min($remaining, (float) $alloc->qty);
                    $batch = DB::table('stock_batches')->where('id', $alloc->batch_id)->lockForUpdate()->first();
                    if ($batch) {
                        DB::table('stock_batches')->where('id', $batch->id)->update([
                            'qty_remaining' => (float) $batch->qty_remaining + $restore,
                            'status' => $batch->status === 'depleted' ? 'active' : $batch->status,
                            'updated_at' => now(),
                        ]);
                        $remaining -= $restore;
                    }
                }
            }
            if ($remaining > 0.0001) {
                $latestBatch = DB::table('stock_batches')
                    ->where('tenant_id', $tenantId)
                    ->where('store_item_id', $storeItemId)
                    ->whereIn('status', ['active', 'depleted'])
                    ->orderByDesc('created_at')
                    ->lockForUpdate()
                    ->first();
                if ($latestBatch) {
                    DB::table('stock_batches')->where('id', $latestBatch->id)->update([
                        'qty_remaining' => (float) $latestBatch->qty_remaining + $remaining,
                        'status' => 'active',
                        'updated_at' => now(),
                    ]);
                }
            }
        }

        if (Schema::hasTable('warehouse_bin_balances')) {
            $binRow = DB::table('warehouse_bin_balances')
                ->where('tenant_id', $tenantId)
                ->where('store_id', $storeId)
                ->where('store_item_id', $storeItemId)
                ->orderByDesc('updated_at')
                ->lockForUpdate()
                ->first();
            if ($binRow) {
                DB::table('warehouse_bin_balances')->where('id', $binRow->id)->update([
                    'qty' => (float) $binRow->qty + $qty,
                    'updated_at' => now(),
                ]);
            }
        }
    }
}
