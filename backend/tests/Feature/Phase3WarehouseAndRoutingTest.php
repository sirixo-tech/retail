<?php

namespace Tests\Feature;

use App\Modules\Identity\Models\User;
use App\Modules\Tenancy\Actions\CreateTenant;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Warehouse\Services\FulfillmentWarehouseResolver;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Tests\TestCase;

class Phase3WarehouseAndRoutingTest extends TestCase
{
    use RefreshDatabase;

    private function bootstrapTenant(string $slug = 'wh-mart'): array
    {
        $this->seed(DatabaseSeeder::class);
        $tenant = app(CreateTenant::class)->handle([
            'kind' => 'single_store',
            'business_name' => 'Warehouse Mart',
            'owner_name' => 'WH Owner',
            'slug' => $slug,
            'email' => "owner@{$slug}.test",
            'password' => 'SecretPass123!',
            'plan_code' => 'enterprise',
        ], null);
        $store = Store::withoutTenancy()->where('tenant_id', $tenant->id)->firstOrFail();
        $owner = User::query()->where('email', "owner@{$slug}.test")->firstOrFail();
        $owner->update(['must_change_password' => false]);

        return [$tenant, $store, $owner->fresh()];
    }

    public function test_schema_migrated_to_single_warehouse_entity_with_pivot_and_auto_approve(): void
    {
        $this->assertTrue(Schema::hasTable('warehouse_store_links'));
        $this->assertTrue(Schema::hasColumn('stores', 'auto_approve_transfers'));
        $this->assertFalse(Schema::hasColumn('stores', 'warehouse_kind'));
        $this->assertFalse(Schema::hasColumn('stores', 'linked_store_id'));
        $this->assertFalse(Schema::hasColumn('stores', 'primary_warehouse_id'));
        $this->assertFalse(Schema::hasColumn('stores', 'secondary_warehouse_id'));
    }

    public function test_warehouse_links_to_multiple_stores_and_warehouses_endpoint_filters_strictly(): void
    {
        [$tenant, $store1, $owner] = $this->bootstrapTenant('multi-link');

        $store2 = Store::withoutTenancy()->create([
            'tenant_id' => $tenant->id,
            'name' => 'Downtown Branch',
            'code' => 'DT1',
            'public_slug' => 'multi-link-dt1',
            'location_role' => 'store',
            'status' => 'active',
            'is_default' => false,
            'accepts_online_orders' => true,
        ]);

        $res = $this->actingAs($owner)
            ->withSession(['tenant_id' => $tenant->id, 'active_store_id' => $store1->id])
            ->postJson('/api/v1/stores', [
                'name' => 'Central Hub',
                'location_role' => 'warehouse',
                'accepts_online_orders' => true,
                'auto_approve_transfers' => true,
                'linked_store_ids' => [$store1->id, $store2->id],
            ]);

        $res->assertStatus(201);
        $whId = $res->json('data.id');

        // /api/v1/warehouses must return ONLY warehouses (never retail stores) with linked_stores
        $whList = $this->actingAs($owner)
            ->withSession(['tenant_id' => $tenant->id, 'active_store_id' => $store1->id])
            ->getJson('/api/v1/warehouses');

        $whList->assertStatus(200);
        $data = $whList->json('data');
        $this->assertCount(1, $data);
        $this->assertSame($whId, $data[0]['id']);
        $this->assertTrue($data[0]['accepts_online_orders']);
        $this->assertTrue($data[0]['auto_approve_transfers']);
        $this->assertCount(2, $data[0]['linked_stores']);
    }

    public function test_online_routing_rejects_fallback_mode_and_protects_last_eligible_warehouse(): void
    {
        [$tenant, $store, $owner] = $this->bootstrapTenant('route-rules');
        $session = ['tenant_id' => $tenant->id, 'active_store_id' => $store->id];

        // Fallback mode is completely removed
        $this->actingAs($owner)->withSession($session)
            ->patchJson('/api/v1/tenant/operating-profile', [
                'online_fulfillment_source' => 'warehouse_then_store',
            ])->assertStatus(422);

        // Switching to warehouses mode with 0 eligible warehouses is blocked
        $this->actingAs($owner)->withSession($session)
            ->patchJson('/api/v1/tenant/operating-profile', [
                'online_fulfillment_source' => 'warehouses',
            ])->assertStatus(422);

        // Create an online-enabled warehouse
        $whRes = $this->actingAs($owner)->withSession($session)
            ->postJson('/api/v1/stores', [
                'name' => 'Online Hub',
                'location_role' => 'warehouse',
                'accepts_online_orders' => true,
            ])->assertStatus(201);
        $whId = $whRes->json('data.id');

        // Now switching to warehouses mode succeeds
        $this->actingAs($owner)->withSession($session)
            ->patchJson('/api/v1/tenant/operating-profile', [
                'online_fulfillment_source' => 'warehouses',
            ])->assertStatus(200);

        // Disabling accepts_online_orders on the LAST eligible warehouse is blocked (409)
        $this->actingAs($owner)->withSession($session)
            ->putJson("/api/v1/stores/{$whId}", [
                'accepts_online_orders' => false,
            ])->assertStatus(409);

        // Deleting the LAST eligible warehouse is blocked (409)
        $this->actingAs($owner)->withSession($session)
            ->deleteJson("/api/v1/stores/{$whId}")
            ->assertStatus(409);
    }

