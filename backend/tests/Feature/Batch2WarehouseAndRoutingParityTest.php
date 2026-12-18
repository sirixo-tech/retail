<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Catalog\Support\Gtin;
use App\Modules\Identity\Models\User;
use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Tenancy\Actions\CreateTenant;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\TenantSettings;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Tests\TestCase;

class Batch2WarehouseAndRoutingParityTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @return array{tenant: Tenant, store: Store, owner: User, priceListId: string, session: array<string, string>}
     */
    private function bootMerchant(string $slug): array
    {
        $this->seed(DatabaseSeeder::class);

        $tenant = app(CreateTenant::class)->handle([
            'kind' => 'single_store',
            'business_name' => 'Batch2 '.strtoupper($slug),
            'owner_name' => 'Owner '.strtoupper($slug),
            'slug' => $slug,
            'email' => "owner@{$slug}.test",
            'password' => 'SecretPass123!',
            'plan_code' => 'enterprise',
        ], null);

        $store = Store::withoutTenancy()->where('tenant_id', $tenant->id)->firstOrFail();
        $store->update([
            'accepts_online_orders' => true,
            'public_slug' => $slug,
        ]);
        TenantSettings::merge((string) $tenant->id, ['ecommerce_enabled' => true]);

        $owner = User::query()->where('email', "owner@{$slug}.test")->firstOrFail();
        $owner->update(['must_change_password' => false]);

        $priceListId = $this->ensurePriceList((string) $tenant->id);

        return [
            'tenant' => $tenant,
            'store' => $store->fresh(),
            'owner' => $owner->fresh(),
            'priceListId' => $priceListId,
            'session' => [
                'tenant_id' => (string) $tenant->id,
                'active_store_id' => (string) $store->id,
            ],
        ];
    }

    private function ensurePriceList(string $tenantId): string
    {
        $priceListId = (string) DB::table('price_lists')
            ->where('tenant_id', $tenantId)
            ->orderByDesc('is_default')
            ->value('id');
        if ($priceListId === '') {
            $priceListId = (string) Str::uuid7();
            DB::table('price_lists')->insert([
                'id' => $priceListId,
                'tenant_id' => $tenantId,
                'name' => 'Default',
                'is_default' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        return $priceListId;
    }

    private function createItemWithStock(
        string $tenantId,
        string $storeId,
        string $priceListId,
        string $sku,
        string $name,
        int $sellingPricePaise,
        float $openingQty,
        int $gstBps = 0,
        ?string $pluCode = null,
    ): StoreItem {
        $item = StoreItem::withoutGlobalScopes()->create([
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'sku' => $sku,
            'name_override' => $name,
            'cost_paise' => (int) round($sellingPricePaise * 0.7),
            'gst_bps' => $gstBps,
            'track_stock' => true,
            'online_visible' => true,
            'is_available' => true,
            'status' => 'active',
        ]);
        if ($pluCode !== null) {
            DB::table('store_items')->where('id', $item->id)->update(['plu_code' => $pluCode]);
            $item->refresh();
        }

        DB::table('store_item_prices')->insert([
            'id' => (string) Str::uuid7(),
            'store_item_id' => $item->id,
            'price_list_id' => $priceListId,
            'selling_price_paise' => $sellingPricePaise,
            'mrp_paise' => $sellingPricePaise + 500,
            'starts_at' => now()->subMinute(),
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

    private function createWarehouse(
        string $tenantId,
        string $name,
        string $code,
        string $slug,
        bool $acceptsOnline = true,
        string $warehouseType = 'in_store_hub',
        ?float $lat = null,
        ?float $lng = null,
    ): Store {
        return Store::withoutTenancy()->create([
            'tenant_id' => $tenantId,
            'name' => $name,
            'code' => $code,
            'public_slug' => $slug,
            'location_role' => 'warehouse',
            'warehouse_type' => $warehouseType,
            'status' => 'active',
            'is_default' => false,
            'accepts_online_orders' => $acceptsOnline,
            'lat' => $lat,
            'lng' => $lng,
        ]);
    }

    private function linkWarehouseToStore(string $tenantId, string $warehouseId, string $storeId, int $priority = 1, bool $isDefault = true): void
    {
        DB::table('warehouse_store_links')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'warehouse_id' => $warehouseId,
            'store_id' => $storeId,
            'priority' => $priority,
            'is_default' => $isDefault,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    public function test_1_quick_restock_shelf_conserves_stock_and_creates_received_transfer(): void
    {
        $m = $this->bootMerchant('b2-restock');
        $tenantId = (string) $m['tenant']->id;
        $store = $m['store'];

        $backroom = $this->createWarehouse($tenantId, 'Main Backroom', 'BR1', 'b2-restock-br1', true, 'in_store_hub');
        $this->linkWarehouseToStore($tenantId, (string) $backroom->id, (string) $store->id, 1, true);

        $unlinkedWh = $this->createWarehouse($tenantId, 'Unlinked Depot', 'DEP1', 'b2-restock-dep1', true, 'warehouse');

        // Existing SKU in both backroom (20) and store (3), plus a brand-new SKU only in backroom (15)
        $whItemExisting = $this->createItemWithStock($tenantId, (string) $backroom->id, $m['priceListId'], 'SKU-MILK', 'Fresh Milk 1L', 6500, 20);
        $storeItemExisting = $this->createItemWithStock($tenantId, (string) $store->id, $m['priceListId'], 'SKU-MILK', 'Fresh Milk 1L', 6500, 3);
        $whItemNew = $this->createItemWithStock($tenantId, (string) $backroom->id, $m['priceListId'], 'SKU-BREAD', 'Artisan Bread', 5000, 15);
        $unlinkedItem = $this->createItemWithStock($tenantId, (string) $unlinkedWh->id, $m['priceListId'], 'SKU-DEP', 'Depot Pack', 4000, 10);

        // Hold 5 reserved on backroom milk so only 15 available
        DB::table('stock_balances')
            ->where('store_id', $backroom->id)
            ->where('store_item_id', $whItemExisting->id)
            ->update(['reserved' => 5]);

        // Unlinked warehouse without target_store_id -> 422
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson("/api/v1/warehouses/{$unlinkedWh->id}/quick-restock", [
                'lines' => [['store_item_id' => $unlinkedItem->id, 'qty' => 2]],
            ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'warehouse.no_linked_store');

        // Requesting > available (16 > 20 - 5) -> 409 conflict.insufficient_stock & zero mutation
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson("/api/v1/warehouses/{$backroom->id}/quick-restock", [
                'lines' => [['store_item_id' => $whItemExisting->id, 'qty' => 16]],
            ])
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'conflict.insufficient_stock');

        $this->assertEqualsWithDelta(20.0, (float) DB::table('stock_balances')->where('store_item_id', $whItemExisting->id)->value('on_hand'), 0.001);

        // Staff member scoped strictly to a DIFFERENT location (unlinkedWh) gets 403 permission.branch_denied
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
        $otherStaff = User::query()->create([
            'id' => (string) Str::uuid7(),
            'name' => 'Depot Only Manager',
            'email' => 'depot-only@b2-restock.test',
            'password' => Hash::make('SecretPass123!'),
            'kind' => 'staff',
            'status' => 'active',
            'must_change_password' => false,
        ]);
        DB::table('staff_profiles')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'user_id' => $otherStaff->id,
            'display_name' => $otherStaff->name,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('model_has_roles')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'role_id' => $whRoleId,
            'model_type' => User::class,
            'model_id' => $otherStaff->id,
            'store_id' => $unlinkedWh->id,
            'created_at' => now(),
        ]);

        $this->actingAs($otherStaff)->withSession(['tenant_id' => $tenantId, 'active_store_id' => (string) $unlinkedWh->id])
            ->postJson("/api/v1/warehouses/{$backroom->id}/quick-restock", [
                'lines' => [['store_item_id' => $whItemExisting->id, 'qty' => 2]],
            ])
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'permission.branch_denied');

        // Valid 1-click quick restock (auto-resolves linked retail store from warehouse_store_links)
        $res = $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson("/api/v1/warehouses/{$backroom->id}/quick-restock", [
                'notes' => 'Morning shelf top-up',
                'lines' => [
                    ['store_item_id' => $whItemExisting->id, 'qty' => 7],
                    ['store_item_id' => $whItemNew->id, 'qty' => 4],
                ],
            ])
            ->assertStatus(201);

        $transferId = (string) $res->json('data.transfer_id');
        $this->assertNotEmpty($transferId);
        $this->assertNotEmpty($res->json('data.transfer_number'));
        $this->assertSame((string) $backroom->id, $res->json('data.from_warehouse_id'));
        $this->assertSame((string) $store->id, $res->json('data.to_store_id'));
        $this->assertSame(2, $res->json('data.lines_count'));
        $this->assertEqualsWithDelta(11.0, (float) $res->json('data.total_qty'), 0.001);

        // Transfer header is received immediately with timestamps & notes
        $tr = DB::table('stock_transfers')->where('id', $transferId)->first();
        $this->assertNotNull($tr);
        $this->assertSame('received', $tr->status);
        $this->assertNotNull($tr->dispatched_at);
        $this->assertNotNull($tr->received_at);
        $this->assertStringContainsString('Quick Restock Shelf (Backroom → Store)', (string) ($tr->variance_notes ?? ''));
        $this->assertStringContainsString('Morning shelf top-up', (string) ($tr->variance_notes ?? ''));

        // Transfer lines have received_qty == qty
        $trLines = DB::table('stock_transfer_lines')->where('transfer_id', $transferId)->get();
        $this->assertCount(2, $trLines);
        foreach ($trLines as $tl) {
            $this->assertEqualsWithDelta((float) $tl->qty, (float) $tl->received_qty, 0.001);
        }

        // Stock balances conserved: Backroom decreased, Retail Store increased (new SKU auto-provisioned with price)
        $this->assertEqualsWithDelta(13.0, (float) DB::table('stock_balances')->where('store_item_id', $whItemExisting->id)->value('on_hand'), 0.001);
        $this->assertEqualsWithDelta(10.0, (float) DB::table('stock_balances')->where('store_item_id', $storeItemExisting->id)->value('on_hand'), 0.001);
        $this->assertEqualsWithDelta(11.0, (float) DB::table('stock_balances')->where('store_item_id', $whItemNew->id)->value('on_hand'), 0.001);

        $provisionedBread = DB::table('store_items')->where('store_id', $store->id)->where('sku', 'SKU-BREAD')->first();
        $this->assertNotNull($provisionedBread);
        $this->assertEqualsWithDelta(4.0, (float) DB::table('stock_balances')->where('store_item_id', $provisionedBread->id)->value('on_hand'), 0.001);
        $this->assertSame(5000, (int) DB::table('store_item_prices')->where('store_item_id', $provisionedBread->id)->value('selling_price_paise'));

        // Stock ledger entries strictly conserved (sum of qty_delta == 0.0 across transfer_out & transfer_in)
        $ledgerRows = DB::table('stock_ledger_entries')
            ->where('reference_type', 'stock_transfer')
            ->where('reference_id', $transferId)
            ->get();
        $this->assertCount(4, $ledgerRows);
        $this->assertEqualsWithDelta(0.0, (float) $ledgerRows->sum('qty_delta'), 0.0001);
        $this->assertSame(2, $ledgerRows->where('reason', 'transfer_out')->count());
        $this->assertSame(2, $ledgerRows->where('reason', 'transfer_in')->count());
    }

    public function test_2_warehouse_location_rename_and_destroy_sync_mirrored_warehouse_bins(): void
    {
        $m = $this->bootMerchant('b2-bins');
        $tenantId = (string) $m['tenant']->id;
        $wh = $this->createWarehouse($tenantId, 'Storage Hub', 'SH1', 'b2-bins-sh1', true, 'warehouse');

        // Create location -> mirrors to warehouse_bins
        $created = $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson("/api/v1/stores/{$wh->id}/locations", [
                'zone' => 'DRY',
                'aisle' => 'A1',
                'rack' => 'R1',
                'shelf' => 'S1',
                'bin' => 'B1',
                'code' => 'DRY-A1-R1-B1',
                'location_type' => 'pick_face',
                'is_active' => true,
            ])
            ->assertStatus(201);
        $locId = (string) $created->json('data.id');

        $binBefore = DB::table('warehouse_bins')
            ->where('store_id', $wh->id)
            ->where('bin_code', 'DRY-A1-R1-B1')
            ->first();
        $this->assertNotNull($binBefore);
        $this->assertSame('active', $binBefore->status);
        $this->assertSame('DRY', $binBefore->zone);

        // Update / rename location + deactivate -> mirrored warehouse_bins row updates atomically
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->putJson("/api/v1/stores/{$wh->id}/locations/{$locId}", [
                'code' => 'COLD-C2-R5-B9',
                'zone' => 'COLD',
                'aisle' => 'C2',
                'rack' => 'R5',
                'is_active' => false,
            ])
            ->assertOk();

        $this->assertFalse(
            DB::table('warehouse_bins')->where('store_id', $wh->id)->where('bin_code', 'DRY-A1-R1-B1')->exists()
        );
        $binAfter = DB::table('warehouse_bins')->where('id', $binBefore->id)->first();
        $this->assertNotNull($binAfter);
        $this->assertSame('COLD-C2-R5-B9', $binAfter->bin_code);
        $this->assertSame('COLD', $binAfter->zone);
        $this->assertSame('C2', $binAfter->aisle);
        $this->assertSame('R5', $binAfter->rack);
        $this->assertSame('inactive', $binAfter->status);

        // Destroy unreferenced location -> mirrored warehouse_bins row is deleted cleanly (zero ghosts)
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->deleteJson("/api/v1/stores/{$wh->id}/locations/{$locId}")
            ->assertOk();

        $this->assertFalse(DB::table('warehouse_locations')->where('id', $locId)->exists());
        $this->assertFalse(DB::table('warehouse_bins')->where('id', $binBefore->id)->exists());

        // Destroy location with historical 0-qty bin balance -> location deleted, mirrored bin deactivated
        $loc2 = $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson("/api/v1/stores/{$wh->id}/locations", [
                'zone' => 'BULK',
                'code' => 'BULK-HIST-01',
                'location_type' => 'bulk_reserve',
            ])
            ->assertStatus(201);
        $loc2Id = (string) $loc2->json('data.id');
        $bin2 = DB::table('warehouse_bins')->where('store_id', $wh->id)->where('bin_code', 'BULK-HIST-01')->first();
        $this->assertNotNull($bin2);

        $item = $this->createItemWithStock($tenantId, (string) $wh->id, $m['priceListId'], 'SKU-HIST', 'Hist Item', 5000, 5);
        DB::table('warehouse_bin_balances')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'store_id' => $wh->id,
            'bin_id' => $bin2->id,
            'store_item_id' => $item->id,
            'qty' => 0,
            'status' => 'available',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->actingAs($m['owner'])->withSession($m['session'])
            ->deleteJson("/api/v1/stores/{$wh->id}/locations/{$loc2Id}")
            ->assertOk();

        $this->assertFalse(DB::table('warehouse_locations')->where('id', $loc2Id)->exists());
        $this->assertSame('inactive', DB::table('warehouse_bins')->where('id', $bin2->id)->value('status'));
    }

    public function test_3_store_order_notifier_notifies_assigned_warehouse_manager(): void
    {
        $m = $this->bootMerchant('b2-notify');
        $tenantId = (string) $m['tenant']->id;
        $store = $m['store'];

        $whA = $this->createWarehouse($tenantId, 'North Fulfillment Hub', 'NFH', 'b2-notify-nfh', true, 'warehouse');
        $whB = $this->createWarehouse($tenantId, 'South Fulfillment Hub', 'SFH', 'b2-notify-sfh', true, 'warehouse');
        $this->linkWarehouseToStore($tenantId, (string) $whA->id, (string) $store->id, 1, true);
        $this->linkWarehouseToStore($tenantId, (string) $whB->id, (string) $store->id, 2, false);

        // Create warehouse_manager role assignments for M1 (WH A) and M2 (WH B)
        $whRoleId = (string) DB::table('roles')
            ->where('tenant_id', $tenantId)
            ->where('name', 'warehouse_manager')
            ->value('id');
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

        $mgrA = User::query()->create([
            'id' => (string) Str::uuid7(),
            'name' => 'Asha WH Manager',
            'email' => 'asha.wh@b2-notify.test',
            'password' => Hash::make('SecretPass123!'),
            'kind' => 'staff',
            'status' => 'active',
            'must_change_password' => false,
        ]);
        $mgrB = User::query()->create([
            'id' => (string) Str::uuid7(),
            'name' => 'Bala WH Manager',
            'email' => 'bala.wh@b2-notify.test',
            'password' => Hash::make('SecretPass123!'),
            'kind' => 'staff',
            'status' => 'active',
            'must_change_password' => false,
        ]);

        foreach ([[$mgrA, $whA], [$mgrB, $whB]] as [$usr, $wh]) {
            DB::table('staff_profiles')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'user_id' => $usr->id,
                'display_name' => $usr->name,
                'status' => 'active',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            DB::table('model_has_roles')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'role_id' => $whRoleId,
                'model_type' => User::class,
                'model_id' => $usr->id,
                'store_id' => $wh->id,
                'created_at' => now(),
            ]);
        }

        // Switch tenant to warehouse fulfillment & stock item ONLY in WH A
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->patchJson('/api/v1/tenant/operating-profile', [
                'online_fulfillment_source' => 'warehouses',
            ])
            ->assertOk();

        $storeItem = $this->createItemWithStock($tenantId, (string) $store->id, $m['priceListId'], 'SKU-TEA', 'Assam Tea 500g', 22000, 0);
        $this->createItemWithStock($tenantId, (string) $whA->id, $m['priceListId'], 'SKU-TEA', 'Assam Tea 500g', 22000, 12);

        $checkout = $this->postJson("/api/v1/public/stores/{$store->public_slug}/checkout", [
            'customer_name' => 'Rohan Shah',
            'customer_phone' => '9876500111',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '12 MG Road',
            'lines' => [['store_item_id' => $storeItem->id, 'qty' => 2]],
        ])->assertStatus(201);

        $orderId = (string) $checkout->json('data.id');
        $this->assertSame((string) $whA->id, (string) DB::table('orders')->where('id', $orderId)->value('allocated_store_id'));

        // M1 (assigned to WH A) received in-app notification in notification_logs with expected title
        $notifA = DB::table('notification_logs')
            ->where('tenant_id', $tenantId)
            ->where('template', 'warehouse_new_order')
            ->where('recipient', $mgrA->id)
            ->first();
        $this->assertNotNull($notifA);
        $this->assertSame((string) $whA->id, (string) $notifA->store_id);
        $this->assertSame($orderId, (string) $notifA->reference_id);
        $this->assertStringContainsString("New Online Order for {$whA->name}", (string) $notifA->detail);
        $payloadA = json_decode((string) $notifA->meta_json, true);
        $this->assertSame("New Online Order for {$whA->name}", $payloadA['title'] ?? null);

        // M2 (assigned only to WH B) was NOT notified
        $this->assertFalse(
            DB::table('notification_logs')
                ->where('tenant_id', $tenantId)
                ->where('template', 'warehouse_new_order')
                ->where('recipient', $mgrB->id)
                ->exists()
        );
    }

    public function test_4_dead_settings_register_tenant_profile_pin_quick_switch_and_weighing_scale(): void
    {
        $this->seed(DatabaseSeeder::class);

        // 4A. POS register-tenant normalizes free-text display label to canonical operating_profile enum
        $regSuper = $this->postJson('/api/v1/public/pos/register-tenant', [
            'business_name' => 'Normalized Supermart',
            'owner_name' => 'Priya Menon',
            'email' => 'priya@norm-super.test',
            'phone' => '9876540001',
            'password' => 'RetailPass123!',
            'store_type' => 'Supermarket & Grocery',
        ])->assertStatus(201);

        $tenantId = (string) $regSuper->json('data.tenant.id');
        $storeId = (string) $regSuper->json('data.active_store_id');
        $ownerId = (string) $regSuper->json('data.user.id');
        $owner = User::query()->findOrFail($ownerId);

        $this->assertSame('supermarket', DB::table('tenants')->where('id', $tenantId)->value('operating_profile'));

        // Subsequent operating-profile save succeeds with 200 (never 422!)
        $session = ['tenant_id' => $tenantId, 'active_store_id' => $storeId];
        $this->actingAs($owner)->withSession($session)
            ->patchJson('/api/v1/tenant/operating-profile', [
                'operating_profile' => (string) DB::table('tenants')->where('id', $tenantId)->value('operating_profile'),
                'ecommerce_enabled' => true,
            ])
            ->assertOk();

        // Quick Commerce label normalizes strictly to 'quick_commerce'
        $regQc = $this->postJson('/api/v1/public/pos/register-tenant', [
            'business_name' => 'Zippy 10-Min Mart',
            'owner_name' => 'Karan Rao',
            'email' => 'karan@zippy-qc.test',
            'phone' => '9876540002',
            'password' => 'RetailPass123!',
            'store_type' => 'Quick Commerce (10-30 min)',
        ])->assertStatus(201);
        $this->assertSame('quick_commerce', DB::table('tenants')->where('id', $regQc->json('data.tenant.id'))->value('operating_profile'));

        // 4B. auth_policy.staff_pin_quick_switch enforcement
        DB::table('staff_profiles')
            ->where('tenant_id', $tenantId)
            ->where('user_id', $ownerId)
            ->update(['pin_hash' => Hash::make('2468')]);

        // Enabled by default -> PIN login succeeds (200)
        $this->actingAs($owner)->withSession($session)
            ->postJson('/api/v1/pos/staff-pin-login', [
                'pin' => '2468',
                'store_id' => $storeId,
            ])
            ->assertOk()
            ->assertJsonStructure(['data' => ['token', 'user']]);

        // Explicitly disable staff_pin_quick_switch -> 403 auth.pin_quick_switch_disabled
        $this->actingAs($owner)->withSession($session)
            ->patchJson('/api/v1/tenant/operating-profile', [
                'auth_policy' => ['staff_pin_quick_switch' => false],
            ])
            ->assertOk();

        $this->actingAs($owner)->withSession($session)
            ->postJson('/api/v1/pos/staff-pin-login', [
                'pin' => '2468',
                'store_id' => $storeId,
            ])
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'auth.pin_quick_switch_disabled');

        // 4C. weighing_scale.enabled & configured mode on prefixes 21/22
        $priceListId = $this->ensurePriceList($tenantId);
        $apple = $this->createItemWithStock($tenantId, $storeId, $priceListId, 'LOOSE-APPLE', 'Shimla Apples', 20000, 30, 0, '00105');

        $barcodeBody21 = '210010501500';
        $barcode21 = $barcodeBody21.Gtin::computeCheckDigit($barcodeBody21);

        // Disable weighing scale -> 422 scale.disabled
        $this->actingAs($owner)->withSession($session)
            ->putJson("/api/v1/stores/{$storeId}/pos-settings", [
                'weighing_scale' => ['enabled' => false],
            ])
            ->assertOk();

        $this->actingAs($owner)->withSession($session)
            ->postJson("/api/v1/stores/{$storeId}/pos/scale-resolve", [
                'barcode' => $barcode21,
            ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'scale.disabled');

        // Enable weighing scale with mode='weight' -> honors weight mode EVEN on prefix 21 (1500g = 1.5 kg)
        $this->actingAs($owner)->withSession($session)
            ->putJson("/api/v1/stores/{$storeId}/pos-settings", [
                'weighing_scale' => ['enabled' => true, 'prefix' => '21', 'mode' => 'weight'],
            ])
            ->assertOk();

        $weightRes = $this->actingAs($owner)->withSession($session)
            ->postJson("/api/v1/stores/{$storeId}/pos/scale-resolve", [
                'barcode' => $barcode21,
            ])
            ->assertOk();
        $this->assertSame('scale_weight_embedded', $weightRes->json('data.match_type'));
        $this->assertSame((string) $apple->id, $weightRes->json('data.item.id'));
        $this->assertEqualsWithDelta(1.5, (float) $weightRes->json('data.qty'), 0.001);

        // Mode='auto' on prefix 21 -> resolves as price-embedded (1500 paise)
        $this->actingAs($owner)->withSession($session)
            ->putJson("/api/v1/stores/{$storeId}/pos-settings", [
                'weighing_scale' => ['enabled' => true, 'prefix' => '21', 'mode' => 'auto'],
            ])
            ->assertOk();

        $priceRes = $this->actingAs($owner)->withSession($session)
            ->postJson("/api/v1/stores/{$storeId}/pos/scale-resolve", [
                'barcode' => $barcode21,
            ])
            ->assertOk();
        $this->assertSame('scale_price_embedded', $priceRes->json('data.match_type'));
        $this->assertSame(1500, (int) $priceRes->json('data.scale.embedded_price_paise'));
    }

    public function test_5_routing_modes_warehouse_then_store_smart_auto_and_cart_quote_split_stock_parity(): void
    {
        $m = $this->bootMerchant('b2-route');
        $tenantId = (string) $m['tenant']->id;
        $store = $m['store'];
        $store->update(['lat' => 12.9716, 'lng' => 77.5946]);

        $whA = $this->createWarehouse($tenantId, 'East Hub', 'EH1', 'b2-route-eh1', true, 'warehouse', 13.1000, 77.7000);
        $whB = $this->createWarehouse($tenantId, 'West Hub', 'WH2', 'b2-route-wh2', true, 'warehouse', 12.9000, 77.4500);
        $this->linkWarehouseToStore($tenantId, (string) $whA->id, (string) $store->id, 1, true);
        $this->linkWarehouseToStore($tenantId, (string) $whB->id, (string) $store->id, 2, false);

        // TenantProfileController accepts warehouse_then_store and smart_auto + online_smart_auto_preference
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->patchJson('/api/v1/tenant/operating-profile', [
                'online_fulfillment_source' => 'smart_auto',
                'online_smart_auto_preference' => 'nearest_wins',
            ])
            ->assertOk()
            ->assertJsonPath('data.online_fulfillment_source', 'smart_auto')
            ->assertJsonPath('data.online_smart_auto_preference', 'nearest_wins');

        $this->actingAs($m['owner'])->withSession($m['session'])
            ->patchJson('/api/v1/tenant/operating-profile', [
                'online_fulfillment_source' => 'warehouse_then_store',
            ])
            ->assertOk()
            ->assertJsonPath('data.online_fulfillment_source', 'warehouse_then_store');

        // Storefront items
        $storeItem1 = $this->createItemWithStock($tenantId, (string) $store->id, $m['priceListId'], 'SKU-COFFEE', 'Filter Coffee', 15000, 10);
        $storeItem2 = $this->createItemWithStock($tenantId, (string) $store->id, $m['priceListId'], 'SKU-SUGAR', 'Organic Sugar', 9000, 0);

        // 5A. warehouse_then_store: WH A & WH B are OOS -> falls back cleanly to Retail Store!
        $fallbackOrder = $this->postJson("/api/v1/public/stores/{$store->public_slug}/checkout", [
            'customer_name' => 'Dev Patel',
            'customer_phone' => '9876500333',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '10 Indiranagar',
            'lines' => [['store_item_id' => $storeItem1->id, 'qty' => 2]],
        ])->assertStatus(201);
        $this->assertSame((string) $store->id, (string) DB::table('orders')->where('id', $fallbackOrder->json('data.id'))->value('allocated_store_id'));

        // Restock WH A with Coffee -> warehouse_then_store now prefers WH A!
        $this->createItemWithStock($tenantId, (string) $whA->id, $m['priceListId'], 'SKU-COFFEE', 'Filter Coffee', 15000, 10);

        $whFirstOrder = $this->postJson("/api/v1/public/stores/{$store->public_slug}/checkout", [
            'customer_name' => 'Neha Verma',
            'customer_phone' => '9876500334',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '22 Whitefield',
            'lines' => [['store_item_id' => $storeItem1->id, 'qty' => 1]],
        ])->assertStatus(201);
        $this->assertSame((string) $whA->id, (string) DB::table('orders')->where('id', $whFirstOrder->json('data.id'))->value('allocated_store_id'));

        // 5B. smart_auto (nearest_wins): buyer closer to WH A gets WH A; buyer closer to Store gets Store
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->patchJson('/api/v1/tenant/operating-profile', [
                'online_fulfillment_source' => 'smart_auto',
                'online_smart_auto_preference' => 'nearest_wins',
            ])
            ->assertOk();

        $nearWhOrder = $this->postJson("/api/v1/public/stores/{$store->public_slug}/checkout", [
            'customer_name' => 'Near WH Buyer',
            'customer_phone' => '9876500335',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => 'Near East Hub',
            'latitude' => 13.0950,
            'longitude' => 77.6950,
            'lines' => [['store_item_id' => $storeItem1->id, 'qty' => 1]],
        ])->assertStatus(201);
        $this->assertSame((string) $whA->id, (string) DB::table('orders')->where('id', $nearWhOrder->json('data.id'))->value('allocated_store_id'));

        $nearStoreOrder = $this->postJson("/api/v1/public/stores/{$store->public_slug}/checkout", [
            'customer_name' => 'Near Store Buyer',
            'customer_phone' => '9876500336',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => 'Near Retail Store',
            'latitude' => 12.9718,
            'longitude' => 77.5948,
            'lines' => [['store_item_id' => $storeItem1->id, 'qty' => 1]],
        ])->assertStatus(201);
        $this->assertSame((string) $store->id, (string) DB::table('orders')->where('id', $nearStoreOrder->json('data.id'))->value('allocated_store_id'));

        // 5C. R2-M12 Split-Stock Cart Trap: Coffee ONLY in WH A, Sugar ONLY in WH B
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->patchJson('/api/v1/tenant/operating-profile', [
                'online_fulfillment_source' => 'warehouses',
            ])
            ->assertOk();

        $this->createItemWithStock($tenantId, (string) $whB->id, $m['priceListId'], 'SKU-SUGAR', 'Organic Sugar', 9000, 10);

        $splitQuote = $this->postJson("/api/v1/public/stores/{$store->public_slug}/cart/quote", [
            'lines' => [
                ['store_item_id' => $storeItem1->id, 'qty' => 1],
                ['store_item_id' => $storeItem2->id, 'qty' => 1],
            ],
        ])->assertOk();

        $splitQuote->assertJsonPath('data.can_checkout', false);
        $splitQuote->assertJsonPath(
            'data.unavailable_reason',
            'These items are stocked at different fulfillment locations and cannot be combined in a single order.'
        );
        $this->assertContains(
            'These items are stocked at different fulfillment locations and cannot be combined in a single order.',
            $splitQuote->json('data.stock_warnings') ?? []
        );

        // Once WH A ALSO carries Sugar, single-node coverage succeeds -> can_checkout = true
        $this->createItemWithStock($tenantId, (string) $whA->id, $m['priceListId'], 'SKU-SUGAR', 'Organic Sugar', 9000, 6);

        $okQuote = $this->postJson("/api/v1/public/stores/{$store->public_slug}/cart/quote", [
            'lines' => [
                ['store_item_id' => $storeItem1->id, 'qty' => 1],
                ['store_item_id' => $storeItem2->id, 'qty' => 1],
            ],
        ])->assertOk();

        $okQuote->assertJsonPath('data.can_checkout', true);
        $okQuote->assertJsonPath('data.unavailable_reason', null);
        $this->assertSame([], $okQuote->json('data.stock_warnings'));
    }

    public function test_6_project_flow_reallocation_atomic_reservation_substitute_tenant_guard_and_tax_recalc(): void
    {
        $m = $this->bootMerchant('b2-flow');
        $tenantId = (string) $m['tenant']->id;
        $storeA = $m['store'];

        // Configure Store A with exclusive GST + delivery fee (Rs 40) + packaging fee (Rs 25)
        $storeA->update([
            'gst_pricing_mode' => 'exclusive',
            'state_code' => '29',
            'settings' => [
                'online_store' => [
                    'taxSettings' => ['inclusiveInMrp' => false],
                    'shipping' => [
                        'standardDeliveryFee' => 40,
                        'enablePackagingFee' => true,
                        'packagingFee' => 25,
                    ],
                ],
            ],
        ]);

        $storeB = Store::withoutTenancy()->create([
            'tenant_id' => $tenantId,
            'name' => 'Branch B',
            'code' => 'BRB',
            'public_slug' => 'b2-flow-brb',
            'location_role' => 'store',
            'status' => 'active',
            'is_default' => false,
            'accepts_online_orders' => true,
            'gst_pricing_mode' => 'exclusive',
            'state_code' => '29',
        ]);

        $storeEmpty = Store::withoutTenancy()->create([
            'tenant_id' => $tenantId,
            'name' => 'Empty Branch',
            'code' => 'EMP',
            'public_slug' => 'b2-flow-emp',
            'location_role' => 'store',
            'status' => 'active',
            'is_default' => false,
            'accepts_online_orders' => true,
            'state_code' => '29',
        ]);

        // Stock both items (18% GST = 1800 bps) at Store A and Store B
        $itemA1 = $this->createItemWithStock($tenantId, (string) $storeA->id, $m['priceListId'], 'SKU-OIL', 'Olive Oil', 10000, 10, 1800);
        $itemA2 = $this->createItemWithStock($tenantId, (string) $storeA->id, $m['priceListId'], 'SKU-GHEE', 'A2 Ghee', 20000, 10, 1800);
        $itemB1 = $this->createItemWithStock($tenantId, (string) $storeB->id, $m['priceListId'], 'SKU-OIL', 'Olive Oil', 10000, 10, 1800);
        $itemB2 = $this->createItemWithStock($tenantId, (string) $storeB->id, $m['priceListId'], 'SKU-GHEE', 'A2 Ghee', 20000, 10, 1800);
        $itemBSub = $this->createItemWithStock($tenantId, (string) $storeB->id, $m['priceListId'], 'SKU-GHEE-SUB', 'Cow Ghee Alt', 18000, 10, 1800);

        // Separate Tenant 2 item to verify cross-tenant substitute rejection
        $otherTenant = app(CreateTenant::class)->handle([
            'kind' => 'single_store',
            'business_name' => 'Rival Mart',
            'owner_name' => 'Rival Owner',
            'slug' => 'b2-rival',
            'email' => 'owner@b2-rival.test',
            'password' => 'SecretPass123!',
            'plan_code' => 'enterprise',
        ], null);
        $otherStore = Store::withoutTenancy()->where('tenant_id', $otherTenant->id)->firstOrFail();
        $otherPriceListId = $this->ensurePriceList((string) $otherTenant->id);
        $crossTenantItem = $this->createItemWithStock((string) $otherTenant->id, (string) $otherStore->id, $otherPriceListId, 'SKU-RIVAL', 'Rival Item', 12000, 10, 1800);

        // Place order on Store A: 2x Oil (20000) + 1x Ghee (20000) = 40000 subtotal + 7200 GST + 4000 delivery + 2500 packaging = 53700
        $placed = $this->postJson("/api/v1/public/stores/{$storeA->public_slug}/checkout", [
            'customer_name' => 'Anita Desai',
            'customer_phone' => '9876500777',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '55 Koramangala',
            'lines' => [
                ['store_item_id' => $itemA1->id, 'qty' => 2],
                ['store_item_id' => $itemA2->id, 'qty' => 1],
            ],
        ])->assertStatus(201);

        $orderId = (string) $placed->json('data.id');
        $this->assertSame(40000, (int) DB::table('orders')->where('id', $orderId)->value('subtotal_paise'));
        $this->assertSame(53700, (int) DB::table('orders')->where('id', $orderId)->value('total_paise'));
        $this->assertEqualsWithDelta(2.0, (float) DB::table('stock_balances')->where('store_item_id', $itemA1->id)->value('reserved'), 0.001);
        $this->assertEqualsWithDelta(1.0, (float) DB::table('stock_balances')->where('store_item_id', $itemA2->id)->value('reserved'), 0.001);
        $this->assertEqualsWithDelta(0.0, (float) DB::table('stock_balances')->where('store_item_id', $itemB1->id)->value('reserved'), 0.001);

        // 6A. Reallocate Store A -> Store B: atomically releases Store A reservations and reserves on Store B!
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson("/api/v1/orders/{$orderId}/allocate", [
                'store_id' => $storeB->id,
            ])
            ->assertOk()
            ->assertJsonPath('data.allocated_store_id', (string) $storeB->id);

        $this->assertEqualsWithDelta(0.0, (float) DB::table('stock_balances')->where('store_item_id', $itemA1->id)->value('reserved'), 0.001);
        $this->assertEqualsWithDelta(0.0, (float) DB::table('stock_balances')->where('store_item_id', $itemA2->id)->value('reserved'), 0.001);
        $this->assertEqualsWithDelta(2.0, (float) DB::table('stock_balances')->where('store_item_id', $itemB1->id)->value('reserved'), 0.001);
        $this->assertEqualsWithDelta(1.0, (float) DB::table('stock_balances')->where('store_item_id', $itemB2->id)->value('reserved'), 0.001);
        $this->assertSame(2, DB::table('stock_reservations')->where('order_id', $orderId)->where('store_id', $storeA->id)->where('status', 'released')->count());
        $this->assertSame(2, DB::table('stock_reservations')->where('order_id', $orderId)->where('store_id', $storeB->id)->where('status', 'reserved')->count());

        // Failed reallocation to empty store rolls back cleanly (Store B allocation & reservations untouched!)
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson("/api/v1/orders/{$orderId}/allocate", [
                'store_id' => $storeEmpty->id,
            ])
            ->assertStatus(422);

        $this->assertSame((string) $storeB->id, (string) DB::table('orders')->where('id', $orderId)->value('allocated_store_id'));
        $this->assertEqualsWithDelta(2.0, (float) DB::table('stock_balances')->where('store_item_id', $itemB1->id)->value('reserved'), 0.001);
        $this->assertEqualsWithDelta(1.0, (float) DB::table('stock_balances')->where('store_item_id', $itemB2->id)->value('reserved'), 0.001);

        // 6B. Cross-tenant substitute_item_id rejected in pick()
        $lineGhee = DB::table('order_lines')->where('order_id', $orderId)->where('unit_price_paise', 20000)->first();
        $this->assertNotNull($lineGhee);

        $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson("/api/v1/orders/{$orderId}/lines/{$lineGhee->id}/pick", [
                'result' => 'substituted',
                'substitute_item_id' => $crossTenantItem->id,
            ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'validation.invalid_substitute');

        // Same-tenant wrong-store substitute (Store A item when order is allocated to Store B) also rejected
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson("/api/v1/orders/{$orderId}/lines/{$lineGhee->id}/pick", [
                'result' => 'substituted',
                'substitute_item_id' => $itemA2->id,
            ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'validation.invalid_substitute');

        // Valid same-tenant, allocated-store substitute accepted
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson("/api/v1/orders/{$orderId}/lines/{$lineGhee->id}/pick", [
                'result' => 'substituted',
                'substitute_item_id' => $itemBSub->id,
            ])
            ->assertOk();

        // 6C. Mark Ghee line unavailable -> recalculateOrderTotals recomputes real 18% exclusive GST & preserves packaging_fee_paise!
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson("/api/v1/orders/{$orderId}/lines/{$lineGhee->id}/pick", [
                'result' => 'unavailable',
            ])
            ->assertOk();

        // Remaining active line: 2x Olive Oil = 20000 paise + 18% GST (3600) + delivery (4000) + packaging (2500) = 30100 paise
        $updatedOrder = DB::table('orders')->where('id', $orderId)->first();
        $this->assertSame(20000, (int) $updatedOrder->subtotal_paise);
        $this->assertSame(30100, (int) $updatedOrder->total_paise);

        $snap = json_decode((string) $updatedOrder->address_snapshot, true);
        $this->assertSame(1800, (int) ($snap['cgst_paise'] ?? 0));
        $this->assertSame(1800, (int) ($snap['sgst_paise'] ?? 0));
        $this->assertSame(2500, (int) ($snap['packaging_fee_paise'] ?? 0));
    }
}
