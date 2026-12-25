<?php

namespace App\Modules\Orders\Actions;

use App\Modules\Customers\Actions\PostLoyalty;
use App\Modules\Inventory\Actions\ReserveStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Inventory\Services\ComboStockService;
use App\Modules\Loyalty\Services\LoyaltyProgramService;
use App\Modules\Notifications\Services\SaleNotificationDispatcher;
use App\Modules\Orders\Support\OrderTaxCalculator;
use App\Modules\Tenancy\Models\Store;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use RuntimeException;

class InvoiceOrder
{
    /** @var list<string> */
    private const PREPAID = [
        'razorpay',
        'phonepe',
        'paytm',
        'stripe',
        'upi_qr',
        'upi',
        'card',
        'wallet',
    ];

    public function __construct(private ReserveStock $reservations, private PostLoyalty $loyalty) {}

    public function applies(object $order, string $to): bool
    {
        $method = strtolower(trim((string) ($order->payment_method ?? '')));
        $paymentStatus = strtolower(trim((string) ($order->payment_status ?? '')));
        $isPaid = in_array($paymentStatus, ['captured', 'paid'], true);

        $fullyPaidByGiftCard = $isPaid
            && (int) ($order->gift_card_discount_paise ?? 0) >= (int) ($order->total_paise ?? 0)
            && (int) ($order->total_paise ?? 0) > 0;
        if ($fullyPaidByGiftCard && in_array($to, ['accepted', 'picked_up', 'delivered'], true)) {
            return true;
        }
        if ($method === 'cod') {
            return in_array($to, ['delivered', 'picked_up'], true);
        }
        if ($method === 'pay_at_store') {
            return in_array($to, ['picked_up', 'delivered'], true);
        }
        if (! in_array($method, self::PREPAID, true) || ! $isPaid) {
            return false;
        }

        // CRIT-17: Paid prepaid online & kiosk orders (upi_qr/upi/card/wallet/razorpay/stripe/phonepe/paytm)
        // must always invoice on acceptance or handover completion so they appear in GSTR-1/3B/Tally.
        return in_array($to, ['accepted', 'picked_up', 'delivered'], true);
    }

