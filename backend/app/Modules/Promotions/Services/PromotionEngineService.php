<?php

declare(strict_types=1);

namespace App\Modules\Promotions\Services;

use App\Modules\Promotions\Models\Promotion;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * Shared Supermarket & Q-Commerce Promotions Engine:
 * Supports BOGO, Buy X Get Y, Slab Discounts, Bundle Pricing, Happy Hour & Cart Threshold Freebies,
 * plus line-aware BOGO coupon evaluation across Storefront, POS, and Kiosk.
 */
class PromotionEngineService
{
    /**
     * Evaluate active promotions for a cart/bill.
     *
     * @param  list<array{store_item_id: string, qty: float|int, unit_price_paise: int, line_total_paise?: int, category_id?: ?string, brand_id?: ?string, name?: ?string}>  $lines
     * @return array{
     *   promo_discount_paise: int,
     *   applied_promotions: list<array<string, mixed>>,
     *   free_items: list<array<string, mixed>>,
     *   line_discounts: array<string, int>
     * }
     */
    public function evaluate(
        string $tenantId,
        string $storeId,
        string $channel,
        array $lines,
        ?string $couponCode = null,
        ?string $customerId = null,
        ?Carbon $at = null,
        bool $lockForUpdate = false,
    ): array {
        $empty = [
            'promo_discount_paise' => 0,
            'applied_promotions' => [],
            'free_items' => [],
            'line_discounts' => [],
        ];

        if ($lines === [] || ! Schema::hasTable('promotions')) {
            return $empty;
        }

        $now = $at ? $at->copy() : now();
        $storeTz = $this->resolveStoreTimezone($storeId);
        $localNow = $now->copy()->timezone($storeTz);

        $normalizedLines = $this->hydrateLines($tenantId, $lines);
        if ($normalizedLines === []) {
            return $empty;
        }

        $cartSubtotalPaise = array_sum(array_column($normalizedLines, 'line_total_paise'));
        if ($cartSubtotalPaise <= 0) {
            return $empty;
        }
        $totalItemCount = (float) array_sum(array_column($normalizedLines, 'qty'));
        $lineCapByItem = [];
        foreach ($normalizedLines as $nl) {
            $lineCapByItem[$nl['store_item_id']] = ($lineCapByItem[$nl['store_item_id']] ?? 0) + (int) $nl['line_total_paise'];
        }

        $cleanCode = $couponCode !== null ? strtoupper(trim($couponCode)) : '';

        $candidateQuery = Promotion::query()
            ->where('tenant_id', $tenantId)
            ->where('is_active', true);

        if (Schema::hasColumn('promotions', 'status')) {
            $candidateQuery->where(function ($q): void {
                $q->whereNull('status')->orWhere('status', 'active');
            });
        }

        $candidateQuery->orderBy('priority')->orderBy('created_at');
        if ($lockForUpdate) {
            $candidateQuery->lockForUpdate();
        }
        $candidates = $candidateQuery->get();

        if ($candidates->isEmpty()) {
            return $empty;
        }

        $eligibleEvaluations = [];

        foreach ($candidates as $promo) {
            if (! $this->matchesEligibility($promo, $tenantId, $storeId, $channel, $cleanCode, $cartSubtotalPaise, $totalItemCount, $customerId, $now, $localNow, $storeTz)) {
                continue;
            }

            $eval = $this->evaluateSinglePromotion($promo, $normalizedLines, $cartSubtotalPaise);
            if ($eval['discount_paise'] <= 0 && $eval['free_items'] === []) {
                continue;
            }

            $eligibleEvaluations[] = [
                'promo' => $promo,
                'discount_paise' => $eval['discount_paise'],
                'free_items' => $eval['free_items'],
                'line_discounts' => $eval['line_discounts'],
            ];
        }

        if ($eligibleEvaluations === []) {
            return $empty;
        }

        // Partition stackable vs non-stackable: pick best non-stackable OR accumulate stackables
        $appliedPromotions = [];
        $freeItems = [];
        $lineDiscounts = [];
        $totalDiscount = 0;

        $nonStackableBest = null;
        $stackables = [];
        foreach ($eligibleEvaluations as $entry) {
            if ($entry['promo']->stackable) {
                $stackables[] = $entry;
            } elseif ($nonStackableBest === null || $entry['discount_paise'] > $nonStackableBest['discount_paise']) {
                $nonStackableBest = $entry;
            }
        }

        $chosen = [];
        if ($nonStackableBest !== null) {
            $chosen[] = $nonStackableBest;
        }
        foreach ($stackables as $st) {
            $chosen[] = $st;
        }

        $remainingCap = $cartSubtotalPaise;
        foreach ($chosen as $entry) {
            if ($remainingCap <= 0 && $entry['free_items'] === []) {
                break;
            }
            $disc = min($entry['discount_paise'], $remainingCap);
            $remainingCap -= $disc;
            $totalDiscount += $disc;

            /** @var Promotion $p */
            $p = $entry['promo'];
            $appliedPromotions[] = [
                'id' => (string) $p->id,
                'name' => (string) $p->name,
                'code' => $p->code ? (string) $p->code : null,
                'promo_type' => (string) $p->promo_type,
                'discount_paise' => $disc,
                'auto_applied' => empty($p->code),
            ];

            foreach ($entry['free_items'] as $fi) {
                $freeItems[] = $fi;
            }

            $scaledEntryLines = $this->rescaleLineDiscounts($entry['line_discounts'], $disc);
            foreach ($scaledEntryLines as $itemId => $ld) {
                $lineDiscounts[$itemId] = ($lineDiscounts[$itemId] ?? 0) + $ld;
            }
        }

        $cappedTotal = min($totalDiscount, $cartSubtotalPaise);
        $lineDiscounts = $this->clampLineDiscountsToCaps($lineDiscounts, $lineCapByItem, $cappedTotal);

        return [
            'promo_discount_paise' => $cappedTotal,
            'applied_promotions' => $appliedPromotions,
            'free_items' => $freeItems,
            'line_discounts' => $lineDiscounts,
        ];
    }

