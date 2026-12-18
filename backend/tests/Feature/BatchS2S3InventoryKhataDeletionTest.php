<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Customers\Http\Controllers\CustomerPortalController;
use App\Modules\Customers\Services\StorefrontCustomerAuthService;
use App\Modules\Identity\Models\User;
use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Tenancy\Models\Store;
use App\Support\BusinessModules;
use App\Support\TenantSettings;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Routing\Middleware\ThrottleRequests;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Tests\TestCase;

class BatchS2S3InventoryKhataDeletionTest extends TestCase
{
    use RefreshDatabase;

    private string $tenantId;

    private string $storeId;

    private string $storeSlug;

    private string $priceListId;

    private function bootTenant(string $slug = 's23mart', string $email = 'owner@s23mart.test'): void
    {
        $this->withoutMiddleware(ThrottleRequests::class);
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Surya Owner',
            'email' => $email,
            'password' => 'first-pass-1',
            'business_name' => 'S23 Retail Mart',
            'slug' => $slug,
            'kind' => 'organization',
            'plan_code' => 'enterprise',
        ])->assertCreated();

        $store = Store::query()->withoutGlobalScopes()->whereHas('tenant', fn ($q) => $q->where('slug', $slug))->firstOrFail();
        $this->storeId = (string) $store->id;
        $this->tenantId = (string) $store->tenant_id;
        $this->storeSlug = (string) $store->public_slug;
        $this->priceListId = (string) (DB::table('price_lists')->where('tenant_id', $this->tenantId)->where('is_default', true)->value('id') ?: '');
        if ($this->priceListId === '') {
            $this->priceListId = (string) Str::uuid7();
            DB::table('price_lists')->insert([
                'id' => $this->priceListId,
                'tenant_id' => $this->tenantId,
                'name' => 'Default',
                'is_default' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => $email,
            'password' => 'first-pass-1',
            'slug' => $slug,
        ])->assertOk();

        $this->changeRequiredPassword();
    }

    /**
     * @param  array<string, mixed>  $overrides
     */
    private function createItem(
        string $storeId,
        string $sku,
        string $name,
        int $sellingPaise,
        int $costPaise = 0,
        ?float $onHand = 10.0,
        array $overrides = [],
    ): StoreItem {
        $item = StoreItem::withoutGlobalScopes()->create(array_merge([
            'tenant_id' => $this->tenantId,
            'store_id' => $storeId,
            'sku' => $sku,
            'name_override' => $name,
            'cost_paise' => $costPaise,
            'gst_bps' => 0,
            'reorder_point' => 5,
            'track_stock' => true,
            'online_visible' => true,
            'is_available' => true,
            'is_returnable' => true,
            'status' => 'active',
        ], $overrides));

        DB::table('store_item_prices')->insert([
            'id' => (string) Str::uuid7(),
            'store_item_id' => $item->id,
            'price_list_id' => $this->priceListId,
            'mrp_paise' => $sellingPaise,
            'selling_price_paise' => $sellingPaise,
            'starts_at' => now()->subDay(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        if ($onHand !== null) {
            DB::table('stock_balances')->insert([
                'id' => (string) Str::uuid7(),
                'store_id' => $storeId,
                'store_item_id' => $item->id,
                'on_hand' => $onHand,
                'reserved' => 0,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        return $item;
    }

    private function disableTenantModule(string $moduleKey): void
    {
        DB::table('tenant_module_overrides')->updateOrInsert(
            ['tenant_id' => $this->tenantId, 'module_key' => $moduleKey],
            [
                'id' => (string) Str::uuid7(),
                'enabled' => false,
                'created_at' => now(),
                'updated_at' => now(),
            ],
        );
        BusinessModules::forgetCache($this->tenantId);
    }

    private function createStaffWithPermissions(string $email, array $permissions): array
    {
        $userId = (string) Str::uuid7();
        DB::table('users')->insert([
            'id' => $userId,
            'name' => 'Scoped Staff',
            'email' => $email,
            'phone_e164' => '+919876500001',
            'password' => Hash::make('StrongPass123!'),
            'kind' => 'staff',
            'must_change_password' => false,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $profileId = (string) Str::uuid7();
        DB::table('staff_profiles')->insert([
            'id' => $profileId,
            'user_id' => $userId,
            'tenant_id' => $this->tenantId,
            'display_name' => 'Scoped Staff',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $roleName = 'role_'.Str::lower(Str::random(6));
        $roleId = (string) $this->postJson('/api/v1/roles', [
            'name' => $roleName,
            'permissions' => $permissions,
        ])->assertCreated()->json('data.id');

        DB::table('model_has_roles')->insert([
            'id' => (string) Str::uuid7(),
            'role_id' => $roleId,
            'model_type' => User::class,
            'model_id' => $userId,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
        ]);

        $user = User::query()->findOrFail($userId);

        return ['user' => $user, 'profile_id' => $profileId];
    }

    public function test_transfer_list_includes_lines_receive_succeeds_fleet_vehicle_autofill_notes_and_stock_guard(): void
    {
        $this->bootTenant('s23trf', 'owner@s23trf.test');

        $whRes = $this->postJson('/api/v1/stores', [
            'name' => 'Central Dispatch Hub',
            'location_role' => 'warehouse',
            'auto_approve_transfers' => false,
        ])->assertCreated();
        $warehouseId = (string) $whRes->json('data.id');

        $unitId = (string) Str::uuid7();
        DB::table('tenant_units')->insert([
            'id' => $unitId,
            'tenant_id' => $this->tenantId,
            'name' => 'Kilogram',
            'short_name' => 'kg',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $whItem = $this->createItem($warehouseId, 'TRF-MILK-1L', 'Fresh Milk Pack', 6500, 5000, 15.0, [
            'unit_id' => $unitId,
        ]);

        // Create driver + fleet vehicle
        $driverUserId = (string) Str::uuid7();
        DB::table('users')->insert([
            'id' => $driverUserId,
            'name' => 'Kiran Kumar',
            'email' => 'kiran.driver@s23trf.test',
            'phone_e164' => '+919988776655',
            'password' => Hash::make('DriverPass123!'),
            'kind' => 'staff',
            'must_change_password' => false,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $driverProfileId = (string) Str::uuid7();
        DB::table('staff_profiles')->insert([
            'id' => $driverProfileId,
            'user_id' => $driverUserId,
            'tenant_id' => $this->tenantId,
            'display_name' => 'Kiran Fleet Driver',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $vehicleId = (string) $this->postJson('/api/v1/fleet/vehicles', [
            'code' => 'VH-COLD-01',
            'registration_number' => 'KA-01-XY-9876',
            'name' => 'Chiller Van #1',
            'vehicle_type' => 'reefer_truck',
            'assigned_driver_id' => $driverProfileId,
            'home_store_id' => $warehouseId,
        ])->assertCreated()->json('data.id');

        // 1. Stock guard blocks non-draft request exceeding available stock (20 > 15)
        $this->postJson("/api/v1/stores/{$warehouseId}/transfer-requests", [
            'to_store_id' => $this->storeId,
            'lines' => [['store_item_id' => $whItem->id, 'requested_qty' => 20]],
        ])->assertStatus(422)->assertJsonPath('error.code', 'conflict.insufficient_stock');

        // Draft request bypasses stock guard
        $this->postJson("/api/v1/stores/{$warehouseId}/transfer-requests", [
            'to_store_id' => $this->storeId,
            'as_draft' => true,
            'lines' => [['store_item_id' => $whItem->id, 'requested_qty' => 20]],
        ])->assertCreated()->assertJsonPath('data.status', 'draft');

        // 2. Non-draft request with fleet_vehicle_id + notes auto-fills vehicle & driver
        $trRes = $this->postJson("/api/v1/stores/{$warehouseId}/transfer-requests", [
            'to_store_id' => $this->storeId,
            'fleet_vehicle_id' => $vehicleId,
            'notes' => 'Keep chilled below 4C during transit',
            'lines' => [['store_item_id' => $whItem->id, 'requested_qty' => 8]],
        ])->assertCreated();

        $trId = (string) $trRes->json('data.id');
        $trRes->assertJsonPath('data.fleet_vehicle_id', $vehicleId)
            ->assertJsonPath('data.driver_id', $driverProfileId)
            ->assertJsonPath('data.vehicle_number', 'KA-01-XY-9876')
            ->assertJsonPath('data.driver_name', 'Kiran Fleet Driver')
            ->assertJsonPath('data.driver_phone', '+919988776655')
            ->assertJsonPath('data.notes', 'Keep chilled below 4C during transit');

        // Explicit driver_name override is preserved even when fleet_vehicle_id is supplied
        $overrideTr = $this->postJson("/api/v1/stores/{$warehouseId}/transfer-requests", [
            'to_store_id' => $this->storeId,
            'fleet_vehicle_id' => $vehicleId,
            'driver_name' => 'Relief Driver Mani',
            'lines' => [['store_item_id' => $whItem->id, 'requested_qty' => 2]],
        ])->assertCreated();
        $overrideTr->assertJsonPath('data.vehicle_number', 'KA-01-XY-9876')
            ->assertJsonPath('data.driver_name', 'Relief Driver Mani')
            ->assertJsonPath('data.driver_phone', '+919988776655');

        // 3. Stage advance also supports fleet_vehicle_id at in_transit dispatch
        $tr2Id = (string) $this->postJson("/api/v1/stores/{$warehouseId}/transfer-requests", [
            'to_store_id' => $this->storeId,
            'lines' => [['store_item_id' => $whItem->id, 'requested_qty' => 3]],
        ])->assertCreated()->json('data.id');
        $this->postJson("/api/v1/stores/{$warehouseId}/transfers/{$tr2Id}/stage", ['stage' => 'approved'])->assertOk();
        $this->postJson("/api/v1/stores/{$warehouseId}/transfers/{$tr2Id}/stage", ['stage' => 'picking'])->assertOk();
        $this->postJson("/api/v1/stores/{$warehouseId}/transfers/{$tr2Id}/stage", [
            'stage' => 'in_transit',
            'fleet_vehicle_id' => $vehicleId,
        ])->assertOk()
            ->assertJsonPath('data.fleet_vehicle_id', $vehicleId)
            ->assertJsonPath('data.driver_id', $driverProfileId)
            ->assertJsonPath('data.vehicle_number', 'KA-01-XY-9876')
            ->assertJsonPath('data.driver_name', 'Kiran Fleet Driver');

        // 4. Advance primary transfer to in_transit, inspect GET /api/v1/transfers lines[], download challan PDF, and receive cleanly
        $this->postJson("/api/v1/stores/{$warehouseId}/transfers/{$trId}/stage", ['stage' => 'approved'])->assertOk();
        $this->postJson("/api/v1/stores/{$warehouseId}/transfers/{$trId}/stage", ['stage' => 'picking'])->assertOk();
        $this->postJson("/api/v1/stores/{$warehouseId}/transfers/{$trId}/stage", ['stage' => 'in_transit'])->assertOk();

        $listRes = $this->getJson('/api/v1/transfers')->assertOk();
        $listedTr = collect($listRes->json('data'))->firstWhere('id', $trId);
        $this->assertNotNull($listedTr);
        $this->assertSame($vehicleId, $listedTr['fleet_vehicle_id']);
        $this->assertSame($driverProfileId, $listedTr['driver_id']);
        $this->assertSame('Keep chilled below 4C during transit', $listedTr['notes']);
        $this->assertCount(1, $listedTr['lines']);
        $line = $listedTr['lines'][0];
        $this->assertSame('Fresh Milk Pack', $line['name']);
        $this->assertSame('TRF-MILK-1L', $line['sku']);
        $this->assertSame('kg', $line['unit_short']);
        $this->assertEquals(8.0, (float) $line['requested_qty']);
        $this->assertEquals(8.0, (float) $line['dispatched_qty']);
        $this->assertEquals(8.0, (float) $line['remaining_qty']);

        // Challan PDF renders cleanly with notes
        $pdfRes = $this->get("/api/v1/transfers/{$trId}/challan.pdf");
        $pdfRes->assertOk();
        $this->assertStringContainsString('application/pdf', (string) $pdfRes->headers->get('Content-Type'));

        // Receive modal submits line_id directly from GET /api/v1/transfers -> 200 OK (fixing 422 bug)
        $this->postJson("/api/v1/stores/{$this->storeId}/transfers/{$trId}/receive", [
            'client_uuid' => (string) Str::uuid7(),
            'lines' => [['line_id' => $line['id'], 'received_qty' => 8]],
        ])->assertOk()->assertJsonPath('data.status', 'received');

        $destMirror = StoreItem::withoutGlobalScopes()->where('store_id', $this->storeId)->where('sku', 'TRF-MILK-1L')->firstOrFail();
        $this->assertEqualsWithDelta(8.0, (float) DB::table('stock_balances')->where('store_item_id', $destMirror->id)->value('on_hand'), 0.001);

        // 5. Staff with ONLY inventory.transfer can access GET /api/v1/stores/{store}/stock AND GET /api/v1/fleet/vehicles even if module:delivery is OFF
        $this->disableTenantModule('delivery');
        $trfStaff = $this->createStaffWithPermissions('transfer.clerk@s23trf.test', ['inventory.transfer']);
        $this->actingAs($trfStaff['user'])
            ->withSession(['tenant_id' => $this->tenantId, 'active_store_id' => $this->storeId])
            ->getJson("/api/v1/stores/{$this->storeId}/stock")
            ->assertOk();
        $this->actingAs($trfStaff['user'])
            ->withSession(['tenant_id' => $this->tenantId, 'active_store_id' => $this->storeId])
            ->getJson('/api/v1/fleet/vehicles')
            ->assertOk()
            ->assertJsonPath('data.0.id', $vehicleId);
    }

    public function test_track_stock_backfill_migration_restores_physical_items_and_preserves_services(): void
    {
        $this->bootTenant('s23bf', 'owner@s23bf.test');

        $phys1 = $this->createItem($this->storeId, 'BF-PHYS-1', 'Basmati Rice', 12000, 9000, 10.0, [
            'track_stock' => false,
            'details' => ['always_in_stock' => true, 'notes' => 'Keep note'],
        ]);
        $phys2 = $this->createItem($this->storeId, 'BF-PHYS-2', 'Cotton Shirt', 89900, 50000, 4.0, [
            'track_stock' => false,
            'details' => ['product_type' => 'standard', 'always_in_stock' => true],
        ]);
        $svc = $this->createItem($this->storeId, 'BF-SVC-1', 'Home Installation Service', 49900, 0, 0.0, [
            'track_stock' => false,
            'details' => ['type' => 'Service Product', 'always_in_stock' => true],
        ]);

        // Re-run migration 1 up() directly to verify idempotency and backfill logic
        $migration = require database_path('migrations/2026_12_19_000001_add_fleet_and_notes_to_stock_transfers_and_backfill_track_stock.php');
        $migration->up();

        $fresh1 = StoreItem::withoutGlobalScopes()->findOrFail($phys1->id);
        $fresh2 = StoreItem::withoutGlobalScopes()->findOrFail($phys2->id);
        $freshSvc = StoreItem::withoutGlobalScopes()->findOrFail($svc->id);

        $this->assertTrue((bool) $fresh1->track_stock);
        $this->assertArrayNotHasKey('always_in_stock', $fresh1->details ?? []);
        $this->assertSame('Keep note', $fresh1->details['notes'] ?? null);

        $this->assertTrue((bool) $fresh2->track_stock);
        $this->assertArrayNotHasKey('always_in_stock', $fresh2->details ?? []);

        $this->assertFalse((bool) $freshSvc->track_stock);
        $this->assertTrue((bool) ($freshSvc->details['always_in_stock'] ?? false));
    }

    public function test_po_details_status_logs_goods_receipts_quick_receive_cost_toggle_and_movement_links(): void
    {
        $this->bootTenant('s23po', 'owner@s23po.test');

        // Enable direct store purchasing so we can create & receive PO on main store
        TenantSettings::merge($this->tenantId, ['direct_store_purchasing' => true]);

        $supplierId = (string) $this->postJson('/api/v1/suppliers', [
            'name' => 'Apex Wholesale Distributors',
            'phone' => '9876543210',
        ])->assertCreated()->json('data.id');

        $item = $this->createItem($this->storeId, 'PO-OIL-1L', 'Sunflower Oil 1L', 25000, 10000, 5.0);

        $poRes = $this->postJson('/api/v1/purchases', [
            'store_id' => $this->storeId,
            'supplier_id' => $supplierId,
            'status' => 'ordered',
            'lines' => [[
                'store_item_id' => $item->id,
                'qty' => 5,
                'cost_paise' => 20000,
                'unit_cost_paise' => 20000,
            ]],
        ])->assertCreated();
        $poId = (string) ($poRes->json('data.id') ?: $poRes->json('data.purchase_order.id'));

        // 1. GRN #1 with update_item_costs = false -> stock increases 5 -> 7, cost_paise stays 10000!
        $this->postJson("/api/v1/purchases/{$poId}/goods-receipts", [
            'client_uuid' => (string) Str::uuid7(),
            'update_item_costs' => false,
            'lines' => [['store_item_id' => $item->id, 'received_qty' => 2]],
        ])->assertCreated();

        $this->assertSame(10000, (int) DB::table('store_items')->where('id', $item->id)->value('cost_paise'));
        $this->assertEqualsWithDelta(7.0, (float) DB::table('stock_balances')->where('store_item_id', $item->id)->value('on_hand'), 0.001);

        // 2. GRN #2 with update_item_costs = true (default) -> WAC = round((7*10000 + 3*20000)/10) = 13000!
        $this->postJson("/api/v1/purchases/{$poId}/goods-receipts", [
            'client_uuid' => (string) Str::uuid7(),
            'lines' => [['store_item_id' => $item->id, 'received_qty' => 3]],
        ])->assertCreated();

        $this->assertSame(13000, (int) DB::table('store_items')->where('id', $item->id)->value('cost_paise'));
        $this->assertEqualsWithDelta(10.0, (float) DB::table('stock_balances')->where('store_item_id', $item->id)->value('on_hand'), 0.001);

        // 3. GET /api/v1/purchases/{po} returns status_logs + goods_receipts directly (even without module:suppliers!)
        $this->disableTenantModule('suppliers');
        $detail = $this->getJson("/api/v1/purchases/{$poId}")->assertOk();
        $this->assertNotEmpty($detail->json('data.status_logs'));
        $this->assertCount(2, $detail->json('data.goods_receipts'));
        $this->assertNotEmpty($detail->json('data.goods_receipts.0.lines'));

        // 4. Stock movements resolve goods_receipt, purchase_order, and stock_transfer deep source_href links cleanly
        $directPoRef = (string) Str::uuid7();
        DB::table('purchase_orders')->insert([
            'id' => $directPoRef,
            'tenant_id' => $this->tenantId,
            'supplier_id' => $supplierId,
            'store_id' => $this->storeId,
            'number' => 'PO-DIRECT-99',
            'status' => 'received',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        app(PostStock::class)->post($item, 1.0, 'receipt', 13000, false, 'purchase_order', $directPoRef);

        $whId = (string) $this->postJson('/api/v1/stores', ['name' => 'Branch B', 'location_role' => 'store'])->assertCreated()->json('data.id');
        $trId = (string) $this->postJson("/api/v1/stores/{$this->storeId}/transfer-requests", [
            'to_store_id' => $whId,
            'lines' => [['store_item_id' => $item->id, 'requested_qty' => 2]],
        ])->assertCreated()->json('data.id');
        $this->postJson("/api/v1/stores/{$this->storeId}/transfers/{$trId}/stage", ['stage' => 'approved'])->assertOk();
        $this->postJson("/api/v1/stores/{$this->storeId}/transfers/{$trId}/stage", ['stage' => 'picking'])->assertOk();
        $this->postJson("/api/v1/stores/{$this->storeId}/transfers/{$trId}/stage", ['stage' => 'in_transit'])->assertOk();

        $mvRes = $this->getJson("/api/v1/stores/{$this->storeId}/stock/movements?page=1&per_page=50")->assertOk();
        $movements = collect($mvRes->json('data.items'));

        $grnMv = $movements->first(fn ($m) => $m['reference_type'] === 'goods_receipt');
        $this->assertNotNull($grnMv);
        $this->assertSame('/purchases/'.$poId, $grnMv['source_href']);

        $poMv = $movements->first(fn ($m) => $m['reference_type'] === 'purchase_order' && $m['reference_id'] === $directPoRef);
        $this->assertNotNull($poMv);
        $this->assertSame('PO PO-DIRECT-99', $poMv['source_label']);
        $this->assertSame('/purchases/'.$directPoRef, $poMv['source_href']);

        $trfMv = $movements->first(fn ($m) => $m['reference_type'] === 'stock_transfer' && $m['reference_id'] === $trId);
        $this->assertNotNull($trfMv);
        $this->assertSame('/warehouse/transfers/'.$trId, $trfMv['source_href']);
    }

    public function test_store_stock_server_filters_sorting_and_full_catalog_summary_meta(): void
    {
        $this->bootTenant('s23stk', 'owner@s23stk.test');

        $catDairy = (string) Str::uuid7();
        $catSnacks = (string) Str::uuid7();
        DB::table('tenant_categories')->insert([
            ['id' => $catDairy, 'tenant_id' => $this->tenantId, 'name' => 'Dairy', 'code' => 'DAIRY', 'created_at' => now(), 'updated_at' => now()],
            ['id' => $catSnacks, 'tenant_id' => $this->tenantId, 'name' => 'Snacks', 'code' => 'SNACKS', 'created_at' => now(), 'updated_at' => now()],
        ]);

        // 6 items: 3 in_stock (including 1 untracked service), 1 low, 2 out (1 zero + 1 negative)
        $this->createItem($this->storeId, 'STK-A', 'Alpha Milk', 5000, 1000, 20.0, ['category_id' => $catDairy, 'reorder_point' => 5]);
        $this->createItem($this->storeId, 'STK-B', 'Beta Cheese', 8000, 5000, 10.0, ['category_id' => $catDairy, 'reorder_point' => 2]);
        $this->createItem($this->storeId, 'STK-C', 'Chips Low', 2000, 2000, 3.0, ['category_id' => $catSnacks, 'reorder_point' => 5]);
        $this->createItem($this->storeId, 'STK-D', 'Dip Out', 3000, 1500, 0.0, ['category_id' => $catSnacks, 'reorder_point' => 5]);
        $this->createItem($this->storeId, 'STK-E', 'Energy Bar Neg', 4000, 1000, -2.0, ['category_id' => $catSnacks, 'reorder_point' => 5]);
        $this->createItem($this->storeId, 'STK-F', 'Gift Wrap Service', 1000, 0, 0.0, ['category_id' => $catSnacks, 'track_stock' => false]);

        // Paginated (per_page=2): data has 2 rows, meta.summary covers ALL 6 catalog items!
        $page1 = $this->getJson("/api/v1/stores/{$this->storeId}/stock?page=1&per_page=2")->assertOk();
        $this->assertCount(2, $page1->json('data'));
        $page1->assertJsonPath('meta.summary.total_items', 6)
            ->assertJsonPath('meta.summary.in_stock', 3)
            ->assertJsonPath('meta.summary.low_stock', 1)
            ->assertJsonPath('meta.summary.out_of_stock', 2)
            ->assertJsonPath('meta.summary.negative_count', 1)
            ->assertJsonPath('meta.summary.total_value_paise', 76000);
        $this->assertEqualsWithDelta(31.0, (float) $page1->json('meta.summary.total_units'), 0.001);

        // Status filters
        $low = $this->getJson("/api/v1/stores/{$this->storeId}/stock?status=low")->assertOk();
        $this->assertSame(['STK-C'], collect($low->json('data'))->pluck('sku')->all());

        $neg = $this->getJson("/api/v1/stores/{$this->storeId}/stock?status=negative")->assertOk();
        $this->assertSame(['STK-E'], collect($neg->json('data'))->pluck('sku')->all());

        $out = $this->getJson("/api/v1/stores/{$this->storeId}/stock?status=out")->assertOk();
        $this->assertEqualsCanonicalizing(['STK-D', 'STK-E'], collect($out->json('data'))->pluck('sku')->all());

        // Category filter scopes both rows AND summary
        $dairy = $this->getJson("/api/v1/stores/{$this->storeId}/stock?category_id={$catDairy}")->assertOk();
        $this->assertCount(2, $dairy->json('data'));
        $dairy->assertJsonPath('meta.summary.total_items', 2)
            ->assertJsonPath('meta.summary.total_value_paise', 70000);

        // Server sorting
        $byValDesc = $this->getJson("/api/v1/stores/{$this->storeId}/stock?sort=value_desc")->assertOk();
        $this->assertSame('STK-B', $byValDesc->json('data.0.sku')); // 50000
        $this->assertSame('STK-A', $byValDesc->json('data.1.sku')); // 20000

        $byOnHandAsc = $this->getJson("/api/v1/stores/{$this->storeId}/stock?sort=on_hand_asc")->assertOk();
        $this->assertSame('STK-E', $byOnHandAsc->json('data.0.sku')); // -2

        $byOnHandDesc = $this->getJson("/api/v1/stores/{$this->storeId}/stock?sort=on_hand_desc")->assertOk();
        $this->assertSame('STK-A', $byOnHandDesc->json('data.0.sku')); // 20
    }

    public function test_khata_all_six_bugs_fixed_end_to_end(): void
    {
        $this->bootTenant('s23kht', 'owner@s23kht.test');

        // Configure store defaultKhataLimitRupees = 1000 (₹1000 = 100000 paise) + online returns enabled
        $this->putJson("/api/v1/stores/{$this->storeId}/receipt", [
            'tenant_settings' => ['defaultKhataLimitRupees' => 1000],
            'online_store_settings' => [
                'returns' => [
                    'enabled' => true,
                    'returnWindowDays' => 7,
                    'allowedRequestTypes' => ['return_refund', 'refund_only'],
                    'allowedRefundMethods' => ['original_gateway', 'store_wallet', 'store_credit_khata'],
                    'eligibleOrderStatuses' => ['delivered', 'completed'],
                    'requirePhotoEvidence' => false,
                    'requireCustomerNote' => false,
                ],
            ],
        ])->assertOk();

        $custId = (string) $this->postJson('/api/v1/customers', [
            'name' => 'Ramesh Khata',
            'phone' => '9876540001',
        ])->assertCreated()->json('data.id');

        // Bug 1: Console manual debit (+) with payment_method='khata' succeeds (no 422!)
        $this->postJson("/api/v1/customers/{$custId}/khata", [
            'direction' => 'charge',
            'amount_paise' => 40000,
            'payment_method' => 'khata',
            'note' => 'Manual credit debit',
        ])->assertOk()->assertJsonPath('data.khata_balance_paise', 40000);

        // Collect with payment_method='khata' is rejected with 422
        $this->postJson("/api/v1/customers/{$custId}/khata", [
            'direction' => 'collect',
            'amount_paise' => 10000,
            'payment_method' => 'khata',
        ])->assertStatus(422);

        // Bug 2: Portal UTR payments appear on khataLedger() & show() + effective_credit_limit_paise uses store default + reject/approve work
        $custRow = DB::table('customers')->where('id', $custId)->first();
        $portalToken = CustomerPortalController::issueTokenForCustomer($custRow);

        $init1 = $this->withHeader('X-Customer-Portal-Token', $portalToken)
            ->postJson('/api/v1/customer-portal/payments/initiate', ['amount_paise' => 15000])
            ->assertCreated();
        $payId1 = (string) $init1->json('data.payment_id');
        $this->withHeader('X-Customer-Portal-Token', $portalToken)
            ->postJson("/api/v1/customer-portal/payments/{$payId1}/verify", [
                'payment_method' => 'manual_utr',
                'reference' => 'UTR111122223333',
            ])->assertOk()->assertJsonPath('data.status', 'pending_verification');

        $ledgerRes = $this->getJson("/api/v1/customers/{$custId}/khata/ledger")->assertOk();
        $ledgerRes->assertJsonPath('data.effective_credit_limit_paise', 100000)
            ->assertJsonPath('data.portal_payments.0.id', $payId1)
            ->assertJsonPath('data.portal_payments.0.status', 'pending_verification');

        $showRes = $this->getJson("/api/v1/customers/{$custId}")->assertOk();
        $showRes->assertJsonPath('data.portal_payments.0.id', $payId1)
            ->assertJsonPath('data.effective_credit_limit_paise', 100000);

        // Reject UTR #1 with note -> status='rejected', Khata unchanged, cannot later approve
        $this->postJson("/api/v1/customers/{$custId}/portal-payments/{$payId1}/reject", [
            'note' => 'UTR not found in bank statement',
        ])->assertOk()
            ->assertJsonPath('data.status', 'rejected')
            ->assertJsonPath('data.note', 'UTR not found in bank statement');
        $this->assertSame('UTR not found in bank statement', DB::table('customer_portal_payments')->where('id', $payId1)->value('note'));
        $this->assertSame(40000, (int) DB::table('customers')->where('id', $custId)->value('khata_balance_paise'));
        $this->postJson("/api/v1/customers/{$custId}/portal-payments/{$payId1}/approve")->assertStatus(409);

        // Submit UTR #2 and approve -> Khata drops 40000 -> 20000
        $payId2 = (string) $this->withHeader('X-Customer-Portal-Token', $portalToken)
            ->postJson('/api/v1/customer-portal/payments/initiate', ['amount_paise' => 20000])
            ->assertCreated()
            ->json('data.payment_id');
        $this->withHeader('X-Customer-Portal-Token', $portalToken)
            ->postJson("/api/v1/customer-portal/payments/{$payId2}/verify", [
                'payment_method' => 'manual_utr',
                'reference' => 'UTR999988887777',
            ])->assertOk();
        $this->postJson("/api/v1/customers/{$custId}/portal-payments/{$payId2}/approve")
            ->assertOk()
            ->assertJsonPath('data.status', 'verified')
            ->assertJsonPath('data.khata_balance_paise', 20000);

        // Bug 3 (CRITICAL MONEY BUG): Exchanging a Khata-paid sale NEVER double-credits Khata!
        $shiftId = (string) $this->postJson("/api/v1/stores/{$this->storeId}/shifts/open", ['opening_cash_paise' => 5000])
            ->assertCreated()
            ->json('data.id');
        $itemA = $this->createItem($this->storeId, 'KHT-SHIRT-M', 'Shirt Size M', 30000, 15000, 10.0);
        $itemB = $this->createItem($this->storeId, 'KHT-SHIRT-L', 'Shirt Size L', 30000, 15000, 10.0);

        $khataSaleId = (string) $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'customer_id' => $custId,
            'cash_tender_paise' => 0,
            'payments' => [['method' => 'khata', 'amount_paise' => 30000]],
            'lines' => [['store_item_id' => $itemA->id, 'qty' => 1]],
        ])->assertCreated()->json('data.id');
        $saleLineId = (string) DB::table('sale_lines')->where('sale_id', $khataSaleId)->value('id');
        $this->assertSame(50000, (int) DB::table('customers')->where('id', $custId)->value('khata_balance_paise'));

        $this->postJson("/api/v1/sales/{$khataSaleId}/exchange", [
            'reason' => 'Size swap M to L',
            'lines' => [['sale_line_id' => $saleLineId, 'qty' => 1]],
            'replacement' => [['store_item_id' => $itemB->id, 'qty' => 1]],
            'cash_tender_paise' => 0,
            'client_uuid' => (string) Str::uuid7(),
        ])->assertCreated();
        // Khata balance MUST stay 50000 (not reversed to 20000!)
        $this->assertSame(50000, (int) DB::table('customers')->where('id', $custId)->value('khata_balance_paise'));

        // Bug 4 (0 = Unlimited Bug): credit_limit_paise = 0 STRICTLY blocks Khata in BOTH Console & POS!
        $blockedCustId = (string) $this->postJson('/api/v1/customers', [
            'name' => 'No Credit Customer',
            'phone' => '9876540002',
            'credit_limit_paise' => 0,
        ])->assertCreated()->json('data.id');

        $this->postJson("/api/v1/customers/{$blockedCustId}/khata", [
            'direction' => 'charge',
            'amount_paise' => 100,
            'payment_method' => 'khata',
        ])->assertStatus(422)->assertJsonPath('error.code', 'khata.limit_exceeded');

        $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'customer_id' => $blockedCustId,
            'cash_tender_paise' => 0,
            'payments' => [['method' => 'khata', 'amount_paise' => 30000]],
            'lines' => [['store_item_id' => $itemA->id, 'qty' => 1]],
        ])->assertStatus(422)->assertJsonPath('error.code', 'khata.limit_exceeded');

        // Bug 5 (store_credit_khata Refund Bug): First reduces Khata due (20000), credits ONLY surplus (15000) to wallet!
        // Collect 30000 first so $custId has 20000 Khata due; also tests Bug 6 shift/store attribution via X-Store-Id header!
        $collectRes = $this->withHeader('X-Store-Id', $this->storeId)
            ->postJson("/api/v1/customers/{$custId}/khata", [
                'direction' => 'collect',
                'amount_paise' => 30000,
                'payment_method' => 'cash',
                'note' => 'Cash counter collection',
            ])->assertOk()->assertJsonPath('data.khata_balance_paise', 20000);
        $entryId = (string) $collectRes->json('data.id');
        $khataEntry = DB::table('khata_entries')->where('id', $entryId)->first();
        $this->assertSame($this->storeId, (string) $khataEntry->store_id);
        $this->assertSame($shiftId, (string) $khataEntry->shift_id);

        $orderId = (string) Str::uuid7();
        DB::table('orders')->insert([
            'id' => $orderId,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'allocated_store_id' => $this->storeId,
            'customer_id' => $custId,
            'number' => 'ORD-KHT-REF-01',
            'status' => 'delivered',
            'fulfillment' => 'delivery',
            'channel' => 'online',
            'customer_name' => 'Ramesh Khata',
            'customer_phone' => '9876540001',
            'payment_method' => 'cod',
            'payment_status' => 'paid',
            'subtotal_paise' => 35000,
            'total_paise' => 35000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $olId = (string) Str::uuid7();
        DB::table('order_lines')->insert([
            'id' => $olId,
            'order_id' => $orderId,
            'store_item_id' => $itemA->id,
            'name_snapshot' => 'Shirt Size M',
            'qty' => 1,
            'unit_price_paise' => 35000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $retRes = $this->withHeader('X-Customer-Portal-Token', $portalToken)
            ->postJson("/api/v1/customer-portal/orders/{$orderId}/return", [
                'reason_code' => 'damaged_item',
                'refund_method' => 'store_credit_khata',
                'lines' => [['order_line_id' => $olId, 'qty' => 1]],
            ])->assertCreated();
        $returnId = (string) $retRes->json('data.return.id');
        $returnLineId = (string) $retRes->json('data.lines.0.id');

        $this->postJson("/api/v1/order-returns/{$returnId}/review", ['decision' => 'approve'])->assertOk();
        $this->postJson("/api/v1/order-returns/{$returnId}/inspect-refund", [
            'refund_method' => 'store_credit_khata',
            'refund_amount_paise' => 35000,
            'lines' => [['line_id' => $returnLineId, 'qty_restocked' => 1, 'qty_damaged' => 0, 'disposition' => 'saleable']],
        ])->assertOk()->assertJsonPath('data.return.refund_status', 'refunded');

        $this->assertSame(0, (int) DB::table('customers')->where('id', $custId)->value('khata_balance_paise'));
        $this->assertSame(15000, (int) DB::table('customer_wallets')->where('customer_id', $custId)->value('balance_paise'));

        // Bug 6: Duplicate phone conflict on update returns 422 conflict.duplicate (never 500) + Customer pagination
        $this->putJson("/api/v1/customers/{$blockedCustId}", [
            'name' => 'No Credit Customer',
            'phone' => '9876540001',
        ])->assertStatus(422)->assertJsonPath('error.code', 'conflict.duplicate');

        $this->postJson('/api/v1/customers', ['name' => 'Third Shopper', 'phone' => '9876540003'])->assertCreated();
        $paged = $this->getJson('/api/v1/customers?page=2&per_page=2')->assertOk();
        $this->assertCount(1, $paged->json('data'));
        $paged->assertJsonPath('meta.total', 3)
            ->assertJsonPath('meta.current_page', 2)
            ->assertJsonPath('meta.per_page', 2)
            ->assertJsonPath('meta.last_page', 2);
    }

    public function test_customer_portal_hardening_endpoints_and_multi_variant_order_line_returns(): void
    {
        $this->bootTenant('s23cp', 'owner@s23cp.test');

        $this->putJson("/api/v1/stores/{$this->storeId}/receipt", [
            'online_store_settings' => [
                'returns' => [
                    'enabled' => true,
                    'returnWindowDays' => 7,
                    'allowedRequestTypes' => ['return_refund', 'refund_only'],
                    'allowedRefundMethods' => ['store_wallet'],
                    'eligibleOrderStatuses' => ['delivered'],
                    'requirePhotoEvidence' => false,
                    'requireCustomerNote' => false,
                ],
            ],
        ])->assertOk();

        $custId = (string) $this->postJson('/api/v1/customers', [
            'name' => 'Priya Portal',
            'phone' => '9811112222',
            'email' => 'priya@example.com',
            'gstin' => '29ABCDE1234F1Z5',
        ])->assertCreated()->json('data.id');
        $otherCustId = (string) $this->postJson('/api/v1/customers', [
            'name' => 'Other Customer',
            'phone' => '9811113333',
        ])->assertCreated()->json('data.id');

        $token = CustomerPortalController::issueTokenForCustomer(DB::table('customers')->where('id', $custId)->first());
        $otherToken = CustomerPortalController::issueTokenForCustomer(DB::table('customers')->where('id', $otherCustId)->first());

        // 1. Profile update: invalid GSTIN -> 422; clearing email & gstin to null works!
        $this->withHeader('X-Customer-Portal-Token', $token)
            ->putJson('/api/v1/customer-portal/profile', [
                'name' => 'Priya Portal',
                'gstin' => 'INVALID-GSTIN',
            ])->assertStatus(422);

        $this->withHeader('X-Customer-Portal-Token', $token)
            ->putJson('/api/v1/customer-portal/profile', [
                'name' => 'Priya Updated',
                'email' => null,
                'gstin' => null,
            ])->assertOk()
            ->assertJsonPath('data.name', 'Priya Updated')
            ->assertJsonPath('data.email', null)
            ->assertJsonPath('data.gstin', null);

        // 2. Dashboard: online order matched via customer_id even with different phone, AND unpaid_invoices = 0 when khata_balance_paise = 0
        $variantItem = $this->createItem($this->storeId, 'CP-VAR-1', 'T-Shirt', 50000, 20000, 10.0);
        $nonReturnable = $this->createItem($this->storeId, 'CP-NR-1', 'Perishable Cake', 40000, 15000, 5.0, ['is_returnable' => false]);

        $orderId = (string) Str::uuid7();
        DB::table('orders')->insert([
            'id' => $orderId,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'allocated_store_id' => $this->storeId,
            'customer_id' => $custId,
            'number' => 'ORD-CP-VAR-01',
            'status' => 'delivered',
            'fulfillment' => 'delivery',
            'channel' => 'online',
            'customer_name' => 'Priya Updated',
            'customer_phone' => '9000000099', // different phone, matched via customer_id!
            'payment_method' => 'cod',
            'payment_status' => 'paid',
            'subtotal_paise' => 140000,
            'total_paise' => 140000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $olM = (string) Str::uuid7();
        $olL = (string) Str::uuid7();
        $olNr = (string) Str::uuid7();
        DB::table('order_lines')->insert([
            ['id' => $olM, 'order_id' => $orderId, 'store_item_id' => $variantItem->id, 'name_snapshot' => 'T-Shirt (M)', 'qty' => 1, 'unit_price_paise' => 50000, 'created_at' => now(), 'updated_at' => now()],
            ['id' => $olL, 'order_id' => $orderId, 'store_item_id' => $variantItem->id, 'name_snapshot' => 'T-Shirt (L)', 'qty' => 1, 'unit_price_paise' => 50000, 'created_at' => now(), 'updated_at' => now()],
            ['id' => $olNr, 'order_id' => $orderId, 'store_item_id' => $nonReturnable->id, 'name_snapshot' => 'Perishable Cake', 'qty' => 1, 'unit_price_paise' => 40000, 'created_at' => now(), 'updated_at' => now()],
        ]);

        // Seed a settled Khata sale (khata_balance_paise === 0)
        $counterId = (string) DB::table('counters')->where('store_id', $this->storeId)->value('id');
        $saleId = (string) Str::uuid7();
        DB::table('sales')->insert([
            'id' => $saleId,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'counter_id' => $counterId,
            'customer_id' => $custId,
            'client_uuid' => (string) Str::uuid7(),
            'number' => 'INV-CP-01',
            'status' => 'completed',
            'gst_pricing_mode' => 'inclusive',
            'subtotal_paise' => 10000,
            'discount_paise' => 0,
            'cgst_paise' => 0,
            'sgst_paise' => 0,
            'igst_paise' => 0,
            'cess_paise' => 0,
            'total_paise' => 10000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('sale_payments')->insert([
            'id' => (string) Str::uuid7(),
            'sale_id' => $saleId,
            'method' => 'khata',
            'amount_paise' => 10000,
            'change_paise' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $dash = $this->withHeader('X-Customer-Portal-Token', $token)
            ->getJson('/api/v1/customer-portal/dashboard')
            ->assertOk();
        $dash->assertJsonPath('data.right_now.unpaid_invoices', 0);
        $this->assertTrue(collect($dash->json('data.orders'))->pluck('id')->contains($orderId));

        // 3. Support ticket reply (owner allowed, other customer 403)
        $ticketId = (string) $this->withHeader('X-Customer-Portal-Token', $token)
            ->postJson('/api/v1/customer-portal/support/tickets', [
                'category' => 'order_issue',
                'subject' => 'Missing bill copy',
                'description' => 'Please share invoice copy.',
            ])->assertCreated()->json('data.id');
        DB::table('support_tickets')->where('id', $ticketId)->update(['status' => 'waiting_customer']);

        $this->withHeader('X-Customer-Portal-Token', $otherToken)
            ->postJson("/api/v1/customer-portal/support/tickets/{$ticketId}/reply", ['body' => 'Hijack attempt'])
            ->assertStatus(403);

        $this->withHeader('X-Customer-Portal-Token', $token)
            ->postJson("/api/v1/customer-portal/support/tickets/{$ticketId}/reply", ['body' => 'Here is my order number.'])
            ->assertCreated()
            ->assertJsonPath('data.ticket.status', 'open')
            ->assertJsonPath('data.message.body', 'Here is my order number.');

        // 4. Loyalty ledger endpoint
        DB::table('customers')->where('id', $custId)->update(['loyalty_points' => 125]);
        DB::table('loyalty_entries')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'customer_id' => $custId,
            'direction' => 'earn',
            'points' => 125,
            'created_at' => now(),
        ]);
        $this->withHeader('X-Customer-Portal-Token', $token)
            ->getJson('/api/v1/customer-portal/loyalty')
            ->assertOk()
            ->assertJsonPath('data.points_balance', 125)
            ->assertJsonPath('data.entries.0.points', 125);

        // 5. Saved addresses CRUD
        $addr1 = (string) $this->withHeader('X-Customer-Portal-Token', $token)
            ->postJson('/api/v1/customer-portal/addresses', [
                'label' => 'Home',
                'line1' => '42 MG Road',
                'city' => 'Bengaluru',
                'pincode' => '560001',
            ])->assertCreated()->json('data.address.id');
        $addr2 = (string) $this->withHeader('X-Customer-Portal-Token', $token)
            ->postJson('/api/v1/customer-portal/addresses', [
                'label' => 'Office',
                'line1' => '88 Indiranagar',
                'city' => 'Bengaluru',
                'pincode' => '560038',
            ])->assertCreated()->json('data.address.id');

        $this->withHeader('X-Customer-Portal-Token', $token)
            ->getJson('/api/v1/customer-portal/addresses')
            ->assertOk()
            ->assertJsonCount(2, 'data.addresses');

        $this->withHeader('X-Customer-Portal-Token', $token)
            ->deleteJson("/api/v1/customer-portal/addresses/{$addr1}")
            ->assertOk()
            ->assertJsonPath('data.deleted', true)
            ->assertJsonCount(1, 'data.addresses')
            ->assertJsonPath('data.addresses.0.id', $addr2);

        // 6. Multi-variant order_line_id returns (same store_item_id on 2 lines both succeed!) + non-returnable blocked!
        $this->withHeader('X-Customer-Portal-Token', $token)
            ->postJson("/api/v1/customer-portal/orders/{$orderId}/return", [
                'reason_code' => 'wrong_size',
                'refund_method' => 'store_wallet',
                'lines' => [['order_line_id' => $olM, 'qty' => 1]],
            ])->assertCreated();

        $this->withHeader('X-Customer-Portal-Token', $token)
            ->postJson("/api/v1/customer-portal/orders/{$orderId}/return", [
                'reason_code' => 'wrong_size',
                'refund_method' => 'store_wallet',
                'lines' => [['order_line_id' => $olL, 'qty' => 1]],
            ])->assertCreated();

        $this->withHeader('X-Customer-Portal-Token', $token)
            ->postJson("/api/v1/customer-portal/orders/{$orderId}/return", [
                'reason_code' => 'changed_mind',
                'refund_method' => 'store_wallet',
                'lines' => [['order_line_id' => $olNr, 'qty' => 1]],
            ])->assertStatus(422);
    }

    public function test_gst_safe_customer_account_deletion_blockers_anonymize_and_hard_delete(): void
    {
        $this->bootTenant('s23del', 'owner@s23del.test');

        // =========================================================================
        // FLOW A: Customer WITH GST invoice & unpaid Khata -> Q4 Option A anonymize
        // =========================================================================
        $custAId = (string) $this->postJson('/api/v1/customers', [
            'name' => 'Aarav Invoice Customer',
            'phone' => '9800001111',
            'email' => 'aarav@example.com',
            'gstin' => '29ABCDE1234F1Z5',
            'opening_khata_paise' => 50000,
            'portal_password' => 'SecretPass99!',
        ])->assertCreated()->json('data.id');
        DB::table('customers')->where('id', $custAId)->update([
            'google_sub' => 'google-sub-aarav-123',
            'loyalty_points' => 45,
        ]);

        // Seed GST sale + ephemeral personal data + marketing & closed support ticket
        $counterId = (string) DB::table('counters')->where('store_id', $this->storeId)->value('id');
        $saleAId = (string) Str::uuid7();
        DB::table('sales')->insert([
            'id' => $saleAId,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'counter_id' => $counterId,
            'customer_id' => $custAId,
            'client_uuid' => (string) Str::uuid7(),
            'number' => 'GST-INV-2026-001',
            'status' => 'completed',
            'gst_pricing_mode' => 'inclusive',
            'subtotal_paise' => 100000,
            'discount_paise' => 0,
            'cgst_paise' => 9000,
            'sgst_paise' => 9000,
            'igst_paise' => 0,
            'cess_paise' => 0,
            'total_paise' => 118000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $item = $this->createItem($this->storeId, 'DEL-ITEM-1', 'Test Item', 10000, 5000, 10.0);

        DB::table('customer_addresses')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'customer_id' => $custAId,
            'line1' => '101 Privacy Lane',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('customer_favourites')->insert([
            'tenant_id' => $this->tenantId,
            'phone_e164' => '+919800001111',
            'store_item_id' => $item->id,
            'created_at' => now(),
        ]);
        DB::table('push_device_tokens')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'customer_id' => $custAId,
            'platform' => 'android',
            'token' => 'fcm-token-aarav-1234567890',
            'is_active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $segId = (string) $this->postJson('/api/v1/segments', ['name' => 'VIPs'])->assertCreated()->json('data.id');
        DB::table('customer_segment_members')->insert([
            'segment_id' => $segId,
            'customer_id' => $custAId,
            'created_at' => now(),
        ]);
        DB::table('customer_feedback')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'customer_id' => $custAId,
            'rating' => 5,
            'comment' => 'Great service',
            'created_at' => now(),
        ]);
        $mktRecId = (string) Str::uuid7();
        DB::table('marketing_campaign_recipients')->insert([
            'id' => $mktRecId,
            'tenant_id' => $this->tenantId,
            'campaign_id' => (string) Str::uuid7(),
            'customer_id' => $custAId,
            'recipient_name' => 'Aarav Invoice Customer',
            'channel' => 'whatsapp',
            'destination' => '+919800001111',
            'status' => 'sent',
            'tracking_token' => Str::random(24),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $closedTicketId = (string) Str::uuid7();
        DB::table('support_tickets')->insert([
            'id' => $closedTicketId,
            'ticket_number' => 'SUP-DEL001',
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'source' => 'customer_portal',
            'handler_level' => 'tenant',
            'category' => 'general',
            'subject' => 'Old inquiry',
            'description' => 'Resolved inquiry',
            'priority' => 'low',
            'status' => 'closed',
            'requester_name' => 'Aarav Invoice Customer',
            'requester_email' => 'aarav@example.com',
            'requester_phone' => '9800001111',
            'public_tracking_token' => Str::random(24),
            'metadata' => json_encode(['customer_id' => $custAId]),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $tokenA = CustomerPortalController::issueTokenForCustomer(DB::table('customers')->where('id', $custAId)->first());

        // Customer submits deletion request via Customer Portal
        $reqARes = $this->withHeader('X-Customer-Portal-Token', $tokenA)
            ->postJson('/api/v1/customer-portal/deletion-request', ['reason' => 'Closing my account'])
            ->assertCreated();
        $reqAId = (string) $reqARes->json('data.request.id');
        $reqARes->assertJsonPath('data.blockers.khata_balance_paise', 50000)
            ->assertJsonPath('data.blockers.can_delete', false);

        // Tenant lists pending deletion requests
        $this->getJson('/api/v1/customers/deletion-requests?status=pending')
            ->assertOk()
            ->assertJsonPath('data.counts.pending', 1)
            ->assertJsonPath('data.requests.0.id', $reqAId);

        // Tenant tries to approve while Khata due = 50000 -> BLOCKED with 409 conflict.deletion_blocked!
        $this->postJson("/api/v1/customers/deletion-requests/{$reqAId}/approve")
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'conflict.deletion_blocked')
            ->assertJsonPath('error.details.blockers.khata_balance_paise', 50000);

        // Settle Khata to 0, then approve -> 200 OK, GST-safe anonymize!
        $this->postJson("/api/v1/customers/{$custAId}/khata", [
            'direction' => 'collect',
            'amount_paise' => 50000,
            'payment_method' => 'upi',
        ])->assertOk();

        $approveA = $this->postJson("/api/v1/customers/deletion-requests/{$reqAId}/approve", [
            'review_notes' => 'Khata settled, GST invoice retained per Section 36',
        ])->assertOk();
        $approveA->assertJsonPath('data.erasure_mode', 'anonymized_gst_retained')
            ->assertJsonPath('data.had_financial_records', true)
            ->assertJsonPath('data.request.status', 'completed');

        // Verify PII anonymized, GST sale preserved, ephemeral data purged, marketing & closed ticket redacted
        $anonCust = DB::table('customers')->where('id', $custAId)->first();
        $this->assertNotNull($anonCust);
        $this->assertSame('Deleted Customer', $anonCust->name);
        $this->assertNull($anonCust->phone_e164);
        $this->assertNull($anonCust->email);
        $this->assertNull($anonCust->gstin);
        $this->assertNull($anonCust->portal_password_hash);
        $this->assertNull($anonCust->google_sub);
        $this->assertSame(0, (int) $anonCust->loyalty_points);
        $this->assertNotNull($anonCust->deleted_at);

        $this->assertDatabaseHas('sales', ['id' => $saleAId, 'customer_id' => $custAId, 'total_paise' => 118000]);
        $this->assertDatabaseMissing('customer_addresses', ['customer_id' => $custAId]);
        $this->assertDatabaseMissing('customer_favourites', ['phone_e164' => '+919800001111']);
        $this->assertDatabaseMissing('push_device_tokens', ['customer_id' => $custAId]);
        $this->assertDatabaseMissing('customer_segment_members', ['customer_id' => $custAId]);
        $this->assertDatabaseMissing('customer_feedback', ['customer_id' => $custAId]);

        $mktRow = DB::table('marketing_campaign_recipients')->where('id', $mktRecId)->first();
        $this->assertNull($mktRow->recipient_name);
        $this->assertSame('redacted', $mktRow->destination);
        $this->assertNull($mktRow->customer_id);

        $tktRow = DB::table('support_tickets')->where('id', $closedTicketId)->first();
        $this->assertSame('Deleted Customer', $tktRow->requester_name);
        $this->assertNull($tktRow->requester_email);
        $this->assertNull($tktRow->requester_phone);

        // Old Customer Portal JWT is immediately invalidated (401)!
        $this->withHeader('X-Customer-Portal-Token', $tokenA)
            ->getJson('/api/v1/customer-portal/dashboard')
            ->assertStatus(401);

        // Freed phone number can immediately be re-registered cleanly (works on both SQLite & PG 18)!
        $this->postJson('/api/v1/customers', [
            'name' => 'Aarav Fresh Re-Registration',
            'phone' => '9800001111',
        ])->assertCreated();

        $this->assertDatabaseHas('audit_logs', [
            'tenant_id' => $this->tenantId,
            'action' => 'customer.deletion_approved',
            'subject_id' => $reqAId,
        ]);

        // =========================================================================
        // FLOW B: Customer with ZERO financial records -> storefront submit/cancel/reject/approve -> HARD DELETE!
        // =========================================================================
        $store = Store::withoutGlobalScopes()->findOrFail($this->storeId);
        $custBId = (string) $this->postJson('/api/v1/customers', [
            'name' => 'Meera Zero History',
            'phone' => '9800002222',
        ])->assertCreated()->json('data.id');
        $sfToken = app(StorefrontCustomerAuthService::class)->issueSession($this->tenantId, $this->storeId, $custBId, 'otp');

        // Submit via storefront endpoint
        $sfSub1 = $this->withHeader('X-Customer-Session-Token', $sfToken)
            ->postJson("/api/v1/public/stores/{$this->storeSlug}/customer/deletion-request", [
                'reason' => 'No longer shopping',
                'requested_via' => 'storefront_account',
            ])->assertCreated();
        $sfSub1->assertJsonPath('data.request.requested_via', 'storefront_account')
            ->assertJsonPath('data.blockers.can_delete', true);

        // Fetch status & cancel via storefront endpoint
        $this->withHeader('X-Customer-Session-Token', $sfToken)
            ->getJson("/api/v1/public/stores/{$this->storeSlug}/customer/deletion-request")
            ->assertOk()
            ->assertJsonPath('data.request.status', 'pending');

        $this->withHeader('X-Customer-Session-Token', $sfToken)
            ->deleteJson("/api/v1/public/stores/{$this->storeSlug}/customer/deletion-request")
            ->assertOk()
            ->assertJsonPath('data.request.status', 'cancelled');

        // Re-submit -> tenant rejects -> re-submit -> tenant approves -> HARD DELETED!
        $reqB1Id = (string) $this->withHeader('X-Customer-Session-Token', $sfToken)
            ->postJson("/api/v1/public/stores/{$this->storeSlug}/customer/deletion-request", ['reason' => 'Retry 1'])
            ->assertCreated()
            ->json('data.request.id');

        $this->postJson("/api/v1/customers/deletion-requests/{$reqB1Id}/reject", [
            'review_notes' => 'Please confirm via phone first',
        ])->assertOk()->assertJsonPath('data.request.status', 'rejected');

        $reqB2Id = (string) $this->withHeader('X-Customer-Session-Token', $sfToken)
            ->postJson("/api/v1/public/stores/{$this->storeSlug}/customer/deletion-request", ['reason' => 'Confirmed'])
            ->assertCreated()
            ->json('data.request.id');

        $this->postJson("/api/v1/customers/deletion-requests/{$reqB2Id}/approve")
            ->assertOk()
            ->assertJsonPath('data.erasure_mode', 'hard_deleted')
            ->assertJsonPath('data.had_financial_records', false);

        // Zero financial rows -> customers row & sessions permanently hard-deleted!
        $this->assertDatabaseMissing('customers', ['id' => $custBId]);
        $this->assertDatabaseMissing('customer_sessions', ['customer_id' => $custBId]);
    }
}
