<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Http\Middleware\EnforceTenantContext;
use App\Modules\Notifications\StoreOrderNotifier;
use App\Modules\Platform\Services\FcmHttpV1Service;
use App\Modules\Tenancy\Models\Store;
use App\Support\TenantSettings;
use Carbon\CarbonImmutable;
use Illuminate\Contracts\Http\Kernel as HttpKernelContract;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Routing\Middleware\SubstituteBindings;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

class ClientReadinessV13Test extends TestCase
{
    use RefreshDatabase;

    private string $tenantId;

    private string $storeId;

    private string $slug;

    private string $itemId;

    private string $categoryId;

    private string $brandId;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();

        $reg = $this->postJson('/api/v1/auth/register-tenant', [
            'business_name' => 'SelfX Readiness Retail',
            'owner_name' => 'Surya Admin',
            'email' => 'surya@readiness.test',
            'phone' => '9876500100',
            'password' => 'ReadinessPass123!',
            'plan_code' => 'enterprise',
        ])->assertCreated();

        $this->storeId = (string) ($reg->json('data.branch_id') ?: $reg->json('data.store_id'));
        $store = Store::query()->withoutGlobalScopes()->findOrFail($this->storeId);
        $this->tenantId = (string) $store->tenant_id;
        $this->slug = (string) $store->public_slug;

        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'surya@readiness.test',
            'password' => 'ReadinessPass123!',
            'store_id' => $this->storeId,
            'branch_id' => $this->storeId,
        ])->assertOk();
        $this->changeRequiredPassword('ReadinessPass123!', 'ReadinessPass456!');
        $this->enableStorefront();

        $catRes = $this->postJson('/api/v1/catalog/own/categories', [
            'name' => 'Fresh Produce',
            'code' => 'PRODUCE',
            'online_visible' => true,
            'kiosk_visible' => true,
        ])->assertCreated();
        $this->categoryId = (string) $catRes->json('data.id');

        $brandRes = $this->postJson('/api/v1/catalog/own/brands', [
            'name' => 'GreenFarm',
            'code' => 'GFARM',
        ])->assertCreated();
        $this->brandId = (string) $brandRes->json('data.id');

        $itemRes = $this->postJson('/api/v1/catalog/own/products', [
            'store_id' => $this->storeId,
            'name' => 'Organic Apples',
            'sku' => 'APPLE-001',
            'category_id' => $this->categoryId,
            'brand_id' => $this->brandId,
            'selling_price_paise' => 25000,
            'cost_paise' => 15000,
            'gst_bps' => 500,
            'opening_qty' => 50,
            'online_visible' => true,
            'kiosk_visible' => true,
        ])->assertCreated();
        $this->itemId = (string) $itemRes->json('data.id');
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        CarbonImmutable::setTestNow();
        parent::tearDown();
    }

    public function test_1_middleware_ordering_and_edit_warehouse_route_model_binding_and_hours_sync(): void
    {
        // 1a. Verify EnforceTenantContext runs STRICTLY BEFORE SubstituteBindings in BOTH priority list & web group
        $kernel = app(HttpKernelContract::class);
        $priority = $kernel->getMiddlewarePriority();
        $enforceIdx = array_search(EnforceTenantContext::class, $priority, true);
        $bindingsIdx = array_search(SubstituteBindings::class, $priority, true);
        $this->assertIsInt($enforceIdx, 'EnforceTenantContext must be registered in middlewarePriority.');
        $this->assertIsInt($bindingsIdx, 'SubstituteBindings must be registered in middlewarePriority.');
        $this->assertLessThan($bindingsIdx, $enforceIdx, 'EnforceTenantContext MUST execute before SubstituteBindings for PostgreSQL RLS.');

        $groups = $kernel->getMiddlewareGroups();
        $webGroup = $groups['web'] ?? [];
        $webEnforceIdx = array_search(EnforceTenantContext::class, $webGroup, true);
        $webBindingsIdx = array_search(SubstituteBindings::class, $webGroup, true);
        $this->assertIsInt($webEnforceIdx);
        $this->assertIsInt($webBindingsIdx);
        $this->assertLessThan($webBindingsIdx, $webEnforceIdx, 'EnforceTenantContext MUST precede SubstituteBindings inside the web group.');

        // 1b. Create a warehouse and edit it via PUT /api/v1/stores/{store} (Eloquent model binding)
        $whCreate = $this->postJson('/api/v1/stores', [
            'name' => 'Central Fulfillment Hub',
            'code' => 'CFH1',
            'location_role' => 'warehouse',
            'warehouse_type' => 'warehouse',
            'accepts_online_orders' => true,
            'open_time' => '07:00',
            'close_time' => '21:00',
            'settings' => [
                'custom_meta' => ['rack_count' => 42],
            ],
        ])->assertCreated();

        $whId = (string) $whCreate->json('data.id');
        $this->assertSame('07:00', $whCreate->json('data.settings.opening_time'));
        $this->assertSame('21:00', $whCreate->json('data.settings.closing_time'));
        $this->assertSame('07:00', $whCreate->json('data.settings.warehouse.open_time'));
        $this->assertSame('21:00', $whCreate->json('data.settings.warehouse.close_time'));

        // Edit warehouse with open_time / close_time, warehouse_type, linked_store_ids, and partial nested settings
        $whUpdate = $this->putJson("/api/v1/stores/{$whId}", [
            'name' => 'Central Hub Updated',
            'location_role' => 'warehouse',
            'warehouse_type' => 'in_store_hub',
            'linked_store_ids' => [$this->storeId],
            'open_time' => '06:30',
            'close_time' => '23:00',
            'settings' => [
                'custom_meta' => ['cold_storage' => true],
            ],
        ])->assertOk();

        $whUpdate->assertJsonPath('data.name', 'Central Hub Updated')
            ->assertJsonPath('data.location_role', 'warehouse')
            ->assertJsonPath('data.warehouse_type', 'in_store_hub')
            ->assertJsonPath('data.settings.opening_time', '06:30')
            ->assertJsonPath('data.settings.closing_time', '23:00')
            ->assertJsonPath('data.settings.warehouse.open_time', '06:30')
            ->assertJsonPath('data.settings.warehouse.close_time', '23:00')
            // Nested keys preserved without wiping sibling rack_count!
            ->assertJsonPath('data.settings.custom_meta.rack_count', 42)
            ->assertJsonPath('data.settings.custom_meta.cold_storage', true);

        // Linked store row persisted
        $this->assertDatabaseHas('warehouse_store_links', [
            'tenant_id' => $this->tenantId,
            'warehouse_id' => $whId,
            'store_id' => $this->storeId,
        ]);
    }

    public function test_2_operational_hours_q1_option_a_blocking_and_multi_location_pool_availability(): void
    {
        // Freeze time to Monday 23:30 IST (late night)
        $lateNight = CarbonImmutable::now('Asia/Kolkata')->next(CarbonImmutable::MONDAY)->setTime(23, 30, 0);
        CarbonImmutable::setTestNow($lateNight);
        Carbon::setTestNow($lateNight);

        $schedule = [];
        foreach (['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as $day) {
            $schedule[$day] = [
                'enabled' => true,
                'shifts' => [['open' => '07:00', 'close' => '22:00']],
            ];
        }

        // Default allow_scheduled_orders_when_closed is false (Q1 Option A)
        $hoursRes = $this->putJson("/api/v1/stores/{$this->storeId}/hours", [
            'is_open' => true,
            'enforce_weekly_schedule' => true,
            'timezone' => 'Asia/Kolkata',
            'weekly_schedule' => $schedule,
            'outside_hours_message' => 'We operate 7 AM to 10 PM IST.',
        ])->assertOk();

        $hoursRes->assertJsonPath('data.open_now', false)
            ->assertJsonPath('data.allow_scheduled_orders_when_closed', false)
            ->assertJsonPath('data.hours_label', '7:00 AM – 10:00 PM')
            ->assertJsonPath('data.closed_message', 'We operate 7 AM to 10 PM IST.');
        $this->assertStringContainsString('Opens tomorrow at 7:00 AM', (string) $hoursRes->json('data.next_open_label'));

        // Public store exposes open_now, is_open, next_open_label, hours_label, closed_message, allow_scheduled_orders_when_closed
        $pubClosed = $this->getJson("/api/v1/public/stores/{$this->slug}")->assertOk();
        $pubClosed->assertJsonPath('data.open_now', false)
            ->assertJsonPath('data.is_open', false)
            ->assertJsonPath('data.hours_label', '7:00 AM – 10:00 PM')
            ->assertJsonPath('data.closed_message', 'We operate 7 AM to 10 PM IST.')
            ->assertJsonPath('data.allow_scheduled_orders_when_closed', false);
        $this->assertStringContainsString('7:00 AM', (string) $pubClosed->json('data.next_open_label'));

        // Create a valid future delivery slot for tomorrow
        $tomorrow = $lateNight->addDay()->toDateString();
        $slotId = (string) Str::uuid7();
        DB::table('delivery_time_slots')->insert([
            'id' => $slotId,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'label' => 'Morning 9-11 AM',
            'start_time' => '09:00',
            'end_time' => '11:00',
            'fulfillment_type' => 'delivery',
            'day_of_week' => null,
            'max_orders' => 20,
            'cutoff_minutes' => 30,
            'min_lead_minutes' => 30,
            'is_active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Q1 Option A: When allow_scheduled_orders_when_closed = false, even WITH delivery_slot_id checkout is BLOCKED (422)
        $this->postJson("/api/v1/public/stores/{$this->slug}/checkout", [
            'customer_name' => 'Late Shopper',
            'customer_phone' => '9876543211',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '12 MG Road',
            'delivery_slot_id' => $slotId,
            'delivery_slot_date' => $tomorrow,
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'conflict.closed')
            ->assertJsonPath('error.message', 'We operate 7 AM to 10 PM IST.');

        // Now opt into allow_scheduled_orders_when_closed = true via PUT /hours -> scheduled slot succeeds (201)
        $this->putJson("/api/v1/stores/{$this->storeId}/hours", [
            'allow_scheduled_orders_when_closed' => true,
        ])
            ->assertOk()
            ->assertJsonPath('data.allow_scheduled_orders_when_closed', true);

        $this->postJson("/api/v1/public/stores/{$this->slug}/checkout", [
            'customer_name' => 'Late Scheduled Shopper',
            'customer_phone' => '9876543212',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '12 MG Road',
            'delivery_slot_id' => $slotId,
            'delivery_slot_date' => $tomorrow,
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertCreated();

        // Multi-location open_now truth: switch to smart_auto and add an overnight warehouse (20:00..04:00) -> open_now becomes true!
        TenantSettings::merge($this->tenantId, ['online_fulfillment_source' => 'smart_auto']);
        $whNight = $this->postJson('/api/v1/stores', [
            'name' => 'Night Dark Store',
            'code' => 'NDS1',
            'location_role' => 'warehouse',
            'warehouse_type' => 'warehouse',
            'accepts_online_orders' => true,
            'open_time' => '20:00',
            'close_time' => '04:00',
        ])->assertCreated();
        $whNightId = (string) $whNight->json('data.id');

        $this->getJson("/api/v1/public/stores/{$this->slug}")
            ->assertOk()
            ->assertJsonPath('data.open_now', true)
            ->assertJsonPath('data.is_open', true);

        // Close the overnight warehouse too (08:00..21:00) -> all eligible nodes closed -> open_now = false with earliest next_open_label!
        $this->putJson("/api/v1/stores/{$whNightId}", [
            'open_time' => '08:00',
            'close_time' => '21:00',
        ])->assertOk();

        $allClosedPub = $this->getJson("/api/v1/public/stores/{$this->slug}")->assertOk();
        $allClosedPub->assertJsonPath('data.open_now', false)
            ->assertJsonPath('data.is_open', false);
        // Earliest of 7:00 AM (store) vs 8:00 AM (warehouse) is 7:00 AM!
        $this->assertStringContainsString('7:00 AM', (string) $allClosedPub->json('data.next_open_label'));
    }

    public function test_3_unified_category_subcategory_brand_is_available_toggle_across_all_channels(): void
    {
        // Create a sub-category and a second brand/category to keep visible
        $subCatRes = $this->postJson('/api/v1/catalog/own/categories', [
            'name' => 'Apples & Pears',
            'code' => 'APPLES',
            'parent_id' => $this->categoryId,
            'is_available' => true,
        ])->assertCreated();
        $subCatId = (string) $subCatRes->json('data.id');
        $subCatRes->assertJsonPath('data.is_available', true);

        // Verify GET categories & brands return is_available = true
        $catsBefore = $this->getJson('/api/v1/catalog/own/categories')->assertOk()->json('data');
        $freshCat = collect($catsBefore)->firstWhere('id', $this->categoryId);
        $this->assertTrue((bool) ($freshCat['is_available'] ?? false));

        $brandsBefore = $this->getJson('/api/v1/catalog/own/brands')->assertOk()->json('data');
        $gfBrand = collect($brandsBefore)->firstWhere('id', $this->brandId);
        $this->assertTrue((bool) ($gfBrand['is_available'] ?? false));

        // Pair a kiosk terminal to verify kiosk channel visibility
        $kioskRes = $this->postJson("/api/v1/stores/{$this->storeId}/terminals", [
            'name' => 'Kiosk Main',
            'code' => 'KM1',
            'kind' => 'kiosk',
            'pin' => '1234',
        ])->assertCreated();
        $pairGen = $this->postJson("/api/v1/stores/{$this->storeId}/terminals/{$kioskRes->json('data.id')}/pair", [])->assertOk();
        $pairClaim = $this->postJson('/api/v1/public/kiosk-pairings/claim', [
            'code' => (string) $pairGen->json('data.raw_code'),
            'device_name' => 'Test Kiosk',
        ])->assertCreated();
        $kioskToken = (string) $pairClaim->json('data.token');

        // Toggle category is_available = false atomically
        $this->putJson("/api/v1/catalog/own/categories/{$this->categoryId}", [
            'is_available' => false,
        ])
            ->assertOk()
            ->assertJsonPath('data.status', 'inactive')
            ->assertJsonPath('data.online_visible', false)
            ->assertJsonPath('data.kiosk_visible', false)
            ->assertJsonPath('data.is_available', false);

        // Toggle brand is_available = false without needing to resend name
        $this->putJson("/api/v1/catalog/own/brands/{$this->brandId}", [
            'is_available' => false,
        ])
            ->assertOk()
            ->assertJsonPath('data.status', 'inactive')
            ->assertJsonPath('data.is_available', false);

        // 1. Online Storefront hides inactive category & items
        $pubStore = $this->getJson("/api/v1/public/stores/{$this->slug}")->assertOk();
        $this->assertNotContains('Fresh Produce', $pubStore->json('data.categories'));
        $pubItems = $this->getJson("/api/v1/public/stores/{$this->slug}/items")->assertOk()->json('data');
        $this->assertEmpty(collect($pubItems)->where('id', $this->itemId)->all());

        // 2. POS bootstrap & POS channel items hide inactive category & brand
        $posBoot = $this->getJson("/api/v1/stores/{$this->storeId}/pos-bootstrap")->assertOk();
        $this->assertEmpty(collect($posBoot->json('data.categories'))->where('id', $this->categoryId)->all());
        $this->assertEmpty(collect($posBoot->json('data.brands'))->where('id', $this->brandId)->all());

        $posItems = $this->getJson("/api/v1/stores/{$this->storeId}/items?channel=pos")->assertOk()->json('data');
        $this->assertEmpty(collect($posItems)->where('id', $this->itemId)->all());

        // 3. Kiosk hides inactive category & items
        $kioskBoot = $this->withHeader('Authorization', 'Bearer '.$kioskToken)
            ->getJson('/api/v1/kiosk/bootstrap')
            ->assertOk();
        $this->assertEmpty(collect($kioskBoot->json('data.categories'))->where('id', $this->categoryId)->all());
        $this->assertEmpty(collect($kioskBoot->json('data.products'))->where('id', $this->itemId)->all());
        $this->flushHeaders();

        // Toggle both back ON -> immediately visible across all channels
        $this->putJson("/api/v1/catalog/own/categories/{$this->categoryId}", ['is_available' => true])
            ->assertOk()
            ->assertJsonPath('data.is_available', true);
        $this->putJson("/api/v1/catalog/own/brands/{$this->brandId}", ['is_available' => true])
            ->assertOk()
            ->assertJsonPath('data.is_available', true);

        $pubStoreAfter = $this->getJson("/api/v1/public/stores/{$this->slug}")->assertOk();
        $this->assertContains('Fresh Produce', $pubStoreAfter->json('data.categories'));
        $posBootAfter = $this->getJson("/api/v1/stores/{$this->storeId}/pos-bootstrap")->assertOk();
        $this->assertCount(1, collect($posBootAfter->json('data.categories'))->where('id', $this->categoryId));
        $this->assertCount(1, collect($posBootAfter->json('data.brands'))->where('id', $this->brandId));
        $this->assertNotEmpty($subCatId);
    }

    public function test_4_additive_structured_mobile_upi_payment_payload_in_checkout(): void
    {
        // Configure active PhonePe & Razorpay gateways with encrypted credentials
        DB::table('payment_gateways')->insert([
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $this->tenantId,
                'store_id' => $this->storeId,
                'provider' => 'phonepe',
                'mode' => 'test',
                'status' => 'active',
                'is_default' => false,
                'credentials_ciphertext' => Crypt::encryptString(json_encode([
                    'key_id' => 'MERCHANTUAT',
                    'key_secret' => '099eb0cd-02cf-4e2a-8aca-3e6c6aff0399',
                    'config' => [
                        'salt_index' => '1',
                        'upi_vpa' => 'selfxstore@ybl',
                        'merchant_name' => 'SelfX Readiness Retail',
                    ],
                ])),
                'created_at' => now(),
                'updated_at' => now(),
            ],
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $this->tenantId,
                'store_id' => $this->storeId,
                'provider' => 'razorpay',
                'mode' => 'test',
                'status' => 'active',
                'is_default' => false,
                'credentials_ciphertext' => Crypt::encryptString(json_encode([
                    'key_id' => 'rzp_test_1234567890',
                    'key_secret' => 'rzp_secret_abcdef',
                ])),
                'created_at' => now(),
                'updated_at' => now(),
            ],
        ]);

        Http::fake([
            'https://mercury-uat.phonepe.com/*' => Http::response([
                'success' => true,
                'code' => 'SUCCESS',
                'data' => [
                    'qrString' => 'upi://pay?pa=selfxstore@ybl&pn=SelfX&am=250.00&cu=INR&tr=TXN12345',
                ],
            ], 200),
            'https://api-preprod.phonepe.com/*' => Http::response([
                'success' => true,
                'code' => 'PAYMENT_INITIATED',
                'data' => [
                    'instrumentResponse' => [
                        'redirectInfo' => ['url' => 'https://mercury-t2.phonepe.com/transact/pg?token=abc'],
                    ],
                ],
            ], 200),
        ]);

        // 4a. PhonePe checkout returns structured mobile UPI payload
        $phonepeRes = $this->postJson("/api/v1/public/stores/{$this->slug}/checkout", [
            'customer_name' => 'Mobile UPI Buyer',
            'customer_phone' => '9876540101',
            'fulfillment' => 'delivery',
            'payment_method' => 'phonepe',
            'address' => '45 Residency Rd',
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertCreated();

        $orderId = (string) $phonepeRes->json('data.id');
        $trackingToken = (string) $phonepeRes->json('data.tracking_token');
        $this->assertNotEmpty($trackingToken);

        $phonepeRes->assertJsonPath('data.payment.provider', 'phonepe')
            ->assertJsonPath('data.payment.payment_url', 'https://mercury-t2.phonepe.com/transact/pg?token=abc')
            ->assertJsonPath('data.payment.checkout_url', 'https://mercury-t2.phonepe.com/transact/pg?token=abc')
            ->assertJsonPath('data.payment.upi_intent_url', 'upi://pay?pa=selfxstore@ybl&pn=SelfX&am=250.00&cu=INR&tr=TXN12345')
            ->assertJsonPath('data.payment.qr_data', 'upi://pay?pa=selfxstore@ybl&pn=SelfX&am=250.00&cu=INR&tr=TXN12345')
            ->assertJsonPath('data.payment.amount_paise', 25000)
            ->assertJsonPath('data.payment.currency', 'INR')
            ->assertJsonPath('data.payment.order_id', $orderId)
            ->assertJsonPath('data.payment.tracking_token', $trackingToken);

        // 4b. Razorpay checkout exposes key_id, order_id, currency, tracking_token (never key_secret!)
        $rzpRes = $this->postJson("/api/v1/public/stores/{$this->slug}/checkout", [
            'customer_name' => 'Razorpay Mobile Buyer',
            'customer_phone' => '9876540102',
            'fulfillment' => 'delivery',
            'payment_method' => 'razorpay',
            'address' => '45 Residency Rd',
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertCreated();

        $rzpOrderId = (string) $rzpRes->json('data.id');
        $rzpTrackToken = (string) $rzpRes->json('data.tracking_token');
        $rzpRes->assertJsonPath('data.payment.provider', 'razorpay')
            ->assertJsonPath('data.payment.key_id', 'rzp_test_1234567890')
            ->assertJsonPath('data.payment.amount_paise', 25000)
            ->assertJsonPath('data.payment.currency', 'INR')
            ->assertJsonPath('data.payment.order_id', $rzpOrderId)
            ->assertJsonPath('data.payment.tracking_token', $rzpTrackToken);
        $this->assertArrayHasKey('razorpay_order_id', $rzpRes->json('data.payment'));
        $this->assertArrayNotHasKey('key_secret', $rzpRes->json('data.payment'));
    }

    public function test_5_end_to_end_push_plumbing_pos_tokens_global_shopper_unification_and_tenant_broadcast(): void
    {
        // 5a. Register POS app push token via POST /api/v1/pos-app/push-tokens and test unregister + re-register
        $posToken = 'fcm_pos_device_token_0123456789abcdef';
        $this->postJson('/api/v1/pos-app/push-tokens', [
            'token' => $posToken,
            'platform' => 'android',
            'store_id' => $this->storeId,
        ])
            ->assertCreated()
            ->assertJsonPath('data.app_type', 'pos')
            ->assertJsonPath('data.store_id', $this->storeId)
            ->assertJsonPath('data.registered', true);

        $this->assertDatabaseHas('push_device_tokens', [
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'app_type' => 'pos',
            'token' => $posToken,
            'is_active' => true,
        ]);

        $this->deleteJson('/api/v1/pos-app/push-tokens', ['token' => $posToken])->assertOk();
        $this->assertDatabaseHas('push_device_tokens', [
            'token' => $posToken,
            'is_active' => false,
        ]);

        // Re-register POS token so it's active again
        $this->postJson('/api/v1/pos-app/push-tokens', [
            'token' => $posToken,
            'platform' => 'android',
            'store_id' => $this->storeId,
        ])->assertCreated();

        // 5b. Register a Global Shopper (`user_app`) push token linked by phone
        $shopperId = (string) Str::uuid7();
        $globalShopperToken = 'fcm_global_shopper_token_0123456789abc';
        DB::table('global_shoppers')->insert([
            'id' => $shopperId,
            'name' => 'Asha Shopper',
            'phone_e164' => '+919876541234',
            'email' => 'asha@shopper.test',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('global_shopper_push_tokens')->insert([
            'id' => (string) Str::uuid7(),
            'shopper_id' => $shopperId,
            'token' => $globalShopperToken,
            'platform' => 'android',
            'last_seen_at' => now(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Also seed a customer row for this tenant & a driver push token + an unrelated tenant's device token
        $customerId = (string) Str::uuid7();
        DB::table('customers')->insert([
            'id' => $customerId,
            'tenant_id' => $this->tenantId,
            'name' => 'Asha Shopper',
            'phone_e164' => '9876541234',
            'email' => 'asha@shopper.test',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $driverToken = 'fcm_driver_token_0123456789abcdef012';
        DB::table('push_device_tokens')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'user_id' => (string) Str::uuid7(),
            'app_type' => 'driver',
            'platform' => 'android',
            'token' => $driverToken,
            'topics' => json_encode(['driver_orders']),
            'is_active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Other tenant's device token (MUST NEVER be targeted or counted!)
        $otherTenantToken = 'fcm_other_tenant_token_99999999999999';
        DB::table('push_device_tokens')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => (string) Str::uuid7(),
            'customer_id' => (string) Str::uuid7(),
            'app_type' => 'customer',
            'platform' => 'android',
            'token' => $otherTenantToken,
            'topics' => json_encode(['all']),
            'is_active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // 5c. Before Firebase is configured: stats reports firebase_ready = false, and POST campaign returns 202 with helpful warning
        $this->getJson('/api/v1/marketing/push/stats')
            ->assertOk()
            ->assertJsonPath('data.firebase_ready', false)
            ->assertJsonPath('data.customer_devices', 1)
            ->assertJsonPath('data.rider_devices', 1)
            ->assertJsonPath('data.store_devices', 1)
            ->assertJsonPath('data.total_devices', 3);

        $unconfiguredRes = $this->postJson('/api/v1/marketing/push/campaigns', [
            'title' => 'Weekend Offer',
            'body' => 'Flat 20% off fresh produce!',
            'audience' => 'customers',
        ])->assertStatus(202);
        $unconfiguredRes->assertJsonPath('data.firebase_ready', false);
        $this->assertNotEmpty($unconfiguredRes->json('data.warning'));

        // 5d. Now configure Firebase Service Account JSON in platform_push_settings and mock FcmHttpV1Service
        $fakeSa = json_encode([
            'project_id' => 'selfx-test-project',
            'client_email' => 'fcm@selfx-test-project.iam.gserviceaccount.com',
            'private_key' => '-----BEGIN PRIVATE KEY-----\nTESTKEY\n-----END PRIVATE KEY-----',
        ]);
        DB::table('platform_push_settings')->insert([
            'id' => (string) Str::uuid7(),
            'project_id' => 'selfx-test-project',
            'service_account_json' => 'enc:'.Crypt::encryptString((string) $fakeSa),
            'status' => 'ready',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $sentPushes = [];
        $fakeFcm = new class($sentPushes) extends FcmHttpV1Service
        {
            /** @var array<int, array<string, mixed>> */
            public array $captured;

            public function __construct(array &$captured)
            {
                $this->captured = &$captured;
            }

            public function sendToToken(
                array $serviceAccount,
                string $deviceToken,
                string $title,
                string $body,
                array $data = [],
                bool $validateOnly = false
            ): array {
                $this->captured[] = [
                    'token' => $deviceToken,
                    'title' => $title,
                    'body' => $body,
                    'data' => $data,
                ];

                return ['ok' => true, 'message_id' => 'projects/selfx-test-project/messages/'.Str::random(8)];
            }
        };
        $this->app->instance(FcmHttpV1Service::class, $fakeFcm);

        // Place an online order for Asha -> BOTH POS device (channel_id = selfx_new_orders) AND Global Shopper token receive pushes!
        $orderRes = $this->postJson("/api/v1/public/stores/{$this->slug}/checkout", [
            'customer_name' => 'Asha Shopper',
            'customer_phone' => '9876541234',
            'customer_email' => 'asha@shopper.test',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '100 Feet Road',
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertCreated();
        $orderId = (string) $orderRes->json('data.id');
        $orderNumber = (string) $orderRes->json('data.number');

        $posPush = collect($sentPushes)->firstWhere('token', $posToken);
        $this->assertNotNull($posPush, 'POS app device must receive high-priority push on new online order.');
        $this->assertSame('selfx_new_orders', $posPush['data']['channel_id'] ?? null);
        $this->assertSame('new_online_order', $posPush['data']['type'] ?? null);
        $this->assertSame($orderId, $posPush['data']['order_id'] ?? null);
        $this->assertSame($orderNumber, $posPush['data']['order_number'] ?? null);
        $this->assertSame($this->storeId, $posPush['data']['store_id'] ?? null);

        $shopperPlacedPush = collect($sentPushes)->firstWhere('token', $globalShopperToken);
        $this->assertNotNull($shopperPlacedPush, 'user_app global_shopper_push_tokens device must receive order placement push.');

        // Trigger order status update (out_for_delivery) -> global shopper receives status push!
        $sentPushes = [];
        $orderObj = DB::table('orders')->where('id', $orderId)->first();
        app(StoreOrderNotifier::class)->onStatusChanged($this->tenantId, $orderObj, 'out_for_delivery');

        $statusPush = collect($sentPushes)->firstWhere('token', $globalShopperToken);
        $this->assertNotNull($statusPush, 'user_app global_shopper_push_tokens device must receive status update push.');
        $this->assertSame('out_for_delivery', $statusPush['data']['status'] ?? null);

        // 5e. Tenant Admin Push Broadcast API with Firebase ready
        $sentPushes = [];
        $this->getJson('/api/v1/marketing/push/stats')
            ->assertOk()
            ->assertJsonPath('data.firebase_ready', true)
            ->assertJsonPath('data.customer_devices', 1)
            ->assertJsonPath('data.rider_devices', 1)
            ->assertJsonPath('data.store_devices', 1)
            ->assertJsonPath('data.total_devices', 3);

        $broadcastRes = $this->postJson('/api/v1/marketing/push/campaigns', [
            'title' => 'Flash Mango Sale',
            'body' => 'Alphonso mangoes just arrived!',
            'audience' => 'customers',
            'image_url' => 'https://cdn.selfx.test/mangoes.jpg',
            'deep_link' => '/store/'.$this->slug,
        ])->assertStatus(202);

        $broadcastRes->assertJsonPath('data.firebase_ready', true)
            ->assertJsonPath('data.warning', null)
            ->assertJsonPath('data.status', 'sent')
            ->assertJsonPath('data.sent_count', 1);

        $this->assertCount(1, $sentPushes);
        $this->assertSame($globalShopperToken, $sentPushes[0]['token']);
        $this->assertSame('https://cdn.selfx.test/mangoes.jpg', $sentPushes[0]['data']['image_url'] ?? null);
        $this->assertSame('/store/'.$this->slug, $sentPushes[0]['data']['deep_link'] ?? null);
        // Must NEVER send to other tenant's token or driver/POS token when audience = customers
        $this->assertEmpty(collect($sentPushes)->where('token', $otherTenantToken)->all());
        $this->assertEmpty(collect($sentPushes)->where('token', $driverToken)->all());

        // History returns only this tenant's campaigns
        $historyRes = $this->getJson('/api/v1/marketing/push/campaigns')->assertOk();
        $this->assertCount(2, $historyRes->json('data.campaigns'));
    }
}