    /**
     * Evaluate line-aware BOGO / Buy X Get Y discount for a Coupon record (coupons.buy_qty / get_qty / rule_json).
     *
     * @param  list<array{store_item_id: string, qty: float|int, unit_price_paise: int, line_total_paise?: int, category_id?: ?string, brand_id?: ?string}>  $lines
     */
    public function evaluateLineAwareCouponDiscount(object $coupon, int $subtotalPaise, array $lines = []): int
    {
        $kind = strtolower(trim((string) ($coupon->kind ?? 'fixed')));
        $buyQty = isset($coupon->buy_qty) && $coupon->buy_qty !== null ? (int) $coupon->buy_qty : 0;
        $getQty = isset($coupon->get_qty) && $coupon->get_qty !== null ? (int) $coupon->get_qty : 0;

        $rule = [];
        if (! empty($coupon->rule_json)) {
            $rule = is_string($coupon->rule_json)
                ? (json_decode($coupon->rule_json, true) ?: [])
                : (is_array($coupon->rule_json) ? $coupon->rule_json : []);
        }

        if ($kind === 'bogo' || $kind === 'buy_x_get_y' || ($buyQty > 0 && $getQty > 0)) {
            if ($lines === []) {
                return 0;
            }
            $effBuy = max(1, $buyQty ?: (int) ($rule['buy_qty'] ?? 1));
            $effGet = max(1, $getQty ?: (int) ($rule['get_qty'] ?? 1));
            $discountBps = (int) ($rule['get_discount_bps'] ?? 10000);
            $targetItemIds = is_array($rule['target_item_ids'] ?? null) ? $rule['target_item_ids'] : [];
            $targetCategoryIds = is_array($rule['target_category_ids'] ?? null) ? $rule['target_category_ids'] : [];

            $unitPrices = [];
            foreach ($lines as $l) {
                $itemId = (string) ($l['store_item_id'] ?? '');
                if ($targetItemIds !== [] && ! in_array($itemId, $targetItemIds, true)) {
                    continue;
                }
                if ($targetCategoryIds !== [] && ! in_array((string) ($l['category_id'] ?? ''), $targetCategoryIds, true)) {
                    continue;
                }
                $qtyInt = (int) floor((float) ($l['qty'] ?? 0));
                $unit = (int) ($l['unit_price_paise'] ?? 0);
                for ($i = 0; $i < $qtyInt; $i++) {
                    $unitPrices[] = $unit;
                }
            }

            $groupSize = $effBuy + $effGet;
            $freeCount = intdiv(count($unitPrices), $groupSize) * $effGet;
            if ($freeCount <= 0) {
                return 0;
            }
            sort($unitPrices); // Cheapest items free
            $off = 0;
            for ($i = 0; $i < $freeCount; $i++) {
                $off += (int) round(($unitPrices[$i] * $discountBps) / 10000);
            }

            $maxDisc = (int) ($coupon->max_discount_paise ?? 0);
            if ($maxDisc > 0) {
                $off = min($off, $maxDisc);
            }

            return min($off, $subtotalPaise);
        }

        // Standard percent / fixed (coupons.value stays in whole RUPEES for fixed coupons!)
        $off = $kind === 'percent'
            ? intdiv($subtotalPaise * (int) $coupon->value, 100)
            : ((int) $coupon->value) * 100;

        $maxDiscountPaise = (int) ($coupon->max_discount_paise ?? 0);
        if ($maxDiscountPaise > 0 && $kind === 'percent') {
            $off = min($off, $maxDiscountPaise);
        }

        return min($off, $subtotalPaise);
    }

