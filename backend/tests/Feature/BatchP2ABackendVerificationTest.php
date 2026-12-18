<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Jobs\CommitOpeningStockImportJob;
use App\Modules\Catalog\Models\ExternalSource;
use App\Modules\Catalog\Models\Product;
use App\Modules\Identity\Models\User;
use App\Modules\Identity\Support\PermissionCatalog;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Loyalty\Services\LoyaltyProgramService;
use App\Modules\Orders\Services\FulfillmentRouter;
use App\Modules\Tenancy\Actions\CreateTenant;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\PlatformConfig;
use App\Support\SimpleXlsx;
use App\Support\TenantSettings;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Str;
use Tests\TestCase;

class BatchP2ABackendVerificationTest extends TestCase
{
    use RefreshDatabase;

    protected function tearDown(): void
    {
        Cache::flush();
        parent::tearDown();
    }

    /**
     * @return array{tenant: Tenant, store: Store, owner: User, session: array<string, string>, priceListId: string}
     */
    private function bootMerchant(string $slug): array
    {
        $this->seed(DatabaseSeeder::class);

        $tenant = app(CreateTenant::class)->handle([
            'kind' => 'single_store',
            'business_name' => 'P2A Merchant '.strtoupper($slug),
            'owner_name' => 'Asha Rao',
            'slug' => $slug,
            'email' => "owner@{$slug}.test",
            'password' => 'SecretPass123!',
            'plan_code' => 'enterprise',
        ], null);

        $store = Store::withoutTenancy()->where('tenant_id', $tenant->id)->firstOrFail();
        $owner = User::query()->where('email', "owner@{$slug}.test")->firstOrFail();
        $owner->update(['must_change_password' => false]);

        $priceListId = (string) DB::table('price_lists')->where('tenant_id', $tenant->id)->value('id');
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
            'store' => $store,
            'owner' => $owner,
            'session' => [
                'tenant_id' => (string) $tenant->id,
                'store_id' => (string) $store->id,
                'active_store_id' => (string) $store->id,
            ],
            'priceListId' => $priceListId,
        ];
    }

    /**
     * @param  list<string|null>  $assignedStoreIds
     */
    private function createBranchStaff(string $tenantId, string $email, string $roleName, array $assignedStoreIds): User
    {
        $userId = (string) Str::uuid7();
        $user = new User;
        $user->id = $userId;
        $user->name = 'Staff '.$email;
        $user->email = $email;
        $user->password = Hash::make('StrongPass!123');
        $user->kind = 'staff';
        $user->status = 'active';
        $user->must_change_password = false;
        $user->save();

        DB::table('staff_profiles')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'user_id' => $userId,
            'display_name' => 'Staff '.$email,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $roleId = DB::table('roles')->where('tenant_id', $tenantId)->where('name', $roleName)->value('id');
        if (! $roleId) {
            $roleId = (string) Str::uuid7();
            DB::table('roles')->insert([
                'id' => $roleId,
                'tenant_id' => $tenantId,
                'name' => $roleName,
                'guard_name' => 'web',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        foreach ($assignedStoreIds as $sid) {
            DB::table('model_has_roles')->insert([
                'id' => (string) Str::uuid7(),
                'role_id' => $roleId,
                'model_type' => User::class,
                'model_id' => $userId,
                'tenant_id' => $tenantId,
                'store_id' => $sid,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        return $user->fresh();
    }

    private function createPricedItem(string $tenantId, string $storeId, string $priceListId, string $sku, string $name, int $pricePaise, float $onHand = 10.0): StoreItem
    {
        $item = StoreItem::query()->create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'sku' => $sku,
            'name_override' => $name,
            'online_visible' => true,
            'is_available' => true,
            'track_stock' => true,
            'gst_bps' => 0,
            'cost_paise' => max(100, (int) round($pricePaise * 0.7)),
            'status' => 'active',
        ]);

        DB::table('store_item_prices')->insert([
            'id' => (string) Str::uuid7(),
            'store_item_id' => $item->id,
            'price_list_id' => $priceListId,
            'mrp_paise' => $pricePaise,
            'selling_price_paise' => $pricePaise,
            'starts_at' => now(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('stock_balances')->insert([
            'id' => (string) Str::uuid7(),
            'store_item_id' => $item->id,
            'store_id' => $storeId,
            'on_hand' => $onHand,
            'reserved' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return $item;
    }

    public function test_shared_catalog_enabled_flag_is_dynamic_on_staff_me_and_billing_features(): void
    {
        $m = $this->bootMerchant('p2a-shared-cat');

        // 1. Default seeded state: all ExternalSources disabled, 0 published catalog products -> false
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->getJson('/api/v1/auth/staff/me')
            ->assertOk()
            ->assertJsonPath('data.shared_catalog_enabled', false);

        $this->actingAs($m['owner'])->withSession($m['session'])
            ->getJson('/api/v1/billing/features')
            ->assertOk()
            ->assertJsonPath('data.shared_catalog_enabled', false);

        // 2. Super Admin enables an ExternalSource -> both endpoints flip to true
        $source = ExternalSource::query()->firstOrFail();
        $source->update(['enabled' => true]);

        $this->actingAs($m['owner'])->withSession($m['session'])
            ->getJson('/api/v1/auth/staff/me')
            ->assertOk()
            ->assertJsonPath('data.shared_catalog_enabled', true);

        $this->actingAs($m['owner'])->withSession($m['session'])
            ->getJson('/api/v1/billing/features')
            ->assertOk()
            ->assertJsonPath('data.shared_catalog_enabled', true);

        // 3. Disabling ExternalSource flips back to false
        $source->update(['enabled' => false]);

        $this->actingAs($m['owner'])->withSession($m['session'])
            ->getJson('/api/v1/auth/staff/me')
            ->assertOk()
            ->assertJsonPath('data.shared_catalog_enabled', false);

        // 4. Publishing a global catalog Product flips both endpoints to true
        Product::query()->create([
            'kind' => 'single',
            'name' => 'Global Basmati 1kg',
            'status' => 'published',
            'reference_mrp_paise' => 12000,
        ]);

        $this->actingAs($m['owner'])->withSession($m['session'])
            ->getJson('/api/v1/auth/staff/me')
            ->assertOk()
            ->assertJsonPath('data.shared_catalog_enabled', true);

        $this->actingAs($m['owner'])->withSession($m['session'])
            ->getJson('/api/v1/billing/features')
            ->assertOk()
            ->assertJsonPath('data.shared_catalog_enabled', true);
    }

    public function test_loyalty_tiers_are_forced_disabled_and_flat_1x_even_with_legacy_db_json(): void
    {
        $m = $this->bootMerchant('p2a-loyalty');
        $store = $m['store'];
        $tenantId = (string) $m['tenant']->id;

        // Inject legacy store settings JSON with tiersEnabled=true and aggressive 2.0x Gold multiplier
        $settings = is_array($store->settings) ? $store->settings : [];
        $settings['online_store']['loyalty'] = [
            'enabled' => true,
            'posEnabled' => true,
            'onlineEnabled' => true,
            'earnRupeesPerPoint' => 1,
            'redeemPaisePerPoint' => 100,
            'tiersEnabled' => true,
            'tiers' => [
                ['key' => 'bronze', 'name' => 'Bronze', 'minLifetimePoints' => 0, 'multiplier' => 1.0],
                ['key' => 'gold', 'name' => 'Gold', 'minLifetimePoints' => 500, 'multiplier' => 2.0],
            ],
        ];
        $store->settings = $settings;
        $store->save();

        // LoyaltyProgramService MUST force tiersEnabled=false, tiers=[]
        $program = app(LoyaltyProgramService::class)->programForStore($store->fresh());
        $this->assertFalse($program['tiersEnabled']);
        $this->assertSame([], $program['tiers']);
        $this->assertSame(1.0, app(LoyaltyProgramService::class)->resolveTier(5000, $program)['multiplier']);

        // Overview returns backward-compatible disabled tier keys
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->getJson('/api/v1/loyalty/overview')
            ->assertOk()
            ->assertJsonPath('data.tiers_enabled', false)
            ->assertJsonPath('data.tiers', [])
            ->assertJsonPath('data.tier_distribution', [])
            ->assertJsonPath('data.program.tiersEnabled', false)
            ->assertJsonPath('data.program.tiers', []);

        // PUT /api/v1/loyalty/program succeeds WITHOUT tiers/tiersEnabled fields (new clients)
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->putJson('/api/v1/loyalty/program', [
                'enabled' => true,
                'posEnabled' => true,
                'onlineEnabled' => true,
                'programName' => 'Simple Rewards',
                'earnRupeesPerPoint' => 1,
                'minOrderToEarnRupees' => 0,
                'redeemPaisePerPoint' => 100,
                'minRedeemPoints' => 1,
                'maxRedeemPercent' => 100,
                'maxRedeemRupeesCap' => 0,
                'excludeDiscountedItems' => false,
                'welcomeBonusPoints' => 0,
                'firstOrderBonusPoints' => 0,
                'expiryMonths' => 0,
            ])
            ->assertOk()
            ->assertJsonPath('data.program.tiersEnabled', false)
            ->assertJsonPath('data.program.tiers', []);

        // Customer with 2,500 lifetime points (legacy Gold 2.0x) earns strictly flat 1.0x (100 pts on ₹100)
        $customerId = (string) Str::uuid7();
        DB::table('customers')->insert([
            'id' => $customerId,
            'tenant_id' => $tenantId,
            'name' => 'High Spend Shopper',
            'phone_e164' => '+919876500111',
            'loyalty_points' => 2500,
            'loyalty_enrolled_at' => now(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('loyalty_entries')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'customer_id' => $customerId,
            'direction' => 'earn',
            'points' => 2500,
            'channel' => 'pos',
            'created_at' => now()->subDay(),
        ]);

        $item = $this->createPricedItem($tenantId, (string) $store->id, $m['priceListId'], 'FLAT-100', 'Flat Earn Item', 10000, 10.0);
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson("/api/v1/stores/{$store->id}/shifts/open", ['opening_cash_paise' => 0])
            ->assertCreated();

        $sale = $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson("/api/v1/stores/{$store->id}/sales", [
                'client_uuid' => (string) Str::uuid7(),
                'cash_tender_paise' => 10000,
                'customer_id' => $customerId,
                'lines' => [['store_item_id' => $item->id, 'qty' => 1]],
            ])
            ->assertCreated();

        // Strictly 100 points (1.0x), NEVER 200 (2.0x)!
        $this->assertSame(100, (int) $sale->json('data.points_earned'));
        $this->assertSame(2600, (int) DB::table('customers')->where('id', $customerId)->value('loyalty_points'));
    }

    public function test_fulfillment_router_always_engages_road_traffic_eta_when_maps_key_is_set(): void
    {
        $m = $this->bootMerchant('p2a-eta');
        $tenantId = (string) $m['tenant']->id;
        $storeA = $m['store'];

        $storeA->update([
            'name' => 'Near Store A',
            'location_role' => 'store',
            'accepts_online_orders' => true,
            'lat' => 12.9784,
            'lng' => 77.6408,
            'service_radius_km' => 15.0,
            'serviceable_pincodes' => ['560037'],
        ]);

        $warehouseB = Store::withoutTenancy()->create([
            'tenant_id' => $tenantId,
            'name' => 'Fast Warehouse B',
            'code' => 'WHB1',
            'public_slug' => 'p2a-eta-whb',
            'location_role' => 'warehouse',
            'warehouse_type' => 'warehouse',
            'accepts_online_orders' => true,
            'status' => 'active',
            'is_default' => false,
            'lat' => 12.9698,
            'lng' => 77.7200,
            'service_radius_km' => 15.0,
            'serviceable_pincodes' => ['560037'],
        ]);

        TenantSettings::merge($tenantId, [
            'online_fulfillment_source' => 'smart_auto',
            'online_smart_auto_preference' => 'nearest_wins',
            'online_traffic_eta_tiebreaker' => false,
        ]);

        $itemA = $this->createPricedItem($tenantId, (string) $storeA->id, $m['priceListId'], 'ETA-MILK', 'Milk 1L', 6500, 20.0);
        $this->createPricedItem($tenantId, (string) $warehouseB->id, $m['priceListId'], 'ETA-MILK', 'Milk 1L', 6500, 20.0);

        PlatformConfig::put(['maps' => ['api_key' => 'test-always-on-gmaps-key']]);

        Http::fake([
            'maps.googleapis.com/maps/api/distancematrix/json*' => Http::response([
                'status' => 'OK',
                'rows' => [[
                    'elements' => [
                        ['status' => 'OK', 'distance' => ['value' => 4500], 'duration' => ['value' => 900], 'duration_in_traffic' => ['value' => 2400]],
                        ['status' => 'OK', 'distance' => ['value' => 5100], 'duration' => ['value' => 600], 'duration_in_traffic' => ['value' => 600]],
                    ],
                ]],
            ], 200),
        ]);

        // Even with online_traffic_eta_tiebreaker=false, FulfillmentRouter automatically calls Google Routes ETA!
        $result = app(FulfillmentRouter::class)->resolve($storeA, [
            ['store_item_id' => $itemA->id, 'qty' => 1],
        ], [
            'pincode' => '560037',
            'lat' => 12.9740,
            'lng' => 77.6750,
            'is_scheduled' => true,
        ]);

        $this->assertNotNull($result['winner']);
        $this->assertSame((string) $warehouseB->id, (string) $result['winner']->id);
        $this->assertSame('google_routes', $result['decision_log']['distance_provider']);
        $this->assertSame(10, $result['decision_log']['road_eta_minutes']);
        $this->assertTrue($result['decision_log']['traffic_eta_tiebreaker']);
        Http::assertSentCount(1);

        // Legacy setting update payload still accepted gracefully without 422
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->patchJson('/api/v1/tenant/operating-profile', [
                'online_traffic_eta_tiebreaker' => true,
            ])
            ->assertOk();
    }

    public function test_tenant_license_keys_removed_while_platform_ed25519_license_remains_intact(): void
    {
        $m = $this->bootMerchant('p2a-lic-rm');

        // Tenant digital license key routes MUST be removed (404)
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->getJson('/api/v1/license-keys')
            ->assertStatus(404);
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson('/api/v1/license-keys/import', [])
            ->assertStatus(404);
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->getJson("/api/v1/stores/{$m['store']->id}/license-keys")
            ->assertStatus(404);

        // PermissionCatalog and modules_nav must not expose tenant license keys
        $this->assertNotContains('products.license_keys', PermissionCatalog::allKeys());
        $productsMod = collect(config('modules_nav.modules', []))->firstWhere('key', 'products');
        $this->assertNotContains('/products/license-keys', $productsMod['routes'] ?? []);

        // Platform Ed25519 self-hosted app licensing endpoint MUST remain 100% intact
        $platformAdmin = User::query()->where('kind', 'platform')->firstOrFail();
        $this->actingAs($platformAdmin)
            ->getJson('/api/v1/platform/license')
            ->assertOk()
            ->assertJsonStructure(['data' => ['deployment_mode', 'license', 'heartbeat_preview']]);
    }

    public function test_opening_stock_scopes_index_to_assigned_stores_wires_bin_code_and_returns_clear_202_payload(): void
    {
        $m = $this->bootMerchant('p2a-open');
        $tenantId = (string) $m['tenant']->id;
        $storeA = $m['store'];

        $storeB = Store::withoutTenancy()->create([
            'tenant_id' => $tenantId,
            'name' => 'Central Warehouse B',
            'code' => 'WHB-OPEN',
            'public_slug' => 'p2a-open-whb',
            'location_role' => 'warehouse',
            'warehouse_type' => 'warehouse',
            'status' => 'active',
            'is_default' => false,
        ]);

        // Create an active warehouse bin on Store B
        $binId = (string) Str::uuid7();
        DB::table('warehouse_bins')->insert([
            'id' => $binId,
            'tenant_id' => $tenantId,
            'store_id' => $storeB->id,
            'zone' => 'MAIN',
            'aisle' => 'A1',
            'rack' => 'R1',
            'shelf' => 'S1',
            'bin_code' => 'RACK-A1-B2',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $item1 = $this->createPricedItem($tenantId, (string) $storeA->id, $m['priceListId'], 'OPEN-SKU-1', 'Opening Rice 5kg', 50000, 0.0);
        $item2 = $this->createPricedItem($tenantId, (string) $storeA->id, $m['priceListId'], 'OPEN-SKU-2', 'Opening Oil 1L', 20000, 0.0);

        // 1. Owner imports opening stock into Store A
        $xlsxA = SimpleXlsx::buildXlsx('OpeningStock', ['product_code', 'qty', 'unit_cost'], [['OPEN-SKU-1', 10, 350]]);
        $prevA = $this->actingAs($m['owner'])->withSession($m['session'])
            ->post('/api/v1/opening-stock/imports/preview', [
                'store_id' => (string) $storeA->id,
                'import_type' => 'single',
                'file' => UploadedFile::fake()->createWithContent('store-a.xlsx', $xlsxA),
            ], ['Accept' => 'application/json'])
            ->assertCreated();
        $importAId = (string) $prevA->json('data.import_id');

        $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson("/api/v1/opening-stock/imports/{$importAId}/commit", ['policy' => 'all_or_nothing'])
            ->assertOk()
            ->assertJsonPath('data.imported_rows', 1);

        // 2. Owner imports opening stock into Store B WITH bin_code (1 matched bin + 1 unmapped bin logged in movement notes)
        $xlsxB = SimpleXlsx::buildXlsx(
            'OpeningStock',
            ['product_code', 'qty', 'unit_cost', 'bin_code'],
            [
                ['OPEN-SKU-1', 15, 350, 'RACK-A1-B2'],
                ['OPEN-SKU-2', 8, 150, 'UNMAPPED-Z9'],
            ]
        );
        $prevB = $this->actingAs($m['owner'])->withSession($m['session'])
            ->post('/api/v1/opening-stock/imports/preview', [
                'store_id' => (string) $storeB->id,
                'import_type' => 'single',
                'file' => UploadedFile::fake()->createWithContent('store-b.xlsx', $xlsxB),
            ], ['Accept' => 'application/json'])
            ->assertCreated();
        $importBId = (string) $prevB->json('data.import_id');

        $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson("/api/v1/opening-stock/imports/{$importBId}/commit", ['policy' => 'all_or_nothing'])
            ->assertOk()
            ->assertJsonPath('data.imported_rows', 2);

        // Verify matched bin_code updated warehouse_bin_balances AND ledger notes recorded BOTH bin codes
        $storeBItem1Id = (string) DB::table('store_items')->where('store_id', $storeB->id)->where('sku', 'OPEN-SKU-1')->value('id');
        $storeBItem2Id = (string) DB::table('store_items')->where('store_id', $storeB->id)->where('sku', 'OPEN-SKU-2')->value('id');

        $binQty = (float) DB::table('warehouse_bin_balances')
            ->where('store_id', $storeB->id)
            ->where('bin_id', $binId)
            ->where('store_item_id', $storeBItem1Id)
            ->value('qty');
        $this->assertEqualsWithDelta(15.0, $binQty, 0.001);

        $ledgerNote1 = (string) DB::table('stock_ledger_entries')
            ->where('store_id', $storeB->id)
            ->where('store_item_id', $storeBItem1Id)
            ->where('reference_id', $importBId)
            ->value('notes');
        $ledgerNote2 = (string) DB::table('stock_ledger_entries')
            ->where('store_id', $storeB->id)
            ->where('store_item_id', $storeBItem2Id)
            ->where('reference_id', $importBId)
            ->value('notes');
        $this->assertSame('Bin: RACK-A1-B2', $ledgerNote1);
        $this->assertSame('Bin: UNMAPPED-Z9', $ledgerNote2);

        // 3. Branch-restricted inventory staff assigned ONLY to Store A MUST ONLY see Store A in index()
        $branchStaff = $this->createBranchStaff($tenantId, 'inv-a@p2a-open.test', 'inventory', [(string) $storeA->id]);
        $staffSession = [
            'tenant_id' => $tenantId,
            'store_id' => (string) $storeA->id,
            'active_store_id' => (string) $storeA->id,
        ];

        $idxRes = $this->actingAs($branchStaff)->withSession($staffSession)
            ->getJson('/api/v1/opening-stock/imports')
            ->assertOk();

        $visibleLocationIds = collect($idxRes->json('data.locations'))->pluck('id')->all();
        $visibleImportIds = collect($idxRes->json('data.imports'))->pluck('id')->all();

        $this->assertSame([(string) $storeA->id], $visibleLocationIds);
        $this->assertContains($importAId, $visibleImportIds);
        $this->assertNotContains($importBId, $visibleImportIds);

        // Direct opening-stock summary endpoint also scopes strictly to Store A
        $summaryRes = $this->actingAs($branchStaff)->withSession($staffSession)
            ->getJson('/api/v1/inventory/opening-stock')
            ->assertOk();
        $summaryStoreIds = collect($summaryRes->json('data.entries'))->pluck('store_id')->unique()->values()->all();
        $this->assertSame([(string) $storeA->id], $summaryStoreIds);

        // 4. Reversing Store B's import decrements warehouse_bin_balances cleanly back to 0
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson("/api/v1/opening-stock/imports/{$importBId}/reverse", ['reason' => 'Wrong bin count'])
            ->assertOk();
        $binQtyAfterReverse = (float) DB::table('warehouse_bin_balances')
            ->where('store_id', $storeB->id)
            ->where('bin_id', $binId)
            ->where('store_item_id', $storeBItem1Id)
            ->value('qty');
        $this->assertEqualsWithDelta(0.0, $binQtyAfterReverse, 0.001);

        // 5. HTTP 202 queued import (>500 rows) returns clear JSON shape (queued, batch_id, total_rows, message)
        Queue::fake();
        $largeImportId = (string) Str::uuid7();
        DB::table('opening_stock_imports')->insert([
            'id' => $largeImportId,
            'tenant_id' => $tenantId,
            'store_id' => $storeA->id,
            'created_by' => $m['owner']->id,
            'import_type' => 'single',
            'policy' => 'skip_invalid',
            'filename' => 'large-510.xlsx',
            'status' => 'preview',
            'total_rows' => 510,
            'valid_rows' => 505,
            'imported_rows' => 0,
            'failed_rows' => 5,
            'total_qty' => 5050,
            'total_value_paise' => 5050000,
            'summary_json' => json_encode(['store_name' => $storeA->name, 'allow_override_existing' => false]),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $queuedRes = $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson("/api/v1/opening-stock/imports/{$largeImportId}/commit", ['policy' => 'skip_invalid'])
            ->assertStatus(202)
            ->assertJsonPath('data.queued', true)
            ->assertJsonPath('data.batch_id', $largeImportId)
            ->assertJsonPath('data.import_id', $largeImportId)
            ->assertJsonPath('data.total_rows', 510)
            ->assertJsonPath('data.valid_rows', 505)
            ->assertJsonPath('data.status', 'queued');
        $this->assertNotEmpty((string) $queuedRes->json('data.message'));
        Queue::assertPushed(CommitOpeningStockImportJob::class);

        // Calling commit again while queued returns the same clear 202 payload
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson("/api/v1/opening-stock/imports/{$largeImportId}/commit", ['policy' => 'skip_invalid'])
            ->assertStatus(202)
            ->assertJsonPath('data.queued', true)
            ->assertJsonPath('data.batch_id', $largeImportId)
            ->assertJsonPath('data.total_rows', 510);
    }
}
