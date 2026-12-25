<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Identity\Models\User;
use App\Modules\Orders\Services\FulfillmentRouter;
use App\Modules\Tenancy\Actions\CreateTenant;
use App\Modules\Tenancy\Models\Store;
use App\Support\PlatformConfig;
use App\Support\TenantSettings;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

class MultiCitySmartAutoRoutingTest extends TestCase
{
    use RefreshDatabase;

    /**
     * Provision a single multi-city tenant with 4 active online nodes:
     *  - Hyd Store     (17.4126, 78.4483, r=12km, pins 500034/500001)
     *  - Hyd Darkstore (17.4486, 78.3908, r=15km, pins 500081/500032)
     *  - Blr Store     (12.9784, 77.6408, r=12km, pins 560038/560001)
     *  - Blr Darkstore (12.9352, 77.6245, r=15km, pins 560034/560095)
     *
     * @return array<string, mixed>
     */
    private function seedHydBlrTopology(string $slugPrefix = 'mc-hydblr'): array
    {
        $this->seed();
        Cache::flush();

        $email = "owner@{$slugPrefix}.test";
        $tenant = app(CreateTenant::class)->handle([
            'owner_name' => 'MultiCity Owner',
            'email' => $email,
            'password' => 'MultiCity!123',
            'business_name' => 'FreshNation Retail',
            'legal_name' => 'FreshNation Pvt Ltd',
            'slug' => "{$slugPrefix}-hyd-store",
            'kind' => 'multi_store',
            'plan_code' => 'enterprise',
            'cycle' => 'monthly',
        ], null);

        $tenantId = (string) $tenant->id;
        $owner = User::query()->where('email', $email)->firstOrFail();
        $owner->update(['must_change_password' => false]);

        TenantSettings::merge($tenantId, [
            'ecommerce_enabled' => true,
            'online_fulfillment_source' => 'smart_auto',
            'online_smart_auto_preference' => 'nearest_wins',
            'allow_split_order_checkout' => false,
        ]);

        $open247 = [
            'hours_availability' => [
                'is_open' => true,
                'enforce_weekly_schedule' => false,
            ],
        ];

        $hydStore = Store::withoutTenancy()->where('tenant_id', $tenantId)->firstOrFail();
        $hydStore->update([
            'name' => 'Hyderabad Banjara Store',
            'code' => 'HYD-STR',
            'public_slug' => "{$slugPrefix}-hyd-store",
            'location_role' => 'store',
            'warehouse_type' => null,
            'accepts_online_orders' => true,
            'city' => 'Hyderabad',
            'state_code' => '36',
            'pincode' => '500034',
            'lat' => 17.4126,
            'lng' => 78.4483,
            'service_radius_km' => 12.0,
            'serviceable_pincodes' => ['500034', '500001'],
            'status' => 'active',
            'settings' => array_merge(is_array($hydStore->settings) ? $hydStore->settings : [], $open247),
        ]);

        $hydDark = Store::withoutTenancy()->create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'name' => 'Hyderabad Madhapur Darkstore',
            'code' => 'HYD-DK1',
            'public_slug' => "{$slugPrefix}-hyd-dark",
            'location_role' => 'warehouse',
            'warehouse_type' => 'dark_store',
            'accepts_online_orders' => true,
            'city' => 'Hyderabad',
            'state_code' => '36',
            'pincode' => '500081',
            'lat' => 17.4486,
            'lng' => 78.3908,
            'service_radius_km' => 15.0,
            'serviceable_pincodes' => ['500081', '500032'],
            'timezone' => 'Asia/Kolkata',
            'gst_pricing_mode' => 'inclusive',
            'status' => 'active',
            'settings' => $open247,
        ]);

        $blrStore = Store::withoutTenancy()->create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'name' => 'Bangalore Indiranagar Store',
            'code' => 'BLR-STR',
            'public_slug' => "{$slugPrefix}-blr-store",
            'location_role' => 'store',
            'warehouse_type' => null,
            'accepts_online_orders' => true,
            'city' => 'Bangalore',
            'state_code' => '29',
            'pincode' => '560038',
            'lat' => 12.9784,
            'lng' => 77.6408,
            'service_radius_km' => 12.0,
            'serviceable_pincodes' => ['560038', '560001'],
            'timezone' => 'Asia/Kolkata',
            'gst_pricing_mode' => 'inclusive',
            'status' => 'active',
            'settings' => $open247,
        ]);

        $blrDark = Store::withoutTenancy()->create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'name' => 'Bangalore Koramangala Darkstore',
            'code' => 'BLR-DK1',
            'public_slug' => "{$slugPrefix}-blr-dark",
            'location_role' => 'warehouse',
            'warehouse_type' => 'dark_store',
            'accepts_online_orders' => true,
            'city' => 'Bangalore',
            'state_code' => '29',
            'pincode' => '560034',
            'lat' => 12.9352,
            'lng' => 77.6245,
            'service_radius_km' => 15.0,
            'serviceable_pincodes' => ['560034', '560095'],
            'timezone' => 'Asia/Kolkata',
            'gst_pricing_mode' => 'inclusive',
            'status' => 'active',
            'settings' => $open247,
        ]);

        $priceListId = (string) (DB::table('price_lists')->where('tenant_id', $tenantId)->value('id') ?: Str::uuid7());
        if (! DB::table('price_lists')->where('id', $priceListId)->exists()) {
            DB::table('price_lists')->insert([
                'id' => $priceListId,
                'tenant_id' => $tenantId,
                'name' => 'Default',
                'is_default' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        // Seed SKU-APPLE (50 stock at all 4 nodes) and SKU-MANGO (for split tests)
        $nodes = [
            'hyd_store' => $hydStore,
            'hyd_dark' => $hydDark,
            'blr_store' => $blrStore,
            'blr_dark' => $blrDark,
        ];

        $appleIds = [];
        $mangoIds = [];
        foreach ($nodes as $key => $node) {
            $appleIds[$key] = $this->seedItem($tenantId, (string) $node->id, $priceListId, 'SKU-APPLE', 'Kashmir Apples 1kg', 20000, 50.0);
            $mangoIds[$key] = $this->seedItem($tenantId, (string) $node->id, $priceListId, 'SKU-MANGO', 'Alphonso Mangoes 1kg', 35000, 50.0);
        }

        return [
            'tenant_id' => $tenantId,
            'owner' => $owner,
            'price_list_id' => $priceListId,
            'hyd_store' => $hydStore->fresh(),
            'hyd_dark' => $hydDark->fresh(),
            'blr_store' => $blrStore->fresh(),
            'blr_dark' => $blrDark->fresh(),
            'apple' => $appleIds,
            'mango' => $mangoIds,
        ];
    }

    /**
     * @param  array<string, mixed>|null  $details
     */
    private function seedItem(
        string $tenantId,
        string $storeId,
        string $priceListId,
        string $sku,
        string $name,
        int $pricePaise,
        float $onHand,
        ?array $details = null,
    ): string {
        $id = (string) Str::uuid7();
        $now = now();
        DB::table('store_items')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'sku' => $sku,
            'name_override' => $name,
            'gst_bps' => 500,
            'status' => 'active',
            'online_visible' => true,
            'is_available' => true,
            'track_stock' => true,
            'details' => $details !== null ? json_encode($details) : null,
            'created_at' => $now,
            'updated_at' => $now,
        ]);
        DB::table('store_item_prices')->insert([
            'id' => (string) Str::uuid7(),
            'price_list_id' => $priceListId,
            'store_item_id' => $id,
            'selling_price_paise' => $pricePaise,
            'mrp_paise' => $pricePaise,
            'starts_at' => $now->copy()->subDays(7),
            'created_at' => $now,
            'updated_at' => $now,
        ]);
        DB::table('stock_balances')->insert([
            'id' => (string) Str::uuid7(),
            'store_id' => $storeId,
            'store_item_id' => $id,
            'on_hand' => $onHand,
            'reserved' => 0,
            'updated_at' => $now,
        ]);

        return $id;
    }

    private function setStock(string $storeId, string $itemId, float $onHand): void
    {
        DB::table('stock_balances')
            ->where('store_id', $storeId)
            ->where('store_item_id', $itemId)
            ->update(['on_hand' => $onHand, 'reserved' => 0, 'updated_at' => now()]);
    }

    public function test_s1_s2_s3_happy_path_nearest_vs_warehouse_first_and_oos_isolation(): void
    {
        $env = $this->seedHydBlrTopology('mc-s123');
        $blrSlug = $env['blr_store']->public_slug;
        $hydSlug = $env['hyd_store']->public_slug;

        // --- S1: Happy path — Hyd GPS routes to Hyd, Blr GPS routes to Blr (0% overlap) ---
        $hydOrd = $this->postJson("/api/v1/public/stores/{$hydSlug}/checkout", [
            'customer_name' => 'Hyd Buyer',
            'customer_phone' => '9876500001',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => 'Madhapur Tech Park',
            'pincode' => '500081',
            'latitude' => 17.4480,
            'longitude' => 78.3910,
            'lines' => [['store_item_id' => $env['apple']['hyd_store'], 'qty' => 1]],
        ])->assertCreated();
        $this->assertSame((string) $env['hyd_dark']->id, (string) $hydOrd->json('data.allocated_store_id'));

        $blrOrd = $this->postJson("/api/v1/public/stores/{$blrSlug}/checkout", [
            'customer_name' => 'Blr Buyer',
            'customer_phone' => '9876500002',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '100ft Rd Indiranagar',
            'pincode' => '560038',
            'latitude' => 12.9780, // ~0.1 km from Blr Store, ~5 km from Blr Darkstore
            'longitude' => 77.6410,
            'lines' => [['store_item_id' => $env['apple']['blr_store'], 'qty' => 1]],
        ])->assertCreated();
        $this->assertSame((string) $env['blr_store']->id, (string) $blrOrd->json('data.allocated_store_id'));

        // --- S2: warehouse_first prefers Blr Darkstore over closer Blr Store, NEVER considers Hyd ---
        TenantSettings::merge($env['tenant_id'], [
            'online_fulfillment_source' => 'smart_auto',
            'online_smart_auto_preference' => 'warehouse_first',
        ]);
        $whFirstOrd = $this->postJson("/api/v1/public/stores/{$blrSlug}/checkout", [
            'customer_name' => 'Blr WH First',
            'customer_phone' => '9876500003',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '100ft Rd Indiranagar',
            'pincode' => '560038',
            'latitude' => 12.9780,
            'longitude' => 77.6410,
            'lines' => [['store_item_id' => $env['apple']['blr_store'], 'qty' => 1]],
        ])->assertCreated();
        $this->assertSame((string) $env['blr_dark']->id, (string) $whFirstOrd->json('data.allocated_store_id'));

        // --- S3: Blr Darkstore OOS -> fails over to Blr Store; BOTH Blr OOS -> conflict.insufficient_stock (NEVER Hyd!) ---
        $this->setStock((string) $env['blr_dark']->id, $env['apple']['blr_dark'], 0);
        $failoverOrd = $this->postJson("/api/v1/public/stores/{$blrSlug}/checkout", [
            'customer_name' => 'Blr Failover',
            'customer_phone' => '9876500004',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '100ft Rd Indiranagar',
            'pincode' => '560038',
            'latitude' => 12.9780,
            'longitude' => 77.6410,
            'lines' => [['store_item_id' => $env['apple']['blr_store'], 'qty' => 1]],
        ])->assertCreated();
        $this->assertSame((string) $env['blr_store']->id, (string) $failoverOrd->json('data.allocated_store_id'));

        // Now deplete Blr Store too (Hyd still has 50+50 stock!) -> MUST reject with conflict.insufficient_stock!
        $this->setStock((string) $env['blr_store']->id, $env['apple']['blr_store'], 0);
        $this->postJson("/api/v1/public/stores/{$blrSlug}/checkout", [
            'customer_name' => 'Blr Both OOS',
            'customer_phone' => '9876500005',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '100ft Rd Indiranagar',
            'pincode' => '560038',
            'latitude' => 12.9780,
            'longitude' => 77.6410,
            'lines' => [['store_item_id' => $env['apple']['blr_store'], 'qty' => 1]],
        ])->assertStatus(422)
            ->assertJsonPath('error.code', 'conflict.insufficient_stock');
    }

    public function test_s4_split_order_supports_combo_within_city_and_never_splits_across_cities(): void
    {
        $env = $this->seedHydBlrTopology('mc-s4');
        TenantSettings::merge($env['tenant_id'], [
            'allow_split_order_checkout' => true,
            'online_fulfillment_source' => 'smart_auto',
            'online_smart_auto_preference' => 'nearest_wins',
        ]);

        // Add Combo item (requires 2x SKU-APPLE) ONLY buildable at Blr Store (Blr Store has 10 apples, Blr Darkstore has 0 apples!)
        // Meanwhile SKU-MANGO is ONLY in Blr Darkstore (Blr Store has 0 mangoes, Blr Darkstore has 10 mangoes!)
        $this->setStock((string) $env['blr_dark']->id, $env['apple']['blr_dark'], 0);
        $this->setStock((string) $env['blr_store']->id, $env['apple']['blr_store'], 10);
        $this->setStock((string) $env['blr_store']->id, $env['mango']['blr_store'], 0);
        $this->setStock((string) $env['blr_dark']->id, $env['mango']['blr_dark'], 10);

        $comboBlrStoreId = $this->seedItem(
            $env['tenant_id'],
            (string) $env['blr_store']->id,
            $env['price_list_id'],
            'SKU-APPLE-COMBO',
            'Apple Family Pack (2kg)',
            38000,
            0.0, // combo stock is derived from component SKU-APPLE (on_hand = 0 directly! Bug A7 test!)
            [
                'product_type' => 'Combo',
                'is_combo' => true,
                'combo_components' => [
                    ['store_item_id' => $env['apple']['blr_store'], 'sku' => 'SKU-APPLE', 'qty' => 2],
                ],
            ]
        );
        $this->seedItem(
            $env['tenant_id'],
            (string) $env['blr_dark']->id,
            $env['price_list_id'],
            'SKU-APPLE-COMBO',
            'Apple Family Pack (2kg)',
            38000,
            0.0,
            [
                'product_type' => 'Combo',
                'is_combo' => true,
                'combo_components' => [
                    ['store_item_id' => $env['apple']['blr_dark'], 'sku' => 'SKU-APPLE', 'qty' => 2],
                ],
            ]
        );

        // Bug A7: planSplitFulfillment() MUST evaluate ComboStockService::maxBuildableQty() and split cleanly across Blr Store + Blr Darkstore!
        $plan = app(FulfillmentRouter::class)->planSplitFulfillment(
            $env['blr_store'],
            [
                ['store_item_id' => $comboBlrStoreId, 'qty' => 2],
                ['store_item_id' => $env['mango']['blr_store'], 'qty' => 1],
            ],
            [
                'pincode' => '560038',
                'lat' => 12.9784,
                'lng' => 77.6408,
            ],
        );

        $this->assertNotNull($plan, 'Split order with Combo item must succeed across Blr Store + Blr Darkstore');
        $this->assertTrue($plan['is_split_order']);
        $this->assertSame(2, $plan['fulfillment_count']);
        $legStoreIds = collect($plan['legs'])->pluck('store_id')->all();
        $this->assertContains((string) $env['blr_store']->id, $legStoreIds);
        $this->assertContains((string) $env['blr_dark']->id, $legStoreIds);
        $this->assertNotContains((string) $env['hyd_store']->id, $legStoreIds);
        $this->assertNotContains((string) $env['hyd_dark']->id, $legStoreIds);

        // Cross-city split MUST NEVER happen even with skip_serviceability=true when Item A is only in Blr and Item B is only in Hyd!
        $this->setStock((string) $env['blr_dark']->id, $env['mango']['blr_dark'], 0);
        $crossCityPlan = app(FulfillmentRouter::class)->planSplitFulfillment(
            $env['blr_store'],
            [
                ['store_item_id' => $env['apple']['blr_store'], 'qty' => 1],
                ['store_item_id' => $env['mango']['blr_store'], 'qty' => 1],
            ],
            [
                'skip_serviceability' => true,
            ],
        );
        $this->assertNull($crossCityPlan, 'Split order must NEVER pair a Bangalore node with a Hyderabad node');
    }

    public function test_s5_s6_closed_hours_stale_warehouse_hours_and_multi_city_pool_availability(): void
    {
        $env = $this->seedHydBlrTopology('mc-s56');
        $blrSlug = $env['blr_store']->public_slug;

        Carbon::setTestNow(Carbon::create(2026, 12, 24, 15, 0, 0, 'Asia/Kolkata'));
        try {
            // --- S5 + Bug A10: Blr Store closed, Blr Darkstore open via modern hours_availability despite STALE legacy warehouse hours ---
            $env['blr_store']->update([
                'settings' => array_merge($env['blr_store']->settings ?? [], [
                    'hours_availability' => ['is_open' => false, 'enforce_weekly_schedule' => false],
                ]),
            ]);
            $env['blr_dark']->update([
                'settings' => array_merge($env['blr_dark']->settings ?? [], [
                    'hours_availability' => ['is_open' => true, 'enforce_weekly_schedule' => false],
                    'warehouse' => ['open_time' => '02:00', 'close_time' => '03:00'], // STALE legacy hours!
                ]),
            ]);

            $this->assertTrue(app(FulfillmentRouter::class)->isNodeOpenNow($env['blr_dark']->fresh()), 'Bug A10: modern hours_availability must not fall through to stale warehouse hours');

            $s5Ord = $this->postJson("/api/v1/public/stores/{$blrSlug}/checkout", [
                'customer_name' => 'Blr Dark Open',
                'customer_phone' => '9876500051',
                'fulfillment' => 'delivery',
                'payment_method' => 'cod',
                'address' => 'Indiranagar',
                'pincode' => '560038',
                'latitude' => 12.9784,
                'longitude' => 77.6408,
                'lines' => [['store_item_id' => $env['apple']['blr_store'], 'qty' => 1]],
            ])->assertCreated();
            $this->assertSame((string) $env['blr_dark']->id, (string) $s5Ord->json('data.allocated_store_id'));

            // --- S6 + Bug A8: BOTH Blr closed while Hyd is OPEN -> checkout fails with all_locations_closed AND /public/stores/{blrSlug} reports open_now=false! ---
            $env['blr_dark']->update([
                'settings' => array_merge($env['blr_dark']->settings ?? [], [
                    'hours_availability' => ['is_open' => false, 'enforce_weekly_schedule' => false],
                ]),
            ]);

            $this->postJson("/api/v1/public/stores/{$blrSlug}/checkout", [
                'customer_name' => 'Blr All Closed',
                'customer_phone' => '9876500061',
                'fulfillment' => 'delivery',
                'payment_method' => 'cod',
                'address' => 'Indiranagar',
                'pincode' => '560038',
                'latitude' => 12.9784,
                'longitude' => 77.6408,
                'lines' => [['store_item_id' => $env['apple']['blr_store'], 'qty' => 1]],
            ])->assertStatus(422)
                ->assertJsonPath('error.code', 'delivery.all_locations_closed');

            // Bug A8: Browsing Blr storefront WITHOUT coords AND WITH Blr coords/pincode both report open_now = false!
            $this->getJson("/api/v1/public/stores/{$blrSlug}")
                ->assertOk()
                ->assertJsonPath('data.open_now', false);

            $this->getJson("/api/v1/public/stores/{$blrSlug}?pincode=560038&lat=12.9784&lng=77.6408")
                ->assertOk()
                ->assertJsonPath('data.open_now', false);

            // Meanwhile Hyderabad storefront STILL accurately reports open_now = true!
            $this->getJson("/api/v1/public/stores/{$env['hyd_store']->public_slug}")
                ->assertOk()
                ->assertJsonPath('data.open_now', true);
        } finally {
            Carbon::setTestNow();
        }
    }

    public function test_s7_s8_s9_s10_unconfigured_guard_pincode_only_stale_pincode_gps_override_location_required_and_public_stores(): void
    {
        $env = $this->seedHydBlrTopology('mc-s789');
        $blrSlug = $env['blr_store']->public_slug;
        $hydSlug = $env['hyd_store']->public_slug;

        // --- S9 + Bug A6: Stale prefilled Hyd pincode (500001) + Blr GPS (12.9784, 77.6408) -> GPS radius evaluated strictly, Hyd eliminated, Blr wins! ---
        $s9Res = $this->postJson("/api/v1/public/stores/{$hydSlug}/checkout", [
            'customer_name' => 'Blr Guest On Hyd URL',
            'customer_phone' => '9876500091',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => 'Indiranagar Bangalore',
            'pincode' => '500001', // Stale Hyd pincode!
            'latitude' => 12.9784, // Bangalore GPS!
            'longitude' => 77.6408,
            'lines' => [['store_item_id' => $env['apple']['hyd_store'], 'qty' => 1]],
        ])->assertCreated();
        $this->assertSame((string) $env['blr_store']->id, (string) $s9Res->json('data.allocated_store_id'), 'Bug A6: Stale Hyd pincode must NEVER override Bangalore GPS');

        // --- S7 + Bug A2: Unconfigured Hyd node (radius=null, pincodes=null) NEVER matches Bangalore GPS 500 km away! ---
        $env['hyd_store']->update(['service_radius_km' => null, 'serviceable_pincodes' => null]);
        $env['hyd_dark']->update(['service_radius_km' => null, 'serviceable_pincodes' => null]);
        $this->setStock((string) $env['blr_store']->id, $env['apple']['blr_store'], 0);
        $this->setStock((string) $env['blr_dark']->id, $env['apple']['blr_dark'], 0);

        $this->postJson("/api/v1/public/stores/{$blrSlug}/checkout", [
            'customer_name' => 'Blr OOS vs Unconfigured Hyd',
            'customer_phone' => '9876500071',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => 'Indiranagar Bangalore',
            'pincode' => '560038',
            'latitude' => 12.9784,
            'longitude' => 77.6408,
            'lines' => [['store_item_id' => $env['apple']['blr_store'], 'qty' => 1]],
        ])->assertStatus(422)
            ->assertJsonPath('error.code', 'conflict.insufficient_stock');

        // Restore Blr stock and Hyd radii for S8 & S10
        $this->setStock((string) $env['blr_store']->id, $env['apple']['blr_store'], 50);
        $this->setStock((string) $env['blr_dark']->id, $env['apple']['blr_dark'], 50);
        $env['hyd_store']->update(['service_radius_km' => 12.0]);
        $env['hyd_dark']->update(['service_radius_km' => 15.0]);

        // --- S8 + Bug A3: Pincode-only customer vs Radius-only nodes ---
        // Clear serviceable_pincodes on ALL 4 nodes (radius-only setup!)
        $env['blr_store']->update(['serviceable_pincodes' => null]);
        $env['blr_dark']->update(['serviceable_pincodes' => null]);

        // 8a. Without Maps key: Blr pincode 560099 (not any store's own pincode) fails closed (out_of_service_area) — NEVER matches Hyd!
        $this->postJson("/api/v1/public/stores/{$hydSlug}/checkout", [
            'customer_name' => 'Pincode Only No Maps',
            'customer_phone' => '9876500081',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => 'HSR Bangalore',
            'pincode' => '560099',
            'lines' => [['store_item_id' => $env['apple']['hyd_store'], 'qty' => 1]],
        ])->assertStatus(422)
            ->assertJsonPath('error.code', 'delivery.out_of_service_area');

        // 8b. Pincode matching Blr Store's own baseline pincode (560038) succeeds and picks Blr Store (NEVER Hyd)!
        $ownPinRes = $this->postJson("/api/v1/public/stores/{$hydSlug}/checkout", [
            'customer_name' => 'Pincode Baseline Blr',
            'customer_phone' => '9876500082',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => 'Indiranagar',
            'pincode' => '560038',
            'lines' => [['store_item_id' => $env['apple']['hyd_store'], 'qty' => 1]],
        ])->assertCreated();
        $this->assertSame((string) $env['blr_store']->id, (string) $ownPinRes->json('data.allocated_store_id'));

        // 8c. With Maps key + cached Google Geocode for pincode 560095 (Koramangala) -> resolves to Blr Darkstore!
        Cache::flush();
        PlatformConfig::put(['maps' => ['api_key' => 'AIzaTestKey', 'server_api_key' => 'AIzaServerTestKey']]);
        Http::fake([
            'https://maps.googleapis.com/maps/api/geocode/json*' => Http::response([
                'status' => 'OK',
                'results' => [[
                    'geometry' => ['location' => ['lat' => 12.9355, 'lng' => 77.6248]],
                ]],
            ], 200),
            'https://maps.googleapis.com/maps/api/distancematrix/json*' => Http::response([
                'status' => 'OK',
                'rows' => [['elements' => [
                    ['status' => 'OK', 'distance' => ['value' => 500], 'duration' => ['value' => 180]],
                    ['status' => 'OK', 'distance' => ['value' => 6000], 'duration' => ['value' => 1200]],
                ]]],
            ], 200),
        ]);

        $geoPinRes = $this->postJson("/api/v1/public/stores/{$hydSlug}/checkout", [
            'customer_name' => 'Geocoded Pincode Blr',
            'customer_phone' => '9876500083',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => 'Koramangala 5th Block',
            'pincode' => '560095',
            'lines' => [['store_item_id' => $env['apple']['hyd_store'], 'qty' => 1]],
        ])->assertCreated();
        $this->assertSame((string) $env['blr_dark']->id, (string) $geoPinRes->json('data.allocated_store_id'));

        // Clear PlatformConfig so no external calls affect subsequent assertions
        PlatformConfig::put(['maps' => ['api_key' => '', 'server_api_key' => '']]);

        // --- S10: Missing BOTH pincode & GPS on multi-city geo-configured tenant -> 422 delivery.location_required ---
        $this->postJson("/api/v1/public/stores/{$blrSlug}/checkout", [
            'customer_name' => 'No Location Buyer',
            'customer_phone' => '9876500101',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => 'Somewhere in India',
            'lines' => [['store_item_id' => $env['apple']['blr_store'], 'qty' => 1]],
        ])->assertStatus(422)
            ->assertJsonPath('error.code', 'delivery.location_required');

        // --- S10b: GET /api/v1/public/stores respects pincode, service_radius_km, AND surfaces darkstore-only city! ---
        $puneDark = Store::withoutTenancy()->create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $env['tenant_id'],
            'name' => 'Pune Baner Darkstore',
            'code' => 'PUN-DK1',
            'public_slug' => 'mc-s789-pune-dark',
            'location_role' => 'warehouse',
            'warehouse_type' => 'dark_store',
            'accepts_online_orders' => true,
            'city' => 'Pune',
            'state_code' => '27',
            'pincode' => '411045',
            'lat' => 18.5590,
            'lng' => 73.7868,
            'service_radius_km' => 12.0,
            'serviceable_pincodes' => ['411045'],
            'timezone' => 'Asia/Kolkata',
            'gst_pricing_mode' => 'inclusive',
            'status' => 'active',
            'settings' => ['hours_availability' => ['is_open' => true, 'enforce_weekly_schedule' => false]],
        ]);

        // Pincode filter returns ONLY Blr Store (560038), excludes Hyd & Pune
        $pinList = $this->getJson('/api/v1/public/stores?pincode=560038')->assertOk();
        $pinSlugs = collect($pinList->json('data'))->pluck('public_slug')->all();
        $this->assertContains($blrSlug, $pinSlugs);
        $this->assertNotContains($hydSlug, $pinSlugs);
        $this->assertNotContains($puneDark->public_slug, $pinSlugs);

        // GPS query in Bangalore respects service_radius_km (excludes Hyd & Pune 500+ km away, deduplicates Blr Darkstore behind Blr Store!)
        $gpsList = $this->getJson('/api/v1/public/stores?lat=12.9784&lng=77.6408')->assertOk();
        $gpsSlugs = collect($gpsList->json('data'))->pluck('public_slug')->all();
        $this->assertContains($blrSlug, $gpsSlugs);
        $this->assertNotContains($env['blr_dark']->public_slug, $gpsSlugs, 'Darkstore in same city as retail store must be deduplicated');
        $this->assertNotContains($hydSlug, $gpsSlugs, 'Hyd Store outside its 12 km service_radius_km must be excluded');
        $this->assertNotContains($puneDark->public_slug, $gpsSlugs);

        // Darkstore-only city (Pune) IS surfaced cleanly!
        $puneList = $this->getJson('/api/v1/public/stores?city=Pune')->assertOk();
        $puneSlugs = collect($puneList->json('data'))->pluck('public_slug')->all();
        $this->assertContains($puneDark->public_slug, $puneSlugs, 'Darkstore-only city must be surfaced cleanly in public/stores');
    }
}
