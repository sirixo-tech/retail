<?php

namespace Tests\Feature;

use App\Modules\Identity\Models\StaffProfile;
use App\Modules\Identity\Models\User;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\Tenancy\TenantScope;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Tests\TestCase;

class InventoryProcurementSupplierV5Test extends TestCase
{
    use RefreshDatabase;

    private function seedTenantOwner(): array
    {
        $tenant = Tenant::create([
            'id' => (string) Str::uuid7(),
            'kind' => 'single_store',
            'name' => 'SelfX Mart',
            'slug' => 'selfx-mart-'.strtolower(Str::random(4)),
            'email' => 'owner@selfxmart.test',
            'status' => 'active',
            'timezone' => 'Asia/Kolkata',
        ]);

        $store = Store::withoutGlobalScope(TenantScope::class)->create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenant->id,
            'name' => 'Main Retail Store',
            'code' => 'MAIN',
            'public_slug' => 'main-'.strtolower(Str::random(4)),
            'location_role' => 'store',
            'status' => 'active',
            'is_default' => true,
            'timezone' => 'Asia/Kolkata',
        ]);

        $warehouse = Store::withoutGlobalScope(TenantScope::class)->create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenant->id,
            'name' => 'Central Warehouse',
            'code' => 'WH01',
            'public_slug' => 'wh-'.strtolower(Str::random(4)),
            'location_role' => 'warehouse',
            'warehouse_type' => 'warehouse',
            'status' => 'active',
            'is_default' => false,
            'timezone' => 'Asia/Kolkata',
        ]);

        $owner = User::create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenant->id,
            'name' => 'Store Owner',
            'email' => 'owner-'.strtolower(Str::random(4)).'@selfxmart.test',
            'password' => Hash::make('OwnerPass123!'),
            'kind' => 'staff',
            'status' => 'active',
        ]);

        StaffProfile::create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenant->id,
            'user_id' => $owner->id,
            'store_id' => $store->id,
            'display_name' => 'Store Owner',
            'role' => 'owner',
            'status' => 'active',
        ]);

        $roleId = (string) Str::uuid7();
        DB::table('roles')->insert([
            'id' => $roleId,
            'tenant_id' => $tenant->id,
            'name' => 'owner',
            'guard_name' => 'web',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('model_has_roles')->insert([
            'id' => (string) Str::uuid7(),
            'role_id' => $roleId,
            'model_type' => User::class,
            'model_id' => $owner->id,
            'tenant_id' => $tenant->id,
            'store_id' => $store->id,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return [$tenant, $store, $warehouse, $owner];
    }

    public function test_supplier_onboarding_login_by_phone_and_email_and_kyc_preservation(): void
    {
        [$tenant, $store, $warehouse, $owner] = $this->seedTenantOwner();

        $createResp = $this->actingAs($owner)
            ->withSession(['tenant_id' => $tenant->id, 'store_id' => $store->id])
            ->postJson('/api/v1/suppliers', [
                'name' => 'Apex Distributors',
                'contact_name' => 'Ramesh Kumar',
                'phone' => '9876543210',
                'email' => 'apex@vendor.test',
                'gstin' => '29ABCDE1234F1Z5',
                'kyc_document_ref' => 'KYC-2026-001',
                'create_portal_login' => true,
                'login_password' => 'VendorPass123!',
                'login_password_confirmation' => 'VendorPass123!',
                'notes' => 'Net 15 delivery terms',
            ]);

        $createResp->assertStatus(201);
        $supplierId = $createResp->json('data.id');
        $this->assertTrue((bool) $createResp->json('data.has_login'));
        $this->assertSame('29ABCDE1234F1Z5', $createResp->json('data.gstin'));

        // Updating supplier without sending gstin/kyc_document_ref MUST NOT wipe them
        $updateResp = $this->actingAs($owner)
            ->withSession(['tenant_id' => $tenant->id, 'store_id' => $store->id])
            ->putJson("/api/v1/suppliers/{$supplierId}", [
                'name' => 'Apex Distributors Pvt Ltd',
            ]);
        $updateResp->assertOk();
        $this->assertSame('29ABCDE1234F1Z5', $updateResp->json('data.gstin'));
        $this->assertSame('KYC-2026-001', $updateResp->json('data.kyc_document_ref'));

        // Supplier can sign in via PHONE + PASSWORD
        $phoneLogin = $this->postJson('/api/v1/auth/staff/login', [
            'identifier' => '9876543210',
            'password' => 'VendorPass123!',
        ]);
        $phoneLogin->assertOk();
        $this->assertTrue((bool) $phoneLogin->json('data.is_supplier'));
        $this->assertSame($supplierId, $phoneLogin->json('data.supplier_id'));

        // Supplier can also sign in via EMAIL + PASSWORD
        $emailLogin = $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'apex@vendor.test',
            'password' => 'VendorPass123!',
        ]);
        $emailLogin->assertOk();
        $this->assertTrue((bool) $emailLogin->json('data.is_supplier'));
    }

    public function test_warehouse_item_assign_activity_movements_and_analytics(): void
    {
        [$tenant, $store, $warehouse, $owner] = $this->seedTenantOwner();

        // Assign/create a retail product in Central Warehouse with opening stock = 50
        $assignResp = $this->actingAs($owner)
            ->withSession(['tenant_id' => $tenant->id, 'store_id' => $store->id])
            ->postJson("/api/v1/stores/{$warehouse->id}/items/warehouse-assign", [
                'name' => 'Mineral Water 1L',
                'sku' => 'MW-1000',
                'cost_paise' => 1500,
                'selling_price_paise' => 2000,
                'opening_stock' => 50,
                'reorder_point' => 10,
                'notes' => 'Case of 12 bottles',
            ]);

        $assignResp->assertStatus(201);
        $itemId = $assignResp->json('data.id');
        $this->assertSame('50', (string) $assignResp->json('data.on_hand'));

        // Movements endpoint on specific warehouse (previously crashed on non-existent products.id!)
        $movStoreResp = $this->actingAs($owner)
            ->withSession(['tenant_id' => $tenant->id, 'store_id' => $store->id])
            ->getJson("/api/v1/stores/{$warehouse->id}/stock/movements?store_item_id={$itemId}");
        $movStoreResp->assertOk();
        $this->assertCount(1, $movStoreResp->json('data'));
        $this->assertSame('Opening stock', $movStoreResp->json('data.0.kind'));

        // Global tenant-wide Stock Movements ledger
        $movAllResp = $this->actingAs($owner)
            ->withSession(['tenant_id' => $tenant->id, 'store_id' => $store->id])
            ->getJson('/api/v1/inventory/movements');
        $movAllResp->assertOk();
        $this->assertSame(1, $movAllResp->json('data.total'));
        $this->assertSame(1, $movAllResp->json('data.counts.opening'));
        $this->assertSame('Central Warehouse', $movAllResp->json('data.items.0.location_name'));

        // Real-time Activity modal endpoint
        $actResp = $this->actingAs($owner)
            ->withSession(['tenant_id' => $tenant->id, 'store_id' => $store->id])
            ->getJson("/api/v1/stores/{$warehouse->id}/items/{$itemId}/activity");
        $actResp->assertOk();
        $this->assertSame(50, (int) $actResp->json('data.on_hand'));
        $this->assertSame(75000, (int) $actResp->json('data.cost_value_paise'));
        $this->assertCount(1, $actResp->json('data.stock_across_locations'));

        // 7-Tab Inventory Analytics endpoint
        $analyticsResp = $this->actingAs($owner)
            ->withSession(['tenant_id' => $tenant->id, 'store_id' => $store->id])
            ->getJson('/api/v1/reports/v2/inventory-analytics');
        $analyticsResp->assertOk();
        $this->assertSame(75000, (int) $analyticsResp->json('data.stock_value.kpis.total_stock_value_paise'));
        $this->assertSame(1, (int) $analyticsResp->json('data.stock_value.kpis.total_skus'));
        $this->assertArrayHasKey('usage', $analyticsResp->json('data'));
        $this->assertArrayHasKey('turnover', $analyticsResp->json('data'));
        $this->assertArrayHasKey('forecast', $analyticsResp->json('data'));
        $this->assertArrayHasKey('cogs_margin', $analyticsResp->json('data'));
        $this->assertArrayHasKey('waste', $analyticsResp->json('data'));
        $this->assertArrayHasKey('purchasing', $analyticsResp->json('data'));
    }

    public function test_batch_write_off_and_damage_segregation_with_debit_note_ledger(): void
    {
        [$tenant, $store, $warehouse, $owner] = $this->seedTenantOwner();

        $supResp = $this->actingAs($owner)
            ->withSession(['tenant_id' => $tenant->id, 'store_id' => $store->id])
            ->postJson('/api/v1/suppliers', [
                'name' => 'Fresh Dairy Co',
                'phone' => '9876500001',
                'email' => 'dairy@vendor.test',
                'create_portal_login' => false,
            ]);
        $supplierId = $supResp->json('data.id');

        $assignResp = $this->actingAs($owner)
            ->withSession(['tenant_id' => $tenant->id, 'store_id' => $store->id])
            ->postJson("/api/v1/stores/{$warehouse->id}/items/warehouse-assign", [
                'name' => 'Greek Yogurt 400g',
                'sku' => 'GY-400',
                'cost_paise' => 10000,
                'opening_stock' => 20,
                'reorder_point' => 5,
            ]);
        $itemId = $assignResp->json('data.id');

        // Insert a batch with 5 remaining units and write it off via adjust(batch_id)
        $batchId = (string) Str::uuid7();
        DB::table('stock_batches')->insert([
            'id' => $batchId,
            'tenant_id' => $tenant->id,
            'store_item_id' => $itemId,
            'batch_number' => 'BATCH-EXP-01',
            'expiry_date' => now()->subDay()->toDateString(),
            'qty_purchased' => 5,
            'qty_remaining' => 5,
            'cost_paise' => 10000,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $writeOff = $this->actingAs($owner)
            ->withSession(['tenant_id' => $tenant->id, 'store_id' => $store->id])
            ->postJson("/api/v1/stores/{$warehouse->id}/adjustments", [
                'store_item_id' => $itemId,
                'batch_id' => $batchId,
                'qty_delta' => -5,
                'adjustment_type' => 'waste',
                'reason_code' => 'expired',
                'reason' => 'Expired batch write-off',
            ]);
        $writeOff->assertOk();
        $this->assertSame('15', (string) $writeOff->json('data.on_hand'));

        $batchRow = DB::table('stock_batches')->where('id', $batchId)->first();
        $this->assertEquals(0.0, (float) $batchRow->qty_remaining);
        $this->assertSame('expired', $batchRow->status);

        // One-step damage claim with segregate_from_sellable = true (takes 3 from remaining 15 sellable)
        $claimResp = $this->actingAs($owner)
            ->withSession(['tenant_id' => $tenant->id, 'store_id' => $store->id])
            ->postJson('/api/v1/procurement/return-replacements', [
                'store_id' => $warehouse->id,
                'supplier_id' => $supplierId,
                'store_item_id' => $itemId,
                'request_type' => 'return',
                'qty' => 3,
                'unit_cost_paise' => 10000,
                'reason' => 'Leaking lid on 3 cups',
                'segregate_from_sellable' => true,
            ]);
        $claimResp->assertStatus(201);
        $claimId = $claimResp->json('data.id');

        // Issue Debit Note and verify supplier_ledger_entries receives matching debit entry
        $dnResp = $this->actingAs($owner)
            ->withSession(['tenant_id' => $tenant->id, 'store_id' => $store->id])
            ->postJson("/api/v1/procurement/return-replacements/{$claimId}/status", [
                'status' => 'debit_note_issued',
                'note' => 'Debit note posted',
            ]);
        $dnResp->assertOk();
        $this->assertNotEmpty($dnResp->json('data.debit_note_number'));

        $ledgerDebit = (int) DB::table('supplier_ledger_entries')
            ->where('tenant_id', $tenant->id)
            ->where('supplier_id', $supplierId)
            ->where('direction', 'debit')
            ->sum('amount_paise');
        $this->assertSame(30000, $ledgerDebit);

        // Supplier Workspace Dashboard includes real KYC overview & trend series
        $dashResp = $this->actingAs($owner)
            ->withSession(['tenant_id' => $tenant->id, 'store_id' => $store->id])
            ->getJson('/api/v1/supplier-workspace/dashboard');
        $dashResp->assertOk();
        $this->assertCount(1, $dashResp->json('data.kyc_overview'));
        $this->assertCount(6, $dashResp->json('data.monthly_order_trend'));
        $this->assertSame(1, (int) $dashResp->json('data.kpis.total_suppliers'));
    }
}
