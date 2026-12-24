<?php

declare(strict_types=1);

namespace App\Modules\Orders\Services;

use App\Modules\Customers\Support\CustomerWalletService;
use App\Modules\Orders\Support\OrderNumberGenerator;
use App\Modules\Tenancy\Models\Store;
use App\Support\ActiveItemPrice;
use App\Support\Tenancy\TenantContext;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * Daily Essentials / Milk Subscription Scheduler & Nightly Order Generator (Q-Commerce Morning Runs).
 */
class SubscriptionScheduleService
{
    public const FREQUENCIES = [
        'daily',
        'alternate_days',
        'weekdays',
        'weekends',
        'custom_days',
        'weekly',
    ];

    public function __construct(
        private readonly CustomerWalletService $wallets,
        private readonly OrderNumberGenerator $numbers,
        private readonly TenantContext $tenantContext,
    ) {}

    public function isDueOnDate(object $sub, Carbon $targetDate, bool $isSkipped = false): bool
    {
        if ($isSkipped || (string) ($sub->status ?? '') !== 'active') {
            return false;
        }

        $dateStr = $targetDate->toDateString();
        $startStr = Carbon::parse((string) $sub->start_date)->toDateString();
        if ($dateStr < $startStr) {
            return false;
        }
        if (! empty($sub->end_date) && $dateStr > Carbon::parse((string) $sub->end_date)->toDateString()) {
            return false;
        }
        if (! empty($sub->paused_from) && ! empty($sub->paused_until)) {
            $pFrom = Carbon::parse((string) $sub->paused_from)->toDateString();
            $pUntil = Carbon::parse((string) $sub->paused_until)->toDateString();
            if ($dateStr >= $pFrom && $dateStr <= $pUntil) {
                return false;
            }
        }

        $freq = strtolower(trim((string) ($sub->frequency ?? 'daily')));
        $dow = (int) $targetDate->dayOfWeek; // 0=Sun..6=Sat

        return match ($freq) {
            'daily' => true,
            'alternate_days' => ((int) Carbon::parse($startStr)->diffInDays(Carbon::parse($dateStr))) % 2 === 0,
            'weekdays' => $dow >= 1 && $dow <= 5,
            'weekends' => $dow === 0 || $dow === 6,
            'weekly' => $dow === (int) Carbon::parse($startStr)->dayOfWeek,
            'custom_days' => in_array(
                $dow,
                array_map(
                    'intval',
                    is_string($sub->custom_days ?? null)
                        ? (json_decode((string) $sub->custom_days, true) ?: [])
                        : (is_array($sub->custom_days ?? null) ? $sub->custom_days : [])
                ),
                true
            ),
            default => true,
        };
    }

    /**
     * @param  list<string>  $skippedDates
     */
    public function computeNextDeliveryDate(object $sub, Carbon $fromDate, array $skippedDates = []): ?string
    {
        $skipSet = array_flip($skippedDates);
        for ($i = 0; $i < 31; $i++) {
            $d = $fromDate->copy()->addDays($i);
            $ds = $d->toDateString();
            if ($this->isDueOnDate($sub, $d, isset($skipSet[$ds]))) {
                return $ds;
            }
        }

        return null;
    }

