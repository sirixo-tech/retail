<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Customers\Services\StorefrontCustomerAuthService;
use App\Modules\Customers\Support\CustomerWalletService;
use App\Modules\Tenancy\Models\Store;
use App\Support\PlatformConfig;
use App\Support\Tenancy\TenantContext;
use App\Support\TenantSettings;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Routing\Middleware\ThrottleRequests;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

class BatchS4GlobalShopperAndMarketplaceTest extends TestCase
{
    use RefreshDatabase;

    /**
     * Provision a tenant + active retail store ready for online ordering & loyalty.
     *
     * @param  array<string, mixed>  $storeOverrides
     * @return array{tenant_id: string, store_id: string, slug: string, price_list_id: string}
     */
    private function provisionRetailTenant(
        string $slug,
        string $email,
        string $businessName,
        array $storeOverrides = [],
    ): array {
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $created = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => $businessName.' Owner',
            'email' => $email,
            'password' => 'Pass@12345',
            'business_name' => $businessName,
            'slug' => $slug,
            'kind' => 'single_store',
            'plan_code' => 'enterprise',
        ])->assertCreated();

        $tenantId = (string) $created->json('data.id');
        $this->postJson('/api/v1/auth/platform/logout')->assertOk();

        $store = app(TenantContext::class)->withoutTenantScope(
            fn () => Store::query()->withoutGlobalScopes()->where('tenant_id', $tenantId)->firstOrFail()
        );

        app(TenantContext::class)->actingAsTenant($tenantId, function () use ($tenantId, $store, $storeOverrides): void {
            TenantSettings::merge($tenantId, [
                'ecommerce_enabled' => true,
                'show_tracking_live_map' => true,
            ]);

            $existingSettings = is_array($store->settings) ? $store->settings : [];
            $settingsOverride = is_array($storeOverrides['settings'] ?? null) ? $storeOverrides['settings'] : [];
            unset($storeOverrides['settings']);

            $mergedSettings = array_replace_recursive($existingSettings, [
                'online_store' => [
                    'basics' => [
                        'enabled' => true,
                        'guestCheckout' => true,
                        'phoneSignIn' => true,
                    ],
                    'loyalty' => [
                        'enabled' => true,
                        'onlineEnabled' => true,
                        'posEnabled' => true,
                        'redeemPaisePerPoint' => 100,
                        'minRedeemPoints' => 1,
                        'welcomeBonusPoints' => 25,
                    ],
                ],
            ], $settingsOverride);

            $store->fill(array_merge([
                'status' => 'active',
                'accepts_online_orders' => true,
                'settings' => $mergedSettings,
            ], $storeOverrides));
            $store->save();

            // Ensure COD gateway is active on the store
            if (! DB::table('payment_gateways')->where('store_id', $store->id)->where('provider', 'cod')->exists()) {
                DB::table('payment_gateways')->insert([
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $tenantId,
                    'store_id' => $store->id,
                    'provider' => 'cod',
                    'mode' => 'live',
                    'status' => 'active',
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }
        });

        $priceListId = app(TenantContext::class)->actingAsTenant($tenantId, function () use ($tenantId): string {
            $id = (string) (DB::table('price_lists')->where('tenant_id', $tenantId)->where('is_default', true)->value('id') ?: '');
            if ($id === '') {
                $id = (string) Str::uuid7();
                DB::table('price_lists')->insert([
                    'id' => $id,
                    'tenant_id' => $tenantId,
                    'name' => 'Default',
                    'is_default' => true,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }

            return $id;
        });

        return [
            'tenant_id' => $tenantId,
            'store_id' => (string) $store->id,
            'slug' => (string) $store->public_slug,
            'price_list_id' => $priceListId,
        ];
    }

    /**
     * @param  array<string, mixed>  $overrides
     */
    private function createStoreItem(
        array $env,
        string $sku,
        string $name,
        int $sellingPaise,
        ?int $mrpPaise = null,
        float $onHand = 20.0,
        bool $onlineVisible = true,
        array $overrides = [],
    ): string {
        return app(TenantContext::class)->actingAsTenant($env['tenant_id'], function () use (
            $env,
            $sku,
            $name,
            $sellingPaise,
            $mrpPaise,
            $onHand,
            $onlineVisible,
            $overrides
        ): string {
            $itemId = (string) Str::uuid7();
            $now = now();

            DB::table('store_items')->insert(array_merge([
                'id' => $itemId,
                'tenant_id' => $env['tenant_id'],
                'store_id' => $env['store_id'],
                'sku' => $sku,
                'name_override' => $name,
                'online_visible' => $onlineVisible,
                'is_available' => true,
                'track_stock' => true,
                'status' => 'active',
                'created_at' => $now,
                'updated_at' => $now,
            ], $overrides));

            DB::table('store_item_prices')->insert([
                'id' => (string) Str::uuid7(),
                'store_item_id' => $itemId,
                'price_list_id' => $env['price_list_id'],
                'mrp_paise' => $mrpPaise ?? ($sellingPaise + 500),
                'selling_price_paise' => $sellingPaise,
                'starts_at' => $now->copy()->subHour(),
                'created_at' => $now,
                'updated_at' => $now,
            ]);

            DB::table('stock_balances')->insert([
                'id' => (string) Str::uuid7(),
                'store_item_id' => $itemId,
                'store_id' => $env['store_id'],
                'on_hand' => $onHand,
                'reserved' => 0,
                'created_at' => $now,
                'updated_at' => $now,
            ]);

            return $itemId;
        });
    }

    public function test_enhanced_public_stores_returns_geo_hours_category_promise_and_sorts_by_distance(): void
    {
        $this->withoutMiddleware(ThrottleRequests::class);
        $this->seed();

        // Store A: Indiranagar (closer to MG Road 12.9716, 77.5946 -> ~5.1 km), OPEN
        $storeA = $this->provisionRetailTenant('fresh-indiranagar', 'owner-a@s4.test', 'Fresh Indiranagar', [
            'city' => 'Bengaluru',
            'pincode' => '560038',
            'address_line' => '100 Feet Road, Indiranagar',
            'lat' => 12.9784,
            'lng' => 77.6408,
            'service_radius_km' => 10.0,
            'settings' => [
                'online_store' => [
                    'basics' => ['category' => 'Groceries'],
                    'branding' => ['logoUrl' => 'https://cdn.example.com/fresh-logo.png'],
                    'theme' => ['heroBannerUrl' => 'https://cdn.example.com/fresh-banner.jpg'],
                ],
                'delivery_promise' => [
                    'mode' => 'minutes',
                    'min_minutes' => 15,
                    'max_minutes' => 25,
                    'badge_label' => 'Express 20 Min',
                ],
                'hours_availability' => [
                    'is_open' => true,
                    'enforce_weekly_schedule' => false,
                ],
            ],
        ]);
        $this->createStoreItem($storeA, 'GROC-001', 'Organic Apples', 19900);

        // Store B: Electronic City (farther -> ~15.7 km), MANUALLY CLOSED
        $storeB = $this->provisionRetailTenant('artisan-bakery', 'owner-b@s4.test', 'Artisan Bakery', [
            'city' => 'Bengaluru',
            'pincode' => '560100',
            'address_line' => 'Phase 1, Electronic City',
            'lat' => 12.8456,
            'lng' => 77.6603,
            'service_radius_km' => 15.0,
            'settings' => [
                'online_store' => [
                    'basics' => ['category' => 'Bakery'],
                    'branding' => ['logoUrl' => 'https://cdn.example.com/bakery-logo.png'],
                    'theme' => ['heroBannerUrl' => 'https://cdn.example.com/bakery-banner.jpg'],
                ],
                'hours_availability' => [
                    'is_open' => false,
                    'enforce_weekly_schedule' => false,
                ],
            ],
        ]);
        $this->createStoreItem($storeB, 'BAKE-001', 'Sourdough Loaf', 24900);

        // 1. Geo distance sorting + enriched fields
        $res = $this->getJson('/api/v1/public/stores?lat=12.9716&lng=77.5946&sort=distance&city=Bengaluru')
            ->assertOk();

        $stores = collect($res->json('data'));
        $idxA = $stores->search(fn (array $s): bool => $s['public_slug'] === $storeA['slug']);
        $idxB = $stores->search(fn (array $s): bool => $s['public_slug'] === $storeB['slug']);
        $this->assertNotFalse($idxA);
        $this->assertNotFalse($idxB);
        $this->assertLessThan($idxB, $idxA, 'Closer Store A must sort ahead of farther Store B');

        $entryA = $stores[$idxA];
        $this->assertEqualsWithDelta(12.9784, (float) $entryA['lat'], 0.0001);
        $this->assertEqualsWithDelta(77.6408, (float) $entryA['lng'], 0.0001);
        $this->assertIsNumeric($entryA['distance_km']);
        $this->assertLessThan(7.0, (float) $entryA['distance_km']);
        $this->assertEqualsWithDelta(10.0, (float) $entryA['service_radius_km'], 0.01);
        $this->assertTrue($entryA['open_now']);
        $this->assertTrue($entryA['is_open']);
        $this->assertSame('Groceries', $entryA['category']);
        $this->assertSame('https://cdn.example.com/fresh-banner.jpg', $entryA['banner_url']);
        $this->assertSame('15–25 mins', $entryA['delivery_promise']['summary_label']);
        $this->assertSame('15–25 mins', $entryA['delivery_promise_label']);
        $this->assertSame(25, $entryA['eta_minutes']);
        $this->assertSame(1, $entryA['items_count']);
        $this->assertContains('cod', $entryA['active_gateways']);

        $entryB = $stores[$idxB];
        $this->assertFalse($entryB['open_now']);
        $this->assertSame('Bakery', $entryB['category']);

        // 2. open_now=1 excludes closed Store B
        $openRes = $this->getJson('/api/v1/public/stores?city=Bengaluru&open_now=1')->assertOk();
        $openSlugs = collect($openRes->json('data'))->pluck('public_slug')->all();
        $this->assertContains($storeA['slug'], $openSlugs);
        $this->assertNotContains($storeB['slug'], $openSlugs);

        // 3. radius_km=8 excludes far Store B (~15.7 km)
        $nearRes = $this->getJson('/api/v1/public/stores?lat=12.9716&lng=77.5946&radius_km=8')->assertOk();
        $nearSlugs = collect($nearRes->json('data'))->pluck('public_slug')->all();
        $this->assertContains($storeA['slug'], $nearSlugs);
        $this->assertNotContains($storeB['slug'], $nearSlugs);

        // 4. category + pincode filters
        $catRes = $this->getJson('/api/v1/public/stores?category=Bakery')->assertOk();
        $this->assertSame([$storeB['slug']], collect($catRes->json('data'))->pluck('public_slug')->all());

        $pinRes = $this->getJson('/api/v1/public/stores?pincode=560038')->assertOk();
        $this->assertSame([$storeA['slug']], collect($pinRes->json('data'))->pluck('public_slug')->all());
    }

    public function test_marketplace_items_searches_across_two_tenants_and_excludes_inactive_and_hidden(): void
    {
        $this->withoutMiddleware(ThrottleRequests::class);
        $this->seed();

        $storeA = $this->provisionRetailTenant('market-a', 'market-a@s4.test', 'Market Alpha', [
            'city' => 'Hyderabad',
            'pincode' => '500034',
            'lat' => 17.4239,
            'lng' => 78.4738,
            'settings' => [
                'online_store' => [
                    'branding' => ['logoUrl' => 'https://cdn.example.com/alpha.png'],
                ],
            ],
        ]);
        $storeB = $this->provisionRetailTenant('market-b', 'market-b@s4.test', 'Market Beta', [
            'city' => 'Hyderabad',
            'pincode' => '500081',
            'lat' => 17.4483,
            'lng' => 78.3915,
            'settings' => [
                'online_store' => [
                    'branding' => ['logoUrl' => 'https://cdn.example.com/beta.png'],
                ],
            ],
        ]);

        $itemA = $this->createStoreItem($storeA, 'RICE-A1', 'Royal Basmati Rice 5kg', 65000, 72000, 12.0, true, [
            'image' => 'https://cdn.example.com/rice-a.jpg',
        ]);
        $itemB = $this->createStoreItem($storeB, 'RICE-B1', 'Aged Basmati Gold 1kg', 16500, 19000, 8.0, true, [
            'image' => 'https://cdn.example.com/rice-b.jpg',
        ]);
        // Excluded items: hidden, inactive, unavailable
        $this->createStoreItem($storeA, 'RICE-HID', 'Hidden Basmati Pack', 12000, 14000, 10.0, false);
        $this->createStoreItem($storeB, 'RICE-INA', 'Inactive Basmati Pack', 12000, 14000, 10.0, true, ['status' => 'inactive']);
        $this->createStoreItem($storeB, 'RICE-UNAV', 'Unavailable Basmati Pack', 12000, 14000, 10.0, true, ['is_available' => false]);

        $res = $this->getJson('/api/v1/public/marketplace/items?q=Basmati&lat=17.4239&lng=78.4738&page=1&per_page=10')
            ->assertOk()
            ->assertJsonPath('meta.current_page', 1)
            ->assertJsonPath('meta.per_page', 10)
            ->assertJsonPath('meta.total', 2)
            ->assertJsonPath('meta.last_page', 1);

        $items = collect($res->json('data'));
        $this->assertCount(2, $items);

        $returnedIds = $items->pluck('id')->all();
        $this->assertContains($itemA, $returnedIds);
        $this->assertContains($itemB, $returnedIds);

        // Closest store (Market Alpha at distance 0) should be first
        $first = $items->first();
        $this->assertSame($itemA, $first['store_item_id']);
        $this->assertSame('Royal Basmati Rice 5kg', $first['name']);
        $this->assertSame('RICE-A1', $first['sku']);
        $this->assertSame('https://cdn.example.com/rice-a.jpg', $first['image']);
        $this->assertSame(65000, $first['selling_price_paise']);
        $this->assertSame(72000, $first['mrp_paise']);
        $this->assertSame('unit', $first['sold_by']);
        $this->assertTrue($first['in_stock']);
        $this->assertSame($storeA['store_id'], $first['store_id']);
        $this->assertSame($storeA['slug'], $first['store_slug']);
        $this->assertSame('Market Alpha', $first['store_name']);
        $this->assertSame('https://cdn.example.com/alpha.png', $first['store_logo_url']);
        $this->assertEqualsWithDelta(0.0, (float) $first['distance_km'], 0.05);
        $this->assertTrue($first['open_now']);
    }

    public function test_global_shopper_otp_email_google_addresses_and_push_tokens_without_cross_store_overwrite(): void
    {
        $this->withoutMiddleware(ThrottleRequests::class);
        $this->seed();

        // 1. OTP request & verify -> issues gss_... token
        $otpRes = $this->postJson('/api/v1/public/shopper/otp/request', [
            'phone' => '9876543210',
        ])->assertOk();

        $devOtp = (string) $otpRes->json('data.dev_otp');
        $this->assertSame(6, strlen($devOtp));
        $this->assertSame($devOtp, (string) $otpRes->json('data.debug_otp'));

        // Wrong OTP fails with 422
        $this->postJson('/api/v1/public/shopper/otp/verify', [
            'phone' => '9876543210',
            'otp' => '000000',
        ])->assertStatus(422);

        $verifyRes = $this->postJson('/api/v1/public/shopper/otp/verify', [
            'phone' => '9876543210',
            'otp' => $devOtp,
            'name' => 'Aarav Sharma',
        ])->assertOk();

        $otpToken = (string) $verifyRes->json('data.token');
        $this->assertStringStartsWith('gss_', $otpToken);
        $this->assertSame('Aarav Sharma', $verifyRes->json('data.shopper.name'));
        $this->assertSame('9876543210', $verifyRes->json('data.shopper.phone'));

        // Reusing consumed OTP fails
        $this->postJson('/api/v1/public/shopper/otp/verify', [
            'phone' => '9876543210',
            'otp' => $devOtp,
        ])->assertStatus(422);

        // 2. GET /me & PUT /me
        $this->withToken($otpToken)
            ->getJson('/api/v1/public/shopper/me')
            ->assertOk()
            ->assertJsonPath('data.shopper.name', 'Aarav Sharma');

        $this->withToken($otpToken)
            ->putJson('/api/v1/public/shopper/me', [
                'name' => 'Aarav S.',
                'email' => 'aarav@example.com',
            ])
            ->assertOk()
            ->assertJsonPath('data.shopper.name', 'Aarav S.')
            ->assertJsonPath('data.shopper.email', 'aarav@example.com');

        // 3. Address CRUD (tests both phone & lat/lng user_app aliases)
        $addr1 = $this->withToken($otpToken)
            ->postJson('/api/v1/public/shopper/addresses', [
                'label' => 'Home',
                'recipient_name' => 'Aarav S.',
                'phone' => '9876543210',
                'line1' => '42 MG Road',
                'city' => 'Bengaluru',
                'state' => 'Karnataka',
                'pincode' => '560001',
                'lat' => 12.9756,
                'lng' => 77.6066,
            ])
            ->assertCreated()
            ->assertJsonPath('data.address.is_default', true)
            ->assertJsonPath('data.address.phone', '9876543210')
            ->json('data.address.id');

        $addr2 = $this->withToken($otpToken)
            ->postJson('/api/v1/public/shopper/addresses', [
                'label' => 'Work',
                'line1' => 'WeWork Embassy TechVillage',
                'city' => 'Bengaluru',
                'pincode' => '560103',
                'is_default' => true,
            ])
            ->assertCreated()
            ->assertJsonPath('data.address.is_default', true)
            ->json('data.address.id');

        $this->withToken($otpToken)
            ->putJson("/api/v1/public/shopper/addresses/{$addr1}", [
                'landmark' => 'Near Trinity Metro',
            ])
            ->assertOk()
            ->assertJsonPath('data.address.landmark', 'Near Trinity Metro');

        // Deleting default addr2 promotes addr1 back to default
        $this->withToken($otpToken)
            ->deleteJson("/api/v1/public/shopper/addresses/{$addr2}")
            ->assertOk()
            ->assertJsonPath('data.deleted', true)
            ->assertJsonPath('data.addresses.0.id', $addr1)
            ->assertJsonPath('data.addresses.0.is_default', true);

        // 4. Global push token registration (does NOT touch tenant push_device_tokens!)
        $fcmToken = 'fcm_global_device_token_'.Str::random(24);
        $this->withToken($otpToken)
            ->postJson('/api/v1/public/shopper/push-tokens', [
                'token' => $fcmToken,
                'platform' => 'android',
            ])
            ->assertCreated()
            ->assertJsonPath('data.registered', true);

        $this->assertDatabaseHas('global_shopper_push_tokens', [
            'token' => $fcmToken,
            'platform' => 'android',
        ]);
        $tenantPushCount = app(TenantContext::class)->withoutTenantScope(
            fn () => DB::table('push_device_tokens')->where('token', $fcmToken)->count()
        );
        $this->assertSame(0, $tenantPushCount);

        $this->withToken($otpToken)
            ->deleteJson('/api/v1/public/shopper/push-tokens', ['token' => $fcmToken])
            ->assertOk()
            ->assertJsonPath('data.unregistered', true);

        $this->assertDatabaseMissing('global_shopper_push_tokens', ['token' => $fcmToken]);

        // 5. Email Register & Login
        $regRes = $this->postJson('/api/v1/public/shopper/register', [
            'name' => 'Priya Menon',
            'email' => 'priya@example.com',
            'password' => 'StrongPass#123',
            'phone' => '9123456789',
        ])->assertCreated();

        $this->assertStringStartsWith('gss_', (string) $regRes->json('data.token'));

        // Duplicate email rejected with 409
        $this->postJson('/api/v1/public/shopper/register', [
            'name' => 'Priya Clone',
            'email' => 'PRIYA@example.com',
            'password' => 'StrongPass#123',
        ])->assertStatus(409);

        // Wrong password rejected with 401
        $this->postJson('/api/v1/public/shopper/login', [
            'email' => 'priya@example.com',
            'password' => 'WrongPassword!',
        ])->assertStatus(401);

        $loginRes = $this->postJson('/api/v1/public/shopper/login', [
            'email' => 'priya@example.com',
            'password' => 'StrongPass#123',
        ])->assertOk();
        $loginToken = (string) $loginRes->json('data.token');
        $this->assertStringStartsWith('gss_', $loginToken);

        // 6. Google Auth verification
        $cfg = PlatformConfig::all();
        $cfg['google_auth'] = [
            'web_client_id' => 'test-google-web-client-id.apps.googleusercontent.com',
            'android_client_id' => '',
            'ios_client_id' => '',
            'enable_customers' => true,
            'enable_staff' => false,
        ];
        PlatformConfig::put($cfg);

        Http::fake([
            'https://oauth2.googleapis.com/tokeninfo*' => Http::response([
                'aud' => 'test-google-web-client-id.apps.googleusercontent.com',
                'iss' => 'https://accounts.google.com',
                'exp' => time() + 3600,
                'sub' => 'google-sub-99999',
                'email' => 'vikram.google@example.com',
                'email_verified' => 'true',
                'name' => 'Vikram Google',
                'picture' => 'https://lh3.googleusercontent.com/avatar.jpg',
            ], 200),
        ]);

        $googleRes = $this->postJson('/api/v1/public/shopper/auth/google', [
            'id_token' => str_repeat('a', 40),
        ])->assertOk();
        $this->assertStringStartsWith('gss_', (string) $googleRes->json('data.token'));
        $this->assertSame('Vikram Google', $googleRes->json('data.shopper.name'));
        $this->assertTrue($googleRes->json('data.shopper.google_linked'));

        // 7. Logout revokes session
        $this->withToken($otpToken)->postJson('/api/v1/public/shopper/logout')->assertOk();
        $this->withToken($otpToken)->getJson('/api/v1/public/shopper/me')->assertStatus(401);
    }

    public function test_transparent_jit_bridge_single_gss_token_across_two_stores_and_unified_orders_rewards_deletion(): void
    {
        $this->withoutMiddleware(ThrottleRequests::class);
        $this->seed();

        $storeA = $this->provisionRetailTenant('jit-store-a', 'jit-a@s4.test', 'JIT Fresh Store', [
            'city' => 'Bengaluru',
            'pincode' => '560038',
            'settings' => [
                'online_store' => [
                    'branding' => ['logoUrl' => 'https://cdn.example.com/jit-a.png'],
                ],
            ],
        ]);
        $storeB = $this->provisionRetailTenant('jit-store-b', 'jit-b@s4.test', 'JIT Spice Bazaar', [
            'city' => 'Bengaluru',
            'pincode' => '560001',
            'settings' => [
                'online_store' => [
                    'branding' => ['logoUrl' => 'https://cdn.example.com/jit-b.png'],
                ],
            ],
        ]);

        $itemA = $this->createStoreItem($storeA, 'JIT-A1', 'Cold Pressed Olive Oil', 45000, 50000, 15.0);
        $itemB = $this->createStoreItem($storeB, 'JIT-B1', 'Malabar Black Pepper', 28000, 32000, 15.0);

        // Place a guest order at Store A BEFORE global shopper signs in (tests auto-linking via JIT bridge!)
        $guestOrderRes = $this->postJson("/api/v1/public/stores/{$storeA['slug']}/checkout", [
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'customer_name' => 'Rohan Guest',
            'customer_phone' => '9988776655',
            'address' => '10 Park Street, Bengaluru',
            'pincode' => '560038',
            'lines' => [
                ['store_item_id' => $itemA, 'qty' => 1],
            ],
        ])->assertCreated();
        $guestOrderId = (string) $guestOrderRes->json('data.id');

        // Request SMS OTP first so phone 9988776655 is verified on register (SEC F-01: unverified phones cannot auto-link prior orders)
        $otpRes = $this->postJson('/api/v1/public/shopper/otp/request', [
            'phone' => '9988776655',
        ])->assertOk();
        $devOtp = (string) $otpRes->json('data.dev_otp');

        // Register Global Shopper with verified phone 9988776655
        $regRes = $this->postJson('/api/v1/public/shopper/register', [
            'name' => 'Rohan Verma',
            'email' => 'rohan.verma@example.com',
            'password' => 'SecurePass#2026',
            'phone' => '9988776655',
            'otp' => $devOtp,
        ])->assertCreated();

        $gssToken = (string) $regRes->json('data.token');
        $this->assertStringStartsWith('gss_', $gssToken);

        // Create a saved global shopper address
        $globalAddressId = (string) $this->withToken($gssToken)
            ->postJson('/api/v1/public/shopper/addresses', [
                'label' => 'Home',
                'recipient_name' => 'Rohan Verma',
                'phone' => '9988776655',
                'line1' => '22 Indiranagar 2nd Stage',
                'city' => 'Bengaluru',
                'state' => 'Karnataka',
                'pincode' => '560038',
                'lat' => 12.9784,
                'lng' => 77.6408,
            ])
            ->assertCreated()
            ->json('data.address.id');

        // 1. Single Bearer gss_ token hits Store A & Store B `/customer/me` -> transparently JIT creates isolated tenant customers!
        $meA = $this->withToken($gssToken)
            ->getJson("/api/v1/public/stores/{$storeA['slug']}/customer/me")
            ->assertOk();
        $custAId = (string) $meA->json('data.customer.id');

        $meB = $this->withToken($gssToken)
            ->getJson("/api/v1/public/stores/{$storeB['slug']}/customer/me")
            ->assertOk();
        $custBId = (string) $meB->json('data.customer.id');

        $this->assertNotEmpty($custAId);
        $this->assertNotEmpty($custBId);
        $this->assertNotSame($custAId, $custBId, 'Each tenant must receive its own isolated customer UUID');

        // Verify prior guest order at Store A was linked to Tenant A's JIT customer row!
        $linkedGuestCustomerId = app(TenantContext::class)->actingAsTenant(
            $storeA['tenant_id'],
            fn () => DB::table('orders')->where('id', $guestOrderId)->value('customer_id')
        );
        $this->assertSame($custAId, (string) $linkedGuestCustomerId);

        // 2. Cart quote on Store A & Store B with Bearer gss_
        $this->withToken($gssToken)
            ->postJson("/api/v1/public/stores/{$storeA['slug']}/cart/quote", [
                'lines' => [['store_item_id' => $itemA, 'qty' => 2]],
                'pincode' => '560038',
            ])
            ->assertOk()
            ->assertJsonPath('data.subtotal_paise', 90000);

        $this->withToken($gssToken)
            ->postJson("/api/v1/public/stores/{$storeB['slug']}/cart/quote", [
                'lines' => [['store_item_id' => $itemB, 'qty' => 1]],
                'pincode' => '560001',
            ])
            ->assertOk()
            ->assertJsonPath('data.subtotal_paise', 28000);

        // 3. Favourites on Store A (strictly isolated from Store B)
        $this->withToken($gssToken)
            ->postJson("/api/v1/public/stores/{$storeA['slug']}/favourites", [
                'store_item_id' => $itemA,
            ])
            ->assertOk()
            ->assertJsonPath('data.saved', true);

        $favsA = $this->withToken($gssToken)
            ->getJson("/api/v1/public/stores/{$storeA['slug']}/favourites")
            ->assertOk()
            ->json('data');
        $this->assertContains($itemA, $favsA);

        $favsB = $this->withToken($gssToken)
            ->getJson("/api/v1/public/stores/{$storeB['slug']}/favourites")
            ->assertOk()
            ->json('data');
        $this->assertSame([], $favsB);

        // 4. Loyalty join on both Store A & Store B (each awards 25 welcome bonus points independently!)
        $this->withToken($gssToken)
            ->postJson("/api/v1/public/stores/{$storeA['slug']}/customer/loyalty/join")
            ->assertOk()
            ->assertJsonPath('data.enrolled', true)
            ->assertJsonPath('data.points', 25);

        $this->withToken($gssToken)
            ->postJson("/api/v1/public/stores/{$storeB['slug']}/customer/loyalty/join")
            ->assertOk()
            ->assertJsonPath('data.enrolled', true)
            ->assertJsonPath('data.points', 25);

        // Credit wallet at Store A (₹150 = 15000 paise) and set Khata balance at Store B (₹50 = 5000 paise)
        app(TenantContext::class)->actingAsTenant($storeA['tenant_id'], function () use ($storeA, $custAId): void {
            app(CustomerWalletService::class)->credit($storeA['tenant_id'], $custAId, 15000, [
                'store_id' => $storeA['store_id'],
                'source' => 'manual_credit',
                'note' => 'Welcome cashback',
            ]);
        });
        app(TenantContext::class)->actingAsTenant($storeB['tenant_id'], function () use ($storeB, $custBId): void {
            DB::table('customers')
                ->where('tenant_id', $storeB['tenant_id'])
                ->where('id', $custBId)
                ->update(['khata_balance_paise' => 5000]);
        });

        // 5. Checkout at Store A using `address_id` from `global_shopper_addresses` (tests fallback!)
        $checkoutA = $this->withToken($gssToken)
            ->postJson("/api/v1/public/stores/{$storeA['slug']}/checkout", [
                'fulfillment' => 'delivery',
                'payment_method' => 'cod',
                'address_id' => $globalAddressId,
                'lines' => [['store_item_id' => $itemA, 'qty' => 1]],
            ])
            ->assertCreated();
        $orderANumber = (string) $checkoutA->json('data.number');
        $orderAId = (string) $checkoutA->json('data.id');

        // 6. Checkout at Store B using user_app inline address object payload!
        $checkoutB = $this->withToken($gssToken)
            ->postJson("/api/v1/public/stores/{$storeB['slug']}/checkout", [
                'fulfillment' => 'delivery',
                'payment_method' => 'cod',
                'customer_name' => 'Rohan Verma',
                'customer_phone' => '9988776655',
                'address' => [
                    'id' => $globalAddressId,
                    'label' => 'Home',
                    'line1' => '22 Indiranagar 2nd Stage',
                    'city' => 'Bengaluru',
                    'pincode' => '560038',
                    'lat' => 12.9784,
                    'lng' => 77.6408,
                ],
                'address_line' => '22 Indiranagar 2nd Stage',
                'city' => 'Bengaluru',
                'pincode' => '560038',
                'note' => 'Ring bell twice',
                'lines' => [['store_item_id' => $itemB, 'qty' => 2]],
            ])
            ->assertCreated();
        $orderBId = (string) $checkoutB->json('data.id');
        $orderBNumber = (string) $checkoutB->json('data.number');
        $orderBTrackToken = (string) $checkoutB->json('data.tracking_token');

        // Mark Store A's second order as delivered to test `?status=active` vs `?status=delivered`
        app(TenantContext::class)->actingAsTenant($storeA['tenant_id'], function () use ($orderAId): void {
            DB::table('orders')->where('id', $orderAId)->update(['status' => 'delivered', 'updated_at' => now()]);
        });

        // 7. Track order with Bearer gss_ (by UUID) AND multi-tenant number+tracking_token unlocks PII cleanly across tenants
        $trackByGss = $this->withToken($gssToken)
            ->postJson('/api/v1/public/orders/track', [
                'number' => $orderBId,
            ])
            ->assertOk();
        $this->assertSame($orderBId, $trackByGss->json('data.id'));
        $this->assertSame('Rohan Verma', $trackByGss->json('data.customer_name'));

        $trackByNumberAndToken = $this->postJson('/api/v1/public/orders/track', [
            'number' => $orderBNumber,
            'tracking_token' => $orderBTrackToken,
        ])->assertOk();
        $this->assertSame($orderBId, $trackByNumberAndToken->json('data.id'));
        $this->assertSame('Rohan Verma', $trackByNumberAndToken->json('data.customer_name'));

        // 8. Unified `GET /api/v1/public/shopper/orders` aggregates BOTH Store A and Store B!
        $allOrdersRes = $this->withToken($gssToken)
            ->getJson('/api/v1/public/shopper/orders?status=all')
            ->assertOk();
        $allOrders = collect($allOrdersRes->json('data.orders'));
        $this->assertCount(3, $allOrders); // Guest linked order A + Order A + Order B

        $orderSlugs = $allOrders->pluck('store_slug')->unique()->values()->all();
        $this->assertContains($storeA['slug'], $orderSlugs);
        $this->assertContains($storeB['slug'], $orderSlugs);

        $orderBEntry = $allOrders->firstWhere('id', $orderBId);
        $this->assertNotNull($orderBEntry);
        $this->assertSame($orderBNumber, $orderBEntry['number']);
        $this->assertSame('JIT Spice Bazaar', $orderBEntry['store_name']);
        $this->assertSame('https://cdn.example.com/jit-b.png', $orderBEntry['store_logo_url']);
        $this->assertNotEmpty($orderBEntry['tracking_token']);
        $this->assertNotEmpty($orderBEntry['items']);
        $this->assertSame('Malabar Black Pepper', $orderBEntry['items'][0]['name']);

        // Status filtering
        $deliveredOrders = collect($this->withToken($gssToken)
            ->getJson('/api/v1/public/shopper/orders?status=delivered')
            ->assertOk()
            ->json('data.orders'));
        $this->assertSame([$orderANumber], $deliveredOrders->pluck('number')->all());

        $activeOrders = collect($this->withToken($gssToken)
            ->getJson('/api/v1/public/shopper/orders?status=active')
            ->assertOk()
            ->json('data.orders'));
        $this->assertCount(2, $activeOrders);

        // 9. Unified `GET /api/v1/public/shopper/rewards` aggregates points (welcome + earned), wallet & khata across both stores!
        // Store A: 25 welcome + 450 earned (₹450 order) = 475 pts; Store B: 25 welcome + 560 earned (₹560 order) = 585 pts => 1060 total!
        $rewardsRes = $this->withToken($gssToken)
            ->getJson('/api/v1/public/shopper/rewards')
            ->assertOk();
        $this->assertSame(1060, $rewardsRes->json('data.total_points'));
        $this->assertSame(106000, $rewardsRes->json('data.total_points_value_paise'));
        $this->assertSame(15000, $rewardsRes->json('data.total_wallet_paise'));
        $this->assertSame(5000, $rewardsRes->json('data.total_khata_paise'));
        $this->assertCount(2, $rewardsRes->json('data.stores'));
        $rewardsBySlug = collect($rewardsRes->json('data.stores'))->keyBy('store_slug');
        $this->assertSame(475, $rewardsBySlug[$storeA['slug']]['points']);
        $this->assertSame(585, $rewardsBySlug[$storeB['slug']]['points']);

        // 10. Deletion request checks cross-store blockers, propagates & cancels cleanly
        $delStatus = $this->withToken($gssToken)
            ->getJson('/api/v1/public/shopper/deletion-request')
            ->assertOk();
        $this->assertFalse($delStatus->json('data.pending'));
        $this->assertFalse($delStatus->json('data.can_request'));
        $this->assertNotEmpty($delStatus->json('data.blockers'));

        $this->withToken($gssToken)
            ->postJson('/api/v1/public/shopper/deletion-request', ['reason' => 'No longer needed'])
            ->assertCreated()
            ->assertJsonPath('data.pending', true);

        // Propagated to both tenant customer_deletion_requests tables
        $tenantDelCount = app(TenantContext::class)->withoutTenantScope(
            fn () => DB::table('customer_deletion_requests')
                ->whereIn('customer_id', [$custAId, $custBId])
                ->where('status', 'pending')
                ->count()
        );
        $this->assertSame(2, $tenantDelCount);

        $this->withToken($gssToken)
            ->deleteJson('/api/v1/public/shopper/deletion-request')
            ->assertOk()
            ->assertJsonPath('data.cancelled', true)
            ->assertJsonPath('data.pending', false);

        // 11. Legacy `scs_` storefront customer session remains 100% untouched and functional
        $scsToken = app(TenantContext::class)->actingAsTenant(
            $storeA['tenant_id'],
            fn () => app(StorefrontCustomerAuthService::class)->issueSession(
                $storeA['tenant_id'],
                $storeA['store_id'],
                $custAId,
                'otp'
            )
        );
        $this->assertStringStartsWith('scs_', $scsToken);
        $this->withToken($scsToken)
            ->getJson("/api/v1/public/stores/{$storeA['slug']}/customer/me")
            ->assertOk()
            ->assertJsonPath('data.customer.id', $custAId);
        // `scs_` is strictly tenant-scoped: must NOT authenticate at Store B!
        $this->withToken($scsToken)
            ->getJson("/api/v1/public/stores/{$storeB['slug']}/customer/me")
            ->assertStatus(401);
    }
}
