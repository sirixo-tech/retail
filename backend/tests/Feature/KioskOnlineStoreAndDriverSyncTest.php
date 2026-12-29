<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Tenancy\Models\Store;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Tests\TestCase;

class KioskOnlineStoreAndDriverSyncTest extends TestCase
{
    use RefreshDatabase;

    private string $tenantId = '';

    private string $storeId = '';

    private string $slug = 'syncmart';

    private string $itemId = '';

    private string $masterProductId = '';

    private function bootMerchantStore(): void
    {
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $created = $this->postJson('/api/v1/platform/catalog/products', [
            'name' => 'Artisan Cold Brew 500ml',
            'gtin' => '8901001000018',
            'category_id' => DB::table($this->catalog('categories'))->where('slug', 'staples')->value('id'),
            'tax_class_id' => DB::table($this->catalog('tax_classes'))->where('hsn', '1006')->value('id'),
            'reference_mrp_paise' => 32000,
            'description' => 'Smooth single-origin cold brew coffee.',
        ])->assertCreated();
        $this->masterProductId = (string) $created->json('data.id');
        $this->postJson("/api/v1/platform/catalog/products/{$this->masterProductId}/publish")->assertOk();

        $tenantRes = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Asha Menon',
            'email' => 'owner@syncmart.store',
            'password' => 'first-pass-1',
            'business_name' => 'Sync Mart Retail',
            'slug' => $this->slug,
            'kind' => 'single_store',
            'plan_code' => 'enterprise',
        ])->assertCreated();
        $this->tenantId = (string) $tenantRes->json('data.id');

        $store = Store::query()->withoutGlobalScopes()->where('tenant_id', $this->tenantId)->firstOrFail();
        $this->storeId = (string) $store->id;

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@syncmart.store',
            'password' => 'first-pass-1',
            'slug' => $this->slug,
        ])->assertOk();
        $this->changeRequiredPassword();
        $this->enableStorefront();

        $this->postJson("/api/v1/stores/{$this->storeId}/items/from-catalog", [
            'margin_bps' => 0,
            'items' => [['master_product_id' => $this->masterProductId, 'opening_qty' => 25]],
        ])->assertOk();

        $this->itemId = (string) DB::table('store_items')->where('store_id', $this->storeId)->value('id');
        DB::table('store_items')->where('id', $this->itemId)->update([
            'online_visible' => true,
            'is_available' => true,
        ]);
        // Set active selling price below reference MRP (25000 vs 32000)
        DB::table('store_item_prices')->where('store_item_id', $this->itemId)->update([
            'selling_price_paise' => 25000,
            'mrp_paise' => 25000,
            'starts_at' => now()->subHour(),
            'ends_at' => null,
        ]);
    }

    public function test_part1_media_upload_help_faqs_support_contact_routing_and_mrp_fallback(): void
    {
        $this->bootMerchantStore();
        Storage::fake('public');

        // 1. Online store media upload stores on public disk & returns /api/v1/public/asset/storage/... URL
        $file = UploadedFile::fake()->image('hero-banner.png', 800, 300);
        $uploadRes = $this->post("/api/v1/stores/{$this->storeId}/online-store/media", [
            'file' => $file,
        ])->assertCreated();

        $uploadedUrl = (string) $uploadRes->json('data.url');
        $storedPath = (string) $uploadRes->json('data.path');
        $this->assertStringStartsWith("/api/v1/public/asset/storage/online-store/{$this->tenantId}/{$this->storeId}/", $uploadedUrl);
        Storage::disk('public')->assertExists($storedPath);

        // 2. Help & FAQs persist via updateReceiptSettings & serve cleanly on publicStore (only enabled, mirrored to contact.generalInquiries)
        $this->putJson("/api/v1/stores/{$this->storeId}/receipt", [
            'online_store_settings' => [
                'helpFaqs' => [
                    [
                        'id' => 'faq-2',
                        'category' => 'Delivery',
                        'question' => 'How fast do you deliver?',
                        'answer' => 'Within 30 minutes across our serviceable zones.',
                        'enabled' => true,
                        'sort_order' => 2,
                    ],
                    [
                        'id' => 'faq-1',
                        'category' => 'Returns',
                        'question' => 'What is your return policy?',
                        'answer' => 'Easy 7-day returns at the store or doorstep.',
                        'enabled' => true,
                        'sort_order' => 1,
                    ],
                    [
                        'id' => 'faq-hidden',
                        'category' => 'Internal',
                        'question' => 'Draft FAQ',
                        'answer' => 'Should not be public.',
                        'enabled' => false,
                        'sort_order' => 3,
                    ],
                ],
            ],
        ])->assertOk();

        $publicStoreRes = $this->getJson("/api/v1/public/stores/{$this->slug}")->assertOk();
        $publicFaqs = $publicStoreRes->json('data.online_store_settings.helpFaqs');
        $mirroredFaqs = $publicStoreRes->json('data.online_store_settings.contact.generalInquiries');
        $this->assertCount(2, $publicFaqs);
        $this->assertSame('faq-1', $publicFaqs[0]['id']);
        $this->assertSame('faq-2', $publicFaqs[1]['id']);
        $this->assertSame($publicFaqs, $mirroredFaqs);

        // 3. Public storefront contact form creates a real support_tickets + support_ticket_messages row (NO online_store.messages mirror)
        $contactRes = $this->postJson("/api/v1/public/stores/{$this->slug}/contact", [
            'customerName' => 'Divya Nair',
            'email' => 'divya@example.com',
            'phone' => '9876511223',
            'subject' => 'Bulk Corporate Order',
            'message' => 'Do you supply 50 gift hampers for Diwali?',
        ])->assertCreated();

        $ticketId = (string) $contactRes->json('data.ticket_id');
        $this->assertNotEmpty($ticketId);
        $this->assertDatabaseHas('support_tickets', [
            'id' => $ticketId,
            'store_id' => $this->storeId,
            'source' => 'customer',
            'subject' => 'Bulk Corporate Order',
            'requester_name' => 'Divya Nair',
        ]);
        $this->assertDatabaseHas('support_ticket_messages', [
            'ticket_id' => $ticketId,
            'sender_type' => 'customer',
            'body' => 'Do you supply 50 gift hampers for Diwali?',
        ]);

        // 4. SupportTicketController::publicCreate also does NOT write into stores.settings->online_store.messages
        $this->postJson("/api/v1/public/stores/{$this->slug}/support/tickets", [
            'requester_name' => 'Karan Mehta',
            'requester_phone' => '9876511224',
            'category' => 'order_issue',
            'subject' => 'Invoice copy needed',
            'description' => 'Please resend my GST invoice PDF for yesterday.',
        ])->assertCreated();

        $freshStore = Store::query()->withoutGlobalScopes()->findOrFail($this->storeId);
        $this->assertArrayNotHasKey('messages', $freshStore->settings['online_store'] ?? []);

        // 5. MRP strikeout price reliability: expired price ignored, reference_mrp_paise fallback used when mrp <= selling
        $priceListId = (string) DB::table('price_lists')->where('tenant_id', $this->tenantId)->value('id');
        // Insert an expired newer row that MUST be ignored
        DB::table('store_item_prices')->insert([
            'id' => (string) Str::uuid7(),
            'store_item_id' => $this->itemId,
            'price_list_id' => $priceListId,
            'mrp_paise' => 99900,
            'selling_price_paise' => 10000,
            'starts_at' => now()->subMinutes(10),
            'ends_at' => now()->subMinutes(5),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $itemsRes = $this->getJson("/api/v1/public/stores/{$this->slug}/items")->assertOk();
        $card = collect($itemsRes->json('data'))->firstWhere('id', $this->itemId);
        $this->assertNotNull($card);
        $this->assertSame(25000, $card['selling_price_paise']);
        // Fallback to products.reference_mrp_paise (32000) because price row had mrp_paise == selling_price_paise (25000)
        $this->assertSame(32000, $card['mrp_paise']);
    }

    public function test_part2_prepaid_only_autoconfirm_and_order_board_exclusion(): void
    {
        $this->bootMerchantStore();

        // Turn ON orderAutoConfirm
        $store = Store::query()->withoutGlobalScopes()->findOrFail($this->storeId);
        $settings = is_array($store->settings) ? $store->settings : [];
        $settings['online_store']['basics']['orderAutoConfirm'] = true;
        $store->settings = $settings;
        $store->save();

        // Configure test Razorpay gateway
        DB::table('payment_gateways')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'provider' => 'razorpay',
            'mode' => 'test',
            'status' => 'active',
            'credentials_ciphertext' => Crypt::encryptString(json_encode([
                'key_id' => 'rzp_test_sync',
                'key_secret' => 'rzp_secret_sync',
                'config' => [],
            ])),
            'is_default' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // 1. Q1 Option B: COD online order auto-confirms directly to 'accepted' when orderAutoConfirm = true!
        $codRes = $this->postJson("/api/v1/public/stores/{$this->slug}/checkout", [
            'customer_name' => 'Rohan COD',
            'customer_phone' => '9876522222',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '14 Church Street',
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertCreated();

        $codOrderId = (string) $codRes->json('data.id');
        $this->assertSame('accepted', $codRes->json('data.status'));

        // Retired Order Board endpoints MUST return 404
        $this->getJson("/api/v1/public/stores/{$this->slug}/order-board")->assertStatus(404);
        $this->getJson('/api/v1/order-board')->assertStatus(404);

        // 2. Prepaid order opens as awaiting_payment, then auto-confirms to 'accepted' on capture + creates invoice + logs order_status_events!
        $prepaidCheckout = $this->postJson("/api/v1/public/stores/{$this->slug}/checkout", [
            'customer_name' => 'Priya Prepaid',
            'customer_phone' => '9876533333',
            'fulfillment' => 'delivery',
            'payment_method' => 'razorpay',
            'address' => '22 Indiranagar',
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 2]],
        ])->assertCreated();

        $prepaidOrderId = (string) $prepaidCheckout->json('data.id');
        $paymentId = (string) $prepaidCheckout->json('data.payment.id');
        $captureToken = (string) $prepaidCheckout->json('data.payment.capture_token');
        $this->assertSame('awaiting_payment', $prepaidCheckout->json('data.status'));
        $this->assertNotEmpty($paymentId);
        $this->assertNotEmpty($captureToken);

        $captureRes = $this->postJson("/api/v1/public/payments/{$paymentId}/capture", [
            'token' => $captureToken,
        ])->assertOk();

        $this->assertSame('captured', $captureRes->json('data.payment_status'));
        $this->assertNotEmpty($captureRes->json('data.sale_id'));
        $this->assertSame('accepted', DB::table('orders')->where('id', $prepaidOrderId)->value('status'));
        $this->assertDatabaseHas('order_status_events', [
            'order_id' => $prepaidOrderId,
            'from_status' => 'awaiting_payment',
            'to_status' => 'accepted',
        ]);

        // 3. When orderAutoConfirm = false, BOTH COD and captured prepaid orders open/transition as 'placed'!
        $settings['online_store']['basics']['orderAutoConfirm'] = false;
        $store->settings = $settings;
        $store->save();

        $codManual = $this->postJson("/api/v1/public/stores/{$this->slug}/checkout", [
            'customer_name' => 'Rohan Manual COD',
            'customer_phone' => '9876522223',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '15 Church Street',
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertCreated();
        $this->assertSame('placed', $codManual->json('data.status'));

        $prepaidManual = $this->postJson("/api/v1/public/stores/{$this->slug}/checkout", [
            'customer_name' => 'Neha Manual',
            'customer_phone' => '9876544444',
            'fulfillment' => 'delivery',
            'payment_method' => 'razorpay',
            'address' => '88 HSR Layout',
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertCreated();

        $manualOrderId = (string) $prepaidManual->json('data.id');
        $this->postJson('/api/v1/public/payments/'.$prepaidManual->json('data.payment.id').'/capture', [
            'token' => (string) $prepaidManual->json('data.payment.capture_token'),
        ])->assertOk();

        $this->assertSame('placed', DB::table('orders')->where('id', $manualOrderId)->value('status'));
        $this->assertDatabaseHas('order_status_events', [
            'order_id' => $manualOrderId,
            'from_status' => 'awaiting_payment',
            'to_status' => 'placed',
        ]);
    }

    public function test_part2_driver_ready_only_feed_lifecycle_gps_vehicle_telemetry_cod_cash_and_portal_auth(): void
    {
        $this->bootMerchantStore();

        // 1. Create driver with vehicle type & number; verify NO plaintext PIN leak in DB or API
        $driverRes = $this->postJson('/api/v1/delivery/drivers', [
            'name' => 'Vikram Rider',
            'email' => 'vikram.rider@syncmart.store',
            'phone' => '+919876599900',
            'pin' => '7410',
            'vehicle_type' => 'Electric Scooter',
            'vehicle_number' => 'KA-01-EV-9988',
            'license_number' => 'KA012024001122',
        ])->assertCreated();

        $driverStaffId = (string) $driverRes->json('data.id');
        $driverUserId = (string) $driverRes->json('data.user_id');
        $this->assertArrayNotHasKey('pin_hint', $driverRes->json('data.drivers.0'));
        $savedNote = (string) DB::table('delivery_partner_settings')->where('user_id', $driverUserId)->value('note');
        $this->assertStringNotContainsString('PIN:', $savedNote);

        // Update driver via PUT /api/v1/delivery/drivers/{id}
        $this->putJson("/api/v1/delivery/drivers/{$driverStaffId}", [
            'vehicle_type' => 'EV Cargo Bike',
            'vehicle_number' => 'KA-05-EV-4321',
            'share_phone' => true,
        ])->assertOk()
            ->assertJsonPath('data.driver.vehicle_type', 'EV Cargo Bike')
            ->assertJsonPath('data.driver.vehicle_number', 'KA-05-EV-4321');

        // Store-wide delivery preferences persist in stores.settings['delivery_preferences']
        $this->putJson('/api/v1/delivery/settings', [
            'share_phone' => true,
            'notify_new_order' => true,
            'notify_chat' => true,
            'allow_driver_self_registration' => true,
            'require_driver_approval' => false,
        ])->assertOk();
        $storeAfterPrefs = Store::query()->withoutGlobalScopes()->findOrFail($this->storeId);
        $this->assertTrue((bool) ($storeAfterPrefs->settings['delivery_preferences']['share_phone'] ?? false));

        // 2. Place COD delivery order (starts as 'placed')
        $placedRes = $this->postJson("/api/v1/public/stores/{$this->slug}/checkout", [
            'customer_name' => 'Aditi Shopper',
            'customer_phone' => '9876500111',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '100ft Rd, Indiranagar',
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 2]],
        ])->assertCreated();

        $orderId = (string) $placedRes->json('data.id');
        $orderNumber = (string) $placedRes->json('data.number');
        $trackingToken = (string) $placedRes->json('data.tracking_token');

        // Authenticate driver into Driver PWA
        $authRes = $this->postJson('/api/v1/driver-pwa/auth', [
            'email' => 'vikram.rider@syncmart.store',
            'password' => '7410',
        ])->assertOk();
        $driverToken = (string) $authRes->json('data.driver_token');

        // 3. driverPwaFeed MUST NOT expose 'placed' or 'packing' orders!
        $feedPlaced = $this->withHeaders(['X-Driver-Token' => $driverToken])
            ->getJson('/api/v1/driver-pwa/feed')
            ->assertOk();
        $this->assertFalse(collect($feedPlaced->json('data.incoming_offers'))->contains('id', $orderId));

        // driverPwaAccept MUST reject 'placed' order with 422!
        $this->withHeaders(['X-Driver-Token' => $driverToken])
            ->postJson("/api/v1/driver-pwa/orders/{$orderId}/accept")
            ->assertStatus(422);

        // Admin cannot assign driver while order is still 'placed' (422)
        $this->postJson("/api/v1/delivery/orders/{$orderId}/assign", [
            'staff_id' => $driverStaffId,
        ])->assertStatus(422);

        // Transition placed -> accepted -> packing: STILL hidden from driver incoming_offers!
        $this->postJson("/api/v1/orders/{$orderId}/transitions", ['to' => 'accepted'])->assertOk();
        $this->postJson("/api/v1/orders/{$orderId}/transitions", ['to' => 'packing'])->assertOk();

        $feedPacking = $this->withHeaders(['X-Driver-Token' => $driverToken])
            ->getJson('/api/v1/driver-pwa/feed')
            ->assertOk();
        $this->assertFalse(collect($feedPacking->json('data.incoming_offers'))->contains('id', $orderId));
        $this->withHeaders(['X-Driver-Token' => $driverToken])
            ->postJson("/api/v1/driver-pwa/orders/{$orderId}/accept")
            ->assertStatus(422);

        // Mark packing -> ready (via transition) => driver dispatch notification logged & now visible in incoming_offers!
        $this->postJson("/api/v1/orders/{$orderId}/transitions", ['to' => 'ready'])->assertOk();
        $this->assertDatabaseHas('notification_logs', [
            'tenant_id' => $this->tenantId,
            'channel' => 'driver_dispatch',
            'template' => 'driver_order_ready',
            'reference_id' => $orderId,
        ]);

        $feedReady = $this->withHeaders(['X-Driver-Token' => $driverToken])
            ->getJson('/api/v1/driver-pwa/feed')
            ->assertOk();
        $this->assertTrue(collect($feedReady->json('data.incoming_offers'))->contains('id', $orderId));

        // 4. Driver posts live GPS + availability & accepts 'ready' order => partner_assigned / assigned
        $this->withHeaders(['X-Driver-Token' => $driverToken])
            ->postJson('/api/v1/driver-pwa/availability', ['is_online' => true])
            ->assertOk()
            ->assertJsonPath('data.is_online', true);

        $this->withHeaders(['X-Driver-Token' => $driverToken])
            ->postJson('/api/v1/driver-pwa/location', ['lat' => 12.9716, 'lng' => 77.5946])
            ->assertOk()
            ->assertJsonPath('data.driver_lat', 12.9716);

        $this->withHeaders(['X-Driver-Token' => $driverToken])
            ->postJson("/api/v1/driver-pwa/orders/{$orderId}/accept")
            ->assertOk()
            ->assertJsonPath('data.status', 'partner_assigned')
            ->assertJsonPath('data.delivery_status', 'assigned');

        // Verify partner_assigned -> out_for_delivery -> arrived -> delivered lifecycle!
        $this->withHeaders(['X-Driver-Token' => $driverToken])
            ->postJson("/api/v1/driver-pwa/orders/{$orderId}/status", ['status' => 'out_for_delivery'])
            ->assertOk()
            ->assertJsonPath('data.status', 'out_for_delivery');

        $this->withHeaders(['X-Driver-Token' => $driverToken])
            ->postJson("/api/v1/driver-pwa/orders/{$orderId}/status", ['status' => 'arrived'])
            ->assertOk()
            ->assertJsonPath('data.status', 'arrived');

        // Delivery Desk counts.active MUST include 'arrived'
        $deliveryDesk = $this->getJson('/api/v1/delivery/orders')->assertOk();
        $this->assertGreaterThanOrEqual(1, (int) $deliveryDesk->json('data.counts.active'));

        // Retired Order Board endpoint returns 404
        $this->getJson("/api/v1/public/stores/{$this->slug}/order-board")->assertStatus(404);

        // /public/orders/track exposes vehicle_type, vehicle_number, driver_lat/lng, phone & matching delivery_otp_hint
        $trackRes = $this->postJson('/api/v1/public/orders/track', [
            'number' => $orderNumber,
            'tracking_token' => $trackingToken,
        ])->assertOk();
        $trackRes->assertJsonPath('data.delivery_vehicle_type', 'EV Cargo Bike')
            ->assertJsonPath('data.delivery_vehicle_number', 'KA-05-EV-4321')
            ->assertJsonPath('data.driver_lat', 12.9716)
            ->assertJsonPath('data.driver_lng', 77.5946)
            ->assertJsonPath('data.delivery_staff_phone', '+919876599900');

        $otpHint = (string) $trackRes->json('data.delivery_otp_hint');
        $this->assertSame(6, strlen($otpHint));
        $this->assertMatchesRegularExpression('/^\d{6}$/', $otpHint);

        // Authenticate storefront customer & verify /customer/orders also exposes vehicle + live GPS
        $otpReq = $this->postJson("/api/v1/public/stores/{$this->slug}/otp", ['phone' => '9876500111'])->assertOk();
        $verifiedCust = $this->postJson("/api/v1/public/stores/{$this->slug}/otp/verify", [
            'phone' => '9876500111',
            'code' => (string) $otpReq->json('data.dev_otp'),
        ])->assertOk();
        $custToken = (string) $verifiedCust->json('data.customer_session_token');

        $this->withHeader('Authorization', "Bearer {$custToken}")
            ->getJson("/api/v1/public/stores/{$this->slug}/customer/orders")
            ->assertOk()
            ->assertJsonPath('data.orders.0.delivery_vehicle_type', 'EV Cargo Bike')
            ->assertJsonPath('data.orders.0.delivery_vehicle_number', 'KA-05-EV-4321')
            ->assertJsonPath('data.orders.0.driver_lat', 12.9716);

        // 5. Driver marks delivered using OTP hint => sale_id created, payment_status='captured', stock deducted, cod_cash_in_hand_paise > 0!
        $deliveredRes = $this->withHeaders(['X-Driver-Token' => $driverToken])
            ->postJson("/api/v1/driver-pwa/orders/{$orderId}/status", [
                'status' => 'delivered',
                'otp' => $otpHint,
            ])->assertOk()
            ->assertJsonPath('data.status', 'delivered')
            ->assertJsonPath('data.delivery_status', 'delivered')
            ->assertJsonPath('data.payment_status', 'captured');

        $this->assertNotEmpty($deliveredRes->json('data.sale_id'));
        $this->assertEqualsWithDelta(23.0, (float) DB::table('stock_balances')->where('store_item_id', $this->itemId)->value('on_hand'), 0.001);
        $this->assertEqualsWithDelta(0.0, (float) DB::table('stock_balances')->where('store_item_id', $this->itemId)->value('reserved'), 0.001);

        $feedDelivered = $this->withHeaders(['X-Driver-Token' => $driverToken])
            ->getJson('/api/v1/driver-pwa/feed')
            ->assertOk();
        $this->assertSame(50000, (int) $feedDelivered->json('data.statistics.cod_cash_in_hand_paise'));
        $this->assertCount(1, $feedDelivered->json('data.completed_orders'));

        // 6. External driver self-registration is removed (404), and Console-created Driver Mobile OTP works!
        $this->postJson('/api/v1/public/driver-app/register', [
            'name' => 'SelfReg Rider',
            'email' => 'selfreg.rider@syncmart.store',
            'phone' => '9876577788',
            'password' => 'StrongPass123!',
            'vehicle_type' => 'Motorcycle',
            'vehicle_number' => 'KA-02-ZZ-1122',
            'store_slug' => $this->slug,
        ])->assertStatus(404);

        // Email rejected on Mobile OTP endpoint
        $this->postJson('/api/v1/public/portals/otp/request', [
            'portal' => 'driver',
            'identifier' => 'vikram.rider@syncmart.store',
            'store_slug' => $this->slug,
        ])->assertStatus(422);

        $driverOtpReq = $this->postJson('/api/v1/public/portals/otp/request', [
            'portal' => 'driver',
            'identifier' => '9876599900',
            'store_slug' => $this->slug,
        ])->assertOk();

        $driverOtpVerify = $this->postJson('/api/v1/public/portals/otp/verify', [
            'portal' => 'driver',
            'identifier' => '9876599900',
            'otp' => (string) $driverOtpReq->json('data.dev_otp'),
            'store_slug' => $this->slug,
        ])->assertOk();

        $otpDriverToken = (string) $driverOtpVerify->json('data.token');
        $this->withHeaders(['X-Driver-Token' => $otpDriverToken])
            ->getJson('/api/v1/driver-pwa/feed')
            ->assertOk()
            ->assertJsonPath('data.driver.name', 'Vikram Rider');
    }

    public function test_part3_kiosk_route_collision_direction_a_and_b_heartbeat_admin_apis_and_org_hub_checkout(): void
    {
        $this->bootMerchantStore();

        // Create two kiosk terminals (one for Direction-A, one for Direction-B)
        $kioskA = $this->postJson("/api/v1/stores/{$this->storeId}/terminals", [
            'name' => 'Kiosk A',
            'code' => 'KA1',
            'kind' => 'kiosk',
            'pin' => '3690',
        ])->assertCreated();
        $kioskAId = (string) $kioskA->json('data.id');

        $kioskB = $this->postJson("/api/v1/stores/{$this->storeId}/terminals", [
            'name' => 'Kiosk B',
            'code' => 'KB2',
            'kind' => 'kiosk',
            'pin' => '3690',
        ])->assertCreated();
        $kioskBId = (string) $kioskB->json('data.id');

        // 1. Route collision fixed: calling POST /api/v1/kiosk/orders with staff session ONLY (no kiosk Bearer token) MUST fail with 401!
        $this->postJson('/api/v1/kiosk/orders', [
            'payment_method' => 'upi_qr',
            'payment_captured' => true,
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertStatus(401);

        // 2. Direction-A pairing (Console generates code -> Kiosk claims)
        $pairA = $this->postJson("/api/v1/stores/{$this->storeId}/terminals/{$kioskAId}/pair", [])->assertOk();
        $claimA = $this->postJson('/api/v1/public/kiosk-pairings/claim', [
            'code' => (string) $pairA->json('data.raw_code'),
            'device_name' => 'Android Kiosk A',
        ])->assertCreated();
        $tokenA = (string) $claimA->json('data.token');

        // 3. Direction-B pairing (Kiosk generates code -> Console pairs -> Kiosk claims via /public/terminal-pairings/claim)
        $genB = $this->postJson('/api/v1/public/terminal-pairings')->assertOk();
        $codeB = (string) $genB->json('data.raw_code');
        $pollB = (string) $genB->json('data.token');

        $this->postJson("/api/v1/stores/{$this->storeId}/terminals/{$kioskBId}/pair", [
            'code' => $codeB,
            'device_name' => 'Android Kiosk B',
        ])->assertOk();

        $claimB = $this->postJson('/api/v1/public/terminal-pairings/claim', [
            'code' => $codeB,
            'poll_token' => $pollB,
            'device_name' => 'Android Kiosk B',
        ])->assertOk();
        $tokenB = (string) $claimB->json('data.token');
        $this->assertNotEmpty(DB::table('counters')->where('id', $kioskBId)->value('device_token_hash'));

        // Log out staff session so both tokens prove standalone stateless kiosk auth
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->app['auth']->forgetGuards();

        // Place prepaid kiosk orders with BOTH Direction-A and Direction-B tokens!
        $orderA = $this->withHeaders([
            'Authorization' => "Bearer {$tokenA}",
            'Idempotency-Key' => 'ksk-dir-a-001',
        ])->postJson('/api/v1/kiosk/orders', [
            'order_type' => 'express_pickup',
            'payment_method' => 'upi_qr',
            'payment_captured' => true,
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertCreated();
        $this->assertSame('kiosk', $orderA->json('data.order.channel'));

        $orderB = $this->withHeaders([
            'Authorization' => "Bearer {$tokenB}",
            'Idempotency-Key' => 'ksk-dir-b-001',
        ])->postJson('/api/v1/kiosk/orders', [
            'order_type' => 'in_store',
            'payment_method' => 'upi_qr',
            'payment_captured' => true,
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 2]],
        ])->assertCreated();
        $this->assertSame('kiosk', $orderB->json('data.order.channel'));

        // 4. Kiosk heartbeat reads real platform_apps JSON schema for key = 'selfx-kiosk'
        DB::table('platform_apps')->updateOrInsert(
            ['key' => 'selfx-kiosk'],
            [
                'id' => (string) Str::uuid7(),
                'name' => 'SelfX Customer Self-Checkout Kiosk',
                'tag' => 'System',
                'category' => 'Self-Checkout',
                'is_active' => true,
                'platforms' => json_encode(['android']),
                'download_links' => json_encode([
                    ['platform' => 'android', 'url' => 'https://cdn.selfx.test/kiosk-2.4.0.apk'],
                ]),
                'in_app_updates' => json_encode([
                    [
                        'platform' => 'android',
                        'version' => '2.4.0',
                        'min_version' => '2.0.0',
                        'force' => true,
                        'notes' => 'New UPI QR & Day-End Report.',
                    ],
                ]),
                'sort_order' => 5,
                'created_at' => now(),
                'updated_at' => now(),
            ]
        );

        $hbRes = $this->withHeader('Authorization', "Bearer {$tokenB}")
            ->postJson('/api/v1/kiosk/heartbeat', [
                'app_version' => '1.8.0',
                'platform' => 'android',
            ])->assertOk();

        $hbRes->assertJsonPath('data.ok', true)
            ->assertJsonPath('data.update_available', true)
            ->assertJsonPath('data.latest_version', '2.4.0')
            ->assertJsonPath('data.min_version', '2.0.0')
            ->assertJsonPath('data.force_update', true)
            ->assertJsonPath('data.download_url', 'https://cdn.selfx.test/kiosk-2.4.0.apk')
            ->assertJsonPath('data.notes', 'New UPI QR & Day-End Report.');

        // 5. PIN-gated Kiosk Admin Dashboard, Orders, Day-End Report, Ordering Status & Item Availability
        // Wrong PIN -> 422
        $this->withHeaders([
            'Authorization' => "Bearer {$tokenA}",
            'X-Kiosk-Admin-Pin' => '0000',
        ])->getJson('/api/v1/kiosk/admin/dashboard')->assertStatus(422);

        // Valid PIN -> Dashboard metrics
        $dash = $this->withHeaders([
            'Authorization' => "Bearer {$tokenA}",
            'X-Kiosk-Admin-Pin' => '3690',
        ])->getJson('/api/v1/kiosk/admin/dashboard')->assertOk();

        $dash->assertJsonPath('data.store_name', 'Sync Mart Retail')
            ->assertJsonPath('data.ordering_enabled', true)
            ->assertJsonPath('data.kiosk_orders_count', 2)
            ->assertJsonPath('data.total_items_count', 1);

        // Admin Orders list
        $adminOrders = $this->withHeaders([
            'Authorization' => "Bearer {$tokenA}",
            'X-Kiosk-Admin-Pin' => '3690',
        ])->getJson('/api/v1/kiosk/admin/orders')->assertOk();
        $this->assertCount(2, $adminOrders->json('data.orders'));

        // Day-End Report
        $report = $this->withHeaders([
            'Authorization' => "Bearer {$tokenA}",
            'X-Kiosk-Admin-Pin' => '3690',
        ])->getJson('/api/v1/kiosk/admin/day-end-report')->assertOk();
        $report->assertJsonPath('data.orders_count', 2)
            ->assertJsonPath('data.kiosk_orders_count', 2)
            ->assertJsonPath('data.net_sales_paise', 75000);
        $this->assertNotEmpty($report->json('data.by_payment_method'));
        $this->assertNotEmpty($report->json('data.top_items'));

        // Pause kiosk ordering via admin/ordering-status => POST /kiosk/orders rejected with 422 kiosk.disabled!
        $this->flushHeaders();
        $this->withHeader('Authorization', "Bearer {$tokenA}")
            ->postJson('/api/v1/kiosk/admin/ordering-status', [
                'pin' => '3690',
                'enabled' => false,
            ])->assertOk()->assertJsonPath('data.enabled', false);

        $this->flushHeaders();
        $this->withHeaders([
            'Authorization' => "Bearer {$tokenA}",
            'Idempotency-Key' => 'ksk-paused-attempt-001',
        ])->postJson('/api/v1/kiosk/orders', [
            'payment_method' => 'upi_qr',
            'payment_captured' => true,
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertStatus(422)->assertJsonPath('error.code', 'kiosk.disabled');

        // Re-enable ordering & toggle item availability off
        $this->withHeader('Authorization', "Bearer {$tokenA}")
            ->postJson('/api/v1/kiosk/admin/ordering-status', ['pin' => '3690', 'enabled' => true])
            ->assertOk();

        $this->withHeader('Authorization', "Bearer {$tokenA}")
            ->postJson('/api/v1/kiosk/admin/item-availability', [
                'pin' => '3690',
                'item_id' => $this->itemId,
                'is_available' => false,
            ])->assertOk()->assertJsonPath('data.is_available', false);
        $this->assertEquals(0, (int) DB::table('store_items')->where('id', $this->itemId)->value('is_available'));

        // Restore item availability for Org Hub Kiosk test
        DB::table('store_items')->where('id', $this->itemId)->update(['is_available' => true]);

        // 6. Organization Hub Kiosk store listing + store checkout endpoints
        $orgId = (string) Str::uuid7();
        DB::table('tenants')->insert([
            'id' => $orgId,
            'kind' => 'organization',
            'name' => 'Grand Retail Hub',
            'slug' => 'grand-retail-hub',
            'email' => 'hub@grandretail.test',
            'status' => 'active',
            'currency' => 'INR',
            'settings' => json_encode([]),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $orgPlanPrice = DB::table('plan_prices')->orderByDesc('amount_paise')->first();
        if ($orgPlanPrice) {
            DB::table('subscriptions')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $orgId,
                'plan_id' => $orgPlanPrice->plan_id,
                'plan_price_id' => $orgPlanPrice->id,
                'status' => 'active',
                'current_period_start' => now()->subDay(),
                'current_period_end' => now()->addMonth(),
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
        DB::table('tenants')->where('id', $this->tenantId)->update(['organization_id' => $orgId]);

        $orgKioskRawToken = 'orgksk_'.Str::random(48);
        DB::table('organization_kiosks')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $orgId,
            'name' => 'Atrium Hub Kiosk',
            'code' => 'HK-01',
            'status' => 'connected',
            'paired_at' => now(),
            'device_token_hash' => hash('sha256', $orgKioskRawToken),
            'has_pin' => false,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $orgStores = $this->withHeader('Authorization', "Bearer {$orgKioskRawToken}")
            ->getJson('/api/v1/org-kiosk/stores')
            ->assertOk();
        $orgStores->assertJsonPath('data.stores.0.store_id', $this->storeId)
            ->assertJsonPath('data.stores.0.store_slug', $this->slug);

        $this->withHeader('Authorization', "Bearer {$orgKioskRawToken}")
            ->getJson("/api/v1/org-kiosk/stores/{$this->storeId}/bootstrap")
            ->assertOk()
            ->assertJsonPath('data.store.id', $this->storeId);

        $hubStoreModel = Store::withoutGlobalScopes()->findOrFail($this->storeId);
        $hubStoreSettings = is_array($hubStoreModel->settings) ? $hubStoreModel->settings : [];
        $hubStoreSettings['online_store']['payments']['upiQr'] = [
            'enabled' => true,
            'vpa' => 'hubmember@okicici',
            'payeeName' => 'Hub Member Store',
        ];
        $hubStoreModel->settings = $hubStoreSettings;
        $hubStoreModel->save();

        $orgQr = $this->withHeader('Authorization', "Bearer {$orgKioskRawToken}")
            ->postJson("/api/v1/org-kiosk/stores/{$this->storeId}/payment-qr", [
                'amount_paise' => 25000,
                'order_ref' => 'HUB-001',
            ])->assertOk();

        $orgTxnId = (string) $orgQr->json('data.transaction_id');
        $orgProvider = (string) $orgQr->json('data.provider');

        $this->withHeader('Authorization', "Bearer {$orgKioskRawToken}")
            ->getJson("/api/v1/org-kiosk/stores/{$this->storeId}/payment-status?transaction_id={$orgTxnId}&provider={$orgProvider}&simulate_paid=1")
            ->assertOk()
            ->assertJsonPath('data.paid', true);

        $orgOrderRes = $this->withHeaders([
            'Authorization' => "Bearer {$orgKioskRawToken}",
            'Idempotency-Key' => 'org-hub-order-001',
        ])->postJson("/api/v1/org-kiosk/stores/{$this->storeId}/orders", [
            'order_type' => 'express_pickup',
            'payment_method' => 'upi_qr',
            'payment_captured' => true,
            'transaction_id' => $orgTxnId,
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ]);
        $this->assertSame(201, $orgOrderRes->status(), $orgOrderRes->getContent());
        $orgOrderRes->assertJsonPath('data.order.store_id', $this->storeId);
    }

    private function catalog(string $name): string
    {
        return DB::getDriverName() === 'pgsql' ? 'catalog.'.$name : 'catalog_'.$name;
    }
}