    /**
     * Compute morning forecast for a target date (exact qty needed per SKU vs current stock).
     *
     * @return array<string, mixed>
     */
    public function morningForecast(string $tenantId, Carbon $targetDate, ?string $storeId = null): array
    {
        $dateStr = $targetDate->toDateString();

        $subsQuery = DB::table('customer_subscriptions')
            ->where('tenant_id', $tenantId)
            ->where('status', 'active');
        if ($storeId !== null && $storeId !== '') {
            $subsQuery->where('store_id', $storeId);
        }
        $subs = $subsQuery->get();

        $subIds = $subs->pluck('id')->all();
        $skippedSet = $subIds !== []
            ? array_flip(
                DB::table('subscription_skips')
                    ->where('tenant_id', $tenantId)
                    ->whereIn('subscription_id', $subIds)
                    ->where('skip_date', $dateStr)
                    ->pluck('subscription_id')
                    ->map(static fn ($id): string => (string) $id)
                    ->all()
            )
            : [];

        $dueSubs = $subs->filter(fn (object $s): bool => $this->isDueOnDate($s, $targetDate, isset($skippedSet[(string) $s->id])))->values();

        $itemIds = $dueSubs->pluck('store_item_id')->unique()->values()->all();
        $itemsById = $itemIds !== []
            ? DB::table('store_items')->where('tenant_id', $tenantId)->whereIn('id', $itemIds)->get(['id', 'store_id', 'sku', 'name_override'])->keyBy('id')
            : collect();
        $stockByItem = $itemIds !== []
            ? DB::table('stock_balances')->whereIn('store_item_id', $itemIds)->pluck('on_hand', 'store_item_id')->all()
            : [];

        $skuBuckets = [];
        $uniqueCustomers = [];
        foreach ($dueSubs as $sub) {
            $iid = (string) $sub->store_item_id;
            $uniqueCustomers[(string) $sub->customer_id] = true;
            if (! isset($skuBuckets[$iid])) {
                $item = $itemsById->get($iid);
                $skuBuckets[$iid] = [
                    'store_item_id' => $iid,
                    'store_id' => (string) $sub->store_id,
                    'sku' => $item ? (string) $item->sku : '',
                    'name' => $item ? (string) ($item->name_override ?: $item->sku) : 'Item',
                    'total_qty_needed' => 0.0,
                    'subscription_count' => 0,
                    'on_hand_qty' => round((float) ($stockByItem[$iid] ?? 0), 3),
                ];
            }
            $skuBuckets[$iid]['total_qty_needed'] = round($skuBuckets[$iid]['total_qty_needed'] + (float) $sub->qty, 3);
            $skuBuckets[$iid]['subscription_count']++;
        }

        $skus = array_values(array_map(static function (array $b): array {
            $b['shortfall_qty'] = round(max(0.0, $b['total_qty_needed'] - $b['on_hand_qty']), 3);

            return $b;
        }, $skuBuckets));

        return [
            'date' => $dateStr,
            'due_subscriptions_count' => $dueSubs->count(),
            'unique_customers_count' => count($uniqueCustomers),
            'skus' => $skus,
        ];
    }

    /**
     * Generate morning subscription orders for $targetDate:
     *  - Groups subscriptions by (tenant_id, store_id, customer_id, address_key) into 1 combined order
     *  - Atomically debits `customer_wallets` via `CustomerWalletService::debit()`
     *  - Sets `otp_required = !no_ring_doorstep_drop`
     *  - Logs every outcome into `subscription_runs` and records low-wallet notification on insufficient balance
     *
     * @return array{date: string, orders_created: int, subscriptions_fulfilled: int, insufficient_wallet: int, skipped: int, order_ids: list<string>}
     */
    public function generateOrdersForDate(Carbon $targetDate, ?string $onlyTenantId = null, ?string $onlyStoreId = null): array
    {
        $summary = [
            'date' => $targetDate->toDateString(),
            'orders_created' => 0,
            'subscriptions_fulfilled' => 0,
            'insufficient_wallet' => 0,
            'skipped' => 0,
            'order_ids' => [],
        ];

        if (! Schema::hasTable('customer_subscriptions')) {
            return $summary;
        }

        $tenantIds = $onlyTenantId !== null && $onlyTenantId !== ''
            ? [$onlyTenantId]
            : $this->tenantContext->withoutTenantScope(static function (): array {
                return DB::table('customer_subscriptions')
                    ->where('status', 'active')
                    ->distinct()
                    ->pluck('tenant_id')
                    ->map(static fn ($id): string => (string) $id)
                    ->all();
            });

        foreach ($tenantIds as $tenantId) {
            $this->tenantContext->actingAsTenant($tenantId, function () use ($tenantId, $targetDate, $onlyStoreId, &$summary): void {
                $this->generateForTenant($tenantId, $targetDate, $onlyStoreId, $summary);
            });
        }

        return $summary;
    }

