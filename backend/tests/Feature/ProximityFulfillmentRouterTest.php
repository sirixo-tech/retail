<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Identity\Models\User;
use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Actions\ReserveStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Orders\Actions\PlaceOrder;
use App\Modules\Printing\Models\Printer;
use App\Modules\Tenancy\Actions\CreateTenant;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\TenantSettings;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use RuntimeException;
use Tests\TestCase;

class ProximityFulfillmentRouterTest extends TestCase
{
    use RefreshDatabase;

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        parent::tearDown();
    }

    /**
     * Seed the canonical Bengaluru 3-node topology:
     *  - Indiranagar Store (store, Online ON, 12.9784, 77.6408, radius 6 km, pincodes ['560038'])
     *  - Peenya Storage Warehouse (warehouse, Online OFF, 13.0285, 77.5197)
     *  - Whitefield Online Hub (warehouse, Online ON, 12.9698, 77.7500, radius 10 km, pincodes ['560066'])
     *
     * @return array{
     *   tenant: Tenant,
     *   owner: User,
     *   session: array<string, string>,
     *   priceListId: string,
     *   indiranagar: Store,
     *   peenya: Store,
     *   whitefield: Store,
     *   indiranagarItem: StoreItem,
     *   peenyaItem: StoreItem,
     *   whitefieldItem: StoreItem
     * }
     */
    private function seedBengaluruTopology(
        string $slug = 'blr-prox',
        float $indiranagarStock = 20,
        float $peenyaStock = 100,
        float $whitefieldStock = 20,
    ): array {
        $this->seed(DatabaseSeeder::class);

        $tenant = app(CreateTenant::class)->handle([
            'kind' => 'single_store',
            'business_name' => 'Bengaluru Fresh '.strtoupper($slug),
            'owner_name' => 'Kiran Rao',
            'slug' => $slug,
            'email' => "owner@{$slug}.test",
            'password' => 'SecretPass123!',
            'plan_code' => 'enterprise',
        ], null);

        $indiranagar = Store::withoutTenancy()->where('tenant_id', $tenant->id)->firstOrFail();
        $indiranagar->update([
            'name' => 'Indiranagar Store',
            'code' => 'IND1',
            'public_slug' => $slug,
            'location_role' => 'store',
            'accepts_online_orders' => true,
            'status' => 'active',
            'lat' => 12.9784,
            'lng' => 77.6408,
            'service_radius_km' => 6.0,
            'serviceable_pincodes' => ['560038'],
            'online_routing_priority' => 100,
            'timezone' => 'Asia/Kolkata',
        ]);

        $peenya = Store::withoutTenancy()->create([
            'tenant_id' => $tenant->id,
            'name' => 'Peenya Storage Warehouse',
            'code' => 'PNY1',
            'public_slug' => "{$slug}-peenya",
            'location_role' => 'warehouse',
            'warehouse_type' => 'warehouse',
            'accepts_online_orders' => false,
            'status' => 'active',
            'is_default' => false,
            'lat' => 13.0285,
            'lng' => 77.5197,
            'service_radius_km' => 25.0,
            'serviceable_pincodes' => ['560058', '560038', '560066'],
            'online_routing_priority' => 1,
            'timezone' => 'Asia/Kolkata',
        ]);

        $whitefield = Store::withoutTenancy()->create([
            'tenant_id' => $tenant->id,
            'name' => 'Whitefield Online Hub',
            'code' => 'WFD1',
            'public_slug' => "{$slug}-whitefield",
            'location_role' => 'warehouse',
            'warehouse_type' => 'warehouse',
            'accepts_online_orders' => true,
            'status' => 'active',
            'is_default' => false,
            'lat' => 12.9698,
            'lng' => 77.7500,
            'service_radius_km' => 10.0,
            'serviceable_pincodes' => ['560066'],
            'online_routing_priority' => 100,
            'timezone' => 'Asia/Kolkata',
        ]);

        TenantSettings::merge((string) $tenant->id, [
            'ecommerce_enabled' => true,
            'online_fulfillment_source' => 'smart_auto',
            'online_smart_auto_preference' => 'nearest_wins',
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

        $indiranagarItem = $this->createItemWithStock((string) $tenant->id, (string) $indiranagar->id, $priceListId, 'SKU-ATTA-5KG', 'Organic Atta 5kg', 32000, $indiranagarStock);
        $peenyaItem = $this->createItemWithStock((string) $tenant->id, (string) $peenya->id, $priceListId, 'SKU-ATTA-5KG', 'Organic Atta 5kg', 32000, $peenyaStock);
        $whitefieldItem = $this->createItemWithStock((string) $tenant->id, (string) $whitefield->id, $priceListId, 'SKU-ATTA-5KG', 'Organic Atta 5kg', 32000, $whitefieldStock);

        return [
            'tenant' => $tenant,
            'owner' => $owner->fresh(),
            'session' => [
                'tenant_id' => (string) $tenant->id,
                'active_store_id' => (string) $indiranagar->id,
            ],
            'priceListId' => $priceListId,
            'indiranagar' => $indiranagar->fresh(),
            'peenya' => $peenya->fresh(),
            'whitefield' => $whitefield->fresh(),
            'indiranagarItem' => $indiranagarItem,
            'peenyaItem' => $peenyaItem,
            'whitefieldItem' => $whitefieldItem,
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
            'mrp_paise' => $sellingPricePaise + 2000,
            'starts_at' => now()->subDays(5),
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

    public function test_1_storage_only_warehouse_is_never_picked_in_any_mode(): void
    {
        $env = $this->seedBengaluruTopology('blr-s1');
        $slug = $env['indiranagar']->public_slug;

        // Customer standing literally outside Peenya Storage WH (13.0285, 77.5200, pincode 560058)
        foreach (['stores', 'warehouses', 'smart_auto'] as $mode) {
            TenantSettings::merge((string) $env['tenant']->id, [
                'online_fulfillment_source' => $mode,
                'online_smart_auto_preference' => 'nearest_wins',
            ]);

            $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
                'customer_name' => 'Peenya Shopper',
                'customer_phone' => '9876541001',
                'fulfillment' => 'delivery',
                'payment_method' => 'cod',
                'address' => 'Peenya Industrial Area',
                'pincode' => '560058',
                'latitude' => 13.0285,
                'longitude' => 77.5200,
                'lines' => [['store_item_id' => $env['indiranagarItem']->id, 'qty' => 1]],
            ])
                ->assertStatus(422)
                ->assertJsonPath('error.code', 'delivery.out_of_service_area');

            // Even if customer is in Indiranagar and both Indiranagar & Whitefield have 0 stock, Peenya (100 stock, priority 1) is STILL excluded!
            $this->getJson("/api/v1/public/stores/{$slug}/serviceability?pincode=560058&lat=13.0285&lng=77.5200")
                ->assertOk()
                ->assertJsonPath('data.serviceable', false);
        }

        // Zero out Indiranagar & Whitefield stock; Peenya still has 100 units -> must fail with insufficient_stock (never pick Peenya!)
        DB::table('stock_balances')->where('store_id', $env['indiranagar']->id)->update(['on_hand' => 0]);
        DB::table('stock_balances')->where('store_id', $env['whitefield']->id)->update(['on_hand' => 0]);

        TenantSettings::merge((string) $env['tenant']->id, [
            'online_fulfillment_source' => 'smart_auto',
            'online_smart_auto_preference' => 'nearest_wins',
        ]);

        $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'Indiranagar Shopper',
            'customer_phone' => '9876541002',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '100 Feet Road, Indiranagar',
            'pincode' => '560038',
            'latitude' => 12.9784,
            'longitude' => 77.6224,
            'lines' => [['store_item_id' => $env['indiranagarItem']->id, 'qty' => 1]],
        ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'conflict.insufficient_stock');
    }

    public function test_2_smart_auto_nearest_wins_routes_by_proximity_and_logs_decision(): void
    {
        $env = $this->seedBengaluruTopology('blr-s2');
        $slug = $env['indiranagar']->public_slug;

        // Customer A (~2 km from Indiranagar Store) -> Indiranagar Store
        $indRes = $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'Aarav Indiranagar',
            'customer_phone' => '9876542001',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => 'CMH Road Indiranagar',
            'pincode' => '560038',
            'latitude' => 12.9784,
            'longitude' => 77.6224,
            'lines' => [['store_item_id' => $env['indiranagarItem']->id, 'qty' => 2]],
        ])->assertStatus(201);

        $indOrderId = (string) $indRes->json('data.id');
        $this->assertSame((string) $env['indiranagar']->id, (string) $indRes->json('data.allocated_store_id'));
        $indLog = $indRes->json('data.routing_decision_log');
        $this->assertSame('smart_auto', $indLog['mode'] ?? null);
        $this->assertSame('nearest_wins', $indLog['preference'] ?? null);
        $this->assertSame((string) $env['indiranagar']->id, $indLog['winner_id'] ?? null);
        $this->assertSame('store', $indLog['winner_role'] ?? null);
        $this->assertEqualsWithDelta(2.0, (float) ($indLog['winner_distance_km'] ?? 0), 0.15);

        // Customer B (~1.5 km from Whitefield Online Hub) -> Whitefield Online Hub
        $wfdRes = $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'Diya Whitefield',
            'customer_phone' => '9876542002',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => 'ITPL Main Road, Whitefield',
            'pincode' => '560066',
            'latitude' => 12.9698,
            'longitude' => 77.7362,
            'lines' => [['store_item_id' => $env['indiranagarItem']->id, 'qty' => 1]],
        ])->assertStatus(201);

        $wfdOrderId = (string) $wfdRes->json('data.id');
        $this->assertSame((string) $env['whitefield']->id, (string) $wfdRes->json('data.allocated_store_id'));
        $wfdLog = $wfdRes->json('data.routing_decision_log');
        $this->assertSame((string) $env['whitefield']->id, $wfdLog['winner_id'] ?? null);
        $this->assertSame('warehouse', $wfdLog['winner_role'] ?? null);
        $this->assertEqualsWithDelta(1.5, (float) ($wfdLog['winner_distance_km'] ?? 0), 0.15);

        // Verify persisted routing_decision_log & allocated_store_role on GET /orders, GET /orders/{id}, and store_display
        $listRes = $this->actingAs($env['owner'])->withSession($env['session'])
            ->getJson('/api/v1/orders?all_branches=1')
            ->assertOk();
        $listedWfd = collect($listRes->json('data'))->firstWhere('id', $wfdOrderId);
        $this->assertNotNull($listedWfd);
        $this->assertSame('Whitefield Online Hub', $listedWfd['allocated_store_name'] ?? null);
        $this->assertSame('warehouse', $listedWfd['allocated_store_role'] ?? null);
        $this->assertSame((string) $env['whitefield']->id, $listedWfd['routing_decision_log']['winner_id'] ?? null);

        $showRes = $this->actingAs($env['owner'])->withSession($env['session'])
            ->getJson("/api/v1/orders/{$wfdOrderId}")
            ->assertOk();
        $showRes->assertJsonPath('data.allocated_store_id', (string) $env['whitefield']->id)
            ->assertJsonPath('data.allocated_store_name', 'Whitefield Online Hub')
            ->assertJsonPath('data.allocated_store_role', 'warehouse')
            ->assertJsonPath('data.routing_decision_log.winner_id', (string) $env['whitefield']->id);

        // Cart Quote returns matching fulfillment_preview for Whitefield shopper!
        $quoteRes = $this->postJson("/api/v1/public/stores/{$slug}/cart/quote", [
            'pincode' => '560066',
            'latitude' => 12.9698,
            'longitude' => 77.7362,
            'lines' => [['store_item_id' => $env['indiranagarItem']->id, 'qty' => 1]],
        ])->assertOk();
        $quoteRes->assertJsonPath('data.can_checkout', true)
            ->assertJsonPath('data.fulfillment_preview.location_id', (string) $env['whitefield']->id)
            ->assertJsonPath('data.fulfillment_preview.location_name', 'Whitefield Online Hub')
            ->assertJsonPath('data.fulfillment_preview.location_role', 'warehouse')
            ->assertJsonPath('data.fulfillment_preview.serviceable', true)
            ->assertJsonPath('data.fulfillment_preview.mode', 'smart_auto');

        // Storefront browsing publicItems respects ?pincode=&lat=&lng= serviceable pool
        // Stock 50 units ONLY at Whitefield and 3 units ONLY at Indiranagar
        DB::table('stock_balances')->where('store_item_id', $env['indiranagarItem']->id)->update(['on_hand' => 3, 'reserved' => 0]);
        DB::table('stock_balances')->where('store_item_id', $env['whitefieldItem']->id)->update(['on_hand' => 50, 'reserved' => 0]);

        $browseWfd = $this->getJson("/api/v1/public/stores/{$slug}/items?pincode=560066&lat=12.9698&lng=77.7362")->assertOk();
        $this->assertEqualsWithDelta(50.0, (float) $browseWfd->json('data.0.available_qty'), 0.001);

        $browseInd = $this->getJson("/api/v1/public/stores/{$slug}/items?pincode=560038&lat=12.9784&lng=77.6224")->assertOk();
        $this->assertEqualsWithDelta(3.0, (float) $browseInd->json('data.0.available_qty'), 0.001);
    }

    public function test_3_smart_auto_warehouse_first_picks_warehouse_then_falls_back_to_store_on_oos(): void
    {
        $env = $this->seedBengaluruTopology('blr-s3');
        $slug = $env['indiranagar']->public_slug;

        TenantSettings::merge((string) $env['tenant']->id, [
            'online_fulfillment_source' => 'smart_auto',
            'online_smart_auto_preference' => 'warehouse_first',
        ]);

        // Overlap customer (Marathahalli: 3.74 km from Indiranagar Store <= 6km, 8.14 km from Whitefield Hub <= 10km)
        // Even though Indiranagar Store is closer, warehouse_first picks Whitefield Online Hub FIRST!
        $first = $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'Overlap Shopper 1',
            'customer_phone' => '9876543001',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => 'HAL Old Airport Road',
            'latitude' => 12.9740,
            'longitude' => 77.6750,
            'lines' => [['store_item_id' => $env['indiranagarItem']->id, 'qty' => 2]],
        ])->assertStatus(201);

        $this->assertSame((string) $env['whitefield']->id, (string) $first->json('data.allocated_store_id'));
        $this->assertSame('warehouse_first', $first->json('data.routing_decision_log.preference'));

        // Now deplete Whitefield Hub stock -> must seamlessly fall back to Indiranagar Store!
        DB::table('stock_balances')->where('store_item_id', $env['whitefieldItem']->id)->update(['on_hand' => 0, 'reserved' => 0]);

        $second = $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'Overlap Shopper 2',
            'customer_phone' => '9876543002',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => 'HAL Old Airport Road',
            'latitude' => 12.9740,
            'longitude' => 77.6750,
            'lines' => [['store_item_id' => $env['indiranagarItem']->id, 'qty' => 2]],
        ])->assertStatus(201);

        $this->assertSame((string) $env['indiranagar']->id, (string) $second->json('data.allocated_store_id'));
        $wfdCand = collect($second->json('data.routing_decision_log.candidates'))
            ->firstWhere('id', (string) $env['whitefield']->id);
        $this->assertSame('skipped', $wfdCand['status'] ?? null);
        $this->assertSame('out_of_stock', $wfdCand['skip_reason'] ?? null);
    }

    public function test_4_mode_stores_and_mode_warehouses_strictly_isolate_roles(): void
    {
        $env = $this->seedBengaluruTopology('blr-s4');
        $slug = $env['indiranagar']->public_slug;

        // Add a second Retail Store near Koramangala so we verify nearest retail store wins in Mode 1 ('stores')
        $koramangala = Store::withoutTenancy()->create([
            'tenant_id' => $env['tenant']->id,
            'name' => 'Koramangala Store',
            'code' => 'KRM1',
            'public_slug' => 'blr-s4-krm',
            'location_role' => 'store',
            'accepts_online_orders' => true,
            'status' => 'active',
            'is_default' => false,
            'lat' => 12.9352,
            'lng' => 77.6245,
            'service_radius_km' => 6.0,
            'serviceable_pincodes' => ['560034'],
        ]);
        $this->createItemWithStock((string) $env['tenant']->id, (string) $koramangala->id, $env['priceListId'], 'SKU-ATTA-5KG', 'Organic Atta 5kg', 32000, 15);

        // Mode 1: 'stores' -> ignores Whitefield Hub; picks Koramangala Store for Koramangala shopper, and rejects Whitefield-only shopper!
        TenantSettings::merge((string) $env['tenant']->id, ['online_fulfillment_source' => 'stores']);

        $krmOrder = $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'Koramangala Buyer',
            'customer_phone' => '9876544001',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '4th Block Koramangala',
            'pincode' => '560034',
            'latitude' => 12.9360,
            'longitude' => 77.6250,
            'lines' => [['store_item_id' => $env['indiranagarItem']->id, 'qty' => 1]],
        ])->assertStatus(201);
        $this->assertSame((string) $koramangala->id, (string) $krmOrder->json('data.allocated_store_id'));

        $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'Whitefield Buyer In Stores Mode',
            'customer_phone' => '9876544002',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => 'Whitefield',
            'pincode' => '560066',
            'latitude' => 12.9698,
            'longitude' => 77.7362,
            'lines' => [['store_item_id' => $env['indiranagarItem']->id, 'qty' => 1]],
        ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'delivery.out_of_service_area');

        // Mode 2: 'warehouses' -> ignores Retail Stores; picks Whitefield Online Hub and rejects Indiranagar-only shopper!
        TenantSettings::merge((string) $env['tenant']->id, ['online_fulfillment_source' => 'warehouses']);

        $wfdOrder = $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'Whitefield Buyer In WH Mode',
            'customer_phone' => '9876544003',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => 'Whitefield',
            'pincode' => '560066',
            'latitude' => 12.9698,
            'longitude' => 77.7362,
            'lines' => [['store_item_id' => $env['indiranagarItem']->id, 'qty' => 1]],
        ])->assertStatus(201);
        $this->assertSame((string) $env['whitefield']->id, (string) $wfdOrder->json('data.allocated_store_id'));

        $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'Indiranagar Buyer In WH Mode',
            'customer_phone' => '9876544004',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => 'Indiranagar',
            'pincode' => '560038',
            'latitude' => 12.9784,
            'longitude' => 77.6224,
            'lines' => [['store_item_id' => $env['indiranagarItem']->id, 'qty' => 1]],
        ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'delivery.out_of_service_area');
    }

    public function test_5_out_of_radius_customer_rejected_and_serviceability_reports_nearest_km(): void
    {
        $env = $this->seedBengaluruTopology('blr-s5');
        $slug = $env['indiranagar']->public_slug;

        // Electronic City (12.8452, 77.6602, pincode 560100) — ~14.96 km from Indiranagar, ~16.95 km from Whitefield
        $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'Electronic City Buyer',
            'customer_phone' => '9876545001',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => 'Electronic City Phase 1',
            'pincode' => '560100',
            'latitude' => 12.8452,
            'longitude' => 77.6602,
            'lines' => [['store_item_id' => $env['indiranagarItem']->id, 'qty' => 1]],
        ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'delivery.out_of_service_area');

        $svc = $this->getJson("/api/v1/public/stores/{$slug}/serviceability?pincode=560100&lat=12.8452&lng=77.6602")
            ->assertOk();

        $svc->assertJsonPath('data.serviceable', false)
            ->assertJsonPath('data.all_closed_now', false)
            ->assertJsonPath('data.nearest_location', null);

        $nearestKm = (float) $svc->json('data.out_of_area_nearest_km');
        $this->assertGreaterThan(14.0, $nearestKm);
        $this->assertLessThan(16.0, $nearestKm);

        // Cart quote mirrors out_of_service_area cleanly
        $quote = $this->postJson("/api/v1/public/stores/{$slug}/cart/quote", [
            'pincode' => '560100',
            'latitude' => 12.8452,
            'longitude' => 77.6602,
            'lines' => [['store_item_id' => $env['indiranagarItem']->id, 'qty' => 1]],
        ])->assertOk();
        $quote->assertJsonPath('data.can_checkout', false)
            ->assertJsonPath('data.failure_code', 'delivery.out_of_service_area')
            ->assertJsonPath('data.fulfillment_preview.serviceable', false);
    }

    public function test_6_closed_nodes_blocked_for_express_but_allowed_for_scheduled_delivery_slot(): void
    {
        $env = $this->seedBengaluruTopology('blr-s6');
        $slug = $env['indiranagar']->public_slug;

        // Freeze time to 23:30 IST (late night)
        $lateNight = Carbon::now('Asia/Kolkata')->setTime(23, 30, 0);
        Carbon::setTestNow($lateNight);

        // Both Indiranagar Store (09:00-21:00) and Whitefield Hub (08:00-22:00) are CLOSED at 23:30
        $env['indiranagar']->update([
            'settings' => array_merge($env['indiranagar']->settings ?? [], [
                'hours' => ['open' => '09:00', 'close' => '21:00'],
            ]),
        ]);
        $env['whitefield']->update([
            'settings' => array_merge($env['whitefield']->settings ?? [], [
                'warehouse' => ['open_time' => '08:00', 'close_time' => '22:00'],
            ]),
        ]);

        // Express order (no delivery_slot_id) -> 422 delivery.all_locations_closed!
        $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'Late Night Express Buyer',
            'customer_phone' => '9876546001',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '100 Feet Road Indiranagar',
            'pincode' => '560038',
            'latitude' => 12.9784,
            'longitude' => 77.6224,
            'lines' => [['store_item_id' => $env['indiranagarItem']->id, 'qty' => 1]],
        ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'delivery.all_locations_closed');

        // Serviceability reports serviceable=true, all_closed_now=true
        $this->getJson("/api/v1/public/stores/{$slug}/serviceability?pincode=560038&lat=12.9784&lng=77.6224")
            ->assertOk()
            ->assertJsonPath('data.serviceable', true)
            ->assertJsonPath('data.all_closed_now', true);

        // Create a scheduled delivery time slot for tomorrow 10:00 - 12:00
        $tomorrow = $lateNight->copy()->addDay()->toDateString();
        $slotId = (string) Str::uuid7();
        DB::table('delivery_time_slots')->insert([
            'id' => $slotId,
            'tenant_id' => $env['tenant']->id,
            'store_id' => $env['indiranagar']->id,
            'label' => 'Morning 10AM-12PM',
            'start_time' => '10:00',
            'end_time' => '12:00',
            'fulfillment_type' => 'delivery',
            'day_of_week' => null,
            'max_orders' => 20,
            'cutoff_minutes' => 30,
            'min_lead_minutes' => 30,
            'is_active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Q1 Option A default (allow_scheduled_orders_when_closed = false): scheduled slot does NOT bypass closed hours
        $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'Late Night Scheduled Blocked',
            'customer_phone' => '9876546002',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '100 Feet Road Indiranagar',
            'pincode' => '560038',
            'latitude' => 12.9784,
            'longitude' => 77.6224,
            'delivery_slot_id' => $slotId,
            'delivery_slot_date' => $tomorrow,
            'lines' => [['store_item_id' => $env['indiranagarItem']->id, 'qty' => 1]],
        ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'delivery.all_locations_closed');

        // Opt-in allow_scheduled_orders_when_closed = true -> scheduled order with valid delivery_slot_id -> ALLOWED (201 Created)!
        $env['indiranagar']->update([
            'settings' => array_merge($env['indiranagar']->settings ?? [], [
                'hours_availability' => [
                    'is_open' => true,
                    'enforce_weekly_schedule' => true,
                    'allow_scheduled_orders_when_closed' => true,
                    'timezone' => 'Asia/Kolkata',
                ],
            ]),
        ]);

        $scheduledRes = $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'Late Night Scheduled Buyer',
            'customer_phone' => '9876546002',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '100 Feet Road Indiranagar',
            'pincode' => '560038',
            'latitude' => 12.9784,
            'longitude' => 77.6224,
            'delivery_slot_id' => $slotId,
            'delivery_slot_date' => $tomorrow,
            'lines' => [['store_item_id' => $env['indiranagarItem']->id, 'qty' => 1]],
        ])->assertStatus(201);

        $this->assertSame((string) $env['indiranagar']->id, (string) $scheduledRes->json('data.allocated_store_id'));
        $this->assertTrue((bool) $scheduledRes->json('data.routing_decision_log.is_scheduled'));

        // Overnight hub open (20:00..04:00) -> express order for overlap shopper skips closed Indiranagar & routes to overnight Whitefield Hub!
        $env['whitefield']->update([
            'settings' => array_merge($env['whitefield']->settings ?? [], [
                'warehouse' => ['open_time' => '20:00', 'close_time' => '04:00'],
            ]),
        ]);

        $overnightRes = $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'Midnight Overlap Buyer',
            'customer_phone' => '9876546003',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => 'HAL Old Airport Road',
            'latitude' => 12.9740,
            'longitude' => 77.6750,
            'lines' => [['store_item_id' => $env['indiranagarItem']->id, 'qty' => 1]],
        ])->assertStatus(201);

        $this->assertSame((string) $env['whitefield']->id, (string) $overnightRes->json('data.allocated_store_id'));
        $indCand = collect($overnightRes->json('data.routing_decision_log.candidates'))
            ->firstWhere('id', (string) $env['indiranagar']->id);
        $this->assertSame('closed_now', $indCand['skip_reason'] ?? null);
    }

    public function test_7_overloaded_node_skipped_and_proximity_columns_persisted_via_api(): void
    {
        $env = $this->seedBengaluruTopology('blr-s7');
        $slug = $env['indiranagar']->public_slug;

        // Persist proximity & load cap columns via PUT /api/v1/stores/{store}
        $this->actingAs($env['owner'])->withSession($env['session'])
            ->putJson("/api/v1/stores/{$env['indiranagar']->id}", [
                'service_radius_km' => 6.0,
                'serviceable_pincodes' => ['560038', '560008'],
                'max_concurrent_orders' => 2,
                'online_routing_priority' => 50,
            ])
            ->assertOk()
            ->assertJsonPath('data.max_concurrent_orders', 2)
            ->assertJsonPath('data.online_routing_priority', 50)
            ->assertJsonPath('data.serviceable_pincodes', ['560038', '560008']);

        // Verify GET /api/v1/stores and GET /api/v1/warehouses return proximity columns
        $storesRes = $this->actingAs($env['owner'])->withSession($env['session'])
            ->getJson('/api/v1/stores')
            ->assertOk();
        $indRow = collect($storesRes->json('data.stores'))->firstWhere('id', (string) $env['indiranagar']->id);
        $this->assertSame(2, $indRow['max_concurrent_orders'] ?? null);
        $this->assertSame(50, $indRow['online_routing_priority'] ?? null);
        $this->assertSame(['560038', '560008'], $indRow['serviceable_pincodes'] ?? null);

        $whRes = $this->actingAs($env['owner'])->withSession($env['session'])
            ->getJson('/api/v1/warehouses')
            ->assertOk();
        $wfdRow = collect($whRes->json('data'))->firstWhere('id', (string) $env['whitefield']->id);
        $this->assertEqualsWithDelta(10.0, (float) ($wfdRow['service_radius_km'] ?? 0), 0.01);
        $this->assertSame(['560066'], $wfdRow['serviceable_pincodes'] ?? null);

        // Seed 2 active orders allocated to Indiranagar Store (hitting its cap of 2)
        for ($i = 1; $i <= 2; $i++) {
            DB::table('orders')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $env['tenant']->id,
                'store_id' => $env['indiranagar']->id,
                'allocated_store_id' => $env['indiranagar']->id,
                'number' => 'ORD-LOAD-00'.$i,
                'status' => 'packing',
                'fulfillment' => 'delivery',
                'customer_name' => 'Active Buyer '.$i,
                'customer_phone' => '987650000'.$i,
                'subtotal_paise' => 32000,
                'total_paise' => 32000,
                'payment_status' => 'unpaid',
                'payment_method' => 'cod',
                'created_at' => now()->subMinutes(10),
                'updated_at' => now()->subMinutes(10),
            ]);
        }

        // Overlap customer (Indiranagar is 3.74 km closer than Whitefield 8.14 km, but Indiranagar is overloaded!)
        // Must skip Indiranagar ('overloaded_capacity') and route to Whitefield Online Hub!
        $routed = $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'Load Overflow Buyer',
            'customer_phone' => '9876547001',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => 'HAL Old Airport Road',
            'latitude' => 12.9740,
            'longitude' => 77.6750,
            'lines' => [['store_item_id' => $env['indiranagarItem']->id, 'qty' => 1]],
        ])->assertStatus(201);

        $this->assertSame((string) $env['whitefield']->id, (string) $routed->json('data.allocated_store_id'));
        $indCand = collect($routed->json('data.routing_decision_log.candidates'))
            ->firstWhere('id', (string) $env['indiranagar']->id);
        $this->assertSame('skipped', $indCand['status'] ?? null);
        $this->assertSame('overloaded_capacity', $indCand['skip_reason'] ?? null);
        $this->assertSame(2, $indCand['active_orders'] ?? null);
        $this->assertSame(2, $indCand['max_concurrent_orders'] ?? null);

        // Now cap Whitefield Hub at 1 (it already has the 1 active order just placed) -> next order gets 422 delivery.all_locations_busy!
        $env['whitefield']->update(['max_concurrent_orders' => 1]);

        $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'All Busy Buyer',
            'customer_phone' => '9876547002',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => 'HAL Old Airport Road',
            'latitude' => 12.9740,
            'longitude' => 77.6750,
            'lines' => [['store_item_id' => $env['indiranagarItem']->id, 'qty' => 1]],
        ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'delivery.all_locations_busy');
    }

    public function test_8_manual_reassign_moves_reservation_appends_log_notifies_staff_and_queues_packing_slip(): void
    {
        $env = $this->seedBengaluruTopology('blr-s8');
        $tenantId = (string) $env['tenant']->id;
        $slug = $env['indiranagar']->public_slug;

        // Provision an active thermal printer on Whitefield Online Hub so Packing Slip queues cleanly
        $wfdPrinter = Printer::withoutGlobalScopes()->create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'store_id' => $env['whitefield']->id,
            'name' => 'Whitefield Packing Thermal 80mm',
            'driver' => 'escpos',
            'transport' => 'network',
            'status' => 'online',
            'is_active' => true,
            'is_default' => true,
            'connection_params' => ['host' => '192.168.1.50', 'port' => 9100, 'active' => true, 'is_default' => true],
        ]);

        // Assign a warehouse_manager to Whitefield Online Hub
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
        $wfdMgr = User::query()->create([
            'id' => (string) Str::uuid7(),
            'name' => 'Meera WFD Manager',
            'email' => 'meera.wfd@blr-s8.test',
            'password' => Hash::make('SecretPass123!'),
            'kind' => 'staff',
            'status' => 'active',
            'must_change_password' => false,
        ]);
        DB::table('staff_profiles')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'user_id' => $wfdMgr->id,
            'display_name' => $wfdMgr->name,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('model_has_roles')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'role_id' => $whRoleId,
            'model_type' => User::class,
            'model_id' => $wfdMgr->id,
            'store_id' => $env['whitefield']->id,
            'created_at' => now(),
        ]);

        // Place order routed to Indiranagar Store (2 units reserved at Indiranagar)
        $placed = $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'Reassign Customer',
            'customer_phone' => '9876548001',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => 'Indiranagar 12th Main',
            'pincode' => '560038',
            'latitude' => 12.9784,
            'longitude' => 77.6224,
            'lines' => [['store_item_id' => $env['indiranagarItem']->id, 'qty' => 2]],
        ])->assertStatus(201);

        $orderId = (string) $placed->json('data.id');
        $this->assertSame((string) $env['indiranagar']->id, (string) $placed->json('data.allocated_store_id'));
        $this->assertEqualsWithDelta(2.0, (float) DB::table('stock_balances')->where('store_item_id', $env['indiranagarItem']->id)->value('reserved'), 0.001);
        $this->assertEqualsWithDelta(0.0, (float) DB::table('stock_balances')->where('store_item_id', $env['whitefieldItem']->id)->value('reserved'), 0.001);

        // Manually reassign to Whitefield Online Hub with reason
        $reassign = $this->actingAs($env['owner'])->withSession($env['session'])
            ->postJson("/api/v1/orders/{$orderId}/allocate", [
                'store_id' => $env['whitefield']->id,
                'reason' => 'Indiranagar picker queue backed up',
            ])
            ->assertOk();

        $reassign->assertJsonPath('data.allocated_store_id', (string) $env['whitefield']->id)
            ->assertJsonPath('data.allocated_store_name', 'Whitefield Online Hub');

        // Stock reservations moved atomically: Indiranagar released, Whitefield reserved
        $this->assertEqualsWithDelta(0.0, (float) DB::table('stock_balances')->where('store_item_id', $env['indiranagarItem']->id)->value('reserved'), 0.001);
        $this->assertEqualsWithDelta(2.0, (float) DB::table('stock_balances')->where('store_item_id', $env['whitefieldItem']->id)->value('reserved'), 0.001);

        // routing_decision_log preserves original candidates AND appends manual_reassignments[]
        $rawLog = DB::table('orders')->where('id', $orderId)->value('routing_decision_log');
        $log = is_string($rawLog) ? json_decode($rawLog, true) : (array) $rawLog;
        $this->assertSame('smart_auto', $log['mode'] ?? null);
        $this->assertCount(1, $log['manual_reassignments'] ?? []);
        $entry = $log['manual_reassignments'][0];
        $this->assertSame((string) $env['indiranagar']->id, $entry['from_store_id']);
        $this->assertSame('Indiranagar Store', $entry['from_store_name']);
        $this->assertSame((string) $env['whitefield']->id, $entry['to_store_id']);
        $this->assertSame('Whitefield Online Hub', $entry['to_store_name']);
        $this->assertSame('Indiranagar picker queue backed up', $entry['reason']);
        $this->assertSame((string) $env['owner']->id, $entry['by_user_id']);
        $this->assertNotEmpty($entry['reassigned_at']);

        // Whitefield warehouse_manager was notified
        $notif = DB::table('notification_logs')
            ->where('tenant_id', $tenantId)
            ->where('template', 'order_reassigned')
            ->where('recipient', $wfdMgr->id)
            ->where('reference_id', $orderId)
            ->first();
        $this->assertNotNull($notif);
        $this->assertSame((string) $env['whitefield']->id, (string) $notif->store_id);

        // Fresh Packing Slip print job queued at Whitefield Hub's printer
        $printJob = DB::table('print_jobs')
            ->where('order_id', $orderId)
            ->where('store_id', $env['whitefield']->id)
            ->where('printer_id', $wfdPrinter->id)
            ->first();
        $this->assertNotNull($printJob);
        $this->assertSame('store_copy', (string) $printJob->purpose);
    }

    public function test_9_place_order_concurrency_race_fails_over_to_second_ranked_candidate(): void
    {
        $env = $this->seedBengaluruTopology('blr-s9');

        // Wrap ReserveStock so the 1st call (Indiranagar Store) simulates a concurrency stock race,
        // and the 2nd call delegates to the real ReserveStock (reserving cleanly on Whitefield Online Hub!)
        $realReserve = app(ReserveStock::class);
        $calls = 0;
        $fakeReserve = new class($realReserve, $calls) extends ReserveStock
        {
            private ReserveStock $inner;

            public int $attempts = 0;

            public function __construct(ReserveStock $inner)
            {
                $this->inner = $inner;
            }

            public function reserve(object $order): void
            {
                $this->attempts++;
                if ($this->attempts === 1) {
                    throw new RuntimeException('conflict.insufficient_stock');
                }
                $this->inner->reserve($order);
            }
        };

        $this->app->instance(ReserveStock::class, $fakeReserve);

        // Overlap customer: ranked_candidates = [Indiranagar (3.74 km), Whitefield (8.14 km)]
        $order = app(PlaceOrder::class)->place(
            store: $env['indiranagar'],
            name: 'Race Failover Buyer',
            phone: '9876549001',
            fulfillment: 'delivery',
            lines: [['store_item_id' => (string) $env['indiranagarItem']->id, 'qty' => 2]],
            pincode: null,
            paymentMethod: 'cod',
            couponCode: null,
            addressData: [
                'address' => 'HAL Old Airport Road',
                'latitude' => 12.9740,
                'longitude' => 77.6750,
            ],
        );

        $this->assertSame(2, $fakeReserve->attempts);
        $this->assertSame((string) $env['whitefield']->id, (string) $order['allocated_store_id']);

        // Stock reserved on Whitefield Hub (not Indiranagar!) and order_line remapped to Whitefield's StoreItem
        $this->assertEqualsWithDelta(0.0, (float) DB::table('stock_balances')->where('store_item_id', $env['indiranagarItem']->id)->value('reserved'), 0.001);
        $this->assertEqualsWithDelta(2.0, (float) DB::table('stock_balances')->where('store_item_id', $env['whitefieldItem']->id)->value('reserved'), 0.001);
        $this->assertSame((string) $env['whitefieldItem']->id, (string) DB::table('order_lines')->where('order_id', $order['id'])->value('store_item_id'));

        // routing_decision_log notes race_failover_from Indiranagar Store
        $log = $order['routing_decision_log'];
        $this->assertSame((string) $env['whitefield']->id, $log['winner_id'] ?? null);
        $this->assertCount(1, $log['race_failover_from'] ?? []);
        $this->assertSame((string) $env['indiranagar']->id, $log['race_failover_from'][0]['store_id'] ?? null);
        $this->assertSame('concurrency_stock_race', $log['race_failover_from'][0]['reason'] ?? null);
    }
}
