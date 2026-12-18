<?php

namespace Tests\Feature;

use App\Modules\Orders\Actions\PlaceOrder;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class StorefrontUnifiedCheckoutFlowTest extends TestCase
{
    use RefreshDatabase;

    private string $tenantId = '';

    private string $storeId = '';

    private string $slug = 'unifiedmart';

    private string $itemId = '';

    private string $oosItemId = '';

    private function bootStore(): void
    {
        $this->seed();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $created = $this->postJson('/api/v1/platform/catalog/products', [
            'name' => 'Organic Toor Dal 1kg',
            'gtin' => '8901001000995',
            'category_id' => DB::table($this->catalog('categories'))->where('slug', 'staples')->value('id'),
            'tax_class_id' => DB::table($this->catalog('tax_classes'))->where('hsn', '1006')->value('id'),
            'reference_mrp_paise' => 25000,
            'description' => 'Premium organic dal 1kg.',
        ])->assertCreated();
        $this->postJson('/api/v1/platform/catalog/products/'.$created->json('data.id').'/publish')->assertOk();

        $created2 = $this->postJson('/api/v1/platform/catalog/products', [
            'name' => 'Cold Pressed Groundnut Oil 1L',
            'gtin' => '8901001000988',
            'category_id' => DB::table($this->catalog('categories'))->where('slug', 'staples')->value('id'),
            'tax_class_id' => DB::table($this->catalog('tax_classes'))->where('hsn', '1006')->value('id'),
            'reference_mrp_paise' => 35000,
            'description' => 'Pure oil 1L.',
        ])->assertCreated();
        $this->postJson('/api/v1/platform/catalog/products/'.$created2->json('data.id').'/publish')->assertOk();

        $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Kavya Rao',
            'email' => 'owner@unifiedmart.store',
            'password' => 'first-pass-1',
            'business_name' => 'Unified Mart',
            'slug' => $this->slug,
            'kind' => 'single_store',
            'plan_code' => 'professional',
        ])->assertCreated();

        $store = Store::query()->firstOrFail();
        $this->storeId = (string) $store->id;
        $this->tenantId = (string) $store->tenant_id;

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@unifiedmart.store',
            'password' => 'first-pass-1',
            'slug' => $this->slug,
        ])->assertOk();
        $this->changeRequiredPassword();
        $this->enableStorefront();

        $this->postJson("/api/v1/stores/{$this->storeId}/items/from-catalog", [
            'margin_bps' => 0,
            'items' => [
                ['master_product_id' => $created->json('data.id'), 'opening_qty' => 10],
                ['master_product_id' => $created2->json('data.id'), 'opening_qty' => 0],
            ],
        ])->assertOk();

        $this->itemId = (string) DB::table('store_items')
            ->where('store_id', $this->storeId)
            ->where('master_product_id', $created->json('data.id'))
            ->value('id');
        $this->oosItemId = (string) DB::table('store_items')
            ->where('store_id', $this->storeId)
            ->where('master_product_id', $created2->json('data.id'))
            ->value('id');
        DB::table('stock_balances')->where('store_item_id', $this->oosItemId)->update(['on_hand' => 0, 'reserved' => 0]);
    }

    public function test_public_store_redacts_secrets_and_pii_and_exposes_only_configured_real_gateways(): void
    {
        $this->bootStore();

        $store = Store::query()->findOrFail($this->storeId);
        $settings = is_array($store->settings) ? $store->settings : [];
        $settings['online_store'] = array_merge($settings['online_store'] ?? [], [
            'basics' => ['storeName' => 'Unified Mart', 'cartViewMode' => 'full_page', 'guestCheckout' => true],
            'subscribers' => [['email' => 'secret-subscriber@example.com', 'phone' => '9876543210']],
            'messages' => [['customerName' => 'Private User', 'email' => 'priv@example.com', 'message' => 'help']],
            'notifications' => ['store_emails' => ['enabled' => true, 'recipients' => ['boss@secret.internal']]],
            'inviteCodes' => [['code' => 'LEGACYINVITE', 'enabled' => true]],
            'payments' => ['razorpay' => ['keySecret' => 'rzp_live_SUPERSECRET']],
            'serviceableLocations' => [['areaName' => 'Old Zone', 'pinCode' => '500001']],
        ]);
        $store->settings = $settings;
        $store->save();

        // Add an unconfigured active stripe row (no credentials_ciphertext) — must NOT be exposed publicly!
        DB::table('payment_gateways')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'provider' => 'stripe',
            'mode' => 'test',
            'status' => 'active',
            'credentials_ciphertext' => null,
            'is_default' => false,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $res = $this->getJson("/api/v1/public/stores/{$this->slug}")->assertOk();
        $res->assertJsonPath('data.cart_view_mode', 'full_page');
        $res->assertJsonMissingPath('data.online_store_settings.subscribers');
        $res->assertJsonMissingPath('data.online_store_settings.messages');
        $res->assertJsonMissingPath('data.online_store_settings.notifications');
        $res->assertJsonMissingPath('data.online_store_settings.inviteCodes');
        $res->assertJsonMissingPath('data.online_store_settings.payments');
        $res->assertJsonMissingPath('data.online_store_settings.serviceableLocations');
        $this->assertNotContains('stripe', $res->json('data.active_payment_gateways'));
        $this->assertContains('cod', $res->json('data.active_payment_gateways'));

        // Orphaned upi_qr must be strictly rejected at checkout
        $this->postJson("/api/v1/public/stores/{$this->slug}/checkout", [
            'customer_name' => 'Riya',
            'customer_phone' => '9876500111',
            'fulfillment' => 'delivery',
            'payment_method' => 'upi_qr',
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertStatus(422);
    }

    public function test_unified_otp_auth_session_profile_db_addresses_and_guest_order_auto_linking(): void
    {
        $this->bootStore();
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();

        // Unauthenticated protected endpoints must return 401
        $this->getJson('/api/v1/public/orders/customer?phone=9876500999')->assertStatus(401);
        $this->getJson("/api/v1/public/stores/{$this->slug}/customer/orders")->assertStatus(401);
        $this->postJson('/api/v1/public/orders/scan-pickup', ['code' => 'ANY'])->assertStatus(401);

        // Place a guest order first
        $guestOrder = $this->postJson("/api/v1/public/stores/{$this->slug}/checkout", [
            'customer_name' => 'Aarav Guest',
            'customer_phone' => '9876500999',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '12 MG Road',
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertCreated();
        $guestOrderId = (string) $guestOrder->json('data.id');

        // Sign in with OTP using the same phone
        $otpReq = $this->postJson("/api/v1/public/stores/{$this->slug}/otp", [
            'phone' => '+91 98765 00999',
        ])->assertOk();
        $devOtp = (string) $otpReq->json('data.dev_otp');
        $this->assertSame(6, strlen($devOtp));

        $verified = $this->postJson("/api/v1/public/stores/{$this->slug}/otp/verify", [
            'phone' => '9876500999',
            'code' => $devOtp,
        ])->assertOk();
        $token = (string) $verified->json('data.customer_session_token');
        $this->assertStringStartsWith('scs_', $token);

        // Prior guest order is auto-linked to the authenticated customer's order history (User Q2)
        $ordersRes = $this->withHeader('Authorization', "Bearer {$token}")
            ->getJson("/api/v1/public/stores/{$this->slug}/customer/orders")
            ->assertOk();
        $this->assertSame($guestOrderId, $ordersRes->json('data.orders.0.id'));

        // Profile update persists in DB
        $this->withHeader('Authorization', "Bearer {$token}")
            ->putJson("/api/v1/public/stores/{$this->slug}/customer/profile", [
                'name' => 'Aarav Sharma',
                'email' => 'aarav@example.com',
                'gstin' => '36AABCU9603R1ZM',
            ])->assertOk()
            ->assertJsonPath('data.customer.name', 'Aarav Sharma')
            ->assertJsonPath('data.customer.gstin', '36AABCU9603R1ZM');

        // Saved addresses DB CRUD + default handling
        $addr1 = $this->withHeader('Authorization', "Bearer {$token}")
            ->postJson("/api/v1/public/stores/{$this->slug}/customer/addresses", [
                'label' => 'Home',
                'line1' => '42 Indiranagar 100ft Rd',
                'city' => 'Bengaluru',
                'pincode' => '560038',
                'latitude' => 12.9784,
                'longitude' => 77.6408,
            ])->assertCreated();
        $addr1Id = (string) $addr1->json('data.address.id');
        $this->assertTrue((bool) $addr1->json('data.address.is_default'));

        // Place checkout using saved address_id directly!
        $savedAddrOrder = $this->withHeader('Authorization', "Bearer {$token}")
            ->postJson("/api/v1/public/stores/{$this->slug}/checkout", [
                'address_id' => $addr1Id,
                'fulfillment' => 'delivery',
                'payment_method' => 'cod',
                'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
            ])->assertCreated();
        $this->assertStringContainsString('42 Indiranagar', (string) $savedAddrOrder->json('data.address_snapshot.address'));

        // Logout revokes token immediately
        $this->withHeader('Authorization', "Bearer {$token}")
            ->postJson("/api/v1/public/stores/{$this->slug}/customer/logout")
            ->assertOk();
        $this->withHeader('Authorization', "Bearer {$token}")
            ->getJson("/api/v1/public/stores/{$this->slug}/customer/me")
            ->assertStatus(401);
    }

    public function test_guest_checkout_enforcement_and_idempotency_key_protection(): void
    {
        $this->bootStore();

        // Turn OFF guestCheckout
        $store = Store::query()->findOrFail($this->storeId);
        $settings = is_array($store->settings) ? $store->settings : [];
        $settings['online_store']['basics']['guestCheckout'] = false;
        $store->settings = $settings;
        $store->save();

        $this->postJson('/api/v1/auth/staff/logout')->assertOk();

        // Unauthenticated checkout MUST fail with 401 auth.login_required
        $this->postJson("/api/v1/public/stores/{$this->slug}/checkout", [
            'customer_name' => 'Blocked Guest',
            'customer_phone' => '9876500888',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertStatus(401)->assertJsonPath('error.code', 'auth.login_required');

        // Turn guestCheckout back ON and test Idempotency-Key deduplication
        $settings['online_store']['basics']['guestCheckout'] = true;
        $store->settings = $settings;
        $store->save();

        $payload = [
            'customer_name' => 'Idem Shopper',
            'customer_phone' => '9876500777',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 2]],
        ];

        $first = $this->withHeader('Idempotency-Key', 'chk-idem-101')
            ->postJson("/api/v1/public/stores/{$this->slug}/checkout", $payload)
            ->assertCreated();
        $second = $this->withHeader('Idempotency-Key', 'chk-idem-101')
            ->postJson("/api/v1/public/stores/{$this->slug}/checkout", $payload)
            ->assertCreated();

        $this->assertSame($first->json('data.id'), $second->json('data.id'));
        $this->assertSame('true', $second->headers->get('X-Idempotent-Replayed'));
        $this->assertSame(1, DB::table('orders')->where('store_id', $this->storeId)->count());

        // Different payload with same key MUST return 409
        $payload['customer_name'] = 'Tampered';
        $this->withHeader('Idempotency-Key', 'chk-idem-101')
            ->postJson("/api/v1/public/stores/{$this->slug}/checkout", $payload)
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'conflict.idempotency_mismatch');
    }

    public function test_rupees_native_fixed_coupon_public_listing_cart_quote_and_failure_rollback(): void
    {
        $this->bootStore();

        // Create a ₹150 flat coupon (stored strictly in whole RUPEES = 150, per User Q5!)
        $this->postJson('/api/v1/coupons', [
            'code' => 'SAVE150',
            'kind' => 'fixed',
            'value' => 150,
            'description' => 'Flat ₹150 off on orders above ₹200',
            'min_order_rupees' => 200,
            'per_customer_limit' => 1,
            'max_redemptions' => 1,
        ])->assertCreated()->assertJsonPath('data.value', 150);

        // Configure test Razorpay gateway row so we can verify unpaid cancellation + coupon & stock rollback
        DB::table('payment_gateways')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'provider' => 'razorpay',
            'mode' => 'test',
            'status' => 'active',
            'credentials_ciphertext' => Crypt::encryptString(json_encode([
                'key_id' => 'rzp_test_abc123',
                'key_secret' => 'rzp_test_secret123',
                'config' => [],
            ])),
            'is_default' => false,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Public coupons endpoint lists SAVE150
        $this->getJson("/api/v1/public/stores/{$this->slug}/coupons")
            ->assertOk()
            ->assertJsonPath('data.coupons.0.code', 'SAVE150')
            ->assertJsonPath('data.coupons.0.value', 150);

        // Server-side /cart/quote applies ₹150 (15000 paise) AND flags OOS item in unavailable_lines
        $quote = $this->postJson("/api/v1/public/stores/{$this->slug}/cart/quote", [
            'coupon_code' => 'SAVE150',
            'lines' => [
                ['store_item_id' => $this->itemId, 'qty' => 1],
                ['store_item_id' => $this->oosItemId, 'qty' => 1],
            ],
        ])->assertOk();
        $quote->assertJsonPath('data.subtotal_paise', 25000)
            ->assertJsonPath('data.coupon_discount_paise', 15000)
            ->assertJsonPath('data.grand_total_paise', 10000);
        $this->assertCount(1, $quote->json('data.unavailable_lines'));

        // Simulate unpaid Razorpay order placement + customer cancel-payment rollback
        $order = app(PlaceOrder::class)->place(
            Store::query()->findOrFail($this->storeId),
            'Meera',
            '9876500666',
            'delivery',
            [['store_item_id' => $this->itemId, 'qty' => 2]],
            null,
            'razorpay',
            'SAVE150',
            ['address' => '10 Park St']
        );
        $this->assertSame('awaiting_payment', $order['status']);
        $this->assertSame(15000, $order['discount_paise']);
        $this->assertSame(1, (int) DB::table('coupons')->where('code', 'SAVE150')->value('redeemed_count'));
        $this->assertEqualsWithDelta(2, (float) DB::table('stock_balances')->where('store_item_id', $this->itemId)->value('reserved'), 0.001);

        // Cancel unpaid payment -> atomically releases stock & restores coupon redeemed_count!
        $this->postJson("/api/v1/public/stores/{$this->slug}/orders/{$order['id']}/cancel-payment", [
            'tracking_token' => $order['tracking_token'],
            'reason' => 'Bank authentication failed',
        ])->assertOk()->assertJsonPath('data.cancelled', true)->assertJsonPath('data.status', 'failed');

        $this->assertSame('cancelled', DB::table('orders')->where('id', $order['id'])->value('status'));
        $this->assertSame('failed', DB::table('orders')->where('id', $order['id'])->value('payment_status'));
        $this->assertSame(0, (int) DB::table('coupons')->where('code', 'SAVE150')->value('redeemed_count'));
        $this->assertEqualsWithDelta(0, (float) DB::table('stock_balances')->where('store_item_id', $this->itemId)->value('reserved'), 0.001);

        // Retry with COD using SAVE150 now succeeds because the failed attempt rolled back cleanly!
        $retry = $this->postJson("/api/v1/public/stores/{$this->slug}/checkout", [
            'customer_name' => 'Meera',
            'customer_phone' => '9876500666',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'coupon_code' => 'SAVE150',
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertCreated();
        $this->assertSame(15000, $retry->json('data.discount_paise'));
        $this->assertSame(10000, $retry->json('data.total_paise'));
    }

    public function test_delivery_promise_minutes_and_days_and_owner_estimated_delivery_update(): void
    {
        $this->bootStore();

        // Configure Standard Multi-Day Delivery (2-4 days) via /delivery-time-slots/promise
        $this->putJson('/api/v1/delivery-time-slots/promise', [
            'store_id' => $this->storeId,
            'mode' => 'days',
            'min_days' => 2,
            'max_days' => 4,
            'cutoff_hour' => 18,
            'exclude_weekends' => false,
            'badge_label' => 'Standard Delivery',
        ])->assertOk()
            ->assertJsonPath('data.delivery_promise.mode', 'days')
            ->assertJsonPath('data.delivery_promise.summary_label', '2–4 days');

        // Public store exposes delivery_promise
        $this->getJson("/api/v1/public/stores/{$this->slug}")
            ->assertOk()
            ->assertJsonPath('data.delivery_promise.mode', 'days');

        // Placing order automatically computes estimated_delivery_date & label
        $placed = $this->postJson("/api/v1/public/stores/{$this->slug}/checkout", [
            'customer_name' => 'Vikram',
            'customer_phone' => '9876500555',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertCreated();
        $orderId = (string) $placed->json('data.id');
        $orderNumber = (string) $placed->json('data.number');
        $this->assertSame('days', $placed->json('data.delivery_promise_mode'));
        $this->assertNotEmpty($placed->json('data.estimated_delivery_date'));
        $this->assertStringContainsString('Est. delivery', (string) $placed->json('data.estimated_delivery_label'));

        // Store owner verifies/accepts order and updates Estimated Delivery Date!
        $customDate = now()->addDays(6)->toDateString();
        $this->patchJson("/api/v1/orders/{$orderId}/estimated-delivery", [
            'estimated_delivery_date' => $customDate,
            'estimated_delivery_note' => 'Dispatched via BlueDart Express',
            'notify_customer' => true,
        ])->assertOk()
            ->assertJsonPath('data.estimated_delivery_date', $customDate)
            ->assertJsonPath('data.estimated_delivery_note', 'Dispatched via BlueDart Express');

        // Both staff order detail AND public /orders/track immediately reflect the owner's updated delivery date
        $this->getJson("/api/v1/orders/{$orderId}")
            ->assertOk()
            ->assertJsonPath('data.estimated_delivery_date', $customDate)
            ->assertJsonPath('data.estimated_delivery_note', 'Dispatched via BlueDart Express');

        $this->postJson('/api/v1/public/orders/track', [
            'number' => $orderNumber,
            'phone' => '9876500555',
        ])->assertOk()
            ->assertJsonPath('data.estimated_delivery_date', $customDate)
            ->assertJsonPath('data.estimated_delivery_note', 'Dispatched via BlueDart Express');
    }

    public function test_cart_quote_handles_labeled_timezone_and_warehouse_routing_cleanly(): void
    {
        $this->bootStore();

        // Simulate real-world labeled timezone saved on tenant & store (e.g. "Asia/Kolkata (IST +05:30)")
        DB::table('tenants')->where('id', $this->tenantId)->update([
            'timezone' => 'Asia/Kolkata (IST +05:30)',
        ]);
        DB::table('stores')->where('id', $this->storeId)->update([
            'timezone' => 'Asia/Kolkata (IST +05:30)',
        ]);
        DB::table('store_items')->where('id', $this->itemId)->update([
            'image' => 'https://cdn.example.com/basmati.jpg',
        ]);

        // Also switch fulfillment source to warehouses to verify location_role lookup never crashes
        DB::table('tenants')->where('id', $this->tenantId)->update([
            'settings' => json_encode(['online_fulfillment_source' => 'warehouses']),
        ]);

        $res = $this->postJson("/api/v1/public/stores/{$this->slug}/cart/quote", [
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 3]],
        ])->assertOk();

        $res->assertJsonPath('data.item_count', 3)
            ->assertJsonPath('data.subtotal_paise', 75000)
            ->assertJsonPath('data.grand_total_paise', 75000)
            ->assertJsonPath('data.available_lines.0.image_url', 'https://cdn.example.com/basmati.jpg');
    }

    private function catalog(string $name): string
    {
        return DB::getDriverName() === 'pgsql' ? 'catalog.'.$name : 'catalog_'.$name;
    }
}
