<?php

namespace App\Modules\Orders\Actions;

use App\Modules\Catalog\Models\Product;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Inventory\Models\TimeSlot;
use App\Modules\Inventory\Services\ComboStockService;
use App\Modules\Loyalty\Services\LoyaltyProgramService;
use App\Modules\Orders\Services\DeliveryPromiseService;
use App\Modules\Orders\Services\FulfillmentRouter;
use App\Modules\Orders\Support\OrderTaxCalculator;
use App\Modules\Organizations\Services\OrganizationCentralSupplyService;
use App\Modules\Promotions\Services\GiftCardService;
use App\Modules\Promotions\Services\PromotionEngineService;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Services\StoreAvailabilityService;
use App\Modules\Warehouse\Services\FulfillmentWarehouseResolver;
use App\Support\ActiveItemPrice;
use App\Support\BusinessFeatures;
use App\Support\TenantSettings;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Single server-side source of truth for Storefront Cart totals, stock availability,
 * coupon validation, loyalty preview, and delivery promise/ETA.
 */
class StorefrontCartQuoteAction
{
    public function __construct(
        private DeliveryPromiseService $deliveryPromise,
    ) {}

    /**
     * @param  list<array{store_item_id: string, qty: float|int|string, size?: ?string, color?: ?string, note?: ?string}>  $lines
     * @return array<string, mixed>
     */
    public function quote(
        Store $store,
        array $lines,
        ?string $couponCode = null,
        int $requestedLoyaltyPoints = 0,
        ?object $authenticatedCustomer = null,
        ?string $slotDate = null,
        ?string $slotLabel = null,
        ?string $pincode = null,
        ?string $buyerState = null,
        ?string $buyerGstin = null,
        ?float $lat = null,
        ?float $lng = null,
        bool $isScheduled = false,
        int $tipPaise = 0,
        ?string $fulfillmentType = null,
        ?string $giftCardCode = null,
        ?string $giftCardPin = null,
        ?string $paymentMethod = null,
    ): array {
        if (app()->bound('request')) {
            if ($pincode === null) {
                $reqPin = trim((string) (request()->input('pincode') ?? ''));
                if ($reqPin !== '') {
                    $pincode = $reqPin;
                }
            }
            if ($buyerState === null) {
                $reqState = trim((string) (request()->input('state_code') ?? request()->input('state') ?? request()->input('buyer_state') ?? ''));
                if ($reqState !== '') {
                    $buyerState = $reqState;
                }
            }
            if ($buyerGstin === null) {
                $reqGstin = trim((string) (request()->input('gstin') ?? request()->input('customer_gstin') ?? ''));
                if ($reqGstin !== '') {
                    $buyerGstin = $reqGstin;
                }
            }
            if ($lat === null) {
                $reqLat = request()->input('latitude', request()->input('lat'));
                if (is_numeric($reqLat)) {
                    $lat = (float) $reqLat;
                }
            }
            if ($lng === null) {
                $reqLng = request()->input('longitude', request()->input('lng'));
                if (is_numeric($reqLng)) {
                    $lng = (float) $reqLng;
                }
            }
            if (! $isScheduled && (request()->filled('delivery_slot_id') || request()->boolean('is_scheduled'))) {
                $isScheduled = true;
            }
            if ($fulfillmentType === null) {
                $reqFulfillment = trim((string) (request()->input('fulfillment_type') ?? request()->input('fulfillment') ?? ''));
                if ($reqFulfillment !== '') {
                    $fulfillmentType = $reqFulfillment;
                }
            }
            if ($tipPaise === 0 && is_numeric(request()->input('tip_paise'))) {
                $tipPaise = (int) request()->input('tip_paise');
            }
            if ($giftCardCode === null) {
                $reqGc = trim((string) (request()->input('gift_card_code') ?? ''));
                if ($reqGc !== '') {
                    $giftCardCode = $reqGc;
                }
            }
            if ($giftCardPin === null) {
                $reqGcPin = trim((string) (request()->input('gift_card_pin') ?? ''));
                if ($reqGcPin !== '') {
                    $giftCardPin = $reqGcPin;
                }
            }
            if ($paymentMethod === null) {
                $reqPaymentMethod = trim((string) (request()->input('payment_method') ?? ''));
                if ($reqPaymentMethod !== '') {
                    $paymentMethod = $reqPaymentMethod;
                }
            }
        }
        $resolvedFulfillment = strtolower(trim((string) ($fulfillmentType ?: 'delivery')));
        $isPickup = in_array($resolvedFulfillment, ['pickup', 'takeaway'], true);
        if (! $isScheduled && $slotDate !== null && trim($slotDate) !== '') {
            $isScheduled = true;
        }
        if ($buyerGstin === null && $authenticatedCustomer && ! empty($authenticatedCustomer->gstin)) {
            $buyerGstin = (string) $authenticatedCustomer->gstin;
        }
        $onlineSettings = is_array($store->settings['online_store'] ?? null) ? $store->settings['online_store'] : [];
        $basics = is_array($onlineSettings['basics'] ?? null) ? $onlineSettings['basics'] : [];
        $shipping = is_array($onlineSettings['shipping'] ?? null) ? $onlineSettings['shipping'] : [];
        $loyaltyProgram = is_array($onlineSettings['loyalty'] ?? null) ? $onlineSettings['loyalty'] : [];

        // Resolve fulfillment mode & eligible locations via unified FulfillmentRouter for 100% parity with PlaceOrder.
        $router = app(FulfillmentRouter::class);
        $modeCfg = $router->resolveModeAndPreference((string) $store->tenant_id);
        $fulfillmentSource = $modeCfg['raw_source'];
        $fulfillmentMode = $modeCfg['mode'];

        $preRoute = $router->resolve($store, [], [
            'pincode' => $pincode,
            'lat' => $lat,
            'lng' => $lng,
            'is_scheduled' => $isScheduled,
            'check_stock' => false,
            'check_capacity' => true,
            'use_road_eta' => false,
        ]);

        // For per-line browsing display, use the serviceable ranked pool when available, or fall back to
        // Step 1 pool (skip_serviceability + is_scheduled + check_capacity=false) so geo/hours errors surface cleanly
        // via failure_code instead of falsely marking every cart item "Out of stock".
        $eligibleLocations = $preRoute['ranked_candidates'] !== []
            ? $preRoute['ranked_candidates']
            : $router->resolve($store, [], [
                'pincode' => null,
                'lat' => null,
                'lng' => null,
                'is_scheduled' => true,
                'check_stock' => false,
                'check_capacity' => false,
                'skip_serviceability' => true,
                'use_road_eta' => false,
            ])['ranked_candidates'];

        $blockedCats = Schema::hasTable('time_slots')
            ? (TimeSlot::evaluateRestrictions((string) $store->tenant_id, (string) $store->id, 'online')['blocked_category_ids'] ?? [])
            : [];

        $unitsById = Schema::hasTable('tenant_units')
            ? DB::table('tenant_units')->where('tenant_id', $store->tenant_id)->pluck('short_name', 'id')
            : collect();

        $availableLines = [];
        $unavailableLines = [];
        $subtotalPaise = 0;
        $mrpTotalPaise = 0;

        $requestedItemIds = array_values(array_unique(array_filter(array_map(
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
        $itemsById = $requestedItemIds === []
            ? collect()
            : StoreItem::query()
                ->where('store_id', $store->id)
                ->whereIn('id', $requestedItemIds)
                ->get()
                ->keyBy('id');
        $activePricesByItem = ActiveItemPrice::forItems($requestedItemIds);

        foreach ($lines as $line) {
            $itemId = (string) ($line['store_item_id'] ?? '');
            $qty = (float) ($line['qty'] ?? 0);
            if ($itemId === '' || $qty <= 0) {
                continue;
            }

            $item = $itemsById->get($itemId);

            if (! $item || ! $item->online_visible) {
                $unavailableLines[] = [
                    'store_item_id' => $itemId,
                    'name' => $item ? ($item->name_override ?: $item->sku) : 'Item',
                    'qty' => $qty,
                    'reason' => 'No longer available online',
                    'available_qty' => 0,
                ];

                continue;
            }

            $master = $item->master_product_id
                ? Product::query()->where('id', $item->master_product_id)->first(['name', 'image_url', 'reference_mrp_paise', 'tax_class_id'])
                : null;
            $details = is_array($item->details) ? $item->details : [];
            $name = (string) ($item->name_override ?: ($master?->name ?: $item->sku));
            $firstGallery = (is_array($details['gallery'] ?? null) && ! empty($details['gallery'][0]) && is_string($details['gallery'][0]))
                ? $details['gallery'][0]
                : '';
            $firstImages = (is_array($details['images'] ?? null) && ! empty($details['images'][0]) && is_string($details['images'][0]))
                ? $details['images'][0]
                : '';
            $image = (string) (
                ($item->image ?: '')
                ?: ($item->image_url ?: '')
                ?: ($details['image'] ?? '')
                ?: ($details['image_url'] ?? '')
                ?: $firstImages
                ?: $firstGallery
                ?: ($master?->image_url ?? '')
            );
            $unit = (string) (
                ($item->unit_id ? ($unitsById[$item->unit_id] ?? '') : '')
                ?: ($details['unit'] ?? ($details['pack_size'] ?? ''))
            );

            if ($blockedCats !== [] && $item->category_id && in_array((string) $item->category_id, $blockedCats, true)) {
                $unavailableLines[] = [
                    'store_item_id' => (string) $item->id,
                    'name' => $name,
                    'image_url' => $image,
                    'unit' => $unit,
                    'qty' => $qty,
                    'reason' => 'Unavailable in current time window',
                    'available_qty' => 0,
                ];

                continue;
            }

            if (($item->is_available ?? true) === false) {
                $unavailableLines[] = [
                    'store_item_id' => (string) $item->id,
                    'name' => $name,
                    'image_url' => $image,
                    'unit' => $unit,
                    'qty' => $qty,
                    'reason' => 'Currently out of stock',
                    'available_qty' => 0,
                ];

                continue;
            }

            $price = $activePricesByItem[(string) $item->id] ?? null;
            if (! $price) {
                $unavailableLines[] = [
                    'store_item_id' => (string) $item->id,
                    'name' => $name,
                    'image_url' => $image,
                    'unit' => $unit,
                    'qty' => $qty,
                    'reason' => 'Price unavailable',
                    'available_qty' => 0,
                ];

                continue;
            }

            $trackStock = ($item->track_stock ?? true) !== false;
            $availableQty = null;
            if ($trackStock) {
                $bal = $this->availableStockAcrossLocations($store, $item, $fulfillmentSource, $eligibleLocations);
                $availableQty = max(0.0, $bal);
                $totalRequestedForItem = (float) ($qtyByItemId[(string) $item->id] ?? $qty);
                if ($availableQty <= 0) {
                    $unavailableLines[] = [
                        'store_item_id' => (string) $item->id,
                        'name' => $name,
                        'image_url' => $image,
                        'unit' => $unit,
                        'qty' => $qty,
                        'reason' => 'Out of stock',
                        'available_qty' => 0,
                    ];

                    continue;
                }
                if ($totalRequestedForItem > $availableQty) {
                    $unavailableLines[] = [
                        'store_item_id' => (string) $item->id,
                        'name' => $name,
                        'image_url' => $image,
                        'unit' => $unit,
                        'qty' => $qty,
                        'reason' => 'Only '.(fmod($availableQty, 1.0) === 0.0 ? (int) $availableQty : $availableQty).' left in stock',
                        'available_qty' => $availableQty,
                    ];

                    continue;
                }
            }

            $unitPaise = (int) $price->selling_price_paise;
            $mrpPaise = max($unitPaise, (int) ($price->mrp_paise ?? $master?->reference_mrp_paise ?? $unitPaise));
            $lineTotal = (int) round($unitPaise * $qty);
            $lineMrpTotal = (int) round($mrpPaise * $qty);
            $subtotalPaise += $lineTotal;
            $mrpTotalPaise += $lineMrpTotal;

            $availableLines[] = [
                'store_item_id' => (string) $item->id,
                'name' => $name,
                'image_url' => $image,
                'unit' => $unit,
                'qty' => $qty,
                'size' => $line['size'] ?? null,
                'color' => $line['color'] ?? null,
                'note' => $line['note'] ?? null,
                'unit_price_paise' => $unitPaise,
                'mrp_paise' => $mrpPaise,
                'line_total_paise' => $lineTotal,
                'line_mrp_total_paise' => $lineMrpTotal,
                'available_qty' => $availableQty,
                '_item' => $item,
                '_tax_class_id' => $master?->tax_class_id ? (string) $master->tax_class_id : null,
            ];
        }

        // FLOW-27: Delivery fee honoring delivery_zones pincode fee first (matching PlaceOrder!) then shipping/checkout settings
        $checkoutSettings = is_array($onlineSettings['checkout'] ?? null) ? $onlineSettings['checkout'] : [];
        $standardFeePaise = (int) round(((float) ($shipping['standardDeliveryFee'] ?? ($checkoutSettings['deliveryFee'] ?? 0))) * 100);
        $freeDeliveryAbovePaise = (int) round(((float) ($shipping['freeDeliveryAbove'] ?? ($checkoutSettings['freeDeliveryAbove'] ?? 0))) * 100);
        $deliveryFeePaise = 0;
        $freeDeliveryGapPaise = 0;
        $cleanPin = trim((string) ($pincode ?? ''));
        $zoneStoreIds = array_values(array_unique(array_filter([
            $preRoute['winner'] ? (string) $preRoute['winner']->id : null,
            (string) $store->id,
        ])));
        $matchedZone = ($cleanPin !== '' && Schema::hasTable('delivery_zones'))
            ? DB::table('delivery_zones')
                ->whereIn('store_id', $zoneStoreIds)
                ->where('pincode', $cleanPin)
                ->orderByRaw('CASE WHEN store_id = ? THEN 0 ELSE 1 END', [$zoneStoreIds[0]])
                ->first()
            : null;

        if ($subtotalPaise > 0 && ! $isPickup) {
            if ($matchedZone) {
                $deliveryFeePaise = max(0, (int) $matchedZone->charge_paise);
            } elseif ($freeDeliveryAbovePaise > 0 && $subtotalPaise >= $freeDeliveryAbovePaise) {
                $deliveryFeePaise = 0;
            } else {
                $deliveryFeePaise = max(0, $standardFeePaise);
                if ($freeDeliveryAbovePaise > 0) {
                    $freeDeliveryGapPaise = max(0, $freeDeliveryAbovePaise - $subtotalPaise);
                }
            }
        }

        // Packaging fee
        $packagingFeePaise = (! $isPickup && ! empty($shipping['enablePackagingFee']) && $subtotalPaise > 0)
            ? max(0, (int) round(((float) ($shipping['packagingFee'] ?? ($checkoutSettings['packagingFee'] ?? 0))) * 100))
            : 0;

        // Auto-apply & code-matched Promotions Engine (BOGO / Buy X Get Y / Slab / Happy Hour / Freebies)
        $promoInputLines = array_map(static fn (array $al): array => [
            'store_item_id' => (string) $al['store_item_id'],
            'qty' => (float) $al['qty'],
            'unit_price_paise' => (int) $al['unit_price_paise'],
            'line_total_paise' => (int) $al['line_total_paise'],
            'category_id' => $al['_item']?->category_id ? (string) $al['_item']->category_id : null,
            'brand_id' => $al['_item']?->brand_id ? (string) $al['_item']->brand_id : null,
            'name' => (string) $al['name'],
        ], $availableLines);
        $promoEval = app(PromotionEngineService::class)->evaluate(
            (string) $store->tenant_id,
            (string) $store->id,
            'online',
            $promoInputLines,
            $couponCode,
            $authenticatedCustomer ? (string) $authenticatedCustomer->id : null,
        );
        $promoDiscountPaise = (int) $promoEval['promo_discount_paise'];
        $appliedPromotions = $promoEval['applied_promotions'];
        $freeItems = $promoEval['free_items'];
        $lineDiscounts = $promoEval['line_discounts'];

        // Coupon validation (HIGH-07: match PlaceOrder 1:1 — NEVER double-stack a coupon when the same code already matched a Promotion!)
        $appliedCoupon = null;
        $couponError = null;
        $couponDiscountPaise = 0;
        $cleanCode = strtoupper(trim((string) ($couponCode ?? '')));
        if ($cleanCode !== '' && $subtotalPaise > 0) {
            $matchedPromoByCode = collect($appliedPromotions)->contains(
                static fn (array $ap): bool => strtoupper((string) ($ap['code'] ?? '')) === $cleanCode
            );
            if (! $matchedPromoByCode) {
                $couponResult = $this->evaluateCoupon($store->tenant_id, $cleanCode, max(0, $subtotalPaise - $promoDiscountPaise), $authenticatedCustomer, null, $promoInputLines);
                if ($couponResult['ok']) {
                    $appliedCoupon = $couponResult['coupon'];
                    $couponDiscountPaise = $couponResult['discount_paise'];
                } else {
                    $couponError = $couponResult['error'];
                }
            }
        }

        // Pre-tax commercial discounts ONLY (promo + coupon). Loyalty redemption is applied post-tax (Q2 = Option A, matching POS!).
        $commercialDiscountPaise = min($subtotalPaise, $promoDiscountPaise + $couponDiscountPaise);

        // R2-M12 + Batch 3: Unified 6-step FulfillmentRouter single-node full-cart check matching PlaceOrder 1:1
        $canFulfillFromSingleNode = true;
        $stockWarnings = [];
        $unavailableReason = null;
        $failureCode = null;
        $resolvedDispatchStore = $store;
        $fulfillmentPreview = [
            'location_id' => $preRoute['winner'] ? (string) $preRoute['winner']->id : null,
            'location_name' => $preRoute['winner'] ? (string) $preRoute['winner']->name : null,
            'location_role' => $preRoute['winner'] ? $router->normalizeRole($preRoute['winner']) : null,
            'distance_km' => $preRoute['decision_log']['winner_distance_km'] ?? null,
            'eta_minutes' => $preRoute['decision_log']['road_eta_minutes'] ?? null,
            'serviceable' => ! in_array($preRoute['failure_code'], ['delivery.out_of_service_area', 'store_not_accepting_online_orders'], true),
            'mode' => $fulfillmentMode,
            'is_split_order' => false,
            'fulfillment_count' => $preRoute['winner'] ? 1 : 0,
            'legs' => [],
        ];

        if ($availableLines !== []) {
            $builtForCoverage = array_map(
                static fn (array $al): array => [$al['_item'], (float) $al['qty'], (int) $al['unit_price_paise'], (string) $al['name']],
                $availableLines
            );

            $orgDirect = app(OrganizationCentralSupplyService::class)
                ->resolveDirectOnlineFulfillment($store, $builtForCoverage);

            if ($orgDirect !== null) {
                // HIGH-07: Enforce operational/closed-hours gate on Organization Central Supply routing (matching PlaceOrder 1:1).
                $availSvc = app(StoreAvailabilityService::class);
                $originAvail = $availSvc->evaluate($store);
                $whAvail = $availSvc->evaluate($orgDirect['org_warehouse']);
                $originClosed = ! ($originAvail['open_now'] ?? true) && ! ($isScheduled && ! empty($originAvail['allow_scheduled_orders_when_closed']));
                $whClosed = ! ($whAvail['open_now'] ?? true) && ! ($isScheduled && ! empty($whAvail['allow_scheduled_orders_when_closed']));

                if ($originClosed || $whClosed) {
                    $canFulfillFromSingleNode = false;
                    $failureCode = 'delivery.all_locations_closed';
                    $unavailableReason = ($originClosed ? ($originAvail['closed_message'] ?? null) : ($whAvail['closed_message'] ?? null))
                        ?: 'Store is closed for now — browse the catalog and check back when we reopen.';
                    $stockWarnings[] = $unavailableReason;
                    $fulfillmentPreview = [
                        'location_id' => null,
                        'location_name' => null,
                        'location_role' => 'warehouse',
                        'distance_km' => null,
                        'eta_minutes' => null,
                        'serviceable' => true,
                        'mode' => 'organization_central_supply',
                        'is_split_order' => false,
                        'fulfillment_count' => 0,
                        'legs' => [],
                    ];
                } else {
                    $resolvedDispatchStore = $orgDirect['org_warehouse'];
                    $fulfillmentPreview = [
                        'location_id' => (string) $resolvedDispatchStore->id,
                        'location_name' => (string) $resolvedDispatchStore->name,
                        'location_role' => 'warehouse',
                        'distance_km' => null,
                        'eta_minutes' => null,
                        'serviceable' => true,
                        'mode' => 'organization_central_supply',
                        'is_split_order' => false,
                        'fulfillment_count' => 1,
                        'legs' => [],
                    ];
                }
            } else {
                $fullRoute = $router->resolve($store, $builtForCoverage, [
                    'pincode' => $pincode,
                    'lat' => $lat,
                    'lng' => $lng,
                    'is_scheduled' => $isScheduled,
                    'check_stock' => true,
                    'check_capacity' => true,
                ]);

                if ($fullRoute['winner'] !== null) {
                    $resolvedDispatchStore = $fullRoute['winner'];
                    $fulfillmentPreview = [
                        'location_id' => (string) $resolvedDispatchStore->id,
                        'location_name' => (string) $resolvedDispatchStore->name,
                        'location_role' => $router->normalizeRole($resolvedDispatchStore),
                        'distance_km' => $fullRoute['decision_log']['road_distance_km'] ?? ($fullRoute['decision_log']['winner_distance_km'] ?? null),
                        'eta_minutes' => $fullRoute['decision_log']['road_eta_minutes'] ?? null,
                        'distance_provider' => $fullRoute['decision_log']['distance_provider'] ?? 'haversine',
                        'serviceable' => true,
                        'mode' => $fullRoute['decision_log']['mode'] ?? $fulfillmentMode,
                        'is_split_order' => false,
                        'fulfillment_count' => 1,
                        'legs' => [],
                    ];
                } else {
                    $splitPlan = null;
                    if (($fullRoute['failure_code'] ?? null) === 'conflict.insufficient_stock' && $modeCfg['allow_split_order_checkout']) {
                        $splitPlan = $router->planSplitFulfillment($store, $builtForCoverage, [
                            'pincode' => $pincode,
                            'lat' => $lat,
                            'lng' => $lng,
                            'is_scheduled' => $isScheduled,
                            'check_capacity' => true,
                        ]);
                    }

                    if ($splitPlan !== null) {
                        $leg1 = $splitPlan['legs'][0];
                        $resolvedDispatchStore = $leg1['store'];
                        $canFulfillFromSingleNode = true;
                        $failureCode = null;
                        $unavailableReason = null;
                        $fulfillmentPreview = [
                            'location_id' => $leg1['store_id'],
                            'location_name' => $leg1['store_name'],
                            'location_role' => $leg1['location_role'],
                            'distance_km' => $leg1['distance_km'],
                            'eta_minutes' => $leg1['eta_minutes'],
                            'distance_provider' => $leg1['distance_provider'],
                            'serviceable' => true,
                            'mode' => $splitPlan['decision_log']['mode'] ?? $fulfillmentMode,
                            'is_split_order' => true,
                            'fulfillment_count' => count($splitPlan['legs']),
                            'legs' => array_map(
                                static fn (array $leg): array => [
                                    'leg_index' => $leg['leg_index'],
                                    'store_id' => $leg['store_id'],
                                    'store_name' => $leg['store_name'],
                                    'location_role' => $leg['location_role'],
                                    'distance_km' => $leg['distance_km'],
                                    'eta_minutes' => $leg['eta_minutes'],
                                    'item_count' => $leg['item_count'],
                                    'line_skus' => $leg['line_skus'],
                                ],
                                $splitPlan['legs'],
                            ),
                        ];
                    } else {
                        $canFulfillFromSingleNode = false;
                        $failureCode = $fullRoute['failure_code'] ?: 'conflict.insufficient_stock';
                        $unavailableReason = match ($failureCode) {
                            'store_not_accepting_online_orders' => $fulfillmentMode === 'warehouses'
                                ? 'No online fulfillment warehouse is currently available.'
                                : 'This store is currently not accepting online orders.',
                            'delivery.out_of_service_area' => $fullRoute['failure_message']
                                ?: 'We do not currently deliver to your location.',
                            'delivery.all_locations_closed' => $fullRoute['failure_message']
                                ?: 'All nearby fulfillment locations are currently closed.',
                            'delivery.all_locations_busy' => $fullRoute['failure_message']
                                ?: 'All nearby fulfillment locations are currently at full capacity.',
                            'conflict.insufficient_stock' => 'These items are stocked at different fulfillment locations and cannot be combined in a single order.',
                            default => $fullRoute['failure_message'] ?: 'Unable to fulfill this cart right now.',
                        };
                        $stockWarnings[] = $unavailableReason;
                        $fulfillmentPreview = [
                            'location_id' => null,
                            'location_name' => null,
                            'location_role' => null,
                            'distance_km' => $fullRoute['nearest_out_of_area_km'],
                            'eta_minutes' => null,
                            'serviceable' => ! in_array($failureCode, ['delivery.out_of_service_area', 'store_not_accepting_online_orders'], true),
                            'mode' => $fullRoute['decision_log']['mode'] ?? $fulfillmentMode,
                            'is_split_order' => false,
                            'fulfillment_count' => 0,
                            'legs' => [],
                        ];
                    }
                }
            }
        } elseif ($preRoute['failure_code'] !== null) {
            $failureCode = $preRoute['failure_code'];
            $unavailableReason = $preRoute['failure_message'];
            if ($unavailableReason !== null && $unavailableReason !== '') {
                $stockWarnings[] = $unavailableReason;
            }
        }

        // R2-H15: Unified canonical GST + Cess + Interstate IGST calculation matching PlaceOrder & InvoiceOrder 1:1.
        $taxLines = [];
        foreach ($availableLines as &$avLine) {
            $taxLines[] = [
                'item' => $avLine['_item'] ?? null,
                'tax_class_id' => $avLine['_tax_class_id'] ?? null,
                'qty' => (float) $avLine['qty'],
                'unit_price_paise' => (int) $avLine['unit_price_paise'],
                'gross_paise' => (int) $avLine['line_total_paise'],
            ];
            unset($avLine['_item'], $avLine['_tax_class_id']);
        }
        unset($avLine);

        $taxCalc = app(OrderTaxCalculator::class)->calculate(
            store: $store,
            lines: $taxLines,
            discountPaise: $commercialDiscountPaise,
            deliveryFeePaise: $deliveryFeePaise,
            packagingFeePaise: $packagingFeePaise,
            dispatchStore: $resolvedDispatchStore,
            addressSnapshot: null,
            buyerState: $buyerState,
            buyerGstin: $buyerGstin,
        );

        // Q2 = Option A (Indian GST Sec 15(3) + POS parity): apply loyalty redemption POST-TAX without altering GST base!
        $loyaltyService = app(LoyaltyProgramService::class);
        $resolvedLoyalty = $loyaltyService->effectiveOnlineProgram($store);
        $loyaltyDiscountPaise = 0;
        $loyaltyAppliedPoints = 0;
        $loyaltyAvailablePoints = 0;
        $loyaltyEnrolled = $authenticatedCustomer !== null && ! empty($authenticatedCustomer->loyalty_enrolled_at);
        $loyaltyEligible = false;
        if (
            $authenticatedCustomer
            && $loyaltyEnrolled
            && ! empty($resolvedLoyalty['enabled'])
            && ! empty($resolvedLoyalty['onlineEnabled'])
        ) {
            $loyaltyAvailablePoints = max(0, (int) ($authenticatedCustomer->loyalty_points ?? 0));
            $minRedeem = max(1, (int) ($resolvedLoyalty['minRedeemPoints'] ?? 1));
            $loyaltyEligible = $loyaltyAvailablePoints >= $minRedeem && $taxCalc['goods_total_paise'] > 0;

            if ($requestedLoyaltyPoints > 0 && $loyaltyEligible) {
                $calc = $loyaltyService->calculateRedemption(
                    $requestedLoyaltyPoints,
                    $loyaltyAvailablePoints,
                    max(0, (int) $taxCalc['goods_total_paise']),
                    $resolvedLoyalty,
                );
                $loyaltyAppliedPoints = $calc['points'];
                $loyaltyDiscountPaise = $calc['discount_paise'];
            }
        }

        $totalDiscountPaise = $commercialDiscountPaise + $loyaltyDiscountPaise;

        $inclusiveInMrp = $taxCalc['is_tax_inclusive'];
        $cgstPaise = $taxCalc['cgst_paise'];
        $sgstPaise = $taxCalc['sgst_paise'];
        $igstPaise = $taxCalc['igst_paise'];
        $cessPaise = $taxCalc['cess_paise'];
        $taxPaise = $taxCalc['total_tax_paise'];
        // Voluntary rider tip is a 100% untaxed pass-through and never charged on Store Pickup.
        $resolvedTipPaise = ($isPickup || $availableLines === [])
            ? 0
            : max(0, min(50000, $tipPaise));
        $baseGrandTotalPaise = max(0, $taxCalc['grand_total_paise'] - $loyaltyDiscountPaise) + $resolvedTipPaise;

        // HIGH-01: Unified minOrderAmount SSOT — read canonical online_store.shipping.minOrderAmount first,
        // falling back non-destructively to legacy online_store.basics.minOrderAmount when unset/null.
        $rawMinOrder = (array_key_exists('minOrderAmount', $shipping) && $shipping['minOrderAmount'] !== null && $shipping['minOrderAmount'] !== '')
            ? $shipping['minOrderAmount']
            : ($basics['minOrderAmount'] ?? 0);
        $minOrderPaise = max(0, (int) round(((float) $rawMinOrder) * 100));
        $maxOrderPaise = max(0, (int) round(((float) ($basics['maxOrderAmount'] ?? 0)) * 100));
        $meetsMinOrder = $minOrderPaise <= 0 || $subtotalPaise >= $minOrderPaise;
        $exceedsMaxOrder = $maxOrderPaise > 0 && $baseGrandTotalPaise > $maxOrderPaise;

        // D3 / CRIT-30: Enforce store COD gateway rules (min_order_rupees, max_order_rupees, cod_fee_rupees, cod_instructions)
        $resolvedPaymentMethod = $paymentMethod !== null && trim($paymentMethod) !== ''
            ? strtolower(trim($paymentMethod))
            : null;
        $codCfg = is_array($store->settings['gateway_configs']['cod'] ?? null)
            ? $store->settings['gateway_configs']['cod']
            : [];
        $codMinPaise = max(0, (int) round(((float) ($codCfg['min_order_rupees'] ?? 0)) * 100));
        $codMaxPaise = max(0, (int) round(((float) ($codCfg['max_order_rupees'] ?? 0)) * 100));
        $codFeeConfigPaise = max(0, (int) round(((float) ($codCfg['cod_fee_rupees'] ?? 0)) * 100));
        $codInstructions = trim((string) ($codCfg['cod_instructions'] ?? ($codCfg['instructions'] ?? '')));

        $codEligible = true;
        $codReason = null;
        if ($availableLines !== []) {
            if ($codMinPaise > 0 && $subtotalPaise < $codMinPaise) {
                $codEligible = false;
                $minLabel = number_format($codMinPaise / 100, $codMinPaise % 100 === 0 ? 0 : 2);
                $codReason = "Cash on Delivery requires a minimum order of ₹{$minLabel}.";
            } elseif ($codMaxPaise > 0 && $baseGrandTotalPaise > $codMaxPaise) {
                $codEligible = false;
                $maxLabel = number_format($codMaxPaise / 100, $codMaxPaise % 100 === 0 ? 0 : 2);
                $codReason = "Cash on Delivery is available only for orders up to ₹{$maxLabel}. Please pay online.";
            }
        }

        $isCodSelected = $resolvedPaymentMethod === 'cod';
        $codFeePaise = ($isCodSelected && $codEligible && $availableLines !== [] && $codFeeConfigPaise > 0)
            ? $codFeeConfigPaise
            : 0;
        $grandTotalPaise = $baseGrandTotalPaise + $codFeePaise;

        $canCheckout = $availableLines !== []
            && $unavailableLines === []
            && $canFulfillFromSingleNode
            && $meetsMinOrder
            && ! $exceedsMaxOrder
            && (! $isCodSelected || $codEligible);

        $mrpSavingsPaise = max(0, $mrpTotalPaise - $subtotalPaise);
        $totalSavingsPaise = $mrpSavingsPaise + $totalDiscountPaise + ($freeDeliveryAbovePaise > 0 && $subtotalPaise >= $freeDeliveryAbovePaise ? max(0, $standardFeePaise) : 0);

        // Gift Card preview (read-only lookup)
        $giftCardsFeatureEnabled = BusinessFeatures::isEnabledForTenant((string) $store->tenant_id, 'online_store.gift_cards');
        $giftCardsEnabled = $giftCardsFeatureEnabled && TenantSettings::flag((string) $store->tenant_id, 'gift_voucher_enabled');
        $giftCardDiscountPaise = 0;
        $appliedGiftCard = null;
        $giftCardError = null;
        $cleanGc = strtoupper(trim((string) ($giftCardCode ?? '')));
        if ($cleanGc !== '') {
            if (! $giftCardsFeatureEnabled) {
                $giftCardError = 'Gift cards are not enabled for this store.';
            } elseif (! $giftCardsEnabled) {
                $giftCardError = 'Gift cards are currently disabled for this store.';
            } elseif ($grandTotalPaise > 0) {
                $gcLookup = app(GiftCardService::class)->lookup((string) $store->tenant_id, $cleanGc, $giftCardPin);
                if (! empty($gcLookup['valid']) && isset($gcLookup['card'])) {
                    $gcCard = $gcLookup['card'];
                    $giftCardDiscountPaise = min((int) $gcCard['balance_paise'], $grandTotalPaise);
                    $appliedGiftCard = [
                        'code' => (string) $gcCard['code'],
                        'balance_paise' => (int) $gcCard['balance_paise'],
                        'applied_paise' => $giftCardDiscountPaise,
                        'remaining_balance_paise' => max(0, (int) $gcCard['balance_paise'] - $giftCardDiscountPaise),
                    ];
                } else {
                    $giftCardError = (string) ($gcLookup['error'] ?? 'Invalid gift card code.');
                }
            }
        }
        $payableTotalPaise = max(0, $grandTotalPaise - $giftCardDiscountPaise);

        $promise = $this->deliveryPromise->computeForOrder($store, $slotDate, $slotLabel);
        $promiseCfg = $this->deliveryPromise->configForStore($store);

        return [
            'available_lines' => $availableLines,
            'unavailable_lines' => $unavailableLines,
            'can_checkout' => $canCheckout,
            'stock_warnings' => $stockWarnings,
            'unavailable_reason' => $unavailableReason,
            'failure_code' => $failureCode,
            'fulfillment_preview' => $fulfillmentPreview,
            'item_count' => (int) array_sum(array_map(fn ($l) => (float) $l['qty'], $availableLines)),
            'subtotal_paise' => $subtotalPaise,
            'taxable_subtotal_paise' => $taxCalc['taxable_subtotal_paise'],
            'mrp_total_paise' => $mrpTotalPaise,
            'mrp_savings_paise' => $mrpSavingsPaise,
            'delivery_fee_paise' => $deliveryFeePaise,
            'standard_delivery_fee_paise' => $standardFeePaise,
            'free_delivery_above_paise' => $freeDeliveryAbovePaise,
            'free_delivery_gap_paise' => $freeDeliveryGapPaise,
            'packaging_fee_paise' => $packagingFeePaise,
            'cod_fee_paise' => $codFeePaise,
            'cod_fee_config_paise' => $codFeeConfigPaise,
            'cod_min_order_paise' => $codMinPaise,
            'cod_max_order_paise' => $codMaxPaise,
            'cod_eligible' => $codEligible,
            'cod_reason' => $codReason,
            'cod_instructions' => $codInstructions !== '' ? $codInstructions : null,
            'payment_method' => $resolvedPaymentMethod,
            'tip_paise' => $resolvedTipPaise,
            'cgst_paise' => $cgstPaise,
            'sgst_paise' => $sgstPaise,
            'igst_paise' => $igstPaise,
            'cess_paise' => $cessPaise,
            'is_interstate' => $taxCalc['is_interstate'],
            'tax_enabled' => (bool) ($taxCalc['tax_enabled'] ?? true),
            'tax_scope' => (string) ($taxCalc['tax_scope'] ?? 'per_product'),
            'tax_breakdown' => is_array($taxCalc['tax_breakdown'] ?? null) ? $taxCalc['tax_breakdown'] : [],
            'tax_paise' => $taxPaise,
            'tax_inclusive' => $inclusiveInMrp,
            'promo_discount_paise' => $promoDiscountPaise,
            'applied_promotions' => $appliedPromotions,
            'free_items' => $freeItems,
            'line_discounts' => $lineDiscounts,
            'coupon_discount_paise' => $couponDiscountPaise,
            'applied_coupon' => $appliedCoupon,
            'coupon_error' => $couponError,
            'gift_cards_enabled' => $giftCardsEnabled,
            'gift_card_discount_paise' => $giftCardDiscountPaise,
            'applied_gift_card' => $appliedGiftCard,
            'gift_card_error' => $giftCardError,
            'loyalty_discount_paise' => $loyaltyDiscountPaise,
            'loyalty_applied_points' => $loyaltyAppliedPoints,
            'loyalty_available_points' => $loyaltyAvailablePoints,
            'loyalty_enrolled' => $loyaltyEnrolled,
            'loyalty_eligible' => $loyaltyEligible,
            'discount_paise' => $totalDiscountPaise,
            'total_savings_paise' => $totalSavingsPaise,
            'grand_total_paise' => $grandTotalPaise,
            'payable_total_paise' => $payableTotalPaise,
            'min_order_paise' => $minOrderPaise,
            'max_order_paise' => $maxOrderPaise,
            'meets_min_order' => $meetsMinOrder,
            'exceeds_max_order' => $exceedsMaxOrder,
            'delivery_promise' => array_merge($promise, [
                'badge_label' => $promiseCfg['badge_label'],
                'summary_label' => $promiseCfg['summary_label'],
            ]),
        ];
    }

    /**
     * @param  list<array<string, mixed>>  $lines
     * @return array{ok: bool, coupon?: array<string, mixed>, discount_paise?: int, error?: string}
     */
    public function evaluateCoupon(string $tenantId, string $code, int $subtotalPaise, ?object $customer = null, ?string $phone = null, array $lines = []): array
    {
        $coupon = DB::table('coupons')
            ->where('tenant_id', $tenantId)
            ->where('code', strtoupper(trim($code)))
            ->first();

        if (! $coupon || $coupon->status !== 'active') {
            return ['ok' => false, 'error' => 'That coupon is not valid.'];
        }
        if ($coupon->expires_at && now()->startOfDay()->gt($coupon->expires_at)) {
            return ['ok' => false, 'error' => 'That coupon has expired.'];
        }
        if ($coupon->max_redemptions !== null && (int) $coupon->redeemed_count >= (int) $coupon->max_redemptions) {
            return ['ok' => false, 'error' => 'That coupon has been used up.'];
        }

        $minOrderPaise = (int) ($coupon->min_order_paise ?? 0);
        if ($minOrderPaise > 0 && $subtotalPaise < $minOrderPaise) {
            $minRupees = number_format($minOrderPaise / 100, 0);

            return ['ok' => false, 'error' => "Minimum order of ₹{$minRupees} required for {$coupon->code}."];
        }

        // Per-customer limit check
        $perCustomerLimit = isset($coupon->per_customer_limit) ? (int) $coupon->per_customer_limit : 0;
        if ($perCustomerLimit > 0 && Schema::hasTable('coupon_redemptions')) {
            $cleanPhone = $phone ? substr(preg_replace('/\D+/', '', $phone) ?? '', -10) : '';
            if (! $cleanPhone && $customer && ! empty($customer->phone_e164)) {
                $cleanPhone = substr(preg_replace('/\D+/', '', (string) $customer->phone_e164) ?? '', -10);
            }
            if ($customer || strlen($cleanPhone) === 10) {
                $usedCount = DB::table('coupon_redemptions')
                    ->where('tenant_id', $tenantId)
                    ->where('coupon_id', $coupon->id)
                    ->whereIn('status', ['reserved', 'applied'])
                    ->where(function ($q) use ($customer, $cleanPhone): void {
                        if ($customer) {
                            $q->where('customer_id', $customer->id);
                            if (strlen($cleanPhone) === 10) {
                                $q->orWhere('customer_phone', $cleanPhone);
                            }
                        } else {
                            $q->where('customer_phone', $cleanPhone);
                        }
                    })
                    ->count();
                if ($usedCount >= $perCustomerLimit) {
                    return ['ok' => false, 'error' => "You have already used {$coupon->code} the maximum number of times."];
                }
            }
        }

        // coupons.value is in whole RUPEES for fixed coupons (User Q5); supports line-aware BOGO coupons
        $maxDiscountPaise = isset($coupon->max_discount_paise) && $coupon->max_discount_paise !== null
            ? (int) $coupon->max_discount_paise
            : null;
        $off = app(PromotionEngineService::class)->evaluateLineAwareCouponDiscount($coupon, $subtotalPaise, $lines);

        return [
            'ok' => true,
            'discount_paise' => $off,
            'coupon' => [
                'id' => (string) $coupon->id,
                'code' => (string) $coupon->code,
                'kind' => (string) $coupon->kind,
                'value' => (int) $coupon->value,
                'description' => (string) ($coupon->description ?? ''),
                'min_order_paise' => $minOrderPaise,
                'max_discount_paise' => $maxDiscountPaise,
                'discount_paise' => $off,
            ],
        ];
    }

    private function resolveStockCheckStoreId(Store $store): string
    {
        $resolver = app(FulfillmentWarehouseResolver::class);
        $tenantCfg = TenantSettings::forTenant((string) $store->tenant_id);
        $source = (string) ($tenantCfg['online_fulfillment_source'] ?? 'stores');
        if (! in_array($source, ['warehouses', 'warehouse_then_store', 'smart_auto'], true)) {
            return (string) $store->id;
        }
        $ordered = $resolver->orderedOnlineWarehousesForStore($store);

        return $ordered->isNotEmpty() ? (string) $ordered->first()->id : (string) $store->id;
    }

    /**
     * Resolve all eligible fulfillment locations for this storefront under the active routing mode,
     * mirroring PlaceOrder::resolveFulfillingStore() 1:1.
     *
     * @return list<Store>
     */
    private function eligibleFulfillmentLocations(Store $store, string $fulfillmentSource): array
    {
        $resolver = app(FulfillmentWarehouseResolver::class);
        $hasOnlineCol = Schema::hasColumn('stores', 'accepts_online_orders');

        $orderedWarehouses = in_array($fulfillmentSource, ['warehouses', 'warehouse_then_store', 'smart_auto'], true)
            ? $resolver->orderedOnlineWarehousesForStore($store)
            : collect();

        if ($fulfillmentSource === 'warehouses') {
            return $orderedWarehouses->values()->all();
        }

        $storeAcceptsOnline = $hasOnlineCol ? (($store->accepts_online_orders ?? true) !== false) : true;
        $eligibleStores = collect();
        if ($storeAcceptsOnline && ($store->status ?? 'active') === 'active') {
            $eligibleStores->push($store);
        }
        $altStores = Store::query()
            ->where('tenant_id', $store->tenant_id)
            ->where('status', 'active')
            ->where('id', '!=', $store->id)
            ->where(fn ($q) => $q->whereNull('location_role')->orWhere('location_role', 'store'))
            ->when($hasOnlineCol, fn ($q) => $q->where('accepts_online_orders', true))
            ->orderByDesc('is_default')
            ->orderBy('name')
            ->get();
        foreach ($altStores as $alt) {
            $eligibleStores->push($alt);
        }

        $combined = [];
        $seen = [];
        $ordered = $fulfillmentSource === 'warehouse_then_store'
            ? $orderedWarehouses->concat($eligibleStores)
            : $eligibleStores->concat($orderedWarehouses);

        foreach ($ordered as $loc) {
            $id = (string) $loc->id;
            if (! isset($seen[$id])) {
                $seen[$id] = true;
                $combined[] = $loc;
            }
        }

        return $combined;
    }

    /**
     * Compute maximum single-location available stock for an item across all eligible fulfillment nodes.
     *
     * @param  list<Store>  $eligibleLocations
     */
    private function availableStockAcrossLocations(Store $store, StoreItem $item, string $fulfillmentSource, array $eligibleLocations): float
    {
        if (! $item->track_stock) {
            return 999999.0;
        }

        $orgStock = app(OrganizationCentralSupplyService::class)
            ->availableDirectOnlineStockForItem($store, $item);

        $resolver = app(FulfillmentWarehouseResolver::class);
        $comboStock = app(ComboStockService::class);
        $bestAvail = 0.0;

        foreach ($eligibleLocations as $loc) {
            $locItem = $resolver->findMatchingItem((string) $loc->id, $item);
            if (! $locItem) {
                continue;
            }
            $avail = $comboStock->isCombo($locItem)
                ? $comboStock->maxBuildableQty($locItem, (string) $loc->id)
                : $resolver->availableQtyForStoreItem((string) $loc->id, (string) $locItem->id);
            if ($avail > $bestAvail) {
                $bestAvail = $avail;
            }
        }

        return $orgStock !== null ? max($orgStock, $bestAvail) : $bestAvail;
    }

    private function availableStockForItem(StoreItem $item, string $stockStoreId): float
    {
        $store = Store::query()->find($item->store_id);
        if ($store) {
            $tenantCfg = TenantSettings::forTenant((string) $store->tenant_id);
            $source = (string) ($tenantCfg['online_fulfillment_source'] ?? 'stores');

            return $this->availableStockAcrossLocations($store, $item, $source, $this->eligibleFulfillmentLocations($store, $source));
        }

        $bal = DB::table('stock_balances')->where('store_item_id', $item->id)->first(['on_hand', 'reserved']);

        return $bal ? max(0.0, (float) $bal->on_hand - (float) $bal->reserved) : 0.0;
    }
}