    /**
     * Atomically verify usage limits under row locks, increment redemption counts, and persist
     * per-customer redemption audit rows for applied promotions inside a transaction.
     *
     * @param  list<array<string, mixed>>  $appliedPromotions
     */
    public function recordRedemptions(
        array $appliedPromotions,
        ?string $tenantId = null,
        ?string $customerId = null,
        ?string $orderId = null,
        ?string $saleId = null,
    ): void {
        if (! Schema::hasTable('promotions') || $appliedPromotions === []) {
            return;
        }

        $byPromoId = [];
        foreach ($appliedPromotions as $ap) {
            $promoId = (string) ($ap['id'] ?? '');
            if ($promoId === '') {
                continue;
            }
            if (! isset($byPromoId[$promoId])) {
                $byPromoId[$promoId] = $ap;
            } else {
                $byPromoId[$promoId]['discount_paise'] = (int) ($byPromoId[$promoId]['discount_paise'] ?? 0) + (int) ($ap['discount_paise'] ?? 0);
            }
        }
        if ($byPromoId === []) {
            return;
        }

        // Lock in deterministic UUID order to prevent deadlocks under concurrent checkouts
        ksort($byPromoId);
        $hasRedemptionsTable = Schema::hasTable('promotion_redemptions');
        $cleanCustomerId = ($customerId !== null && trim($customerId) !== '') ? trim($customerId) : null;
        $cleanOrderId = ($orderId !== null && trim($orderId) !== '') ? trim($orderId) : null;
        $cleanSaleId = ($saleId !== null && trim($saleId) !== '') ? trim($saleId) : null;

        DB::transaction(function () use ($byPromoId, $tenantId, $cleanCustomerId, $cleanOrderId, $cleanSaleId, $hasRedemptionsTable): void {
            $now = now();

            foreach ($byPromoId as $promoId => $ap) {
                $promo = DB::table('promotions')
                    ->where('id', $promoId)
                    ->when($tenantId !== null && $tenantId !== '', fn ($q) => $q->where('tenant_id', $tenantId))
                    ->lockForUpdate()
                    ->first();
                if (! $promo) {
                    continue;
                }

                $resolvedTenantId = ($tenantId !== null && $tenantId !== '') ? $tenantId : (string) $promo->tenant_id;

                // Idempotency guard: never double-record the same order or sale redemption
                if ($hasRedemptionsTable && ($cleanOrderId !== null || $cleanSaleId !== null)) {
                    $dupQ = DB::table('promotion_redemptions')
                        ->where('tenant_id', $resolvedTenantId)
                        ->where('promotion_id', $promoId);
                    if ($cleanOrderId !== null && $cleanSaleId !== null) {
                        $dupQ->where(function ($q) use ($cleanOrderId, $cleanSaleId): void {
                            $q->where('order_id', $cleanOrderId)->orWhere('sale_id', $cleanSaleId);
                        });
                    } elseif ($cleanOrderId !== null) {
                        $dupQ->where('order_id', $cleanOrderId);
                    } else {
                        $dupQ->where('sale_id', $cleanSaleId);
                    }
                    if ($dupQ->exists()) {
                        continue;
                    }
                }

                $maxRedemptions = $promo->max_redemptions !== null ? (int) $promo->max_redemptions : null;
                if ($maxRedemptions !== null && $maxRedemptions > 0 && (int) $promo->redemption_count >= $maxRedemptions) {
                    throw new \RuntimeException('promotion.limit_reached');
                }

                $perCustomerLimit = $promo->per_customer_limit !== null ? (int) $promo->per_customer_limit : null;
                if ($perCustomerLimit !== null && $perCustomerLimit > 0 && $hasRedemptionsTable) {
                    if ($cleanCustomerId === null) {
                        throw new \RuntimeException('promotion.customer_limit_reached');
                    }
                    $usedByCustomer = DB::table('promotion_redemptions')
                        ->where('tenant_id', $resolvedTenantId)
                        ->where('promotion_id', $promoId)
                        ->where('customer_id', $cleanCustomerId)
                        ->count();
                    if ($usedByCustomer >= $perCustomerLimit) {
                        throw new \RuntimeException('promotion.customer_limit_reached');
                    }
                }

                $incQuery = DB::table('promotions')->where('id', $promoId);
                if ($maxRedemptions !== null && $maxRedemptions > 0) {
                    $incQuery->where('redemption_count', '<', $maxRedemptions);
                }
                $affected = $incQuery->increment('redemption_count', 1, ['updated_at' => $now]);
                if ($affected === 0) {
                    throw new \RuntimeException('promotion.limit_reached');
                }

                if ($hasRedemptionsTable) {
                    DB::table('promotion_redemptions')->insert([
                        'id' => (string) Str::uuid7(),
                        'tenant_id' => $resolvedTenantId,
                        'promotion_id' => $promoId,
                        'customer_id' => $cleanCustomerId,
                        'order_id' => $cleanOrderId,
                        'sale_id' => $cleanSaleId,
                        'discount_paise' => max(0, (int) ($ap['discount_paise'] ?? 0)),
                        'created_at' => $now,
                    ]);
                }
            }
        });
    }

    /**
     * Reverse recorded promotion redemptions when an order is cancelled or a sale is voided,
     * restoring both global redemption_count and per-customer allowances atomically.
     */
    public function releaseRedemptions(?string $tenantId = null, ?string $orderId = null, ?string $saleId = null): int
    {
        $cleanOrderId = ($orderId !== null && trim($orderId) !== '') ? trim($orderId) : null;
        $cleanSaleId = ($saleId !== null && trim($saleId) !== '') ? trim($saleId) : null;

        if (($cleanOrderId === null && $cleanSaleId === null) || ! Schema::hasTable('promotion_redemptions') || ! Schema::hasTable('promotions')) {
            return 0;
        }

        return (int) DB::transaction(function () use ($tenantId, $cleanOrderId, $cleanSaleId): int {
            $query = DB::table('promotion_redemptions')
                ->when($tenantId !== null && $tenantId !== '', fn ($q) => $q->where('tenant_id', $tenantId))
                ->where(function ($q) use ($cleanOrderId, $cleanSaleId): void {
                    if ($cleanOrderId !== null && $cleanSaleId !== null) {
                        $q->where('order_id', $cleanOrderId)->orWhere('sale_id', $cleanSaleId);
                    } elseif ($cleanOrderId !== null) {
                        $q->where('order_id', $cleanOrderId);
                    } else {
                        $q->where('sale_id', $cleanSaleId);
                    }
                })
                ->lockForUpdate();

            $rows = $query->get(['id', 'promotion_id']);
            if ($rows->isEmpty()) {
                return 0;
            }

            $countsByPromo = [];
            $rowIds = [];
            foreach ($rows as $row) {
                $rowIds[] = (string) $row->id;
                $pid = (string) $row->promotion_id;
                $countsByPromo[$pid] = ($countsByPromo[$pid] ?? 0) + 1;
            }
            ksort($countsByPromo);

            $now = now();
            foreach ($countsByPromo as $promoId => $releaseCount) {
                $promo = DB::table('promotions')->where('id', $promoId)->lockForUpdate()->first();
                if (! $promo) {
                    continue;
                }
                $nextCount = max(0, (int) $promo->redemption_count - $releaseCount);
                DB::table('promotions')->where('id', $promoId)->update([
                    'redemption_count' => $nextCount,
                    'updated_at' => $now,
                ]);
            }

            DB::table('promotion_redemptions')->whereIn('id', $rowIds)->delete();

            return count($rowIds);
        });
    }

