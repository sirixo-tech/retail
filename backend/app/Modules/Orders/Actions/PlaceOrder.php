<?php

namespace App\Modules\Orders\Actions;

use App\Jobs\DispatchIntegrationNotificationsJob;
use App\Jobs\PushExternalStockJob;
use App\Modules\Catalog\Models\Product;
use App\Modules\Customers\Services\StorefrontCustomerAuthService;
use App\Modules\Inventory\Actions\ReserveStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Inventory\Models\TimeSlot;
use App\Modules\Inventory\Services\ComboStockService;
use App\Modules\Loyalty\Services\LoyaltyProgramService;
use App\Modules\Marketing\Services\MarketingDispatchService;
use App\Modules\Notifications\Services\InAppNotificationService;
use App\Modules\Notifications\Services\TenantNotificationService;
use App\Modules\Notifications\StoreOrderNotifier;
use App\Modules\Orders\Models\OrderFulfillment;
use App\Modules\Orders\Services\DeliveryPromiseService;
use App\Modules\Orders\Services\FulfillmentRouter;
use App\Modules\Orders\Services\OrderDeliveryPolicy;
use App\Modules\Orders\Support\OrderNumberGenerator;
use App\Modules\Orders\Support\OrderTaxCalculator;
use App\Modules\Organizations\Services\OrganizationCentralSupplyService;
use App\Modules\Payments\Http\Controllers\GatewayController;
use App\Modules\Plans\Support\Entitlement;
use App\Modules\Printing\Services\ReceiptDispatch;
use App\Modules\Promotions\Services\GiftCardService;
use App\Modules\Promotions\Services\PromotionEngineService;
use App\Modules\Realtime\Services\RealtimeBroker;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Services\StoreAvailabilityService;
use App\Modules\Warehouse\Services\FulfillmentWarehouseResolver;
use App\Support\ActiveItemPrice;
use App\Support\AuditLog;
use App\Support\BusinessFeatures;
use App\Support\IsoTime;
use App\Support\Tenancy\TenantContext;
use App\Support\TenantSettings;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use RuntimeException;

class PlaceOrder
{
    public function __construct(
        private ReserveStock $reservations,
        private InvoiceOrder $invoices,
        private Entitlement $entitlements,
        private OrderNumberGenerator $numbers,
    ) {}

    /** @var array<string, list<string>> */
    public const EDGES = [
        'awaiting_payment' => ['placed', 'rejected', 'cancelled', 'expired'],
        'placed' => ['accepted', 'rejected', 'cancelled'],
        'accepted' => ['packing', 'partner_assigned', 'cancelled'],
        'packing' => ['partner_assigned', 'ready', 'ready_for_pickup', 'accepted', 'cancelled'],
        'partner_assigned' => ['packing', 'ready', 'out_for_delivery', 'arrived', 'delivery_failed', 'cancelled'],
        'arrived' => ['delivered', 'delivery_failed', 'cancelled'],
        'ready' => ['partner_assigned', 'out_for_delivery', 'arrived', 'ready_for_pickup', 'picked_up', 'packing', 'cancelled'],
        'out_for_delivery' => ['ready', 'arrived', 'delivered', 'delivery_failed', 'cancelled'],
        'delivery_failed' => ['ready', 'partner_assigned', 'cancelled'],
        'ready_for_pickup' => ['picked_up', 'packing', 'cancelled'],
    ];