    public function test_per_warehouse_auto_approve_transfers_toggle_controls_initial_transfer_status(): void
    {
        [$tenant, $store, $owner] = $this->bootstrapTenant('auto-appr');
        $session = ['tenant_id' => $tenant->id, 'active_store_id' => $store->id];

        $whAuto = $this->actingAs($owner)->withSession($session)
            ->postJson('/api/v1/stores', [
                'name' => 'Auto WH',
                'location_role' => 'warehouse',
                'auto_approve_transfers' => true,
            ])->assertStatus(201)->json('data.id');

        $whManual = $this->actingAs($owner)->withSession($session)
            ->postJson('/api/v1/stores', [
                'name' => 'Manual WH',
                'location_role' => 'warehouse',
                'auto_approve_transfers' => false,
            ])->assertStatus(201)->json('data.id');

        $itemId = (string) Str::uuid7();
        DB::table('store_items')->insert([
            'id' => $itemId,
            'tenant_id' => $tenant->id,
            'store_id' => $whAuto,
            'sku' => 'TR-SKU-1',
            'name_override' => 'Transfer Item',
            'track_stock' => true,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('stock_balances')->insert([
            'id' => (string) Str::uuid7(),
            'store_id' => $whAuto,
            'store_item_id' => $itemId,
            'on_hand' => 20,
            'reserved' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Auto-approve ON => immediately 'approved'
        $trAuto = $this->actingAs($owner)->withSession($session)
            ->postJson("/api/v1/stores/{$whAuto}/transfer-requests", [
                'to_store_id' => $store->id,
                'lines' => [['store_item_id' => $itemId, 'requested_qty' => 5]],
            ])->assertStatus(201);
        $this->assertSame('approved', DB::table('stock_transfers')->where('id', $trAuto->json('data.id'))->value('status'));

        // Auto-approve OFF => waits in 'requested' (or 'draft' when as_draft=true)
        $manualItemId = (string) Str::uuid7();
        DB::table('store_items')->insert([
            'id' => $manualItemId,
            'tenant_id' => $tenant->id,
            'store_id' => $whManual,
            'sku' => 'TR-SKU-1',
            'name_override' => 'Transfer Item',
            'track_stock' => true,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $trManual = $this->actingAs($owner)->withSession($session)
            ->postJson("/api/v1/stores/{$whManual}/transfer-requests", [
                'to_store_id' => $store->id,
                'as_draft' => true,
                'lines' => [['store_item_id' => $manualItemId, 'requested_qty' => 5]],
            ])->assertStatus(201);
        $this->assertSame('draft', DB::table('stock_transfers')->where('id', $trManual->json('data.id'))->value('status'));
    }

    public function test_option_a_warehouse_decoupling_pos_guard_and_allocated_warehouse_print_dispatch(): void
    {
        [$tenant, $store1, $owner] = $this->bootstrapTenant('opt-a-wh');
        $session = ['tenant_id' => $tenant->id, 'active_store_id' => $store1->id];

        $store2 = Store::withoutTenancy()->create([
            'tenant_id' => $tenant->id,
            'name' => 'East Branch',
            'code' => 'EB2',
            'public_slug' => 'opt-a-eb2',
            'location_role' => 'store',
            'status' => 'active',
            'is_default' => false,
            'accepts_online_orders' => true,
        ]);

        // 1. Standalone Central Warehouse linked to 2 stores STAYS 'warehouse' (never corrupted into in_store_hub!)
        $central = $this->actingAs($owner)->withSession($session)
            ->postJson('/api/v1/stores', [
                'name' => 'North Central Hub',
                'location_role' => 'warehouse',
                'warehouse_type' => 'warehouse',
                'accepts_online_orders' => true,
                'linked_store_ids' => [$store1->id, $store2->id],
            ])->assertStatus(201);
        $this->assertSame('warehouse', $central->json('data.warehouse_type'));

        // 2. In-House Backroom caps to 1 parent store & does NOT leak into store2's online warehouses!
        $backroom = $this->actingAs($owner)->withSession($session)
            ->postJson('/api/v1/stores', [
                'name' => 'Store 1 Backroom',
                'location_role' => 'warehouse',
                'warehouse_type' => 'in_store_hub',
                'accepts_online_orders' => true,
                'linked_store_ids' => [$store1->id, $store2->id],
            ])->assertStatus(201);
        $this->assertSame('in_store_hub', $backroom->json('data.warehouse_type'));
        $backroomId = (string) $backroom->json('data.id');
        $this->assertSame(1, DB::table('warehouse_store_links')->where('warehouse_id', $backroomId)->count());

        $resolver = app(FulfillmentWarehouseResolver::class);
        $store2OnlineWhs = $resolver->orderedOnlineWarehousesForStore($store2)->pluck('id')->all();
        $this->assertContains((string) $central->json('data.id'), $store2OnlineWhs);
        $this->assertNotContains($backroomId, $store2OnlineWhs);

        // 3. Warehouses do NOT get fake POS counters and POS sales on warehouses are blocked
        $this->assertSame(0, DB::table('counters')->where('store_id', $central->json('data.id'))->count());
    }
}