    /**
     * Interpret date-only / UTC-midnight starts_at in the store's local timezone startOfDay().
     */
    public static function resolveEffectiveStartsAt(?Carbon $startsAt, string $storeTz): ?Carbon
    {
        if ($startsAt === null) {
            return null;
        }
        $utc = $startsAt->copy()->utc();
        if ($utc->format('H:i:s') === '00:00:00') {
            return Carbon::createFromFormat('Y-m-d', $utc->format('Y-m-d'), $storeTz)->startOfDay()->utc();
        }

        return $utc;
    }

    /**
     * Interpret date-only / UTC-midnight ends_at in the store's local timezone endOfDay()
     * so promotions never expire 18.5-24 hours early in IST / non-UTC stores.
     */
    public static function resolveEffectiveEndsAt(?Carbon $endsAt, string $storeTz): ?Carbon
    {
        if ($endsAt === null) {
            return null;
        }
        $utc = $endsAt->copy()->utc();
        if ($utc->format('H:i:s') === '00:00:00') {
            return Carbon::createFromFormat('Y-m-d', $utc->format('Y-m-d'), $storeTz)->endOfDay()->utc();
        }

        return $utc;
    }

    private function matchesEligibility(
        Promotion $promo,
        string $tenantId,
        string $storeId,
        string $channel,
        string $cleanCode,
        int $cartSubtotalPaise,
        float $totalItemCount,
        ?string $customerId,
        Carbon $now,
        Carbon $localNow,
        string $storeTz,
    ): bool {
        // Status check: never apply draft or paused promotions
        if (! $promo->is_active) {
            return false;
        }
        if ($promo->status !== null && $promo->status !== '' && $promo->status !== 'active') {
            return false;
        }

        // Code check: null/empty = auto-apply; otherwise must match provided code
        $promoCode = $promo->code !== null ? strtoupper(trim((string) $promo->code)) : '';
        if ($promoCode !== '' && $promoCode !== $cleanCode) {
            return false;
        }

        // Channel check
        $channels = is_array($promo->channels) && $promo->channels !== [] ? $promo->channels : ['all'];
        if (! in_array('all', $channels, true) && ! in_array($channel, $channels, true)) {
            return false;
        }

        // Store scope check
        $storeIds = is_array($promo->store_ids) ? $promo->store_ids : [];
        if ($storeIds !== [] && ! in_array($storeId, $storeIds, true)) {
            return false;
        }

        // Date range check (HIGH-14 / B-HIGH-34: evaluate date-only starts_at/ends_at in store timezone)
        $effectiveStartsAt = self::resolveEffectiveStartsAt($promo->starts_at, $storeTz);
        if ($effectiveStartsAt !== null && $now->lt($effectiveStartsAt)) {
            return false;
        }
        $effectiveEndsAt = self::resolveEffectiveEndsAt($promo->ends_at, $storeTz);
        if ($effectiveEndsAt !== null && $now->gt($effectiveEndsAt)) {
            return false;
        }

        // Minimum cart & minimum item count checks
        if ((int) $promo->min_cart_paise > 0 && $cartSubtotalPaise < (int) $promo->min_cart_paise) {
            return false;
        }
        if ($promo->min_item_count !== null && (int) $promo->min_item_count > 0 && $totalItemCount < (float) $promo->min_item_count) {
            return false;
        }

        // Global redemption cap check
        if ($promo->max_redemptions !== null && (int) $promo->max_redemptions > 0 && (int) $promo->redemption_count >= (int) $promo->max_redemptions) {
            return false;
        }

        // Per-customer redemption limit check (anonymous guests cannot bypass per-customer limits)
        if ($promo->per_customer_limit !== null && (int) $promo->per_customer_limit > 0 && Schema::hasTable('promotion_redemptions')) {
            if ($customerId === null || trim($customerId) === '') {
                return false;
            }
            $usedByCustomer = DB::table('promotion_redemptions')
                ->where('tenant_id', $tenantId)
                ->where('promotion_id', $promo->id)
                ->where('customer_id', $customerId)
                ->count();
            if ($usedByCustomer >= (int) $promo->per_customer_limit) {
                return false;
            }
        }

        // Day-of-week check (0=Sun..6=Sat)
        $days = is_array($promo->days_of_week) ? $promo->days_of_week : [];
        if ($days !== []) {
            $intDays = array_map('intval', $days);
            if (! in_array((int) $localNow->dayOfWeek, $intDays, true)) {
                return false;
            }
        }

        // Time-of-day window check (HH:MM in store timezone)
        $startTime = $promo->start_time ? substr(trim((string) $promo->start_time), 0, 5) : '';
        $endTime = $promo->end_time ? substr(trim((string) $promo->end_time), 0, 5) : '';
        if ($startTime !== '' && $endTime !== '') {
            $curHm = $localNow->format('H:i');
            if ($startTime <= $endTime) {
                if ($curHm < $startTime || $curHm > $endTime) {
                    return false;
                }
            } else {
                // Overnight window (e.g. 22:00 to 02:00)
                if ($curHm < $startTime && $curHm > $endTime) {
                    return false;
                }
            }
        }

        return true;
    }

