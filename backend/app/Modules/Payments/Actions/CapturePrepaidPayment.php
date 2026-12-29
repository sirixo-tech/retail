<?php

namespace App\Modules\Payments\Actions;

use App\Jobs\DispatchIntegrationNotificationsJob;
use App\Modules\Customers\Services\StorefrontCustomerAuthService;
use App\Modules\Inventory\Actions\ReserveStock;
use App\Modules\Loyalty\Services\LoyaltyProgramService;
use App\Modules\Marketing\Services\MarketingDispatchService;
use App\Modules\Notifications\Services\TenantNotificationService;
use App\Modules\Notifications\StoreOrderNotifier;
use App\Modules\Orders\Actions\InvoiceOrder;
use App\Modules\Payments\Http\Controllers\GatewayController;
use App\Modules\Printing\Services\ReceiptDispatch;
use App\Modules\Realtime\Services\RealtimeBroker;
use App\Modules\Tenancy\Models\Store;
use App\Support\Tenancy\TenantContext;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use RuntimeException;

class CapturePrepaidPayment
{
    /** @var list<string> */
    private const INVOICE_STATUSES = [
        'accepted',
        'packing',
        'ready',
        'out_for_delivery',
        'ready_for_pickup',
        'delivered',
        'picked_up',
    ];

    public function __construct(private InvoiceOrder $invoices) {}

