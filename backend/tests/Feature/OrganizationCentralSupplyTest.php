<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Identity\Models\StaffProfile;
use App\Modules\Identity\Models\User;
use App\Modules\Orders\Actions\PlaceOrder;
use App\Modules\Tenancy\Models\Store;
use App\Support\Tenancy\TenantContext;
use App\Support\Tenancy\TenantScope;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Tests\TestCase;

class OrganizationCentralSupplyTest extends TestCase
{
    use RefreshDatabase;

    private function seedOrgAndMembers(): array
    {
        $this->seed(DatabaseSeeder::class);

        $orgId = (string) Str::uuid7();
        DB::table('tenants')->insert([
            'id' => $orgId,
            'name' => 'Apex Retail Group',
            'slug' => 'apex-retail-group',
            'email' => 'org-owner@apex.test',
            'kind' => 'organization',
            'status' => 'active',
            'gstin' => '29AABCA1234F1Z5',
            'settings' => json_encode(['central_supply_enabled' => false]),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $orgStoreId = (string) Str::uuid7();
        DB::table('stores')->insert([
            'id' => $orgStoreId,
            'tenant_id' => $orgId,
            'name' => 'Apex HQ',
            'code' => 'HQ01',
            'public_slug' => 'apex-hq',
            'state_code' => 'KA',
            'status' => 'active',
            'is_default' => true,
            'location_role' => 'store',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $orgUserId = $this->createStaff($orgId, 'org-owner@apex.test', 'Apex Owner');

        // Member A: Same GSTIN (same legal entity & state -> Delivery Challan 0% GST)
        $memA = $this->createMember($orgId, 'Apex Indiranagar', 'apex-indiranagar', '29AABCA1234F1Z5', 'KA', 'memA@apex.test');
        // Member B: Same PAN, different state (MH) -> Distinct Person IGST (Sec 25(4))
        $memB = $this->createMember($orgId, 'Apex Mumbai', 'apex-mumbai', '27AABCA1234F1Z9', 'MH', 'memB@apex.test');
        // Member C: Different PAN (franchisee in KA) -> Inter-Entity B2B CGST+SGST, NOT enrolled (independent)
        $memC = $this->createMember($orgId, 'Apex Franchise Koramangala', 'apex-franchise-krm', '29ZZZFB9999K1Z1', 'KA', 'memC@apex.test');

        return [
            'org_id' => $orgId,
            'org_store_id' => $orgStoreId,
            'org_user_id' => $orgUserId,
            'mem_a' => $memA,
            'mem_b' => $memB,
            'mem_c' => $memC,
        ];
    }

    private function createMember(string $orgId, string $name, string $slug, string $gstin, string $stateCode, string $email): array
    {
        $tid = (string) Str::uuid7();
        DB::table('tenants')->insert([
            'id' => $tid,
            'organization_id' => $orgId,
            'name' => $name,
            'slug' => $slug,
            'email' => $email,
            'kind' => 'merchant',
            'status' => 'active',
            'gstin' => $gstin,
            'settings' => json_encode([]),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $sid = (string) Str::uuid7();
        DB::table('stores')->insert([
            'id' => $sid,
            'tenant_id' => $tid,
            'name' => $name,
            'code' => strtoupper(substr(preg_replace('/[^A-Za-z]/', '', $slug), 0, 5)),
            'public_slug' => $slug,
            'gstin' => $gstin,
            'state_code' => $stateCode,
            'status' => 'active',
            'is_default' => true,
            'location_role' => 'store',
            'accepts_online_orders' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $plId = (string) Str::uuid7();
        DB::table('price_lists')->insert([
            'id' => $plId,
            'tenant_id' => $tid,
            'name' => 'Default',
            'is_default' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $planPrice = DB::table('plan_prices')
            ->join('plans', 'plans.id', '=', 'plan_prices.plan_id')
            ->orderByDesc('plan_prices.amount_paise')
            ->first(['plan_prices.id', 'plan_prices.plan_id']);
        if ($planPrice) {
            $ordFeatId = DB::table('features')->where('key', 'limit.orders_per_month')->value('id');
            if ($ordFeatId) {
                DB::table('plan_features')->updateOrInsert(
                    ['plan_id' => $planPrice->plan_id, 'feature_id' => $ordFeatId],
                    ['value' => '-1', 'created_at' => now(), 'updated_at' => now()],
                );
            }
            DB::table('subscriptions')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tid,
                'plan_id' => $planPrice->plan_id,
                'plan_price_id' => $planPrice->id,
                'status' => 'active',
                'current_period_start' => now()->subDay(),
                'current_period_end' => now()->addMonth(),
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            if (! DB::table('subscriptions')->where('tenant_id', $orgId)->exists()) {
                DB::table('subscriptions')->insert([
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $orgId,
                    'plan_id' => $planPrice->plan_id,
                    'plan_price_id' => $planPrice->id,
                    'status' => 'active',
                    'current_period_start' => now()->subDay(),
                    'current_period_end' => now()->addMonth(),
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }
        }

        $uid = $this->createStaff($tid, $email, $name.' Owner');

        return ['tenant_id' => $tid, 'store_id' => $sid, 'price_list_id' => $plId, 'user_id' => $uid];
    }

    private function createStaff(string $tenantId, string $email, string $name): string
    {
        $user = User::create([
            'id' => (string) Str::uuid7(),
            'name' => $name,
            'email' => $email,
            'password' => Hash::make('Password123!'),
            'kind' => 'staff',
            'status' => 'active',
            'must_change_password' => false,
        ]);

        StaffProfile::withoutGlobalScope(TenantScope::class)->create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'user_id' => $user->id,
            'display_name' => $name,
            'status' => 'active',
        ]);

        $ownerRoleId = DB::table('roles')->where('name', 'owner')->value('id');
        if ($ownerRoleId) {
            DB::table('model_has_roles')->insert([
                'role_id' => $ownerRoleId,
                'model_type' => User::class,
                'model_id' => $user->id,
                'tenant_id' => $tenantId,
            ]);
        }

        return (string) $user->id;
    }

    private function actingAsStaff(string $userId, string $tenantId, string $storeId): self
    {
        $user = User::query()->findOrFail($userId);

        return $this->actingAs($user)->withSession([
            'tenant_id' => $tenantId,
            'active_store_id' => $storeId,
        ]);
    }

    public function test_phase_1a_and_1b_org_central_warehouse_subset_enrollment_gst_indents_and_direct_online_fulfillment(): void
    {
        $env = $this->seedOrgAndMembers();

        // 1. Org creates a Central Warehouse with departments -> auto-enables central_supply_enabled
        $whRes = $this->actingAsStaff($env['org_user_id'], $env['org_id'], $env['org_store_id'])
            ->postJson('/api/v1/organization/central-supply/warehouses', [
                'name' => 'Bengaluru Central Fulfillment Hub',
                'code' => 'BLR-HUB',
                'city' => 'Bengaluru',
                'state_code' => 'KA',
                'gstin' => '29AABCA1234F1Z5',
                'accepts_online_orders' => true,
                'starter_departments' => ['Ambient Grocery', 'Cold Chain'],
            ]);
        $this->assertSame(201, $whRes->status(), $whRes->getContent());
        $whId = (string) $whRes->json('data.created_warehouse_id');
        $this->assertNotEmpty($whId);
        $this->assertTrue((bool) $whRes->json('data.central_supply_enabled'));
        $this->assertSame(2, $whRes->json('data.stats.departments'));

        // Verify GST regime auto-classification across all 3 member stores!
        $members = collect($whRes->json('data.member_stores'))->keyBy('member_tenant_id');
        $this->assertSame('delivery_challan', $members[$env['mem_a']['tenant_id']]['gst_regime']['classification']);
        $this->assertSame('distinct_person_igst', $members[$env['mem_b']['tenant_id']]['gst_regime']['classification']);
        $this->assertSame('inter_entity_b2b', $members[$env['mem_c']['tenant_id']]['gst_regime']['classification']);

        // 2. Org adds a Central Catalog SKU with 50 opening units (18% GST, ₹100 cost, ₹120 wholesale, ₹150 MRP)
        $catRes = $this->actingAsStaff($env['org_user_id'], $env['org_id'], $env['org_store_id'])
            ->postJson('/api/v1/organization/central-supply/catalog', [
                'org_warehouse_id' => $whId,
                'sku' => 'ORG-RICE-5KG',
                'name' => 'Premium Basmati Rice 5kg',
                'hsn_code' => '1006',
                'gst_bps' => 1800,
                'cost_paise' => 10000,
                'wholesale_price_paise' => 12000,
                'mrp_paise' => 15000,
                'opening_qty' => 50,
            ]);
        $catRes->assertCreated();
        $catItemId = (string) $catRes->json('data.created_catalog_item_id');

        // 3. SUBSET OPT-IN ENROLLMENT:
        //    - Member A opts into 'both' (at_cost) -> Replenishment + Direct Online Fulfillment
        //    - Member B opts into 'org_replenishment' (cost_plus_markup 10%) -> Replenishment only (IGST)
        //    - Member C stays 'own_only' (independent!)
        $this->actingAsStaff($env['org_user_id'], $env['org_id'], $env['org_store_id'])
            ->putJson('/api/v1/organization/central-supply/enrollments', [
                'org_warehouse_id' => $whId,
                'member_tenant_id' => $env['mem_a']['tenant_id'],
                'member_store_id' => $env['mem_a']['store_id'],
                'enrollment_mode' => 'both',
                'pricing_mode' => 'at_cost',
                'auto_approve_indents' => true,
            ])
            ->assertOk();

        $this->actingAsStaff($env['org_user_id'], $env['org_id'], $env['org_store_id'])
            ->putJson('/api/v1/organization/central-supply/enrollments', [
                'org_warehouse_id' => $whId,
                'member_tenant_id' => $env['mem_b']['tenant_id'],
                'member_store_id' => $env['mem_b']['store_id'],
                'enrollment_mode' => 'org_replenishment',
                'pricing_mode' => 'cost_plus_markup',
                'markup_bps' => 1000,
                'auto_approve_indents' => false,
            ])
            ->assertOk();

        // 4. ISOLATION CHECK: Member C (not enrolled) sees enrolled = false and CANNOT request an indent!
        $memCOverview = $this->actingAsStaff($env['mem_c']['user_id'], $env['mem_c']['tenant_id'], $env['mem_c']['store_id'])
            ->getJson('/api/v1/store/org-supply');
        $memCOverview->assertOk()->assertJsonPath('data.enrolled', false);

        $this->actingAsStaff($env['mem_c']['user_id'], $env['mem_c']['tenant_id'], $env['mem_c']['store_id'])
            ->postJson('/api/v1/store/org-supply/indents', [
                'org_warehouse_id' => $whId,
                'lines' => [['org_catalog_item_id' => $catItemId, 'requested_qty' => 5]],
            ])
            ->assertStatus(422);

        // 5. PHASE 1A INDENT (Member B - Distinct Person IGST, cost + 10% markup = ₹110/unit + 18% IGST):
        $memBOverview = $this->actingAsStaff($env['mem_b']['user_id'], $env['mem_b']['tenant_id'], $env['mem_b']['store_id'])
            ->getJson('/api/v1/store/org-supply');
        $memBOverview->assertOk()->assertJsonPath('data.enrolled', true);

        $indBRes = $this->actingAsStaff($env['mem_b']['user_id'], $env['mem_b']['tenant_id'], $env['mem_b']['store_id'])
            ->postJson('/api/v1/store/org-supply/indents', [
                'org_warehouse_id' => $whId,
                'notes' => 'Weekly Mumbai replenishment',
                'lines' => [['org_catalog_item_id' => $catItemId, 'requested_qty' => 10]],
            ]);
        $indBRes->assertCreated();
        $indentBId = (string) $indBRes->json('data.id');
        $this->assertSame('requested', $indBRes->json('data.status'));
        $this->assertSame('distinct_person_igst', $indBRes->json('data.supply_classification'));
        $this->assertSame(110000, (int) $indBRes->json('data.subtotal_paise')); // 10 * ₹110
        $this->assertSame(19800, (int) $indBRes->json('data.igst_paise'));      // 18% IGST
        $this->assertSame(0, (int) $indBRes->json('data.cgst_paise'));

        // Org approves -> dispatches (debits ORG WH 50 -> 40)
        $this->actingAsStaff($env['org_user_id'], $env['org_id'], $env['org_store_id'])
            ->postJson("/api/v1/organization/central-supply/indents/{$indentBId}/transition", ['status' => 'approved'])
            ->assertOk();

        $dispRes = $this->actingAsStaff($env['org_user_id'], $env['org_id'], $env['org_store_id'])
            ->postJson("/api/v1/organization/central-supply/indents/{$indentBId}/transition", [
                'status' => 'dispatched',
                'eway_bill_no' => 'EWB-29100991122',
            ]);
        $dispRes->assertOk();
        $this->assertStringStartsWith('INV-ORG-', (string) $dispRes->json('data.document_number'));

        // Verify Org WH stock dropped from 50 to 40
        $orgStockAfterDispatch = (float) DB::table('stock_balances')->where('store_id', $whId)->value('on_hand');
        $this->assertEquals(40.0, $orgStockAfterDispatch);

        // Member B confirms GRN receipt -> provisions SKU in Member B + credits 10 units in Member B ledger!
        $this->actingAsStaff($env['mem_b']['user_id'], $env['mem_b']['tenant_id'], $env['mem_b']['store_id'])
            ->postJson("/api/v1/store/org-supply/indents/{$indentBId}/receive")
            ->assertOk()
            ->assertJsonPath('data.status', 'received');

        $memBStock = (float) DB::table('stock_balances')->where('store_id', $env['mem_b']['store_id'])->value('on_hand');
        $this->assertEquals(10.0, $memBStock);

        // 6. PHASE 1B DIRECT-TO-CUSTOMER ONLINE ORDER FULFILLMENT:
        //    Member A has 0 local stock of ORG-RICE-5KG, but is enrolled in mode = 'both' on BLR-HUB (which has 40 units!).
        $memAItemId = (string) Str::uuid7();
        DB::table('store_items')->insert([
            'id' => $memAItemId,
            'tenant_id' => $env['mem_a']['tenant_id'],
            'store_id' => $env['mem_a']['store_id'],
            'sku' => 'ORG-RICE-5KG',
            'name_override' => 'Premium Basmati Rice 5kg',
            'online_visible' => true,
            'is_available' => true,
            'track_stock' => true,
            'status' => 'active',
            'cost_paise' => 10000,
            'gst_bps' => 1800,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('store_item_prices')->insert([
            'id' => (string) Str::uuid7(),
            'store_item_id' => $memAItemId,
            'price_list_id' => $env['mem_a']['price_list_id'],
            'mrp_paise' => 15000,
            'selling_price_paise' => 14500,
            'starts_at' => now()->subDay(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('stock_balances')->insert([
            'id' => (string) Str::uuid7(),
            'store_id' => $env['mem_a']['store_id'],
            'store_item_id' => $memAItemId,
            'on_hand' => 0,
            'reserved' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Place an online order at Member A for qty 3 -> routed directly to Org Central WH!
        app(TenantContext::class)->setTenantId($env['mem_a']['tenant_id']);
        $memAStore = Store::withoutGlobalScope(TenantScope::class)->findOrFail($env['mem_a']['store_id']);
        $placed = app(PlaceOrder::class)->place(
            $memAStore,
            'Aarav Sharma',
            '9876543210',
            'delivery',
            [['store_item_id' => $memAItemId, 'qty' => 3]],
            '560038',
            'cod',
        );

        $orderRow = DB::table('orders')->where('id', $placed['id'])->first();
        $this->assertNotNull($orderRow);
        $this->assertSame($whId, (string) $orderRow->allocated_store_id);
        $this->assertSame($env['org_id'], (string) $orderRow->fulfilling_tenant_id);
        $this->assertSame('same_gstin_direct', (string) $orderRow->org_supply_settlement_type);
        $this->assertSame(30000, (int) $orderRow->org_settlement_total_paise); // 3 * ₹100 cost

        // Verify Org WH reserved 3 units (on_hand = 40, reserved = 3)!
        $orgBal = DB::table('stock_balances')->where('store_id', $whId)->first();
        $this->assertEquals(40.0, (float) $orgBal->on_hand);
        $this->assertEquals(3.0, (float) $orgBal->reserved);

        // Verify full state name like "ANDHRA PRADESH" normalizes cleanly to "AP" + Edit/Delete work!
        $apWh = $this->actingAsStaff($env['org_user_id'], $env['org_id'], $env['org_store_id'])
            ->postJson('/api/v1/organization/central-supply/warehouses', [
                'name' => 'Sri Krishna Nagar',
                'city' => 'Tirupati',
                'state_code' => 'ANDHRA PRADESH',
                'accepts_online_orders' => true,
            ]);
        $apWh->assertCreated();
        $apWhId = (string) $apWh->json('data.created_warehouse_id');
        $this->assertSame('AP', DB::table('stores')->where('id', $apWhId)->value('state_code'));

        $this->actingAsStaff($env['org_user_id'], $env['org_id'], $env['org_store_id'])
            ->putJson("/api/v1/organization/central-supply/warehouses/{$apWhId}", [
                'name' => 'Sri Krishna Nagar Hub',
                'city' => 'Tirupati',
                'state_code' => 'ANDHRA PRADESH',
            ])
            ->assertOk();
        $this->assertSame('Sri Krishna Nagar Hub', DB::table('stores')->where('id', $apWhId)->value('name'));

        $this->actingAsStaff($env['org_user_id'], $env['org_id'], $env['org_store_id'])
            ->deleteJson("/api/v1/organization/central-supply/warehouses/{$apWhId}")
            ->assertOk();

        // Verify Org overview reflects the direct online order!
        $ovFinal = $this->actingAsStaff($env['org_user_id'], $env['org_id'], $env['org_store_id'])
            ->getJson('/api/v1/organization/central-supply/overview');
        $ovFinal->assertOk()
            ->assertJsonPath('data.stats.enrolled_member_stores', 2)
            ->assertJsonPath('data.stats.independent_member_stores', 1)
            ->assertJsonPath('data.stats.direct_online_orders', 1);
    }
}