    /**
     * @param  list<array{store_item_id: string, qty: float, unit_price_paise: int, line_total_paise: int, category_id: ?string, brand_id: ?string, name: string}>  $lines
     * @return array{discount_paise: int, free_items: list<array<string, mixed>>, line_discounts: array<string, int>}
     */
    private function evaluateSinglePromotion(Promotion $promo, array $lines, int $cartSubtotalPaise): array
    {
        $type = (string) $promo->promo_type;
        $discount = 0;
        $freeItems = [];
        $lineDiscounts = [];

        $buyLines = $this->filterByScope($lines, (string) $promo->buy_scope, $promo->buy_target_ids);
        $getScope = (string) ($promo->get_scope ?: 'same');
        $getLines = $getScope === 'same'
            ? $buyLines
            : $this->filterByScope($lines, $getScope, $promo->get_target_ids);

        $bps = max(0, min(10000, (int) ($promo->get_discount_bps ?? 10000)));
        $buyQty = max(1, (int) ceil((float) ($promo->buy_qty ?: 1)));
        $getQty = max(1, (int) ceil((float) ($promo->get_qty ?: 1)));

        if ($type === 'discount') {
            $eligibleTotal = (int) array_sum(array_column($buyLines, 'line_total_paise'));
            if ($eligibleTotal > 0) {
                $fixedPaise = (int) ($promo->discount_amount_paise ?? 0);
                if (($promo->discount_type ?? null) === 'fixed' && $fixedPaise > 0) {
                    $discount = min($eligibleTotal, $fixedPaise);
                    $remaining = $discount;
                    $lastIdx = count($buyLines) - 1;
                    foreach ($buyLines as $idx => $l) {
                        $ld = $idx === $lastIdx
                            ? min($remaining, (int) $l['line_total_paise'])
                            : min($remaining, (int) round(($l['line_total_paise'] / $eligibleTotal) * $discount));
                        $remaining -= $ld;
                        if ($ld > 0) {
                            $lineDiscounts[$l['store_item_id']] = ($lineDiscounts[$l['store_item_id']] ?? 0) + $ld;
                        }
                    }
                } else {
                    $discount = (int) round(($eligibleTotal * $bps) / 10000);
                    foreach ($buyLines as $l) {
                        $ld = (int) round(($l['line_total_paise'] * $bps) / 10000);
                        if ($ld > 0) {
                            $lineDiscounts[$l['store_item_id']] = ($lineDiscounts[$l['store_item_id']] ?? 0) + $ld;
                        }
                    }
                }
            }
        } elseif ($type === 'bogo' || ($type === 'buy_x_get_y' && $getScope === 'same')) {
            // Same-pool BOGO / Buy X Get Y: every (buyQty + getQty) units gets getQty cheapest units discounted
            $units = [];
            foreach ($buyLines as $l) {
                $qtyInt = (int) floor($l['qty']);
                for ($i = 0; $i < $qtyInt; $i++) {
                    $units[] = [
                        'store_item_id' => $l['store_item_id'],
                        'name' => $l['name'],
                        'unit_price_paise' => $l['unit_price_paise'],
                    ];
                }
            }
            $groupSize = $buyQty + $getQty;
            $freeCount = intdiv(count($units), $groupSize) * $getQty;
            if ($freeCount > 0) {
                usort($units, static fn (array $a, array $b): int => $a['unit_price_paise'] <=> $b['unit_price_paise']);
                $freeCountsByItem = [];
                for ($i = 0; $i < $freeCount; $i++) {
                    $u = $units[$i];
                    $d = (int) round(($u['unit_price_paise'] * $bps) / 10000);
                    $discount += $d;
                    $lineDiscounts[$u['store_item_id']] = ($lineDiscounts[$u['store_item_id']] ?? 0) + $d;
                    if ($bps === 10000) {
                        $freeCountsByItem[$u['store_item_id']]['name'] = $u['name'];
                        $freeCountsByItem[$u['store_item_id']]['qty'] = ($freeCountsByItem[$u['store_item_id']]['qty'] ?? 0) + 1;
                    }
                }
                foreach ($freeCountsByItem as $iid => $info) {
                    $freeItems[] = [
                        'store_item_id' => $iid,
                        'name' => $info['name'],
                        'qty' => $info['qty'],
                        'promotion_id' => (string) $promo->id,
                        'promotion_name' => (string) $promo->name,
                    ];
                }
            }
        } elseif ($type === 'buy_x_get_y') {
            // HIGH-14 / B-HIGH-35: Unit-level disjoint allocation so the same cart unit can NEVER satisfy both buy_qty and get_qty
            $buyOnlyUnits = [];
            $getOnlyUnits = [];
            $bothUnits = [];

            foreach ($lines as $l) {
                $inBuy = $this->lineMatchesScope($l, (string) $promo->buy_scope, $promo->buy_target_ids);
                $inGet = $this->lineMatchesScope($l, $getScope, $promo->get_target_ids);
                if (! $inBuy && ! $inGet) {
                    continue;
                }
                $qtyInt = (int) floor($l['qty']);
                for ($i = 0; $i < $qtyInt; $i++) {
                    $unit = [
                        'store_item_id' => $l['store_item_id'],
                        'name' => $l['name'],
                        'unit_price_paise' => $l['unit_price_paise'],
                    ];
                    if ($inBuy && $inGet) {
                        $bothUnits[] = $unit;
                    } elseif ($inBuy) {
                        $buyOnlyUnits[] = $unit;
                    } else {
                        $getOnlyUnits[] = $unit;
                    }
                }
            }

            // Sort ascending by price: cheapest units awarded for 'get', most expensive overlapping units consumed for 'buy'
            usort($getOnlyUnits, static fn (array $a, array $b): int => $a['unit_price_paise'] <=> $b['unit_price_paise']);
            usort($bothUnits, static fn (array $a, array $b): int => $a['unit_price_paise'] <=> $b['unit_price_paise']);

            $freeCountsByItem = [];
            while (true) {
                $buyAvail = count($buyOnlyUnits) + count($bothUnits);
                if ($buyAvail < $buyQty) {
                    break;
                }
                $fromBuyOnly = min($buyQty, count($buyOnlyUnits));
                $needFromBoth = $buyQty - $fromBuyOnly;
                $remainingGetPool = count($getOnlyUnits) + (count($bothUnits) - $needFromBoth);
                if ($remainingGetPool < 1) {
                    break;
                }

                // Consume buy units: buyOnly first, then most expensive overlapping units from the tail of $bothUnits
                if ($fromBuyOnly > 0) {
                    array_splice($buyOnlyUnits, 0, $fromBuyOnly);
                }
                if ($needFromBoth > 0) {
                    array_splice($bothUnits, count($bothUnits) - $needFromBoth, $needFromBoth);
                }

                // Award up to $getQty cheapest units across $getOnlyUnits and remaining $bothUnits
                $awarded = 0;
                while ($awarded < $getQty && ($getOnlyUnits !== [] || $bothUnits !== [])) {
                    if ($getOnlyUnits !== [] && $bothUnits !== []) {
                        $u = ($getOnlyUnits[0]['unit_price_paise'] <= $bothUnits[0]['unit_price_paise'])
                            ? array_shift($getOnlyUnits)
                            : array_shift($bothUnits);
                    } elseif ($getOnlyUnits !== []) {
                        $u = array_shift($getOnlyUnits);
                    } else {
                        $u = array_shift($bothUnits);
                    }
                    $d = (int) round(($u['unit_price_paise'] * $bps) / 10000);
                    $discount += $d;
                    $lineDiscounts[$u['store_item_id']] = ($lineDiscounts[$u['store_item_id']] ?? 0) + $d;
                    if ($bps === 10000) {
                        $freeCountsByItem[$u['store_item_id']]['name'] = $u['name'];
                        $freeCountsByItem[$u['store_item_id']]['qty'] = ($freeCountsByItem[$u['store_item_id']]['qty'] ?? 0) + 1;
                    }
                    $awarded++;
                }
            }

            foreach ($freeCountsByItem as $iid => $info) {
                $freeItems[] = [
                    'store_item_id' => $iid,
                    'name' => $info['name'],
                    'qty' => $info['qty'],
                    'promotion_id' => (string) $promo->id,
                    'promotion_name' => (string) $promo->name,
                ];
            }
        } elseif ($type === 'slab_discount') {
            $tiers = is_array($promo->slab_tiers_json) ? $promo->slab_tiers_json : [];
            $scopeSubtotal = (int) array_sum(array_column($buyLines, 'line_total_paise'));
            $scopeQty = (float) array_sum(array_column($buyLines, 'qty'));
            $bestTierDisc = 0;

            foreach ($tiers as $tier) {
                if (! is_array($tier)) {
                    continue;
                }
                $minQty = isset($tier['min_qty']) ? (float) $tier['min_qty'] : 0.0;
                $minPaise = isset($tier['min_paise']) ? (int) $tier['min_paise'] : (isset($tier['min_cart_paise']) ? (int) $tier['min_cart_paise'] : 0);
                if ($minQty > 0 && $scopeQty < $minQty) {
                    continue;
                }
                if ($minPaise > 0 && $scopeSubtotal < $minPaise) {
                    continue;
                }
                $tDisc = 0;
                if (isset($tier['discount_bps']) && (int) $tier['discount_bps'] > 0) {
                    $tDisc = (int) round(($scopeSubtotal * min(10000, (int) $tier['discount_bps'])) / 10000);
                } elseif (isset($tier['discount_pct']) && (float) $tier['discount_pct'] > 0) {
                    $tDisc = (int) round(($scopeSubtotal * min(100.0, (float) $tier['discount_pct'])) / 100.0);
                } elseif (isset($tier['discount_paise']) && (int) $tier['discount_paise'] > 0) {
                    $tDisc = (int) $tier['discount_paise'];
                } elseif (isset($tier['unit_price_paise']) && (int) $tier['unit_price_paise'] > 0 && $scopeQty > 0) {
                    $targetTotal = (int) round(((int) $tier['unit_price_paise']) * $scopeQty);
                    $tDisc = max(0, $scopeSubtotal - $targetTotal);
                }
                if ($tDisc > $bestTierDisc) {
                    $bestTierDisc = $tDisc;
                }
            }
            $discount = min($bestTierDisc, $scopeSubtotal);
            if ($discount > 0 && $scopeSubtotal > 0) {
                $lineDiscounts = $this->distributeDiscountAcrossLines($buyLines, $discount);
            }
        } elseif ($type === 'bundle_price') {
            // HIGH-14 / B-HIGH-37: Sort ascending (cheapest units bundled first) & exclude items exceeding whole bundle price on open 'any' scope
            $bundlePricePaise = (int) ($promo->slab_tiers_json['bundle_price_paise'] ?? 0);
            $units = [];
            foreach ($buyLines as $l) {
                if ($buyQty >= 2 && (string) $promo->buy_scope === 'any' && $bundlePricePaise > 0 && (int) $l['unit_price_paise'] > $bundlePricePaise) {
                    continue;
                }
                $qtyInt = (int) floor($l['qty']);
                for ($i = 0; $i < $qtyInt; $i++) {
                    $units[] = [
                        'store_item_id' => $l['store_item_id'],
                        'unit_price_paise' => (int) $l['unit_price_paise'],
                    ];
                }
            }
            $bundles = intdiv(count($units), $buyQty);
            if ($bundles > 0 && $bundlePricePaise > 0) {
                usort($units, static fn (array $a, array $b): int => $a['unit_price_paise'] <=> $b['unit_price_paise']);
                $bundledUnits = array_slice($units, 0, $bundles * $buyQty);
                $bundleOriginal = array_sum(array_column($bundledUnits, 'unit_price_paise'));
                $discount = max(0, $bundleOriginal - ($bundles * $bundlePricePaise));
                if ($discount > 0 && $bundleOriginal > 0) {
                    $bundledByItem = [];
                    foreach ($bundledUnits as $bu) {
                        $iid = $bu['store_item_id'];
                        if (! isset($bundledByItem[$iid])) {
                            $bundledByItem[$iid] = ['store_item_id' => $iid, 'line_total_paise' => 0];
                        }
                        $bundledByItem[$iid]['line_total_paise'] += $bu['unit_price_paise'];
                    }
                    $lineDiscounts = $this->distributeDiscountAcrossLines(array_values($bundledByItem), $discount);
                }
            }
        } elseif ($type === 'happy_hour') {
            $scopeSubtotal = (int) array_sum(array_column($buyLines, 'line_total_paise'));
            $fixedPaise = (int) ($promo->discount_amount_paise ?? 0);
            if ($scopeSubtotal > 0 && ($promo->discount_type ?? null) === 'fixed' && $fixedPaise > 0) {
                $discount = min($scopeSubtotal, $fixedPaise);
                $lineDiscounts = $this->distributeDiscountAcrossLines($buyLines, $discount);
            } else {
                $discount = (int) round(($scopeSubtotal * $bps) / 10000);
                foreach ($buyLines as $l) {
                    $ld = (int) round(($l['line_total_paise'] * $bps) / 10000);
                    if ($ld > 0) {
                        $lineDiscounts[$l['store_item_id']] = ($lineDiscounts[$l['store_item_id']] ?? 0) + $ld;
                    }
                }
            }
        } elseif ($type === 'cart_threshold_freebie') {
            if ($cartSubtotalPaise >= (int) $promo->min_cart_paise) {
                if ($getLines !== []) {
                    $cheapest = $getLines[0];
                    foreach ($getLines as $gl) {
                        if ($gl['unit_price_paise'] < $cheapest['unit_price_paise']) {
                            $cheapest = $gl;
                        }
                    }
                    $qtyFree = min($getQty, (int) floor($cheapest['qty']));
                    if ($qtyFree > 0) {
                        $discount = (int) round(($cheapest['unit_price_paise'] * $qtyFree * $bps) / 10000);
                        $lineDiscounts[$cheapest['store_item_id']] = ($lineDiscounts[$cheapest['store_item_id']] ?? 0) + $discount;
                        if ($bps === 10000) {
                            $freeItems[] = [
                                'store_item_id' => $cheapest['store_item_id'],
                                'name' => $cheapest['name'],
                                'qty' => $qtyFree,
                                'promotion_id' => (string) $promo->id,
                                'promotion_name' => (string) $promo->name,
                            ];
                        }
                    }
                } elseif (! empty($promo->get_target_ids)) {
                    // Inform frontend/POS which freebie SKU is unlocked even if not yet added to cart (tenant-scoped!)
                    $targetId = (string) ($promo->get_target_ids[0] ?? '');
                    if ($targetId !== '') {
                        $itemName = (string) (DB::table('store_items')
                            ->where('tenant_id', $promo->tenant_id)
                            ->where('id', $targetId)
                            ->value('name_override') ?? 'Free Gift');
                        $freeItems[] = [
                            'store_item_id' => $targetId,
                            'name' => $itemName,
                            'qty' => $getQty,
                            'promotion_id' => (string) $promo->id,
                            'promotion_name' => (string) $promo->name,
                        ];
                    }
                }
            }
        }

        if ($promo->max_discount_paise !== null && (int) $promo->max_discount_paise > 0) {
            $discount = min($discount, (int) $promo->max_discount_paise);
        }
        $discount = max(0, min($discount, $cartSubtotalPaise));
        $lineDiscounts = $this->rescaleLineDiscounts($lineDiscounts, $discount);

        return [
            'discount_paise' => $discount,
            'free_items' => $freeItems,
            'line_discounts' => $lineDiscounts,
        ];
    }

