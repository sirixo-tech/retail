<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Customers\Services\StorefrontCustomerAuthService;
use App\Modules\Identity\Models\User;
use App\Modules\Inventory\Actions\ReserveStock;
use App\Modules\Orders\Actions\InvoiceOrder;
use App\Modules\Payments\Services\PaymentGatewayService;
use App\Modules\Pos\Models\TerminalDevice;
use App\Modules\Promotions\Services\GiftCardService;
use App\Modules\Tenancy\Models\Store;
use App\Support\Tenancy\TenantContext;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Mockery;
use Tests\TestCase;

class WaveP1OrdersAndStorefrontTest extends TestCase
{
    use RefreshDatabase;

    private string $tenantId = '';

    private string $storeId = '';

    private string $slug = 'wavep1mart';

    private string $ownerUserId = '';

    private string $itemId = '';

    private string $masterProductId = '';

    private function catalog(string $name): string
    {
        return DB::getDriverName() === 'pgsql' ? 'catalog.'.$name : 'catalog_'.$name;
    }

    private function bootMerchant(string $slug = 'wavep1mart', string $email = 'owner@wavep1mart.store', int $openingQty = 20): array
    {
        if (DB::table('users')->where('email', 'admin@selfx.test')->doesntExist()) {
            $this->seed();
        }

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $tax12Id = (string) (DB::table($this->catalog('tax_classes'))->where('gst_bps', 1200)->value('id')
            ?: DB::table($this->catalog('tax_classes'))->where('gst_bps', 500)->value('id'));
        $catId = (string) DB::table($this->catalog('categories'))->where('slug', 'staples')->value('id');

        $gtin = $slug === 'wavep1mart' ? '8901001900011' : '8901001900028';
        $p1 = $this->postJson('/api/v1/platform/catalog/products', [
            'name' => 'Premium Basmati 5kg',
            'gtin' => $gtin,
            'category_id' => $catId,
            'tax_class_id' => $tax12Id,
            'reference_mrp_paise' => 50000,
            'description' => 'Aged basmati rice 5kg.',
        ])->assertCreated();
        $masterProductId = (string) $p1->json('data.id');
        $this->postJson("/api/v1/platform/catalog/products/{$masterProductId}/publish")->assertOk();

        $tenantRes = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Asha Rao',
            'email' => $email,
            'password' => 'first-pass-1',
            'business_name' => 'Wave P1 Mart '.$slug,
            'slug' => $slug,
            'kind' => 'single_store',
            'plan_code' => 'enterprise',
        ])->assertCreated();
        $tenantId = (string) $tenantRes->json('data.id');

        $store = Store::query()->withoutGlobalScopes()->where('tenant_id', $tenantId)->firstOrFail();
        $storeId = (string) $store->id;

        // Place store in Karnataka (29) for deterministic intra-state vs inter-state GST checks
        DB::table('stores')->where('id', $storeId)->update([
            'state_code' => '29',
            'pincode' => '560001',
            'gstin' => '29ABCDE1234F1Z5',
            'updated_at' => now(),
        ]);

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => $email,
            'password' => 'first-pass-1',
            'slug' => $slug,
        ])->assertOk();
        $this->changeRequiredPassword();
        $this->enableStorefront();

        // Enable online returns on store settings so return tests exercise full RMA flow
        $sObj = Store::query()->withoutGlobalScopes()->findOrFail($storeId);
        $sSettings = is_array($sObj->settings) ? $sObj->settings : [];
        $sSettings['online_store']['returns'] = [
            'enabled' => true,
            'returnWindowDays' => 7,
            'requirePhotoEvidence' => false,
            'requireCustomerNote' => false,
            'allowedRefundMethods' => ['original_gateway', 'upi', 'cash', 'bank_transfer'],
        ];
        DB::table('stores')->where('id', $storeId)->update(['settings' => json_encode($sSettings)]);

        $ownerUserId = (string) DB::table('users')->where('email', $email)->value('id');

        $this->postJson("/api/v1/stores/{$storeId}/items/from-catalog", [
            'margin_bps' => 0,
            'items' => [['master_product_id' => $masterProductId, 'opening_qty' => $openingQty]],
        ])->assertOk();

        $itemId = (string) DB::table('store_items')->where('store_id', $storeId)->value('id');
        DB::table('store_items')->where('id', $itemId)->update([
            'online_visible' => true,
            'is_available' => true,
            'is_returnable' => true,
            'return_window_days' => 7,
        ]);
        DB::table('store_item_prices')->where('store_item_id', $itemId)->update([
            'selling_price_paise' => 50000,
            'mrp_paise' => 50000,
            'starts_at' => now()->subHour(),
            'ends_at' => null,
        ]);

        // Ensure store has an invoice_series row so InvoiceOrder runs cleanly
        if (DB::table('invoice_series')->where('store_id', $storeId)->doesntExist()) {
            DB::table('invoice_series')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'store_id' => $storeId,
                'kind' => 'sale',
                'prefix' => 'INV',
                'financial_year' => '2026-27',
                'next_number' => 1,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        // Configure test-mode Razorpay gateway so storefront prepaid checkout succeeds cleanly
        if (DB::table('payment_gateways')->where('store_id', $storeId)->where('provider', 'razorpay')->doesntExist()) {
            DB::table('payment_gateways')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'store_id' => $storeId,
                'provider' => 'razorpay',
                'mode' => 'test',
                'status' => 'active',
                'credentials_ciphertext' => Crypt::encryptString(json_encode([
                    'key_id' => 'rzp_test_wavep1',
                    'key_secret' => 'rzp_test_secret_wavep1',
                ])),
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
        Http::fake([
            'https://api.razorpay.com/v1/payment_links*' => Http::response([
                'id' => 'plink_test_wavep1',
                'short_url' => 'https://rzp.io/i/test_wavep1',
                'status' => 'created',
            ], 200),
            'https://api.razorpay.com/v1/orders*' => Http::response([
                'id' => 'order_rzp_wavep1',
                'status' => 'created',
            ], 200),
        ]);

        if ($slug === 'wavep1mart') {
            $this->tenantId = $tenantId;
            $this->storeId = $storeId;
            $this->slug = $slug;
            $this->ownerUserId = $ownerUserId;
            $this->itemId = $itemId;
            $this->masterProductId = $masterProductId;
        }

        return [
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'slug' => $slug,
            'owner_user_id' => $ownerUserId,
            'item_id' => $itemId,
            'master_product_id' => $masterProductId,
        ];
    }

    private function createAuthenticatedCustomer(string $tenantId, string $storeId, string $phone10 = '9876501234', string $name = 'Neha Sharma'): array
    {
        $customerId = (string) Str::uuid7();
        DB::table('customers')->insert([
            'id' => $customerId,
            'tenant_id' => $tenantId,
            'name' => $name,
            'phone_e164' => $phone10,
            'loyalty_points' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $plainToken = 'cust_tok_'.Str::random(32);
        DB::table('customer_sessions')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'customer_id' => $customerId,
            'token_hash' => hash('sha256', $plainToken),
            'expires_at' => now()->addDays(7),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return ['customer_id' => $customerId, 'token' => $plainToken, 'phone' => $phone10];
    }

    private function createDriverForTenant(string $tenantId, string $storeId): array
    {
        $driverUserId = (string) Str::uuid7();
        $driverEmail = 'driver+'.Str::lower(Str::random(6)).'@wavep1mart.store';
        DB::table('users')->insert([
            'id' => $driverUserId,
            'kind' => 'staff',
            'status' => 'active',
            'name' => 'Raju Rider',
            'email' => $driverEmail,
            'password' => Hash::make('secret123'),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $deliveryRoleId = DB::table('roles')->where('name', 'delivery')->value('id');
        if ($deliveryRoleId) {
            DB::table('model_has_roles')->insert([
                'id' => (string) Str::uuid7(),
                'role_id' => $deliveryRoleId,
                'model_type' => User::class,
                'model_id' => $driverUserId,
                'tenant_id' => $tenantId,
            ]);
        }

        $staffProfileId = (string) Str::uuid7();
        DB::table('staff_profiles')->insert([
            'id' => $staffProfileId,
            'tenant_id' => $tenantId,
            'user_id' => $driverUserId,
            'display_name' => 'Raju Rider',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $payload = base64_encode((string) json_encode([
            'tenant_id' => $tenantId,
            'staff_id' => $staffProfileId,
            'exp' => now()->addDay()->timestamp,
        ]));
        $driverToken = $payload.'.'.hash_hmac('sha256', $payload, (string) config('app.key'));

        return [
            'user_id' => $driverUserId,
            'staff_profile_id' => $staffProfileId,
            'token' => $driverToken,
        ];
    }

    /**
     * CRIT-11: Prepaid order already invoiced (sale_id set, reservation converted) MUST transition
     * accepted -> packing idempotently without double-reserving or throwing 422 insufficient stock.
     */
    public function test_crit_11_prepaid_order_invoiced_on_accept_transitions_to_packing_without_double_reserve_or_422(): void
    {
        $this->bootMerchant(openingQty: 2);

        $checkoutRes = $this->postJson("/api/v1/public/stores/{$this->slug}/checkout", [
            'customer_name' => 'Prepaid Buyer',
            'customer_phone' => '9876511111',
            'fulfillment' => 'delivery',
            'payment_method' => 'razorpay',
            'address' => '12 MG Road, Bengaluru',
            'pincode' => '560001',
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 2]],
        ])->assertCreated();
        $orderId = (string) $checkoutRes->json('data.id');

        // Simulate gateway payment capture -> status placed + payment_status captured
        DB::table('orders')->where('id', $orderId)->update([
            'status' => 'placed',
            'payment_status' => 'captured',
            'updated_at' => now(),
        ]);

        // Accept order -> invoices & converts stock reservation (on_hand=0, reserved=0, sale_id set)
        $this->postJson("/api/v1/orders/{$orderId}/transitions", ['to' => 'accepted'])->assertOk();

        $afterAccept = DB::table('orders')->where('id', $orderId)->first();
        $this->assertNotNull($afterAccept->sale_id);
        $balAfterAccept = DB::table('stock_balances')->where('store_item_id', $this->itemId)->first();
        $this->assertEquals(0.0, (float) $balAfterAccept->on_hand);
        $this->assertEquals(0.0, (float) $balAfterAccept->reserved);
        $this->assertSame('converted', (string) DB::table('stock_reservations')->where('order_id', $orderId)->value('status'));

        // Transition accepted -> packing when remaining stock is 0: MUST succeed (200), NOT 422!
        $this->postJson("/api/v1/orders/{$orderId}/transitions", ['to' => 'packing'])
            ->assertOk()
            ->assertJsonPath('data.status', 'packing');

        // Direct ReserveStock::reserve() call must ALSO be strictly idempotent
        app(ReserveStock::class)->reserve(DB::table('orders')->where('id', $orderId)->first());

        $balAfterPacking = DB::table('stock_balances')->where('store_item_id', $this->itemId)->first();
        $this->assertEquals(0.0, (float) $balAfterPacking->on_hand);
        $this->assertEquals(0.0, (float) $balAfterPacking->reserved);
        $this->assertSame(1, DB::table('stock_reservations')->where('order_id', $orderId)->count());
    }

    /**
     * CRIT-12: Unpaid awaiting_payment orders CANNOT transition into accepted/packing/delivered,
     * and updateDeliveryStatus enforces canonical FSM + triggers InvoiceOrder & stock deduction on delivery.
     */
    public function test_crit_12_awaiting_payment_unpaid_blocked_and_delivery_status_enforces_fsm_and_invoicing(): void
    {
        $this->bootMerchant(openingQty: 10);
        $driver = $this->createDriverForTenant($this->tenantId, $this->storeId);

        // Part A: Unpaid awaiting_payment order cannot be accepted, packed, or delivered
        $unpaidOrderId = (string) $this->postJson("/api/v1/public/stores/{$this->slug}/checkout", [
            'customer_name' => 'Unpaid Guest',
            'customer_phone' => '9876522222',
            'fulfillment' => 'delivery',
            'payment_method' => 'razorpay',
            'address' => '100 Indiranagar, Bengaluru',
            'pincode' => '560038',
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertCreated()->json('data.id');

        $this->assertSame('awaiting_payment', (string) DB::table('orders')->where('id', $unpaidOrderId)->value('status'));

        foreach (['accepted', 'packing', 'ready', 'out_for_delivery', 'delivered'] as $illegalTarget) {
            $this->postJson("/api/v1/orders/{$unpaidOrderId}/transitions", ['to' => $illegalTarget])
                ->assertStatus(409)
                ->assertJsonPath('error.code', 'conflict.unpaid_order');
        }

        // Delivery status endpoint MUST also refuse delivering an unpaid awaiting_payment order
        $this->postJson("/api/v1/delivery/orders/{$unpaidOrderId}/status", [
            'status' => 'delivered',
        ])->assertStatus(422)->assertJsonPath('error.code', 'conflict.unpaid_order');

        $this->assertSame('awaiting_payment', (string) DB::table('orders')->where('id', $unpaidOrderId)->value('status'));
        $this->assertNull(DB::table('orders')->where('id', $unpaidOrderId)->value('sale_id'));

        // Part B: COD order updateDeliveryStatus MUST enforce canonical FSM (no placed -> out_for_delivery / delivered skip)
        // and when delivered canonically MUST invoke InvoiceOrder + deduct stock!
        $codOrderId = (string) $this->postJson("/api/v1/public/stores/{$this->slug}/checkout", [
            'customer_name' => 'COD Buyer',
            'customer_phone' => '9876533333',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '22 Koramangala, Bengaluru',
            'pincode' => '560034',
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 2]],
        ])->assertCreated()->json('data.id');

        // Jumping directly placed -> out_for_delivery (FSM violation) MUST be rejected with conflict.transition!
        $this->postJson("/api/v1/delivery/orders/{$codOrderId}/status", [
            'status' => 'out_for_delivery',
        ])->assertStatus(422)->assertJsonPath('error.code', 'conflict.transition');

        // Jumping directly placed -> delivered via updateDeliveryStatus MUST be blocked (OTP/FSM enforced!)
        $directDeliver = $this->postJson("/api/v1/delivery/orders/{$codOrderId}/status", [
            'status' => 'delivered',
            'mark_paid' => true,
        ]);
        $this->assertContains($directDeliver->getStatusCode(), [409, 422]);
        $this->assertNull(DB::table('orders')->where('id', $codOrderId)->value('sale_id'));

        // Canonical flow: placed -> accepted -> packing -> ready -> assign -> out_for_delivery -> delivered
        $this->postJson("/api/v1/orders/{$codOrderId}/transitions", ['to' => 'accepted'])->assertOk();
        $this->postJson("/api/v1/orders/{$codOrderId}/transitions", ['to' => 'packing'])->assertOk();
        $this->postJson("/api/v1/orders/{$codOrderId}/transitions", ['to' => 'ready'])->assertOk();
        $this->postJson("/api/v1/delivery/orders/{$codOrderId}/assign", [
            'staff_id' => $driver['staff_profile_id'],
        ])->assertOk();
        $this->postJson("/api/v1/delivery/orders/{$codOrderId}/status", [
            'status' => 'out_for_delivery',
        ])->assertOk();

        // Read encrypted OTP generated by PlaceOrder::transition('out_for_delivery')
        $encOtp = (string) DB::table('deliveries')->where('order_id', $codOrderId)->value('otp_encrypted');
        $this->assertNotEmpty($encOtp);
        $plainOtp = Crypt::decryptString($encOtp);

        $this->postJson("/api/v1/delivery/orders/{$codOrderId}/status", [
            'status' => 'delivered',
            'mark_paid' => true,
            'otp' => $plainOtp,
        ])->assertOk()
            ->assertJsonPath('data.status', 'delivered')
            ->assertJsonPath('data.payment_status', 'captured');

        $deliveredOrder = DB::table('orders')->where('id', $codOrderId)->first();
        $this->assertNotNull($deliveredOrder->sale_id, 'updateDeliveryStatus(delivered) MUST create GST sale invoice');

        // Stock converted & deducted: opening 10 -> 1 reserved by unpaidOrder + 2 deducted by codOrder => on_hand = 8, reserved = 1
        $bal = DB::table('stock_balances')->where('store_item_id', $this->itemId)->first();
        $this->assertEquals(8.0, (float) $bal->on_hand);
        $this->assertEquals(1.0, (float) $bal->reserved);
    }

    /**
     * CRIT-13: Store Display Reject via /cancel triggers full refunds/restorations,
     * 12h cutoff keeps overnight & scheduled open orders visible, and Split-Order Leg 2 is visible on Branch B & restocks Branch B on return.
     */
    public function test_crit_13_store_display_reject_overnight_cutoff_and_split_order_leg2_visibility_and_restock(): void
    {
        $this->bootMerchant(openingQty: 15);
        $cust = $this->createAuthenticatedCustomer($this->tenantId, $this->storeId, '9876544444', 'Meera Pillai');

        // Issue a ₹200 Gift Card
        $gcService = app(GiftCardService::class);
        $gc = app(TenantContext::class)->actingAsTenant($this->tenantId, fn () => $gcService->issue($this->tenantId, [
            'store_id' => $this->storeId,
            'initial_amount_paise' => 20000,
            'recipient_name' => 'Meera Pillai',
            'recipient_phone' => '9876544444',
            'pin' => '1234',
        ]));

        // Place COD + Gift Card partial order
        $orderRes = $this->withHeader('X-Customer-Session-Token', $cust['token'])
            ->postJson("/api/v1/public/stores/{$this->slug}/checkout", [
                'customer_name' => 'Meera Pillai',
                'customer_phone' => '9876544444',
                'fulfillment' => 'delivery',
                'payment_method' => 'cod',
                'gift_card_code' => $gc['code'],
                'gift_card_pin' => '1234',
                'address' => '45 HSR Layout, Bengaluru',
                'pincode' => '560102',
                'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
            ])->assertCreated();
        $rejectOrderId = (string) $orderRes->json('data.id');

        $this->assertSame(0, (int) DB::table('gift_cards')->where('id', $gc['id'])->value('balance_paise'));

        // Store Display Reject calls POST /api/v1/orders/{id}/cancel with target_status=rejected & refund=true
        $this->postJson("/api/v1/orders/{$rejectOrderId}/cancel", [
            'target_status' => 'rejected',
            'refund' => true,
            'reason' => 'Item out of fresh stock',
        ])->assertOk()->assertJsonPath('data.status', 'rejected');

        // Gift card balance MUST be restored to ₹200 (20000 paise)
        $this->assertSame(20000, (int) DB::table('gift_cards')->where('id', $gc['id'])->value('balance_paise'));

        // Overnight (>12h old) active order MUST remain visible on Store Display
        $overnightId = (string) $this->postJson("/api/v1/public/stores/{$this->slug}/checkout", [
            'customer_name' => 'Overnight Shopper',
            'customer_phone' => '9876544445',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '88 Jayanagar, Bengaluru',
            'pincode' => '560011',
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertCreated()->json('data.id');
        DB::table('orders')->where('id', $overnightId)->update([
            'created_at' => now()->subHours(28),
            'updated_at' => now()->subHours(28),
        ]);

        $sdsList = $this->getJson("/api/v1/orders?context=store_display&store_id={$this->storeId}")->assertOk();
        $sdsIds = collect($sdsList->json('data'))->pluck('id')->all();
        $this->assertContains($overnightId, $sdsIds, 'Overnight (>12h) active order must stay visible on Store Display');

        // Split-Order Leg 2 visibility on Branch B & return restock to Branch B
        $branchBRes = $this->postJson('/api/v1/stores', [
            'name' => 'Wave P1 Branch B',
            'location_role' => 'store',
        ])->assertCreated();
        $branchBId = (string) $branchBRes->json('data.id');

        $this->postJson("/api/v1/stores/{$branchBId}/items/from-catalog", [
            'margin_bps' => 0,
            'items' => [['master_product_id' => $this->masterProductId, 'opening_qty' => 10]],
        ])->assertOk();
        $branchBItemId = (string) DB::table('store_items')->where('store_id', $branchBId)->value('id');
        DB::table('store_item_prices')->where('store_item_id', $branchBItemId)->update([
            'selling_price_paise' => 50000,
            'mrp_paise' => 50000,
            'starts_at' => now()->subHour(),
        ]);

        // Seed a 2-leg split order: Leg 1 on Branch A, Leg 2 on Branch B
        $splitOrderId = (string) Str::uuid7();
        $leg1Id = (string) Str::uuid7();
        $leg2Id = (string) Str::uuid7();
        $line1Id = (string) Str::uuid7();
        $line2Id = (string) Str::uuid7();

        DB::table('orders')->insert([
            'id' => $splitOrderId,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'allocated_store_id' => $this->storeId,
            'number' => 'ORD-SPLIT-P1',
            'customer_name' => 'Split Customer',
            'customer_phone' => '9876544446',
            'fulfillment' => 'delivery',
            'status' => 'accepted',
            'packing_status' => 'new',
            'payment_method' => 'cod',
            'payment_status' => 'unpaid',
            'subtotal_paise' => 100000,
            'delivery_fee_paise' => 0,
            'discount_paise' => 0,
            'total_paise' => 100000,
            'is_split_order' => true,
            'fulfillment_count' => 2,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('order_fulfillments')->insert([
            [
                'id' => $leg1Id,
                'tenant_id' => $this->tenantId,
                'order_id' => $splitOrderId,
                'store_id' => $this->storeId,
                'leg_index' => 1,
                'fulfillment_number' => 'ORD-SPLIT-P1-A',
                'status' => 'accepted',
                'subtotal_paise' => 50000,
                'created_at' => now(),
                'updated_at' => now(),
            ],
            [
                'id' => $leg2Id,
                'tenant_id' => $this->tenantId,
                'order_id' => $splitOrderId,
                'store_id' => $branchBId,
                'leg_index' => 2,
                'fulfillment_number' => 'ORD-SPLIT-P1-B',
                'status' => 'accepted',
                'subtotal_paise' => 50000,
                'created_at' => now(),
                'updated_at' => now(),
            ],
        ]);
        DB::table('order_lines')->insert([
            [
                'id' => $line1Id,
                'tenant_id' => $this->tenantId,
                'order_id' => $splitOrderId,
                'order_fulfillment_id' => $leg1Id,
                'store_item_id' => $this->itemId,
                'name_snapshot' => 'Premium Basmati 5kg (Branch A)',
                'qty' => 1,
                'unit_price_paise' => 50000,
                'created_at' => now(),
                'updated_at' => now(),
            ],
            [
                'id' => $line2Id,
                'tenant_id' => $this->tenantId,
                'order_id' => $splitOrderId,
                'order_fulfillment_id' => $leg2Id,
                'store_item_id' => $branchBItemId,
                'name_snapshot' => 'Premium Basmati 5kg (Branch B)',
                'qty' => 1,
                'unit_price_paise' => 50000,
                'created_at' => now(),
                'updated_at' => now(),
            ],
        ]);

        // Branch B Store Display MUST list the split order scoped to Leg 2!
        $branchBSds = $this->getJson("/api/v1/orders?context=store_display&store_id={$branchBId}")->assertOk();
        $foundSplit = collect($branchBSds->json('data'))->firstWhere('id', $splitOrderId);
        $this->assertNotNull($foundSplit, 'Split-order Leg 2 must appear on Branch B Store Display');
        $this->assertSame($branchBId, $foundSplit['active_fulfillment']['store_id'] ?? null);
        $this->assertCount(1, $foundSplit['lines']);
        $this->assertSame($branchBItemId, $foundSplit['lines'][0]['store_item_id']);

        // Branch B pick-list MUST also succeed and include Leg 2 item
        $pickRes = $this->getJson("/api/v1/pick-list?store_id={$branchBId}")->assertOk();
        $this->assertNotEmpty($pickRes->json('data'));

        // Mark split order delivered & test Leg 2 return restocks Branch B (not Branch A!)
        DB::table('orders')->where('id', $splitOrderId)->update([
            'status' => 'delivered',
            'payment_status' => 'captured',
            'delivered_at' => now(),
            'updated_at' => now(),
        ]);
        $branchBBeforeReturn = (float) DB::table('stock_balances')->where('store_id', $branchBId)->where('store_item_id', $branchBItemId)->value('on_hand');
        $branchABeforeReturn = (float) DB::table('stock_balances')->where('store_id', $this->storeId)->where('store_item_id', $this->itemId)->value('on_hand');

        $splitTrackTok = app(StorefrontCustomerAuthService::class)->makeOrderTrackingToken($splitOrderId, $this->tenantId);
        $rmaCreate = $this->postJson("/api/v1/public/stores/{$this->slug}/orders/ORD-SPLIT-P1/returns", [
            'phone' => '9876544446',
            'tracking_token' => $splitTrackTok,
            'reason_code' => 'damaged',
            'refund_method' => 'original_gateway',
            'lines' => [['store_item_id' => $branchBItemId, 'qty' => 1]],
        ])->assertCreated();
        $returnId = (string) $rmaCreate->json('data.return.id');
        $returnLineId = (string) DB::table('order_return_lines')->where('order_return_id', $returnId)->value('id');

        $this->postJson("/api/v1/order-returns/{$returnId}/review", ['decision' => 'approve'])->assertOk();
        $this->postJson("/api/v1/order-returns/{$returnId}/inspect-refund", [
            'refund_method' => 'cash',
            'lines' => [[
                'line_id' => $returnLineId,
                'qty_restocked' => 1,
                'qty_damaged' => 0,
            ]],
        ])->assertOk();

        $branchBAfterReturn = (float) DB::table('stock_balances')->where('store_id', $branchBId)->where('store_item_id', $branchBItemId)->value('on_hand');
        $branchAAfterReturn = (float) DB::table('stock_balances')->where('store_id', $this->storeId)->where('store_item_id', $this->itemId)->value('on_hand');
        $this->assertEquals($branchBBeforeReturn + 1.0, $branchBAfterReturn, 'Split-order Leg 2 return MUST restock Branch B');
        $this->assertEquals($branchABeforeReturn, $branchAAfterReturn, 'Split-order Leg 2 return MUST NOT restock Branch A');
    }

    /**
     * CRIT-13 & CRIT-19: Idempotent split-tender (Gift Card + Gateway) return refund on retry
     * AND exact proportional GST tax columns on order_returns and sale_credit_notes (both intra-state & inter-state).
     */
    public function test_crit_13_and_19_idempotent_split_tender_return_refund_and_gst_credit_note_tax_breakdown(): void
    {
        $this->bootMerchant(openingQty: 20);
        $cust = $this->createAuthenticatedCustomer($this->tenantId, $this->storeId, '9876555555', 'Rohan Verma');

        // Issue ₹100 Gift Card (10000 paise)
        $gcService = app(GiftCardService::class);
        $gc = app(TenantContext::class)->actingAsTenant($this->tenantId, fn () => $gcService->issue($this->tenantId, [
            'store_id' => $this->storeId,
            'initial_amount_paise' => 10000,
            'recipient_name' => 'Rohan Verma',
            'recipient_phone' => '9876555555',
            'pin' => '4321',
        ]));

        // Place intra-state (Karnataka -> Karnataka) prepaid order with ₹100 GC + ₹400 Razorpay = ₹500 total
        $intraRes = $this->withHeader('X-Customer-Session-Token', $cust['token'])
            ->postJson("/api/v1/public/stores/{$this->slug}/checkout", [
                'customer_name' => 'Rohan Verma',
                'customer_phone' => '9876555555',
                'fulfillment' => 'delivery',
                'payment_method' => 'razorpay',
                'gift_card_code' => $gc['code'],
                'gift_card_pin' => '4321',
                'address' => '14 Church Street, Bengaluru',
                'state' => 'Karnataka',
                'pincode' => '560001',
                'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
            ])->assertCreated();
        $intraOrderId = (string) $intraRes->json('data.id');
        $intraOrderNumber = (string) $intraRes->json('data.number');

        // Mark gateway payment captured + insert payments row + invoice + deliver
        DB::table('payments')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'order_id' => $intraOrderId,
            'provider' => 'razorpay',
            'mode' => 'test',
            'amount_paise' => 40000,
            'status' => 'captured',
            'provider_reference' => 'pay_rzp_split_001',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('orders')->where('id', $intraOrderId)->update([
            'status' => 'placed',
            'payment_status' => 'captured',
            'updated_at' => now(),
        ]);
        $this->postJson("/api/v1/orders/{$intraOrderId}/transitions", ['to' => 'accepted'])->assertOk();
        DB::table('orders')->where('id', $intraOrderId)->update([
            'status' => 'delivered',
            'delivered_at' => now(),
            'updated_at' => now(),
        ]);

        // Submit full return & approve
        $rmaRes = $this->withHeader('X-Customer-Session-Token', $cust['token'])
            ->postJson("/api/v1/public/stores/{$this->slug}/orders/{$intraOrderNumber}/returns", [
                'reason_code' => 'defective',
                'refund_method' => 'original_gateway',
                'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
            ])->assertCreated();
        $returnId = (string) $rmaRes->json('data.return.id');
        $returnLineId = (string) DB::table('order_return_lines')->where('order_return_id', $returnId)->value('id');
        $this->postJson("/api/v1/order-returns/{$returnId}/review", ['decision' => 'approve'])->assertOk();

        // Single gateway mock across Attempt 1 (fail) & Attempt 2 (succeed):
        // verifies gateway is ONLY asked to refund ₹400 (non-GC remainder) on BOTH attempts and Gift Card is NEVER double-restored!
        $gwMock = Mockery::mock(PaymentGatewayService::class);
        $gwMock->shouldReceive('refundPayment')
            ->twice()
            ->with(
                Mockery::type(Store::class),
                Mockery::on(static fn ($p): bool => is_object($p) && (string) ($p->provider_reference ?? '') === 'pay_rzp_split_001'),
                40000,
                Mockery::type('string'),
            )
            ->andReturn(
                ['success' => false, 'error' => 'Gateway temporary timeout'],
                ['success' => true, 'refund_reference' => 'rfnd_rzp_ok_001', 'error' => null],
            );
        $this->app->instance(PaymentGatewayService::class, $gwMock);

        $attempt1 = $this->withHeader('Idempotency-Key', (string) Str::uuid7())
            ->postJson("/api/v1/order-returns/{$returnId}/inspect-refund", [
                'refund_method' => 'original_gateway',
                'lines' => [['line_id' => $returnLineId, 'qty_restocked' => 1, 'qty_damaged' => 0]],
            ])->assertOk();
        $attempt1->assertJsonPath('data.return.refund_status', 'failed');

        // Gift Card was restored ₹100 on Attempt 1
        $this->assertSame(10000, (int) DB::table('gift_cards')->where('id', $gc['id'])->value('balance_paise'));
        $this->assertSame(1, DB::table('gift_card_transactions')->where('gift_card_id', $gc['id'])->where('type', 'refund_restore')->count());

        // Attempt 2 (retry): Gateway succeeds — MUST NOT double-restore Gift Card, MUST refund ONLY ₹400!
        $attempt2 = $this->withHeader('Idempotency-Key', (string) Str::uuid7())
            ->postJson("/api/v1/order-returns/{$returnId}/inspect-refund", [
                'refund_method' => 'original_gateway',
                'lines' => [['line_id' => $returnLineId, 'qty_restocked' => 1, 'qty_damaged' => 0]],
            ])->assertOk();
        $attempt2->assertJsonPath('data.return.refund_status', 'refunded')
            ->assertJsonPath('data.return.status', 'refunded');

        // Gift Card balance MUST STILL be strictly 10000 (NOT 20000!)
        $this->assertSame(10000, (int) DB::table('gift_cards')->where('id', $gc['id'])->value('balance_paise'));
        $this->assertSame(1, DB::table('gift_card_transactions')->where('gift_card_id', $gc['id'])->where('type', 'refund_restore')->count());

        // Verify intra-state GST columns populated on order_returns AND sale_credit_notes
        $retRow = DB::table('order_returns')->where('id', $returnId)->first();
        $this->assertGreaterThan(0, (int) $retRow->taxable_paise);
        $this->assertGreaterThan(0, (int) $retRow->tax_paise);
        $this->assertGreaterThan(0, (int) $retRow->cgst_paise);
        $this->assertSame((int) $retRow->cgst_paise, (int) $retRow->sgst_paise);
        $this->assertSame(0, (int) $retRow->igst_paise);
        $this->assertSame((int) $retRow->refund_amount_paise, (int) $retRow->taxable_paise + (int) $retRow->tax_paise);

        $cnRow = DB::table('sale_credit_notes')->where('sale_id', DB::table('orders')->where('id', $intraOrderId)->value('sale_id'))->first();
        $this->assertNotNull($cnRow);
        $this->assertSame((int) $retRow->taxable_paise, (int) $cnRow->taxable_paise);
        $this->assertSame((int) $retRow->tax_paise, (int) $cnRow->tax_paise);
        $this->assertSame((int) $retRow->cgst_paise, (int) $cnRow->cgst_paise);
        $this->assertSame((int) $retRow->sgst_paise, (int) $cnRow->sgst_paise);
        $this->assertSame(0, (int) $cnRow->igst_paise);

        // Inter-state (Karnataka -> Maharashtra) return MUST record IGST on both order_returns and sale_credit_notes
        $interRes = $this->postJson("/api/v1/public/stores/{$this->slug}/checkout", [
            'customer_name' => 'Mumbai Buyer',
            'customer_phone' => '9876555556',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '10 Marine Drive, Mumbai',
            'state' => 'Maharashtra',
            'pincode' => '400001',
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertCreated();
        $interOrderId = (string) $interRes->json('data.id');
        $interOrderNumber = (string) $interRes->json('data.number');

        DB::table('orders')->where('id', $interOrderId)->update([
            'status' => 'delivered',
            'payment_status' => 'captured',
            'delivered_at' => now(),
            'updated_at' => now(),
        ]);
        app(TenantContext::class)->actingAsTenant($this->tenantId, function () use ($interOrderId): void {
            $ord = DB::table('orders')->where('id', $interOrderId)->first();
            app(InvoiceOrder::class)->create($ord);
        });

        $interRma = $this->postJson("/api/v1/public/stores/{$this->slug}/orders/{$interOrderNumber}/returns", [
            'phone' => '9876555556',
            'reason_code' => 'wrong_item',
            'refund_method' => 'cash',
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertCreated();
        $interRetId = (string) $interRma->json('data.return.id');
        $interRetLineId = (string) DB::table('order_return_lines')->where('order_return_id', $interRetId)->value('id');
        $this->postJson("/api/v1/order-returns/{$interRetId}/review", ['decision' => 'approve'])->assertOk();
        $this->withHeader('Idempotency-Key', (string) Str::uuid7())
            ->postJson("/api/v1/order-returns/{$interRetId}/inspect-refund", [
                'refund_method' => 'cash',
                'lines' => [['line_id' => $interRetLineId, 'qty_restocked' => 1, 'qty_damaged' => 0]],
            ])->assertOk();

        $interRetRow = DB::table('order_returns')->where('id', $interRetId)->first();
        $this->assertGreaterThan(0, (int) $interRetRow->igst_paise);
        $this->assertSame(0, (int) $interRetRow->cgst_paise);
        $this->assertSame(0, (int) $interRetRow->sgst_paise);

        $interCn = DB::table('sale_credit_notes')->where('sale_id', DB::table('orders')->where('id', $interOrderId)->value('sale_id'))->first();
        $this->assertNotNull($interCn);
        $this->assertSame((int) $interRetRow->igst_paise, (int) $interCn->igst_paise);
        $this->assertSame(0, (int) $interCn->cgst_paise);
        $this->assertSame(0, (int) $interCn->sgst_paise);
    }

    /**
     * CRIT-14, CRIT-19, CRIT-23, HIGH-07, HIGH-08:
     * - Guest verify-payment requires & succeeds with tracking_token
     * - Inter-state state passthrough on /cart/quote & /checkout computes IGST
     * - Shared promo+coupon code does NOT double-stack in /cart/quote
     * - Closed store blocks Central Supply routing when allow_scheduled_orders_when_closed=false
     * - COD loyalty earning deferred strictly to delivered
     * - Delivery Chat tenant-scoped (collision-proof across tenants) & masked phone redaction in driver chat/inbox/thread
     * - Customer phone update verifies against customer_otps (not phone_otps)
     */
    public function test_crit_14_crit_19_crit_23_high_07_high_08_storefront_quote_checkout_cod_loyalty_chat_and_phone_otp(): void
    {
        $this->bootMerchant(openingQty: 30);

        // 1. CRIT-19: Inter-state IGST on /cart/quote and guest /checkout
        $quoteInter = $this->postJson("/api/v1/public/stores/{$this->slug}/cart/quote", [
            'state' => 'Maharashtra',
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertOk();
        $this->assertGreaterThan(0, (int) $quoteInter->json('data.igst_paise'));
        $this->assertSame(0, (int) $quoteInter->json('data.cgst_paise'));
        $this->assertSame(0, (int) $quoteInter->json('data.sgst_paise'));

        // Shared code promo + coupon must NOT double-stack in /cart/quote
        DB::table('promotions')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'name' => 'Save 10 Promo',
            'code' => 'SAVE10',
            'promo_type' => 'discount',
            'status' => 'active',
            'is_active' => true,
            'discount_type' => 'percent',
            'get_discount_bps' => 1000,
            'channels' => json_encode(['all']),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('coupons')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'code' => 'SAVE10',
            'kind' => 'percent',
            'value' => 10,
            'min_order_paise' => 0,
            'max_discount_paise' => 10000,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $noDoubleStack = $this->postJson("/api/v1/public/stores/{$this->slug}/cart/quote", [
            'coupon_code' => 'SAVE10',
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertOk();
        $this->assertSame(5000, (int) $noDoubleStack->json('data.promo_discount_paise'));
        $this->assertSame(0, (int) $noDoubleStack->json('data.coupon_discount_paise'), 'Same code must never double-stack promo + coupon');

        // 2. CRIT-14: Guest prepaid checkout + verify-payment requires & succeeds with tracking_token
        $guestPrepaid = $this->postJson("/api/v1/public/stores/{$this->slug}/checkout", [
            'customer_name' => 'Guest Interstate',
            'customer_phone' => '9876566661',
            'fulfillment' => 'delivery',
            'payment_method' => 'razorpay',
            'address' => '12 Bandra West, Mumbai',
            'state' => 'Maharashtra',
            'pincode' => '400050',
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertCreated();
        $guestOrderId = (string) $guestPrepaid->json('data.id');
        $guestTrackingToken = (string) $guestPrepaid->json('data.tracking_token');
        $this->assertNotEmpty($guestTrackingToken);

        // Inter-state GST persisted on guest checkout order snapshot
        $snap = json_decode((string) DB::table('orders')->where('id', $guestOrderId)->value('address_snapshot'), true);
        $this->assertGreaterThan(0, (int) ($snap['igst_paise'] ?? 0));
        $this->assertSame(0, (int) ($snap['cgst_paise'] ?? 0));

        // Log out staff session so verify-payment runs as a true unauthenticated guest browser
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();

        // Without tracking_token -> 403
        $this->postJson("/api/v1/public/orders/{$guestOrderId}/verify-payment")->assertStatus(403);
        // With tracking_token -> 200
        $this->postJson("/api/v1/public/orders/{$guestOrderId}/verify-payment", [
            'tracking_token' => $guestTrackingToken,
        ])->assertOk();

        // Re-login staff for subsequent transition & console assertions
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@wavep1mart.store',
            'password' => 'second-pass-1',
            'slug' => $this->slug,
        ])->assertOk();

        // 3. CRIT-23: COD loyalty earning deferred strictly until delivered
        $loyaltyCfg = [
            'enabled' => true,
            'onlineEnabled' => true,
            'earnRupeesPerPoint' => 10,
            'rupeePerPoint' => 1,
            'welcomeBonusPoints' => 0,
            'firstOrderBonusPoints' => 0,
            'tiersEnabled' => false,
        ];
        $storeModel = Store::query()->withoutGlobalScopes()->findOrFail($this->storeId);
        $settings = is_array($storeModel->settings) ? $storeModel->settings : [];
        $settings['loyalty'] = $loyaltyCfg;
        $settings['online_store']['loyalty'] = $loyaltyCfg;
        DB::table('stores')->where('id', $this->storeId)->update(['settings' => json_encode($settings)]);
        $tSettings = json_decode((string) DB::table('tenants')->where('id', $this->tenantId)->value('settings'), true) ?: [];
        $tSettings['loyalty'] = $loyaltyCfg;
        DB::table('tenants')->where('id', $this->tenantId)->update(['settings' => json_encode($tSettings)]);

        $cust = $this->createAuthenticatedCustomer($this->tenantId, $this->storeId, '9876566662', 'Loyalty Shopper');
        DB::table('customers')->where('id', $cust['customer_id'])->update(['loyalty_enrolled_at' => now()]);

        $codLoyaltyOrderId = (string) $this->withHeader('X-Customer-Session-Token', $cust['token'])
            ->postJson("/api/v1/public/stores/{$this->slug}/checkout", [
                'customer_name' => 'Loyalty Shopper',
                'customer_phone' => '9876566662',
                'fulfillment' => 'delivery',
                'payment_method' => 'cod',
                'address' => '77 Whitefield, Bengaluru',
                'pincode' => '560066',
                'lines' => [['store_item_id' => $this->itemId, 'qty' => 2]], // ₹1,000 -> 100 pts on delivery
            ])->assertCreated()->json('data.id');

        // MUST be 0 on placement!
        $this->assertSame(0, (int) DB::table('customers')->where('id', $cust['customer_id'])->value('loyalty_points'));

        // Deliver canonically -> MUST earn 100 pts on delivery!
        $this->postJson("/api/v1/orders/{$codLoyaltyOrderId}/transitions", ['to' => 'accepted'])->assertOk();
        $this->postJson("/api/v1/orders/{$codLoyaltyOrderId}/transitions", ['to' => 'packing'])->assertOk();
        $this->postJson("/api/v1/orders/{$codLoyaltyOrderId}/transitions", ['to' => 'ready'])->assertOk();
        $this->postJson("/api/v1/orders/{$codLoyaltyOrderId}/transitions", ['to' => 'out_for_delivery'])->assertOk();
        $codOtp = Crypt::decryptString((string) DB::table('deliveries')->where('order_id', $codLoyaltyOrderId)->value('otp_encrypted'));
        $this->postJson("/api/v1/orders/{$codLoyaltyOrderId}/transitions", [
            'to' => 'delivered',
            'otp' => $codOtp,
        ])->assertOk();

        $this->assertSame(100, (int) DB::table('customers')->where('id', $cust['customer_id'])->value('loyalty_points'));

        // 4. HIGH-07: Customer phone update verifies against customer_otps (not phone_otps)
        $otpCode = '482910';
        DB::table('customer_otps')->insert([
            'id' => (string) Str::uuid7(),
            'store_id' => $this->storeId,
            'phone' => '9876599999',
            'code_hash' => hash_hmac('sha256', $otpCode, (string) config('app.key')),
            'attempts' => 0,
            'expires_at' => now()->addMinutes(10),
            'created_at' => now(),
        ]);

        $this->withHeader('X-Customer-Session-Token', $cust['token'])
            ->putJson("/api/v1/public/stores/{$this->slug}/customer/profile", [
                'name' => 'Loyalty Shopper Updated',
                'phone' => '9876599999',
                'phone_otp' => $otpCode,
            ])->assertOk()
            ->assertJsonPath('data.customer.phone', '9876599999');

        $this->assertSame('9876599999', (string) DB::table('customers')->where('id', $cust['customer_id'])->value('phone_e164'));

        // Replaying the same OTP for another phone change must fail (verified_at is now set)
        $this->withHeader('X-Customer-Session-Token', $cust['token'])
            ->putJson("/api/v1/public/stores/{$this->slug}/customer/profile", [
                'name' => 'Loyalty Shopper Updated',
                'phone' => '9876599998',
                'phone_otp' => $otpCode,
            ])->assertStatus(422);

        // 5. Closed-hours gate blocks Central Supply routing when allow_scheduled_orders_when_closed=false
        $whRes = $this->postJson('/api/v1/stores', [
            'name' => 'Central Supply Hub',
            'location_role' => 'warehouse',
        ])->assertCreated();
        $whId = (string) $whRes->json('data.id');
        $this->postJson("/api/v1/stores/{$whId}/items/from-catalog", [
            'margin_bps' => 0,
            'items' => [['master_product_id' => $this->masterProductId, 'opening_qty' => 20]],
        ])->assertOk();
        $whItemId = (string) DB::table('store_items')->where('store_id', $whId)->value('id');
        DB::table('store_item_prices')->where('store_item_id', $whItemId)->update([
            'selling_price_paise' => 50000,
            'mrp_paise' => 50000,
            'starts_at' => now()->subHour(),
        ]);

        // Set tenant fulfillment to warehouse_direct + close store & warehouse with allow_scheduled_orders_when_closed=false
        $tenantSettings = json_decode((string) DB::table('tenants')->where('id', $this->tenantId)->value('settings'), true) ?: [];
        $tenantSettings['fulfillment'] = [
            'mode' => 'warehouse_direct',
            'primary_warehouse_id' => $whId,
        ];
        DB::table('tenants')->where('id', $this->tenantId)->update(['settings' => json_encode($tenantSettings)]);

        $closedHours = [
            'is_open' => false,
            'enforce_weekly_schedule' => false,
            'allow_scheduled_orders_when_closed' => false,
            'manually_closed_message' => 'Temporarily closed for maintenance',
        ];
        $closedStoreSettings = json_decode((string) DB::table('stores')->where('id', $this->storeId)->value('settings'), true) ?: [];
        $closedStoreSettings['hours_availability'] = $closedHours;
        DB::table('stores')->where('id', $this->storeId)->update(['settings' => json_encode($closedStoreSettings)]);
        DB::table('stores')->where('id', $whId)->update(['settings' => json_encode(['hours_availability' => $closedHours])]);

        $closedQuote = $this->postJson("/api/v1/public/stores/{$this->slug}/cart/quote", [
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertOk();
        $closedQuote->assertJsonPath('data.can_checkout', false)
            ->assertJsonPath('data.failure_code', 'delivery.all_locations_closed');

        $this->postJson("/api/v1/public/stores/{$this->slug}/checkout", [
            'customer_name' => 'Closed Shopper',
            'customer_phone' => '9876566663',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '12 Closed St',
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertStatus(422);

        // Reopen store before chat & masked calling checks
        $closedStoreSettings['hours_availability'] = ['is_open' => true, 'enforce_weekly_schedule' => false];
        $closedStoreSettings['delivery_preferences'] = ['masked_calling_enabled' => true];
        DB::table('stores')->where('id', $this->storeId)->update(['settings' => json_encode($closedStoreSettings)]);

        // 6. CRIT-14 & HIGH-08: Tenant-scoped collision-proof Delivery Chat + Masked Phone Redaction
        $tenantB = $this->bootMerchant(slug: 'wavep1other', email: 'owner@wavep1other.store', openingQty: 10);

        $orderAId = (string) Str::uuid7();
        $orderBId = (string) Str::uuid7();
        $driverA = $this->createDriverForTenant($this->tenantId, $this->storeId);

        // Insert colliding order number 'ORD-COLLIDE-99' in BOTH Tenant A and Tenant B!
        DB::table('orders')->insert([
            [
                'id' => $orderAId,
                'tenant_id' => $this->tenantId,
                'store_id' => $this->storeId,
                'number' => 'ORD-COLLIDE-99',
                'customer_name' => 'Tenant A Customer',
                'customer_phone' => '9876500001',
                'fulfillment' => 'delivery',
                'status' => 'out_for_delivery',
                'delivery_status' => 'out_for_delivery',
                'delivery_staff_id' => $driverA['staff_profile_id'],
                'delivery_staff_name' => 'Raju Rider',
                'address_snapshot' => json_encode(['address' => '10 Main Rd', 'phone' => '9876500001']),
                'payment_method' => 'cod',
                'payment_status' => 'unpaid',
                'subtotal_paise' => 50000,
                'delivery_fee_paise' => 0,
                'discount_paise' => 0,
                'total_paise' => 50000,
                'created_at' => now()->subMinute(),
                'updated_at' => now()->subMinute(),
            ],
            [
                'id' => $orderBId,
                'tenant_id' => $tenantB['tenant_id'],
                'store_id' => $tenantB['store_id'],
                'number' => 'ORD-COLLIDE-99',
                'customer_name' => 'Tenant B Customer',
                'customer_phone' => '9876500002',
                'fulfillment' => 'delivery',
                'status' => 'out_for_delivery',
                'delivery_status' => 'out_for_delivery',
                'delivery_staff_id' => null,
                'delivery_staff_name' => null,
                'address_snapshot' => json_encode(['address' => '20 Cross Rd', 'phone' => '9876500002']),
                'payment_method' => 'cod',
                'payment_status' => 'unpaid',
                'subtotal_paise' => 50000,
                'delivery_fee_paise' => 0,
                'discount_paise' => 0,
                'total_paise' => 50000,
                'created_at' => now(),
                'updated_at' => now(),
            ],
        ]);

        $authSvc = app(StorefrontCustomerAuthService::class);
        $tokenB = $authSvc->makeOrderTrackingToken($orderBId, $tenantB['tenant_id']);

        // Posting & reading chat with Tenant B's tracking_token + store_slug MUST hit Order B (never Order A!)
        $this->postJson('/api/v1/public/orders/messages', [
            'number' => 'ORD-COLLIDE-99',
            'store_slug' => $tenantB['slug'],
            'tracking_token' => $tokenB,
            'body' => 'Please ring Tenant B bell',
        ])->assertOk()->assertJsonPath('data.messages.0.body', 'Please ring Tenant B bell');

        $readB = $this->getJson('/api/v1/public/orders/messages?number=ORD-COLLIDE-99&store_slug='.$tenantB['slug'].'&tracking_token='.urlencode($tokenB))
            ->assertOk();
        $readB->assertJsonPath('data.order_id', $orderBId)
            ->assertJsonPath('data.messages.0.body', 'Please ring Tenant B bell');

        // Zero messages leaked onto Tenant A's order!
        $this->assertSame(0, DB::table('delivery_messages')->where('order_id', $orderAId)->count());

        // HIGH-08: Masked calling enabled on Tenant A -> driver chat, inbox, and thread MUST redact raw customer_phone
        $driverChat = $this->withToken($driverA['token'])
            ->getJson("/api/v1/driver-pwa/orders/{$orderAId}/messages")
            ->assertOk();
        $driverChat->assertJsonPath('data.order.customer_phone', '')
            ->assertJsonPath('data.order.masked_calling_enabled', true);
        $this->assertArrayNotHasKey('phone', $driverChat->json('data.order.address') ?? []);

        // Switch staff session back to Tenant A owner to verify /delivery/inbox & /delivery/orders/{id}/messages
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@wavep1mart.store',
            'password' => 'second-pass-1',
            'slug' => $this->slug,
        ])->assertOk();

        $inboxRes = $this->getJson('/api/v1/delivery/inbox')->assertOk();
        $inboxRow = collect($inboxRes->json('data'))->firstWhere('order_id', $orderAId);
        $this->assertNotNull($inboxRow);
        $this->assertSame('', $inboxRow['customer_phone']);

        $threadRes = $this->getJson("/api/v1/delivery/orders/{$orderAId}/messages")->assertOk();
        $threadRes->assertJsonPath('data.order.customer_phone', '');
    }

    /**
     * CRIT-26: Kiosk payment-status enforces verified amount >= order.total_paise,
     * rejects cross-order transaction_id replay with 409, and dynamically resolves store's active UPI gateway.
     */
    public function test_crit_26_kiosk_payment_status_amount_and_replay_verification_and_dynamic_upi_gateway(): void
    {
        $this->bootMerchant(openingQty: 15);

        // Configure an active Razorpay gateway (NOT PhonePe!) for this store
        DB::table('payment_gateways')->where('store_id', $this->storeId)->delete();
        DB::table('payment_gateways')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'provider' => 'razorpay',
            'mode' => 'live',
            'status' => 'active',
            'credentials_ciphertext' => Crypt::encryptString(json_encode([
                'key_id' => 'rzp_live_test_key',
                'key_secret' => 'rzp_live_test_secret',
            ])),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Create & pair a Kiosk TerminalDevice with scoped Sanctum token
        $kioskCounterId = (string) Str::uuid7();
        DB::table('counters')->insert([
            'id' => $kioskCounterId,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'code' => 'K1',
            'name' => 'Kiosk 1',
            'kind' => 'kiosk',
            'status' => 'active',
            'paired_at' => now(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $terminal = TerminalDevice::query()->findOrFail($kioskCounterId);
        $kioskToken = $terminal->createToken('kiosk:'.$kioskCounterId, [
            'device:kiosk',
            'kiosk:order',
            'tenant:'.$this->tenantId,
            'store:'.$this->storeId,
            'counter:'.$kioskCounterId,
        ])->plainTextToken;
        DB::table('counters')->where('id', $kioskCounterId)->update([
            'device_token_hash' => hash('sha256', $kioskToken),
        ]);

        // Create two unpaid kiosk orders (each ₹500 = 50000 paise)
        $order1Id = (string) Str::uuid7();
        $order2Id = (string) Str::uuid7();
        foreach ([[$order1Id, 'KSK-001'], [$order2Id, 'KSK-002']] as [$oid, $num]) {
            DB::table('orders')->insert([
                'id' => $oid,
                'tenant_id' => $this->tenantId,
                'store_id' => $this->storeId,
                'number' => $num,
                'channel' => 'kiosk',
                'customer_name' => 'Kiosk Guest',
                'customer_phone' => '0000000000',
                'fulfillment' => 'pickup',
                'status' => 'awaiting_payment',
                'payment_method' => 'upi_qr',
                'payment_status' => 'unpaid',
                'subtotal_paise' => 50000,
                'delivery_fee_paise' => 0,
                'discount_paise' => 0,
                'total_paise' => 50000,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            DB::table('order_lines')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $this->tenantId,
                'order_id' => $oid,
                'store_item_id' => $this->itemId,
                'name_snapshot' => 'Premium Basmati 5kg',
                'qty' => 1,
                'unit_price_paise' => 50000,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        // Mock gateway: verifies dynamic resolution to 'razorpay' (NOT hardcoded 'phonepe'!)
        $gwMock = Mockery::mock(PaymentGatewayService::class);
        // 1. Underpayment (10000 paise < 50000 order total)
        $gwMock->shouldReceive('verifyPosQrStatus')
            ->once()
            ->with(Mockery::type(Store::class), 'TXN-UNDER-1', 'razorpay', 50000)
            ->andReturn(['paid' => true, 'status' => 'COMPLETED', 'amount_paise' => 10000]);
        // 2. Full payment for Order 1 (called 3 times: initial capture, idempotent repoll, replay attempt on Order 2)
        $gwMock->shouldReceive('verifyPosQrStatus')
            ->times(3)
            ->with(Mockery::type(Store::class), 'TXN-FULL-99', 'razorpay', 50000)
            ->andReturn(['paid' => true, 'status' => 'COMPLETED', 'amount_paise' => 50000]);
        $this->app->instance(PaymentGatewayService::class, $gwMock);

        // Underpaid transaction MUST be rejected with 422 payment.amount_mismatch & order remains unpaid!
        $this->withToken($kioskToken)
            ->getJson("/api/v1/kiosk/orders/{$order1Id}/payment-status?transaction_id=TXN-UNDER-1&provider=upi_qr")
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'payment.amount_mismatch');
        $this->assertSame('unpaid', (string) DB::table('orders')->where('id', $order1Id)->value('payment_status'));

        // Exact amount capture on Order 1 succeeds (dynamically resolved to razorpay)
        $this->withToken($kioskToken)
            ->getJson("/api/v1/kiosk/orders/{$order1Id}/payment-status?transaction_id=TXN-FULL-99&provider=upi_qr")
            ->assertOk()
            ->assertJsonPath('data.paid', true)
            ->assertJsonPath('data.provider', 'razorpay');
        $this->assertSame('captured', (string) DB::table('orders')->where('id', $order1Id)->value('payment_status'));
        $this->assertSame('accepted', (string) DB::table('orders')->where('id', $order1Id)->value('status'));

        // Idempotent re-poll on SAME order with SAME transaction_id returns 200
        $this->withToken($kioskToken)
            ->getJson("/api/v1/kiosk/orders/{$order1Id}/payment-status?transaction_id=TXN-FULL-99&provider=upi_qr")
            ->assertOk();

        // Replaying TXN-FULL-99 on Order 2 MUST return 409 payment.duplicate_reference & leave Order 2 unpaid!
        $this->withToken($kioskToken)
            ->getJson("/api/v1/kiosk/orders/{$order2Id}/payment-status?transaction_id=TXN-FULL-99&provider=upi_qr")
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'payment.duplicate_reference');
        $this->assertSame('unpaid', (string) DB::table('orders')->where('id', $order2Id)->value('payment_status'));
    }

    /**
     * HIGH-06: Shift X/Z summary serializes both amount_paise and total_paise (never ₹0.00 mismatch)
     * and enforces strict counter_id shift isolation across multiple POS counters.
     */
    public function test_high_06_pos_shift_tender_keys_and_strict_multi_counter_isolation(): void
    {
        $this->bootMerchant(openingQty: 20);

        $c1Id = (string) DB::table('counters')->where('store_id', $this->storeId)->value('id');
        if ($c1Id === '') {
            $c1Id = (string) Str::uuid7();
            DB::table('counters')->insert([
                'id' => $c1Id,
                'tenant_id' => $this->tenantId,
                'store_id' => $this->storeId,
                'code' => 'C1',
                'name' => 'Counter 1',
                'kind' => 'pos',
                'status' => 'active',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
        $c2Id = (string) Str::uuid7();
        DB::table('counters')->insert([
            'id' => $c2Id,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'code' => 'C2',
            'name' => 'Counter 2',
            'kind' => 'pos',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Open shift strictly on Counter 1
        $open1 = $this->postJson("/api/v1/stores/{$this->storeId}/shifts/open", [
            'opening_cash_paise' => 100000,
            'counter_id' => $c1Id,
        ])->assertCreated();
        $shift1Id = (string) $open1->json('data.id');
        $open1->assertJsonPath('data.counter_id', $c1Id);

        // Seed a Cash (₹250) + UPI (₹400) sale on Counter 1's shift
        $saleId = (string) Str::uuid7();
        DB::table('sales')->insert([
            'id' => $saleId,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'counter_id' => $c1Id,
            'shift_id' => $shift1Id,
            'number' => 'INV-SH-001',
            'client_uuid' => (string) Str::uuid7(),
            'gst_pricing_mode' => 'inclusive',
            'subtotal_paise' => 65000,
            'discount_paise' => 0,
            'cgst_paise' => 0,
            'sgst_paise' => 0,
            'igst_paise' => 0,
            'cess_paise' => 0,
            'round_off_paise' => 0,
            'total_paise' => 65000,
            'status' => 'completed',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('sale_payments')->insert([
            [
                'id' => (string) Str::uuid7(),
                'sale_id' => $saleId,
                'method' => 'cash',
                'amount_paise' => 30000,
                'change_paise' => 5000,
                'created_at' => now(),
            ],
            [
                'id' => (string) Str::uuid7(),
                'sale_id' => $saleId,
                'method' => 'upi',
                'amount_paise' => 40000,
                'change_paise' => 0,
                'created_at' => now(),
            ],
        ]);

        // X-reading & currentShift for Counter 1 MUST emit both amount_paise and total_paise
        foreach (["/api/v1/stores/{$this->storeId}/shifts/current?counter_id={$c1Id}", "/api/v1/stores/{$this->storeId}/shifts/reading?counter_id={$c1Id}"] as $url) {
            $res = $this->getJson($url)->assertOk();
            $res->assertJsonPath('data.id', $shift1Id)
                ->assertJsonPath('data.counter_id', $c1Id);
            $byMethod = collect($res->json('data.by_payment_method'))->keyBy('method');
            $this->assertSame(25000, (int) $byMethod['cash']['amount_paise']);
            $this->assertSame(25000, (int) $byMethod['cash']['total_paise']);
            $this->assertSame(40000, (int) $byMethod['upi']['amount_paise']);
            $this->assertSame(40000, (int) $byMethod['upi']['total_paise']);
        }

        // Counter 2 has NO open shift -> currentShift returns null, reading & closeShift return 409 (NEVER touching Counter 1!)
        $this->getJson("/api/v1/stores/{$this->storeId}/shifts/current?counter_id={$c2Id}")
            ->assertOk()
            ->assertJsonPath('data', null);

        $this->getJson("/api/v1/stores/{$this->storeId}/shifts/reading?counter_id={$c2Id}")
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'conflict.shift_open');

        $this->postJson("/api/v1/stores/{$this->storeId}/shifts/close", [
            'actual_cash_paise' => 125000,
            'counter_id' => $c2Id,
        ])->assertStatus(409)->assertJsonPath('error.code', 'conflict.shift_open');

        // Counter 1's shift MUST still be open!
        $this->assertSame('open', (string) DB::table('shifts')->where('id', $shift1Id)->value('status'));

        // Opening a shift on Counter 2 creates a completely independent shift!
        $open2 = $this->postJson("/api/v1/stores/{$this->storeId}/shifts/open", [
            'opening_cash_paise' => 50000,
            'counter_id' => $c2Id,
        ])->assertCreated();
        $shift2Id = (string) $open2->json('data.id');
        $this->assertNotSame($shift1Id, $shift2Id);
        $open2->assertJsonPath('data.counter_id', $c2Id);
    }
}