    public function fromWebhook(string $provider, string $raw, ?string $signature): int
    {
        if (! in_array($provider, GatewayController::PREPAID, true)) {
            return 404;
        }
        $payload = json_decode($raw, true);
        if (! is_array($payload)) {
            return 400;
        }
        $eventId = $payload['event_id'] ?? null;
        $orderId = $payload['order_id'] ?? null;
        $type = $payload['type'] ?? null;
        if (! is_string($eventId) || $eventId === '' || ! is_string($orderId) || $orderId === '') {
            return 400;
        }

        $order = DB::table('orders')->where('id', $orderId)->first();
        if (! $order || (string) $order->payment_method !== $provider) {
            return 400;
        }
        $secret = $this->secret($order->store_id, $provider);
        if ($secret === null) {
            return 400;
        }
        $expected = hash_hmac('sha256', $raw, $secret);
        if (! is_string($signature) || ! hash_equals($expected, $signature)) {
            return 400;
        }

        try {
            return DB::transaction(function () use ($provider, $eventId, $payload, $type, $order) {
                $existing = DB::table('webhook_receipts')
                    ->where('provider', $provider)
                    ->where('provider_event_id', $eventId)
                    ->lockForUpdate()
                    ->first();
                if ($existing) {
                    return 200;
                }
                DB::table('webhook_receipts')->insert([
                    'id' => (string) Str::uuid7(),
                    'provider' => $provider,
                    'provider_event_id' => $eventId,
                    'signature_ok' => true,
                    'payload' => json_encode($payload),
                    'processed_at' => null,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
                if ($type === 'payment.captured') {
                    $amount = $payload['amount_paise'] ?? null;
                    $expectedPayablePaise = max(0, (int) $order->total_paise - (int) ($order->gift_card_discount_paise ?? 0));
                    if (! is_numeric($amount) || (int) $amount !== $expectedPayablePaise) {
                        throw new RuntimeException('amount');
                    }
                    $this->markCaptured($order->id, $provider);
                }
                DB::table('webhook_receipts')
                    ->where('provider', $provider)
                    ->where('provider_event_id', $eventId)
                    ->update(['processed_at' => now(), 'updated_at' => now()]);

                return 200;
            });
        } catch (RuntimeException $e) {
            if ($e->getMessage() === 'amount') {
                return 400;
            }
            throw $e;
        } catch (QueryException $e) {
            if ($this->isWebhookDuplicateException($e)) {
                return 200;
            }
            throw $e;
        }
    }

    private function isWebhookDuplicateException(QueryException $e): bool
    {
        $sqlState = (string) ($e->errorInfo[0] ?? $e->getCode());
        if (! in_array($sqlState, ['23505', '23000'], true)) {
            return false;
        }
        $msg = strtolower($e->getMessage());
        $isUnique = $sqlState === '23505'
            || str_contains($msg, 'unique')
            || str_contains($msg, 'duplicate');

        return $isUnique && (str_contains($msg, 'webhook_receipts') || str_contains($msg, 'provider_event_id'));
    }

    /**
     * Mark a payment captured after the provider status API confirms it.
     * Works for test and live. Does not accept a browser token.
     *
     * @return array<string, mixed>
     */
    public function captureFromProvider(string $paymentId): array
    {
        return DB::transaction(function () use ($paymentId) {
            $payment = DB::table('payments')->where('id', $paymentId)->lockForUpdate()->first();
            if (! $payment) {
                throw new RuntimeException('resource.not_found');
            }
            if ((string) $payment->status !== 'captured') {
                $this->markCaptured((string) $payment->order_id, (string) $payment->provider);
                DB::table('payments')->where('id', $payment->id)->update([
                    'status' => 'captured',
                    'capture_token_hash' => null,
                    'updated_at' => now(),
                ]);
            }
            $order = DB::table('orders')->where('id', $payment->order_id)->first();

            return [
                'id' => $order->id,
                'number' => $order->number,
                'payment_status' => $order->payment_status,
                'sale_id' => $order->sale_id,
            ];
        });
    }

    /**
     * @return array<string, mixed>
     */
    public function testCapture(string $paymentId, string $token): array
    {
        return DB::transaction(function () use ($paymentId, $token) {
            $payment = DB::table('payments')->where('id', $paymentId)->lockForUpdate()->first();
            if (! $payment || $payment->mode !== 'test') {
                throw new RuntimeException('resource.not_found');
            }
            $hash = hash_hmac('sha256', $token, (string) config('app.key'));
            if (! is_string($payment->capture_token_hash) || ! hash_equals($payment->capture_token_hash, $hash)) {
                throw new RuntimeException('auth.invalid_code');
            }
            $this->markCaptured($payment->order_id, $payment->provider);
            DB::table('payments')->where('id', $payment->id)->update([
                'status' => 'captured',
                'capture_token_hash' => null,
                'updated_at' => now(),
            ]);
            $order = DB::table('orders')->where('id', $payment->order_id)->first();

            return [
                'id' => $order->id,
                'number' => $order->number,
                'payment_status' => $order->payment_status,
                'sale_id' => $order->sale_id,
            ];
        });
    }

    private function markCaptured(string $orderId, string $provider): void
    {
        $order = DB::table('orders')->where('id', $orderId)->lockForUpdate()->first();
        if (! $order || (string) $order->payment_method !== $provider) {
            throw new RuntimeException('resource.not_found');
        }
        if ((string) $order->payment_status !== 'captured') {
            $wasAwaitingPayment = (string) $order->status === 'awaiting_payment';
            $previousStatus = (string) $order->status;
            $orderUpdate = [
                'payment_status' => 'captured',
                'updated_at' => now(),
            ];
            $nextStatus = null;
            if ($wasAwaitingPayment) {
                $store = Store::query()->withoutGlobalScopes()->find($order->store_id);
                $auto = ($store?->settings['online_store']['basics']['orderAutoConfirm'] ?? false) === true;
                $nextStatus = $auto ? 'accepted' : 'placed';
                $orderUpdate['status'] = $nextStatus;
            }
            DB::table('orders')->where('id', $order->id)->update($orderUpdate);
            if ($wasAwaitingPayment && $nextStatus !== null) {
                if (Schema::hasTable('order_fulfillments')) {
                    DB::table('order_fulfillments')
                        ->where('order_id', $order->id)
                        ->where('status', 'awaiting_payment')
                        ->update([
                            'status' => $nextStatus,
                            'updated_at' => now(),
                        ]);
                }
                DB::table('order_status_events')->insert([
                    'id' => (string) Str::uuid7(),
                    'order_id' => $order->id,
                    'from_status' => $previousStatus,
                    'to_status' => $nextStatus,
                    'actor_id' => null,
                    'note' => $nextStatus === 'accepted'
                        ? 'Prepaid payment captured — auto-confirmed'
                        : 'Prepaid payment captured — awaiting store confirmation',
                    'created_at' => now(),
                ]);
            }
            DB::table('payments')->where('order_id', $order->id)->where('status', 'created')->update([
                'status' => 'captured',
                'capture_token_hash' => null,
                'updated_at' => now(),
            ]);
            if (Schema::hasTable('coupon_redemptions')) {
                DB::table('coupon_redemptions')
                    ->where('order_id', $order->id)
                    ->where('status', 'reserved')
                    ->update(['status' => 'applied', 'updated_at' => now()]);
            }
            $order = DB::table('orders')->where('id', $order->id)->first();
            if ($order && (string) $order->status === 'accepted') {
                app(ReserveStock::class)->reserve($order);
            }

            // Settle deferred prepaid loyalty earning + customer confirmation notifications once payment is genuinely captured.
            if ($order && $wasAwaitingPayment) {
                $branch = Store::query()->withoutGlobalScopes()->find($order->store_id);
                if ($branch) {
                    $this->creditDeferredLoyalty($branch, $order);
                    $this->notifyCapturedOrder($branch, $order);
                }
            }
        }
        $canInvoice = ! $order->sale_id && in_array((string) $order->status, self::INVOICE_STATUSES, true);
        if ($canInvoice) {
            app(TenantContext::class)->actingAsTenant((string) $order->tenant_id, function () use ($order): void {
                $this->invoices->create($order);
            });
        }

        // Publish real-time SSE update for both staff consoles and the customer's public tracking stream.
        $capturedOrderSnapshot = clone $order;
        $publishCapturedRealtime = static function () use ($capturedOrderSnapshot): void {
            try {
                $tenantId = (string) $capturedOrderSnapshot->tenant_id;
                $storeId = (string) ($capturedOrderSnapshot->allocated_store_id ?: $capturedOrderSnapshot->store_id);
                $eventPayload = [
                    'order_id' => (string) $capturedOrderSnapshot->id,
                    'order_number' => (string) ($capturedOrderSnapshot->number ?? ''),
                    'status' => (string) ($capturedOrderSnapshot->status ?? ''),
                    'payment_status' => (string) ($capturedOrderSnapshot->payment_status ?? 'captured'),
                    'delivery_status' => (string) ($capturedOrderSnapshot->delivery_status ?? ''),
                    'packing_status' => (string) ($capturedOrderSnapshot->packing_status ?? ''),
                    'store_id' => (string) ($capturedOrderSnapshot->store_id ?? $storeId),
                    'allocated_store_id' => $capturedOrderSnapshot->allocated_store_id ?? null,
                ];
                RealtimeBroker::publish($tenantId, 'order.updated', $eventPayload, storeId: $storeId, audience: 'staff');

                $trackingToken = app(StorefrontCustomerAuthService::class)
                    ->makeOrderTrackingToken((string) $capturedOrderSnapshot->id, $tenantId);
                RealtimeBroker::registerPublicOrderToken($trackingToken, (string) $capturedOrderSnapshot->id, $tenantId);
                RealtimeBroker::publishPublicOrder($trackingToken, 'order.updated', $eventPayload);
            } catch (\Throwable) {
            }
        };
        if (DB::transactionLevel() > 0) {
            DB::afterCommit($publishCapturedRealtime);
        } else {
            $publishCapturedRealtime();
        }

        // Auto-print prepaid online orders immediately upon payment capture — even when
        // orderAutoConfirm = false (status = 'placed') — routing to allocated_store_id (Warehouse)
        // with the retail storefront's customer-facing branding!
        try {
            $channel = (string) ($order->channel ?? 'online');
            if ($channel !== 'kiosk') {
                $brandStore = Store::query()->withoutGlobalScopes()->find($order->store_id);
                $dispatchStoreId = (string) ($order->allocated_store_id ?: $order->store_id);
                $dispatchStore = Store::query()->withoutGlobalScopes()->find($dispatchStoreId) ?? $brandStore;

                if ($brandStore) {
                    DispatchIntegrationNotificationsJob::dispatchFor((string) $brandStore->id, 'payment_captured', [
                        'number' => (string) $order->number,
                        'total_paise' => (int) $order->total_paise,
                    ]);
                }

                if ($dispatchStore) {
                    app(TenantContext::class)->actingAsTenant((string) $dispatchStore->tenant_id, function () use ($dispatchStore, $brandStore, $order): void {
                        app(ReceiptDispatch::class)->forOrder(
                            $dispatchStore,
                            (string) $order->id,
                            'online',
                            brandStore: $brandStore
                        );
                    });
                }
            }
        } catch (\Throwable $e) {
            Log::warning('CapturePrepaidPayment print dispatch failed', [
                'order_id' => $order->id,
                'store_id' => $order->store_id,
                'allocated_store_id' => $order->allocated_store_id ?? null,
                'error' => $e->getMessage(),
            ]);
        }
    }

    private function creditDeferredLoyalty(Store $store, object $order): void
    {
        app(MarketingDispatchService::class)->attributeOrder(
            (string) $store->tenant_id,
            (string) $order->id,
            $order->customer_phone ?? null,
            $order->coupon_code ?? null,
            (int) ($order->total_paise ?? 0),
        );

        $loyaltyService = app(LoyaltyProgramService::class);
        $program = $loyaltyService->effectiveOnlineProgram($store);
        if (empty($program['enabled']) || empty($program['onlineEnabled'])) {
            return;
        }
        if (((int) ($order->discount_paise ?? 0) > 0) && ! empty($program['excludeDiscountedItems'])) {
            return;
        }
        if (DB::table('loyalty_entries')->where('sale_id', $order->id)->where('direction', 'earn')->exists()) {
            return;
        }

        $customerRow = null;
        $orderCustomerId = Schema::hasColumn('orders', 'customer_id')
            ? ($order->customer_id ?? null)
            : null;
        if ($orderCustomerId) {
            $customerRow = DB::table('customers')
                ->where('id', $orderCustomerId)
                ->where('tenant_id', $store->tenant_id)
                ->whereNull('deleted_at')
                ->first();
        }
        if (! $customerRow) {
            $digits = substr(preg_replace('/\D+/', '', (string) ($order->customer_phone ?? '')) ?? '', -10);
            if (strlen($digits) === 10) {
                $customerRow = DB::table('customers')
                    ->where('tenant_id', $store->tenant_id)
                    ->whereNull('deleted_at')
                    ->where(function ($q) use ($digits): void {
                        $q->where('phone_e164', $digits)
                            ->orWhere('phone_e164', '+91'.$digits)
                            ->orWhere('phone_e164', '91'.$digits)
                            ->orWhere('phone_e164', 'like', '%'.$digits);
                    })
                    ->first();
            }
        }
        if (! $customerRow || empty($customerRow->loyalty_enrolled_at)) {
            return;
        }
        $customerId = (string) $customerRow->id;

        $minOrder = max(0, (int) ($program['minOrderToEarnRupees'] ?? 0)) * 100;
        $spend = max(1, (int) ($program['earnRupeesPerPoint'] ?? $program['earn_rupees_per_point'] ?? 100));
        $baseEarned = (int) $order->total_paise < $minOrder ? 0 : intdiv(max(0, (int) $order->total_paise), $spend * 100);
        if ($baseEarned <= 0) {
            return;
        }

        // VIP tier multipliers are disabled: always use flat 1.0x earn rate.
        $earned = $baseEarned;
        $expiryMonths = max(0, (int) ($program['expiryMonths'] ?? 0));

        DB::table('customers')->where('id', $customerId)->lockForUpdate()->increment('loyalty_points', $earned);
        DB::table('loyalty_entries')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $store->tenant_id,
            'customer_id' => $customerId,
            'sale_id' => $order->id,
            'direction' => 'earn',
            'points' => $earned,
            'channel' => 'online',
            'expires_at' => $expiryMonths > 0 ? now()->addMonths($expiryMonths) : null,
            'created_at' => now(),
        ]);
        $bonus = $loyaltyService->creditFirstOrderBonus((string) $store->tenant_id, (string) $customerId, (string) $order->id, $program, 'online');
        if (Schema::hasColumn('orders', 'loyalty_points_earned')) {
            DB::table('orders')->where('id', $order->id)->update([
                'loyalty_points_earned' => $earned + $bonus,
                'loyalty_settled_at' => now(),
            ]);
        }
    }