    /**
     * @param  list<array<string, mixed>>  $lines
     * @return list<array{store_item_id: string, qty: float, unit_price_paise: int, line_total_paise: int, category_id: ?string, brand_id: ?string, name: string}>
     */
    private function hydrateLines(string $tenantId, array $lines): array
    {
        $missingMetaIds = [];
        foreach ($lines as $l) {
            $id = (string) ($l['store_item_id'] ?? '');
            if ($id !== '' && (! array_key_exists('category_id', $l) || ! array_key_exists('brand_id', $l) || empty($l['name']))) {
                $missingMetaIds[] = $id;
            }
        }
        $metaById = $missingMetaIds !== []
            ? DB::table('store_items')
                ->where('tenant_id', $tenantId)
                ->whereIn('id', array_values(array_unique($missingMetaIds)))
                ->get(['id', 'category_id', 'sub_category_id', 'brand_id', 'name_override', 'sku'])
                ->keyBy('id')
            : collect();

        $out = [];
        foreach ($lines as $l) {
            $id = (string) ($l['store_item_id'] ?? '');
            $qty = (float) ($l['qty'] ?? 0);
            $unit = (int) ($l['unit_price_paise'] ?? 0);
            if ($id === '' || $qty <= 0 || $unit <= 0) {
                continue;
            }
            $meta = $metaById->get($id);
            $out[] = [
                'store_item_id' => $id,
                'qty' => $qty,
                'unit_price_paise' => $unit,
                'line_total_paise' => isset($l['line_total_paise']) ? (int) $l['line_total_paise'] : (int) round($unit * $qty),
                'category_id' => array_key_exists('category_id', $l) ? ($l['category_id'] ? (string) $l['category_id'] : null) : ($meta?->category_id ? (string) $meta->category_id : null),
                'sub_category_id' => array_key_exists('sub_category_id', $l) ? ($l['sub_category_id'] ? (string) $l['sub_category_id'] : null) : ($meta?->sub_category_id ? (string) $meta->sub_category_id : null),
                'brand_id' => array_key_exists('brand_id', $l) ? ($l['brand_id'] ? (string) $l['brand_id'] : null) : ($meta?->brand_id ? (string) $meta->brand_id : null),
                'name' => ! empty($l['name']) ? (string) $l['name'] : (string) ($meta?->name_override ?: ($meta?->sku ?: 'Item')),
            ];
        }

        return $out;
    }

