<?php

namespace App\Modules\Pos\Actions;

use App\Jobs\DispatchIntegrationNotificationsJob;
use App\Jobs\GenerateEInvoiceJob;
use App\Jobs\PushExternalStockJob;
use App\Modules\Catalog\Models\Product;
use App\Modules\Customers\Actions\PostLoyalty;
use App\Modules\Customers\Support\CustomerWalletService;
use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Inventory\Models\TimeSlot;
use App\Modules\Inventory\Services\ComboStockService;
use App\Modules\Marketing\Services\MarketingDispatchService;
use App\Modules\Notifications\Services\SaleNotificationDispatcher;
use App\Modules\Orders\Support\OrderNumberGenerator;
use App\Modules\Orders\Support\OrderTaxCalculator;
use App\Modules\Plans\Support\Entitlement;
use App\Modules\Pos\Models\Sale;
use App\Modules\Pos\Support\Gst;
use App\Modules\Promotions\Services\GiftCardService;
use App\Modules\Promotions\Services\PromotionEngineService;
use App\Modules\Printing\Events\SaleCompleted;
use App\Modules\Tenancy\Models\Store;
use App\Services\BatchManagementService;
use App\Services\EInvoiceService;
use App\Support\ActiveItemPrice;
use App\Support\TenantSettings;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use RuntimeException;

class CompleteCashSale
{
    public function __construct(
        private PostStock $stock,
        private Entitlement $entitlements,
        private PostLoyalty $loyalty,
        private OrderNumberGenerator $numbers,
    ) {}

