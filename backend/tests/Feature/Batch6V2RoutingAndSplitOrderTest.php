<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Identity\Models\User;
use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Orders\Actions\PlaceOrder;
use App\Modules\Orders\Models\OrderFulfillment;
use App\Modules\Printing\Models\Printer;
use App\Modules\Tenancy\Actions\CreateTenant;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\PlatformConfig;
use App\Support\Tenancy\RlsHelper;
use App\Support\Tenancy\TenantContext;
use App\Support\TenantSettings;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Tests\TestCase;

class Batch6V2RoutingAndSplitOrderTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        Cache::flush();
    }

    protected function tearDown(): void
    {
        Cache::flush();
        parent::tearDown();
    }

    /**
     * Seed a Bengaluru 2-location topology (Indiranagar Retail Store + Whitefield Online Hub)
     * overlapping at HAL Old Airport Road (12.9740, 77.6750):
     *  - Indiranagar Store: (12.9784, 77.6408) — ~3.74 km straight-line (closer by Haversine!)
     *  - Whitefield Hub:    (12.9698, 77.7200) — ~4.90 km straight-line (slightly farther by Haversine!)
     *
     * @return array{
     *   tenant: Tenant,
     *   owner: User,
     *   session: array<string, string>,
     *   priceListId: string,
     *   storeA: Store,
     *   warehouseB: Store
     * }
     */
    private function seedTwoNodeTopology(string $slug): array
    {
        $this->seed(DatabaseSeeder::class);

        $tenant = app(CreateTenant::class)->handle([
            'kind' => 'single_store',
            'business_name' => 'Batch6 Fresh '.strtoupper($slug),
            'owner_name' => 'Asha Rao',
            'slug' => $slug,
            'email' => "owner@{$slug}.test",
            'password' => 'SecretPass123!',
            'plan_code' => 'enterprise',
        ], null);

        $storeA = Store::withoutTenancy()->where('tenant_id', $tenant->id)->firstOrFail();
        $storeA->update([
            'name' => 'Indiranagar Store',
            'code' => 'IND1',
            'public_slug' => $slug,
            'location_role' => 'store',
            'accepts_online_orders' => true,
            'status' => 'active',
            'lat' => 12.9784,
            'lng' => 77.6408,
            'service_radius_km' => 10.0,
            'serviceable_pincodes' => ['560038', '560037'],
            'online_routing_priority' => 100,
            'timezone' => 'Asia/Kolkata',
        ]);

        $warehouseB = Store::withoutTenancy()->create([
            'tenant_id' => $tenant->id,
            'name' => 'Whitefield Online Hub',
            'code' => 'WFD1',
            'public_slug' => "{$slug}-wfd",
            'location_role' => 'warehouse',
            'warehouse_type' => 'warehouse',
            'accepts_online_orders' => true,
            'status' => 'active',
            'is_default' => false,
            'lat' => 12.9698,
            'lng' => 77.7200,
            'service_radius_km' => 10.0,
            'serviceable_pincodes' => ['560066', '560037'],
            'online_routing_priority' => 100,
            'timezone' => 'Asia/Kolkata',
        ]);

        TenantSettings::merge((string) $tenant->id, [
            'ecommerce_enabled' => true,
            'online_fulfillment_source' => 'smart_auto',
            'online_smart_auto_preference' => 'nearest_wins',
            'online_traffic_eta_tiebreaker' => false,
            'allow_split_order_checkout' => false,
        ]);

        $owner = User::query()->where('email', "owner@{$slug}.test")->firstOrFail();
        $owner->update(['must_change_password' => false]);

        $priceListId = (string) DB::table('price_lists')
            ->where('tenant_id', $tenant->id)
            ->orderByDesc('is_default')
            ->value('id');
        if ($priceListId === '') {
            $priceListId = (string) Str::uuid7();
            DB::table('price_lists')->insert([
                'id' => $priceListId,
                'tenant_id' => $tenant->id,
                'name' => 'Default',
                'is_default' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        return [
            'tenant' => $tenant,
            'owner' => $owner->fresh(),
            'session' => [
                'tenant_id' => (string) $tenant->id,
                'active_store_id' => (string) $storeA->id,
            ],
            'priceListId' => $priceListId,
            'storeA' => $storeA->fresh(),
            'warehouseB' => $warehouseB->fresh(),
        ];
    }

    private function createItemWithStock(
        string $tenantId,
        string $storeId,
        string $priceListId,
        string $sku,
        string $name,
        int $sellingPricePaise,
        float $openingQty,
    ): StoreItem {
        $item = StoreItem::withoutGlobalScopes()->create([
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'sku' => $sku,
            'name_override' => $name,
            'cost_paise' => (int) round($sellingPricePaise * 0.7),
            'gst_bps' => 0,
            'track_stock' => true,
            'online_visible' => true,
            'is_available' => true,
            'status' => 'active',
        ]);

        DB::table('store_item_prices')->insert([
            'id' => (string) Str::uuid7(),
            'store_item_id' => $item->id,
            'price_list_id' => $priceListId,
            'selling_price_paise' => $sellingPricePaise,
            'mrp_paise' => $sellingPricePaise + 1000,
            'starts_at' => now()->subDays(2),
            'ends_at' => null,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        if ($openingQty > 0) {
            app(PostStock::class)->post($item, $openingQty, 'opening', (int) $item->cost_paise);
        } else {
            DB::table('stock_balances')->insertOrIgnore([
                'id' => (string) Str::uuid7(),
                'store_id' => $storeId,
                'store_item_id' => $item->id,
                'on_hand' => 0,
                'reserved' => 0,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        return $item;
    }

    public function test_1_road_traffic_eta_tiebreaker_picks_faster_node_and_caches_neighborhood(): void
    {
        $env = $this->seedTwoNodeTopology('b6a-eta');
        $tenantId = (string) $env['tenant']->id;
        $slug = $env['storeA']->public_slug;

        $itemStoreA = $this->createItemWithStock($tenantId, (string) $env['storeA']->id, $env['priceListId'], 'SKU-MILK-1L', 'Fresh Milk 1L', 6500, 20);
        $this->createItemWithStock($tenantId, (string) $env['warehouseB']->id, $env['priceListId'], 'SKU-MILK-1L', 'Fresh Milk 1L', 6500, 20);

        // Configure Super Admin Google Maps API key — Road-Traffic ETA MUST automatically engage
        // WITHOUT requiring the legacy `online_traffic_eta_tiebreaker` toggle!
        PlatformConfig::put(['maps' => ['api_key' => 'test-gmaps-key-b6a']]);

        // Legacy setting defaults to false, yet google_maps_configured is true and router automatically uses Road-Traffic ETA
        $this->actingAs($env['owner'])->withSession($env['session'])
            ->getJson('/api/v1/tenant/operating-profile')
            ->assertOk()
            ->assertJsonPath('data.online_traffic_eta_tiebreaker', false)
            ->assertJsonPath('data.allow_split_order_checkout', false)
            ->assertJsonPath('data.google_maps_configured', true);

        // Backward compatibility: older clients sending online_traffic_eta_tiebreaker still get 200 OK (never 422)
        $this->actingAs($env['owner'])->withSession($env['session'])
            ->patchJson('/api/v1/tenant/operating-profile', [
                'online_traffic_eta_tiebreaker' => false,
            ])
            ->assertOk()
            ->assertJsonPath('data.google_maps_configured', true);

        // Fake Google Distance Matrix:
        //  - Destination 0 (closer straight-line Store A, ~3.74 km): 38-min traffic jam (2280s, 4.4 km road)
        //  - Destination 1 (farther straight-line Warehouse B, ~4.90 km): 14-min clear road (840s, 5.2 km road)
        Http::fake([
            'maps.googleapis.com/maps/api/distancematrix/json*' => Http::response([
                'status' => 'OK',
                'rows' => [[
                    'elements' => [
                        [
                            'status' => 'OK',
                            'distance' => ['value' => 4400],
                            'duration' => ['value' => 960],
                            'duration_in_traffic' => ['value' => 2280],
                        ],
                        [
                            'status' => 'OK',
                            'distance' => ['value' => 5200],
                            'duration' => ['value' => 780],
                            'duration_in_traffic' => ['value' => 840],
                        ],
                    ],
                ]],
            ], 200),
        ]);

        // 1st checkout at HAL Old Airport Road (12.9740, 77.6750) -> Warehouse B (14 min) beats Store A (38 min)!
        $first = $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'Traffic Winner 1',
            'customer_phone' => '9876511001',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => 'HAL Old Airport Road',
            'pincode' => '560037',
            'latitude' => 12.9740,
            'longitude' => 77.6750,
            'lines' => [['store_item_id' => $itemStoreA->id, 'qty' => 1]],
        ])->assertStatus(201);

        $this->assertSame((string) $env['warehouseB']->id, (string) $first->json('data.allocated_store_id'));
        $firstLog = $first->json('data.routing_decision_log');
        $this->assertSame('google_routes', $firstLog['distance_provider'] ?? null);
        $this->assertSame(14, $firstLog['road_eta_minutes'] ?? null);
        $this->assertEqualsWithDelta(5.2, (float) ($firstLog['road_distance_km'] ?? 0), 0.01);
        $this->assertFalse((bool) ($firstLog['road_eta_cached'] ?? true));
        $this->assertTrue((bool) ($firstLog['traffic_eta_tiebreaker'] ?? false));

        Http::assertSentCount(1);

        // 2nd checkout in the exact same ~110m neighborhood bucket (12.9742, 77.6752 -> rounds to 12.974,77.675)
        // Must hit Redis/Cache with ZERO additional Google HTTP requests!
        $second = $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'Traffic Winner 2',
            'customer_phone' => '9876511002',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => 'HAL Old Airport Road Block 2',
            'pincode' => '560037',
            'latitude' => 12.9742,
            'longitude' => 77.6752,
            'lines' => [['store_item_id' => $itemStoreA->id, 'qty' => 1]],
        ])->assertStatus(201);

        $this->assertSame((string) $env['warehouseB']->id, (string) $second->json('data.allocated_store_id'));
        $secondLog = $second->json('data.routing_decision_log');
        $this->assertSame('google_routes', $secondLog['distance_provider'] ?? null);
        $this->assertSame(14, $secondLog['road_eta_minutes'] ?? null);
        $this->assertTrue((bool) ($secondLog['road_eta_cached'] ?? false));

        // Still strictly 1 HTTP call total across both checkouts!
        Http::assertSentCount(1);
    }

    public function test_2_graceful_haversine_fallback_on_google_http_500_or_missing_api_key(): void
    {
        $env = $this->seedTwoNodeTopology('b6a-fb');
        $tenantId = (string) $env['tenant']->id;
        $slug = $env['storeA']->public_slug;

        $itemStoreA = $this->createItemWithStock($tenantId, (string) $env['storeA']->id, $env['priceListId'], 'SKU-GHEE-500', 'A2 Ghee 500ml', 65000, 15);
        $this->createItemWithStock($tenantId, (string) $env['warehouseB']->id, $env['priceListId'], 'SKU-GHEE-500', 'A2 Ghee 500ml', 65000, 15);

        // Case A: Google API key configured (without setting online_traffic_eta_tiebreaker),
        // Google Distance Matrix returns HTTP 500 -> graceful Haversine fallback!
        PlatformConfig::put(['maps' => ['api_key' => 'test-gmaps-key-failing']]);
        Http::fake([
            'maps.googleapis.com/*' => Http::response(['error' => 'Internal Server Error'], 500),
        ]);

        $fallback500 = $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'Fallback 500 Buyer',
            'customer_phone' => '9876522001',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => 'HAL Old Airport Road',
            'pincode' => '560037',
            'latitude' => 12.9740,
            'longitude' => 77.6750,
            'lines' => [['store_item_id' => $itemStoreA->id, 'qty' => 1]],
        ])->assertStatus(201);

        // Closer straight-line Store A (~3.74 km) wins via Haversine fallback!
        $this->assertSame((string) $env['storeA']->id, (string) $fallback500->json('data.allocated_store_id'));
        $log500 = $fallback500->json('data.routing_decision_log');
        $this->assertSame('haversine', $log500['distance_provider'] ?? null);
        $this->assertFalse((bool) ($log500['road_eta_cached'] ?? true));
        $this->assertNotNull($log500['road_eta_minutes'] ?? null);
        Http::assertSentCount(1);

        // Case B: Google Maps API key is NOT configured -> zero outbound HTTP calls, checkout succeeds via Haversine!
        PlatformConfig::put(['maps' => ['api_key' => '']]);

        $this->actingAs($env['owner'])->withSession($env['session'])
            ->getJson('/api/v1/tenant/operating-profile')
            ->assertOk()
            ->assertJsonPath('data.google_maps_configured', false);

        $fallbackNoKey = $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'Fallback NoKey Buyer',
            'customer_phone' => '9876522002',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => 'HAL Old Airport Road',
            'pincode' => '560037',
            'latitude' => 12.9740,
            'longitude' => 77.6750,
            'lines' => [['store_item_id' => $itemStoreA->id, 'qty' => 1]],
        ])->assertStatus(201);

        $this->assertSame((string) $env['storeA']->id, (string) $fallbackNoKey->json('data.allocated_store_id'));
        $this->assertSame('haversine', $fallbackNoKey->json('data.routing_decision_log.distance_provider'));
        Http::assertSentCount(1); // Still 1 from Case A — zero HTTP calls when key is absent!
    }

    public function test_3_mixed_stock_cart_rejects_with_422_when_split_checkout_is_disabled(): void
    {
        $env = $this->seedTwoNodeTopology('b6a-nosplit');
        $tenantId = (string) $env['tenant']->id;
        $slug = $env['storeA']->public_slug;

        // Item A stocked ONLY at Indiranagar Store; Item B stocked ONLY at Whitefield Online Hub
        $itemAStore = $this->createItemWithStock($tenantId, (string) $env['storeA']->id, $env['priceListId'], 'SKU-RICE-5KG', 'Sona Masoori 5kg', 34000, 10);
        $itemBStoreOos = $this->createItemWithStock($tenantId, (string) $env['storeA']->id, $env['priceListId'], 'SKU-OIL-1L', 'Cold Pressed Oil 1L', 26000, 0);
        $this->createItemWithStock($tenantId, (string) $env['warehouseB']->id, $env['priceListId'], 'SKU-OIL-1L', 'Cold Pressed Oil 1L', 26000, 12);

        // allow_split_order_checkout defaults to false -> cart quote blocks checkout cleanly
        $quote = $this->postJson("/api/v1/public/stores/{$slug}/cart/quote", [
            'pincode' => '560037',
            'latitude' => 12.9740,
            'longitude' => 77.6750,
            'lines' => [
                ['store_item_id' => $itemAStore->id, 'qty' => 2],
                ['store_item_id' => $itemBStoreOos->id, 'qty' => 1],
            ],
        ])->assertOk();

        $quote->assertJsonPath('data.can_checkout', false)
            ->assertJsonPath('data.failure_code', 'conflict.insufficient_stock')
            ->assertJsonPath('data.fulfillment_preview.is_split_order', false);

        // Checkout returns clean 422 conflict.insufficient_stock & zero orders/reservations created
        $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'Single Node Only Buyer',
            'customer_phone' => '9876533001',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => 'HAL Old Airport Road',
            'pincode' => '560037',
            'latitude' => 12.9740,
            'longitude' => 77.6750,
            'lines' => [
                ['store_item_id' => $itemAStore->id, 'qty' => 2],
                ['store_item_id' => $itemBStoreOos->id, 'qty' => 1],
            ],
        ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'conflict.insufficient_stock');

        $this->assertSame(0, DB::table('orders')->where('tenant_id', $tenantId)->count());
        $this->assertSame(0, DB::table('order_fulfillments')->where('tenant_id', $tenantId)->count());
        $this->assertEqualsWithDelta(0.0, (float) DB::table('stock_balances')->where('store_item_id', $itemAStore->id)->value('reserved'), 0.001);
    }

    public function test_4_split_order_checkout_quotes_creates_two_fulfillments_reserves_notifies_prints_and_honors_rls(): void
    {
        $env = $this->seedTwoNodeTopology('b6a-split');
        $tenantId = (string) $env['tenant']->id;
        $slug = $env['storeA']->public_slug;

        // Enable allow_split_order_checkout via TenantProfileController
        $this->actingAs($env['owner'])->withSession($env['session'])
            ->patchJson('/api/v1/tenant/operating-profile', [
                'allow_split_order_checkout' => true,
            ])
            ->assertOk()
            ->assertJsonPath('data.allow_split_order_checkout', true);

        // Stock Item A ONLY at Store A (10 units); Item B ONLY at Warehouse B (12 units)
        $itemAStore = $this->createItemWithStock($tenantId, (string) $env['storeA']->id, $env['priceListId'], 'SKU-RICE-5KG', 'Sona Masoori 5kg', 34000, 10);
        $itemBStoreOos = $this->createItemWithStock($tenantId, (string) $env['storeA']->id, $env['priceListId'], 'SKU-OIL-1L', 'Cold Pressed Oil 1L', 26000, 0);
        $itemBWh = $this->createItemWithStock($tenantId, (string) $env['warehouseB']->id, $env['priceListId'], 'SKU-OIL-1L', 'Cold Pressed Oil 1L', 26000, 12);

        // Provision active thermal printers on BOTH Store A and Warehouse B so auto-print executes on both legs
        $printerA = Printer::withoutGlobalScopes()->create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'store_id' => $env['storeA']->id,
            'name' => 'Indiranagar Front Thermal 80mm',
            'driver' => 'escpos',
            'transport' => 'network',
            'status' => 'online',
            'is_active' => true,
            'is_default' => true,
            'connection_params' => ['host' => '192.168.1.40', 'port' => 9100, 'active' => true, 'is_default' => true],
        ]);
        $printerB = Printer::withoutGlobalScopes()->create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'store_id' => $env['warehouseB']->id,
            'name' => 'Whitefield Pack Thermal 80mm',
            'driver' => 'escpos',
            'transport' => 'network',
            'status' => 'online',
            'is_active' => true,
            'is_default' => true,
            'connection_params' => ['host' => '192.168.1.50', 'port' => 9100, 'active' => true, 'is_default' => true],
        ]);

        // Assign a warehouse_manager to Warehouse B to verify Leg 2 notification
        $whRoleId = (string) DB::table('roles')->where('tenant_id', $tenantId)->where('name', 'warehouse_manager')->value('id');
        if ($whRoleId === '') {
            $whRoleId = (string) Str::uuid7();
            DB::table('roles')->insert([
                'id' => $whRoleId,
                'tenant_id' => $tenantId,
                'name' => 'warehouse_manager',
                'guard_name' => 'web',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
        $whMgr = User::query()->create([
            'id' => (string) Str::uuid7(),
            'name' => 'Vikram WFD Manager',
            'email' => 'vikram.wfd@b6a-split.test',
            'password' => Hash::make('SecretPass123!'),
            'kind' => 'staff',
            'status' => 'active',
            'must_change_password' => false,
        ]);
        DB::table('staff_profiles')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'user_id' => $whMgr->id,
            'display_name' => $whMgr->name,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('model_has_roles')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'role_id' => $whRoleId,
            'model_type' => User::class,
            'model_id' => $whMgr->id,
            'store_id' => $env['warehouseB']->id,
            'created_at' => now(),
        ]);

        // 4A. Cart quote succeeds with split-order preview (2 legs)
        $quote = $this->postJson("/api/v1/public/stores/{$slug}/cart/quote", [
            'pincode' => '560037',
            'latitude' => 12.9740,
            'longitude' => 77.6750,
            'lines' => [
                ['store_item_id' => $itemAStore->id, 'qty' => 2],
                ['store_item_id' => $itemBStoreOos->id, 'qty' => 3],
            ],
        ])->assertOk();

        $quote->assertJsonPath('data.can_checkout', true)
            ->assertJsonPath('data.failure_code', null)
            ->assertJsonPath('data.fulfillment_preview.is_split_order', true)
            ->assertJsonPath('data.fulfillment_preview.fulfillment_count', 2)
            ->assertJsonPath('data.fulfillment_preview.legs.0.store_id', (string) $env['storeA']->id)
            ->assertJsonPath('data.fulfillment_preview.legs.0.location_role', 'store')
            ->assertJsonPath('data.fulfillment_preview.legs.0.line_skus.0', 'SKU-RICE-5KG')
            ->assertJsonPath('data.fulfillment_preview.legs.1.store_id', (string) $env['warehouseB']->id)
            ->assertJsonPath('data.fulfillment_preview.legs.1.location_role', 'warehouse')
            ->assertJsonPath('data.fulfillment_preview.legs.1.line_skus.0', 'SKU-OIL-1L');

        // 4B. PlaceOrder creates 1 parent order + 2 child order_fulfillments + atomic per-leg reservations
        $checkout = $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'Split Order Buyer',
            'customer_phone' => '9876544001',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => 'HAL Old Airport Road',
            'pincode' => '560037',
            'latitude' => 12.9740,
            'longitude' => 77.6750,
            'lines' => [
                ['store_item_id' => $itemAStore->id, 'qty' => 2],
                ['store_item_id' => $itemBStoreOos->id, 'qty' => 3],
            ],
        ])->assertStatus(201);

        $orderId = (string) $checkout->json('data.id');
        $orderNumber = (string) $checkout->json('data.number');

        $checkout->assertJsonPath('data.is_split_order', true)
            ->assertJsonPath('data.fulfillment_count', 2)
            ->assertJsonPath('data.allocated_store_id', (string) $env['storeA']->id)
            ->assertJsonPath('data.routing_decision_log.is_split_order', true)
            ->assertJsonPath('data.routing_decision_log.fulfillment_count', 2);

        $fulfillmentsPayload = $checkout->json('data.fulfillments');
        $this->assertCount(2, $fulfillmentsPayload);
        $this->assertSame("{$orderNumber}-A", $fulfillmentsPayload[0]['fulfillment_number']);
        $this->assertSame((string) $env['storeA']->id, $fulfillmentsPayload[0]['store_id']);
        $this->assertSame(68000, $fulfillmentsPayload[0]['subtotal_paise']);
        $this->assertSame("{$orderNumber}-B", $fulfillmentsPayload[1]['fulfillment_number']);
        $this->assertSame((string) $env['warehouseB']->id, $fulfillmentsPayload[1]['store_id']);
        $this->assertSame(78000, $fulfillmentsPayload[1]['subtotal_paise']);

        // Verify DB parent orders row & 2 order_fulfillments rows
        $orderRow = DB::table('orders')->where('id', $orderId)->first();
        $this->assertNotNull($orderRow);
        $this->assertTrue((bool) $orderRow->is_split_order);
        $this->assertSame(2, (int) $orderRow->fulfillment_count);

        $dbFulfillments = OrderFulfillment::withoutGlobalScopes()
            ->where('order_id', $orderId)
            ->orderBy('leg_index')
            ->get();
        $this->assertCount(2, $dbFulfillments);
        $leg1 = $dbFulfillments[0];
        $leg2 = $dbFulfillments[1];
        $this->assertSame(1, $leg1->leg_index);
        $this->assertSame(2, $leg2->leg_index);
        $this->assertNotNull($leg1->printed_at);
        $this->assertNotNull($leg2->printed_at);

        // Verify order_lines.order_fulfillment_id links each line to its leg's OrderFulfillment
        $orderLines = DB::table('order_lines')->where('order_id', $orderId)->get()->keyBy('store_item_id');
        $this->assertCount(2, $orderLines);
        $this->assertSame((string) $leg1->id, (string) $orderLines[(string) $itemAStore->id]->order_fulfillment_id);
        $this->assertSame((string) $leg2->id, (string) $orderLines[(string) $itemBWh->id]->order_fulfillment_id);

        // Verify atomic per-leg reservations: Item A reserved at Store A (2), Item B reserved at Warehouse B (3)
        $this->assertEqualsWithDelta(2.0, (float) DB::table('stock_balances')->where('store_id', $env['storeA']->id)->where('store_item_id', $itemAStore->id)->value('reserved'), 0.001);
        $this->assertEqualsWithDelta(3.0, (float) DB::table('stock_balances')->where('store_id', $env['warehouseB']->id)->where('store_item_id', $itemBWh->id)->value('reserved'), 0.001);

        $resRows = DB::table('stock_reservations')->where('order_id', $orderId)->where('status', 'reserved')->get()->keyBy('store_id');
        $this->assertCount(2, $resRows);
        $this->assertEqualsWithDelta(2.0, (float) $resRows[(string) $env['storeA']->id]->qty, 0.001);
        $this->assertEqualsWithDelta(3.0, (float) $resRows[(string) $env['warehouseB']->id]->qty, 0.001);

        // Verify Warehouse B manager was notified for Leg 2
        $notifB = DB::table('notification_logs')
            ->where('tenant_id', $tenantId)
            ->where('template', 'warehouse_new_order')
            ->where('store_id', $env['warehouseB']->id)
            ->where('recipient', $whMgr->id)
            ->where('reference_id', $orderId)
            ->first();
        $this->assertNotNull($notifB);

        // Verify auto-print jobs queued on BOTH Leg 1 (Customer Copy + Packing Slip) AND Leg 2 (Packing Slip only)
        $jobsA = DB::table('print_jobs')->where('order_id', $orderId)->where('store_id', $env['storeA']->id)->where('printer_id', $printerA->id)->get();
        $jobsB = DB::table('print_jobs')->where('order_id', $orderId)->where('store_id', $env['warehouseB']->id)->where('printer_id', $printerB->id)->get();
        $this->assertNotEmpty($jobsA);
        $this->assertCount(1, $jobsB);
        $this->assertSame('store_copy', (string) $jobsB[0]->purpose);

        // Verify parent order's allocated_store_id remains Leg 1 after Leg 2 print dispatch
        $this->assertSame((string) $env['storeA']->id, (string) DB::table('orders')->where('id', $orderId)->value('allocated_store_id'));

        // Verify cancellation releases stock reservations on BOTH legs cleanly
        app(PlaceOrder::class)->transition($tenantId, $orderId, 'cancelled', (string) $env['owner']->id);
        $this->assertEqualsWithDelta(0.0, (float) DB::table('stock_balances')->where('store_id', $env['storeA']->id)->where('store_item_id', $itemAStore->id)->value('reserved'), 0.001);
        $this->assertEqualsWithDelta(0.0, (float) DB::table('stock_balances')->where('store_id', $env['warehouseB']->id)->where('store_item_id', $itemBWh->id)->value('reserved'), 0.001);

        // Verify 3-location split (> max 2 legs) cleanly rejects with 422
        $storeC = Store::withoutTenancy()->create([
            'tenant_id' => $tenantId,
            'name' => 'Koramangala Store',
            'code' => 'KRM1',
            'public_slug' => 'b6a-split-krm',
            'location_role' => 'store',
            'accepts_online_orders' => true,
            'status' => 'active',
            'is_default' => false,
            'lat' => 12.9352,
            'lng' => 77.6245,
            'service_radius_km' => 12.0,
            'serviceable_pincodes' => ['560037'],
        ]);
        $itemCStoreOos = $this->createItemWithStock($tenantId, (string) $env['storeA']->id, $env['priceListId'], 'SKU-HONEY-250', 'Forest Honey 250g', 29000, 0);
        $this->createItemWithStock($tenantId, (string) $storeC->id, $env['priceListId'], 'SKU-HONEY-250', 'Forest Honey 250g', 29000, 10);

        $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'Three Leg Blocked Buyer',
            'customer_phone' => '9876544002',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => 'HAL Old Airport Road',
            'pincode' => '560037',
            'latitude' => 12.9740,
            'longitude' => 77.6750,
            'lines' => [
                ['store_item_id' => $itemAStore->id, 'qty' => 1],
                ['store_item_id' => $itemBStoreOos->id, 'qty' => 1],
                ['store_item_id' => $itemCStoreOos->id, 'qty' => 1],
            ],
        ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'conflict.insufficient_stock');

        // Verify Tenant isolation & PostgreSQL RLS on order_fulfillments
        $this->assertContains('order_fulfillments', RlsHelper::TENANT_TABLES);

        $otherTenantId = (string) Str::uuid7();
        $visibleForOtherTenant = app(TenantContext::class)->actingAsTenant(
            $otherTenantId,
            static fn (): int => OrderFulfillment::query()->count()
        );
        $this->assertSame(0, $visibleForOtherTenant);

        $visibleForOwnerTenant = app(TenantContext::class)->actingAsTenant(
            $tenantId,
            static fn (): int => OrderFulfillment::query()->count()
        );
        $this->assertSame(2, $visibleForOwnerTenant);

        if (DB::getDriverName() === 'pgsql') {
            $rlsRow = DB::selectOne("
                SELECT relrowsecurity, relforcerowsecurity
                FROM pg_class
                WHERE relname = 'order_fulfillments' AND relkind = 'r'
            ");
            $this->assertNotNull($rlsRow);
            $this->assertTrue((bool) $rlsRow->relrowsecurity);
            $this->assertTrue((bool) $rlsRow->relforcerowsecurity);

            $policy = DB::selectOne("
                SELECT policyname
                FROM pg_policies
                WHERE tablename = 'order_fulfillments' AND policyname = 'tenant_isolation_policy'
            ");
            $this->assertNotNull($policy);
        }
    }

    public function test_5_migration_rolls_back_and_reapplies_cleanly_on_sqlite_and_postgres(): void
    {
        $this->assertTrue(Schema::hasTable('order_fulfillments'));
        $this->assertTrue(Schema::hasColumn('orders', 'is_split_order'));
        $this->assertTrue(Schema::hasColumn('orders', 'fulfillment_count'));
        $this->assertTrue(Schema::hasColumn('order_lines', 'order_fulfillment_id'));

        $migration = require database_path('migrations/2026_12_17_160001_create_order_fulfillments_table.php');

        // Rollback cleanly
        $migration->down();

        $this->assertFalse(Schema::hasTable('order_fulfillments'));
        $this->assertFalse(Schema::hasColumn('orders', 'is_split_order'));
        $this->assertFalse(Schema::hasColumn('orders', 'fulfillment_count'));
        $this->assertFalse(Schema::hasColumn('order_lines', 'order_fulfillment_id'));

        // Re-apply cleanly
        $migration->up();

        $this->assertTrue(Schema::hasTable('order_fulfillments'));
        $this->assertTrue(Schema::hasColumn('orders', 'is_split_order'));
        $this->assertTrue(Schema::hasColumn('orders', 'fulfillment_count'));
        $this->assertTrue(Schema::hasColumn('order_lines', 'order_fulfillment_id'));

        if (DB::getDriverName() === 'pgsql') {
            $rlsRow = DB::selectOne("
                SELECT relrowsecurity, relforcerowsecurity
                FROM pg_class
                WHERE relname = 'order_fulfillments' AND relkind = 'r'
            ");
            $this->assertNotNull($rlsRow);
            $this->assertTrue((bool) $rlsRow->relrowsecurity);
            $this->assertTrue((bool) $rlsRow->relforcerowsecurity);
        }
    }
}