    /**
     * @param  list<array{store_item_id: string, qty: float, unit_price_paise: int, line_total_paise: int, category_id: ?string, sub_category_id?: ?string, brand_id: ?string, name: string}>  $lines
     * @param  array<int, mixed>|null  $targetIds
     * @return list<array{store_item_id: string, qty: float, unit_price_paise: int, line_total_paise: int, category_id: ?string, sub_category_id?: ?string, brand_id: ?string, name: string}>
     */
    private function filterByScope(array $lines, string $scope, ?array $targetIds): array
    {
        return array_values(array_filter($lines, fn (array $l): bool => $this->lineMatchesScope($l, $scope, $targetIds)));
    }

    /**
     * @param  array{store_item_id: string, qty: float, unit_price_paise: int, line_total_paise: int, category_id: ?string, sub_category_id?: ?string, brand_id: ?string, name: string}  $line
     * @param  array<int, mixed>|null  $targetIds
     */
    private function lineMatchesScope(array $line, string $scope, ?array $targetIds): bool
    {
        $targets = is_array($targetIds) ? array_map('strval', $targetIds) : [];
        if ($scope === 'any' || $targets === []) {
            return true;
        }

        return match ($scope) {
            'item' => in_array($line['store_item_id'], $targets, true),
            'category' => ($line['category_id'] !== null && in_array($line['category_id'], $targets, true))
                || (($line['sub_category_id'] ?? null) !== null && in_array((string) $line['sub_category_id'], $targets, true)),
            'brand' => $line['brand_id'] !== null && in_array($line['brand_id'], $targets, true),
            default => true,
        };
    }