    /**
     * @param  list<array{store_item_id: string, qty: float|int|string}>  $lines
     * @return array<string, mixed>
     */
    public function handle(Store $store, string $userId, string $clientUuid, array $lines, int $cashTenderPaise, ?string $customerId = null, int $redeemPoints = 0, int $discountPaise = 0, ?array $payments = null, bool $oversell = false, ?string $counterId = null, bool $skipCloudCustomerReceipt = false, ?string $couponCode = null, int $shippingPaise = 0): array
    {
        if ($shippingPaise < 0) {
            throw new RuntimeException('Shipping charge cannot be negative.');
        }

        $existing = DB::table('sales')->where('tenant_id', $store->tenant_id)->where('client_uuid', $clientUuid)->first();
        if ($existing) {
            return $this->present($existing);
        }

        if ($couponCode === null && app()->bound('request') && request()->isMethod('post') && ! request()->has('sales')) {
            $reqCoupon = trim((string) (request()->input('coupon_code') ?? ''));
            if ($reqCoupon !== '') {
                $couponCode = $reqCoupon;
            }
        }

        $this->entitlements->assertOrders($store->tenant_id);

        $storeSettingsArr = is_array($store->settings) ? $store->settings : [];
        $posSettingsArr = is_array($storeSettingsArr['pos'] ?? null) ? $storeSettingsArr['pos'] : [];
        $requireOpenShift = ($posSettingsArr['requireOpenShift'] ?? ($posSettingsArr['require_open_shift'] ?? ($storeSettingsArr['require_open_shift'] ?? true))) !== false;
        $shift = DB::table('shifts')->where('store_id', $store->id)->where('status', 'open')->first();
        if (! $shift && $requireOpenShift) {
            throw new RuntimeException('conflict.shift_open');
        }

        $resolvedCounterId = $shift?->counter_id
            ?? DB::table('counters')->where('store_id', $store->id)->value('id');
        if ($counterId) {
            $validCounter = DB::table('counters')
                ->where('id', $counterId)
                ->where('store_id', $store->id)
                ->where('tenant_id', $store->tenant_id)
                ->exists();
            if ($validCounter) {
                $resolvedCounterId = $counterId;
            }
        }

        $result = DB::transaction(function () use ($store, $userId, $clientUuid, $lines, $cashTenderPaise, $shift, $resolvedCounterId, $customerId, $redeemPoints, $discountPaise, $payments, $oversell, $couponCode, $shippingPaise) {
            $again = DB::table('sales')->where('tenant_id', $store->tenant_id)->where('client_uuid', $clientUuid)->first();
            if ($again) {
                return $this->present($again);
            }

            if (($store->location_role ?? 'store') === 'warehouse') {
                throw new RuntimeException('POS counter billing is only permitted on retail stores, not warehouses. Transfer stock to a retail store first.');
            }
            $inclusive = $store->gst_pricing_mode !== 'exclusive';
            $built = [];
            $subtotal = 0;
            $cgst = 0;
            $sgst = 0;
            $igst = 0;
            $cessTotal = 0;
            $taxCalculator = app(OrderTaxCalculator::class);
            $storeState = substr(preg_replace('/\D+/', '', (string) ($store->state_code ?? ($store->settings['tenant']['stateCode'] ?? ''))) ?? '', 0, 2);
            $buyerState = '';
            $customerPhone = null;
            if (! empty($customerId)) {
                $customerRow = DB::table('customers')->where('id', $customerId)->first(['gstin', 'phone_e164']);
                $buyerGstin = (string) ($customerRow->gstin ?? '');
                if (strlen($buyerGstin) >= 2 && ctype_digit(substr($buyerGstin, 0, 2))) {
                    $buyerState = substr($buyerGstin, 0, 2);
                }
                $customerPhone = $customerRow?->phone_e164 ? (string) $customerRow->phone_e164 : null;
            }
            $interstate = $storeState !== '' && $buyerState !== '' && $storeState !== $buyerState;
            $isComposition = (bool) ($store->is_composition_dealer ?? false)
                || (bool) ($store->settings['tenant']['isCompositionDealer'] ?? false);

            $lineItemIds = array_values(array_unique(array_filter(array_map(
                static fn (array $l): string => (string) ($l['store_item_id'] ?? ''),
                $lines
            ))));
            $qtyByItemId = [];
            foreach ($lines as $l) {
                $iid = (string) ($l['store_item_id'] ?? '');
                if ($iid !== '') {
                    $qtyByItemId[$iid] = ($qtyByItemId[$iid] ?? 0.0) + max(0.0, (float) ($l['qty'] ?? 0));
                }
            }
            $resolvedPriceListId = ActiveItemPrice::resolvePriceListId((string) $store->tenant_id, $customerId, 'pos');
            $pricesByItem = ActiveItemPrice::forItems($lineItemIds, null, $resolvedPriceListId, $qtyByItemId);
            $slotRestrictions = TimeSlot::evaluateRestrictions(
                (string) $store->tenant_id,
                (string) $store->id,
                'pos'
            );
            $blockedCategoryIds = $slotRestrictions['blocked_category_ids'] ?? [];

            foreach ($lines as $line) {
                $item = StoreItem::query()->where('store_id', $store->id)->find($line['store_item_id']);
                if (! $item) {
                    throw new RuntimeException('Unknown item.');
                }
                if (($item->is_available ?? true) === false) {
                    throw new RuntimeException(($item->name_override ?: $item->sku).' is marked out of stock.');
                }
                if ($blockedCategoryIds !== [] && ! empty($item->category_id) && in_array((string) $item->category_id, $blockedCategoryIds, true)) {
                    throw new RuntimeException(($item->name_override ?: $item->sku).' is outside its allowed POS sales time window.');
                }
                $qty = (float) $line['qty'];
                if ($qty <= 0) {
                    throw new RuntimeException('Quantity must be positive.');
                }
                $price = $pricesByItem[(string) $item->id] ?? null;
                if (! $price) {
                    throw new RuntimeException('Item has no active price for this date and time.');
                }
                $shelf = (int) $price->selling_price_paise;
                $unit = $shelf;
                if (isset($line['unit_price_paise']) && $line['unit_price_paise'] !== null && (int) $line['unit_price_paise'] !== $shelf) {
                    $unit = (int) $line['unit_price_paise'];
                    $maxAllowed = max(
                        $shelf,
                        (int) ($price->mrp_paise ?? 0),
                        (int) ($item->wholesale_paise ?? 0),
                    );
                    if ($unit < 0 || $unit > $maxAllowed) {
                        throw new RuntimeException('price.too_high');
                    }
                    if (trim((string) ($line['price_reason'] ?? '')) === '') {
                        throw new RuntimeException('price.reason');
                    }
                }
                $master = $item->master_product_id ? Product::query()->find($item->master_product_id) : null;
                $tax = $master?->tax_class_id
                    ? DB::table($this->catalog('tax_classes'))->where('id', $master->tax_class_id)->first()
                    : null;
                // F-32: Use canonical OrderTaxCalculator so explicit 0% GST items are never overridden to default_gst_bps,
                // inclusive Cess is extracted inside MRP rather than stacked on top, and composition dealers have 0 GST + 0 Cess.
                $rates = $taxCalculator->resolveLineRates($store, $item, $tax, $isComposition);
                $gstBps = $rates['gst_bps'];
                $cessBps = $rates['cess_bps'];
                $gross = (int) round($unit * $qty);
                $split = $taxCalculator->splitAmount($gross, $gstBps, $cessBps, $inclusive, $interstate);
                $serial = trim((string) ($line['serial'] ?? ''));
                if ($serial !== '') {
                    $taken = DB::table('sale_lines')
                        ->join('sales', 'sales.id', '=', 'sale_lines.sale_id')
                        ->where('sales.tenant_id', $store->tenant_id)
                        ->where('sales.status', '!=', 'voided')
                        ->where('sale_lines.serial', $serial)
                        ->exists();
                    if ($taken) {
                        throw new RuntimeException('serial.taken');
                    }
                }
                $name = $item->name_override ?: ($master->name ?? $item->sku);
                $built[] = [
                    'item' => $item,
                    'name' => $name,
                    'hsn' => $tax->hsn ?? ($item->hsn_code ?? null),
                    'qty' => $qty,
                    'unit' => $unit,
                    'gross' => $gross,
                    'gst_bps' => $gstBps,
                    'cess_bps' => $cessBps,
                    'interstate' => $interstate,
                    'discount_paise' => 0,
                    'split' => $split,
                    'cess_paise' => $split['cess_paise'],
                    'serial' => $serial !== '' ? $serial : null,
                    'batch_id' => ! empty($line['batch_id']) ? (string) $line['batch_id'] : null,
                ];
                $subtotal += $split['taxable_paise'];
                $cgst += $split['cgst_paise'];
                $sgst += $split['sgst_paise'];
                $igst += $split['igst_paise'];
                $cessTotal += $split['cess_paise'];
            }

            $preDiscountTotal = $subtotal + $cgst + $sgst + $igst + $cessTotal;
            $totalGross = array_sum(array_column($built, 'gross'));
            $saleId = (string) Str::uuid7();
            $billDiscount = max(0, $discountPaise);
            if ($billDiscount > 0 && ($store->settings['pos']['enableDiscount'] ?? true) === false) {
                throw new RuntimeException('Bill discounts are disabled in POS settings.');
            }
            if ($billDiscount > $preDiscountTotal) {
                throw new RuntimeException('discount.too_large');
            }
            $maxDiscountPctRaw = $store->settings['tenant']['maxCashierDiscountPercent'] ?? null;
            if ($billDiscount > 0 && $preDiscountTotal > 0 && $maxDiscountPctRaw !== null && $maxDiscountPctRaw !== '' && is_numeric($maxDiscountPctRaw)) {
                $maxPct = max(0.0, min(100.0, (float) $maxDiscountPctRaw));
                $appliedPct = ($billDiscount / $preDiscountTotal) * 100.0;
                if ($appliedPct > $maxPct + 0.0001) {
                    throw new RuntimeException('discount.exceeds_limit');
                }
            }

            // Pack 2: Auto-apply & code-matched Promotions Engine (BOGO / Buy X Get Y / Slab / Happy Hour)
            $promoLines = array_map(static fn (array $r): array => [
                'store_item_id' => (string) $r['item']->id,
                'qty' => (float) $r['qty'],
                'unit_price_paise' => (int) $r['unit'],
                'line_total_paise' => (int) $r['gross'],
                'category_id' => $r['item']->category_id ? (string) $r['item']->category_id : null,
                'brand_id' => $r['item']->brand_id ? (string) $r['item']->brand_id : null,
                'name' => (string) $r['name'],
            ], $built);
            $promoEngine = app(PromotionEngineService::class);
            $promoEval = $promoEngine->evaluate(
                (string) $store->tenant_id,
                (string) $store->id,
                'pos',
                $promoLines,
                $couponCode,
                $customerId,
            );
            $promoDiscount = min((int) $promoEval['promo_discount_paise'], max(0, $totalGross - $billDiscount));
            $appliedPromotions = $promoEval['applied_promotions'];
            $cleanCoupon = strtoupper(trim((string) ($couponCode ?? '')));
            $matchedPromoCode = $cleanCoupon !== '' && collect($appliedPromotions)->contains(
                static fn (array $ap): bool => strtoupper((string) ($ap['code'] ?? '')) === $cleanCoupon
            );

            // FLOW-17: Validate & atomically redeem coupon_code under row lock if provided.
            $couponDiscount = 0;
            $appliedCouponId = null;
            if ($cleanCoupon !== '' && ! $matchedPromoCode) {
                $coupon = DB::table('coupons')
                    ->where('tenant_id', $store->tenant_id)
                    ->where('code', $cleanCoupon)
                    ->lockForUpdate()
                    ->first();
                if (! $coupon || $coupon->status !== 'active') {
                    throw new RuntimeException('That coupon is not valid.');
                }
                if ($coupon->expires_at && now()->startOfDay()->gt($coupon->expires_at)) {
                    throw new RuntimeException('That coupon has expired.');
                }
                if ($coupon->max_redemptions !== null && (int) $coupon->redeemed_count >= (int) $coupon->max_redemptions) {
                    throw new RuntimeException('That coupon has been used up.');
                }
                $minOrderPaise = (int) ($coupon->min_order_paise ?? 0);
                if ($minOrderPaise > 0 && $totalGross < $minOrderPaise) {
                    $minR = number_format($minOrderPaise / 100, 0);
                    throw new RuntimeException("Minimum order of ₹{$minR} required for {$coupon->code}.");
                }
                $perCustomerLimit = isset($coupon->per_customer_limit) ? (int) $coupon->per_customer_limit : 0;
                if ($perCustomerLimit > 0 && Schema::hasTable('coupon_redemptions')) {
                    $cleanPhone = $customerPhone ? substr(preg_replace('/\D+/', '', $customerPhone) ?? '', -10) : '';
                    if ($customerId || strlen($cleanPhone) === 10) {
                        $usedCount = DB::table('coupon_redemptions')
                            ->where('tenant_id', $store->tenant_id)
                            ->where('coupon_id', $coupon->id)
                            ->whereIn('status', ['reserved', 'applied'])
                            ->where(function ($q) use ($customerId, $cleanPhone): void {
                                if ($customerId) {
                                    $q->where('customer_id', $customerId);
                                    if (strlen($cleanPhone) === 10) {
                                        $q->orWhere('customer_phone', $cleanPhone);
                                    }
                                } else {
                                    $q->where('customer_phone', $cleanPhone);
                                }
                            })
                            ->count();
                        if ($usedCount >= $perCustomerLimit) {
                            throw new RuntimeException("You have already used {$coupon->code} the maximum number of times.");
                        }
                    }
                }
                $rawCouponOff = $promoEngine->evaluateLineAwareCouponDiscount($coupon, max(0, $totalGross - $promoDiscount), $promoLines);
                $couponDiscount = min($rawCouponOff, max(0, $totalGross - $billDiscount - $promoDiscount));
                $appliedCouponId = (string) $coupon->id;

                DB::table('coupons')->where('id', $coupon->id)->update([
                    'redeemed_count' => (int) $coupon->redeemed_count + 1,
                    'updated_at' => now(),
                ]);
                if (Schema::hasTable('coupon_redemptions')) {
                    DB::table('coupon_redemptions')->insert([
                        'id' => (string) Str::uuid7(),
                        'tenant_id' => $store->tenant_id,
                        'coupon_id' => $appliedCouponId,
                        'order_id' => $saleId,
                        'customer_id' => $customerId,
                        'customer_phone' => $customerPhone ? (substr(preg_replace('/\D+/', '', $customerPhone) ?? '', -10) ?: null) : null,
                        'discount_paise' => $couponDiscount,
                        'status' => 'applied',
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);
                }
            }
            if ($appliedPromotions !== []) {
                $promoEngine->recordRedemptions($appliedPromotions);
            }

            // Section 15(3) CGST Act: distribute commercial discounts (bill + promo + coupon) proportionally across lines
            // BEFORE GST + Cess calculation; clamp to $totalGross so header & line discounts never desync (FLOW-18 + F-32).
            $commercialDiscount = min($billDiscount + $promoDiscount + $couponDiscount, $totalGross);
            if ($commercialDiscount > 0 && $totalGross > 0) {
                $subtotal = 0;
                $cgst = 0;
                $sgst = 0;
                $igst = 0;
                $cessTotal = 0;
                $remainingDiscount = $commercialDiscount;
                $lastIndex = count($built) - 1;

                foreach ($built as $idx => &$row) {
                    if ($idx === $lastIndex) {
                        $lineDiscount = min($remainingDiscount, (int) $row['gross']);
                    } else {
                        $share = $totalGross > 0 ? (int) round(($row['gross'] / $totalGross) * $commercialDiscount) : 0;
                        $lineDiscount = min($share, $remainingDiscount, (int) $row['gross']);
                    }
                    $remainingDiscount -= $lineDiscount;
                    $netGross = max(0, (int) $row['gross'] - $lineDiscount);
                    $row['discount_paise'] = $lineDiscount;
                    $row['split'] = $taxCalculator->splitAmount($netGross, (int) $row['gst_bps'], (int) ($row['cess_bps'] ?? 0), $inclusive, (bool) $row['interstate']);
                    $row['cess_paise'] = $row['split']['cess_paise'];
                    $subtotal += $row['split']['taxable_paise'];
                    $cgst += $row['split']['cgst_paise'];
                    $sgst += $row['split']['sgst_paise'];
                    $igst += $row['split']['igst_paise'];
                    $cessTotal += $row['split']['cess_paise'];
                }
                unset($row);
            }

            // FLOW-18: Apply loyalty redemption post-tax as a tender/credit (never pre-tax under exclusive GST).
            $postTaxTotal = $subtotal + $cgst + $sgst + $igst + $cessTotal;
            $loyaltyProgram = $this->loyalty->program($store);
            $loyaltyDiscount = 0;
            if ($customerId && $redeemPoints > 0) {
                $loyaltyDiscount = $this->loyalty->redeem($store->tenant_id, $customerId, $saleId, $redeemPoints, $postTaxTotal, $loyaltyProgram, 'pos');
            }
            $discount = $commercialDiscount + $loyaltyDiscount;

            $total = max(0, $postTaxTotal - $loyaltyDiscount) + $shippingPaise;
            $roundOff = 0;
            if ($store->round_to_rupee) {
                $rounded = (int) (round($total / 100) * 100);
                $roundOff = $rounded - $total;
                $total = $rounded;
            }

            if (! $payments && $cashTenderPaise < $total) {
                throw new RuntimeException('Cash tender is short.');
            }

            $series = DB::table('invoice_series')->where('store_id', $store->id)->lockForUpdate()->first();
            if (! $series) {
                throw new RuntimeException('No invoice series for this counter.');
            }
            $number = $this->numbers->next($store, 'pos');
            $tokenNumber = $this->numbers->nextToken($store);
            DB::table('invoice_series')->where('id', $series->id)->update([
                'next_number' => $series->next_number + 1,
                'updated_at' => now(),
            ]);

            $saleInsert = [
                'id' => $saleId,
                'tenant_id' => $store->tenant_id,
                'store_id' => $store->id,
                'counter_id' => $resolvedCounterId,
                'shift_id' => $shift?->id,
                'customer_id' => $customerId,
                'number' => $number,
                'token_number' => $tokenNumber,
                'client_uuid' => $clientUuid,
                'status' => 'completed',
                'gst_pricing_mode' => $inclusive ? 'inclusive' : 'exclusive',
                'subtotal_paise' => $subtotal,
                'discount_paise' => $discount,
                'cgst_paise' => $cgst,
                'sgst_paise' => $sgst,
                'igst_paise' => $igst,
                'cess_paise' => $cessTotal,
                'round_off_paise' => $roundOff,
                'total_paise' => $total,
                'created_at' => now(),
                'updated_at' => now(),
            ];
            if (Schema::hasColumn('sales', 'shipping_paise')) {
                $saleInsert['shipping_paise'] = $shippingPaise;
            }
            if (Schema::hasColumn('sales', 'cashier_id')) {
                $saleInsert['cashier_id'] = $userId !== '' ? $userId : null;
            }
            if (Schema::hasColumn('sales', 'fulfilling_store_id')) {
                $saleInsert['fulfilling_store_id'] = $store->id;
            }
            if (Schema::hasColumn('sales', 'channel')) {
                $saleInsert['channel'] = 'pos';
            }
            DB::table('sales')->insert($saleInsert);

            // DB-30: Sort line items by store_item_id ascending before locking stock_balances / batches / bins
            // to prevent AB/BA multi-item deadlocks under concurrent POS checkouts.
            usort($built, static fn (array $a, array $b): int => strcmp((string) $a['item']->id, (string) $b['item']->id));
            $hasUnitCostCol = Schema::hasColumn('sale_lines', 'unit_cost_paise');
            $comboStock = app(ComboStockService::class);

            foreach ($built as $row) {
                $isComboLine = $comboStock->isCombo($row['item']);
                $lineId = (string) Str::uuid7();
                $lineInsert = [
                    'id' => $lineId,
                    'tenant_id' => $store->tenant_id,
                    'sale_id' => $saleId,
                    'store_item_id' => $row['item']->id,
                    'description_snapshot' => $row['name'],
                    'hsn_snapshot' => $row['hsn'],
                    'qty' => $row['qty'],
                    'unit_price_paise' => $row['unit'],
                    'discount_paise' => $row['discount_paise'] ?? 0,
                    'taxable_paise' => $row['split']['taxable_paise'],
                    'gst_bps' => $row['gst_bps'],
                    'cess_bps' => (int) ($row['cess_bps'] ?? 0),
                    'cgst_paise' => $row['split']['cgst_paise'],
                    'sgst_paise' => $row['split']['sgst_paise'],
                    'igst_paise' => $row['split']['igst_paise'],
                    'cess_paise' => (int) ($row['split']['cess_paise'] ?? 0),
                    'line_total_paise' => $row['split']['line_total_paise'],
                    'serial' => $row['serial'],
                    'created_at' => now(),
                    'updated_at' => now(),
                ];
                if ($hasUnitCostCol) {
                    $lineInsert['unit_cost_paise'] = $isComboLine
                        ? ((int) ($row['item']->cost_paise ?? 0) ?: $comboStock->computeComponentCostPaise($row['item'], (string) $store->id))
                        : (int) ($row['item']->cost_paise ?? 0);
                }
                DB::table('sale_lines')->insert($lineInsert);

                if ($isComboLine) {
                    $comboStock->deductComponents(
                        comboItem: $row['item'],
                        storeId: (string) $store->id,
                        comboQty: (float) $row['qty'],
                        reason: 'sale',
                        referenceType: 'sale',
                        referenceId: $saleId,
                        saleLineId: $lineId,
                        actorId: $userId !== '' ? $userId : null,
                        allowNegative: $oversell,
                    );

                    continue;
                }

                $batchService = app(BatchManagementService::class);
                $shouldAllocateBatches = Schema::hasTable('stock_batches')
                    && (
                        ! empty($row['item']->enable_batch_tracking)
                        || ! empty($row['batch_id'])
                        || $batchService->hasBatchesForItem((string) $row['item']->id)
                    );
                if ($shouldAllocateBatches) {
                    $rawPickRule = trim((string) (TenantSettings::forTenant($store->tenant_id)['pick_rule'] ?? 'FEFO'));
                    $strategy = $rawPickRule === '' ? 'FEFO' : strtoupper($rawPickRule);
                    if (! in_array($strategy, ['FEFO', 'FIFO'], true)) {
                        throw new RuntimeException('pick_rule.invalid');
                    }
                    $batches = $batchService->allocateBatch(
                        $row['item'],
                        (float) $row['qty'],
                        $strategy,
                        $row['batch_id'] ?? null,
                    );
                    foreach ($batches as $batch) {
                        DB::table('sale_line_batches')->insert([
                            'id' => (string) Str::uuid7(),
                            'sale_line_id' => $lineId,
                            'batch_id' => $batch['batch_id'],
                            'qty' => $batch['qty'],
                            'created_at' => now(),
                            'updated_at' => now(),
                        ]);
                    }
                    if ($batches !== []) {
                        $primaryBatch = $batches[0];
                        $batchLineUpdate = [];
                        if (Schema::hasColumn('sale_lines', 'batch_number') && ! empty($primaryBatch['batch_number'])) {
                            $batchLineUpdate['batch_number'] = (string) $primaryBatch['batch_number'];
                        }
                        if (Schema::hasColumn('sale_lines', 'expires_on') && ! empty($primaryBatch['expiry_date'])) {
                            $batchLineUpdate['expires_on'] = (string) $primaryBatch['expiry_date'];
                        }
                        if ($batchLineUpdate !== []) {
                            DB::table('sale_lines')->where('id', $lineId)->update($batchLineUpdate);
                        }
                    }
                }

                $lineUnitCost = (int) ($lineInsert['unit_cost_paise'] ?? ($row['item']->cost_paise ?? 0));
                $this->stock->post(
                    $row['item'],
                    -1 * $row['qty'],
                    'sale',
                    $lineUnitCost > 0 ? $lineUnitCost : null,
                    $oversell,
                    'sale',
                    $saleId,
                    $userId !== '' ? $userId : null,
                );

                // Keep warehouse_bin_balances in sync with sale deductions
                if (Schema::hasTable('warehouse_bin_balances')) {
                    $remainingToDeduct = (float) $row['qty'];
                    $binRows = DB::table('warehouse_bin_balances')
                        ->where('tenant_id', $store->tenant_id)
                        ->where('store_id', $store->id)
                        ->where('store_item_id', $row['item']->id)
                        ->where('qty', '>', 0)
                        ->orderBy('updated_at')
                        ->lockForUpdate()
                        ->get();
                    foreach ($binRows as $binRow) {
                        if ($remainingToDeduct <= 0) {
                            break;
                        }
                        $take = min((float) $binRow->qty, $remainingToDeduct);
                        DB::table('warehouse_bin_balances')
                            ->where('id', $binRow->id)
                            ->update([
                                'qty' => max(0, (float) $binRow->qty - $take),
                                'updated_at' => now(),
                            ]);
                        $remainingToDeduct -= $take;
                    }
                }
            }

            if ($payments) {
                $cash = 0;
                $nonExchangeOther = 0;
                $exchangeCredit = 0;
                $wallet = 0;
                $hasWalletMethod = false;
                foreach ($payments as $payment) {
                    $pMethod = (string) ($payment['method'] ?? '');
                    $pAmount = (int) ($payment['amount_paise'] ?? 0);
                    if (strtolower($pMethod) === 'khata') {
                        throw new RuntimeException('Khata payment method is no longer supported.');
                    }
                    if ($pMethod === 'cash') {
                        $cash += $pAmount;
                    } elseif ($pMethod === 'exchange_credit') {
                        $exchangeCredit += $pAmount;
                    } else {
                        $nonExchangeOther += $pAmount;
                    }
                    if ($pMethod === 'wallet') {
                        $hasWalletMethod = true;
                        $wallet += $pAmount;
                    }
                }
                if ($hasWalletMethod && empty($customerId)) {
                    throw new RuntimeException('validation.customer_required_for_wallet');
                }
                // R2-H05: Cap exchange_credit applied to this sale at remaining bill total so even & downgrade exchanges succeed cleanly.
                $appliedExchangeCredit = min($exchangeCredit, max(0, $total - $nonExchangeOther));
                $other = $nonExchangeOther + $appliedExchangeCredit;
                if ($nonExchangeOther > $total || $cash + $other < $total) {
                    throw new RuntimeException('Cash tender is short.');
                }
                $change = $cash - ($total - $other);
                $changeLeft = max(0, $change);
                $exchangeCreditLeft = $appliedExchangeCredit;
                foreach ($payments as $payment) {
                    $pMethod = (string) ($payment['method'] ?? '');
                    $amount = (int) ($payment['amount_paise'] ?? 0);
                    if ($pMethod === 'exchange_credit') {
                        $amount = min($amount, $exchangeCreditLeft);
                        $exchangeCreditLeft -= $amount;
                        if ($amount <= 0) {
                            continue;
                        }
                    }
                    $rowChange = 0;
                    if ($pMethod === 'cash' && $changeLeft > 0) {
                        $rowChange = min($changeLeft, $amount);
                        $changeLeft -= $rowChange;
                    }
                    $paymentRow = [
                        'id' => (string) Str::uuid7(),
                        'sale_id' => $saleId,
                        'method' => $pMethod,
                        'amount_paise' => $amount,
                        'change_paise' => $rowChange,
                        'created_at' => now(),
                        'updated_at' => now(),
                    ];
                    if (isset($payment['reference']) && trim((string) $payment['reference']) !== '' && Schema::hasColumn('sale_payments', 'reference')) {
                        $paymentRow['reference'] = mb_substr(trim((string) $payment['reference']), 0, 120);
                    }
                    DB::table('sale_payments')->insert($paymentRow);

                    // Pack 3: Atomically validate & debit Gift Card when gift_voucher carries a card code
                    if ($pMethod === 'gift_voucher' && $amount > 0 && Schema::hasTable('gift_cards')) {
                        $gcCode = trim((string) ($payment['gift_card_code'] ?? ''));
                        if ($gcCode === '' && ! empty($payment['reference'])) {
                            $refCandidate = strtoupper(trim((string) $payment['reference']));
                            if (str_starts_with($refCandidate, 'SXGC-') || DB::table('gift_cards')->where('tenant_id', $store->tenant_id)->where('code', $refCandidate)->exists()) {
                                $gcCode = $refCandidate;
                            }
                        }
                        if ($gcCode !== '') {
                            $gcPin = isset($payment['gift_card_pin']) ? trim((string) $payment['gift_card_pin']) : null;
                            app(GiftCardService::class)->redeem(
                                (string) $store->tenant_id,
                                $gcCode,
                                $amount,
                                [
                                    'sale_id' => $saleId,
                                    'store_id' => (string) $store->id,
                                    'actor_user_id' => $userId !== '' ? $userId : null,
                                    'note' => "POS sale {$number}",
                                ],
                                $gcPin,
                                allowPartial: false,
                            );
                        }
                    }
                }
                // R2-C05: Atomically lock and debit customer_wallets for POS wallet tender inside the sale transaction.
                if ($wallet > 0) {
                    try {
                        app(CustomerWalletService::class)->debit(
                            (string) $store->tenant_id,
                            (string) $customerId,
                            $wallet,
                            [
                                'store_id' => (string) $store->id,
                                'source' => 'pos_sale',
                                'reference' => (string) $number,
                                'note' => "POS sale {$number}",
                                'actor_user_id' => $userId !== '' ? $userId : null,
                            ],
                        );
                    } catch (RuntimeException $e) {
                        if ($e->getMessage() === 'wallet.insufficient_balance') {
                            throw new RuntimeException('conflict.insufficient_wallet_balance', 0, $e);
                        }
                        throw $e;
                    }
                }
            } else {
                DB::table('sale_payments')->insert([
                    'id' => (string) Str::uuid7(),
                    'sale_id' => $saleId,
                    'method' => 'cash',
                    'amount_paise' => $cashTenderPaise,
                    'change_paise' => $cashTenderPaise - $total,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }
            $this->loyalty->earn($store->tenant_id, $customerId, $saleId, $total, $loyaltyProgram, 'pos', $discountPaise > 0);

            if ($customerId) {
                $cPhone = DB::table('customers')->where('id', $customerId)->value('phone_e164');
                app(MarketingDispatchService::class)->attributeOrder(
                    (string) $store->tenant_id,
                    $saleId,
                    $cPhone ? (string) $cPhone : null,
                    null,
                    $total,
                );
            }

            return $this->present(DB::table('sales')->where('id', $saleId)->first());
        });

        $storeSettings = is_array($store->settings) ? $store->settings : [];
        $receiptPrintMode = strtolower(trim((string) ($storeSettings['pos']['receiptPrintMode'] ?? '')));
        $isNonWebPosClient = $skipCloudCustomerReceipt;
        if (! $isNonWebPosClient && app()->bound('request')) {
            $req = request();
            $bearer = $req->bearerToken();
            $isNonWebPosClient = (is_string($bearer) && $bearer !== '')
                || $req->attributes->has('token_counter_id');
        }

        // Honor Web POS receiptPrintMode: when explicitly set to 'browser_direct' or 'preview',
        // do NOT auto-queue thermal receipt jobs (browser handles printing, preventing double-print).
        // Keep auto-dispatching when unset, 'silent_thermal', or called from mobile/API POS clients.
        $shouldAutoDispatchThermal = $isNonWebPosClient
            || ! in_array($receiptPrintMode, ['browser_direct', 'preview'], true);

        if ($shouldAutoDispatchThermal) {
            event(new SaleCompleted($result['id'], $store->id, $store->tenant_id, $skipCloudCustomerReceipt));

            // Attach newly queued print jobs directly on the checkout payload so local POS / bridge
            // clients can print immediately with zero extra polling round-trip.
            try {
                $result['print_jobs'] = DB::table('print_jobs')
                    ->where('sale_id', $result['id'])
                    ->where('store_id', $store->id)
                    ->orderBy('sequence')
                    ->get(['id', 'kind', 'purpose', 'printer_id', 'sequence', 'cut', 'drawer', 'status', 'command_plan'])
                    ->map(static function ($job): array {
                        $plan = is_string($job->command_plan)
                            ? (json_decode($job->command_plan, true) ?: null)
                            : $job->command_plan;

                        return [
                            'id' => (string) $job->id,
                            'kind' => (string) $job->kind,
                            'purpose' => (string) ($job->purpose ?? 'receipt'),
                            'printer_id' => $job->printer_id ? (string) $job->printer_id : null,
                            'sequence' => (int) ($job->sequence ?? 1),
                            'cut' => (string) ($job->cut ?? 'partial'),
                            'drawer' => (bool) ($job->drawer ?? false),
                            'status' => (string) $job->status,
                            'command_plan' => $plan,
                        ];
                    })
                    ->values()
                    ->all();

                $cloudAgentOnline = false;
                if ($result['print_jobs'] !== []) {
                    $cutoff = now()->subSeconds(60);
                    $targetPrinterIds = array_values(array_unique(array_filter(array_column($result['print_jobs'], 'printer_id'))));
                    $freshPrinters = DB::table('printers')
                        ->where('store_id', $store->id)
                        ->whereNull('deleted_at')
                        ->where('is_active', true)
                        ->where('last_heartbeat_at', '>=', $cutoff)
                        ->get(['id', 'transport', 'connection_params']);
                    foreach ($freshPrinters as $fp) {
                        $params = is_string($fp->connection_params)
                            ? (json_decode($fp->connection_params, true) ?: [])
                            : (is_array($fp->connection_params) ? $fp->connection_params : []);
                        if (! empty($params['is_hub']) || in_array((string) $fp->id, $targetPrinterIds, true)) {
                            $cloudAgentOnline = true;
                            break;
                        }
                    }
                }
                $result['cloud_agent_online'] = $cloudAgentOnline;
            } catch (\Throwable) {
                $result['print_jobs'] = [];
                $result['cloud_agent_online'] = false;
            }
        } else {
            $result['print_jobs'] = [];
            $result['cloud_agent_online'] = false;
        }

        $saleModel = Sale::withoutTenancy()->find($result['id']);
        if ($saleModel && app(EInvoiceService::class)->requiresEInvoice($saleModel)) {
            dispatch(new GenerateEInvoiceJob((string) $saleModel->id));
        }

        try {
            $skus = DB::table('store_items')->whereIn('id', array_column($lines, 'store_item_id'))->pluck('sku')->filter()->all();
            DispatchIntegrationNotificationsJob::dispatchFor((string) $store->id, 'pos_sale_completed', [
                'number' => (string) $result['number'],
                'total_paise' => (int) $result['total_paise'],
            ]);
            PushExternalStockJob::dispatchFor((string) $store->id, $skus);
            $saleIdForNotify = (string) $result['id'];
            dispatch(static function () use ($saleIdForNotify): void {
                try {
                    app(SaleNotificationDispatcher::class)
                        ->dispatchForSale($saleIdForNotify, 'POS');
                } catch (\Throwable) {
                }
            })->afterResponse();
        } catch (\Throwable) {
        }

        return $result;
    }

    /**
     * @return array<string, mixed>
     */
    private function present(object $sale): array
    {
        $rawToken = isset($sale->token_number) && $sale->token_number !== null ? (int) $sale->token_number : null;
        $tokenDisplay = OrderNumberGenerator::formatToken($rawToken, $sale->number);

        return [
            'id' => $sale->id,
            'number' => $sale->number,
            'token_number' => $rawToken ?? (int) ltrim($tokenDisplay, '0'),
            'token_display' => $tokenDisplay,
            'display_token' => $tokenDisplay,
            'packing_status' => $sale->packing_status ?? 'new',
            'total_paise' => (int) $sale->total_paise,
            'cgst_paise' => (int) $sale->cgst_paise,
            'sgst_paise' => (int) $sale->sgst_paise,
            'round_off_paise' => (int) $sale->round_off_paise,
            'discount_paise' => (int) $sale->discount_paise,
            'shipping_paise' => (int) ($sale->shipping_paise ?? 0),
            'cess_paise' => (int) ($sale->cess_paise ?? 0),
            'status' => $sale->status,
            'points_earned' => (int) DB::table('loyalty_entries')->where('sale_id', $sale->id)->where('direction', 'earn')->value('points'),
            'license_keys' => [],
        ];
    }

    private function catalog(string $name): string
    {
        return DB::getDriverName() === 'pgsql' ? 'catalog.'.$name : 'catalog_'.$name;
    }
}