    public function create(object $order): string
    {
        $createdNew = false;

        $saleId = DB::transaction(function () use ($order, &$createdNew): string {
            // DB-12: Lock orders row inside an atomic DB::transaction() so concurrent invocations are strictly idempotent.
            $lockedOrder = DB::table('orders')->where('id', $order->id)->lockForUpdate()->first();
            if (! $lockedOrder) {
                throw new RuntimeException('resource.not_found');
            }

            if (! empty($lockedOrder->sale_id)) {
                return (string) $lockedOrder->sale_id;
            }

            $existing = DB::table('sales')->where('order_id', $lockedOrder->id)->first();
            if ($existing) {
                $this->link($lockedOrder, (string) $existing->id);

                return (string) $existing->id;
            }

            $store = Store::query()->withoutGlobalScopes()->find($lockedOrder->store_id);
            if (! $store) {
                throw new RuntimeException('resource.not_found');
            }

            $snapshot = is_string($lockedOrder->address_snapshot)
                ? (json_decode($lockedOrder->address_snapshot, true) ?: [])
                : (is_array($lockedOrder->address_snapshot) ? $lockedOrder->address_snapshot : []);

            $dispatchStore = ! empty($lockedOrder->allocated_store_id)
                ? (Store::query()->withoutGlobalScopes()->find($lockedOrder->allocated_store_id) ?? $store)
                : $store;

            $lines = DB::table('order_lines')->where('order_id', $lockedOrder->id)->get();
            $taxInputs = [];
            $lineMeta = [];
            $comboStock = app(ComboStockService::class);

            foreach ($lines as $line) {
                $item = StoreItem::withoutGlobalScopes()->withTrashed()->find($line->store_item_id);
                $qty = (float) $line->qty;
                $unit = (int) $line->unit_price_paise;
                $lineCost = (int) ($item?->cost_paise ?? 0);
                if ($item && $lineCost === 0 && $comboStock->isCombo($item)) {
                    $lineCost = $comboStock->computeComponentCostPaise($item, (string) $dispatchStore->id);
                }
                $lineInput = [
                    'item' => $item,
                    'qty' => $qty,
                    'unit_price_paise' => $unit,
                ];
                if (property_exists($line, 'gst_bps') && $line->gst_bps !== null) {
                    $lineInput['gst_bps'] = (int) $line->gst_bps;
                }
                if (property_exists($line, 'cess_bps') && $line->cess_bps !== null) {
                    $lineInput['cess_bps'] = (int) $line->cess_bps;
                }
                if (property_exists($line, 'hsn_snapshot') && is_string($line->hsn_snapshot) && trim($line->hsn_snapshot) !== '') {
                    $lineInput['hsn_snapshot'] = trim($line->hsn_snapshot);
                }
                $taxInputs[] = $lineInput;
                $lineMeta[] = [
                    'item_id' => $line->store_item_id,
                    'name' => $line->name_snapshot,
                    'qty' => $qty,
                    'unit' => $unit,
                    'unit_cost_paise' => $lineCost,
                ];
            }

            $delivery = (int) ($lockedOrder->delivery_fee_paise ?? 0);
            $packagingFee = max(0, (int) ($snapshot['packaging_fee_paise'] ?? 0));
            $tipPaise = max(0, (int) ($lockedOrder->tip_paise ?? ($snapshot['tip_paise'] ?? 0)));

            // Q2 = Option A: Pass ONLY commercial discounts (promo + coupon) pre-tax; loyalty is deducted post-tax!
            $loyaltyDiscountPaise = max(0, (int) ($snapshot['loyalty_discount_paise'] ?? 0));
            $preTaxCommercialDiscountPaise = array_key_exists('commercial_discount_paise', $snapshot)
                ? max(0, (int) $snapshot['commercial_discount_paise'])
                : max(0, (int) ($lockedOrder->discount_paise ?? 0) - $loyaltyDiscountPaise);

            // R2-H15 + M5: Use canonical OrderTaxCalculator so Final Tax Invoice === PlaceOrder === StorefrontCartQuoteAction
            // with round_off_paise === 0 across 0%/5%/12%/18%/28% GST, Cess, inclusive/exclusive, and interstate IGST.
            $taxCalc = app(OrderTaxCalculator::class)->calculate(
                store: $store,
                lines: $taxInputs,
                discountPaise: $preTaxCommercialDiscountPaise,
                deliveryFeePaise: $delivery,
                packagingFeePaise: $packagingFee,
                dispatchStore: $dispatchStore,
                addressSnapshot: $snapshot,
            );
            $inclusive = $taxCalc['is_tax_inclusive'];

            $built = [];
            foreach ($lineMeta as $idx => $meta) {
                $computedLine = $taxCalc['lines'][$idx];
                $built[] = [
                    'item_id' => $meta['item_id'],
                    'name' => $meta['name'],
                    'hsn' => $computedLine['hsn'],
                    'qty' => $meta['qty'],
                    'unit' => $meta['unit'],
                    'unit_cost_paise' => $meta['unit_cost_paise'],
                    'gross' => $computedLine['gross_paise'],
                    'discount_paise' => $computedLine['discount_paise'],
                    'gst_bps' => $computedLine['gst_bps'],
                    'cess_bps' => $computedLine['cess_bps'],
                    'cess_paise' => $computedLine['cess_paise'],
                    'split' => [
                        'taxable' => $computedLine['taxable_paise'],
                        'cgst' => $computedLine['cgst_paise'],
                        'sgst' => $computedLine['sgst_paise'],
                        'igst' => $computedLine['igst_paise'],
                        'total' => $computedLine['taxable_paise'] + $computedLine['gst_paise'],
                    ],
                ];
            }

            $subtotal = $taxCalc['taxable_subtotal_paise'];
            $cgst = $taxCalc['cgst_paise'];
            $sgst = $taxCalc['sgst_paise'];
            $igst = $taxCalc['igst_paise'];
            $cessTotal = $taxCalc['cess_paise'];

            if ($delivery > 0) {
                $built[] = [
                    'item_id' => null,
                    'name' => 'Delivery',
                    'hsn' => null,
                    'qty' => 1,
                    'unit' => $delivery,
                    'unit_cost_paise' => 0,
                    'gross' => $delivery,
                    'discount_paise' => 0,
                    'gst_bps' => 0,
                    'cess_bps' => 0,
                    'cess_paise' => 0,
                    'split' => ['taxable' => $delivery, 'cgst' => 0, 'sgst' => 0, 'igst' => 0, 'total' => $delivery],
                ];
                $subtotal += $delivery;
            }

            if ($packagingFee > 0) {
                $built[] = [
                    'item_id' => null,
                    'name' => 'Packaging',
                    'hsn' => null,
                    'qty' => 1,
                    'unit' => $packagingFee,
                    'unit_cost_paise' => 0,
                    'gross' => $packagingFee,
                    'discount_paise' => 0,
                    'gst_bps' => 0,
                    'cess_bps' => 0,
                    'cess_paise' => 0,
                    'split' => ['taxable' => $packagingFee, 'cgst' => 0, 'sgst' => 0, 'igst' => 0, 'total' => $packagingFee],
                ];
                $subtotal += $packagingFee;
            }

            // CRIT-17: Rider tips are voluntary pass-through amounts for the delivery rider — NEVER book
            // tip_paise into `sale_lines` or `sales.subtotal_paise` (excluded from GST taxable/exempt turnover).
            $computedGoodsAndFees = $subtotal + $cgst + $sgst + $igst + $cessTotal;
            $expectedAfterLoyaltyAndTip = max(0, $computedGoodsAndFees - $loyaltyDiscountPaise) + $tipPaise;
            $total = (int) $lockedOrder->total_paise;
            $roundOff = $total - $expectedAfterLoyaltyAndTip;

            $series = DB::table('invoice_series')->where('store_id', $store->id)->lockForUpdate()->first();
            $counterId = $series ? $series->counter_id : DB::table('counters')->where('store_id', $store->id)->value('id');
            if (! $series && ! $counterId) {
                throw new RuntimeException('No invoice series for this counter.');
            }
            // CHN-05: Reuse $lockedOrder->number directly without burning invoice_series.next_number.
            $number = (string) $lockedOrder->number;

            $customerId = ! empty($lockedOrder->customer_id) ? (string) $lockedOrder->customer_id : null;
            $snapshotGstin = strtoupper(trim((string) ($snapshot['gstin'] ?? '')));
            if ($customerId === null && ! empty($lockedOrder->customer_phone)) {
                $rawPhone = (string) $lockedOrder->customer_phone;
                $digits = preg_replace('/\D+/', '', $rawPhone) ?? '';
                $last10 = strlen($digits) >= 10 ? substr($digits, -10) : $digits;
                $custRow = DB::table('customers')
                    ->where('tenant_id', $store->tenant_id)
                    ->whereNull('deleted_at')
                    ->where(function ($q) use ($rawPhone, $digits, $last10): void {
                        $q->where('phone_e164', $rawPhone);
                        if ($digits !== '') {
                            $q->orWhere('phone_e164', $digits);
                        }
                        if ($last10 !== '') {
                            $q->orWhere('phone_e164', 'like', "%{$last10}");
                        }
                    })
                    ->first();
                if ($custRow) {
                    $customerId = (string) $custRow->id;
                    if ($snapshotGstin !== '' && empty($custRow->gstin) && Schema::hasColumn('customers', 'gstin')) {
                        DB::table('customers')->where('id', $custRow->id)->update([
                            'gstin' => $snapshotGstin,
                            'updated_at' => now(),
                        ]);
                    }
                } elseif ($digits !== '') {
                    $phoneKey = $last10 !== '' ? $last10 : $digits;
                    $candidateId = (string) Str::uuid7();
                    $custInsert = [
                        'id' => $candidateId,
                        'tenant_id' => $store->tenant_id,
                        'name' => $lockedOrder->customer_name ?: 'Online Customer',
                        'phone_e164' => $phoneKey,
                        'email' => $snapshot['email'] ?? null,
                        'loyalty_points' => 0,
                        'created_at' => now(),
                        'updated_at' => now(),
                    ];
                    if ($snapshotGstin !== '' && Schema::hasColumn('customers', 'gstin')) {
                        $custInsert['gstin'] = $snapshotGstin;
                    }
                    DB::table('customers')->insertOrIgnore($custInsert);
                    $resolvedCust = DB::table('customers')
                        ->where('tenant_id', $store->tenant_id)
                        ->where('phone_e164', $phoneKey)
                        ->value('id');
                    $customerId = $resolvedCust ? (string) $resolvedCust : $candidateId;
                }
            }

            $rawChannel = strtolower(trim((string) ($lockedOrder->channel ?? '')));
            $resolvedChannel = match ($rawChannel) {
                'kiosk' => 'kiosk',
                'pos' => 'pos',
                'whatsapp' => 'whatsapp',
                'marketplace' => 'marketplace',
                default => 'online',
            };

            // FLOW-26: Never attach online/kiosk orders to an open POS cashier shift (shift_id = null).
            $newSaleId = (string) Str::uuid7();
            $saleRow = [
                'id' => $newSaleId,
                'tenant_id' => $store->tenant_id,
                'store_id' => $store->id,
                'counter_id' => $counterId,
                'shift_id' => null,
                'customer_id' => $customerId,
                'order_id' => $lockedOrder->id,
                'number' => $number,
                'token_number' => $lockedOrder->token_number ?? null,
                'client_uuid' => (string) Str::uuid7(),
                'status' => 'completed',
                'gst_pricing_mode' => $inclusive ? 'inclusive' : 'exclusive',
                'subtotal_paise' => $subtotal,
                'discount_paise' => (int) ($lockedOrder->discount_paise ?? 0),
                'cgst_paise' => $cgst,
                'sgst_paise' => $sgst,
                'igst_paise' => $igst,
                'cess_paise' => $cessTotal,
                'round_off_paise' => $roundOff,
                'total_paise' => $total,
                'created_at' => now(),
                'updated_at' => now(),
            ];
            if (Schema::hasColumn('sales', 'fulfilling_store_id')) {
                $saleRow['fulfilling_store_id'] = $lockedOrder->allocated_store_id ?: $store->id;
            }
            if (Schema::hasColumn('sales', 'channel')) {
                $saleRow['channel'] = $resolvedChannel;
            }
            if (Schema::hasColumn('sales', 'tip_paise')) {
                $saleRow['tip_paise'] = $tipPaise;
            }
            DB::table('sales')->insert($saleRow);

            $hasUnitCostCol = Schema::hasColumn('sale_lines', 'unit_cost_paise');
            foreach ($built as $row) {
                $lineRow = [
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $store->tenant_id,
                    'sale_id' => $newSaleId,
                    'store_item_id' => $row['item_id'],
                    'description_snapshot' => $row['name'],
                    'hsn_snapshot' => $row['hsn'],
                    'qty' => $row['qty'],
                    'unit_price_paise' => $row['unit'],
                    'discount_paise' => (int) ($row['discount_paise'] ?? 0),
                    'taxable_paise' => $row['split']['taxable'],
                    'gst_bps' => $row['gst_bps'],
                    'cess_bps' => (int) ($row['cess_bps'] ?? 0),
                    'cgst_paise' => $row['split']['cgst'],
                    'sgst_paise' => $row['split']['sgst'],
                    'igst_paise' => $row['split']['igst'],
                    'cess_paise' => (int) ($row['cess_paise'] ?? 0),
                    'line_total_paise' => $row['split']['total'] + (int) ($row['cess_paise'] ?? 0),
                    'created_at' => now(),
                    'updated_at' => now(),
                ];
                if ($hasUnitCostCol) {
                    $lineRow['unit_cost_paise'] = (int) ($row['unit_cost_paise'] ?? 0);
                }
                DB::table('sale_lines')->insert($lineRow);
            }

            $this->reservations->convert($lockedOrder);

            // M4 #7: Split sale_payments accurately into `gift_voucher` + remaining tender so Tally XML & Cash Flow reports match reality.
            $giftCardPaise = min($total, max(0, (int) ($lockedOrder->gift_card_discount_paise ?? 0)));
            $remainingTenderPaise = max(0, $total - $giftCardPaise);
            $hasRefCol = Schema::hasColumn('sale_payments', 'reference');
            if ($giftCardPaise > 0) {
                $gcPayRow = [
                    'id' => (string) Str::uuid7(),
                    'sale_id' => $newSaleId,
                    'method' => 'gift_voucher',
                    'amount_paise' => $giftCardPaise,
                    'change_paise' => 0,
                    'created_at' => now(),
                    'updated_at' => now(),
                ];
                if ($hasRefCol && ! empty($snapshot['gift_card_code'])) {
                    $gcPayRow['reference'] = mb_substr((string) $snapshot['gift_card_code'], 0, 120);
                }
                DB::table('sale_payments')->insert($gcPayRow);
            }
            if ($remainingTenderPaise > 0 || $giftCardPaise === 0) {
                DB::table('sale_payments')->insert([
                    'id' => (string) Str::uuid7(),
                    'sale_id' => $newSaleId,
                    'method' => (string) ($lockedOrder->payment_method ?: 'cod'),
                    'amount_paise' => $remainingTenderPaise,
                    'change_paise' => 0,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }
            $this->link($lockedOrder, $newSaleId);

            $loyaltyService = app(LoyaltyProgramService::class);
            $onlineProgram = $loyaltyService->effectiveOnlineProgram($store);
            if (! empty($onlineProgram['enabled']) && ! empty($onlineProgram['onlineEnabled'])) {
                $loyaltyCustomer = null;
                $resolvedCustId = $customerId ?: ($lockedOrder->customer_id ?? null);
                if ($resolvedCustId) {
                    $loyaltyCustomer = DB::table('customers')
                        ->where('id', $resolvedCustId)
                        ->where('tenant_id', $store->tenant_id)
                        ->whereNull('deleted_at')
                        ->first();
                }
                if (! $loyaltyCustomer && ! empty($lockedOrder->customer_phone)) {
                    $phoneDigits = preg_replace('/\D+/', '', (string) $lockedOrder->customer_phone) ?? '';
                    $last10 = strlen($phoneDigits) >= 10 ? substr($phoneDigits, -10) : $phoneDigits;
                    if ($last10 !== '') {
                        $loyaltyCustomer = DB::table('customers')
                            ->where('tenant_id', $store->tenant_id)
                            ->whereNull('deleted_at')
                            ->where(function ($q) use ($phoneDigits, $last10): void {
                                $q->where('phone_e164', $last10)
                                    ->orWhere('phone_e164', $phoneDigits)
                                    ->orWhere('phone_e164', '+91'.$last10)
                                    ->orWhere('phone_e164', '91'.$last10)
                                    ->orWhere('phone_e164', 'like', '%'.$last10);
                            })
                            ->first();
                    }
                }

                $alreadyEarned = DB::table('loyalty_entries')
                    ->whereIn('sale_id', [(string) $lockedOrder->id, $newSaleId])
                    ->where('direction', 'earn')
                    ->exists();

                if (! $alreadyEarned && $loyaltyCustomer && ! empty($loyaltyCustomer->loyalty_enrolled_at)) {
                    $billHasDiscount = ((int) ($lockedOrder->discount_paise ?? 0)) > 0;
                    $awarded = $this->loyalty->earn(
                        (string) $store->tenant_id,
                        (string) $loyaltyCustomer->id,
                        (string) $lockedOrder->id,
                        $total,
                        $onlineProgram,
                        'online',
                        $billHasDiscount
                    );
                    if ($awarded > 0 && Schema::hasColumn('orders', 'loyalty_points_earned')) {
                        DB::table('orders')->where('id', $lockedOrder->id)->update([
                            'loyalty_points_earned' => $awarded,
                            'loyalty_settled_at' => now(),
                        ]);
                    }
                }
            }

            $createdNew = true;

            return $newSaleId;
        });

        if ($createdNew) {
            try {
                $notifyChannel = strtolower(trim((string) ($order->channel ?? ''))) === 'kiosk' ? 'Kiosk' : 'Online Store';
                app(SaleNotificationDispatcher::class)
                    ->dispatchForSale($saleId, $notifyChannel);
            } catch (\Throwable) {
            }
        }

        return $saleId;
    }

    private function link(object $order, string $saleId): void
    {
        DB::table('orders')->where('id', $order->id)->update([
            'sale_id' => $saleId,
            'payment_status' => 'captured',
            'updated_at' => now(),
        ]);
    }
}