    private function notifyCapturedOrder(Store $store, object $order): void
    {
        try {
            $eta = ! empty($order->estimated_delivery_label) ? ' '.$order->estimated_delivery_label.'.' : '';
            app(TenantNotificationService::class)->sendSms(
                (string) $store->tenant_id,
                (string) ($order->customer_phone ?? ''),
                'Payment confirmed! Your order '.$order->number.' at '.$store->name.' is placed.'.$eta,
                [
                    'store_id' => (string) $store->id,
                    'event_key' => 'order.placed',
                    'reference_id' => (string) $order->id,
                ],
            );
        } catch (\Throwable) {
        }
        try {
            $snap = is_string($order->address_snapshot ?? null)
                ? (json_decode($order->address_snapshot, true) ?: [])
                : (is_array($order->address_snapshot ?? null) ? $order->address_snapshot : []);
            $lines = DB::table('order_lines')->where('order_id', $order->id)->get();
            $built = [];
            foreach ($lines as $l) {
                $built[] = [(object) ['id' => $l->store_item_id, 'sku' => ''], (float) $l->qty, (int) $l->unit_price_paise, (string) $l->name_snapshot];
            }
            app(StoreOrderNotifier::class)->onOrderPlaced(
                $store,
                $order,
                $built,
                $snap,
                (string) ($order->payment_method ?? 'prepaid')
            );
        } catch (\Throwable) {
        }
    }

    private function secret(string $storeId, string $provider): ?string
    {
        $gateway = DB::table('payment_gateways')
            ->where('store_id', $storeId)
            ->where('provider', $provider)
            ->where('status', 'active')
            ->whereNotNull('credentials_ciphertext')
            ->orderByDesc('updated_at')
            ->first();
        if (! $gateway || ! $gateway->credentials_ciphertext) {
            return null;
        }
        try {
            $decoded = json_decode(Crypt::decryptString($gateway->credentials_ciphertext), true);
        } catch (\Throwable) {
            return null;
        }
        $secret = is_array($decoded) ? ($decoded['key_secret'] ?? null) : null;

        return is_string($secret) && $secret !== '' ? $secret : null;
    }
}