    /**
     * @param  list<array{store_item_id: string, line_total_paise: int}>  $lines
     * @return array<string, int>
     */
    private function distributeDiscountAcrossLines(array $lines, int $discountPaise): array
    {
        if ($discountPaise <= 0 || $lines === []) {
            return [];
        }
        $total = (int) array_sum(array_column($lines, 'line_total_paise'));
        if ($total <= 0) {
            return [];
        }
        $out = [];
        $remaining = $discountPaise;
        $lastIdx = count($lines) - 1;
        foreach ($lines as $idx => $l) {
            $lineTotal = (int) $l['line_total_paise'];
            if ($lineTotal <= 0) {
                continue;
            }
            $ld = $idx === $lastIdx
                ? min($remaining, $lineTotal)
                : min($remaining, (int) round(($lineTotal / $total) * $discountPaise));
            $remaining -= $ld;
            if ($ld > 0) {
                $out[$l['store_item_id']] = ($out[$l['store_item_id']] ?? 0) + $ld;
            }
        }

        return $out;
    }

    /**
     * Proportionally rescale a promotion's line_discounts map so its sum equals $targetTotalPaise.
     *
     * @param  array<string, int>  $lineDiscounts
     * @return array<string, int>
     */
    private function rescaleLineDiscounts(array $lineDiscounts, int $targetTotalPaise): array
    {
        if ($targetTotalPaise <= 0 || $lineDiscounts === []) {
            return [];
        }
        $currentSum = array_sum($lineDiscounts);
        if ($currentSum <= 0 || $currentSum === $targetTotalPaise) {
            return $lineDiscounts;
        }
        $keys = array_keys($lineDiscounts);
        $lastKey = end($keys);
        $out = [];
        $remaining = $targetTotalPaise;
        foreach ($lineDiscounts as $itemId => $amount) {
            if ($amount <= 0) {
                continue;
            }
            $scaled = $itemId === $lastKey
                ? $remaining
                : min($remaining, (int) round(($amount / $currentSum) * $targetTotalPaise));
            $remaining -= $scaled;
            if ($scaled > 0) {
                $out[$itemId] = $scaled;
            }
        }

        return $out;
    }

    /**
     * Clamp stacked per-item line discounts at each item's cart subtotal and reconcile remainder.
     *
     * @param  array<string, int>  $lineDiscounts
     * @param  array<string, int>  $lineCapByItem
     * @return array<string, int>
     */
    private function clampLineDiscountsToCaps(array $lineDiscounts, array $lineCapByItem, int $targetTotalPaise): array
    {
        if ($targetTotalPaise <= 0 || $lineDiscounts === []) {
            return [];
        }
        $clamped = [];
        foreach ($lineDiscounts as $itemId => $val) {
            $cap = (int) ($lineCapByItem[$itemId] ?? $val);
            $v = max(0, min($val, $cap));
            if ($v > 0) {
                $clamped[$itemId] = $v;
            }
        }
        $sum = array_sum($clamped);
        if ($sum > $targetTotalPaise) {
            return $this->rescaleLineDiscounts($clamped, $targetTotalPaise);
        }

        return $clamped;
    }

    private function resolveStoreTimezone(string $storeId): string
    {
        $raw = (string) (DB::table('stores')->where('id', $storeId)->value('timezone') ?? 'Asia/Kolkata');
        $clean = trim(explode(' ', $raw)[0] ?: 'Asia/Kolkata');

        return in_array($clean, timezone_identifiers_list(), true) ? $clean : 'Asia/Kolkata';
    }
}