    /**
     * @param  array{date: string, orders_created: int, subscriptions_fulfilled: int, insufficient_wallet: int, skipped: int, order_ids: list<string>}  $summary
     */
    private function generateForTenant(string $tenantId, Carbon $targetDate, ?string $onlyStoreId, array &$summary): void
    {
        $dateStr = $targetDate->toDateString();

        $subsQuery = DB::table('customer_subscriptions')
            ->where('tenant_id', $tenantId)
            ->where('status', 'active');
        if ($onlyStoreId !== null && $onlyStoreId !== '') {
            $subsQuery->where('store_id', $onlyStoreId);
        }
        $subs = $subsQuery->orderBy('created_at')->get();
        if ($subs->isEmpty()) {
            return;
        }

        $subIds = $subs->pluck('id')->map(static fn ($id): string => (string) $id)->all();

        $alreadyRun = array_flip(
            DB::table('subscription_runs')
                ->where('tenant_id', $tenantId)
                ->where('run_date', $dateStr)
                ->whereIn('subscription_id', $subIds)
                ->pluck('subscription_id')
                ->map(static fn ($id): string => (string) $id)
                ->all()
        );

        $skippedSet = array_flip(
            DB::table('subscription_skips')
                ->where('tenant_id', $tenantId)
                ->where('skip_date', $dateStr)
                ->whereIn('subscription_id', $subIds)
                ->pluck('subscription_id')
                ->map(static fn ($id): string => (string) $id)
                ->all()
        );

        // Group due subscriptions by store + customer + address_key
        /** @var array<string, list<object>> $groups */
        $groups = [];
        foreach ($subs as $sub) {
            $sid = (string) $sub->id;
            if (isset($alreadyRun[$sid])) {
                continue;
            }
            if (isset($skippedSet[$sid])) {
                DB::table('subscription_runs')->insertOrIgnore([
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $tenantId,
                    'store_id' => (string) $sub->store_id,
                    'subscription_id' => $sid,
                    'customer_id' => (string) $sub->customer_id,
                    'run_date' => $dateStr,
                    'order_id' => null,
                    'status' => 'skipped',
                    'amount_paise' => 0,
                    'failure_reason' => 'Customer skipped delivery date',
                    'created_at' => now(),
                ]);
                $summary['skipped']++;

                continue;
            }

            if (! $this->isDueOnDate($sub, $targetDate, false)) {
                continue;
            }

            $addrKey = ! empty($sub->address_id)
                ? (string) $sub->address_id
                : md5((string) ($sub->address_snapshot ?? 'default'));
            $groupKey = "{$sub->store_id}|{$sub->customer_id}|{$addrKey}";
            $groups[$groupKey][] = $sub;
        }

        if ($groups === []) {
            return;
        }

        $allItemIds = $subs->pluck('store_item_id')->unique()->map(static fn ($id): string => (string) $id)->values()->all();
        $itemsById = DB::table('store_items')->where('tenant_id', $tenantId)->whereIn('id', $allItemIds)->get()->keyBy('id');
        $pricesByItem = ActiveItemPrice::forItems($allItemIds);

        foreach ($groups as $groupSubs) {
            $first = $groupSubs[0];
            $storeId = (string) $first->store_id;
            $customerId = (string) $first->customer_id;

            $store = Store::query()->where('tenant_id', $tenantId)->where('id', $storeId)->first();
            $customer = DB::table('customers')->where('tenant_id', $tenantId)->where('id', $customerId)->first();
            if (! $store || ! $customer) {
                continue;
            }

            // Build combined order lines
            $lineSpecs = [];
            $orderSubtotal = 0;
            $allNoRing = true;
            $slotLabel = (string) ($first->delivery_slot ?: '06:00-08:00');

            foreach ($groupSubs as $sub) {
                $item = $itemsById->get((string) $sub->store_item_id);
                $priceRow = $pricesByItem[(string) $sub->store_item_id] ?? null;
                $baseUnit = $priceRow
                    ? (int) $priceRow->selling_price_paise
                    : (int) ($sub->unit_price_snapshot_paise ?? 0);
                $discBps = max(0, min(9000, (int) ($sub->discount_bps ?? ($item->subscription_discount_bps ?? 0))));
                $effectiveUnit = (int) round(($baseUnit * (10000 - $discBps)) / 10000);
                $qty = (float) $sub->qty;
                $lineTotal = (int) round($effectiveUnit * $qty);
                $orderSubtotal += $lineTotal;

                if (! (bool) ($sub->no_ring_doorstep_drop ?? true)) {
                    $allNoRing = false;
                }

                $lineSpecs[] = [
                    'sub' => $sub,
                    'item' => $item,
                    'name' => $item ? (string) ($item->name_override ?: $item->sku) : 'Subscription Item',
                    'qty' => $qty,
                    'unit_price_paise' => $effectiveUnit,
                    'line_total_paise' => $lineTotal,
                ];
            }

            if ($orderSubtotal <= 0) {
                continue;
            }

            // Check wallet balance before creating order
            $balance = $this->wallets->balancePaise($tenantId, $customerId);
            if ($balance < $orderSubtotal) {
                foreach ($lineSpecs as $ls) {
                    DB::table('subscription_runs')->insertOrIgnore([
                        'id' => (string) Str::uuid7(),
                        'tenant_id' => $tenantId,
                        'store_id' => $storeId,
                        'subscription_id' => (string) $ls['sub']->id,
                        'customer_id' => $customerId,
                        'run_date' => $dateStr,
                        'order_id' => null,
                        'status' => 'insufficient_wallet',
                        'amount_paise' => $ls['line_total_paise'],
                        'failure_reason' => sprintf('Wallet balance ₹%.2f below required ₹%.2f', $balance / 100, $orderSubtotal / 100),
                        'created_at' => now(),
                    ]);
                    $summary['insufficient_wallet']++;
                }

                // Record customer low-wallet notification in notification_logs
                if (Schema::hasTable('notification_logs')) {
                    DB::table('notification_logs')->insert([
                        'id' => (string) Str::uuid7(),
                        'tenant_id' => $tenantId,
                        'channel' => 'in_app',
                        'recipient' => (string) ($customer->phone_e164 ?: ($customer->email ?: $customerId)),
                        'template' => 'subscription.low_wallet_balance',
                        'status' => 'queued',
                        'detail' => sprintf(
                            'Morning subscription delivery for %s skipped due to low wallet balance (₹%.2f available, ₹%.2f needed). Top up your wallet to resume.',
                            $dateStr,
                            $balance / 100,
                            $orderSubtotal / 100
                        ),
                        'created_at' => now(),
                    ]);
                }

                continue;
            }

            // Atomically debit wallet + insert combined morning order + log subscription_runs
            try {
                $createdOrderId = DB::transaction(function () use (
                    $tenantId,
                    $store,
                    $customer,
                    $first,
                    $lineSpecs,
                    $orderSubtotal,
                    $allNoRing,
                    $slotLabel,
                    $dateStr,
                    $targetDate
                ): string {
                    $orderId = (string) Str::uuid7();
                    $orderNumber = $this->numbers->next($store, 'online');
                    $tokenNumber = $this->numbers->nextToken($store);

                    $this->wallets->debit($tenantId, (string) $customer->id, $orderSubtotal, [
                        'store_id' => (string) $store->id,
                        'order_id' => $orderId,
                        'source' => 'subscription_morning_run',
                        'reference' => $orderNumber,
                        'note' => "Daily subscription auto-debit for {$dateStr}",
                    ]);

                    $addrSnap = is_string($first->address_snapshot ?? null)
                        ? (json_decode((string) $first->address_snapshot, true) ?: [])
                        : (is_array($first->address_snapshot ?? null) ? $first->address_snapshot : []);

                    if ($addrSnap === [] && ! empty($first->address_id) && Schema::hasTable('customer_addresses')) {
                        $addrRow = DB::table('customer_addresses')->where('id', $first->address_id)->first();
                        if ($addrRow) {
                            $addrSnap = [
                                'address' => trim(implode(', ', array_filter([$addrRow->line1 ?? null, $addrRow->line2 ?? null]))),
                                'landmark' => $addrRow->landmark ?? null,
                                'city' => $addrRow->city ?? $store->city,
                                'state' => $addrRow->state ?? null,
                                'pincode' => $addrRow->pincode ?? null,
                                'latitude' => $addrRow->latitude ?? null,
                                'longitude' => $addrRow->longitude ?? null,
                            ];
                        }
                    }

                    $addrSnap['source'] = 'subscription_morning_run';
                    $addrSnap['delivery_slot'] = $slotLabel;
                    $addrSnap['no_ring_doorstep_drop'] = $allNoRing;
                    $addrSnap['subscription_ids'] = array_map(static fn (array $ls): string => (string) $ls['sub']->id, $lineSpecs);

                    $orderInsert = [
                        'id' => $orderId,
                        'tenant_id' => $tenantId,
                        'store_id' => (string) $store->id,
                        'allocated_store_id' => (string) $store->id,
                        'number' => $orderNumber,
                        'token_number' => $tokenNumber,
                        'packing_status' => 'new',
                        'status' => 'accepted',
                        'fulfillment' => 'delivery',
                        'customer_name' => (string) ($customer->name ?: 'Subscriber'),
                        'customer_phone' => (string) ($customer->phone_e164 ?: ''),
                        'address_snapshot' => json_encode($addrSnap),
                        'subtotal_paise' => $orderSubtotal,
                        'delivery_fee_paise' => 0,
                        'discount_paise' => 0,
                        'total_paise' => $orderSubtotal,
                        'payment_status' => 'captured',
                        'payment_method' => 'wallet',
                        'pickup_qr' => 'SELFX-SUB-'.strtoupper(Str::random(8)),
                        'delivery_status' => 'unassigned',
                        'latitude' => isset($addrSnap['latitude']) && is_numeric($addrSnap['latitude']) ? (float) $addrSnap['latitude'] : null,
                        'longitude' => isset($addrSnap['longitude']) && is_numeric($addrSnap['longitude']) ? (float) $addrSnap['longitude'] : null,
                        'order_notes' => $allNoRing ? 'No-ring doorstep drop (Morning Subscription)' : 'Morning Subscription Delivery',
                        'created_at' => now(),
                        'updated_at' => now(),
                    ];
                    if (Schema::hasColumn('orders', 'customer_id')) {
                        $orderInsert['customer_id'] = (string) $customer->id;
                    }
                    if (Schema::hasColumn('orders', 'delivery_slot_date')) {
                        $orderInsert['delivery_slot_date'] = $dateStr;
                    }
                    if (Schema::hasColumn('orders', 'otp_required')) {
                        $orderInsert['otp_required'] = ! $allNoRing;
                    }
                    DB::table('orders')->insert($orderInsert);

                    foreach ($lineSpecs as $ls) {
                        DB::table('order_lines')->insert([
                            'id' => (string) Str::uuid7(),
                            'tenant_id' => $tenantId,
                            'order_id' => $orderId,
                            'store_item_id' => (string) $ls['sub']->store_item_id,
                            'name_snapshot' => $ls['name'],
                            'qty' => $ls['qty'],
                            'unit_price_paise' => $ls['unit_price_paise'],
                            'created_at' => now(),
                            'updated_at' => now(),
                        ]);

                        DB::table('subscription_runs')->insert([
                            'id' => (string) Str::uuid7(),
                            'tenant_id' => $tenantId,
                            'store_id' => (string) $store->id,
                            'subscription_id' => (string) $ls['sub']->id,
                            'customer_id' => (string) $customer->id,
                            'run_date' => $dateStr,
                            'order_id' => $orderId,
                            'status' => 'generated',
                            'amount_paise' => $ls['line_total_paise'],
                            'failure_reason' => null,
                            'created_at' => now(),
                        ]);

                        $nextDate = $this->computeNextDeliveryDate($ls['sub'], $targetDate->copy()->addDay());
                        DB::table('customer_subscriptions')
                            ->where('id', $ls['sub']->id)
                            ->update([
                                'next_delivery_date' => $nextDate,
                                'updated_at' => now(),
                            ]);
                    }

                    return $orderId;
                });

                $summary['orders_created']++;
                $summary['subscriptions_fulfilled'] += count($lineSpecs);
                $summary['order_ids'][] = $createdOrderId;
            } catch (\Throwable $e) {
                foreach ($lineSpecs as $ls) {
                    DB::table('subscription_runs')->insertOrIgnore([
                        'id' => (string) Str::uuid7(),
                        'tenant_id' => $tenantId,
                        'store_id' => $storeId,
                        'subscription_id' => (string) $ls['sub']->id,
                        'customer_id' => $customerId,
                        'run_date' => $dateStr,
                        'order_id' => null,
                        'status' => 'failed',
                        'amount_paise' => $ls['line_total_paise'],
                        'failure_reason' => mb_substr($e->getMessage(), 0, 250),
                        'created_at' => now(),
                    ]);
                }
            }
        }
    }
}