    /**
     * @param  list<array{store_item_id: string, qty: float|int|string}>  $lines
     * @return array<string, mixed>
     */
    public function place(
        Store $store,
        string $name,
        string $phone,
        string $fulfillment,
        array $lines,
        ?string $pincode = null,
        string $paymentMethod = 'cod',
        ?string $couponCode = null,
        ?array $addressData = null,
        int $tipPaise = 0
    ): array {
        if (! in_array($fulfillment, ['pickup', 'delivery'], true)) {
            throw new RuntimeException('Choose pickup or delivery.');
        }
        $this->entitlements->assertOrders($store->tenant_id);

        $placed = DB::transaction(function () use ($store, $name, $phone, $fulfillment, $lines, $pincode, $paymentMethod, $couponCode, $addressData, $tipPaise) {
            $built = [];
            $subtotal = 0;
            $isKiosk = ($addressData['order_source'] ?? null) === 'kiosk';
            $slotChannel = $isKiosk ? 'kiosk' : 'online';
            $blockedCats = Schema::hasTable('time_slots')
                ? (TimeSlot::evaluateRestrictions((string) $store->tenant_id, (string) $store->id, $slotChannel)['blocked_category_ids'] ?? [])
                : [];
            $lineItemIds = array_values(array_unique(array_filter(array_map(
                static fn (array $l): string => (string) ($l['store_item_id'] ?? ''),
                $lines
            ))));
            $pricesByItem = ActiveItemPrice::forItems($lineItemIds);

            foreach ($lines as $line) {
                $itemQuery = StoreItem::query()->where('store_id', $store->id);
                if ($isKiosk) {
                    $itemQuery->where('status', 'active');
                } else {
                    $itemQuery->where('online_visible', true);
                }
                $item = $itemQuery->find($line['store_item_id']);
                if (! $item) {
                    throw new RuntimeException($isKiosk ? 'An item is not available at the kiosk.' : 'An item is not available online.');
                }
                if ($blockedCats !== [] && $item->category_id && in_array((string) $item->category_id, $blockedCats, true)) {
                    throw new RuntimeException(($item->name_override ?: $item->sku).' is not available in the current time slot.');
                }
                if ($isKiosk && is_array($item->details) && (($item->details['kiosk_visible'] ?? true) === false)) {
                    throw new RuntimeException('An item is currently hidden from the kiosk menu.');
                }
                if (($item->is_available ?? true) === false) {
                    throw new RuntimeException(($item->name_override ?: $item->sku).' is currently out of stock.');
                }
                $qty = (float) $line['qty'];
                $price = $pricesByItem[(string) $item->id] ?? null;
                if (! $price || $qty <= 0) {
                    throw new RuntimeException('An item has no active price.');
                }
                $lineTotal = (int) round(((int) $price->selling_price_paise) * $qty);
                $subtotal += $lineTotal;
                $master = $item->master_product_id
                    ? Product::query()->where('id', $item->master_product_id)->first(['name', 'tax_class_id'])
                    : null;
                $masterName = $master?->name;
                $variantBits = array_filter([
                    ! empty($line['size']) ? 'Size: '.trim((string) $line['size']) : null,
                    ! empty($line['color']) ? 'Color: '.trim((string) $line['color']) : null,
                    ! empty($line['note']) ? trim((string) $line['note']) : null,
                ]);
                $baseName = $item->name_override ?: ($masterName ?: $item->sku);
                $snapName = $variantBits !== [] ? $baseName.' ('.implode(', ', $variantBits).')' : $baseName;
                $built[] = [$item, $qty, (int) $price->selling_price_paise, $snapName];
            }

            $fee = 0;
            $onlineSettings = $store->settings['online_store'] ?? [];
            $basicsSettings = is_array($onlineSettings['basics'] ?? null) ? $onlineSettings['basics'] : [];
            $checkoutSettings = $onlineSettings['checkout'] ?? [];
            $shippingSettings = $onlineSettings['shipping'] ?? [];

            if (! $isKiosk) {
                // HIGH-01: Unified minOrderAmount SSOT — canonical online_store.shipping.minOrderAmount first,
                // falling back non-destructively to legacy online_store.basics.minOrderAmount when unset/null.
                $rawMinOrder = (is_array($shippingSettings) && array_key_exists('minOrderAmount', $shippingSettings) && $shippingSettings['minOrderAmount'] !== null && $shippingSettings['minOrderAmount'] !== '')
                    ? $shippingSettings['minOrderAmount']
                    : ($basicsSettings['minOrderAmount'] ?? 0);
                $minOrderPaise = max(0, (int) round(((float) $rawMinOrder) * 100));
                if ($minOrderPaise > 0 && $subtotal < $minOrderPaise) {
                    $minR = number_format($minOrderPaise / 100, 0);
                    throw new RuntimeException("Minimum order amount is ₹{$minR}.");
                }
            }

            $cleanPin = trim((string) ($pincode ?? ($addressData['pincode'] ?? '')));
            $lat = isset($addressData['latitude']) && is_numeric($addressData['latitude'])
                ? (float) $addressData['latitude']
                : (isset($addressData['lat']) && is_numeric($addressData['lat']) ? (float) $addressData['lat'] : null);
            $lng = isset($addressData['longitude']) && is_numeric($addressData['longitude'])
                ? (float) $addressData['longitude']
                : (isset($addressData['lng']) && is_numeric($addressData['lng']) ? (float) $addressData['lng'] : null);

            // W4.3 (D7): Atomic lockForUpdate enforcement of Delivery/Pickup scheduled time slot capacity & holiday rules
            // Validated BEFORE FulfillmentRouter so only genuinely valid slots qualify as is_scheduled = true.
            $deliverySlotId = ! empty($addressData['delivery_slot_id']) ? (string) $addressData['delivery_slot_id'] : null;
            $deliverySlotDate = ! empty($addressData['delivery_slot_date']) ? (string) $addressData['delivery_slot_date'] : null;
            $resolvedSlotLabel = $addressData['delivery_slot'] ?? null;
            if ($deliverySlotId !== null) {
                $slotRow = DB::table('delivery_time_slots')
                    ->where('id', $deliverySlotId)
                    ->where('store_id', $store->id)
                    ->where('is_active', true)
                    ->lockForUpdate()
                    ->first();

                if (! $slotRow) {
                    throw new RuntimeException('slot.unavailable');
                }
                if ($slotRow->fulfillment_type !== 'both' && $slotRow->fulfillment_type !== $fulfillment) {
                    throw new RuntimeException('slot.unavailable');
                }

                $tzClean = trim(explode(' ', (string) ($store->timezone ?: 'Asia/Kolkata'))[0] ?: 'Asia/Kolkata');
                if (! in_array($tzClean, timezone_identifiers_list(), true)) {
                    $tzClean = 'Asia/Kolkata';
                }
                $nowStore = Carbon::now($tzClean);
                $slotDate = $deliverySlotDate ?: $nowStore->toDateString();
                if (! preg_match('/^\d{4}-\d{2}-\d{2}$/', $slotDate)) {
                    throw new RuntimeException('slot.unavailable');
                }
                // FLOW-30: Reject past delivery_slot_date, wrong day_of_week, and slots past cutoff/min_lead_minutes.
                if ($slotDate < $nowStore->toDateString()) {
                    throw new RuntimeException('slot.unavailable');
                }
                $targetDay = Carbon::createFromFormat('Y-m-d', $slotDate, $tzClean);
                if ($slotRow->day_of_week !== null && (int) $slotRow->day_of_week !== (int) $targetDay->dayOfWeek) {
                    throw new RuntimeException('slot.unavailable');
                }
                $startTimeStr = substr((string) $slotRow->start_time, 0, 5);
                if (preg_match('/^\d{2}:\d{2}$/', $startTimeStr)) {
                    $slotStart = Carbon::createFromFormat('Y-m-d H:i', "{$slotDate} {$startTimeStr}", $tzClean);
                    $leadMinutes = max((int) ($slotRow->cutoff_minutes ?? 0), (int) ($slotRow->min_lead_minutes ?? 0));
                    $cutoffAt = $slotStart->copy()->subMinutes($leadMinutes);
                    if ($nowStore->greaterThan($cutoffAt)) {
                        throw new RuntimeException('slot.unavailable');
                    }
                }
                $deliverySlotDate = $slotDate;

                // Check store-wide or per-slot holiday closure / capacity override
                $exceptions = DB::table('delivery_slot_exceptions')
                    ->where('store_id', $store->id)
                    ->where('exception_date', $slotDate)
                    ->get();

                $closedEx = $exceptions->first(fn ($e) => ($e->slot_id === null || $e->slot_id === $slotRow->id) && $e->action === 'close');
                if ($closedEx) {
                    throw new RuntimeException('slot.closed');
                }

                $overrideEx = $exceptions->first(fn ($e) => $e->slot_id === $slotRow->id && $e->action === 'override_capacity');
                $effectiveMax = ($overrideEx && $overrideEx->override_max_orders !== null)
                    ? (int) $overrideEx->override_max_orders
                    : (int) $slotRow->max_orders;

                $booked = DB::table('orders')
                    ->where('store_id', $store->id)
                    ->where('delivery_slot_id', $slotRow->id)
                    ->where('delivery_slot_date', $slotDate)
                    ->whereNotIn('status', ['cancelled', 'rejected'])
                    ->count();

                if ($booked >= $effectiveMax) {
                    throw new RuntimeException('slot.full');
                }

                $resolvedSlotLabel = $resolvedSlotLabel ?: "{$slotRow->label} ({$slotRow->start_time}–{$slotRow->end_time})";
            }
            $isScheduled = $deliverySlotId !== null;

            $orderId = (string) Str::uuid7();
            $originBuilt = $built;
            $orgDirect = ! $isKiosk
                ? app(OrganizationCentralSupplyService::class)->resolveDirectOnlineFulfillment($store, $originBuilt)
                : null;
            $routeResult = null;
            $splitPlan = null;
            $isSplitOrder = false;
            /** @var list<array<string, mixed>> $preparedLegs */
            $preparedLegs = [];
            $routingDecisionLog = null;
            /** @var list<Store> $rankedCandidates */
            $rankedCandidates = [];

            if ($orgDirect !== null) {
                // HIGH-07: Enforce operational/closed-hours gate on Organization Central Supply & darkstore routing
                // unless the order is scheduled and allow_scheduled_orders_when_closed is enabled.
                $availSvc = app(StoreAvailabilityService::class);
                $originAvail = $availSvc->evaluate($store);
                if (! ($originAvail['open_now'] ?? true) && ! ($isScheduled && ! empty($originAvail['allow_scheduled_orders_when_closed']))) {
                    throw new RuntimeException('delivery.all_locations_closed');
                }
                $whAvail = $availSvc->evaluate($orgDirect['org_warehouse']);
                if (! ($whAvail['open_now'] ?? true) && ! ($isScheduled && ! empty($whAvail['allow_scheduled_orders_when_closed']))) {
                    throw new RuntimeException('delivery.all_locations_closed');
                }

                $fulfillingStore = $orgDirect['org_warehouse'];
                $built = $orgDirect['remapped_built'];
                $rankedCandidates = [$fulfillingStore];
                $routingDecisionLog = [
                    'evaluated_at' => now()->toIso8601String(),
                    'mode' => 'organization_central_supply',
                    'preference' => 'org_central_supply',
                    'customer_pincode' => $cleanPin !== '' ? $cleanPin : null,
                    'customer_lat' => $lat,
                    'customer_lng' => $lng,
                    'is_scheduled' => $isScheduled,
                    'winner_id' => (string) $fulfillingStore->id,
                    'winner_name' => (string) $fulfillingStore->name,
                    'winner_role' => 'warehouse',
                    'winner_distance_km' => null,
                    'candidates' => [[
                        'id' => (string) $fulfillingStore->id,
                        'name' => (string) $fulfillingStore->name,
                        'location_role' => 'warehouse',
                        'distance_km' => null,
                        'status' => 'selected',
                        'skip_reason' => null,
                        'active_orders' => null,
                        'max_concurrent_orders' => null,
                    ]],
                ];
            } elseif ($isKiosk) {
                $fulfillingStore = $store;
                $rankedCandidates = [$store];
            } else {
                $router = app(FulfillmentRouter::class);
                $routeResult = $router->resolve($store, $originBuilt, [
                    'pincode' => $cleanPin !== '' ? $cleanPin : null,
                    'lat' => $lat,
                    'lng' => $lng,
                    'is_scheduled' => $isScheduled,
                    'check_stock' => true,
                ]);
                if ($routeResult['winner'] === null) {
                    $allowSplit = (bool) (TenantSettings::forTenant((string) $store->tenant_id)['allow_split_order_checkout'] ?? false);
                    if ($allowSplit && ($routeResult['failure_code'] ?? null) === 'conflict.insufficient_stock') {
                        $splitPlan = $router->planSplitFulfillment($store, $originBuilt, [
                            'pincode' => $cleanPin !== '' ? $cleanPin : null,
                            'lat' => $lat,
                            'lng' => $lng,
                            'is_scheduled' => $isScheduled,
                            'check_capacity' => true,
                        ]);
                    }
                    if ($splitPlan === null) {
                        throw new RuntimeException($routeResult['failure_code'] ?: 'conflict.insufficient_stock');
                    }

                    $isSplitOrder = true;
                    $fulfillingStore = $splitPlan['legs'][0]['store'];
                    $rankedCandidates = [$fulfillingStore];
                    $routingDecisionLog = $splitPlan['decision_log'];

                    $flattenedBuilt = [];
                    foreach ($splitPlan['legs'] as $legSpec) {
                        /** @var Store $legStore */
                        $legStore = $legSpec['store'];
                        /** @var list<string> $legOriginIds */
                        $legOriginIds = $legSpec['origin_item_ids'];
                        $legOriginBuilt = [];
                        foreach ($originBuilt as $entry) {
                            if (in_array((string) $entry[0]->id, $legOriginIds, true)) {
                                $legOriginBuilt[] = $entry;
                            }
                        }
                        $legRemapped = $this->remapBuiltForStore($store, $legStore, $legOriginBuilt);
                        foreach ($legRemapped as $remEntry) {
                            $flattenedBuilt[] = $remEntry;
                        }
                        $preparedLegs[] = [
                            'fulfillment_id' => (string) Str::uuid7(),
                            'leg_index' => (int) $legSpec['leg_index'],
                            'suffix' => (string) $legSpec['suffix'],
                            'store' => $legStore,
                            'store_id' => (string) $legStore->id,
                            'store_name' => (string) $legStore->name,
                            'location_role' => (string) $legSpec['location_role'],
                            'distance_km' => $legSpec['distance_km'],
                            'eta_minutes' => $legSpec['eta_minutes'],
                            'distance_provider' => (string) $legSpec['distance_provider'],
                            'road_eta_cached' => (bool) $legSpec['road_eta_cached'],
                            'item_count' => (int) $legSpec['item_count'],
                            'line_skus' => $legSpec['line_skus'],
                            'origin_item_ids' => $legOriginIds,
                            'remapped_built' => $legRemapped,
                        ];
                    }
                    $built = $flattenedBuilt;
                } else {
                    $fulfillingStore = $routeResult['winner'];
                    $rankedCandidates = $routeResult['ranked_candidates'];
                    $routingDecisionLog = $routeResult['decision_log'];
                    $built = $this->remapBuiltForStore($store, $fulfillingStore, $originBuilt);
                }
            }

            if ($fulfillment === 'delivery') {
                $zoneStoreIds = array_values(array_unique([(string) $fulfillingStore->id, (string) $store->id]));
                $zone = ($cleanPin !== '' && Schema::hasTable('delivery_zones'))
                    ? DB::table('delivery_zones')
                        ->whereIn('store_id', $zoneStoreIds)
                        ->where('pincode', $cleanPin)
                        ->orderByRaw('CASE WHEN store_id = ? THEN 0 ELSE 1 END', [(string) $fulfillingStore->id])
                        ->first()
                    : null;
                $hasDeliveryZones = Schema::hasTable('delivery_zones')
                    && DB::table('delivery_zones')->whereIn('store_id', $zoneStoreIds)->exists();
                $anyGeoConfigured = ($routeResult !== null && ! empty($routeResult['any_geo_configured']))
                    || ($splitPlan !== null && ! empty($splitPlan['any_geo_configured']));
                $isMultiCity = ($routeResult !== null && ! empty($routeResult['is_multi_city']))
                    || ($splitPlan !== null && ! empty($splitPlan['is_multi_city']));

                if (! $isKiosk && $anyGeoConfigured && $isMultiCity && $cleanPin === '' && ($lat === null || $lng === null)) {
                    throw new RuntimeException('delivery.location_required');
                }

                if ($zone) {
                    $fee = (int) $zone->charge_paise;
                } elseif (! empty($shippingSettings)) {
                    $freeThreshold = (int) round(((float) ($shippingSettings['freeDeliveryAbove'] ?? ($checkoutSettings['freeDeliveryAbove'] ?? 0))) * 100);
                    $defaultDeliveryFee = (int) round(((float) ($shippingSettings['standardDeliveryFee'] ?? ($checkoutSettings['deliveryFee'] ?? 0))) * 100);
                    $fee = ($freeThreshold > 0 && $subtotal >= $freeThreshold) ? 0 : max(0, $defaultDeliveryFee);
                } elseif (! $anyGeoConfigured && ($hasDeliveryZones || ($cleanPin !== '' && is_array($addressData) && empty($addressData['address']) && $lat === null && $lng === null))) {
                    throw new RuntimeException('We do not deliver to that pincode.');
                } else {
                    $fee = 0;
                }
            }

            // Packaging / carry bag fee if configured by tenant (F-32: use round() instead of float truncation)
            $packagingFee = 0;
            if ($fulfillment === 'delivery' && ! empty($shippingSettings['enablePackagingFee'])) {
                $packagingFee = (int) round(((float) ($shippingSettings['packagingFee'] ?? ($checkoutSettings['packagingFee'] ?? 0))) * 100);
            } elseif (! empty($addressData['carry_bag_fee_paise'])) {
                $packagingFee = max(0, (int) $addressData['carry_bag_fee_paise']);
            }

            // Voluntary rider tip (untaxed 100% pass-through to driver; never charged on pickup/takeaway)
            $rawTipPaise = $tipPaise > 0 ? $tipPaise : (int) ($addressData['tip_paise'] ?? 0);
            $resolvedTipPaise = in_array($fulfillment, ['pickup', 'takeaway'], true)
                ? 0
                : max(0, min(50000, $rawTipPaise));

            $authenticatedCustomerId = ! empty($addressData['authenticated_customer_id'])
                ? (string) $addressData['authenticated_customer_id']
                : null;

            // Evaluate promotions against origin storefront items so item-targeted promos match StorefrontCartQuoteAction 1:1
            // even after multi-branch/warehouse remapping.
            $promoLines = array_map(static fn (array $b): array => [
                'store_item_id' => (string) $b[0]->id,
                'qty' => (float) $b[1],
                'unit_price_paise' => (int) $b[2],
                'line_total_paise' => (int) round(((int) $b[2]) * ((float) $b[1])),
                'category_id' => $b[0]->category_id ? (string) $b[0]->category_id : null,
                'brand_id' => $b[0]->brand_id ? (string) $b[0]->brand_id : null,
                'name' => (string) $b[3],
            ], $originBuilt);
            $promoEngine = app(PromotionEngineService::class);
            $promoEval = $promoEngine->evaluate(
                (string) $store->tenant_id,
                (string) $store->id,
                $isKiosk ? 'kiosk' : 'online',
                $promoLines,
                $couponCode,
                $authenticatedCustomerId,
            );
            $promoDiscountPaise = (int) $promoEval['promo_discount_paise'];
            $appliedPromotions = $promoEval['applied_promotions'];
            $cleanCouponCheck = strtoupper(trim((string) ($couponCode ?? '')));
            $matchedPromoCode = $cleanCouponCheck !== '' && collect($appliedPromotions)->contains(
                static fn (array $ap): bool => strtoupper((string) ($ap['code'] ?? '')) === $cleanCouponCheck
            );

            $couponApplied = $matchedPromoCode
                ? ['coupon_id' => null, 'coupon_code' => null, 'discount_paise' => 0]
                : $this->applyCoupon($store->tenant_id, max(0, $subtotal - $promoDiscountPaise), $couponCode, $authenticatedCustomerId, $phone, $promoLines);
            $commercialDiscount = min($subtotal, $promoDiscountPaise + (int) $couponApplied['discount_paise']);
            $appliedCouponId = $couponApplied['coupon_id'];
            $appliedCouponCode = $couponApplied['coupon_code'];

            // R2-H15 + M5: Unified canonical GST + Cess + Interstate IGST calculation matching StorefrontCartQuoteAction & InvoiceOrder 1:1.
            // Pass ONLY commercial discounts (promo + coupon) pre-tax; loyalty is deducted post-tax (Q2 = Option A, matching POS!).
            $taxLines = [];
            foreach ($built as [$builtItem, $builtQty, $builtUnit]) {
                $taxLines[] = [
                    'item' => $builtItem,
                    'qty' => (float) $builtQty,
                    'unit_price_paise' => (int) $builtUnit,
                ];
            }
            $taxCalc = app(OrderTaxCalculator::class)->calculate(
                store: $store,
                lines: $taxLines,
                discountPaise: $commercialDiscount,
                deliveryFeePaise: $fee,
                packagingFeePaise: $packagingFee,
                dispatchStore: $fulfillingStore,
                addressSnapshot: is_array($addressData) ? $addressData : null,
                buyerState: is_array($addressData) ? ($addressData['state_code'] ?? $addressData['state'] ?? null) : null,
                buyerGstin: is_array($addressData) ? ($addressData['gstin'] ?? null) : null,
            );
            $inclusive = $taxCalc['is_tax_inclusive'];
            $cgstPaise = $taxCalc['cgst_paise'];
            $sgstPaise = $taxCalc['sgst_paise'];
            $igstPaise = $taxCalc['igst_paise'];
            $cessPaise = $taxCalc['cess_paise'];
            $totalGstPaise = $taxCalc['gst_paise'];
            $netSubtotalPaise = $taxCalc['taxable_subtotal_paise'];

            // Q2 = Option A (Indian GST Sec 15(3) + POS parity): Apply loyalty redemption POST-TAX without altering GST base.
            $loyaltyService = app(LoyaltyProgramService::class);
            $loyaltyProgram = $loyaltyService->effectiveOnlineProgram($store);
            $loyaltyDiscount = 0;
            $loyaltyCustomerId = $authenticatedCustomerId;
            $redeemPoints = (int) ($addressData['loyalty_points'] ?? 0);
            // Security: Online loyalty redemption requires entitlement + active online program + explicit opt-in enrollment + verified session + row lock!
            if (
                $loyaltyCustomerId !== null
                && ! empty($loyaltyProgram['enabled'])
                && ! empty($loyaltyProgram['onlineEnabled'])
                && $redeemPoints > 0
            ) {
                $custRow = DB::table('customers')
                    ->where('id', $loyaltyCustomerId)
                    ->where('tenant_id', $store->tenant_id)
                    ->lockForUpdate()
                    ->first();
                if ($custRow && ! empty($custRow->loyalty_enrolled_at)) {
                    $calc = $loyaltyService->calculateRedemption(
                        $redeemPoints,
                        max(0, (int) ($custRow->loyalty_points ?? 0)),
                        max(0, (int) $taxCalc['goods_total_paise']),
                        $loyaltyProgram,
                    );
                    $redeemPoints = $calc['points'];
                    $loyaltyDiscount = $calc['discount_paise'];
                } else {
                    $redeemPoints = 0;
                }
            } else {
                $redeemPoints = 0;
            }
            $discount = $commercialDiscount + $loyaltyDiscount;

            $orderNumber = $this->numbers->next($store, 'online');
            // DB-03: Wrap cross-tenant Org WH token allocation in actingAsTenant() to satisfy PG RLS WITH CHECK.
            if ((string) $fulfillingStore->tenant_id !== (string) $store->tenant_id) {
                $tokenNumber = app(TenantContext::class)->actingAsTenant(
                    (string) $fulfillingStore->tenant_id,
                    fn () => $this->numbers->nextToken($fulfillingStore)
                );
            } else {
                $tokenNumber = $this->numbers->nextToken($fulfillingStore);
            }
            $pickupQr = 'SELFX-ORD-'.strtoupper(Str::random(8));

            $liveLocUrl = $addressData['live_location_url'] ?? ($lat && $lng ? "https://www.google.com/maps?q={$lat},{$lng}" : null);
            $orderNotes = $addressData['special_instructions'] ?? ($addressData['order_notes'] ?? null);

            $snapshotArray = [
                'name' => $name,
                'phone' => $phone,
                'email' => $addressData['email'] ?? null,
                'gstin' => $addressData['gstin'] ?? null,
                'address' => $addressData['address'] ?? ($addressData['address_line'] ?? null),
                'city' => $addressData['city'] ?? $store->city,
                'state' => $addressData['state'] ?? ($addressData['state_code'] ?? null),
                'state_code' => $addressData['state_code'] ?? ($addressData['state'] ?? null),
                'pincode' => $cleanPin !== '' ? $cleanPin : null,
                'landmark' => $addressData['landmark'] ?? null,
                'latitude' => $lat,
                'longitude' => $lng,
                'live_location_url' => $liveLocUrl,
                'special_instructions' => $orderNotes,
                'delivery_slot' => $resolvedSlotLabel,
                'customer_auth_mode' => $authenticatedCustomerId ? 'signed_in' : 'guest',
                'cgst_paise' => $cgstPaise,
                'sgst_paise' => $sgstPaise,
                'igst_paise' => $igstPaise,
                'cess_paise' => $cessPaise,
                'is_interstate' => $taxCalc['is_interstate'],
                'is_tax_inclusive' => $inclusive,
                'commercial_discount_paise' => $commercialDiscount,
                'loyalty_discount_paise' => $loyaltyDiscount,
                'packaging_fee_paise' => $packagingFee,
                'tip_paise' => $resolvedTipPaise,
                'coupon_code' => $appliedCouponCode,
                'promo_discount_paise' => $promoDiscountPaise,
                'applied_promotions' => $appliedPromotions,
                'free_items' => $promoEval['free_items'],
            ];

            $baseFinalTotal = max(0, $taxCalc['grand_total_paise'] - $loyaltyDiscount) + $resolvedTipPaise;

            $resolvedPaymentMethod = strtolower(trim($paymentMethod));
            $codFeePaise = 0;
            if (! $isKiosk && $resolvedPaymentMethod === 'cod') {
                // D3 / CRIT-30: Enforce store COD gateway limits & handling fee live in checkout.
                $codCfg = is_array($store->settings['gateway_configs']['cod'] ?? null)
                    ? $store->settings['gateway_configs']['cod']
                    : [];
                $codMinPaise = max(0, (int) round(((float) ($codCfg['min_order_rupees'] ?? 0)) * 100));
                $codMaxPaise = max(0, (int) round(((float) ($codCfg['max_order_rupees'] ?? 0)) * 100));
                $codFeeConfigPaise = max(0, (int) round(((float) ($codCfg['cod_fee_rupees'] ?? 0)) * 100));

                if ($codMinPaise > 0 && $subtotal < $codMinPaise) {
                    $minLabel = number_format($codMinPaise / 100, $codMinPaise % 100 === 0 ? 0 : 2);
                    throw new RuntimeException("validation.cod_min_order:Cash on Delivery requires a minimum order of ₹{$minLabel}.");
                }
                if ($codMaxPaise > 0 && $baseFinalTotal > $codMaxPaise) {
                    $maxLabel = number_format($codMaxPaise / 100, $codMaxPaise % 100 === 0 ? 0 : 2);
                    throw new RuntimeException("validation.cod_max_order:Cash on Delivery is available only for orders up to ₹{$maxLabel}. Please pay online.");
                }
                $codFeePaise = $codFeeConfigPaise;
            }
            $snapshotArray['cod_fee_paise'] = $codFeePaise;
            $finalTotal = $baseFinalTotal + $codFeePaise;

            if (! $isKiosk) {
                $maxOrderPaise = max(0, (int) round(((float) ($basicsSettings['maxOrderAmount'] ?? 0)) * 100));
                if ($maxOrderPaise > 0 && $baseFinalTotal > $maxOrderPaise) {
                    $maxR = number_format($maxOrderPaise / 100, 0);
                    throw new RuntimeException("Maximum online order amount is ₹{$maxR}.");
                }
            }

            $isPrepaid = in_array($resolvedPaymentMethod, GatewayController::PREPAID, true);
            $isZeroTotalPrepaid = $isPrepaid && $finalTotal <= 0;
            $needsGatewayPayment = $isPrepaid && ! $isZeroTotalPrepaid;
            $initialPaymentStatus = $isZeroTotalPrepaid ? 'captured' : 'unpaid';
            $openingStatus = $this->openingStatus($store, $needsGatewayPayment, $addressData, $isZeroTotalPrepaid);

            $deliveryPromise = app(DeliveryPromiseService::class)
                ->computeForOrder($store, $deliverySlotDate, $snapshotArray['delivery_slot'] ?? null);
            $snapshotArray['estimated_delivery_label'] = $deliveryPromise['estimated_delivery_label'];
            $snapshotArray['estimated_delivery_date'] = $deliveryPromise['estimated_delivery_date'];

            // Enrich split-order legs with fulfillment numbers & per-leg totals BEFORE inserting orders row
            if ($isSplitOrder && $preparedLegs !== []) {
                foreach ($preparedLegs as $legPos => &$legRef) {
                    $fulfillmentNumber = "{$orderNumber}-{$legRef['suffix']}";
                    $legSubtotal = 0;
                    $legTaxLines = [];
                    foreach ($legRef['remapped_built'] as [$legItem, $legQty, $legUnit]) {
                        $legSubtotal += (int) round(((int) $legUnit) * ((float) $legQty));
                        $legTaxLines[] = [
                            'item' => $legItem,
                            'qty' => (float) $legQty,
                            'unit_price_paise' => (int) $legUnit,
                        ];
                    }
                    $legTax = app(OrderTaxCalculator::class)->calculate(
                        store: $store,
                        lines: $legTaxLines,
                        discountPaise: 0,
                        deliveryFeePaise: 0,
                        packagingFeePaise: 0,
                        dispatchStore: $legRef['store'],
                        addressSnapshot: is_array($addressData) ? $addressData : null,
                        buyerState: is_array($addressData) ? ($addressData['state_code'] ?? $addressData['state'] ?? null) : null,
                        buyerGstin: is_array($addressData) ? ($addressData['gstin'] ?? null) : null,
                    );
                    $legRef['fulfillment_number'] = $fulfillmentNumber;
                    $legRef['subtotal_paise'] = $legSubtotal;
                    $legRef['tax_paise'] = (int) $legTax['total_tax_paise'];
                    $legRef['total_paise'] = (int) $legTax['grand_total_paise'];

                    if (is_array($routingDecisionLog) && isset($routingDecisionLog['split_legs'][$legPos])) {
                        $routingDecisionLog['split_legs'][$legPos]['fulfillment_id'] = $legRef['fulfillment_id'];
                        $routingDecisionLog['split_legs'][$legPos]['fulfillment_number'] = $fulfillmentNumber;
                    }
                }
                unset($legRef);
            }

            $orderInsert = [
                'id' => $orderId,
                'tenant_id' => $store->tenant_id,
                'store_id' => $store->id,
                'allocated_store_id' => $fulfillingStore->id,
                'number' => $orderNumber,
                'token_number' => $tokenNumber,
                'packing_status' => 'new',
                'status' => $openingStatus,
                'fulfillment' => $fulfillment,
                'customer_name' => $name,
                'customer_phone' => $phone,
                'address_snapshot' => json_encode($snapshotArray),
                'subtotal_paise' => $subtotal,
                'delivery_fee_paise' => $fee,
                'discount_paise' => $discount,
                'total_paise' => $finalTotal,
                'payment_status' => $initialPaymentStatus,
                'payment_method' => $resolvedPaymentMethod,
                'pickup_qr' => $pickupQr,
                'delivery_status' => $fulfillment === 'delivery' ? 'unassigned' : 'not_applicable',
                'latitude' => $lat,
                'longitude' => $lng,
                'live_location_url' => $liveLocUrl,
                'order_notes' => $orderNotes,
                'created_at' => now(),
                'updated_at' => now(),
            ];
            if (Schema::hasColumn('orders', 'is_split_order')) {
                $orderInsert['is_split_order'] = $isSplitOrder;
            }
            if (Schema::hasColumn('orders', 'otp_required')) {
                $orderInsert['otp_required'] = OrderDeliveryPolicy::storeRequiresDeliveryOtp($store);
            }
            if (Schema::hasColumn('orders', 'tip_paise')) {
                $orderInsert['tip_paise'] = $resolvedTipPaise;
            }
            if (Schema::hasColumn('orders', 'cod_fee_paise')) {
                $orderInsert['cod_fee_paise'] = $codFeePaise;
            }
            if (Schema::hasColumn('orders', 'fulfillment_count')) {
                $orderInsert['fulfillment_count'] = $isSplitOrder ? count($preparedLegs) : 1;
            }
            if (Schema::hasColumn('orders', 'routing_decision_log') && $routingDecisionLog !== null) {
                $orderInsert['routing_decision_log'] = json_encode($routingDecisionLog);
            }
            if (Schema::hasColumn('orders', 'delivery_slot_id')) {
                $orderInsert['delivery_slot_id'] = $deliverySlotId;
                $orderInsert['delivery_slot_date'] = $deliverySlotDate;
            }
            if (Schema::hasColumn('orders', 'customer_id')) {
                $orderInsert['customer_id'] = $authenticatedCustomerId;
            }
            if (Schema::hasColumn('orders', 'coupon_id')) {
                $orderInsert['coupon_id'] = $appliedCouponId;
                $orderInsert['coupon_code'] = $appliedCouponCode;
            }
            if (Schema::hasColumn('orders', 'loyalty_points_redeemed')) {
                $orderInsert['loyalty_points_redeemed'] = $redeemPoints;
            }
            if (Schema::hasColumn('orders', 'payment_expires_at') && $needsGatewayPayment) {
                $orderInsert['payment_expires_at'] = now()->addMinutes(15);
            }
            if (Schema::hasColumn('orders', 'promo_discount_paise')) {
                $orderInsert['promo_discount_paise'] = $promoDiscountPaise;
            }
            if (Schema::hasColumn('orders', 'delivery_promise_mode')) {
                $orderInsert['delivery_promise_mode'] = $deliveryPromise['delivery_promise_mode'];
                $orderInsert['estimated_delivery_start_date'] = $deliveryPromise['estimated_delivery_start_date'];
                $orderInsert['estimated_delivery_date'] = $deliveryPromise['estimated_delivery_date'];
                $orderInsert['estimated_delivery_label'] = $deliveryPromise['estimated_delivery_label'];
            }
            if ($orgDirect !== null && Schema::hasColumn('orders', 'fulfilling_tenant_id')) {
                $orderInsert['fulfilling_tenant_id'] = $orgDirect['organization_id'];
                $orderInsert['org_supply_settlement_type'] = $orgDirect['settlement_type'];
                $orderInsert['org_settlement_invoice_no'] = $orgDirect['settlement_invoice_no'];
                $orderInsert['org_settlement_total_paise'] = $orgDirect['settlement_total_paise'];
                $snapshotArray['fulfilled_by_org_warehouse'] = (string) $orgDirect['org_warehouse']->name;
                $snapshotArray['org_supply_settlement_type'] = $orgDirect['settlement_type'];
                $orderInsert['address_snapshot'] = json_encode($snapshotArray);
            }
            DB::table('orders')->insert($orderInsert);

            if ($appliedCouponId !== null && Schema::hasTable('coupon_redemptions')) {
                DB::table('coupon_redemptions')->insert([
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $store->tenant_id,
                    'coupon_id' => $appliedCouponId,
                    'order_id' => $orderId,
                    'customer_id' => $authenticatedCustomerId,
                    'customer_phone' => substr(preg_replace('/\D+/', '', $phone) ?? '', -10) ?: null,
                    'discount_paise' => (int) $couponApplied['discount_paise'],
                    'status' => $needsGatewayPayment ? 'reserved' : 'applied',
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }

            /** @var list<string> $insertedLineIds */
            $insertedLineIds = [];
            $hasFulfillmentCol = Schema::hasColumn('order_lines', 'order_fulfillment_id');
            $hasTaxSnapshotCols = Schema::hasColumn('order_lines', 'gst_bps')
                && Schema::hasColumn('order_lines', 'cess_bps')
                && Schema::hasColumn('order_lines', 'hsn_snapshot');
            $taxLinesByIdx = $taxCalc['lines'] ?? [];

            if ($isSplitOrder && $preparedLegs !== [] && Schema::hasTable('order_fulfillments')) {
                $flatLineCursor = 0;
                foreach ($preparedLegs as $legSpec) {
                    DB::table('order_fulfillments')->insert([
                        'id' => $legSpec['fulfillment_id'],
                        'tenant_id' => $store->tenant_id,
                        'order_id' => $orderId,
                        'store_id' => $legSpec['store_id'],
                        'fulfillment_number' => $legSpec['fulfillment_number'],
                        'leg_index' => $legSpec['leg_index'],
                        'status' => $orderInsert['status'],
                        'subtotal_paise' => $legSpec['subtotal_paise'],
                        'tax_paise' => $legSpec['tax_paise'],
                        'total_paise' => $legSpec['total_paise'],
                        'distance_km' => $legSpec['distance_km'],
                        'eta_minutes' => $legSpec['eta_minutes'],
                        'routing_meta' => json_encode([
                            'store_name' => $legSpec['store_name'],
                            'location_role' => $legSpec['location_role'],
                            'distance_provider' => $legSpec['distance_provider'],
                            'road_eta_cached' => $legSpec['road_eta_cached'],
                            'item_count' => $legSpec['item_count'],
                            'line_skus' => $legSpec['line_skus'],
                        ]),
                        'printed_at' => null,
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);

                    foreach ($legSpec['remapped_built'] as [$item, $qty, $unit, $lineName]) {
                        $lineId = (string) Str::uuid7();
                        $insertedLineIds[] = $lineId;
                        $computedTaxLine = $taxLinesByIdx[$flatLineCursor] ?? null;
                        $flatLineCursor++;
                        $lineInsert = [
                            'id' => $lineId,
                            'tenant_id' => $store->tenant_id,
                            'order_id' => $orderId,
                            'store_item_id' => $item->id,
                            'name_snapshot' => $lineName,
                            'qty' => $qty,
                            'unit_price_paise' => $unit,
                            'created_at' => now(),
                            'updated_at' => now(),
                        ];
                        if ($hasFulfillmentCol) {
                            $lineInsert['order_fulfillment_id'] = $legSpec['fulfillment_id'];
                        }
                        if ($hasTaxSnapshotCols && is_array($computedTaxLine)) {
                            $lineInsert['gst_bps'] = (int) ($computedTaxLine['gst_bps'] ?? 0);
                            $lineInsert['cess_bps'] = (int) ($computedTaxLine['cess_bps'] ?? 0);
                            $lineInsert['hsn_snapshot'] = $computedTaxLine['hsn'] !== null
                                ? mb_substr((string) $computedTaxLine['hsn'], 0, 32)
                                : null;
                        }
                        DB::table('order_lines')->insert($lineInsert);
                    }
                }
            } else {
                foreach ($built as $lineIdx => [$item, $qty, $unit, $lineName]) {
                    $lineId = (string) Str::uuid7();
                    $insertedLineIds[] = $lineId;
                    $computedTaxLine = $taxLinesByIdx[$lineIdx] ?? null;
                    $lineInsert = [
                        'id' => $lineId,
                        'tenant_id' => $store->tenant_id,
                        'order_id' => $orderId,
                        'store_item_id' => $item->id,
                        'name_snapshot' => $lineName,
                        'qty' => $qty,
                        'unit_price_paise' => $unit,
                        'created_at' => now(),
                        'updated_at' => now(),
                    ];
                    if ($hasTaxSnapshotCols && is_array($computedTaxLine)) {
                        $lineInsert['gst_bps'] = (int) ($computedTaxLine['gst_bps'] ?? 0);
                        $lineInsert['cess_bps'] = (int) ($computedTaxLine['cess_bps'] ?? 0);
                        $lineInsert['hsn_snapshot'] = $computedTaxLine['hsn'] !== null
                            ? mb_substr((string) $computedTaxLine['hsn'], 0, 32)
                            : null;
                    }
                    DB::table('order_lines')->insert($lineInsert);
                }
            }
            $this->event($orderId, null, $orderInsert['status'], null, null);

            $created = DB::table('orders')->where('id', $orderId)->first();
            // Part A3 + Batch 3 Race Failover + Batch 6 Split-Order Per-Leg Atomic Reservation
            if ($created && in_array($created->status, ['placed', 'awaiting_payment', 'accepted'], true)) {
                if ($isSplitOrder && $preparedLegs !== []) {
                    $this->reserveSplitOrderLegs((string) $store->tenant_id, $orderId, $preparedLegs);
                } else {
                    $candidateCount = count($rankedCandidates);
                    for ($candIdx = 0; $candIdx < max(1, $candidateCount); $candIdx++) {
                        try {
                            $this->reservations->reserve($created);
                            break;
                        } catch (RuntimeException $resEx) {
                            $isInsufficientStock = $resEx->getMessage() === 'conflict.insufficient_stock'
                                || str_starts_with($resEx->getMessage(), 'stock.insufficient:');
                            $canFailover = $isInsufficientStock
                                && $orgDirect === null
                                && ! $isKiosk
                                && isset($rankedCandidates[$candIdx + 1]);

                            if (! $canFailover) {
                                throw $resEx;
                            }

                            $failedStore = $fulfillingStore;
                            $fulfillingStore = $rankedCandidates[$candIdx + 1];
                            $built = $this->remapBuiltForStore($store, $fulfillingStore, $originBuilt);

                            foreach ($built as $lineIdx => [$remappedItem]) {
                                if (isset($insertedLineIds[$lineIdx])) {
                                    DB::table('order_lines')
                                        ->where('id', $insertedLineIds[$lineIdx])
                                        ->update([
                                            'store_item_id' => $remappedItem->id,
                                            'updated_at' => now(),
                                        ]);
                                }
                            }

                            // Recompute taxes if the fallback store is in a different state
                            $reTaxLines = [];
                            foreach ($built as [$builtItem, $builtQty, $builtUnit]) {
                                $reTaxLines[] = [
                                    'item' => $builtItem,
                                    'qty' => (float) $builtQty,
                                    'unit_price_paise' => (int) $builtUnit,
                                ];
                            }
                            $reTax = app(OrderTaxCalculator::class)->calculate(
                                store: $store,
                                lines: $reTaxLines,
                                discountPaise: $commercialDiscount,
                                deliveryFeePaise: $fee,
                                packagingFeePaise: $packagingFee,
                                dispatchStore: $fulfillingStore,
                                addressSnapshot: is_array($addressData) ? $addressData : null,
                                buyerState: is_array($addressData) ? ($addressData['state_code'] ?? $addressData['state'] ?? null) : null,
                                buyerGstin: is_array($addressData) ? ($addressData['gstin'] ?? null) : null,
                            );
                            $finalTotal = max(0, $reTax['grand_total_paise'] - $loyaltyDiscount) + $resolvedTipPaise + $codFeePaise;
                            if ($hasTaxSnapshotCols) {
                                foreach ($reTax['lines'] as $reIdx => $reLine) {
                                    if (isset($insertedLineIds[$reIdx])) {
                                        DB::table('order_lines')
                                            ->where('id', $insertedLineIds[$reIdx])
                                            ->update([
                                                'gst_bps' => (int) ($reLine['gst_bps'] ?? 0),
                                                'cess_bps' => (int) ($reLine['cess_bps'] ?? 0),
                                                'hsn_snapshot' => $reLine['hsn'] !== null
                                                    ? mb_substr((string) $reLine['hsn'], 0, 32)
                                                    : null,
                                                'updated_at' => now(),
                                            ]);
                                    }
                                }
                            }
                            $snapshotArray['cgst_paise'] = $reTax['cgst_paise'];
                            $snapshotArray['sgst_paise'] = $reTax['sgst_paise'];
                            $snapshotArray['igst_paise'] = $reTax['igst_paise'];
                            $snapshotArray['cess_paise'] = $reTax['cess_paise'];
                            $snapshotArray['is_interstate'] = $reTax['is_interstate'];

                            if (is_array($routingDecisionLog)) {
                                $routingDecisionLog['race_failover_from'] ??= [];
                                $routingDecisionLog['race_failover_from'][] = [
                                    'store_id' => (string) $failedStore->id,
                                    'store_name' => (string) $failedStore->name,
                                    'reason' => 'concurrency_stock_race',
                                    'at' => now()->toIso8601String(),
                                ];
                                $newWinnerDist = null;
                                if (is_array($routingDecisionLog['candidates'] ?? null)) {
                                    foreach ($routingDecisionLog['candidates'] as &$cEntry) {
                                        if (($cEntry['id'] ?? null) === (string) $failedStore->id) {
                                            $cEntry['status'] = 'skipped';
                                            $cEntry['skip_reason'] = 'concurrency_stock_race';
                                        } elseif (($cEntry['id'] ?? null) === (string) $fulfillingStore->id) {
                                            $cEntry['status'] = 'selected';
                                            $cEntry['skip_reason'] = null;
                                            $newWinnerDist = $cEntry['distance_km'] ?? null;
                                        }
                                    }
                                    unset($cEntry);
                                }
                                $routingDecisionLog['winner_id'] = (string) $fulfillingStore->id;
                                $routingDecisionLog['winner_name'] = (string) $fulfillingStore->name;
                                $routingDecisionLog['winner_role'] = app(FulfillmentRouter::class)->normalizeRole($fulfillingStore);
                                $routingDecisionLog['winner_distance_km'] = $newWinnerDist;
                            }

                            $failoverUpdate = [
                                'allocated_store_id' => $fulfillingStore->id,
                                'total_paise' => $finalTotal,
                                'address_snapshot' => json_encode($snapshotArray),
                                'updated_at' => now(),
                            ];
                            if (Schema::hasColumn('orders', 'routing_decision_log') && $routingDecisionLog !== null) {
                                $failoverUpdate['routing_decision_log'] = json_encode($routingDecisionLog);
                            }
                            DB::table('orders')->where('id', $orderId)->update($failoverUpdate);
                            $created = DB::table('orders')->where('id', $orderId)->first();
                        }
                    }
                }
            }

            // Record promotion redemptions
            if ($appliedPromotions !== []) {
                $promoEngine->recordRedemptions(
                    $appliedPromotions,
                    (string) $store->tenant_id,
                    $authenticatedCustomerId,
                    (string) $orderId,
                    null,
                );
            }

            // Pack 3 + M4 #5/#6: Atomically redeem gift_card_code if provided on storefront checkout
            $giftCardRedeemedPaise = 0;
            $isFullyPaidByGiftCard = false;
            $giftCardCodeIn = is_array($addressData) ? trim((string) ($addressData['gift_card_code'] ?? '')) : '';
            $giftCardPinIn = is_array($addressData) ? (isset($addressData['gift_card_pin']) ? trim((string) $addressData['gift_card_pin']) : null) : null;
            if ($giftCardCodeIn !== '' && ! BusinessFeatures::isEnabledForTenant((string) $store->tenant_id, 'online_store.gift_cards')) {
                throw new RuntimeException('feature.disabled:gift_cards');
            }
            if ($giftCardCodeIn !== '' && $finalTotal > 0 && Schema::hasTable('gift_cards')) {
                if (! TenantSettings::flag((string) $store->tenant_id, 'gift_voucher_enabled')) {
                    throw new RuntimeException('gift_card.disabled');
                }
                $gcRedeem = app(GiftCardService::class)->redeem(
                    (string) $store->tenant_id,
                    $giftCardCodeIn,
                    $finalTotal,
                    [
                        'order_id' => $orderId,
                        'store_id' => (string) $store->id,
                        'note' => "Online checkout order #{$orderNumber}",
                    ],
                    $giftCardPinIn,
                    allowPartial: true,
                );
                $giftCardRedeemedPaise = (int) $gcRedeem['redeemed_paise'];
                $snapshotArray['gift_card_code'] = $gcRedeem['code'];
                $snapshotArray['gift_card_redeemed_paise'] = $giftCardRedeemedPaise;
                $gcOrderUpdate = [
                    'address_snapshot' => json_encode($snapshotArray),
                    'updated_at' => now(),
                ];
                if (Schema::hasColumn('orders', 'gift_card_discount_paise')) {
                    $gcOrderUpdate['gift_card_discount_paise'] = $giftCardRedeemedPaise;
                }
                $previousStatusBeforeGc = (string) ($orderInsert['status'] ?? 'awaiting_payment');
                $gcNextStatus = null;
                if ($giftCardRedeemedPaise >= $finalTotal) {
                    $isFullyPaidByGiftCard = true;
                    $gcNextStatus = $this->openingStatus($store, false, $addressData, true);
                    $gcOrderUpdate['payment_status'] = 'captured';
                    if (Schema::hasColumn('orders', 'payment_expires_at')) {
                        $gcOrderUpdate['payment_expires_at'] = null;
                    }
                    $gcOrderUpdate['status'] = $gcNextStatus;
                }
                DB::table('orders')->where('id', $orderId)->update($gcOrderUpdate);
                if ($isFullyPaidByGiftCard && $gcNextStatus !== null) {
                    if ($isSplitOrder && Schema::hasTable('order_fulfillments')) {
                        DB::table('order_fulfillments')
                            ->where('order_id', $orderId)
                            ->update([
                                'status' => $gcNextStatus,
                                'updated_at' => now(),
                            ]);
                    }
                    if ($gcNextStatus !== $previousStatusBeforeGc) {
                        $this->event(
                            $orderId,
                            $previousStatusBeforeGc,
                            $gcNextStatus,
                            null,
                            $gcNextStatus === 'accepted'
                                ? '100% Gift card payment captured — auto-confirmed'
                                : '100% Gift card payment captured — awaiting store confirmation',
                        );
                    }
                }
                if ($isFullyPaidByGiftCard && $appliedCouponId !== null && Schema::hasTable('coupon_redemptions')) {
                    DB::table('coupon_redemptions')
                        ->where('order_id', $orderId)
                        ->where('status', 'reserved')
                        ->update(['status' => 'applied', 'updated_at' => now()]);
                }
                $created = DB::table('orders')->where('id', $orderId)->first();
            }

            if (
                ($isFullyPaidByGiftCard || $isZeroTotalPrepaid)
                && $created
                && (string) $created->status === 'accepted'
                && empty($created->sale_id)
                && DB::table('invoice_series')->where('store_id', $store->id)->exists()
            ) {
                $this->invoices->create($created);
                $created = DB::table('orders')->where('id', $orderId)->first();
            }

            $isAwaitingPayment = $needsGatewayPayment && ! $isFullyPaidByGiftCard;
            $isOfflinePostpaid = in_array($resolvedPaymentMethod, ['cod', 'pay_at_store'], true) && ! $isFullyPaidByGiftCard;
            $creditEarnNow = ! $isAwaitingPayment && ! $isOfflinePostpaid;

            // CRIT-23: Redeem held loyalty immediately (refunded atomically on payment failure/cancel),
            // defer EARNING loyalty for prepaid orders until payment capture AND for COD/offline orders strictly until delivered + paid!
            $this->applyLoyalty($store, $name, $phone, $orderId, $finalTotal, $loyaltyProgram, $loyaltyCustomerId, $redeemPoints, $creditEarnNow, $commercialDiscount > 0);

            if (! $isAwaitingPayment) {
                app(MarketingDispatchService::class)->attributeOrder(
                    (string) $store->tenant_id,
                    $orderId,
                    $phone,
                    $appliedCouponCode,
                    $finalTotal,
                );
            }

            if (! $isAwaitingPayment) {
                $etaPart = ! empty($deliveryPromise['estimated_delivery_label'])
                    ? ' '.$deliveryPromise['estimated_delivery_label'].'.'
                    : '';
                $smsTenantId = (string) $store->tenant_id;
                $smsStoreId = (string) $store->id;
                $smsStoreName = (string) $store->name;
                $smsPhone = (string) $phone;
                $notifyCreated = $created ? clone $created : null;
                $notifyAddress = array_merge($addressData ?? [], ['estimated_delivery_label' => $deliveryPromise['estimated_delivery_label']]);

                // F-31: Defer outbound SMS & FCM/Email notifications strictly until AFTER DB commit
                DB::afterCommit(static function () use (
                    $smsTenantId,
                    $smsStoreId,
                    $smsStoreName,
                    $smsPhone,
                    $orderNumber,
                    $etaPart,
                    $orderId,
                    $notifyCreated,
                    $isSplitOrder,
                    $store,
                    $built,
                    $notifyAddress,
                    $resolvedPaymentMethod
                ): void {
                    try {
                        app(TenantNotificationService::class)->sendSms(
                            $smsTenantId,
                            $smsPhone,
                            'Your order '.$orderNumber.' at '.$smsStoreName.' is placed.'.$etaPart,
                            [
                                'store_id' => $smsStoreId,
                                'event_key' => 'order.placed',
                                'reference_id' => $orderId,
                            ],
                        );
                    } catch (\Throwable) {
                    }
                    if ($notifyCreated && ! $isSplitOrder) {
                        try {
                            app(StoreOrderNotifier::class)->onOrderPlaced(
                                $store,
                                $notifyCreated,
                                $built,
                                $notifyAddress,
                                $resolvedPaymentMethod
                            );
                        } catch (\Throwable) {
                        }
                    }
                });
                try {
                    DispatchIntegrationNotificationsJob::dispatchFor((string) $store->id, 'order_placed', [
                        'number' => $orderNumber,
                        'total_paise' => $finalTotal,
                        'customer' => $name,
                        'phone' => $phone,
                        'estimated_delivery_label' => $deliveryPromise['estimated_delivery_label'],
                    ]);
                    if ($isSplitOrder && $preparedLegs !== []) {
                        foreach ($preparedLegs as $legSpec) {
                            $legSkus = [];
                            foreach ($legSpec['remapped_built'] as [$item]) {
                                if (! empty($item->sku)) {
                                    $legSkus[] = (string) $item->sku;
                                }
                            }
                            PushExternalStockJob::dispatchFor((string) $legSpec['store_id'], $legSkus);
                        }
                    } else {
                        $skus = [];
                        foreach ($built as [$item]) {
                            if (! empty($item->sku)) {
                                $skus[] = (string) $item->sku;
                            }
                        }
                        PushExternalStockJob::dispatchFor((string) $fulfillingStore->id, $skus);
                    }
                } catch (\Throwable) {
                }
            }

            return [
                'order' => $this->present($created),
                'created_order' => $created,
                'dispatch_store' => $fulfillingStore,
                'is_split_order' => $isSplitOrder,
                'prepared_legs' => $preparedLegs,
                'built' => $built,
                'delivery_promise' => $deliveryPromise,
                'resolved_payment_method' => $resolvedPaymentMethod,
                'is_prepaid' => $isAwaitingPayment,
            ];
        });

        $source = (string) ($addressData['order_source'] ?? 'online');
        $dispatchStore = $placed['dispatch_store'] ?? $store;
        $orderPayload = $placed['order'];
        $isSplitOrderPlaced = ! empty($placed['is_split_order']) && ! empty($placed['prepared_legs']);

        // After commit: notify EACH leg's store/warehouse for split orders
        if ($isSplitOrderPlaced && empty($placed['is_prepaid']) && ! empty($placed['created_order'])) {
            $createdOrder = $placed['created_order'];
            $notifAddrBase = array_merge($addressData ?? [], [
                'estimated_delivery_label' => $placed['delivery_promise']['estimated_delivery_label'] ?? null,
            ]);
            foreach ($placed['prepared_legs'] as $legSpec) {
                try {
                    /** @var Store $legStore */
                    $legStore = $legSpec['store'];
                    if ((int) $legSpec['leg_index'] === 1) {
                        app(StoreOrderNotifier::class)->onOrderPlaced(
                            $store,
                            $createdOrder,
                            $placed['built'],
                            $notifAddrBase,
                            (string) $placed['resolved_payment_method'],
                        );
                    } else {
                        $legOrderView = clone $createdOrder;
                        $legOrderView->allocated_store_id = $legStore->id;
                        $legOrderView->number = (string) $legSpec['fulfillment_number'];
                        $legOrderView->total_paise = (int) $legSpec['total_paise'];
                        $legAddr = $notifAddrBase;
                        unset($legAddr['email']);
                        app(StoreOrderNotifier::class)->onOrderPlaced(
                            $legStore,
                            $legOrderView,
                            $legSpec['remapped_built'],
                            $legAddr,
                            (string) $placed['resolved_payment_method'],
                        );
                    }
                } catch (\Throwable) {
                }
            }
        }

        if ($source !== 'kiosk' && empty($placed['is_prepaid'])) {
            if ($isSplitOrderPlaced) {
                $this->dispatchSplitOrderPrints(
                    originStore: $store,
                    orderId: (string) $orderPayload['id'],
                    preparedLegs: $placed['prepared_legs'],
                );
                $orderPayload['fulfillments'] = $this->presentFulfillments((string) $orderPayload['id'], true);
            } else {
                try {
                    if ((string) $dispatchStore->tenant_id !== (string) $store->tenant_id) {
                        app(TenantContext::class)->actingAsTenant((string) $dispatchStore->tenant_id, function () use ($dispatchStore, $store, $orderPayload): void {
                            app(ReceiptDispatch::class)->forOrder(
                                $dispatchStore,
                                (string) $orderPayload['id'],
                                'online',
                                brandStore: $store
                            );
                        });
                    } else {
                        app(ReceiptDispatch::class)->forOrder(
                            $dispatchStore,
                            (string) $orderPayload['id'],
                            'online',
                            brandStore: $store
                        );
                    }
                } catch (\Throwable $e) {
                    Log::warning('PlaceOrder print dispatch failed', [
                        'order_id' => $orderPayload['id'] ?? null,
                        'store_id' => $store->id,
                        'dispatch_store_id' => $dispatchStore->id,
                        'error' => $e->getMessage(),
                    ]);
                }
            }
        }

        return $orderPayload;
    }

    /**
     * Atomically lock and reserve each split-order leg's items against that leg's store stock_balances.
     * Locks rows deterministically by (store_id, store_item_id) ascending to prevent AB/BA deadlocks.
     *
     * @param  list<array<string, mixed>>  $preparedLegs
     */
    private function reserveSplitOrderLegs(string $tenantId, string $orderId, array $preparedLegs): void
    {
        $comboStock = app(ComboStockService::class);
        /** @var array<string, array{store_id: string, store_item_id: string, qty: float, combo_label?: string}> $demands */
        $demands = [];
        foreach ($preparedLegs as $legSpec) {
            $legStoreId = (string) $legSpec['store_id'];
            foreach ($legSpec['remapped_built'] as [$item, $qty]) {
                if ($comboStock->isCombo($item)) {
                    $components = $comboStock->resolveComponents($item, $legStoreId);
                    foreach ($components as $comp) {
                        $compItem = $comp['item'];
                        $compDetails = is_array($compItem->details) ? $compItem->details : [];
                        $compAlways = (($compItem->track_stock ?? true) === false)
                            || ! empty($compDetails['always_in_stock'])
                            || in_array(strtolower((string) ($compDetails['type'] ?? '')), ['service', 'service product'], true);
                        if ($compAlways) {
                            continue;
                        }
                        $cid = (string) $compItem->id;
                        $key = "{$legStoreId}:{$cid}";
                        if (! isset($demands[$key])) {
                            $demands[$key] = [
                                'store_id' => $legStoreId,
                                'store_item_id' => $cid,
                                'qty' => 0.0,
                                'combo_label' => trim((string) ($compItem->name_override ?: $compItem->sku)).' ('.$compItem->sku.')',
                            ];
                        }
                        $demands[$key]['qty'] += ((float) $qty) * $comp['qty_per_combo'];
                    }

                    continue;
                }
                $itemId = (string) $item->id;
                $details = is_array($item->details) ? $item->details : [];
                $alwaysInStock = (($item->track_stock ?? true) === false)
                    || ! empty($details['always_in_stock'])
                    || in_array(strtolower((string) ($details['type'] ?? '')), ['service', 'service product'], true);
                if ($alwaysInStock) {
                    continue;
                }
                $key = "{$legStoreId}:{$itemId}";
                if (! isset($demands[$key])) {
                    $demands[$key] = [
                        'store_id' => $legStoreId,
                        'store_item_id' => $itemId,
                        'qty' => 0.0,
                    ];
                }
                $demands[$key]['qty'] += (float) $qty;
            }
        }

        if ($demands === []) {
            return;
        }

        ksort($demands);

        /** @var array<string, object> $lockedBalances */
        $lockedBalances = [];
        foreach ($demands as $key => $demand) {
            $balance = DB::table('stock_balances')
                ->where('store_id', $demand['store_id'])
                ->where('store_item_id', $demand['store_item_id'])
                ->lockForUpdate()
                ->first();

            $onHand = $balance ? (float) $balance->on_hand : 0.0;
            $reserved = $balance ? (float) $balance->reserved : 0.0;
            if (! $balance || $onHand - $reserved + 0.0001 < $demand['qty']) {
                if (! empty($demand['combo_label'])) {
                    $avail = max(0.0, $onHand - $reserved);
                    throw new RuntimeException(
                        "stock.insufficient:Insufficient stock for combo component {$demand['combo_label']}: need {$demand['qty']}, available {$avail}."
                    );
                }
                throw new RuntimeException('conflict.insufficient_stock');
            }
            $lockedBalances[$key] = $balance;
        }

        foreach ($demands as $key => $demand) {
            $balance = $lockedBalances[$key];
            DB::table('stock_balances')->where('id', $balance->id)->update([
                'reserved' => (float) $balance->reserved + $demand['qty'],
                'updated_at' => now(),
            ]);
            DB::table('stock_reservations')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'store_id' => $demand['store_id'],
                'store_item_id' => $demand['store_item_id'],
                'order_id' => $orderId,
                'qty' => $demand['qty'],
                'status' => 'reserved',
                'reserved_at' => now(),
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
    }

    /**
     * Enqueue auto-print jobs for each split-order leg:
     *  - Leg 1: Customer Receipt + Packing Slip (`copyMode = 'all'`)
     *  - Leg 2+: Packing Slip only (`copyMode = 'store_copy'`)
     *
     * @param  list<array<string, mixed>>  $preparedLegs
     */
    private function dispatchSplitOrderPrints(Store $originStore, string $orderId, array $preparedLegs): void
    {
        $leg1StoreId = (string) ($preparedLegs[0]['store_id'] ?? $originStore->id);

        foreach ($preparedLegs as $legSpec) {
            /** @var Store $legStore */
            $legStore = $legSpec['store'];
            $legIdx = (int) $legSpec['leg_index'];
            $fulfillmentId = (string) $legSpec['fulfillment_id'];
            $fulfillmentNumber = (string) ($legSpec['fulfillment_number'] ?? $orderId);
            $stampText = "SPLIT PACKING SLIP · {$fulfillmentNumber}";

            try {
                if ($legIdx === 1) {
                    $jobs = app(ReceiptDispatch::class)->forOrderCopy(
                        store: $legStore,
                        orderId: $orderId,
                        channel: 'online',
                        copyMode: 'all',
                        force: false,
                        departmentId: null,
                        brandStore: $originStore,
                        trigger: 'order_placed',
                        handoverOptions: ['stamp_text' => $stampText],
                    );
                    if ($jobs !== [] && Schema::hasTable('order_fulfillments')) {
                        DB::table('order_fulfillments')
                            ->where('id', $fulfillmentId)
                            ->update(['printed_at' => now(), 'updated_at' => now()]);
                    }
                } else {
                    $jobs = DB::transaction(function () use ($orderId, $legStore, $leg1StoreId, $originStore, $stampText): array {
                        DB::table('orders')->where('id', $orderId)->lockForUpdate()->first();
                        DB::table('orders')->where('id', $orderId)->update(['allocated_store_id' => $legStore->id]);
                        try {
                            return app(ReceiptDispatch::class)->forOrderCopy(
                                store: $legStore,
                                orderId: $orderId,
                                channel: 'online',
                                copyMode: 'store_copy',
                                force: false,
                                departmentId: null,
                                brandStore: $originStore,
                                trigger: 'order_placed',
                                handoverOptions: ['stamp_text' => $stampText],
                            );
                        } finally {
                            DB::table('orders')->where('id', $orderId)->update(['allocated_store_id' => $leg1StoreId]);
                        }
                    });
                    if ($jobs !== [] && Schema::hasTable('order_fulfillments')) {
                        DB::table('order_fulfillments')
                            ->where('id', $fulfillmentId)
                            ->update(['printed_at' => now(), 'updated_at' => now()]);
                    }
                }
            } catch (\Throwable $e) {
                Log::warning('PlaceOrder split-leg print dispatch failed', [
                    'order_id' => $orderId,
                    'fulfillment_id' => $fulfillmentId,
                    'leg_index' => $legIdx,
                    'store_id' => $legStore->id,
                    'error' => $e->getMessage(),
                ]);
            }
        }
    }

    /**
     * Remap origin-store built lines to the selected fulfilling location's StoreItem rows.
     *
     * @param  array<int, array{0: StoreItem, 1: float, 2: int, 3: string}>  $originBuilt
     * @return array<int, array{0: StoreItem, 1: float, 2: int, 3: string}>
     */
    private function remapBuiltForStore(Store $originStore, Store $targetStore, array $originBuilt): array
    {
        if ((string) $targetStore->id === (string) $originStore->id) {
            return $originBuilt;
        }

        $remapped = [];
        foreach ($originBuilt as [$item, $qty, $unit, $itemName]) {
            $whItem = $this->resolveOrCloneItemForStore($targetStore, $item, $unit);
            if ((int) ($item->cess_bps ?? 0) > 0 && (int) ($whItem->cess_bps ?? 0) === 0 && Schema::hasColumn('store_items', 'cess_bps')) {
                DB::table('store_items')->where('id', $whItem->id)->update(['cess_bps' => (int) $item->cess_bps]);
                $whItem->cess_bps = (int) $item->cess_bps;
            }
            $remapped[] = [$whItem, $qty, $unit, $itemName];
        }

        return $remapped;
    }

    private function resolveOrCloneItemForStore(Store $targetStore, StoreItem $source, int $unitPricePaise): StoreItem
    {
        return app(FulfillmentWarehouseResolver::class)
            ->ensureItemAndPriceInStore($targetStore, $source, $unitPricePaise);
    }

    /**
     * @return array<string, mixed>
     */
    private function openingStatus(Store $store, bool $isPrepaid, ?array $addressData, bool $isPaidImmediately = false): string
    {
        if ($isPrepaid && ! $isPaidImmediately) {
            return 'awaiting_payment';
        }
        $source = is_array($addressData) ? (string) ($addressData['order_source'] ?? '') : '';
        if ($source === 'kiosk') {
            return 'accepted';
        }

        // Q1 Option B: When orderAutoConfirm is ON, BOTH Prepaid (after capture / 100% GC / ₹0)
        // AND COD / pay_at_store online orders open directly as 'accepted'.
        if (($store->settings['online_store']['basics']['orderAutoConfirm'] ?? false) === true) {
            return 'accepted';
        }

        return 'placed';
    }

    public function transition(string $tenantId, string $orderId, string $to, ?string $actorId, ?string $otp = null, ?string $reason = null, bool $requireOtp = true): array
    {
        // DB-29: Never run global releaseExpired() synchronously on order transitions;
        // scheduled `stock:release-reservations` handles expired holds using SKIP LOCKED.

        // F-11: Delegate ALL 'cancelled', 'rejected', and 'expired' transitions through CancelUnpaidOrderAction / CancelOrderOrSale
        // so prepaid/gift-card refunds, loyalty reversals, coupon release, and stock restock ALWAYS execute consistently!
        if ($to === 'expired') {
            $preOrder = DB::table('orders')->where('id', $orderId)->where('tenant_id', $tenantId)->first();
            if (! $preOrder) {
                throw new RuntimeException('resource.not_found');
            }
            if ((string) $preOrder->status !== 'awaiting_payment' || in_array((string) ($preOrder->payment_status ?? ''), ['captured', 'paid'], true)) {
                throw new RuntimeException('conflict.transition');
            }
            app(CancelUnpaidOrderAction::class)->execute(
                $orderId,
                ($reason !== null && trim($reason) !== '') ? trim($reason) : 'Payment session expired',
                'payment_expired',
                true,
            );
            $freshOrder = DB::table('orders')->where('id', $orderId)->first();
            $this->publishOrderRealtimeUpdate($tenantId, $freshOrder ?? $preOrder, 'expired');

            return $this->present($freshOrder ?? $preOrder);
        }

        if (in_array($to, ['cancelled', 'rejected'], true)) {
            $preOrder = DB::table('orders')->where('id', $orderId)->where('tenant_id', $tenantId)->first();
            if (! $preOrder) {
                throw new RuntimeException('resource.not_found');
            }
            if (! in_array($to, self::EDGES[$preOrder->status] ?? [], true)) {
                throw new RuntimeException('conflict.transition');
            }
            $cancelRes = app(CancelOrderOrSale::class)->handle($tenantId, $orderId, $actorId, [
                'target_status' => $to,
                'reason' => ($reason !== null && trim($reason) !== '')
                    ? trim($reason)
                    : ($to === 'rejected' ? 'Rejected by store' : 'Cancelled'),
                'refund' => true,
            ]);
            $freshOrder = DB::table('orders')->where('id', $orderId)->first();
            $this->publishOrderRealtimeUpdate($tenantId, $freshOrder ?? $preOrder, $to);

            return array_merge(
                $this->present($freshOrder ?? $preOrder),
                [
                    'refund_status' => $cancelRes['refund_status'] ?? ($freshOrder->refund_status ?? 'none'),
                    'refunded_paise' => (int) ($cancelRes['refunded_paise'] ?? ($freshOrder->refunded_paise ?? 0)),
                    'refund_reference' => $cancelRes['refund_reference'] ?? null,
                    'refund_error' => $cancelRes['refund_error'] ?? null,
                ],
            );
        }

        // DB-20: Validate & increment deliveries.otp_attempts BEFORE entering DB::transaction()
        // so failed OTP guesses persist even when the transition throws and rolls back!
        if ($to === 'delivered' && $requireOtp) {
            $preOrder = DB::table('orders')->where('id', $orderId)->where('tenant_id', $tenantId)->first();
            if ($preOrder && in_array($to, self::EDGES[$preOrder->status] ?? [], true)) {
                $preStore = Store::query()->withoutGlobalScopes()->find($preOrder->store_id);
                if (OrderDeliveryPolicy::orderRequiresDeliveryOtp($preStore, $preOrder)) {
                    $this->checkOtp($preOrder->id, (string) $otp, persistFailure: true);
                }
            }
        }

        $txResult = DB::transaction(function () use ($tenantId, $orderId, $to, $actorId, $otp, $reason, $requireOtp) {
            $order = DB::table('orders')->where('id', $orderId)->where('tenant_id', $tenantId)->lockForUpdate()->first();
            if (! $order) {
                throw new RuntimeException('resource.not_found');
            }

            // CRIT-12: NEVER allow leaving awaiting_payment into any fulfillment state without captured payment!
            if ((string) $order->status === 'awaiting_payment' && ! in_array((string) ($order->payment_status ?? ''), ['captured', 'paid'], true)) {
                throw new RuntimeException('conflict.unpaid_order');
            }

            $allowed = self::EDGES[$order->status] ?? [];
            if (! in_array($to, $allowed, true)) {
                throw new RuntimeException('conflict.transition');
            }
            if ($order->fulfillment === 'pickup' && in_array($to, ['partner_assigned', 'out_for_delivery', 'arrived', 'delivered', 'delivery_failed'], true)) {
                throw new RuntimeException('conflict.transition');
            }
            if ($order->fulfillment === 'delivery' && in_array($to, ['ready_for_pickup', 'picked_up'], true)) {
                throw new RuntimeException('conflict.transition');
            }
            // CRIT-11: Skip stock reservation when the order is already invoiced (sale_id set).
            if (empty($order->sale_id) && ($to === 'accepted' || ($to === 'packing' && in_array($order->status, ['placed', 'accepted'], true)))) {
                $this->reservations->reserve($order);
            }
            if ($to === 'delivered' && $requireOtp) {
                $storeForOtp = Store::query()->withoutGlobalScopes()->find($order->store_id);
                if (OrderDeliveryPolicy::orderRequiresDeliveryOtp($storeForOtp, $order)) {
                    $this->checkOtp($order->id, (string) $otp, persistFailure: false);
                }
            }

            $isRecallFromDispatch = ((string) $order->status === 'out_for_delivery' && $to === 'ready');
            $isRequeueToReady = ($to === 'ready' && in_array((string) $order->status, ['partner_assigned', 'out_for_delivery', 'delivery_failed'], true));
            $packingStatus = $order->packing_status ?? 'new';
            $deliveryStatus = $order->delivery_status ?? ($order->fulfillment === 'delivery' ? 'unassigned' : 'not_applicable');
            $orderUpdates = [
                'status' => $to,
                'updated_at' => now(),
            ];

            if ($to === 'accepted') {
                $packingStatus = 'new';
            } elseif ($to === 'packing') {
                $packingStatus = 'packing';
            } elseif ($to === 'ready') {
                $packingStatus = 'ready';
                if ($isRequeueToReady) {
                    // Clear stale driver assignment & reset delivery_status when returning order to Ready queue
                    $deliveryStatus = 'unassigned';
                    if (Schema::hasColumn('orders', 'delivery_staff_id')) {
                        $orderUpdates['delivery_staff_id'] = null;
                    }
                    if (Schema::hasColumn('orders', 'delivery_staff_name')) {
                        $orderUpdates['delivery_staff_name'] = null;
                    }
                    if (Schema::hasColumn('orders', 'delivery_staff_phone')) {
                        $orderUpdates['delivery_staff_phone'] = null;
                    }
                }
            } elseif ($to === 'ready_for_pickup') {
                $packingStatus = 'ready';
            } elseif ($to === 'partner_assigned') {
                $deliveryStatus = 'assigned';
            } elseif ($to === 'out_for_delivery') {
                $deliveryStatus = 'out_for_delivery';
                $packingStatus = 'collected';
            } elseif ($to === 'arrived') {
                $deliveryStatus = 'arrived';
            } elseif ($to === 'delivery_failed') {
                $deliveryStatus = 'failed';
            } elseif ($to === 'delivered') {
                $deliveryStatus = 'delivered';
                $packingStatus = 'collected';
                $orderUpdates['payment_status'] = 'captured';
                if (Schema::hasColumn('orders', 'delivered_at') && empty($order->delivered_at)) {
                    $orderUpdates['delivered_at'] = now();
                }
            } elseif ($to === 'picked_up' || $to === 'completed') {
                $packingStatus = 'collected';
                if (in_array((string) ($order->payment_method ?? ''), ['cod', 'pay_at_store'], true)) {
                    $orderUpdates['payment_status'] = 'captured';
                }
                if (Schema::hasColumn('orders', 'delivered_at') && empty($order->delivered_at)) {
                    $orderUpdates['delivered_at'] = now();
                }
            }

            $orderUpdates['packing_status'] = $packingStatus;
            $orderUpdates['delivery_status'] = $deliveryStatus;

            DB::table('orders')->where('id', $order->id)->update($orderUpdates);

            // F-58: Keep order_fulfillments.status synchronized on split-order leg transitions
            if (Schema::hasTable('order_fulfillments')) {
                $legStatus = match ($to) {
                    'accepted' => 'accepted',
                    'packing' => 'packing',
                    'ready', 'ready_for_pickup' => 'ready',
                    'partner_assigned' => 'partner_assigned',
                    'out_for_delivery', 'arrived' => 'dispatched',
                    'delivered', 'picked_up', 'completed' => 'completed',
                    default => null,
                };
                if ($legStatus !== null) {
                    DB::table('order_fulfillments')
                        ->where('order_id', $order->id)
                        ->whereNotIn('status', ['cancelled', 'rejected', 'completed'])
                        ->update([
                            'status' => $legStatus,
                            'updated_at' => now(),
                        ]);
                }
            }

            $cleanReason = ($reason !== null && trim($reason) !== '') ? trim($reason) : null;
            $eventNote = $isRecallFromDispatch
                ? ('Order recalled to ready'.($cleanReason ? ": {$cleanReason}" : ''))
                : ($to === 'delivery_failed' ? ($cleanReason ?? 'Delivery attempt failed') : $cleanReason);
            $this->event($order->id, $order->status, $to, $actorId, $eventNote);

            if ($isRequeueToReady) {
                Cache::forget("delivery_otp:{$order->id}");
                if (Schema::hasTable('deliveries')) {
                    $recallDelUpdate = [
                        'status' => 'unassigned',
                        'otp_hash' => '',
                        'otp_attempts' => 0,
                        'updated_at' => now(),
                    ];
                    if (Schema::hasColumn('deliveries', 'otp_encrypted')) {
                        $recallDelUpdate['otp_encrypted'] = null;
                    }
                    DB::table('deliveries')->where('order_id', $order->id)->update($recallDelUpdate);
                }
                if ($isRecallFromDispatch) {
                    AuditLog::write($tenantId, $actorId, 'order.recalled', (string) $order->id, [
                        'from' => 'out_for_delivery',
                        'to' => 'ready',
                        'previous_driver_id' => $order->delivery_staff_id ?? null,
                        'reason' => $cleanReason,
                    ]);
                }
            }

            AuditLog::write($tenantId, $actorId, 'order.status_changed', (string) $order->id, [
                'order_number' => (string) ($order->number ?? ''),
                'from_status' => (string) $order->status,
                'to_status' => $to,
                'delivery_status' => $deliveryStatus,
                'reason' => $cleanReason,
            ]);

            $oneTimeCode = null;
            if ($to === 'out_for_delivery') {
                $oneTimeCode = str_pad((string) random_int(0, 999999), 6, '0', STR_PAD_LEFT);
                $encryptedOtp = Crypt::encryptString($oneTimeCode);
                Cache::put("delivery_otp:{$order->id}", $encryptedOtp, now()->addDays(14));
                $existingDelivery = DB::table('deliveries')->where('order_id', $order->id)->first();
                if ($existingDelivery) {
                    $delUpdate = [
                        'otp_hash' => hash_hmac('sha256', $oneTimeCode, (string) config('app.key')),
                        'otp_attempts' => 0,
                        'status' => 'out_for_delivery',
                        'updated_at' => now(),
                    ];
                    if (Schema::hasColumn('deliveries', 'otp_encrypted')) {
                        $delUpdate['otp_encrypted'] = $encryptedOtp;
                    }
                    DB::table('deliveries')->where('order_id', $order->id)->update($delUpdate);
                } else {
                    $delInsert = [
                        'id' => (string) Str::uuid7(),
                        'tenant_id' => $tenantId,
                        'order_id' => $order->id,
                        'otp_hash' => hash_hmac('sha256', $oneTimeCode, (string) config('app.key')),
                        'otp_attempts' => 0,
                        'status' => 'out_for_delivery',
                        'created_at' => now(),
                        'updated_at' => now(),
                    ];
                    if (Schema::hasColumn('deliveries', 'otp_encrypted')) {
                        $delInsert['otp_encrypted'] = $encryptedOtp;
                    }
                    DB::table('deliveries')->insert($delInsert);
                }
            } elseif ($to === 'partner_assigned') {
                DB::table('deliveries')->where('order_id', $order->id)->update(['status' => 'assigned', 'updated_at' => now()]);
            } elseif ($to === 'arrived') {
                DB::table('deliveries')->where('order_id', $order->id)->update(['status' => 'arrived', 'updated_at' => now()]);
            } elseif ($to === 'delivery_failed') {
                if (Schema::hasTable('deliveries')) {
                    $failUpdate = [
                        'status' => 'failed',
                        'updated_at' => now(),
                    ];
                    if ($cleanReason !== null && Schema::hasColumn('deliveries', 'proof_note')) {
                        $failUpdate['proof_note'] = mb_substr($cleanReason, 0, 250);
                    }
                    $existingDelivery = DB::table('deliveries')->where('order_id', $order->id)->first();
                    if ($existingDelivery) {
                        DB::table('deliveries')->where('order_id', $order->id)->update($failUpdate);
                    } else {
                        DB::table('deliveries')->insert(array_merge([
                            'id' => (string) Str::uuid7(),
                            'tenant_id' => $tenantId,
                            'order_id' => $order->id,
                            'otp_hash' => '',
                            'otp_attempts' => 0,
                            'created_at' => now(),
                        ], $failUpdate));
                    }
                }
            } elseif ($to === 'delivered') {
                DB::table('deliveries')->where('order_id', $order->id)->update(['status' => 'delivered', 'updated_at' => now()]);
            }

            $freshOrder = DB::table('orders')->where('id', $order->id)->first();
            $isFulfilledTerminal = in_array($to, ['delivered', 'picked_up'], true);
            $isPaidNow = $freshOrder && in_array((string) ($freshOrder->payment_status ?? ''), ['captured', 'paid'], true);
            if ($freshOrder && empty($freshOrder->sale_id) && ($this->invoices->applies($freshOrder, $to) || ($isFulfilledTerminal && $isPaidNow))) {
                if (DB::table('invoice_series')->where('store_id', $freshOrder->store_id)->exists()) {
                    $this->invoices->create($freshOrder);
                    $freshOrder = DB::table('orders')->where('id', $order->id)->first();
                } elseif ($isFulfilledTerminal) {
                    // Ensure stock conversion/deduction still runs even if invoice_series is unconfigured
                    $this->reservations->convert($freshOrder);
                }
            }

            // CRIT-23: Award deferred COD / postpaid loyalty strictly upon delivery/pickup with captured payment (idempotent).
            if ($freshOrder && $isFulfilledTerminal && in_array((string) ($freshOrder->payment_status ?? ''), ['captured', 'paid'], true)) {
                $this->settleDeferredLoyaltyOnFulfillment($freshOrder);
            }

            return [
                'payload' => $this->present($freshOrder ?? $order),
                'order' => $freshOrder ?? $order,
                'one_time_code' => $oneTimeCode,
                'store_id' => (string) $order->store_id,
                'fulfillment' => (string) ($order->fulfillment ?? ''),
            ];
        });

        // F-31: Dispatch outbound OTP SMS, Email, and FCM Push strictly OUTSIDE DB::transaction() so locks are never held on HTTP I/O
        $payload = $txResult['payload'];
        $freshOrder = $txResult['order'];
        $oneTimeCode = $txResult['one_time_code'];

        if ($oneTimeCode !== null) {
            $otpSent = false;
            try {
                $smsResult = app(TenantNotificationService::class)->sendSms(
                    $tenantId,
                    (string) ($freshOrder->customer_phone ?? ''),
                    'Your delivery code for order '.$freshOrder->number.' is '.$oneTimeCode.'.',
                    [
                        'store_id' => $txResult['store_id'],
                        'event_key' => 'delivery.otp',
                        'reference_id' => (string) $freshOrder->id,
                    ],
                );
                $otpSent = ($smsResult['status'] ?? null) === 'sent';
            } catch (\Throwable) {
                $otpSent = false;
            }
            $payload['delivery_otp_sent'] = $otpSent;
        }

        try {
            $notifier = app(StoreOrderNotifier::class);
            $notifier->onStatusChanged(
                $tenantId,
                $freshOrder,
                $to,
                $oneTimeCode
            );
            if ($to === 'ready' && $txResult['fulfillment'] === 'delivery') {
                $storeModel = Store::query()->withoutGlobalScopes()->where('id', $txResult['store_id'])->where('tenant_id', $tenantId)->first();
                if ($storeModel) {
                    $notifier->notifyDriversOrderReady($storeModel, $freshOrder);
                }
            }
        } catch (\Throwable) {
            // Non-blocking notification dispatch
        }

        try {
            $this->publishOrderRealtimeUpdate($tenantId, $freshOrder, $to, $reason);
            if ($to === 'delivery_failed') {
                $cleanNote = ($reason !== null && trim($reason) !== '') ? trim($reason) : null;
                $driverLabel = ! empty($freshOrder->delivery_staff_name) ? "Driver {$freshOrder->delivery_staff_name}" : 'Delivery attempt';
                InAppNotificationService::dispatch(
                    tenantId: $tenantId,
                    category: 'delivery',
                    eventKey: 'delivery.failed',
                    title: "Delivery Failed: Order #{$freshOrder->number}",
                    body: "{$driverLabel} marked order #{$freshOrder->number} as failed".($cleanNote !== null ? ": {$cleanNote}" : '.'),
                    actionUrl: '/delivery-desk',
                    meta: [
                        'order_id' => (string) $freshOrder->id,
                        'order_number' => (string) $freshOrder->number,
                        'store_id' => (string) ($freshOrder->allocated_store_id ?: $freshOrder->store_id),
                        'reason' => $cleanNote,
                    ],
                    storeId: (string) ($freshOrder->allocated_store_id ?: $freshOrder->store_id),
                    audience: 'staff',
                );
            }
        } catch (\Throwable) {
        }

        return $payload;
    }

    private function publishOrderRealtimeUpdate(string $tenantId, object $order, string $toStatus, ?string $note = null): void
    {
        $storeId = (string) ($order->allocated_store_id ?: $order->store_id);
        $eventPayload = [
            'order_id' => (string) $order->id,
            'order_number' => (string) ($order->number ?? ''),
            'status' => (string) ($order->status ?? $toStatus),
            'delivery_status' => (string) ($order->delivery_status ?? ''),
            'packing_status' => (string) ($order->packing_status ?? ''),
            'payment_status' => (string) ($order->payment_status ?? ''),
            'store_id' => (string) ($order->store_id ?? $storeId),
            'allocated_store_id' => $order->allocated_store_id ?? null,
            'note' => $note !== null && trim($note) !== '' ? trim($note) : null,
        ];

        RealtimeBroker::publish($tenantId, 'order.updated', $eventPayload, storeId: $storeId, audience: 'staff');

        if (in_array($toStatus, ['partner_assigned', 'out_for_delivery', 'arrived', 'delivered', 'delivery_failed'], true)) {
            RealtimeBroker::publish($tenantId, 'delivery.updated', $eventPayload, storeId: $storeId, audience: 'staff');
        }

        $trackingToken = app(StorefrontCustomerAuthService::class)
            ->makeOrderTrackingToken((string) $order->id, $tenantId);
        RealtimeBroker::registerPublicOrderToken($trackingToken, (string) $order->id, $tenantId);
        RealtimeBroker::publishPublicOrder($trackingToken, 'order.updated', $eventPayload);
    }

    private function checkOtp(string $orderId, string $otp, bool $persistFailure = true): void
    {
        $delivery = DB::table('deliveries')->where('order_id', $orderId)->first();
        if (! $delivery || empty($delivery->otp_hash)) {
            throw new RuntimeException('conflict.transition');
        }
        if ((int) $delivery->otp_attempts >= 5) {
            throw new RuntimeException('auth.locked');
        }
        $hash = hash_hmac('sha256', $otp, (string) config('app.key'));
        if (! hash_equals((string) $delivery->otp_hash, $hash)) {
            if ($persistFailure) {
                // F-49: Atomic SQL increment to prevent concurrent OTP brute-force race
                DB::table('deliveries')
                    ->where('order_id', $orderId)
                    ->increment('otp_attempts', 1, ['updated_at' => now()]);
            }
            throw new RuntimeException('auth.invalid_code');
        }
    }

    /**
     * Validate and reserve a store coupon atomically under row lock.
     * NOTE (User Q5): `coupons.value` for `fixed` coupons stays in whole RUPEES (multiplied by 100 here for paise math).
     *
     * @param  list<array<string, mixed>>  $lines
     * @return array{coupon_id: ?string, coupon_code: ?string, discount_paise: int}
     */
    private function applyCoupon(string $tenantId, int $subtotal, ?string $code, ?string $customerId, string $phone, array $lines = []): array
    {
        $code = strtoupper(trim((string) $code));
        if ($code === '') {
            return ['coupon_id' => null, 'coupon_code' => null, 'discount_paise' => 0];
        }

        $coupon = DB::table('coupons')->where('tenant_id', $tenantId)->where('code', $code)->lockForUpdate()->first();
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
        if ($minOrderPaise > 0 && $subtotal < $minOrderPaise) {
            $minR = number_format($minOrderPaise / 100, 0);
            throw new RuntimeException("Minimum order of ₹{$minR} required for {$coupon->code}.");
        }

        $perCustomerLimit = isset($coupon->per_customer_limit) ? (int) $coupon->per_customer_limit : 0;
        if ($perCustomerLimit > 0 && Schema::hasTable('coupon_redemptions')) {
            $cleanPhone = substr(preg_replace('/\D+/', '', $phone) ?? '', -10);
            if ($customerId || strlen($cleanPhone) === 10) {
                $usedCount = DB::table('coupon_redemptions')
                    ->where('tenant_id', $tenantId)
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

        $off = app(PromotionEngineService::class)->evaluateLineAwareCouponDiscount($coupon, $subtotal, $lines);

        $updated = DB::table('coupons')
            ->where('id', $coupon->id)
            ->where(function ($q): void {
                $q->whereNull('max_redemptions')
                    ->orWhereColumn('redeemed_count', '<', 'max_redemptions');
            })
            ->update([
                'redeemed_count' => (int) $coupon->redeemed_count + 1,
                'updated_at' => now(),
            ]);
        if ($updated === 0) {
            throw new RuntimeException('That coupon has been used up.');
        }

        return [
            'coupon_id' => (string) $coupon->id,
            'coupon_code' => (string) $coupon->code,
            'discount_paise' => $off,
        ];
    }

    /**
     * @param  array<string, mixed>  $program
     */
    private function applyLoyalty(
        Store $store,
        string $name,
        string $phone,
        string $orderId,
        int $totalPaise,
        array $program,
        ?string $customerId,
        int $redeemPoints,
        bool $creditEarnNow = true,
        bool $orderHasDiscount = false
    ): void {
        $loyaltyService = app(LoyaltyProgramService::class);
        $effectiveProgram = $loyaltyService->effectiveOnlineProgram($store);
        if (empty($effectiveProgram['enabled']) || empty($effectiveProgram['onlineEnabled'])) {
            return;
        }
        $program = $effectiveProgram;
        $digits = substr(preg_replace('/\D+/', '', $phone) ?? '', -10);
        if (! $customerId && strlen($digits) < 10) {
            return;
        }
        $customerRow = null;
        if ($customerId) {
            $customerRow = DB::table('customers')
                ->where('id', $customerId)
                ->where('tenant_id', $store->tenant_id)
                ->whereNull('deleted_at')
                ->first();
        }
        if (! $customerRow && strlen($digits) === 10) {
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
        if (! $customerRow && strlen($digits) === 10) {
            // Create passive CRM customer record only — do NOT enroll in loyalty or auto-award welcome bonus during guest checkout!
            $newCustomerId = (string) Str::uuid7();
            DB::table('customers')->insertOrIgnore([
                'id' => $newCustomerId,
                'tenant_id' => $store->tenant_id,
                'name' => $name,
                'phone_e164' => $digits,
                'loyalty_points' => 0,
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            return;
        }
        if (! $customerRow || empty($customerRow->loyalty_enrolled_at)) {
            return;
        }
        $customerId = (string) $customerRow->id;
        if ($redeemPoints > 0) {
            DB::table('customers')->where('id', $customerId)->decrement('loyalty_points', $redeemPoints);
            DB::table('loyalty_entries')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $store->tenant_id,
                'customer_id' => $customerId,
                'sale_id' => $orderId,
                'direction' => 'redeem',
                'points' => $redeemPoints,
                'channel' => 'online',
                'created_at' => now(),
            ]);
        }
        if (! $creditEarnNow) {
            return;
        }
        if ($orderHasDiscount && ! empty($program['excludeDiscountedItems'])) {
            return;
        }
        $minOrder = max(0, (int) ($program['minOrderToEarnRupees'] ?? 0)) * 100;
        $spend = max(1, (int) ($program['earnRupeesPerPoint'] ?? $program['earn_rupees_per_point'] ?? 100));
        $baseEarned = $totalPaise < $minOrder ? 0 : intdiv(max(0, $totalPaise), $spend * 100);
        // VIP tier multipliers are disabled: always use flat 1.0x earn rate.
        $earned = $baseEarned;
        $expiryMonths = max(0, (int) ($program['expiryMonths'] ?? 0));

        if ($earned > 0 && ! DB::table('loyalty_entries')->where('sale_id', $orderId)->where('direction', 'earn')->exists()) {
            DB::table('customers')->where('id', $customerId)->increment('loyalty_points', $earned);
            DB::table('loyalty_entries')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $store->tenant_id,
                'customer_id' => $customerId,
                'sale_id' => $orderId,
                'direction' => 'earn',
                'points' => $earned,
                'channel' => 'online',
                'expires_at' => $expiryMonths > 0 ? now()->addMonths($expiryMonths) : null,
                'created_at' => now(),
            ]);
            $bonus = $loyaltyService->creditFirstOrderBonus((string) $store->tenant_id, $customerId, $orderId, $program, 'online');
            if (Schema::hasColumn('orders', 'loyalty_points_earned')) {
                DB::table('orders')->where('id', $orderId)->update([
                    'loyalty_points_earned' => $earned + $bonus,
                    'loyalty_settled_at' => now(),
                ]);
            }
        }
    }

    /**
     * CRIT-23: Idempotently credit deferred loyalty points when a COD/offline order is delivered/picked up and paid.
     * Runs inside PlaceOrder::transition()'s DB transaction; acquires lockForUpdate() on customer before checking idempotency.
     */
    private function settleDeferredLoyaltyOnFulfillment(object $order): void
    {
        $store = Store::query()->withoutGlobalScopes()->find($order->store_id);
        if (! $store) {
            return;
        }

        $loyaltyService = app(LoyaltyProgramService::class);
        $program = $loyaltyService->effectiveOnlineProgram($store);
        if (empty($program['enabled']) || empty($program['onlineEnabled'])) {
            return;
        }

        $candidateIds = array_values(array_filter([
            (string) $order->id,
            ! empty($order->sale_id) ? (string) $order->sale_id : null,
        ]));

        $customerId = ! empty($order->customer_id) ? (string) $order->customer_id : null;
        $digits = substr(preg_replace('/\D+/', '', (string) ($order->customer_phone ?? '')) ?? '', -10);

        $customerRow = null;
        if ($customerId !== null) {
            $customerRow = DB::table('customers')
                ->where('id', $customerId)
                ->where('tenant_id', $store->tenant_id)
                ->whereNull('deleted_at')
                ->lockForUpdate()
                ->first();
        }
        if (! $customerRow && strlen($digits) === 10) {
            $customerRow = DB::table('customers')
                ->where('tenant_id', $store->tenant_id)
                ->whereNull('deleted_at')
                ->where(function ($q) use ($digits): void {
                    $q->where('phone_e164', $digits)
                        ->orWhere('phone_e164', '+91'.$digits)
                        ->orWhere('phone_e164', '91'.$digits)
                        ->orWhere('phone_e164', 'like', '%'.$digits);
                })
                ->lockForUpdate()
                ->first();
        }
        if (! $customerRow || empty($customerRow->loyalty_enrolled_at)) {
            return;
        }

        $alreadyEarned = DB::table('loyalty_entries')
            ->whereIn('sale_id', $candidateIds)
            ->where('direction', 'earn')
            ->exists();
        if ($alreadyEarned) {
            return;
        }

        $snapshot = is_string($order->address_snapshot ?? null)
            ? (json_decode((string) $order->address_snapshot, true) ?: [])
            : (is_array($order->address_snapshot ?? null) ? $order->address_snapshot : []);
        $commercialDiscount = array_key_exists('commercial_discount_paise', $snapshot)
            ? max(0, (int) $snapshot['commercial_discount_paise'])
            : max(0, (int) ($order->discount_paise ?? 0) - max(0, (int) ($snapshot['loyalty_discount_paise'] ?? 0)));
        if ($commercialDiscount > 0 && ! empty($program['excludeDiscountedItems'])) {
            return;
        }

        $totalPaise = max(0, (int) ($order->total_paise ?? 0));
        $minOrder = max(0, (int) ($program['minOrderToEarnRupees'] ?? 0)) * 100;
        $spend = max(1, (int) ($program['earnRupeesPerPoint'] ?? $program['earn_rupees_per_point'] ?? 100));
        $earned = $totalPaise < $minOrder ? 0 : intdiv($totalPaise, $spend * 100);
        if ($earned <= 0) {
            return;
        }

        $expiryMonths = max(0, (int) ($program['expiryMonths'] ?? 0));
        DB::table('customers')->where('id', $customerRow->id)->increment('loyalty_points', $earned);
        DB::table('loyalty_entries')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $store->tenant_id,
            'customer_id' => (string) $customerRow->id,
            'sale_id' => (string) $order->id,
            'direction' => 'earn',
            'points' => $earned,
            'channel' => 'online',
            'expires_at' => $expiryMonths > 0 ? now()->addMonths($expiryMonths) : null,
            'created_at' => now(),
        ]);
        $bonus = $loyaltyService->creditFirstOrderBonus((string) $store->tenant_id, (string) $customerRow->id, (string) $order->id, $program, 'online');
        if (Schema::hasColumn('orders', 'loyalty_points_earned')) {
            DB::table('orders')->where('id', $order->id)->update([
                'loyalty_points_earned' => $earned + $bonus,
                'loyalty_settled_at' => now(),
            ]);
        }
    }

    private function event(string $orderId, ?string $from, string $to, ?string $actorId, ?string $note): void
    {
        DB::table('order_status_events')->insert([
            'id' => (string) Str::uuid7(),
            'order_id' => $orderId,
            'from_status' => $from,
            'to_status' => $to,
            'actor_id' => $actorId,
            'note' => $note,
            'created_at' => now(),
        ]);
    }

    /**
     * @return array<string, mixed>
     */
    private function present(object $order): array
    {
        $rawToken = isset($order->token_number) && $order->token_number !== null ? (int) $order->token_number : null;
        $tokenDisplay = OrderNumberGenerator::formatToken($rawToken, $order->number);
        $isSplitOrder = (bool) ($order->is_split_order ?? false);
        $fulfillmentCount = (int) ($order->fulfillment_count ?? 1);

        $totalPaise = (int) $order->total_paise;
        $giftCardDiscountPaise = max(0, (int) ($order->gift_card_discount_paise ?? 0));
        $promoDiscountPaise = max(0, (int) ($order->promo_discount_paise ?? 0));
        $addressSnapshot = isset($order->address_snapshot)
            ? (is_string($order->address_snapshot) ? (json_decode($order->address_snapshot, true) ?: []) : (array) $order->address_snapshot)
            : [];
        $codFeePaise = max(0, (int) ($order->cod_fee_paise ?? ($addressSnapshot['cod_fee_paise'] ?? 0)));

        return [
            'id' => $order->id,
            'store_id' => $order->store_id,
            'allocated_store_id' => $order->allocated_store_id ?? null,
            'is_split_order' => $isSplitOrder,
            'fulfillment_count' => $fulfillmentCount,
            'fulfillments' => $this->presentFulfillments((string) $order->id, $isSplitOrder),
            'routing_decision_log' => property_exists($order, 'routing_decision_log') && $order->routing_decision_log !== null
                ? (is_string($order->routing_decision_log) ? json_decode($order->routing_decision_log, true) : $order->routing_decision_log)
                : null,
            'number' => $order->number,
            'token_number' => $rawToken ?? (int) ltrim($tokenDisplay, '0'),
            'token_display' => $tokenDisplay,
            'display_token' => $tokenDisplay,
            'packing_status' => $order->packing_status ?? 'new',
            'status' => $order->status,
            'fulfillment' => $order->fulfillment,
            'customer_name' => $order->customer_name,
            'customer_phone' => $order->customer_phone,
            'total_paise' => $totalPaise,
            'subtotal_paise' => (int) ($order->subtotal_paise ?? $totalPaise),
            'delivery_fee_paise' => (int) ($order->delivery_fee_paise ?? 0),
            'cod_fee_paise' => $codFeePaise,
            'tip_paise' => (int) ($order->tip_paise ?? 0),
            'discount_paise' => (int) ($order->discount_paise ?? 0),
            'promo_discount_paise' => $promoDiscountPaise,
            'gift_card_discount_paise' => $giftCardDiscountPaise,
            'payable_total_paise' => max(0, $totalPaise - $giftCardDiscountPaise),
            'coupon_code' => $order->coupon_code ?? null,
            'customer_id' => $order->customer_id ?? null,
            'payment_status' => $order->payment_status,
            'payment_method' => $order->payment_method,
            'pickup_qr' => $order->pickup_qr ?? null,
            'delivery_status' => $order->delivery_status ?? null,
            'delivery_promise_mode' => $order->delivery_promise_mode ?? 'minutes',
            'estimated_delivery_start_date' => $order->estimated_delivery_start_date ?? null,
            'estimated_delivery_date' => $order->estimated_delivery_date ?? null,
            'estimated_delivery_label' => $order->estimated_delivery_label ?? null,
            'estimated_delivery_note' => $order->estimated_delivery_note ?? null,
            'tracking_token' => (function () use ($order): string {
                $tok = app(StorefrontCustomerAuthService::class)
                    ->makeOrderTrackingToken((string) $order->id, (string) $order->tenant_id);
                RealtimeBroker::registerPublicOrderToken($tok, (string) $order->id, (string) $order->tenant_id);

                return $tok;
            })(),
            'latitude' => $order->latitude ?? null,
            'longitude' => $order->longitude ?? null,
            'live_location_url' => $order->live_location_url ?? null,
            'order_notes' => $order->order_notes ?? null,
            'address_snapshot' => is_string($order->address_snapshot) ? json_decode($order->address_snapshot, true) : $order->address_snapshot,
            'sale_id' => $order->sale_id,
            'created_at' => IsoTime::toIso($order->created_at),
        ];
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function presentFulfillments(string $orderId, bool $isSplitOrder): array
    {
        if (! $isSplitOrder || ! Schema::hasTable('order_fulfillments')) {
            return [];
        }

        $rows = OrderFulfillment::withoutGlobalScopes()
            ->where('order_id', $orderId)
            ->orderBy('leg_index')
            ->get();

        if ($rows->isEmpty()) {
            return [];
        }

        $storeIds = $rows->pluck('store_id')->map(static fn ($v): string => (string) $v)->unique()->values()->all();
        $storesById = DB::table('stores')
            ->whereIn('id', $storeIds)
            ->get(['id', 'name', 'location_role'])
            ->keyBy('id');

        $out = [];
        foreach ($rows as $row) {
            $storeObj = $storesById->get((string) $row->store_id);
            $rawRole = strtolower(trim((string) ($storeObj->location_role ?? 'store')));
            $role = in_array($rawRole, ['warehouse', 'dark_store'], true) ? 'warehouse' : 'store';
            $out[] = [
                'id' => (string) $row->id,
                'order_id' => (string) $row->order_id,
                'store_id' => (string) $row->store_id,
                'store_name' => $storeObj ? (string) $storeObj->name : null,
                'location_role' => $role,
                'fulfillment_number' => (string) $row->fulfillment_number,
                'leg_index' => (int) $row->leg_index,
                'status' => (string) $row->status,
                'subtotal_paise' => (int) $row->subtotal_paise,
                'tax_paise' => (int) $row->tax_paise,
                'total_paise' => (int) $row->total_paise,
                'distance_km' => $row->distance_km !== null ? (float) $row->distance_km : null,
                'eta_minutes' => $row->eta_minutes !== null ? (int) $row->eta_minutes : null,
                'routing_meta' => is_array($row->routing_meta) ? $row->routing_meta : null,
                'printed_at' => IsoTime::toIso($row->printed_at),
            ];
        }

        return $out;
    }
}
